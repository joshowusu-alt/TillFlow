import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import PurchaseFormClient from './PurchaseFormClient';
import { readScopedPurchaseDraft } from '@/lib/purchases/purchase-draft';
vi.mock('next/navigation', () => { const params = new URLSearchParams(); return { useSearchParams: () => params }; });
vi.mock('react-dom', async () => ({ ...await vi.importActual<typeof import('react-dom')>('react-dom'), useFormStatus: () => ({ pending: false }) }));
vi.mock('@/app/actions/purchases', () => ({ createPurchaseAction: vi.fn() }));
vi.mock('@/app/actions/products', () => ({ quickCreateProductAction: vi.fn() }));
vi.mock('@/app/(protected)/pos/components/CameraScanner', () => ({ default: () => null }));
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
function mount(openTills = [{ tillId: 'a', tillName: 'A', shiftId: 'sa' }, { tillId: 'b', tillName: 'B', shiftId: 'sb' }]) {
  return render(<PurchaseFormClient businessId="demo" actorId="owner" storeId="scanner-demo" currency="GHS" vatEnabled={false} suppliers={[]} openTills={openTills} units={[{ id: 'each', name: 'Book' }]} products={['X','Y'].map(id => ({ id, name: `Book A · Publisher ${id}`, barcode: `00123${id}`, additionalBarcodes: [`ALT-${id}`], defaultCostBasePence: 8000, sellingPriceBasePence: 10000, vatRateBps: 0, units: [{ id: 'each', name: 'Book', conversionToBase: 1, isBaseUnit: true }] }))} />);
}
it('physical scanner Enter selects the matching publisher through its alternate code', () => {
  mount();
  const field = screen.getByLabelText('Scan with USB/Bluetooth reader');
  fireEvent.change(field, { target: { value: 'ALT-Y' } });
  expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false);
  expect(screen.getByDisplayValue('Book A · Publisher Y')).toBeInTheDocument();
  expect(field).toHaveValue('');
});
it('opens blank and never asks for a document', () => {
  const { container } = mount();
  expect(screen.getByPlaceholderText('Type to search product…')).toHaveValue('');
  expect(screen.getByLabelText(/Quantity/)).toHaveValue(null);
  expect(screen.getByLabelText('Cost per unit')).toHaveValue(null);
  expect(screen.getByRole('button', { name: 'Add line' })).toBeDisabled();
  expect(container.querySelector('input[type="file"]')).toBeNull();
  expect(screen.getByText('More details').closest('details')).not.toHaveAttribute('open');
});
it('adds an explicitly selected product to the blank cart', () => {
  mount();
  fireEvent.change(screen.getByPlaceholderText('Type to search product…'), { target: { value: 'Book A · Publisher Y' } });
  fireEvent.click(screen.getByRole('button', { name: /Book A · Publisher Y/ }));
  fireEvent.change(screen.getByLabelText(/Quantity/), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('Cost per Book'), { target: { value: '80' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
  expect(JSON.parse((document.querySelector('input[name="cart"]') as HTMLInputElement).value)).toMatchObject([{productId:'Y', qtyInUnit:2, unitCostInput:'80'}]);
});

it('finds an alternate barcode in product search and explains an empty cart', () => {
  mount();
  expect(screen.getByRole('button', { name: 'Record purchase' })).toBeDisabled();
  expect(screen.getByText('Add an item to the purchase.')).toBeVisible();
  fireEvent.change(screen.getByPlaceholderText('Type to search product…'), { target: { value: 'ALT-Y' } });
  expect(screen.getByRole('button', { name: /Book A · Publisher Y/ })).toBeVisible();
});
it('unknown scans open explicit creation and preserve the scanned identifier', () => {
  mount();
  const field = screen.getByLabelText('Scan with USB/Bluetooth reader');
  fireEvent.change(field, { target: { value: '009999' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(screen.getByText(/No product found for that barcode/)).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'New product barcode — scan with USB/Bluetooth reader' })).toHaveValue('009999');
});

it('starts unpaid, shows due dates only while money is owed and reveals payment controls when paying', () => {
  mount();
  const status = screen.getByLabelText('Payment Status');
  expect(status).toHaveValue('UNPAID');
  expect(screen.getByLabelText('Due date')).toBeInTheDocument();
  expect(screen.queryByLabelText('Where is the cash coming from?')).not.toBeInTheDocument();
  fireEvent.change(status, { target: { value: 'PAID' } });
  expect(screen.queryByLabelText('Due date')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Where is the cash coming from?')).toBeInTheDocument();
  fireEvent.change(status, { target: { value: 'PART_PAID' } });
  expect(screen.getByLabelText('Due date')).toBeInTheDocument();
});

it('keeps a restored purchase identity across remounts and creates a new one only on discard', () => {
  localStorage.setItem('tillflow:purchase-draft:scanner-demo', JSON.stringify({
    version: 1, idempotencyKey: 'receipt-retry-original', supplierId: 'supplier-a',
    cart: [{ id: 'line-X', productId: 'X', unitId: 'each', qtyInUnit: 1, unitCostInput: '80' }],
  }));
  const mounted = mount();
  expect(document.querySelector('input[name="idempotencyKey"]')).toHaveValue('receipt-retry-original');
  expect(readScopedPurchaseDraft({ businessId: 'demo', storeId: 'scanner-demo', actorId: 'owner', kind: 'full' })?.id).toBe('receipt-retry-original');
  mounted.unmount();
  sessionStorage.clear(); // A new tab has no session identity; the draft must supply it.
  mount();
  expect(document.querySelector('input[name="idempotencyKey"]')).toHaveValue('receipt-retry-original');
  fireEvent.click(screen.getByRole('button', { name: /discard/i }));
  expect(document.querySelector('input[name="idempotencyKey"]')).not.toHaveValue('receipt-retry-original');
});

it('restores unfinished line inputs and payment status after navigation', () => {
  const first = mount();
  const barcode = screen.getByLabelText('Scan with USB/Bluetooth reader');
  fireEvent.change(barcode, { target: { value: 'ALT-Y' } });
  fireEvent.keyDown(barcode, { key: 'Enter' });
  fireEvent.change(screen.getByLabelText(/Quantity/), { target: { value: '7' } });
  fireEvent.change(screen.getByLabelText('Cost per Book'), { target: { value: '19.25' } });
  fireEvent.change(screen.getByLabelText('Payment Status'), { target: { value: 'PART_PAID' } });
  fireEvent.change(document.querySelector('[name="tillId"]')!, { target: { value: 'b' } });
  first.unmount();
  mount([{ tillId: 'a', tillName: 'A', shiftId: 'sa' }]);
  expect(screen.getByDisplayValue('Book A · Publisher Y')).toBeVisible();
  expect(screen.getByLabelText(/Quantity/)).toHaveValue(7);
  expect(screen.getByLabelText('Cost per Book')).toHaveValue(19.25);
  expect(screen.getByLabelText('Payment Status')).toHaveValue('PART_PAID');
  expect(document.querySelector('[name="tillId"]')).toHaveValue('b');
  expect(screen.getByRole('option', { name: /Saved till \(closed\)/ })).toBeVisible();
});
