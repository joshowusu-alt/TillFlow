import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ReactNode } from 'react';
import BottomTabBar, { CLOSE_MOBILE_NAV_EVENT, MOBILE_NAV_STATE_EVENT, OPEN_MOBILE_NAV_EVENT } from './BottomTabBar';

const mocks = vi.hoisted(() => ({ pathname: '/inventory', toast: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('next/link', () => ({
  default: ({ children, href, onClick }: { children: ReactNode; href: string; onClick: React.MouseEventHandler<HTMLAnchorElement> }) =>
    <a href={href} onClick={onClick}>{children}</a>,
}));
vi.mock('@/components/ToastProvider', () => ({ useToast: () => ({ toast: mocks.toast }) }));

describe('phone navigation while More is open', () => {
  beforeEach(() => {
    mocks.pathname = '/inventory';
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true }));
    Reflect.set(navigator, 'onLine', true);
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); Reflect.set(navigator, 'onLine', true); vi.clearAllMocks(); });
  const open = () => act(() => window.dispatchEvent(new CustomEvent(MOBILE_NAV_STATE_EVENT, { detail: { open: true } })));

  it('shows Reports instead of POS for an owner', () => {
    render(<BottomTabBar userRole="OWNER" />);
    expect(screen.getAllByRole('link').map(link => link.textContent)).toEqual(['Home', 'Sales', 'Inventory', 'Reports']);
    expect(screen.getByRole('button', { name: 'More' })).toBeVisible();
  });
  it('closes the drawer on Home, including when already on Home', () => {
    const close = vi.fn();
    window.addEventListener(CLOSE_MOBILE_NAV_EVENT, close);
    try {
      const { rerender } = render(<BottomTabBar userRole="OWNER" />);
      open();
      expect(fireEvent.click(screen.getByRole('link', { name: 'Home' }))).toBe(true);
      expect(close).toHaveBeenCalledTimes(1);
      mocks.pathname = '/home';
      rerender(<BottomTabBar userRole="OWNER" />);
      open();
      expect(fireEvent.click(screen.getByRole('link', { name: 'Home' }))).toBe(false);
      expect(close).toHaveBeenCalledTimes(2);
    } finally { window.removeEventListener(CLOSE_MOBILE_NAV_EVENT, close); }
  });
  it('toggles More and still blocks leaving an offline POS', () => {
    const opened = vi.fn(), closed = vi.fn();
    window.addEventListener(OPEN_MOBILE_NAV_EVENT, opened);
    window.addEventListener(CLOSE_MOBILE_NAV_EVENT, closed);
    try {
      mocks.pathname = '/pos';
      Reflect.set(navigator, 'onLine', false);
      render(<BottomTabBar userRole="OWNER" />);
      fireEvent.click(screen.getByRole('button', { name: 'More' }));
      expect(opened).toHaveBeenCalledOnce();
      open();
      fireEvent.click(screen.getByRole('button', { name: 'More' }));
      expect(closed).toHaveBeenCalledOnce();
      expect(fireEvent.click(screen.getByRole('link', { name: 'Home' }))).toBe(false);
      expect(mocks.toast).toHaveBeenCalled();
    } finally {
      window.removeEventListener(OPEN_MOBILE_NAV_EVENT, opened);
      window.removeEventListener(CLOSE_MOBILE_NAV_EVENT, closed);
    }
  });
});
