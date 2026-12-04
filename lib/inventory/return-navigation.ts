type InventoryLocation = { q?: string; stock?: string; page?: string };

export function inventoryReturnHref(location: InventoryLocation) {
  const params = new URLSearchParams();
  if (typeof location.q === 'string' && location.q.trim()) params.set('q', location.q.trim());
  if (location.stock === 'low' || location.stock === 'out' || location.stock === 'cost') params.set('stock', location.stock);
  if (typeof location.page === 'string' && /^\d+$/.test(location.page) && Number.isSafeInteger(Number(location.page)) && Number(location.page) > 1) params.set('page', location.page);
  return '/inventory' + (params.size ? '?' + params : '');
}

export function inventoryProductHref(id: string, location: InventoryLocation) {
  const params = new URLSearchParams(inventoryReturnHref(location).split('?')[1]);
  params.set('fromInventory', '1');
  return `/products/${encodeURIComponent(id)}?${params}`;
}
