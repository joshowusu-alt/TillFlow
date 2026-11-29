import { formatMoney } from '@/lib/format';
import type { ShiftSalesSummary } from '@/lib/reports/shift-sales';

export default function ShiftSalesBreakdown({ summary, currency }: { summary: ShiftSalesSummary; currency: string }) {
  if (summary.unavailable) return <p className="mt-3 text-sm text-amber-800">Sales breakdown unavailable. Check the sales report. You can still count and close cash as usual.</p>;
  return <section aria-label="Sales this shift" className="mt-3 min-w-0 rounded-xl border border-slate-200 bg-white p-3 text-sm">
    <h3 className="font-semibold text-ink">Sales this shift</h3>
    <dl className="mt-2 space-y-2">
      {summary.rows.map(row => <div key={row.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <dt className="min-w-0 break-words"><span>{row.label}</span><span className="block text-xs text-slate-500">{row.count} {row.count === 1 ? 'sale' : 'sales'}</span></dt>
        <dd className="text-right font-semibold tabular-nums">{formatMoney(row.amountPence, currency)}</dd>
      </div>)}
      <div className="flex flex-wrap justify-between gap-2 border-t border-slate-200 pt-2 font-bold"><dt>Total sales this shift</dt><dd>{formatMoney(summary.totalPence, currency)}</dd></div>
    </dl>
    {summary.cashDebtCollectedPence > 0 && <p className="mt-2 text-xs text-slate-600">Customer debt collected in cash: {formatMoney(summary.cashDebtCollectedPence, currency)} (not counted in sales)</p>}
    <p className="mt-2 text-xs text-slate-600">Only cash is counted. Other payments are shown so you can see your full sales.</p>
  </section>;
}
