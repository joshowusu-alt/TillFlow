import { describe, expect, it } from 'vitest';
import {
  formatPosTodaySalesLine,
  isCurrentPosTodaySales,
  posTodaySalesCacheKey,
  shouldShowPosTodaySalesLine,
} from './today-sales-line';

describe('POS today-so-far line', () => {
  it('is for cashiers and managers only, never owners, and never includes profit', () => {
    expect(shouldShowPosTodaySalesLine('CASHIER')).toBe(true);
    expect(shouldShowPosTodaySalesLine('MANAGER')).toBe(true);
    expect(shouldShowPosTodaySalesLine('OWNER')).toBe(false);
    expect(formatPosTodaySalesLine(3, 1550, 'GHS')).toBe('3 transactions · GH₵15.50 sales today');
    expect(formatPosTodaySalesLine(1, 120, 'GHS')).toBe('1 transaction · GH₵1.20 sales today');
    expect(formatPosTodaySalesLine(3, 1550, 'GHS')).not.toMatch(/profit/i);
  });

  it('rejects stale, corrupt and wrong-business snapshots at tenant midnight', () => {
    const known = { businessId: 'a', dayKey: '2026-12-03', timeZone: 'Africa/Nairobi', currency: 'GHS', txCount: 4, totalPence: 10000 };
    expect(isCurrentPosTodaySales(known, 'a', new Date('2026-12-03T20:59:59Z'))).toBe(true);
    expect(isCurrentPosTodaySales(known, 'a', new Date('2026-12-03T21:00:00Z'))).toBe(false);
    expect(isCurrentPosTodaySales(known, 'b', new Date('2026-12-03T20:59:59Z'))).toBe(false);
    expect(isCurrentPosTodaySales({ ...known, timeZone: 'bad' }, 'a', new Date('2026-12-03T20:59:59Z'))).toBe(false);
    expect(isCurrentPosTodaySales({ ...known, totalPence: NaN }, 'a', new Date('2026-12-03T20:59:59Z'))).toBe(false);
    expect(posTodaySalesCacheKey('a')).not.toBe(posTodaySalesCacheKey('b'));
  });
});
