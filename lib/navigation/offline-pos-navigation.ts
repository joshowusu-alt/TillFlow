/** Keep the loaded phone till intact when another route may not be cached. */
export function shouldBlockOfflinePosNavigation({ pathname, href, online, phone }: {
  pathname: string;
  href: string;
  online: boolean;
  phone: boolean;
}): boolean {
  if (online || !phone || !(pathname === '/pos' || pathname.startsWith('/pos/'))) return false;
  return href !== pathname;
}

export const OFFLINE_POS_NAVIGATION_MESSAGE = 'Reconnect to open another section. Your till and saved sales are safe here.';

/** A paged catalogue cannot restore an arbitrary cart until its products load. */
export function getPosNavigationBlockMessage(reason: string | null | undefined): string | null {
  if (reason === 'unresolved-sale') return 'Finish or resolve this sale before leaving the till.';
  if (reason === 'paged-cart') return 'Finish this cart before leaving the till. Your items are safe here.';
  return null;
}
