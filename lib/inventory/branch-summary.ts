import { inventoryAvailability } from '@/lib/food/inventory-presentation';

type Product = {
  id: string;
  defaultCostBasePence: number;
  reorderPointBase: number;
  foodDish: { stockMode: string; soldOut: boolean; lowAt: number } | null;
  inventoryBalances: { qtyOnHandBase: number; avgCostBasePence: number | null }[];
};

export type InventoryFilter = 'low' | 'out' | 'cost';

/** Input is the active catalogue with balances scoped to exactly one branch.
 * Use the same availability rules as the displayed rows; never count from a page. */
export function branchInventorySummary(category: string | null | undefined, products: Product[]) {
  const ids: Record<InventoryFilter, string[]> = { low: [], out: [], cost: [] };
  for (const product of products) {
    const balance = product.inventoryBalances[0];
    const availability = inventoryAvailability(category, product.foodDish, balance?.qtyOnHandBase ?? 0, product.reorderPointBase);
    if (availability.dish) continue;
    if (availability.isOut) ids.out.push(product.id);
    else if (availability.isLow) ids.low.push(product.id);
    if (balance?.avgCostBasePence != null && balance.avgCostBasePence !== product.defaultCostBasePence) ids.cost.push(product.id);
  }
  return { products: products.length, low: ids.low.length, out: ids.out.length, cost: ids.cost.length, ids };
}
