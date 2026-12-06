import { pendingMomoReceipt } from './payments/pending-momo-receipt';

type ReceiptData = {
  business: {
    name: string;
    currency: string;
    vatEnabled: boolean;
    vatNumber?: string | null;
    momoNumber?: string | null;
    address?: string | null;
    phone?: string | null;
    tinNumber?: string | null;
  };
  returnedLabel?: string | null;
  store: { name: string };
  cashier: { name: string };
  customer?: { name: string; phone?: string | null } | null;
  invoice: {
    id: string;
    createdAt: string;
    transactionNumber?: string | null;
    subtotalPence: number;
    vatPence: number;
    totalPence: number;
    paymentStatus?: string;
    discountPence?: number;
    receiptDiscountPence?: number;
    changeDuePence?: number;
  };
  lines: {
    name: string;
    detail?: string | null;
    qtyLabel: string;
    unitPricePence: number;
    lineTotalPence: number;
    displayDiscountPence: number;
  }[];
  payments: {
    method: string;
    status?: string | null;
    amountPence: number;
    reference?: string | null;
    network?: string | null;
    payerMsisdn?: string | null;
  }[];
  template: string;
};

const TEXT_ENCODER = new TextEncoder();

const appendText = (buffer: number[], text: string) => {
  buffer.push(...TEXT_ENCODER.encode(text));
};

const appendCmd = (buffer: number[], bytes: number[]) => {
  buffer.push(...bytes);
};

const appendLine = (buffer: number[], text = '') => {
  appendText(buffer, `${text}\n`);
};

const sanitize = (value: string) => value.replace(/[^\x20-\x7E]/g, '');

const formatMoney = (pence: number, currency: string) => {
  const amount = (pence / 100).toFixed(2);
  return `${currency} ${amount}`;
};

const padRight = (value: string, width: number) => {
  const clean = sanitize(value);
  return clean.length >= width ? clean.slice(0, width) : `${clean}${' '.repeat(width - clean.length)}`;
};

const padLeft = (value: string, width: number) => {
  const clean = sanitize(value);
  return clean.length >= width ? clean.slice(0, width) : `${' '.repeat(width - clean.length)}${clean}`;
};

const wrapText = (value: string, width: number) => {
  const clean = sanitize(value).replace(/\s+/g, ' ').trim();
  if (!clean) return [''];

  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (word.length > width) {
      if (current) {
        lines.push(current);
        current = '';
      }

      for (let index = 0; index < word.length; index += width) {
        const chunk = word.slice(index, index + width);
        if (chunk.length === width) {
          lines.push(chunk);
        } else {
          current = chunk;
        }
      }
      continue;
    }

    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= width) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }

  if (current) lines.push(current);
  return lines;
};

const formatLine = (left: string, right: string, width: number) => {
  const cleanLeft = sanitize(left);
  const cleanRight = sanitize(right);
  const space = Math.max(width - cleanLeft.length - cleanRight.length, 1);
  return `${cleanLeft}${' '.repeat(space)}${cleanRight}`;
};

const formatItemRow = (
  index: number,
  line: ReceiptData['lines'][number],
  currency: string,
  config: { index: number; item: number; qty: number; total: number }
) => {
  const descriptionLines = wrapText(line.name, config.item);
  const qtyLines = wrapText(line.qtyLabel, config.qty);
  const total = formatMoney(line.lineTotalPence, currency);
  const rows: string[] = [];
  const rowCount = Math.max(descriptionLines.length, qtyLines.length, 1);

  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    rows.push(
      [
        padRight(rowIndex === 0 ? String(index + 1) : '', config.index),
        padRight(descriptionLines[rowIndex] ?? '', config.item),
        padLeft(qtyLines[rowIndex] ?? '', config.qty),
        padLeft(rowIndex === 0 ? total : '', config.total)
      ].join(' ')
    );
  }

  return rows;
};

export const toHexString = (bytes: Uint8Array) =>
  Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');

export function buildEscPosReceipt(data: ReceiptData) {
  const thermal = data.template.startsWith('THERMAL_');
  // Raw QZ jobs have no negotiated paper width. 32 text columns fit a 58 mm
  // roll and remain printable on an 80 mm device without changing its settings.
  const width = thermal ? 32 : 48;
  const itemColumns = { index: 3, item: 24, qty: 8, total: 10 };
  const noteWidth = width - 4;
  const buffer: number[] = [];
  const lineDiscountTotal = data.lines.reduce(
    (sum, line) => sum + line.displayDiscountPence,
    0
  );

  appendCmd(buffer, [0x1b, 0x40]);
  appendCmd(buffer, [0x1b, 0x61, 0x01]);
  if (thermal && data.returnedLabel) appendLine(buffer, sanitize(data.returnedLabel));
  appendCmd(buffer, [0x1b, 0x45, 0x01]);
  appendLine(buffer, sanitize(data.business.name));
  if (thermal) appendCmd(buffer, [0x1b, 0x45, 0]);
  appendLine(buffer, sanitize(data.store.name));
  if (thermal && data.business.momoNumber?.trim()) appendLine(buffer, 'Pay by MoMo: ' + sanitize(data.business.momoNumber.trim()));
  if (data.business.address) appendLine(buffer, sanitize(data.business.address));
  if (data.business.phone) appendLine(buffer, `Tel: ${sanitize(data.business.phone)}`);
  if (data.business.vatEnabled && (!thermal || data.business.vatNumber?.trim())) {
    appendLine(buffer, `VAT: ${sanitize(data.business.vatNumber ?? 'N/A')}`);
  }
  if (data.business.tinNumber) {
    appendLine(buffer, `TIN: ${sanitize(data.business.tinNumber)}`);
  }
  if (!thermal) appendLine(buffer);

  appendCmd(buffer, [0x1b, 0x61, 0x00]);
  const reference = sanitize(data.invoice.transactionNumber ?? data.invoice.id.slice(0, 8).toUpperCase());
  const date = new Date(data.invoice.createdAt).toLocaleString('en-GB');
  if (thermal) {
    wrapText(`${reference}  ${date}`, width).forEach(row => appendLine(buffer, row));
  } else {
    appendLine(buffer, `Receipt: ${reference}`);
    appendLine(buffer, `Date: ${date}`);
  }
  appendLine(buffer, `Cashier: ${sanitize(data.cashier.name)}`);
  if (data.customer?.name) appendLine(buffer, `Customer: ${sanitize(data.customer.name)}`);
  if (data.customer?.phone) appendLine(buffer, `Phone: ${sanitize(data.customer.phone)}`);

  if (!thermal) {
    appendLine(buffer, '-'.repeat(width));
    appendLine(buffer, [
      padRight('#', itemColumns.index), padRight('DESCRIPTION', itemColumns.item),
      padLeft('QTY', itemColumns.qty), padLeft('TOTAL', itemColumns.total),
    ].join(' '));
  }
  appendLine(buffer, '-'.repeat(width));

  if (thermal && (data.invoice.vatPence || data.invoice.discountPence)) {
    const note = 'Item amounts' + (data.invoice.vatPence ? ' incl. VAT' : '') + (data.invoice.discountPence ? ' before order discount' : '');
    wrapText(note, width).forEach(row => appendLine(buffer, row));
  }
  data.lines.forEach((line, index) => {
    if (thermal) {
      // The existing printer encoding is ASCII. Use x for the multiplication sign.
      const text = `${line.qtyLabel} x ${line.name}`;
      const amount = formatMoney(line.lineTotalPence, data.business.currency);
      const itemWidth = width - amount.length - 1;
      if (itemWidth > 0) {
        const [first, ...rest] = wrapText(text, itemWidth);
        appendLine(buffer, formatLine(first, amount, width));
        rest.forEach(row => appendLine(buffer, ' '.repeat(line.qtyLabel.length + 3) + row));
      } else {
        wrapText(text, width).forEach(row => appendLine(buffer, row));
        appendLine(buffer, amount);
      }
      if (line.detail) {
        const indent = ' '.repeat(Math.min(line.qtyLabel.length + 3, width - 1));
        wrapText(line.detail, width - indent.length).forEach(row => appendLine(buffer, indent + row));
      }
    } else {
      formatItemRow(index, line, data.business.currency, itemColumns).forEach(row => appendLine(buffer, row));
    }

    const discount = line.displayDiscountPence;
    if (!thermal && discount > 0) {
      wrapText(`Discount ${formatMoney(discount, data.business.currency)}`, noteWidth).forEach(
        (noteLine) => {
          appendLine(buffer, `    ${noteLine}`);
        }
      );
    }

    if (!thermal) appendLine(buffer);
  });

  appendLine(buffer, '-'.repeat(width));
  const receiptDiscount = data.invoice.receiptDiscountPence ?? (lineDiscountTotal + (data.invoice.discountPence ?? 0));
  if (thermal && receiptDiscount > 0) {
    appendLine(buffer, formatLine(data.invoice.vatPence ? 'Pre-discount excl. VAT' : 'Before discounts', formatMoney(data.invoice.subtotalPence + receiptDiscount, data.business.currency), width));
    appendLine(buffer, formatLine('Discount', '-' + formatMoney(receiptDiscount, data.business.currency), width));
  } else if (!thermal || data.invoice.vatPence || data.invoice.subtotalPence !== data.invoice.totalPence) {
    appendLine(buffer, formatLine('Net subtotal', formatMoney(data.invoice.subtotalPence, data.business.currency), width));
  }
  if (!thermal && lineDiscountTotal > 0) {
    appendLine(
      buffer,
      formatLine('Discounts applied', formatMoney(lineDiscountTotal, data.business.currency), width)
    );
  }
  if (!thermal && data.invoice.discountPence && data.invoice.discountPence > 0) {
    appendLine(
      buffer,
      formatLine('Order discount', formatMoney(data.invoice.discountPence, data.business.currency), width)
    );
  }
  if (data.business.vatEnabled) {
    appendLine(buffer, formatLine('VAT', formatMoney(data.invoice.vatPence, data.business.currency), width));
  }
  if (thermal) appendCmd(buffer, [0x1b, 0x45, 1]);
  appendLine(buffer, formatLine('TOTAL', formatMoney(data.invoice.totalPence, data.business.currency), width));

  if (thermal) appendCmd(buffer, [0x1b, 0x45, 0]);
  appendLine(buffer, '-'.repeat(width));
  if (thermal) {
    const labels: Record<string, string> = { CASH: 'Paid (cash)', CARD: 'Paid (card)', TRANSFER: 'Paid (bank transfer)', MOBILE_MONEY: 'Paid (MoMo)' };
    for (const payment of data.payments) {
      if (payment.amountPence <= 0 || !labels[payment.method]) continue;
      const momo = payment.method === 'MOBILE_MONEY';
      const pending = momo && !!pendingMomoReceipt({ invoiceStatus: data.invoice.paymentStatus ?? '', payments: [payment] }).label;
      if (!momo || !payment.status || payment.status === 'CONFIRMED' || pending) {
        const amount = formatMoney(payment.amountPence, data.business.currency) + (pending ? ' (pending)' : '');
        appendLine(buffer, formatLine(pending ? 'MoMo' : labels[payment.method], amount, width));
      }
      const details = [momo && payment.network, momo && payment.payerMsisdn, payment.reference && `Ref: ${payment.reference}`].filter(Boolean).join(' ');
      if (details) wrapText(details, width - 2).forEach(row => appendLine(buffer, '  ' + row));
    }
  } else {
    const cashPaid = data.payments
      .filter((payment) => payment.method === 'CASH')
      .reduce((sum, payment) => sum + payment.amountPence, 0);
    const cardPaid = data.payments
      .filter((payment) => payment.method === 'CARD')
      .reduce((sum, payment) => sum + payment.amountPence, 0);
    const transferPaid = data.payments
      .filter((payment) => payment.method === 'TRANSFER')
      .reduce((sum, payment) => sum + payment.amountPence, 0);
    const momoPaid = data.payments
      .filter((payment) => payment.method === 'MOBILE_MONEY')
      .reduce((sum, payment) => sum + payment.amountPence, 0);
    const momoPayments = data.payments.filter(
      (payment) => payment.method === 'MOBILE_MONEY' && payment.amountPence > 0
    );

    if (cashPaid > 0) {
      appendLine(buffer, formatLine('Paid (cash)', formatMoney(cashPaid, data.business.currency), width));
    }
    if (cardPaid > 0) {
      appendLine(buffer, formatLine('Paid (card)', formatMoney(cardPaid, data.business.currency), width));
      for (const payment of data.payments.filter((p) => p.method === 'CARD' && p.amountPence > 0 && p.reference)) {
        appendLine(buffer, `    Ref: ${sanitize(payment.reference ?? '')}`);
      }
    }
    if (transferPaid > 0) {
      appendLine(
        buffer,
        formatLine('Paid (Bank Transfer)', formatMoney(transferPaid, data.business.currency), width)
      );
      for (const payment of data.payments.filter((p) => p.method === 'TRANSFER' && p.amountPence > 0 && p.reference)) {
        appendLine(buffer, `    Ref: ${sanitize(payment.reference ?? '')}`);
      }
    }
    if (momoPaid > 0) {
      appendLine(buffer, formatLine('Paid (MoMo)', formatMoney(momoPaid, data.business.currency), width));
      for (const payment of momoPayments) {
        const details = `${payment.network ?? 'MOMO'} ${payment.payerMsisdn ?? ''}`.trim();
        if (details) appendLine(buffer, `    ${sanitize(details)}`);
        if (payment.reference) appendLine(buffer, `    Ref: ${sanitize(payment.reference)}`);
      }
    }
  }
  if (data.invoice.changeDuePence && data.invoice.changeDuePence > 0) {
    appendLine(
      buffer,
      formatLine('Change due', formatMoney(data.invoice.changeDuePence, data.business.currency), width)
    );
  }

  appendCmd(buffer, [0x1b, 0x61, 0x01]);
  if (!thermal) appendLine(buffer);
  appendLine(buffer, thermal ? 'Thank you for your business.' : 'Thank you for shopping with us.');
  appendCmd(buffer, [0x1b, 0x45, 0x00]);
  appendCmd(buffer, [0x1d, 0x56, 0x01]);

  return new Uint8Array(buffer);
}
