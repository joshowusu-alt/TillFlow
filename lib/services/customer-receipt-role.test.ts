import { expect, it, vi } from 'vitest';
import { recordCustomerPaymentAction } from '@/app/actions/payments';

const { requireRole, invoiceLookup, recordPayment } = vi.hoisted(() => ({
  requireRole: vi.fn(async (roles: string[]) => {
    if (!roles.includes('CASHIER')) throw new Error('Cashier access denied');
    return { id: 'cashier-1', businessId: 'business-1', role: 'CASHIER' };
  }),
  invoiceLookup: vi.fn(),
  recordPayment: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ requireRole }));
vi.mock('@/lib/prisma', () => ({ prisma: { salesInvoice: { findFirst: invoiceLookup } } }));
vi.mock('@/lib/services/payments', () => ({ recordCustomerPayment: recordPayment }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

it('rejects a cashier customer receipt before looking up the invoice or writing money', async () => {
  const form = new FormData();
  form.set('invoiceId', 'cashier-own-sale');
  form.set('amount', '1.00');
  await expect(recordCustomerPaymentAction(form)).rejects.toThrow('NEXT_REDIRECT');
  expect(requireRole).toHaveBeenCalledWith(['MANAGER', 'OWNER']);
  expect(invoiceLookup).not.toHaveBeenCalled();
  expect(recordPayment).not.toHaveBeenCalled();
});
