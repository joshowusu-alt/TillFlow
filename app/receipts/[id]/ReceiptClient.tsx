'use client';
import DeleteFoodSaleButton from '@/components/DeleteFoodSaleButton';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getLastReceiptStorageKey } from '@/lib/business-scope';
import { formatDateTime, formatMoney } from '@/lib/format';
import { openCashDrawer } from '@/lib/hardware';
import { buildEscPosReceipt, toHexString } from '@/lib/escpos';
import { ensureQzConnection, printRawEscPos } from '@/lib/qz';
import { reportPrintEvent } from '@/lib/print-telemetry';
import { pendingMomoReceipt } from '@/lib/payments/pending-momo-receipt';
import { supportsDesktopDirectPrint } from '@/lib/receipt-print-platform';

type ReceiptClientProps = {
  business: {
    id: string;
    name: string;
    currency: string;
    vatEnabled: boolean;
    vatNumber?: string | null;
    receiptTemplate?: string | null;
    printMode?: string | null;
    printerName?: string | null;
    tinNumber?: string | null;
    phone?: string | null;
    address?: string | null;
    momoNumber?: string | null;
    momoProvider?: string | null;
  };
  store: { id: string; name: string };
  cashier: { name: string };
  customer?: { name: string; phone?: string | null } | null;
  invoice: {
    id: string;
    createdAt: string;
    transactionNumber?: string | null;
    subtotalPence: number;
    vatPence: number;
    totalPence: number;
    discountPence?: number;
    receiptDiscountPence?: number;
    cashReceivedPence?: number;
    changeDuePence?: number;
    paymentStatus?: string;
  };
  payments: {
    method: string;
    amountPence: number;
    status?: string | null;
    reference?: string | null;
    network?: string | null;
    payerMsisdn?: string | null;
    provider?: string | null;
    receivedAt?: string;
  }[];
  lines: {
    name: string;
    detail?: string | null;
    qtyLabel: string;
    unitPricePence: number;
    lineTotalPence: number;
    displayDiscountPence: number;
  }[];
  canReturn?: boolean;
  mobileSaleActions?: React.ReactNode;
  deletePreview?: { mixedTender: boolean; refund: string | null } | null;
  deletedLabel?: string | null;
  isReturned?: boolean;
  salesListHref?: string;
  autoPrint?: boolean;
};

export default function ReceiptClient({
  business,
  store,
  cashier,
  customer,
  invoice,
  lines,
  payments,
  canReturn = false,
  mobileSaleActions,
  deletePreview,
  deletedLabel,
  isReturned = false,
  salesListHref = '/sales',
  autoPrint = false,
}: ReceiptClientProps) {
  const [directStatus, setDirectStatus] = useState<'idle' | 'printing' | 'failed' | 'success'>('idle');
  const [desktopDirect, setDesktopDirect] = useState(false);
  const [shareMessage, setShareMessage] = useState('');
  const didPrintRef = useRef(false);
  const shareReceipt = async () => {
    setShareMessage('');
    const content = document.querySelector('.receipt-content')?.textContent ?? '';
    const text = (document.querySelector('.receipt-content') as HTMLElement | null)?.innerText || content;
    try {
      if (!navigator.share) {
        setShareMessage('Use Print Receipt to save a PDF or send the WhatsApp text below.');
        return;
      }
      // Generate an image of the receipt text, not the surrounding application.
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (ctx && navigator.canShare) {
        ctx.font = '22px sans-serif';
        const rows: string[] = [];
        for (const line of text.split('\n')) {
          let row = '';
          for (const word of line.split(/\s+/)) {
            if (row && ctx.measureText(row + ' ' + word).width > 720) { rows.push(row); row = word; }
            else row += (row ? ' ' : '') + word;
          }
          rows.push(row);
        }
        if (rows.length <= 300) {
          canvas.width = 800; canvas.height = Math.max(120, rows.length * 30 + 64);
          ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.fillStyle = 'black'; ctx.font = '22px sans-serif';
          rows.forEach((row, index) => ctx.fillText(row, 32, 45 + index * 30, 736));
          const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
          if (blob) {
            const file = new File([blob], 'TillFlow-receipt.png', { type: 'image/png' });
            if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
          }
        }
      }
      await navigator.share({ title: 'TillFlow receipt', text });
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) setShareMessage('Sharing unavailable. Use Print Receipt or WhatsApp text.');
    }
  };
  const template = business.receiptTemplate ?? 'THERMAL_80';
  const printMode = business.printMode ?? 'DIRECT_ESC_POS';
  const cashPaid = payments
    .filter((payment) => payment.method === 'CASH')
    .reduce((sum, payment) => sum + payment.amountPence, 0);
  const cardPaid = payments
    .filter((payment) => payment.method === 'CARD')
    .reduce((sum, payment) => sum + payment.amountPence, 0);
  const transferPaid = payments
    .filter((payment) => payment.method === 'TRANSFER')
    .reduce((sum, payment) => sum + payment.amountPence, 0);
  const momoPending = pendingMomoReceipt({
    invoiceStatus: invoice.paymentStatus ?? (isReturned ? 'RETURNED' : ''),
    payments,
  });
  const momoConfirmedPaid = payments
    .filter((payment) => payment.method === 'MOBILE_MONEY' && payment.status === 'CONFIRMED')
    .reduce((sum, payment) => sum + payment.amountPence, 0);
  const momoPaid = payments
    .filter((payment) => payment.method === 'MOBILE_MONEY')
    .reduce((sum, payment) => sum + payment.amountPence, 0);
  const momoPayments = payments.filter(
    (payment) => payment.method === 'MOBILE_MONEY' && payment.amountPence > 0
  );
  const lineDiscountTotal = lines.reduce(
    (sum, line) => sum + line.displayDiscountPence,
    0
  );
  const receiptDiscount = invoice.receiptDiscountPence ?? (lineDiscountTotal + (invoice.discountPence ?? 0));
  const lastReceiptStorageKey = getLastReceiptStorageKey({ businessId: business.id, storeId: store.id });
  const receiptReference = invoice.transactionNumber ?? invoice.id.slice(0, 8).toUpperCase();
  const itemGridClass =
    template === 'A4'
      ? 'grid-cols-[1.5rem_minmax(0,1fr)_4.5rem_5rem] sm:grid-cols-[2rem_minmax(0,1fr)_6rem_6rem]'
      : 'grid-cols-[1.25rem_minmax(0,1fr)_3.75rem_4.25rem] sm:grid-cols-[1.5rem_minmax(0,1fr)_4.75rem_5rem]';

  const handleDirectPrint = useCallback(async () => {
    if (!supportsDesktopDirectPrint(navigator, window.matchMedia?.('(hover: none) and (pointer: coarse)').matches)) return;
    const startedAt = Date.now();
    try {
      setDirectStatus('printing');
      await ensureQzConnection();
      const bytes = buildEscPosReceipt({
        business,
        store,
        cashier,
        customer,
        invoice,
        lines,
        payments,
        template,
        returnedLabel: isReturned ? deletedLabel ?? 'RETURNED / VOIDED - not a valid sale' : null,
      });
      const hex = toHexString(bytes);
      await printRawEscPos(business.printerName ?? null, hex);
      setDirectStatus('success');
      reportPrintEvent({
        kind: 'receipt',
        mode: 'DIRECT_ESC_POS',
        success: true,
        printerName: business.printerName ?? null,
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Direct print failed.';
      setDirectStatus('failed');
      reportPrintEvent({
        kind: 'receipt',
        mode: 'DIRECT_ESC_POS',
        success: false,
        error: message,
        printerName: business.printerName ?? null,
        durationMs: Date.now() - startedAt,
      });
    }
  }, [business, cashier, customer, invoice, lines, payments, store, template, isReturned, deletedLabel]);

  useEffect(() => {
    if (typeof window !== 'undefined' && autoPrint) {
      window.localStorage.setItem(lastReceiptStorageKey, invoice.id);
    }
  }, [business.id, cashPaid, invoice.id, lastReceiptStorageKey, autoPrint]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (didPrintRef.current) return;
    didPrintRef.current = true;
    const desktop = supportsDesktopDirectPrint(navigator, window.matchMedia?.('(hover: none) and (pointer: coarse)').matches);
    setDesktopDirect(desktop);
    if (!autoPrint) return;
    // A checkout can request printing once; a reload/history view should not.
    const url = new URL(window.location.href);
    if (url.searchParams.get('print') === '1') {
      url.searchParams.delete('print');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }

    if (printMode === 'BROWSER_DIALOG') {
      window.print();
      // Browser print dialogs give no success/cancel callback, so we report
      // the invocation itself as the signal of mode usage.
      reportPrintEvent({ kind: 'receipt', mode: 'BROWSER_DIALOG', success: true });
      return;
    }

    const isAutomationBrowser = navigator.webdriver || /HeadlessChrome/i.test(navigator.userAgent);
    if (!desktop || isAutomationBrowser) {
      setDirectStatus('idle');
      return;
    }

    void handleDirectPrint();
  }, [handleDirectPrint, printMode, autoPrint]);

  return (
    <div
      className={`receipt mx-auto bg-white p-6 text-sm text-black ${
        template === 'A4' ? 'receipt-a4' : 'receipt-thermal'
      }`}
    >
      <div className={`no-print mb-4 rounded-2xl border p-4 ${isReturned ? 'border-amber-300 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}>
        <div className="flex items-center gap-3">
          <div className={`flex h-10 w-10 items-center justify-center rounded-full ${isReturned ? 'bg-amber-400' : 'bg-emerald-500'}`}>
            {isReturned ? (
              <svg className="h-6 w-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" />
              </svg>
            ) : (
              <svg className="h-6 w-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            )}
          </div>
          <div>
            <div className={`font-semibold ${isReturned ? 'text-amber-800' : 'text-emerald-800'}`}>
              {deletedLabel ?? (isReturned ? 'Sale Returned / Voided' : 'Sale Complete!')}
            </div>
            <div className={`text-xs ${isReturned ? 'text-amber-700' : 'text-emerald-700'}`}>
              {formatMoney(invoice.totalPence, business.currency)} | Receipt {receiptReference}
            </div>
          </div>
        </div>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {!isReturned && <a className="btn-secondary min-h-11" href={salesListHref}>Back to Sales</a>}
          <button type="button" className="btn-secondary min-h-11" onClick={() => void shareReceipt()}>Share receipt</button>
          {shareMessage && <p role="status" className="text-sm">{shareMessage}</p>}
          {!isReturned && (
            <a href="/pos" className="btn-primary text-xs">
              New Sale
            </a>
          )}
          {isReturned ? (
            <a href={salesListHref} className="btn-secondary text-xs">
              Back to Sales
            </a>
          ) : canReturn ? (
            <a href={`/sales/return/${invoice.id}`} className="btn-ghost text-xs border border-rose-200 text-rose-700 hover:bg-rose-50">
              Return Sale
            </a>
          ) : null}
          {mobileSaleActions && <div className="flex flex-wrap gap-2 lg:hidden">{mobileSaleActions}</div>}
          {deletePreview && <DeleteFoodSaleButton invoiceId={invoice.id} preview={deletePreview} />}
          <div className={desktopDirect && directStatus === 'failed' ? 'flex flex-col gap-1 sm:basis-full' : 'contents'}>
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={() => window.print()}
          >
            Print Receipt
          </button>
          {desktopDirect && directStatus === 'failed' && (
            <p role="status" className="text-xs text-slate-600">Direct print unavailable – tap Print Receipt. Set up direct printing in <a href="/settings#printing" className="underline font-semibold">Settings</a>.</p>
          )}
          </div>
          {desktopDirect && <button
            type="button"
            className="btn-ghost text-xs hidden md:inline-flex"
            onClick={() => openCashDrawer().catch(() => null)}
          >
            Open Drawer
          </button>}
          {desktopDirect && printMode === 'DIRECT_ESC_POS' && directStatus !== 'failed' && <button type="button" className="btn-secondary min-h-11" onClick={() => void handleDirectPrint()} disabled={directStatus === 'printing'}>{directStatus === 'printing' ? 'Printing…' : 'Direct Print'}</button>}
          {desktopDirect && printMode === 'DIRECT_ESC_POS' && directStatus === 'failed' ? (
            <button
              type="button"
              className="btn-secondary text-xs"
              onClick={() => {
                void handleDirectPrint();
              }}
            >
              Retry Direct Print
            </button>
          ) : null}
        </div>
      </div>

      <div className="receipt-content text-black font-normal">
      {isReturned && <p className="text-center font-bold text-sm">{deletedLabel ?? 'RETURNED / VOIDED — not a valid sale'}</p>}
      <div className="text-center">
        <div className="slip-omit text-[10px] font-bold uppercase tracking-[0.34em]">
          Sales Receipt
        </div>
        <h1 className="mt-2 text-xl font-display font-bold">{business.name}</h1>
        <p className="text-xs font-bold">{store.name}</p>
        {business.momoNumber?.trim() && <p className="slip-only slip-block">Pay by MoMo: {business.momoNumber.trim()}</p>}
        {business.address?.trim() ? <p className="text-xs">{business.address}</p> : null}
        {business.phone ? <p className="text-xs"><strong>Tel:</strong> {business.phone}</p> : null}
        {business.vatEnabled ? <p className={business.vatNumber?.trim() ? "text-xs" : "slip-omit text-xs"}><strong>VAT:</strong> {business.vatNumber ?? 'N/A'}</p> : null}
        {business.tinNumber?.trim() ? <p className="text-xs"><strong>TIN:</strong> {business.tinNumber}</p> : null}
      </div>

      <div className="mt-5 rounded-xl border border-black/10 px-3 py-3">
        <div className="slip-omit text-[10px] font-bold uppercase tracking-[0.24em]">
          Receipt Details
        </div>
        <div className="slip-details mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
          <div className="slip-only slip-meta">
            <div><strong>{receiptReference}</strong> · {formatDateTime(new Date(invoice.createdAt))}</div>
            <div>Cashier: {cashier.name}</div>
          </div>
          <div className="slip-omit font-bold">Receipt</div>
          <div className="slip-omit text-right font-mono">{receiptReference}</div>
          <div className="slip-omit font-bold">Date</div>
          <div className="slip-omit text-right">{formatDateTime(new Date(invoice.createdAt))}</div>
          <div className="slip-omit font-bold">Cashier</div>
          <div className="slip-omit text-right">{cashier.name}</div>
          {customer ? (
            <>
              <div className="font-bold">Customer</div>
              <div className="text-right">{customer.name}</div>
            </>
          ) : null}
          {customer?.phone ? (
            <>
              <div className="font-bold">Phone</div>
              <div className="text-right">{customer.phone}</div>
            </>
          ) : null}
        </div>
      </div>

      <div className="slip-section mt-5">
        {(invoice.vatPence > 0 || !!invoice.discountPence) && <div className="slip-only slip-block">
          Item amounts{invoice.vatPence > 0 ? ' incl. VAT' : ''}{invoice.discountPence ? ' before order discount' : ''}
        </div>}
        <div className="slip-omit text-[10px] font-bold uppercase tracking-[0.24em]">
          Items
        </div>
        <div className="mt-2 overflow-hidden rounded-xl border border-black/10">
          <div
            className={`slip-omit grid ${itemGridClass} gap-x-2 border-b border-black/10 bg-black/[0.03] px-2 py-2 text-[10px] font-bold uppercase tracking-[0.16em]`}
          >
            <div>#</div>
            <div>Description</div>
            <div className="text-right">Qty</div>
            <div className="text-right">Total</div>
          </div>
          <div className="divide-y divide-black/10">
            {lines.map((line, index) => {
              const discountPence = line.displayDiscountPence;

              return (
                <div
                  key={`${line.name}-${index}`}
                  className={`slip-item grid ${itemGridClass} gap-x-2 px-2 py-2 text-[11px]`}
                >
                  <div className="slip-omit font-mono">{index + 1}</div>
                  <div className="slip-item-copy min-w-0">
                    <div className="slip-item-name font-bold leading-tight text-black"><span className="slip-only">{line.qtyLabel} × </span><span>{line.name}</span></div>
                    {line.detail ? <div className="slip-item-detail mt-0.5 text-[10px] leading-tight">{line.detail}</div> : null}
                    {discountPence > 0 ? (
                      <div className="slip-omit mt-1 text-[10px] leading-tight font-bold">
                        Discount {formatMoney(discountPence, business.currency)}
                      </div>
                    ) : null}
                  </div>
                  <div className="slip-omit text-right leading-tight">{line.qtyLabel}</div>
                  <div className="text-right font-mono font-bold text-black">
                    {formatMoney(line.lineTotalPence, business.currency)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="slip-section mt-5 rounded-xl border border-black/10 px-3 py-3 text-xs">
        <div className="slip-omit text-[10px] font-bold uppercase tracking-[0.24em]">
          Totals
        </div>
        <div className="slip-money mt-2 space-y-1">
          {receiptDiscount > 0 && <div className="slip-only slip-row">
            <span>Before discounts{invoice.vatPence > 0 ? ' (excl. VAT)' : ''}</span><span>{formatMoney(invoice.subtotalPence + receiptDiscount, business.currency)}</span>
          </div>}
          {receiptDiscount > 0 && <div className="slip-only slip-row">
            <span>Discount</span><span>−{formatMoney(receiptDiscount, business.currency)}</span>
          </div>}
          <div className={`flex justify-between ${receiptDiscount > 0 || (!invoice.vatPence && invoice.subtotalPence === invoice.totalPence) ? 'slip-omit' : ''}`}>
            <span className="font-bold">Net subtotal</span>
            <span>{formatMoney(invoice.subtotalPence, business.currency)}</span>
          </div>
          {lineDiscountTotal > 0 ? (
            <div className="slip-omit flex justify-between">
              <span className="font-bold">Discounts applied (included)</span>
              <span>{formatMoney(lineDiscountTotal, business.currency)}</span>
            </div>
          ) : null}
          {invoice.discountPence && invoice.discountPence > 0 ? (
            <div className="slip-omit flex justify-between">
              <span className="font-bold">Order discount (included)</span>
              <span>{formatMoney(invoice.discountPence, business.currency)}</span>
            </div>
          ) : null}
          {business.vatEnabled ? (
            <div className="flex justify-between">
              <span className="font-bold">VAT</span>
              <span>{formatMoney(invoice.vatPence, business.currency)}</span>
            </div>
          ) : null}
          <div className="slip-total flex justify-between font-bold">
            <span>Total</span>
            <span>{formatMoney(invoice.totalPence, business.currency)}</span>
          </div>
        </div>
      </div>

      <div className="slip-section mt-4 rounded-xl border border-black/10 px-3 py-3 text-xs">
        <div className="slip-omit text-[10px] font-bold uppercase tracking-[0.24em]">
          Payments
        </div>
        <div className="slip-only slip-block slip-money">
          {payments.filter(payment => payment.amountPence > 0).map((payment, index) => {
            const momo = payment.method === 'MOBILE_MONEY';
            const pending = momo && !!pendingMomoReceipt({ invoiceStatus: invoice.paymentStatus ?? (isReturned ? 'RETURNED' : ''), payments: [payment] }).label;
            const label = { CASH: 'Paid (cash)', CARD: 'Paid (card)', TRANSFER: 'Paid (bank transfer)', MOBILE_MONEY: pending ? 'MoMo' : 'Paid (MoMo)' }[payment.method as string];
            if (!label) return null;
            const ref = [momo && (payment.provider ?? payment.network), momo && payment.payerMsisdn,
              payment.reference && `Ref: ${payment.reference}`, momo && payment.receivedAt && new Date(payment.receivedAt).toLocaleString('en-GB')].filter(Boolean).join(' · ');
            return <div key={index} className="slip-tender">
              {(!momo || payment.status === 'CONFIRMED' || pending) && <div className="flex justify-between">
                <span>{label}</span><span>{formatMoney(payment.amountPence, business.currency)}{pending ? ' (pending)' : ''}</span>
              </div>}
              {ref && <div className="slip-ref">{ref}</div>}
            </div>;
          })}
        </div>
        <div className="slip-omit slip-money mt-2 space-y-1">
          {cashPaid > 0 ? (
            <div className="flex justify-between">
              <span className="font-bold">Paid (cash)</span>
              <span>{formatMoney(cashPaid, business.currency)}</span>
            </div>
          ) : null}
          {cardPaid > 0 ? (
            <>
              <div className="flex justify-between">
                <span className="font-bold">Paid (card)</span>
                <span>{formatMoney(cardPaid, business.currency)}</span>
              </div>
              {payments
                .filter((payment) => payment.method === 'CARD' && payment.amountPence > 0 && payment.reference)
                .map((payment, index) => (
                  <div key={`card-ref-${index}`} className="slip-ref text-[11px]">
                    <strong>Ref:</strong> {payment.reference}
                  </div>
                ))}
            </>
          ) : null}
          {transferPaid > 0 ? (
            <>
              <div className="flex justify-between">
                <span className="font-bold">Paid (Bank Transfer)</span>
                <span>{formatMoney(transferPaid, business.currency)}</span>
              </div>
              {payments
                .filter((payment) => payment.method === 'TRANSFER' && payment.amountPence > 0 && payment.reference)
                .map((payment, index) => (
                  <div key={`transfer-ref-${index}`} className="slip-ref text-[11px]">
                    <strong>Ref:</strong> {payment.reference}
                  </div>
                ))}
            </>
          ) : null}
          {momoPaid > 0 ? (
            <>
              {momoConfirmedPaid > 0 ? (
                <div className="flex justify-between">
                  <span className="font-bold">Paid (MoMo)</span>
                  <span>{formatMoney(momoConfirmedPaid, business.currency)}</span>
                </div>
              ) : null}
              {momoPending.label ? (
                <div className="flex justify-between font-bold" data-testid="momo-confirmation-pending">
                  <span><span className="slip-omit">{momoPending.label}</span><span className="slip-only">MoMo</span></span>
                  <span>{formatMoney(momoPending.pendingMomoPence, business.currency)}<span className="slip-only"> (pending)</span></span>
                </div>
              ) : null}
              {momoPayments.map((payment, index) => (
                <div
                  key={`${payment.reference ?? 'momo'}-${index}`}
                  className="text-[11px]"
                >
                  <span className="slip-omit">{(payment.provider ?? payment.network ?? 'MoMo').toUpperCase()} |{' '}
                  {payment.payerMsisdn ?? 'payer'} | <strong>Ref:</strong> {payment.reference ?? 'pending'}
                  {payment.receivedAt
                    ? ` | ${new Date(payment.receivedAt).toLocaleString('en-GB')}`
                    : ''}</span>
                </div>
              ))}
            </>
          ) : null}
        </div>
      </div>

      {invoice.changeDuePence != null && invoice.changeDuePence > 0 ? (
        <div className="slip-money mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold">
          <div className="flex justify-between">
            <span>Change Due</span>
            <span>{formatMoney(invoice.changeDuePence, business.currency)}</span>
          </div>
        </div>
      ) : null}

      {business.momoNumber && momoPaid > 0 ? (
        <div className="slip-omit mt-3 rounded border border-yellow-300 bg-yellow-50 p-2 text-center text-xs">
          <div className="slip-omit font-bold">Mobile Money Payment</div>
          <div>
            <strong>{business.momoProvider ?? 'MoMo'}:</strong> {business.momoNumber}
          </div>
        </div>
      ) : null}

      {(
        <div className="no-print mt-4">
          <a
            href={`https://wa.me/${customer?.phone?.replace(/[^0-9]/g, '') ?? ''}?text=${encodeURIComponent(
              `Receipt from ${business.name}\n` +
                (isReturned ? 'RETURNED / VOIDED — not a valid sale\n' : '') +
                `Date: ${formatDateTime(new Date(invoice.createdAt))}\n` +
                `Total: ${formatMoney(invoice.totalPence, business.currency)}\n` +
                `Receipt ${receiptReference}\n\n` +
                lines
                  .map(
                    (line) =>
                      `${line.name} (${line.qtyLabel}) - ${formatMoney(line.lineTotalPence, business.currency)}`
                  )
                  .join('\n') +
                `\n\nThank you for shopping with us.`
            )}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-green-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-green-600"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
            </svg>
            Send via WhatsApp
          </a>
        </div>
      )}

      <div className="slip-footer mt-6 text-center text-xs"><span className="slip-omit">Thank you for shopping with us.</span><span className="slip-only">Thank you for your business.</span></div>
      </div>
    </div>
  );
}
