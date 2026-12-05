/**
 * Customer document balance. Not stamped authoritative v1.
 * Only SalesPayment.status = CONFIRMED reduces the balance.
 * A negative balancePence is a reconciling excess, not a silent zero.
 */
export type ReceivablePayment = {
  amountPence: number;
  status: string;
};

export type ReceivableDocument = {
  paymentStatus: string;
  totalPence: number;
  payments: ReceivablePayment[];
};

export type DocumentBalance = {
  paidPence: number;
  balancePence: number;
  excessPence: number;
};

const CLOSED = new Set(['RETURNED', 'VOID']);

export function receivableDocumentBalance(invoice: ReceivableDocument): DocumentBalance {
  if (CLOSED.has(invoice.paymentStatus)) {
    return { paidPence: 0, balancePence: 0, excessPence: 0 };
  }
  const paidPence = invoice.payments.reduce(
    (sum, payment) => sum + (payment.status === 'CONFIRMED' ? payment.amountPence : 0),
    0,
  );
  const balancePence = invoice.totalPence - paidPence;
  return {
    paidPence,
    balancePence,
    excessPence: balancePence < 0 ? -balancePence : 0,
  };
}

export function sumReceivableBalances(invoices: ReceivableDocument[]): number {
  return invoices.reduce((sum, invoice) => sum + receivableDocumentBalance(invoice).balancePence, 0);
}

/** Pending tenders reserve capacity without reducing the confirmed receivable. */
export function receivableCollectionBalance(invoice: ReceivableDocument) {
  const confirmed = receivableDocumentBalance(invoice);
  const pendingPence = CLOSED.has(invoice.paymentStatus) ? 0 : invoice.payments.reduce(
    (sum, payment) => sum + (['PENDING', 'PENDING_MANUAL'].includes(payment.status) ? payment.amountPence : 0), 0,
  );
  return { ...confirmed, pendingPence, collectablePence: Math.max(0, confirmed.balancePence - pendingPence) };
}
