'use client';

import { useEffect, useState } from 'react';
import { getNavTodaySales } from '@/app/actions/nav-kpis';
import { getPendingSales } from '@/lib/offline';
import { NAV_KPI_REFRESH_EVENT } from '@/lib/navigation/nav-kpi-events';
import {
  combineTodaySales,
  pendingSalesContribution,
  posTodaySalesCacheKey,
} from '@/lib/pos/today-sales-line';

type TodaySales = { txCount: number; totalPence: number; currency: string };

function readCache(businessId: string, fallbackCurrency: string): TodaySales | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(posTodaySalesCacheKey(businessId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TodaySales>;
    if (typeof parsed.txCount !== 'number' || typeof parsed.totalPence !== 'number') return null;
    return {
      txCount: parsed.txCount,
      totalPence: parsed.totalPence,
      currency: typeof parsed.currency === 'string' ? parsed.currency : fallbackCurrency,
    };
  } catch {
    return null;
  }
}

function writeCache(businessId: string, value: TodaySales) {
  try {
    window.localStorage.setItem(posTodaySalesCacheKey(businessId), JSON.stringify(value));
  } catch {
    // Private mode or a full cache must not block the till.
  }
}

/**
 * Business-wide today sales for the cashier/manager POS line.
 * Uses the last successful server total, then adds unsynced offline sales.
 */
export function usePosTodaySales(businessId: string, currency: string, enabled: boolean): TodaySales | null {
  const [known, setKnown] = useState<TodaySales | null>(() => (enabled ? readCache(businessId, currency) : null));
  const [pending, setPending] = useState({ txCount: 0, totalPence: 0 });

  useEffect(() => {
    if (!enabled) return undefined;
    let mounted = true;

    const refreshKnown = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      try {
        const fresh = await getNavTodaySales();
        if (!mounted) return;
        const next = { txCount: fresh.txCount, totalPence: fresh.totalPence, currency: fresh.currency };
        setKnown(next);
        writeCache(businessId, next);
      } catch {
        // Keep the last known figure.
      }
    };

    const refreshPending = async () => {
      try {
        const queued = await getPendingSales(businessId);
        if (!mounted) return;
        setPending(pendingSalesContribution(queued.filter((sale) => sale.status === 'pending' && !sale.synced)));
      } catch {
        if (mounted) setPending({ txCount: 0, totalPence: 0 });
      }
    };

    void refreshKnown();
    void refreshPending();

    const onSale = () => {
      void refreshKnown();
      void refreshPending();
    };
    window.addEventListener('online', onSale);
    window.addEventListener('pos:offline-sale-queued', onSale);
    window.addEventListener(NAV_KPI_REFRESH_EVENT, onSale);
    return () => {
      mounted = false;
      window.removeEventListener('online', onSale);
      window.removeEventListener('pos:offline-sale-queued', onSale);
      window.removeEventListener(NAV_KPI_REFRESH_EVENT, onSale);
    };
  }, [businessId, currency, enabled]);

  if (!enabled || !known) return pending.txCount > 0
    ? { ...combineTodaySales({ txCount: 0, totalPence: 0 }, pending), currency }
    : null;
  const combined = combineTodaySales(known, pending);
  return { ...combined, currency: known.currency };
}
