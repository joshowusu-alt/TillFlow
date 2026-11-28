import { requireBusinessAndOptionalStore } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isCustomerScreenMode } from '@/lib/pos/customer-screen';
import { CustomerScreenReceiver } from '@/components/pos/CustomerScreenView';

export const dynamic = 'force-dynamic';
export default async function CustomerScreenPage({ searchParams }: { searchParams: Promise<{ till?: string }> }) {
  const { till: tillId } = await searchParams;
  const { business, store } = await requireBusinessAndOptionalStore();
  const till = store && tillId ? await prisma.till.findFirst({
    where: { id: tillId, storeId: store.id, store: { businessId: business.id }, active: true, customerScreenEnabled: true },
    select: { customerScreenMode: true },
  }) : null;
  if (!till || !isCustomerScreenMode(till.customerScreenMode)) {
    return <main className="fixed inset-0 z-[100] grid place-items-center bg-white p-6 text-center text-xl">Customer screen is off or unavailable. Open it from an enabled till.</main>;
  }
  return <CustomerScreenReceiver name={business.name} logo={business.logoUrl} currency={business.currency} mode={till.customerScreenMode} scope={`${business.id}:${tillId}`} />;
}
