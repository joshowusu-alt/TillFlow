import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getBottomTabsForRole,
  getMobileTabNavHrefsForRole,
  getRenderedBottomTabsForRole,
} from './mobile-menu-config';
import {
  classifyShellLayout,
  SHELL_PHONE_MAX_PX,
  shellShowsHeaderHamburger,
  shellUsesBottomTabs,
} from './shell-layout';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('Phase 2A mobile navigation', () => {
  it('gives owners five phone tabs including Reports and More, with POS on Home', () => {
    expect(getBottomTabsForRole('OWNER', 'phone').map((tab) => tab.label)).toEqual([
      'Home',
      'Sales',
      'Inventory',
      'Reports',
      'More',
    ]);
    expect(getBottomTabsForRole('OWNER', 'tablet').map((tab) => tab.label)).toEqual([
      'Home',
      'Sales',
      'Inventory',
      'Reports',
      'More',
    ]);
    expect(getMobileTabNavHrefsForRole('OWNER', 'phone')).toEqual(['/sales', '/inventory', '/reports']);
    expect(getRenderedBottomTabsForRole('OWNER').some((tab) => tab.href === '/pos')).toBe(false);
    expect(read('components/owner-home/HomeOverviewView.tsx')).toContain("label: 'Open POS'");
  });

  it('shows bottom tabs on phone POS and keeps tablet POS on the hamburger', () => {
    expect(classifyShellLayout({ width: 390, height: 844 })).toBe('phone-portrait');
    expect(shellUsesBottomTabs('phone-portrait', true, 390)).toBe(true);
    expect(shellShowsHeaderHamburger('phone-portrait', true, 390)).toBe(false);
    expect(shellUsesBottomTabs('tablet', true, 768)).toBe(false);
    expect(shellShowsHeaderHamburger('tablet', true, 768)).toBe(true);
    expect(SHELL_PHONE_MAX_PX).toBe(767);
  });

  it('hides the tab bar during checkout and a real keyboard, but not POS autofocus', () => {
    const css = read('app/globals.css');
    const bar = read('components/BottomTabBar.tsx');
    const sheet = read('app/(protected)/pos/components/PosMobileCartCheckoutSheet.tsx');
    expect(bar).not.toContain("'/pos',");
    expect(bar).toContain("prefetch={tab.href === '/pos' ? true : undefined}");
    expect(bar).toContain("data-pos-tabs={isPosRoute ? 'true' : undefined}");
    expect(bar).not.toContain('hide-when-keyboard-open');
    expect(sheet).toContain("data-pos-checkout-open");
    expect(css).toContain("html[data-pos-checkout-open] .mobile-bottom-tab-bar");
    expect(css).toContain("html[data-keyboard-open] .mobile-bottom-tab-bar");
    expect(css).toContain("html:not([data-route-pos]):has(input:focus, textarea:focus, select:focus) .mobile-bottom-tab-bar");
    expect(bar).toContain("data-route-pos");
    expect(css).toContain(".mobile-bottom-tab-bar[data-pos-tabs='true']");
    expect(css).toContain("[data-network-status-floating='true']");
  });

  it('does not hide owner Home profit and restores the cashier today-so-far line on phone POS', () => {
    const homeView = read('components/owner-home/HomeOverviewView.tsx');
    const homeData = read('components/owner-home/HomeOverviewData.ts');
    const css = read('app/globals.css');
    const pos = read('app/(protected)/pos/PosClient.tsx');
    expect(homeView).toContain("Today's figures");
    expect(homeView).toContain("figure.label");
    expect(homeData).toContain('homeProfitFigure');
    expect(css).not.toMatch(/home-brand-hero[^\{]*display:\s*none/);
    expect(pos).toContain('PosTodaySalesLine');
    expect(css).toContain('html[data-pos-checkout-open] [data-pos-today-sales]');
    expect(css).toContain('html[data-keyboard-open] [data-pos-today-sales]');
    expect(read('lib/pos/today-sales-line.ts')).toContain("role === 'CASHIER' || role === 'MANAGER'");
    expect(read('lib/pos/today-sales-line.ts')).not.toMatch(/OWNER/);
  });

  it('keeps desktop and tablet chrome classes unchanged at md/lg', () => {
    const topNav = read('components/TopNav.tsx');
    expect(topNav).toContain("isPosRoute ? 'hidden md:flex lg:hidden' : 'hidden'");
    expect(topNav).toContain('max-md:hidden');
    expect(topNav).toContain('data-phone-sync-status');
    expect(read('components/NetworkStatus.tsx')).toContain('tillflow:sync-state');
  });
});
