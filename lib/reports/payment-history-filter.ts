import { localDateInstant } from '@/lib/reports/reporting-clock';
import { isPostgresRuntimeEnv } from '@/lib/database-runtime';

export function paymentHistoryContains(q: string) {
  return { contains: q, ...(isPostgresRuntimeEnv(process.env) ? { mode: 'insensitive' as const } : {}) };
}

export type PaymentHistorySearch = { q?: string; from?: string; to?: string; method?: string; status?: string; historyBranch?: string };

export function paymentHistoryFilter(search: PaymentHistorySearch | undefined, timezone: string) {
  const q = search?.q?.trim().slice(0, 120) || '';
  const amount = /^\d+(\.\d{1,2})?$/.test(q) ? Math.round(Number(q) * 100) : null;
  const start = search?.from ? localDateInstant(search.from, 'start', timezone) : null;
  const end = search?.to ? localDateInstant(search.to, 'endExclusive', timezone) : null;
  const method = ['CASH', 'CARD', 'TRANSFER', 'MOBILE_MONEY'].includes(search?.method || '') ? search!.method : undefined;
  const status = ['CONFIRMED', 'PENDING', 'PENDING_MANUAL', 'FAILED', 'CANCELLED'].includes(search?.status || '') ? search!.status : undefined;
  return { q, amount: amount !== null && Number.isSafeInteger(amount) && amount <= 2147483647 ? amount : null,
    date: { ...(start ? { gte: start } : {}), ...(end ? { lt: end } : {}) }, method, status };
}
