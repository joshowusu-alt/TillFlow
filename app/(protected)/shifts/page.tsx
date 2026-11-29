import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { requireBusinessAndOptionalStore } from '@/lib/auth';
import { withStoreQuery } from '@/lib/reliability/selected-store';
import {
  FOREIGN_OPERATIONAL_STORE_MSG,
  resolveOperationalStore,
} from '@/lib/reliability/operational-store';
import SelectOperationalStoreNotice from '@/components/SelectOperationalStoreNotice';
import StoreLinkConflictBanner from '@/components/StoreLinkConflictBanner';
import EffectiveStoreBanner from '@/components/EffectiveStoreBanner';
import { getOpenShiftsForUserInStore, getStoreTillOccupancy } from '@/lib/services/shifts';
import ShiftClient from './ShiftClient';
import { isShiftSalesEligible, summarizeShiftSales } from '@/lib/reports/shift-sales';

function summarizeOpenShift(openShift: {
  id: string;
  tillId: string;
  userId: string;
  openedAt: Date;
  openingCashPence: number;
  expectedCashPence: number;
  till: { name: string };
  user: { name: string };
  cashDrawerEntries: Array<{ entryType: string; amountPence: number }>;
  salesInvoices: Array<{
    totalPence: number;
    payments: Array<{ method: string; amountPence: number }>;
  }>;
}) {
  let cardTotal = 0;
  let transferTotal = 0;
  let momoTotal = 0;
  let salesTotal = 0;

  for (const invoice of openShift.salesInvoices) {
    salesTotal += invoice.totalPence;
    for (const payment of invoice.payments) {
      if (payment.method === 'CARD') cardTotal += payment.amountPence;
      if (payment.method === 'TRANSFER') transferTotal += payment.amountPence;
      if (payment.method === 'MOBILE_MONEY') momoTotal += payment.amountPence;
    }
  }

  const cashByType = openShift.cashDrawerEntries.reduce<Record<string, number>>((acc, entry) => {
    acc[entry.entryType] = (acc[entry.entryType] ?? 0) + entry.amountPence;
    return acc;
  }, {});

  return {
    ...openShift,
    salesCount: openShift.salesInvoices.length,
    salesTotal,
    expectedCash: openShift.expectedCashPence,
    cardTotal,
    transferTotal,
    momoTotal,
    cashByType,
  };
}

export default async function ShiftsPage(
  props: {
    searchParams?: Promise<{ storeId?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const { user, business, store, stores, operational } = await requireBusinessAndOptionalStore();
  const urlResolution = resolveOperationalStore({
    stores,
    cookieStoreId: operational.cookieStoreId ?? store?.id,
    urlStoreId: searchParams?.storeId,
  });
  if (urlResolution.reason === 'foreign-rejected') {
    return (
      <div className="card mx-auto max-w-xl p-6 text-sm text-rose-800">
        {FOREIGN_OPERATIONAL_STORE_MSG}
      </div>
    );
  }
  if (!store) {
    return (
      <SelectOperationalStoreNotice
        stores={stores}
        canSwitch={user.role === 'OWNER' || user.role === 'MANAGER'}
        title="Select a branch to manage shifts"
      />
    );
  }

  const isManagerOrOwner = user.role === 'OWNER' || user.role === 'MANAGER';

  // Run all queries in parallel — tills, every current-user open shift, and recent shifts.
  const [tills, openShifts, recentShifts, storeOccupancy] = await Promise.all([
    prisma.till.findMany({
      where: { storeId: store.id },
      select: { id: true, name: true, active: true }
    }),
    getOpenShiftsForUserInStore(user.id, store.id),
    prisma.shift.findMany({
      where: { till: { storeId: store.id } },
      orderBy: { openedAt: 'desc' },
      take: 10,
      select: {
        id: true,
        openedAt: true,
        closedAt: true,
        status: true,
        openingCashPence: true,
        expectedCashPence: true,
        actualCashPence: true,
        variance: true,
        closureNumber: true,
        shiftNumber: true,
        cardTotalPence: true,
        transferTotalPence: true,
        momoTotalPence: true,
        user: { select: { name: true } },
        till: { select: { name: true } },
        cashVarianceInvestigation: {
          select: { id: true, status: true, transactionNumber: true },
        },
        _count: { select: { salesInvoices: { where: { paymentStatus: { notIn: ['VOID', 'RETURNED'] } } } } }
      }
    }),
    getStoreTillOccupancy(store.id),
  ]);

  const openShiftSummaries = openShifts.map((row) => ({
    ...summarizeOpenShift(row),
    userName: row.user.name,
    shiftNumber: row.shiftNumber,
  }));
  const occupiedTills = storeOccupancy.map((row) => {
    const summary = summarizeOpenShift(row);
    return {
      tillId: row.tillId,
      tillName: row.till.name,
      shiftId: row.id,
      userId: row.userId,
      userName: row.user.name,
      openedAt: row.openedAt.toISOString(),
      openingCashPence: row.openingCashPence,
      salesCount: summary.salesCount,
      salesTotal: summary.salesTotal,
      expectedCash: summary.expectedCash,
      cardTotal: summary.cardTotal,
      transferTotal: summary.transferTotal,
      momoTotal: summary.momoTotal,
      cashByType: summary.cashByType,
      shiftNumber: row.shiftNumber,
    };
  });

  const otherOpenShiftSummaries = isManagerOrOwner
    ? occupiedTills
        .filter((row) => row.userId !== user.id)
        .map((row) => ({
          id: row.shiftId,
          tillId: row.tillId,
          till: { name: row.tillName },
          userName: row.userName,
          openedAt: row.openedAt,
          openingCashPence: row.openingCashPence,
          salesCount: row.salesCount,
          salesTotal: row.salesTotal,
          expectedCash: row.expectedCash,
          cardTotal: row.cardTotal,
          transferTotal: row.transferTotal,
          momoTotal: row.momoTotal,
          cashByType: row.cashByType,
          shiftNumber: row.shiftNumber,
        }))
    : [];

  // Read only the selected branch and the shifts already visible to this user.
  const summaryIds = [...new Set([...openShifts, ...(isManagerOrOwner ? [...recentShifts, ...storeOccupancy] : [])].filter(s => isShiftSalesEligible(s.openedAt)).map(s => s.id))];
  const summaryRows = await prisma.shift.findMany({
    where: { id: { in: summaryIds }, till: { storeId: store.id } },
    select: { id: true, salesInvoices: {
      where: { businessId: business.id, storeId: store.id },
      select: { totalPence: true, paymentStatus: true, payments: { select: { method: true, amountPence: true, status: true, receiptOrigin: true } }, salesReturn: { select: { refundAmountPence: true } } },
    }, cashDrawerEntries: { where: { entryType: 'CASH_DEBTOR_PAYMENT' }, select: { amountPence: true } } },
  });
  const salesBreakdowns = Object.fromEntries(summaryRows.map(row => {
    try {
      return [row.id, summarizeShiftSales(row.salesInvoices, row.cashDrawerEntries.reduce((sum, entry) => sum + entry.amountPence, 0))] as const;
    } catch {
      // An inconsistent historical import must never block the existing cash close.
      return [row.id, { rows: [], totalPence: 0, cashDebtCollectedPence: 0, unavailable: true }] as const;
    }
  }));

  return (
    <div className="mx-auto max-w-4xl space-y-4 sm:space-y-5">
      <div className="flex flex-col gap-1 rounded-[1.5rem] border border-slate-200/80 bg-white/80 px-4 py-4 shadow-card backdrop-blur-xl sm:rounded-[1.75rem] sm:px-5 md:px-6 md:py-5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-black/35">Cash Management</p>
        <h1 className="text-[1.6rem] font-display font-bold leading-tight text-ink sm:text-2xl md:text-[1.85rem]">Shift Reconciliation</h1>
        <p className="text-sm font-medium text-slate-500">Open, monitor, and close till shifts. All cash counts are audited. One open shift per till.</p>
        <div className="mt-2 flex flex-wrap gap-3 text-sm font-medium">
          <Link href={withStoreQuery('/shifts/drawer', store.id)} className="text-accent underline underline-offset-2">
            Cash drawer drill-down
          </Link>
          <Link href={withStoreQuery('/shifts/variance', store.id)} className="text-accent underline underline-offset-2">
            Cash variance investigations
          </Link>
        </div>
        <div className="mt-3 space-y-2">
          <EffectiveStoreBanner
            storeName={store.name}
            actionLabel="Shift open, cash movement, and close will be recorded in this branch."
          />
          {urlResolution.conflict ? (
            <StoreLinkConflictBanner
              activeStoreName={store.name}
              linkStoreName={urlResolution.conflict.urlStoreName}
              linkStoreId={urlResolution.conflict.urlStoreId}
              returnTo="/shifts"
            />
          ) : null}
        </div>
      </div>

      <ShiftClient
        storeId={store.id}
        storeName={store.name}
        tills={tills}
        openShifts={openShiftSummaries}
        occupiedTills={occupiedTills}
        otherOpenShifts={otherOpenShiftSummaries}
        salesBreakdowns={salesBreakdowns}
        recentShifts={recentShifts.map((s) => ({
          id: s.id,
          tillName: s.till.name,
          userName: s.user.name,
          openedAt: s.openedAt.toISOString(),
          closedAt: s.closedAt?.toISOString() ?? null,
          status: s.status,
          salesCount: s._count.salesInvoices,
          openingCashPence: s.openingCashPence,
          expectedCashPence: s.expectedCashPence,
          actualCashPence: s.actualCashPence,
          variance: s.variance,
          closureNumber: s.closureNumber,
          shiftNumber: s.shiftNumber,
          cardTotalPence: s.cardTotalPence,
          transferTotalPence: s.transferTotalPence,
          momoTotalPence: s.momoTotalPence ?? 0,
          investigationId: s.cashVarianceInvestigation?.id ?? null,
          investigationStatus: s.cashVarianceInvestigation?.status ?? null,
        }))}
        currency={business.currency}
        shiftCloseApprovalThresholdPence={business.shiftCloseApprovalThresholdPence ?? 5000}
        userRole={user.role}
        currentUserId={user.id}
      />
    </div>
  );
}
