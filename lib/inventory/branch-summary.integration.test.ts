import { expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { branchInventorySummary, readBranchInventorySummary, countFilteredInventory, readFilteredInventoryPage, inventoryNameFilter, inventorySearchFilter } from './branch-summary';

it('aggregates a complete demo branch and pages filtered matches in the database', async () => {
  const business = await prisma.business.create({ data: { name: 'Mobile inventory count · Demo', isDemo: true } });
  try {
    const main = await prisma.store.create({ data: { businessId: business.id, name: 'Main branch' } });
    const second = await prisma.store.create({ data: { businessId: business.id, name: 'Second branch' } });
    const products = await Promise.all(Array.from({ length: 60 }, (_, i) => prisma.product.create({
      data: { businessId: business.id, name: 'Demo product ' + String(i).padStart(2, '0'), sellingPriceBasePence: 200, defaultCostBasePence: 100, reorderPointBase: 2 },
    })));
    await prisma.inventoryBalance.createMany({ data: products.flatMap((p, i) => i === 57 ? [] : [{ storeId: main.id, productId: p.id, qtyOnHandBase: i >= 30 && i <= 56 ? 1 : 8, avgCostBasePence: i === 59 ? 120 : 100 }]) });
    await prisma.inventoryBalance.createMany({ data: products.map(p => ({ storeId: second.id, productId: p.id, qtyOnHandBase: 8, avgCostBasePence: 100 })) });
    const scope = { businessId: business.id, storeId: main.id, category: 'SUPERMARKET' };
    const reference = branchInventorySummary(scope.category, await prisma.product.findMany({ where: { businessId: business.id, active: true }, include: { foodDish: true, inventoryBalances: { where: { storeId: main.id } } } }));
    expect(await readBranchInventorySummary(prisma, scope)).toEqual({ products: reference.products, low: 27, out: 1, cost: 1 });
    expect(await countFilteredInventory(prisma, scope, 'low', '')).toBe(27);
    const first = await readFilteredInventoryPage(prisma, scope, 'low', '', 0, 25);
    const next = await readFilteredInventoryPage(prisma, scope, 'low', '', 25, 25);
    expect(first).toEqual(products.slice(30, 55).map(p => p.id));
    expect(next).toEqual(products.slice(55, 57).map(p => p.id));
    expect(await readBranchInventorySummary(prisma, scope)).toEqual({ products: 60, low: 27, out: 1, cost: 1 });
    expect(await countFilteredInventory(prisma, scope, 'low', 'PRODUCT 55')).toBe(1);
    expect(await prisma.product.count({ where: { businessId: business.id, name: inventoryNameFilter('PRODUCT 55') } })).toBe(1);
    await prisma.product.update({ where: { id: products[55].id }, data: { barcode: '001234567890' } });
    await prisma.productBarcode.create({ data: { businessId: business.id, productId: products[55].id, code: '000987654321' } });
    for (const code of ['001234567890', '000987654321']) {
      expect(await prisma.product.count({ where: { businessId: business.id, ...inventorySearchFilter(code) } })).toBe(1);
      expect(await countFilteredInventory(prisma, scope, 'low', code)).toBe(1);
      expect(await readFilteredInventoryPage(prisma, scope, 'low', code, 0, 25)).toEqual([products[55].id]);
      expect(await countFilteredInventory(prisma, { ...scope, storeId: second.id }, 'low', code)).toBe(0);
    }
    expect(await readFilteredInventoryPage(prisma, scope, 'out', '', 0, 25)).toEqual([products[57].id]);
    expect(await readBranchInventorySummary(prisma, { ...scope, storeId: second.id })).toEqual({ products: 60, low: 0, out: 0, cost: 0 });
    await prisma.foodDish.create({ data: { businessId: business.id, productId: products[57].id } });
    expect(await readBranchInventorySummary(prisma, { ...scope, category: 'FOOD_DISHES' })).toEqual({ products: 60, low: 27, out: 0, cost: 1 });
  } finally {
    await prisma.foodDish.deleteMany({ where: { businessId: business.id } });
    await prisma.inventoryBalance.deleteMany({ where: { product: { businessId: business.id } } });
    await prisma.product.deleteMany({ where: { businessId: business.id } });
    await prisma.store.deleteMany({ where: { businessId: business.id } });
    await prisma.business.delete({ where: { id: business.id } });
    await prisma.$disconnect();
  }
});
