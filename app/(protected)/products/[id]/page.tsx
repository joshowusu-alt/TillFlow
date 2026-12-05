import { redirect } from 'next/navigation';
import { dishSettingsHref, isFoodBusiness } from '@/lib/food/business';
import { parseProductAttributes } from '@/lib/products/attributes';
import ProductCategoryField from '@/components/products/ProductCategoryField';
import { listProductDivisions } from '@/lib/services/product-classification';
import PageHeader from '@/components/PageHeader';
import ProductIdentityFields from '@/components/products/ProductIdentityFields';
import ProductMarginPreview from '@/components/products/ProductMarginPreview';
import FormError from '@/components/FormError';
import SubmitButton from '@/components/SubmitButton';
import HashScroll from '@/components/HashScroll';
import { prisma } from '@/lib/prisma';
import { requireBusinessStore } from '@/lib/auth';
import { getFeatures } from '@/lib/features';
import { formatMoney, getCurrencySymbol } from '@/lib/format';
import { formatMixedUnit, getPrimaryPackagingUnit } from '@/lib/units';
import { defaultBaseUnitId } from '@/lib/units/selectable-units';
import { listSelectableUnits } from '@/lib/units/list-selectable-units';
import { updateProductAction } from '@/app/actions/products';
import DeleteProductButton from './DeleteProductButton';
import BarcodeFieldWithGenerate from '@/components/BarcodeFieldWithGenerate';
import ProductUnitPricingEditor from '@/components/ProductUnitPricingEditor';
import ProductImageInput from '@/components/ProductImageInput';
import ProductHeroImage from './ProductHeroImage';
import Link from 'next/link';
import { inventoryReturnHref } from '@/lib/inventory/return-navigation';

export default async function ProductDetailPage(
  props: {
    params: Promise<{ id: string }>;
    searchParams?: Promise<{ error?: string; fromInventory?: string; q?: string; stock?: string; page?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const { user, business, store } = await requireBusinessStore();
  if (!business || !store) return <div className="card p-6">Seed data missing.</div>;
  const fileUploadEnabled = Boolean(process.env.BLOB_READ_WRITE_TOKEN) || (process.env.VERCEL !== '1' && process.env.VERCEL !== 'true');
  const features = getFeatures((business as any).plan ?? (business.mode as any), (business as any).storeMode as any);
  const canGenerateBarcode = user.role !== 'CASHIER' && features.advancedOps;

  if (user.role === 'CASHIER') {
    const safe = await prisma.product.findFirst({ where: { id: params.id, businessId: business.id }, select: { name: true, publisher: true, edition: true, barcode: true, sellingPriceBasePence: true, foodDish: { select: { productId: true } } } });
    if (safe?.foodDish && isFoodBusiness(business.businessCategory)) redirect(dishSettingsHref(params.id));
    return <div className="card p-6">{safe ? <><h1 className="text-xl font-semibold">{[safe.name, safe.publisher, safe.edition].filter(Boolean).join(' · ')}</h1><p>Barcode: {safe.barcode ?? 'None'}</p><p>Selling price: {formatMoney(safe.sellingPriceBasePence, business.currency)}</p><Link href="/products">Back to products</Link></> : 'Product not found.'}</div>;
  }
  const [product, units, categories, suppliers, divisions] = await Promise.all([
    prisma.product.findFirst({
      where: { id: params.id, businessId: business.id },
        include: {
          productUnits: { include: { unit: true } },
          inventoryBalances: {
            where: { storeId: store.id },
            select: { storeId: true, qtyOnHandBase: true, avgCostBasePence: true }
          },
          category: true,
          foodDish: { select: { productId: true } },
          barcodes: true,
          preferredSupplier: { select: { id: true, name: true } }
        }
    }),
    listSelectableUnits(business.id),
    prisma.category.findMany({
      where: { businessId: business.id },
      orderBy: { sortOrder: 'asc' }
    }),
    prisma.supplier.findMany({
      where: { businessId: business.id },
      select: { id: true, name: true },
      orderBy: { name: 'asc' }
    }),
    listProductDivisions(business.id),
  ]);

  if (!product) return <div className="card p-6">Product not found.</div>;
  if (isFoodBusiness(business.businessCategory) && product.foodDish) redirect(dishSettingsHref(product.id));
  const assignedDivision = divisions.find(division => division.id === product.divisionId || division.groups.some(group => group.id === product.groupId));
  const assignedGroup = assignedDivision?.groups.find(group => group.id === product.groupId);
  const isManager = user.role !== 'CASHIER';
  const businessMarginThresholdBps = business.minimumMarginThresholdBps ?? 1500;
  const productMarginThresholdBps = product.minimumMarginThresholdBps ?? null;
  const effectiveMarginThresholdBps = productMarginThresholdBps ?? businessMarginThresholdBps;

  const baseUnit = product.productUnits.find((unit) => unit.isBaseUnit);
  const packaging = getPrimaryPackagingUnit(
    product.productUnits.map((pu) => ({ conversionToBase: pu.conversionToBase, unit: pu.unit }))
  );
  const qtyOnHand = product.inventoryBalances[0]?.qtyOnHandBase ?? 0;
  const inventoryAvgCost = product.inventoryBalances[0]?.avgCostBasePence ?? product.defaultCostBasePence;
  const hasInventoryCostDrift =
    product.inventoryBalances[0]?.avgCostBasePence != null &&
    product.inventoryBalances[0].avgCostBasePence !== product.defaultCostBasePence;
  const mixed = formatMixedUnit({
    qtyBase: qtyOnHand,
    baseUnit: baseUnit?.unit.name ?? 'unit',
    baseUnitPlural: baseUnit?.unit.pluralName,
    packagingUnit: packaging?.unit.name,
    packagingUnitPlural: packaging?.unit.pluralName,
    packagingConversion: packaging?.conversionToBase
  });
  const initialUnitConfigs = product.productUnits.map((unit) => ({
    unitId: unit.unitId,
    conversionToBase: unit.conversionToBase,
    isBaseUnit: unit.isBaseUnit,
    sellingPricePence: unit.sellingPricePence,
    defaultCostPence: unit.defaultCostPence,
  }));

  return (
    <div className="space-y-6">
      <HashScroll />
      <PageHeader title={[product.name, product.publisher, product.edition].filter(Boolean).join(" · ")} subtitle="Product detail and unit breakdown." primaryCta={{ label: 'View history', href: `/products/${product.id}/history` }} secondaryCta={searchParams?.fromInventory === '1' ? { label: '← Back to inventory', href: inventoryReturnHref(searchParams) } : { label: '← Back to products', href: '/products' }} />

      {/* Hero row with image + summary */}
      <div className="card flex flex-col gap-6 p-6 sm:flex-row">
        {product.imageUrl ? (
          <ProductHeroImage imageUrl={product.imageUrl} name={product.name} />
        ) : (
          <div className="w-24 h-24 rounded-xl bg-accentSoft flex items-center justify-center text-3xl font-bold text-accent flex-shrink-0">
            {product.name.charAt(0)}
          </div>
        )}
        <div>
          <h2 className="text-xl font-semibold">{[product.name, product.publisher, product.edition].filter(Boolean).join(" · ")}</h2>
          {product.category ? (
            <span className="inline-block mt-1 rounded-full px-2.5 py-0.5 text-xs font-medium text-white" style={{ backgroundColor: product.category.colour }}>
              {[product.category.name, assignedDivision?.name, assignedGroup?.name].filter(Boolean).join(' / ')}
            </span>
          ) : (
            <span className="text-xs text-black/40 mt-1 inline-block">Uncategorised</span>
          )}
          {product.attributesJson ? <dl className="mt-3 space-y-1 text-sm">{parseProductAttributes(product.attributesJson).map((detail,index)=><div key={index} className="flex gap-2"><dt className="text-black/55">{detail.label}:</dt><dd>{detail.value}</dd></div>)}</dl> : null}
          {product.sku && <div className="text-xs text-black/50 mt-1">SKU: {product.sku}</div>}
          {product.barcode && <div className="text-xs text-black/50">Barcode: {product.barcode}</div>}
          <div className="text-xs text-black/50">
            Preferred supplier:{' '}
            {product.preferredSupplier ? (
              <Link href={`/suppliers/${product.preferredSupplier.id}`} className="text-accent hover:underline">
                {product.preferredSupplier.name}
              </Link>
            ) : (
              'None'
            )}
          </div>
        </div>
      </div>

      <div className="card grid gap-6 p-6 lg:grid-cols-2">
        <div className="space-y-2 text-sm">
          <div className="text-xs uppercase tracking-wide text-black/40">Pricing</div>
          <div>Selling price: {formatMoney(product.sellingPriceBasePence, business.currency)}</div>
          <div>Default cost: {formatMoney(product.defaultCostBasePence, business.currency)}</div>
          <div>Inventory avg cost: {formatMoney(inventoryAvgCost, business.currency)}</div>
          <div>
            Margin target: {(effectiveMarginThresholdBps / 100).toFixed(2)}%
            <span className="ml-2 text-xs text-black/45">
              {productMarginThresholdBps !== null ? 'Product override' : 'Business default'}
            </span>
          </div>
          {hasInventoryCostDrift ? (
            <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">
              Inventory is still carrying an older average cost for this store, so margins may stay wrong until you repair the drift or receive new authoritative stock.
            </div>
          ) : null}
        </div>
        <div className="space-y-2 text-sm">
          <div className="text-xs uppercase tracking-wide text-black/40">On hand</div>
          <div className="text-lg font-semibold">{mixed}</div>
          <div className="text-black/50">Base unit: {baseUnit?.unit.name ?? '-'}</div>
          {packaging ? (
            <div className="text-black/50">
              Packaging unit: {packaging.unit.name} ({packaging.conversionToBase} base)
            </div>
          ) : null}
        </div>
      </div>

      {isManager ? (
        <div className="card p-6">
          <h2 className="text-lg font-display font-semibold">Edit product</h2>
          <FormError error={searchParams?.error} />
          <form action={updateProductAction} className="mt-4 grid gap-4 lg:grid-cols-3">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="hidden" name="ingredientOnlyIncluded" value="1" />
                    <input type="checkbox" name="ingredientOnly" defaultChecked={product.ingredientOnly} />
                    Ingredient – not sold
                  </label>
            <input type="hidden" name="id" value={product.id} />
            <div>
              <label className="label">Name</label>
              <input className="input" name="name" defaultValue={product.name} required />
            </div>
            <div>
              <label className="label">Internal product code (optional)</label>
              <input className="input" name="sku" defaultValue={product.sku ?? ''} />
            </div>
            <div>
              <label className="label">Barcode</label>
              <BarcodeFieldWithGenerate
                productId={product.id}
                defaultValue={product.barcode ?? ''}
                canGenerate={canGenerateBarcode}
              />
              {product.barcode?.trim() ? (
                <div className="mt-2">
                  <Link
                    href={`/products/labels?q=${encodeURIComponent(product.name)}&select=${encodeURIComponent(product.id)}`}
                    className="text-xs font-semibold text-accent hover:underline"
                  >
                    Print label
                  </Link>
                </div>
              ) : null}
            </div>
            <div>
              <div className="label">Product image</div>
              <ProductImageInput defaultUrl={product.imageUrl} fileUploadEnabled={fileUploadEnabled} />
            </div>
            <div>
              <ProductIdentityFields attributesJson={product.attributesJson} publisher={product.publisher} edition={product.edition} barcodes={product.barcodes.filter(b => b.code !== product.barcode).map(b => b.code)} />
              <ProductCategoryField categories={categories} divisions={divisions} defaultValue={product.categoryId ?? ''} defaultGroupId={product.groupId ?? ''} defaultDivisionId={product.divisionId ?? ''} />
            </div>
            <div>
              <label className="label">Preferred supplier</label>
              <select className="input" name="preferredSupplierId" defaultValue={product.preferredSupplierId ?? ''}>
                <option value="">No preferred supplier</option>
                {suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
                ))}
              </select>
              <div className="mt-1 text-xs text-black/50">
                Used by Sales by Linked Supplier reporting. It does not track exact stock-batch origin.
              </div>
            </div>
            <div>
              <label className="label">Base Price ({getCurrencySymbol(business.currency)})</label>
              <input
                className="input"
                name="sellingPriceBasePence"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                defaultValue={(product.sellingPriceBasePence / 100).toFixed(2)}
              />
              <div className="mt-1 text-xs text-black/50">Price per base unit, e.g. 5.00 for {getCurrencySymbol(business.currency)}5.00.</div>
            </div>
            <div id="cost" className="scroll-mt-24">
              <label className="label">Base Cost ({getCurrencySymbol(business.currency)})</label>
              <input
                className="input"
                name="defaultCostBasePence"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                defaultValue={(product.defaultCostBasePence / 100).toFixed(2)}
              />
              <div className="mt-1 text-xs text-black/50">
                Cost per base unit, e.g. 3.50 for {getCurrencySymbol(business.currency)}3.50. Saving here now also updates inventory average cost where stock has no purchase/transfer-return cost trail yet.
              </div>
            </div>
            <div className="min-w-0">
              <label className="label" htmlFor="edit-product-reorderPointBase">Restock reminder (base units)</label>
              <input
                className="input w-full min-w-0"
                id="edit-product-reorderPointBase"
                name="reorderPointBase"
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                defaultValue={product.reorderPointBase > 0 ? product.reorderPointBase : ''}
              />
              <div className="mt-1 text-xs leading-5 text-black/50">Remind me to restock when stock falls to this level. Counted in the base unit. Leave blank for no reminder.</div>
            </div>
            <div className="min-w-0">
              <label className="label" htmlFor="edit-product-reorderQtyBase">Reorder quantity (optional)</label>
              <input
                className="input w-full min-w-0"
                id="edit-product-reorderQtyBase"
                name="reorderQtyBase"
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                defaultValue={product.reorderQtyBase > 0 ? product.reorderQtyBase : ''}
              />
              <div className="mt-1 text-xs leading-5 text-black/50">How many base units to order when you restock. Leave blank if you only want the reminder.</div>
            </div>
            <div>
              <ProductMarginPreview currency={business.currency} />
              <label className="label">Target Margin Override (%)</label>
              <input
                className="input"
                name="minimumMarginThresholdPercent"
                type="number"
                min={0}
                max={100}
                step="0.01"
                defaultValue={product.minimumMarginThresholdBps != null ? (product.minimumMarginThresholdBps / 100).toFixed(2) : ''}
                placeholder={(businessMarginThresholdBps / 100).toFixed(2)}
              />
              <div className="mt-1 text-xs text-black/50">Leave blank to inherit the business default target of {(businessMarginThresholdBps / 100).toFixed(2)}%.</div>
            </div>
            <div>
              <label className="label">VAT Rate (bps)</label>
              <input
                className="input"
                name="vatRateBps"
                type="number"
                min={0}
                defaultValue={product.vatRateBps}
              />
            </div>
            <div>
              <label className="label">Promo Buy Qty (base units)</label>
              <input
                className="input"
                name="promoBuyQty"
                type="number"
                min={0}
                defaultValue={product.promoBuyQty ?? 0}
              />
              <div className="mt-1 text-xs text-black/50">Buy X units to trigger a promo.</div>
            </div>
            <div>
              <label className="label">Promo Get Qty (base units)</label>
              <input
                className="input"
                name="promoGetQty"
                type="number"
                min={0}
                defaultValue={product.promoGetQty ?? 0}
              />
              <div className="mt-1 text-xs text-black/50">Free units given when promo applies.</div>
            </div>
            <div className="lg:col-span-3">
              <ProductUnitPricingEditor
                units={units}
                defaultBaseUnitId={defaultBaseUnitId(units)}
                currencySymbol={getCurrencySymbol(business.currency)}
                basePricePence={product.sellingPriceBasePence}
                baseCostPence={product.defaultCostBasePence}
                initialConfigs={initialUnitConfigs}
              />
            </div>
            <div className="lg:col-span-3">
              <SubmitButton className="btn-primary" loadingText="Saving…">Save changes</SubmitButton>
            </div>
          </form>
        </div>
      ) : null}

      <div className="card p-6">
        <h2 className="text-lg font-display font-semibold">Units</h2>
        <div className="mt-3 space-y-2 text-sm">
          {product.productUnits.map((unit) => (
            <div key={unit.id} className="flex justify-between rounded-xl border border-black/5 bg-white px-3 py-2">
              <span>
                {unit.unit.name}
                {unit.isBaseUnit ? ' (base)' : ''}
              </span>
              <span className="text-right text-black/60">
                <span className="block">{unit.conversionToBase} base</span>
                {unit.sellingPricePence != null ? (
                  <span className="block text-xs">Sell: {formatMoney(unit.sellingPricePence, business.currency)}</span>
                ) : null}
                {unit.defaultCostPence != null ? (
                  <span className="block text-xs">Cost: {formatMoney(unit.defaultCostPence, business.currency)}</span>
                ) : null}
              </span>
            </div>
          ))}
        </div>
      </div>

      {user.role === 'OWNER' && (
        <div className="card border-2 border-rose-200 p-6">
          <h2 className="text-lg font-display font-semibold text-rose-700">Danger Zone</h2>
          <p className="mt-2 text-sm text-black/60">
            Deactivating a product hides it from the POS and product list. Existing sales history is preserved.
          </p>
          <DeleteProductButton productId={product.id} productName={product.name} />
        </div>
      )}
    </div>
  );
}
