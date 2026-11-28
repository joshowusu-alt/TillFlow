/* Real POS and customer display, disposable CI SQLite only. */
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { chromium } = require('playwright');
const { openGuardedPrismaClient } = require('./lib/guarded-prisma.cjs');
const { login } = require('./report-owner-simplification-evidence.cjs');
const { expect } = require('@playwright/test');

async function main() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.DATABASE_URL, 'file:./ci-customer-screen.db');
  const base = 'http://localhost:6200';
  const { prisma: db } = await openGuardedPrismaClient();
  const browser = await chromium.launch();
  mkdirSync('tmp/customer-screen', { recursive: true });
  try {
    const owner = await db.user.findUniqueOrThrow({ where: { email:'owner@store.com' } });
    const store = await db.store.findFirstOrThrow({ where: { businessId:owner.businessId } });
    const unit = await db.unit.findFirstOrThrow();
    const product = await db.product.create({data:{businessId:owner.businessId,name:'Customer screen rice',barcode:'QA-CS-RICE',sellingPriceBasePence:1000,defaultCostBasePence:500,isTaxable:false,productUnits:{create:{unitId:unit.id,isBaseUnit:true,conversionToBase:1}}}});
    await db.inventoryBalance.create({data:{storeId:store.id,productId:product.id,qtyOnHandBase:50,avgCostBasePence:500,knownValuePence:25000,unvaluedQtyBase:0}});
    const modes=['TOTAL_ONLY','TOTAL_AND_CHANGE','FULL_LIST'];
    const tills=[];
    for(const mode of modes){
      const till=await db.till.create({data:{storeId:store.id,name:'Display '+mode,customerScreenEnabled:true,customerScreenMode:mode}});
      await db.shift.create({data:{tillId:till.id,userId:owner.id,status:'OPEN',openingCashPence:0,expectedCashPence:0,openKey:till.id}});
      tills.push(till);
    }
    for(const [i,mode] of modes.entries()){
      const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
      await context.route('**/*',r=>r.request().url().startsWith(base+'/')||r.request().url().startsWith('data:')?r.continue():r.abort());
      try{
        const page=await context.newPage();
        page.setDefaultTimeout(30000);
        await login(page,base,{email:'owner@store.com',password:'Pass1234!'});
        if(i===0){
          await page.goto(base+'/settings');
          await page.getByText('Tills & drawers',{exact:true}).click();
          const form=page.locator('form').filter({has:page.getByLabel('Customer screen for Display TOTAL_ONLY')});
          const enabled=form.locator('select[name=enabled]'), displayMode=form.locator('select[name=mode]');
          await enabled.selectOption('false');
          await expect(displayMode).toBeDisabled();
          await expect(form.getByText('Turn the customer screen on to choose this.')).toBeVisible();
          await enabled.selectOption('true');
          await displayMode.selectOption('FULL_LIST');
          await form.getByRole('button',{name:'Save customer screen',exact:true}).click();
          await expect(form.getByRole('status')).toHaveText('Saved');
          await expect(enabled).toHaveValue('true');
          await expect(displayMode).toHaveValue('FULL_LIST');
          await form.screenshot({path:'tmp/customer-screen/settings-after-save.png'});
          await displayMode.selectOption('TOTAL_ONLY');
          await form.getByRole('button',{name:'Save customer screen',exact:true}).click();
          await expect(form.getByRole('status')).toHaveText('Saved');
          await expect(displayMode).toHaveValue('TOTAL_ONLY');
        }
        await page.goto(base+'/pos?till='+tills[i].id);
        const open=page.getByRole('button',{name:'Open customer screen',exact:true});
        await open.waitFor();
        const popupEvent=context.waitForEvent('page');
        await open.click();
        const screen=await popupEvent;
        await screen.getByText('Welcome',{exact:true}).waitFor();
        const search=page.getByPlaceholder(/scan barcode/i);
        async function add(){
          await search.fill('QA-CS-RICE');
          await search.press('Enter');
        }
        const total=screen.locator('[data-customer-total]');
        await add();
        await expect(total).toHaveText('GH₵10.00');
        // A real second scan must be outside the existing 300ms duplicate-scan guard.
        await page.waitForTimeout(350);
        await add();
        await expect(total).toHaveText('GH₵20.00');
        for(const [width,height] of [[800,480],[1024,600],[1280,800],[1920,1080]]){
          await screen.setViewportSize({width,height});
          await expect(total).toBeVisible();
          const geometry=await screen.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,total:document.querySelector('[data-customer-total]').getBoundingClientRect().bottom,height:innerHeight}));
          assert.ok(geometry.scroll<=geometry.width+1&&geometry.total<=geometry.height,JSON.stringify(geometry));
          assert.equal(await screen.getByText('Customer screen rice',{exact:true}).count(),mode==='FULL_LIST'?1:0);
          assert.equal(await screen.getByText('Amount paid',{exact:true}).count(),0);
          await screen.screenshot({path:`tmp/customer-screen/${mode}-${width}x${height}.png`});
        }
        for(const [width,height] of [[800,480],[1280,800]]){
          await screen.setViewportSize({width,height});
          const tender=page.locator('#pos-cash-tendered');
          await tender.fill('');
          await expect(screen.getByText('Amount paid',{exact:true})).toHaveCount(0);
          await tender.fill('8');
          if(mode!=='TOTAL_ONLY'){
            await expect(screen.getByText('Amount paid',{exact:true}).locator('..')).toContainText('GH₵8.00');
            await expect(screen.getByText('Change due',{exact:true}).locator('..')).toContainText('GH₵0.00');
          }
          await tender.fill('30');
          await expect(total).toHaveText('GH₵20.00');
          if(mode==='TOTAL_ONLY'){
            await expect(screen.getByText('Amount paid',{exact:true})).toHaveCount(0);
            await expect(screen.getByText('Change due',{exact:true})).toHaveCount(0);
          } else {
            await expect(screen.getByText('Amount paid',{exact:true}).locator('..')).toContainText('GH₵30.00');
            await expect(screen.getByText('Change due',{exact:true}).locator('..')).toContainText('GH₵10.00');
          }
          const geometry=await screen.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,footer:document.querySelector('footer').getBoundingClientRect().bottom,height:innerHeight}));
          assert.ok(geometry.scroll<=geometry.width+1&&geometry.footer<=geometry.height,JSON.stringify(geometry));
          await screen.screenshot({path:`tmp/customer-screen/${mode}-cash-typed-${width}x${height}.png`});
          await tender.fill('');
          await expect(screen.getByText('Amount paid',{exact:true})).toHaveCount(0);
        }
        const discount=page.locator('details').filter({hasText:'Order discount'});
        await discount.locator('summary').click();
        await discount.locator('select').first().selectOption('AMOUNT');
        await discount.locator('input[type=number]').first().fill('1');
        await expect(total).toHaveText('GH₵19.00');
        await discount.locator('select').first().selectOption('NONE');
        await expect(total).toHaveText('GH₵20.00');
        await page.getByRole('button',{name:'Remove Customer screen rice',exact:true}).click();
        await expect(screen.getByText('Welcome',{exact:true})).toBeVisible();
        for(const [width,height] of [[800,480],[1024,600],[1280,800],[1920,1080]]){
          await screen.setViewportSize({width,height});
          await add();
          await expect(total).toHaveText('GH₵10.00');
          await page.locator('#pos-cash-tendered').fill('20');
          await page.getByRole('button',{name:/Complete (Cash )?Sale/i}).first().click();
          await expect(screen.getByText('Thank you',{exact:true})).toBeVisible({timeout:30000});
          await expect(total).toHaveText('GH₵10.00');
          if(mode==='TOTAL_ONLY') assert.equal(await screen.getByText('Change due',{exact:true}).count(),0);
          else {
            await expect(screen.getByText('Change due',{exact:true}).locator('..')).toContainText('GH₵10.00');
            await expect(screen.getByText('Amount paid',{exact:true}).locator('..')).toContainText('GH₵20.00');
          }
          await screen.screenshot({path:`tmp/customer-screen/${mode}-thank-you-${width}x${height}.png`});
          await expect(screen.getByText('Welcome',{exact:true})).toBeVisible({timeout:10000});
        }
        console.log('PASS',mode,'live add/remove/discount/payment/idle and four viewport sizes');
      }finally{await context.close();}
    }
  }finally{await browser.close();await db.$disconnect();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
