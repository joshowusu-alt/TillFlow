import type { PaymentHistorySearch } from '@/lib/reports/payment-history-filter';

export default function PaymentHistoryFilters({ search, branches, scopeId, scopeName, currentBranch, customer }: {
  search?: PaymentHistorySearch;
  branches: { id: string; name: string }[];
  currentBranch: string;
  scopeId?: string;
  scopeName: 'customerId' | 'supplierId';
  customer?: boolean;
}) {
  return <form method="get" className="mt-3 grid gap-2 sm:grid-cols-3">
    {scopeId && <input type="hidden" name={scopeName} value={scopeId} />}
    <label className="label">Search payments<input className="input text-base min-h-11" name="q" defaultValue={search?.q} placeholder="Reference, name or GH₵ amount" /></label>
    <label className="label">From<input className="input text-base min-h-11" type="date" name="from" defaultValue={search?.from} /></label>
    <label className="label">To<input className="input text-base min-h-11" type="date" name="to" defaultValue={search?.to} /></label>
    <label className="label">Method<select className="input text-base min-h-11" name="method" defaultValue={search?.method ?? ''}>
      <option value="">All methods</option><option value="CASH">Cash</option><option value="MOBILE_MONEY">MoMo</option><option value="CARD">Card</option><option value="TRANSFER">Bank transfer</option>
    </select></label>
    <label className="label">History branch<select className="input text-base min-h-11" name="historyBranch" defaultValue={search?.historyBranch ?? currentBranch}>
      {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
    </select></label>
    {customer && <label className="label">Status<select className="input text-base min-h-11" name="status" defaultValue={search?.status ?? ''}>
      <option value="">All statuses</option><option value="CONFIRMED">Confirmed</option><option value="PENDING_MANUAL">Pending manual confirmation</option><option value="PENDING">Pending</option><option value="FAILED">Failed</option><option value="CANCELLED">Cancelled</option>
    </select></label>}
    <button className="btn-secondary min-h-11 self-end" type="submit">Find payments</button>
  </form>;
}
