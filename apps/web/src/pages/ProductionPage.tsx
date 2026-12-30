import { useEffect, useMemo, useRef, useState } from 'react';
import { IconLayers } from '@/components/icons';
import { ProductPictureLabel } from '@/components/product/ProductThumbnail';
import { ShortcutHints } from '@/components/ShortcutHints';
import {
  InvoiceActions,
  InvoiceBody,
  InvoiceCard,
  LineNumberCell,
  LineNumberHeader,
  LinesHeading,
  moveOnEnter,
  NumberCell,
  RemoveLineButton,
} from '@/components/invoice/InvoiceLayout';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { DataGrid, GridAction, type GridColumn } from '@/components/DataGrid';
import { Modal } from '@/components/Modal';
import { ReportFrame } from '@/components/ReportFrame';
import { SearchSelect } from '@/components/SearchSelect';
import { StatusBadge } from '@/components/StatusBadge';
import { BatchNumberInput, BatchPick, useBatchRules } from '@/components/BatchPick';
import {
  SerialLineSummary,
  SerialPickerDialog,
  useSerialNumbersEnabled,
} from '@/components/SerialNumbers';
import { productOption } from '@/components/DocumentLines';
import { useProductThumbnails } from '@/lib/photos';
import { failureText, type ApiError } from '@/lib/api';
import type { BatchShare } from '@/lib/batches';
import {
  createBom,
  getBom,
  listBoms,
  setBomActive,
  updateBom,
  type BomDetail,
  type BomInput,
  type BomSummary,
} from '@/lib/boms';
import { moneyAlways } from '@/lib/money';
import { listProducts, type ProductSummary } from '@/lib/products';
import { addScanned, BarcodeScan } from '@/components/BarcodeScan';
import { StockDocumentType, type StockLineInput } from '@/lib/stock';
import { codeOf, lineWithoutQuantity } from '@/lib/lines';
import { useSession } from '@/stores/session';
import { useGodownsOn, useStartingGodown } from '@/stores/settings';
import {
  Alert,
  StockOperationsPage,
  type StockEntryProps,
} from '@/pages/StockOperationsPage';
import { today } from '@/lib/dates';
import { useOnHand, type OnHand } from '@/lib/onHand';
import { useSeesCost } from '@/lib/rights';
import { quantityText } from '@/lib/quantity';

/** Every stocked product of the firm, for the pickers. */
function useStockedProducts(): readonly ProductSummary[] {
  const products = useQuery<readonly ProductSummary[], ApiError>({
    queryKey: ['products', '', '', false],
    queryFn: () => listProducts('', '', false),
  });

  return useMemo(
    () => (products.data ?? []).filter((product) => product.itemType === 1),
    [products.data],
  );
}

// ------------------------------------------------------------------------- bills of materials

/**
 * Bills of materials: what goes into each finished good.
 *
 * One per product, with an estimate of what making it costs at today's average stock
 * cost, so somebody pricing a finished good can see what it is made of and what that
 * comes to before anything is made.
 */
export function BomsPage(): React.JSX.Element {
  const { t } = useTranslation();
  const thumbnails = useProductThumbnails();
  const queryClient = useQueryClient();
  const can = useSession((state) => state.can);
  const seesCost = useSeesCost();

  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<BomDetail | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const query = useQuery<readonly BomSummary[], ApiError>({
    queryKey: ['boms', showInactive],
    queryFn: () => listBoms(showInactive),
  });

  const mutation = useMutation<string, ApiError, () => Promise<string>>({
    mutationFn: (action) => action(),
    onMutate: () => {
      setError(null);
      setNotice(null);
    },
    onSuccess: async (message) => {
      setEditing(null);
      setNotice(message);
      window.setTimeout(() => setNotice(null), 4000);
      await queryClient.invalidateQueries({ queryKey: ['boms'] });
      await queryClient.invalidateQueries({ queryKey: ['bom'] });
      // Saving a bill sets its finished good's cost in the product master.
      await queryClient.invalidateQueries({ queryKey: ['products'] });
      await queryClient.invalidateQueries({ queryKey: ['product'] });
    },
    onError: (failure) => setError(failure.detail || failure.code),
  });

  const open = async (id: string): Promise<void> => {
    setError(null);
    try {
      setEditing(await getBom(id));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };

  const columns: readonly GridColumn<BomSummary>[] = [
    {
      key: 'code',
      header: t('boms.product'),
      value: (row) => `${row.productCode} ${row.productName}`,
      render: (row) => (
        <ProductPictureLabel
          productId={row.productId}
          name={row.productName}
          thumbnails={thumbnails}
        >
          <button
            type="button"
            onClick={() => void open(row.id)}
            className="cell-link flex-wrap gap-x-2 text-start"
          >
            <span>{row.productCode}</span>
            <span className="font-sans">{row.productName}</span>
          </button>
        </ProductPictureLabel>
      ),
    },
    {
      key: 'makes',
      header: t('boms.makes'),
      value: (row) => row.outputQuantity,
      numeric: true,
      render: (row) => `${quantityText(row.outputQuantity)} ${row.stockUnitCode}`,
    },
    {
      key: 'components',
      header: t('boms.components'),
      value: (row) => row.componentCount,
      numeric: true,
    },
    {
      key: 'cost',
      header: t('boms.estimatedCost'),
      value: (row) => row.estimatedCost,
      numeric: true,
      render: (row) => moneyAlways(row.estimatedCost),
    },
    {
      key: 'active',
      header: t('boms.status'),
      value: (row) => (row.isActive ? t('boms.active') : t('boms.withdrawn')),
      render: (row) => (
        <StatusBadge
          tone={row.isActive ? 'success' : 'neutral'}
          label={row.isActive ? t('boms.active') : t('boms.withdrawn')}
          struck={!row.isActive}
        />
      ),
    },
  ];

  return (
    <>
      <ReportFrame title={t('nav.boms')} query={query} firmWide>
        {(rows) => (
          <div className="space-y-3">
            {error && !editing && <Alert tone="error">{error}</Alert>}
            {notice && <Alert tone="ok">{notice}</Alert>}
            <DataGrid
              gridKey="boms"
              rows={rows}
              columns={columns.filter((column) => seesCost || column.key !== 'cost')}
              rowKey={(row) => row.id}
              emptyMessage={t('boms.none')}
              filters={
                <label className="field-check text-xs whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={showInactive}
                    onChange={(event) => setShowInactive(event.target.checked)}
                  />
                  {t('boms.showWithdrawn')}
                </label>
              }
              actions={
                can('manufacturing:bom:create') ? (
                  <GridAction label={t('boms.new')} onClick={() => setEditing('new')} />
                ) : undefined
              }
            />
          </div>
        )}
      </ReportFrame>

      {editing !== null && (
        <Modal
          title={editing === 'new' ? t('boms.new') : t('boms.edit')}
          icon={<IconLayers className="size-5" />}
          size="fullscreen"
          onClose={() => setEditing(null)}
        >
          {error && <Alert tone="error">{error}</Alert>}
          <BomForm
            initial={editing === 'new' ? null : editing}
            readOnly={editing !== 'new' && !can('manufacturing:bom:edit')}
            seesCost={seesCost}
            busy={mutation.isPending}
            onCancel={() => setEditing(null)}
            onToggle={
              editing === 'new' || !can('manufacturing:bom:edit')
                ? null
                : () =>
                    mutation.mutate(async () => {
                      await setBomActive(editing.summary.id, !editing.summary.isActive);
                      return editing.summary.isActive
                        ? t('boms.withdrawnNotice')
                        : t('boms.restoredNotice');
                    })
            }
            onSubmit={(input) =>
              mutation.mutate(async () => {
                if (editing === 'new') {
                  await createBom(input);
                } else {
                  await updateBom(editing.summary.id, input);
                }
                return t('boms.savedNotice');
              })
            }
          />
        </Modal>
      )}
    </>
  );
}

interface ComponentDraft {
  readonly key: string;
  productId: string;
  quantity: string;
  remarks: string;
}

function blankComponent(): ComponentDraft {
  return { key: crypto.randomUUID(), productId: '', quantity: '', remarks: '' };
}

function BomForm({
  initial,
  readOnly,
  seesCost,
  busy,
  onCancel,
  onToggle,
  onSubmit,
}: {
  readonly initial: BomDetail | null;
  /** Opened by somebody who may read the bill and not change it. */
  readonly readOnly: boolean;
  /** Whether what the materials cost is for this user to know. */
  readonly seesCost: boolean;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onToggle: (() => void) | null;
  readonly onSubmit: (input: BomInput) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const products = useStockedProducts();

  const [productId, setProductId] = useState(initial?.summary.productId ?? '');
  const [output, setOutput] = useState(String(initial?.summary.outputQuantity ?? 1));
  const [narration, setNarration] = useState(initial?.narration ?? '');
  const [lines, setLines] = useState<readonly ComponentDraft[]>(() =>
    initial
      ? initial.components.map((component) => ({
          key: crypto.randomUUID(),
          productId: component.productId,
          quantity: String(component.quantity),
          remarks: component.remarks ?? '',
        }))
      : [blankComponent()],
  );
  const [problem, setProblem] = useState<string | null>(null);

  const costs = new Map(
    (initial?.components ?? []).map((component) => [
      component.productId,
      component.unitCost,
    ]),
  );
  const thumbnails = useProductThumbnails();
  const options = products.map((product) =>
    productOption(product, undefined, thumbnails),
  );

  // What the components cost - each one's quantity times its cost, added up - and so
  // what one of the finished good costs: the cost saving writes to its product.
  const batchCost = lines.reduce((sum, line) => {
    const unit = products.find((product) => product.id === line.productId);
    const unitCost = costs.get(line.productId) ?? unit?.cost ?? 0;
    const quantity = Number(line.quantity);
    return sum + (Number.isFinite(quantity) ? quantity * unitCost : 0);
  }, 0);
  const perUnit = Number(output) > 0 ? batchCost / Number(output) : 0;

  const update = (key: string, patch: Partial<ComponentDraft>): void =>
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );

  // As on a sale: a line just added takes the cursor in its product box.
  const body = useRef<HTMLTableSectionElement>(null);
  const lineCount = useRef(lines.length);
  useEffect(() => {
    if (lines.length > lineCount.current) {
      body.current
        ?.querySelector<HTMLInputElement>('[data-line-row]:last-child [role="combobox"]')
        ?.focus();
    }
    lineCount.current = lines.length;
  }, [lines.length]);

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();

        const components = lines
          .filter((line) => line.productId && Number(line.quantity) > 0)
          .map((line) => ({
            productId: line.productId,
            quantity: Number(line.quantity),
            remarks: line.remarks.trim() || null,
          }));

        const unfilled = lines[lineWithoutQuantity(lines)];

        if (unfilled) {
          setProblem(
            t('stock.quantityMissing', { product: codeOf(products, unfilled.productId) }),
          );
          return;
        }

        if (!productId || !(Number(output) > 0) || components.length === 0) {
          setProblem(t('boms.incomplete'));
          return;
        }

        setProblem(null);
        onSubmit({
          productId,
          outputQuantity: Number(output),
          narration: narration.trim() || null,
          components,
        });
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block lg:col-span-2">
          <span className="field-label">{t('boms.finishedGood')}</span>
          {initial ? (
            <input
              value={`${initial.summary.productCode} — ${initial.summary.productName}`}
              disabled
              className="field-input"
            />
          ) : (
            <SearchSelect
              value={productId}
              onChange={setProductId}
              label={t('boms.finishedGood')}
              placeholder={t('stock.choose')}
              options={options}
            />
          )}
        </label>
        <label className="block">
          <span className="field-label">{t('boms.makesQuantity')}</span>
          <input
            type="number"
            step="any"
            min="0"
            value={output}
            onChange={(event) => setOutput(event.target.value)}
            className="field-input text-end font-mono tabular-nums"
          />
        </label>
        <label className="block">
          <span className="field-label">{t('stock.narration')}</span>
          <input
            value={narration}
            onChange={(event) => setNarration(event.target.value)}
            className="field-input"
          />
        </label>
      </div>

      {/* Laid out as a sale's items are: the same header, numbered lines, the number
          boxes waiting for a product, Enter to the next box and a new line at the end. */}
      <LinesHeading
        title={t('boms.components')}
        count={lines.filter((line) => line.productId).length}
        onAdd={() => setLines((current) => [...current, blankComponent()])}
      />
      <div
        className="@container/lines overflow-x-auto sm:rounded-xl sm:border sm:border-line sm:bg-surface sm:shadow-card"
        onKeyDown={moveOnEnter}
      >
        <table className="line-table sm:min-w-[40rem]">
          <thead className="sticky top-0 z-10 bg-surface-2 text-start text-[13px] text-ink-muted">
            <tr>
              <LineNumberHeader />
              <th className="px-3 py-2.5 text-start font-medium">
                {t('boms.component')}
              </th>
              <th className="px-2 py-2.5 text-end font-medium">{t('stock.quantity')}</th>
              {seesCost && (
                <>
                  <th className="px-2 py-2.5 text-end font-medium">
                    {t('boms.unitCost')}
                  </th>
                  <th className="px-2 py-2.5 text-end font-medium">{t('boms.cost')}</th>
                </>
              )}
              <th className="px-2 py-2.5 text-start font-medium">{t('stock.remarks')}</th>
              <th className="rounded-e-lg" />
            </tr>
          </thead>
          <tbody ref={body}>
            {lines.map((line, index) => {
              const unit = products.find((product) => product.id === line.productId);
              const unitCost = costs.get(line.productId) ?? unit?.cost ?? 0;

              return (
                <tr key={line.key} data-line-row className="border-t border-line">
                  <LineNumberCell number={index + 1} />
                  <td data-label={t('boms.component')} className="line-product px-2 py-1">
                    <SearchSelect
                      value={line.productId}
                      onChange={(id) => update(line.key, { productId: id })}
                      size="sm"
                      label={t('boms.component')}
                      placeholder={t('stock.choose')}
                      options={options.filter((option) => option.value !== productId)}
                    />
                  </td>
                  <NumberCell
                    label={t('stock.quantity')}
                    concealed={!line.productId}
                    value={line.quantity}
                    onChange={(value) => update(line.key, { quantity: value })}
                  />
                  {seesCost && (
                    <>
                      <td
                        data-label={t('boms.unitCost')}
                        className="px-2 py-1 text-end font-mono text-ink-muted tabular-nums"
                      >
                        {line.productId ? moneyAlways(unitCost) : ''}
                      </td>
                      <td
                        data-label={t('boms.cost')}
                        className="px-2 py-1 text-end font-mono font-semibold text-ink tabular-nums"
                      >
                        {line.productId && Number(line.quantity) > 0
                          ? moneyAlways(Number(line.quantity) * unitCost)
                          : ''}
                      </td>
                    </>
                  )}
                  <td data-label={t('stock.remarks')} className="px-2 py-1">
                    <input
                      value={line.remarks}
                      aria-label={t('stock.remarks')}
                      onChange={(event) =>
                        update(line.key, { remarks: event.target.value })
                      }
                      className="field-input-sm"
                    />
                  </td>
                  <td className="px-2 py-1 text-end">
                    <RemoveLineButton
                      disabled={lines.length === 1}
                      onClick={() =>
                        setLines((current) =>
                          current.filter((candidate) => candidate.key !== line.key),
                        )
                      }
                      label={t('stock.removeLine')}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {seesCost && (
        <dl className="flex flex-wrap justify-end gap-x-8 gap-y-1 rounded-xl border border-line bg-surface-2/50 px-4 py-2 text-sm">
          <div className="flex items-baseline gap-2">
            <dt className="text-ink-muted">{t('boms.batchCost')}</dt>
            <dd className="font-mono font-semibold text-ink tabular-nums">
              {moneyAlways(batchCost)}
            </dd>
          </div>
          <div className="flex items-baseline gap-2">
            <dt className="text-ink-muted">{t('boms.costPerUnit')}</dt>
            <dd className="font-mono font-bold text-brand-600 tabular-nums dark:text-brand-300">
              {moneyAlways(perUnit)}
            </dd>
          </div>
          <p className="basis-full text-end text-xs text-ink-muted">
            {t('boms.costUpdatesProduct')}
          </p>
        </dl>
      )}

      {problem && <Alert tone="error">{problem}</Alert>}

      <div className="form-actions">
        {onToggle && initial && (
          <button
            type="button"
            onClick={onToggle}
            disabled={busy}
            className="btn-secondary"
          >
            {initial.summary.isActive ? t('boms.withdraw') : t('boms.restore')}
          </button>
        )}
        <button type="button" onClick={onCancel} className="btn-secondary ms-auto">
          {readOnly ? t('common.close') : t('products.cancel')}
        </button>
        {!readOnly && (
          <button type="submit" disabled={busy} className="btn-primary">
            {t('stock.save')}
          </button>
        )}
      </div>
    </form>
  );
}

// ------------------------------------------------------------------------- production

/**
 * Production: materials used up and finished goods made.
 *
 * The register of runs, entered with a form of two lists - what was made, and what
 * was used to make it. Choosing a finished good with a bill of materials fills the
 * materials in from the bill, scaled to the quantity made; they stay editable, because
 * a run that used a little more or less than the recipe is the run that happened.
 */
export function ProductionPage(): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <StockOperationsPage
      lockedType={StockDocumentType.production}
      title={t('nav.production')}
      renderEntry={(props) => <ProductionEntry {...props} />}
    />
  );
}

interface RunLine {
  readonly key: string;
  productId: string;
  quantity: string;
  batchNumber: string;
  expiresOn: string;
  serialNumbers: readonly string[];
}

function blankRunLine(): RunLine {
  return {
    key: crypto.randomUUID(),
    productId: '',
    quantity: '',
    batchNumber: '',
    expiresOn: '',
    serialNumbers: [],
  };
}

function ProductionEntry({
  warehouses,
  busy,
  onSubmit,
}: StockEntryProps): React.JSX.Element {
  const { t } = useTranslation();
  const products = useStockedProducts();
  const godownsOn = useGodownsOn();

  const [date, setDate] = useState(today());
  const startingId = useStartingGodown(warehouses);
  const [warehouseId, setWarehouseId] = useState(startingId || (warehouses[0]?.id ?? ''));
  const [narration, setNarration] = useState('');
  const [made, setMade] = useState<readonly RunLine[]>([blankRunLine()]);
  const [used, setUsed] = useState<readonly RunLine[]>([blankRunLine()]);
  const [problem, setProblem] = useState<string | null>(null);
  const [filledFrom, setFilledFrom] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);

  const boms = useQuery<readonly BomSummary[], ApiError>({
    queryKey: ['boms', false],
    queryFn: () => listBoms(false),
  });

  const onHand = useOnHand(warehouseId, warehouseId !== '');
  const thumbnails = useProductThumbnails();
  const options = products.map((product) =>
    productOption(product, onHand(product.id), thumbnails),
  );
  const batchRules = useBatchRules();
  const batched = (id: string): boolean =>
    products.some((product) => product.id === id && product.tracksBatches);

  // The materials a bill calls for, scaled to what is being made, added up across every
  // finished good on the run that has a bill.
  const fillFromBoms = async (lines: readonly RunLine[]): Promise<void> => {
    const needed = new Map<string, number>();
    const named: string[] = [];

    for (const line of lines) {
      const bill = (boms.data ?? []).find(
        (candidate) => candidate.productId === line.productId,
      );
      const quantity = Number(line.quantity);

      if (!bill || !(quantity > 0)) continue;

      let detail: BomDetail;
      try {
        detail = await getBom(bill.id);
      } catch (cause) {
        setProblem(failureText(cause));
        return;
      }
      named.push(bill.productCode);

      for (const component of detail.components) {
        const share = (component.quantity * quantity) / detail.summary.outputQuantity;
        needed.set(component.productId, (needed.get(component.productId) ?? 0) + share);
      }
    }

    if (needed.size === 0) {
      setProblem(t('production.noBom'));
      return;
    }

    setProblem(null);
    setFilledFrom(named.join(', '));
    setUsed(
      [...needed.entries()].map(([productId, quantity]) => ({
        ...blankRunLine(),
        productId,
        quantity: String(Math.round(quantity * 1_000_000) / 1_000_000),
      })),
    );
  };

  const toLines = (lines: readonly RunLine[], sign: 1 | -1): StockLineInput[] =>
    lines
      .filter((line) => line.productId && Number(line.quantity) > 0)
      .map((line) => ({
        productId: line.productId,
        quantity: sign * Number(line.quantity),
        batchNumber: line.batchNumber.trim() || null,
        expiresOn: (sign > 0 && line.expiresOn) || null,
        serialNumbers: line.serialNumbers.length > 0 ? line.serialNumbers : null,
      }));

  const hasBom = made.some((line) =>
    (boms.data ?? []).some((bill) => bill.productId === line.productId),
  );

  return (
    <form
      ref={form}
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();

        const outputs = toLines(made, 1);
        const inputs = toLines(used, -1);

        const unfilled =
          made[lineWithoutQuantity(made)] ?? used[lineWithoutQuantity(used)];

        if (unfilled) {
          setProblem(
            t('stock.quantityMissing', { product: codeOf(products, unfilled.productId) }),
          );
          return;
        }

        if (!warehouseId || outputs.length === 0 || inputs.length === 0) {
          setProblem(t('production.incomplete'));
          return;
        }

        // What is used has to say which batch it came out of; what is made has to only
        // where the firm numbers its own batches.
        const entered = (line: RunLine): boolean =>
          line.productId !== '' && Number(line.quantity) > 0 && batched(line.productId);
        const noBatch = (line: RunLine): boolean =>
          entered(line) && line.batchNumber.trim() === '';
        const unnumbered =
          used.find(noBatch) ?? (batchRules.autoNumbers ? undefined : made.find(noBatch));

        if (unnumbered) {
          setProblem(
            t('stock.batchMissing', {
              product: codeOf(products, unnumbered.productId),
            }),
          );
          return;
        }

        setProblem(null);
        onSubmit({
          type: StockDocumentType.production,
          date,
          warehouseId,
          narration: narration.trim() || null,
          postImmediately: true,
          lines: [...inputs, ...outputs],
        });
      }}
    >
      <InvoiceBody>
        {problem && <Alert tone="error">{problem}</Alert>}

        <InvoiceCard>
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="block">
                <span className="field-label">{t('stock.date')}</span>
                <input
                  type="date"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                  className="field-input"
                  required
                />
              </label>
              <label className={godownsOn ? 'block' : 'hidden'}>
                <span className="field-label">{t('stock.warehouse')}</span>
                <SearchSelect
                  value={warehouseId}
                  onChange={(id) => {
                    setWarehouseId(id);
                    // The batches and units chosen for the materials were on the other shelf.
                    if (id !== warehouseId) {
                      setUsed((current) =>
                        current.map((line) => ({
                          ...line,
                          batchNumber: '',
                          serialNumbers: [],
                        })),
                      );
                    }
                  }}
                  label={t('stock.warehouse')}
                  placeholder={t('stock.choose')}
                  options={warehouses.map((warehouse) => ({
                    value: warehouse.id,
                    label: warehouse.name,
                  }))}
                />
              </label>
              <label className="block">
                <span className="field-label">{t('stock.narration')}</span>
                <input
                  value={narration}
                  onChange={(event) => setNarration(event.target.value)}
                  className="field-input"
                />
              </label>
            </div>

            <RunLines
              title={t('production.made')}
              lines={made}
              products={products}
              options={options}
              batched={batched}
              warehouseId={warehouseId}
              outgoing={false}
              onChange={setMade}
            />

            <RunLines
              title={t('production.used')}
              actions={
                <>
                  {filledFrom && (
                    <span className="text-xs text-ink-muted">
                      {t('production.filledFrom', { products: filledFrom })}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={!hasBom}
                    onClick={() => void fillFromBoms(made)}
                    className="btn-secondary btn-sm min-h-[26px] max-sm:min-h-11"
                  >
                    {t('production.fillFromBom')}
                  </button>
                </>
              }
              lines={used}
              products={products}
              options={options}
              batched={batched}
              warehouseId={warehouseId}
              outgoing
              onHand={onHand}
              onChange={setUsed}
            />
          </div>
        </InvoiceCard>
      </InvoiceBody>

      <InvoiceActions
        hints={<ShortcutHints actions={['scan', 'add-line', 'save']} />}
        primary={{
          label: busy ? t('common.saving') : t('production.post'),
          onClick: () => form.current?.requestSubmit(),
          shortcut: 'save',
          disabled: busy,
        }}
      />
    </form>
  );
}

function RunLines({
  title,
  actions,
  lines,
  products,
  options,
  batched,
  warehouseId,
  outgoing,
  onHand,
  onChange,
}: {
  readonly title: string;
  /** Another way of filling these lines, beside the button that adds one. */
  readonly actions?: React.ReactNode;
  readonly lines: readonly RunLine[];
  /** What a scanned code is looked up in. */
  readonly products: readonly ProductSummary[];
  readonly options: ReturnType<typeof productOption>[];
  readonly batched: (productId: string) => boolean;
  readonly warehouseId: string;
  readonly outgoing: boolean;
  readonly onHand?: OnHand;
  readonly onChange: (lines: readonly RunLine[]) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const batchRules = useBatchRules();
  const serialsOn = useSerialNumbersEnabled();
  const anyBatched = lines.some((line) => batched(line.productId));
  const serialised = (id: string): boolean =>
    serialsOn &&
    products.some((product) => product.id === id && product.tracksSerialNumbers);
  const anySerialised = lines.some((line) => serialised(line.productId));
  const [naming, setNaming] = useState<string | null>(null);
  const namedLine = lines.find((line) => line.key === naming);

  const update = (key: string, patch: Partial<RunLine>): void =>
    onChange(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  /** Makes one material into several lines, each out of a batch of its own. */
  const split = (key: string, shares: readonly BatchShare[]): void =>
    onChange(
      lines.flatMap((line) =>
        line.key === key
          ? shares.map((share, part) => ({
              ...line,
              key: part === 0 ? line.key : crypto.randomUUID(),
              quantity: String(share.quantity),
              batchNumber: share.batchNumber,
              serialNumbers: share.serialNumbers,
            }))
          : [line],
      ),
    );

  return (
    <section className="space-y-2">
      <LinesHeading
        title={title}
        count={lines.filter((line) => line.productId).length}
        onAdd={() => onChange([...lines, blankRunLine()])}
        keyed={!outgoing}
      >
        {actions}
      </LinesHeading>
      <BarcodeScan
        goodsOnly
        products={products}
        onScan={(product) => {
          const next = addScanned(lines, product, () => ({
            ...blankRunLine(),
            productId: product.id,
          }));
          onChange(next.lines);
          return next.quantity;
        }}
      />
      <div
        className="@container/lines overflow-x-auto sm:rounded-xl sm:border sm:border-line sm:bg-surface sm:shadow-card"
        onKeyDown={moveOnEnter}
      >
        <table className="line-table">
          <thead className="sticky top-0 z-10 bg-surface-2 text-start text-[13px] text-ink-muted">
            <tr>
              <LineNumberHeader />
              <th className="px-3 py-2.5 text-start font-medium">{t('stock.product')}</th>
              <th className="px-2 py-2.5 text-end font-medium">{t('stock.quantity')}</th>
              {anyBatched && (
                <th className="px-2 py-2.5 text-start font-medium">{t('stock.batch')}</th>
              )}
              {anySerialised && (
                <th className="px-2 py-2.5 text-start font-medium">{t('stock.units')}</th>
              )}
              <th className="rounded-e-lg" />
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => {
              const held = line.productId ? onHand?.(line.productId) : undefined;
              const short =
                outgoing && held !== undefined && Number(line.quantity) > held;

              return (
                <tr key={line.key} data-line-row className="border-t border-line">
                  <LineNumberCell number={index + 1} />
                  <td data-label={t('stock.product')} className="line-product px-2 py-1">
                    <SearchSelect
                      value={line.productId}
                      onChange={(productId) =>
                        update(line.key, {
                          productId,
                          batchNumber: '',
                          expiresOn: '',
                          serialNumbers: [],
                        })
                      }
                      size="sm"
                      label={t('stock.product')}
                      placeholder={t('stock.choose')}
                      options={options}
                    />
                  </td>
                  <td data-label={t('stock.quantity')} className="px-2 py-1">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={line.quantity}
                      onChange={(event) =>
                        update(line.key, { quantity: event.target.value })
                      }
                      aria-label={t('stock.quantity')}
                      tabIndex={line.productId ? undefined : -1}
                      className={clsx(
                        'field-input-sm ms-auto w-20 text-end font-mono tabular-nums lg:w-24',
                        short && 'border-amber-500',
                        // As on a sale: the quantity waits for the product.
                        !line.productId &&
                          'pointer-events-none opacity-0 focus:pointer-events-auto focus:opacity-100',
                      )}
                    />
                  </td>
                  {anyBatched && (
                    <td data-label={t('stock.batch')} className="px-2 py-1">
                      {batched(line.productId) ? (
                        outgoing ? (
                          <BatchPick
                            productId={line.productId}
                            warehouseId={warehouseId}
                            value={line.batchNumber}
                            byNumber
                            pickOnly
                            take={{
                              quantity: Number(line.quantity) || 0,
                              serials: line.serialNumbers,
                              taken: lines
                                .filter(
                                  (other) =>
                                    other.key !== line.key &&
                                    other.productId === line.productId,
                                )
                                .map((other) => other.batchNumber),
                              expiredToo: true,
                              onSplit: (shares) => split(line.key, shares),
                            }}
                            onChange={(batchNumber) =>
                              update(line.key, { batchNumber, serialNumbers: [] })
                            }
                          />
                        ) : (
                          <div className="flex flex-wrap items-center gap-1">
                            <BatchNumberInput
                              productId={line.productId}
                              warehouseId={warehouseId}
                              value={line.batchNumber}
                              onChange={(batchNumber) =>
                                update(line.key, { batchNumber })
                              }
                              className="w-32"
                            />
                            {batchRules.expiry && (
                              <input
                                type="date"
                                value={line.expiresOn}
                                onChange={(event) =>
                                  update(line.key, { expiresOn: event.target.value })
                                }
                                title={t('stock.expiresOn')}
                                aria-label={t('stock.expiresOn')}
                                className="field-input-sm w-36 text-xs"
                              />
                            )}
                          </div>
                        )
                      ) : (
                        <span className="text-xs text-ink-subtle">
                          {t('stock.batchNone')}
                        </span>
                      )}
                    </td>
                  )}
                  {anySerialised && (
                    <td data-label={t('stock.units')} className="px-2 py-1">
                      {serialised(line.productId) && (
                        <SerialLineSummary
                          chosen={line.serialNumbers}
                          quantity={Number(line.quantity)}
                          onOpen={() => setNaming(line.key)}
                        />
                      )}
                    </td>
                  )}
                  <td className="px-2 py-1 text-end">
                    <RemoveLineButton
                      disabled={lines.length === 1}
                      onClick={() =>
                        onChange(lines.filter((candidate) => candidate.key !== line.key))
                      }
                      label={t('stock.removeLine')}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {namedLine && (
        <SerialPickerDialog
          productId={namedLine.productId}
          productLabel={
            options.find((option) => option.value === namedLine.productId)?.label ?? ''
          }
          warehouseId={warehouseId}
          direction={outgoing ? 'out' : 'in'}
          chosen={namedLine.serialNumbers}
          quantity={Number(namedLine.quantity) || 0}
          batchNumber={outgoing ? namedLine.batchNumber : ''}
          oneBatch={outgoing}
          onClose={() => setNaming(null)}
          onDone={(serialNumbers, quantity, batchNumber) => {
            update(namedLine.key, {
              serialNumbers,
              quantity: String(quantity),
              // The units say which batch they are of, where it was not chosen first.
              ...(outgoing && !namedLine.batchNumber && { batchNumber }),
            });
            setNaming(null);
          }}
        />
      )}
    </section>
  );
}
