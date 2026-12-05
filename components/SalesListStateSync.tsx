'use client';
import { useListState } from '@/lib/ui/use-list-state';
export default function SalesListStateSync({ route, q, page, filters }: { route: '/sales' | '/my-sales'; q: string; page: number; filters: Record<string, string | undefined> }) {
  useListState(route, { q, page, filters, restoreOnBareRoute: true, bareDefaults: { q: '', page: 1 } });
  return null;
}
