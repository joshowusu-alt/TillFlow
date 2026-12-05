import Link from 'next/link';
import PageHeader from '@/components/PageHeader';
import SubmitButton from '@/components/SubmitButton';
import ResponsiveDataTable from '@/components/ResponsiveDataTable';
import { DataCard, DataCardActions, DataCardField, DataCardHeader } from '@/components/DataCard';
import { formatDateTime, formatMoney } from '@/lib/format';
import { prisma } from '@/lib/prisma';
import { requireBusiness } from '@/lib/auth';
import {
  recheckMomoCollectionAction,
  reconcilePendingMomoCollectionsAction,
  reinitiateMomoCollectionAction,
} from '@/app/actions/mobile-money';
import { getBusinessDayBounds } from '@/lib/notifications/utils';
import { addLocalDays, localDateInstant, localDateKey } from '@/lib/reports/reporting-clock';

export default async function MomoReconciliationPage(
  props: {
    searchParams?: Promise<{ error?: string; from?: string; to?: string; storeId?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const { business } = await requireBusiness(['MANAGER', 'OWNER']);
  const todayParts = getBusinessDayBounds(new Date(), business.timezone).localDate;
  const fromKey = searchParams?.from ?? localDateKey(addLocalDays(todayParts, -7));
  const toKey = searchParams?.to ?? localDateKey(todayParts);
  const from = localDateInstant(fromKey, 'start', business.timezone) ?? getBusinessDayBounds(new Date(), business.timezone).dayStart;
  const endExclusive = localDateInstant(toKey, 'endExclusive', business.timezone) ?? getBusinessDayBounds(new Date(), business.timezone).dayEndExclusive;

  const stores = await prisma.store.findMany({
    where: { businessId: business.id },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  const selectedStoreId =
    searchParams?.storeId && stores.some((store) => store.id === searchParams.storeId)
      ? searchParams.storeId
      : 'ALL';

  const collectionWhere = {
      businessId: business.id,
      ...(selectedStoreId === 'ALL' ? {} : { storeId: selectedStoreId }),
      initiatedAt: { gte: from, lt: endExclusive },
  };
  const [collections, statusCounts] = await Promise.all([
    prisma.mobileMoneyCollection.findMany({
    where: collectionWhere,
    orderBy: { initiatedAt: 'desc' },
    take: 100,
    select: {
      id: true,
      provider: true,
      network: true,
      payerMsisdn: true,
      amountPence: true,
      currency: true,
      status: true,
      providerStatus: true,
      providerReference: true,
      providerTransactionId: true,
      failureReason: true,
      initiatedAt: true,
      confirmedAt: true,
      lastCheckedAt: true,
      salesInvoiceId: true,
    },
    }),
    prisma.mobileMoneyCollection.groupBy({
      by: ['status'], where: collectionWhere, _count: { _all: true },
    }),
  ]);

  const totals = statusCounts.reduce(
    (acc, item) => {
      acc[item.status] = item._count._all;
      return acc;
    },
    {} as Record<string, number>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="MoMo Reconciliation"
        subtitle="Track pending, failed and confirmed collections. Re-check status before retrying."
        secondaryCta={{ label: 'Monthly balance review', href: '/payments/reconciliation/balances' }}
      />

      <form className="card grid gap-3 p-4 sm:grid-cols-4" method="GET">
        <div>
          <label className="label">Branch</label>
          <select className="input" name="storeId" defaultValue={selectedStoreId}>
            <option value="ALL">All branches</option>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">From</label>
          <input className="input" type="date" name="from" defaultValue={fromKey} />
        </div>
        <div>
          <label className="label">To</label>
          <input className="input" type="date" name="to" defaultValue={toKey} />
        </div>
        <div className="flex items-end">
          <button className="btn-secondary w-full" type="submit">
            Apply
          </button>
        </div>
      </form>

      {searchParams?.error ? (
        <div className="rounded-xl border border-rose/30 bg-rose/10 px-4 py-3 text-sm text-rose">
          {/env|config|missing|not.set|undefined/i.test(searchParams.error) ? (
            <div>
              <strong>MoMo is not fully connected.</strong>
              <p className="mt-1 text-xs text-rose/80">Your MoMo credentials haven&apos;t been set up yet. Payments can&apos;t be processed until this is fixed.</p>
              <div className="mt-2 flex items-center gap-3">
                <Link href="/settings" className="rounded-lg bg-rose px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 transition">
                  Connect MoMo →
                </Link>
                <details className="text-xs">
                  <summary className="cursor-pointer text-rose/70 hover:text-rose">Show technical details</summary>
                  <pre className="mt-1 whitespace-pre-wrap font-mono text-[10px] opacity-70">{searchParams.error}</pre>
                </details>
              </div>
            </div>
          ) : (
            searchParams.error
          )}
        </div>
      ) : null}

      {/* How MoMo Works — explainer for first-time users */}
      <details className="card">
        <summary className="flex cursor-pointer items-center gap-3 px-5 py-4 text-sm font-semibold select-none hover:bg-black/[.02] transition rounded-xl">
          <svg className="h-5 w-5 text-amber-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 18v-5.25m0 0a6.01 6.01 0 001.5-.189m-1.5.189a6.01 6.01 0 01-1.5-.189m3.75 7.478a12.06 12.06 0 01-4.5 0m3.75 2.383a14.406 14.406 0 01-3 0M14.25 18v-.192c0-.983.658-1.823 1.508-2.316a7.5 7.5 0 10-7.517 0c.85.493 1.509 1.333 1.509 2.316V18" />
          </svg>
          How MoMo Payments Work
          <svg className="ml-auto h-4 w-4 text-black/30 transition-transform [[open]>&]:rotate-90" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
          </svg>
        </summary>
        <div className="border-t border-black/5 px-5 py-4 text-sm text-black/70 space-y-3">
          <div className="grid gap-3 sm:grid-cols-4">
            {[
              { step: '1', title: 'Initiate', desc: 'Cashier selects MoMo as payment method in the POS. A collection request is sent to the customer\'s phone.' },
              { step: '2', title: 'Customer Approves', desc: 'The customer enters their MoMo PIN on their phone to authorize the payment.' },
              { step: '3', title: 'Confirmation', desc: 'The provider confirms the payment. Status updates from Pending → Confirmed automatically.' },
              { step: '4', title: 'Reconcile', desc: 'Use this page to track, re-check, or retry any payments that are stuck or failed.' },
            ].map((s) => (
              <div key={s.step} className="flex gap-3 rounded-lg bg-black/[.02] p-3">
                <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-accent text-xs font-bold text-white">
                  {s.step}
                </div>
                <div>
                  <div className="font-semibold text-xs">{s.title}</div>
                  <div className="text-xs text-black/50 mt-0.5">{s.desc}</div>
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-black/40">
            <strong>Tip:</strong> If a payment is stuck on &quot;Pending&quot; for more than 5 minutes, click <em>Re-check</em> to query the provider.
            If it shows &quot;Failed&quot; or &quot;Timeout&quot;, you can <em>Re-initiate</em> to try again.
          </p>
        </div>
      </details>

      <div className="grid gap-3 sm:grid-cols-4">
        <div className="card p-4">
          <div className="text-xs text-black/50">Pending</div>
          <div className="text-2xl font-semibold text-amber-700">{totals.PENDING ?? 0}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-black/50">Confirmed</div>
          <div className="text-2xl font-semibold text-emerald-700">{totals.CONFIRMED ?? 0}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-black/50">Failed</div>
          <div className="text-2xl font-semibold text-rose">{totals.FAILED ?? 0}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-black/50">Timeout</div>
          <div className="text-2xl font-semibold text-rose">{totals.TIMEOUT ?? 0}</div>
        </div>
      </div>

      <div className="card p-4">
        <form action={reconcilePendingMomoCollectionsAction}>
          <SubmitButton className="btn-secondary text-xs" loadingText="Reconciling...">
            Reconcile Pending Collections
          </SubmitButton>
        </form>
      </div>

      <ResponsiveDataTable
        mode="cards"
        desktop={
          <div className="card p-4">
            <div className="responsive-table-shell">
              <table className="table w-full min-w-[68rem] border-separate border-spacing-y-2">
                <thead>
                  <tr>
                    <th>Initiated</th>
                    <th>Payer</th>
                    <th>Amount</th>
                    <th>Status
                      <span className="tooltip-wrap ml-1 cursor-help align-middle">
                        <svg className="inline h-3.5 w-3.5 text-black/30" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span className="tooltip-content">
                          <strong>Status Glossary</strong><br />
                          <br />
                          <strong>Pending</strong> — Payment initiated, waiting for customer to approve on their phone.<br />
                          <strong>Confirmed</strong> — Customer approved. Funds are on the way.<br />
                          <strong>Reconciled</strong> — Confirmed and matched to a sale in TillFlow.<br />
                          <strong>Failed</strong> — Customer declined or an error occurred. You can retry.<br />
                          <strong>Timeout</strong> — No response received. Re-check or re-initiate.
                        </span>
                      </span>
                    </th>
                    <th>Provider Ref</th>
                    <th>Sale</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {collections.map((collection) => {
                    const statusTone =
                      collection.status === 'CONFIRMED'
                        ? 'bg-emerald-100 text-emerald-700'
                        : collection.status === 'PENDING'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-rose-100 text-rose-700';
                    const reference =
                      collection.providerTransactionId ??
                      collection.providerReference ??
                      collection.id.slice(0, 8);
                    const canReinitiate = collection.status === 'FAILED' || collection.status === 'TIMEOUT';

                    return (
                      <tr key={collection.id} className="rounded-xl bg-white align-top">
                        <td className="px-3 py-3 text-xs">
                          <div>{formatDateTime(collection.initiatedAt)}</div>
                          {collection.lastCheckedAt ? (
                            <div className="text-black/50">Checked: {formatDateTime(collection.lastCheckedAt)}</div>
                          ) : null}
                        </td>
                        <td className="px-3 py-3 text-sm">
                          <div className="font-semibold">{collection.payerMsisdn}</div>
                          <div className="text-xs text-black/50">
                            {collection.network} | {collection.provider}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-sm font-semibold">
                          {formatMoney(collection.amountPence, collection.currency || business.currency)}
                        </td>
                        <td className="px-3 py-3 text-sm">
                          <span className={`pill ${statusTone}`}>{collection.status}</span>
                          <div className="mt-1 text-[11px] text-black/50">{collection.providerStatus ?? '-'}</div>
                          {collection.failureReason ? (
                            <details className="mt-1">
                              <summary className="cursor-pointer text-[11px] text-rose hover:underline">Payment failed — Show reason</summary>
                              <div className="mt-0.5 text-[11px] text-rose/80 font-mono">{collection.failureReason}</div>
                            </details>
                          ) : null}
                        </td>
                        <td className="px-3 py-3 text-xs font-mono">{reference}</td>
                        <td className="px-3 py-3 text-xs">
                          {collection.salesInvoiceId ? (
                            <Link
                              className="text-emerald-700 hover:underline"
                              href={`/receipts/${collection.salesInvoiceId}`}
                            >
                              {collection.salesInvoiceId.slice(0, 8)}
                            </Link>
                          ) : (
                            <span className="text-black/40">Not linked</span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-col gap-2">
                            <form action={recheckMomoCollectionAction}>
                              <input type="hidden" name="collectionId" value={collection.id} />
                              <SubmitButton className="btn-ghost text-xs w-full" loadingText="Checking...">
                                Re-check
                              </SubmitButton>
                            </form>
                            {canReinitiate ? (
                              <form action={reinitiateMomoCollectionAction}>
                                <input type="hidden" name="collectionId" value={collection.id} />
                                <SubmitButton className="btn-secondary text-xs w-full" loadingText="Retrying...">
                                  Re-initiate
                                </SubmitButton>
                              </form>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {collections.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-sm text-black/50">
                        No mobile money collections yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        }
        mobile={
          collections.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-black/15 bg-white px-5 py-6 text-center text-sm text-black/50">
              No mobile money collections yet.
            </div>
          ) : (
            <div className="space-y-3">
              {collections.map((collection) => {
                const statusTone =
                  collection.status === 'CONFIRMED'
                    ? 'bg-emerald-100 text-emerald-700'
                    : collection.status === 'PENDING'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-rose-100 text-rose-700';
                const reference =
                  collection.providerTransactionId ??
                  collection.providerReference ??
                  collection.id.slice(0, 8);
                const canReinitiate = collection.status === 'FAILED' || collection.status === 'TIMEOUT';

                return (
                  <DataCard key={collection.id}>
                    <DataCardHeader
                      title={collection.payerMsisdn}
                      subtitle={`${formatDateTime(collection.initiatedAt)} · ${collection.network} | ${collection.provider}`}
                      aside={
                        <span className="font-semibold tabular-nums">
                          {formatMoney(collection.amountPence, collection.currency || business.currency)}
                        </span>
                      }
                    />
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <span className={`pill ${statusTone}`}>{collection.status}</span>
                      <span className="text-xs text-black/50">{collection.providerStatus ?? '—'}</span>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-black/60">
                      <DataCardField label="Provider ref" value={<span className="font-mono">{reference}</span>} />
                      <DataCardField
                        label="TillFlow sale"
                        value={
                          collection.salesInvoiceId ? (
                            <Link className="text-emerald-700 hover:underline" href={`/receipts/${collection.salesInvoiceId}`}>
                              {collection.salesInvoiceId.slice(0, 8)}
                            </Link>
                          ) : (
                            'Not linked'
                          )
                        }
                      />
                    </div>
                    {collection.lastCheckedAt ? (
                      <div className="mt-2 text-[11px] text-black/45">
                        Last checked: {formatDateTime(collection.lastCheckedAt)}
                      </div>
                    ) : null}
                    {collection.failureReason ? (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs text-rose hover:underline">
                          Payment failed — Show reason
                        </summary>
                        <div className="mt-1 font-mono text-[11px] text-rose/80">{collection.failureReason}</div>
                      </details>
                    ) : null}
                    <DataCardActions>
                      <form action={recheckMomoCollectionAction} className="flex-1">
                        <input type="hidden" name="collectionId" value={collection.id} />
                        <SubmitButton className="btn-ghost w-full text-xs" loadingText="Checking...">
                          Re-check
                        </SubmitButton>
                      </form>
                      {canReinitiate ? (
                        <form action={reinitiateMomoCollectionAction} className="flex-1">
                          <input type="hidden" name="collectionId" value={collection.id} />
                          <SubmitButton className="btn-secondary w-full text-xs" loadingText="Retrying...">
                            Re-initiate
                          </SubmitButton>
                        </form>
                      ) : null}
                    </DataCardActions>
                  </DataCard>
                );
              })}
            </div>
          )
        }
      />
    </div>
  );
}
