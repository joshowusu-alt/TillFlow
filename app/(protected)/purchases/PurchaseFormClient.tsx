'use client';
import Link from 'next/link';

import BatchDateFields from '@/components/inventory/BatchDateFields';
import { readBatchDates } from '@/lib/inventory/batch-dates';
import { pricePurchaseLines, purchaseDiscountBps } from '@/lib/purchases/discounts';
import ProductIdentityFields from '@/components/products/ProductIdentityFields';
import { ProductMarginResult } from '@/components/products/ProductMarginPreview';

import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useFormStatus } from 'react-dom';
import { useSearchParams } from 'next/navigation';
import { checkSupplierInvoiceReferenceAction, createPurchaseAction } from '@/app/actions/purchases';
import { quickCreateProductAction } from '@/app/actions/products';
import ProductUnitPricingEditor, { type EditableProductUnitConfig } from '@/components/ProductUnitPricingEditor';
import { formatMoney, getCurrencySymbol } from '@/lib/format';
import { resolveEffectiveDefaultCostPence } from '@/lib/services/shared/product-unit-pricing';
import type { PurchaseCashSource } from '@/lib/services/purchase-funding';
import type { PaymentStatus } from '@/lib/services/shared';
import { creditPurchaseRequiresSupplier } from '@/lib/reliability/walkthrough-contracts';
import { formatMixedUnit, getPrimaryPackagingUnit } from '@/lib/units';
import CameraScanner from '@/app/(protected)/pos/components/CameraScanner';
import {
  PURCHASE_DRAFT_VERSION,
  getPurchaseDraftStorageKey,
  readOrCreatePurchaseOperationKey,
  readScopedPurchaseDraft,
  writeScopedPurchaseDraft,
  clearScopedPurchaseDraft,
} from '@/lib/purchases/purchase-draft';

type UnitDto = {
  id: string;
  name: string;
  pluralName?: string;
  conversionToBase: number;
  isBaseUnit: boolean;
  sellingPricePence?: number | null;
  defaultCostPence?: number | null;
};

type ProductDto = {
  id: string;
  name: string;
  barcode: string | null;
  additionalBarcodes?: string[];
  defaultCostBasePence: number;
  sellingPriceBasePence: number;
  vatRateBps: number;
  units: UnitDto[];
};

type SupplierDto = {
  id: string;
  name: string;
};

type PaymentMethod = 'CASH' | 'CARD' | 'TRANSFER';

type UnitOption = { id: string; name: string };

function buildDefaultUnitConfigs(units: UnitOption[]): EditableProductUnitConfig[] {
  return units[0]
    ? [
        {
          unitId: units[0].id,
          conversionToBase: 1,
          isBaseUnit: true,
        },
      ]
    : [];
}

type CartLine = {
  discountPercent?: string;
  id: string;
  productId: string;
  unitId: string;
  qtyInUnit: number;
  unitCostInput: string;
  productionDate?: string;
  expiryDate?: string;
};

type PurchaseDraft = {
  idempotencyKey?: string;
  purchaseDiscountPercent?: string;
  receiptDocumentType?: 'INVOICE' | 'DELIVERY_NOTE';
  version: 1;
  updatedAt: number;
  supplierId: string;
  supplierInvoiceNumber?: string;
  additionalCost?: string;
  additionalCostTreatment?: 'INVENTORY' | 'EXPENSE';
  additionalCostNote?: string;
  cart: CartLine[];
  paymentMethods: PaymentMethod[];
  cashPaid: string;
  cardPaid: string;
  transferPaid: string;
  paymentStatus: PaymentStatus;
  dueDate: string;
  cashSource?: PurchaseCashSource;
  cashHolderId?: string;
  fundingOwnerId?: string;
  tillId?: string;
  productId?: string;
  unitId?: string;
  qtyInput?: string;
  unitCostInput?: string;
  productionDate?: string;
  expiryDate?: string;
  qtyDrafts?: Record<string, string>;
  costDrafts?: Record<string, string>;
};

type OpenTillOption = { tillId: string; tillName: string; shiftId: string };

export default function PurchaseFormClient({
  businessId,
  actorId,
  storeId,
  products,
  suppliers,
  currency,
  units,
  vatEnabled,
  openTills = [],
  cashPeople = [],
}: {
  businessId: string;
  actorId: string;
  storeId: string;
  products: ProductDto[];
  suppliers: SupplierDto[];
  currency: string;
  units: UnitOption[];
  vatEnabled: boolean;
  openTills?: OpenTillOption[];
  photoOptional?: boolean;
  receiptPhotoRequired?: boolean;
  cashPeople?: { id: string; name: string; role: string; balancePence: number }[];
}) {
  const searchParams = useSearchParams();
  const draftStorageKey = getPurchaseDraftStorageKey(storeId);
  const scope = useMemo(() => ({ businessId, storeId, actorId, kind: 'full' as const }), [businessId, storeId, actorId]);
  const [draftReady, setDraftReady] = useState(false);
  const [draftProblem, setDraftProblem] = useState('');
  const restoringLine = useRef(false);
  const legacyRaw = useRef<string | null>(null);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);
  const [productOptions, setProductOptions] = useState<ProductDto[]>(products);
  const [supplierId, setSupplierId] = useState('');
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState('');
  const [purchaseDiscountPercent, setPurchaseDiscountPercent] = useState('');
  const [receiptDocumentType, setReceiptDocumentType] = useState<'INVOICE' | 'DELIVERY_NOTE'>('INVOICE');
  const [duplicateInvoice, setDuplicateInvoice] = useState<{ id: string; transactionNumber: string | null } | null>(null);
  const [additionalCost, setAdditionalCost] = useState('');
  const [additionalCostTreatment, setAdditionalCostTreatment] = useState<'INVENTORY' | 'EXPENSE'>('EXPENSE');
  const [additionalCostNote, setAdditionalCostNote] = useState('');
  const [productId, setProductId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [qtyInput, setQtyInput] = useState('');
  const [unitCostInput, setUnitCostInput] = useState('');
  const [productionDate, setProductionDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [lineError, setLineError] = useState<string | null>(null);
  const [unitCostTouched, setUnitCostTouched] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [costDrafts, setCostDrafts] = useState<Record<string, string>>({});
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>(['CASH']);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('UNPAID');
  const submittingRef = useRef(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [cashSource, setCashSource] = useState<PurchaseCashSource>('TILL');
  const [selectedTillId, setSelectedTillId] = useState(openTills.length === 1 ? openTills[0].tillId : '');
  const [cashHolderId, setCashHolderId] = useState('');
  const [fundingOwnerId, setFundingOwnerId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [cashPaid, setCashPaid] = useState('');
  const [cardPaid, setCardPaid] = useState('');
  const [transferPaid, setTransferPaid] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [barcodeLookup, setBarcodeLookup] = useState('');
  const [lookupCameraOpen, setLookupCameraOpen] = useState(false);
  const [quickCameraOpen, setQuickCameraOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddError, setQuickAddError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [quickName, setQuickName] = useState('');
  const [quickSku, setQuickSku] = useState('');
  const [quickBarcode, setQuickBarcode] = useState('');
  const quickIdentityRef = useRef<HTMLDivElement>(null);
  const [quickIdentityKey, setQuickIdentityKey] = useState(0);
  const [quickUnitConfigs, setQuickUnitConfigs] = useState<EditableProductUnitConfig[]>(() => buildDefaultUnitConfigs(units));
  const [quickSellPrice, setQuickSellPrice] = useState('');
  const [quickCost, setQuickCost] = useState('');
  const [quickVatRate, setQuickVatRate] = useState('0');
  const [productSearch, setProductSearch] = useState(''); // typeahead
  const [productDropdownOpen, setProductDropdownOpen] = useState(false);
  const productSearchRef = useRef<HTMLInputElement>(null);
  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return productOptions.slice(0, 30);
    const exact = productOptions.filter(p => [p.barcode, ...(p.additionalBarcodes ?? [])].some(code => code?.toLowerCase() === q));
    if (exact.length) return exact;
    return productOptions.filter(
      (p) => p.name.toLowerCase().includes(q) || (p.barcode ?? '').toLowerCase().includes(q) || p.additionalBarcodes?.some(code => code.toLowerCase().includes(q))
    ).slice(0, 30);
  }, [productSearch, productOptions]);

  const resetPurchaseForm = useCallback(() => {
    clearScopedPurchaseDraft(scope, idempotencyKey);
    setIdempotencyKey(crypto.randomUUID());
    setDraftNotice(null);
    setDraftProblem('');
    setSupplierId('');
    setProductId('');
    setUnitId('');
    setQtyInput('');
    setUnitCostInput('');
    setUnitCostTouched(false);
    setCart([]);
    setQtyDrafts({});
    setCostDrafts({});
    setPaymentMethods(['CASH']);
    setPaymentStatus('UNPAID');
    setDueDate('');
    setCashPaid('');
    setCardPaid('');
    setTransferPaid('');
    setSupplierInvoiceNumber(''); setAdditionalCost(''); setAdditionalCostNote(''); setAdditionalCostTreatment('EXPENSE'); setDuplicateInvoice(null);
    setPurchaseDiscountPercent(''); setReceiptDocumentType('INVOICE');
    setBarcodeLookup('');
    setProductSearch('');
    setProductDropdownOpen(false);
    setProductionDate(''); setExpiryDate('');
    setCashSource('TILL'); setCashHolderId(''); setFundingOwnerId('');
    setSelectedTillId(openTills.length === 1 ? openTills[0].tillId : '');
  }, [scope, idempotencyKey, openTills]);

  useEffect(() => {
    const requestedSupplierId = searchParams?.get('supplierId') ?? '';
    const validRequestedSupplierId = suppliers.some((supplier) => supplier.id === requestedSupplierId)
      ? requestedSupplierId
      : '';

    try {
      const scoped = readScopedPurchaseDraft<PurchaseDraft>(scope);
      const raw = scoped ? null : window.localStorage.getItem(draftStorageKey);
      legacyRaw.current = raw;
      if (!scoped && !raw) {
        if (validRequestedSupplierId) {
          setSupplierId(validRequestedSupplierId);
        }
        return;
      }
      const parsed = scoped?.data ?? JSON.parse(raw!) as Partial<PurchaseDraft>;
      if (parsed.version !== PURCHASE_DRAFT_VERSION) {
        setDraftProblem('This draft cannot be restored. Review it before starting another purchase.');
        return;
      }

      // A restored receipt is the same operation, even after a reload/new tab.
      // Only completion or an explicit discard should start a new identity.
      const restoredId = scoped?.id ?? parsed.idempotencyKey ?? readOrCreatePurchaseOperationKey(storeId);
      setIdempotencyKey(restoredId);

      const productById = new Map(productOptions.map((product) => [product.id, product]));
      const restoredCart = Array.isArray(parsed.cart)
        ? parsed.cart.filter((line) => {
            const product = productById.get(line.productId);
            return Boolean(product?.units.some((unit) => unit.id === line.unitId) && line.qtyInUnit > 0);
          })
        : [];
      const restoredMethods = Array.isArray(parsed.paymentMethods)
        ? parsed.paymentMethods.filter((method): method is PaymentMethod => ['CASH', 'CARD', 'TRANSFER'].includes(method))
        : [];

      setSupplierInvoiceNumber(parsed.supplierInvoiceNumber ?? ''); setAdditionalCost(parsed.additionalCost ?? ''); setAdditionalCostTreatment(parsed.additionalCostTreatment === 'INVENTORY' ? 'INVENTORY' : 'EXPENSE'); setAdditionalCostNote(parsed.additionalCostNote ?? '');
      setPurchaseDiscountPercent(parsed.purchaseDiscountPercent ?? ''); setReceiptDocumentType(parsed.receiptDocumentType === 'DELIVERY_NOTE' ? 'DELIVERY_NOTE' : 'INVOICE');
      if (Array.isArray(parsed.cart) && restoredCart.length !== parsed.cart.length) {
        setDraftProblem('Some draft items are no longer available. Review this draft before submitting.');
        return;
      }
      setSupplierId(typeof parsed.supplierId === 'string' ? parsed.supplierId : validRequestedSupplierId);
      setSelectedTillId(scoped?.tillId ?? parsed.tillId ?? (openTills.length === 1 ? openTills[0].tillId : ''));
      restoringLine.current = Boolean(parsed.productId);
      setProductId(parsed.productId ?? ''); setUnitId(parsed.unitId ?? '');
      setQtyInput(parsed.qtyInput ?? ''); setUnitCostInput(parsed.unitCostInput ?? '');
      setUnitCostTouched(Boolean(parsed.productId)); setProductionDate(parsed.productionDate ?? ''); setExpiryDate(parsed.expiryDate ?? '');
      setQtyDrafts(parsed.qtyDrafts ?? {}); setCostDrafts(parsed.costDrafts ?? {});
      setCart(restoredCart);
      setPaymentMethods(restoredMethods.length > 0 ? restoredMethods : ['CASH']);
      setPaymentStatus(
        parsed.paymentStatus && ['PAID', 'PART_PAID', 'UNPAID'].includes(parsed.paymentStatus)
          ? parsed.paymentStatus
          : 'UNPAID',
      );
      if (parsed.cashSource && ['TILL', 'BUSINESS_CASH', 'OWNER_LOAN', 'OWNER_CAPITAL'].includes(parsed.cashSource)) setCashSource(parsed.cashSource);
      setCashHolderId(parsed.cashHolderId ?? ''); setFundingOwnerId(parsed.fundingOwnerId ?? '');
      setDueDate(typeof parsed.dueDate === 'string' ? parsed.dueDate : '');
      setCashPaid(typeof parsed.cashPaid === 'string' ? parsed.cashPaid : '');
      setCardPaid(typeof parsed.cardPaid === 'string' ? parsed.cardPaid : '');
      setTransferPaid(typeof parsed.transferPaid === 'string' ? parsed.transferPaid : '');
      if (restoredCart.length > 0 || parsed.productId || parsed.supplierId || parsed.cashPaid || parsed.cardPaid || parsed.transferPaid) {
        setDraftNotice('Draft restored. You can continue this purchase after serving the customer.');
      }
    } catch {
      setDraftProblem('Draft storage could not be read. Your purchase has not been submitted.');
    } finally {
      setDraftReady(true);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  useEffect(() => {
    if (!draftReady || draftProblem) return;

    const hasDraft =
      supplierId || supplierInvoiceNumber || additionalCost || additionalCostNote ||
      cart.length > 0 ||
      cashPaid ||
      cardPaid ||
      transferPaid ||
      paymentStatus !== 'UNPAID' ||
      dueDate || productId || qtyInput || unitCostInput || purchaseDiscountPercent || selectedTillId !== (openTills.length === 1 ? openTills[0].tillId : '');

    try {
      if (!hasDraft && readScopedPurchaseDraft<PurchaseDraft>(scope)?.id !== idempotencyKey) {
        return;
      }
      const draft: PurchaseDraft = {
        idempotencyKey,
        version: PURCHASE_DRAFT_VERSION,
        updatedAt: Date.now(),
        supplierId, supplierInvoiceNumber, additionalCost, additionalCostTreatment, additionalCostNote, purchaseDiscountPercent, receiptDocumentType,
        cart,
        paymentMethods,
        cashPaid,
        cardPaid,
        transferPaid,
        paymentStatus,
        dueDate, cashSource, cashHolderId, fundingOwnerId,
        tillId: selectedTillId, productId, unitId, qtyInput, unitCostInput, productionDate, expiryDate, qtyDrafts, costDrafts,
      };
      if (!writeScopedPurchaseDraft(scope, idempotencyKey, selectedTillId, draft)) setDraftProblem('Could not save this draft on this device. Reopen the purchase before submitting.');
      else if (legacyRaw.current && localStorage.getItem(draftStorageKey) === legacyRaw.current) {
        localStorage.removeItem(draftStorageKey); legacyRaw.current = null;
      }
    } catch { setDraftProblem('Could not save this draft on this device.'); }
  }, [draftReady, draftProblem, scope, idempotencyKey, cardPaid, cart, cashPaid, dueDate, paymentMethods, paymentStatus, supplierId, transferPaid, cashSource, cashHolderId, fundingOwnerId, supplierInvoiceNumber, additionalCost, additionalCostTreatment, additionalCostNote, purchaseDiscountPercent, receiptDocumentType, selectedTillId, productId, unitId, qtyInput, unitCostInput, productionDate, expiryDate, qtyDrafts, costDrafts, draftStorageKey, openTills]);

  useEffect(() => {
    if (!draftReady) return;
    const hasUnsavedPurchase =
      cart.length > 0 ||
      supplierInvoiceNumber || additionalCost || additionalCostNote ||
      supplierId ||
      cashPaid ||
      cardPaid ||
      transferPaid ||
      paymentStatus !== 'UNPAID' ||
      dueDate;
    if (!hasUnsavedPurchase) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (submittingRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [draftReady, cardPaid, cart.length, cashPaid, dueDate, paymentStatus, supplierId, transferPaid, supplierInvoiceNumber, additionalCost, additionalCostNote]);

  // Keep productSearch display in sync when productId changes programmatically
  useEffect(() => {
    const p = productOptions.find((x) => x.id === productId);
    if (p && productSearch === '') setProductSearch(p.name);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  const selectedProduct = useMemo(
    () => productOptions.find((product) => product.id === productId),
    [productOptions, productId]
  );
  const unitsForProduct = selectedProduct?.units ?? [];
  const selectedUnit = unitsForProduct.find((unit) => unit.id === unitId);
  const hasMultipleUnits = unitsForProduct.length > 1;
  const baseUnit = unitsForProduct.find((u) => u.isBaseUnit);
  const packUnit = unitsForProduct.find((u) => !u.isBaseUnit && u.conversionToBase > 1);
  const isPackMode = selectedUnit ? selectedUnit.conversionToBase > 1 : false;
  const qtyNumber = Math.max(0, Math.floor(Number(qtyInput) || 0));

  const parseCurrencyToPence = (value: string) => {
    const trimmed = value.replace(/,/g, '').trim();
    if (!trimmed) return 0;
    const parsed = Number(trimmed);
    return Number.isNaN(parsed) ? 0 : Math.round(parsed * 100);
  };

  // When product/unit changes, default to pack unit if available
  useEffect(() => {
    if (!selectedProduct) return;
    if (restoringLine.current) { restoringLine.current = false; return; }
    const pack = selectedProduct.units.find((u) => !u.isBaseUnit && u.conversionToBase > 1);
    if (pack && unitId !== pack.id && !cart.length) {
      setUnitId(pack.id);
      setUnitCostTouched(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProduct?.id]);

  useEffect(() => {
    if (!selectedProduct || !selectedUnit) return;
    if (unitCostTouched) return;
    const resolvedCost = resolveEffectiveDefaultCostPence(selectedProduct, selectedUnit);
    setUnitCostInput((resolvedCost / 100).toFixed(2));
  }, [selectedProduct, selectedUnit, unitCostTouched]);

  const resetQuickForm = () => {
    setQuickName('');
    setQuickSku('');
    setQuickBarcode('');
    setQuickIdentityKey(current => current + 1);
    setQuickUnitConfigs(buildDefaultUnitConfigs(units));
    setQuickSellPrice('');
    setQuickCost('');
    setQuickVatRate('0');
  };

  const openQuickAdd = (barcode?: string) => {
    setQuickAddOpen(true);
    setQuickAddError(null);
    if (barcode) {
      setQuickBarcode(barcode);
    }
  };

  const handleBarcodeLookup = (codeOverride?: string) => {
    const code = (codeOverride ?? barcodeLookup).trim();
    if (!code) return;
    const match = productOptions.find((product) => product.barcode === code || product.additionalBarcodes?.includes(code));
    if (match) {
      setProductId(match.id);
      setProductSearch(match.name);
      const baseUnit = match.units.find((unit) => unit.isBaseUnit) ?? match.units[0];
      setUnitId(baseUnit?.id ?? '');
      setQtyInput('1');
      setUnitCostTouched(false);
      setBarcodeLookup('');
      setQuickAddOpen(false);
      setQuickAddError(null);
    } else {
      openQuickAdd(code);
      setQuickAddError('No product found for that barcode. You can create a new one below.');
    }
  };

  const handleQuickCreate = async () => {
    setQuickAddError(null);
    if (!quickName.trim()) {
      setQuickAddError('Please enter a product name.');
      return;
    }
    const quickBaseUnit = quickUnitConfigs.find((config) => config.isBaseUnit);
    const firstNonBase = quickUnitConfigs.find((config) => !config.isBaseUnit);
    if (!quickBaseUnit?.unitId) {
      setQuickAddError('Please configure a base unit.');
      return;
    }
    const selling = parseCurrencyToPence(quickSellPrice);
    const cost = parseCurrencyToPence(quickCost);
    if (selling <= 0 || cost <= 0) {
      setQuickAddError('Please enter both the selling price and cost.');
      return;
    }
    setIsCreating(true);
    try {
      const result = await quickCreateProductAction({
        name: quickName.trim(),
        publisher: quickIdentityRef.current?.querySelector<HTMLInputElement>('[name=publisher]')?.value,
        edition: quickIdentityRef.current?.querySelector<HTMLInputElement>('[name=edition]')?.value,
        attributesJson: quickIdentityRef.current?.querySelector<HTMLInputElement>('[name=attributesJson]')?.value,
        additionalBarcodes: quickIdentityRef.current?.querySelector<HTMLInputElement>('[name=additionalBarcodes]')?.value.split('\n').filter(Boolean),
        sku: quickSku.trim() || null,
        barcode: quickBarcode.trim() || null,
        sellingPriceBasePence: selling,
        defaultCostBasePence: cost,
        vatRateBps: Math.max(0, parseInt(quickVatRate, 10) || 0),
        baseUnitId: quickBaseUnit.unitId,
        packagingUnitId: firstNonBase?.unitId ?? null,
        packagingConversion: firstNonBase?.conversionToBase ?? 0,
        unitConfigs: quickUnitConfigs,
      });
      if (!result || !result.success) throw new Error(result?.error ?? 'Unable to create product.');
      const created = { ...result.data, name: `${result.data.name} · ${result.data.barcode || 'No barcode'} · ${formatMoney(result.data.sellingPriceBasePence, currency)}` };
      setProductOptions((prev) => [...prev, created]);
      setProductId(created.id);
      setProductSearch(created.name);
      const baseUnit = created.units.find((unit) => unit.isBaseUnit) ?? created.units[0];
      setUnitId(baseUnit?.id ?? '');
      setUnitCostTouched(false);
      setQtyInput('1');
      setUnitCostInput((created.defaultCostBasePence / 100).toFixed(2));
      setQuickAddOpen(false);
      setQuickAddError(null);
      resetQuickForm();
      setBarcodeLookup('');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to create product.';
      setQuickAddError(message);
    } finally {
      setIsCreating(false);
    }
  };

  const addToCart = () => {
    if (!productId || !unitId) return;
    const qty = Math.floor(Number(qtyInput));
    if (!Number.isFinite(qty) || qty <= 0) return;
    const dates = readBatchDates(productionDate, expiryDate);
    if (!dates.ok) {
      setLineError(dates.message);
      return;
    }
    setLineError(null);
    const defaultCost =
      selectedProduct && selectedUnit
        ? ((resolveEffectiveDefaultCostPence(selectedProduct, selectedUnit) / 100).toFixed(2))
        : '0';
    const costValue = unitCostInput.trim() ? unitCostInput : defaultCost;
    const id = `${productId}:${unitId}:${productionDate}:${expiryDate}`;
    setCart((prev) => {
      const existing = prev.find((line) => line.id === id);
      if (existing) {
        return prev.map((line) =>
          line.id === id
            ? {
                ...line,
                qtyInUnit: line.qtyInUnit + qty,
                unitCostInput: unitCostInput.trim() ? costValue : line.unitCostInput,
                productionDate,
                expiryDate,
              }
            : line
        );
      }
      return [
        ...prev,
        {
          id,
          productId,
          unitId,
          qtyInUnit: qty,
          unitCostInput: costValue,
          productionDate,
          expiryDate,
        }
      ];
    });
    setQtyInput('1');
    setProductionDate('');
    setExpiryDate('');
  };

  const updateLine = (lineId: string, patch: Partial<CartLine>) => {
    setCart((prev) => prev.map((line) => (line.id === lineId ? { ...line, ...patch } : line)));
  };

  const removeLine = (lineId: string) => {
    setCart((prev) => prev.filter((line) => line.id !== lineId));
    setQtyDrafts((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
    setCostDrafts((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
  };

  const discountPricing = useMemo(() => {
    try { return { lines: pricePurchaseLines(cart.map(line => ({ qtyInUnit: line.qtyInUnit, unitCostPence: parseCurrencyToPence(line.unitCostInput), discountBps: purchaseDiscountBps(line.discountPercent) })), purchaseDiscountBps(purchaseDiscountPercent)), error: '' }; }
    catch (error) { return { lines: [], error: error instanceof Error ? error.message : 'Review purchase discounts.' }; }
  }, [cart, purchaseDiscountPercent]);
  const cartDetails = useMemo(() => {
    return cart
      .map((line, index) => {
        const product = productOptions.find((item) => item.id === line.productId);
        const unit = product?.units.find((item) => item.id === line.unitId);
        if (!product || !unit) return null;
        const qtyBase = line.qtyInUnit * unit.conversionToBase;
        const unitCostPence = parseCurrencyToPence(line.unitCostInput);
        const lineSubtotal = discountPricing.lines[index]?.netPence ?? unitCostPence * line.qtyInUnit;
        const lineVat = vatEnabled ? Math.round((lineSubtotal * product.vatRateBps) / 10000) : 0;
        const lineTotal = lineSubtotal + lineVat;
        const baseUnit = product.units.find((item) => item.isBaseUnit);
        const packaging = getPrimaryPackagingUnit(
          product.units.map((item) => ({ conversionToBase: item.conversionToBase, unit: item }))
        );
        const qtyLabel = formatMixedUnit({
          qtyBase,
          baseUnit: baseUnit?.name ?? 'unit',
          baseUnitPlural: baseUnit?.pluralName,
          packagingUnit: packaging?.unit.name,
          packagingUnitPlural: packaging?.unit.pluralName,
          packagingConversion: packaging?.conversionToBase
        });
        return {
          ...line,
          product,
          unit,
          qtyLabel,
          unitCostPence,
          lineSubtotal,
          lineVat,
          lineTotal
        };
      })
      .filter(Boolean) as Array<
      CartLine & {
        product: ProductDto;
        unit: UnitDto;
        qtyLabel: string;
        unitCostPence: number;
        lineSubtotal: number;
        lineVat: number;
        lineTotal: number;
      }
    >;
  }, [cart, productOptions, vatEnabled, discountPricing]);

  const totals = cartDetails.reduce(
    (acc, line) => {
      acc.subtotal += line.lineSubtotal;
      acc.vat += line.lineVat;
      acc.total += line.lineTotal;
      return acc;
    },
    { subtotal: 0, vat: 0, total: 0 }
  );

  const goodsTotal = totals.total;
  const extraCostPence = parseCurrencyToPence(additionalCost);
  totals.total += extraCostPence;
  const baseCount = cartDetails.reduce((sum, line) => sum + line.qtyInUnit * line.unit.conversionToBase, 0);

  const hasMethod = (method: PaymentMethod) => paymentMethods.includes(method);
  const cashPaidPence = paymentStatus !== 'UNPAID' && hasMethod('CASH') ? parseCurrencyToPence(cashPaid) : 0;
  const cardPaidPence = paymentStatus !== 'UNPAID' && hasMethod('CARD') ? parseCurrencyToPence(cardPaid) : 0;
  const transferPaidPence = paymentStatus !== 'UNPAID' && hasMethod('TRANSFER') ? parseCurrencyToPence(transferPaid) : 0;
  const totalPaid = cashPaidPence + cardPaidPence + transferPaidPence;
  const overpay = totals.total > 0 && totalPaid > totals.total;
  const effectivePaid = paymentStatus === 'PAID' && totalPaid === 0 ? totals.total : totalPaid;
  const supplierRequired = creditPurchaseRequiresSupplier(paymentStatus, effectivePaid, totals.total);
  const missingRequiredSupplier = supplierRequired && !supplierId;
  const saveProblem = !draftReady ? 'Restoring draft…'
    : draftProblem || (cart.length === 0 ? 'Add an item to the purchase.'
      : overpay ? 'Reduce the payment to the purchase total.'
      : missingRequiredSupplier ? 'Choose a supplier for the amount owing.'
      : paymentStatus === 'PAID' && totalPaid !== totals.total ? 'Enter the full payment amount.'
      : paymentStatus === 'PART_PAID' && (totalPaid <= 0 || totalPaid >= totals.total) ? 'Enter the part-payment amount.'
      : cashPaidPence > 0 && cashSource === 'TILL' && !selectedTillId ? 'Choose an open till or another cash source.'
      : cashPaidPence > 0 && cashSource === 'BUSINESS_CASH' && !cashHolderId ? 'Choose who holds the business cash.'
      : cashPaidPence > 0 && cashSource.startsWith('OWNER_') && !fundingOwnerId ? 'Choose the owner providing the money.'
      : discountPricing.error || '');

  const togglePaymentMethod = (method: PaymentMethod) => {
    const exists = paymentMethods.includes(method);
    let next = exists
      ? paymentMethods.filter((current) => current !== method)
      : [...paymentMethods, method];
    if (next.length === 0) {
      next = ['CASH'];
    }
    if (!next.includes(method) && exists) {
      if (method === 'CASH') setCashPaid('');
      if (method === 'CARD') setCardPaid('');
      if (method === 'TRANSFER') setTransferPaid('');
    }
    setPaymentMethods(next);
  };

  const discardDraft = () => {
    resetPurchaseForm();
  };

  return (
    <div className="mt-4 space-y-6">
      {draftProblem ? <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{draftProblem}</div> : null}
      {draftNotice ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="font-semibold">Purchase draft restored</div>
              <div className="mt-0.5 text-emerald-800/80">{draftNotice}</div>
            </div>
            <button
              type="button"
              className="rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs font-semibold text-emerald-900 transition hover:bg-emerald-100"
              onClick={discardDraft}
            >
              Discard draft
            </button>
          </div>
        </div>
      ) : null}
      <div className="rounded-xl border border-black/10 bg-white/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs uppercase tracking-[0.2em] text-black/40">Quick add product</div>
          </div>
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={() => (quickAddOpen ? setQuickAddOpen(false) : openQuickAdd(barcodeLookup.trim()))}
          >
            {quickAddOpen ? 'Hide' : 'New product'}
          </button>
        </div>
        {quickAddOpen ? (
          <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <div>
              <label className="label">Name</label>
              <input className="input" value={quickName} onChange={(e) => setQuickName(e.target.value)} />
            </div>
            <div>
              <label className="label">Barcode — USB/Bluetooth reader or typing</label>
              <div className="relative">
                <input aria-label="New product barcode — scan with USB/Bluetooth reader" onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} placeholder="Click here, then scan with your reader" className="input pr-11" value={quickBarcode} onChange={(e) => setQuickBarcode(e.target.value)} />
                <button
                  type="button"
                  onClick={() => setQuickCameraOpen(true)}
                  className="absolute inset-y-0 right-2 flex items-center px-1 text-black/40 hover:text-accent transition"
                  aria-label="Scan barcode with camera"
                  title="Scan with camera"
                >
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                </button>
              </div>
            </div>
            <div>
              <label className="label">Selling Price ({getCurrencySymbol(currency)})</label>
              <input
                className="input"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={quickSellPrice}
                onChange={(e) => setQuickSellPrice(e.target.value)}
              />
            </div>
            <details className="sm:col-span-2 xl:col-span-3 rounded-xl border p-4"><summary className="cursor-pointer text-sm font-semibold">Stock unit and packs</summary>
              <ProductUnitPricingEditor
                units={units}
                currencySymbol={getCurrencySymbol(currency)}
                basePricePence={parseCurrencyToPence(quickSellPrice)}
                baseCostPence={parseCurrencyToPence(quickCost)}
                fieldName="purchaseQuickAddUnitConfigsJson"
                initialConfigs={quickUnitConfigs}
                onConfigsChange={setQuickUnitConfigs}
              />
            </details>
            <div>
              <label className="label">Cost per item ({getCurrencySymbol(currency)})</label>
              <input
                className="input"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={quickCost}
                onChange={(e) => setQuickCost(e.target.value)}
              />
            </div>
            <div>
              <label className="label">VAT Rate (bps)</label>
              <input
                className="input"
                type="number"
                min={0}
                value={quickVatRate}
                onChange={(e) => setQuickVatRate(e.target.value)}
              />
            </div>
            <details className="sm:col-span-2 xl:col-span-3 rounded-xl border p-4"><summary className="cursor-pointer text-sm font-semibold">More product details (optional)</summary><div className="mt-4 grid gap-4 sm:grid-cols-2">            <div>
              <label className="label">Internal product code (optional)</label>
              <input className="input" value={quickSku} onChange={(e) => setQuickSku(e.target.value)} />
            </div>
<div ref={quickIdentityRef} key={quickIdentityKey}><ProductIdentityFields /></div></div></details>
            {quickAddError ? (
              <div className="rounded-xl border border-rose/30 bg-rose/10 px-3 py-2 text-sm text-rose sm:col-span-2 xl:col-span-3">
                {quickAddError}
              </div>
            ) : null}
            <div className="flex flex-col gap-3 sm:col-span-2 sm:flex-row xl:col-span-3">
              <ProductMarginResult currency={currency} cost={parseCurrencyToPence(quickCost) / 100} sell={parseCurrencyToPence(quickSellPrice) / 100} />
              <button type="button" className="btn-primary w-full sm:w-auto" onClick={handleQuickCreate} disabled={isCreating}>
                {isCreating ? 'Creating...' : 'Create product'}
              </button>
              <button
                type="button"
                className="btn-ghost w-full sm:w-auto"
                onClick={() => {
                  setQuickAddOpen(false);
                  setQuickAddError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <form action={async data => {
        if (submittingRef.current || !draftReady || draftProblem) return;
        try {
          if (readScopedPurchaseDraft<PurchaseDraft>(scope)?.id !== idempotencyKey) { setSubmitError('Draft not saved on this device. Reopen the purchase before submitting.'); return; }
        } catch { setSubmitError('Draft storage unavailable. Reopen the purchase before submitting.'); return; }
        submittingRef.current = true;
        setSubmitError(null);
        try { const result = await createPurchaseAction(data); if (result && !result.success) { setSubmitError(result.error); submittingRef.current = false; } }
        catch (error) {
          if (error && typeof error === 'object' && 'digest' in error && String(error.digest).startsWith('NEXT_REDIRECT')) throw error;
          submittingRef.current = false;
          setSubmitError('Could not confirm the purchase. Keep this draft and retry with the same details.');
        }
      }} className="space-y-6 max-md:pb-32">
        {submitError ? <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">{submitError}</div> : null}
        <input type="hidden" name="storeId" value={storeId} />
        <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
        <input type="hidden" name="cart" value={JSON.stringify(cart)} />
        <input type="hidden" name="cashPaid" value={Math.max(0, cashPaidPence)} />
        <input type="hidden" name="cardPaid" value={Math.max(0, cardPaidPence)} />
        <input type="hidden" name="transferPaid" value={Math.max(0, transferPaidPence)} />
        {paymentStatus !== 'UNPAID' && cashSource === 'TILL' && openTills.length === 1 && selectedTillId === openTills[0].tillId ? <input type="hidden" name="tillId" value={selectedTillId} /> : null}

        <div className="rounded-2xl border border-black/5 bg-black/[0.02] p-4 sm:p-5">
          <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="text-xs uppercase tracking-[0.2em] text-black/40">Add items</div>
            </div>
            <div className="text-xs text-black/45">{cart.length} line{cart.length === 1 ? '' : 's'} in cart</div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <div className="sm:col-span-2 xl:col-span-2">
            <label className="label" htmlFor="purchase-barcode-lookup">Scan with USB/Bluetooth reader</label>
            <div className="relative">
              <input
                className="input pr-11"
                id="purchase-barcode-lookup"
                autoComplete="off"
                value={barcodeLookup}
                onChange={(event) => setBarcodeLookup(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    handleBarcodeLookup();
                  }
                }}
                placeholder="Click here, scan a barcode, then Enter"
              />
              <button
                type="button"
                onClick={() => setLookupCameraOpen(true)}
                className="absolute inset-y-0 right-2 flex items-center px-1 text-black/40 hover:text-accent transition"
                aria-label="Scan barcode with camera"
                title="Scan with camera"
              >
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </button>
            </div>
            </div>
            <div className="flex items-end">
            <button
              type="button"
              className="btn-secondary w-full"
              onClick={() => {
                if (barcodeLookup.trim()) {
                  handleBarcodeLookup();
                } else {
                  openQuickAdd();
                }
              }}
            >
              Find / Add
            </button>
            </div>
            <div>
            <label className="label">Supplier{supplierRequired ? ' (required for unpaid purchases)' : ''}</label>
            <select
              className="input"
              name="supplierId"
              value={supplierId}
              required={supplierRequired}
              onChange={(e) => setSupplierId(e.target.value)}
            >
              <option value="">{supplierRequired ? 'Select a supplier' : 'No supplier selected'}</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </select>
            {missingRequiredSupplier ? (
              <p className="mt-1 flex items-center gap-1 text-xs text-amber-700">
                <svg className="h-3 w-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" /></svg>
                Credit purchases require a supplier.
              </p>
            ) : !supplierId ? (
              <p className="mt-1 flex items-center gap-1 text-xs text-amber-700">
                <svg className="h-3 w-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" /></svg>
                No supplier selected.
              </p>
            ) : null}
            </div>
            <div className="sm:col-span-2 xl:col-span-1">
            <label className="label">Product</label>
            <div className="relative">
              <input
                ref={productSearchRef}
                className="input"
                value={productSearch}
                onChange={(e) => {
                  setProductSearch(e.target.value);
                  setProductDropdownOpen(true);
                }}
                onFocus={() => setProductDropdownOpen(true)}
                onBlur={() => setTimeout(() => setProductDropdownOpen(false), 200)}
                placeholder="Type to search product…"
                autoComplete="off"
              />
              {productDropdownOpen && (
                <div className="fixed inset-x-3 top-[calc(env(safe-area-inset-top,0px)+1rem)] z-40 max-h-[min(22rem,calc(var(--visual-viewport-height)-2rem))] overflow-auto rounded-2xl border border-black/10 bg-white shadow-2xl sm:absolute sm:inset-x-auto sm:top-auto sm:mt-1 sm:max-h-64 sm:w-full sm:rounded-xl sm:shadow-xl">
                  {filteredProducts.length === 0 ? (
                    <div className="px-4 py-3 text-sm text-black/50">No products match &ldquo;{productSearch}&rdquo;</div>
                  ) : (
                    filteredProducts.map((product) => (
                      <button
                        key={product.id}
                        type="button"
                        className={`w-full px-4 py-2.5 text-left text-sm transition-colors hover:bg-accentSoft active:bg-blue-100 ${productId === product.id ? 'bg-accentSoft/50 font-semibold' : ''}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setProductId(product.id);
                          const base = product.units.find((u) => u.isBaseUnit) ?? product.units[0];
                          setUnitId(base?.id ?? '');
                          setQtyInput('1');
                          setUnitCostTouched(false);
                          setUnitCostInput('');
                          setProductSearch(product.name);
                          setProductDropdownOpen(false);
                        }}
                      >
                        <span className="truncate">{product.name}</span>
                        {product.barcode && (
                          <span className="ml-2 text-xs text-black/40 font-mono">{product.barcode}</span>
                        )}
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
          <div className="sm:col-span-2 xl:col-span-3">
            <label className="label">Purchase in</label>
            {hasMultipleUnits ? (
              <div className="mt-1 flex flex-wrap gap-2">
                {unitsForProduct.map((unit) => (
                  <button
                    key={unit.id}
                    type="button"
                    onClick={() => {
                      setUnitId(unit.id);
                      setUnitCostTouched(false);
                      setUnitCostInput('');
                    }}
                    className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${
                      unitId === unit.id
                        ? 'bg-emerald-600 text-white'
                        : 'bg-black/5 text-black/60 hover:bg-black/10'
                    }`}
                  >
                    {unit.conversionToBase > 1 ? `Pack/Carton (${unit.conversionToBase} ${baseUnit?.name ?? 'units'})` : unit.name}
                  </button>
                ))}
              </div>
            ) : (
              <div className="mt-1 rounded-xl border border-black/10 bg-white px-3 py-2 text-sm">
                {selectedUnit?.name ?? 'Unit'}
              </div>
            )}
            {isPackMode && packUnit ? (
              <div className="mt-1 text-xs text-black/50">
                1 {packUnit.name} = {packUnit.conversionToBase} {baseUnit?.pluralName ?? baseUnit?.name ?? 'units'}
              </div>
            ) : null}
          </div>
          <div>
            <label className="label" htmlFor="purchase-quantity">
              Quantity ({isPackMode ? `packs` : selectedUnit?.name ?? 'units'})
            </label>
            <input
              className="input"
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              id="purchase-quantity"
              value={qtyInput}
              onChange={(event) => setQtyInput(event.target.value)}
            />
            {selectedUnit && selectedUnit.conversionToBase > 1 && qtyNumber > 0 ? (
              <div className="mt-1 text-xs font-medium text-emerald-700">
                Will add {qtyNumber * selectedUnit.conversionToBase} {baseUnit?.pluralName ?? baseUnit?.name ?? 'units'} to inventory
                <span className="text-black/40 ml-1">({qtyNumber} × {selectedUnit.conversionToBase})</span>
              </div>
            ) : qtyNumber > 0 ? (
              <div className="mt-1 text-xs font-medium text-emerald-700">
                Total units added: {qtyNumber}
              </div>
            ) : null}
          </div>
          <div>
            <label className="label" htmlFor="purchase-unit-cost">{isPackMode ? 'Cost per pack' : `Cost per ${selectedUnit?.name ?? 'unit'}`}</label>
            <input
              className="input"
              type="number"
              min={0}
              step="0.01"
              inputMode="decimal"
              id="purchase-unit-cost"
              value={unitCostInput}
              onChange={(event) => {
                setUnitCostInput(event.target.value);
                setUnitCostTouched(true);
              }}
              placeholder="e.g., 12.50"
            />
            {selectedUnit && selectedUnit.conversionToBase > 1 && unitCostInput ? (
              <div className="mt-1 text-xs text-black/60">
                {formatMoney(parseCurrencyToPence(unitCostInput), currency)} per pack
                {' · ≈ '}
                {formatMoney(Math.round(parseCurrencyToPence(unitCostInput) / selectedUnit.conversionToBase), currency)} per {baseUnit?.name ?? 'unit'}
              </div>
            ) : null}
          </div>
          <details className="min-w-0 sm:col-span-2 xl:col-span-3"><summary className="cursor-pointer text-xs font-semibold">Item dates (optional)</summary>
            <BatchDateFields
              idPrefix="purchase-line"
              productionDate={productionDate}
              expiryDate={expiryDate}
              onProductionDate={setProductionDate}
              onExpiryDate={setExpiryDate}
            />
          </details>
          {lineError ? <p role="alert" className="mt-2 text-sm text-red-700">{lineError}</p> : null}
          <div className="flex items-end">
            <button type="button" className="btn-primary w-full" onClick={addToCart} disabled={!selectedProduct || !selectedUnit || qtyNumber <= 0}>
              Add line
            </button>
          </div>
        </div>
        </div>

        <div className="card p-4 sm:p-5">
          <div className="text-xs uppercase tracking-[0.2em] text-black/40">Purchase cart</div>
          {cartDetails.length === 0 ? (
            <div className="mt-3 text-sm text-black/50">No items yet.</div>
          ) : (
            <>
              <div className="mt-3 space-y-3 lg:hidden">
                {cartDetails.map((line) => (
                  <div key={line.id} className="rounded-2xl border border-black/5 bg-white px-4 py-4 shadow-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-semibold text-ink">{line.product.name}</div>
                        <div className="mt-1 text-xs text-black/50">{line.qtyLabel}</div>
                      </div>
                      <button type="button" className="btn-ghost text-xs" onClick={() => removeLine(line.id)}>
                        Remove
                      </button>
                    </div>

                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="label">Qty</label>
                        <input
                          className="input"
                          type="number"
                          min={1}
                          step={1}
                          inputMode="numeric"
                          value={qtyDrafts[line.id] ?? String(line.qtyInUnit)}
                          onChange={(event) => {
                            const value = event.target.value;
                            setQtyDrafts((prev) => ({ ...prev, [line.id]: value }));
                          }}
                          onBlur={() => {
                            const draft = qtyDrafts[line.id];
                            if (draft === undefined) return;
                            const parsed = Number(draft);
                            if (!Number.isFinite(parsed) || parsed <= 0) {
                              removeLine(line.id);
                              return;
                            }
                            updateLine(line.id, { qtyInUnit: Math.floor(parsed) });
                          }}
                          onFocus={(event) => event.currentTarget.select()}
                        />
                      </div>
                      <div>
                        <label className="label">Unit cost</label>
                        <input
                          className="input"
                          type="number"
                          min={0}
                          step="0.01"
                          inputMode="decimal"
                          value={costDrafts[line.id] ?? line.unitCostInput}
                          onChange={(event) => {
                            const value = event.target.value;
                            setCostDrafts((prev) => ({ ...prev, [line.id]: value }));
                          }}
                          onBlur={() => {
                            const draft = costDrafts[line.id];
                            if (draft === undefined) return;
                            updateLine(line.id, { unitCostInput: draft });
                          }}
                          onFocus={(event) => event.currentTarget.select()}
                        />
                        <div className="mt-1 text-xs text-black/50">
                          {formatMoney(line.unitCostPence, currency)} per {line.unit.name}
                          {line.unit.conversionToBase > 1 ? (
                            <> · {formatMoney(Math.round(line.unitCostPence / line.unit.conversionToBase), currency)} per {line.product.units.find((u) => u.isBaseUnit)?.name ?? 'unit'}</>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    <div className="mt-4 min-w-0">
                      <BatchDateFields
                        idPrefix={`purchase-cart-${line.id}`}
                        productionDate={line.productionDate ?? ''}
                        expiryDate={line.expiryDate ?? ''}
                        onProductionDate={(value) => updateLine(line.id, { productionDate: value })}
                        onExpiryDate={(value) => updateLine(line.id, { expiryDate: value })}
                      />
                    </div>

                    <div className="mt-4 rounded-xl border border-black/5 bg-black/[0.02] px-3 py-2 text-sm">
                      <label className="label">Item discount (%)<input className="input mb-2" type="number" min="0" max="100" step="0.01" value={line.discountPercent ?? ''} onChange={event=>updateLine(line.id,{discountPercent:event.target.value})} /></label>
                      <span className="text-black/50">Line total</span>
                      <span className="ml-2 font-semibold text-ink">{formatMoney(line.lineTotal, currency)}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="responsive-table-shell mt-3 hidden lg:block">
                <table className="table w-full border-separate border-spacing-y-2">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Qty</th>
                  <th>Unit Cost</th>
                  <th>Total</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {cartDetails.map((line) => (
                  <tr key={line.id} className="rounded-xl bg-white">
                    <td className="min-w-0 px-3 py-3 text-sm font-semibold">
                      {line.product.name}
                      <div className="mt-2 font-normal">
                        <BatchDateFields
                          idPrefix={`purchase-cart-wide-${line.id}`}
                          productionDate={line.productionDate ?? ''}
                          expiryDate={line.expiryDate ?? ''}
                          onProductionDate={(value) => updateLine(line.id, { productionDate: value })}
                          onExpiryDate={(value) => updateLine(line.id, { expiryDate: value })}
                        />
                      </div>
                    </td>
                    <td className="px-3 py-3 text-sm">
                      <div className="text-xs text-black/50">{line.qtyLabel}</div>
                      <input
                        className="input mt-1"
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        value={qtyDrafts[line.id] ?? String(line.qtyInUnit)}
                        onChange={(event) => {
                          const value = event.target.value;
                          setQtyDrafts((prev) => ({ ...prev, [line.id]: value }));
                        }}
                        onBlur={() => {
                          const draft = qtyDrafts[line.id];
                          if (draft === undefined) return;
                          const parsed = Number(draft);
                          if (!Number.isFinite(parsed) || parsed <= 0) {
                            removeLine(line.id);
                            return;
                          }
                          updateLine(line.id, { qtyInUnit: Math.floor(parsed) });
                        }}
                        onFocus={(event) => event.currentTarget.select()}
                      />
                    </td>
                    <td className="px-3 py-3 text-sm">
                      <input
                        className="input"
                        type="number"
                        min={0}
                        step="0.01"
                        inputMode="decimal"
                        value={costDrafts[line.id] ?? line.unitCostInput}
                        onChange={(event) => {
                          const value = event.target.value;
                          setCostDrafts((prev) => ({ ...prev, [line.id]: value }));
                        }}
                        onBlur={() => {
                          const draft = costDrafts[line.id];
                          if (draft === undefined) return;
                          updateLine(line.id, { unitCostInput: draft });
                        }}
                        onFocus={(event) => event.currentTarget.select()}
                      />
                      <div className="mt-1 text-xs text-black/50">
                        {formatMoney(line.unitCostPence, currency)} per {line.unit.name}
                        {line.unit.conversionToBase > 1 ? (
                          <> · {formatMoney(Math.round(line.unitCostPence / line.unit.conversionToBase), currency)} per {line.product.units.find((u) => u.isBaseUnit)?.name ?? 'unit'}</>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-sm font-semibold">
                      <label className="label">Item discount (%)<input className="input mb-2" type="number" min="0" max="100" step="0.01" value={line.discountPercent ?? ''} onChange={event=>updateLine(line.id,{discountPercent:event.target.value})} /></label>
                      {formatMoney(line.lineTotal, currency)}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <button type="button" className="btn-ghost text-xs" onClick={() => removeLine(line.id)}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <details className="rounded-xl border border-slate-200 p-4"><summary className="cursor-pointer font-semibold text-sm">More details</summary>
        <label className="label mt-3">Receiving document<select name="receiptDocumentType" className="input mt-1" value={receiptDocumentType} onChange={event=>setReceiptDocumentType(event.target.value as 'INVOICE' | 'DELIVERY_NOTE')}><option value="INVOICE">Supplier invoice</option><option value="DELIVERY_NOTE">Delivery note</option></select></label>
        <div className="rounded-xl border border-slate-200 p-4">
          <label className="label" htmlFor="supplier-invoice-number">Supplier’s original invoice number (optional)</label>
          <input id="supplier-invoice-number" name="supplierInvoiceNumber" className="input" maxLength={100} value={supplierInvoiceNumber} onChange={event => { setSupplierInvoiceNumber(event.target.value); setDuplicateInvoice(null); }} onBlur={async () => { try { const result = await checkSupplierInvoiceReferenceAction(supplierId, supplierInvoiceNumber); if (result.success) setDuplicateInvoice(result.data); } catch { /* Optional duplicate hint must not interrupt entry. */ } }} placeholder="e.g. INV-2026-1042" />
          {duplicateInvoice ? <p role="status" className="mt-2 text-sm text-amber-800">This supplier’s invoice number is already recorded on <Link className="underline" href={`/purchases/${duplicateInvoice.id}`}>{duplicateInvoice.transactionNumber || 'an earlier purchase'}</Link>. Check before recording it again.</p> : null}
        </div>
        <label className="label mt-3" htmlFor="purchase-discount">Extra invoice discount (%)</label><input id="purchase-discount" name="purchaseDiscountPercent" className="input mt-1 max-w-xs" type="number" min="0" max="100" step="0.01" value={purchaseDiscountPercent} onChange={event=>setPurchaseDiscountPercent(event.target.value)} />{discountPricing.error ? <p role="alert" className="text-sm text-red-700">{discountPricing.error}</p> : null}
        <details className="rounded-xl border border-slate-200 p-4" open={extraCostPence > 0 || undefined}>
          <summary className="cursor-pointer font-semibold text-sm">Add delivery or other purchase costs</summary>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div><label className="label" htmlFor="purchase-additional-cost">Additional cost</label><input id="purchase-additional-cost" name="additionalCost" className="input" type="number" min="0" step="0.01" inputMode="decimal" value={additionalCost} onChange={event => setAdditionalCost(event.target.value)} /></div>
            <div><label className="label" htmlFor="purchase-cost-note">Description / reference</label><input id="purchase-cost-note" name="additionalCostNote" className="input" maxLength={300} placeholder="e.g. delivery from wholesaler" value={additionalCostNote} onChange={event => setAdditionalCostNote(event.target.value)} /></div>
            <div className="sm:col-span-2"><label className="label" htmlFor="purchase-cost-treatment">Include this cost in the products’ stock value?</label><select id="purchase-cost-treatment" name="additionalCostTreatment" className="input" value={additionalCostTreatment} onChange={event => setAdditionalCostTreatment(event.target.value as 'INVENTORY' | 'EXPENSE')}><option value="EXPENSE">No — record a linked expense</option><option value="INVENTORY">Yes — share equally per individual item</option></select>
              <p className="mt-2 text-xs text-black/60">{additionalCostTreatment === 'INVENTORY' ? `Shared by quantity across ${baseCount} individual items, with exact rounding. Stock cost changes; no extra expense is posted.` : 'A separate linked expense is recorded. Any payment below is split between goods and this cost, so cash is taken only once.'} Choose the treatment that follows your business’s accounting policy.</p>
              <p className="mt-1 text-xs text-black/60">Goods: {formatMoney(goodsTotal, currency)} · Additional cost: {formatMoney(extraCostPence, currency)} · Combined total: {formatMoney(totals.total, currency)}. Additional costs use the entered final amount; no extra VAT is calculated on them.</p>
            </div>
          </div>
        </details>
        {paymentStatus !== 'PAID' ? <div className="mt-3"><label className="label" htmlFor="purchase-due-date">Due date</label><input id="purchase-due-date" className="input" name="dueDate" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></div> : null}
        </details>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div>
            <label className="label" htmlFor="purchase-payment-status">Payment Status</label>
            <select id="purchase-payment-status" className="input" name="paymentStatus" value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value as PaymentStatus)}>
              <option value="PAID">Paid now</option>
              <option value="PART_PAID">Part paid</option>
              <option value="UNPAID">Owing</option>
            </select>
          </div>
          {paymentStatus !== 'UNPAID' ? <div>
            <label className="label">Payment Method</label>
            <div className="mt-2 flex flex-wrap gap-3 text-sm text-black/70">
              {(['CASH', 'CARD', 'TRANSFER'] as PaymentMethod[]).map((method) => (
                <label key={method} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={hasMethod(method)}
                    onChange={() => togglePaymentMethod(method)}
                  />
                  <span>{method === 'CASH' ? 'Cash' : method === 'CARD' ? 'Card' : 'Bank'}</span>
                </label>
              ))}
            </div>
            <div className="mt-1 text-xs text-black/50">Select one or more methods.</div>
          </div> : null}
          {paymentStatus !== 'UNPAID' && hasMethod('CASH') ? <div>
            <label className="label" htmlFor="purchase-cash-source">Where is the cash coming from?</label>
            <select id="purchase-cash-source" name="cashSource" className="input" value={cashSource} onChange={event => setCashSource(event.target.value as PurchaseCashSource)}>
              <option value="TILL">Till drawer</option><option value="BUSINESS_CASH">Business cash held outside the till</option><option value="OWNER_LOAN">Owner’s money — repay the owner</option><option value="OWNER_CAPITAL">Owner’s money — contribution</option>
            </select>
            {cashSource === 'BUSINESS_CASH' ? <><label className="label mt-2">Who holds the business cash?</label><select name="cashHolderId" className="input" required value={cashHolderId} onChange={event => setCashHolderId(event.target.value)}><option value="">Select person…</option>{cashPeople.map(person => <option key={person.id} value={person.id}>{person.name} — {formatMoney(person.balancePence, currency)}</option>)}</select><Link className="mt-2 block text-sm underline" href={`/purchases/cash?storeId=${storeId}`}>Record a cash handover or return</Link></> : null}
            {cashSource.startsWith('OWNER_') ? <><label className="label mt-2">Owner providing the money</label><select name="fundingOwnerId" className="input" required value={fundingOwnerId} onChange={event => setFundingOwnerId(event.target.value)}><option value="">Select owner…</option>{cashPeople.filter(person => person.role === 'OWNER').map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select><p className="mt-1 text-xs text-black/50">Paid directly by the owner. No money is taken from the till.</p></> : null}
          </div> : null}
          {paymentStatus !== 'UNPAID' && hasMethod('CASH') && cashSource === 'TILL' && (openTills.length !== 1 || selectedTillId !== openTills[0]?.tillId) ? (
            <div>
              <label className="label">Till (cash from this drawer)</label>
              <select
                className="input"
                name="tillId"
                required={openTills.length > 0}
                value={selectedTillId}
                onChange={event => setSelectedTillId(event.target.value)}
              >
                {selectedTillId && !openTills.some(till => till.tillId === selectedTillId) ? (
                  <option value={selectedTillId}>Saved till (closed) — retry to confirm</option>
                ) : openTills.length === 0 ? (
                  <option value="">No open till — open a till for cash</option>
                ) : (
                  <>
                    <option value="">Select till…</option>
                    {openTills.map((till) => (
                      <option key={till.tillId} value={till.tillId}>
                        {till.tillName}
                      </option>
                    ))}
                  </>
                )}
              </select>
            </div>
          ) : null}
          <div>
            <label className="label">Total</label>
            <div className="rounded-xl border border-black/10 bg-white px-3 py-2 text-sm font-semibold">
              {formatMoney(totals.total, currency)}
            </div>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {paymentStatus !== 'UNPAID' && hasMethod('CASH') ? (
            <div>
              <label className="label">Cash Paid</label>
              <input
                className="input"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={cashPaid}
                onChange={(event) => setCashPaid(event.target.value)}
              />
            </div>
          ) : null}
          {paymentStatus !== 'UNPAID' && hasMethod('CARD') ? (
            <div>
              <label className="label">Card Paid</label>
              <input
                className="input"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={cardPaid}
                onChange={(event) => setCardPaid(event.target.value)}
              />
            </div>
          ) : null}
          {paymentStatus !== 'UNPAID' && hasMethod('TRANSFER') ? (
            <div>
              <label className="label">Bank payment</label>
              <input
                className="input"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={transferPaid}
                onChange={(event) => setTransferPaid(event.target.value)}
              />
            </div>
          ) : null}
        </div>

        {overpay ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Payment exceeds the total. Reduce the payment or adjust the cart.
          </div>
        ) : null}

        <div data-purchase-save-bar className="flex flex-col gap-2 rounded-2xl border border-black/5 bg-white p-3 max-md:fixed max-md:inset-x-0 max-md:bottom-[var(--mobile-bottom-nav-height)] max-md:z-40 max-md:rounded-none max-md:shadow-lg md:flex-row md:items-center md:justify-between">
          <div className="text-sm text-black/60">
            Ready to receive <span className="font-semibold text-ink">{cart.length}</span> line{cart.length === 1 ? '' : 's'} totaling{' '}
            <span className="font-semibold text-ink">{formatMoney(totals.total, currency)}</span>.
          </div>
          {saveProblem ? <p role="status" className="text-xs text-amber-800">{saveProblem}</p> : null}
          <ReceivePurchaseButton disabled={Boolean(saveProblem)} />
        </div>
      </form>

      <CameraScanner
        open={lookupCameraOpen}
        onScan={(code) => { setLookupCameraOpen(false); handleBarcodeLookup(code); }}
        onClose={() => setLookupCameraOpen(false)}
      />
      <CameraScanner
        open={quickCameraOpen}
        onScan={(code) => { setQuickBarcode(code); setQuickCameraOpen(false); }}
        onClose={() => setQuickCameraOpen(false)}
      />
    </div>
  );
}

function ReceivePurchaseButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button className="btn-primary w-full sm:w-auto" disabled={disabled || pending}>
      {pending ? 'Submitting…' : 'Record purchase'}
    </button>
  );
}
