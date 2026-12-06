'use client';

import { useState } from 'react';

const cedi = (value: number) => `GH₵${value.toFixed(2)}`;

const products = [
  { name: 'Rice · 5 kg', price: 95 },
  { name: 'Cooking oil · 1 L', price: 32 },
  { name: 'Milk sachet', price: 12 },
];

export default function RetailTill() {
  const [cash, setCash] = useState(0);
  const [momo, setMomo] = useState(0);
  const [tender, setTender] = useState('cash');
  const [online, setOnline] = useState(true);
  const [price, setPrice] = useState(95);
  const [count, setCount] = useState('');
  const expected = 100 + cash;
  const counted = Number(count);
  const valid = count !== '' && Number.isFinite(counted) && counted >= 0;
  const difference = Math.round((counted - expected) * 100) / 100;

  function reset() {
    setCash(0);
    setMomo(0);
    setTender('cash');
    setPrice(95);
    setOnline(true);
    setCount('');
  }

  return (
    <section id="till" className="retail-machine" aria-labelledby="simulation-title">
      <div className="retail-receipt">
        <h2 id="simulation-title">Interactive simulation</h2>
        <p>Opening float <b>{cedi(100)}</b></p>
        <p>Cash sales <b>{cedi(cash)}</b></p>
        <p>Mock MoMo <b>{cedi(momo)}</b></p>
      </div>
      <div className="retail-console">
        <div className="retail-lcd" aria-live="polite">Expected cash<strong>{cedi(expected)}</strong></div>
        <label htmlFor="demo-item">Demo item</label>
        <select id="demo-item" value={price} onChange={event => setPrice(Number(event.target.value))}>
          {products.map(product => <option key={product.name} value={product.price}>{product.name} · {cedi(product.price)}</option>)}
        </select>
        <label htmlFor="demo-tender">Payment record</label>
        <select id="demo-tender" value={tender} onChange={event => setTender(event.target.value)}>
          <option value="cash">Cash</option>
          <option value="momo" disabled={!online}>Mock MoMo · online only</option>
        </select>
        <button type="button" onClick={() => {
          if (tender === 'cash') setCash(value => value + price);
          else if (online) setMomo(value => value + price);
        }}>Record demo sale</button>
        <button type="button" aria-pressed={!online} onClick={() => {
          setOnline(!online);
          setTender('cash');
        }}>{online ? 'Simulate a network drop' : 'Restore simulated network'}</button>
        {!online && <p className="mt-2 text-sm" role="status">Simulation offline. Only cash entries are available.</p>}
        <label htmlFor="cash-count">Counted cash (GH₵)</label>
        <input id="cash-count" type="number" min="0" step="0.01" inputMode="decimal" value={count} onChange={event => setCount(event.target.value)} />
        <div className="retail-result"><output htmlFor="cash-count" aria-live="polite">
          {!valid ? 'Enter your drawer count' : difference === 0 ? 'Drawer balances' : cedi(Math.abs(difference)) + (difference < 0 ? ' short' : ' over')}
        </output><button type="button" onClick={reset}>Reset</button></div>
      </div>
    </section>
  );
}
