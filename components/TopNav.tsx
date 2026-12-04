'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { refreshCurrentView } from '@/app/actions/refresh';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import { useMobileSyncStatus } from '@/hooks/useMobileSyncStatus';
import { getFeatures, hasPlanAccess, type BusinessPlan, type StoreMode } from '@/lib/features';
import { formatMoney } from '@/lib/format';
import { getFeatureLockLabel, NAV_GROUPS, type FeatureKey } from '@/lib/navigation-config';
import { collectMobileNavGates, getAllMobileNavGateItems } from '@/lib/navigation/mobile-menu-config';
import { getNavTodaySales } from '@/app/actions/nav-kpis';
import type { MerchantBrandProfile } from '@/lib/merchant-branding';
import InstallButton from './InstallButton';
import { Logo } from './Logo';
import MerchantBrandBadge from './MerchantBrandBadge';
import NavTrustPanel from './NavTrustPanel';
import NavMobileMenu from './NavMobileMenu';
import NavIcon from './navigation/NavIcon';
import { OPEN_MOBILE_NAV_EVENT, CLOSE_MOBILE_NAV_EVENT, MOBILE_NAV_STATE_EVENT } from './BottomTabBar';
import { NAV_KPI_REFRESH_EVENT, type NavKpiRefreshDetail } from '@/lib/navigation/nav-kpi-events';
import { mobileReportingScopeLabel } from '@/lib/navigation/mobile-scope-label';
import { SHELL_COMPACT_LANDSCAPE_MQ, SHELL_LG_PX } from '@/lib/navigation/shell-layout';
import { withOperationalStoreQuery } from '@/lib/reliability/operational-store';
import OperationalStoreSwitcher, { type OperationalStoreOption } from './OperationalStoreSwitcher';

function isReportNavHref(href: string) {
  return (
    href.startsWith('/reports') ||
    href === '/payments/supplier-aging' ||
    href === '/settings/analytics' ||
    href === '/settings/online-store/analytics'
  );
}

export type TopNavUser = {
  name: string;
  role: 'CASHIER' | 'MANAGER' | 'OWNER';
};

export default function TopNav({
  user,
  plan,
  storeMode,
  storeName,
  storeId,
  stores = [],
  businessName,
  merchantBranding,
  momoEnabled,
  addonOnlineStorefront = false,
  todaySales,
  onlineOrdersCount = 0,
  allowedReportHrefs,
}: {
  user: TopNavUser;
  plan?: BusinessPlan;
  storeMode?: StoreMode;
  storeName?: string;
  storeId?: string | null;
  stores?: OperationalStoreOption[];
  businessName?: string;
  merchantBranding?: MerchantBrandProfile;
  momoEnabled?: boolean;
  addonOnlineStorefront?: boolean;
  todaySales?: { totalPence: number; txCount: number; currency: string };
  onlineOrdersCount?: number;
  allowedReportHrefs?: string[];
}){
  const allowedReports = useMemo(
    () => (allowedReportHrefs ? new Set(allowedReportHrefs) : null),
    [allowedReportHrefs],
  );
  const canSwitchStore = (user.role === 'OWNER' || user.role === 'MANAGER') && stores.length > 1;
  const operationalHref = (href: string) => withOperationalStoreQuery(href, storeId);
  const pathname = usePathname() ?? '';
  // '/onboarding' is Home once setup is complete (and the Setup Guide entry point
  // beforehand). Either way it should read as "Home" here, not "Admin".
  const isHomeRoute = pathname === '/home' || pathname === '/onboarding';
  const features = getFeatures(plan ?? 'STARTER', storeMode ?? 'SINGLE_STORE', { onlineStorefront: addonOnlineStorefront });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [pendingMobileHref, setPendingMobileHref] = useState<string | null>(null);
  const [liveTodaySales, setLiveTodaySales] = useState(todaySales);
  const [liveOnlineOrdersCount, setLiveOnlineOrdersCount] = useState(onlineOrdersCount);
  const [suppressDesktopNav, setSuppressDesktopNav] = useState(false);
  const lastSalesRefreshAtRef = useRef(todaySales ? Date.now() : 0);
  const isOnline = useNetworkStatus();
  const mobileSyncStatus = useMobileSyncStatus();
  const router = useRouter();
  const [isRefreshing, startRefreshTransition] = useTransition();

  const handleRefresh = () => {
    if (isRefreshing || !isOnline) return;
    startRefreshTransition(async () => {
      await refreshCurrentView(pathname).catch(() => null);
      router.refresh();
    });
  };
  const handleMobileNavigateStart = (href: string) => {
    const currentRoute =
      pathname === href || (href !== '/' && pathname.startsWith(`${href}/`));
    setPendingMobileHref(currentRoute ? null : href);
  };
  const navRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const isPosRoute = pathname === '/pos' || pathname.startsWith('/pos/');
  const planGatedLinks = useMemo(() => {
    const desktopGates = NAV_GROUPS.flatMap((group) =>
      group.items
        .filter((item): item is typeof item & { minimumPlan: BusinessPlan } => Boolean(item.minimumPlan))
        .map((item) => [item.href, item.minimumPlan] as const),
    );
    const mobileGates = collectMobileNavGates(getAllMobileNavGateItems()).planGated;
    return new Map([...desktopGates, ...mobileGates.entries()]);
  }, []);

  const featureGatedLinks = useMemo(() => {
    const desktopGates = NAV_GROUPS.flatMap((group) =>
      group.items
        .filter((item): item is typeof item & { requiresFeature: FeatureKey } => Boolean(item.requiresFeature))
        .map((item) => [item.href, item.requiresFeature] as const),
    );
    const mobileGates = collectMobileNavGates(getAllMobileNavGateItems()).featureGated;
    return new Map([...desktopGates, ...mobileGates.entries()]);
  }, []);

  const visibleGroups = useMemo(() => {
    const itemIsVisible = (item: (typeof NAV_GROUPS)[number]['items'][number]) =>
      item.roles.includes(user.role) &&
      (features.multiStore || item.href !== '/transfers') &&
      (momoEnabled !== false || item.href !== '/payments/reconciliation') &&
      (!allowedReports || !isReportNavHref(item.href) || allowedReports.has(item.href));

    return NAV_GROUPS
      .map((group) => {
        const items = group.items.filter(itemIsVisible);
        const sections = group.sections
          ?.map((section) => ({ ...section, items: section.items.filter(itemIsVisible) }))
          .filter((section) => section.items.length > 0);
        return { ...group, items, sections };
      })
      .filter((group) => group.items.length > 0);
  }, [user.role, features.multiStore, momoEnabled, allowedReports]);

  const onReports = pathname === '/reports' || pathname.startsWith('/reports/');
  const showMobileSalesPulse = Boolean(liveTodaySales) && !isHomeRoute && !onReports;
  const mobileSales = showMobileSalesPulse ? liveTodaySales : undefined;
  // Home KPIs are always business-wide. Never show the operational store name
  // as if it filtered Home ("Main Branch" beside "Today · All branches").
  const mobileScopeLabel = mobileReportingScopeLabel({
    pathname,
    storeName,
    showingBusinessWideSalesPulse: Boolean(mobileSales),
  });

  useEffect(() => {
    setLiveTodaySales(todaySales);
  }, [todaySales]);

  useEffect(() => {
    setLiveOnlineOrdersCount(onlineOrdersCount);
  }, [onlineOrdersCount]);

  useEffect(() => {
    let cancelled = false;
    const refreshNavKpis = async (force = false) => {
      const now = Date.now();
      if (!force && now - lastSalesRefreshAtRef.current < 8_000) return;
      lastSalesRefreshAtRef.current = now;
      try {
        const fresh = await getNavTodaySales();
        if (!cancelled) {
          setLiveTodaySales({
            totalPence: fresh.totalPence,
            txCount: fresh.txCount,
            currency: fresh.currency,
          });
          setLiveOnlineOrdersCount(fresh.onlineOrdersCount);
        }
      } catch {
        // Keep the existing badge values if the deferred refresh cannot complete.
      }
    };

    // Do not fetch on first paint. Layout does not pass todaySales; a mount
    // refetch races Home/POS useful-shell. Refresh on More, focus, or a sale.
    if (mobileOpen) {
      void refreshNavKpis(true);
    }

    const handleFocus = () => void refreshNavKpis(false);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void refreshNavKpis(false);
    };
    const handlePosSaleComplete = (event: Event) => {
      const detail = (event as CustomEvent<NavKpiRefreshDetail>).detail;
      void refreshNavKpis(detail?.force ?? true);
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener(NAV_KPI_REFRESH_EVENT, handlePosSaleComplete);

    return () => {
      cancelled = true;
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener(NAV_KPI_REFRESH_EVENT, handlePosSaleComplete);
    };
  }, [mobileOpen, todaySales]);

  useEffect(() => {
    setOpenGroup(null);
    setMobileOpen(false);
    setPendingMobileHref(null);
  }, [pathname]);

  useEffect(() => {
    if (!pendingMobileHref) return;

    const targetReached =
      pathname === pendingMobileHref ||
      (pendingMobileHref !== '/' && pathname.startsWith(`${pendingMobileHref}/`));

    if (targetReached) {
      const settleTimer = window.setTimeout(() => setPendingMobileHref(null), 250);
      return () => window.clearTimeout(settleTimer);
    }

    const failsafeTimer = window.setTimeout(() => setPendingMobileHref(null), 12_000);
    return () => window.clearTimeout(failsafeTimer);
  }, [pathname, pendingMobileHref]);

  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      if (!navRef.current) return;
      if (!navRef.current.contains(event.target as Node)) {
        setOpenGroup(null);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  // BottomTabBar's "More" tab opens the mobile drawer via this custom
  // event. Siblings in the layout tree can't share React state directly,
  // and a context would force the server-component layout to wrap.
  useEffect(() => {
    const handleOpen = () => setMobileOpen(true);
    const handleClose = () => setMobileOpen(false);
    window.addEventListener(OPEN_MOBILE_NAV_EVENT, handleOpen);
    window.addEventListener(CLOSE_MOBILE_NAV_EVENT, handleClose);
    return () => {
      window.removeEventListener(OPEN_MOBILE_NAV_EVENT, handleOpen);
      window.removeEventListener(CLOSE_MOBILE_NAV_EVENT, handleClose);
    };
  }, []);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent(MOBILE_NAV_STATE_EVENT, { detail: { open: mobileOpen } }));
    const main = document.getElementById('main-content');
    const bottom = document.querySelector('.mobile-bottom-tab-bar');
    const phone = window.matchMedia('(max-width: 767px)');
    // The phone drawer is docked above the tab bar. The bar must remain
    // interactive; inert would let a touch hit the layer behind it.
    const syncBottom = () => {
      bottom?.toggleAttribute('inert', mobileOpen && !phone.matches);
    };
    if (mobileOpen) {
      main?.setAttribute('inert', '');
    } else {
      main?.removeAttribute('inert');
    }
    syncBottom();
    phone.addEventListener('change', syncBottom);
    return () => {
      phone.removeEventListener('change', syncBottom);
      main?.removeAttribute('inert');
      bottom?.removeAttribute('inert');
    };
  }, [mobileOpen]);

  // Keep sticky/scroll offsets aligned with the real header height so POS
  // content never starts underneath an opaque sticky banner.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;

    const publishOffset = () => {
      const height = Math.ceil(header.offsetHeight || header.getBoundingClientRect().height);
      if (height <= 0) return;
      document.documentElement.style.setProperty('--app-header-offset', `${height}px`);
      document.documentElement.style.setProperty('--app-header-height-mobile', `${height}px`);
    };

    publishOffset();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(publishOffset) : null;
    observer?.observe(header);
    window.addEventListener('orientationchange', publishOffset);
    const resetInvalidScroll = () => {
      publishOffset();
      if (typeof window === 'undefined') return;
      const compactLandscape = window.matchMedia(SHELL_COMPACT_LANDSCAPE_MQ).matches;
      if (compactLandscape) {
        window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      }
    };
    window.addEventListener('orientationchange', resetInvalidScroll);
    return () => {
      observer?.disconnect();
      window.removeEventListener('orientationchange', publishOffset);
      window.removeEventListener('orientationchange', resetInvalidScroll);
    };
  }, [pathname, mobileOpen, pendingMobileHref, liveTodaySales, isOnline]);

  // Desktop nav stays in the tree for SSR, but must not remain an accessible
  // landmark on phone/tablet. `inert` removes it from the a11y tree without a
  // second mounted menu identity.
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const mq = window.matchMedia(`(min-width: ${SHELL_LG_PX}px)`);
    const sync = () => {
      if (mq.matches) {
        nav.removeAttribute('inert');
      } else {
        nav.setAttribute('inert', '');
      }
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${SHELL_LG_PX}px)`);
    const sync = () => setSuppressDesktopNav(!mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  return (
    <>
      <header
        ref={headerRef}
        className={`app-shell-header w-full min-w-0 max-w-full overflow-x-clip border-b border-slate-200 bg-white shadow-nav${isPosRoute ? ' app-shell-header-pos' : ''}`}
        role="banner"
        data-pos-compact-header={isPosRoute ? 'true' : undefined}
      >
        <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white">
          Skip to content
        </a>
      <div className="flex w-full min-w-0 max-w-full items-center justify-between gap-2 px-3 py-2.5 sm:gap-3 sm:px-6 lg:px-7 lg:py-2 app-shell-header-row">
          <a
            href="/pos"
            aria-label="TillFlow — go to POS"
            className="inline-flex h-11 min-h-11 min-w-11 shrink-0 items-center"
          >
            <Logo
              variant="lockup"
              size={28}
              seasonal
              ariaHidden
            />
          </a>

          <nav
            ref={navRef}
            aria-label="Main navigation"
            onClickCapture={(event) => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              const href = (event.target as Element).closest('a[href]')?.getAttribute('href');
              if (href?.startsWith('/') && !href.startsWith('//')) handleMobileNavigateStart(href.split('?')[0]);
            }}
            className="hidden min-w-0 flex-1 items-center justify-center gap-1 lg:flex"
            data-desktop-nav={suppressDesktopNav ? 'deferred' : 'hydrated'}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setOpenGroup(null);
              }
            }}
          >
            {!suppressDesktopNav ? (
              <>
            {user.role === 'OWNER' ? (
              <Link
                href="/home"
                aria-current={isHomeRoute ? 'page' : undefined}
                className={isHomeRoute ? 'shell-nav-trigger shell-nav-trigger-active' : 'shell-nav-trigger'}
              >
                Home
              </Link>
            ) : null}
            {visibleGroups.map((group) => {
              if (group.id === 'reports') {
                const reportsActive = pathname === '/reports' || pathname.startsWith('/reports/');
                return (
                  <Link
                    key={group.id}
                    href={operationalHref('/reports')}
                    aria-current={reportsActive ? 'page' : undefined}
                    className={reportsActive ? 'shell-nav-trigger shell-nav-trigger-active' : 'shell-nav-trigger'}
                  >
                    Reports
                  </Link>
                );
              }
              // '/onboarding' also lives under Admin > Setup Guide for discoverability,
              // but it renders as Home once setup is complete — the dedicated Home link
              // above owns the active state for it so Admin does not also light up.
              const isActive = group.items.some(
                (item) =>
                  item.href !== '/onboarding' &&
                  (pathname === item.href || pathname.startsWith(item.href + '/'))
              );
              const groupHasOnlineOrders = group.items.some((i) => i.href === '/online-orders');
              const showGroupBadge = groupHasOnlineOrders && liveOnlineOrdersCount > 0;
              const sections = group.sections?.length ? group.sections : [{ id: group.id, label: '', items: group.items }];
              const isReportsMenu = group.id === 'reports' && sections.length > 1;
              const reportLeftSections = sections.filter((section) => ['main', 'sales-stock', 'finance'].includes(section.id));
              const reportRightSections = sections.filter((section) => ['control', 'advanced'].includes(section.id));
              const sectionColumns = isReportsMenu
                ? [reportLeftSections, reportRightSections].filter((column) => column.length > 0)
                : [sections];

              const renderNavItem = (item: (typeof sections)[number]['items'][number]) => {
                const active = pathname === item.href || (item.href !== '/reports' && pathname.startsWith(item.href + '/'));
                const reportAllowed = allowedReports?.has(item.href) === true;
                const requiredFeature = reportAllowed ? undefined : featureGatedLinks.get(item.href);
                const featureLocked = requiredFeature ? !features[requiredFeature] : false;
                const minimumPlan = reportAllowed ? undefined : planGatedLinks.get(item.href);
                const planLocked = !requiredFeature && minimumPlan ? !hasPlanAccess(features.plan, minimumPlan) : false;
                const lockLabel =
                  featureLocked && requiredFeature
                    ? getFeatureLockLabel(requiredFeature, features.plan)
                    : planLocked
                      ? minimumPlan
                      : null;
                const itemCount = item.href === '/online-orders' ? liveOnlineOrdersCount : 0;
                const metaBadge = lockLabel ? (
                  <span className="ml-3 shrink-0 rounded-full bg-black/10 px-2 py-0.5 text-[10px] uppercase tracking-[0.2em] text-black/50">
                    {lockLabel}
                  </span>
                ) : itemCount > 0 ? (
                  <span className="ml-3 inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold leading-none text-white">
                    {itemCount > 99 ? '99+' : itemCount}
                  </span>
                ) : null;

                if (isReportsMenu) {
                  return (
                    <Link
                      key={item.href}
                      href={operationalHref(item.href)}
                      className={
                        active
                          ? 'shell-nav-link shell-nav-link-active min-h-10 gap-2'
                          : 'shell-nav-link min-h-10 gap-2'
                      }
                      onClick={() => setOpenGroup(null)}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <NavIcon
                          iconKey={item.iconKey}
                          className={active ? 'h-4 w-4 shrink-0 text-blue-700' : 'h-4 w-4 shrink-0 text-slate-400'}
                        />
                        <span className="min-w-0 truncate">{item.label}</span>
                      </span>
                      {metaBadge}
                    </Link>
                  );
                }

                return (
                  <Link
                    key={item.href}
                    href={operationalHref(item.href)}
                    className={
                      active
                        ? 'shell-nav-card-link shell-nav-card-link-active group min-h-[3.875rem]'
                        : 'shell-nav-card-link group min-h-[3.875rem]'
                    }
                    onClick={() => setOpenGroup(null)}
                  >
                    <span className="flex min-w-0 items-start gap-3">
                      <span
                        className={
                          active
                            ? 'shell-nav-icon-badge shell-nav-icon-badge-active mt-0.5'
                            : 'shell-nav-icon-badge mt-0.5'
                        }
                      >
                        <NavIcon iconKey={item.iconKey} className="h-[18px] w-[18px]" />
                      </span>
                      <span className="min-w-0">
                        <span className="shell-nav-card-title block truncate text-sm font-semibold text-slate-800 group-hover:text-slate-950">
                          {item.label}
                        </span>
                        {item.description ? (
                          <span className="shell-nav-card-description mt-0.5 block truncate text-xs leading-5 text-slate-500">
                            {item.description}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    {metaBadge}
                  </Link>
                );
              };

              const renderSection = (section: (typeof sections)[number], sectionIndex: number) => (
                <div
                  key={section.id}
                  className={sectionIndex > 0 ? 'mt-2 border-t border-slate-100 pt-2' : undefined}
                >
                  {section.label ? (
                    <div className="px-3 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-black/40">
                      {section.label}
                    </div>
                  ) : null}
                  <div className="space-y-0.5">
                    {section.items.map(renderNavItem)}
                  </div>
                </div>
              );

              return (
                <div key={group.id} className="relative">
                  <button
                    type="button"
                    onClick={() => setOpenGroup((prev) => (prev === group.id ? null : group.id))}
                    aria-expanded={openGroup === group.id}
                    aria-haspopup="true"
                    className={isActive ? 'shell-nav-trigger shell-nav-trigger-active' : 'shell-nav-trigger'}
                  >
                    {group.label}
                    {showGroupBadge ? (
                      <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold leading-none text-white">
                        {liveOnlineOrdersCount > 99 ? '99+' : liveOnlineOrdersCount}
                      </span>
                    ) : null}
                  </button>
                  {openGroup === group.id ? (
                    <div
                      className={
                        isReportsMenu
                          ? 'absolute left-1/2 top-full z-50 mt-2.5 w-[min(38rem,calc(100vw_-_2rem))] -translate-x-1/2'
                          : 'absolute left-1/2 top-full z-50 mt-2.5 w-[min(23rem,calc(100vw_-_2rem))] -translate-x-1/2'
                      }
                      onMouseLeave={() => setOpenGroup(null)}
                    >
                      <div
                        className={
                          isReportsMenu
                            ? 'shell-dropdown-panel dropdown-motion max-h-[calc(100vh_-_var(--app-header-offset-desktop)_-_1.25rem)] overflow-y-auto overscroll-contain p-3 [scrollbar-gutter:stable]'
                            : 'shell-dropdown-panel shell-dropdown-panel-small dropdown-motion max-h-[calc(100vh_-_var(--app-header-offset-desktop)_-_1.25rem)] p-2'
                        }
                      >
                        <div className="px-3 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-muted">
                          {group.label}
                        </div>
                        {isReportsMenu ? (
                          <div className="grid grid-cols-2 gap-x-2 gap-y-1">
                            {sectionColumns.map((column, columnIndex) => (
                              <div key={columnIndex} className="min-w-0">
                                {column.map((section, sectionIndex) => renderSection(section, sectionIndex))}
                              </div>
                            ))}
                          </div>
                        ) : (
                          sections.map(renderSection)
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
              </>
            ) : null}
          </nav>

          <div className="flex min-w-0 max-w-full items-center justify-end gap-2 overflow-hidden sm:gap-3 lg:overflow-visible">
            {isOnline ? (
              <button
                type="button"
                onClick={handleRefresh}
                disabled={isRefreshing}
                title="Refresh data"
                className="hidden 2xl:inline-flex status-badge-online cursor-pointer transition-opacity hover:opacity-75 active:opacity-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <svg
                  aria-hidden="true"
                  className={`-ml-0.5 h-3 w-3 ${isRefreshing ? 'animate-spin' : ''}`}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 12a9 9 0 0 1-15.3 6.4" />
                  <path d="M3 12a9 9 0 0 1 15.3-6.4" />
                  <path d="M18 2v4h-4" />
                  <path d="M6 22v-4h4" />
                </svg>
                {isRefreshing ? 'Refreshing…' : 'Sync ready'}
              </button>
            ) : (
              <span className="hidden 2xl:inline-flex status-badge-offline">
                Offline mode
              </span>
            )}
            <span className="hidden items-center gap-2 xl:inline-flex">
              {merchantBranding ? (
                <MerchantBrandBadge
                  branding={merchantBranding}
                  surface="admin-shell"
                  className="!h-6 !w-6 !rounded-md"
                />
              ) : null}
              {onReports ? <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">Till</span> : null}
              <Suspense fallback={<span className="text-xs font-semibold text-ink">{storeName || 'Select branch'}</span>}>
                <OperationalStoreSwitcher
                  stores={stores}
                  selectedStoreId={storeId}
                  selectedStoreName={storeName}
                  canSwitch={canSwitchStore}
                  controlLabel={onReports ? 'Working location' : undefined}
                />
              </Suspense>
            </span>
            <InstallButton />
            <NavTrustPanel user={user} storeName={storeName} isOnline={isOnline} todaySales={liveTodaySales} />
            <div className="hidden min-w-0 items-center gap-1 max-sm:flex">
              <Suspense fallback={<span className="truncate text-xs">{storeName || 'Select branch'}</span>}>
                <OperationalStoreSwitcher stores={stores} selectedStoreId={storeId} selectedStoreName={storeName} canSwitch={canSwitchStore} controlLabel={isPosRoute ? 'Recording in branch' : 'Operating branch'} />
              </Suspense>
              <span data-phone-sync-status className={mobileSyncStatus.className}>{mobileSyncStatus.label}</span>
            </div>
            <button
              type="button"
              className={`app-shell-menu-button h-11 w-11 items-center justify-center rounded-xl border border-slate-200/80 bg-white shadow-sm transition hover:bg-slate-50 active:bg-slate-100 ${
                isPosRoute ? 'hidden md:flex lg:hidden' : 'hidden'
              }`}
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-expanded={mobileOpen}
              aria-haspopup="dialog"
              aria-controls={mobileOpen ? 'shell-more-drawer' : undefined}
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              data-shell-menu-button="true"
            >
              {mobileOpen ? (
                <svg className="h-5 w-5 text-ink" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              ) : (
                <svg className="h-5 w-5 text-ink" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              )}
            </button>
          </div>
        </div>

        <div
          className={`app-shell-status-strip max-w-full overflow-x-clip border-t border-slate-200/60 bg-white px-3 lg:hidden sm:px-6 ${
            isPosRoute ? 'py-1.5' : 'py-2'
          }`}
        >
          <div className="app-shell-status-chips">
            {onReports ? <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wide text-muted">Till</span> : null}
            <Suspense fallback={<span className="min-w-0 max-w-full truncate text-xs font-semibold text-ink">{storeName || 'Select branch'}</span>}>
              <OperationalStoreSwitcher
                stores={stores}
                selectedStoreId={storeId}
                selectedStoreName={storeName}
                canSwitch={canSwitchStore}
                controlLabel={onReports ? 'Working location' : undefined}
              />
            </Suspense>
            {!onReports && mobileScopeLabel === 'All branches' ? (
              <span className="metric-chip max-w-full" title="Figures shown in this header are across all branches">
                Today · All branches
              </span>
            ) : null}
            <span className={`${isOnline ? 'status-badge-online' : 'status-badge-offline'} max-w-full max-md:hidden`}>
              {isOnline ? 'Sync ready' : 'Offline mode'}
            </span>
            <span data-phone-status-strip className={`${mobileSyncStatus.className} max-w-full md:hidden`}>
              {mobileSyncStatus.label}
            </span>
            {mobileSales ? (
              <span
                className="min-w-0 max-w-full text-xs font-semibold tabular-nums text-ink"
                title="Today sales across all branches"
              >
                {formatMoney(mobileSales.totalPence, mobileSales.currency)}
                <span className="font-medium text-black/45">
                  {' '}
                  · {mobileSales.txCount} txn{mobileSales.txCount !== 1 ? 's' : ''}
                </span>
              </span>
            ) : null}
          </div>
        </div>
        {pendingMobileHref ? (
        <div
          className="h-1 overflow-hidden bg-blue-50"
          role="status"
          aria-live="polite"
          aria-label="Loading selected section"
          data-mobile-route-progress="true"
        >
          <div className="h-full w-1/2 rounded-r-full bg-gradient-to-r from-blue-700 via-blue-400 to-blue-700 bg-[length:200%_100%] animate-shimmer motion-reduce:animate-none" />
        </div>
      ) : null}
      </header>

      <NavMobileMenu
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
        pendingHref={pendingMobileHref}
        onNavigateStart={handleMobileNavigateStart}
        isOnline={isOnline}
        user={user}
        storeName={storeName}
        businessName={businessName}
        features={features}
        pathname={pathname}
        planGatedLinks={planGatedLinks}
        featureGatedLinks={featureGatedLinks}
        onlineOrdersCount={liveOnlineOrdersCount}
        momoEnabled={momoEnabled !== false}
      />
    </>
  );
}
