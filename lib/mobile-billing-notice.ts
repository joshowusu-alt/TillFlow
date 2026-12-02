export function isUrgentMobileBilling(state: string, daysUntilBilling: unknown, daysLeftInTrial: unknown): boolean {
  const withinThree = (days: unknown) => typeof days === 'number' && Number.isFinite(days) && days <= 3;
  return withinThree(daysUntilBilling)
    || (state.startsWith('TRIAL_') && withinThree(daysLeftInTrial))
    || /DUE_TODAY|OVERDUE|EXPIRED|RESTRICTED|CANCELLED|READ_ONLY/.test(state);
}
