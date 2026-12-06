import Link from 'next/link';
import InlinePaymentForm from '@/components/InlinePaymentForm';
import { deletedSaleLabel, saleDeletionPreview } from '@/lib/food/sale-deletion';
import { isFoodBusiness } from '@/lib/food/business';
import { requireUser } from '@/lib/auth';
import { receivableCollectionBalance } from '@/lib/reports/receivables-balance';
import { prisma } from '@/lib/prisma';
import ReceiptClient from './ReceiptClient';
import { formatMixedUnit, getPrimaryPackagingUnit } from '@/lib/units';
import { amountLineVat } from '@/lib/food/amount-vat';
import { formatMoney } from '@/lib/format';
import { formatPlateDetail, parsePlateSnapshot } from '@/lib/food/plate';

export default async function ReceiptPage(props: { params: Promise<{ id: string }>; searchParams?: Promise<{ print?: string }> }) {
  const params = await props.params;
  const user = await requireUser();
  const invoice = await prisma.salesInvoice.findFirst({
    where: { id: params.id, businessId: user.businessId },
    select: {
      id: true,
      cashierUserId: true,
      createdAt: true,
      transactionNumber: true,
      subtotalPence: true,
      vatPence: true,
      totalPence: true,
      discountPence: true,
      cashReceivedPence: true,
      changeDuePence: true,
      paymentStatus: true,
      tillId: true,
      shift: { select: { status: true, tillId: true, till: { select: { name: true, active: true } } } },
      salesReturn: { select: { id: true, managerApprovalMode: true, reasonCode: true } },
      store: { select: { id: true, name: true } },
      cashierUser: { select: { name: true } },
      customer: { select: { name: true, phone: true } },
      business: {
        select: {
          id: true,
          name: true,
          currency: true,
          businessCategory: true,
          vatEnabled: true,
          vatNumber: true,
          receiptTemplate: true,
          printMode: true,
          printerName: true,
          tinNumber: true,
          phone: true,
          address: true,
          momoNumber: true,
          momoProvider: true
        }
      },
      payments: {
        select: {
          method: true,
          amountPence: true,
          status: true,
          reference: true,
          network: true,
          payerMsisdn: true,
          provider: true,
          receivedAt: true,
        }
      },
      lines: {
        select: {
          qtyInUnit: true,
          qtyBase: true,
          plateSnapshotJson: true,
          unitPricePence: true,
          lineTotalPence: true,
          lineSubtotalPence: true,
          lineDiscountPence: true,
          promoDiscountPence: true,
          product: {
            select: {
              name: true,
              vatRateBps: true,
              productUnits: {
                select: {
                  isBaseUnit: true,
                  conversionToBase: true,
                  unit: { select: { name: true, pluralName: true } }
                }
              }
            }
          }
        }
      }
    }
  });

  if (!invoice) {
    return <div className="card p-6">Receipt not found.</div>;
  }

  if (user.role === 'CASHIER' && invoice.cashierUserId !== user.id) {
    return <div className="card p-6">Receipt not found.</div>;
  }

  const lines = invoice.lines.map((line) => {
    const baseUnit = line.product.productUnits.find((unit) => unit.isBaseUnit);
    const packaging = getPrimaryPackagingUnit(
      line.product.productUnits.map((pu) => ({ conversionToBase: pu.conversionToBase, unit: pu.unit }))
    );
    const plate = parsePlateSnapshot(line.plateSnapshotJson);
    const qtyLabel = plate
      ? String(line.qtyInUnit)
      : formatMixedUnit({
          qtyBase: line.qtyBase,
          baseUnit: baseUnit?.unit.name ?? 'unit',
          baseUnitPlural: baseUnit?.unit.pluralName,
          packagingUnit: packaging?.unit.name,
          packagingUnitPlural: packaging?.unit.pluralName,
          packagingConversion: packaging?.conversionToBase
        });
    let displayDiscountPence = line.lineDiscountPence + line.promoDiscountPence;
    if (displayDiscountPence > 0 && plate?.customAmountPence !== undefined) {
      const subtotal = line.unitPricePence * line.qtyInUnit;
      const amount = plate.customAmountPence * line.qtyInUnit;
      const extras = subtotal - amount;
      const { net, vat } = amountLineVat(subtotal, amount, 0, line.product.vatRateBps);
      // Without extras, the original gross is recorded directly. With extras,
      // use the menu rate only if it reproduces the net recorded at checkout.
      if (extras === 0 || (line.product.vatRateBps > 0 && net === line.lineSubtotalPence && net < subtotal)) {
        displayDiscountPence = Math.max(0, net + vat - line.lineTotalPence);
      }
    }

    return {
      name: plate?.dishName ?? line.product.name,
      detail: plate ? formatPlateDetail(plate, (pence) => formatMoney(pence, invoice.business.currency)) : null,
      qtyLabel,
      unitPricePence: line.unitPricePence,
      lineTotalPence: line.lineTotalPence,
      displayDiscountPence
    };
  });

  const isReturned = Boolean(invoice.salesReturn) || ['RETURNED', 'VOID'].includes(invoice.paymentStatus);
  const canReturn = user.role !== 'CASHIER' && !isReturned;
  const salesListHref = user.role === 'CASHIER' ? '/my-sales' : '/sales';

  return (
    <ReceiptClient
      autoPrint={!isReturned && (await props.searchParams)?.print === '1'}
      business={{
        id: invoice.business.id,
        name: invoice.business.name,
        currency: invoice.business.currency,
        vatEnabled: invoice.business.vatEnabled,
        vatNumber: invoice.business.vatNumber,
        receiptTemplate: invoice.business.receiptTemplate,
        printMode: invoice.business.printMode,
        printerName: invoice.business.printerName,
        tinNumber: (invoice.business as any).tinNumber ?? null,
        phone: (invoice.business as any).phone ?? null,
        address: (invoice.business as any).address ?? null,
        momoNumber: (invoice.business as any).momoNumber ?? null,
        momoProvider: (invoice.business as any).momoProvider ?? null
      }}
      store={{ id: invoice.store.id, name: invoice.store.name }}
      cashier={{ name: invoice.cashierUser.name }}
      customer={invoice.customer ? { name: invoice.customer.name, phone: invoice.customer.phone } : null}
      invoice={{
        id: invoice.id,
        createdAt: invoice.createdAt.toISOString(),
        transactionNumber: invoice.transactionNumber,
        subtotalPence: invoice.subtotalPence,
        vatPence: invoice.vatPence,
        totalPence: invoice.totalPence,
        discountPence: invoice.discountPence,
        // Stored line and promotion discounts are net of VAT; the invoice field is order-only.
        receiptDiscountPence: invoice.lines.reduce((sum, line) =>
          sum + line.lineDiscountPence + line.promoDiscountPence, invoice.discountPence ?? 0),
        cashReceivedPence: invoice.cashReceivedPence ?? undefined,
        changeDuePence: invoice.changeDuePence ?? undefined,
        paymentStatus: invoice.paymentStatus,
      }}
      payments={invoice.payments.map((payment) => ({
        method: payment.method,
        amountPence: payment.amountPence,
        status: payment.status,
        reference: payment.reference,
        network: payment.network,
        payerMsisdn: payment.payerMsisdn,
        provider: payment.provider,
        receivedAt: payment.receivedAt.toISOString(),
      }))}
      lines={lines}
      canReturn={canReturn}
      mobileSaleActions={canReturn && (
        <>
          <Link className="btn-ghost text-xs" href={`/sales/amend/${invoice.id}`}>Amend</Link>
          {receivableCollectionBalance(invoice).collectablePence > 0 && (
            <InlinePaymentForm invoiceId={invoice.id}
              actorId={user.id} storeId={invoice.store.id}
              outstandingPence={receivableCollectionBalance(invoice).collectablePence}
              currency={invoice.business.currency} type="customer" returnTo="/sales" />
          )}
        </>
      )}
      deletePreview={user.role === 'OWNER' && !isReturned && isFoodBusiness(invoice.business.businessCategory)
        ? saleDeletionPreview(invoice, invoice.business.currency) : null}
      deletedLabel={deletedSaleLabel(invoice.salesReturn)}
      isReturned={isReturned}
      salesListHref={salesListHref}
    />
  );
}
