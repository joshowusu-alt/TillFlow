import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import SupplierSalesRanking, { buildSupplierRanking } from './SupplierSalesRanking';
import { buildMix } from './ReportVisuals';

const make = (values: number[]) => values.map((value, index) => ({ id: `s${index}`, name: `Supplier ${index}`, value, href: `/reports/sales-by-supplier?period=custom&from=2026-11-01&to=2026-11-29&storeId=branch&supplierId=s${index}` }));

describe('supplier ranking', () => {
  it.each([[5000,4000,3000,2000,1000,500,400,300], Array(13).fill(1000), Array(9).fill(1000), [1000,0,3000]])('preserves the old grouping, identical totals and every supplier identity (%j)', (...values) => {
    const rows = make(values);
    const result = buildSupplierRanking(rows)!;
    const old = buildMix(rows, true)!;
    expect(result.total).toBe(old.reduce((sum, row) => sum + row.value, 0));
    expect(result.visible.map(row => row.value)).toEqual(old.slice(0, result.visible.length).map(row => row.value));
    expect(result.visible.reduce((sum, row) => sum + row.value, 0) + result.other).toBe(result.total);
    expect(result.remaining.reduce((sum, row) => sum + row.value, 0)).toBe(result.other);
    expect([...result.visible, ...result.remaining].map(row => row.id).sort()).toEqual(rows.filter(row => row.value > 0).map(row => row.id).sort());
  });

  it('renders ranked links with exact figures, full names and shares, including the expandable remainder', () => {
    const rows = make([5000,4000,3000,2000,1000,500,400,300]);
    rows[0].name = 'Extremely long supplier with a duplicate name';
    rows[5].name = rows[0].name;
    const { container } = render(<SupplierSalesRanking rows={rows} currency="GHS" />);
    const figure = container.querySelector('figure')!;
    const main = figure.querySelector('ul')!;
    expect(within(main).getAllByRole('link')).toHaveLength(5);
    expect(within(main).getByRole('link',{name:/Extremely long supplier/})).toHaveAttribute('href', rows[0].href);
    expect(within(main).getByText('GH₵50.00')).toBeTruthy();
    expect(within(main).getByText('30.9%')).toBeTruthy();
    const details = figure.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(within(details.querySelector('summary')!).getByText('Other suppliers (3)')).toBeTruthy();
    expect(within(details.querySelector('summary')!).getByText('GH₵12.00')).toBeTruthy();
    details.open = true;
    const remaining = details.querySelector('ul')!;
    expect(within(remaining).getAllByRole('link')).toHaveLength(3);
    expect(within(remaining).getByRole('link',{name:/Extremely long supplier/})).toHaveAttribute('href', rows[5].href);
    expect(within(remaining).getByText('3.1%')).toBeTruthy();
    const doughnut = screen.getByRole('img',{name:/Supplier sales distribution/});
    expect(doughnut).toHaveTextContent('GH₵162.00');
    const slices = [...doughnut.querySelectorAll('circle')];
    expect(slices.map(slice=>Number(slice.getAttribute('data-supplier-slice-value')))).toEqual([5000,4000,3000,2000,1000,1200]);
    expect(slices.reduce((sum,slice)=>sum+Number(slice.getAttribute('data-supplier-slice-value')),0)).toBe(16200);
    const bars = [...main.querySelectorAll<HTMLElement>('[data-supplier-share-bar]'),details.querySelector<HTMLElement>('summary [data-supplier-share-bar]')!];
    expect(slices.map(slice=>slice.getAttribute('stroke'))).toEqual(bars.map(bar=>bar.style.backgroundColor).map(colour=>colour.startsWith('rgb')?'#'+colour.match(/\d+/g)!.map(n=>Number(n).toString(16).padStart(2,'0')).join(''):colour));
  });

  it('does not invent sales for empty, negative or invalid selections', () => {
    const { rerender } = render(<SupplierSalesRanking rows={make([0])} currency="GHS" />);
    expect(screen.getByText(/no sales in this selection/)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    rerender(<SupplierSalesRanking rows={make([1000,-1])} currency="GHS" />);
    expect(screen.getByText(/Sales include negative amounts/)).toBeTruthy();
    expect(buildSupplierRanking(make([Infinity]))).toBeNull();
  });
});
