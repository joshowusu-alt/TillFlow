// Expected invoice and line values in minor units, checked against createSale in sales.test.ts.
export const receiptCases = {
  plain: { unit: 5750, lineDiscount: 0, orderDiscount: 0, lineTotal: 5750, net: 5750, vat: 0, total: 5750 },
  inclusive: { unit: 5750, lineDiscount: 0, orderDiscount: 0, lineTotal: 5750, net: 5000, vat: 750, total: 5750 },
  line: { unit: 5100, lineDiscount: 100, orderDiscount: 0, lineTotal: 5750, net: 5000, vat: 750, total: 5750 },
  order: { unit: 5100, lineDiscount: 0, orderDiscount: 100, lineTotal: 5865, net: 5000, vat: 750, total: 5750 },
  mixed: { unit: 5100, lineDiscount: 60, orderDiscount: 40, lineTotal: 5796, net: 5000, vat: 750, total: 5750 },
};
