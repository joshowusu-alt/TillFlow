'use client';

import { useEffect, useState } from 'react';
import { getNavTodaySales } from '@/app/actions/nav-kpis';
import { NAV_KPI_REFRESH_EVENT } from '@/lib/navigation/nav-kpi-events';
import {
  isCurrentPosTodaySales,
  posTodaySalesCacheKey,
  type PosTodaySalesSnapshot,
} from '@/lib/pos/today-sales-line';

type KnownSales = { snapshot: PosTodaySalesSnapshot; cached: boolean };

/**
 * Only show server-confirmed totals. A pending retry may already be in the
 * server total (lost response), so never add the queue to recognised sales.
 * The separate sync status continues to count pending sales.
 */
export function usePosTodaySales(businessId: string, _currency: string, enabled: boolean): (PosTodaySalesSnapshot & { cached: boolean }) | null {
  const [known, setKnown] = useState<KnownSales | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    setKnown(null);
    if (!enabled) return;
    let mounted = true;
    let request = 0;
    const key = posTodaySalesCacheKey(businessId);
    try {
      const raw = window.localStorage.getItem(key);
      const cached: unknown = raw ? JSON.parse(raw) : null;
      if (isCurrentPosTodaySales(cached, businessId)) setKnown({ snapshot: cached, cached: true });
    } catch { /* Private mode or corrupt cache: keep the till usable. */ }

    const refresh = async () => {
      setNow(new Date());
      const id = ++request;
      if (!navigator.onLine) {
        setKnown(current => current ? { ...current, cached: true } : null);
        return;
      }
      try {
        const fresh = await getNavTodaySales();
        if (!mounted || id !== request || !isCurrentPosTodaySales(fresh, businessId)) return;
        const snapshot: PosTodaySalesSnapshot = {
          businessId: fresh.businessId, dayKey: fresh.dayKey, timeZone: fresh.timeZone,
          currency: fresh.currency, txCount: fresh.txCount, totalPence: fresh.totalPence,
        };
        setNow(new Date());
        setKnown({ snapshot, cached: false });
        try { window.localStorage.setItem(key, JSON.stringify(snapshot)); } catch { /* optional cache */ }
      } catch {
        if (mounted && id === request) setKnown(current => current ? { ...current, cached: true } : null);
      }
    };
    const onRefresh = () => { void refresh(); };
    const onSyncState = (event: Event) => {
      if ((event as CustomEvent<{ syncing?: boolean }>).detail?.syncing === false) void refresh();
    };
    void refresh();
    // Tick the local date guard without repeatedly loading business-wide reports.
    const interval = window.setInterval(() => setNow(new Date()), 30_000);
    window.addEventListener('online', onRefresh);
    window.addEventListener('offline', onRefresh);
    window.addEventListener('focus', onRefresh);
    window.addEventListener(NAV_KPI_REFRESH_EVENT, onRefresh);
    window.addEventListener('tillflow:sync-state', onSyncState);
    return () => {
      mounted = false;
      window.clearInterval(interval);
      window.removeEventListener('online', onRefresh);
      window.removeEventListener('offline', onRefresh);
      window.removeEventListener('focus', onRefresh);
      window.removeEventListener(NAV_KPI_REFRESH_EVENT, onRefresh);
      window.removeEventListener('tillflow:sync-state', onSyncState);
    };
  }, [businessId, enabled]);

  if (!enabled || !known || !isCurrentPosTodaySales(known.snapshot, businessId, now)) return null;
  return { ...known.snapshot, cached: known.cached };
}
