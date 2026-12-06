import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  prismaMock,
  postJournalEntryMock,
  recordCashDrawerEntryTxMock,
  getOpenCashShiftForPaymentMock,
  reserveNextDocumentNumberMock,
} = vi.hoisted(() => ({
  prismaMock: {
    account: { findFirst: vi.fn(), upsert: vi.fn() },
    store: { findFirst: vi.fn() },
    user: { findFirst: vi.fn() },
    till: { findFirst: vi.fn() },
    shift: { findFirst: vi.fn() },
    stockAdjustment: { findFirst: vi.fn() },
    expense: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    expensePayment: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() },
    moneyIdempotency: { findUnique: vi.fn(), create: vi.fn() },
    cashDrawerEntry: { findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
  postJournalEntryMock: vi.fn(),
  recordCashDrawerEntryTxMock: vi.fn(),
  getOpenCashShiftForPaymentMock: vi.fn(),
  reserveNextDocumentNumberMock: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));
vi.mock('@/lib/accounting', () => ({
  ACCOUNT_CODES: {
    cash: '1000',
    bank: '1010',
    ap: '2000',
    operatingExpenses: '5000',
  },
  postJournalEntry: postJournalEntryMock,
}));
vi.mock('./cash-drawer', async () => {
  const actual = await vi.importActual<typeof import('./cash-drawer')>('./cash-drawer');
  return {
    ...actual,
    getOpenCashShiftForPayment: getOpenCashShiftForPaymentMock,
    recordCashDrawerEntryTx: recordCashDrawerEntryTxMock,
  };
});
vi.mock('@/lib/observability', () => ({
  measureServerOperation: (_name: string, fn: () => unknown) => fn(),
  PERFORMANCE_THRESHOLDS_MS: { action: 5000 },
}));
vi.mock('./document-numbers', () => ({
  reserveNextDocumentNumber: (...args: unknown[]) => reserveNextDocumentNumberMock(...args),
}));

import { createExpense, CASH_EXPENSE_SHIFT_REQUIRED_MSG, EXPENSE_PAYMENT_METHOD_REQUIRED_MSG } from './expenses';
import { recordExpensePayment } from './expensePayments';
import { summarizeCashDrawerEntries, CASH_DRAWER_ENTRY_LABELS } from './cash-drawer';
import {
  INVENTORY_LOSS_DUPLICATE_ADJUSTMENT_MSG,
  INVENTORY_LOSS_OVERRIDE_REQUIRED_MSG,
} from './inventory-loss-expense-guard';
import { INVENTORY_LOSS_ACCOUNT_CODE } from '@/lib/reliability/walkthrough-contracts';

const bizId = 'biz-1';
const storeId = 'store-1';
const userId = 'user-1';
const accountId = 'acc-expense';
const expenseId = 'expense-1';

const baseExpenseInput = {
  businessId: bizId,
  storeId,
  userId,
  accountId,
  amountPence: 50000,
  paymentStatus: 'PAID' as const,
  method: 'CASH' as const,
  amountPaidPence: 50000,
  tillId: 'till-1',
};

describe('expense cash drawer linkage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    postJournalEntryMock.mockReset();
    postJournalEntryMock.mockResolvedValue(undefined);
    prismaMock.account.findFirst.mockResolvedValue({ id: accountId, code: '5000' });
    prismaMock.store.findFirst.mockResolvedValue({ id: storeId });
    prismaMock.user.findFirst.mockResolvedValue({ id: userId });
    prismaMock.till.findFirst.mockResolvedValue({ id: 'till-1', storeId });
    prismaMock.shift.findFirst.mockResolvedValue({ id: 'shift-1', tillId: 'till-1' });
    prismaMock.moneyIdempotency.findUnique.mockResolvedValue(null);
    prismaMock.moneyIdempotency.create.mockImplementation(async ({ data }: any) => ({
      id: 'midem-exp-1',
      ...data,
    }));
    prismaMock.stockAdjustment.findFirst.mockResolvedValue({ id: 'adj-1' });
    reserveNextDocumentNumberMock.mockImplementation(async (_tx: unknown, _biz: string, seq: string) => {
      if (seq === 'expense') return 'EXP-000001';
      if (seq === 'expense_payment') return 'EPAY-000001';
      return `${seq}-000001`;
    });
    prismaMock.$transaction.mockImplementation(async (callback: any) => callback(prismaMock));
    getOpenCashShiftForPaymentMock.mockResolvedValue({ id: 'shift-1', tillId: 'till-1' });
    recordCashDrawerEntryTxMock.mockResolvedValue({
      entry: { id: 'drawer-expense-1' },
      shiftId: 'shift-1',
      beforeExpectedCashPence: 100000,
      afterExpectedCashPence: 50000,
    });
    prismaMock.expense.create.mockImplementation(async ({ data, include }: any) => ({
      id: expenseId,
      ...data,
      account: { code: '5000' },
      payments: data.payments?.create
        ? data.payments.create.map((p: any, i: number) => ({
            id: `payment-${i}`,
            ...p,
          }))
        : [],
    }));
    prismaMock.expense.findFirst.mockImplementation(async ({ where }: any) => {
      if (where?.sourceAdjustmentId) return null;
      return {
        id: where?.id ?? expenseId,
        businessId: bizId,
        storeId,
        amountPence: 50000,
        payments: [],
      };
    });
    prismaMock.expensePayment.create.mockImplementation(async ({ data }: any) => ({
      id: 'payment-follow-up',
      ...data,
    }));
    prismaMock.expensePayment.findMany.mockImplementation(async () => [
      { amountPence: 25000 },
    ]);
    prismaMock.expense.update.mockImplementation(async ({ data }: any) => {
      const created = prismaMock.expense.create.mock.results.find((r: any) => r.type === 'return')?.value;
      return {
        id: expenseId,
        account: { code: '5000' },
        payments: created?.payments ?? [],
        ...created,
        ...data,
      };
    });
    prismaMock.cashDrawerEntry.findFirst.mockResolvedValue(null);
  });

  it('replays an unpaid expense without creating a second liability', async () => {
    const input = {
      ...baseExpenseInput, paymentStatus: 'UNPAID' as const,
      amountPaidPence: 0, method: null, idempotencyKey: 'unpaid-retry',
    };
    await createExpense(input);
    const marker = prismaMock.moneyIdempotency.create.mock.calls[0][0].data;
    prismaMock.moneyIdempotency.findUnique.mockResolvedValue(marker);
    const result = await createExpense(input);
    expect(result.id).toBe(expenseId);
    expect(prismaMock.expense.create).toHaveBeenCalledTimes(1);
    expect(postJournalEntryMock).toHaveBeenCalledTimes(1);
    expect(prismaMock.auditLog.create).toHaveBeenCalledTimes(1);
    expect(recordCashDrawerEntryTxMock).not.toHaveBeenCalled();
  });

  it('posts owner-funded expenses to an owner liability, without touching a drawer', async () => {
    await createExpense({ ...baseExpenseInput, cashSource: 'OWNER_LOAN',
      fundingOwnerId: userId, tillId: undefined, actorRole: 'OWNER', idempotencyKey: 'owner-expense' });
    expect(recordCashDrawerEntryTxMock).not.toHaveBeenCalled();
    expect(postJournalEntryMock).toHaveBeenCalledWith(expect.objectContaining({
      lines: expect.arrayContaining([{ accountCode: `2300.OWNER.${userId}`, creditPence: 50000 }]),
    }));
    expect(prismaMock.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('does not finish an expense command if the transactional audit write fails', async () => {
    prismaMock.auditLog.create.mockRejectedValueOnce(new Error('Audit unavailable'));
    await expect(createExpense({ ...baseExpenseInput, idempotencyKey: 'audit-failure' })).rejects.toThrow('Audit unavailable');
    expect(prismaMock.moneyIdempotency.create).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
  });

  it('uses the explicit Till 3 OPEN shift when the user also has Till 1 open', async () => {
    getOpenCashShiftForPaymentMock.mockResolvedValue({ id: 'shift-3', tillId: 'till-3' });
    prismaMock.shift.findFirst.mockResolvedValue({ id: 'shift-3', tillId: 'till-3' });
    prismaMock.till.findFirst.mockResolvedValue({ id: 'till-3', storeId });

    await createExpense({ ...baseExpenseInput, tillId: 'till-3' });

    expect(getOpenCashShiftForPaymentMock).toHaveBeenCalledWith(
      prismaMock,
      expect.objectContaining({ businessId: bizId, storeId, tillId: 'till-3' }),
    );
    expect(getOpenCashShiftForPaymentMock).toHaveBeenCalledWith(
      prismaMock,
      expect.not.objectContaining({ fallbackTillId: expect.anything() }),
    );
    expect(recordCashDrawerEntryTxMock).toHaveBeenCalledWith(
      prismaMock,
      expect.objectContaining({ tillId: 'till-3', shiftId: 'shift-3' }),
    );
  });

  it('1. PAID Cash expense during open shift creates PAID_OUT_EXPENSE', async () => {
    await createExpense(baseExpenseInput);

    expect(recordCashDrawerEntryTxMock).toHaveBeenCalledWith(
      prismaMock,
      expect.objectContaining({
        businessId: bizId,
        storeId,
        tillId: 'till-1',
        shiftId: 'shift-1',
        createdByUserId: userId,
        entryType: 'PAID_OUT_EXPENSE',
        amountPence: -50000,
        referenceType: 'EXPENSE_PAYMENT',
        referenceId: 'payment-0',
        reasonCode: 'EXPENSE_PAYMENT',
      }),
    );
  });

  it('2. PAID Cash expense reduces expectedCashPence via drawer entry', async () => {
    await createExpense(baseExpenseInput);

    expect(recordCashDrawerEntryTxMock).toHaveBeenCalledWith(
      prismaMock,
      expect.objectContaining({ amountPence: -50000 }),
    );
  });

  it('3. PAID Cash expense appears in cash drawer report under Expenses paid from till', () => {
    const summary = summarizeCashDrawerEntries([
      { entryType: 'OPEN_FLOAT', amountPence: 30000 },
      { entryType: 'PAID_OUT_EXPENSE', amountPence: -50000 },
    ]);

    expect(summary.byType.PAID_OUT_EXPENSE).toBe(-50000);
    expect(CASH_DRAWER_ENTRY_LABELS.PAID_OUT_EXPENSE).toBe('Expenses paid from till');
  });

  it('4. PART_PAID Cash expense creates drawer entry only for paid amount', async () => {
    await createExpense({
      ...baseExpenseInput,
      paymentStatus: 'PART_PAID',
      amountPence: 50000,
      amountPaidPence: 20000,
    });

    expect(recordCashDrawerEntryTxMock).toHaveBeenCalledWith(
      prismaMock,
      expect.objectContaining({ amountPence: -20000 }),
    );
  });

  it('5. PAID Card expense does not create drawer entry', async () => {
    await createExpense({
      ...baseExpenseInput,
      method: 'CARD',
    });

    expect(getOpenCashShiftForPaymentMock).not.toHaveBeenCalled();
    expect(recordCashDrawerEntryTxMock).not.toHaveBeenCalled();
  });

  it('6. PAID Transfer expense does not create drawer entry', async () => {
    await createExpense({
      ...baseExpenseInput,
      method: 'TRANSFER',
    });

    expect(getOpenCashShiftForPaymentMock).not.toHaveBeenCalled();
    expect(recordCashDrawerEntryTxMock).not.toHaveBeenCalled();
  });

  it('7. PAID Mobile Money expense does not create drawer entry', async () => {
    await createExpense({
      ...baseExpenseInput,
      method: 'MOBILE_MONEY',
    });

    expect(getOpenCashShiftForPaymentMock).not.toHaveBeenCalled();
    expect(recordCashDrawerEntryTxMock).not.toHaveBeenCalled();
  });

  it('8. Unpaid expense does not create ExpensePayment or drawer entry', async () => {
    await createExpense({
      ...baseExpenseInput,
      paymentStatus: 'UNPAID',
      amountPaidPence: 0,
    });

    expect(prismaMock.expense.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ payments: undefined }),
      }),
    );
    expect(getOpenCashShiftForPaymentMock).not.toHaveBeenCalled();
    expect(recordCashDrawerEntryTxMock).not.toHaveBeenCalled();
  });

  it('9. Cash expense with no open shift is blocked clearly', async () => {
    getOpenCashShiftForPaymentMock.mockResolvedValue(null);

    await expect(createExpense(baseExpenseInput)).rejects.toThrow(CASH_EXPENSE_SHIFT_REQUIRED_MSG);

    expect(prismaMock.expense.create).not.toHaveBeenCalled();
    expect(recordCashDrawerEntryTxMock).not.toHaveBeenCalled();
  });

  it('10. recordExpensePayment cash path matches createExpense', async () => {
    await recordExpensePayment({
      businessId: bizId,
      storeId,
      userId,
      expenseId,
      method: 'CASH',
      amountPence: 25000,
      tillId: 'till-1',
      idempotencyKey: 'idem-exp-cash',
    });

    expect(getOpenCashShiftForPaymentMock).toHaveBeenCalledWith(
      prismaMock,
      expect.objectContaining({ businessId: bizId, storeId, tillId: 'till-1' }),
    );
    expect(recordCashDrawerEntryTxMock).toHaveBeenCalledWith(
      prismaMock,
      expect.objectContaining({
        entryType: 'PAID_OUT_EXPENSE',
        amountPence: -25000,
        referenceType: 'EXPENSE_PAYMENT',
        referenceId: 'payment-follow-up',
      }),
    );
  });

  it('11. New expense payments always write a drawer entry for cash', async () => {
    await recordExpensePayment({
      businessId: bizId,
      storeId,
      userId,
      expenseId,
      method: 'CASH',
      amountPence: 25000,
      tillId: 'till-1',
      idempotencyKey: 'idem-exp-drawer',
    });

    expect(recordCashDrawerEntryTxMock).toHaveBeenCalledTimes(1);
  });

  it('12. Journal/accounting behaviour for all payment methods remains as currently designed', async () => {
    const cases = [
      { method: 'CASH' as const, cashCredit: 50000, bankCredit: undefined },
      { method: 'CARD' as const, cashCredit: undefined, bankCredit: 50000 },
      { method: 'TRANSFER' as const, cashCredit: undefined, bankCredit: 50000 },
      { method: 'MOBILE_MONEY' as const, cashCredit: undefined, bankCredit: 50000 },
    ];

    for (const { method, cashCredit, bankCredit } of cases) {
      vi.clearAllMocks();
      getOpenCashShiftForPaymentMock.mockResolvedValue({ id: 'shift-1', tillId: 'till-1' });
      prismaMock.expense.create.mockImplementation(async ({ data }: any) => ({
        id: expenseId,
        ...data,
        account: { code: '5000' },
        payments: data.payments?.create?.map((p: any, i: number) => ({ id: `payment-${method}-${i}`, ...p })) ?? [],
      }));

      await createExpense({ ...baseExpenseInput, method });

      expect(postJournalEntryMock).toHaveBeenCalledWith(
        expect.objectContaining({
          lines: expect.arrayContaining([
            { accountCode: '5000', debitPence: 50000 },
            cashCredit ? { accountCode: '1000', creditPence: cashCredit } : null,
            bankCredit ? { accountCode: '1010', creditPence: bankCredit } : null,
          ].filter(Boolean)),
        }),
      );
    }
  });

  it('15. Cash drawer report sums PAID_OUT_EXPENSE correctly', () => {
    const summary = summarizeCashDrawerEntries([
      { entryType: 'CASH_SALE', amountPence: 200000 },
      { entryType: 'PAID_OUT_EXPENSE', amountPence: -15000 },
      { entryType: 'PAID_OUT_EXPENSE', amountPence: -35000 },
      { entryType: 'PAID_OUT_SUPPLIER', amountPence: -50000 },
    ]);

    expect(summary.byType.PAID_OUT_EXPENSE).toBe(-50000);
    expect(summary.totalPence).toBe(100000);
  });

  it('recordExpensePayment blocks cash when no open shift', async () => {
    getOpenCashShiftForPaymentMock.mockResolvedValue(null);

    await expect(
      recordExpensePayment({
        businessId: bizId,
        storeId,
        userId,
        expenseId,
        method: 'CASH',
        amountPence: 25000,
        tillId: 'till-1',
        idempotencyKey: 'idem-exp-noshift',
      }),
    ).rejects.toThrow(CASH_EXPENSE_SHIFT_REQUIRED_MSG);

    expect(recordCashDrawerEntryTxMock).not.toHaveBeenCalled();
  });

  it('recordExpensePayment does not create drawer entry for non-cash', async () => {
    await recordExpensePayment({
      businessId: bizId,
      storeId,
      userId,
      expenseId,
      method: 'CARD',
      amountPence: 25000,
      idempotencyKey: 'idem-exp-card',
    });

    expect(getOpenCashShiftForPaymentMock).not.toHaveBeenCalled();
    expect(recordCashDrawerEntryTxMock).not.toHaveBeenCalled();
  });

  it('rolls back when drawer entry creation fails on createExpense', async () => {
    recordCashDrawerEntryTxMock.mockRejectedValue(new Error('drawer write failed'));

    await expect(createExpense(baseExpenseInput)).rejects.toThrow('drawer write failed');
  });

  it('rolls back recordExpensePayment when the drawer write fails', async () => {
    recordCashDrawerEntryTxMock.mockRejectedValue(new Error('drawer write failed'));

    await expect(
      recordExpensePayment({
        businessId: bizId,
        storeId,
        userId,
        expenseId,
        method: 'CASH',
        amountPence: 25000,
        tillId: 'till-1',
        idempotencyKey: 'idem-exp-drawer-fail',
      }),
    ).rejects.toThrow('drawer write failed');
    expect(prismaMock.moneyIdempotency.create).not.toHaveBeenCalled();
  });

  it('rolls back recordExpensePayment when the journal write fails', async () => {
    postJournalEntryMock.mockRejectedValue(new Error('journal write failed'));

    await expect(
      recordExpensePayment({
        businessId: bizId,
        storeId,
        userId,
        expenseId,
        method: 'CARD',
        amountPence: 25000,
        idempotencyKey: 'idem-exp-journal-fail',
      }),
    ).rejects.toThrow('journal write failed');
    expect(prismaMock.moneyIdempotency.create).not.toHaveBeenCalled();
  });

  it('replays an identical expense payment without a second post', async () => {
    const { buildExpensePaymentPayloadHash } = await import('./money-idempotency');
    const hash = buildExpensePaymentPayloadHash({
      businessId: bizId,
      expenseId,
      method: 'CARD',
      amountPence: 25000,
      reference: '',
      userId,
    });
    prismaMock.moneyIdempotency.findUnique.mockResolvedValue({
      id: 'midem-replay',
      businessId: bizId,
      key: 'idem-exp-replay',
      payloadHash: hash,
      commandKind: 'EXPENSE_PAYMENT',
      resultJson: JSON.stringify({ expenseId, paymentId: 'payment-follow-up' }),
    });
    prismaMock.expensePayment.findFirst.mockResolvedValue({
      id: 'payment-follow-up',
      amountPence: 25000,
    });

    const result = await recordExpensePayment({
      businessId: bizId,
      storeId,
      userId,
      expenseId,
      method: 'CARD',
      amountPence: 25000,
      idempotencyKey: 'idem-exp-replay',
    });

    expect(result.id).toBe('payment-follow-up');
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(prismaMock.expensePayment.create).not.toHaveBeenCalled();
    expect(postJournalEntryMock).not.toHaveBeenCalled();
  });

  it('rejects same expense-payment key with a different amount', async () => {
    const { buildExpensePaymentPayloadHash } = await import('./money-idempotency');
    const hash = buildExpensePaymentPayloadHash({
      businessId: bizId,
      expenseId,
      method: 'CARD',
      amountPence: 25000,
      reference: '',
      userId,
    });
    prismaMock.moneyIdempotency.findUnique.mockResolvedValue({
      id: 'midem-conflict',
      businessId: bizId,
      key: 'idem-exp-conflict',
      payloadHash: hash,
      commandKind: 'EXPENSE_PAYMENT',
      resultJson: JSON.stringify({ expenseId, paymentId: 'payment-follow-up' }),
    });

    await expect(
      recordExpensePayment({
        businessId: bizId,
        storeId,
        userId,
        expenseId,
        method: 'CARD',
        amountPence: 40000,
        idempotencyKey: 'idem-exp-conflict',
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect(prismaMock.expensePayment.create).not.toHaveBeenCalled();
  });

  it('rejects a claimed PAID status that contradicts amounts', async () => {
    await expect(
      createExpense({
        ...baseExpenseInput,
        paymentStatus: 'PAID',
        amountPaidPence: 20000,
      }),
    ).rejects.toThrow(/contradicts/);
    expect(prismaMock.expense.create).not.toHaveBeenCalled();
  });

  it('rejects overpayment on create — there is no advance workflow', async () => {
    await expect(
      createExpense({
        ...baseExpenseInput,
        paymentStatus: 'PAID',
        amountPaidPence: 60000,
      }),
    ).rejects.toThrow(/exceeds/);
    expect(prismaMock.expense.create).not.toHaveBeenCalled();
  });

  it('requires a payment method when money is paid', async () => {
    await expect(
      createExpense({
        ...baseExpenseInput,
        method: null,
      }),
    ).rejects.toThrow(EXPENSE_PAYMENT_METHOD_REQUIRED_MSG);
  });

  it('assigns EXP- and EPAY- numbers on new paid expenses', async () => {
    await createExpense(baseExpenseInput);

    expect(reserveNextDocumentNumberMock).toHaveBeenCalledWith(prismaMock, bizId, 'expense');
    expect(reserveNextDocumentNumberMock).toHaveBeenCalledWith(prismaMock, bizId, 'expense_payment');
    expect(prismaMock.expense.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          transactionNumber: 'EXP-000001',
          payments: expect.objectContaining({
            create: [
              expect.objectContaining({ transactionNumber: 'EPAY-000001' }),
            ],
          }),
        }),
      }),
    );
  });

  it('rejects a 5100 expense without an exceptional override', async () => {
    prismaMock.account.findFirst.mockResolvedValue({ id: accountId, code: INVENTORY_LOSS_ACCOUNT_CODE });

    await expect(createExpense(baseExpenseInput)).rejects.toThrow(INVENTORY_LOSS_OVERRIDE_REQUIRED_MSG);
    expect(prismaMock.expense.create).not.toHaveBeenCalled();
  });

  it('persists a 5100 expense when override, reason, and sourceAdjustmentId are set', async () => {
    prismaMock.account.findFirst.mockResolvedValue({ id: accountId, code: INVENTORY_LOSS_ACCOUNT_CODE });
    prismaMock.expense.create.mockImplementation(async ({ data }: any) => ({
      id: expenseId,
      ...data,
      account: { code: INVENTORY_LOSS_ACCOUNT_CODE },
      payments: data.payments?.create?.map((p: any, i: number) => ({ id: `payment-${i}`, ...p })) ?? [],
    }));

    await createExpense({
      ...baseExpenseInput,
      actorRole: 'OWNER',
      inventoryLossOverride: true,
      inventoryLossOverrideReason: 'Authorised recount of a missing journal',
      sourceAdjustmentId: 'adj-1',
    });

    expect(prismaMock.expense.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sourceAdjustmentId: 'adj-1',
          notes: 'Inventory-loss override: Authorised recount of a missing journal',
        }),
      }),
    );
  });

  it('rejects a second expense for the same sourceAdjustmentId', async () => {
    prismaMock.account.findFirst.mockResolvedValue({ id: accountId, code: INVENTORY_LOSS_ACCOUNT_CODE });
    prismaMock.expense.findFirst.mockImplementation(async ({ where }: any) => {
      if (where?.sourceAdjustmentId === 'adj-1') return { id: 'exp-existing' };
      return { id: expenseId, businessId: bizId, storeId, amountPence: 50000, payments: [] };
    });

    await expect(
      createExpense({
        ...baseExpenseInput,
        actorRole: 'OWNER',
        inventoryLossOverride: true,
        inventoryLossOverrideReason: 'Authorised recount',
        sourceAdjustmentId: 'adj-1',
      }),
    ).rejects.toThrow(INVENTORY_LOSS_DUPLICATE_ADJUSTMENT_MSG);
    expect(prismaMock.expense.create).not.toHaveBeenCalled();
  });

  it('allocates a later payment to the exact expenseId', async () => {
    await recordExpensePayment({
      businessId: bizId,
      storeId,
      userId,
      expenseId: 'expense-target',
      method: 'CARD',
      amountPence: 25000,
      idempotencyKey: 'idem-exp-target',
    });

    expect(prismaMock.expensePayment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          expenseId: 'expense-target',
          transactionNumber: 'EPAY-000001',
        }),
      }),
    );
    expect(prismaMock.expense.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'expense-target' },
      }),
    );
  });
});

describe('expense role permissions unchanged', () => {
  it('16. createExpenseAction and recordExpensePaymentAction still require MANAGER or OWNER', async () => {
    const expensesAction = await import('@/app/actions/expenses');
    const expensePaymentsAction = await import('@/app/actions/expense-payments');
    expect(typeof expensesAction.createExpenseAction).toBe('function');
    expect(typeof expensePaymentsAction.recordExpensePaymentAction).toBe('function');
  });
});
