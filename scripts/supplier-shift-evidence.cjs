/* Authenticated phone evidence, disposable CI database only. */
const assert = require('node:assert/strict');
const { mkdirSync, readFileSync } = require('node:fs');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');
const { openGuardedPrismaClient } = require('./lib/guarded-prisma.cjs');
const { login } = require('./report-owner-simplification-evidence.cjs');
const bcrypt = require('bcryptjs');
const { randomUUID } = require('node:crypto');

async function main() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.DATABASE_URL, 'file:./ci-supplier-shift.db');
  const cutoff = new Date(readFileSync('lib/reports/shift-sales.ts','utf8').match(/SHIFT_SALES_ACTIVATION = '([^']+)'/)[1]);
  const { prisma: db } = await openGuardedPrismaClient();
  const browser = await chromium.launch();
  const base = 'http://localhost:6200';
  mkdirSync('tmp/supplier-shift', { recursive: true });
  try {
    const email = `shift-proof-${randomUUID()}@example.invalid`, password = randomUUID();
    const business = await db.business.create({data:{name:'Synthetic shift evidence',currency:'GHS',timezone:'Africa/Accra',plan:'PRO',selectedPlan:'PRO',planStatus:'ACTIVE',subscriptionStatus:'PAID_ACTIVE',firstPaymentAt:new Date('2026-01-01'),currentPeriodEndsAt:new Date('2030-01-01'),onboardingCompletedAt:new Date(),guidedSetup:false}});
    const businessId = business.id;
    const owner = await db.user.create({data:{businessId,name:'Evidence Owner',email,passwordHash:await bcrypt.hash(password,10),role:'OWNER'}});
    const store = await db.store.create({data:{businessId,name:'Evidence branch',isMainStore:true}});
    const org = await db.organization.create({data:{businessId,name:business.name}});
    await db.branch.create({data:{businessId,organizationId:org.id,storeId:store.id,name:store.name,code:'QA'}});
    const till = await db.till.create({data:{storeId:store.id,name:'Evidence till'}});
    const oldTill = await db.till.create({data:{storeId:store.id,name:'Earlier till'}});
    const shift = await db.shift.create({data:{tillId:till.id,userId:owner.id,openedAt:cutoff,status:'OPEN',openKey:till.id,openingCashPence:2000,expectedCashPence:8500}});
    await db.shift.create({data:{tillId:oldTill.id,userId:owner.id,openedAt:new Date(+cutoff-1),closedAt:cutoff,status:'CLOSED',actualCashPence:0,expectedCashPence:0,variance:0}});
    const unit = await db.unit.create({data:{name:'Evidence unit',pluralName:'Evidence units'}});
    // Trading also reads the chart of accounts; use the same minimal posted
    // report fixture accounts as the existing report evidence job.
    for (const [code,name,type] of [['1000','Cash','ASSET'],['1010','Bank','ASSET'],['1100','Accounts receivable','ASSET'],['1200','Inventory','ASSET'],['2100','VAT payable','LIABILITY'],['4000','Sales','INCOME'],['5000','Cost of goods sold','EXPENSE']]) {
      await db.account.create({data:{businessId,code,name,type}});
    }
    const values = [5000,4000,3000,2000,1000,500,400,300];
    for (let i=0;i<values.length;i++) {
      const amount = values[i];
      const supplier = await db.supplier.create({data:{businessId,name:i===0?'Exceptionally long supplier name for mobile truncation and expansion':`Supplier ${i+1}`}});
      const product = await db.product.create({data:{businessId,name:`Evidence product ${i}`,preferredSupplierId:supplier.id,sellingPriceBasePence:amount,defaultCostBasePence:100,productUnits:{create:{unitId:unit.id,isBaseUnit:true,conversionToBase:1}}}});
      const method = ['CASH','MOBILE_MONEY','CARD','TRANSFER'][i%4];
      const tenders = i===0 ? [{method:'CASH',amountPence:amount+500,receiptOrigin:'RECEIVED_AT_SALE'},{method:'CASH',amountPence:-500,receiptOrigin:'UNCLASSIFIED'}] : i===2 ? [{method:'CARD',amountPence:amount-500,receiptOrigin:'RECEIVED_AT_SALE'},{method:'CARD',amountPence:500,receiptOrigin:'UNCLASSIFIED'}] : [{method,amountPence:amount,receiptOrigin:'RECEIVED_AT_SALE'}];
      await db.salesInvoice.create({data:{businessId,storeId:store.id,tillId:till.id,shiftId:shift.id,cashierUserId:owner.id,transactionNumber:`SUP-SHIFT-${i}`,paymentStatus:'PAID',subtotalPence:amount,vatPence:0,totalPence:amount,createdAt:cutoff,
        payments:{create:tenders.map(p=>({...p,businessId,status:'CONFIRMED',receivedAt:cutoff}))},
        lines:{create:{productId:product.id,unitId:unit.id,qtyBase:1,qtyInUnit:1,unitPricePence:amount,lineSubtotalPence:amount,lineVatPence:0,lineTotalPence:amount,lineCostPence:100,costBasis:'INVENTORY_VALUE_V1'}}}});
    }
    await db.cashDrawerEntry.create({data:{businessId,storeId:store.id,tillId:till.id,shiftId:shift.id,createdByUserId:owner.id,cashierUserId:owner.id,entryType:'CASH_DEBTOR_PAYMENT',amountPence:500,createdAt:cutoff}});
    const context = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',r=>r.request().url().startsWith(base+'/')||r.request().url().startsWith('data:')?r.continue():r.abort());
    const page = await context.newPage();
    await login(page,base,{email,password});
    const day=cutoff.toISOString().slice(0,10);
    await page.goto(`${base}/reports/sales-by-supplier?period=custom&from=${day}&to=${day}&storeId=${store.id}`);
    const chart=page.locator('figure').filter({hasText:'Share of supplier sales'});
    await expect(chart).toBeVisible();
    const rows=chart.getByRole('listitem');
    await expect(rows).toHaveCount(6);
    const name=rows.first().getByRole('button');
    await expect(name).toHaveAttribute('aria-expanded','false');
    assert.ok(await name.locator('span').last().evaluate(el=>el.scrollWidth>el.clientWidth));
    await rows.first().evaluate(el=>el.closest('ul').scrollIntoView({block:'center'}));
    await page.screenshot({path:'tmp/supplier-shift/supplier-legend-390.png'});
    await name.click();
    await expect(name).toHaveAttribute('aria-expanded','true');
    await page.goto(base+'/shifts');
    await expect(page.getByRole('heading',{name:'Shift Reconciliation'})).toBeVisible();
    await expect(page.getByRole('region',{name:'Sales this shift'})).toHaveCount(0);
    await page.getByRole('button',{name:'Close Shift',exact:true}).click();
    const summary=page.getByRole('region',{name:'Sales this shift'});
    await expect(summary).toBeVisible();
    for(const label of ['Cash','MoMo','Card','Bank transfer']) await expect(summary.getByText(label,{exact:true})).toBeVisible();
    const report=await db.salesInvoice.aggregate({where:{businessId,shiftId:shift.id,paymentStatus:{notIn:['RETURNED','VOID']}},_sum:{totalPence:true}});
    const totalText=`GH₵${(report._sum.totalPence/100).toFixed(2)}`;
    await expect(summary.getByText('Total sales this shift',{exact:true}).locator('..')).toContainText(totalText);
    await expect(summary.getByText('Refunds',{exact:true})).toBeVisible();
    await expect(summary.getByText('Customer debt collected in cash: GH₵5.00 (not counted in sales)',{exact:true})).toBeVisible();
    assert.ok(await summary.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1));
    await summary.evaluate(el=>el.scrollIntoView({block:'center'}));
    assert.ok(await summary.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}),'Close shift breakdown must fit fully within the phone viewport after scrolling');
    await page.screenshot({path:'tmp/supplier-shift/close-shift-390.png'});
    // The synthetic branch has exactly one shift containing sales in this period.
    // Trading's unrelated money-received widget uses Postgres-only SQL and
    // cannot render on this SQLite CI database. Exercise the exact existing
    // Trading/Home revenue service against the same guarded fixture instead.
    require('tsx/cjs');
    global.prisma = db;
    const { getSalesRevenueSummary } = require('../lib/reports/sales-revenue.ts');
    const existing = await getSalesRevenueSummary({businessId,storeId:store.id,timeZone:'Africa/Accra',periodKey:'custom',startInclusive:new Date(day+'T00:00:00Z'),endExclusive:new Date(+new Date(day+'T00:00:00Z')+86400000),fromInputValue:day,toInputValue:day});
    assert.equal(existing.salesRevenuePence,report._sum.totalPence,'Existing Trading/Home revenue differs from shift total');
    assert.equal(existing.transactionCount,values.length);
    console.log('PASS: exact existing Trading/Home revenue matches the displayed shift summary');
    // Simulate persisted closed shift in the disposable fixture, not a live action.
    await db.shift.update({where:{id:shift.id},data:{status:'CLOSED',openKey:null,closedAt:new Date(+cutoff+60000),actualCashPence:8500,variance:0}});
    await page.goto(base+'/shifts');
    await expect(page.getByRole('region',{name:'Sales this shift'})).toHaveCount(1);
    await expect(page.getByRole('region',{name:'Sales this shift'})).toContainText(totalText);
    await page.getByRole('region',{name:'Sales this shift'}).screenshot({path:'tmp/supplier-shift/owner-closed-shift-390.png'});
    await context.close();
  } finally { await browser.close(); await db.$disconnect(); }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
