import { purchasedStockOnly } from '@/lib/food/business';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { ReportReadOnlyBanner } from '@/components/reports/ReportSurfaceDenial';
import { openLiveReport } from '@/lib/entitlements/live-report';
import { resolveSoleOrSelectedStoreId } from '@/lib/reliability/selected-store';
import { formatMixedUnit, getPrimaryPackagingUnit } from '@/lib/units';
import Badge from '@/components/Badge';
import EmptyState from '@/components/EmptyState';
import ReportsDestinationHead from '@/components/reports/ReportsDestinationHead';
import Pagination from '@/components/Pagination';
import ReportActionGroup from '@/components/reports/ReportActionGroup';
import ReportSectionHeader from '@/components/reports/ReportSectionHeader';
import { markAsOrdered } from '@/app/actions/reorder';
import AdvancedModeNotice from '@/components/AdvancedModeNotice';
import { getFeatures } from '@/lib/features';
import { measureServerOperation, PERFORMANCE_THRESHOLDS_MS } from '@/lib/observability';

type QueryParams = {
  days?: string;
  lead?: string;
  storeId?: string;
  group?: string;
  page?: string;
  pageSize?: string;
};

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

const urgencyTone = {
  URGENT: 'danger' as const,
  SOON: 'warn' as const,
  PLAN: 'info' as const,
  OK: 'success' as const,
};

export default async function ReorderSuggestionsPage(
  props: {
    searchParams: Promise<QueryParams>;
  }
) {
  const searchParams = await props.searchParams;
  const opened = await openLiveReport({
    surfaceId: 'reorder_suggestions',
    search: searchParams,
  });
  if (!opened.ok) return opened.denial;
  const { business } = opened;
  if (opened.branch.kind !== 'stores') notFound();

  const lookbackDays = Math.min(Math.max(parseInt(searchParams.days ?? '14', 10) || 14, 7), 90);
  const leadDays = Math.min(Math.max(parseInt(searchParams.lead ?? '7', 10) || 7, 1), 30);
  const groupBySupplier = searchParams.group === 'supplier';
  const requestedPageSize = parseInt(searchParams.pageSize ?? '20', 10) || 20;
  const pageSize = PAGE_SIZE_OPTIONS.includes(requestedPageSize as 10 | 20 | 50) ? requestedPageSize : 20;
  const page = Math.max(1, parseInt(searchParams.page ?? '1', 10) || 1);

  const stores = await measureServerOperation(
    'report.reorder-suggestions.stores-load',
    () => prisma.store.findMany({
      where: { businessId: business.id },
      select: { id: true, name: true },
      orderBy: { name: 'asc' }
    }),
    {
      businessId: business.id,
      storeId: searchParams.storeId ?? 'unselected',
      route: '/reports/reorder-suggestions',
      cacheState: 'uncached-page-load',
    },
    { thresholdMs: PERFORMANCE_THRESHOLDS_MS.route, operationType: 'report' },
  );

  const selectedStoreId = opened.branch.selected;
  const storeFilter = selectedStoreId === 'ALL' ? { in: opened.branch.storeIds } : selectedStoreId;
  if (!selectedStoreId) {
    return (
      <div className="space-y-6">
        <ReportsDestinationHead
          title="Reorder Suggestions"
          periodLabel="Products that may need restocking based on recent sales and current stock."
        />
        <div className="card p-3.5 sm:p-4">
          <form className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div>
              <label className="label">Branch</label>
              <select name="storeId" className="input" defaultValue="">
                <option value="">Select a branch</option>
                {stores.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Sales from the last (days)</label>
              <input name="days" type="number" min={7} max={90} className="input" defaultValue={lookbackDays} />
            </div>
            <div>
              <label className="label">Supplier delivery time (days)</label>
              <input name="lead" type="number" min={1} max={30} className="input" defaultValue={leadDays} />
            </div>
            <div className="flex items-end">
              <button className="btn-primary w-full">Recalculate</button>
            </div>
          </form>
        </div>
        <div className="card p-6">
          <EmptyState
            icon="box"
            title="Select a branch"
            subtitle="Choose a branch before viewing or marking reorder suggestions."
          />
        </div>
      </div>
    );
  }

  const since = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000);

  const [products, salesLines, pendingOrders] = await measureServerOperation(
    'report.reorder-suggestions.load',
    () => Promise.all([
      prisma.product.findMany({
        where: { ...purchasedStockOnly, businessId: business.id, active: true },
        select: {
          id: true,
          name: true,
          reorderPointBase: true,
          preferredSupplierId: true,
          preferredSupplier: { select: { id: true, name: true } },
          productUnits: {
            select: {
              isBaseUnit: true,
              conversionToBase: true,
              unit: { select: { name: true, pluralName: true } }
            }
          },
          inventoryBalances: {
            where: { storeId: storeFilter },
            select: { qtyOnHandBase: true }
          }
        }
      }),
      prisma.salesInvoiceLine.findMany({
        where: {
          salesInvoice: {
            businessId: business.id,
            storeId: storeFilter,
            createdAt: { gte: since },
            paymentStatus: { notIn: ['RETURNED', 'VOID'] }
          }
        },
        select: { productId: true, qtyBase: true }
      }),
      prisma.reorderAction.findMany({
        where: {
          businessId: business.id,
          storeId: storeFilter,
          status: 'ORDERED',
        },
        select: { productId: true, qtyBase: true, orderedAt: true },
      }),
    ]),
    {
      businessId: business.id,
      storeId: selectedStoreId,
      route: '/reports/reorder-suggestions',
      page,
      pageSize,
      cacheState: 'uncached-page-load',
    },
    { thresholdMs: PERFORMANCE_THRESHOLDS_MS.report, operationType: 'report' },
  );

  const soldByProduct = new Map<string, number>();
  for (const line of salesLines) {
    soldByProduct.set(line.productId, (soldByProduct.get(line.productId) ?? 0) + line.qtyBase);
  }

  const pendingByProduct = new Map<string, { qty: number; date: Date }>();
  for (const order of pendingOrders) {
    const existing = pendingByProduct.get(order.productId);
    pendingByProduct.set(order.productId, {
      qty: (existing?.qty ?? 0) + order.qtyBase,
      date: existing?.date && existing.date > order.orderedAt ? existing.date : order.orderedAt,
    });
  }

  const suggestions = products
    .map((product) => {
      const soldQty = soldByProduct.get(product.id) ?? 0;
      const avgDailyDemand = soldQty / lookbackDays;
      const onHand = product.inventoryBalances[0]?.qtyOnHandBase ?? 0;
      const safetyStock = product.reorderPointBase;
      const reorderTarget = Math.ceil(avgDailyDemand * leadDays + safetyStock);
      const suggestedQty = Math.max(reorderTarget - onHand, 0);
      const daysOfCover = avgDailyDemand > 0 ? onHand / avgDailyDemand : Number.POSITIVE_INFINITY;

      const baseUnit = product.productUnits.find((unit) => unit.isBaseUnit);
      const packaging = getPrimaryPackagingUnit(
        product.productUnits.map((unit) => ({
          conversionToBase: unit.conversionToBase,
          unit: unit.unit
        }))
      );

      const onHandLabel = formatMixedUnit({
        qtyBase: onHand,
        baseUnit: baseUnit?.unit.name ?? 'unit',
        baseUnitPlural: baseUnit?.unit.pluralName,
        packagingUnit: packaging?.unit.name,
        packagingUnitPlural: packaging?.unit.pluralName,
        packagingConversion: packaging?.conversionToBase
      });

      const suggestionLabel = formatMixedUnit({
        qtyBase: suggestedQty,
        baseUnit: baseUnit?.unit.name ?? 'unit',
        baseUnitPlural: baseUnit?.unit.pluralName,
        packagingUnit: packaging?.unit.name,
        packagingUnitPlural: packaging?.unit.pluralName,
        packagingConversion: packaging?.conversionToBase
      });

      const urgency =
        suggestedQty === 0
          ? 'OK'
          : daysOfCover <= leadDays
          ? 'URGENT'
          : daysOfCover <= leadDays * 2
          ? 'SOON'
          : 'PLAN';

      const pending = pendingByProduct.get(product.id);

      return {
        id: product.id,
        name: product.name,
        soldQty,
        avgDailyDemand,
        onHand,
        onHandLabel,
        reorderTarget,
        suggestedQty,
        suggestionLabel,
        daysOfCover,
        urgency: urgency as 'URGENT' | 'SOON' | 'PLAN' | 'OK',
        supplierName: product.preferredSupplier?.name ?? null,
        supplierId: product.preferredSupplierId,
        pendingQty: pending?.qty ?? 0,
      };
    })
    .filter((row) => row.suggestedQty > 0 || row.onHand <= 0 || row.onHand <= row.reorderTarget)
    .sort((a, b) => b.suggestedQty - a.suggestedQty)
    .slice(0, 200);

  const totalSuggestions = suggestions.length;
  const totalPages = Math.max(1, Math.ceil(totalSuggestions / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pagedSuggestions = suggestions.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Group by supplier if requested
  const supplierGroups = groupBySupplier
    ? Array.from(
        pagedSuggestions.reduce((acc, item) => {
          const key = item.supplierName ?? 'Unassigned';
          if (!acc.has(key)) acc.set(key, []);
          acc.get(key)!.push(item);
          return acc;
        }, new Map<string, typeof suggestions>())
      ).sort(([a], [b]) => a.localeCompare(b))
    : null;

  const baseSearchParams = `days=${lookbackDays}&lead=${leadDays}&storeId=${selectedStoreId}&pageSize=${pageSize}`;

  return (
    <div className="space-y-6">
      <ReportsDestinationHead
        title="Reorder Suggestions"
        periodLabel="Products that may need restocking based on recent sales and current stock."
        actions={
          <ReportActionGroup>
            <a
              href={`?${baseSearchParams}&group=${groupBySupplier ? '' : 'supplier'}`}
              className={`flex w-full justify-center rounded-lg px-3 py-2 text-sm font-medium transition-colors sm:w-auto sm:py-1.5 ${
                groupBySupplier ? 'bg-accent text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {groupBySupplier ? 'Grouped by Supplier' : 'Group by Supplier'}
            </a>
          </ReportActionGroup>
        }
      />

      <section className="rounded-2xl border border-blue-100 bg-blue-50/70 px-4 py-3 text-sm leading-relaxed text-blue-900 shadow-sm">
        <p className="font-semibold">Use these suggestions as a guide before placing supplier orders.</p>
        <details className="mt-1">
          <summary className="cursor-pointer font-semibold">How this works</summary>
        <p className="mt-1">
          TillFlow does not order stock automatically. Suggested quantities are based on recent sales, current stock,
          supplier lead time, and backup stock.
        </p>
        <p className="mt-2 text-xs text-blue-800/80">
          Formula guide: recent average daily sales x supplier lead time + backup stock, compared with current stock.
        </p>
        </details>
      </section>

      <div className="card p-3.5 sm:p-4">
        <form className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div>
            <label className="label">Branch</label>
            <select name="storeId" className="input" defaultValue={selectedStoreId}>
              {stores.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Sales from the last (days)</label>
            <p className="mb-1 text-xs text-slate-600">Sales from the last {lookbackDays} days</p>
            <input name="days" type="number" min={7} max={90} className="input" defaultValue={lookbackDays} />
          </div>
          <div>
            <label className="label">Supplier delivery time (days)</label>
            <input name="lead" type="number" min={1} max={30} className="input" defaultValue={leadDays} />
          </div>
          <div className="flex items-end">
            <button className="btn-primary w-full">Recalculate</button>
          </div>
          {groupBySupplier && <input type="hidden" name="group" value="supplier" />}
        </form>
      </div>

      {suggestions.length === 0 ? (
        <div className="card p-6">
          <EmptyState
            icon="check"
            title="No reorder suggestions right now."
            subtitle="When products start running low based on recent sales and stock levels, TillFlow will show them here."
          />
        </div>
      ) : supplierGroups ? (
        <div className="space-y-6">
          {supplierGroups.map(([supplierName, items]) => (
            <div key={supplierName} className="card overflow-hidden p-4 sm:p-6">
              <ReportSectionHeader
                title={supplierName}
                trailing={<Badge tone="neutral">{items.length} item{items.length !== 1 ? 's' : ''}</Badge>}
              />
              <ReorderTable items={items} lookbackDays={lookbackDays} selectedStoreId={selectedStoreId} />
            </div>
          ))}
        </div>
      ) : (
        <div className="card overflow-hidden p-4 sm:p-6">
          <ReorderTable items={pagedSuggestions} lookbackDays={lookbackDays} selectedStoreId={selectedStoreId} />
        </div>
      )}

      {suggestions.length > 0 ? (
        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          basePath="/reports/reorder-suggestions"
          pageSize={pageSize}
          pageSizeOptions={[...PAGE_SIZE_OPTIONS]}
          searchParams={{
            days: String(lookbackDays),
            lead: String(leadDays),
            storeId: selectedStoreId,
            group: groupBySupplier ? 'supplier' : undefined,
          }}
        />
      ) : null}
    </div>
  );
}

type SuggestionItem = {
  id: string; name: string; soldQty: number; avgDailyDemand: number;
  onHandLabel: string; reorderTarget: number; suggestedQty: number;
  suggestionLabel: string; daysOfCover: number;
  urgency: 'URGENT' | 'SOON' | 'PLAN' | 'OK';
  supplierName: string | null; pendingQty: number;
};

function ReorderTable({
  items,
  lookbackDays,
  selectedStoreId,
}: {
  items: SuggestionItem[];
  lookbackDays: number;
  selectedStoreId: string;
}) {
  return (
    <>
    <div className="space-y-3 md:hidden">
      {items.map((item) => (
        <div key={item.id} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-ink">{item.name}</h3>
              {item.supplierName ? <p className="mt-1 text-xs text-muted">{item.supplierName}</p> : null}
            </div>
            <Badge tone={urgencyTone[item.urgency]}>{item.urgency}</Badge>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div>
              <p className="text-xs uppercase tracking-wide text-black/40">Current stock</p>
              <p className="mt-1 font-semibold text-ink">{item.onHandLabel}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-black/40">Suggested reorder quantity</p>
              <p className="mt-1 font-semibold text-ink">{item.suggestionLabel}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-black/40">Average daily sales</p>
              <p className="mt-1 tabular-nums text-ink">{item.avgDailyDemand.toFixed(2)}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-black/40">Days of stock left</p>
              <p className="mt-1 text-ink">
                {Number.isFinite(item.daysOfCover) ? `${item.daysOfCover.toFixed(1)} days` : 'No demand'}
              </p>
            </div>
          </div>
          {item.pendingQty > 0 ? (
            <div className="mt-4">
              <Badge tone="info">{item.pendingQty} ordered</Badge>
            </div>
          ) : null}
          {item.suggestedQty > 0 && item.pendingQty === 0 ? (
            <div className="mt-4 space-y-2">
              <p className="text-xs text-black/50">Mark ordered after you have placed the supplier order.</p>
              <MarkOrderedForm item={item} selectedStoreId={selectedStoreId} />
            </div>
          ) : null}
        </div>
      ))}
    </div>
    <div className="responsive-table-shell hidden md:block">
      <table className="table w-full min-w-[72rem] border-separate border-spacing-y-2">
          <thead>
            <tr>
              <th>Product</th>
              <th>Sold ({lookbackDays}d)</th>
              <th>Average daily sales</th>
              <th>Current stock</th>
              <th>Suggested reorder quantity</th>
              <th>Days of stock left</th>
              <th>Priority</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="rounded-xl bg-white">
                <td className="px-3 py-3 text-sm font-semibold">
                  {item.name}
                  {item.supplierName && (
                    <span className="ml-2 text-xs text-muted">{item.supplierName}</span>
                  )}
                </td>
                <td className="px-3 py-3 text-sm">{item.soldQty}</td>
                <td className="px-3 py-3 text-sm">{item.avgDailyDemand.toFixed(2)}</td>
                <td className="px-3 py-3 text-sm">{item.onHandLabel}</td>
                <td className="px-3 py-3 text-sm font-semibold">{item.suggestionLabel}</td>
                <td className="px-3 py-3 text-sm">
                  {Number.isFinite(item.daysOfCover) ? `${item.daysOfCover.toFixed(1)} days` : 'No demand'}
                </td>
                <td className="px-3 py-3 text-sm">
                  <Badge tone={urgencyTone[item.urgency]}>{item.urgency}</Badge>
                </td>
                <td className="px-3 py-3 text-sm">
                  {item.pendingQty > 0 ? (
                    <Badge tone="info">{item.pendingQty} ordered</Badge>
                  ) : null}
                </td>
                <td className="px-3 py-3 text-sm">
                  {item.suggestedQty > 0 && item.pendingQty === 0 && (
                    <div className="space-y-1">
                      <p className="text-xs text-black/50">Mark ordered after supplier order.</p>
                      <MarkOrderedForm item={item} selectedStoreId={selectedStoreId} />
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
      </table>
    </div>
    </>
  );
}

function MarkOrderedForm({
  item,
  selectedStoreId,
}: {
  item: SuggestionItem;
  selectedStoreId: string;
}) {
  return (
    <form action={async (fd: FormData) => { 'use server'; await markAsOrdered(fd); }}>
      <input type="hidden" name="productId" value={item.id} />
      <input type="hidden" name="qtyBase" value={item.suggestedQty} />
      <input type="hidden" name="storeId" value={selectedStoreId} />
      <button
        type="submit"
        className="rounded-lg bg-accent px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-blue-900"
      >
        Mark Ordered
      </button>
    </form>
  );
}
