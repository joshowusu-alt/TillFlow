'use client';

import { usePosTodaySales } from '@/hooks/usePosTodaySales';
import { formatPosTodaySalesLine, shouldShowPosTodaySalesLine } from '@/lib/pos/today-sales-line';

export function PosTodaySalesLine({
  businessId,
  currency,
  userRole,
}: {
  businessId: string;
  currency: string;
  userRole?: string | null;
}) {
  const enabled = shouldShowPosTodaySalesLine(userRole);
  const sales = usePosTodaySales(businessId, currency, enabled);
  if (!enabled || !sales) return null;
  return (
    <p
      data-pos-today-sales="true"
      className="md:hidden rounded-xl border border-accent/15 bg-white px-3 py-2 text-sm font-semibold tabular-nums text-ink"
    >
      {formatPosTodaySalesLine(sales.txCount, sales.totalPence, sales.currency)}
      {sales.cached ? ' · Last confirmed' : null}
    </p>
  );
}
