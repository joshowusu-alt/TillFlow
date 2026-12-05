'use client';

import { useEffect } from 'react';
import { clearScopedPurchaseDraft } from '@/lib/purchases/purchase-draft';

/** Clears a completed purchase draft once the server confirms creation. */
export default function PurchaseDraftClearer({
  storeId,
  businessId,
  actorId,
  savedDraftId,
}: {
  storeId: string;
  businessId: string;
  actorId: string;
  savedDraftId?: string;
}) {
  useEffect(() => {
    if (!savedDraftId || !storeId) return;
    clearScopedPurchaseDraft({ businessId, storeId, actorId, kind: 'full' }, savedDraftId);
  }, [savedDraftId, storeId, businessId, actorId]);

  return null;
}
