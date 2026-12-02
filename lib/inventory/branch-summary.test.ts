import { describe, expect, it } from 'vitest';
import { branchInventorySummary } from './branch-summary';

describe('branch inventory summary', () => {
  it('includes low, missing-balance and cost-review products beyond the first 25 products', () => {
    const products = Array.from({ length: 60 }, (_, i) => ({
      id: String(i),
      defaultCostBasePence: 100,
      reorderPointBase: 2,
      foodDish: null,
      inventoryBalances: i === 57 ? [] : [{ qtyOnHandBase: i === 58 ? 1 : 8, avgCostBasePence: i === 59 ? 120 : 100 }],
    }));
    expect(branchInventorySummary('SUPERMARKET', products)).toEqual({
      products: 60, low: 1, out: 1, cost: 1,
      ids: { low: ['58'], out: ['57'], cost: ['59'] },
    });
  });
});
