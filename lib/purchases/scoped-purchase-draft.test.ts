import { beforeEach, expect, it } from 'vitest';
import { clearScopedPurchaseDraft, readScopedPurchaseDraft, writeScopedPurchaseDraft } from './purchase-draft';

const scope = { businessId: 'business', storeId: 'branch', actorId: 'owner', kind: 'full' as const };
beforeEach(() => localStorage.clear());

it('only clears the saved operation, never a newer draft or another scope', () => {
  expect(writeScopedPurchaseDraft(scope, 'old', 'till-a', { qty: 1 })).toBe(true);
  expect(clearScopedPurchaseDraft(scope, 'old')).toBe(true);
  expect(writeScopedPurchaseDraft(scope, 'new', 'till-b', { qty: 2 })).toBe(true);
  expect(clearScopedPurchaseDraft(scope, 'old')).toBe(false);
  expect(readScopedPurchaseDraft(scope)).toEqual({ id: 'new', tillId: 'till-b', data: { qty: 2 } });
  for (const other of [{ ...scope, businessId: 'other' }, { ...scope, storeId: 'other' }, { ...scope, actorId: 'manager' }, { ...scope, kind: 'quick' as const }]) {
    expect(readScopedPurchaseDraft(other)).toBeNull();
    expect(clearScopedPurchaseDraft(other, 'new')).toBe(false);
  }
});

it('preserves identity when changing tills and refuses to replace another active draft', () => {
  expect(writeScopedPurchaseDraft(scope, 'attempt', 'till-a', { qty: 1 })).toBe(true);
  expect(writeScopedPurchaseDraft(scope, 'attempt', 'till-b', { qty: 3 })).toBe(true);
  expect(writeScopedPurchaseDraft(scope, 'other-attempt', 'till-b', { qty: 9 })).toBe(false);
  expect(readScopedPurchaseDraft(scope)).toEqual({ id: 'attempt', tillId: 'till-b', data: { qty: 3 } });
});
