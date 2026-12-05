import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  context: vi.fn(), scope: vi.fn(), transaction: vi.fn(),
  riskAlert: { findFirst: vi.fn(), updateMany: vi.fn() },
  auditLog: { create: vi.fn() },
}));
vi.mock('@/lib/action-utils', () => ({
  withBusinessContext: mocks.context,
  formAction: async (fn: () => unknown) => fn(),
  err: (error: string) => ({ success: false, error }),
  ok: () => ({ success: true }),
}));
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: mocks.transaction } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
import { acknowledgeRiskAlert } from './acknowledge-risk-alert';

const acknowledgeRiskAlertAction = (data: FormData) => acknowledgeRiskAlert(data, mocks.scope);

function form(reason = 'Reviewed discrepancy') {
  const data = new FormData();
  data.set('alertId', 'alert-1');
  data.set('reason', reason);
  return data;
}

describe('risk alert acknowledgement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.context.mockResolvedValue({ businessId: 'business-1', user: { id: 'owner-1', name: 'Owner', role: 'OWNER' } });
    mocks.scope.mockResolvedValue(['branch-1']);
    mocks.transaction.mockImplementation(async fn => fn(mocks));
    mocks.riskAlert.findFirst.mockResolvedValue({ id: 'alert-1', status: 'OPEN', storeId: 'branch-1' });
    mocks.riskAlert.updateMany.mockResolvedValue({ count: 1 });
    mocks.auditLog.create.mockResolvedValue({ id: 'audit-1' });
  });
  it('records the actor, timestamp and reason in the same transaction', async () => {
    await acknowledgeRiskAlertAction(form());
    expect(mocks.context).toHaveBeenCalledWith(['OWNER', 'MANAGER']);
    expect(mocks.riskAlert.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: 'OPEN', businessId: 'business-1', storeId: { in: ['branch-1'] } }),
      data: { status: 'ACKNOWLEDGED', acknowledgedByUserId: 'owner-1', acknowledgedAt: expect.any(Date) },
    }));
    expect(mocks.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: 'RISK_ALERT_ACKNOWLEDGE', reason: 'Reviewed discrepancy', entityId: 'alert-1', branchId: 'branch-1',
    }) });
  });
  it('does not write a second acknowledgement after a concurrent acknowledgement', async () => {
    mocks.riskAlert.updateMany.mockResolvedValue({ count: 0 });
    await acknowledgeRiskAlertAction(form());
    expect(mocks.auditLog.create).not.toHaveBeenCalled();
  });
  it('requires a reason before opening a transaction', async () => {
    await acknowledgeRiskAlertAction(form('   '));
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it('does not enter the transaction if the role guard refuses the actor', async () => {
    mocks.context.mockRejectedValueOnce(new Error('Not authorised'));
    await expect(acknowledgeRiskAlertAction(form())).rejects.toThrow('Not authorised');
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it('refuses a denied report scope before opening a transaction', async () => {
    mocks.scope.mockResolvedValueOnce(null);
    await acknowledgeRiskAlertAction(form());
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it('does not swallow an audit failure', async () => {
    mocks.auditLog.create.mockRejectedValueOnce(new Error('Audit unavailable'));
    await expect(acknowledgeRiskAlertAction(form())).rejects.toThrow('Audit unavailable');
  });
});
