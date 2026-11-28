const momoLabels: Record<string, string> = {
  PENDING_MANUAL: 'Waiting to confirm', PAID: 'Paid', PART_PAID: 'Part paid',
  UNPAID: 'Unpaid', RETURNED: 'Returned', VOID: 'Cancelled', CONFIRMED: 'Confirmed',
  MOBILE_MONEY: 'MoMo',
};

export function momoStatusLabel(code: string): string {
  return Object.prototype.hasOwnProperty.call(momoLabels, code) ? momoLabels[code] : 'Not available';
}

export function ownerDateRange(from: string, to: string): string {
  const format = (value: string) => new Date(value + 'T00:00:00Z')
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  if (from === to) return format(from);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8))}–${format(to)}`;
  return `${format(from)} – ${format(to)}`;
}

export function ownerCashReason(code: string | null | undefined, note: string | null | undefined, fallback: string): string {
  return code === 'OTHER' && note?.trim() ? note.trim() : fallback;
}
