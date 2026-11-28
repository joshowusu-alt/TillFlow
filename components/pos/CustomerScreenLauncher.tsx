'use client';

import { useEffect, useRef, useState } from 'react';
import { customerScreenChannel, type CustomerScreenSnapshot } from '@/lib/pos/customer-screen';

export function CustomerScreenLauncher({ scope, tillId, snapshot }: {
  scope: string; tillId: string; snapshot: CustomerScreenSnapshot;
}) {
  const active = useRef<{ channel: BroadcastChannel; popup: Window } | null>(null);
  const latest = useRef(snapshot);
  const [error, setError] = useState('');
  const [opened, setOpened] = useState(false);
  function closeScreen() {
    const current = active.current;
    if (!current) return;
    current.channel.postMessage({ phase: 'idle' });
    current.channel.close();
    current.popup.close();
    active.current = null;
  }
  useEffect(() => {
    latest.current = snapshot;
    active.current?.channel.postMessage(snapshot);
  }, [snapshot]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const current = active.current;
      if (!current) return;
      if (current.popup.closed) {
        current.channel.close();
        active.current = null;
        setOpened(false);
      } else current.channel.postMessage(latest.current);
    }, 1500);
    return () => { window.clearInterval(timer); closeScreen(); };
  }, []);
  function openScreen() {
    setError('');
    if (typeof BroadcastChannel === 'undefined' || typeof crypto.randomUUID !== 'function') {
      setError('This browser cannot open a customer screen. Try a current version of Chrome, Edge or Safari.');
      return;
    }
    if (active.current && !active.current.popup.closed) { active.current.popup.focus(); return; }
    closeScreen();
    let popup: Window | null;
    try { popup = window.open('', '_blank', 'popup,width=1000,height=650'); }
    catch { setError('The browser could not open a new window. Allow pop-ups for TillFlow and try again.'); return; }
    if (!popup) { setError('The browser blocked the customer screen. Allow pop-ups for TillFlow and try again.'); return; }
    try {
      const token = crypto.randomUUID();
      const channel = new BroadcastChannel(customerScreenChannel(scope, token));
      active.current = { channel, popup };
      channel.onmessage = event => { if (event.data === 'ready') channel.postMessage(latest.current); };
      popup.opener = null;
      popup.location.replace(`/pos/customer-screen?till=${encodeURIComponent(tillId)}#${token}`);
      setOpened(true);
    } catch {
      if (active.current) closeScreen();
      else popup.close();
      setError('Could not open the customer screen. Try again in a supported browser.');
    }
  }
  return <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-blue-100 bg-white p-3 text-sm">
    <button type="button" className="btn-secondary" onClick={openScreen}>Open customer screen</button>
    {opened && <button type="button" className="btn-ghost" onClick={() => { closeScreen(); setOpened(false); }}>Close customer screen</button>}
    <span className="text-slate-600">Move the new window to the screen facing your customer.</span>
    {error && <p role="alert" className="w-full text-red-700">{error}</p>}
  </div>;
}
