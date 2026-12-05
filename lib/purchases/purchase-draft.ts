export const PURCHASE_DRAFT_VERSION = 1;

export type PurchaseDraftScope = { businessId: string; storeId: string; actorId: string; kind: 'full' | 'quick' };
type DraftPointer = { id: string; tillId: string };
const scopeKey = (scope: PurchaseDraftScope) => ['tillflow:purchase-draft:v2', scope.businessId, scope.storeId, scope.actorId, scope.kind].map(encodeURIComponent).join(':');
const pointerKey = (scope: PurchaseDraftScope) => scopeKey(scope) + ':active';
const recordKey = (scope: PurchaseDraftScope, pointer: DraftPointer) => scopeKey(scope) + ':' + encodeURIComponent(pointer.tillId) + ':' + encodeURIComponent(pointer.id);

function readPointer(scope: PurchaseDraftScope): DraftPointer | null {
  const raw = localStorage.getItem(pointerKey(scope));
  if (!raw) return null;
  const parsed = JSON.parse(raw) as DraftPointer;
  if (typeof parsed.id !== 'string' || !parsed.id || typeof parsed.tillId !== 'string') throw new Error('Invalid purchase draft');
  return parsed;
}

export function readScopedPurchaseDraft<T>(scope: PurchaseDraftScope): { id: string; tillId: string; data: T } | null {
  const pointer = readPointer(scope);
  if (!pointer) return null;
  const raw = localStorage.getItem(recordKey(scope, pointer));
  if (!raw) throw new Error('Purchase draft is missing');
  return { ...pointer, data: JSON.parse(raw) as T };
}

/** Store the exact retry identity before submitting. Never replace another active draft. */
export function writeScopedPurchaseDraft<T>(scope: PurchaseDraftScope, id: string, tillId: string, data: T): boolean {
  try {
    const previous = readPointer(scope);
    if (previous && previous.id !== id) return false;
    const next = { id, tillId };
    localStorage.setItem(recordKey(scope, next), JSON.stringify(data));
    localStorage.setItem(pointerKey(scope), JSON.stringify(next));
    if (previous && previous.tillId !== next.tillId) localStorage.removeItem(recordKey(scope, previous));
    return true;
  } catch { return false; }
}

/** A stale receipt or tab cannot remove a newer draft. */
export function clearScopedPurchaseDraft(scope: PurchaseDraftScope, savedId: string): boolean {
  try {
    const pointer = readPointer(scope);
    if (!pointer || pointer.id !== savedId) return false;
    localStorage.removeItem(recordKey(scope, pointer));
    localStorage.removeItem(pointerKey(scope));
    return true;
  } catch { return false; }
}

export function getPurchaseDraftStorageKey(storeId: string) {
  return `tillflow:purchase-draft:${storeId}`;
}

export function getPurchaseOperationKeyStorageKey(storeId: string) {
  return `tillflow:purchase-op-key:${storeId}`;
}

/** Reuse the same paid-purchase identity across retries and remounts. */
export function readOrCreatePurchaseOperationKey(storeId: string, fallback?: string) {
  const next = fallback?.trim() || crypto.randomUUID();
  if (typeof window === 'undefined') return next;
  try {
    const storageKey = getPurchaseOperationKeyStorageKey(storeId);
    const existing = window.sessionStorage.getItem(storageKey)?.trim();
    if (existing) return existing;
    window.sessionStorage.setItem(storageKey, next);
    return next;
  } catch {
    return next;
  }
}

export function clearPurchaseOperationKey(storeId: string) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(getPurchaseOperationKeyStorageKey(storeId));
  } catch {
    // Ignore storage failures in private mode.
  }
}

export function clearPurchaseDraft(storeId: string) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getPurchaseDraftStorageKey(storeId));
  } catch {
    // Ignore storage failures in private mode or quota errors.
  }
}
