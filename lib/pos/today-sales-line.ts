import { formatMoney } from '@/lib/format';

export const POS_TODAY_SALES_ROLES = ['CASHIER', 'MANAGER'] as const;

export function shouldShowPosTodaySalesLine(role?: string | null): boolean {
  return role === 'CASHIER' || role === 'MANAGER';
}

export function formatPosTodaySalesLine(txCount: number, totalPence: number, currency: string): string {
  const count = Math.max(0, Math.round(txCount));
  const word = count === 1 ? 'transaction' : 'transactions';
  return `${count} ${word} · ${formatMoney(Math.max(0, totalPence), currency)} sales today`;
}

export function combineTodaySales(
  known: { txCount: number; totalPence: number },
  pending: { txCount: number; totalPence: number },
): { txCount: number; totalPence: number } {
  return {
    txCount: known.txCount + pending.txCount,
    totalPence: known.totalPence + pending.totalPence,
  };
}

export function pendingSalesContribution(
  sales: Array<{
    payments?: Array<{ amountPence: number }>;
    lines?: Array<{ lineSubtotalPence?: number }>;
  }>,
): { txCount: number; totalPence: number } {
  return {
    txCount: sales.length,
    totalPence: sales.reduce((sum, sale) => sum + pendingSaleTotalPence(sale), 0),
  };
}

export function posTodaySalesCacheKey(businessId: string): string {
  return `pos.todaySales.${businessId}`;
}

function pendingSaleTotalPence(sale: {
  payments?: Array<{ amountPence: number }>;
  lines?: Array<{ lineSubtotalPence?: number }>;
}): number {
  const paid = (sale.payments ?? []).reduce((sum, payment) => sum + (payment.amountPence || 0), 0);
  if (paid > 0) return paid;
  return (sale.lines ?? []).reduce((sum, line) => sum + (line.lineSubtotalPence || 0), 0);
}
