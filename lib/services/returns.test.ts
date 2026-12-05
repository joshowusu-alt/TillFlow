import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Hoisted mocks
// ---------------------------------------------------------------------------

// Mock action-utils early to prevent transitive import of lib/auth.ts which
// uses React.cache() — unavailable in the jsdom test environment.
vi.mock('@/lib/action-utils', () => ({
  UserError: class UserError extends Error {
    readonly isUserError = true;
    constructor(message: string) {
      super(message);
      this.name = 'UserError';
    }
  },
}));

const {
  mockFetchInventoryMap,
  mockUpsertInventoryBalance,
  mockPostJournalEntry,
  mockRecordCashDrawerEntryTx,
  mockGetOpenShiftForTill,
  mockGetOpenCashShiftForPayment,
  mockDetectVoidFrequencyRisk,
  prismaMock,
} = vi.hoisted(() => {
  const mockFetchInventoryMap = vi.fn();
  const mockUpsertInventoryBalance = vi.fn();
  const mockPostJournalEntry = vi.fn();
  const mockRecordCashDrawerEntryTx = vi.fn();
  const mockGetOpenShiftForTill = vi.fn();
  const mockGetOpenCashShiftForPayment = vi.fn();
  const mockDetectVoidFrequencyRisk = vi.fn();

  const prismaMock = {
    salesInvoice: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    salesReturn: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    moneyIdempotency: { findUnique: vi.fn(), create: vi.fn() },
    auditLog: { create: vi.fn() },
    purchaseInvoice: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    purchaseReturn: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    user: { findFirst: vi.fn() },
    store: { findFirst: vi.fn() },
    till: { findFirst: vi.fn() },
    shift: { findFirst: vi.fn(), findMany: vi.fn() },
    stockMovement: { createMany: vi.fn() },
    salesPayment: { updateMany: vi.fn() },
    journalEntry: { findMany: vi.fn() },
    $transaction: vi.fn(),
  };

  return {
    mockFetchInventoryMap,
    mockUpsertInventoryBalance,
    mockPostJournalEntry,
    mockRecordCashDrawerEntryTx,
    mockGetOpenShiftForTill,
    mockGetOpenCashShiftForPayment,
    mockDetectVoidFrequencyRisk,
    prismaMock,
  };
});

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));

vi.mock('@/lib/services/shared', () => ({
  buildQtyByProductMap: (lines: { productId: string; qtyBase: number }[]) => {
    const map = new Map<string, number>();
    for (const line of lines) {
      map.set(line.productId, (map.get(line.productId) ?? 0) + line.qtyBase);
    }
    return map;
  },
  fetchInventoryMap: mockFetchInventoryMap,
  resolveAvgCost: (_map: unknown, _id: unknown, defaultCost: number) => defaultCost,
  upsertInventoryBalance: mockUpsertInventoryBalance,
  // Export any other symbols the module re-exports (payment-utils, etc.)
  filterPositivePayments: vi.fn(),
  splitPayments: vi.fn(),
  derivePaymentStatus: vi.fn(),
  debitCashBankLines: vi.fn(),
  creditCashBankLines: vi.fn(),
  decrementInventoryBalance: vi.fn(),
  incrementInventoryBalance: vi.fn(),
}));

vi.mock('@/lib/accounting', () => ({
  ACCOUNT_CODES: {
    cash: '1000',
    bank: '1010',
    ar: '1100',
    inventory: '1200',
    vatReceivable: '1300',
    ap: '2000',
    vatPayable: '2100',
    customerRefundsPayable: '2200',
    equity: '3000',
    sales: '4000',
    cogs: '5000',
    operatingExpenses: '6000',
  },
  postJournalEntry: mockPostJournalEntry,
}));

vi.mock('@/lib/services/cash-drawer', () => ({
  recordCashDrawerEntryTx: mockRecordCashDrawerEntryTx,
  getOpenShiftForTill: mockGetOpenShiftForTill,
  getOpenCashShiftForPayment: mockGetOpenCashShiftForPayment,
}));

vi.mock('@/lib/services/risk-monitor', () => ({
  detectVoidFrequencyRisk: mockDetectVoidFrequencyRisk,
}));

// Import AFTER mocks
import { createSalesReturn, createPurchaseReturn } from './returns';

// ---------------------------------------------------------------------------
// Test data helpers
// ---------------------------------------------------------------------------
function makeInvoice(overrides: Record<string, unknown> = {}) {
  return {
    id: 'inv-1',
    businessId: 'biz-1',
    storeId: 'store-1',
    tillId: 'till-1',
    shiftId: 'shift-1',
    totalPence: 5000,
    subtotalPence: 4500,
    vatPence: 0,
    paymentStatus: 'PAID',
    business: { vatEnabled: false },
    store: {},
    payments: [{ method: 'CASH', amountPence: 5000 }],
    lines: [
      { productId: 'prod-1', qtyBase: 2, product: { defaultCostBasePence: 1000 } },
    ],
    ...overrides,
  };
}

function makeInput(overrides: Record<string, unknown> = {}) {
  return {
    businessId: 'biz-1',
    salesInvoiceId: 'inv-1',
    userId: 'user-1',
    reasonCode: 'WRONG_ITEM',
    refundMethod: 'CASH' as const,
    refundAmountPence: 5000,
    type: 'RETURN' as const,
    managerApprovedByUserId: 'mgr-1',
    ...overrides,
  };
}

const CREATED_RETURN = { id: 'ret-1', salesInvoiceId: 'inv-1' };
const MANAGER_USER = { id: 'mgr-1' };

function setupSuccessfulMocks(invoice = makeInvoice()) {
  prismaMock.salesInvoice.findFirst.mockResolvedValue(invoice);
  prismaMock.user.findFirst.mockResolvedValue(MANAGER_USER);
  prismaMock.store.findFirst.mockResolvedValue({ id: 'store-1' });
  prismaMock.till.findFirst.mockResolvedValue({ id: 'till-1', storeId: 'store-1' });
  prismaMock.shift.findFirst.mockResolvedValue({ id: 'shift-1', tillId: 'till-1' });
  prismaMock.shift.findMany.mockResolvedValue([{ id: 'shift-1', tillId: 'till-1' }]);
  mockGetOpenShiftForTill.mockResolvedValue({ id: 'shift-1', tillId: 'till-1' });
  mockGetOpenCashShiftForPayment.mockResolvedValue({ id: 'shift-1', tillId: 'till-1' });
  prismaMock.salesReturn.findUnique.mockResolvedValue(null);
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof prismaMock) => unknown) =>
    fn(prismaMock)
  );
  prismaMock.salesReturn.create.mockResolvedValue(CREATED_RETURN);
  prismaMock.salesInvoice.update.mockResolvedValue({});
  prismaMock.stockMovement.createMany.mockResolvedValue({ count: 1 });
  prismaMock.journalEntry.findMany.mockResolvedValue([{ lines: [{
    account: { code: '1010' },
    debitPence: (invoice.payments as { method: string; amountPence: number; status?: string; ledgerTreatment?: string }[])
      .filter(p => p.method !== 'CASH' && !(p.ledgerTreatment === 'CONFIRMED_RECEIPTS_AR_V1' && p.status !== 'CONFIRMED'))
      .reduce((sum, p) => sum + p.amountPence, 0), creditPence: 0,
  }] }]);
  mockFetchInventoryMap.mockResolvedValue(
    new Map([['prod-1', { qtyOnHandBase: 10, avgCostBasePence: 1000 }]])
  );
  mockUpsertInventoryBalance.mockResolvedValue(undefined);
  mockPostJournalEntry.mockResolvedValue(undefined);
  mockRecordCashDrawerEntryTx.mockResolvedValue(undefined);
  mockDetectVoidFrequencyRisk.mockResolvedValue(undefined);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('createSalesReturn', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.moneyIdempotency.findUnique.mockResolvedValue(null);
  });

  it('replays a committed interactive return without posting twice', async () => {
    setupSuccessfulMocks();
    const input = makeInput({ interactiveAudit: { userName: 'Manager', userRole: 'MANAGER' }, confirmTenderChange: true });
    await createSalesReturn(input);
    const marker = prismaMock.moneyIdempotency.create.mock.calls[0][0].data;
    expect(prismaMock.auditLog.create).toHaveBeenCalledOnce();
    prismaMock.moneyIdempotency.findUnique.mockResolvedValue(marker);
    prismaMock.salesReturn.findUnique.mockResolvedValue(CREATED_RETURN);
    expect(await createSalesReturn(input)).toEqual(CREATED_RETURN);
    expect(prismaMock.salesReturn.create).toHaveBeenCalledOnce();
    expect(mockPostJournalEntry).toHaveBeenCalledOnce();
    expect(mockRecordCashDrawerEntryTx).toHaveBeenCalledOnce();
  });

  it('blocks owner deletion when no current cash shift exists', async () => {
    setupSuccessfulMocks(makeInvoice({ business: { vatEnabled: false, businessCategory: 'FOOD_DISHES' } }));
    prismaMock.user.findFirst.mockResolvedValue({ id: 'owner' });
    prismaMock.shift.findMany.mockResolvedValue([]);
    await expect(createSalesReturn(makeInput({ type: 'VOID', ownerDelete: true, userId: 'owner', managerApprovedByUserId: 'owner' }))).rejects.toThrow('Open a shift to refund cash');
    expect(mockPostJournalEntry).not.toHaveBeenCalled();
    expect(mockRecordCashDrawerEntryTx).not.toHaveBeenCalled();
  });

  it('rejects an interactive refund tender change without confirmation', async () => {
    setupSuccessfulMocks();
    await expect(createSalesReturn(makeInput({ refundMethod: 'TRANSFER', interactiveAudit: { userName: 'Manager', userRole: 'MANAGER' } }))).rejects.toThrow('Confirm the change');
    expect(mockPostJournalEntry).not.toHaveBeenCalled();
  });

  it.each([
    ['pending MoMo', [{ method: 'MOBILE_MONEY', amountPence: 5200, status: 'PENDING_MANUAL' }]],
    ['confirmed MoMo', [{ method: 'MOBILE_MONEY', amountPence: 5200, status: 'CONFIRMED' }]],
    ['cash', [{ method: 'CASH', amountPence: 5200, status: 'CONFIRMED' }]],
    ['mixed', [{ method: 'CASH', amountPence: 2000, status: 'CONFIRMED' }, { method: 'MOBILE_MONEY', amountPence: 3200, status: 'PENDING_MANUAL' }]],
    ['new pending MoMo', [{ method: 'MOBILE_MONEY', amountPence: 5200, status: 'PENDING_MANUAL', ledgerTreatment: 'CONFIRMED_RECEIPTS_AR_V1' }]],
  ])('fully tendered %s VOID satisfies the journal balance contract', async (_label, payments) => {
    setupSuccessfulMocks(makeInvoice({
      totalPence: 5200,
      subtotalPence: 5200,
      payments,
    }));
    mockPostJournalEntry.mockImplementationOnce(async ({ lines }) => {
      const debit = lines.reduce((sum: number, line: { debitPence?: number }) => sum + (line.debitPence ?? 0), 0);
      const credit = lines.reduce((sum: number, line: { creditPence?: number }) => sum + (line.creditPence ?? 0), 0);
      if (debit !== credit) throw new Error(`Unbalanced journal entry: ${debit} != ${credit}`);
    });
    await createSalesReturn(makeInput({ type: 'VOID' }));
    const lines = mockPostJournalEntry.mock.calls[0][0].lines;
    const credits = lines.reduce((sum: number, line: { creditPence?: number }) => sum + (line.creditPence ?? 0), 0);
    expect(credits).toBe(7200);
    if (_label === 'new pending MoMo') {
      expect(lines).toContainEqual({ accountCode: '1100', creditPence: 5200 });
      expect(lines.some((line: { accountCode: string }) => line.accountCode === '1010')).toBe(false);
    }
  });

  it('reverses a confirmed MoMo sale through bank without a till payout', async () => {
    setupSuccessfulMocks(makeInvoice({
      business: { vatEnabled: false, businessCategory: 'FOOD_DISHES' }, subtotalPence: 5000,
      payments: [{ method: 'MOBILE_MONEY', amountPence: 5000, status: 'CONFIRMED' }],
    }));
    prismaMock.user.findFirst.mockResolvedValue({ id: 'owner' });
    await createSalesReturn({ businessId: 'biz-1', salesInvoiceId: 'inv-1', userId: 'owner',
      managerApprovedByUserId: 'owner', type: 'VOID', reasonCode: 'MISTAKE', ownerDelete: true });
    expect(mockPostJournalEntry).toHaveBeenCalledWith(expect.objectContaining({
      lines: expect.arrayContaining([{ accountCode: '1010', creditPence: 5000 }]),
    }));
    expect(mockRecordCashDrawerEntryTx).not.toHaveBeenCalled();
    expect(mockDetectVoidFrequencyRisk).toHaveBeenCalledTimes(1);
  });

  it.each(['manager', 'cashier'])('refuses a %s trying to delete as the owner', async role => {
    setupSuccessfulMocks(makeInvoice({ business: { vatEnabled: false, businessCategory: 'FOOD_DISHES' } }));
    prismaMock.user.findFirst.mockResolvedValue({ id: 'owner' });
    await expect(createSalesReturn({ businessId: 'biz-1', salesInvoiceId: 'inv-1', userId: role,
      managerApprovedByUserId: 'owner', type: 'VOID', reasonCode: 'MISTAKE', ownerDelete: true }))
      .rejects.toThrow('Only the owner');
    expect(prismaMock.salesInvoice.update).not.toHaveBeenCalled();
  });

  it.each(['original', 'other'] as const)('reverses owner-deleted food cash sales with %s current drawer', async drawer => {
    prismaMock.salesInvoice.findFirst.mockResolvedValue(makeInvoice({ business: { vatEnabled: false, businessCategory: 'FOOD_DISHES' } }));
    mockGetOpenCashShiftForPayment.mockResolvedValue(drawer === 'original' ? { id: 'shift-1', tillId: 'till-1' } : null);
    prismaMock.shift.findMany.mockResolvedValue([drawer === 'other' ? { id: 'shift-2', tillId: 'till-2' } : { id: 'shift-1', tillId: 'till-1' }]);
    prismaMock.shift.findFirst.mockResolvedValue(drawer === 'other' ? { id: 'shift-2', tillId: 'till-2' } : { id: 'shift-1', tillId: 'till-1' });
    prismaMock.user.findFirst.mockResolvedValue({ id: 'owner' });
    await createSalesReturn({ businessId: 'biz-1', salesInvoiceId: 'inv-1', userId: 'owner',
      managerApprovedByUserId: 'owner', type: 'VOID', reasonCode: 'TEST_SALE', ownerDelete: true });
    expect(prismaMock.salesInvoice.update).toHaveBeenCalledWith({ where: { id: 'inv-1' }, data: { paymentStatus: 'VOID' } });
    expect(mockPostJournalEntry).toHaveBeenCalledWith(expect.objectContaining({
      lines: expect.arrayContaining([{ accountCode: '1000', creditPence: 5000 }]),
    }));
    expect(prismaMock.shift.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: 'owner', status: 'OPEN' }) }));
    expect(mockRecordCashDrawerEntryTx).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      tillId: drawer === 'original' ? 'till-1' : 'till-2', amountPence: -5000,
    }));
    expect(mockDetectVoidFrequencyRisk).not.toHaveBeenCalled();
    expect(mockUpsertInventoryBalance).toHaveBeenCalled();
  });

  it('1. full paid RETURN — SalesReturn.create called with correct refundAmountPence', async () => {
    setupSuccessfulMocks();

    await createSalesReturn(makeInput());

    expect(prismaMock.salesReturn.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          refundAmountPence: 5000,
          refundMethod: 'CASH',
          type: 'RETURN',
        }),
      })
    );
    expect(mockPostJournalEntry).toHaveBeenCalledTimes(1);
  });

  it('refuses a mixed confirmed-tender void before changing records', async () => {
    setupSuccessfulMocks(makeInvoice({ totalPence: 5200, subtotalPence: 5200,
      payments: [{ method: 'CASH', amountPence: 2000 }, { method: 'CARD', amountPence: 3200 }] }));
    await expect(createSalesReturn(makeInput({ type: 'VOID' }))).rejects.toThrow('mixed confirmed tender');
    expect(prismaMock.salesReturn.create).not.toHaveBeenCalled();
    expect(mockPostJournalEntry).not.toHaveBeenCalled();
  });

  it('1b. full paid RETURN — inventory upserted with original qty restored', async () => {
    setupSuccessfulMocks();

    await createSalesReturn(makeInput());

    // onHand (10) + returned qtyBase (2) = 12
    expect(mockUpsertInventoryBalance).toHaveBeenCalledWith(
      prismaMock,
      'store-1',
      'prod-1',
      12,
      1000,
      expect.objectContaining({ qtyOnHandBase: 12, knownValuePence: null })
    );
  });

  it('2. cash VOID records the actual refund and drawer reversal', async () => {
    setupSuccessfulMocks();

    await createSalesReturn(makeInput({ type: 'VOID' }));

    expect(prismaMock.salesReturn.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          refundAmountPence: 5000,
          refundMethod: 'CASH',
          type: 'VOID',
        }),
      })
    );
    expect(mockRecordCashDrawerEntryTx).toHaveBeenCalledWith(prismaMock, expect.objectContaining({ amountPence: -5000 }));
  });

  it('3. partial refund — capped at totalPaid when requested amount exceeds it', async () => {
    const inv = makeInvoice({
      totalPence: 10000,
      subtotalPence: 9000,
      payments: [{ method: 'CASH', amountPence: 5000 }],
    });
    setupSuccessfulMocks(inv);

    // Request refund of 8000, but totalPaid is only 5000 → should be capped to 5000
    await createSalesReturn(makeInput({ refundAmountPence: 8000 }));

    expect(prismaMock.salesReturn.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ refundAmountPence: 5000 }),
      })
    );
  });

  it('4. duplicate return rejected — throws when salesReturn.findUnique finds existing', async () => {
    prismaMock.salesInvoice.findFirst.mockResolvedValue(makeInvoice());
    prismaMock.user.findFirst.mockResolvedValue(MANAGER_USER);
    prismaMock.salesReturn.findUnique.mockResolvedValue({ id: 'existing-ret' });

    await expect(createSalesReturn(makeInput())).rejects.toThrow('Sale already returned');
  });

  it('5. manager approval required — throws UserError when managerApprovedByUserId is absent', async () => {
    prismaMock.salesInvoice.findFirst.mockResolvedValue(makeInvoice());

    await expect(
      createSalesReturn(makeInput({ managerApprovedByUserId: null }))
    ).rejects.toThrow('Manager approval is required');
  });

  it('fails closed when a cash refund has no open shift', async () => {
    setupSuccessfulMocks();
    prismaMock.shift.findMany.mockResolvedValue([]);

    await expect(createSalesReturn(makeInput())).rejects.toThrow(
      'Open a shift to refund cash',
    );
    expect(prismaMock.shift.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status: 'OPEN' }) }));
    expect(mockGetOpenShiftForTill).not.toHaveBeenCalled();
    expect(mockRecordCashDrawerEntryTx).not.toHaveBeenCalled();
  });

  it('does not swallow a cash-refund drawer failure', async () => {
    setupSuccessfulMocks();
    mockRecordCashDrawerEntryTx.mockRejectedValue(new Error('drawer write failed'));

    await expect(createSalesReturn(makeInput())).rejects.toThrow('drawer write failed');
  });

  it('6. inventory restored — upsertInventoryBalance called with qty added back', async () => {
    const inv = makeInvoice({
      lines: [{ productId: 'prod-2', qtyBase: 5, product: { defaultCostBasePence: 2000 } }],
    });
    setupSuccessfulMocks(inv);
    mockFetchInventoryMap.mockResolvedValue(
      new Map([['prod-2', { qtyOnHandBase: 3, avgCostBasePence: 2000 }]])
    );

    await createSalesReturn(makeInput());

    // onHand (3) + returned qty (5) = 8
    expect(mockUpsertInventoryBalance).toHaveBeenCalledWith(
      prismaMock,
      'store-1',
      'prod-2',
      8,
      2000,
      expect.objectContaining({ qtyOnHandBase: 8, knownValuePence: null })
    );
  });
});

describe('createPurchaseReturn cash drawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.purchaseInvoice.findFirst.mockResolvedValue({
      id: 'pinv-1',
      businessId: 'biz-1',
      storeId: 'store-1',
      totalPence: 5000,
      vatPence: 0,
      business: { vatEnabled: false },
      store: {},
      payments: [{ method: 'CASH', amountPence: 5000 }],
      lines: [{ productId: 'prod-1', qtyBase: 1, lineSubtotalPence: 5000, product: { defaultCostBasePence: 1000 } }],
    });
    prismaMock.purchaseReturn.findUnique.mockResolvedValue(null);
    prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof prismaMock) => unknown) =>
      fn(prismaMock),
    );
    prismaMock.purchaseReturn.create.mockResolvedValue({ id: 'pret-1' });
    prismaMock.purchaseInvoice.update.mockResolvedValue({});
    prismaMock.stockMovement.createMany.mockResolvedValue({ count: 1 });
    prismaMock.store.findFirst.mockResolvedValue({ id: 'store-1' });
    prismaMock.user.findFirst.mockResolvedValue({ id: 'user-1' });
    prismaMock.till.findFirst.mockResolvedValue({ id: 'till-1', storeId: 'store-1' });
    prismaMock.shift.findFirst.mockResolvedValue({ id: 'shift-1', tillId: 'till-1' });
    mockGetOpenCashShiftForPayment.mockResolvedValue({ id: 'shift-1', tillId: 'till-1' });
    mockFetchInventoryMap.mockResolvedValue(
      new Map([['prod-1', { qtyOnHandBase: 10, avgCostBasePence: 1000 }]]),
    );
    mockUpsertInventoryBalance.mockResolvedValue(undefined);
    mockPostJournalEntry.mockResolvedValue(undefined);
    mockRecordCashDrawerEntryTx.mockResolvedValue(undefined);
  });

  it.each([0, 1000, 6000, -1, 0.5, Infinity, NaN])(
    'rejects an invalid or partial purchase refund of %s before mutation', async refundAmountPence => {
      await expect(createPurchaseReturn({ businessId: 'biz-1', purchaseInvoiceId: 'pinv-1',
        userId: 'user-1', type: 'RETURN', refundMethod: 'CARD', refundAmountPence }))
        .rejects.toThrow('A full purchase return must refund recorded payments in full.');
      expect(prismaMock.purchaseReturn.create).not.toHaveBeenCalled();
      expect(prismaMock.purchaseInvoice.update).not.toHaveBeenCalled();
      expect(prismaMock.stockMovement.createMany).not.toHaveBeenCalled();
      expect(mockUpsertInventoryBalance).not.toHaveBeenCalled();
      expect(mockPostJournalEntry).not.toHaveBeenCalled();
      expect(mockRecordCashDrawerEntryTx).not.toHaveBeenCalled();
    },
  );

  it('rejects a paid purchase void before mutation and directs the operator to a return', async () => {
    await expect(createPurchaseReturn({ businessId: 'biz-1', purchaseInvoiceId: 'pinv-1',
      userId: 'user-1', type: 'VOID' }))
      .rejects.toThrow('This purchase has payments. Use a purchase return and record the supplier refund instead.');
    expect(prismaMock.purchaseReturn.create).not.toHaveBeenCalled();
    expect(prismaMock.purchaseInvoice.update).not.toHaveBeenCalled();
    expect(mockPostJournalEntry).not.toHaveBeenCalled();
    expect(mockRecordCashDrawerEntryTx).not.toHaveBeenCalled();
  });

  it('reverses captured purchase VAT after VAT is disabled and balances the journal', async () => {
    prismaMock.purchaseInvoice.findFirst.mockResolvedValue({ id: 'pinv-1', businessId: 'biz-1',
      storeId: 'store-1', totalPence: 5500, vatPence: 500, business: { vatEnabled: false }, store: {},
      paymentStatus: 'PAID', payments: [{ method: 'CARD', amountPence: 5500 }],
      lines: [{ productId: 'prod-1', qtyBase: 1, lineSubtotalPence: 5000, product: { defaultCostBasePence: 1000 } }] });
    await createPurchaseReturn({ businessId: 'biz-1', purchaseInvoiceId: 'pinv-1', userId: 'user-1',
      type: 'RETURN', refundMethod: 'CARD', refundAmountPence: 5500 });
    const { lines } = mockPostJournalEntry.mock.calls[0][0];
    expect(lines).toContainEqual({ accountCode: '1300', creditPence: 500 });
    expect(lines.reduce((sum: number, line: { debitPence?: number; creditPence?: number }) =>
      sum + (line.debitPence ?? 0) - (line.creditPence ?? 0), 0)).toBe(0);
  });

  it('uses the locked invoice payment snapshot when a payment arrives before the void', async () => {
    const purchase = await prismaMock.purchaseInvoice.findFirst();
    prismaMock.purchaseInvoice.findFirst
      .mockResolvedValueOnce({ ...purchase, payments: [], paymentStatus: 'UNPAID' })
      .mockResolvedValueOnce({ ...purchase, paymentStatus: 'PAID' });
    await expect(createPurchaseReturn({ businessId: 'biz-1', purchaseInvoiceId: 'pinv-1',
      userId: 'user-1', type: 'VOID' })).rejects.toThrow('This purchase has payments.');
    expect(prismaMock.purchaseReturn.create).not.toHaveBeenCalled();
  });

  it('allows an unpaid purchase void with a balanced AP reversal', async () => {
    const purchase = await prismaMock.purchaseInvoice.findFirst();
    prismaMock.purchaseInvoice.findFirst.mockResolvedValue({ ...purchase, payments: [], paymentStatus: 'UNPAID' });
    await createPurchaseReturn({ businessId: 'biz-1', purchaseInvoiceId: 'pinv-1', userId: 'user-1', type: 'VOID' });
    const { lines } = mockPostJournalEntry.mock.calls[0][0];
    expect(lines).toContainEqual({ accountCode: '2000', debitPence: 5000 });
    expect(lines.reduce((sum: number, line: { debitPence?: number; creditPence?: number }) =>
      sum + (line.debitPence ?? 0) - (line.creditPence ?? 0), 0)).toBe(0);
    expect(mockRecordCashDrawerEntryTx).not.toHaveBeenCalled();
  });

  it('records a cash drawer inflow for a cash purchase return', async () => {
    await createPurchaseReturn({
      businessId: 'biz-1',
      purchaseInvoiceId: 'pinv-1',
      userId: 'user-1',
      refundMethod: 'CASH',
      refundAmountPence: 5000,
      type: 'RETURN',
      tillId: 'till-1',
    });

    expect(mockRecordCashDrawerEntryTx).toHaveBeenCalledWith(
      prismaMock,
      expect.objectContaining({
        entryType: 'CASH_REFUND',
        amountPence: 5000,
        referenceType: 'PURCHASE_RETURN',
        referenceId: 'pret-1',
      }),
    );
  });

  it('fails closed when a cash purchase return has no open shift', async () => {
    mockGetOpenCashShiftForPayment.mockResolvedValue(null);

    await expect(
      createPurchaseReturn({
        businessId: 'biz-1',
        purchaseInvoiceId: 'pinv-1',
        userId: 'user-1',
        refundMethod: 'CASH',
        refundAmountPence: 5000,
        type: 'RETURN',
        tillId: 'till-1',
      }),
    ).rejects.toThrow('Open shift is required before recording a cash purchase refund.');
    expect(mockRecordCashDrawerEntryTx).not.toHaveBeenCalled();
  });

  it('fails closed when a cash purchase return has no tillId', async () => {
    await expect(
      createPurchaseReturn({
        businessId: 'biz-1',
        purchaseInvoiceId: 'pinv-1',
        userId: 'user-1',
        refundMethod: 'CASH',
        refundAmountPence: 5000,
        type: 'RETURN',
      }),
    ).rejects.toThrow('Select an open till before recording a cash purchase refund.');
    expect(mockGetOpenCashShiftForPayment).not.toHaveBeenCalled();
    expect(mockRecordCashDrawerEntryTx).not.toHaveBeenCalled();
  });
});


describe('deferred online-order refunds', () => {
  it('restores the sale against a refund payable without claiming cash left the business', async () => {
    vi.clearAllMocks();
    setupSuccessfulMocks(makeInvoice());
    await createSalesReturn({ ...makeInput(), refundMethod: 'TRANSFER', deferRefund: true });
    const call = mockPostJournalEntry.mock.calls[0][0];
    expect(call.lines).toContainEqual({ accountCode: '2200', creditPence: 5000 });
    expect(call.lines.some((line: {accountCode: string; creditPence?: number}) => ['1000','1010'].includes(line.accountCode) && line.creditPence)).toBe(false);
    expect(mockRecordCashDrawerEntryTx).not.toHaveBeenCalled();
  });
});

it('reverses captured VAT even when VAT was disabled after the sale', async () => {
  vi.clearAllMocks();
  setupSuccessfulMocks(makeInvoice({ totalPence: 5000, subtotalPence: 4500, vatPence: 500, business: { vatEnabled: false } }));
  await createSalesReturn({ ...makeInput(), refundMethod: 'TRANSFER', deferRefund: true });
  expect(mockPostJournalEntry.mock.calls[0][0].lines).toContainEqual({ accountCode: '2100', debitPence: 500 });
});
