/**
 * Overlapping-transaction concurrency evidence for customer-receipt idempotency.
 *
 * Requires a real Postgres DATABASE_URL. Without it these tests are skipped.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { canRunLivePostgresTests, openTestPrismaClient, runTestTeardown } from '@/lib/test/test-prisma';

const canRun = canRunLivePostgresTests();

const describeConcurrency = canRun ? describe : describe.skip;

describeConcurrency('customer payment overlapping transactions (Postgres)', () => {
  let prisma: PrismaClient;
  let recordCustomerPayment: typeof import('@/lib/services/payments').recordCustomerPayment;
  const suffix = `cp-conc-${Date.now()}`;
  let businessId = '';
  let storeId = '';
  let tillId = '';
  let userId = '';

  beforeAll(async () => {
    const g = globalThis as unknown as { prisma?: PrismaClient };
    if (g.prisma) {
      await g.prisma.$disconnect().catch(() => {});
      g.prisma = undefined;
    }
    vi.resetModules();
    ({ prisma } = await openTestPrismaClient());
    ({ recordCustomerPayment } = await import('@/lib/services/payments'));

    const business = await prisma.business.create({
      data: {
        name: `CP Conc ${suffix}`,
        currency: 'GHS',
        accounts: {
          create: [
            { code: '1000', name: 'Cash', type: 'ASSET' },
            { code: '1010', name: 'Bank', type: 'ASSET' },
            { code: '1100', name: 'Accounts Receivable', type: 'ASSET' },
          ],
        },
      },
    });
    businessId = business.id;

    const store = await prisma.store.create({
      data: { businessId, name: `Store ${suffix}` },
    });
    storeId = store.id;

    const user = await prisma.user.create({
      data: {
        businessId,
        email: `${suffix}@example.com`,
        name: 'Owner',
        role: 'OWNER',
        passwordHash: 'x',
      },
    });
    userId = user.id;

    const till = await prisma.till.create({
      data: { storeId, name: `Till ${suffix}` },
    });
    tillId = till.id;

    await prisma.shift.create({
      data: {
        tillId,
        userId,
        status: 'OPEN',
        openingCashPence: 50000,
        expectedCashPence: 50000,
      },
    });
  }, 90000);

  afterAll(async () => {
    await runTestTeardown(prisma, [
      () => prisma.auditLog.deleteMany({ where: { businessId } }),
      () => prisma.moneyIdempotency.deleteMany({ where: { businessId } }),
      () => prisma.businessSequence.deleteMany({ where: { businessId } }),
      () => prisma.journalLine.deleteMany({ where: { journalEntry: { businessId } } }),
      () => prisma.journalEntry.deleteMany({ where: { businessId } }),
      () => prisma.cashDrawerEntry.deleteMany({ where: { businessId } }),
      () => prisma.salesPayment.deleteMany({ where: { salesInvoice: { businessId } } }),
      () => prisma.salesInvoice.deleteMany({ where: { businessId } }),
      () => prisma.shift.deleteMany({ where: { till: { storeId } } }),
      () => prisma.till.deleteMany({ where: { storeId } }),
      () => prisma.user.deleteMany({ where: { businessId } }),
      () => prisma.account.deleteMany({ where: { businessId } }),
      () => prisma.store.deleteMany({ where: { businessId } }),
      () => prisma.business.deleteMany({ where: { id: businessId } }),
    ], { label: 'customer-payments-concurrency' });
  }, 90000);

  async function createUnpaidInvoice(totalPence: number) {
    return prisma.salesInvoice.create({
      data: {
        businessId,
        storeId,
        tillId,
        cashierUserId: userId,
        paymentStatus: 'UNPAID',
        subtotalPence: totalPence,
        vatPence: 0,
        totalPence,
      },
    });
  }

  it('rejects two simultaneous customer payments that would overpay', async () => {
    const invoice = await createUnpaidInvoice(10000);

    const results = await Promise.allSettled([
      recordCustomerPayment(
        businessId,
        invoice.id,
        [{ method: 'TRANSFER', amountPence: 6000 }],
        userId,
        { idempotencyKey: `overpay-a-${suffix}` },
      ),
      recordCustomerPayment(
        businessId,
        invoice.id,
        [{ method: 'TRANSFER', amountPence: 6000 }],
        userId,
        { idempotencyKey: `overpay-b-${suffix}` },
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect((rejected[0] as PromiseRejectedResult).reason?.message).toMatch(/exceeds outstanding/i);

    const payments = await prisma.salesPayment.findMany({
      where: { salesInvoiceId: invoice.id },
    });
    expect(payments).toHaveLength(1);
    expect(sumAmount(payments)).toBeLessThanOrEqual(10000);
  }, 60000);

  it('replays an exact customer payment without a second post', async () => {
    const invoice = await createUnpaidInvoice(8000);
    const key = `replay-${suffix}`;
    const payload = [{ method: 'TRANSFER' as const, amountPence: 3000 }];

    const first = await recordCustomerPayment(businessId, invoice.id, payload, userId, {
      idempotencyKey: key,
    });
    const second = await recordCustomerPayment(businessId, invoice.id, payload, userId, {
      idempotencyKey: key,
    });

    expect(first.id).toBe(invoice.id);
    expect(second.id).toBe(invoice.id);
    expect(await prisma.salesPayment.count({ where: { salesInvoiceId: invoice.id } })).toBe(1);
    expect(
      await prisma.journalEntry.count({
        where: { businessId, referenceType: 'CUSTOMER_RECEIPT', referenceId: invoice.id },
      }),
    ).toBe(1);
  }, 60000);

  it('rejects the same key with a different amount', async () => {
    const invoice = await createUnpaidInvoice(8000);
    const key = `mismatch-${suffix}`;

    await recordCustomerPayment(
      businessId,
      invoice.id,
      [{ method: 'TRANSFER', amountPence: 2000 }],
      userId,
      { idempotencyKey: key },
    );

    await expect(
      recordCustomerPayment(
        businessId,
        invoice.id,
        [{ method: 'TRANSFER', amountPence: 3000 }],
        userId,
        { idempotencyKey: key },
      ),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });

    expect(await prisma.salesPayment.count({ where: { salesInvoiceId: invoice.id } })).toBe(1);
  }, 60000);

  it('collapses concurrent duplicate submits and a lost-response retry into one receipt, journal and audit', async () => {
    const invoice = await createUnpaidInvoice(6000);
    const key = `double-${invoice.id}`;
    const submit = () => recordCustomerPayment(businessId, invoice.id,
      [{ method: 'TRANSFER', amountPence: 6000 }], userId, { idempotencyKey: key });
    const results = await Promise.all([submit(), submit()]);
    expect(results.every(result => result.id === invoice.id)).toBe(true);
    // Discard the original response, then retry with the persisted operation identity.
    expect((await submit()).id).toBe(invoice.id);
    expect(await prisma.salesPayment.count({ where: { salesInvoiceId: invoice.id } })).toBe(1);
    expect(await prisma.journalEntry.count({ where: { businessId, referenceType: 'CUSTOMER_RECEIPT', referenceId: invoice.id } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { businessId, action: 'CUSTOMER_RECEIPT', entityId: invoice.id } })).toBe(1);
    expect(await prisma.moneyIdempotency.count({ where: { businessId, key } })).toBe(1);
  }, 60000);

  it('blocks cash without the collecting actor’s shift, then allocates once to that actor’s current drawer rather than the sale till', async () => {
    const invoice = await createUnpaidInvoice(6000);
    const collector = await prisma.user.create({ data: { businessId, email: `collector-${invoice.id}@example.invalid`, name: 'Collector', role: 'MANAGER', passwordHash: 'fixture' } });
    const key = `cash-${invoice.id}`;
    const submit = () => recordCustomerPayment(businessId, invoice.id,
      [{ method: 'CASH', amountPence: 6000 }], collector.id, { idempotencyKey: key });
    const original = await prisma.shift.findFirstOrThrow({ where: { tillId, status: 'OPEN' } });
    await expect(submit()).rejects.toThrow('Open a shift to collect cash');
    expect(await prisma.salesPayment.count({ where: { salesInvoiceId: invoice.id } })).toBe(0);
    expect(await prisma.moneyIdempotency.count({ where: { businessId, key } })).toBe(0);
    const currentTill = await prisma.till.create({ data: { storeId, name: 'Collector current till' } });
    const shift = await prisma.shift.create({ data: { tillId: currentTill.id, userId: collector.id, status: 'OPEN', openKey: currentTill.id, openingCashPence: 1000, expectedCashPence: 1000 } });
    await Promise.all([submit(), submit()]);
    const entries = await prisma.cashDrawerEntry.findMany({ where: { businessId, referenceId: invoice.id } });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ shiftId: shift.id, tillId: currentTill.id, amountPence: 6000 });
    expect((await prisma.shift.findUniqueOrThrow({ where: { id: original.id } })).expectedCashPence).toBe(original.expectedCashPence);
    expect((await prisma.shift.findUniqueOrThrow({ where: { id: shift.id } })).expectedCashPence).toBe(7000);
    expect(await prisma.salesPayment.count({ where: { salesInvoiceId: invoice.id } })).toBe(1);
  }, 60000);

  it('rolls back payment, drawer, shift, journal and operation marker when the transactional audit insert fails', async () => {
    const invoice = await createUnpaidInvoice(6000);
    const key = `rollback-${invoice.id}`;
    const shift = await prisma.shift.findFirstOrThrow({ where: { tillId, status: 'OPEN' } });
    const { prisma: singleton } = await import('@/lib/prisma');
    const transaction = singleton.$transaction.bind(singleton);
    const injected = vi.spyOn(singleton, '$transaction').mockImplementationOnce((async (callback: any, options: any) =>
      transaction(async tx => {
        const create = tx.auditLog.create.bind(tx.auditLog);
        const fail = vi.spyOn(tx.auditLog, 'create').mockImplementation((async (args: any) => {
          if (args.data.action === 'CUSTOMER_RECEIPT') throw new Error('Injected audit failure');
          return create(args);
        }) as unknown as typeof tx.auditLog.create);
        try { return await callback(tx); } finally { fail.mockRestore(); }
      }, options)) as typeof singleton.$transaction);
    const submit = () => recordCustomerPayment(businessId, invoice.id,
      [{ method: 'CASH', amountPence: 6000 }], userId, { idempotencyKey: key });
    try { await expect(submit()).rejects.toThrow('Injected audit failure'); } finally { injected.mockRestore(); }
    expect(await prisma.salesPayment.count({ where: { salesInvoiceId: invoice.id } })).toBe(0);
    expect(await prisma.cashDrawerEntry.count({ where: { businessId, referenceId: invoice.id } })).toBe(0);
    expect(await prisma.journalEntry.count({ where: { businessId, referenceId: invoice.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { businessId, entityId: invoice.id } })).toBe(0);
    expect(await prisma.moneyIdempotency.count({ where: { businessId, key } })).toBe(0);
    expect((await prisma.shift.findUniqueOrThrow({ where: { id: shift.id } })).expectedCashPence).toBe(shift.expectedCashPence);
    expect((await prisma.salesInvoice.findUniqueOrThrow({ where: { id: invoice.id } })).paymentStatus).toBe('UNPAID');
    await submit();
    expect(await prisma.salesPayment.count({ where: { salesInvoiceId: invoice.id } })).toBe(1);
  }, 60000);

  it('reserves pending MoMo without reducing confirmed balance or posting Bank until confirmed', async () => {
    const invoice = await createUnpaidInvoice(10000);
    const { receivableCollectionBalance } = await import('@/lib/reports/receivables-balance');
    const submit = (method: 'TRANSFER' | 'MOBILE_MONEY', amountPence: number, key: string) =>
      recordCustomerPayment(businessId, invoice.id, [{ method, amountPence }], userId, { idempotencyKey: key });
    await submit('TRANSFER', 4000, `confirmed-${invoice.id}`);
    await submit('MOBILE_MONEY', 2000, `pending-${invoice.id}`);
    const reload = () => prisma.salesInvoice.findUniqueOrThrow({ where: { id: invoice.id }, include: { payments: true } });
    expect(receivableCollectionBalance(await reload())).toMatchObject({ paidPence: 4000, balancePence: 6000, pendingPence: 2000, collectablePence: 4000 });
    expect(await prisma.journalEntry.count({ where: { businessId, referenceId: invoice.id, referenceType: 'CUSTOMER_RECEIPT' } })).toBe(1);
    const bank = await prisma.journalLine.findMany({ where: { account: { businessId, code: '1010' }, journalEntry: { businessId, referenceId: invoice.id, referenceType: 'CUSTOMER_RECEIPT' } } });
    expect(bank.reduce((sum, line) => sum + line.debitPence - line.creditPence, 0)).toBe(4000);
    await expect(submit('TRANSFER', 4001, `too-much-${invoice.id}`)).rejects.toThrow('Payment exceeds outstanding balance');
    const pending = (await reload()).payments.find(payment => payment.method === 'MOBILE_MONEY')!;
    const { confirmMomoPayment } = await import('./momo-confirmation');
    await confirmMomoPayment({ paymentId: pending.id, reference: 'FIXTURE-MOMO', note: 'Isolated test', actor: { businessId, userId, userName: 'Owner', userRole: 'OWNER' }, authorisedStoreIds: [storeId] });
    expect(receivableCollectionBalance(await reload())).toMatchObject({ paidPence: 6000, balancePence: 4000, pendingPence: 0, collectablePence: 4000 });
    expect(await prisma.journalEntry.count({ where: { businessId, referenceId: pending.id, referenceType: 'MOMO_PAYMENT_CONFIRM' } })).toBe(1);
    const confirmationBank = await prisma.journalLine.findMany({ where: { account: { businessId, code: '1010' }, journalEntry: { businessId, referenceId: pending.id, referenceType: 'MOMO_PAYMENT_CONFIRM' } } });
    expect(confirmationBank.reduce((sum, line) => sum + line.debitPence - line.creditPence, 0)).toBe(2000);
  }, 60000);
});

function sumAmount(rows: Array<{ amountPence: number }>) {
  return rows.reduce((sum, row) => sum + row.amountPence, 0);
}

describe('customer payment concurrency suite availability', () => {
  it('reports when overlapping Postgres tests are skipped', () => {
    expect(typeof canRun).toBe('boolean');
  });
});
