import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { buildMix, SalesMixChart, TrendLine, PeriodComparisonChart } from './ReportVisuals';

describe('report chart truthfulness', () => {
  it('uses uniform supplier rows and reveals a long name on tap without changing amounts', () => {
    const name = 'A very long supplier name that needs room on a phone';
    render(<SalesMixChart title="Share of supplier sales" currency="GHS" supplierView rows={[
      { name: 'Short', value: 1000 }, { name, value: 3000 }, { name: 'Middle', value: 2000 },
      ...Array.from({length: 5}, (_, i) => ({name: `Small ${i}`, value: 100}))
    ]} />);
    const rows = screen.getAllByRole('listitem');
    expect(rows.map(row => within(row).getByRole('button').textContent)).toEqual([name, 'Middle', 'Short', 'Small 0', 'Small 1', 'Other']);
    expect(rows.every(row => row.className.includes('grid'))).toBe(true);
    const button = within(rows[0]).getByRole('button');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(within(rows[0]).getAllByText(name)).toHaveLength(2);
    expect(within(rows[0]).getByText('GH₵30.00 · 46.2%')).toBeTruthy();
    expect(screen.getByText('Top 5 suppliers shown. The rest are grouped as Other.')).toBeTruthy();
  });
  it('keeps every amount when grouping a long tail', () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ name: `Category ${i}`, value: i * 100 }));
    const mix = buildMix(rows)!;
    expect(mix).toHaveLength(6);
    expect(mix.at(-1)?.name).toBe('Other');
    expect(mix.reduce((sum, row) => sum + row.value, 0)).toBe(rows.reduce((sum, row) => sum + row.value, 0));
    expect(rows[0].name).toBe('Category 0');
  });
  it('does not turn signed data into a misleading pie', () => {
    render(<SalesMixChart title="Category mix" currency="GHS" rows={[{ name: 'Returns', value: -100 }]} />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText(/negative values/)).toBeTruthy();
  });
  it('expands supplier sales when Other exceeds 40% without changing any value', () => {
    const rows = Array.from({length: 12}, (_, i) => ({name: `Supplier ${i+1}`,value:1000}));
    const old = buildMix(rows)!;
    const mix = buildMix(rows, true)!;
    expect(old).toHaveLength(6);
    expect(mix).toHaveLength(9);
    expect(mix.slice(0,8)).toEqual(rows.slice(0,8));
    expect(mix.at(-1)).toEqual({name:'Other',value:4000});
    expect(mix.reduce((sum,row)=>sum+row.value,0)).toBe(12000);
    render(<SalesMixChart title="Share of supplier sales" currency="GHS" rows={rows} supplierView />);
    expect(screen.getByText('Top 8 suppliers shown. The rest are grouped as Other.')).toBeTruthy();
    expect(screen.getByText('Other: GH₵40.00 (33.3%)')).toBeTruthy();
    expect(screen.getByText('GH₵40.00 · 33.3%')).toBeTruthy();
  });
  it('shows no wedge or trend when all amounts are zero', () => {
    const { container } = render(<><SalesMixChart title="Mix" currency="GHS" rows={[{ name: 'Empty', value: 0 }]} /><TrendLine title="Trend" currency="GHS" labels={['Monday']} values={[0]} /></>);
    expect(container.querySelector('svg')).toBeNull();
  });
  it('keeps exact signed trend values available without hovering', () => {
    render(<TrendLine title="Profit" currency="GHS" labels={['Monday', 'Tuesday']} values={[-1200, 2400]} />);
    expect(screen.getAllByText(/-.*12.00/)[0]).toBeTruthy();
    expect(screen.getAllByText(/24.00/)[0]).toBeTruthy();
    expect(screen.getByText('Profit — exact daily figures')).toBeTruthy();
  });
  it('compares separate periods without combining their values', () => {
    render(<PeriodComparisonChart currency="GHS" currentLabel="This month" previousLabel="Earlier month" rows={[{ name: 'Sales', current: 10000, previous: 7000 }]} />);
    expect(screen.getAllByText(/100.00/)[0]).toBeTruthy();
    expect(screen.getByText(/70.00/)).toBeTruthy();
    expect(screen.getByText(/must not be added together/)).toBeTruthy();
  });
});
