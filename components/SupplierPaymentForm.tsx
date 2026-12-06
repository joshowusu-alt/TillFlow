'use client';

import { useState } from 'react';
import SupplierCashSourceFields from '@/components/SupplierCashSourceFields';
import SubmitButton from '@/components/SubmitButton';
import { recordSupplierPaymentAction } from '@/app/actions/payments';
import StableIdempotencyKeyInput from '@/components/StableIdempotencyKeyInput';

export type OpenTillOption = {
  tillId: string;
  tillName: string;
  shiftId: string;
};

type Props = {
  invoiceId: string;
  returnTo?: string;
  today: string;
  amountPlaceholder?: string;
  /** Optional form layout class; defaults to supplier-payments grid. */
  formClassName?: string;
  openTills?: OpenTillOption[];
  storeId?: string;
  storeName?: string;
  actorId?: string;
};

/**
 * Supplier payment form with a durable client idempotency key per intentional submission.
 * Server + DB uniqueness remain authoritative; pending disable is defence in depth.
 */
export default function SupplierPaymentForm({
  invoiceId,
  returnTo,
  today,
  amountPlaceholder = '0.00',
  formClassName = 'grid gap-2 md:grid-cols-2',
  openTills = [],
  storeId,
  storeName,
  actorId,
}: Props) {
  const [method, setMethod] = useState('CASH');
  const [cashSource, setCashSource] = useState('TILL');
  return (
    <form action={recordSupplierPaymentAction} className={formClassName}>
      <input type="hidden" name="invoiceId" value={invoiceId} />
      {storeId ? <input type="hidden" name="storeId" value={storeId} /> : null}
      {storeName ? (
        <p className="text-xs font-medium text-black/55 md:col-span-2">
          This payment will be recorded in {storeName}.
        </p>
      ) : null}
      <StableIdempotencyKeyInput scope={`supplier-payment:${invoiceId}`} draftOwner={actorId ? `${actorId}:${storeId}` : undefined} />
      {returnTo ? <input type="hidden" name="returnTo" value={returnTo} /> : null}
      <div>
        <div className="text-xs font-medium text-black/50">Payment method</div>
        <select className="input" name="paymentMethod" value={method} onChange={event => setMethod(event.target.value)}>
          <option value="CASH">Cash</option>
          <option value="CARD">Card</option>
          <option value="TRANSFER">Bank Transfer</option>
          <option value="MOBILE_MONEY">Mobile Money (MoMo)</option>
        </select>
      </div>
      {method === 'CASH' ? <SupplierCashSourceFields storeId={storeId} source={cashSource} onSource={setCashSource} /> : null}
      {method === 'CASH' && cashSource === 'TILL' ? <div>
        <div className="text-xs font-medium text-black/50">Till (cash from this drawer)</div>
        <select
          className="input"
          name="tillId"
          required={openTills.length > 0}
          defaultValue={openTills.length === 1 ? openTills[0].tillId : ''}
        >
          {openTills.length === 0 ? (
            <option value="">No open till — open a till for cash</option>
          ) : (
            <>
              {openTills.length > 1 ? <option value="">Select till…</option> : null}
              {openTills.map((till) => (
                <option key={till.tillId} value={till.tillId}>
                  {till.tillName}
                </option>
              ))}
            </>
          )}
        </select>
      </div> : null}
      <div>
        <div className="text-xs font-medium text-black/50">Amount paid</div>
        <input
          className="input"
          name="amount"
          type="number"
          min={0.01}
          required
          step="0.01"
          inputMode="decimal"
          placeholder={amountPlaceholder}
        />
      </div>
      <div>
        <div className="text-xs font-medium text-black/50">Payment date</div>
        <input
          className="input"
          name="paidAt"
          type="date"
          defaultValue={today}
        />
      </div>
      <div>
        <div className="text-xs font-medium text-black/50">Notes (optional)</div>
        <input
          className="input"
          name="notes"
          type="text"
          placeholder="e.g. cheque #1234"
        />
      </div>
      <div className="text-xs text-black/45 md:col-span-2 sm:col-span-2 lg:col-span-4">
        Enter the amount paid. Do not exceed the amount owed.
      </div>
      <div data-money-save-bar className="space-y-2 md:col-span-2 sm:col-span-2 lg:col-span-4 sticky bottom-[var(--mobile-bottom-nav-height)] bg-white p-2 md:static">
        {method === 'CASH' && cashSource === 'TILL' && !openTills.length && <p className="text-xs text-muted">Open a till or choose another funding source.</p>}
        <SubmitButton className="btn-primary min-h-11 w-full text-sm sm:w-auto" loadingText="Recording…" disabled={method === 'CASH' && cashSource === 'TILL' && !openTills.length}>
          Record payment
        </SubmitButton>
      </div>
    </form>
  );
}
