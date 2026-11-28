import { describe, expect, it } from 'vitest';
import { momoStatusLabel, ownerCashReason, ownerDateRange } from './owner-display';

describe('owner report presentation', () => {
  it('never exposes unknown system status values', () => {
    expect(momoStatusLabel('PENDING_MANUAL')).toBe('Waiting to confirm');
    expect(momoStatusLabel('PART_PAID')).toBe('Part paid');
    expect(momoStatusLabel('VOID')).toBe('Cancelled');
    expect(momoStatusLabel('INTERNAL_CODE')).toBe('Not available');
    expect(momoStatusLabel('constructor')).toBe('Not available');
  });
  it('formats calendar dates without timezone shifts', () => {
    expect(ownerDateRange('2026-11-22', '2026-11-28')).toBe('22–28 Nov 2026');
    expect(ownerDateRange('2026-11-28', '2026-11-28')).toBe('28 Nov 2026');
    expect(ownerDateRange('2026-12-31', '2027-01-01')).toBe('31 Dec 2026 – 1 Jan 2027');
  });
  it('uses a recorded note only for Other', () => {
    expect(ownerCashReason('OTHER', ' Top-up ', 'Other')).toBe('Top-up');
    expect(ownerCashReason('OTHER', ' ', 'Other')).toBe('Other');
    expect(ownerCashReason('COUNT_ERROR', 'Note', 'Count error')).toBe('Count error');
  });
});
