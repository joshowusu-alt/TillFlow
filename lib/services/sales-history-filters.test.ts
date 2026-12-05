import { expect, it } from 'vitest';
import { salesHistoryFilters } from './sales-history-filters';
it('matches invoice, customer and exact GH₵ amount without changing existing scope', () => {
  expect(salesHistoryFilters({ q: 'GH₵15.25', method: 'CASH', status: 'PART_PAID' })).toMatchObject({
    OR: [{ transactionNumber: { contains: 'GH₵15.25' } }, { customer: { name: { contains: 'GH₵15.25' } } }, { totalPence: 1525 }],
    payments: { some: { method: 'CASH' } }, paymentStatus: 'PART_PAID',
  });
  expect(salesHistoryFilters({ cashierId: 'ignored', storeId: 'ignored' })).toEqual({});
});
