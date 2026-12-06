'use server';

import { recordExpensePayment } from '@/lib/services/expensePayments';
import { CASH_EXPENSE_SHIFT_REQUIRED_MSG } from '@/lib/services/expenses';
import { revalidateTag } from 'next/cache';
import { revalidateOwnerDashboardCache } from '@/lib/reports/cache-revalidation';
import { redirect } from 'next/navigation';
import { formString, formPence, formOptionalString } from '@/lib/form-helpers';
import { requireSelectedStoreContext, formAction, type ActionResult } from '@/lib/action-utils';
import { resolveStoreFromTill } from '@/lib/reliability/selected-store';
import { paymentIntentRedirect } from '@/lib/money/payment-intent';
import type { PaymentMethod } from '@/lib/services/shared';
import type { PurchaseCashSource } from '@/lib/services/purchase-funding';

export async function recordExpensePaymentAction(formData: FormData): Promise<void> {
  return formAction(async () => {
    const requestedStoreId = formString(formData, 'storeId');
    const { user, businessId, storeId } = await requireSelectedStoreContext(
      ['MANAGER', 'OWNER'],
      requestedStoreId,
    );

    const expenseId = formString(formData, 'expenseId');
    const method = (formString(formData, 'method') || 'CASH') as PaymentMethod;
    const amountPence = formPence(formData, 'amount');
    const tillId = formString(formData, 'tillId');
    const cashSource = (method === 'CASH' ? formString(formData, 'cashSource') || 'TILL' : 'TILL') as PurchaseCashSource;
    const reference = formOptionalString(formData, 'reference');
    const idempotencyKey = formString(formData, 'idempotencyKey');
    if (!idempotencyKey) {
      throw new Error('This payment form is out of date. Refresh the page or reopen the payment form, then try again.');
    }
    if (method === 'CASH' && amountPence > 0 && cashSource === 'TILL' && !tillId) {
      throw new Error(CASH_EXPENSE_SHIFT_REQUIRED_MSG);
    }
    // The till must belong to the authoritative selected store. A forged or stale
    // foreign-store till is rejected here, before any financial write; the service
    // re-checks the same chain (store → till → open shift) inside its transaction.
    if (tillId) {
      await resolveStoreFromTill(businessId, tillId, storeId);
    }

    const payment = await recordExpensePayment({
      businessId,
      storeId,
      userId: user.id,
      expenseId,
      method,
      amountPence,
      tillId: tillId || undefined,
      reference,
      idempotencyKey,
      actorRole: user.role,
      actorName: user.name,
      cashSource,
      cashHolderId: formString(formData, 'cashHolderId'),
      fundingOwnerId: formString(formData, 'fundingOwnerId'),
    });

    revalidateTag('reports');
    revalidateOwnerDashboardCache();
    // `paid` retires this expense's key; `pay` changes on every payment so the next
    // equal amount on this page is a new intention.
    redirect(paymentIntentRedirect('/payments/expense-payments', expenseId, payment.id, idempotencyKey));
  }, '/payments/expense-payments');
}
