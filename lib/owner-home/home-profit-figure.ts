import type { HomeFigure } from '@/components/owner-home/HomeOverviewView';

export const HOME_PROVISIONAL_PROFIT_NOTE =
  'Profit may be higher or lower until product costs are filled in';

export function homeProfitFigure(input: {
  plan: string;
  netProfit: number | null;
  grossProfit: number | null;
  cogs: number | null;
  provisionalNetProfit: number | null;
  money: (pence: number) => string;
  wholeBusinessNote?: string;
  completeHref: string;
  incompleteHref: string;
}): HomeFigure {
  if (input.plan === 'STARTER') return { label: 'Profit', value: null, upgrade: true };
  if (input.netProfit != null && input.grossProfit != null && input.cogs != null) {
    return {
      label: 'Profit',
      value: input.money(input.netProfit),
      href: input.completeHref,
      ...(input.wholeBusinessNote ? { note: input.wholeBusinessNote } : {}),
    };
  }
  if (input.provisionalNetProfit != null) {
    const note = [HOME_PROVISIONAL_PROFIT_NOTE, input.wholeBusinessNote].filter(Boolean).join(' · ');
    return {
      label: 'Profit',
      value: input.money(input.provisionalNetProfit),
      note,
      href: input.incompleteHref,
    };
  }
  return {
    label: 'Profit',
    value: null,
    incomplete: true,
    href: input.incompleteHref,
    ...(input.wholeBusinessNote ? { note: input.wholeBusinessNote } : {}),
  };
}
