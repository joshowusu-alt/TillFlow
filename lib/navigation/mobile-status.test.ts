import { describe, expect, it } from 'vitest';
import { getMobileSyncStatus, mobileSyncStatusClassName } from './mobile-status';

describe('getMobileSyncStatus', () => {
  it('uses a single priority: saved offline, rejected, offline, syncing, pending, then sync ready', () => {
    expect(getMobileSyncStatus({ online: false, savedOffline: true, pendingCount: 2 }).key).toBe(
      'saved-offline',
    );
    expect(getMobileSyncStatus({ online: true, deadLetterCount: 1, pendingCount: 2 }).label).toBe(
      '1 sale rejected',
    );
    expect(getMobileSyncStatus({ online: false, pendingCount: 3 }).label).toBe('Offline · 3 pending');
    expect(getMobileSyncStatus({ online: true, syncing: true, pendingCount: 2 }).label).toBe('Syncing…');
    expect(getMobileSyncStatus({ online: true, pendingCount: 2 }).label).toBe('2 waiting to sync');
    expect(getMobileSyncStatus({ online: true }).label).toBe('Sync ready');
  });

  it('keeps the idle online label unchanged for tablet/desktop comparisons', () => {
    expect(getMobileSyncStatus({ online: true, pendingCount: 0, syncing: false })).toEqual({
      key: 'sync-ready',
      label: 'Sync ready',
    });
    expect(mobileSyncStatusClassName('sync-ready')).toBe('status-badge-online');
    expect(mobileSyncStatusClassName('offline')).toBe('status-badge-offline');
  });
});
