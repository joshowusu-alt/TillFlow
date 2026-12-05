import { isFoodBusiness, purchasedStockOnly } from '@/lib/food/business';
import PageHeader from '@/components/PageHeader';
import AdvancedModeNotice from '@/components/AdvancedModeNotice';
import { prisma } from '@/lib/prisma';
import { requireBusinessAndOptionalStore } from '@/lib/auth';
import { getBusinessStores } from '@/lib/services/stores';
import { resolveSoleOrSelectedStoreId } from '@/lib/reliability/selected-store';
import SelectOperationalStoreNotice from '@/components/SelectOperationalStoreNotice';
import EffectiveStoreBanner from '@/components/EffectiveStoreBanner';
import { createStocktakeAction } from '@/app/actions/stocktake';
import { getFeatures } from '@/lib/features';
import { formatDateTime } from '@/lib/format';
import { displayDocumentNumber, resolveStocktakeLineState } from '@/lib/reliability/walkthrough-contracts';
import Link from 'next/link';
import StocktakeClient from './StocktakeClient';
import { isStaleInProgressStocktake } from './stocktake-state';

export default async function StocktakePage(
  props: {
    searchParams?: Promise<{ storeId?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const { user, business, store: operationalStore, stores: authorisedStores } = await requireBusinessAndOptionalStore(['MANAGER', 'OWNER']);
  if (!business) {
    return <div className="card p-6">Seed data missing.</div>;
  }
  const { stores } = await getBusinessStores(business.id, operationalStore?.id ?? searchParams?.storeId);
  const selectedStoreId = operationalStore?.id ?? resolveSoleOrSelectedStoreId(stores, searchParams?.storeId);
  const store = stores.find((item) => item.id === selectedStoreId) ?? operationalStore ?? null;
  if (!store) {
    return (
      <SelectOperationalStoreNotice
        stores={authorisedStores}
        canSwitch={user.role === 'OWNER' || user.role === 'MANAGER'}
        title="Select a branch before starting a stocktake"
      />
    );
  }

  const features = getFeatures((business as any).plan ?? (business.mode as any), (business as any).storeMode as any);
  if (!features.advancedOps) {
    return (
      <AdvancedModeNotice
        title="Stocktake is available on Growth and Pro"
        description="Physical inventory counts with barcode scanning and variance posting are unlocked on businesses provisioned for Growth or Pro."
        featureName="Stocktake"
        minimumPlan="GROWTH"
      />
    );
  }

  const [inProgress, pastStocktakes, products] = await Promise.all([
    prisma.stocktake.findFirst({
      where: { storeId: store.id, status: 'IN_PROGRESS' },
      include: {
        lines: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                barcode: true,
                publisher: true,
                edition: true,
                barcodes: { select: { code: true } },
                productUnits: {
                  where: { isBaseUnit: true },
                  select: { unit: { select: { name: true, pluralName: true } } },
                },
                inventoryBalances: {
                  where: { storeId: store.id },
                  select: { avgCostBasePence: true },
                },
              },
            },
          },
          orderBy: { product: { name: 'asc' } },
        },
        user: { select: { name: true } },
      },
    }),
    prisma.stocktake.findMany({
      where: { storeId: store.id, status: { not: 'IN_PROGRESS' } },
      include: {
        user: { select: { name: true } },
        _count: { select: { lines: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
    prisma.product.findMany({
      where: { ...purchasedStockOnly, businessId: business.id, active: true },
      select: { id: true },
    }),
  ]);
  const completedCount = pastStocktakes.filter((stocktake) => stocktake.status === 'COMPLETED').length;
  const cancelledCount = pastStocktakes.filter((stocktake) => stocktake.status !== 'COMPLETED').length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Stocktake"
        subtitle={isFoodBusiness(business.businessCategory) ? "Count ingredients and items you resell. Manage cooked portions from the dish page." : "Scan products, enter counts, and reconcile variances safely."}
        actions={
          <Link className="btn-secondary w-full text-center text-xs sm:w-auto" href="/inventory">
            ← Back to Inventory
          </Link>
        }
      />
      <EffectiveStoreBanner
        storeName={store.name}
        actionLabel="This stocktake counts and posts stock for this branch."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-black/5 bg-white px-4 py-3">
          <div className="text-xs uppercase tracking-[0.2em] text-black/40">Active products</div>
          <div className="mt-1 text-2xl font-display font-semibold text-ink">{products.length}</div>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
          <div className="text-xs uppercase tracking-[0.2em] text-emerald-700/70">Completed</div>
          <div className="mt-1 text-2xl font-display font-semibold text-emerald-700">{completedCount}</div>
        </div>
        <div className="rounded-2xl border border-black/10 bg-slate-50 px-4 py-3">
          <div className="text-xs uppercase tracking-[0.2em] text-black/45">Cancelled</div>
          <div className="mt-1 text-2xl font-display font-semibold text-black/70">{cancelledCount}</div>
        </div>
      </div>

      {inProgress ? (
        <StocktakeClient
          key={`${store.id}:${inProgress.id}:${user.id}`}
          actorId={user.id}
          stocktakeId={inProgress.id}
          transactionNumber={displayDocumentNumber('stocktake', inProgress.transactionNumber, inProgress.id)}
          lines={inProgress.lines.map((l) => {
            const countState = resolveStocktakeLineState({
              countState: l.countState,
              countedAt: l.countedAt,
              countedBase: l.countedBase,
              stocktakeStatus: inProgress.status,
              adjusted: l.adjusted,
            });
            return {
              id: l.id,
              productId: l.productId,
              productName: [l.product.name, l.product.publisher, l.product.edition].filter(Boolean).join(" · "),
              barcode: l.product.barcode,
              additionalBarcodes: l.product.barcodes.map(b => b.code),
              baseUnit: l.product.productUnits[0]?.unit.name ?? 'unit',
              baseUnitPlural: l.product.productUnits[0]?.unit.pluralName ?? 'units',
              expectedBase: l.expectedBase,
              countedBase: countState === 'UNCOUNTED' ? null : l.countedBase,
              countState,
              avgCostBasePence: l.product.inventoryBalances[0]?.avgCostBasePence ?? 0,
            };
          })}
          startedBy={inProgress.user.name ?? 'Unknown'}
          startedAt={inProgress.createdAt.toISOString()}
          currency={business.currency}
          isStale={isStaleInProgressStocktake(inProgress.createdAt, new Date(), (business as { timezone?: string | null }).timezone)}
          actorRole={user.role}
          storeId={store.id}
        />
      ) : (
        <div className="card space-y-4 p-5 text-center sm:p-8">
          <div className="mx-auto w-fit rounded-full bg-accentSoft p-4">
            <svg className="h-8 w-8 text-accent" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
            </svg>
          </div>
          <div>
            <h3 className="text-lg font-semibold">Start a Physical Count</h3>
            <p className="mt-1 text-sm text-black/50">
              Snapshot system quantities for all {products.length} active products, then scan or search to count.
            </p>
          </div>
          <form action={createStocktakeAction}>
            <input type="hidden" name="storeId" value={store.id} />
            <button type="submit" className="btn-primary">
              Start Stocktake ({products.length} products)
            </button>
          </form>
        </div>
      )}

      {pastStocktakes.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-black/50">Past Stocktakes</h3>
          <div className="space-y-3 lg:hidden">
            {pastStocktakes.map((st) => (
              <div key={st.id} className="rounded-2xl border border-black/5 bg-white px-4 py-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-semibold text-ink">{displayDocumentNumber('stocktake', st.transactionNumber, st.id)}</div>
                    <div className="mt-1 text-sm text-black/60">{formatDateTime(st.createdAt)}</div>
                    <div className="mt-1 text-sm text-black/60">By {st.user.name}</div>
                  </div>
                  {st.status === 'COMPLETED' ? (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">Completed</span>
                  ) : (
                    <span className="rounded-full bg-black/5 px-2.5 py-1 text-xs font-semibold text-black/50">Cancelled</span>
                  )}
                </div>
                <div className="mt-4 text-sm text-black/65">{st._count.lines} products counted</div>
              </div>
            ))}
          </div>
          <div className="card hidden overflow-hidden lg:block">
            <table className="table w-full">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>By</th>
                  <th>Products</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {pastStocktakes.map((st) => (
                  <tr key={st.id}>
                    <td className="px-3 py-2 text-sm">
                      <div>{displayDocumentNumber('stocktake', st.transactionNumber, st.id)}</div>
                      <div className="text-xs text-black/45">{formatDateTime(st.createdAt)}</div>
                    </td>
                    <td className="px-3 py-2 text-sm">{st.user.name}</td>
                    <td className="px-3 py-2 text-sm">{st._count.lines}</td>
                    <td className="px-3 py-2 text-sm">
                      {st.status === 'COMPLETED' ? (
                        <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">Completed</span>
                      ) : (
                        <span className="rounded-full bg-black/5 px-2.5 py-1 text-xs font-semibold text-black/50">Cancelled</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
