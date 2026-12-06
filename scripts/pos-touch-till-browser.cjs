// Run against the built offline-mobile fixture on localhost. Every checkout uses fresh IndexedDB.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

async function verify(browser, width, hasTouch, completion) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch });
  try {
    const page = await context.newPage();
    await page.route('**/*', route => new URL(route.request().url()).origin === 'http://127.0.0.1:4182' ? route.continue() : route.abort());
    await page.goto('http://127.0.0.1:4182/tests/fixtures/offline-mobile/index.html');
    const search = page.getByLabel('Scan barcode or search products');
    await search.waitFor();
    const type = page.getByRole('button', { name: 'Type product search' });
    const wideTouch = width >= 1024 && hasTouch;
    assert.equal(await search.getAttribute('inputmode'), wideTouch ? 'none' : 'text');
    assert.equal(await type.isVisible(), wideTouch);
    if (width < 1024) {
      await search.tap();
      await search.fill('Chek');
      await page.getByRole('button', { name: /^Chek Chek/i }).waitFor();
      return;
    }
    await search.focus();
    await page.keyboard.type('12345');
    await page.keyboard.press('Enter');
    const plate = page.getByRole('button', { name: 'Add plate' });
    if (await plate.isVisible()) await plate.click();
    const remove = page.getByRole('button', { name: /^Remove Chek/ });
    await remove.waitFor();
    const sizes = [];
    for (const button of [page.getByRole('button', {name:'−', exact:true}), page.getByRole('button', {name:'+', exact:true}), remove]) {
      const box = await button.boundingBox();
      sizes.push([box.width, box.height]);
      if (wideTouch) assert.ok(box.width >= 44 && box.height >= 44);
    }
    if (wideTouch) {
      assert.ok(await page.locator('.pos-cart-product-name').evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 15));
      await type.tap();
      assert.equal(await search.getAttribute('inputmode'), 'text');
      assert.ok(await search.evaluate(el => el === document.activeElement));
    }
    const complete = page.getByTestId('pos-complete-checkout');
    if (completion === 'touch') await complete.tap();
    else if (completion === 'keyboard') await complete.press('Enter');
    else await complete.click();
    await page.getByText(/Saved offline/).first().waitFor();
    const sales = await page.evaluate(() => window.fixturePending());
    assert.equal(sales.length, 1);
    assert.equal(sales[0].lines[0].productId, 'fixture-rice');
    assert.deepEqual(sales[0].payments, [{ method: 'CASH', amountPence: 3500 }]);
    assert.equal(await search.getAttribute('inputmode'), wideTouch ? 'none' : 'text');
    assert.equal(await search.evaluate(el => el === document.activeElement), completion !== 'touch');
    console.log({width, hasTouch, completion, sizes});
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch();
  try {
    for (const completion of ['touch','mouse','keyboard']) await verify(browser, 1366, true, completion);
    await verify(browser, 1366, false, 'mouse');
    await verify(browser, 390, true, 'touch');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
