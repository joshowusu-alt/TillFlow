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

export function posTodaySalesCacheKey(businessId: string): string {
  return `pos.todaySales.v2.${businessId}`;
}

export type PosTodaySalesSnapshot = {
  businessId: string;
  dayKey: string;
  timeZone: string;
  txCount: number;
  totalPence: number;
  currency: string;
};

/** Old-day, corrupt and other-business cached figures must never be labelled today. */
export function isCurrentPosTodaySales(value: unknown, businessId: string, now = new Date()): value is PosTodaySalesSnapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as Partial<PosTodaySalesSnapshot>;
  if (snapshot.businessId !== businessId || typeof snapshot.timeZone !== 'string' ||
      typeof snapshot.dayKey !== 'string' || typeof snapshot.currency !== 'string' ||
      !Number.isSafeInteger(snapshot.txCount) || !Number.isSafeInteger(snapshot.totalPence) ||
      (snapshot.txCount ?? -1) < 0) return false;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: snapshot.timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now);
    const part = (type: string) => parts.find(p => p.type === type)?.value;
    return snapshot.dayKey === `${part('year')}-${part('month')}-${part('day')}`;
  } catch {
    return false;
  }
}
