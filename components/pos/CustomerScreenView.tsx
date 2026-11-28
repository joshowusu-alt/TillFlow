'use client';

import { useEffect, useRef, useState } from 'react';
import { formatMoney } from '@/lib/format';
import { customerScreenChannel, type CustomerScreenMode, type CustomerScreenSnapshot } from '@/lib/pos/customer-screen';

export function CustomerScreenView({ name, logo, currency, mode, snapshot }: {
  name: string; logo?: string | null; currency: string; mode: CustomerScreenMode; snapshot: CustomerScreenSnapshot;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [snapshot.items]);
  const idle = snapshot.phase === 'idle';
  const showItems = !idle && mode === 'FULL_LIST';
  const showPayment = !idle && mode !== 'TOTAL_ONLY' && snapshot.paid !== undefined && snapshot.change !== undefined;
  // During checkout, paid is the existing net applied amount; adding the already-computed
  // change presents the tender received. Completed snapshots already contain gross tender.
  const displayPaid = snapshot.phase === 'sale' ? (snapshot.paid ?? 0) + (snapshot.change ?? 0) : snapshot.paid;
  const money = (value: number | undefined) => formatMoney(value ?? 0, currency);
  return <main data-customer-screen className="fixed inset-0 z-[100] flex min-w-0 flex-col overflow-hidden bg-[#f8fbff] text-[#142343]" style={{ padding: 'clamp(12px, 2vw, 32px)' }}>
    <header className="flex shrink-0 items-center justify-center gap-3 border-b border-blue-100 pb-2">
      {logo && <img src={logo} alt="" className="h-12 max-w-[20%] object-contain" />}
      <h1 className="min-w-0 break-words text-center font-bold text-blue-900 [overflow-wrap:anywhere]" style={{fontSize:'clamp(20px, 3vw, 44px)'}}>{name}</h1>
    </header>
    {idle ? <div className="flex flex-1 flex-col items-center justify-center text-center">
      <p className="font-bold text-blue-900" style={{fontSize:'clamp(42px, 8vw, 120px)'}}>Welcome</p>
      <p className="text-xl text-slate-600">{name}</p>
    </div> : <>
      {snapshot.phase === 'thanks' && <p className="shrink-0 text-center font-bold text-emerald-700" style={{fontSize:'clamp(24px, 4vw, 64px)'}}>Thank you</p>}
      {showItems && <div ref={list} className="min-h-0 flex-1 overflow-y-auto" data-customer-items>
        <ul className="divide-y divide-blue-100">
          {snapshot.items?.map((item, index) => <li key={index} className="flex min-w-0 items-center justify-between gap-3 py-2" style={{fontSize:'clamp(17px, 2vw, 32px)'}}>
            <div className="min-w-0 break-words [overflow-wrap:anywhere]"><span className="font-semibold">{item.name}</span><span className="ml-2 text-slate-600">× {item.quantity}</span></div>
            <span className="shrink-0 font-semibold tabular-nums">{money(item.price)}</span>
          </li>)}
        </ul>
      </div>}
      <section className={`flex min-w-0 flex-col justify-center text-center ${showItems ? 'shrink-0 rounded-xl bg-blue-900 px-3 py-2 text-white' : 'flex-1'}`}>
        <p className="font-semibold" style={{fontSize:'clamp(18px, 2.5vw, 38px)'}}>Total</p>
        <p data-customer-total className="break-words font-bold tabular-nums [overflow-wrap:anywhere]" style={{fontSize:showItems?'clamp(32px, 5vw, 84px)':'clamp(40px, 9vw, 150px)',lineHeight:1.15}}>{money(snapshot.total)}</p>
        {showPayment && <div className="grid grid-cols-2 gap-3" style={{fontSize:'clamp(17px, 2.5vw, 40px)'}}>
          <div><p>Amount paid</p><strong className="break-words tabular-nums [overflow-wrap:anywhere]">{money(displayPaid)}</strong></div>
          <div><p>Change due</p><strong className="break-words tabular-nums [overflow-wrap:anywhere]">{money(snapshot.change)}</strong></div>
        </div>}
      </section>
    </>}
    <footer className="shrink-0 pt-2 text-center text-sm font-semibold text-slate-500">TillFlow</footer>
  </main>;
}

export function CustomerScreenReceiver(props: { name: string; logo?: string | null; currency: string; mode: CustomerScreenMode; scope: string }) {
  const [snapshot, setSnapshot] = useState<CustomerScreenSnapshot>({ phase: 'idle' });
  const [message, setMessage] = useState('');
  useEffect(() => {
    const token = window.location.hash.slice(1);
    if (!/^[0-9a-f-]{36}$/i.test(token) || typeof BroadcastChannel === 'undefined') {
      setMessage('Open this screen from your till.'); return;
    }
    const channel = new BroadcastChannel(customerScreenChannel(props.scope, token));
    let timeout: ReturnType<typeof setTimeout>;
    channel.onmessage = event => {
      const data = event.data as CustomerScreenSnapshot;
      if (!data || !['idle', 'sale', 'thanks'].includes(data.phase)) return;
      setSnapshot(data);
      clearTimeout(timeout);
      timeout = setTimeout(() => setSnapshot({ phase: 'idle' }), 5000);
    };
    channel.postMessage('ready');
    return () => { clearTimeout(timeout); channel.close(); };
  }, [props.scope]);
  return <><CustomerScreenView {...props} snapshot={snapshot} />{message && <p role="status" className="fixed bottom-8 inset-x-0 z-[101] text-center text-sm text-slate-600">{message}</p>}</>;
}
