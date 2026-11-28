'use server';

import { prisma } from '@/lib/prisma';
import { requireSelectedStoreContext, type ActionResult } from '@/lib/action-utils';
import { isCustomerScreenMode } from '@/lib/pos/customer-screen';
import { revalidatePosTillShiftTags } from '@/lib/cache/pos-tags';
import { revalidatePath } from 'next/cache';

export async function saveCustomerScreenAction(form: FormData): Promise<ActionResult> {
  const { businessId, storeId } = await requireSelectedStoreContext(['OWNER', 'MANAGER'], String(form.get('storeId') ?? ''));
  const tillId = form.get('tillId');
  const mode = form.get('mode');
  const enabled = form.get('enabled');
  if (typeof tillId !== 'string' || !tillId || !isCustomerScreenMode(mode) || (enabled !== 'true' && enabled !== 'false')) {
    return { success: false, error: 'Choose a valid customer screen setting.' };
  }
  const updated = await prisma.till.updateMany({
    where: { id: tillId, storeId, active: true, store: { businessId } },
    data: { customerScreenEnabled: enabled === 'true', customerScreenMode: mode },
  });
  if (updated.count !== 1) return { success: false, error: 'Till not found in this branch.' };
  revalidatePosTillShiftTags(businessId, storeId);
  revalidatePath('/settings');
  return { success: true };
}
