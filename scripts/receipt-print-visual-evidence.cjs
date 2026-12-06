const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const output = process.env.RECEIPT_EVIDENCE_DIR || 'tmp/receipt-print-visual';
const desktopUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36';
const sizes = [
  { name: 'phone-390x844', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1' },
  { name: 'tablet-768x1024', viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1' },
  { name: 'desktop-1366x768', viewport: { width: 1366, height: 768 }, userAgent: desktopUA },
  { name: 'desktop-a4-1366x768', viewport: { width: 1366, height: 768 }, userAgent: desktopUA, template: 'A4' },
];
const path = '/tests/fixtures/receipt-print/index.html';
async function run() {
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch();
  const screenBaselines = new Map();
  try {
    for (const [version, port] of [['before', 4177], ['after', 4178]]) {
      for (const { name, template, ...options } of sizes) {
        const page = await browser.newPage(options);
        await page.route('**/api/telemetry/print', route => route.fulfill({ status: 204 }));
        await page.goto(`http://127.0.0.1:${port}${path}${template ? `?template=${template}` : ''}`);
        await page.getByText('Sale Complete!', { exact: true }).waitFor();
        const retry = page.getByRole('button', { name: 'Retry Direct Print' });
        if (name.startsWith('desktop')) {
          await retry.waitFor();
          assert.equal(await page.evaluate(() => window.receiptEvidence.connections), 1);
        } else {
          assert.equal(await retry.count(), 0);
          assert.equal(await page.evaluate(() => window.receiptEvidence.connections), 0);
        }
        if (version === 'after') {
          assert.equal(await page.getByText(/QZ Tray is not running|Direct print enabled|Direct print failed/).count(), 0);
          assert.equal(await page.getByText(/Direct print unavailable/).count(), name.startsWith('desktop') ? 1 : 0);
          if (name.startsWith('desktop')) assert.equal(await page.getByRole('link', { name: 'Settings' }).getAttribute('href'), '/settings#printing');
          await page.getByRole('button', { name: 'Print Receipt' }).click();
          assert.equal(await page.evaluate(() => window.receiptEvidence.browserPrints), 1);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        }
        await page.evaluate(() => document.fonts.ready);
        const receiptImage = await page.locator('.receipt-content').screenshot({ animations: 'disabled' });
        if (version === 'before') screenBaselines.set(name, receiptImage);
        else assert(receiptImage.equals(screenBaselines.get(name)), `Screen receipt changed at ${name}`);
        await page.screenshot({ path: `${output}/${version}-${name}.png`, fullPage: true });
        if (name.startsWith('phone') || name.startsWith('desktop')) {
          await page.emulateMedia({ media: 'print' });
          assert.equal(await page.getByRole('button', { name: 'Print Receipt' }).isVisible(), false);
          if (version === 'after' && template === 'A4') {
            const failures = await page.locator('.receipt-content').evaluate(root => {
              const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
              const failures = [];
              while (walker.nextNode()) {
                const node = walker.currentNode;
                if (!node.textContent.trim() || node.parentElement.closest('.no-print')) continue;
                const style = getComputedStyle(node.parentElement);
                if (style.color !== 'rgb(0, 0, 0)' || Number(style.fontWeight) < 400 || style.webkitTextFillColor !== 'rgb(0, 0, 0)') failures.push(node.textContent.trim());
                for (let element = node.parentElement; element && element !== root.parentElement; element = element.parentElement) {
                  if (getComputedStyle(element).opacity !== '1') failures.push('translucent: ' + node.textContent.trim());
                }
              }
              return failures;
            });
            assert.deepEqual(failures, []);
            for (const label of ['Sales Receipt', 'Receipt Details', 'Cashier', 'Items', 'Totals', 'Payments', 'Net subtotal']) {
              assert.equal(await page.locator('.receipt-content').getByText(label, { exact: true }).first().evaluate(el => getComputedStyle(el).fontWeight), '700');
            }
          }
          await page.screenshot({ path: `${output}/${version}-print-${name}.png`, fullPage: true });
          if (template === 'A4') await page.pdf({ path: `${output}/${version}-receipt-${name}.pdf`, format: 'A4', printBackground: true });
        }
        await page.close();
      }
    }
    for (const width of [80, 58]) {
      for (const variant of ['plain', 'long', 'returned', 'inclusive', 'line', 'order']) {
        const page = await browser.newPage({ viewport: { width: Math.round(width * 96 / 25.4), height: 844 } });
        await page.goto(`http://127.0.0.1:4178${path}?variant=${variant}`);
        await page.emulateMedia({ media: 'print' });
        const slip = page.locator('.receipt-thermal');
        await slip.waitFor();
        const visible = await slip.innerText();
        const typography = await slip.evaluate(root => {
          const style = selector => getComputedStyle(root.querySelector(selector));
          return [style('.slip-item-name').fontSize, style('.slip-item-name').fontWeight,
            style('h1').fontSize, style('.slip-total span').fontWeight, style('.slip-item-name').fontFamily,
            ...Array.from(root.querySelectorAll('.slip-section'), el => getComputedStyle(el).borderTopStyle)];
        });
        assert.deepEqual(typography, ['12px', '400', '14px', '700', 'Arial, Helvetica, system-ui, sans-serif', 'dashed', 'dashed', 'dashed']);
        for (const label of ['Receipt Details', 'Description', 'WhatsApp', 'Sale Complete!', 'Sales Receipt']) {
          assert(!visible.includes(label), label);
        }
        for (const label of ['Main Branch', '0000000000', 'SAL-000001', 'Demo Cashier', '1 ×', 'Paid (cash)', 'Thank you for your business.']) {
          assert(visible.includes(label), label);
        }
        if (variant === 'long') {
          for (const label of ['WholegrainMultiseedBread', 'Large portion', 'Discount', 'VAT', 'Change Due', 'DEMO-CARD', 'DEMO-BANK', 'DEMO-MOMO', '(pending)']) assert(visible.includes(label), label);
        }
        if (variant === 'long') {
          assert.equal((visible.match(/Discount/g) || []).length, 1);
          assert.match(visible, /Discount\s*−GH₵1\.00/);
          assert.match(visible, /Before discounts \(excl. VAT\)\s*GH₵51\.00/);
          assert.match(visible, /MoMo\s*GH₵10\.00 \(pending\)/);
          assert(!visible.includes('(included)') && !visible.includes('| payer'));
        }
        if (variant !== 'plain') {
          const lineAmount = variant === 'order' ? '58.65' : ['inclusive', 'line'].includes(variant) ? '57.50' : '57.96';
          assert((await slip.locator('.slip-item > :last-child').innerText()).includes(lineAmount));
          assert.match(visible, /VAT\s*GH₵7\.50/);
          assert.match(visible, /TOTAL\s*GH₵57\.50/i);
          assert(visible.includes('Item amounts incl. VAT'));
        } else assert(!visible.includes('Net subtotal'));
        if (variant === 'returned') assert(visible.includes('RETURNED / VOIDED'));
        if (variant === 'plain') assert(!/Discount|VAT|Change Due|Demo address/.test(visible));
        const metrics = await slip.evaluate(root => {
          const bounds = root.getBoundingClientRect();
          const content = root.querySelector('.receipt-content');
          const range = document.createRange();
          const nodes = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
          const clipped = [];
          while (nodes.nextNode()) {
            range.selectNodeContents(nodes.currentNode);
            for (const rect of range.getClientRects()) {
              if (rect.width && (rect.left < bounds.left || rect.right > bounds.right + 0.5)) clipped.push(nodes.currentNode.textContent);
            }
          }
          const footer = root.querySelector('.slip-footer').getBoundingClientRect();
          return { width: bounds.width, height: bounds.height, tail: bounds.bottom - footer.bottom,
            footerHeight: footer.height, metadataHeight: root.querySelector('.slip-meta').getBoundingClientRect().height,
            docHeight: document.body.getBoundingClientRect().height, clipped };
        });
        assert.deepEqual(metrics.clipped, []);
        if (variant === 'plain') assert(metrics.height <= 195, JSON.stringify(metrics));
        if (variant === 'long') assert(metrics.height <= (width === 58 ? 580 : 540), JSON.stringify(metrics));
        assert(metrics.metadataHeight <= 30 && metrics.footerHeight <= 15, JSON.stringify(metrics));
        assert(metrics.tail < 5 && metrics.docHeight <= metrics.height + 1, JSON.stringify(metrics));
        const prefix = `${output}/thermal-${width}mm-${variant}`;
        await slip.screenshot({ path: prefix + '.png' });
        // PDF needs a finite sheet; only the test uses the measured content length.
        const pdf = await page.pdf({ path: prefix + '.pdf', width: `${width}mm`, height: `${Math.ceil(metrics.height + 1)}px`,
          displayHeaderFooter: false, printBackground: true });
        assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length, 1);
        console.log(`${width}mm ${variant}`, JSON.stringify(metrics));
        await page.close();
      }
    }
    const page = await browser.newPage({ userAgent: desktopUA });
    await page.route('**/api/telemetry/print', route => route.fulfill({ status: 204 }));
    await page.goto(`http://127.0.0.1:4178${path}?direct=success`);
    await page.waitForFunction(() => window.receiptEvidence.raw.length > 0);
    const raw = Buffer.from(await page.evaluate(() => window.receiptEvidence.raw), 'hex');
    assert.equal(raw.subarray(0, 8).toString('hex'), '1b401b61011b4501');
    assert(raw.indexOf(Buffer.from([0x1b, 0x45, 0])) < raw.indexOf(Buffer.from('Main Branch')));
    assert.match(raw.toString(), /Thank you for your business/);
    assert.equal(await page.getByRole('button', { name: 'Retry Direct Print' }).count(), 0);
    await page.close();
    console.log('Receipt visuals, browser fallback, computed black print text and QZ raw output passed.');
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
