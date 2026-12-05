import {purchaseDocumentFixture} from '@/lib/test/purchase-document-fixture';
/**
 * Overlapping-transaction concurrency evidence for paid createPurchase.
 * Listed in .github/workflows/postgres-smoke.yml.
 *
 * Requires a real Postgres DATABASE_URL (or SUPPLIER_PAYMENT_CONCURRENCY_DATABASE_URL).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { canRunLivePostgresTests, openTestPrismaClient, runTestTeardown } from '@/lib/test/test-prisma';
import { MONEY_IDEMPOTENCY_ERROR } from '@/lib/services/money-idempotency';

const canRun = canRunLivePostgresTests();

const describeConcurrency = canRun ? describe : describe.skip;

describeConcurrency('paid createPurchase overlapping transactions (Postgres)', () => {
  let prisma: PrismaClient;
  let createPurchase: typeof import('@/lib/services/purchases').createPurchase;
  const suffix = `po-conc-${Date.now()}`;
  let businessId = '';
  let storeId = '';
  let userId = '';
  let tillId = '';
  let supplierId = '';
  let productId = '';
  let unitId = '';

  const line = () => [{ productId, unitId, qtyInUnit: 1, unitCostPence: 1000 }];

  beforeAll(async () => {
    const g = globalThis as unknown as { prisma?: PrismaClient };
    if (g.prisma) {
      await g.prisma.$disconnect().catch(() => {});
      g.prisma = undefined;
    }
    vi.resetModules();
    const purchases = await import('@/lib/services/purchases');
    createPurchase = purchases.createPurchase;

    ({ prisma } = await openTestPrismaClient());

    const business = await prisma.business.create({
      data: {
        name: `PO Conc ${suffix}`,
        currency: 'GHS',
        accounts: {
          create: [
            { code: '1000', name: 'Cash', type: 'ASSET' },
            { code: '1010', name: 'Bank', type: 'ASSET' },
            { code: '1200', name: 'Inventory', type: 'ASSET' },
            { code: '2000', name: 'Accounts Payable', type: 'LIABILITY' },
          ],
        },
      },
    });
    businessId = business.id;
    const store = await prisma.store.create({ data: { businessId, name: `Store ${suffix}` } });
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
    const till = await prisma.till.create({ data: { storeId, name: `Till ${suffix}` } });
    tillId = till.id;
    await prisma.shift.create({
      data: {
        tillId: till.id,
        userId,
        status: 'OPEN',
        openKey: till.id,
        openingCashPence: 50000,
        expectedCashPence: 50000,
      },
    });
    const supplier = await prisma.supplier.create({
      data: { businessId, name: `Supplier ${suffix}` },
    });
    supplierId = supplier.id;
    const unit = await prisma.unit.create({
      data: { name: `Piece ${suffix}`, pluralName: 'Pieces', symbol: 'ea' },
    });
    unitId = unit.id;
    const product = await prisma.product.create({
      data: {
        businessId,
        name: `PO Conc SKU ${suffix}`,
        barcode: `PO${suffix}`.slice(0, 32),
        sellingPriceBasePence: 1500,
        defaultCostBasePence: 1000,
        productUnits: { create: { unitId, isBaseUnit: true, conversionToBase: 1 } },
      },
    });
    productId = product.id;
  }, 90000);

  afterAll(async () => {
    await runTestTeardown(prisma, [
      () => prisma.moneyIdempotency.deleteMany({ where: { businessId } }),
      () => prisma.cashDrawerEntry.deleteMany({ where: { businessId } }),
      () => prisma.stockMovement.deleteMany({ where: { storeId } }),
      () => prisma.purchasePayment.deleteMany({ where: { businessId } }),
      () => prisma.purchaseInvoiceLine.deleteMany({ where: { purchaseInvoice: { businessId } } }),
      () => prisma.journalLine.deleteMany({ where: { journalEntry: { businessId } } }),
      () => prisma.journalEntry.deleteMany({ where: { businessId } }),
      () => prisma.purchaseDocument.deleteMany({where:{businessId}}),
      () => prisma.purchaseInvoice.deleteMany({ where: { businessId } }),
      () => prisma.inventoryBalance.deleteMany({ where: { storeId } }),
      () => prisma.productUnit.deleteMany({ where: { productId } }),
      () => prisma.product.deleteMany({ where: { businessId } }),
      () => prisma.unit.deleteMany({ where: { id: unitId } }),
      () => prisma.shift.deleteMany({ where: { userId } }),
      () => prisma.till.deleteMany({ where: { storeId } }),
      () => prisma.supplier.deleteMany({ where: { businessId } }),
      () => prisma.user.deleteMany({ where: { businessId } }),
      () => prisma.account.deleteMany({ where: { businessId } }),
      () => prisma.store.deleteMany({ where: { businessId } }),
      () => prisma.business.deleteMany({ where: { id: businessId } }),
    ], { label: 'purchases-concurrency' });
  });

  it('rejects paid createPurchase without a key before writing', async () => {
    await expect(
      createPurchase({sourceDocuments:[purchaseDocumentFixture()],
        businessId,
        storeId,
        supplierId,
        paymentStatus: 'PAID',
        payments: [{ method: 'CASH', amountPence: 1000 }],
        lines: line(),
        userId,
        tillId,
      }),
    ).rejects.toMatchObject({ code: MONEY_IDEMPOTENCY_ERROR.IDEMPOTENCY_REQUIRED });
    expect(await prisma.purchaseInvoice.count({ where: { businessId } })).toBe(0);
    expect(await prisma.moneyIdempotency.count({ where: { businessId } })).toBe(0);
  });

  it('creates credit-only unpaid purchases without a key and without a money row', async () => {
    const invoice = await createPurchase({sourceDocuments:[purchaseDocumentFixture()],
      businessId,
      storeId,
      supplierId,
      paymentStatus: 'UNPAID',
      payments: [],
      lines: line(),
      userId,
    });
    expect(invoice.paymentStatus).toBe('UNPAID');
    expect(await prisma.purchasePayment.count({ where: { purchaseInvoiceId: invoice.id } })).toBe(0);
    expect(await prisma.moneyIdempotency.count({ where: { businessId } })).toBe(0);
    const stock = await prisma.stockMovement.count({
      where: { storeId, referenceId: invoice.id },
    });
    expect(stock).toBeGreaterThan(0);
  });

  it('posts exactly once under concurrent identical paid keys', async () => {
    const key = `po-same-${suffix}`;
    const opts = {
      businessId,
      storeId,
      supplierId,
      paymentStatus: 'PAID' as const,
      payments: [{ method: 'CASH' as const, amountPence: 1000 }],
      lines: line(),
      userId,
      tillId,
      idempotencyKey: key,
    };
    const [a, b] = await Promise.allSettled([createPurchase({sourceDocuments:[purchaseDocumentFixture()],...opts}), createPurchase({sourceDocuments:[purchaseDocumentFixture()],...opts})]);
    const fulfilled = [a, b].filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<
      Awaited<ReturnType<typeof createPurchase>>
    >[];
    expect(fulfilled.length).toBe(2);
    const invoiceId = fulfilled[0]!.value.id;
    fulfilled.forEach((row) => expect(row.value.id).toBe(invoiceId));
    expect(await prisma.purchaseInvoice.count({ where: { businessId, id: invoiceId } })).toBe(1);
    expect(await prisma.purchasePayment.count({ where: { purchaseInvoiceId: invoiceId } })).toBe(1);
    expect(await prisma.moneyIdempotency.count({ where: { businessId, key } })).toBe(1);
    expect(
      await prisma.journalEntry.count({
        where: { businessId, referenceType: 'PURCHASE_INVOICE', referenceId: invoiceId },
      }),
    ).toBe(1);
    expect(await prisma.stockMovement.count({ where: { storeId, referenceId: invoiceId } })).toBe(1);
  }, 60000);

  it('posts an owing purchase and its supplier balance only once on a repeated key', async () => {
    const key = `po-owing-${suffix}`;
    const opts = { businessId, storeId, supplierId, userId, paymentStatus: 'UNPAID' as const, payments: [], lines: line(), idempotencyKey: key, sourceDocuments: [purchaseDocumentFixture()] };
    const [first, second] = await Promise.all([createPurchase(opts), createPurchase(opts)]);
    expect(first.id).toBe(second.id);
    expect(await prisma.moneyIdempotency.count({ where: { businessId, key } })).toBe(1);
    expect(await prisma.purchaseInvoice.count({ where: { id: first.id, businessId } })).toBe(1);
    expect(await prisma.stockMovement.count({ where: { storeId, referenceId: first.id } })).toBe(1);
    expect(await prisma.journalEntry.count({ where: { businessId, referenceType: 'PURCHASE_INVOICE', referenceId: first.id } })).toBe(1);
    expect(await prisma.purchasePayment.count({ where: { purchaseInvoiceId: first.id } })).toBe(0);
  }, 60000);

  it('replays the same paid key and rejects a changed payload', async () => {
    const key = `po-replay-${suffix}`;
    const first = await createPurchase({sourceDocuments:[purchaseDocumentFixture()],
      businessId,
      storeId,
      supplierId,
      paymentStatus: 'PAID',
      payments: [{ method: 'TRANSFER', amountPence: 1000 }],
      lines: line(),
      userId,
      idempotencyKey: key,
    });
    const replay = await createPurchase({sourceDocuments:[purchaseDocumentFixture()],
      businessId,
      storeId,
      supplierId,
      paymentStatus: 'PAID',
      payments: [{ method: 'TRANSFER', amountPence: 1000 }],
      lines: line(),
      userId,
      idempotencyKey: key,
    });
    expect(replay.id).toBe(first.id);
    expect(await prisma.purchasePayment.count({ where: { purchaseInvoiceId: first.id } })).toBe(1);

    await expect(
      createPurchase({sourceDocuments:[purchaseDocumentFixture()],
        businessId,
        storeId,
        supplierId,
        paymentStatus: 'PAID',
        payments: [{ method: 'TRANSFER', amountPence: 500 }],
        lines: line(),
        userId,
        idempotencyKey: key,
      }),
    ).rejects.toMatchObject({ code: MONEY_IDEMPOTENCY_ERROR.IDEMPOTENCY_CONFLICT });
  }, 60000);

  it('rejects a parallel same-key changed payment without a second invoice, payment or stock movement', async () => {
    const key = `po-parallel-conflict-${suffix}`;
    const beforeInvoices = await prisma.purchaseInvoice.count({ where: { businessId } });
    const beforePayments = await prisma.purchasePayment.count({ where: { businessId } });
    const opts = { businessId, storeId, supplierId, userId, tillId, lines: line(), idempotencyKey: key };
    const results = await Promise.allSettled([
      createPurchase({ ...opts, sourceDocuments: [purchaseDocumentFixture()], paymentStatus: 'PAID', payments: [{ method: 'CASH', amountPence: 1000 }] }),
      createPurchase({ ...opts, sourceDocuments: [purchaseDocumentFixture()], paymentStatus: 'PART_PAID', payments: [{ method: 'CASH', amountPence: 500 }] }),
    ]);
    const accepted = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof createPurchase>>> => r.status === 'fulfilled');
    const denied = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(accepted).toHaveLength(1);
    expect(denied).toHaveLength(1);
    expect(denied[0].reason).toMatchObject({ code: MONEY_IDEMPOTENCY_ERROR.IDEMPOTENCY_CONFLICT });
    expect(await prisma.purchaseInvoice.count({ where: { businessId } })).toBe(beforeInvoices + 1);
    expect(await prisma.purchasePayment.count({ where: { businessId } })).toBe(beforePayments + 1);
    const invoiceId = accepted[0].value.id;
    expect(await prisma.stockMovement.count({ where: { storeId, referenceId: invoiceId } })).toBe(1);
    expect(await prisma.moneyIdempotency.count({ where: { businessId, key } })).toBe(1);
    expect(await prisma.journalEntry.count({ where: { businessId, referenceType: 'PURCHASE_INVOICE', referenceId: invoiceId } })).toBe(1);
  }, 60000);

  it('does not reserve a money key when the paid transaction fails', async () => {
    const key = `po-fail-${suffix}`;
    const beforeInvoices = await prisma.purchaseInvoice.count({ where: { businessId } });
    await expect(
      createPurchase({sourceDocuments:[purchaseDocumentFixture()],
        businessId,
        storeId,
        supplierId,
        paymentStatus: 'PAID',
        payments: [{ method: 'CASH', amountPence: 1000 }],
        lines: line(),
        userId,
        tillId: 'missing-till',
        idempotencyKey: key,
      }),
    ).rejects.toThrow();
    expect(await prisma.moneyIdempotency.count({ where: { businessId, key } })).toBe(0);
    expect(await prisma.purchaseInvoice.count({ where: { businessId } })).toBe(beforeInvoices);
  });

  it('commits keyed unpaid purchases once including stock and the money row', async () => {
    const key = `po-unpaid-${suffix}`;
    const opts = {
      businessId,
      storeId,
      supplierId,
      paymentStatus: 'UNPAID' as const,
      payments: [] as { method: 'CASH'; amountPence: number }[],
      lines: line(),
      userId,
      idempotencyKey: key,
    };
    const [a, b] = await Promise.allSettled([createPurchase({sourceDocuments:[purchaseDocumentFixture()],...opts}), createPurchase({sourceDocuments:[purchaseDocumentFixture()],...opts})]);
    const fulfilled = [a, b].filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<
      Awaited<ReturnType<typeof createPurchase>>
    >[];
    expect(fulfilled.length).toBe(2);
    const invoiceId = fulfilled[0]!.value.id;
    fulfilled.forEach((row) => expect(row.value.id).toBe(invoiceId));
    expect(await prisma.purchaseInvoice.count({ where: { businessId, id: invoiceId } })).toBe(1);
    expect(await prisma.purchasePayment.count({ where: { purchaseInvoiceId: invoiceId } })).toBe(0);
    expect(await prisma.moneyIdempotency.count({ where: { businessId, key } })).toBe(1);
    expect(await prisma.stockMovement.count({ where: { storeId, referenceId: invoiceId } })).toBe(1);
  }, 60000);
});
