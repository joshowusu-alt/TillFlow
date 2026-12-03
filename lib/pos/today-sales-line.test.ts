import { describe, expect, it } from 'vitest';
import {
  combineTodaySales,
  formatPosTodaySalesLine,
  pendingSalesContribution,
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

  it('adds pending offline sales onto the last known business-wide total', () => {
    const known = { txCount: 4, totalPence: 10000 };
    const pending = pendingSalesContribution([
      { payments: [{ amountPence: 120 }] },
      { payments: [{ amountPence: 250 }] },
    ]);
    expect(combineTodaySales(known, pending)).toEqual({ txCount: 6, totalPence: 10370 });
  });
});
