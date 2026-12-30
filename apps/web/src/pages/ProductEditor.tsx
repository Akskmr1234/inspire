import { useCallback, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ReportSkeleton } from '@/components/ReportFrame';
import { PageHeading } from '@/components/PageHeading';
import { StatusBadge } from '@/components/StatusBadge';
import { Locked, LockedNotice } from '@/components/Locked';
import { ArabicNameField } from '@/components/ArabicNameField';
import { MasterPicker } from '@/components/MasterPicker';
import { PhotoSlots } from '@/components/PhotoSlots';
import { getProductPhotos, setProductPhoto } from '@/lib/photos';
import { useSession } from '@/stores/session';
import clsx from 'clsx';
import type { ApiError } from '@/lib/api';
import {
  addProductBarcode,
  getProduct,
  ItemType,
  removeProductBarcode,
  saveProductTab,
  setProductFlag,
  type ProductDetail,
} from '@/lib/products';
import { listMaster, type UnitSummary } from '@/lib/inventory';
import { currentDecimals, moneyAlways } from '@/lib/money';
import { useMay, useSeesCost } from '@/lib/rights';
import { SearchSelect } from '@/components/SearchSelect';
import { OpeningStockTab } from '@/components/product/OpeningStockTab';
import {
  PendingSavesContext,
  usePendingSave,
  type PendingFlush,
} from '@/components/product/PendingSaves';
import { useConfirm } from '@/components/ConfirmPrompt';
import { useSettings, useTaxOn } from '@/stores/settings';
import { useBatchRules } from '@/components/BatchPick';
import { useSerialNumbersEnabled } from '@/components/SerialNumbers';

type EditorTab = 'description' | 'details' | 'barcodes' | 'openingStock' | 'photos';

/**
 * The product editor.
 *
 * Four tabs. Description and Details are one form under one Save - what the product is,
 * how it is filed and priced on the first, the particulars and how it is stocked on the
 * second - and Save writes the lot and goes back to the list, which is where somebody
 * entering a catalogue goes next. Barcodes and Opening Stock act as they are used and
 * stay where they are, because each is a list being added to rather than a form.
 */
export function ProductEditor({
  productId,
  initialTab,
  onClose,
}: {
  readonly productId: string;
  readonly initialTab?: EditorTab | undefined;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();

  const product = useQuery<ProductDetail, ApiError>({
    queryKey: ['product', productId],
    queryFn: () => getProduct(productId),
  });

  const units = useQuery<readonly UnitSummary[], ApiError>({
    queryKey: ['units', false],
    queryFn: () => listMaster<UnitSummary>('units', false),
  });

  if (product.isPending) {
    return (
      <section className="page" aria-busy="true">
        {/* Named while it loads, so the bar does not sit empty over a page of grey
            bars and then change its mind about what screen this is. */}
        <PageHeading title={t('nav.products')} />

        <div className="flex gap-2">
          {Array.from({ length: 4 }, (_, index) => (
            <span key={index} className="skeleton h-8 w-28 rounded" />
          ))}
        </div>
        <ReportSkeleton rows={4} />
      </section>
    );
  }

  /*
    The editor replaces the list rather than sitting beside it, so a product that
    will not load must still offer the way back.
  */
  if (product.isError || !product.data) {
    return (
      <section className="page">
        <PageHeading title={t('nav.products')} />
        <Alert>
          {product.error?.detail ?? product.error?.code ?? t('products.notFound')}
        </Alert>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void product.refetch()}
            className="btn-secondary"
          >
            {t('common.retry')}
          </button>
          <button type="button" onClick={onClose} className="btn-secondary">
            {t('products.backToList')}
          </button>
        </div>
      </section>
    );
  }

  /*
    Keyed on the product so opening another one rebuilds the form state. Without it the
    fields would keep the previous product's values until the query resolved, which is
    the shape of an edit landing on the wrong record.
  */
  return (
    <EditorBody
      key={product.data.id}
      product={product.data}
      units={units.data ?? []}
      initialTab={initialTab ?? 'description'}
      onClose={onClose}
    />
  );
}

/** Every field the Description and Details tabs edit, as the boxes hold them. */
interface ProductForm {
  readonly description: string;
  readonly descriptionArabic: string;
  readonly shortDescription: string;
  readonly itemName: string;
  readonly manufacturer: string;
  readonly label: string;
  readonly size: string;
  readonly origin: string;
  readonly rack: string;
  readonly bin: string;
  readonly categoryId: string;
  readonly brandId: string;
  readonly taxSlabId: string;
  readonly purchaseUnitId: string;
  readonly salesUnitId: string;
  readonly costingMethod: string;
  readonly cost: string;
  readonly profitPercentage: string;
  readonly corPercentage: string;
  readonly retailRate: string;
  readonly wholesaleRate: string;
  readonly otherRate: string;
  readonly maximumRetailPrice: string;
  readonly minimumLevel: string;
  readonly reorderLevel: string;
  readonly maximumLevel: string;
  readonly movement: string;
  readonly tracksBatches: boolean;
  readonly tracksSerialNumbers: boolean;
  readonly shelfLifeDays: string;
  readonly isPacking: boolean;
  readonly hideInPos: boolean;
  readonly device: string;
  readonly colour: string;
  readonly battery: string;
  readonly ram: string;
  readonly storage: string;
}

/** The decimal places a percentage is shown to, whatever the currency's are. */
const PERCENT_PLACES = 2;

function formFrom(product: ProductDetail, places: number): ProductForm {
  // Shown to the firm's decimal places - 0.00 rather than 0 - so a rate box reads like
  // every other figure in the application.
  const fixed = (value: number, digits = places): string => value.toFixed(digits);

  return {
    description: product.description,
    descriptionArabic: product.descriptionArabic ?? '',
    shortDescription: product.shortDescription ?? '',
    itemName: product.itemName ?? '',
    manufacturer: product.manufacturer ?? '',
    label: product.label ?? '',
    size: product.size ?? '',
    origin: product.origin ?? '',
    rack: product.rack ?? '',
    bin: product.bin ?? '',
    categoryId: product.categoryId,
    brandId: product.brandId ?? '',
    taxSlabId: product.taxSlabId ?? '',
    purchaseUnitId: product.purchaseUnitId,
    salesUnitId: product.salesUnitId,
    costingMethod: String(product.costingMethod),
    cost: fixed(product.cost),
    profitPercentage: fixed(product.profitPercentage, PERCENT_PLACES),
    corPercentage: fixed(product.corPercentage, PERCENT_PLACES),
    retailRate: fixed(product.retailRate),
    wholesaleRate: fixed(product.wholesaleRate),
    otherRate: fixed(product.otherRate),
    maximumRetailPrice: fixed(product.maximumRetailPrice),
    minimumLevel: String(product.minimumLevel),
    reorderLevel: String(product.reorderLevel),
    maximumLevel: String(product.maximumLevel),
    movement: String(product.movement),
    tracksBatches: product.tracksBatches,
    tracksSerialNumbers: product.tracksSerialNumbers,
    shelfLifeDays: product.shelfLifeDays === null ? '' : String(product.shelfLifeDays),
    isPacking: product.isPacking,
    hideInPos: product.hideInPos ?? false,
    device: product.device ?? '',
    colour: product.colour ?? '',
    battery: product.battery ?? '',
    ram: product.ram ?? '',
    storage: product.storage ?? '',
  };
}

/** What each of the API's five groups of product fields is sent as, in saving order. */
function productGroups(
  form: ProductForm,
  deviceAttributes: boolean,
): Map<string, object> {
  const groups = new Map<string, object>([
    [
      'description',
      {
        description: form.description.trim(),
        descriptionArabic: blank(form.descriptionArabic),
        shortDescription: blank(form.shortDescription),
        itemName: blank(form.itemName),
        manufacturer: blank(form.manufacturer),
        label: blank(form.label),
        size: blank(form.size),
        origin: blank(form.origin),
        rack: blank(form.rack),
        bin: blank(form.bin),
      },
    ],
    [
      'classification',
      {
        categoryId: form.categoryId,
        brandId: form.brandId || null,
        taxSlabId: form.taxSlabId || null,
      },
    ],
    [
      'rates',
      {
        costingMethod: Number(form.costingMethod),
        cost: number(form.cost),
        profitPercentage: number(form.profitPercentage),
        corPercentage: number(form.corPercentage),
        retailRate: number(form.retailRate),
        wholesaleRate: number(form.wholesaleRate),
        otherRate: number(form.otherRate),
        maximumRetailPrice: number(form.maximumRetailPrice),
      },
    ],
    [
      'stocking',
      {
        purchaseUnitId: form.purchaseUnitId,
        salesUnitId: form.salesUnitId,
        minimumLevel: number(form.minimumLevel),
        reorderLevel: number(form.reorderLevel),
        maximumLevel: number(form.maximumLevel),
        movement: Number(form.movement),
        tracksBatches: form.tracksBatches,
        tracksSerialNumbers: form.tracksSerialNumbers,
        shelfLifeDays: form.shelfLifeDays.trim() ? Number(form.shelfLifeDays) : null,
        isPacking: form.isPacking,
        hideInPos: form.hideInPos,
      },
    ],
  ]);

  if (deviceAttributes) {
    groups.set('device', {
      device: blank(form.device),
      colour: blank(form.colour),
      battery: blank(form.battery),
      ram: blank(form.ram),
      storage: blank(form.storage),
    });
  }

  return groups;
}

function EditorBody({
  product,
  units,
  initialTab,
  onClose,
}: {
  readonly product: ProductDetail;
  readonly units: readonly UnitSummary[];
  readonly initialTab: EditorTab;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const enableDeviceAttributes = useSettings((s) => s.enableDeviceAttributes);
  const places = currentDecimals();

  const can = useSession((state) => state.can);
  const mayEdit = can('inventory:product:edit');
  const [tab, setTab] = useState<EditorTab>(initialTab);
  const [form, setForm] = useState<ProductForm>(() => formFrom(product, places));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const set = (patch: Partial<ProductForm>): void =>
    setForm((previous) => ({ ...previous, ...patch }));

  const refresh = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['product', product.id] });
    await queryClient.invalidateQueries({ queryKey: ['products'] });
  };

  // What the Barcodes and Opening Stock tabs have typed but not added: the one Save
  // writes it with everything else, whichever tab it is pressed on.
  const pending = useRef(new Map<string, PendingFlush>());
  const registerPending = useCallback((key: string, flush: PendingFlush | null) => {
    if (flush) pending.current.set(key, flush);
    else pending.current.delete(key);
  }, []);
  const { ask, prompt } = useConfirm();

  /*
    One Save for every tab. Sequential rather than parallel, because the API groups the
    fields five ways: if the rates are refused, what went before has landed and the
    message names one thing rather than several.

    Only the groups that were changed are sent. Saving opening stock or a barcode from
    their tabs must not depend on re-saving rates nobody touched - a product brought in
    from another system can hold figures today's rules would question, and those would
    otherwise stop the stock from being saved at all.
  */
  const loaded = useRef(form);
  const save = useMutation<void, Error>({
    mutationFn: async () => {
      for (const [group, body] of productGroups(form, enableDeviceAttributes)) {
        const before = productGroups(loaded.current, enableDeviceAttributes).get(group);
        if (JSON.stringify(body) !== JSON.stringify(before)) {
          await saveProductTab(product.id, group, body);
        }
      }

      // Then whatever the other tabs hold: a barcode typed, opening stock rows.
      for (const flush of pending.current.values()) {
        await flush();
      }
    },
    onSuccess: async () => {
      await refresh();
      // Back to the list, brought up to date first so the product is in it.
      await queryClient.refetchQueries({ queryKey: ['products'] });
      onClose();
    },
    // The server owns the rules - an MRP a retail rate may not exceed, a unit that
    // does not convert - so its own message is shown rather than one guessed at here.
    onError: (failure) => {
      const api = failure as Partial<ApiError>;
      setError(api.detail || api.code || failure.message);
    },
  });

  const saveAll = (): void => {
    if (!canSave) return;
    ask(t('common.confirmSave'), () => {
      setError(null);
      save.mutate();
    });
  };

  // Barcodes, opening stock and the two flags act at once and leave the editor open.
  const action = useMutation<void, ApiError, () => Promise<void>>({
    mutationFn: (run) => run(),
    onSuccess: async () => {
      setError(null);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2000);
      await refresh();
    },
    onError: (failure) => setError(failure.detail || failure.code),
  });

  const run = (work: () => Promise<void>): void => {
    setError(null);
    action.mutate(work);
  };

  /*
    Three states, not two. A discontinued product is still sold and still counted —
    it is simply not to be reordered — so it is amber rather than filed with the
    withdrawn ones in grey, exactly as the list draws it.
  */
  const stocked = product.itemType === ItemType.stock;
  const opensStock = stocked && can('inventory:stock-adjustment:view');
  const status = (
    <span className="inline-flex items-center gap-1.5">
      {/* What kind of item it is can't be changed once it exists, so it is said here
          rather than asked for among the fields. */}
      {!stocked && (
        <StatusBadge
          tone="info"
          label={
            product.itemType === ItemType.service
              ? t('products.itemService')
              : t('products.itemNonStock')
          }
        />
      )}
      {product.isActive ? (
        product.isDiscontinued ? (
          <StatusBadge tone="warn" label={t('products.discontinued')} />
        ) : (
          <StatusBadge tone="success" label={t('masters.active')} />
        )
      ) : (
        <StatusBadge tone="neutral" label={t('masters.withdrawn')} struck />
      )}
    </span>
  );

  const editing = tab === 'description' || tab === 'details';
  const canSave =
    form.description.trim() !== '' && form.categoryId !== '' && !save.isPending;

  return (
    <section className="page">
      <PageHeading
        title={`${product.code} — ${product.description}`}
        actions={
          <>
            <span className="hidden sm:inline-flex">{status}</span>

            {saved && (
              <span className="text-xs text-emerald-700 dark:text-emerald-400">
                {t('products.saved')}
              </span>
            )}

            {/*
              Two spellings of one control. A phone's bar has room for a title or a
              worded button, not both.
            */}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('products.backToList')}
              title={t('products.backToList')}
              className="icon-button sm:hidden"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="size-5 rtl:rotate-180"
              >
                <path d="M15 5 8 12l7 7" />
              </svg>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="btn-secondary hidden sm:inline-flex"
            >
              {t('products.backToList')}
            </button>
          </>
        }
      />

      {error && <Alert>{error}</Alert>}

      {/*
        Scrolls rather than wraps below `sm`. Four tabs and a badge do not fit across
        390px, and a tab strip that becomes two rows of buttons stops reading as a strip.
      */}
      <nav
        role="tablist"
        className="flex items-center gap-1 overflow-x-auto border-b border-line"
      >
        <Tab active={tab === 'description'} onClick={() => setTab('description')}>
          {t('products.tabDescription')}
        </Tab>
        <Tab active={tab === 'details'} onClick={() => setTab('details')}>
          {t('products.tabDetails')}
        </Tab>
        <Tab active={tab === 'barcodes'} onClick={() => setTab('barcodes')}>
          {t('products.tabBarcodes')} ({product.barcodes.length})
        </Tab>
        {opensStock && (
          <Tab active={tab === 'openingStock'} onClick={() => setTab('openingStock')}>
            {t('products.tabOpeningStock')}
          </Tab>
        )}
        <Tab active={tab === 'photos'} onClick={() => setTab('photos')}>
          {t('photos.title')}
        </Tab>

        <span className="shrink-0 pb-1.5 ps-2 sm:hidden">{status}</span>
      </nav>

      <PendingSavesContext.Provider value={registerPending}>
        {prompt}
        {editing && (
          <form
            className="space-y-6"
            onSubmit={(event) => {
              event.preventDefault();
              saveAll();
            }}
          >
            <LockedNotice right="inventory:product:edit" />
            <Locked right="inventory:product:edit" className="space-y-6">
              {tab === 'description' ? (
                <DescriptionFields
                  product={product}
                  units={units}
                  form={form}
                  set={set}
                />
              ) : (
                <DetailsFields
                  form={form}
                  set={set}
                  stocked={stocked}
                  deviceAttributes={enableDeviceAttributes}
                />
              )}
            </Locked>
          </form>
        )}

        {/* Mounted throughout, so what is typed on a tab survives going to another, and
            the one Save can write it. */}
        <div hidden={tab !== 'barcodes'}>
          <BarcodesTab product={product} run={run} busy={action.isPending} />
        </div>

        {opensStock && (
          <div hidden={tab !== 'openingStock'}>
            <OpeningStockTab product={product} units={units} />
          </div>
        )}

        {tab === 'photos' && (
          <PhotoSlots
            place="productPhotos"
            queryKey={['product-photos', product.id]}
            load={() => getProductPhotos(product.id)}
            save={async (slot, content) => {
              await setProductPhoto(product.id, slot, content);
              // The sales catalog shows the new thumbnail next time it is opened.
              await queryClient.invalidateQueries({ queryKey: ['product-thumbnails'] });
            }}
            canEdit={mayEdit}
          />
        )}
      </PendingSavesContext.Provider>

      {/* One Save on every tab: the description, the details, and anything typed on
          Barcodes or Opening Stock and not yet added - then back to the list. */}
      <div className="page-actions">
        {/* The two flags mean different things and are routinely confused, so they
            are two buttons with their own words rather than one toggle. */}
        {tab === 'details' && mayEdit && (
          <>
            <button
              type="button"
              disabled={action.isPending}
              className="btn-secondary"
              onClick={() =>
                run(async () => {
                  await setProductFlag(
                    product.id,
                    'discontinued',
                    !product.isDiscontinued,
                  );
                })
              }
            >
              {product.isDiscontinued ? t('products.resume') : t('products.discontinue')}
            </button>

            <button
              type="button"
              disabled={action.isPending}
              className="btn-secondary"
              onClick={() =>
                run(async () => {
                  await setProductFlag(product.id, 'active', !product.isActive);
                })
              }
            >
              {product.isActive ? t('masters.withdraw') : t('masters.restore')}
            </button>
          </>
        )}

        {mayEdit ? (
          <>
            <button
              type="button"
              onClick={() => ask(t('common.confirmClose'), onClose)}
              className="btn-secondary"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={saveAll}
              disabled={!canSave}
              className="btn-primary"
            >
              {save.isPending ? t('common.saving') : t('products.save')}
            </button>
          </>
        ) : (
          <button type="button" onClick={onClose} className="btn-secondary">
            {t('common.close')}
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * Tab 1 — what the product is, the units it moves in, how it is filed, and what it
 * costs and sells for.
 */
function DescriptionFields({
  product,
  units,
  form,
  set,
}: {
  readonly product: ProductDetail;
  readonly units: readonly UnitSummary[];
  readonly form: ProductForm;
  readonly set: (patch: Partial<ProductForm>) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const places = currentDecimals();
  const taxOn = useTaxOn();
  const seesCost = useSeesCost();

  // The units that convert to this product's stock unit. Offering the rest would let
  // somebody buy in kilograms what is stocked in litres, and the server would refuse
  // it after the fact; better not to offer it.
  const stockUnit = units.find((unit) => unit.id === product.stockUnitId);
  const group = stockUnit?.baseUnitId ?? stockUnit?.id;
  const convertible = (row: { readonly id: string }): boolean => {
    const unit = row as UnitSummary;
    return group !== undefined && (unit.baseUnitId ?? unit.id) === group;
  };

  const money = (key: keyof ProductForm): React.JSX.Element => (
    <FixedField
      key={key}
      label={t(`products.${key}`)}
      value={form[key] as string}
      places={places}
      onChange={(value) => set({ [key]: value } as Partial<ProductForm>)}
    />
  );

  const percent = (key: keyof ProductForm): React.JSX.Element => (
    <FixedField
      key={key}
      label={t(`products.${key}`)}
      value={form[key] as string}
      places={PERCENT_PLACES}
      onChange={(value) => set({ [key]: value } as Partial<ProductForm>)}
    />
  );

  return (
    <>
      <Section title={t('products.identity')} columns={6}>
        {/* Read-only, and not merely disabled in the UI: nothing on the server changes
            it either. The code is how this product is named on every document already
            entered. */}
        <Field label={t('masters.code')} span={2}>
          <input value={product.code} readOnly className="field-input opacity-60" />
        </Field>

        <Field label={t('products.description')} span={4}>
          <input
            value={form.description}
            onChange={(e) => set({ description: e.target.value })}
            className="field-input"
            required
          />
        </Field>

        {/* Two and four again, so both rows break at the same third and the Arabic
            description sits under the English one it translates. */}
        <Field label={t('products.shortDescription')} span={2}>
          <input
            value={form.shortDescription}
            onChange={(e) => set({ shortDescription: e.target.value })}
            className="field-input"
          />
        </Field>

        <div className="sm:col-span-2 lg:col-span-4">
          <ArabicNameField
            label={t('products.descriptionArabic')}
            source={form.description}
            value={form.descriptionArabic}
            onChange={(value) => set({ descriptionArabic: value })}
          />
        </div>
      </Section>

      <Section title={t('products.units')}>
        <Field label={t('products.stockUnit')}>
          {/* Fixed once the product exists: changing it would restate every quantity
              ever recorded against this product. */}
          <input
            readOnly
            value={stockUnit ? `${stockUnit.code} — ${stockUnit.name}` : ''}
            className="field-input opacity-60"
          />
        </Field>

        <MasterPicker
          kind="unit"
          label={t('products.purchaseUnit')}
          value={form.purchaseUnitId}
          onChange={(value) => set({ purchaseUnitId: value })}
          include={convertible}
          unitGroup={stockUnit}
        />

        <MasterPicker
          kind="unit"
          label={t('products.salesUnit')}
          value={form.salesUnitId}
          onChange={(value) => set({ salesUnitId: value })}
          include={convertible}
          unitGroup={stockUnit}
        />
      </Section>

      <Section title={t('products.classification')}>
        <MasterPicker
          kind="category"
          label={t('products.category')}
          required
          value={form.categoryId}
          onChange={(value) => set({ categoryId: value })}
        />
        <MasterPicker
          kind="brand"
          label={t('products.brand')}
          clearable
          placeholder={t('products.noBrand')}
          value={form.brandId}
          onChange={(value) => set({ brandId: value })}
        />
        {taxOn && (
          <MasterPicker
            kind="taxRate"
            label={t('products.taxRate')}
            clearable
            placeholder={t('taxRates.none')}
            value={form.taxSlabId}
            onChange={(value) => set({ taxSlabId: value })}
          />
        )}
      </Section>

      {/* Two rows of four: how it is costed, then what it sells for. */}
      <Section title={`${t('products.rates')} · ${product.currency}`} columns={4}>
        <Field label={t('products.costingMethod')}>
          <SearchSelect
            value={form.costingMethod}
            onChange={(value) => set({ costingMethod: value })}
            label={t('products.costingMethod')}
            options={[
              { value: '1', label: t('products.costingLastPurchase') },
              { value: '2', label: t('products.costingAverage') },
            ]}
          />
        </Field>
        {/* What it costs, and the two percentages that would give it back. */}
        {seesCost && (
          <>
            {money('cost')}
            {percent('corPercentage')}
            {percent('profitPercentage')}
          </>
        )}
        {money('retailRate')}
        {money('wholesaleRate')}
        {money('otherRate')}
        {money('maximumRetailPrice')}
      </Section>
    </>
  );
}

/** Tab 2 — the particulars printed on the box, where it sits, and how it is stocked. */
function DetailsFields({
  form,
  set,
  stocked,
  deviceAttributes,
}: {
  readonly form: ProductForm;
  readonly set: (patch: Partial<ProductForm>) => void;
  /** Whether it is kept on a shelf: a service is neither reordered nor tracked. */
  readonly stocked: boolean;
  readonly deviceAttributes: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const serialsOn = useSerialNumbersEnabled();
  const batchRules = useBatchRules();
  // Read once: unticking the box must not take it away before the change is saved.
  const [wasBatched] = useState(form.tracksBatches);

  const text = (key: keyof ProductForm, label: string): React.JSX.Element => (
    <Field key={key} label={label}>
      <input
        value={form[key] as string}
        onChange={(e) => set({ [key]: e.target.value } as Partial<ProductForm>)}
        className="field-input"
      />
    </Field>
  );

  return (
    <>
      <Section title={t('products.details')}>
        {text('itemName', t('products.itemName'))}
        {text('manufacturer', t('products.manufacturer'))}
        {text('label', t('products.label'))}
        {text('size', t('products.size'))}
        {text('origin', t('products.origin'))}
        {text('rack', t('products.rack'))}
        {text('bin', t('products.bin'))}
      </Section>

      {deviceAttributes && (
        <Section title={t('products.deviceAttributes')}>
          {text('device', t('products.device'))}
          {text('colour', t('products.colour'))}
          {text('battery', t('products.battery'))}
          {text('ram', t('products.ram'))}
          {text('storage', t('products.storage'))}
        </Section>
      )}

      {stocked && (
        <Section title={t('products.orderLevels')}>
          <NumberField
            label={t('products.minimumLevel')}
            value={form.minimumLevel}
            onChange={(value) => set({ minimumLevel: value })}
          />
          <NumberField
            label={t('products.reorderLevel')}
            value={form.reorderLevel}
            onChange={(value) => set({ reorderLevel: value })}
          />
          <NumberField
            label={t('products.maximumLevel')}
            value={form.maximumLevel}
            onChange={(value) => set({ maximumLevel: value })}
          />

          <Field label={t('products.movement')}>
            <SearchSelect
              value={form.movement}
              onChange={(value) => set({ movement: value })}
              label={t('products.movement')}
              options={[
                { value: '0', label: t('products.movementUnclassified') },
                { value: '1', label: t('products.movementFast') },
                { value: '2', label: t('products.movementNormal') },
                { value: '3', label: t('products.movementSlow') },
                { value: '4', label: t('products.movementDead') },
              ]}
            />
          </Field>
        </Section>
      )}

      <Section title={t('products.tracking')}>
        {/* A product already on batches keeps the box with batch management off, so it
            can still be seen to be, and taken off them once its stock is gone. */}
        {stocked && (batchRules.managed || wasBatched) && (
          <Check
            label={t('products.tracksBatches')}
            checked={form.tracksBatches}
            onChange={(value) => set({ tracksBatches: value })}
          />
        )}
        {/* Both at once is allowed and normal: a handset arrives in a batch and still
            carries its own IMEI. Offered only where the firm has switched serial
            numbers on in Settings. */}
        {stocked && serialsOn && (
          <Check
            label={t('products.tracksSerialNumbers')}
            checked={form.tracksSerialNumbers}
            onChange={(value) => set({ tracksSerialNumbers: value })}
          />
        )}
        <Check
          label={t('products.isPacking')}
          checked={form.isPacking}
          onChange={(value) => set({ isPacking: value })}
        />
        <Check
          label={t('products.hideInPos')}
          checked={form.hideInPos}
          onChange={(value) => set({ hideInPos: value })}
        />

        {form.tracksBatches && batchRules.expiry && (
          <NumberField
            label={t('products.shelfLifeDays')}
            value={form.shelfLifeDays}
            onChange={(value) => set({ shelfLifeDays: value })}
          />
        )}
      </Section>
    </>
  );
}

/** A figure shown to a fixed number of places, tidied back to them when left. */
function FixedField({
  label,
  value,
  places,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly places: number;
  readonly onChange: (value: string) => void;
}): React.JSX.Element {
  return (
    <label className="block">
      <span className="field-label">{label}</span>
      <input
        type="number"
        step="any"
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => {
          const parsed = Number(value);
          onChange(
            Number.isFinite(parsed) ? parsed.toFixed(places) : (0).toFixed(places),
          );
        }}
        className="field-input text-end font-mono tabular-nums"
      />
    </label>
  );
}

/**
 * Tab 3 — the multiple-rate barcode grid.
 *
 * A barcode left without rates prices as the product does; one given rates is the
 * same goods sold under another label at another price, which is what the grid is
 * for.
 */
function BarcodesTab({
  product,
  run,
  busy,
}: {
  readonly product: ProductDetail;
  readonly run: (action: () => Promise<void>) => void;
  readonly busy: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const mayEdit = useMay('inventory:product')('edit');
  const seesCost = useSeesCost();
  const [barcode, setBarcode] = useState('');
  const [cost, setCost] = useState('');
  const [retailRate, setRetailRate] = useState('');
  const [wholesaleRate, setWholesaleRate] = useState('');
  const [maximumRetailPrice, setMaximumRetailPrice] = useState('');

  // The product's one Save also adds a barcode typed here and not yet added.
  usePendingSave('barcode', async () => {
    if (!barcode.trim()) return;
    await addProductBarcode(product.id, {
      barcode: barcode.trim(),
      cost: optional(cost),
      retailRate: optional(retailRate),
      wholesaleRate: optional(wholesaleRate),
      maximumRetailPrice: optional(maximumRetailPrice),
    });
    setBarcode('');
    setCost('');
    setRetailRate('');
    setWholesaleRate('');
    setMaximumRetailPrice('');
  });

  return (
    <div className="space-y-4">
      {mayEdit && (
        <form
          data-no-confirm=""
          className="panel toolbar"
          onSubmit={(event) => {
            event.preventDefault();

            if (!barcode.trim()) {
              return;
            }

            run(async () => {
              await addProductBarcode(product.id, {
                barcode: barcode.trim(),
                // Null rather than zero when left blank: null means "price as the
                // product does", and zero would mean "free".
                cost: optional(cost),
                retailRate: optional(retailRate),
                wholesaleRate: optional(wholesaleRate),
                maximumRetailPrice: optional(maximumRetailPrice),
              });
            });

            setBarcode('');
            setCost('');
            setRetailRate('');
            setWholesaleRate('');
            setMaximumRetailPrice('');
          }}
        >
          <Compact
            label={t('products.barcode')}
            value={barcode}
            onChange={setBarcode}
            barcode
          />
          <Compact label={t('products.cost')} value={cost} onChange={setCost} numeric />
          <Compact
            label={t('products.retailRate')}
            value={retailRate}
            onChange={setRetailRate}
            numeric
          />
          <Compact
            label={t('products.wholesaleRate')}
            value={wholesaleRate}
            onChange={setWholesaleRate}
            numeric
          />
          <Compact
            label={t('products.maximumRetailPrice')}
            value={maximumRetailPrice}
            onChange={setMaximumRetailPrice}
            numeric
          />

          <button type="submit" disabled={busy} className="btn-primary">
            {t('masters.add')}
          </button>
        </form>
      )}

      <div className="table-wrap max-h-[70vh] overflow-y-auto">
        <table className="table">
          <thead className="bg-surface-3">
            <tr>
              <th className="px-3 py-2 text-start font-semibold">
                {t('products.barcode')}
              </th>
              {seesCost && (
                <th className="px-3 py-2 text-end font-semibold">{t('products.cost')}</th>
              )}
              <th className="px-3 py-2 text-end font-semibold">
                {t('products.retailRate')}
              </th>
              <th className="px-3 py-2 text-end font-semibold">
                {t('products.wholesaleRate')}
              </th>
              <th className="px-3 py-2 text-end font-semibold">
                {t('products.maximumRetailPrice')}
              </th>
              <th className="text-end" />
            </tr>
          </thead>
          <tbody>
            {product.barcodes.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-sm text-ink-muted">
                  {t('products.noBarcodes')}
                </td>
              </tr>
            ) : (
              product.barcodes.map((row) => (
                <tr key={row.id} className="border-t border-line">
                  <td className="px-3 py-1.5 font-mono">{row.barcode}</td>
                  {seesCost && <td className="cell-numeric">{moneyAlways(row.cost)}</td>}
                  <td className="cell-numeric">{moneyAlways(row.retailRate)}</td>
                  <td className="cell-numeric">{moneyAlways(row.wholesaleRate)}</td>
                  <td className="cell-numeric">{moneyAlways(row.maximumRetailPrice)}</td>
                  <td className="px-3 py-1.5 text-end">
                    {mayEdit && (
                      <button
                        type="button"
                        disabled={busy}
                        className="rounded-md border border-line px-2 py-0.5 text-xs font-medium text-ink-muted transition hover:border-line-strong hover:bg-surface-3 hover:text-ink disabled:pointer-events-none disabled:opacity-40"
                        onClick={() =>
                          run(async () => {
                            await removeProductBarcode(product.id, row.id);
                          })
                        }
                      >
                        {t('products.removeBarcode')}
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Blank means "not stated", which the API expects as null rather than an empty string. */
function blank(value: string): string | null {
  return value.trim() || null;
}

/** A figure a field must always carry, blank reading as zero. */
function number(value: string): number {
  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : 0;
}

/** A figure a field may leave unstated, where zero and blank mean different things. */
function optional(value: string): number | null {
  return value.trim() ? number(value) : null;
}

/**
 * A block of the editor, on a grid of its own.
 *
 * Six columns where one field deserves more room than the rest, three where they are
 * all alike. The identity block is the case that needs it: a code is six characters
 * and the description is the product's name, and on an even three-column grid the
 * two were given the same 384px — a box with five characters in it and four fifths
 * of it empty, beside the one field on the screen a long name will not fit in.
 *
 * Six and not four, so the wide field is still a whole number of the same tracks
 * everything else sits on. The description takes four of six and the code takes two,
 * which leaves every column boundary on the page where the rows below it put theirs:
 * a form whose second row does not line up with its first is the thing that reads as
 * broken, whatever the fields are worth.
 */
function Section({
  title,
  columns = 3,
  children,
}: {
  readonly title: string;
  readonly columns?: 3 | 4 | 6;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-semibold text-ink-muted uppercase">{title}</legend>

      <div
        className={clsx(
          'grid gap-4 sm:grid-cols-2',
          columns === 6 && 'lg:grid-cols-6',
          columns === 4 && 'lg:grid-cols-4',
          columns === 3 && 'lg:grid-cols-3',
        )}
      >
        {children}
      </div>
    </fieldset>
  );
}

/** The span classes, written out so the stylesheet's scanner can see them. */
const SPAN: Record<number, string> = {
  1: 'lg:col-span-1',
  2: 'lg:col-span-2',
  3: 'lg:col-span-3',
  4: 'lg:col-span-4',
};

function Field({
  label,
  span,
  children,
}: {
  readonly label: string;
  /** How many of a six-column section this field takes, above `lg`. */
  readonly span?: 1 | 2 | 3 | 4;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <label className={clsx('block', span !== undefined && SPAN[span])}>
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

function NumberField({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}): React.JSX.Element {
  return (
    <label className="block">
      <span className="field-label">{label}</span>
      <input
        type="number"
        step="any"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="field-input text-end"
      />
    </label>
  );
}

function Check({
  label,
  checked,
  onChange,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (value: boolean) => void;
}): React.JSX.Element {
  return (
    <label className="flex items-center gap-2 self-end pb-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

function Compact({
  label,
  value,
  onChange,
  numeric = false,
  barcode = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly numeric?: boolean;
  /** The barcode box, highlighted as it is on every screen. */
  readonly barcode?: boolean;
}): React.JSX.Element {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <input
        {...(numeric ? { type: 'number', step: 'any' } : {})}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={clsx(
          'field-input w-full sm:w-32',
          numeric && 'text-end',
          barcode && 'field-barcode sm:w-44',
        )}
      />
    </label>
  );
}

function Tab({
  active,
  onClick,
  children,
}: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={clsx(
        '-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition sm:px-4',
        active
          ? 'border-brand-600 text-brand-700 dark:text-brand-100'
          : 'border-transparent text-ink-muted hover:border-line-strong hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}

function Alert({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <div role="alert" className="alert-error">
      {children}
    </div>
  );
}
