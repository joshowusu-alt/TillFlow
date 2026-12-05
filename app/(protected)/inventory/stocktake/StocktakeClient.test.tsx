import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import StocktakeClient from './StocktakeClient';
import { stocktakeDraftKey } from './stocktake-draft';

const save = vi.hoisted(() => vi.fn());
vi.mock('@/app/actions/stocktake', () => ({ saveStocktakeCountsAction: save, completeStocktakeAction: vi.fn(), cancelStocktakeAction: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/hooks/usePosScannerBuffer', () => ({ usePosScannerBuffer: vi.fn() }));
const props = {
  stocktakeId: 'count-1', transactionNumber: 'ST-1', startedBy: 'Demo', startedAt: '2026-12-04T12:00:00Z',
  currency: 'GHS', isStale: false, actorRole: 'OWNER', actorId: 'owner', storeId: 'main',
  lines: [{ id: 'a', productId: 'p', productName: 'Milk', barcode: '001', additionalBarcodes: ['002'],
    baseUnit: 'bottle', baseUnitPlural: 'bottles', expectedBase: 5, countedBase: null, countState: 'UNCOUNTED' as const, avgCostBasePence: 100 }],
};
const key = stocktakeDraftKey('main', 'count-1', 'owner');
beforeEach(() => { localStorage.clear(); save.mockReset(); });
afterEach(cleanup);

it('restores an unsaved count after remount and clears the draft only after confirmed save', async () => {
  const view = render(<StocktakeClient {...props} />);
  fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '3' } });
  expect(localStorage.getItem(key)).toContain('"a":"3"');
  view.unmount();
  render(<StocktakeClient {...props} />);
  expect(screen.getAllByRole('spinbutton')[0]).toHaveValue(3);
  expect(screen.getByText(/Recovered counts from this device/)).toBeVisible();
  save.mockResolvedValueOnce({ success: false, error: 'Offline' });
  fireEvent.click(screen.getAllByRole('button', { name: 'Save Progress' })[0]);
  await screen.findByText('Offline');
  expect(localStorage.getItem(key)).toContain('"a":"3"');
  save.mockResolvedValueOnce({ success: true });
  fireEvent.click(screen.getAllByRole('button', { name: 'Save Progress' })[0]);
  await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ stocktakeId: 'count-1', storeId: 'main', counts: [{ lineId: 'a', countedBase: 3, confirmedZero: false }] }));
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ baseline: { counts: { a: '' }, confirmedZero: { a: false } } }));
});

it('keeps the local draft when the server rejects a stale save', async () => {
  render(<StocktakeClient {...props} />);
  fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '7' } });
  save.mockResolvedValueOnce({ success: false, error: 'Counts changed on another device. Reload and review the saved counts before continuing.' });
  fireEvent.click(screen.getAllByRole('button', { name: 'Save Progress' })[0]);
  await screen.findByText(/Counts changed on another device/);
  expect(localStorage.getItem(key)).toContain('"a":"7"');
  expect(screen.getAllByRole('spinbutton')[0]).toHaveValue(7);
});

it('does not restore or submit stale recovered counts over changed server counts', () => {
  localStorage.setItem(key, JSON.stringify({ baseline: { counts: { a: '' }, confirmedZero: { a: false } }, snapshot: { counts: { a: '3' }, confirmedZero: { a: false } } }));
  render(<StocktakeClient {...props} lines={[{ ...props.lines[0], countedBase: 4, countState: 'COUNTED' }]} />);
  expect(screen.getByRole('alert')).toHaveTextContent(/conflict/i);
  expect(screen.queryByRole('button', { name: 'Save Progress' })).toBeNull();
  expect(localStorage.getItem(key)).toContain('"a":"3"');
  expect(save).not.toHaveBeenCalled();
});

it('retains an unconfirmed physical zero as an unsaved draft, not a counted zero', async () => {
  const view = render(<StocktakeClient {...props} />);
  fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '0' } });
  save.mockResolvedValueOnce({ success: true });
  fireEvent.click(screen.getAllByRole('button', { name: 'Save Progress' })[0]);
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ counts: [] })));
  await screen.findByText('Saved 0 counts');
  expect(localStorage.getItem(key)).toContain('"a":"0"');
  view.unmount();
  render(<StocktakeClient {...props} />);
  expect(screen.getAllByRole('spinbutton')[0]).toHaveValue(0);
  expect(screen.getByText(/0\/1 counted/)).toBeInTheDocument();
});

it('keeps a draft separate when switching branches or users', () => {
  const view = render(<StocktakeClient {...props} />);
  fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '3' } });
  view.unmount();
  const second = render(<StocktakeClient {...props} storeId="other" />);
  expect(screen.getAllByRole('spinbutton')[0]).toHaveValue(null);
  second.unmount();
  render(<StocktakeClient {...props} actorId="manager" />);
  expect(screen.getAllByRole('spinbutton')[0]).toHaveValue(null);
  expect(localStorage.getItem(key)).toContain('"a":"3"');
});
