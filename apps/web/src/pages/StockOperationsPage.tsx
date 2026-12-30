import { useEffect, useMemo, useRef, useState } from 'react';
import { IconBox, IconDocument, IconReceipt, IconUser } from '@/components/icons';
import { ProductPictureLabel } from '@/components/product/ProductThumbnail';
import {
  AddLineButton,
  BillTotal,
  FigureRow,
  FooterSection,
  InvoiceActions,
  InvoiceBody,
  InvoiceCard,
  InvoiceFields,
  InvoiceFooter,
  InvoiceHeader,
  InvoiceLines,
  InvoiceWindow,
  LineNumberCell,
  LineNumberHeader,
  LinesEmptyHint,
  LinesTotalRow,
  NarrationInput,
  NumberCell,
  PartyCard,
  RemoveLineButton,
  useLineAttention,
  type PartyDetails,
} from '@/components/invoice/InvoiceLayout';
import { useLineGuards } from '@/components/invoice/LineGuards';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { usePartyOption } from '@/lib/partyLabel';
import clsx from 'clsx';
import { DataGrid, GridAction, type GridColumn } from '@/components/DataGrid';
import { PageHeading } from '@/components/PageHeading';
import { LoadFailed } from '@/components/LoadFailed';
import { ReportFrame, ReportSkeleton } from '@/components/ReportFrame';
import { SearchSelect } from '@/components/SearchSelect';
import { StatusBadge } from '@/components/StatusBadge';
import { QuickAdd } from '@/components/QuickAdd';
import { DateField, Field, TextField } from '@/components/Form';
import { addScanned, BarcodeScan } from '@/components/BarcodeScan';
import {
  productOption,
  useLineColumns,
  type LineColumn,
} from '@/components/DocumentLines';
import { useProductThumbnails } from '@/lib/photos';
import { LoadFromButton, type ReferenceSource } from '@/components/ReferenceLoader';
import { ShortcutHints } from '@/components/ShortcutHints';
import {
  BatchNumberInput,
  BatchPick,
  BatchShort,
  useBatchRules,
} from '@/components/BatchPick';
import {
  SerialLineSummary,
  SerialPickerDialog,
  useSerialNumbersEnabled,
} from '@/components/SerialNumbers';
import type { ApiError } from '@/lib/api';
import { isSellable, shortageOf, type BatchShare } from '@/lib/batches';
import {
  useDirectSave,
  useGodownsOn,
  useSettings,
  useStartingGodown,
} from '@/stores/settings';
import { listMaster, type WarehouseSummary } from '@/lib/inventory';
import { godownOption, useEveryGodown } from '@/lib/godowns';
import { ItemType, listProducts, type ProductSummary } from '@/lib/products';
import {
  cancelStockDocument,
  carriesRate,
  createStockDocument,
  fetchProductBatches,
  getStockDocument,
  invoiceDeliveryNote,
  invoiceReceiptNote,
  isCount,
  isTransfer,
  listStockDocuments,
  namesParty,
  opensBatches,
  postStockDocument,
  STOCK_TYPES,
  StockDocumentStatus,
  StockDocumentType,
  type BatchStockRow,
  type StockDocumentDetail,
  type StockDocumentSummary,
  type StockLineInput,
} from '@/lib/stock';
import { moneyAlways, roundMoney, unitCost } from '@/lib/money';
import { useBookCurrency } from '@/lib/bookCurrency';
import { listCustomers, type CustomerSummary } from '@/lib/customers';
import { listSuppliers, type SupplierSummary } from '@/lib/suppliers';
import {
  getPurchaseOrder,
  getSalesOrder,
  OrderStatus,
  SalesOrderKind,
  type PurchaseOrderDetail,
  type SalesOrderDetail,
} from '@/lib/orders';
import {
  leftToBill,
  openPurchaseOrders,
  openSalesOrders,
  type AgreedLine,
} from '@/lib/loadFrom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useSession } from '@/stores/session';
import { shortcutProps } from '@/lib/shortcuts';
import { codeOf, lineWithoutQuantity } from '@/lib/lines';
import { today as currentDay } from '@/lib/dates';
import { useOnHand } from '@/lib/onHand';
import { stockRight, useMay, useSeesCost } from '@/lib/rights';
import { quantityText } from '@/lib/quantity';
import { useStepBack } from '@/lib/stepBack';

/**
 * Stock operations.
 *
 * One screen for every kind of document rather than one each, because a receipt, an
 * issue, a transfer and a count differ in what they mean and in which fields apply —
 * which the type decides — and not at all in shape. Seven screens would be seven
 * copies of the same grid, and the seventh would drift.
 *
 * The fields that do not apply are hidden rather than disabled: a rate on an issue is
 * refused by the server, because what an issue costs was decided by the position it
 * comes out of, so offering the box would be offering something that cannot be saved.
 */
/** What a screen-specific entry form is given in place of the generic one. */
export interface StockEntryProps {
  readonly warehouses: readonly WarehouseSummary[];
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onSubmit: (body: Parameters<typeof createStockDocument>[0]) => void;
}

export function StockOperationsPage({
  lockedType,
  title,
  reasonRequired = false,
  renderEntry,
}: {
  /**
   * One kind of document, when this screen is standing in for a menu entry of its
   * own — the opening stock register does not want a type filter offering six
   * kinds it will never show.
   */
  readonly lockedType?: number;
  readonly title?: string;
  /** Whether the narration is a reason the document cannot be saved without. */
  readonly reasonRequired?: boolean;
  /**
   * An entry form of the screen's own, for a document whose shape the generic grid
   * does not suit - a production run has two lists, not one.
   */
  readonly renderEntry?: (props: StockEntryProps) => React.JSX.Element;
} = {}): React.JSX.Element {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const godownsOn = useGodownsOn();
  const seesCost = useSeesCost();
  // What the screen offers without a kind of its own is all under the one right.
  const may = useMay(stockRight(lockedType ?? StockDocumentType.materialReceipt));

  const today = currentDay();
  const monthStart = `${today.slice(0, 7)}-01`;

  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [typeFilter, setTypeFilter] = useState<number | ''>(lockedType ?? '');
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [entering, setEntering] = useState(false);
  // Opened on one document by the voucher it wrote, and the parameter dropped so a refresh
  // lands on the list.
  const [params, setParams] = useSearchParams();
  const [linked] = useState(params.get('open'));
  const [viewing, setViewing] = useState<string | null>(linked);
  const stepBack = useStepBack();

  useEffect(() => {
    if (params.has('open')) {
      setParams({}, { replace: true });
    }
  }, [params, setParams]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const query = useQuery<readonly StockDocumentSummary[], ApiError>({
    queryKey: ['stock-documents', from, to, typeFilter, warehouseFilter],
    queryFn: () => listStockDocuments(from, to, typeFilter, warehouseFilter),
  });

  const warehouses = useQuery<readonly WarehouseSummary[], ApiError>({
    queryKey: ['warehouses', false],
    queryFn: () => listMaster<WarehouseSummary>('warehouses', false),
  });

  const mutation = useMutation<string | null, ApiError, () => Promise<string | null>>({
    mutationFn: (action) => action(),
    onSuccess: async (message) => {
      setError(null);
      setNotice(message);
      window.setTimeout(() => setNotice(null), 4000);

      await queryClient.invalidateQueries({ queryKey: ['stock-documents'] });
      await queryClient.invalidateQueries({ queryKey: ['stock-valuation'] });
    },
    // The server owns the rules — not enough stock, a unit that does not convert, a
    // receipt whose goods have gone — and its message names the product. Guessing at
    // one here would lose that.
    onError: (failure) => setError(failure.detail || failure.code),
  });

  const run = (action: () => Promise<string | null>): void => {
    setError(null);
    setNotice(null);
    mutation.mutate(action);
  };

  // Goods in transit move only through a transfer request, so the screens that enter
  // documents by hand do not offer it.
  const places = (warehouses.data ?? []).filter((warehouse) => !warehouse.isTransit);

  const submit = (body: Parameters<typeof createStockDocument>[0]): void =>
    run(async () => {
      const created = await createStockDocument(body);
      setEntering(false);

      return created.status === StockDocumentStatus.draft
        ? t('stock.draftNotice', { number: created.number })
        : t('stock.postedNotice', {
            number: created.number,
            count: created.movements,
          });
    });

  const columns: readonly GridColumn<StockDocumentSummary>[] = [
    {
      key: 'number',
      header: t('stock.number'),
      value: (row) => row.number,
      render: (row) => (
        <button type="button" onClick={() => setViewing(row.id)} className="cell-link">
          {row.number}
        </button>
      ),
    },
    { key: 'date', header: t('stock.date'), value: (row) => row.date },
    {
      key: 'type',
      yields: 1,
      header: t('stock.type'),
      value: (row) => t(typeKey(row.type)),
    },
    {
      key: 'warehouse',
      yields: 3,
      header: t('stock.warehouse'),
      value: (row) =>
        row.destinationWarehouseName
          ? `${row.warehouseName} → ${row.destinationWarehouseName}`
          : row.warehouseName,
    },
    {
      key: 'party',
      header:
        lockedType === StockDocumentType.receiptNote
          ? t('notes.supplier')
          : t('notes.customer'),
      value: (row) => row.partyName ?? '',
      // Only notes name a party; on every other register the column would be empty.
      hiddenByDefault: lockedType === undefined || !namesParty(lockedType),
    },
    {
      key: 'invoice',
      header: t('notes.invoice'),
      value: (row) => row.invoiceNumber ?? '',
      render: (row) =>
        row.invoiceNumber ??
        (namesParty(row.type) && row.status === StockDocumentStatus.posted
          ? t('notes.notBilled')
          : ''),
      hiddenByDefault: lockedType === undefined || !namesParty(lockedType),
    },
    {
      key: 'reference',
      yields: 4,
      header: t('stock.reference'),
      value: (row) => row.referenceNumber ?? '',
      hiddenByDefault: true,
    },
    {
      key: 'lines',
      yields: 2,
      header: t('stock.lines'),
      value: (row) => row.lineCount,
      numeric: true,
    },
    {
      key: 'quantity',
      header: t('stock.quantity'),
      value: (row) => row.totalQuantity,
      numeric: true,
      render: (row) => quantityText(row.totalQuantity),
    },
    {
      key: 'value',
      header: t('stock.value'),
      value: (row) => row.totalValue,
      numeric: true,
      render: (row) => moneyAlways(row.totalValue),
    },
    {
      key: 'status',
      header: t('stock.status'),
      value: (row) => t(statusKey(row.status)),
      render: (row) => (
        <StatusBadge
          tone={
            row.status === StockDocumentStatus.posted
              ? 'success'
              : row.status === StockDocumentStatus.draft
                ? 'warn'
                : 'neutral'
          }
          label={t(statusKey(row.status))}
          struck={row.status === StockDocumentStatus.cancelled}
        />
      ),
    },
  ];

  const controls = (
    <div className="toolbar">
      <Labelled label={t('reports.from')}>
        <input
          type="date"
          value={from}
          onChange={(event) => setFrom(event.target.value)}
          className="field-input"
        />
      </Labelled>

      <Labelled label={t('reports.to')}>
        <input
          type="date"
          value={to}
          onChange={(event) => setTo(event.target.value)}
          className="field-input"
        />
      </Labelled>

      {/* Withdrawn where the screen is one kind of document: a filter with one
          option is furniture. */}
      {lockedType === undefined && (
        <Labelled label={t('stock.type')}>
          <SearchSelect
            value={typeFilter === '' ? '' : String(typeFilter)}
            onChange={(next) => setTypeFilter(next === '' ? '' : Number(next))}
            clearable
            label={t('stock.type')}
            placeholder={t('stock.allTypes')}
            options={STOCK_TYPES.filter((type) => godownsOn || !isTransfer(type)).map(
              (type) => ({
                value: String(type),
                label: t(typeKey(type)),
              }),
            )}
          />
        </Labelled>
      )}

      {godownsOn && (
        <Labelled label={t('stock.warehouse')}>
          <SearchSelect
            value={warehouseFilter}
            onChange={setWarehouseFilter}
            clearable
            label={t('stock.warehouse')}
            placeholder={t('stock.allWarehouses')}
            options={(warehouses.data ?? []).map((warehouse) => ({
              value: warehouse.id,
              label: warehouse.name,
            }))}
          />
        </Labelled>
      )}
    </div>
  );

  if (viewing) {
    return (
      <StockDocumentView
        heading={title ?? t('nav.stockOperations')}
        documentId={viewing}
        busy={mutation.isPending}
        error={error}
        // Followed here from another screen, Back is that screen; opened from the list
        // below, it is the list.
        onClose={() =>
          viewing === linked ? stepBack(() => setViewing(null)) : setViewing(null)
        }
        onPost={(id) =>
          run(async () => {
            const posted = await postStockDocument(id);
            return t('stock.postedNotice', {
              number: posted.number,
              count: posted.movements,
            });
          })
        }
        onCancel={(id, reason) =>
          run(async () => {
            await cancelStockDocument(id, reason);
            return t('stock.cancelledNotice');
          })
        }
        // A note's invoice is raised as a draft and opened on its own screen, where it
        // is priced, checked and posted like any other.
        onInvoice={(document) =>
          run(async () => {
            if (document.type === StockDocumentType.deliveryNote) {
              const raised = await invoiceDeliveryNote(document.id);
              navigate(`/sales/invoices?open=${raised.salesInvoiceId}`);
            } else {
              const raised = await invoiceReceiptNote(document.id, null);
              navigate(`/purchase/invoices?open=${raised.purchaseInvoiceId}`);
            }
            return null;
          })
        }
        onOpenInvoice={(document) =>
          navigate(
            document.type === StockDocumentType.deliveryNote
              ? `/sales/invoices?open=${document.invoiceId}`
              : `/purchase/invoices?open=${document.invoiceId}`,
          )
        }
      />
    );
  }

  return (
    <>
      <ReportFrame
        title={title ?? t('nav.stockOperations')}
        controls={controls}
        query={query}
      >
        {(rows) => (
          <div className="space-y-3">
            {error && !entering && <Alert tone="error">{error}</Alert>}
            {notice && <Alert tone="ok">{notice}</Alert>}

            <DataGrid
              gridKey="stock-documents"
              rows={rows}
              columns={columns.filter(
                (column) =>
                  (godownsOn || column.key !== 'warehouse') &&
                  // What the firm paid for the goods, which is not something everybody
                  // who may look at a movement is told.
                  (seesCost || column.key !== 'value'),
              )}
              rowKey={(row) => row.id}
              emptyMessage={t('stock.noneFound')}
              actions={
                may('create') && (
                  <GridAction
                    // Named for what it makes. On the opening-stock screen the button
                    // said "New document", which is the caption of a screen that
                    // enters seven kinds and not of one that enters this one.
                    label={
                      lockedType === undefined
                        ? t('stock.new')
                        : t('stock.newOf', { type: t(typeKey(lockedType)).toLowerCase() })
                    }
                    onClick={() => setEntering(true)}
                  />
                )
              }
            />
          </div>
        )}
      </ReportFrame>

      {/*
        A receipt with a dozen lines never belonged above the register it is entered
        into: it pushed the list off the screen while it was open, and the list is
        what the screen is for. The same dialog the sales and purchase screens use,
        Mounted outside the frame, whose children are replaced by a skeleton
        whenever the register goes back to pending — a half-entered receipt should
        not be lost to a refetch.
      */}
      {entering && (
        <StockEntryWindow
          title={
            lockedType === undefined
              ? t('stock.new')
              : t('stock.newOf', { type: t(typeKey(lockedType)).toLowerCase() })
          }
          error={error}
          onClose={() => setEntering(false)}
        >
          {renderEntry ? (
            renderEntry({
              warehouses: places,
              busy: mutation.isPending,
              onCancel: () => setEntering(false),
              onSubmit: submit,
            })
          ) : (
            <StockEntry
              warehouses={places}
              {...(lockedType === undefined ? {} : { lockedType })}
              reasonRequired={reasonRequired}
              busy={mutation.isPending}
              onCancel={() => setEntering(false)}
              onSubmit={submit}
            />
          )}
        </StockEntryWindow>
      )}
    </>
  );
}

/** A draft line being typed. */
interface DraftLine {
  readonly key: string;
  productId: string;
  quantity: string;
  rate: string;
  remarks: string;
  batchId: string;
  batchNumber: string;
  expiresOn: string;
  serialNumbers: string;
  warrantyUntil: string;
}

function emptyLine(): DraftLine {
  return {
    key: crypto.randomUUID(),
    productId: '',
    quantity: '',
    rate: '',
    remarks: '',
    batchId: '',
    batchNumber: '',
    expiresOn: '',
    serialNumbers: '',
    warrantyUntil: '',
  };
}

/**
 * The unit numbers on a line, however they were typed.
 *
 * Split on anything that is not part of a number, so a storekeeper can paste a column
 * out of a spreadsheet, type them separated by commas, or scan them one after another —
 * and the blanks that leaves between them are dropped rather than sent as empty units.
 */
function parseSerials(entered: string): readonly string[] {
  return entered
    .split(/[\s,;]+/)
    .map((number) => number.trim())
    .filter((number) => number.length > 0);
}

/** The entry form: a header, a grid of products, and one Save. */
export function StockEntry({
  warehouses,
  lockedType,
  initialLines,
  fixedWarehouseId,
  dispatching = false,
  reasonRequired = false,
  busy,
  onSubmit,
}: {
  readonly warehouses: readonly WarehouseSummary[];
  /** The one kind this form enters, where the screen is for one kind. */
  readonly lockedType?: number;
  /** Lines to start from, such as the products a transfer request asked for. */
  readonly initialLines?: readonly {
    readonly productId: string;
    readonly quantity: number;
    readonly remarks?: string | null;
  }[];
  /** The warehouse the goods must come out of, where somebody else has decided it. */
  readonly fixedWarehouseId?: string;
  /**
   * A transfer request's dispatch: the destination is the road, which the server
   * chooses, and the goods leave the moment it is saved.
   */
  readonly dispatching?: boolean;
  /** Whether the narration is a reason the document cannot be saved without. */
  readonly reasonRequired?: boolean;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onSubmit: (body: {
    readonly type: number;
    readonly date: string;
    readonly warehouseId: string;
    readonly lines: readonly StockLineInput[];
    readonly destinationWarehouseId?: string | null;
    readonly referenceNumber?: string | null;
    readonly narration?: string | null;
    readonly postImmediately: boolean;
    readonly partyLedgerId?: string | null;
  }) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const partyOption = usePartyOption();
  const godownsOn = useGodownsOn();
  const directSave = useDirectSave();

  const [type, setType] = useState<number>(
    lockedType ?? StockDocumentType.materialReceipt,
  );
  const [partyId, setPartyId] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  // The customer a delivery note goes to, or the supplier a receipt note comes from.
  // Fetched only on those two; every other document names nobody.
  const party = namesParty(type);
  const customers = useQuery<readonly CustomerSummary[], ApiError>({
    queryKey: ['customers', '', false],
    queryFn: () => listCustomers('', false),
    enabled: party && type === StockDocumentType.deliveryNote,
    staleTime: 60 * 1000,
  });

  const suppliers = useQuery<readonly SupplierSummary[], ApiError>({
    queryKey: ['suppliers', '', false],
    queryFn: () => listSuppliers('', false),
    enabled: party && type === StockDocumentType.receiptNote,
    staleTime: 60 * 1000,
  });

  const partyOptions = useMemo(() => {
    if (type === StockDocumentType.deliveryNote) {
      return (customers.data ?? []).map((customer) => ({
        value: customer.customerId,
        ...partyOption(customer),
        ...(customer.contact.mobileNumber
          ? { detail: customer.contact.mobileNumber }
          : {}),
      }));
    }
    if (type === StockDocumentType.receiptNote) {
      return (suppliers.data ?? []).map((supplier) => ({
        value: supplier.supplierId,
        ...partyOption(supplier),
        ...(supplier.contact.mobileNumber
          ? { detail: supplier.contact.mobileNumber }
          : {}),
      }));
    }
    return [];
  }, [type, customers.data, suppliers.data, partyOption]);

  const selectedPartyDetails: PartyDetails | undefined = useMemo(() => {
    if (type === StockDocumentType.deliveryNote) {
      const c = customers.data?.find((cand) => cand.customerId === partyId);
      if (!c) return undefined;
      return {
        code: c.code,
        name: c.name,
        contact: c.contact,
        terms: c.terms,
        taxDetails: c.taxDetails,
      };
    }
    if (type === StockDocumentType.receiptNote) {
      const s = suppliers.data?.find((cand) => cand.supplierId === partyId);
      if (!s) return undefined;
      return {
        code: s.code,
        name: s.name,
        contact: s.contact,
        terms: s.terms,
        taxDetails: s.taxDetails,
      };
    }
    return undefined;
  }, [type, partyId, customers.data, suppliers.data]);

  const { places: bookPlaces } = useBookCurrency();
  const [date, setDate] = useState(currentDay());
  const startingId = useStartingGodown(warehouses);
  const [warehouseId, setWarehouseId] = useState(
    fixedWarehouseId ?? (startingId || (warehouses[0]?.id ?? '')),
  );
  const [destinationId, setDestinationId] = useState('');
  const [reference, setReference] = useState('');
  const [narration, setNarration] = useState('');
  const [post, setPost] = useState(true);
  const [lines, setLines] = useState<readonly DraftLine[]>(() =>
    initialLines && initialLines.length > 0
      ? initialLines.map((line) => ({
          ...emptyLine(),
          productId: line.productId,
          quantity: String(line.quantity),
          remarks: line.remarks ?? '',
        }))
      : [emptyLine()],
  );

  const referenceSources: readonly ReferenceSource[] = useMemo(() => {
    if (type === StockDocumentType.deliveryNote) {
      return [
        {
          key: 'salesOrder',
          label: t('references.salesOrder'),
          right: 'sales:order',
          list: (search) =>
            openSalesOrders(SalesOrderKind.order, t('sales.draft'), search),
        },
      ];
    }
    if (type === StockDocumentType.receiptNote) {
      return [
        {
          key: 'purchaseOrder',
          label: t('references.purchaseOrder'),
          right: 'purchase:order',
          list: (search) => openPurchaseOrders(t('purchase.draft'), search),
        },
      ];
    }
    return [];
  }, [type, t]);

  /**
   * What an order still has to move: owed, and not on a note already. A service on it is
   * left for the bill, which is the only document that carries one.
   */
  const leftToMove = async (
    order: SalesOrderDetail | PurchaseOrderDetail,
    allMoved: string,
  ): Promise<readonly AgreedLine[]> => {
    const { number, status } = order.header;

    // The note is billed at what the order agreed, and only a confirmed one has agreed it.
    if (status === OrderStatus.draft) {
      throw new Error(t('references.confirmFirst', { number }));
    }

    const left = leftToBill(order.lines, bookPlaces);

    if (left.length === 0) throw new Error(t(allMoved, { number }));

    const known = products.data ?? (await products.refetch()).data ?? [];
    const kept = new Set(
      known
        .filter((product) => product.itemType === ItemType.stock)
        .map((product) => product.id),
    );
    const goods = left.filter((line) => kept.has(line.productId));

    if (goods.length === 0) throw new Error(t('references.noGoodsLeft', { number }));

    return goods;
  };

  const loadReference = async (sourceKey: string, id: string): Promise<void> => {
    if (sourceKey === 'salesOrder') {
      const order = await getSalesOrder(id);
      const left = await leftToMove(order, 'references.allGone');

      setPartyId(order.customerLedgerId);
      setWarehouseId(order.warehouseId);
      setReference(order.header.number);
      setLines(
        left.map((line) => ({
          ...emptyLine(),
          productId: line.productId,
          quantity: String(line.quantity),
        })),
      );
    }
    if (sourceKey === 'purchaseOrder') {
      const order = await getPurchaseOrder(id);
      const left = await leftToMove(order, 'references.allArrived');

      setPartyId(order.supplierLedgerId);
      setWarehouseId(order.warehouseId);
      setReference(order.header.number);
      setLines(
        left.map((line) => ({
          ...emptyLine(),
          productId: line.productId,
          quantity: String(line.quantity),
          // What one of them costs, once its share of the line's discount is off.
          rate: String(roundMoney(line.rate - line.discount / line.quantity, 4)),
        })),
      );
    }
  };

  const lineAttention = useLineAttention();

  const addLine = (): void => {
    setLines((current) => [...current, emptyLine()]);
    lineAttention.attend('last', { focus: true });
  };

  // Every product of the firm, fetched once; only what is kept in stock can be moved, so
  // that is all that is offered.
  const products = useQuery<readonly ProductSummary[], ApiError>({
    queryKey: ['products', '', '', false],
    queryFn: () => listProducts('', '', false),
  });

  const onHand = useOnHand(warehouseId);
  const thumbnails = useProductThumbnails();
  const productOptions = useMemo(
    () =>
      (products.data ?? [])
        .filter((product) => product.itemType === ItemType.stock)
        .map((product) => productOption(product, onHand(product.id), thumbnails)),
    [products.data, onHand, thumbnails],
  );

  const showRate = carriesRate(type);
  const transfer = isTransfer(type) && !dispatching;
  // Goods can be sent to any branch, from a godown of one's own.
  const destinations = useEveryGodown(transfer);
  const counting = isCount(type);
  const quantityLabel = counting ? t('stock.counted') : t('stock.quantity');

  const batched = (productId: string): boolean =>
    (products.data ?? []).some(
      (product) => product.id === productId && product.tracksBatches,
    );

  const batchRules = useBatchRules();
  const serialsOn = useSerialNumbersEnabled();
  const serialised = (productId: string): boolean =>
    serialsOn &&
    (products.data ?? []).some(
      (product) => product.id === productId && product.tracksSerialNumbers,
    );

  const anyBatched = lines.some((line) => batched(line.productId));
  const anySerialised = lines.some((line) => serialised(line.productId));

  const stockColumns: readonly LineColumn[] = [
    { key: 'product', label: t('stock.product'), defaultOn: true, fixed: true },
    { key: 'quantity', label: quantityLabel, defaultOn: true, fixed: true },
    ...(showRate ? [{ key: 'rate', label: t('stock.rate'), defaultOn: true }] : []),
    ...(anyBatched ? [{ key: 'batch', label: t('stock.batch'), defaultOn: true }] : []),
    ...(anySerialised
      ? [{ key: 'units', label: t('stock.units'), defaultOn: true }]
      : []),
    { key: 'remarks', label: t('stock.remarks'), defaultOn: true },
  ];
  const columns = useLineColumns('stock-entry', stockColumns);

  const totalQuantity = lines.reduce(
    (sum, l) =>
      sum + (Number.isFinite(Number(l.quantity || 0)) ? Number(l.quantity || 0) : 0),
    0,
  );
  const totalValuation = lines.reduce(
    (sum, l) =>
      sum +
      (Number.isFinite(Number(l.quantity || 0)) && Number.isFinite(Number(l.rate || 0))
        ? Number(l.quantity || 0) * Number(l.rate || 0)
        : 0),
    0,
  );
  const validLines = lines.filter((l) => l.productId !== '');

  /**
   * What goods coming in are taken to cost: the last purchase, as on a purchase itself.
   * Left blank they would come in at nothing, and drag the average down with them.
   */
  const costOf = (product: ProductSummary | undefined): string =>
    showRate && product?.cost ? String(product.cost) : '';

  // One more of the scanned product, on its line or a new one.
  const scanned = (product: ProductSummary): number => {
    const next = addScanned(lines, product, () => ({
      ...emptyLine(),
      productId: product.id,
      rate: costOf(product),
    }));
    setLines(next.lines);
    return next.quantity;
  };

  /** What choosing a product does to a line: the batch and units of another go. */
  const productPatch = (productId: string): Partial<DraftLine> => ({
    productId,
    rate: costOf((products.data ?? []).find((product) => product.id === productId)),
    batchId: '',
    batchNumber: '',
    expiresOn: '',
    serialNumbers: '',
    warrantyUntil: '',
  });

  // One item, one line; one empty line at a time. A batch number typed for goods
  // coming in is checked with its expiry rather than a letter at a time.
  const guards = useLineGuards<DraftLine>({
    lines,
    setLines,
    blank: emptyLine,
    attend: lineAttention.attend,
    choose: (index, productId) => guards.change(index, productPatch(productId)),
    productOptions,
    triggers: ['productId', 'batchId', 'expiresOn'],
  });

  const update = (key: string, patch: Partial<DraftLine>): void => {
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );
    guards.review(
      lines.findIndex((line) => line.key === key),
      patch,
    );
  };

  /** Makes one line into several, each out of a batch of its own. */
  const splitLine = (key: string, shares: readonly BatchShare[]): void =>
    setLines((current) =>
      current.flatMap((line) => {
        if (line.key !== key) return [line];

        const sign = Number(line.quantity) < 0 ? -1 : 1;

        return shares.map((share, part) => ({
          ...line,
          key: part === 0 ? line.key : crypto.randomUUID(),
          batchId: share.batchId,
          batchNumber: share.batchNumber,
          quantity: String(sign * share.quantity),
          serialNumbers: share.serialNumbers.join('\n'),
        }));
      }),
    );

  /** Lets go of the batches and units some lines took, which were of another shelf. */
  const forgetShelf = (which: (line: DraftLine) => boolean): void =>
    setLines((current) =>
      current.map((line) =>
        which(line) ? { ...line, batchId: '', batchNumber: '', serialNumbers: '' } : line,
      ),
    );

  const moveTo = (id: string): void => {
    setWarehouseId(id);

    if (id !== warehouseId) {
      forgetShelf((line) => isCount(type) || !bringsIn(type, line.quantity));
    }
  };

  const form = useRef<HTMLFormElement>(null);

  return (
    <form
      ref={form}
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();

        const entered: StockLineInput[] = lines
          .filter((line) => line.productId && line.quantity.trim())
          .map((line) => ({
            productId: line.productId,
            quantity: Number(line.quantity),
            rate: showRate && line.rate.trim() ? Number(line.rate) : 0,
            remarks: line.remarks.trim() || null,

            // One or the other, never both: a batch chosen from stock is identified,
            // and a batch typed onto a receipt is named. Sending a blank number where
            // the server expects to generate one would be naming it "".
            batchId: line.batchId || null,
            batchNumber: line.batchId ? null : line.batchNumber.trim() || null,
            expiresOn: line.batchId ? null : line.expiresOn || null,

            // Sent only where there are any. An empty array on an unserialised line
            // would be a claim that the line moves no units, which is different from
            // a line whose units are not tracked.
            serialNumbers: parseSerials(line.serialNumbers).length
              ? parseSerials(line.serialNumbers)
              : null,
            warrantyUntil: line.warrantyUntil || null,
          }));

        // Said rather than passed over: a Save that does nothing reads as broken.
        if (!warehouseId || (transfer && !destinationId)) {
          setProblem(
            transfer ? t('transfers.chooseWarehouses') : t('adjustment.chooseWarehouse'),
          );
          return;
        }

        if (!lines.some((line) => line.productId)) {
          setProblem(t('transfers.addAProduct'));
          return;
        }

        // A count may be nought and an adjustment below it, so only a blank one is missing.
        const unfilled = lineWithoutQuantity(
          lines,
          (line) => line.quantity.trim() !== '',
        );

        if (unfilled >= 0) {
          setProblem(
            t('stock.quantityMissing', {
              product: codeOf(products.data, lines[unfilled]?.productId),
            }),
          );
          lineAttention.attend(unfilled, { focus: 'quantity' });
          return;
        }

        if (party && !partyId) {
          setProblem(
            type === StockDocumentType.deliveryNote
              ? t('notes.chooseCustomer')
              : t('notes.chooseSupplier'),
          );
          return;
        }

        // Asked for here where the server would refuse it: goods coming in where the firm
        // numbers its own batches, and goods going out or counted whichever it does.
        const unnumbered = lines.find(
          (line) =>
            line.quantity.trim() !== '' &&
            batched(line.productId) &&
            line.batchId === '' &&
            line.batchNumber.trim() === '' &&
            !(bringsIn(type, line.quantity) && !isCount(type) && batchRules.autoNumbers),
        );

        if (unnumbered) {
          setProblem(
            t('stock.batchMissing', {
              product: codeOf(products.data, unnumbered.productId),
            }),
          );
          return;
        }

        if (reasonRequired && narration.trim() === '') {
          setProblem(t('stock.reasonNeeded'));
          return;
        }

        setProblem(null);

        onSubmit({
          type,
          date,
          warehouseId,
          destinationWarehouseId: transfer ? destinationId : null,
          lines: entered,
          referenceNumber: reference.trim() || null,
          narration: narration.trim() || null,
          postImmediately: dispatching || directSave || post,
          partyLedgerId: party ? partyId : null,
        });
      }}
    >
      <InvoiceBody>
        {problem && <Alert tone="error">{problem}</Alert>}

        <InvoiceCard>
          <InvoiceFields>
            <div className="invoice-party">
              <Field label={t('stock.type')}>
                {lockedType === undefined ? (
                  <SearchSelect
                    value={String(type)}
                    onChange={(value) => {
                      const next = Number(value);
                      setType(next);
                      if (!isTransfer(next)) {
                        setDestinationId('');
                      }
                      // A number written on goods coming in is not one picked off a shelf.
                      if (opensBatches(next) !== opensBatches(type))
                        forgetShelf(() => true);
                    }}
                    label={t('stock.type')}
                    options={STOCK_TYPES.filter(
                      (candidate) => godownsOn || !isTransfer(candidate),
                    ).map((candidate) => ({
                      value: String(candidate),
                      label: t(typeKey(candidate)),
                    }))}
                  />
                ) : (
                  <input
                    value={t(typeKey(lockedType))}
                    disabled
                    className="field-input"
                  />
                )}
              </Field>
            </div>

            <DateField label={t('stock.date')} required value={date} onChange={setDate} />

            {!godownsOn && !transfer && !fixedWarehouseId ? null : (
              <Field
                label={transfer ? t('stock.fromWarehouse') : t('stock.warehouse')}
                required
                className="invoice-pick"
              >
                {fixedWarehouseId ? (
                  <input
                    value={
                      warehouses.find((warehouse) => warehouse.id === fixedWarehouseId)
                        ?.name ?? ''
                    }
                    disabled
                    className="field-input"
                  />
                ) : (
                  <QuickAdd kind="warehouse" onCreated={moveTo}>
                    <SearchSelect
                      value={warehouseId}
                      onChange={moveTo}
                      label={t('stock.warehouse')}
                      placeholder={t('stock.choose')}
                      options={warehouses.map((warehouse) => ({
                        value: warehouse.id,
                        label: warehouse.name,
                      }))}
                    />
                  </QuickAdd>
                )}
              </Field>
            )}

            {transfer && (
              <Field label={t('stock.toWarehouse')} required className="invoice-pick">
                <SearchSelect
                  value={destinationId}
                  onChange={setDestinationId}
                  label={t('stock.toWarehouse')}
                  placeholder={t('stock.choose')}
                  options={destinations.open
                    .filter((warehouse) => warehouse.id !== warehouseId)
                    .map(godownOption)}
                />
              </Field>
            )}

            {party && (
              <div
                className="invoice-party"
                data-party-field
                {...shortcutProps('customer')}
              >
                <Field
                  label={
                    type === StockDocumentType.deliveryNote
                      ? t('notes.customer')
                      : t('notes.supplier')
                  }
                  required
                >
                  <QuickAdd
                    kind={
                      type === StockDocumentType.deliveryNote ? 'customer' : 'supplier'
                    }
                    onCreated={setPartyId}
                  >
                    <SearchSelect
                      value={partyId}
                      onChange={setPartyId}
                      label={
                        type === StockDocumentType.deliveryNote
                          ? t('notes.customer')
                          : t('notes.supplier')
                      }
                      placeholder={`${t('stock.choose')} (F2)`}
                      options={partyOptions}
                    />
                  </QuickAdd>
                </Field>
              </div>
            )}

            {!dispatching && (
              <TextField
                label={t('stock.reference')}
                value={reference}
                onChange={setReference}
              />
            )}

            <div className="invoice-scan" {...shortcutProps('scan')}>
              <BarcodeScan goodsOnly products={products.data ?? []} onScan={scanned} />
            </div>
          </InvoiceFields>
        </InvoiceCard>

        <InvoiceCard
          fill
          icon={<IconBox className="size-[18px]" />}
          title={t('invoice.items')}
          meta={t('invoice.itemCount', { count: validLines.length })}
          actions={
            <>
              <AddLineButton onClick={() => guards.add(addLine)} />
              {guards.dialogs}
              {columns.picker}
            </>
          }
        >
          <InvoiceLines>
            <table className="line-table sm:min-w-[40rem] lg:min-w-[46rem]">
              <thead className="sticky top-0 z-10 bg-surface-2 text-start text-[13px] text-ink-muted">
                <tr>
                  <LineNumberHeader />
                  <th className="px-3 py-2.5 text-start font-medium">
                    {t('stock.product')}
                  </th>
                  <th className="px-2 py-2.5 text-end font-medium">{quantityLabel}</th>
                  {showRate && columns.shows('rate') && (
                    <th className="px-2 py-2.5 text-end font-medium">
                      {t('stock.rate')}
                    </th>
                  )}
                  {anyBatched && columns.shows('batch') && (
                    <th className="px-3 py-2.5 text-start font-medium">
                      {t('stock.batch')}
                    </th>
                  )}
                  {anySerialised && columns.shows('units') && (
                    <th className="px-3 py-2.5 text-start font-medium">
                      {t('stock.units')}
                    </th>
                  )}
                  {columns.shows('remarks') && (
                    <th className="px-3 py-2.5 text-start font-medium">
                      {t('stock.remarks')}
                    </th>
                  )}
                  <th className="line-action-column rounded-e-lg" />
                </tr>
              </thead>
              <tbody ref={lineAttention.bodyRef}>
                {lines.map((line, index) => (
                  <tr key={line.key} data-line-row className="border-t border-line">
                    <LineNumberCell number={index + 1} />
                    <td
                      data-label={t('stock.product')}
                      className="line-product px-2 py-1"
                    >
                      <SearchSelect
                        value={line.productId}
                        onChange={(productId) =>
                          update(line.key, productPatch(productId))
                        }
                        options={productOptions}
                        size="sm"
                        label={t('stock.product')}
                        placeholder={t('stock.choose')}
                      />
                    </td>
                    <NumberCell
                      quantity
                      concealed={!line.productId}
                      label={quantityLabel}
                      value={line.quantity}
                      onChange={(val) => update(line.key, { quantity: val })}
                    />
                    {showRate && columns.shows('rate') && (
                      <NumberCell
                        holds="price"
                        concealed={!line.productId}
                        label={t('stock.rate')}
                        value={line.rate}
                        placeholder={t('stock.ratePlaceholder')}
                        onChange={(val) => update(line.key, { rate: val })}
                      />
                    )}
                    {anyBatched && columns.shows('batch') && (
                      <td data-label={t('stock.batch')} className="px-2 py-1">
                        {batched(line.productId) ? (
                          <BatchCell
                            line={line}
                            type={type}
                            warehouseId={warehouseId}
                            taken={lines
                              .filter((other) => other.key !== line.key && other.batchId)
                              .map((other) => other.batchId)}
                            onSplit={(shares) => splitLine(line.key, shares)}
                            onChange={(patch) => update(line.key, patch)}
                          />
                        ) : (
                          <span className="text-xs text-ink-subtle">
                            {t('stock.batchNone')}
                          </span>
                        )}
                      </td>
                    )}
                    {anySerialised && columns.shows('units') && (
                      <td data-label={t('stock.units')} className="px-2 py-1">
                        {serialised(line.productId) ? (
                          <SerialCell
                            line={line}
                            type={type}
                            warehouseId={warehouseId}
                            productLabel={
                              (products.data ?? []).find(
                                (product) => product.id === line.productId,
                              )?.description ?? ''
                            }
                            onChange={(patch) => update(line.key, patch)}
                          />
                        ) : (
                          <span className="text-xs text-ink-subtle">
                            {t('stock.batchNone')}
                          </span>
                        )}
                      </td>
                    )}
                    {columns.shows('remarks') && (
                      <td data-label={t('stock.remarks')} className="px-2 py-1">
                        <input
                          aria-label={t('stock.remarks')}
                          value={line.remarks}
                          onChange={(event) =>
                            update(line.key, { remarks: event.target.value })
                          }
                          className="field-input-sm"
                        />
                      </td>
                    )}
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
                ))}
              </tbody>
              <LinesTotalRow
                label={t('invoice.linesTotal')}
                span={2}
                cells={[
                  {
                    key: 'quantity',
                    label: quantityLabel,
                    value: quantityText(totalQuantity),
                  },
                  ...(showRate && columns.shows('rate')
                    ? [
                        {
                          key: 'rate',
                          label: t('stock.valuationTotal'),
                          value: moneyAlways(totalValuation),
                        },
                      ]
                    : []),
                  ...(anyBatched && columns.shows('batch') ? [{ key: 'batch' }] : []),
                  ...(anySerialised && columns.shows('units') ? [{ key: 'units' }] : []),
                  ...(columns.shows('remarks') ? [{ key: 'remarks' }] : []),
                  { key: 'actions' },
                ]}
              />
            </table>

            {validLines.length === 0 && <LinesEmptyHint scan />}
          </InvoiceLines>
        </InvoiceCard>

        <InvoiceFooter>
          {party ? (
            <PartyCard
              icon={<IconUser className="size-[18px]" />}
              title={
                type === StockDocumentType.deliveryNote
                  ? t('invoice.customerDetails')
                  : t('invoice.supplierDetails')
              }
              party={selectedPartyDetails}
              empty={
                type === StockDocumentType.deliveryNote
                  ? t('invoice.noCustomer')
                  : t('invoice.noSupplier')
              }
              choose={
                type === StockDocumentType.deliveryNote
                  ? t('invoice.chooseCustomer')
                  : t('invoice.chooseSupplier')
              }
              money={moneyAlways}
            >
              <NarrationInput
                compact
                value={narration}
                onChange={setNarration}
                label={reasonRequired ? t('stock.reason') : t('stock.narration')}
                required={reasonRequired}
              />
            </PartyCard>
          ) : (
            <FooterSection
              icon={<IconDocument className="size-[18px]" />}
              title={t('stock.documentDetails')}
            >
              <NarrationInput
                compact
                value={narration}
                onChange={setNarration}
                label={reasonRequired ? t('stock.reason') : t('stock.narration')}
                required={reasonRequired}
              />
            </FooterSection>
          )}

          <FooterSection
            highlight
            icon={<IconReceipt className="size-5" />}
            title={t('invoice.summary')}
          >
            <FigureRow label={t('invoice.itemsCount')} value={validLines.length} />
            {showRate && (
              <FigureRow label={quantityLabel} value={quantityText(totalQuantity)} />
            )}
            <BillTotal
              label={showRate ? t('stock.valuationTotal') : quantityLabel}
              value={showRate ? moneyAlways(totalValuation) : quantityText(totalQuantity)}
            />
          </FooterSection>
        </InvoiceFooter>
      </InvoiceBody>

      <InvoiceActions
        start={
          <>
            {referenceSources.length > 0 && (
              <LoadFromButton sources={referenceSources} onLoad={loadReference} />
            )}
            {!dispatching && !directSave && (
              <label className="flex items-center gap-2 text-sm text-ink-muted">
                <input
                  type="checkbox"
                  checked={post}
                  onChange={(event) => setPost(event.target.checked)}
                />
                {t('stock.postNow')}
              </label>
            )}
          </>
        }
        hints={
          <ShortcutHints
            buying={type === StockDocumentType.receiptNote}
            actions={[
              ...(party ? (['customer'] as const) : []),
              'scan',
              'add-line',
              'save',
            ]}
          />
        }
        total={{
          label: showRate ? t('invoice.total') : quantityLabel,
          amount: showRate ? moneyAlways(totalValuation) : quantityText(totalQuantity),
        }}
        primary={{
          label: busy
            ? t('common.saving')
            : post
              ? t('stock.saveAndPost')
              : t('stock.save'),
          onClick: () => form.current?.requestSubmit(),
          shortcut: 'save',
          disabled: busy,
        }}
      />
    </form>
  );
}

/**
 * The window a stock document is entered in: the same full-screen window, header and
 * bar along the foot as a sales invoice, so every transaction reads the same way.
 */
export function StockEntryWindow({
  title,
  error,
  onClose,
  children,
}: {
  readonly title: string;
  readonly error?: string | null;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <InvoiceWindow title={title} onClose={onClose}>
      <InvoiceHeader icon={<IconBox className="size-5" />} title={title} />
      {error && (
        <div className="px-3 pt-2.5 sm:px-4">
          <Alert tone="error">{error}</Alert>
        </div>
      )}
      {children}
    </InvoiceWindow>
  );
}

/**
 * Whether a line puts goods on the shelf rather than taking them off it.
 *
 * Asked of the line and not only of the document: an adjustment corrects both ways, so
 * one of its lines may open a batch while the next takes goods out of one.
 */
function bringsIn(type: number, quantity: string): boolean {
  return opensBatches(type) && !(Number(quantity) < 0);
}

/** What takes goods to be used: a customer's delivery, or a department's supplies. */
const USED_UP: readonly number[] = [
  StockDocumentType.deliveryNote,
  StockDocumentType.materialIssue,
];

/**
 * The batch a line moves: chosen from stock, or named on the way in.
 *
 * Two different questions, so two different controls. Taking goods out means picking
 * one of the lots that are actually there, with what is left of each and what it cost
 * shown against it — the choice section 10 asks for, made for the user when only one
 * lot comes back, or when the goods are going to be used. Bringing goods in means
 * writing down the number on the carton, or leaving it blank for the server to generate
 * the next one.
 */
function BatchCell({
  line,
  type,
  warehouseId,
  taken,
  onSplit,
  onChange,
}: {
  readonly line: DraftLine;
  readonly type: number;
  readonly warehouseId: string;
  /** The batches the other lines move. */
  readonly taken: readonly string[];
  /** Shares the line out over several batches, each on a line of its own. */
  readonly onSplit: (shares: readonly BatchShare[]) => void;
  readonly onChange: (patch: Partial<DraftLine>) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const rules = useBatchRules();
  const picksBatches = useSettings((state) => state.enableAutoBatch);
  const naming = bringsIn(type, line.quantity);
  const seesCost = useSeesCost();

  // Only where a choice has to be made. A receipt names its own lot.
  const batches = useQuery<readonly BatchStockRow[], ApiError>({
    queryKey: ['product-batches', line.productId, warehouseId],
    queryFn: () => fetchProductBatches(line.productId, warehouseId),
    enabled: !naming && Boolean(line.productId && warehouseId),
  });

  const available = batches.data ?? [];

  // Section 10: one batch in stock is chosen for the user, several are offered. A
  // picker with one lot on the shelf should not have to tell the system which lot.
  // Goods a customer or a department takes are the soonest to expire, as on a sale;
  // what is damaged or moved elsewhere is a lot somebody has in their hand, so is asked.
  // Guarded rather than given a dependency list, because the guard is the same
  // condition either way and a list would have to name a closure that changes on
  // every render.
  useEffect(() => {
    if (naming || line.batchId) return;

    // Units picked before their batch name it; what it is held under is read off the shelf.
    const chosen = line.batchNumber
      ? available.find((batch) => batch.batchNumber === line.batchNumber)
      : available.length === 1
        ? available[0]
        : picksBatches && USED_UP.includes(type)
          ? available.find((batch) => isSellable(batch) && !taken.includes(batch.batchId))
          : undefined;

    if (chosen) {
      onChange({ batchId: chosen.batchId, batchNumber: chosen.batchNumber });
    }
  });

  if (naming) {
    return (
      <div className="flex flex-wrap items-center gap-1">
        {isCount(type) ? (
          // A count is of a lot that is there to be counted, so it is never numbered.
          <div className="w-full sm:w-64">
            <BatchPick
              productId={line.productId}
              warehouseId={warehouseId}
              value={line.batchNumber}
              byNumber
              includeEmpty
              pickOnly
              onChange={(batchNumber) => onChange({ batchNumber, batchId: '' })}
            />
          </div>
        ) : (
          <BatchNumberInput
            productId={line.productId}
            warehouseId={warehouseId}
            value={line.batchNumber}
            onChange={(batchNumber) => onChange({ batchNumber, batchId: '' })}
            className="w-32"
          />
        )}
        {rules.expiry && !isCount(type) && (
          <input
            type="date"
            value={line.expiresOn}
            onChange={(event) => onChange({ expiresOn: event.target.value })}
            title={t('stock.expiresOn')}
            aria-label={t('stock.expiresOn')}
            className="field-input-sm w-36 text-xs"
          />
        )}
      </div>
    );
  }

  if (batches.isSuccess && available.length === 0) {
    return (
      <span className="text-xs text-amber-700 dark:text-amber-400">
        {t('stock.noBatchesInStock')}
      </span>
    );
  }

  const shortage = shortageOf({
    batches: available,
    chosen: line.batchNumber,
    quantity: Math.abs(Number(line.quantity) || 0),
    serials: parseSerials(line.serialNumbers),
    taken: available
      .filter((batch) => taken.includes(batch.batchId))
      .map((batch) => batch.batchNumber),
    // A customer is not given what has expired; everything else may still move it.
    expiredToo: type !== StockDocumentType.deliveryNote,
  });

  return (
    <div className="flex w-full flex-col gap-1 sm:w-64">
      {/*
        The same picker the products use. A warehouse holding forty batches of one
        product is ordinary, and picking the right one means reading the quantity
        and the expiry — which a single line of option text truncates and this
        lays out.
      */}
      <SearchSelect
        value={line.batchId}
        onChange={(batchId) =>
          onChange({
            batchId,
            batchNumber:
              available.find((batch) => batch.batchId === batchId)?.batchNumber ?? '',
            // Units belong to a batch, so the ones picked from another do not carry over.
            serialNumbers: '',
          })
        }
        options={available.map((batch) => ({
          value: batch.batchId,
          label: batch.batchNumber,
          detail: [
            seesCost
              ? t('stock.batchAvailable', {
                  quantity: quantityText(batch.quantity),
                  rate: unitCost(batch.unitCost),
                })
              : t('stock.batchLeft', { quantity: quantityText(batch.quantity) }),
            ...(batch.quantity > 0 && !isSellable(batch) ? [t('stock.expired')] : []),
          ].join(' · '),
          ...(batch.expiresOn ? { meta: batch.expiresOn } : {}),
        }))}
        size="sm"
        label={t('stock.batch')}
        placeholder={t('stock.chooseBatch')}
      />
      {shortage && <BatchShort shortage={shortage} onSplit={onSplit} />}
    </div>
  );
}

/**
 * The units a line moves: written down on the way in, picked on the way out.
 *
 * A summary and the picker, the same one the sales and purchase screens use, in place
 * of a textarea on the way in and a native multi-select on the way out. The numbers are
 * optional: a line may name every unit it moves, some of them, or none, and the count
 * is shown as how many of how many rather than as a shortfall to be made good.
 */
function SerialCell({
  line,
  type,
  warehouseId,
  productLabel,
  onChange,
}: {
  readonly line: DraftLine;
  readonly type: number;
  readonly warehouseId: string;
  readonly productLabel: string;
  readonly onChange: (patch: Partial<DraftLine>) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const counting = isCount(type);
  const naming = bringsIn(type, line.quantity);
  const quantity = Math.abs(Number(line.quantity) || 0);

  return (
    <div className="flex flex-col gap-1">
      <SerialLineSummary
        chosen={parseSerials(line.serialNumbers)}
        quantity={counting ? null : quantity}
        onOpen={() => setOpen(true)}
      />

      {/* A warranty belongs to units arriving; units going out carry theirs. */}
      {naming && !counting && (
        <input
          type="date"
          value={line.warrantyUntil}
          onChange={(event) => onChange({ warrantyUntil: event.target.value })}
          title={t('stock.warrantyUntil')}
          aria-label={t('stock.warrantyUntil')}
          className="field-input-sm w-full text-xs sm:w-36"
        />
      )}

      {open && (
        <SerialPickerDialog
          productId={line.productId}
          productLabel={productLabel}
          warehouseId={warehouseId}
          direction={counting ? 'count' : naming ? 'in' : 'out'}
          chosen={parseSerials(line.serialNumbers)}
          quantity={quantity}
          batchNumber={naming && !counting ? '' : line.batchNumber}
          oneBatch={!naming || counting}
          onClose={() => setOpen(false)}
          onDone={(serials, total, batchNumber) => {
            const sign = Number(line.quantity) < 0 ? -1 : 1;
            onChange({
              serialNumbers: serials.join('\n'),
              // The units say which batch they are of, where it was not chosen first.
              ...((!naming || counting) && !line.batchNumber && { batchNumber }),
              // What was counted is not how many units the count names.
              ...(counting ? {} : { quantity: String(sign * total) }),
            });
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

/**
 * One document: what it says, and what it did.
 *
 * The movements are shown beside the lines rather than instead of them, because they
 * are different facts. A line says four cases of something; a movement says
 * ninety-six pieces left the main store at 5.25 each and what remained afterwards.
 * On a cancelled document the reversals sit here too, which is the point of reversing
 * rather than deleting.
 */
function StockDocumentView({
  heading,
  documentId,
  busy,
  error,
  onClose,
  onPost,
  onCancel,
  onInvoice,
  onOpenInvoice,
}: {
  /** The screen it was opened from, for the bar along the top. */
  readonly heading: string;
  readonly documentId: string;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onPost: (id: string) => void;
  readonly onCancel: (id: string, reason: string) => void;
  /** Raises the invoice that bills a delivery or receipt note. */
  readonly onInvoice: (document: StockDocumentDetail) => void;
  /** Opens the invoice that already bills one. */
  readonly onOpenInvoice: (document: StockDocumentDetail) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const thumbnails = useProductThumbnails();
  const can = useSession((state) => state.can);
  const seesCost = useSeesCost();
  const godownsOn = useGodownsOn();
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  const query = useQuery<StockDocumentDetail, ApiError>({
    queryKey: ['stock-document', documentId],
    queryFn: () => getStockDocument(documentId),
  });

  if (query.isPending) {
    return (
      <section className="page" aria-busy="true">
        <PageHeading title={heading} />
        <div className="skeleton h-7 w-64 rounded" />
        <ReportSkeleton rows={4} />
      </section>
    );
  }

  if (query.isError) {
    return (
      <section className="page">
        <PageHeading title={heading} />
        <LoadFailed query={query} />
      </section>
    );
  }

  const document = query.data;
  const right = stockRight(document.type);
  const mayOpenInvoice = can(
    document.type === StockDocumentType.deliveryNote
      ? 'sales:invoice:view'
      : 'purchase:invoice:view',
  );

  // Shown only where the document has something to say in them. A column of empty cells
  // on every unbatched receipt would say nothing, on every document, forever.
  const batchedDocument = document.lines.some((line) => line.batchNumber);
  const rated = seesCost && document.lines.some((line) => line.rate !== 0);
  const remarked = document.lines.some((line) => line.remarks);

  return (
    <section className="page">
      <PageHeading title={heading} />
      <header className="page-header sm:items-center">
        <div className="min-w-0">
          <h2 className="page-title">
            {document.number} — {t(typeKey(document.type))}
          </h2>
          <p className="text-xs text-ink-muted">
            {document.date}
            {godownsOn && ` · ${document.warehouseName}`}
            {document.destinationWarehouseName
              ? ` → ${document.destinationWarehouseName}`
              : ''}{' '}
            {document.partyName ? `· ${document.partyName} ` : ''}·{' '}
            {t(statusKey(document.status))}
          </p>
          {(document.referenceNumber || document.narration) && (
            <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {document.referenceNumber && (
                <div className="flex gap-1.5">
                  <dt className="text-ink-muted">{t('stock.reference')}</dt>
                  <dd className="text-ink">{document.referenceNumber}</dd>
                </div>
              )}
              {document.narration && (
                <div className="flex gap-1.5">
                  <dt className="text-ink-muted">
                    {t(
                      document.type === StockDocumentType.damagedStock
                        ? 'stock.reason'
                        : 'stock.narration',
                    )}
                  </dt>
                  <dd className="text-ink">{document.narration}</dd>
                </div>
              )}
            </dl>
          )}
          {namesParty(document.type) &&
            document.status === StockDocumentStatus.posted && (
              <p className="text-xs">
                {document.invoiceNumber && mayOpenInvoice ? (
                  <button
                    type="button"
                    onClick={() => onOpenInvoice(document)}
                    className="cell-link"
                  >
                    {t('notes.billedBy', { number: document.invoiceNumber })}
                  </button>
                ) : document.invoiceNumber ? (
                  t('notes.billedBy', { number: document.invoiceNumber })
                ) : (
                  <span className="text-amber-700 dark:text-amber-300">
                    {t('notes.notBilled')}
                  </span>
                )}
              </p>
            )}
        </div>

        <div className="flex flex-wrap gap-2">
          {namesParty(document.type) &&
            document.status === StockDocumentStatus.posted &&
            !document.invoiceNumber &&
            can(
              document.type === StockDocumentType.deliveryNote
                ? 'sales:invoice:create'
                : 'purchase:invoice:create',
            ) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onInvoice(document)}
                className="btn-primary"
              >
                {document.type === StockDocumentType.deliveryNote
                  ? t('notes.raiseInvoice')
                  : t('notes.raisePurchase')}
              </button>
            )}

          {document.status === StockDocumentStatus.draft &&
            (can(`${right}:create`) || can(`${right}:approve`)) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onPost(document.id)}
                className="btn-primary"
              >
                {t('stock.post')}
              </button>
            )}

          {document.status === StockDocumentStatus.posted && can(`${right}:delete`) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setCancelling((value) => !value)}
              className="btn-secondary"
            >
              {t('stock.cancel')}
            </button>
          )}

          <button type="button" onClick={onClose} className="btn-secondary">
            {t('products.backToList')}
          </button>
        </div>
      </header>

      {error && <Alert tone="error">{error}</Alert>}

      {document.cancellationReason && (
        <Alert tone="muted">
          {t('stock.cancelledFor', { reason: document.cancellationReason })}
        </Alert>
      )}

      {cancelling && (
        <form
          className="panel toolbar"
          onSubmit={(event) => {
            event.preventDefault();

            if (reason.trim()) {
              onCancel(document.id, reason.trim());
              setCancelling(false);
              setReason('');
            }
          }}
        >
          <label className="flex-1">
            <span className="field-label">{t('stock.cancelReason')}</span>
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className="field-input"
              required
            />
          </label>
          <button type="submit" disabled={busy} className="btn-primary">
            {t('stock.confirmCancel')}
          </button>
        </form>
      )}

      <Panel title={t('stock.lines')}>
        <table className="line-table">
          <thead className="bg-surface-2 text-[13px] text-ink-muted">
            <tr>
              <th className="px-3 py-2 text-start font-semibold">#</th>
              <th className="px-3 py-2 text-start font-semibold">{t('stock.product')}</th>
              <th className="px-3 py-2 text-end font-semibold">{t('stock.quantity')}</th>
              <th className="px-3 py-2 text-start font-semibold">{t('stock.unit')}</th>
              <th className="px-3 py-2 text-end font-semibold">
                {t('stock.inStockUnits')}
              </th>
              {rated && (
                <th className="px-3 py-2 text-end font-semibold">{t('stock.rate')}</th>
              )}
              {batchedDocument && (
                <th className="px-3 py-2 text-start font-semibold">{t('stock.batch')}</th>
              )}
              {remarked && (
                <th className="px-3 py-2 text-start font-semibold">
                  {t('stock.remarks')}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {document.lines.map((line) => (
              <tr key={line.id} className="border-t border-line">
                <td data-label="#" className="px-3 py-1.5">
                  {line.lineNumber}
                </td>
                <td data-label={t('stock.product')} className="px-3 py-1.5">
                  <ProductPictureLabel
                    productId={line.productId}
                    name={line.productDescription}
                    thumbnails={thumbnails}
                  >
                    <span className="font-mono">{line.productCode}</span>{' '}
                    {line.productDescription}
                    {(line.serialNumbers ?? []).length > 0 && (
                      <span className="block font-mono text-xs break-words text-ink-muted">
                        {(line.serialNumbers ?? []).join(', ')}
                      </span>
                    )}
                  </ProductPictureLabel>
                </td>
                <td data-label={t('stock.quantity')} className="cell-numeric">
                  {quantityText(line.quantity)}
                </td>
                <td data-label={t('stock.unit')} className="px-3 py-1.5">
                  {line.unitCode}
                </td>
                <td data-label={t('stock.inStockUnits')} className="cell-numeric">
                  {quantityText(line.stockQuantity)} {line.stockUnitCode}
                </td>
                {rated && (
                  <td data-label={t('stock.rate')} className="cell-numeric">
                    {line.rate === 0 ? '' : unitCost(line.rate)}
                  </td>
                )}
                {batchedDocument && (
                  <td data-label={t('stock.batch')} className="px-3 py-1.5">
                    {/* A row with a gap rather than a margin on an inline span: see
                        `ProfitAndLossPage` — in Arabic the margin lands on the wrong
                        side and the batch number runs into its expiry. */}
                    {line.batchNumber && (
                      <span className="flex flex-wrap items-baseline gap-2">
                        <span>{line.batchNumber}</span>
                        {line.expiresOn && (
                          <span className="text-xs text-ink-muted">
                            {t('stock.expiresOn')} <bdi>{line.expiresOn}</bdi>
                          </span>
                        )}
                      </span>
                    )}
                  </td>
                )}
                {remarked && (
                  <td data-label={t('stock.remarks')} className="px-3 py-1.5">
                    {line.remarks ?? ''}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <Panel title={t('stock.movements')}>
        {document.movements.length === 0 ? (
          <p className="px-3 py-4 text-sm text-ink-muted">{t('stock.noMovements')}</p>
        ) : (
          <table className="line-table">
            <thead className="bg-surface-2 text-[13px] text-ink-muted">
              <tr>
                <th className="px-3 py-2 text-start font-semibold">
                  {t('stock.product')}
                </th>
                {godownsOn && (
                  <th className="px-3 py-2 text-start font-semibold">
                    {t('stock.warehouse')}
                  </th>
                )}
                <th className="px-3 py-2 text-end font-semibold">
                  {t('stock.quantity')}
                </th>
                {seesCost && (
                  <>
                    <th className="px-3 py-2 text-end font-semibold">
                      {t('stock.unitCost')}
                    </th>
                    <th className="px-3 py-2 text-end font-semibold">
                      {t('stock.value')}
                    </th>
                  </>
                )}
                <th className="px-3 py-2 text-end font-semibold">
                  {t('stock.balanceAfter')}
                </th>
                {seesCost && (
                  <th className="px-3 py-2 text-end font-semibold">
                    {t('stock.averageAfter')}
                  </th>
                )}
                {batchedDocument && (
                  <th className="px-3 py-2 text-start font-semibold">
                    {t('stock.batch')}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {document.movements.map((movement, index) => (
                <tr
                  key={`${movement.productCode}-${movement.warehouseName}-${index}`}
                  className="border-t border-line"
                >
                  <td data-label={t('stock.product')} className="px-3 py-1.5 font-mono">
                    {movement.productCode}
                  </td>
                  {godownsOn && (
                    <td data-label={t('stock.warehouse')} className="px-3 py-1.5">
                      {movement.warehouseName}
                    </td>
                  )}
                  <td
                    data-label={t('stock.quantity')}
                    className={clsx(
                      'cell-numeric',
                      movement.quantity < 0 ? 'text-red-700 dark:text-red-300' : '',
                    )}
                  >
                    {quantityText(movement.quantity)}
                  </td>
                  {seesCost && (
                    <>
                      <td data-label={t('stock.unitCost')} className="cell-numeric">
                        {unitCost(movement.unitCost)}
                      </td>
                      <td data-label={t('stock.value')} className="cell-numeric">
                        {moneyAlways(movement.value)}
                      </td>
                    </>
                  )}
                  <td data-label={t('stock.balanceAfter')} className="cell-numeric">
                    {quantityText(movement.balanceQuantity)}
                  </td>
                  {seesCost && (
                    <td data-label={t('stock.averageAfter')} className="cell-numeric">
                      {unitCost(movement.balanceAverageCost)}
                    </td>
                  )}
                  {batchedDocument && (
                    <td data-label={t('stock.batch')} className="px-3 py-1.5">
                      {movement.batchNumber ?? ''}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </section>
  );
}

/** The translation key for a document type. */
export function typeKey(type: number): string {
  switch (type) {
    case StockDocumentType.openingStock:
      return 'stock.typeOpening';
    case StockDocumentType.materialReceipt:
      return 'stock.typeReceipt';
    case StockDocumentType.materialIssue:
      return 'stock.typeIssue';
    case StockDocumentType.stockTransfer:
      return 'stock.typeTransfer';
    case StockDocumentType.stockAdjustment:
      return 'stock.typeAdjustment';
    case StockDocumentType.damagedStock:
      return 'stock.typeDamaged';
    case StockDocumentType.deliveryNote:
      return 'stock.typeDeliveryNote';
    case StockDocumentType.receiptNote:
      return 'stock.typeReceiptNote';
    case StockDocumentType.production:
      return 'stock.typeProduction';
    case 8:
      return 'stock.typeSalesIssue';
    case 9:
      return 'stock.typeSalesReturn';
    case 10:
      return 'stock.typePurchaseReceipt';
    case 11:
      return 'stock.typePurchaseReturn';
    default:
      return 'stock.typeVerification';
  }
}

function statusKey(status: number): string {
  switch (status) {
    case StockDocumentStatus.draft:
      return 'stock.statusDraft';
    case StockDocumentStatus.posted:
      return 'stock.statusPosted';
    default:
      return 'stock.statusCancelled';
  }
}

/** A filter with its caption over it. */
export function Labelled({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

/** A heading over a `.line-table`, whose rows are cards of their own on a phone. */
function Panel({
  title,
  children,
}: {
  readonly title: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-ink-muted uppercase">{title}</h3>
      <div className="overflow-x-auto sm:max-h-[70vh] sm:overflow-y-auto sm:rounded-xl sm:border sm:border-line sm:bg-surface sm:shadow-card">
        {children}
      </div>
    </div>
  );
}

export function Alert({
  tone,
  children,
}: {
  readonly tone: 'error' | 'ok' | 'muted';
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div
      role="alert"
      className={clsx(
        'rounded-xl border px-4 py-3 text-sm',
        tone === 'error' &&
          'border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200',
        tone === 'ok' &&
          'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200',
        tone === 'muted' && 'border-line bg-surface-2 text-ink-muted',
      )}
    >
      {children}
    </div>
  );
}

/**
 * Product opening stock.
 *
 * A menu entry and a screen of its own, because it is a job rather than a document
 * type: a firm taking the system on states what it holds, once, and then never uses
 * this again. It was reachable only by opening Stock operations and choosing
 * "Opening stock" from a dropdown of seven — the last of the seven, because the
 * register lists it last — which is a poor way to present the first thing a new
 * installation has to do.
 *
 * The same screen underneath, locked to the one kind. Everything an opening entry
 * needs is what a receipt needs and the register already handles it: the rate is
 * asked for, because opening stock is the one movement whose cost the firm states
 * rather than derives.
 */
export function OpeningStockPage(): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <StockOperationsPage
      lockedType={StockDocumentType.openingStock}
      title={t('nav.openingStock')}
    />
  );
}

/**
 * Delivery notes: goods out to a customer ahead of the invoice.
 *
 * The register of notes, with the customer and whether each has been invoiced yet, and
 * the invoice raised from a note on the note itself.
 */
export function DeliveryNotesPage(): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <StockOperationsPage
      lockedType={StockDocumentType.deliveryNote}
      title={t('nav.deliveryNotes')}
    />
  );
}

/** Receipt notes: goods in from a supplier ahead of the supplier's invoice. */
export function ReceiptNotesPage(): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <StockOperationsPage
      lockedType={StockDocumentType.receiptNote}
      title={t('nav.receiptNotes')}
    />
  );
}
