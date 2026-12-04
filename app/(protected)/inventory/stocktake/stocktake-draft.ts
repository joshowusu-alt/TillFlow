export type CountSnapshot = { counts: Record<string, string>; confirmedZero: Record<string, boolean> };

export function stocktakeDraftKey(storeId: string, stocktakeId: string, actorId: string) {
  return `tillflow.stocktake.v1:${storeId}:${stocktakeId}:${actorId}`;
}

export function sameSnapshot(a: CountSnapshot, b: CountSnapshot): boolean {
  const ids = Object.keys(a.counts);
  return ids.length === Object.keys(b.counts).length && ids.every(id =>
    a.counts[id] === b.counts[id] && Boolean(a.confirmedZero[id]) === Boolean(b.confirmedZero[id]));
}

export function restoreStocktakeDraft(raw: string, server: CountSnapshot):
  | { status: 'restored'; snapshot: CountSnapshot }
  | { status: 'conflict' } {
  try {
    const value = JSON.parse(raw) as { baseline: CountSnapshot; snapshot: CountSnapshot };
    const ids = Object.keys(server.counts);
    if (Object.keys(value.snapshot.counts).length !== ids.length ||
        !ids.every(id => typeof value.snapshot.counts[id] === 'string' &&
          typeof value.snapshot.confirmedZero[id] === 'boolean')) return { status: 'conflict' };
    // A lost response can leave a draft behind even though its exact counts
    // reached the server. Do not force a conflict for that identical snapshot.
    if (!sameSnapshot(value.baseline, server) && !sameSnapshot(value.snapshot, server)) return { status: 'conflict' };
    return { status: 'restored', snapshot: value.snapshot };
  } catch {
    return { status: 'conflict' };
  }
}
