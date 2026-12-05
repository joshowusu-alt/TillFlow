import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => {
  const line = { id: 'line', expectedBase: 10, countedBase: 7, countedAt: new Date(), countState: 'COUNTED', adjusted: false };
  const tx = {
    stocktake: {
      updateMany: vi.fn(async () => ({ count: 1 })),
      findFirst: vi.fn(async () => ({ status: 'IN_PROGRESS', storeId: 'store', lines: [line] })),
    },
    stocktakeLine: { update: vi.fn(async () => ({})) },
  };
  return { tx, line, transaction: vi.fn(async (fn: (value: typeof tx) => unknown) => fn(tx)) };
});
vi.mock('@/lib/prisma', () => ({ prisma: { business: { findUnique: async () => ({ plan: 'GROWTH', mode: 'ADVANCED', storeMode: 'SINGLE' }) }, $transaction: m.transaction } }));
vi.mock('@/lib/action-utils', () => ({
  requireSelectedStoreContext: async () => ({ user: { id: 'owner' }, storeId: 'store', businessId: 'biz' }),
  safeAction: async (fn: () => unknown) => fn(),
  err: (error: string) => ({ success: false, error }),
}));
vi.mock('@/lib/services/inventory-decrease', () => ({ createInventoryDecrease: vi.fn(), InventoryDecreaseError: Error }));
vi.mock('@/lib/audit', () => ({ audit: vi.fn() }));
vi.mock('@/app/actions/stock-alerts', () => ({ checkAndSendLowStockAlert: vi.fn() }));
vi.mock('@/lib/cache/pos-tags', () => ({ revalidatePosCatalog: vi.fn() }));
vi.mock('@/lib/services/document-numbers', () => ({ reserveNextDocumentNumber: vi.fn() }));

import { saveStocktakeCountsAction } from '@/app/actions/stocktake';

const payload = (baseline: string, count: number) => ({
  stocktakeId: 'stocktake', storeId: 'store',
  baseline: { counts: { line: baseline }, confirmedZero: { line: false } },
  counts: [{ lineId: 'line', countedBase: count }],
});

describe('stocktake save transaction conflict protection', () => {
  beforeEach(() => { vi.clearAllMocks(); m.tx.stocktake.updateMany.mockResolvedValue({ count: 1 }); });
  it('locks the scoped pending stocktake before reading and blocks a stale overwrite', async () => {
    expect(await saveStocktakeCountsAction(payload('6', 8))).toMatchObject({ success: false, error: expect.stringContaining('another device') });
    expect(m.tx.stocktake.updateMany).toHaveBeenCalledWith({ where: { id: 'stocktake', storeId: 'store', store: { businessId: 'biz' }, status: 'IN_PROGRESS' }, data: { status: 'IN_PROGRESS' } });
    expect(m.tx.stocktake.updateMany.mock.invocationCallOrder[0]).toBeLessThan(m.tx.stocktake.findFirst.mock.invocationCallOrder[0]);
    expect(m.tx.stocktakeLine.update).not.toHaveBeenCalled();
  });
  it('accepts an exact lost-response retry without a second write', async () => {
    expect(await saveStocktakeCountsAction(payload('6', 7))).toEqual({ success: true });
    expect(m.tx.stocktakeLine.update).not.toHaveBeenCalled();
    expect(await saveStocktakeCountsAction(payload('7', 7))).toEqual({ success: true });
    expect(m.tx.stocktakeLine.update).not.toHaveBeenCalled();
  });
  it('does not clear a newer count from a stale blank screen', async () => {
    expect(await saveStocktakeCountsAction({ ...payload('', 0), counts: [], clearedLineIds: ['line'] })).toMatchObject({ success: false });
    expect(m.tx.stocktakeLine.update).not.toHaveBeenCalled();
  });
  it('allows a current snapshot to save and rejects a closed stocktake', async () => {
    expect(await saveStocktakeCountsAction(payload('7', 9))).toEqual({ success: true });
    expect(m.tx.stocktakeLine.update).toHaveBeenCalledOnce();
    m.tx.stocktake.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await saveStocktakeCountsAction(payload('7', 9))).toMatchObject({ success: false });
    expect(m.tx.stocktakeLine.update).toHaveBeenCalledOnce();
  });
});
