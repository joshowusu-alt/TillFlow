import PageHeader from '@/components/PageHeader';
import FormError from '@/components/FormError';
import SubmitButton from '@/components/SubmitButton';
import ResponsiveDataTable from '@/components/ResponsiveDataTable';
import { prisma } from '@/lib/prisma';
import { requireBusinessAndOptionalStore } from '@/lib/auth';
import { formatMoney, formatDate } from '@/lib/format';
import { recordCustomerPaymentAction } from '@/app/actions/payments';
import { receivableDocumentBalance, receivableCollectionBalance } from '@/lib/reports/receivables-balance';
import { paymentHistoryFilter, paymentHistoryContains, type PaymentHistorySearch } from '@/lib/reports/payment-history-filter';
import PaymentHistoryFilters from '@/components/PaymentHistoryFilters';
import type { Prisma } from '@prisma/client';
import { summarizeOpenReceivables } from '@/lib/reports/surface-balances';
import DueDateBadge from '@/components/DueDateBadge';
import RemainingBalance from '@/components/RemainingBalance';
import Link from 'next/link';
import { measureServerOperation, PERFORMANCE_THRESHOLDS_MS } from '@/lib/observability';
import StableIdempotencyKeyInput from '@/components/StableIdempotencyKeyInput';
import { RECEIPT_ORIGIN, resolveReceiptOrigin } from '@/lib/payments/receipt-origin';
import SelectOperationalStoreNotice from '@/components/SelectOperationalStoreNotice';
import EffectiveStoreBanner from '@/components/EffectiveStoreBanner';
import { formatRecordNumber } from '@/lib/ui/document-label';
import { ReportsReturnPath } from '@/components/reports/ReportsContextNav';
import { returnPathFor } from '@/lib/reports/today/stage3a-nav';
import {
  laterCreditCollectionWhere,
  RECEIPT_ORIGIN_LABELS,
  saleTimeReceiptWhere,
  unclassifiedReceiptWhere,
} from './receipt-list';

const PAYMENT_LABEL: Record<string, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  TRANSFER: 'Bank Transfer',
  MOBILE_MONEY: 'Mobile Money (MoMo)',
};

type CustomerPaymentRow = {
  id: string;
  method: string;
  status: string;
  amountPence: number;
  receivedAt: Date;
  reference: string | null;
  receiptOrigin: string | null;
  transactionNumber: string | null;
  salesInvoice: { id: string; transactionNumber: string | null; customer: { id: string; name: string } | null };
};

function CustomerPaymentList({
  payments,
  currency,
  emptyTitle,
  emptyDetail,
}: {
  payments: CustomerPaymentRow[];
  currency: string;
  emptyTitle: string;
  emptyDetail: string;
}) {
  if (payments.length === 0) {
    return (
      <div className="mt-4 rounded-2xl border border-dashed border-black/15 bg-white px-5 py-6 text-center text-sm text-black/50">
        <div className="font-semibold text-ink">{emptyTitle}</div>
        <div className="mt-1">{emptyDetail}</div>
      </div>
    );
  }

  return (
    <ResponsiveDataTable
      mode="cards"
      desktop={
        <div className="responsive-table-shell mt-4">
          <table className="table w-full min-w-[52rem] border-separate border-spacing-y-2">
            <thead>
              <tr>
                <th>Date</th>
                <th>Receipt</th>
                <th>Customer</th>
                <th>Invoice</th>
                <th>Method</th>
                <th>Amount</th>
                <th>Origin</th>
                <th>Reference</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => {
                const origin = resolveReceiptOrigin(payment.receiptOrigin);
                return (
                  <tr key={payment.id} className="rounded-xl bg-white transition-all duration-150 hover:-translate-y-px hover:bg-slate-50 hover:shadow-card motion-reduce:transform-none motion-reduce:transition-none">
                    <td className="px-3 py-2 text-sm text-black/60">{formatDate(payment.receivedAt)}</td>
                    <td className="px-3 py-2 font-mono text-xs text-ink">{formatRecordNumber('customer_receipt', payment.transactionNumber, payment.id)}</td>
                    <td className="px-3 py-2 text-sm">{payment.salesInvoice.customer?.name ?? 'Walk-in'}</td>
                    <td className="px-3 py-2 font-mono text-xs text-black/60">{formatRecordNumber('invoice', payment.salesInvoice.transactionNumber, payment.salesInvoice.id)}</td>
                    <td className="px-3 py-2 text-sm">{PAYMENT_LABEL[payment.method] ?? payment.method}<br/><span className="text-xs text-muted">{payment.status.replace(/_/g, ' ')}</span></td>
                    <td className="px-3 py-2 text-sm font-semibold tabular-nums">
                      {formatMoney(payment.amountPence, currency)}
                    </td>
                    <td className="px-3 py-2 text-xs text-black/60">{RECEIPT_ORIGIN_LABELS[origin]}</td>
                    <td className="px-3 py-2 text-xs text-black/60">{payment.reference ?? '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      }
      mobile={
        <div className="mt-4 space-y-3">
          {payments.map((payment) => {
            const origin = resolveReceiptOrigin(payment.receiptOrigin);
            return (
              <div key={payment.id} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-card transition-transform duration-150 active:scale-[0.98] motion-reduce:transform-none motion-reduce:transition-none">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-black/50">{formatDate(payment.receivedAt)} · <span className="font-mono">{formatRecordNumber('customer_receipt', payment.transactionNumber, payment.id)}</span></div>
                    <div className="mt-1 text-sm font-semibold text-ink">{payment.salesInvoice.customer?.name ?? 'Walk-in'}</div>
                    <div className="text-xs text-black/50">{PAYMENT_LABEL[payment.method] ?? payment.method} · invoice {formatRecordNumber('invoice', payment.salesInvoice.transactionNumber, payment.salesInvoice.id)}</div>
                    <div className="mt-1 text-xs font-medium text-black/55">{RECEIPT_ORIGIN_LABELS[origin]}</div>
                    <div className="text-xs text-muted">{payment.status.replace(/_/g, ' ')}</div>
                  </div>
                  <div className="text-sm font-bold tabular-nums">{formatMoney(payment.amountPence, currency)}</div>
                </div>
                <div className="mt-2 text-xs text-black/50">Reference: {payment.reference ?? '—'}</div>
              </div>
            );
          })}
        </div>
      }
    />
  );
}

export default async function CustomerReceiptsPage(
  props: { searchParams?: Promise<{ error?: string; customerId?: string; paid?: string } & PaymentHistorySearch> }
) {
  const searchParams = await props.searchParams;
  const { business, store, stores, user } = await requireBusinessAndOptionalStore(['MANAGER', 'OWNER']);
  if (!business) return <div className="card p-6">Seed data missing.</div>;
  if (!store) {
    return (
      <SelectOperationalStoreNotice
        stores={stores}
        canSwitch={user.role === 'OWNER' || user.role === 'MANAGER'}
        title="Select a branch to record customer payments"
      />
    );
  }
  const customerId = searchParams?.customerId?.trim() || undefined;
  const history = paymentHistoryFilter(searchParams, business.timezone);
  const historyBranch = stores.find(branch => branch.id === searchParams?.historyBranch)?.id ?? store.id;
  const paymentFilter: Prisma.SalesPaymentWhereInput = {
    method: history.method, status: history.status, receivedAt: history.date,
    ...(history.q ? { OR: [
      { reference: paymentHistoryContains(history.q) },
      { transactionNumber: paymentHistoryContains(history.q) },
      { salesInvoice: { transactionNumber: paymentHistoryContains(history.q) } },
      { salesInvoice: { customer: { name: paymentHistoryContains(history.q) } } },
      ...(history.amount !== null ? [{ amountPence: history.amount }] : []),
    ] } : {}),
  };

  const invoiceFilter = {
    businessId: business.id,
    storeId: historyBranch,
    ...(customerId ? { customerId } : {}),
  };
  const paymentSelect = {
    id: true,
    method: true,
    status: true,
    amountPence: true,
    receivedAt: true,
    reference: true,
    receiptOrigin: true,
    transactionNumber: true,
    salesInvoice: {
      select: {
        id: true,
        transactionNumber: true,
        customer: { select: { id: true, name: true } },
      },
    },
  } as const;

  const [invoices, laterCollections, saleTimePayments, unclassifiedPayments, linkedCustomer] = await measureServerOperation(
    'page.customer-receipts.load',
    () => Promise.all([
      prisma.salesInvoice.findMany({
        where: {
          businessId: business.id,
          storeId: store.id,
          paymentStatus: { notIn: ['RETURNED', 'VOID'] },
          ...(customerId ? { customerId } : {}),
        },
        select: {
          id: true,
          transactionNumber: true,
          createdAt: true,
          dueDate: true,
          paymentStatus: true,
          totalPence: true,
          customer: { select: { id: true, name: true, phone: true } },
          payments: { select: { amountPence: true, status: true } }
        },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.salesPayment.findMany({
        where: {
          salesInvoice: invoiceFilter,
          AND: [paymentFilter],
          ...laterCreditCollectionWhere(),
        },
        select: paymentSelect,
        orderBy: { receivedAt: 'desc' },
        take: 20,
      }),
      prisma.salesPayment.findMany({
        where: {
          salesInvoice: invoiceFilter,
          AND: [paymentFilter],
          ...saleTimeReceiptWhere(),
        },
        select: paymentSelect,
        orderBy: { receivedAt: 'desc' },
        take: 20,
      }),
      prisma.salesPayment.findMany({
        where: {
          salesInvoice: invoiceFilter,
          AND: [paymentFilter],
          ...unclassifiedReceiptWhere(),
        },
        select: paymentSelect,
        orderBy: { receivedAt: 'desc' },
        take: 20,
      }),
      customerId
        ? prisma.customer.findFirst({
            where: { id: customerId, businessId: business.id },
            select: { id: true, name: true, phone: true, creditLimitPence: true }
          })
        : Promise.resolve(null),
    ]),
    {
      businessId: business.id,
      route: '/payments/customer-receipts',
      cacheState: 'uncached-page-load',
    },
    { thresholdMs: PERFORMANCE_THRESHOLDS_MS.route, operationType: 'route' },
  );

  const outstandingInvoices = invoices
    .map((invoice) => ({
      ...invoice,
      outstanding: receivableDocumentBalance(invoice).balancePence,
      collection: receivableCollectionBalance(invoice),
    }))
    .filter((invoice) => invoice.outstanding !== 0);

  const totalOutstanding = summarizeOpenReceivables(invoices).outstandingPence;
  const unpaidInvoiceCount = outstandingInvoices.length;

  const renderPaymentForm = (invoiceId: string, collection: ReturnType<typeof receivableCollectionBalance>) => collection.collectablePence <= 0 ? (
    <p className="text-sm text-muted">No additional amount to collect. Confirm pending payments first.</p>
  ) : (
    <form action={recordCustomerPaymentAction} className="grid gap-2 md:grid-cols-2">
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <input type="hidden" name="storeId" value={store.id} />
      <StableIdempotencyKeyInput
        draftOwner={`${user.id}:${store.id}`}
        scope={`customer-receipt:${invoiceId}`}
        rotate={searchParams?.paid === invoiceId}
      />
      {linkedCustomer ? (
        <input type="hidden" name="returnTo" value={`/customers/${linkedCustomer.id}`} />
      ) : null}
      <div>
        <div className="text-xs font-medium text-black/50">Payment method</div>
        <select className="input" name="paymentMethod" defaultValue="CASH">
          <option value="CASH">Cash</option>
          <option value="CARD">Card</option>
          <option value="TRANSFER">Bank Transfer</option>
          <option value="MOBILE_MONEY">Mobile Money (MoMo)</option>
        </select>
      </div>
      <div>
        <div className="text-xs font-medium text-black/50">Amount received</div>
        <input
          className="input"
          name="amount"
          type="number"
          min={0.01}
          max={collection.collectablePence / 100}
          required
          step="0.01"
          inputMode="decimal"
          placeholder="0.00"
        />
      </div>
      <div className="text-xs text-black/45 md:col-span-2">
        {formatMoney(collection.collectablePence, business.currency)} available to collect.
        {collection.pendingPence > 0 ? ` ${formatMoney(collection.pendingPence, business.currency)} pending confirmation.` : ''}
      </div>
      <div className="md:col-span-2">
        <SubmitButton className="btn-primary w-full text-xs" loadingText="Recording…">Record customer payment</SubmitButton>
      </div>
    </form>
  );

  return (
    <div className="space-y-6">
      <ReportsReturnPath path={returnPathFor('/payments/customer-receipts')!} storeId={null} />
      <PageHeader title="Customer balances" subtitle="Take a payment from a customer and reduce what they owe." />
      <EffectiveStoreBanner
        storeName={store.name}
        actionLabel={`Customer collections will be recorded in ${store.name}.`}
      />

      <FormError error={searchParams?.error} />

      {linkedCustomer ? (
        <section className="card p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">Customer account</span>
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${totalOutstanding > 0 ? 'bg-amber-100 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
                  {totalOutstanding > 0 ? 'Balance due' : 'Up to date'}
                </span>
              </div>
              <div className="text-lg font-semibold text-ink">{linkedCustomer.name}</div>
              {linkedCustomer.phone ? <div className="mt-1 text-sm text-black/60">{linkedCustomer.phone}</div> : null}
              <div className="mt-3 rounded-2xl border border-amber-100 bg-amber-50/70 px-4 py-3">
                <div className="text-xs font-semibold uppercase tracking-[0.14em] text-amber-700">What they owe</div>
                <div className={`mt-1 text-2xl font-bold tabular-nums ${totalOutstanding > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                  {formatMoney(totalOutstanding, business.currency)}
                </div>
                <div className="mt-1 text-xs text-black/55">
                  {unpaidInvoiceCount} unpaid invoice{unpaidInvoiceCount === 1 ? '' : 's'}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 text-sm lg:flex-col">
              <Link href={`/customers/${linkedCustomer.id}`} className="btn-secondary text-xs">
                Back to customer account
              </Link>
              <Link href="/payments/customer-receipts" className="btn-ghost text-xs text-center">
                Show all customers
              </Link>
            </div>
          </div>
        </section>
      ) : null}

      <section className="operational-metric-grid operational-metric-grid--3">
        <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-card">
          <div className="text-xs font-semibold uppercase tracking-[0.14em] text-black/45">What they owe</div>
          <div className={`mt-2 text-xl font-bold tabular-nums ${totalOutstanding > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            {formatMoney(totalOutstanding, business.currency)}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-card">
          <div className="text-xs font-semibold uppercase tracking-[0.14em] text-black/45">Unpaid invoices</div>
          <div className="mt-2 text-xl font-bold tabular-nums text-ink">{unpaidInvoiceCount.toLocaleString()}</div>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-card max-lg:col-span-2">
          <div className="text-xs font-semibold uppercase tracking-[0.14em] text-black/45">Collections shown</div>
          <div className="mt-2 text-xl font-bold tabular-nums text-ink">{laterCollections.length.toLocaleString()}</div>
        </div>
      </section>

      <section className="card p-5 sm:p-6">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-lg font-display font-semibold">Unpaid invoices</h2>
            <p className="mt-1 text-sm text-black/50">Choose an unpaid invoice and record the amount received.</p>
          </div>
        </div>

        <ResponsiveDataTable
          mode="cards"
          desktop={
            <div className="responsive-table-shell mt-4">
              <table className="table w-full min-w-[64rem] border-separate border-spacing-y-2">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Customer</th>
                    <th>Date</th>
                    <th>Due date</th>
                    <th>Total</th>
                    <th>Balance</th>
                    <th>Record payment</th>
                  </tr>
                </thead>
                <tbody>
                  {outstandingInvoices.map((invoice) => {
                    const now = new Date();
                    return (
                      <tr key={invoice.id} className="rounded-xl bg-white align-top transition-all duration-150 hover:-translate-y-px hover:bg-slate-50 hover:shadow-card motion-reduce:transform-none motion-reduce:transition-none">
                        <td className="px-3 py-3 text-sm font-mono text-xs">{formatRecordNumber('invoice', invoice.transactionNumber, invoice.id)}</td>
                        <td className="px-3 py-3 text-sm">
                          {invoice.customer ? (
                            <Link href={`/customers/${invoice.customer.id}`} className="hover:underline">
                              {invoice.customer.name}
                            </Link>
                          ) : 'Walk-in'}
                        </td>
                        <td className="px-3 py-3 text-sm text-black/60">{formatDate(invoice.createdAt)}</td>
                        <td className="px-3 py-3 text-sm">
                          <DueDateBadge dueDate={invoice.dueDate} now={now} noneLabel="-" />
                        </td>
                        <td className="px-3 py-3 text-sm font-semibold tabular-nums">
                          {formatMoney(invoice.totalPence, business.currency)}
                        </td>
                        <td className="px-3 py-3">
                          <RemainingBalance
                            amountPence={invoice.totalPence}
                            paidPence={invoice.totalPence - invoice.outstanding}
                            currency={business.currency}
                          />
                        </td>
                        <td className="px-3 py-3">
                          {renderPaymentForm(invoice.id, invoice.collection)}
                        </td>
                      </tr>
                    );
                  })}
                  {outstandingInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-sm text-black/50">
                        <div className="font-semibold text-ink">
                          {linkedCustomer ? 'No unpaid invoices for this customer.' : 'No unpaid invoices.'}
                        </div>
                        <div className="mt-1">
                          {linkedCustomer ? 'When this customer buys on credit, unpaid invoices will appear here.' : 'Customer credit invoices will appear here when they have unpaid balances.'}
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          }
          mobile={
            outstandingInvoices.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-dashed border-black/15 bg-white px-5 py-6 text-center text-sm text-black/50">
                <div className="font-semibold text-ink">
                  {linkedCustomer ? 'No unpaid invoices for this customer.' : 'No unpaid invoices.'}
                </div>
                <div className="mt-1">
                  {linkedCustomer ? 'When this customer buys on credit, unpaid invoices will appear here.' : 'Customer credit invoices will appear here when they have unpaid balances.'}
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {outstandingInvoices.map((invoice) => {
                  const now = new Date();
                  return (
                    <div key={invoice.id} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-card transition-transform duration-150 active:scale-[0.98] motion-reduce:transform-none motion-reduce:transition-none">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-mono text-xs text-black/50">{formatRecordNumber('invoice', invoice.transactionNumber, invoice.id)}</div>
                          <div className="mt-1 text-sm font-semibold text-ink">
                            {invoice.customer ? (
                              <Link href={`/customers/${invoice.customer.id}`} className="hover:underline">
                                {invoice.customer.name}
                              </Link>
                            ) : 'Walk-in'}
                          </div>
                          <div className="mt-1 text-xs text-black/50">Invoice date: {formatDate(invoice.createdAt)}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs text-black/50">Balance</div>
                          <RemainingBalance
                            className="mt-1"
                            amountPence={invoice.totalPence}
                            paidPence={invoice.totalPence - invoice.outstanding}
                            currency={business.currency}
                          />
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-black/55">
                        <div className="rounded-xl bg-slate-50 px-3 py-2">
                          <div>Total</div>
                          <div className="font-semibold tabular-nums text-ink">{formatMoney(invoice.totalPence, business.currency)}</div>
                        </div>
                        <div className="rounded-xl bg-slate-50 px-3 py-2">
                          <div>Status</div>
                          <div className="font-semibold text-amber-700">Unpaid</div>
                        </div>
                      </div>
                      <div className="mt-3">
                        <DueDateBadge dueDate={invoice.dueDate} now={now} noneLabel="No due date" />
                      </div>
                      <div className="mt-3 border-t border-black/5 pt-3">
                        {renderPaymentForm(invoice.id, invoice.collection)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          }
        />
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-display font-semibold">Recent customer collections</h2>
        <PaymentHistoryFilters search={searchParams} branches={stores} currentBranch={historyBranch} scopeName="customerId" scopeId={customerId} customer />
        <p className="text-xs text-muted">Showing up to 20 matching records per payment history section. Narrow the dates to find older payments.</p>
        <p className="mt-1 text-sm text-black/50">
          Later credit collections only ({RECEIPT_ORIGIN_LABELS[RECEIPT_ORIGIN.LATER_CREDIT_COLLECTION]}).
          Walk-in cash and other sale-time payments are listed separately below.
        </p>
        <CustomerPaymentList
          payments={laterCollections}
          currency={business.currency}
          emptyTitle="No later collections recorded yet."
          emptyDetail="Payments taken after a credit sale will appear here. Sale-time cash is not a collection."
        />
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-display font-semibold">Sale-time payments</h2>
        <p className="mt-1 text-sm text-black/50">
          {RECEIPT_ORIGIN_LABELS[RECEIPT_ORIGIN.RECEIVED_AT_SALE]} — checkout tenders including walk-in cash.
          These are not later debt collections.
        </p>
        <CustomerPaymentList
          payments={saleTimePayments}
          currency={business.currency}
          emptyTitle="No sale-time payments in this list."
          emptyDetail="Walk-in cash and other checkout payments stay here, not in collections."
        />
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-display font-semibold">Unclassified payments</h2>
        <p className="mt-1 text-sm text-black/50">
          {RECEIPT_ORIGIN_LABELS[RECEIPT_ORIGIN.UNCLASSIFIED]} historic or imported rows. Origin is read from
          the stored receipt field, never inferred from time.
        </p>
        <CustomerPaymentList
          payments={unclassifiedPayments}
          currency={business.currency}
          emptyTitle="No unclassified payments."
          emptyDetail="Legacy rows without a stored origin appear here."
        />
      </section>
    </div>
  );
}
