import { describe, expect, it } from 'vitest';
import { isUrgentMobileBilling } from './mobile-billing-notice';

describe('mobile billing notice', () => {
  it.each([0, 1, 2, 3])('shows a trial warning with %s days left even without a billing due date', days => {
    expect(isUrgentMobileBilling('TRIAL_DUE_SOON', null, days)).toBe(true);
  });
  it('does not interrupt operations for a non-urgent or stale trial', () => {
    expect(isUrgentMobileBilling('TRIAL_DUE_SOON', null, 4)).toBe(false);
    expect(isUrgentMobileBilling('PAID_ACTIVE', 7, 0)).toBe(false);
    expect(isUrgentMobileBilling('PAID_ACTIVE', 3, null)).toBe(true);
    expect(isUrgentMobileBilling('PAYMENT_RESTRICTED', null, null)).toBe(true);
  });
});
