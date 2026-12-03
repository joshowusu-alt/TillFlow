'use client';

import { useEffect, useState } from 'react';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import { getPendingSaleCount } from '@/lib/offline';
import { getDeadLetterCount } from '@/lib/offline/dead-letter';
import {
  getMobileSyncStatus,
  mobileSyncStatusClassName,
  type MobileSyncStatus,
} from '@/lib/navigation/mobile-status';


/**
 * Phone header / status-strip label. One status at a time, shared priority
 * with the floating NetworkStatus pill (which is hidden on phones).
 */
export function useMobileSyncStatus(): MobileSyncStatus & { className: string } {
  const online = useNetworkStatus();
  const [pendingCount, setPendingCount] = useState(0);
  const [deadLetterCount, setDeadLetterCount] = useState(0);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    let mounted = true;

    const refresh = async () => {
      try {
        const [pending, deadLetters] = await Promise.all([getPendingSaleCount(), getDeadLetterCount()]);
        if (!mounted) return;
        setPendingCount(pending);
        setDeadLetterCount(deadLetters);
      } catch {
        if (!mounted) return;
        setPendingCount(0);
        setDeadLetterCount(0);
      }
    };

    const onQueued = () => { void refresh(); };

    const onSyncState = (event: Event) => {
      const detail = (event as CustomEvent<{ syncing?: boolean; pendingCount?: number; deadLetterCount?: number }>)
        .detail;
      if (typeof detail?.syncing === 'boolean') setSyncing(detail.syncing);
      if (typeof detail?.pendingCount === 'number') setPendingCount(detail.pendingCount);
      if (typeof detail?.deadLetterCount === 'number') setDeadLetterCount(detail.deadLetterCount);
    };

    void refresh();
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    window.addEventListener('pos:offline-sale-queued', onQueued);
    window.addEventListener('tillflow:sync-state', onSyncState);

    return () => {
      mounted = false;
      window.clearInterval(interval);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
      window.removeEventListener('pos:offline-sale-queued', onQueued);
      window.removeEventListener('tillflow:sync-state', onSyncState);
    };
  }, []);

  const status = getMobileSyncStatus({ online, pendingCount, syncing, deadLetterCount });
  return { ...status, className: mobileSyncStatusClassName(status.key) };
}
