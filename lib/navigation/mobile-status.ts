/**
 * Single mobile sync/connection status. Phone chrome should show at most one
 * of these labels at a time, in this priority order.
 */
export type MobileSyncStatusKey =
  | 'saved-offline'
  | 'rejected'
  | 'offline'
  | 'syncing'
  | 'pending'
  | 'sync-ready';

export type MobileSyncStatusInput = {
  online: boolean;
  pendingCount?: number;
  syncing?: boolean;
  savedOffline?: boolean;
  deadLetterCount?: number;
};

export type MobileSyncStatus = {
  key: MobileSyncStatusKey;
  label: string;
};

export function getMobileSyncStatus(input: MobileSyncStatusInput): MobileSyncStatus {
  const pendingCount = input.pendingCount ?? 0;
  const deadLetterCount = input.deadLetterCount ?? 0;

  if (input.savedOffline) {
    return { key: 'saved-offline', label: 'Saved offline' };
  }
  if (deadLetterCount > 0) {
    return {
      key: 'rejected',
      label: `${deadLetterCount} ${deadLetterCount === 1 ? 'sale' : 'sales'} rejected`,
    };
  }
  if (!input.online) {
    return { key: 'offline', label: pendingCount > 0 ? `Offline · ${pendingCount} pending` : 'Offline' };
  }
  if (input.syncing) {
    return { key: 'syncing', label: 'Syncing…' };
  }
  if (pendingCount > 0) {
    return {
      key: 'pending',
      label: `${pendingCount} waiting to sync`,
    };
  }
  return { key: 'sync-ready', label: 'Sync ready' };
}

export function mobileSyncStatusClassName(key: MobileSyncStatusKey): string {
  if (key === 'sync-ready') return 'status-badge-online';
  if (key === 'pending' || key === 'syncing') return 'status-badge-pending';
  return 'status-badge-offline';
}
