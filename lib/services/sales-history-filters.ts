import type { Prisma } from '@prisma/client';
import { isPostgresRuntimeEnv } from '@/lib/database-runtime';

export type SalesHistoryFilters = { q?: string; method?: string; status?: string; cashierId?: string; storeId?: string };
export const saleMethods = ['CASH', 'MOBILE_MONEY', 'CARD', 'TRANSFER'];
export const saleStatuses = ['PAID', 'PART_PAID', 'UNPAID', 'RETURNED', 'VOID'];
export function salesHistoryFilters(params: SalesHistoryFilters = {}): Prisma.SalesInvoiceWhereInput {
  const q = params.q?.trim();
  const amount = q?.replace(/^GH₵\s*/, '').replace(/,/g, '');
  const money = amount && /^\d+(\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount) * 100) : null;
  const contains = q ? { contains: q, ...(isPostgresRuntimeEnv() ? { mode: 'insensitive' as const } : {}) } : undefined;
  return {
    ...(q ? { OR: [{ transactionNumber: contains }, { customer: { name: contains } }, ...(money !== null && Number.isSafeInteger(money) && money <= 2147483647 ? [{ totalPence: money }] : [])] } : {}),
    ...(params.method && saleMethods.includes(params.method) ? { payments: { some: { method: params.method } } } : {}),
    ...(params.status && saleStatuses.includes(params.status) ? { paymentStatus: params.status } : {}),
  };
}
