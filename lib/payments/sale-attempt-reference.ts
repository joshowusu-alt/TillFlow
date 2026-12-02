/** Persist one reference per logical POS attempt. Existing online references remain readable. */
export function canonicalSaleAttemptReference(reference: string): string {
  return reference.startsWith('POS_ONLINE:')
    ? 'OFFLINE_SYNC:' + reference.slice('POS_ONLINE:'.length)
    : reference;
}

export function saleAttemptReferenceAliases(reference: string): string[] {
  const canonical = canonicalSaleAttemptReference(reference);
  if (!canonical.startsWith('OFFLINE_SYNC:')) return [canonical];
  return [canonical, 'POS_ONLINE:' + canonical.slice('OFFLINE_SYNC:'.length)];
}
