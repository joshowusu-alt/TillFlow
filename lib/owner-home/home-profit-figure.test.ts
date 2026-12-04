import { describe, expect, it } from 'vitest';
import { HOME_PROVISIONAL_PROFIT_NOTE, homeProfitFigure } from './home-profit-figure';

const money = (pence: number) => `GH₵${(pence / 100).toFixed(2)}`;
const base = {
  money,
  completeHref: '/reports/income-statement?from=2026-12-03&to=2026-12-03',
  incompleteHref: '/reports/income-statement/entries?metric=grossProfit&from=2026-12-03&to=2026-12-03&issues=1',
};

describe('homeProfitFigure', () => {
  it('keeps a complete profit figure for Growth and Pro', () => {
    expect(homeProfitFigure({
      ...base, plan: 'GROWTH', netProfit: 200, grossProfit: 400, cogs: 100, provisionalNetProfit: 200,
    })).toEqual({
      label: 'Profit', value: 'GH₵2.00', href: base.completeHref,
    });
  });

  it('still shows a number when costs are missing, with a plain note', () => {
    const figure = homeProfitFigure({
      ...base, plan: 'GROWTH', netProfit: null, grossProfit: null, cogs: null, provisionalNetProfit: 350,
    });
    expect(figure.value).toBe('GH₵3.50');
    expect(figure.note).toBe(HOME_PROVISIONAL_PROFIT_NOTE);
    expect(figure.incomplete).toBeUndefined();
    expect(figure.href).toBe(base.incompleteHref);
  });

  it('does not take profit off Home for Starter — it stays a short upgrade line', () => {
    expect(homeProfitFigure({
      ...base, plan: 'STARTER', netProfit: 200, grossProfit: 400, cogs: 100, provisionalNetProfit: 200,
    })).toEqual({ label: 'Profit', value: null, upgrade: true });
  });
});
