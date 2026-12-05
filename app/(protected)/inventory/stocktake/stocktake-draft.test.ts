import { describe, expect, it } from 'vitest';
import { restoreStocktakeDraft, sameSnapshot, stocktakeDraftKey } from './stocktake-draft';

const server = { counts: { a: '', b: '4', c: '' }, confirmedZero: { a: false, b: false, c: false } };
const draft = { counts: { a: '0', b: '7', c: '0' }, confirmedZero: { a: true, b: false, c: false } };
const raw = JSON.stringify({ baseline: server, snapshot: draft });

describe('stocktake device draft', () => {
  it('recovers exact count and zero-confirmation states', () => {
    expect(restoreStocktakeDraft(raw, server)).toEqual({ status: 'restored', snapshot: draft });
    expect(sameSnapshot(server, draft)).toBe(false);
  });
  it('does not restore over newer server counts or changed lines', () => {
    expect(restoreStocktakeDraft(raw, { ...server, counts: { ...server.counts, b: '8' } })).toEqual({ status: 'conflict' });
    expect(restoreStocktakeDraft(raw, { counts: { a: '' }, confirmedZero: { a: false } })).toEqual({ status: 'conflict' });
  });
  it('accepts an exact server match after a lost save response', () => {
    expect(restoreStocktakeDraft(raw, draft)).toEqual({ status: 'restored', snapshot: draft });
  });
  it('rejects malformed drafts and missing zero confirmation', () => {
    expect(restoreStocktakeDraft('not json', server)).toEqual({ status: 'conflict' });
    expect(restoreStocktakeDraft(JSON.stringify({ baseline: server, snapshot: { counts: draft.counts, confirmedZero: {} } }), server)).toEqual({ status: 'conflict' });
  });
  it('isolates drafts by stocktake, branch and user', () => {
    expect(new Set([
      stocktakeDraftKey('A', '1', 'owner'),
      stocktakeDraftKey('B', '1', 'owner'),
      stocktakeDraftKey('A', '2', 'owner'),
      stocktakeDraftKey('A', '1', 'manager'),
    ]).size).toBe(4);
  });
});
