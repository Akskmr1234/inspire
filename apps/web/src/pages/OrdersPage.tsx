import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { usePartyOption } from '@/lib/partyLabel';
import clsx from 'clsx';
import { DataGrid, GridAction, type GridColumn } from '@/components/DataGrid';
import { ActionOutcome, Modal, ModalButton } from '@/components/Modal';
import {
  IconBox,
  IconDocument,
  IconPercent,
  IconPrinter,
  IconTruck,
  IconUser,
} from '@/components/icons';
import {
  AddLineButton,
  BillCard,
  FooterSection,
  InvoiceBody,
  InvoiceCard,
  InvoiceFields,
  InvoiceFooter,
  InvoiceActions,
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
} from '@/components/invoice/InvoiceLayout';
import { useLineGuards } from '@/components/invoice/LineGuards';
import { ShortcutHints } from '@/components/ShortcutHints';
import { LoadFromButton, type ReferenceSource } from '@/components/ReferenceLoader';
import { PrintCenter } from '@/components/print/PrintCenter';
import { printableOrder } from '@/lib/printing';
import { LoadFailed } from '@/components/LoadFailed';
import { ReportFrame } from '@/components/ReportFrame';
import { CheckField, DateField, Field, SelectField, TextField } from '@/components/Form';
import { SearchSelect, type SelectOption } from '@/components/SearchSelect';
import { QuickAdd } from '@/components/QuickAdd';
import { StatusBadge, type StatusTone } from '@/components/StatusBadge';
import {
  ChargesPanel,
  DocumentTotals,
  chargeTotal,
  productOption,
  useDefaultCharges,
  productDetailColumns,
  ProductDetailCells,
  ProductDetailHeaders,
  shownProductDetails,
  useLineColumns,
  type DraftCharge,
  type LineColumn,
} from '@/components/DocumentLines';
import { useProductThumbnails } from '@/lib/photos';
import type { ApiError } from '@/lib/api';
import { listCustomers, type CustomerSummary } from '@/lib/customers';
import { listMaster, startingGodown, type WarehouseSummary } from '@/lib/inventory';
import { listLedgers, type LedgerSummary } from '@/lib/ledgers';
import { listProducts, type ProductSummary } from '@/lib/products';
import { addScanned, BarcodeScan } from '@/components/BarcodeScan';
import { listSuppliers, type SupplierSummary } from '@/lib/suppliers';
import { PurchaseTaxMode } from '@/lib/purchase';
import type { PagedResult } from '@/lib/sales';
import { taxHeads } from '@/lib/taxReturns';
import {
  closePurchaseOrder,
  closeSalesOrder,
  confirmPurchaseOrder,
  confirmSalesOrder,
  convertPurchaseOrder,
  convertSalesOrder,
  createPurchaseOrder,
  createSalesOrder,
  getPurchaseOrder,
  getSalesOrder,
  listPurchaseOrders,
  listSalesOrders,
  OrderStatus,
  SalesOrderKind,
  updatePurchaseOrder,
  updateSalesOrder,
  type SalesOrderDetail,
  type OrderChargeDetail,
  type OrderLineDetail,
  type OrderLineInput,
} from '@/lib/orders';
import { collect, numeric, required, useValidation } from '@/lib/validation';
import {
  useChargesAddable,
  useChargesInBill,
  useChargesShown,
  useDirectSave,
  useGodownsOn,
  useSettings,
  useTaxOn,
} from '@/stores/settings';
import { orderRight, useMay } from '@/lib/rights';
import { useSession } from '@/stores/session';
import { DocumentType, useNextNumber } from '@/lib/numbering';
import { chargeAmounts, useChargeSetup } from '@/lib/charges';
import { lineAmounts, moneyAlways, type LineAmounts } from '@/lib/money';
import { useBookCurrency } from '@/lib/bookCurrency';
import {
  discountOf,
  keepingItsShare,
  leftToBill,
  openSalesOrders,
  taxRateOf,
  type DiscountBasis,
} from '@/lib/loadFrom';
import { useEver } from '@/lib/useEver';
import { shortcutProps } from '@/lib/shortcuts';
import { codeOf, lineWithoutQuantity } from '@/lib/lines';
import { today as currentDay } from '@/lib/dates';
import { useOnHand } from '@/lib/onHand';
import { quantityText } from '@/lib/quantity';

/**
 * Purchase orders and sales orders.
 *
 * Neither screen existed. The seeded menu has carried both entries since the orders
 * module was written and the router had neither route, so choosing "Purchase orders"
 * fell through the catch-all and landed the reader on the trial balance — which is
 * what the review calls the route mistake. The API behind them is complete: draft,
 * confirm, convert to a purchase or an invoice, and close short with a reason.
 *
 * One component for both, told which module it belongs to. An order placed with a
 * supplier and an order taken from a customer are the same document pointed two
 * ways, and the parts that genuinely differ — who the party is, what a conversion
 * produces — are the four values in `SHAPES` below.
 */
type OrderKind = 'purchase' | 'sales';

/** A row of either list, read through the fields the screen actually shows. */
interface OrderRow {
  readonly id: string;
  readonly number: string;
  readonly date: string;
  readonly expectedOn: string | null;
  readonly partyCode: string;
  readonly partyName: string;
  readonly status: number;
  readonly referenceNumber: string | null;
  readonly lineCount: number;
  readonly outstandingLines: number;
  readonly taxable: number;
  readonly tax: number;
  readonly total: number;
}

/** An order in full, read the same way. */
interface OrderDocument {
  readonly id: string;
  readonly number: string;
  readonly status: number;
  readonly date: string;
  readonly expectedOn: string | null;
  readonly referenceNumber: string | null;
  readonly narration: string | null;
  readonly closureReason: string | null;
  readonly currency: string;
  readonly taxable: number;
  readonly tax: number;
  readonly chargeTotal: number;
  readonly total: number;
  readonly lines: readonly OrderLineDetail[];
  readonly charges: readonly OrderChargeDetail[];
  /** The customer's or supplier's ledger. */
  readonly partyId: string;
  readonly warehouseId: string;
  readonly mode: number;
  /** The order as the server read it back, for printing; sales orders and quotations only. */
  readonly sales?: SalesOrderDetail;
}

/** A line being entered on an order. */
interface DraftLine {
  readonly key: string;
  productId: string;
  quantity: string;
  rate: string;
  taxPercentage: string;
  discount: string;
  /** What that discount was for, on a line loaded from a quotation. */
  discountFor?: DiscountBasis | undefined;
  /** The unit a saved line was ordered in, which its quantity and rate are for. */
  unitId?: string | undefined;
}

function emptyLine(taxRate: number): DraftLine {
  return {
    key: crypto.randomUUID(),
    productId: '',
    quantity: '1',
    rate: '',
    taxPercentage: String(taxRate),
    discount: '0',
  };
}

/** A saved line, as it is entered. */
function lineFrom(line: OrderLineDetail): DraftLine {
  return {
    key: crypto.randomUUID(),
    productId: line.productId,
    quantity: String(line.quantity),
    rate: String(line.rate),
    discount: String(line.discount),
    taxPercentage: String(taxRateOf(line)),
    unitId: line.unitId,
  };
}

/** What a line comes to, before tax and with it, as the server will save it. */
function amountsOf(line: DraftLine, taxOn: boolean, places: number): LineAmounts {
  return lineAmounts(
    {
      quantity: Number(line.quantity),
      rate: Number(line.rate),
      discount: Number(line.discount || 0),
      taxPercent: taxOn ? Number(line.taxPercentage || 0) : 0,
    },
    places,
  );
}

/** Orders placed with suppliers. */
export function PurchaseOrdersPage(): React.JSX.Element {
  return <OrdersPage kind="purchase" />;
}

/** Orders taken from customers. */
export function SalesOrdersPage(): React.JSX.Element {
  return <OrdersPage kind="sales" />;
}

/**
 * Quotations given to customers: a sales order the customer has not yet accepted.
 * Accepted, one is raised as an invoice like any order; its rates are what the sales
 * screen offers as the customer's last quotation rate.
 */
export function SalesQuotationsPage(): React.JSX.Element {
  return <OrdersPage kind="sales" quotation />;
}

/** The orders wording, with a quotation's own words where it has them. */
function useOrderWords(
  quotation: boolean,
): (key: string, options?: Record<string, unknown>) => string {
  const { t, i18n } = useTranslation();

  return (key, options = {}) =>
    quotation && i18n.exists(`quotations.${key}`)
      ? t(`quotations.${key}`, options)
      : t(`orders.${key}`, options);
}

function OrdersPage({
  kind,
  quotation = false,
}: {
  readonly kind: OrderKind;
  readonly quotation?: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const words = useOrderWords(quotation);
  const may = useMay(orderRight(kind, quotation));
  const queryClient = useQueryClient();
  const pageSize = useSettings((state) => state.pageSize);

  const today = currentDay();
  const monthStart = `${today.slice(0, 7)}-01`;

  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [statusFilter, setStatusFilter] = useState<number | ''>('');
  const [outstandingOnly, setOutstandingOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [entering, setEntering] = useState(false);
  // A saved draft being corrected, in the window it was entered in.
  const [editing, setEditing] = useState<OrderDocument | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const listKey =
    kind === 'purchase'
      ? 'purchase-orders'
      : quotation
        ? 'sales-quotations'
        : 'sales-orders';

  const query = useQuery<PagedResult<OrderRow>, ApiError>({
    queryKey: [listKey, from, to, statusFilter, outstandingOnly, search, page, pageSize],
    queryFn: async () => {
      const filter = {
        from,
        to,
        status: statusFilter,
        search,
        outstandingOnly,
      };

      if (kind === 'purchase') {
        const result = await listPurchaseOrders(filter, page, pageSize);

        return {
          ...result,
          items: result.items.map((row) => ({
            id: row.purchaseOrderId,
            number: row.number,
            date: row.date,
            expectedOn: row.expectedOn,
            partyCode: row.supplierCode,
            partyName: row.supplierName,
            status: row.status,
            referenceNumber: row.referenceNumber,
            lineCount: row.lineCount,
            outstandingLines: row.outstandingLines,
            taxable: row.taxable,
            tax: row.tax,
            total: row.total,
          })),
        };
      }

      const result = await listSalesOrders(
        filter,
        page,
        pageSize,
        quotation ? SalesOrderKind.quotation : SalesOrderKind.order,
      );

      return {
        ...result,
        items: result.items.map((row) => ({
          id: row.salesOrderId,
          number: row.number,
          date: row.date,
          expectedOn: row.expectedOn,
          partyCode: row.customerCode,
          partyName: row.customerName,
          status: row.status,
          referenceNumber: row.referenceNumber,
          lineCount: row.lineCount,
          outstandingLines: row.outstandingLines,
          taxable: row.taxable,
          tax: row.tax,
          total: row.total,
        })),
      };
    },
  });

  const mutation = useMutation<string | null, ApiError, () => Promise<string | null>>({
    mutationFn: (action) => action(),
    onMutate: () => {
      setError(null);
      setNotice(null);
    },
    onSuccess: async (message) => {
      setNotice(message);
      window.setTimeout(() => setNotice(null), 6000);

      await queryClient.invalidateQueries({ queryKey: [listKey] });
      await queryClient.invalidateQueries({ queryKey: [`${kind}-orders-detail`] });
      // A conversion produces a draft document in the other module, so its list is
      // stale the moment this succeeds.
      await queryClient.invalidateQueries({
        queryKey: [kind === 'purchase' ? 'purchase-invoices' : 'sales-invoices'],
      });
    },
    onError: (failure) => setError(failure.detail || failure.code),
  });

  const run = (action: () => Promise<string | null>): void => mutation.mutate(action);

  const narrow =
    <T,>(set: (value: T) => void) =>
    (value: T): void => {
      set(value);
      setPage(1);
    };

  const taxOn = useTaxOn();
  const allColumns: readonly GridColumn<OrderRow>[] = [
    {
      key: 'number',
      header: words('number'),
      value: (row) => row.number,
      render: (row) => (
        <button
          type="button"
          onClick={() => {
            // What the last one was refused for says nothing about this one.
            setError(null);
            setViewing(row.id);
          }}
          className="cell-link"
        >
          {row.number}
        </button>
      ),
    },
    { key: 'date', header: words('date'), value: (row) => row.date },
    {
      key: 'expected',
      yields: 4,
      header: words('expectedOn'),
      value: (row) => row.expectedOn ?? '',
    },
    {
      key: 'party',
      header: kind === 'purchase' ? t('orders.supplier') : t('orders.customer'),
      value: (row) => row.partyName,
    },
    {
      key: 'reference',
      yields: 5,
      header: t('orders.reference'),
      value: (row) => row.referenceNumber ?? '',
      hiddenByDefault: true,
    },
    {
      key: 'lines',
      yields: 1,
      header: t('orders.lines'),
      value: (row) => row.lineCount,
      numeric: true,
    },
    {
      key: 'outstanding',
      yields: 6,
      header: t('orders.outstandingLines'),
      value: (row) => row.outstandingLines,
      numeric: true,
    },
    {
      key: 'taxable',
      yields: 2,
      header: t('orders.taxable'),
      value: (row) => row.taxable,
      numeric: true,
      render: (row) => moneyAlways(row.taxable),
    },
    {
      key: 'tax',
      yields: 3,
      header: t('orders.tax'),
      value: (row) => row.tax,
      numeric: true,
      render: (row) => moneyAlways(row.tax),
    },
    {
      key: 'total',
      header: t('orders.total'),
      value: (row) => row.total,
      numeric: true,
      render: (row) => moneyAlways(row.total),
    },
    {
      key: 'status',
      header: t('orders.status'),
      value: (row) => statusLabel(row.status, words),
      render: (row) => (
        <StatusBadge
          tone={statusTone(row.status)}
          label={statusLabel(row.status, words)}
          struck={row.status === OrderStatus.cancelled}
        />
      ),
    },
  ];
  const columns = taxOn
    ? allColumns
    : allColumns.filter((column) => column.key !== 'taxable' && column.key !== 'tax');

  const controls = (
    <div className="filter-grid">
      <DateField label={t('orders.from')} value={from} onChange={narrow(setFrom)} />
      <DateField label={t('orders.to')} value={to} onChange={narrow(setTo)} />

      <SelectField<number | ''>
        label={t('orders.status')}
        value={statusFilter}
        onChange={narrow<number | ''>(setStatusFilter)}
        options={[
          { value: '', label: t('orders.allStatuses') },
          { value: OrderStatus.draft, label: t('orders.draft') },
          { value: OrderStatus.confirmed, label: words('confirmed') },
          { value: OrderStatus.completed, label: t('orders.completed') },
          { value: OrderStatus.cancelled, label: words('cancelled') },
        ]}
      />

      <TextField
        label={t('orders.search')}
        type="search"
        value={search}
        onChange={(value) => narrow(setSearch)(value)}
        placeholder={t(kind === 'sales' ? 'sales.searchHint' : 'orders.searchHint')}
      />

      <CheckField
        label={t('orders.outstandingOnly')}
        checked={outstandingOnly}
        onChange={narrow(setOutstandingOnly)}
      />
    </div>
  );

  return (
    <>
      <ReportFrame
        title={
          kind === 'purchase'
            ? t('nav.purchaseOrders')
            : quotation
              ? t('nav.salesQuotations')
              : t('nav.salesOrders')
        }
        controls={controls}
        query={query}
      >
        {(result) => (
          <div className="space-y-3">
            {error && !viewing && (
              <p role="alert" className="alert-error">
                {error}
              </p>
            )}
            {notice && !viewing && <p className="alert-success">{notice}</p>}

            <DataGrid
              gridKey={listKey}
              rows={result.items}
              columns={columns}
              rowKey={(row) => row.id}
              emptyMessage={words('none')}
              actions={
                may('create') && (
                  <GridAction label={words('new')} onClick={() => setEntering(true)} />
                )
              }
              paging={{
                page: result.page,
                pageSize: result.pageSize,
                totalCount: result.totalCount,
                totalPages: result.totalPages,
                onPageChange: setPage,
              }}
            />
          </div>
        )}
      </ReportFrame>

      {(entering || editing) && (
        <OrderEntryDialog
          kind={kind}
          quotation={quotation}
          {...(editing ? { editing } : {})}
          onClose={() => {
            setEntering(false);
            setEditing(null);
          }}
          onSaved={(message) => {
            setEntering(false);
            setEditing(null);
            setNotice(message);
            void queryClient.invalidateQueries({ queryKey: [listKey] });
            void queryClient.invalidateQueries({ queryKey: [`${kind}-orders-detail`] });
          }}
          onError={setError}
        />
      )}

      {viewing && (
        <OrderDialog
          kind={kind}
          quotation={quotation}
          id={viewing}
          busy={mutation.isPending}
          outcome={<ActionOutcome error={error} notice={notice} />}
          onClose={() => {
            setViewing(null);
            setError(null);
          }}
          onEdit={(order) => {
            setViewing(null);
            setError(null);
            setNotice(null);
            setEditing(order);
          }}
          onConfirm={(id) =>
            run(async () => {
              const confirmed =
                kind === 'purchase'
                  ? await confirmPurchaseOrder(id)
                  : await confirmSalesOrder(id);

              return words('confirmedNotice', { number: confirmed.number });
            })
          }
          onConvert={(id) =>
            run(async () => {
              if (kind === 'purchase') {
                const created = await convertPurchaseOrder(id);

                return t('orders.convertedPurchase', { number: created.number });
              }

              const created = await convertSalesOrder(id);

              return t('orders.convertedSales', { number: created.number });
            })
          }
          onClose_={(id, reason) =>
            run(async () => {
              if (kind === 'purchase') {
                await closePurchaseOrder(id, reason);
              } else {
                await closeSalesOrder(id, reason);
              }

              setViewing(null);

              return words('closedNotice');
            })
          }
        />
      )}
    </>
  );
}

/** What the entry dialog holds while an order is being keyed in. */
interface OrderHeaderDraft {
  date: string;
  expectedOn: string;
  partyId: string;
  warehouseId: string;
  referenceNumber: string;
  narration: string;
}

/** Enters an order as a draft, or corrects one that is still a draft. */
function OrderEntryDialog({
  kind,
  quotation,
  editing,
  onClose,
  onSaved,
  onError,
}: {
  readonly kind: OrderKind;
  readonly quotation: boolean;
  /** The draft being corrected; absent for a new one. */
  readonly editing?: OrderDocument;
  readonly onClose: () => void;
  readonly onSaved: (message: string) => void;
  readonly onError: (message: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const partyOption = usePartyOption();
  const words = useOrderWords(quotation);
  const { taxRates, defaultTaxRate, preferredWarehouseId } = useSettings();
  const { places: bookPlaces } = useBookCurrency();
  const taxOn = useTaxOn();
  const godownsOn = useGodownsOn();
  const directSave = useDirectSave();

  // A firm that charges no tax enters every order without it.
  const [mode, setMode] = useState<number>(
    editing?.mode ?? (taxOn ? PurchaseTaxMode.tax : PurchaseTaxMode.nonTax),
  );
  // Marked non-tax, nothing on it is taxed. The lines keep their rates, for when it is
  // marked taxable again.
  const isTaxed = taxOn && mode !== PurchaseTaxMode.nonTax;
  const [draft, setDraft] = useState<OrderHeaderDraft>({
    date: editing?.date ?? currentDay(),
    expectedOn: editing?.expectedOn ?? '',
    partyId: editing?.partyId ?? '',
    warehouseId: editing?.warehouseId ?? '',
    referenceNumber: editing?.referenceNumber ?? '',
    narration: editing?.narration ?? '',
  });
  // The number the series will issue this order, read without reserving it.
  const { next: nextNumber } = useNextNumber(
    kind === 'purchase'
      ? DocumentType.purchaseOrder
      : quotation
        ? DocumentType.salesQuotation
        : DocumentType.salesOrder,
    draft.date,
  );
  const [lines, setLines] = useState<readonly DraftLine[]>(() =>
    editing ? editing.lines.map(lineFrom) : [emptyLine(defaultTaxRate)],
  );
  const [charges, setCharges] = useState<readonly DraftCharge[]>(() =>
    (editing?.charges ?? []).map((charge) => ({
      key: crypto.randomUUID(),
      ledgerId: charge.ledgerId,
      amount: String(charge.amount),
    })),
  );
  const [busy, setBusy] = useState(false);
  // Why the last save was refused, shown in the window the user is still in.
  const [failure, setFailure] = useState<string | null>(null);

  const suppliers = useQuery<readonly SupplierSummary[], ApiError>({
    queryKey: ['suppliers', 'picker'],
    queryFn: () => listSuppliers('', true),
    enabled: kind === 'purchase',
  });

  const customers = useQuery<readonly CustomerSummary[], ApiError>({
    queryKey: ['customers', 'picker'],
    queryFn: () => listCustomers('', true),
    enabled: kind === 'sales',
  });

  const warehouses = useQuery<readonly WarehouseSummary[], ApiError>({
    queryKey: ['warehouses', false],
    queryFn: () => listMaster<WarehouseSummary>('warehouses', false),
  });

  const products = useQuery<readonly ProductSummary[], ApiError>({
    queryKey: ['products', 'picker'],
    queryFn: () => listProducts('', '', false),
  });

  const ledgers = useQuery<readonly LedgerSummary[], ApiError>({
    queryKey: ['ledgers'],
    queryFn: () => listLedgers(true),
    staleTime: 5 * 60 * 1000,
  });

  const chargesAddable = useChargesAddable(
    kind === 'purchase' ? 'PurchaseOrder' : 'SalesOrder',
  );
  const chargesInBill = useChargesInBill();
  const chargeSetup = useChargeSetup(
    kind === 'purchase' ? 'purchaseOrder' : 'salesOrder',
  );
  // The ledgers' boxes, in the rates card or - where the firm keeps them there - in
  // the bill card among its figures.
  const chargePanel = (
    <ChargesPanel
      inline
      charges={charges}
      ledgers={ledgers.data ?? []}
      onChange={setCharges}
      setup={chargeSetup}
      nonTax={mode === PurchaseTaxMode.nonTax}
      allowAdd={chargesAddable}
    />
  );
  // Additional ledgers only where the firm uses them on this kind of order - or where the
  // quotation it was loaded from offered some.
  const chargesOn = useChargesShown(kind === 'purchase' ? 'PurchaseOrder' : 'SalesOrder');
  const chargesShown = useEver(
    chargesOn || charges.some((charge) => Number(charge.amount) > 0),
  );
  const activeCharges = chargesShown ? charges : [];
  // A saved order has the charges it was saved with, and none it was saved without.
  useDefaultCharges(
    kind === 'purchase' ? 'purchaseOrder' : 'salesOrder',
    editing ? [] : (ledgers.data ?? []),
    setCharges,
    chargeSetup,
  );

  const onHand = useOnHand(draft.warehouseId);

  const thumbnails = useProductThumbnails();
  const productOptions = useMemo(
    () =>
      (products.data ?? []).map((product) =>
        productOption(product, onHand(product.id), thumbnails),
      ),
    [products.data, onHand, thumbnails],
  );

  const partyOptions: readonly SelectOption[] = useMemo(() => {
    if (kind === 'purchase') {
      return (suppliers.data ?? []).map((supplier) => ({
        value: supplier.supplierId,
        ...partyOption(supplier),
        ...(supplier.contact.mobileNumber
          ? { detail: supplier.contact.mobileNumber }
          : {}),
      }));
    }

    return (customers.data ?? []).map((customer) => ({
      value: customer.customerId,
      ...partyOption(customer),
      ...(customer.contact.mobileNumber ? { detail: customer.contact.mobileNumber } : {}),
    }));
  }, [kind, suppliers.data, customers.data, partyOption]);

  // The same default the purchase screen applies, and for the same reason: an order
  // in a firm with one store goes to that store, and asking every time is asking a
  // question with one answer.
  useEffect(() => {
    if (draft.warehouseId !== '' || !warehouses.data) {
      return;
    }

    const chosen = startingGodown(warehouses.data, preferredWarehouseId, godownsOn);

    if (chosen) {
      setDraft((current) => ({ ...current, warehouseId: chosen.id }));
    }
  }, [warehouses.data, preferredWarehouseId, draft.warehouseId, godownsOn]);

  const lineColumns: readonly LineColumn[] = [
    { key: 'product', label: t('orders.product'), defaultOn: true, fixed: true },
    ...productDetailColumns(t),
    { key: 'quantity', label: t('orders.quantity'), defaultOn: true, fixed: true },
    { key: 'rate', label: t('orders.rate'), defaultOn: true, fixed: true },
    { key: 'discount', label: t('orders.discount'), defaultOn: true },
    ...(isTaxed
      ? [{ key: 'taxPercent', label: t('orders.taxPercent'), defaultOn: true }]
      : []),
    { key: 'net', label: t('orders.net'), defaultOn: true, fixed: true },
    { key: 'lineTotal', label: t('sales.lineTotal'), defaultOn: true },
  ];

  const columns = useLineColumns(`orders-${kind}`, lineColumns);

  const totals = useMemo(() => {
    let gross = 0;
    let discount = 0;
    let tax = 0;
    let taxed = 0;

    for (const line of lines) {
      const { taxable: net, tax: onLine } = amountsOf(line, isTaxed, bookPlaces);

      if (net > 0) {
        taxed += net;
        // Gross and discount are carried separately rather than recovered from the
        // net, because a bill has to show what the goods were priced at as well as
        // what is being charged for them — and on a line whose discount exceeds its
        // value, which is skipped below, subtracting back would invent a figure.
        gross += Number(line.quantity) * Number(line.rate);
        discount += Number(line.discount || 0);
        tax += onLine;
      }
    }

    return {
      gross: Number.isFinite(gross) ? gross : 0,
      discount: Number.isFinite(discount) ? discount : 0,
      tax,
      // The lines as taxed, each rounded as the server rounds it: what the bill saves.
      taxable: taxed,
    };
  }, [lines, isTaxed, bookPlaces]);

  const { errors, submit } = useValidation<OrderHeaderDraft>((values) =>
    collect({
      date: required(values.date, t('orders.dateRequired')),
      partyId: required(
        values.partyId,
        kind === 'purchase' ? t('orders.supplierRequired') : t('orders.customerRequired'),
      ),
      warehouseId: required(values.warehouseId, t('orders.warehouseRequired')),
      expectedOn:
        values.expectedOn !== '' && values.expectedOn < values.date
          ? t('orders.expectedBeforeDate')
          : null,
      lines: lines.some((line) => line.productId) ? null : t('orders.linesRequired'),
    }),
  );

  const lineErrors = useMemo(
    () =>
      lines.map((line) =>
        collect({
          quantity: line.productId
            ? numeric(line.quantity, t('orders.quantityInvalid'), { min: 0.000001 })
            : null,
          rate: line.productId
            ? numeric(line.rate, t('orders.rateInvalid'), { min: 0 })
            : null,
          taxPercentage: numeric(line.taxPercentage, t('orders.taxInvalid'), {
            min: 0,
            max: 100,
          }),
        }),
      ),
    [lines, t],
  );

  const save = async (): Promise<void> => {
    setFailure(null);
    if (!submit(draft) || lineErrors.some((line) => Object.keys(line).length > 0)) {
      return;
    }

    const unfilled = lineWithoutQuantity(lines);

    if (unfilled >= 0) {
      setFailure(
        t('stock.quantityMissing', {
          product: codeOf(products.data, lines[unfilled]?.productId),
        }),
      );
      lineAttention.attend(unfilled, { focus: 'quantity' });
      return;
    }

    setBusy(true);

    try {
      const payload: readonly OrderLineInput[] = lines
        .filter((line) => line.productId)
        .map((line) => ({
          productId: line.productId,
          quantity: Number(line.quantity),
          rate: Number(line.rate || 0),
          taxPercentage: isTaxed ? Number(line.taxPercentage || 0) : 0,
          discount: Number(line.discount || 0),
          ...(line.unitId ? { unitId: line.unitId } : {}),
        }));

      const chargeInput = activeCharges
        .filter((charge) => charge.ledgerId && Number(charge.amount) > 0)
        .map((charge) => ({
          ledgerId: charge.ledgerId,
          amount: Math.abs(Number(charge.amount)),
        }));

      const common = {
        date: draft.date,
        warehouseId: draft.warehouseId,
        lines: payload,
        charges: chargeInput,
        mode,
        expectedOn: draft.expectedOn || null,
        referenceNumber: draft.referenceNumber.trim() || null,
        narration: draft.narration.trim() || null,
      };

      const placed = { ...common, supplierLedgerId: draft.partyId };
      const taken = {
        ...common,
        customerLedgerId: draft.partyId,
        kind: quotation ? SalesOrderKind.quotation : SalesOrderKind.order,
      };
      const header =
        kind === 'purchase'
          ? await (editing
              ? updatePurchaseOrder(editing.id, placed)
              : createPurchaseOrder(placed))
          : await (editing
              ? updateSalesOrder(editing.id, taken)
              : createSalesOrder(taken));

      if (!directSave) {
        onSaved(words('savedNotice', { number: header.number }));
        return;
      }

      // Saved final: under direct save the order is confirmed in the same step. It is
      // already saved by now, so a refusal here leaves a draft to confirm by hand
      // rather than an open dialog that would save it a second time.
      try {
        if ('purchaseOrderId' in header) {
          await confirmPurchaseOrder(header.purchaseOrderId);
        } else {
          await confirmSalesOrder(header.salesOrderId);
        }

        onSaved(words('confirmedNotice', { number: header.number }));
      } catch (refusal) {
        const api = refusal as ApiError;
        onSaved(words('savedNotice', { number: header.number }));
        onError(api.detail || api.code);
      }
    } catch (failure) {
      const api = failure as ApiError;
      setFailure(api.detail || api.code);
    } finally {
      setBusy(false);
    }
  };

  const set = <TField extends keyof OrderHeaderDraft>(
    field: TField,
    value: OrderHeaderDraft[TField],
  ): void => setDraft((current) => ({ ...current, [field]: value }));

  // A line just added, or just scanned onto, is scrolled to and picked out; Add item
  // leaves the cursor in the new line's product.
  const lineAttention = useLineAttention();

  /** What choosing a product does to a line. */
  const productPatch = (value: string): Partial<DraftLine> => {
    const product = (products.data ?? []).find((candidate) => candidate.id === value);

    return {
      productId: value,
      unitId: undefined,
      // An order starts at the rate the master holds: cost for a purchase, retail for a
      // sale. Typed over freely — it is a starting point, not a price list.
      rate: String((kind === 'purchase' ? product?.cost : product?.retailRate) ?? ''),
      // The product's own rate from the tax rate master, where it has one.
      ...(product?.taxPercentage != null
        ? { taxPercentage: String(product.taxPercentage) }
        : {}),
    };
  };

  // One item, one line; one empty line at a time.
  const guards = useLineGuards<DraftLine>({
    lines,
    setLines,
    blank: () => emptyLine(defaultTaxRate),
    attend: lineAttention.attend,
    choose: (index, productId) => guards.change(index, productPatch(productId)),
    productOptions,
  });
  const change = (index: number, patch: Partial<DraftLine>): void =>
    guards.change(index, keepingItsShare(lines[index], patch, bookPlaces));

  /** A new, empty line at the foot, with the cursor in its product. */
  const addLine = (): void => {
    setLines((previous) => [...previous, emptyLine(defaultTaxRate)]);
    lineAttention.attend('last', { focus: true });
  };

  const documentTitle = editing
    ? t('purchase.editDocument', { number: editing.number })
    : kind === 'purchase'
      ? t('orders.newPurchase')
      : words('newSales');
  const chargesAmount = chargeTotal(activeCharges, ledgers.data ?? [], chargeSetup);
  const orderTotal = totals.taxable + totals.tax + chargesAmount;
  const itemCount = lines.filter((line) => line.productId !== '').length;
  // What the lines add up to, column by column, for the row of totals under them.
  const lineSums = lines.reduce(
    (sums, line) => {
      if (line.productId === '') return sums;
      const add = (value: string | undefined): number =>
        Number.isFinite(Number(value || 0)) ? Number(value || 0) : 0;
      return {
        quantity: sums.quantity + add(line.quantity),
        rate: sums.rate + add(line.rate),
      };
    },
    { quantity: 0, rate: 0 },
  );

  const referenceSources: readonly ReferenceSource[] = useMemo(() => {
    if (kind === 'sales' && !quotation) {
      return [
        {
          key: 'quotation',
          label: t('references.quotation'),
          right: 'sales:quotation',
          list: (search) =>
            openSalesOrders(SalesOrderKind.quotation, t('orders.draft'), search),
        },
      ];
    }
    return [];
  }, [kind, quotation, t]);

  const loadReference = async (sourceKey: string, id: string): Promise<void> => {
    if (sourceKey === 'quotation') {
      const offered = await getSalesOrder(id);
      const { number } = offered.header;
      const left = leftToBill(offered.lines, bookPlaces);

      if (left.length === 0) throw new Error(t('references.nothingLeft', { number }));

      setDraft((current) => ({
        ...current,
        partyId: offered.customerLedgerId,
        warehouseId: offered.warehouseId,
        referenceNumber: number,
      }));
      setMode(taxOn ? offered.mode : PurchaseTaxMode.nonTax);
      setCharges(
        offered.charges.map((charge) => ({
          key: crypto.randomUUID(),
          ledgerId: charge.ledgerId,
          amount: String(charge.amount),
        })),
      );
      setLines(
        left.map((line) => ({
          key: crypto.randomUUID(),
          productId: line.productId,
          quantity: String(line.quantity),
          rate: String(line.rate),
          ...discountOf(line),
          taxPercentage: String(taxOn ? line.taxPercentage : 0),
        })),
      );
    }
  };

  return (
    <InvoiceWindow
      title={documentTitle}
      onClose={onClose}
      dirty={!editing && (itemCount > 0 || draft.narration.trim() !== '')}
    >
      <InvoiceHeader
        icon={<IconDocument className="size-5" />}
        title={documentTitle}
        subtitle={
          editing
            ? t('invoice.editing', { number: editing.number })
            : kind === 'purchase'
              ? t('invoice.newPurchaseOrder')
              : quotation
                ? t('invoice.newQuotation')
                : t('invoice.newSalesOrder')
        }
      />

      <InvoiceBody>
        {failure && (
          <p role="alert" className="alert-error">
            {failure}
          </p>
        )}

        <InvoiceCard>
          {/* Two lines on a wide screen: who, when, the numbers, and the scan. */}
          <InvoiceFields>
            <div
              className="invoice-party"
              data-party-field
              {...shortcutProps('customer')}
            >
              <Field
                label={kind === 'purchase' ? t('orders.supplier') : t('orders.customer')}
                required
                error={errors['partyId']}
              >
                <QuickAdd
                  kind={kind === 'purchase' ? 'supplier' : 'customer'}
                  onCreated={(id) => set('partyId', id)}
                >
                  <SearchSelect
                    value={draft.partyId}
                    onChange={(value) => set('partyId', value)}
                    options={partyOptions}
                    invalid={errors['partyId'] !== undefined}
                    label={
                      kind === 'purchase' ? t('orders.supplier') : t('orders.customer')
                    }
                    placeholder={`${t('common.choose')} (F2)`}
                  />
                </QuickAdd>
              </Field>
            </div>

            <DateField
              label={words('date')}
              required
              value={draft.date}
              onChange={(value) => set('date', value)}
              error={errors['date']}
            />

            <DateField
              label={words('expectedOn')}
              value={draft.expectedOn}
              onChange={(value) => set('expectedOn', value)}
              error={errors['expectedOn']}
            />

            <Field label={words('number')}>
              <input
                value={editing?.number ?? nextNumber ?? t('orders.numberOnSave')}
                disabled
                className="field-input"
              />
            </Field>

            <TextField
              label={t('orders.reference')}
              value={draft.referenceNumber}
              onChange={(value) => set('referenceNumber', value)}
            />

            {godownsOn && (
              <Field
                label={t('orders.warehouse')}
                required
                error={errors['warehouseId']}
                className="invoice-pick"
              >
                <QuickAdd kind="warehouse" onCreated={(id) => set('warehouseId', id)}>
                  <SearchSelect
                    value={draft.warehouseId}
                    onChange={(value) => set('warehouseId', value)}
                    options={(warehouses.data ?? []).map((warehouse) => ({
                      value: warehouse.id,
                      label: warehouse.name,
                      detail: warehouse.code,
                      ...(warehouse.isDefault
                        ? { meta: t('settings.masterDefault') }
                        : {}),
                    }))}
                    invalid={errors['warehouseId'] !== undefined}
                    label={t('orders.warehouse')}
                    placeholder={t('common.choose')}
                  />
                </QuickAdd>
              </Field>
            )}

            <div className="invoice-scan" {...shortcutProps('scan')}>
              <BarcodeScan
                products={products.data ?? []}
                onScan={(product) => {
                  // At the rate the master holds, as choosing it in the picker does.
                  const next = addScanned(lines, product, () => ({
                    ...emptyLine(defaultTaxRate),
                    productId: product.id,
                    rate: String(
                      (kind === 'purchase' ? product.cost : product.retailRate) ?? '',
                    ),
                    ...(product.taxPercentage != null
                      ? { taxPercentage: String(product.taxPercentage) }
                      : {}),
                  }));
                  setLines(next.lines);
                  lineAttention.attend(
                    next.lines.findIndex((line) => line.productId === product.id),
                  );
                  return next.quantity;
                }}
              />
            </div>
          </InvoiceFields>
        </InvoiceCard>

        <InvoiceCard
          fill
          icon={<IconBox className="size-5" />}
          title={t('invoice.items')}
          meta={t('invoice.itemCount', { count: itemCount })}
          actions={
            <>
              <AddLineButton onClick={() => guards.add(addLine)} />
              {guards.dialogs}
              {columns.picker}
            </>
          }
        >
          {errors['lines'] && (
            <p className="field-message-error mb-2">{errors['lines']}</p>
          )}

          <InvoiceLines>
            <table className="line-table sm:min-w-[40rem] lg:min-w-[42rem]">
              <thead className="sticky top-0 z-10 bg-surface-2 text-[13px] text-ink-muted">
                <tr>
                  <LineNumberHeader />
                  <th className="px-3 py-2.5 text-start font-medium">
                    {t('orders.product')}
                  </th>
                  <ProductDetailHeaders shows={columns.shows} labels={t} />
                  <th className="px-2 py-2.5 text-end font-medium">
                    {t('orders.quantity')}
                  </th>
                  <th className="px-2 py-2.5 text-end font-medium">{t('orders.rate')}</th>
                  {columns.shows('discount') && (
                    <th className="px-2 py-2.5 text-end font-medium">
                      {t('orders.discount')}
                    </th>
                  )}
                  {columns.shows('taxPercent') && (
                    <th className="px-2 py-2.5 text-end font-medium">
                      {t('orders.taxPercent')}
                    </th>
                  )}
                  <th className="px-2 py-2.5 text-end font-medium">{t('orders.net')}</th>
                  {columns.shows('lineTotal') && (
                    <th className="px-2 py-2.5 text-end font-medium">
                      {t('sales.lineTotal')}
                    </th>
                  )}
                  <th className="line-action-column rounded-e-lg" />
                </tr>
              </thead>

              <tbody ref={lineAttention.bodyRef}>
                {lines.map((line, index) => {
                  const errorsForLine = lineErrors[index] ?? {};

                  return (
                    <tr key={line.key} data-line-row className="border-t border-line">
                      <LineNumberCell number={index + 1} />
                      <td
                        data-label={t('orders.product')}
                        className="line-product px-2 py-1"
                      >
                        <SearchSelect
                          value={line.productId}
                          onChange={(value) => change(index, productPatch(value))}
                          options={productOptions}
                          size="sm"
                          label={t('orders.product')}
                          placeholder={t('stock.choose')}
                        />
                      </td>

                      <ProductDetailCells
                        product={(products.data ?? []).find(
                          (candidate) => candidate.id === line.productId,
                        )}
                        shows={columns.shows}
                        labels={t}
                      />

                      <NumberCell
                        quantity
                        concealed={!line.productId}
                        value={line.quantity}
                        label={t('orders.quantity')}
                        error={errorsForLine['quantity']}
                        onChange={(value) => change(index, { quantity: value })}
                      />
                      <NumberCell
                        holds="price"
                        concealed={!line.productId}
                        value={line.rate}
                        label={t('orders.rate')}
                        error={errorsForLine['rate']}
                        onChange={(value) => change(index, { rate: value })}
                      />

                      {columns.shows('discount') && (
                        <NumberCell
                          concealed={!line.productId}
                          value={line.discount}
                          label={t('orders.discount')}
                          onChange={(value) => change(index, { discount: value })}
                        />
                      )}

                      {columns.shows('taxPercent') && (
                        <td
                          data-label={t('orders.taxPercent')}
                          className="px-2 py-1 text-end"
                        >
                          <input
                            type="number"
                            list="erp-order-tax-rates"
                            step="0.01"
                            min="0"
                            max="100"
                            inputMode="decimal"
                            aria-label={t('orders.taxPercent')}
                            value={line.taxPercentage}
                            onChange={(event) =>
                              change(index, { taxPercentage: event.target.value })
                            }
                            className={clsx(
                              'field-input-sm line-count ms-auto text-end tabular-nums',
                              errorsForLine['taxPercentage'] && 'field-invalid',
                            )}
                          />
                          <datalist id="erp-order-tax-rates">
                            {taxRates.map((rate) => (
                              <option key={rate} value={rate} />
                            ))}
                          </datalist>
                        </td>
                      )}

                      <td
                        data-label={t('orders.net')}
                        className="px-2 py-1 text-end tabular-nums"
                      >
                        {moneyAlways(amountsOf(line, isTaxed, bookPlaces).taxable)}
                      </td>

                      {columns.shows('lineTotal') && (
                        <td
                          data-label={t('sales.lineTotal')}
                          className="px-2 py-1 text-end font-semibold tabular-nums"
                        >
                          {moneyAlways(amountsOf(line, isTaxed, bookPlaces).total)}
                        </td>
                      )}

                      <td className="px-2 py-1 text-end">
                        {lines.length > 1 && (
                          <RemoveLineButton
                            onClick={() =>
                              setLines((previous) =>
                                previous.filter((_, at) => at !== index),
                              )
                            }
                            label={t('purchase.removeLine')}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <LinesTotalRow
                label={t('invoice.linesTotal')}
                span={2 + shownProductDetails(columns.shows)}
                cells={[
                  {
                    key: 'quantity',
                    label: t('orders.quantity'),
                    value: quantityText(lineSums.quantity),
                  },
                  {
                    key: 'rate',
                    label: t('orders.rate'),
                    value: moneyAlways(lineSums.rate),
                  },
                  ...(columns.shows('discount')
                    ? [
                        {
                          key: 'discount',
                          label: t('orders.discount'),
                          value: moneyAlways(totals.discount),
                        },
                      ]
                    : []),
                  ...(columns.shows('taxPercent') ? [{ key: 'taxPercent' }] : []),
                  {
                    key: 'net',
                    label: t('orders.net'),
                    value: moneyAlways(totals.taxable),
                  },
                  ...(columns.shows('lineTotal')
                    ? [
                        {
                          key: 'lineTotal',
                          label: t('sales.lineTotal'),
                          value: moneyAlways(totals.taxable + totals.tax),
                        },
                      ]
                    : []),
                  { key: 'actions' },
                ]}
              />
            </table>

            {itemCount === 0 && <LinesEmptyHint />}
          </InvoiceLines>
        </InvoiceCard>

        {/* Along the foot: who the document is with; everything that changes what
            it comes to - the tax treatment and the additional ledgers - in one
            card; and the bill set out line by line. */}
        <InvoiceFooter>
          <PartyCard
            icon={
              kind === 'purchase' ? (
                <IconTruck className="size-[18px]" />
              ) : (
                <IconUser className="size-[18px]" />
              )
            }
            title={
              kind === 'purchase'
                ? t('invoice.supplierDetails')
                : t('invoice.customerDetails')
            }
            party={
              kind === 'purchase'
                ? suppliers.data?.find(
                    (supplier) => supplier.supplierId === draft.partyId,
                  )
                : customers.data?.find(
                    (customer) => customer.customerId === draft.partyId,
                  )
            }
            empty={
              kind === 'purchase' ? t('invoice.noSupplier') : t('invoice.noCustomer')
            }
            choose={
              kind === 'purchase'
                ? t('invoice.chooseSupplier')
                : t('invoice.chooseCustomer')
            }
            money={moneyAlways}
          >
            <NarrationInput
              compact
              value={draft.narration}
              onChange={(value) => set('narration', value)}
              label={t('invoice.narration')}
            />
          </PartyCard>

          {(taxOn || (chargesShown && !chargesInBill)) && (
            <FooterSection
              icon={<IconPercent className="size-[18px]" />}
              title={t('invoice.ratesAndCharges')}
            >
              {taxOn && (
                <div className={chargesShown && !chargesInBill ? 'mb-3' : undefined}>
                  <SelectField
                    size="sm"
                    label={t('purchase.taxMode')}
                    value={mode}
                    onChange={setMode}
                    options={[
                      { value: PurchaseTaxMode.tax, label: t('purchase.modeTax') },
                      { value: PurchaseTaxMode.nonTax, label: t('purchase.modeNonTax') },
                      { value: PurchaseTaxMode.cst, label: t('purchase.modeCst') },
                    ]}
                  />
                </div>
              )}
              {chargesShown && !chargesInBill && chargePanel}
            </FooterSection>
          )}

          <BillCard
            {...(chargesShown && chargesInBill ? { charges: chargePanel } : {})}
            label={quotation ? t('invoice.quotationTotal') : t('invoice.orderTotal')}
            total={orderTotal}
            money={moneyAlways}
            breakdown={{
              items: itemCount,
              quantity: lineSums.quantity,
              gross: totals.gross,
              discount: totals.discount,
              taxable: totals.taxable,
              tax: totals.tax,
              showTax: taxOn,
              charges: chargeAmounts(
                chargeSetup,
                mode === PurchaseTaxMode.nonTax,
                activeCharges,
                ledgers.data ?? [],
              ),
            }}
          />
        </InvoiceFooter>
      </InvoiceBody>

      <InvoiceActions
        start={
          !editing &&
          referenceSources.length > 0 && (
            <LoadFromButton sources={referenceSources} onLoad={loadReference} />
          )
        }
        hints={
          <ShortcutHints
            buying={kind === 'purchase'}
            actions={[
              'customer',
              'scan',
              'add-line',
              ...(chargesShown ? (['charges'] as const) : []),
            ]}
          />
        }
        total={{
          label: quotation ? t('invoice.quotationTotal') : t('invoice.orderTotal'),
          amount: moneyAlways(orderTotal),
        }}
        primary={{
          label: busy
            ? t('common.saving')
            : directSave
              ? t('common.save')
              : t('orders.saveDraft'),
          onClick: () => void save(),
          shortcut: 'save',
          disabled: busy,
        }}
      />
    </InvoiceWindow>
  );
}

/** Reads an order back, and offers what may still be done to it. */
function OrderDialog({
  kind,
  quotation,
  id,
  busy,
  outcome,
  onClose,
  onEdit,
  onConfirm,
  onConvert,
  onClose_,
}: {
  readonly kind: OrderKind;
  readonly quotation: boolean;
  readonly id: string;
  readonly busy: boolean;
  /** What came of the last button pressed here. */
  readonly outcome: React.ReactNode;
  readonly onClose: () => void;
  /** Opens a draft in the window it was entered in. */
  readonly onEdit: (order: OrderDocument) => void;
  readonly onConfirm: (id: string) => void;
  readonly onConvert: (id: string) => void;
  /** Closes the order short, or cancels it. Named apart from the dialog's own close. */
  readonly onClose_: (id: string, reason: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const words = useOrderWords(quotation);
  const [reason, setReason] = useState('');
  const may = useMay(orderRight(kind, quotation));
  const mayConvert = useSession((state) => state.can)(`${kind}:invoice:create`);

  const query = useQuery<OrderDocument, ApiError>({
    queryKey: [`${kind}-orders-detail`, id],
    queryFn: async () => {
      if (kind === 'purchase') {
        const found = await getPurchaseOrder(id);

        return {
          id,
          number: found.header.number,
          status: found.header.status,
          date: found.date,
          expectedOn: found.expectedOn,
          referenceNumber: found.referenceNumber,
          narration: found.narration,
          closureReason: found.closureReason,
          currency: found.currency,
          taxable: found.header.taxable,
          tax: found.header.tax,
          chargeTotal: found.header.chargeTotal,
          total: found.header.total,
          lines: found.lines,
          charges: found.charges,
          partyId: found.supplierLedgerId,
          warehouseId: found.warehouseId,
          mode: found.mode,
        };
      }

      const found = await getSalesOrder(id);

      return {
        id,
        number: found.header.number,
        status: found.header.status,
        date: found.date,
        expectedOn: found.expectedOn,
        referenceNumber: found.referenceNumber,
        narration: found.narration,
        closureReason: found.closureReason,
        currency: found.currency,
        taxable: found.header.taxable,
        tax: found.header.tax,
        chargeTotal: found.header.chargeTotal,
        total: found.header.total,
        lines: found.lines,
        charges: found.charges,
        partyId: found.customerLedgerId,
        warehouseId: found.warehouseId,
        mode: found.mode,
        sales: found,
      };
    },
  });

  const order = query.data;
  const [printing, setPrinting] = useState(false);

  // What the order names by id - its party and products - looked up from the lists
  // the entry window reads; the godowns only once somebody asks to print.
  const partyOption = usePartyOption();
  const customers = useQuery<readonly CustomerSummary[], ApiError>({
    queryKey: ['customers', 'picker'],
    queryFn: () => listCustomers('', true),
    enabled: kind === 'sales',
  });
  const suppliers = useQuery<readonly SupplierSummary[], ApiError>({
    queryKey: ['suppliers', 'picker'],
    queryFn: () => listSuppliers('', true),
    enabled: kind === 'purchase',
  });
  const products = useQuery<readonly ProductSummary[], ApiError>({
    queryKey: ['products', 'picker'],
    queryFn: () => listProducts('', '', false),
  });
  const party =
    kind === 'sales'
      ? customers.data?.find((candidate) => candidate.customerId === order?.partyId)
      : suppliers.data?.find((candidate) => candidate.supplierId === order?.partyId);
  const partyPending = kind === 'sales' ? customers.isPending : suppliers.isPending;
  const productOf = (productId: string): ProductSummary | undefined =>
    products.data?.find((product) => product.id === productId);
  const warehouses = useQuery<readonly WarehouseSummary[], ApiError>({
    queryKey: ['warehouses', false],
    queryFn: () => listMaster<WarehouseSummary>('warehouses', false),
    enabled: printing,
  });

  if (printing && order?.sales) {
    return (
      <Modal title={order.number} size="full" onClose={() => setPrinting(false)}>
        {customers.isPending || products.isPending || warehouses.isPending ? (
          <span className="skeleton block h-24 w-full rounded-lg" />
        ) : (
          <PrintCenter
            document={printableOrder(
              order.sales,
              quotation,
              {
                customers: customers.data ?? [],
                products: products.data ?? [],
                warehouses: warehouses.data ?? [],
              },
              {
                taxable: t('printing.taxable'),
                tax: t('printing.taxTotal'),
                charges: t('printing.charges'),
                roundOff: t('printing.roundOff'),
              },
            )}
            onDone={() => setPrinting(false)}
          />
        )}
      </Modal>
    );
  }

  return (
    <Modal title={order?.number ?? words('document')} onClose={onClose}>
      {query.isLoading && (
        <div className="space-y-3" aria-busy="true">
          <span className="skeleton block h-4 w-40 rounded" />
          <span className="skeleton block h-24 w-full rounded-lg" />
        </div>
      )}

      <LoadFailed query={query} />

      {order && (
        <>
          <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
            <Detail label={words('number')} value={order.number} />
            <Detail label={words('date')} value={order.date} />
            <Detail
              label={t(kind === 'sales' ? 'orders.customer' : 'orders.supplier')}
              value={party ? partyOption(party).label : partyPending ? '…' : '—'}
            />
            <Detail label={words('expectedOn')} value={order.expectedOn ?? '—'} />
            <div>
              <span className="text-xs text-ink-muted">{t('orders.status')}</span>
              <div className="mt-0.5">
                <StatusBadge
                  tone={statusTone(order.status)}
                  label={statusLabel(order.status, words)}
                  struck={order.status === OrderStatus.cancelled}
                />
              </div>
            </div>
            <Detail label={t('orders.reference')} value={order.referenceNumber ?? '—'} />
            <Detail label={t('orders.currency')} value={order.currency} />
          </div>

          {order.closureReason && (
            <p className="alert-warn text-xs">
              {words('closedFor', { reason: order.closureReason })}
            </p>
          )}

          <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <table className="line-table sm:min-w-[34rem]">
              <thead className="text-xs text-ink-muted">
                <tr>
                  <th className="px-2 py-1 text-start">#</th>
                  <th className="px-2 py-1 text-start">{t('orders.product')}</th>
                  <th className="px-2 py-1 text-end">{t('orders.ordered')}</th>
                  <th className="px-2 py-1 text-end">{t('orders.invoiced')}</th>
                  <th className="px-2 py-1 text-end">{t('orders.outstanding')}</th>
                  <th className="px-2 py-1 text-end">{t('orders.rate')}</th>
                  <th className="px-2 py-1 text-end">{t('orders.taxable')}</th>
                </tr>
              </thead>
              <tbody>
                {order.lines.map((line) => {
                  const product = productOf(line.productId);
                  return (
                    <tr key={line.lineNumber} className="border-t border-line">
                      <td data-label="#" className="px-2 py-1">
                        {line.lineNumber}
                      </td>
                      <td data-label={t('orders.product')} className="px-2 py-1">
                        <span className="font-medium text-ink">
                          {product
                            ? `${product.code} — ${product.description}`
                            : products.isPending
                              ? '…'
                              : '—'}
                        </span>
                      </td>
                      <td
                        data-label={t('orders.ordered')}
                        className="px-2 py-1 text-end tabular-nums"
                      >
                        {quantityText(line.quantity)}
                      </td>
                      <td
                        data-label={t('orders.invoiced')}
                        className="px-2 py-1 text-end tabular-nums"
                      >
                        {quantityText(line.invoicedQuantity)}
                      </td>
                      <td
                        data-label={t('orders.outstanding')}
                        className={clsx(
                          'px-2 py-1 text-end tabular-nums',
                          line.outstandingQuantity > 0 && 'font-semibold text-ink',
                        )}
                      >
                        {quantityText(line.outstandingQuantity)}
                        {(line.notedQuantity ?? 0) > 0 && (
                          <span className="block text-xs font-normal text-ink-muted">
                            {t('orders.onNotes', { quantity: line.notedQuantity })}
                          </span>
                        )}
                      </td>
                      <td
                        data-label={t('orders.rate')}
                        className="px-2 py-1 text-end tabular-nums"
                      >
                        {moneyAlways(line.rate)}
                      </td>
                      <td
                        data-label={t('orders.taxable')}
                        className="px-2 py-1 text-end tabular-nums"
                      >
                        {moneyAlways(line.taxable)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/*
            The same ladder the order was entered against. Gross and discount are
            added up from the lines because the header carries neither — it keeps the
            taxable value, which is what is left after the discount.
          */}
          <div className="flex flex-wrap items-end justify-end gap-6">
            <DocumentTotals
              gross={order.lines.reduce(
                (running, line) => running + line.quantity * line.rate,
                0,
              )}
              discount={order.lines.reduce((running, line) => running + line.discount, 0)}
              tax={order.tax}
              heads={taxHeads(order.lines)}
              charges={order.chargeTotal}
              currency={order.currency}
            />
          </div>

          {/*
            What an order can do next, and only what it can do next. A draft is
            confirmed; a confirmed order is converted into the document that moves
            the goods; either can be closed with a reason. A completed or cancelled
            one is finished, and offering a button that the server would refuse is
            how a screen teaches people to distrust it.
          */}
        </>
      )}

      {/* Everything that can be done with the order, along the foot. */}
      <div className="form-actions items-end">
        {outcome}
        {order?.sales && may('print') && (
          <ModalButton shortcut="print" onClick={() => setPrinting(true)}>
            <IconPrinter className="size-4" />
            {t('printing.print')}
          </ModalButton>
        )}
        <div className="ms-auto flex flex-wrap items-end justify-end gap-2">
          {order &&
            may('delete') &&
            (order.status === OrderStatus.draft ||
              order.status === OrderStatus.confirmed) && (
              <>
                <TextField
                  label={t('orders.closeReason')}
                  className="max-sm:min-w-0 max-sm:flex-1"
                  size="sm"
                  value={reason}
                  onChange={setReason}
                />
                <ModalButton
                  disabled={busy || reason.trim() === ''}
                  onClick={() => onClose_(id, reason.trim())}
                >
                  {words('close')}
                </ModalButton>
              </>
            )}
          <ModalButton onClick={onClose}>{t('common.close')}</ModalButton>
          {order?.status === OrderStatus.draft && may('edit') && (
            <ModalButton disabled={busy} onClick={() => onEdit(order)}>
              {t('purchase.edit')}
            </ModalButton>
          )}
          {order?.status === OrderStatus.draft && may('create') && (
            <ModalButton primary disabled={busy} onClick={() => onConfirm(id)}>
              {words('confirm')}
            </ModalButton>
          )}
          {order?.status === OrderStatus.confirmed && mayConvert && (
            <ModalButton primary disabled={busy} onClick={() => onConvert(id)}>
              {kind === 'purchase'
                ? t('orders.convertPurchase')
                : t('orders.convertSales')}
            </ModalButton>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** A status in the page's own words: an order's, or a quotation's. */
function statusLabel(status: number, words: (key: string) => string): string {
  if (status === OrderStatus.confirmed) return words('confirmed');
  if (status === OrderStatus.completed) return words('completed');
  if (status === OrderStatus.cancelled) return words('cancelled');

  return words('draft');
}

function statusTone(status: number): StatusTone {
  if (status === OrderStatus.confirmed) return 'info';
  if (status === OrderStatus.completed) return 'success';
  if (status === OrderStatus.cancelled) return 'danger';

  return 'warn';
}

function Detail({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}): React.JSX.Element {
  return (
    <div>
      <span className="text-xs text-ink-muted">{label}</span>
      <div className="tabular-nums text-ink">{value}</div>
    </div>
  );
}
