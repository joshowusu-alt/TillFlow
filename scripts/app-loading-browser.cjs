/** Read-only navigation regression against the job-local seeded app. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const baseURL = process.env.BASE_URL || 'http://localhost:6200';
assert(['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname), 'Isolated local app only');
async function main() {
  const browser = await chromium.launch();
  const context = await browser.newContext({ baseURL, serviceWorkers: 'allow' });
  const page = await context.newPage();
  const documents = [];
  // framenavigated also fires for Next's history.replaceState on hydration.
  // Count document requests and document initialisations, not URL-state events.
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents.push(request.url());
  });
  await page.addInitScript(() => sessionStorage.setItem('loading-audit-documents', String(Number(sessionStorage.getItem('loading-audit-documents') || 0) + 1)));
  const results = [];
  try {
    await page.goto('/login');
    await page.locator('input[name=email]').waitFor();
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 15_000 });
    assert.equal(documents.length, 1, 'First service-worker claim must not reload login');
    assert.equal(await page.evaluate(() => Number(sessionStorage.getItem('loading-audit-documents'))), 1, 'First worker claim must preserve the original document');
    await page.locator('input[name=email]').fill(process.env.E2E_OWNER_EMAIL || 'owner@store.com');
    await page.locator('input[name=password]').fill(process.env.E2E_OWNER_PASSWORD || 'Pass1234!');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(url => !url.pathname.startsWith('/login'));
    await page.locator('#main-content h1').first().waitFor({ timeout: 30_000 });
    const destinations = [
      { group: null, href: '/reports' },
      { group: 'Stock', href: '/products' },
      { group: 'Stock', href: '/inventory' },
      { group: 'Stock', href: '/purchases' },
      { group: 'Money', href: '/payments/customer-receipts' },
      { group: 'Money', href: '/payments/supplier-payments' },
      { group: 'People', href: '/customers' },
      { group: 'Admin', href: '/settings' },
      { group: null, href: '/home', setupHref: '/onboarding' },
    ];
    for (const route of destinations) {
      // A fresh owner can already be on /onboarding, the final destination of Home.
      // Start each click elsewhere so the old heading cannot satisfy the navigation check.
      const startingPath = new URL(page.url()).pathname;
      assert(startingPath !== route.href && startingPath !== route.setupHref, `Already on destination for ${route.href}`);
      if (route.group) {
        const trigger = page.getByRole('button', { name: route.group, exact: true });
        await trigger.click();
        await trigger.and(page.locator('[aria-expanded="true"]')).waitFor({ state: 'visible' });
        const panel = page.locator('.shell-dropdown-panel:visible');
        await panel.waitFor({ state: 'visible' });
        await panel.evaluate(async element => {
          const finite = element.getAnimations({ subtree: true }).filter(animation => animation.effect?.getTiming().iterations !== Infinity);
          await Promise.allSettled(finite.map(animation => animation.finished));
        });
      }
      const start = Date.now();
      const scope = route.group ? '.shell-dropdown-panel:visible' : 'nav';
      const link = page.locator(`${scope} a[href="${route.href}"], ${scope} a[href^="${route.href}?"]`).first();
      await link.click({ trial: true });
      await link.click();
      await page.waitForURL(url => url.pathname === route.href || url.pathname === route.setupHref);
      await page.locator('#main-content h1').first().waitFor({ timeout: 30_000 });
      await page.locator('[aria-label="Preparing owner home"]').waitFor({ state: 'hidden', timeout: 30_000 });
      const elapsedMs = Date.now() - start;
      assert(elapsedMs < 15_000, `Navigation stalled on ${route.href}: ${elapsedMs}ms`);
      results.push({ route: route.href, usefulContentMs: elapsedMs, heading: await page.locator('#main-content h1').first().innerText() });
    }
    fs.mkdirSync('playwright/test-results', { recursive: true });
    fs.writeFileSync('playwright/test-results/app-loading.json', JSON.stringify({ firstWorkerClaimReloads: 0, results }, null, 2));
    console.log(JSON.stringify({ firstWorkerClaimReloads: 0, results }));
  } finally { await context.close(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
