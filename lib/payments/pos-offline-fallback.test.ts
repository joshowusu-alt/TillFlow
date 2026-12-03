import { describe, expect, it, vi } from 'vitest';
import { canCaptureCashOffline, isPosTransportError, withPosCheckoutTimeout } from './pos-offline-fallback';

describe('cash-only offline fallback', () => {
  const cash = { paymentStatus: 'PAID', paymentMethods: ['CASH'], customerId: '', loyaltyPoints: 0, references: [], requiresApproval: false };
  it('allows only plain paid walk-in cash checkout', () => {
    expect(canCaptureCashOffline(cash)).toBe(true);
    for (const changes of [
      { paymentStatus: 'UNPAID' }, { paymentStatus: 'PART_PAID' }, { customerId: 'customer' },
      { loyaltyPoints: 5 }, { references: ['reference'] }, { paymentMethods: ['CASH', 'CARD'] },
      { paymentMethods: ['MOBILE_MONEY'] }, { requiresApproval: true },
    ]) expect(canCaptureCashOffline({ ...cash, ...changes })).toBe(false);
  });
  it.each(['Load failed', 'Failed to fetch', 'NetworkError when attempting to fetch resource.', 'network reset after accept'])('recognizes %s', message => {
    expect(isPosTransportError(new TypeError(message))).toBe(true);
  });
  it('does not queue an ordinary business rejection', () => {
    expect(isPosTransportError(new Error('Insufficient stock'))).toBe(false);
  });
  it('times out at eight seconds but handles a late server resolution', async () => {
    vi.useFakeTimers();
    try {
      let resolve!: (value: string) => void;
      const late = new Promise<string>(r => { resolve = r; });
      const result = withPosCheckoutTimeout(late);
      const rejected = expect(result).rejects.toThrow('Checkout request timed out');
      await vi.advanceTimersByTimeAsync(8000);
      await rejected;
      resolve('committed');
    } finally { vi.useRealTimers(); }
  });
});
