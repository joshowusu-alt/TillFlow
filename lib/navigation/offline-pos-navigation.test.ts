import { describe, expect, it } from 'vitest';
import { getPosNavigationBlockMessage, shouldBlockOfflinePosNavigation } from './offline-pos-navigation';

describe('offline phone POS navigation', () => {
  it.each(['/home', '/sales', '/inventory', '/purchases', '/help'])('keeps the till loaded for %s while disconnected', href => {
    expect(shouldBlockOfflinePosNavigation({ pathname: '/pos', href, online: false, phone: true })).toBe(true);
    expect(shouldBlockOfflinePosNavigation({ pathname: '/pos', href, online: true, phone: true })).toBe(false);
  });
  it('allows the current route and leaves other routes/tablet behavior alone', () => {
    expect(shouldBlockOfflinePosNavigation({ pathname: '/pos', href: '/pos', online: false, phone: true })).toBe(false);
    expect(shouldBlockOfflinePosNavigation({ pathname: '/home', href: '/pos', online: false, phone: true })).toBe(false);
    expect(shouldBlockOfflinePosNavigation({ pathname: '/pos', href: '/home', online: false, phone: false })).toBe(false);
  });
  it('protects unresolved sales and carts whose paged products cannot be restored', () => {
    expect(getPosNavigationBlockMessage('unresolved-sale')).toMatch(/resolve this sale/);
    expect(getPosNavigationBlockMessage('paged-cart')).toMatch(/Finish this cart/);
    expect(getPosNavigationBlockMessage(null)).toBeNull();
  });
});
