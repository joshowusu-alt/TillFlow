import { inventoryAvailability } from '@/lib/food/inventory-presentation';
import { isFoodBusiness } from '@/lib/food/business';
import { Prisma, type PrismaClient } from '@prisma/client';
import { isSqliteRuntimeEnv } from '@/lib/database-runtime';

/** SQLite's LIKE is case-insensitive for ASCII names and its Prisma client rejects mode. */
export function inventoryNameFilter(search: string, sqlite = isSqliteRuntimeEnv(process.env)) {
  return { contains: search, ...(sqlite ? {} : { mode: 'insensitive' as const }) };
}

export function inventorySearchFilter(search: string): Prisma.ProductWhereInput {
  return { OR: [{ name: inventoryNameFilter(search) }, { barcode: search }, { barcodes: { some: { code: search } } }] };
}

type Product = {
  id: string;
  defaultCostBasePence: number;
  reorderPointBase: number;
  foodDish: { stockMode: string; soldOut: boolean; lowAt: number } | null;
  inventoryBalances: { qtyOnHandBase: number; avgCostBasePence: number | null }[];
};

export type InventoryFilter = 'low' | 'out' | 'cost';

type ReadClient = Pick<PrismaClient, '$queryRaw'>;
type Scope = { businessId: string; storeId: string; category?: string | null };

function predicates(scope: Scope) {
  const ordinary = isFoodBusiness(scope.category) ? Prisma.sql`dish."id" IS NULL` : Prisma.sql`1 = 1`;
  const qty = Prisma.sql`COALESCE(b."qtyOnHandBase", 0)`;
  return {
    low: Prisma.sql`(${ordinary} AND ${qty} > 0 AND p."reorderPointBase" > 0 AND ${qty} <= p."reorderPointBase")`,
    out: Prisma.sql`(${ordinary} AND ${qty} <= 0)`,
    cost: Prisma.sql`(${ordinary} AND b."avgCostBasePence" IS NOT NULL AND b."avgCostBasePence" <> p."defaultCostBasePence")`,
  };
}

function scopedProducts(scope: Scope) {
  return Prisma.sql`FROM "Product" p
    LEFT JOIN "InventoryBalance" b ON b."productId" = p."id" AND b."storeId" = ${scope.storeId}
    LEFT JOIN "FoodDish" dish ON dish."productId" = p."id"
    WHERE p."businessId" = ${scope.businessId} AND p."active" = ${true}`;
}

type Counts = { products: bigint; low: bigint; out: bigint; cost: bigint };

/** The unique (storeId, productId) balance and unique dish productId prevent join fan-out.
 * Conditional aggregation returns one row regardless of catalogue size or pagination. */
export async function readBranchInventorySummary(db: ReadClient, scope: Scope) {
  const { low, out, cost } = predicates(scope);
  const [row] = await db.$queryRaw<Counts[]>(Prisma.sql`
    SELECT COUNT(*) AS "products",
      COUNT(CASE WHEN ${low} THEN 1 END) AS "low",
      COUNT(CASE WHEN ${out} THEN 1 END) AS "out",
      COUNT(CASE WHEN ${cost} THEN 1 END) AS "cost"
    ${scopedProducts(scope)}
  `);
  return { products: Number(row.products), low: Number(row.low), out: Number(row.out), cost: Number(row.cost) };
}

function filteredScope(scope: Scope, filter: InventoryFilter, search: string) {
  // Match the catalogue's case-insensitive contains search without treating literal
  // percent/underscore/backslash characters as extra wildcard operators.
  const escaped = search.replace(/[\\%_]/g, char => '\\' + char);
  return Prisma.sql`${scopedProducts(scope)} AND ${predicates(scope)[filter]}
    ${search ? Prisma.sql`AND (LOWER(p."name") LIKE LOWER(${'%' + escaped + '%'}) ESCAPE '\\'
      OR p."barcode" = ${search}
      OR EXISTS (SELECT 1 FROM "ProductBarcode" code WHERE code."productId" = p."id" AND code."businessId" = p."businessId" AND code."code" = ${search}))` : Prisma.empty}`;
}

export async function countFilteredInventory(db: ReadClient, scope: Scope, filter: InventoryFilter, search: string) {
  const [row] = await db.$queryRaw<{ count: bigint }[]>(Prisma.sql`SELECT COUNT(*) AS "count" ${filteredScope(scope, filter, search)}`);
  return Number(row.count);
}

export async function readFilteredInventoryPage(db: ReadClient, scope: Scope, filter: InventoryFilter, search: string, skip: number, take: number) {
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT p."id" AS "id" ${filteredScope(scope, filter, search)}
    ORDER BY p."name", p."id" LIMIT ${take} OFFSET ${skip}`);
  return rows.map(row => row.id);
}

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
