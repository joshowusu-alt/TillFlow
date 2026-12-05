'use server';

import { revalidatePath } from 'next/cache';
import { formAction, withBusinessContext, err, ok } from '@/lib/action-utils';
import { formString } from '@/lib/form-helpers';
import { guardLiveReport } from '@/lib/entitlements/live-report';
import { prisma } from '@/lib/prisma';

export async function acknowledgeRiskAlertAction(formData: FormData): Promise<void> {
  return formAction(async () => {
    const { user, businessId } = await withBusinessContext(['OWNER', 'MANAGER']);
    const id = formString(formData, 'alertId');
    const reason = formString(formData, 'reason').trim();
    if (!id || !reason || reason.length > 240) return err('Enter a short reason (1–240 characters).');
    const scope = await guardLiveReport({ surfaceId: 'risk_monitor', action: 'VIEW' });
    if (!scope.ok || scope.branch.kind !== 'stores') return err('Risk alerts are unavailable.');
    const branchIds = scope.branch.storeIds;
    await prisma.$transaction(async tx => {
      const alert = await tx.riskAlert.findFirst({
        where: { id, businessId, storeId: { in: branchIds } },
        select: { id: true, status: true, storeId: true },
      });
      if (!alert) throw new Error('Risk alert not found.');
      if (alert.status === 'ACKNOWLEDGED') return;
      if (alert.status !== 'OPEN') throw new Error('This alert is no longer open.');
      const acknowledgedAt = new Date();
      const result = await tx.riskAlert.updateMany({
        where: { id, businessId, storeId: { in: branchIds }, status: 'OPEN' },
        data: { status: 'ACKNOWLEDGED', acknowledgedByUserId: user.id, acknowledgedAt },
      });
      if (!result.count) return;
      await tx.auditLog.create({ data: {
        businessId, userId: user.id, userName: user.name ?? 'Unknown', userRole: user.role,
        action: 'RISK_ALERT_ACKNOWLEDGE', entity: 'RiskAlert', entityId: id,
        branchId: alert.storeId, reason,
        beforeState: JSON.stringify({ status: 'OPEN' }),
        afterState: JSON.stringify({ status: 'ACKNOWLEDGED', acknowledgedAt, acknowledgedByUserId: user.id }),
      } });
    });
    revalidatePath('/reports/risk-monitor');
    return ok();
  }, '/reports/risk-monitor');
}
