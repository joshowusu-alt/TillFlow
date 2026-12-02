'use client';

import SearchFilter from '@/components/SearchFilter';
import { useMatchMedia } from '@/hooks/useMatchMedia';

export default function InventorySearch() {
  const phone = useMatchMedia('(max-width: 639px)');
  return <SearchFilter placeholder="Search products…" documentNavigation={!phone} />;
}
