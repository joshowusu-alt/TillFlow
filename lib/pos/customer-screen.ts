export const CUSTOMER_SCREEN_MODES = ['TOTAL_ONLY', 'TOTAL_AND_CHANGE', 'FULL_LIST'] as const;
export type CustomerScreenMode = typeof CUSTOMER_SCREEN_MODES[number];
export type CustomerScreenTill = { id: string; name: string; customerScreenEnabled?: boolean; customerScreenMode?: string };
export function isCustomerScreenMode(value: unknown): value is CustomerScreenMode {
  return typeof value === 'string' && CUSTOMER_SCREEN_MODES.some(mode => mode === value);
}
export const CUSTOMER_SCREEN_LABELS: Record<CustomerScreenMode, string> = {
  TOTAL_ONLY: 'Total only', TOTAL_AND_CHANGE: 'Total and change', FULL_LIST: 'Full list',
};

type SaleItem = { name: string; quantity: string; price: number };
export type CustomerScreenSnapshot = {
  phase: 'idle' | 'sale' | 'thanks';
  total?: number;
  items?: SaleItem[];
  paid?: number;
  change?: number;
};
/** Only explicitly customer-facing fields cross the local channel. No raw cart or payment objects. */
export function customerScreenSnapshot(mode: CustomerScreenMode, input: {
  phase: CustomerScreenSnapshot['phase']; total: number; items: SaleItem[]; paid?: number; change?: number;
}): CustomerScreenSnapshot {
  if (input.phase === 'idle') return { phase: 'idle' };
  return {
    phase: input.phase,
    total: input.total,
    ...(mode === 'FULL_LIST' ? { items: input.items.map(({ name, quantity, price }) => ({ name, quantity, price })) } : {}),
    ...(mode !== 'TOTAL_ONLY' && (input.phase === 'thanks' || (input.paid !== undefined && input.change !== undefined))
      ? { paid: input.paid, change: input.change } : {}),
  };
}

export function customerScreenChannel(scope: string, token: string) {
  return `tillflow-customer-screen:${scope}:${token}`;
}
