import Link from 'next/link';
import PageHeader from '@/components/PageHeader';
import { prisma } from '@/lib/prisma';
import { requireBusiness } from '@/lib/auth';
import { formatMoney, formatDateTime } from '@/lib/format';
import { receivableDocumentBalance } from '@/lib/reports/receivables-balance';
import ReturnFormClient from './ReturnFormClient';

export default async function SalesReturnPage(
  props: { params: Promise<{ id: string }>; searchParams?: Promise<{ error?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const { user, business } = await requireBusiness(['MANAGER', 'OWNER']);
  if (!business) {
    return (
      <div className="card p-6 text-center">
        <div className="text-lg font-semibold">Setup Required</div>
        <div className="mt-2 text-sm text-black/60">Complete your business setup in Settings to get started.</div>
        <Link href="/settings" className="btn-primary mt-4 inline-block">Go to Settings</Link>
      </div>
    );
  }

  const invoice = await prisma.salesInvoice.findFirst({
    where: { id: params.id, businessId: business.id },
    select: {
      id: true,
      createdAt: true,
      paymentStatus: true,
      totalPence: true,
      payments: { select: { amountPence: true, status: true, method: true } },
      customer: { select: { name: true } },
      salesReturn: { select: { id: true } }
    }
  });

  if (!invoice) {
    return (
      <div className="card p-6 text-center">
        <div className="text-lg font-semibold">Sale Not Found</div>
        <div className="mt-2 text-sm text-black/60">The sale you're looking for doesn't exist.</div>
        <Link href="/sales" className="btn-primary mt-4 inline-block">Back to Sales</Link>
      </div>
    );
  }

  if (invoice.salesReturn) {
    return (
      <div className="card p-6 text-center">
        <div className="text-lg font-semibold">Already Returned</div>
        <div className="mt-2 text-sm text-black/60">This sale has already been returned or voided.</div>
        <Link href="/sales" className="btn-primary mt-4 inline-block">Back to Sales</Link>
      </div>
    );
  }

  const document = receivableDocumentBalance(invoice);
  const paid = document.paidPence;
  const balance = document.balancePence;
  const isVoid = paid === 0;
  const errorMessage = searchParams?.error ? decodeURIComponent(searchParams.error) : null;

  return (
    <div className="space-y-6">
      <PageHeader title="Return Sale" subtitle="Process a full return or void an unpaid sale." secondaryCta={{ label: '← Back to Sales', href: '/sales' }} />

      {errorMessage && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <strong>Error:</strong> {errorMessage}
        </div>
      )}

      <div className="card p-6 space-y-2 text-sm">
        <div className="flex items-center gap-2">
          <span className="text-black/50">Invoice:</span>
          <span className="font-semibold">{invoice.id.slice(0, 8)}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-black/50">Date:</span>
          <span>{formatDateTime(invoice.createdAt)}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-black/50">Customer:</span>
          <span>{invoice.customer?.name ?? 'Walk-in'}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-black/50">Total:</span>
          <span className="font-semibold">{formatMoney(invoice.totalPence, business.currency)}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-black/50">Paid:</span>
          <span className="font-semibold text-emerald-700">{formatMoney(paid, business.currency)}</span>
        </div>
        {balance > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-black/50">Balance:</span>
            <span className="font-semibold text-rose">{formatMoney(balance, business.currency)}</span>
          </div>
        )}
      </div>

      <div className="card p-6">
        <ReturnFormClient
          invoiceId={invoice.id}
          paid={paid}
          currency={business.currency}
          isVoid={isVoid}
          userRole={user.role}
          originalMethods={[...new Set(invoice.payments.filter(payment => payment.status === 'CONFIRMED' && payment.amountPence > 0).map(payment => payment.method))]}
        />
      </div>
    </div>
  );
}
