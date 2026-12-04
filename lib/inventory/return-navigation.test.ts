import { expect, it } from 'vitest';
import { inventoryProductHref, inventoryReturnHref } from './return-navigation';

it('preserves the inventory query, filter and page on product navigation', () => {
  const location = { q: 'Milk & cream', stock: 'low', page: '3' };
  expect(inventoryProductHref('p/1', location)).toBe('/products/p%2F1?q=Milk+%26+cream&stock=low&page=3&fromInventory=1');
  expect(inventoryReturnHref(location)).toBe('/inventory?q=Milk+%26+cream&stock=low&page=3');
});

it('keeps the return path local and drops invalid filters or pages', () => {
  expect(inventoryReturnHref({ q: '00123', stock: 'https://example.com', page: '-1' })).toBe('/inventory?q=00123');
});
