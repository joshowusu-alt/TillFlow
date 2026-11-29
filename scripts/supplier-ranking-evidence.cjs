/* Authenticated supplier-only evidence, disposable CI SQLite only. */
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');
const { openGuardedPrismaClient } = require('./lib/guarded-prisma.cjs');
const { login } = require('./report-owner-simplification-evidence.cjs');
const bcrypt = require('bcryptjs');
const { randomUUID } = require('node:crypto');

async function main() {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.DATABASE_URL,'file:./ci-supplier-ranking.db');
  const {prisma:db}=await openGuardedPrismaClient();
  const browser=await chromium.launch();
  const base='http://localhost:6200';
  mkdirSync('tmp/supplier-ranking',{recursive:true});
  try {
    const email=`ranking-${randomUUID()}@example.invalid`,password=randomUUID();
    const business=await db.business.create({data:{name:'Synthetic supplier ranking',currency:'GHS',timezone:'Africa/Accra',plan:'PRO',selectedPlan:'PRO',planStatus:'ACTIVE',subscriptionStatus:'PAID_ACTIVE',firstPaymentAt:new Date('2026-01-01'),currentPeriodEndsAt:new Date('2030-01-01'),onboardingCompletedAt:new Date(),guidedSetup:false}});
    const businessId=business.id;
    const owner=await db.user.create({data:{businessId,name:'Evidence Owner',email,passwordHash:await bcrypt.hash(password,10),role:'OWNER'}});
    const store=await db.store.create({data:{businessId,name:'Evidence branch',isMainStore:true}});
    const org=await db.organization.create({data:{businessId,name:business.name}});
    await db.branch.create({data:{businessId,organizationId:org.id,storeId:store.id,name:store.name,code:'QA'}});
    const till=await db.till.create({data:{storeId:store.id,name:'Evidence till'}});
    const unit=await db.unit.create({data:{name:'Evidence unit',pluralName:'Evidence units'}});
    const values=[350700,286000,131500,131500,72970,112800,64600,69400];
    // Explicitly long and duplicate names; identity must use supplier id.
    const names=['Belle Abundance Supply','Perez Dome','Agyinasare Books','Ministry Pastors Christian Bookshop and Distribution','Steps to Christ Ent.','Wholesale partner','Wholesale partner','Regional supplies'];
    const ids=[];
    for(let i=0;i<values.length;i++){
      const value=values[i];
      // Duplicate display names are covered in unit tests; SQLite requires unique supplier names per business.
      const supplier=await db.supplier.create({data:{businessId,name:i===6?'Wholesale partner 2':names[i]}});
      ids.push(supplier.id);
      const product=await db.product.create({data:{businessId,name:`Evidence product ${i}`,preferredSupplierId:supplier.id,sellingPriceBasePence:value,defaultCostBasePence:100,productUnits:{create:{unitId:unit.id,isBaseUnit:true,conversionToBase:1}}}});
      await db.salesInvoice.create({data:{businessId,storeId:store.id,tillId:till.id,cashierUserId:owner.id,transactionNumber:`RANK-${i}`,paymentStatus:'PAID',subtotalPence:value,vatPence:0,totalPence:value,createdAt:new Date('2026-11-15T12:00:00Z'),lines:{create:{productId:product.id,unitId:unit.id,qtyBase:1,qtyInUnit:1,unitPricePence:value,lineSubtotalPence:value,lineVatPence:0,lineTotalPence:value,lineCostPence:100,costBasis:'INVENTORY_VALUE_V1'}}}});
    }
    const total=values.reduce((a,b)=>a+b,0);
    const ordered=values.map((value,i)=>({value,id:ids[i]})).sort((a,b)=>b.value-a.value);
    const format=n=>`GH₵${(n/100).toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
    for(const width of [320,390,768,1024,1440]){
      const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
      await context.route('**/*',r=>r.request().url().startsWith(base+'/')||r.request().url().startsWith('data:')?r.continue():r.abort());
      const page=await context.newPage();
      await login(page,base,{email,password});
      await page.goto(`${base}/reports/sales-by-supplier?period=custom&from=2026-11-01&to=2026-11-29&storeId=${store.id}`);
      const chart=page.locator('[data-supplier-ranking]');
      await expect(chart).toBeVisible();
      const top=chart.locator('[data-supplier-ranking-list] > ul > li');
      await expect(top).toHaveCount(5);
      const doughnut=chart.locator('[data-supplier-doughnut]');
      await expect(doughnut).toBeVisible();
      await expect(doughnut.locator('[data-supplier-doughnut-total]')).toHaveText(format(total));
      assert.deepEqual(await top.evaluateAll(rows=>rows.map(r=>Number(r.dataset.supplierValue))),ordered.slice(0,5).map(r=>r.value));
      for(let i=0;i<5;i++){
        await expect(top.nth(i)).toContainText(format(ordered[i].value));
        await expect(top.nth(i)).toContainText(`${(ordered[i].value/total*100).toFixed(1)}%`);
        assert.ok((await top.nth(i).locator('a').getAttribute('href')).includes('supplierId='+ordered[i].id));
      }
      const other=chart.locator('[data-supplier-other]');
      await expect(other).toContainText(format(ordered.slice(5).reduce((s,r)=>s+r.value,0)));
      assert.equal(await chart.locator('details').evaluate(e=>e.open),false);
      assert.deepEqual(await doughnut.locator('circle').evaluateAll(slices=>slices.map(s=>Number(s.getAttribute('data-supplier-slice-value')))),[...ordered.slice(0,5).map(r=>r.value),ordered.slice(5).reduce((s,r)=>s+r.value,0)]);
      const geometry=await chart.evaluate(e=>{const d=e.querySelector('[data-supplier-doughnut]').getBoundingClientRect(),l=e.querySelector('[data-supplier-ranking-list]').getBoundingClientRect();return {width:e.clientWidth,scroll:e.scrollWidth,height:e.getBoundingClientRect().height,viewport:innerWidth,page:document.documentElement.scrollWidth,rows:[...e.querySelectorAll('[data-supplier-ranking-list] > ul > li')].map(r=>r.getBoundingClientRect().height),doughnut:{left:d.left,right:d.right,top:d.top,bottom:d.bottom,width:d.width},ranking:{left:l.left,top:l.top}}});
      assert.ok(geometry.scroll<=geometry.width+1&&geometry.page<=geometry.viewport+1,JSON.stringify(geometry));
      assert.ok(geometry.rows.every(h=>h<=80),JSON.stringify(geometry));
      assert.ok(geometry.doughnut.width<=176 && (width<640?geometry.doughnut.bottom<=geometry.ranking.top+1:geometry.doughnut.right<=geometry.ranking.left+1),JSON.stringify(geometry));
      await chart.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
      await expect.poll(()=>chart.evaluate(e=>e.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);
      await chart.screenshot({path:`tmp/supplier-ranking/ranking-${width}.png`,animations:'disabled'});
      await other.click();
      await expect(chart.locator('details')).toHaveJSProperty('open',true);
      const all=chart.locator('[data-supplier-ranking-row]');
      await expect(all).toHaveCount(values.length);
      assert.equal(await all.evaluateAll(rows=>rows.reduce((sum,row)=>sum+Number(row.dataset.supplierValue),0)),total);
      if(width===390){
        await chart.screenshot({path:'tmp/supplier-ranking/expanded-390.png',animations:'disabled'});
        const link=chart.locator('details li a').first();
        const href=await link.getAttribute('href');
        assert.ok(href.includes('storeId='+store.id)&&href.includes('from=2026-11-01')&&href.includes('to=2026-11-29'));
        await link.click();
        await expect(page.getByRole('heading',{name:'Linked products sold'})).toBeVisible();
      }
      console.log('PASS ranked supplier layout and exact values',width,JSON.stringify(geometry));
      await context.close();
    }
  }finally{await browser.close();await db.$disconnect();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
