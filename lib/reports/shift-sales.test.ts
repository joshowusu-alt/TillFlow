import { describe, expect, it } from 'vitest';
import { isShiftSalesEligible, SHIFT_SALES_ACTIVATION, summarizeShiftSales, type ShiftSalesInvoice } from './shift-sales';
import { REPORTING_EXCLUDED_SALE_STATUSES } from './reporting-scope';

const pay = (method: string, amountPence: number, receiptOrigin = 'RECEIVED_AT_SALE', status = 'CONFIRMED') => ({ method, amountPence, receiptOrigin, status });
const sale = (totalPence: number, payments: ShiftSalesInvoice['payments'], paymentStatus = 'PAID', refundAmountPence?: number): ShiftSalesInvoice => ({ totalPence, payments, paymentStatus, salesReturn: refundAmountPence === undefined ? null : { refundAmountPence } });

function reconcile(invoices: ShiftSalesInvoice[], debt = 0) {
  const summary = summarizeShiftSales(invoices, debt);
  // Same invoice inclusion and stored total contract used by salesRevenueWhere.
  const reportTotal = invoices.filter(i => !(REPORTING_EXCLUDED_SALE_STATUSES as readonly string[]).includes(i.paymentStatus)).reduce((sum, i) => sum + i.totalPence, 0);
  expect(summary.totalPence).toBe(reportTotal);
  expect(summary.rows.reduce((sum, row) => sum + row.amountPence, 0)).toBe(reportTotal);
  expect(summary.rows.some(row => row.label === 'Other payments')).toBe(false);
  return summary;
}

describe('new shift sales presentation', () => {
  it('uses a permanent inclusive release boundary', () => {
    const at = Date.parse(SHIFT_SALES_ACTIVATION);
    expect(isShiftSalesEligible(new Date(at - 1))).toBe(false);
    expect(isShiftSalesEligible(new Date(at))).toBe(true);
    expect(isShiftSalesEligible(new Date(at + 1))).toBe(true);
  });
  it('counts split methods once per sale and separates cash debt without inflating sales', () => {
    const result = reconcile([
      sale(1000, [pay('CASH', 200), pay('CASH', 300), pay('CARD', 500)]),
      sale(800, [pay('MOBILE_MONEY', 800, 'RECEIVED_AT_SALE', 'PENDING_MANUAL')]),
      sale(700, [pay('TRANSFER', 200), pay('CASH', 500, 'LATER_CREDIT_COLLECTION')]),
      sale(400, [], 'UNPAID'),
      sale(200, [pay('CARD', 200, 'RECEIVED_AT_SALE', 'FAILED')], 'UNPAID'),
    ], 500);
    expect(result.rows).toEqual([
      { label: 'Cash', amountPence: 500, count: 1 }, { label: 'MoMo', amountPence: 800, count: 1 },
      { label: 'Card', amountPence: 500, count: 1 }, { label: 'Bank transfer', amountPence: 200, count: 1 },
      { label: 'Customer balance', amountPence: 1100, count: 3 },
    ]);
    expect(result.cashDebtCollectedPence).toBe(500);
  });
  it('uses persisted replacement method, added item and partial refund from amended sales', () => {
    const result = reconcile([
      sale(1000, [pay('CARD', 1000)]), // persisted corrected payment method
      sale(1500, [pay('CASH', 1000), pay('CARD', 500, 'UNCLASSIFIED')]),
      sale(700, [pay('CASH', 1000), pay('CASH', -300, 'UNCLASSIFIED')]),
      sale(1000, [pay('CASH', 1000)], 'RETURNED', 1000),
      sale(500, [pay('CARD', 500)], 'VOID', 500),
    ]);
    expect(result.rows).toEqual([{label:'Cash',amountPence:3000,count:3},{label:'Card',amountPence:1500,count:2},{label:'Refunds',amountPence:-1300,count:2}]);
    expect(result.totalPence).toBe(3200);
  });
  it('moves a corrected payment to the replacement method without duplicating revenue', () => {
    const before = reconcile([sale(1000, [pay('CASH', 1000)])]);
    const after = reconcile([sale(1000, [pay('CARD', 1000)])]);
    expect(before.rows).toEqual([{label:'Cash',amountPence:1000,count:1}]);
    expect(after.rows).toEqual([{label:'Card',amountPence:1000,count:1}]);
    expect(after.totalPence).toBe(before.totalPence);
  });
  it('does not relabel a later debt payment as an amendment even when the invoice was amended', () => {
    const result = reconcile([sale(1200, [pay('CASH',500),pay('TRANSFER',500,'LATER_CREDIT_COLLECTION'),pay('CARD',200,'UNCLASSIFIED')])]);
    expect(result.rows).toEqual([{label:'Cash',amountPence:500,count:1},{label:'Card',amountPence:200,count:1},{label:'Customer balance',amountPence:500,count:1}]);
  });
  it('reconciles returned credit even when refund is less than sale value', () => {
    expect(reconcile([sale(1000,[pay('CASH',400)],'RETURNED',400)]).totalPence).toBe(0);
  });
});
