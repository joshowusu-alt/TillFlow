import { formatMoney } from '@/lib/format';

type SupplierRow = { id: string; name: string; value: number; href: string };

const colours = ['#2454d9', '#08916c', '#a450c6', '#c47b0a', '#087e99', '#6d28d9', '#be185d', '#475569', '#b44466'];

/** Preserve the previous top-five/top-eight selection and denominator. */
export function buildSupplierRanking(rows: SupplierRow[]) {
  if (rows.some(row => !Number.isFinite(row.value) || row.value < 0)) return null;
  const sorted = rows.filter(row => row.value > 0).sort((a, b) => b.value - a.value);
  const total = sorted.reduce((sum, row) => sum + row.value, 0);
  const limit = sorted.slice(5).reduce((sum, row) => sum + row.value, 0) > total * 0.4 ? 8 : 5;
  const visible = sorted.length <= limit + 1 ? sorted : sorted.slice(0, limit);
  const remaining = sorted.slice(visible.length);
  return { total, visible, remaining, other: remaining.reduce((sum, row) => sum + row.value, 0) };
}

function ShareRow({ name, value, total, currency, colour, disclosure = false }: {
  name: string; value: number; total: number; currency: string; colour: string; disclosure?: boolean;
}) {
  const share = value / total * 100;
  return <>
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
      <span title={name} className="line-clamp-2 min-w-0 break-words font-medium leading-tight text-ink [overflow-wrap:anywhere]">{name}</span>
      <span className="flex min-w-0 items-start gap-1.5 text-right font-semibold leading-tight tabular-nums text-ink">
        <span className="max-w-[45vw] break-words [overflow-wrap:anywhere] sm:max-w-none">{formatMoney(value, currency)}</span>
        <span aria-hidden="true" className="shrink-0 text-slate-500">{disclosure ? '⌄' : '›'}</span>
      </span>
    </div>
    <div className="mt-1 flex min-w-0 items-center gap-2">
      <div aria-hidden="true" className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-200">
        <div className="h-full rounded-full" data-supplier-share-bar style={{ width: `${share}%`, backgroundColor: colour }} />
      </div>
      <span className="shrink-0 text-xs font-medium tabular-nums text-slate-600">{share.toFixed(1)}%</span>
    </div>
  </>;
}

function SupplierLink({ row, total, currency, colour }: { row: SupplierRow; total: number; currency: string; colour: string }) {
  return <li data-supplier-ranking-row data-supplier-value={row.value} className="min-w-0 border-b border-slate-100 last:border-b-0">
    <a href={row.href} className="block min-h-11 min-w-0 rounded-md px-1 py-1.5 text-sm hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" aria-label={`View products for ${row.name}, ${formatMoney(row.value, currency)}, ${(row.value / total * 100).toFixed(1)}%`}>
      <ShareRow name={row.name} value={row.value} total={total} currency={currency} colour={colour} />
    </a>
  </li>;
}

function SupplierShareDoughnut({ total, currency, visible, other }: {
  total: number; currency: string; visible: SupplierRow[]; other: number;
}) {
  const slices = [...visible.map(row => ({ id: row.id, name: row.name, value: row.value })), ...(other > 0 ? [{ id: 'other', name: 'Other suppliers', value: other }] : [])];
  const amount = formatMoney(total, currency);
  let offset = 0;
  return <svg viewBox="0 0 180 180" role="img" aria-label={`Supplier sales distribution. Total ${amount}. Exact amounts and shares are listed alongside.`} data-supplier-doughnut className="mx-auto w-36 max-w-full sm:w-44">
    {slices.map((slice, index) => {
      const share = slice.value / total * 100;
      const start = offset;
      offset += share;
      return <circle key={index} data-supplier-slice-value={slice.value} cx="90" cy="90" r="72" fill="none" stroke={colours[index]} strokeWidth="18" pathLength="100" strokeDasharray={`${share} ${100 - share}`} strokeDashoffset={-start} transform="rotate(-90 90 90)">
        <title>{`${slice.name}: ${formatMoney(slice.value, currency)} (${share.toFixed(1)}%)`}</title>
      </circle>;
    })}
    <text x="90" y="84" textAnchor="middle" fontSize="12" fill="#475569">Total sales</text>
    <text x="90" y="103" textAnchor="middle" fontWeight="700" fontSize={Math.min(16, 112 / Math.max(1, amount.length * 0.62))} fill="#172033" data-supplier-doughnut-total>{amount}</text>
  </svg>;
}

export default function SupplierSalesRanking({ rows, currency }: { rows: SupplierRow[]; currency: string }) {
  const ranking = buildSupplierRanking(rows);
  if (!ranking) return <p className="text-sm text-slate-600">Share of supplier sales: Sales include negative amounts. See the figures below.</p>;
  if (!ranking.total) return <p className="text-sm text-slate-600">Share of supplier sales: no sales in this selection.</p>;
  const { total, visible, remaining, other } = ranking;
  return <figure data-supplier-ranking className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
    <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="font-semibold text-ink">Share of supplier sales</h2>
    </figcaption>
    <p className="mb-1 mt-1 text-xs text-slate-600">Tap a supplier to view products.</p>
    <div className="grid min-w-0 items-start gap-2 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-center sm:gap-4">
      <SupplierShareDoughnut total={total} currency={currency} visible={visible} other={other} />
      <div data-supplier-ranking-list className="min-w-0">
    <ul className="min-w-0">{visible.map((row, index) => <SupplierLink key={row.id} row={row} total={total} currency={currency} colour={colours[index]} />)}</ul>
    {remaining.length > 0 && <details className="min-w-0 border-t border-slate-200 pt-1">
      <summary className="min-h-11 min-w-0 cursor-pointer list-none rounded-md px-1 py-1.5 text-sm hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" data-supplier-other data-supplier-value={other}>
        <ShareRow name={`Other suppliers (${remaining.length})`} value={other} total={total} currency={currency} colour={colours[visible.length]} disclosure />
      </summary>
      <div className="ml-2 border-l-2 border-slate-200 pl-2">
        <p className="py-1 text-xs text-slate-600">Included in Other suppliers</p>
        <ul className="min-w-0">{remaining.map(row => <SupplierLink key={row.id} row={row} total={total} currency={currency} colour={colours[visible.length]} />)}</ul>
      </div>
    </details>}
      </div>
    </div>
  </figure>;
}
