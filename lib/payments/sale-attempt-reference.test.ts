import { describe, expect, it } from 'vitest';
import { canonicalSaleAttemptReference, saleAttemptReferenceAliases } from './sale-attempt-reference';

describe('durable sale attempt identity', () => {
  it('uses one persisted identity for POS references', () => {
    expect(canonicalSaleAttemptReference('POS_ONLINE:demo-a')).toBe('OFFLINE_SYNC:demo-a');
    expect(canonicalSaleAttemptReference('OFFLINE_SYNC:demo-a')).toBe('OFFLINE_SYNC:demo-a');
  });
  it('keeps historical references readable', () => {
    expect(saleAttemptReferenceAliases('OFFLINE_SYNC:demo-a')).toEqual(
      ['OFFLINE_SYNC:demo-a', 'POS_ONLINE:demo-a'],
    );
  });
  it('keeps distinct attempts and other reference families separate', () => {
    expect(canonicalSaleAttemptReference('POS_ONLINE:demo-a')).not.toBe(canonicalSaleAttemptReference('POS_ONLINE:demo-b'));
    expect(saleAttemptReferenceAliases('WEB-demo-a')).toEqual(['WEB-demo-a']);
  });
});
