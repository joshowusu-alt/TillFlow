import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getNavTodaySales } from '@/app/actions/nav-kpis';
import { usePosTodaySales } from './usePosTodaySales';
import { posTodaySalesCacheKey } from '@/lib/pos/today-sales-line';

vi.mock('@/app/actions/nav-kpis', () => ({ getNavTodaySales: vi.fn() }));

const snapshot = (businessId = 'a', totalPence = 4800) => ({
  businessId, totalPence, txCount: 1, currency: 'GHS',
  dayKey: new Date().toISOString().slice(0, 10), timeZone: 'UTC',
  onlineOrdersCount: 0, userRole: 'CASHIER' as const,
});

describe('cashier/manager confirmed today sales', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    Reflect.set(navigator, 'onLine', true);
    vi.mocked(getNavTodaySales).mockResolvedValue(snapshot());
  });
  afterEach(() => { Reflect.set(navigator, 'onLine', true); vi.restoreAllMocks(); });

  it('never adds a potentially already committed queued sale; refreshes after sync', async () => {
    const { result } = renderHook(() => usePosTodaySales('a', 'GHS', true));
    await waitFor(() => expect(result.current?.totalPence).toBe(4800));
    act(() => window.dispatchEvent(new Event('pos:offline-sale-queued')));
    expect(result.current?.txCount).toBe(1);
    expect(result.current?.totalPence).toBe(4800);
    vi.mocked(getNavTodaySales).mockResolvedValue({ ...snapshot('a', 9600), txCount: 2 });
    act(() => window.dispatchEvent(new CustomEvent('tillflow:sync-state', { detail: { syncing: false } })));
    await waitFor(() => expect(result.current?.totalPence).toBe(9600));
    expect(result.current?.txCount).toBe(2);
  });

  it('labels the cached same-day result and discards a stale day', async () => {
    Reflect.set(navigator, 'onLine', false);
    localStorage.setItem(posTodaySalesCacheKey('a'), JSON.stringify(snapshot()));
    const { result, unmount } = renderHook(() => usePosTodaySales('a', 'GHS', true));
    await waitFor(() => expect(result.current?.cached).toBe(true));
    expect(getNavTodaySales).not.toHaveBeenCalled();
    unmount();
    localStorage.setItem(posTodaySalesCacheKey('a'), JSON.stringify({ ...snapshot(), dayKey: '2000-01-01' }));
    const stale = renderHook(() => usePosTodaySales('a', 'GHS', true));
    expect(stale.result.current).toBeNull();
  });

  it('does not publish a previous business response after switching scope or disabling the line', async () => {
    let resolve!: (value: ReturnType<typeof snapshot>) => void;
    vi.mocked(getNavTodaySales).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    vi.mocked(getNavTodaySales).mockResolvedValue(snapshot('b', 900));
    const { result, rerender } = renderHook(({ id, enabled }) => usePosTodaySales(id, 'GHS', enabled),
      { initialProps: { id: 'a', enabled: true } });
    rerender({ id: 'b', enabled: true });
    await waitFor(() => expect(result.current?.totalPence).toBe(900));
    await act(async () => resolve(snapshot()));
    expect(result.current?.businessId).toBe('b');
    rerender({ id: 'b', enabled: false });
    expect(result.current).toBeNull();
  });
});
