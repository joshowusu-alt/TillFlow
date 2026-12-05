import { render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SalesPage from '@/app/(protected)/sales/page';
import InventoryPage from '@/app/(protected)/inventory/page';

const { cashierLookup, salesLookup } = vi.hoisted(() => ({
  cashierLookup: vi.fn(async (_args: unknown) => [{ id: 'cashier-1', name: 'Demo cashier' }]),
  salesLookup: vi.fn(async (_args: unknown) => []),
}));

vi.mock('@/lib/auth', () => {
  const business = { id: 'biz', currency: 'GHS', timezone: 'Africa/Accra' };
  return {
    requireBusiness: async () => ({ business, user: { role: 'OWNER' } }),
    requireBusinessAndOptionalStore: async () => ({ business, store: { id: 'store' }, user: { role: 'OWNER' } }),
  };
});
vi.mock('@/lib/services/stores', () => ({ getBusinessStores: async () => ({ stores: [{ id: 'store', name: 'Main' }] }) }));
vi.mock('@/components/RefreshIndicator', () => ({ default: () => null }));
vi.mock('@/components/SearchFilter', () => ({ default: () => <input type="search" aria-label="Search products" /> }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: async () => [{ products: 3n, low: 1n, out: 1n, cost: 3n }],
    user: { findMany: cashierLookup },
    salesInvoice: { count: async () => 0, findMany: salesLookup },
    product: {
      count: async () => 3,
      findMany: async () => [3, 1, 0].map(qty => ({
        id: 'product-' + qty, name: 'Milk ' + qty, productUnits: [], reorderPointBase: 2,
        defaultCostBasePence: 600, sellingPriceBasePence: 800, inventoryBalances: [{ qtyOnHandBase: qty, avgCostBasePence: 500 }],
      })),
    },
  },
}));

afterEach(() => vi.useRealTimers());

it('starts phone filters closed and sets business-local date ranges', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
  const { container } = render(await SalesPage({}));
  const filters = container.querySelector('details')!;
  expect(filters).not.toHaveAttribute('open');
  expect(within(filters).queryByLabelText('Branch')).toBeNull();
  const nav = within(screen.getByRole('navigation', { name: 'Sales date range' }));
  const ranges = {
    Today: ['2026-11-18', '2026-11-18'], Yesterday: ['2026-11-17', '2026-11-17'],
    '7 days': ['2026-11-12', '2026-11-18'], 'This month': ['2026-11-01', '2026-11-18'], All: ['', ''],
  };
  for (const [label, [from, to]] of Object.entries(ranges)) {
    expect(nav.getByRole('link', { name: label })).toHaveAttribute('href', `/sales?from=${from}&to=${to}`);
  }
  expect(nav.getByRole('link', { name: 'Today' })).toHaveAttribute('aria-current', 'true');
  expect(within(filters).getByRole('option', { name: 'Demo cashier' })).toHaveValue('cashier-1');
  expect(cashierLookup).toHaveBeenCalledWith(expect.objectContaining({ where: { businessId: 'biz' } }));
});

it('preserves selected cashier, payment and status when changing dates', async () => {
  const { container } = render(await SalesPage({ searchParams: Promise.resolve({ cashierId: 'cashier-1', method: 'CASH', status: 'PAID', q: 'GH₵15.25' }) }));
  const filters = container.querySelector('details')!;
  expect(within(filters).getByLabelText('Cashier')).toHaveValue('cashier-1');
  expect(within(filters).getByLabelText('Payment method')).toHaveValue('CASH');
  const link = screen.getByRole('link', { name: 'Yesterday' });
  const query = new URL(link.getAttribute('href')!, 'https://example.invalid').searchParams;
  expect(Object.fromEntries(query)).toMatchObject({ cashierId: 'cashier-1', method: 'CASH', status: 'PAID', q: 'GH₵15.25' });
  expect(salesLookup).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({
    businessId: 'biz', cashierUserId: 'cashier-1', paymentStatus: 'PAID', payments: { some: { method: 'CASH' } },
    OR: expect.arrayContaining([{ totalPence: 1525 }]),
  }) }));
});

it('puts search before the compact stock tiles and leaves card details closed', async () => {
  const { container } = render(await InventoryPage({}));
  const search = screen.getByRole('searchbox');
  const tiles = screen.getByLabelText('Stock summary');
  expect(search.compareDocumentPosition(tiles) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(tiles).getByText('Needs a look')).toHaveClass('lg:hidden');
  expect(within(tiles).getAllByText('In this branch')).toHaveLength(3);
  const filters = within(screen.getByLabelText('Branch stock filters'));
  expect(filters.getByRole('link', { name: 'Low stock 1' })).toHaveAttribute('href', '/inventory?stock=low');
  expect(filters.getByRole('link', { name: 'Out of stock 1' })).toHaveAttribute('href', '/inventory?stock=out');
  expect(within(tiles).getByText('In catalogue')).toBeVisible();
  const cards = [...container.querySelectorAll('details')].filter(detail => detail.querySelector('summary')?.textContent === 'Details');
  expect(cards).toHaveLength(3);
  expect(cards.every(card => !card.open)).toBe(true);
  expect(cards.map(card => card.parentElement?.textContent?.match(/Milk \d/)?.[0])).toEqual(['Milk 0', 'Milk 1', 'Milk 3']);
});
