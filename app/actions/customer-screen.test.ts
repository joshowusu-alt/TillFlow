import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveCustomerScreenAction } from './customer-screen';
const mocks = vi.hoisted(() => ({ scope: vi.fn(), update: vi.fn(), revalidate: vi.fn() }));
vi.mock('@/lib/action-utils', () => ({ requireSelectedStoreContext: mocks.scope }));
vi.mock('@/lib/prisma', () => ({ prisma: { till: { updateMany: mocks.update } } }));
vi.mock('@/lib/cache/pos-tags', () => ({ revalidatePosTillShiftTags: mocks.revalidate }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
function form(mode = 'FULL_LIST', enabled = 'true') {
  const data = new FormData();
  data.set('storeId', 'branch'); data.set('tillId', 'till'); data.set('mode', mode); data.set('enabled', enabled);
  return data;
}
describe('customer screen settings action', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.scope.mockResolvedValue({ businessId: 'business', storeId: 'branch' });
    mocks.update.mockResolvedValue({ count: 1 });
  });
  it('requires owner or manager and writes only the authorised active till', async () => {
    expect(await saveCustomerScreenAction(form())).toEqual({ success: true });
    expect(mocks.scope).toHaveBeenCalledWith(['OWNER', 'MANAGER'], 'branch');
    expect(mocks.update).toHaveBeenCalledWith({ where: { id: 'till', storeId: 'branch', active: true, store: { businessId: 'business' } }, data: { customerScreenEnabled: true, customerScreenMode: 'FULL_LIST' } });
  });
  it('rejects invalid mode and boolean', async () => {
    expect((await saveCustomerScreenAction(form('PRIVATE'))).success).toBe(false);
    expect((await saveCustomerScreenAction(form('FULL_LIST', 'yes'))).success).toBe(false);
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it('refuses a till outside the scoped branch and denied roles', async () => {
    mocks.update.mockResolvedValue({ count: 0 });
    expect((await saveCustomerScreenAction(form())).success).toBe(false);
    mocks.scope.mockRejectedValue(new Error('Denied'));
    mocks.update.mockClear();
    await expect(saveCustomerScreenAction(form())).rejects.toThrow('Denied');
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
