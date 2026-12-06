import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';

let params = new URLSearchParams('');
vi.mock('next/navigation', () => ({
  useSearchParams: () => params,
}));
vi.mock('@/app/actions/money-operation-status', () => ({ checkMoneyOperationStatus: vi.fn() }));

import StableIdempotencyKeyInput, { shouldRotateMoneyOperationKey } from './StableIdempotencyKeyInput';

function keyOf(container: HTMLElement) {
  return (container.querySelector('input[name="idempotencyKey"]') as HTMLInputElement).value;
}

describe('StableIdempotencyKeyInput', () => {
  afterEach(() => {
    cleanup();
    window.sessionStorage.clear();
    params = new URLSearchParams('');
  });

  it('only rotates for the record named in ?paid=', () => {
    expect(shouldRotateMoneyOperationKey('expense-payment:exp1', 'exp1')).toBe(true);
    expect(shouldRotateMoneyOperationKey('expense-payment:exp1', 'exp2')).toBe(false);
    expect(shouldRotateMoneyOperationKey('supplier-payment:inv1', 'inv1')).toBe(true);
    expect(shouldRotateMoneyOperationKey('customer-receipt:sale1', 'sale1')).toBe(true);
    expect(shouldRotateMoneyOperationKey('expense-payment:exp1', null)).toBe(false);
    expect(shouldRotateMoneyOperationKey('expense-payment:exp1', '')).toBe(false);
  });

  it('keeps one key for a double submit, then mints a new key for the next intention', () => {
    const view = render(
      <form>
        <StableIdempotencyKeyInput scope="supplier-payment:inv1" />
        <button type="submit">Record payment</button>
      </form>,
    );
    const first = keyOf(view.container);
    fireEvent.submit(view.container.querySelector('form')!);
    fireEvent.submit(view.container.querySelector('form')!);
    expect(keyOf(view.container)).toBe(first);

    cleanup();
    const remounted = render(
      <form>
        <StableIdempotencyKeyInput scope="supplier-payment:inv1" />
      </form>,
    );
    expect(keyOf(remounted.container)).toBe(first);
    cleanup();

    params = new URLSearchParams('paid=inv1&pay=p1');
    const next = render(
      <form>
        <StableIdempotencyKeyInput scope="supplier-payment:inv1" />
      </form>,
    );
    expect(keyOf(next.container)).not.toBe(first);
  });

  it('reuses the in-flight key when the same success page is shown again before the retry is acknowledged', () => {
    params = new URLSearchParams('paid=exp1&pay=p1');
    const first = render(
      <form>
        <StableIdempotencyKeyInput scope="expense-payment:exp1" />
      </form>,
    );
    const key1 = keyOf(first.container);
    fireEvent.submit(first.container.querySelector('form')!);
    cleanup();

    const retry = render(
      <form>
        <StableIdempotencyKeyInput scope="expense-payment:exp1" />
      </form>,
    );
    expect(keyOf(retry.container)).toBe(key1);
  });

  it('rotates on each successive ?pay= while ?paid= stays the same', () => {
    params = new URLSearchParams('paid=exp1&pay=p1');
    const first = render(<StableIdempotencyKeyInput scope="expense-payment:exp1" />);
    const key1 = keyOf(first.container);
    cleanup();

    params = new URLSearchParams('paid=exp1&pay=p2');
    const second = render(<StableIdempotencyKeyInput scope="expense-payment:exp1" />);
    const key2 = keyOf(second.container);
    expect(key2).not.toBe(key1);
    cleanup();

    params = new URLSearchParams('paid=other&pay=p3');
    const third = render(<StableIdempotencyKeyInput scope="expense-payment:exp1" />);
    expect(keyOf(third.container)).toBe(key2);
  });

  it('keeps the same key across a remount before any submit', () => {
    const first = render(<StableIdempotencyKeyInput scope="customer-receipt:sale1" />);
    const key1 = keyOf(first.container);
    cleanup();
    const second = render(<StableIdempotencyKeyInput scope="customer-receipt:sale1" />);
    expect(keyOf(second.container)).toBe(key1);
  });

  it('refuses an offline submit without retiring the operation identity', () => {
    vi.stubGlobal('navigator', { onLine: false });
    try {
      const view = render(<form><StableIdempotencyKeyInput scope="customer-receipt:sale1" /></form>);
      const original = keyOf(view.container);
      expect(fireEvent.submit(view.container.querySelector('form')!)).toBe(false);
      expect(view.getByRole('alert')).toHaveTextContent('This attempt was not sent');
      expect(keyOf(view.container)).toBe(original);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('restores unfinished fields and the operation key after a remount', async () => {
    const renderForm = () => render(<form><StableIdempotencyKeyInput scope="customer-receipt:invoice1" draftOwner="actor:branch" />
      <input name="amount" defaultValue="" /><input name="reference" defaultValue="" /></form>);
    const first = renderForm();
    const original = keyOf(first.container);
    fireEvent.change(first.container.querySelector('[name="amount"]')!, { target: { value: '48.00' } });
    fireEvent.change(first.container.querySelector('[name="reference"]')!, { target: { value: 'RCPT-1' } });
    fireEvent.submit(first.container.querySelector('form')!);
    cleanup();
    const next = renderForm();
    await waitFor(() => {
      expect(keyOf(next.container)).toBe(original);
      expect(next.container.querySelector('[name="amount"]')).toHaveValue('48.00');
      expect(next.container.querySelector('[name="reference"]')).toHaveValue('RCPT-1');
    });
    expect(next.getByRole('button', { name: 'Check status' })).toBeVisible();
  });

  it('does not retire a newer operation when an older success page is revisited', () => {
    const first = render(<form><StableIdempotencyKeyInput scope="expense-payment:exp1" /></form>);
    const oldKey = keyOf(first.container);
    fireEvent.submit(first.container.querySelector('form')!);
    cleanup();
    params = new URLSearchParams(`paid=exp1&pay=pay1&op=${oldKey}`);
    const second = render(<form><StableIdempotencyKeyInput scope="expense-payment:exp1" /></form>);
    const newKey = keyOf(second.container);
    expect(newKey).not.toBe(oldKey);
    fireEvent.submit(second.container.querySelector('form')!);
    cleanup();
    const retry = render(<form><StableIdempotencyKeyInput scope="expense-payment:exp1" /></form>);
    expect(keyOf(retry.container)).toBe(newKey);
  });

  it('restores controlled payment method and its conditional funding fields', async () => {
    function Form() {
      const [method, setMethod] = React.useState('TRANSFER');
      const [source, setSource] = React.useState('TILL');
      return <form><StableIdempotencyKeyInput scope="expense-payment:controlled" draftOwner="actor:branch" />
        <select name="method" value={method} onChange={event => setMethod(event.target.value)}>
          <option value="TRANSFER">Transfer</option><option value="CASH">Cash</option>
        </select>
        {method === 'CASH' && <select name="cashSource" value={source} onChange={event => setSource(event.target.value)}>
          <option value="TILL">Till</option><option value="OWNER_LOAN">Owner loan</option>
        </select>}
        {method === 'CASH' && source === 'OWNER_LOAN' && <input name="fundingOwnerId" />}
      </form>;
    }
    const first = render(<Form />);
    fireEvent.change(first.container.querySelector('[name="method"]')!, { target: { value: 'CASH' } });
    fireEvent.change(first.container.querySelector('[name="cashSource"]')!, { target: { value: 'OWNER_LOAN' } });
    fireEvent.change(first.container.querySelector('[name="fundingOwnerId"]')!, { target: { value: 'owner-1' } });
    fireEvent.submit(first.container.querySelector('form')!);
    cleanup();
    const retry = render(<Form />);
    await waitFor(() => expect(retry.container.querySelector('[name="fundingOwnerId"]')).toHaveValue('owner-1'));
  });
});
