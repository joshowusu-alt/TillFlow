'use client';

import Link from 'next/link';
import { useState, useRef } from 'react';
import { recordCustomerPaymentAction } from '@/app/actions/payments';
import { recordSupplierPaymentAction } from '@/app/actions/payments';
import StableIdempotencyKeyInput from '@/components/StableIdempotencyKeyInput';

type Props = {
  invoiceId: string;
  outstandingPence: number;
  currency: string;
  type: 'customer' | 'supplier';
  returnTo: string;
  storeId?: string;
  actorId?: string;
};

export default function InlinePaymentForm({ invoiceId, outstandingPence, currency, type, returnTo, storeId, actorId }: Props) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const action = type === 'customer' ? recordCustomerPaymentAction : recordSupplierPaymentAction;
  const outstanding = (outstandingPence / 100).toFixed(2);

  if (type === 'supplier') return <Link className="btn-ghost text-xs text-primary font-semibold" href={`/purchases/${invoiceId}#record-payment`}>Record payment</Link>;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setSubmitting(false);
          setOpen(true);
        }}
        className="btn-ghost text-xs text-primary font-semibold"
      >
        {type === 'customer' ? 'Collect' : 'Pay'}
      </button>
    );
  }

  return (
    <form
      ref={formRef}
      action={action}
      onSubmit={() => setSubmitting(true)}
      className="flex flex-wrap items-end gap-2"
    >
      <input type="hidden" name="invoiceId" value={invoiceId} />
      {storeId ? <input type="hidden" name="storeId" value={storeId} /> : null}
      <input type="hidden" name="returnTo" value={returnTo} />
      <StableIdempotencyKeyInput
        draftOwner={actorId ? `${actorId}:${storeId}` : undefined}
        scope={type === 'customer' ? `customer-receipt:${invoiceId}` : `supplier-payment:${invoiceId}`}
      />
      <select name="paymentMethod" className="input min-h-11 text-base w-full sm:w-32" defaultValue="CASH">
        <option value="CASH">Cash</option>
        <option value="CARD">Card</option>
        <option value="MOBILE_MONEY">MoMo</option>
        <option value="TRANSFER">Transfer</option>
      </select>
      <input
        name="amount"
        type="number"
        step="0.01"
        min="0.01"
        max={outstanding}
        required
        defaultValue={outstanding}
        className="input min-h-11 text-base w-full sm:w-32"
        placeholder="Amt"
        aria-label={`Amount (${currency})`}
      />
      <button
        type="submit"
        disabled={submitting}
        className="btn-primary min-h-11 px-3 text-sm"
      >
        {submitting ? 'Saving payment…' : 'Confirm'}
      </button>
      <button
        type="button"
        onClick={() => {
          setOpen(false);
          setSubmitting(false);
        }}
        className="btn-ghost py-1 px-2 text-xs text-muted"
      >
        Cancel
      </button>
    </form>
  );
}
