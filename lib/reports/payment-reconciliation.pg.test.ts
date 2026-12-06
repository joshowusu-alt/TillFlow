import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { canRunLivePostgresTests, openTestPrismaClient, runTestTeardown } from '@/lib/test/test-prisma';

// Only the session/redirect boundary is substituted. The actual action, Prisma
// transactions, row revision checks, unique constraint and audit inserts are real.
const context = vi.hoisted(() => ({ businessId: '', user: { id: '', name: 'Fixture owner', role: 'OWNER' } }));
vi.mock('@/lib/action-utils', () => ({
  withBusinessContext: async () => context,
  safeAction: async (fn: () => unknown) => fn(),
  formAction: async (fn: () => unknown) => fn(),
  ok: (data?: unknown) => ({ success: true, data }),
  err: (error: string) =>({ success: false, error }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const describePg = canRunLivePostgresTests() ? describe : describe.skip;

describePg('payment reconciliation concurrency on isolated PostgreSQL', () => {
  let db: PrismaClient;
  let storeId: string;
  let reconcile: typeof import('@/app/actions/reconciliation').reconcilePaymentAction;
  const date = '2026-03-01';
  const identity = () => ({ businessId: context.businessId, storeId, date: new Date(date + 'T00:00:00Z'), paymentMethod: 'TRANSFER' });
  const form = (revision: string, amount: string) => {
    const data = new FormData();
    for (const [key, value] of Object.entries({ date, paymentMethod: 'TRANSFER', storeId, actualTotal: amount, revision, expectedSystemTotal: '0' })) data.set(key, value);
    return data;
  };
  const row = () => db.paymentReconciliation.findUniqueOrThrow({ where: { businessId_storeId_date_paymentMethod: identity() } });
  const auditCount = () => db.auditLog.count({ where: { businessId: context.businessId, action: 'PAYMENT_RECONCILE' } });

  beforeAll(async () => {
    ({ prisma: db } = await openTestPrismaClient());
    ({ reconcilePaymentAction: reconcile } = await import('@/app/actions/reconciliation'));
    const business = await db.business.create({ data: { name: 'Isolated reconciliation fixture', timezone: 'Africa/Accra', currency: 'GHS' } });
    context.businessId = business.id;
    storeId = (await db.store.create({ data: { businessId: business.id, name: 'Fixture branch' } })).id;
    context.user.id = (await db.user.create({ data: { businessId: business.id, email: `recon-${business.id}@example.invalid`, name: context.user.name, role: 'OWNER', passwordHash: 'fixture' } })).id;
  }, 60000);

  afterAll(async () => {
    if (!db || !context.businessId) return;
    await runTestTeardown(db, [
      () => db.auditLog.deleteMany({ where: { businessId: context.businessId } }),
      () => db.paymentReconciliation.deleteMany({ where: { businessId: context.businessId } }),
      () => db.user.deleteMany({ where: { businessId: context.businessId } }),
      () => db.store.deleteMany({ where: { businessId: context.businessId } }),
      () => db.business.deleteMany({ where: { id: context.businessId } }),
    ], { label: 'payment-reconciliation-concurrency' });
  }, 60000);

  it('accepts exactly one simultaneous initial save and writes exactly one audit event', async () => {
    const outcomes = await Promise.allSettled([reconcile(form('', '1.00')), reconcile(form('', '2.00'))]);
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter(result => result.status === 'rejected')).toHaveLength(1);
    expect(await db.paymentReconciliation.count({ where: identity() })).toBe(1);
    expect([100, 200]).toContain((await row()).actualTotalPence);
    expect(await auditCount()).toBe(1);
  }, 60000);

  it('rejects competing stale revisions and preserves the winning comparison and audit', async () => {
    const before = await row();
    const revision = before.updatedAt.toISOString();
    const count = await auditCount();
    const outcomes = await Promise.allSettled([reconcile(form(revision, '3.00')), reconcile(form(revision, '4.00'))]);
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter(result => result.status === 'rejected')).toHaveLength(1);
    const winner = await row();
    expect([300, 400]).toContain(winner.actualTotalPence);
    expect(winner.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    await expect(reconcile(form(revision, '5.00'))).rejects.toThrow('Reconciliation changed');
    expect(await row()).toEqual(winner);
    expect(await auditCount()).toBe(count + 1);
  }, 60000);

  it('rolls back the reconciliation update when the audit insert fails', async () => {
    const before = await row();
    const count = await auditCount();
    const { prisma: singleton } = await import('@/lib/prisma');
    const transaction = singleton.$transaction.bind(singleton);
    const injected = vi.spyOn(singleton, '$transaction').mockImplementationOnce((async (callback: any, options: any) =>
      transaction(async tx => {
        const fail = vi.spyOn(tx.auditLog, 'create').mockRejectedValueOnce(new Error('Injected audit failure'));
        try { return await callback(tx); } finally { fail.mockRestore(); }
      }, options)) as typeof singleton.$transaction);
    try { await expect(reconcile(form(before.updatedAt.toISOString(), '9.00'))).rejects.toThrow('Injected audit failure'); }
    finally { injected.mockRestore(); }
    expect(await row()).toEqual(before);
    expect(await auditCount()).toBe(count);
  }, 60000);
});
