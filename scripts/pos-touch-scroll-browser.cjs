// Serve tests/fixtures/offline-mobile on port 4182 before running.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

async function swipe(session, x, start, end) {
  const point = y => [{ x, y, id: 1, radiusX: 4, radiusY: 4 }];
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(start) });
  for (let n = 1; n <= 8; n++) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(start + (end - start) * n / 8) });
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function verify(browser, height) {
  const context = await browser.newContext({ viewport: { width: 1366, height }, hasTouch: true });
  try {
    const page = await context.newPage();
    const session = await context.newCDPSession(page);
    await page.route('**/*', route => new URL(route.request().url()).origin === 'http://127.0.0.1:4182' ? route.continue() : route.abort());
    await page.goto('http://127.0.0.1:4182/tests/fixtures/offline-mobile/index.html?journey=touch-scroll');
    const search = page.getByLabel('Scan barcode or search products');
    await search.waitFor();
    for (let i = 0; i < 24; i++) {
      await search.fill(String(12000 + i));
      await search.press('Enter');
    }
    const cart = page.locator('.pos-cart-body');
    assert.equal(await cart.locator('.pos-cart-line').count(), 24);
    const checkout = page.locator('.pos-checkout-fields');
    const complete = page.getByTestId('pos-complete-checkout');
    async function reachable() {
      const hit = await complete.evaluate(el => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return { ok: r.top >= 0 && r.bottom <= innerHeight && (el.contains(hit) || (el.disabled && hit === el.parentElement)), y: scrollY, top: r.top, bottom: r.bottom,
          hit: hit?.outerHTML.slice(0, 150) };
      });
      assert.ok(hit.ok, 'Complete visible and reachable ' + JSON.stringify(hit));
    }
    async function travel(region, name) {
      await region.scrollIntoViewIfNeeded();
      const dimensions = await region.evaluate(el => ({
        h: el.clientHeight, total: el.scrollHeight, action: getComputedStyle(el).touchAction,
        scrollbar: getComputedStyle(el,'::-webkit-scrollbar').width,
      }));
      assert.equal(dimensions.action, 'pan-y'); assert.equal(dimensions.scrollbar, '10px');
      assert.ok(dimensions.total > dimensions.h + 3, name + JSON.stringify(dimensions));
      const bounds = await region.boundingBox();
      const top = Math.max(0, bounds.y) + 8;
      const bottom = Math.min(height, bounds.y + bounds.height) - 8;
      const x = Math.round(bounds.x + bounds.width / 2);
      const y = await page.evaluate(() => scrollY);
      for (const down of [true, false]) {
        let arrived = false;
        for (let i = 0; i < 50 && !arrived; i++) {
          await swipe(session, x, down ? bottom : top, down ? top : bottom);
          await page.waitForTimeout(60);
          arrived = await region.evaluate((el, end) => end ? el.scrollTop + el.clientHeight >= el.scrollHeight - 2 : el.scrollTop <= 2, down);
        }
        assert.ok(arrived, name + ' reaches ' + (down ? 'last' : 'first'));
        assert.equal(await page.evaluate(() => scrollY), y, name + ' scroll stayed local');
        const edge = region.locator('button:visible:not(:disabled), input:visible:not(:disabled), select:visible:not(:disabled), summary:visible');
        const element = down ? edge.last() : edge.first();
        assert.ok(await element.evaluate(el => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }), name + ' edge control reachable');
        await reachable();
      }
      console.log(height, name, dimensions);
    }
    await reachable();
    await travel(cart, 'cart');
    await travel(checkout, 'checkout');
    await search.fill('Demo item');
    const results = page.locator('#pos-product-results');
    await results.waitFor();
    await travel(results, 'product list');
    await search.press('Escape');
    const cash = checkout.getByLabel(/cash tendered/i);
    await cash.fill('1');
    await cash.press('Tab');
    assert.equal(await complete.isDisabled(), true);
    const reason = page.locator('[data-pos-completion-status]');
    assert.ok(await reason.isVisible());
    assert.match(await reason.innerText(), /Full payment required/i);
    await reachable();
    await cash.fill('840');
    await cash.press('Tab');
    assert.equal(await complete.isEnabled(), true);
    await checkout.evaluate(el => { el.scrollTop = 0; });
    await checkout.focus();
    await page.keyboard.press('PageDown');
    await page.waitForFunction(() => document.querySelector('.pos-checkout-fields').scrollTop > 0);
    await reachable();
    await complete.tap();
    await page.getByText(/Saved offline/).first().waitFor();
    const [sale] = await page.evaluate(() => window.fixturePending());
    assert.equal(sale.lines.length, 24);
    assert.ok(await search.evaluate(el => el === document.activeElement && el.inputMode === 'none'));
  } finally { await context.close(); }
}
(async () => {
  const browser = await chromium.launch();
  try { for (const height of [600, 768]) await verify(browser, height); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
