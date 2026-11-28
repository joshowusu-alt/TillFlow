/* Authenticated comparison of exact base and candidate; synthetic SQLite only. */
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdirSync, writeFileSync } = require('node:fs');
const bcrypt = require('bcryptjs');
const { chromium } = require('playwright');
const { openGuardedPrismaClient } = require('./lib/guarded-prisma.cjs');
const { login } = require('./report-owner-simplification-evidence.cjs');
const folder = 'tmp/reports-owner-phase-2a';
const widths = [393, 768, 1024, 1440];
const routes = [
  ['momo-confirmation', 'MoMo Confirmation Review', 'MoMo to confirm'],
  ['cash-drawer', 'Cash drawer', 'Cash drawer'],
  ['reorder-suggestions', 'Reorder Suggestions', 'Reorder Suggestions'],
  ['expiring', 'Expiring stock', 'Expiring stock'],
];
async function seed() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.match(process.env.DATABASE_URL || '', /^file:.*\/ci-owner-phase-2a-visual\.db$/);
  const { prisma: db } = await openGuardedPrismaClient();
  try {
    const email = `proof-${randomUUID()}@example.invalid`, password = randomUUID();
    const business = await db.business.create({data:{name:'Synthetic report proof',currency:'GHS',timezone:'Africa/Accra',plan:'PRO',selectedPlan:'PRO',planStatus:'ACTIVE',subscriptionStatus:'PAID_ACTIVE',firstPaymentAt:new Date('2026-01-01'),currentPeriodEndsAt:new Date('2030-01-01'),onboardingCompletedAt:new Date(),guidedSetup:false}});
    const businessId = business.id;
    const user = await db.user.create({data:{businessId,name:'Synthetic cashier',email,passwordHash:await bcrypt.hash(password,10),role:'OWNER'}});
    const store = await db.store.create({data:{businessId,name:'Synthetic branch',isMainStore:true}});
    const org = await db.organization.create({data:{businessId,name:'Synthetic report proof'}});
    await db.branch.create({data:{businessId,organizationId:org.id,storeId:store.id,name:store.name,code:'QA'}});
    const till = await db.till.create({data:{storeId:store.id,name:'QA till'}});
    const unit = await db.unit.create({data:{name:'Bag',pluralName:'Bags'}});
    const product = await db.product.create({data:{businessId,name:'Synthetic rice',reorderPointBase:20,sellingPriceBasePence:12345,defaultCostBasePence:5000,productUnits:{create:{unitId:unit.id,isBaseUnit:true,conversionToBase:1}}}});
    await db.inventoryBalance.create({data:{storeId:store.id,productId:product.id,qtyOnHandBase:2,avgCostBasePence:5000,knownValuePence:10000,unvaluedQtyBase:0}});
    const date = new Date();
    await db.stockBatch.create({data:{businessId,storeId:store.id,productId:product.id,qtyReceivedBase:2,expiryDate:new Date(date.getTime()+3*86400000),source:'OPENING_STOCK'}});
    await db.salesInvoice.create({data:{businessId,storeId:store.id,tillId:till.id,cashierUserId:user.id,transactionNumber:'QA-MOMO-1',paymentStatus:'PAID',subtotalPence:12345,vatPence:0,totalPence:12345,createdAt:date,lines:{create:{productId:product.id,unitId:unit.id,qtyBase:1,qtyInUnit:1,unitPricePence:12345,lineSubtotalPence:12345,lineVatPence:0,lineTotalPence:12345,lineCostPence:5000}},payments:{create:{businessId,method:'MOBILE_MONEY',status:'PENDING_MANUAL',amountPence:12345,receivedAt:date,receiptOrigin:'RECEIVED_AT_SALE'}}}});
    const shift = await db.shift.create({data:{tillId:till.id,userId:user.id,openedAt:date,closedAt:date,status:'CLOSED',openingCashPence:10000,expectedCashPence:13200,actualCashPence:13000,variance:-200,varianceReasonCode:'OTHER',varianceReason:'Synthetic note'}});
    await db.cashDrawerEntry.create({data:{businessId,storeId:store.id,tillId:till.id,shiftId:shift.id,createdByUserId:user.id,entryType:'CASH_ADJUSTMENT',amountPence:3200,reason:'Synthetic top-up'}});
    return {email,password,storeId:store.id,date:date.toISOString().slice(0,10)};
  } finally { await db.$disconnect(); }
}
async function main() {
  const fixture = await seed();
  mkdirSync(folder,{recursive:true});
  const browser = await chromium.launch();
  const results=[];
  try {
    for (const width of widths) {
      const compared = {};
      for (const [side,port] of [['before',6201],['after',6200]]) {
        const base = `http://127.0.0.1:${port}`;
        const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
        await context.route('**/*',r=>r.request().url().startsWith(base+'/')||r.request().url().startsWith('data:')?r.continue():r.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(120000);
        try {
          await login(page,base,fixture);
          for (const [route,oldTitle,newTitle] of routes) {
            await page.goto(`${base}/reports/${route}?storeId=${fixture.storeId}&from=${fixture.date}&to=${fixture.date}`);
            await page.getByRole('heading',{name:side==='before'?oldTitle:newTitle,exact:true}).waitFor();
            await page.screenshot({path:`${folder}/${route}-${side}-${width}.png`,fullPage:true});
            const values = await page.locator('main').evaluate((el,route)=>{
              const text=el.innerText;
              const money=[...new Set(text.match(/(?:−|-)?GH₵[\d,.]+/g)||[])].sort();
              if(route==='reorder-suggestions'){
                const row=[...el.querySelectorAll('tbody tr')].find(r=>r.textContent.includes('Synthetic rice'));
                return {money,quantities:row?[...row.querySelectorAll('td')].slice(1,8).map(x=>x.textContent.trim()):null};
              }
              if(route==='expiring'){
                const row=[...el.querySelectorAll('article')].find(r=>r.textContent.includes('Synthetic rice'));
                return {money,quantities:row?[...row.querySelectorAll('dd')].map(x=>x.textContent.trim()):null,counts:text.match(/\d+ already expired · \d+ within 7 days · \d+ within 14 days/)?.[0]};
              }
              return {money};
            },route);
            if(route==='reorder-suggestions'||route==='expiring')assert.ok(values.quantities?.length, `${route}: missing synthetic stock row`);
            else assert.ok(values.money.length,`${route}: missing synthetic monetary figures`);
            if(side==='before') compared[route]=values;
            else {
              assert.deepEqual(values,compared[route],`${route}: displayed money changed`);
              const geometry=await page.locator('main').evaluate(el=>({page:document.documentElement.scrollWidth,viewport:innerWidth,dates:[...el.querySelectorAll('input[type=date]')].filter(x=>x.getBoundingClientRect().width>0).map(x=>({right:x.getBoundingClientRect().right,parentRight:x.parentElement.getBoundingClientRect().right}))}));
              assert.ok(geometry.page<=geometry.viewport+1,JSON.stringify(geometry));
              assert.ok(geometry.dates.every(x=>x.right<=x.parentRight+1),JSON.stringify(geometry));
              if(route==='momo-confirmation'){
                assert.ok(await page.getByText('Waiting to confirm',{exact:true}).last().isVisible());
                assert.ok(await page.getByTestId(/^momo-confirm-row-/).first().isVisible());
                await page.getByRole('button',{name:'Review',exact:true}).first().click();
                await page.getByRole('heading',{name:'Review MoMo payment'}).waitFor();
                await page.getByRole('button',{name:'Close',exact:true}).last().click();
              }
              if(route==='cash-drawer'){
                await page.getByText('Cash added or corrected',{exact:true}).click();
                await page.getByText('Synthetic top-up',{exact:true}).waitFor();
              }
              results.push({route,width,values,geometry});
            }
          }
        } finally {await context.close();}
      }
    }
    writeFileSync(`${folder}/results.json`,JSON.stringify(results,null,2));
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
