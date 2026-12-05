'use server';

import { prisma } from '@/lib/prisma';
import { createExpense, CASH_EXPENSE_SHIFT_REQUIRED_MSG } from '@/lib/services/expenses';
import { ACCOUNT_CODES } from '@/lib/accounting';
import { redirect } from 'next/navigation';
import { revalidateTag } from 'next/cache';
import { formString, formOptionalString, formPence, formDate } from '@/lib/form-helpers';
import { requireSelectedStoreContext, withBusinessContext, formAction, safeAction, ok, err, type ActionResult } from '@/lib/action-utils';
import { resolveStoreFromTill } from '@/lib/reliability/selected-store';
import { PaymentStatusEnum, PaymentMethodEnum } from '@/lib/validation/enums';
import type { PaymentMethod, PaymentStatus } from '@/lib/services/shared';
import { saveExpenseAttachment, type AttachmentResult } from '@/lib/services/storage';
import { revalidateOwnerDashboardCache } from '@/lib/reports/cache-revalidation';
import type { PurchaseCashSource } from '@/lib/services/purchase-funding';

export async function createExpenseAction(formData: FormData): Promise<void> {
  return formAction(async () => {
    const requestedStoreId = formString(formData, 'storeId');
    const { user, businessId, storeId } = await requireSelectedStoreContext(
      ['MANAGER', 'OWNER'],
      requestedStoreId,
    );

    const amountPence = formPence(formData, 'amount');
    const paymentStatus = (formString(formData, 'paymentStatus') || 'PAID') as PaymentStatus;
    const psValidation = PaymentStatusEnum.safeParse(paymentStatus);
    if (!psValidation.success) {
      return err(psValidation.error.issues[0].message);
    }
    const methodRaw = formString(formData, 'method');
    const method = (methodRaw || (paymentStatus === 'UNPAID' ? '' : 'CASH')) as PaymentMethod | '';
    if (paymentStatus !== 'UNPAID') {
      const methodValidation = PaymentMethodEnum.safeParse(method);
      if (!methodValidation.success) {
        return err(methodValidation.error.issues[0].message);
      }
    }
    let amountPaidPence = formPence(formData, 'amountPaid');
    const notes = formOptionalString(formData, 'notes');
    const accountId = formString(formData, 'accountId');
    const useSimple = formString(formData, 'useSimple') === 'true';
    const vendorName = formOptionalString(formData, 'vendorName');
    const reference = formOptionalString(formData, 'reference');
    const dueDate = formDate(formData, 'dueDate');
    const inventoryLossOverride =
      formString(formData, 'inventoryLossOverride') === 'on' ||
      formString(formData, 'inventoryLossOverride') === 'true';
    const inventoryLossOverrideReason = formOptionalString(formData, 'inventoryLossOverrideReason');
    const sourceAdjustmentId = formOptionalString(formData, 'sourceAdjustmentId');
    const idempotencyKey = formString(formData, 'idempotencyKey');
    if (!idempotencyKey) {
      return err('This expense form is out of date. Refresh the page and try again.');
    }

    const attachmentResult = await saveExpenseAttachment(formData);
    if (attachmentResult !== null && typeof attachmentResult === 'object' && 'error' in attachmentResult) {
      return err(attachmentResult.error);
    }
    const attachmentPath = attachmentResult as string | null;

    let resolvedAccountId = accountId;
    if (useSimple || !resolvedAccountId) {
      const operating = await prisma.account.findFirst({
        where: { businessId, code: ACCOUNT_CODES.operatingExpenses }
      });
      if (!operating) return err('Could not find the default expenses account. Please check your settings.');
      resolvedAccountId = operating.id;
    }

    if (paymentStatus === 'UNPAID') {
      amountPaidPence = 0;
    } else if (paymentStatus === 'PAID' && amountPaidPence === 0) {
      amountPaidPence = amountPence;
    }

    const tillId = formString(formData, 'tillId');
    const cashSource = (amountPaidPence > 0 && method === 'CASH' ? formString(formData, 'cashSource') || 'TILL' : 'TILL') as PurchaseCashSource;
    if (amountPaidPence > 0 && method === 'CASH' && cashSource === 'TILL' && !tillId) {
      return err(CASH_EXPENSE_SHIFT_REQUIRED_MSG);
    }
    // A till from another branch is refused by name before any write; the service
    // re-checks the same store → till → open-shift chain inside its transaction.
    if (tillId) {
      await resolveStoreFromTill(businessId, tillId, storeId);
    }

    const created = await createExpense({
      businessId,
      storeId,
      userId: user.id,
      accountId: resolvedAccountId,
      amountPence,
      paymentStatus,
      method: paymentStatus === 'UNPAID' || !method ? null : method,
      amountPaidPence,
      tillId: tillId || undefined,
      dueDate,
      vendorName,
      reference,
      attachmentPath,
      notes,
      idempotencyKey: idempotencyKey || undefined,
      inventoryLossOverride,
      inventoryLossOverrideReason,
      sourceAdjustmentId,
      actorRole: user.role,
      actorName: user.name,
      cashSource,
      cashHolderId: formString(formData, 'cashHolderId'),
      fundingOwnerId: formString(formData, 'fundingOwnerId'),
    });

    revalidateTag('reports');
    revalidateOwnerDashboardCache();
    redirect(`/expenses?recorded=1&pay=${encodeURIComponent(created.id)}&op=${encodeURIComponent(idempotencyKey)}`);
  }, '/expenses');
}

export async function deleteExpenseAction(_formData: FormData): Promise<void> {
  return formAction(async () => {
    await withBusinessContext(['MANAGER', 'OWNER']);
    return err('Expense deletion is unavailable until a safe financial reversal is supported.');
  }, '/expenses');
}
