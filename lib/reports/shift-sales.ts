import { RECEIPT_ORIGIN } from '@/lib/payments/receipt-origin';
import { REPORTING_EXCLUDED_PAYMENT_STATUSES, REPORTING_EXCLUDED_SALE_STATUSES } from '@/lib/reports/reporting-scope';

export type ShiftSalesInvoice = {
  totalPence: number;
  paymentStatus: string;
  payments: { method: string; amountPence: number; status: string; receiptOrigin: string | null }[];
  salesReturn: { refundAmountPence: number } | null;
};

export type ShiftSalesSummary = {
  rows: { label: string; amountPence: number; count: number }[];
  totalPence: number;
  cashDebtCollectedPence: number;
  unavailable?: boolean;
};

// Draft activation boundary. Set to the agreed release instant in the final
// release candidate, re-run CI, and never change it on later deployments.
export const SHIFT_SALES_ACTIVATION = '2026-11-30T00:00:00.000Z';
export function isShiftSalesEligible(openedAt: Date) {
  return openedAt.getTime() >= Date.parse(SHIFT_SALES_ACTIVATION);
}

const labels: Record<string, string> = { CASH: 'Cash', MOBILE_MONEY: 'MoMo', CARD: 'Card', TRANSFER: 'Bank transfer', CREDIT: 'Customer balance' };

/** Presentation only: reconcile to recorded invoice totals, never change payment or ledger data. */
export function summarizeShiftSales(invoices: ShiftSalesInvoice[], cashDebtCollectedPence = 0): ShiftSalesSummary {
  const totals = new Map<string, { label: string; amountPence: number; count: number }>();
  let totalPence = 0;
  for (const invoice of invoices) {
    if (invoice.paymentStatus === 'VOID') continue;
    const amounts = new Map<string, number>();
    const add = (label: string, amount: number) => amounts.set(label, (amounts.get(label) ?? 0) + amount);
    const valid = invoice.payments.filter(p => !(REPORTING_EXCLUDED_PAYMENT_STATUSES as readonly string[]).includes(p.status));
    // New sale amendments deliberately persist UNCLASSIFIED (not a claim of
    // checkout receipt origin). Include their recorded method in the sale mix,
    // but never count explicitly later debt collections as new sales.
    const salePayments = valid.filter(p => p.receiptOrigin !== RECEIPT_ORIGIN.LATER_CREDIT_COLLECTION);
    if (salePayments.some(p => !p.receiptOrigin && p.amountPence !== 0)) throw new Error('Missing payment provenance for new shift');
    const amendmentRefund = salePayments.filter(p => p.amountPence < 0).reduce((sum, p) => sum - p.amountPence, 0);
    // Invoice totals already include amendments; add their recorded refunds back only for display.
    const gross = invoice.totalPence + amendmentRefund;
    let remaining = gross;
    for (const p of salePayments.filter(p => p.amountPence > 0)) {
      add(labels[p.method] ?? p.method.replaceAll('_', ' '), p.amountPence);
      remaining -= p.amountPence;
    }
    // A rejected or corrupt allocation must not be dressed up as customer debt.
    if (remaining < 0) throw new Error('Shift sale payment allocation exceeds recorded sale value');
    add('Customer balance', remaining);
    add('Refunds', -amendmentRefund);
    if (invoice.paymentStatus === 'RETURNED') {
      const refund = invoice.salesReturn?.refundAmountPence ?? 0;
      add('Refunds', -refund);
      add('Returned sale balance', -(invoice.totalPence - refund));
    }
    if (!(REPORTING_EXCLUDED_SALE_STATUSES as readonly string[]).includes(invoice.paymentStatus)) totalPence += invoice.totalPence;
    for (const [label, amountPence] of amounts) {
      if (!amountPence) continue;
      const row = totals.get(label) ?? { label, amountPence: 0, count: 0 };
      row.amountPence += amountPence;
      row.count++;
      totals.set(label, row);
    }
  }
  const order = ['Cash', 'MoMo', 'Card', 'Bank transfer', 'Customer balance', 'Refunds', 'Returned sale balance'];
  const rank = (label: string) => order.includes(label) ? order.indexOf(label) : 4;
  return { rows: [...totals.values()].filter(row => row.amountPence !== 0).sort((a, b) => rank(a.label) - rank(b.label)), totalPence, cashDebtCollectedPence };
}
