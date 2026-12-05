import { notFound } from 'next/navigation';
import { CONSOLIDATED_LABEL } from '@/lib/entitlements/types';
import DownloadLink from '@/components/DownloadLink';
import ReportsDestinationHead from '@/components/reports/ReportsDestinationHead';
import PlanFeatureBadge from '@/components/PlanFeatureBadge';
import StatCard from '@/components/StatCard';
import ReportFilterCard from '@/components/reports/ReportFilterCard';
import ReportSectionHeader from '@/components/reports/ReportSectionHeader';
import ReportTableCard, { ReportTableEmptyRow } from '@/components/reports/ReportTableCard';
import { prisma } from '@/lib/prisma';
import { ReportReadOnlyBanner } from '@/components/reports/ReportSurfaceDenial';
import { addCalendarDays } from '@/lib/entitlements/range';
import { guardLiveReport, openLiveReport } from '@/lib/entitlements/live-report';
import { formatBusinessLocalDateKey } from '@/lib/notifications/utils';
import AdvancedModeNotice from '@/components/AdvancedModeNotice';
import { getFeatures } from '@/lib/features';
import { formatDateTime, formatMoney } from '@/lib/format';
import { resolveReportDateRange } from '@/lib/reports/date-parsing';
import { defaultTenantLocalRange } from '@/lib/reports/reporting-clock';
import { getBusinessStores, resolveStoreSelection } from '@/lib/services/stores';
import { acknowledgeRiskAlert } from '@/lib/reports/acknowledge-risk-alert';
import SubmitButton from '@/components/SubmitButton';

async function acknowledgeRiskAlertAction(formData: FormData) {
  'use server';
  await acknowledgeRiskAlert(formData, async () => {
    const scope = await guardLiveReport({ surfaceId: 'risk_monitor', action: 'VIEW' });
    return scope.ok && !scope.readOnly && scope.branch.kind === 'stores' ? scope.branch.storeIds : null;
  });
}

function severityClass(severity: string) {
  if (severity === 'HIGH') return 'bg-rose-100 text-rose-700';
  if (severity === 'LOW') return 'bg-emerald-100 text-emerald-700';
  return 'bg-amber-100 text-amber-700';
}

const alertTypeLabels: Record<string, string> = {
  FREQUENT_VOIDS: 'Frequent Voids',
  EXCESSIVE_DISCOUNT: 'Excessive Discount',
  NEGATIVE_MARGIN_SALE: 'Negative Margin Sale',
  LARGE_INVENTORY_ADJUSTMENT: 'Large Inventory Adjustment',
  CASH_VARIANCE_FREQUENCY: 'Cash Variance Frequency',
};

export default async function RiskMonitorPage(
  props: {
    searchParams?: Promise<{ from?: string; to?: string; storeId?: string; status?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const opened = await openLiveReport({
    surfaceId: 'risk_monitor',
    search: searchParams,
    range: ({ timezone, now }) => {
      if (searchParams?.from || searchParams?.to) {
        return { fromLocalDate: searchParams.from ?? '', toLocalDate: searchParams.to ?? '', preset: 'CUSTOM' };
      }
      const today = formatBusinessLocalDateKey(now, timezone);
      return { fromLocalDate: addCalendarDays(today, -6), toLocalDate: today, preset: 'CUSTOM' };
    },
  });
  if (!opened.ok) return opened.denial;
  const { business } = opened;
  if (opened.branch.kind !== 'stores') notFound();
  const features = getFeatures(business.canonicalPlan, business.storeMode as 'SINGLE_STORE' | 'MULTI_STORE' | null);
  const now = new Date();
  const fallback = defaultTenantLocalRange(now, business.timezone, 7);
  const applied = opened.decision.appliedRange;
  const { start: from, end: to, fromInputValue: fromIso, toInputValue: toIso } = resolveReportDateRange(
    applied ? { from: applied.fromLocalDate, to: applied.toLocalDate } : searchParams,
    fallback.startInclusive,
    now,
    fallback.timeZone,
  );
  const { stores } = await getBusinessStores(business.id, opened.branch.selected);
  const storeId = opened.branch.selected;
  const status = searchParams?.status || 'OPEN';

  const alertWhere: any = {
    businessId: business.id,
    occurredAt: { gte: from, lt: to },
  };
  alertWhere.storeId = storeId === 'ALL' ? { in: opened.branch.storeIds } : storeId;
  if (status !== 'ALL') {
    alertWhere.status = status;
  }

  const [alerts, discountedSales] = await Promise.all([
    prisma.riskAlert.findMany({
      where: alertWhere,
      include: {
        store: { select: { name: true } },
        cashierUser: { select: { id: true, name: true } },
        acknowledgedBy: { select: { name: true } },
      },
      orderBy: { occurredAt: 'desc' },
      take: 500,
    }),
    prisma.salesInvoice.findMany({
      where: {
        businessId: business.id,
        createdAt: { gte: from, lt: to },
        ...(storeId !== 'ALL' ? { storeId } : { storeId: { in: opened.branch.storeIds } }),
        paymentStatus: { notIn: ['RETURNED', 'VOID'] },
        OR: [
          { discountPence: { gt: 0 } },
          { discountApprovedByUserId: { not: null } },
        ],
      },
      select: {
        cashierUserId: true,
        discountPence: true,
        discountApprovedByUserId: true,
      },
    }),
  ]);

  const acknowledgements = await prisma.auditLog.findMany({
    where: { businessId: business.id, action: 'RISK_ALERT_ACKNOWLEDGE',
      entityId: { in: alerts.filter(alert => alert.status === 'ACKNOWLEDGED').map(alert => alert.id) } },
    select: { entityId: true, reason: true },
    orderBy: { createdAt: 'desc' },
  });
  const acknowledgementReasons = new Map(acknowledgements.map(entry => [entry.entityId, entry.reason]));
  const renderAcknowledgement = (alert: typeof alerts[number]) => alert.status === 'OPEN' && !opened.readOnly ? (
    <details className="mt-2">
      <summary className="cursor-pointer min-h-11 py-3 font-semibold text-primary">Acknowledge</summary>
      <form action={acknowledgeRiskAlertAction} className="space-y-2">
        <input type="hidden" name="alertId" value={alert.id} />
        <label className="label">Reason
          <input className="input min-h-11 text-base" name="reason" required maxLength={240} />
        </label>
        <SubmitButton className="btn-primary min-h-11 w-full" loadingText="Acknowledging…">Confirm acknowledgement</SubmitButton>
      </form>
    </details>
  ) : alert.status === 'ACKNOWLEDGED' ? (
    <p className="mt-2 text-xs text-muted">
      Acknowledged by {alert.acknowledgedBy?.name ?? 'Unknown'}
      {alert.acknowledgedAt ? ` · ${formatDateTime(alert.acknowledgedAt)}` : ''}
      {acknowledgementReasons.get(alert.id) ? ` · ${acknowledgementReasons.get(alert.id)}` : ''}
    </p>
  ) : null;

  const byCashier = new Map<
    string,
    {
      name: string;
      alertCount: number;
      highAlertCount: number;
      discountTotalPence: number;
      overrideCount: number;
    }
  >();

  for (const alert of alerts) {
    const key = alert.cashierUserId ?? 'unknown';
    const entry = byCashier.get(key) ?? {
      name: alert.cashierUser?.name ?? 'Unknown',
      alertCount: 0,
      highAlertCount: 0,
      discountTotalPence: 0,
      overrideCount: 0,
    };
    entry.alertCount += 1;
    if (alert.severity === 'HIGH') entry.highAlertCount += 1;
    byCashier.set(key, entry);
  }

  for (const sale of discountedSales) {
    const key = sale.cashierUserId;
    const entry = byCashier.get(key) ?? {
      name: 'Unknown',
      alertCount: 0,
      highAlertCount: 0,
      discountTotalPence: 0,
      overrideCount: 0,
    };
    entry.discountTotalPence += sale.discountPence;
    if (sale.discountApprovedByUserId) {
      entry.overrideCount += 1;
    }
    byCashier.set(key, entry);
  }

  const cashierRows = Array.from(byCashier.entries())
    .map(([cashierUserId, stats]) => ({ cashierUserId, ...stats }))
    .sort((a, b) => {
      if (b.alertCount !== a.alertCount) return b.alertCount - a.alertCount;
      return b.overrideCount - a.overrideCount;
    })
    .slice(0, 20);

  const typeCounts = alerts.reduce<Record<string, number>>((acc, alert) => {
    acc[alert.alertType] = (acc[alert.alertType] ?? 0) + 1;
    return acc;
  }, {});

  const highCount = alerts.filter((alert) => alert.severity === 'HIGH').length;
  const openCount = alerts.filter((alert) => alert.status === 'OPEN').length;
  const totalOverrides = discountedSales.filter((sale) => !!sale.discountApprovedByUserId).length;

  return (
    <div className="space-y-6">
      <ReportsDestinationHead
        title="Risk Monitor"
        periodLabel="Anti-fraud alerts and cashier trends."
        actions={
          <>
            <PlanFeatureBadge plan="GROWTH" />
            <DownloadLink
              href={`/exports/risk-summary?from=${fromIso}&to=${toIso}&storeId=${storeId}&status=${status}`}
              fallbackFilename="risk-summary.csv"
              className="btn-secondary w-full justify-center text-sm sm:w-auto sm:text-xs"
            >
              Export Summary CSV
            </DownloadLink>
          </>
        }
      />

      <ReportFilterCard columnsClassName="sm:grid-cols-5" submitLabel="Apply" submitTone="primary">
        <div>
          <label className="label">From</label>
          <input className="input" type="date" name="from" defaultValue={fromIso} />
        </div>
        <div>
          <label className="label">To</label>
          <input className="input" type="date" name="to" defaultValue={toIso} />
        </div>
        <div>
          <label className="label">Report branch filter</label>
          <select className="input" name="storeId" defaultValue={storeId}>
            {opened.branch.offerAll ? <option value="ALL">{CONSOLIDATED_LABEL}</option> : null}
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Status</label>
          <select className="input" name="status" defaultValue={status}>
            <option value="OPEN">Open only</option>
            <option value="ACKNOWLEDGED">Acknowledged</option>
            <option value="ALL">All statuses</option>
          </select>
        </div>
      </ReportFilterCard>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Alerts in Range" value={String(alerts.length)} />
        <StatCard label="Open Alerts" value={String(openCount)} />
        <StatCard label="High Severity" value={String(highCount)} tone="danger" />
        <StatCard label="Discount Overrides" value={String(totalOverrides)} />
      </div>

      <div className="card p-3.5 sm:p-4">
        <ReportSectionHeader title="Alert Types" />
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(typeCounts).map(([type, count]) => (
            <div key={type} className="rounded-xl border border-black/10 bg-white px-3 py-2 text-sm">
              <div className="text-black/60">{alertTypeLabels[type] ?? type}</div>
              <div className="text-lg font-semibold">{count}</div>
            </div>
          ))}
          {Object.keys(typeCounts).length === 0 ? (
            <div className="rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-black/50">
              No alerts in this date range.
            </div>
          ) : null}
        </div>
      </div>

      <ReportTableCard title="Cashier Trends" tableClassName="table mt-3 w-full min-w-[44rem] border-separate border-spacing-y-2">
        <thead>
          <tr>
            <th>Cashier</th>
            <th>Alerts</th>
            <th>High Alerts</th>
            <th>Discount Total</th>
            <th>Overrides</th>
          </tr>
        </thead>
        <tbody>
          {cashierRows.map((row) => (
            <tr key={row.cashierUserId} className="rounded-xl bg-white">
              <td className="px-3 py-3 text-sm">{row.name}</td>
              <td className="px-3 py-3 text-sm font-semibold">{row.alertCount}</td>
              <td className="px-3 py-3 text-sm font-semibold text-rose">{row.highAlertCount}</td>
              <td className="px-3 py-3 text-sm">{formatMoney(row.discountTotalPence, business.currency)}</td>
              <td className="px-3 py-3 text-sm">{row.overrideCount}</td>
            </tr>
          ))}
          {cashierRows.length === 0 ? (
            <ReportTableEmptyRow colSpan={5} message="No cashier trend data found." />
          ) : null}
        </tbody>
      </ReportTableCard>

      <section className="space-y-3 md:hidden" aria-label="Recent alerts">
        <h2 className="font-semibold">Recent Alerts</h2>
        {alerts.map(alert => (
          <article key={alert.id} className="card space-y-2 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">{alertTypeLabels[alert.alertType] ?? alert.alertType}</h3>
              <span className={`rounded-full px-2 py-1 text-xs font-semibold ${severityClass(alert.severity)}`}>{alert.severity}</span>
            </div>
            <p className="text-xs text-muted">{formatDateTime(alert.occurredAt)} · {alert.store?.name ?? 'Business'} · {alert.cashierUser?.name ?? 'Unknown'}</p>
            <p className="text-sm">{alert.summary}</p>
            <p className="text-xs font-semibold">{alert.status}</p>
            {renderAcknowledgement(alert)}
          </article>
        ))}
        {!alerts.length && <p className="text-sm text-muted">No alerts found.</p>}
      </section>
      <div className="hidden md:block">
      <ReportTableCard title="Recent Alerts" tableClassName="table mt-3 w-full min-w-[64rem] border-separate border-spacing-y-2">
        <thead>
          <tr>
            <th>Time</th>
            <th>Type</th>
            <th>Severity</th>
            <th>Cashier</th>
            <th>Branch</th>
            <th>Status</th>
            <th>Summary</th>
          </tr>
        </thead>
        <tbody>
          {alerts.map((alert) => (
            <tr key={alert.id} className="rounded-xl bg-white">
              <td className="px-3 py-3 text-xs">{formatDateTime(alert.occurredAt)}</td>
              <td className="px-3 py-3 text-sm">{alertTypeLabels[alert.alertType] ?? alert.alertType}</td>
              <td className="px-3 py-3 text-sm">
                <span className={`rounded-full px-2 py-1 text-xs font-semibold ${severityClass(alert.severity)}`}>
                  {alert.severity}
                </span>
              </td>
              <td className="px-3 py-3 text-sm">{alert.cashierUser?.name ?? 'Unknown'}</td>
              <td className="px-3 py-3 text-sm">{alert.store?.name ?? 'N/A'}</td>
              <td className="px-3 py-3 text-xs">{alert.status}</td>
              <td className="px-3 py-3 text-sm">{alert.summary}{renderAcknowledgement(alert)}</td>
            </tr>
          ))}
          {alerts.length === 0 ? (
            <ReportTableEmptyRow colSpan={7} message="No alerts found." />
          ) : null}
        </tbody>
      </ReportTableCard>
      </div>
    </div>
  );
}
