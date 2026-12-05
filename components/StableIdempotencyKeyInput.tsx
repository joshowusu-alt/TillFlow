'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  consumeMoneyOperationKey,
  readOrCreateMoneyOperationKey,
  readStoredMoneyOperationKey,
  settleMoneyOperationKey,
} from '@/lib/money/client-operation-key';
import { captureMoneyFormDraft, moneyDraftStorageKey, restoreMoneyFormDraft, sameMoneyDraftFields, type MoneyFormDraft } from '@/lib/money/money-form-draft';
import { checkMoneyOperationStatus } from '@/app/actions/money-operation-status';

/** `scope` is `<kind>:<recordId>`; a `?paid=<recordId>` redirect marks that record's last payment as done. */
export function shouldRotateMoneyOperationKey(scope: string, paid: string | null | undefined): boolean {
  const id = paid?.trim();
  return Boolean(id) && scope.endsWith(`:${id}`);
}

/**
 * One hidden key per payment intention.
 *
 * The same key is reused for a double-click, a refresh before submit, and a remount
 * while that submission is still unresolved. The key is retired only after the
 * success page is observed, so the next equal payment gets a new key. A refresh of
 * the same `?pay=` keeps the key minted for that success.
 */
export default function StableIdempotencyKeyInput({
  scope,
  rotate = false,
  draftOwner,
}: {
  scope: string;
  rotate?: boolean;
  /** Authenticated actor and branch, never persist another actor's fields. */
  draftOwner?: string;
}) {
  const searchParams = useSearchParams();
  const paid = searchParams?.get('paid') ?? null;
  const payNonce = searchParams?.get('pay') ?? null;
  const operationKey = searchParams?.get('op') ?? null;
  const shouldRotate = rotate || shouldRotateMoneyOperationKey(scope, paid);
  const inputRef = useRef<HTMLInputElement>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [offlineBlocked, setOfflineBlocked] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState('');
  const originalDraft = useRef<MoneyFormDraft | null>(null);

  useEffect(() => {
    if (shouldRotate) {
      settleMoneyOperationKey(scope, payNonce, operationKey);
      if (operationKey && draftOwner) {
        try { sessionStorage.removeItem(moneyDraftStorageKey(draftOwner, scope, operationKey)); } catch { /* unavailable */ }
      }
    }
    setIdempotencyKey(readOrCreateMoneyOperationKey(scope, undefined, shouldRotate ? payNonce : null));
  }, [scope, shouldRotate, payNonce, operationKey, draftOwner]);

  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return undefined;
    const storageKey = draftOwner ? moneyDraftStorageKey(draftOwner, scope, idempotencyKey) : null;
    const stored = readStoredMoneyOperationKey(scope);
    setRecovery(Boolean(stored?.key === idempotencyKey && stored.consumed && !stored.settled));
    setRecoveryMessage('');
    originalDraft.current = null;
    let frame = 0;
    let isRestoring = false;
    let restoreFailed = false;
    let attempts = 0;
    try {
      const raw = storageKey ? sessionStorage.getItem(storageKey) : null;
      if (raw) {
        const draft = JSON.parse(raw) as MoneyFormDraft;
        originalDraft.current = draft;
        isRestoring = true;
        setRestoring(true);
        const restore = () => {
          const restored = restoreMoneyFormDraft(form, draft);
          if (restored || ++attempts >= 180) {
            isRestoring = false;
            restoreFailed = !restored;
            setRestoring(false);
            if (!restored) setRecoveryMessage('Some unfinished fields could not be restored. Review the original details before retrying.');
            if (draft.attachmentRequired) setRecoveryMessage('Reattach the original receipt before retrying.');
          } else frame = requestAnimationFrame(restore);
        };
        frame = requestAnimationFrame(restore);
      }
    } catch { /* storage unavailable: server idempotency remains authoritative */ }
    const save = () => {
      if (!storageKey || isRestoring || restoreFailed || readStoredMoneyOperationKey(scope)?.consumed) return;
      try { sessionStorage.setItem(storageKey, JSON.stringify(captureMoneyFormDraft(form))); } catch { /* local storage unavailable */ }
    };
    const onSubmit = (event: Event) => {
      if (isRestoring) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (!navigator.onLine) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setOfflineBlocked(true);
        return;
      }
      const current = captureMoneyFormDraft(form);
      if ((restoreFailed || readStoredMoneyOperationKey(scope)?.consumed) && originalDraft.current &&
        (!sameMoneyDraftFields(current, originalDraft.current)
          || (originalDraft.current.attachmentRequired && !current.attachmentRequired))) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setRecoveryMessage('Check status first. Retry with the original payment details and attachment.');
        return;
      }
      if (storageKey) {
        try { sessionStorage.setItem(storageKey, JSON.stringify(current)); } catch { /* server idempotency remains authoritative */ }
      }
      originalDraft.current = current;
      setOfflineBlocked(false);
      consumeMoneyOperationKey(scope);
      setRecovery(true);
    };
    form.addEventListener('submit', onSubmit, true);
    form.addEventListener('input', save);
    form.addEventListener('change', save);
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      if (shouldRotate) settleMoneyOperationKey(scope, payNonce, operationKey);
      setIdempotencyKey(readOrCreateMoneyOperationKey(scope, undefined, shouldRotate ? payNonce : null));
    };
    window.addEventListener('pageshow', onPageShow);
    return () => {
      form.removeEventListener('submit', onSubmit, true);
      form.removeEventListener('input', save);
      form.removeEventListener('change', save);
      cancelAnimationFrame(frame);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [scope, idempotencyKey, shouldRotate, payNonce, operationKey, draftOwner]);

  return <>
    <input ref={inputRef} type="hidden" name="idempotencyKey" data-money-scope={scope} value={idempotencyKey} />
    {offlineBlocked && <p role="alert" className="text-sm text-amber-800">Reconnect to record this transaction. This attempt was not sent.</p>}
    {restoring && <p role="status" className="text-sm text-muted">Restoring unfinished payment…</p>}
    {recovery && draftOwner && <div className="space-y-2 rounded-xl border border-amber-200 p-2 text-sm">
      <p>Previous submission may have been interrupted. Check status or retry with the same details.</p>
      <button type="button" className="btn-secondary min-h-11" onClick={async () => {
        if (!navigator.onLine) { setRecoveryMessage('Reconnect to check status.'); return; }
        try {
          const result = await checkMoneyOperationStatus(idempotencyKey);
          setRecoveryMessage(result.success && result.data.recorded
            ? 'Recorded. Refresh to review the payment; do not submit it again.'
            : 'Not confirmed yet. Retry using exactly the same details.');
        } catch { setRecoveryMessage('Could not check status. Keep the original details for retry.'); }
      }}>Check status</button>
    </div>}
    {recoveryMessage && <p role="status" className="text-sm text-muted">{recoveryMessage}</p>}
  </>;
}
