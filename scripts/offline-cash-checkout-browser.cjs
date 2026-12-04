/* Real local application + job-local SQLite only. Never use customer credentials,
 * a remote database, or a remote application. The disposable CI DB owns fixtures. */
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdirSync } = require('node:fs');
const { chromium, webkit } = require('playwright');
const bcrypt = require('bcryptjs');
const { openGuardedPrismaClient } = require('./lib/guarded-prisma.cjs');

const base = new URL(process.env.BASE_URL || 'http://localhost:6200');
const dbUrl = process.env.DATABASE_URL;
assert.ok(['http:', 'https:'].includes(base.protocol));
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname));
assert.equal(dbUrl, 'file:./ci-pos-safety.db', 'Only the disposable POS CI SQLite file is allowed');
assert.ok(!process.env.TILLFLOW_TEST_DATABASE_URL || process.env.TILLFLOW_TEST_DATABASE_URL === dbUrl);
assert.notEqual(process.env.VERCEL_ENV, 'production');

async function waitFor(check, description, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error(description);
}

async function fixture(db, browserName) {
  const nonce = randomUUID();
  const email = `offline-cash-${nonce}@example.invalid`;
  const password = randomUUID();
  const business = await db.business.create({ data: {
    name: `Fictional offline cash ${browserName}`, currency: 'GHS', timezone: 'Africa/Accra',
    vatEnabled: false, plan: 'PRO', selectedPlan: 'PRO', planStatus: 'ACTIVE',
    subscriptionStatus: 'PAID_ACTIVE', firstPaymentAt: new Date('2026-01-01'),
    currentPeriodEndsAt: new Date('2030-01-01'), onboardingCompletedAt: new Date(), guidedSetup: false,
  } });
  const store = await db.store.create({ data: { businessId: business.id, name: 'Fictional cash branch', isMainStore: true } });
  const user = await db.user.create({ data: { businessId: business.id, name: 'Fictional cash owner', email, passwordHash: await bcrypt.hash(password, 10), role: 'OWNER' } });
  const unit = await db.unit.create({ data: { name: `cash-unit-${nonce}`, pluralName: 'cash units' } });
  const product = await db.product.create({ data: {
    businessId: business.id, name: 'Fictional Cash Test Item', barcode: `CASH-${nonce}`,
    sellingPriceBasePence: 4800, defaultCostBasePence: 1000,
    productUnits: { create: { unitId: unit.id, isBaseUnit: true, conversionToBase: 1 } },
  } });
  await db.inventoryBalance.create({ data: { storeId: store.id, productId: product.id, qtyOnHandBase: 20, avgCostBasePence: 1000, knownValuePence: 20000, unvaluedQtyBase: 0 } });
  const till = await db.till.create({ data: { storeId: store.id, name: 'Fictional cash till', active: true } });
  const shift = await db.shift.create({ data: { tillId: till.id, userId: user.id, openingCashPence: 10000, expectedCashPence: 10000, status: 'OPEN', openKey: till.id } });
  return { business, shift, product, email, password };
}

async function pendingQueue(page, businessId) {
  return page.evaluate(id => new Promise((resolve, reject) => {
    const request = indexedDB.open('pos-offline-db', 4);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction('salesQueue', 'readonly').objectStore('salesQueue').getAll();
      read.onsuccess = () => { db.close(); resolve(read.result.filter(row => row.businessId === id && !row.synced && row.status === 'pending')); };
      read.onerror = () => { db.close(); reject(read.error); };
    };
  }), businessId);
}

async function signIn(page, email, password) {
  await page.goto(`${base.origin}/login`, { waitUntil: 'domcontentloaded' });
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await waitFor(async () => (await page.context().cookies()).some(cookie => cookie.name.startsWith('pos_session_')),
    'The normal local test-account sign-in did not issue a session', 45000);
}

async function runCase(db, browser, browserName, mode) {
  const { business, shift, product, email, password } = await fixture(db, browserName);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, ignoreHTTPSErrors: base.protocol === 'https:', serviceWorkers: mode === 'offline' ? 'allow' : 'block' });
  let held, released, committedInvoiceId;
  let allowSync = false;
  let page;
  try {
    page = await context.newPage();
    page.on('pageerror', error => console.error(`Fixture ${browserName} page error: ${error.message}`));
    page.setDefaultTimeout(25000);
    page.on('requestfailed', request => {
      if (new URL(request.url()).origin === base.origin && request.url().includes('/_next/static/')) {
        console.error(`Fixture static request failed: ${new URL(request.url()).pathname} ${request.failure()?.errorText}`);
      }
    });
    if (browserName === 'webkit') {
      // Establish a legitimate local fixture session before the WebKit POS
      // journey. The independent WebKit login flow is not a checkout assertion.
      const userAgent = await page.evaluate(() => navigator.userAgent);
      const authBrowser = await chromium.launch();
      try {
        const authContext = await authBrowser.newContext({
          userAgent, ignoreHTTPSErrors: base.protocol === 'https:', serviceWorkers: 'block',
        });
        const authPage = await authContext.newPage();
        await signIn(authPage, email, password);
        await context.addCookies(await authContext.cookies());
        await authContext.close();
      } finally { await authBrowser.close(); }
      console.log('WebKit checkout uses a real separately authenticated fictional-user session; WebKit login is not under test.');
    } else {
      if (mode === 'offline') {
        await page.goto(`${base.origin}/login`);
        await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), null, { timeout: 20000 });
      }
      await signIn(page, email, password);
    }
    await page.goto(`${base.origin}/pos`);
    // The server-rendered search field appears before React has hydrated and
    // the open shift is applied. Wait for the real, interactive till (especially
    // in WebKit), not merely visible SSR markup.
    await page.locator('[data-pos-till-open="true"]').waitFor({ timeout: 45000 });
    const search = page.locator('[data-pos-till-open="true"]').getByLabel('Scan barcode or search products').locator('visible=true');
    await search.click();
    await search.fill(product.name);
    await page.getByRole('button', { name: new RegExp(product.name) }).click();
    const tabs = page.getByRole('navigation', { name: 'Primary mobile navigation' });
    if (mode === 'offline') {
      // The normal online round trip must preserve the selected till and cart.
      await search.evaluate(el => el.blur());
      await page.getByRole('button', { name: /View cart, 1 item,/i }).waitFor();
      await Promise.all([
        page.waitForURL(url => url.pathname === '/home'),
        tabs.getByRole('link', { name: 'Home', exact: true }).click(),
      ]);
      await Promise.all([
        page.waitForURL(url => url.pathname === '/pos'),
        page.getByRole('link', { name: /Open POS/i }).first().click(),
      ]);
      await page.locator('[data-pos-till-open="true"]').waitFor();
      await page.getByRole('button', { name: /View cart, 1 item,/i }).waitFor();
      await waitFor(async () => (await page.locator('[data-pos-till-open="true"]').getAttribute('data-selected-shift-id')) === shift.id, 'Original shift was not restored');
    }
    await page.getByRole('button', { name: /View cart/i }).click();
    const dialog = page.getByRole('dialog', { name: /Cart & checkout/i });
    await tabs.waitFor({ state: 'hidden' });
    await dialog.getByRole('button', { name: 'Payment', exact: true }).click();
    await dialog.getByLabel(/Cash tendered/i).fill('60');
    await dialog.getByLabel(/Cash tendered/i).evaluate(el => el.blur());
    assert.match(await dialog.locator('[data-pos-mobile-sheet-footer] [data-pos-change-due]').innerText(), /12\.00/);
    const complete = dialog.getByTestId('pos-complete-sheet');
    await waitFor(() => complete.isEnabled(), 'Checkout unavailable with a fictional open till');
    const gate = new Promise(resolve => { released = resolve; });

    if (mode === 'offline') {
      // Chromium must exercise the real worker. Headless WebKit may not claim
      // the login document; the loaded till must also work without a controller.
      console.log(`${browserName} loaded POS service-worker controlled=${await page.evaluate(() => Boolean(navigator.serviceWorker?.controller))}`);
      await context.setOffline(true);
      await waitFor(() => page.evaluate(() => !navigator.onLine), 'Browser did not enter offline mode');
    } else {
      await page.route('**/api/offline/**', route => {
        if (route.request().method() === 'POST' && !allowSync) return route.abort('failed');
        return route.continue();
      });
      await page.route('**/pos**', async route => {
        const req = route.request();
        if (req.method() !== 'POST' || !req.headers()['next-action']) return route.continue();
        held = true;
        if (mode === 'committed-response-lost') {
          const response = await route.fetch();
          assert.ok(response.ok(), 'Actual server checkout did not commit successfully');
          const original = await db.salesInvoice.findFirst({ where: { businessId: business.id } });
          assert.ok(original, 'Server must commit before we withhold the response');
          committedInvoiceId = original.id;
        }
        await gate;
        await route.abort('failed').catch(() => {});
      });
    }

    await complete.click();
    await page.getByText(/Saved offline —/).waitFor({ timeout: 15000 });
    const queued = await pendingQueue(page, business.id);
    mkdirSync('tmp/offline-cash-evidence', { recursive: true });
    await page.screenshot({ path: `tmp/offline-cash-evidence/${browserName}-${mode}-390.png`, animations: 'disabled' });
    assert.equal(queued.length, 1);
    assert.equal(queued[0].cashReceivedPence, 6000);
    assert.equal(queued[0].changeDuePence, 1200);
    assert.deepEqual(queued[0].payments, [{ method: 'CASH', amountPence: 4800 }]);
    const attempt = queued[0].idempotencyKey;
    assert.ok(attempt);
    if (mode === 'offline') {
      // Offline navigation must not strand an acknowledged local sale.
      await tabs.getByRole('link', { name: 'Home', exact: true }).click();
      await page.getByText('Reconnect to open another section. Your till and saved sales are safe here.').waitFor();
      assert.equal(new URL(page.url()).pathname, '/pos');
      assert.equal((await pendingQueue(page, business.id)).length, 1);
    }
    if (mode !== 'offline') assert.ok(held, 'Expected actual Next checkout request');
    if (mode === 'committed-response-lost') {
      const original = await db.salesInvoice.findFirst({ where: { businessId: business.id } });
      assert.ok(original, 'The server must have committed before the response was dropped');
      assert.equal(original.id, committedInvoiceId, 'Do not mistake the later sync for an original commit');
      assert.equal(original.externalRef, `OFFLINE_SYNC:${attempt}`);
    } else assert.equal(await db.salesInvoice.count({ where: { businessId: business.id } }), 0);
    allowSync = true;
    released();
    if (mode === 'offline') await context.setOffline(false);
    await waitFor(async () => (await pendingQueue(page, business.id)).length === 0, 'Queue did not drain after connectivity restored');
    const invoices = await db.salesInvoice.findMany({ where: { businessId: business.id } });
    assert.equal(invoices.length, 1);
    const [invoice] = invoices;
    if (committedInvoiceId) assert.equal(invoice.id, committedInvoiceId);
    assert.equal(invoice.externalRef, `OFFLINE_SYNC:${attempt}`);
    assert.equal(invoice.cashReceivedPence, 6000);
    assert.equal(invoice.changeDuePence, 1200);
    const payments = await db.salesPayment.findMany({ where: { salesInvoiceId: invoice.id } });
    assert.equal(payments.length, 1);
    assert.equal(payments[0].method, 'CASH');
    assert.equal(payments[0].amountPence, 4800);
    assert.equal(await db.journalEntry.count({ where: { businessId: business.id, referenceType: 'SALES_INVOICE', referenceId: invoice.id } }), 1);
    const after = await db.shift.findUniqueOrThrow({ where: { id: shift.id } });
    assert.equal(after.expectedCashPence, shift.openingCashPence + payments[0].amountPence);
    console.log(`PASS ${browserName} ${mode}: one invoice/payment/journal; received 6000, change 1200, shift +4800`);
  } catch (error) {
    if (page && new URL(page.url()).pathname === '/pos') {
      mkdirSync('tmp/offline-cash-evidence', { recursive: true });
      await page.screenshot({ path: `tmp/offline-cash-evidence/${browserName}-${mode}-failure.png`, animations: 'disabled' }).catch(() => {});
      console.error(`Fixture till state: ${JSON.stringify(await page.evaluate(() => ({ tillOpen: document.querySelector('[data-pos-till-open]')?.getAttribute('data-pos-till-open'), searchResults: document.querySelector('#pos-product-results')?.textContent?.slice(0, 400), online: navigator.onLine })).catch(() => ({})))}`);
    }
    throw error;
  } finally {
    released?.();
    await context.close();
  }
}

(async () => {
  const { prisma: db } = await openGuardedPrismaClient({ url: dbUrl });
  try {
    const requestedEngine = process.env.OFFLINE_CASH_BROWSER;
    assert.ok(!requestedEngine || ['chromium', 'webkit'].includes(requestedEngine));
    for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
      if (requestedEngine && requestedEngine !== name) continue;
      const browser = await engine.launch();
      try {
        for (const mode of ['offline', 'blocked', 'committed-response-lost']) await runCase(db, browser, name, mode);
      } finally { await browser.close(); }
    }
  } finally { await db.$disconnect(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
