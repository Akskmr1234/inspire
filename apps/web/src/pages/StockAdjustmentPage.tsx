import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { LoadFailed } from '@/components/LoadFailed';
import { Modal } from '@/components/Modal';
import { PageHeading } from '@/components/PageHeading';
import { SearchSelect } from '@/components/SearchSelect';
import { PageTabs, StockHistoryTable } from '@/components/StockHistory';
import { productOption } from '@/components/DocumentLines';
import { ProductPictureLabel } from '@/components/product/ProductThumbnail';
import { useProductThumbnails } from '@/lib/photos';
import { BarcodeScan } from '@/components/BarcodeScan';
import {
  SerialLineSummary,
  SerialPickerDialog,
  useSerialNumbersEnabled,
} from '@/components/SerialNumbers';
import type { ApiError } from '@/lib/api';
import { listMaster, type WarehouseSummary } from '@/lib/inventory';
import { useGodownsOn, useStartingGodown } from '@/stores/settings';
import { moneyAlways } from '@/lib/money';
import { listProducts, type ProductSummary } from '@/lib/products';
import { downloadCsv, readSpreadsheet, type SheetRows } from '@/lib/spreadsheet';
import {
  createStockDocument,
  fetchBatchStock,
  fetchStockValuation,
  StockDocumentType,
  StockHistoryKind,
  type BatchStockReport,
  type StockValuationReport,
} from '@/lib/stock';
import { useSeesCost } from '@/lib/rights';
import { useSession } from '@/stores/session';
import { Alert, StockOperationsPage } from '@/pages/StockOperationsPage';
import { today as currentDay } from '@/lib/dates';
import { quantityText } from '@/lib/quantity';
import { useUploadLimit } from '@/lib/uploads';
import { useSearchParams } from 'react-router-dom';

/** How many rows the count grid draws at once. A shop's whole master would be thousands. */
const PAGE = 200;

/** One product on the count - or one batch of it - with the figures it is judged by. */
interface CountRow {
  /** The product, and its batch where it is held in them. */
  readonly key: string;
  readonly product: ProductSummary;
  readonly batchId: string | null;
  readonly batchNumber: string;
  readonly expiresOn: string | null;
  readonly system: number;
  readonly averageCost: number;
}

/** What the uploaded sheet said that could not be matched to a product. */
interface UploadResult {
  readonly matched: number;
  readonly unmatched: readonly string[];
}

/**
 * The tab a screen is on, kept in its address so that coming back from a document opened
 * off the history lands on the history again. The first tab is the screen's plain address.
 */
function useTabInAddress<TTab extends string>(
  tabs: readonly [TTab, ...TTab[]],
): readonly [TTab, (tab: TTab) => void] {
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');

  return [
    tabs.find((tab) => tab === asked) ?? tabs[0],
    (tab) => setParams(tab === tabs[0] ? {} : { tab }, { replace: true }),
  ];
}

/**
 * Stock adjustment: correcting the books to what is on the shelf.
 *
 * The count is entered here, by hand or from a spreadsheet the storekeeper filled in,
 * and compared with what the system holds before anything moves. Only what was counted
 * is adjusted - a product nobody counted is not a product found to be missing - and the
 * differences are shown for review, with what they are worth, before they post. The
 * posting is one physical verification document, so the history, the stock ledger and
 * the accounts all carry the same correction.
 *
 * A batch-tracked product has a row for each of its batches: a product's total says
 * nothing about which lot is short.
 */
export function StockAdjustmentPage(): React.JSX.Element {
  const { t } = useTranslation();
  const [tab, setTab] = useTabInAddress(['count', 'history'] as const);

  return (
    <section className="page">
      {/* The history's report frame carries its own heading, so this one is the
          count's alone: two in one bar would fight over it. */}
      {tab === 'count' && <PageHeading title={t('nav.stockAdjustment')} />}
      <PageTabs
        tabs={[
          { value: 'count', label: t('adjustment.countTab') },
          { value: 'history', label: t('adjustment.historyTab') },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'count' ? (
        <CountSheet onPosted={() => setTab('history')} />
      ) : (
        <StockHistoryTable
          kind={StockHistoryKind.adjustments}
          title={t('adjustment.historyTitle')}
        />
      )}
    </section>
  );
}

function CountSheet({ onPosted }: { readonly onPosted: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const can = useSession((state) => state.can);
  const seesCost = useSeesCost();
  const godownsOn = useGodownsOn();
  const fileInput = useRef<HTMLInputElement>(null);
  const sheetLimit = useUploadLimit('countSheets');
  const thumbnails = useProductThumbnails();

  const today = currentDay();
  const [date, setDate] = useState(today);
  const [warehouseId, setWarehouseId] = useState('');
  const [reason, setReason] = useState('');
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<'all' | 'counted' | 'differences'>('all');
  const [counted, setCounted] = useState<ReadonlyMap<string, string>>(new Map());
  const [extra, setExtra] = useState<readonly string[]>([]);
  // The units found or missing on each row, and the row they are being chosen for.
  const [units, setUnits] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  const [naming, setNaming] = useState<string | null>(null);
  const serialsOn = useSerialNumbersEnabled();
  const [upload, setUpload] = useState<UploadResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);

  const warehouses = useQuery<readonly WarehouseSummary[], ApiError>({
    queryKey: ['warehouses', false],
    queryFn: () => listMaster<WarehouseSummary>('warehouses', false),
  });

  const places = (warehouses.data ?? []).filter((warehouse) => !warehouse.isTransit);
  const startingId = useStartingGodown(places);
  const place = warehouseId || startingId;

  const products = useQuery<readonly ProductSummary[], ApiError>({
    queryKey: ['products', '', '', false],
    queryFn: () => listProducts('', '', false),
  });

  const valuation = useQuery<StockValuationReport, ApiError>({
    queryKey: ['stock-valuation', 'count', place],
    queryFn: () => fetchStockValuation(place, '', true),
    enabled: place !== '',
  });

  // What each batch holds, for the products counted by batch rather than in all.
  const batchStock = useQuery<BatchStockReport, ApiError>({
    queryKey: ['batch-stock', 'count', place],
    queryFn: () => fetchBatchStock(place, '', true),
    enabled: place !== '',
  });

  const countable = useMemo(
    () =>
      (products.data ?? []).filter(
        (product) => product.itemType === 1 && product.isActive,
      ),
    [products.data],
  );

  // What a count is judged by. Without it every product would seem to be one the books
  // hold none of, and each figure typed a gain.
  const unread = [warehouses, products, valuation, batchStock].find(
    (query) => query.isError,
  );
  const judged =
    valuation.data !== undefined &&
    (batchStock.data !== undefined ||
      !countable.some((product) => product.tracksBatches));

  const positions = useMemo(() => {
    const map = new Map<string, { quantity: number; averageCost: number }>();

    for (const row of valuation.data?.rows ?? []) {
      map.set(row.productId, { quantity: row.quantity, averageCost: row.averageCost });
    }

    return map;
  }, [valuation.data]);

  // The products the warehouse has ever held, and any the count added. A product that
  // has never been here is offered through the picker rather than listed.
  const rows = useMemo<readonly CountRow[]>(
    () =>
      countable
        .filter(
          (product) =>
            product.tracksBatches ||
            positions.has(product.id) ||
            counted.has(product.id) ||
            extra.includes(product.id),
        )
        .flatMap((product): readonly CountRow[] =>
          product.tracksBatches
            ? (batchStock.data?.rows ?? [])
                .filter((batch) => batch.productId === product.id)
                .map((batch) => ({
                  key: `${product.id}|${batch.batchId}`,
                  product,
                  batchId: batch.batchId,
                  batchNumber: batch.batchNumber,
                  expiresOn: batch.expiresOn,
                  system: batch.quantity,
                  averageCost: batch.unitCost,
                }))
            : [
                {
                  key: product.id,
                  product,
                  batchId: null,
                  batchNumber: '',
                  expiresOn: null,
                  system: positions.get(product.id)?.quantity ?? 0,
                  averageCost: positions.get(product.id)?.averageCost ?? product.cost,
                },
              ],
        ),
    [countable, positions, batchStock.data, counted, extra],
  );
  const anyBatched = rows.some((row) => row.batchId !== null);
  const anySerialised =
    serialsOn && rows.some((row) => row.product.tracksSerialNumbers === true);

  const difference = (row: CountRow): number | null => {
    const entered = counted.get(row.key);
    return entered === undefined || entered.trim() === ''
      ? null
      : Number(entered) - row.system;
  };

  // A batch that sold out long ago is kept off the sheet, which would fill up with them;
  // finding its product brings it back, for goods that turn up in one after all.
  const soldOut = (row: CountRow): boolean =>
    row.batchId !== null && row.system === 0 && !counted.has(row.key);

  const filtered = rows.filter((row) => {
    const term = search.trim().toLowerCase();
    const matches =
      !term ||
      row.product.code.toLowerCase().includes(term) ||
      row.product.description.toLowerCase().includes(term) ||
      row.batchNumber.toLowerCase().includes(term);
    const diff = difference(row);

    return (
      matches &&
      (term !== '' || !soldOut(row)) &&
      (show === 'all' ||
        (show === 'counted' && diff !== null) ||
        (show === 'differences' && diff !== null && diff !== 0))
    );
  });

  const countedRows = rows.filter((row) => difference(row) !== null);
  const changed = countedRows.filter((row) => difference(row) !== 0);
  const gain = changed.reduce(
    (sum, row) => sum + Math.max(difference(row) ?? 0, 0) * row.averageCost,
    0,
  );
  const loss = changed.reduce(
    (sum, row) => sum + Math.min(difference(row) ?? 0, 0) * row.averageCost,
    0,
  );

  const setCount = (key: string, value: string): void =>
    setCounted((current) => {
      const next = new Map(current);
      if (value === '') {
        next.delete(key);
      } else {
        next.set(key, value);
      }
      return next;
    });

  /** The units named on a row, while it still differs; a row put right names none. */
  const unitsOf = (row: CountRow): readonly string[] =>
    serialsOn && row.product.tracksSerialNumbers && (difference(row) ?? 0) !== 0
      ? (units.get(row.key) ?? [])
      : [];
  const namedRow = rows.find((row) => row.key === naming);

  const mutation = useMutation<string, ApiError>({
    mutationFn: async () => {
      const posted = await createStockDocument({
        type: StockDocumentType.physicalVerification,
        date,
        warehouseId: place,
        narration: reason.trim() || null,
        postImmediately: true,
        lines: countedRows.map((row) => ({
          productId: row.product.id,
          quantity: Number(counted.get(row.key)),
          batchId: row.batchId,
          serialNumbers: unitsOf(row).length > 0 ? unitsOf(row) : null,
        })),
      });

      return posted.number;
    },
    onSuccess: async () => {
      setReviewing(false);
      setCounted(new Map());
      setUnits(new Map());
      setExtra([]);
      setUpload(null);
      setReason('');
      await queryClient.invalidateQueries({ queryKey: ['stock-valuation'] });
      await queryClient.invalidateQueries({ queryKey: ['batch-stock'] });
      await queryClient.invalidateQueries({ queryKey: ['product-batches'] });
      await queryClient.invalidateQueries({ queryKey: ['serial-picker'] });
      await queryClient.invalidateQueries({ queryKey: ['stock-history'] });
      await queryClient.invalidateQueries({ queryKey: ['stock-documents'] });
      onPosted();
    },
  });

  const applySheet = (sheet: SheetRows): void => {
    const header = sheet.findIndex(
      (row) =>
        row.some((cell) => /code|barcode|item/i.test(cell)) &&
        row.some((cell) => /count|actual|physical|qty|quantity/i.test(cell)),
    );

    const headings = header >= 0 ? (sheet[header] ?? []) : [];
    const codeColumn = Math.max(
      0,
      headings.findIndex((cell) => /code|barcode|item/i.test(cell)),
    );

    // The counted column by name, preferring "counted" or "actual" over a bare
    // "quantity" - the template carries both the system's figure and the count.
    const byName = (pattern: RegExp): number =>
      headings.findIndex((cell) => pattern.test(cell));
    let countColumn = byName(/count|actual|physical/i);
    if (countColumn < 0) countColumn = byName(/qty|quantity/i);

    const batchColumn = byName(/batch|lot|دفعة/i);
    const byCode = new Map(
      countable.map((product) => [product.code.trim().toLowerCase(), product]),
    );
    const next = new Map(counted);
    const added: string[] = [];
    const unmatched: string[] = [];
    let matched = 0;

    for (const row of sheet.slice(header + 1)) {
      const code = (row[codeColumn] ?? '').trim();
      const cells = countColumn >= 0 ? [row[countColumn] ?? ''] : [...row].reverse();
      const quantity = cells
        .map((cell) => cell.trim().replace(',', '.'))
        .find((cell) => cell !== '' && Number.isFinite(Number(cell)));

      if (!code || quantity === undefined) {
        continue;
      }

      const product = byCode.get(code.toLowerCase());

      if (!product) {
        unmatched.push(code);
        continue;
      }

      if (product.tracksBatches) {
        const named = batchColumn >= 0 ? (row[batchColumn] ?? '').trim() : '';
        const lots = rows.filter((candidate) => candidate.product.id === product.id);
        // A sheet that does not say which batch says enough where there is only one.
        const lot = named
          ? lots.find(
              (candidate) => candidate.batchNumber.toLowerCase() === named.toLowerCase(),
            )
          : lots.length === 1
            ? lots[0]
            : undefined;

        if (!lot) {
          unmatched.push(named ? `${code} / ${named}` : code);
          continue;
        }

        next.set(lot.key, quantity);
        matched++;
        continue;
      }

      next.set(product.id, quantity);
      added.push(product.id);
      matched++;
    }

    setCounted(next);
    setExtra((current) => [...new Set([...current, ...added])]);
    setUpload({ matched, unmatched });
    setShow('counted');
  };

  const onFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;

    const refusal = sheetLimit.refusal(file);
    setProblem(refusal);

    try {
      if (refusal === null) applySheet(await readSpreadsheet(file));
    } catch {
      setProblem(t('adjustment.unreadable'));
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const template = (): void =>
    downloadCsv(`stock-count-${today}.csv`, [
      [
        t('adjustment.colCode'),
        t('adjustment.colDescription'),
        ...(anyBatched ? [t('stock.batch')] : []),
        t('adjustment.colUnit'),
        t('adjustment.colSystem'),
        t('adjustment.colCounted'),
      ],
      ...rows
        .filter((row) => !soldOut(row))
        .map((row) => [
          row.product.code,
          row.product.description,
          ...(anyBatched ? [row.batchNumber] : []),
          row.product.stockUnitCode,
          String(row.system),
          counted.get(row.key) ?? '',
        ]),
    ]);

  return (
    <div className="space-y-4">
      <div className="card card-body grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className="field-label">{t('stock.date')}</span>
          <input
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
            className="field-input"
          />
        </label>
        <label className={clsx('block', !godownsOn && 'hidden')}>
          <span className="field-label">{t('stock.warehouse')}</span>
          <SearchSelect
            value={place}
            onChange={(next) => {
              setWarehouseId(next);
              setCounted(new Map());
              setUnits(new Map());
              setExtra([]);
              setUpload(null);
            }}
            label={t('stock.warehouse')}
            placeholder={t('stock.choose')}
            options={places.map((warehouse) => ({
              value: warehouse.id,
              label: warehouse.name,
            }))}
          />
        </label>
        <label className="block lg:col-span-2">
          <span className="field-label">{t('history.reason')}</span>
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('adjustment.reasonPlaceholder')}
            className="field-input"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="field min-w-48 flex-1">
          <span className="field-label">{t('adjustment.search')}</span>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="field-input"
          />
        </label>
        <label className="field w-full sm:w-auto">
          <span className="field-label">{t('adjustment.show')}</span>
          <select
            value={show}
            onChange={(event) => setShow(event.target.value as typeof show)}
            className="field-input"
          >
            <option value="all">{t('adjustment.showAll')}</option>
            <option value="counted">{t('adjustment.showCounted')}</option>
            <option value="differences">{t('adjustment.showDifferences')}</option>
          </select>
        </label>
        <div className="field w-full sm:w-64">
          <span className="field-label">{t('adjustment.addProduct')}</span>
          <SearchSelect
            value=""
            onChange={(productId) => {
              if (productId) {
                setExtra((current) => [...new Set([...current, productId])]);
                setSearch('');
              }
            }}
            label={t('adjustment.addProduct')}
            placeholder={t('stock.choose')}
            options={countable
              .filter(
                (product) =>
                  // A batch has to have come in before it can be counted.
                  !product.tracksBatches &&
                  !positions.has(product.id) &&
                  !extra.includes(product.id),
              )
              .map((product) => productOption(product, 0, thumbnails))}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        {/* Counting by scanner: each scan is one more of the product on the shelf. */}
        <BarcodeScan
          className="min-w-64 flex-1"
          products={products.data ?? []}
          onScan={(product) => {
            if (!countable.some((candidate) => candidate.id === product.id)) {
              return t('adjustment.notCountable', { code: product.code });
            }

            const lots = rows.filter(
              (row) => row.product.id === product.id && row.batchId !== null,
            );

            if (product.tracksBatches && lots.length !== 1) {
              setSearch(product.code);
              return t(
                lots.length === 0 ? 'adjustment.noBatches' : 'adjustment.whichBatch',
                { code: product.code },
              );
            }

            const key = lots[0]?.key ?? product.id;
            const next = (Number(counted.get(key)) || 0) + 1;
            if (!product.tracksBatches) {
              setExtra((current) => [...new Set([...current, product.id])]);
            }
            setCount(key, String(next));
            return next;
          }}
        />
        <button
          type="button"
          onClick={template}
          className="btn-secondary max-sm:flex-1 max-sm:whitespace-nowrap"
        >
          {t('adjustment.downloadSheet')}
        </button>
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          title={sheetLimit.note}
          className="btn-secondary max-sm:flex-1 max-sm:whitespace-nowrap"
        >
          {t('adjustment.uploadSheet')}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".xlsx,.csv,text/csv"
          className="hidden"
          onChange={(event) => void onFile(event.target.files?.[0])}
        />
      </div>

      {problem && <Alert tone="error">{problem}</Alert>}
      {unread && <LoadFailed query={unread} />}
      {upload && (
        <Alert tone={upload.unmatched.length > 0 ? 'muted' : 'ok'}>
          {t('adjustment.uploaded', { count: upload.matched })}
          {upload.unmatched.length > 0 && (
            <span className="block text-xs">
              {t('adjustment.unmatched', { count: upload.unmatched.length })}{' '}
              {upload.unmatched.slice(0, 20).join(', ')}
              {upload.unmatched.length > 20 ? '…' : ''}
            </span>
          )}
        </Alert>
      )}

      <div className="overflow-x-auto sm:max-h-[60vh] sm:overflow-y-auto sm:rounded-xl sm:border sm:border-line sm:bg-surface sm:shadow-card">
        <table className="line-table">
          <thead className="bg-surface-2 text-[13px] text-ink-muted">
            <tr>
              <th className="px-3 py-2 text-start font-semibold">{t('stock.product')}</th>
              {anyBatched && (
                <th className="px-3 py-2 text-start font-semibold">{t('stock.batch')}</th>
              )}
              <th className="px-3 py-2 text-end font-semibold">
                {t('adjustment.colSystem')}
              </th>
              <th className="px-3 py-2 text-end font-semibold">
                {t('adjustment.colCounted')}
              </th>
              <th className="px-3 py-2 text-end font-semibold">
                {t('history.adjusted')}
              </th>
              {anySerialised && (
                <th className="px-3 py-2 text-start font-semibold">{t('stock.units')}</th>
              )}
              {seesCost && (
                <th className="px-3 py-2 text-end font-semibold">{t('stock.value')}</th>
              )}
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, PAGE).map((row) => {
              const diff = difference(row);

              return (
                <tr key={row.key} className="border-t border-line">
                  <td data-label={t('stock.product')} className="px-3 py-1.5">
                    <ProductPictureLabel
                      productId={row.product.id}
                      name={row.product.description}
                      thumbnails={thumbnails}
                    >
                      <span className="font-mono text-xs text-ink-muted">
                        {row.product.code}
                      </span>{' '}
                      {row.product.description}
                    </ProductPictureLabel>
                  </td>
                  {anyBatched && (
                    <td data-label={t('stock.batch')} className="px-3 py-1.5">
                      {row.batchNumber && (
                        <span className="font-mono text-xs">{row.batchNumber}</span>
                      )}
                      {row.expiresOn && (
                        <span className="block text-xs whitespace-nowrap text-ink-muted">
                          {t('stock.expiresOn')} <bdi>{row.expiresOn}</bdi>
                        </span>
                      )}
                    </td>
                  )}
                  <td data-label={t('adjustment.colSystem')} className="cell-numeric">
                    {quantityText(row.system)} {row.product.stockUnitCode}
                  </td>
                  <td
                    data-label={t('adjustment.colCounted')}
                    className="px-2 py-1 text-end"
                  >
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={counted.get(row.key) ?? ''}
                      onChange={(event) => setCount(row.key, event.target.value)}
                      aria-label={t('adjustment.colCounted')}
                      className="field-input-sm w-28 text-end font-mono tabular-nums"
                    />
                  </td>
                  <td
                    data-label={t('history.adjusted')}
                    className={clsx(
                      'cell-numeric',
                      diff !== null &&
                        diff > 0 &&
                        'text-emerald-700 dark:text-emerald-300',
                      diff !== null && diff < 0 && 'text-red-700 dark:text-red-300',
                    )}
                  >
                    {diff === null ? '' : `${diff > 0 ? '+' : ''}${quantityText(diff)}`}
                  </td>
                  {anySerialised && (
                    <td data-label={t('stock.units')} className="px-3 py-1.5">
                      {row.product.tracksSerialNumbers && diff !== null && diff !== 0 && (
                        <SerialLineSummary
                          chosen={unitsOf(row)}
                          quantity={Math.abs(diff)}
                          onOpen={() => setNaming(row.key)}
                        />
                      )}
                    </td>
                  )}
                  {seesCost && (
                    <td data-label={t('stock.value')} className="cell-numeric">
                      {diff === null || diff === 0
                        ? ''
                        : moneyAlways(diff * row.averageCost)}
                    </td>
                  )}
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-sm text-ink-muted">
                  {place
                    ? t('adjustment.nothingToCount')
                    : t('adjustment.chooseWarehouse')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {filtered.length > PAGE && (
        <p className="text-xs text-ink-muted">
          {t('adjustment.showingFirst', { shown: PAGE, total: filtered.length })}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3 border-t border-line/60 pt-3 text-sm">
        <span>
          {t('adjustment.summary', {
            counted: countedRows.length,
            changed: changed.length,
          })}
        </span>
        {seesCost && changed.length > 0 && (
          <span className="text-xs text-ink-muted">
            {t('adjustment.gain')} {moneyAlways(gain)} · {t('adjustment.loss')}{' '}
            {moneyAlways(loss)}
          </span>
        )}
        <button
          type="button"
          disabled={
            countedRows.length === 0 ||
            !place ||
            !judged ||
            !can('inventory:stock-adjustment:create')
          }
          onClick={() => setReviewing(true)}
          className="btn-primary ms-auto"
        >
          {t('adjustment.review')}
        </button>
      </div>

      {namedRow && (
        <SerialPickerDialog
          productId={namedRow.product.id}
          productLabel={`${namedRow.product.code} — ${namedRow.product.description}`}
          warehouseId={place}
          direction={(difference(namedRow) ?? 0) > 0 ? 'in' : 'out'}
          chosen={unitsOf(namedRow)}
          quantity={Math.abs(difference(namedRow) ?? 0)}
          fixedQuantity
          batchNumber={(difference(namedRow) ?? 0) > 0 ? '' : namedRow.batchNumber}
          onClose={() => setNaming(null)}
          onDone={(numbers) => {
            setUnits((current) => new Map(current).set(namedRow.key, numbers));
            setNaming(null);
          }}
        />
      )}

      {reviewing && (
        <Modal
          title={t('adjustment.reviewTitle')}
          size="wide"
          onClose={() => setReviewing(false)}
        >
          <div className="space-y-4">
            {mutation.isError && (
              <Alert tone="error">{mutation.error.detail || mutation.error.code}</Alert>
            )}
            <p className="text-sm">
              {t('adjustment.reviewIntro', {
                counted: countedRows.length,
                changed: changed.length,
                warehouse: places.find((warehouse) => warehouse.id === place)?.name ?? '',
              })}
            </p>
            <div className="overflow-x-auto sm:max-h-[50vh] sm:overflow-y-auto sm:rounded-xl sm:border sm:border-line">
              <table className="line-table">
                <thead className="bg-surface-2 text-[13px] text-ink-muted">
                  <tr>
                    <th className="px-3 py-2 text-start font-semibold">
                      {t('stock.product')}
                    </th>
                    <th className="px-3 py-2 text-end font-semibold">
                      {t('history.previous')}
                    </th>
                    <th className="px-3 py-2 text-end font-semibold">
                      {t('history.actual')}
                    </th>
                    <th className="px-3 py-2 text-end font-semibold">
                      {t('history.adjusted')}
                    </th>
                    {seesCost && (
                      <th className="px-3 py-2 text-end font-semibold">
                        {t('stock.value')}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {changed.map((row) => {
                    const diff = difference(row) ?? 0;
                    return (
                      <tr key={row.key} className="border-t border-line">
                        <td data-label={t('stock.product')} className="px-3 py-1.5">
                          <span className="font-mono text-xs text-ink-muted">
                            {row.product.code}
                          </span>{' '}
                          {row.product.description}
                          {row.batchNumber && (
                            <span className="block font-mono text-xs text-ink-muted">
                              {row.batchNumber}
                            </span>
                          )}
                          {unitsOf(row).length > 0 && (
                            <span className="block font-mono text-xs break-words text-ink-muted">
                              {unitsOf(row).join(', ')}
                            </span>
                          )}
                        </td>
                        <td data-label={t('history.previous')} className="cell-numeric">
                          {quantityText(row.system)}
                        </td>
                        <td data-label={t('history.actual')} className="cell-numeric">
                          {counted.get(row.key)}
                        </td>
                        <td
                          data-label={t('history.adjusted')}
                          className={clsx(
                            'cell-numeric',
                            diff > 0
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-red-700 dark:text-red-300',
                          )}
                        >
                          {diff > 0 ? '+' : ''}
                          {quantityText(diff)} {row.product.stockUnitCode}
                        </td>
                        {seesCost && (
                          <td data-label={t('stock.value')} className="cell-numeric">
                            {moneyAlways(diff * row.averageCost)}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {changed.length === 0 && (
              <p className="text-sm text-ink-muted">{t('adjustment.noDifferences')}</p>
            )}
            <div className="form-actions">
              <button
                type="button"
                onClick={() => setReviewing(false)}
                className="btn-secondary"
              >
                {t('adjustment.back')}
              </button>
              <button
                type="button"
                disabled={mutation.isPending}
                onClick={() => mutation.mutate()}
                className="btn-primary"
              >
                {t('adjustment.confirm')}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/**
 * Damaged stock: goods written off, with why.
 *
 * The register of write-offs, entered as any stock document is but with the reason
 * asked for up front, and the history of what was written off beside it.
 */
export function DamagedStockPage(): React.JSX.Element {
  const { t } = useTranslation();
  const [tab, setTab] = useTabInAddress(['entries', 'history'] as const);

  return (
    <div className="space-y-3">
      <PageTabs
        tabs={[
          { value: 'entries', label: t('damaged.entriesTab') },
          { value: 'history', label: t('damaged.historyTab') },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'entries' ? (
        <DamagedEntries />
      ) : (
        <StockHistoryTable
          kind={StockHistoryKind.damaged}
          title={t('damaged.historyTitle')}
        />
      )}
    </div>
  );
}

function DamagedEntries(): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <StockOperationsPage
      lockedType={StockDocumentType.damagedStock}
      title={t('nav.damagedStock')}
      reasonRequired
    />
  );
}
