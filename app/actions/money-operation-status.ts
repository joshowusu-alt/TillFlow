'use server';

import { prisma } from '@/lib/prisma';
import { withBusinessContext, safeAction, ok } from '@/lib/action-utils';

/** Read-only recovery check. A missing marker is not proof that a request will not commit. */
export async function checkMoneyOperationStatus(key: string) {
  return safeAction(async () => {
    const { businessId, user } = await withBusinessContext(['OWNER', 'MANAGER'], { requireWrite: false });
    if (!key || key.length > 128) return ok({ recorded: false });
    const supplier = await prisma.purchasePayment.findFirst({
      where: { businessId, idempotencyKey: key, recordedByUserId: user.id }, select: { id: true },
    });
    if (supplier) return ok({ recorded: true });
    const marker = await prisma.moneyIdempotency.findUnique({
      where: { businessId_key: { businessId, key } },
      select: { commandKind: true, resultJson: true },
    });
    if (!marker) return ok({ recorded: false });
    const result = JSON.parse(marker.resultJson) as { expenseId?: string; invoiceId?: string; paymentId?: string };
    const entityId = marker.commandKind === 'EXPENSE_CREATE' ? result.expenseId
      : marker.commandKind === 'EXPENSE_PAYMENT' ? result.paymentId
      : marker.commandKind === 'CUSTOMER_RECEIPT' ? result.invoiceId : undefined;
    if (!entityId) return ok({ recorded: false });
    const audit = await prisma.auditLog.findFirst({
      where: { businessId, userId: user.id, entityId, action: marker.commandKind,
        details: { contains: JSON.stringify(key) } },
      select: { id: true },
    });
    return ok({ recorded: Boolean(audit) });
  });
}
