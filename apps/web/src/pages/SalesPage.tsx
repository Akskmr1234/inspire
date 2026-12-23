import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { usePartyOption } from '@/lib/partyLabel';
import { Link, useSearchParams } from 'react-router-dom';
import { TerritoryKind, useTerritories } from '@/lib/places';
import { CreditLimitPolicy, getPolicies, type FirmPolicies } from '@/lib/policies';
import { isHeldForApproval } from '@/lib/approvals';
import clsx from 'clsx';
import { DataGrid, GridAction, type GridColumn } from '@/components/DataGrid';
import { BatchPick, BatchShort } from '@/components/BatchPick';
import { ActionOutcome, Modal, ModalButton } from '@/components/Modal';
import { LoadFailed } from '@/components/LoadFailed';
import { ReportFrame } from '@/components/ReportFrame';
import { DateField, Field as FormField, SelectField, TextField } from '@/components/Form';
import { DocumentSelect } from '@/components/DocumentSelect';
import { SearchSelect } from '@/components/SearchSelect';
import { QuickAdd } from '@/components/QuickAdd';
import { AdditionalLedgerList } from '@/components/AdditionalLedgerList';
import { StatusBadge, type StatusTone } from '@/components/StatusBadge';
import {
  IconBox,
  IconClock,
  IconCreditCard,
  IconDocument,
  IconGrid,
  IconPause,
  IconPercent,
  IconPrinter,
  IconTrash,
  IconUser,
} from '@/components/icons';
import {
  AddLineButton,
  BillCard,
  CompactField,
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
  PostedEditBar,
  RemoveLineButton,
  useLineAttention,
  ValueField,
  type InvoiceAction,
} from '@/components/invoice/InvoiceLayout';
import { useLineGuards } from '@/components/invoice/LineGuards';
import { MovedUnits } from '@/components/invoice/MovedUnits';
import { ScanField } from '@/components/BarcodeScan';
import { PrintCenter } from '@/components/print/PrintCenter';
import { printableSale } from '@/lib/printing';
import {
  DocumentTotals,
  ProductDetailCells,
  ProductDetailHeaders,
  productDetailColumns,
  shownProductDetails,
  productOption,
  useLineColumns,
  type LineColumn,
} from '@/components/DocumentLines';
import { LedgerKind, listLedgers, type LedgerSummary } from '@/lib/ledgers';
import { collect, numeric, required, useValidation } from '@/lib/validation';
import {
  salesPaymentModeOf,
  useChargesInBill,
  useChargesShown,
  useDirectSave,
  useGodownsOn,
  useSettings,
  useTaxOn,
  type SalesRateType,
} from '@/stores/settings';
import { DocumentType, useNextNumber } from '@/lib/numbering';
import { chargeAmounts, useChargeSetup } from '@/lib/charges';
import {
  SerialLineSummary,
  SerialPickerDialog,
  useSerialNumbersEnabled,
  type SerialDirection,
} from '@/components/SerialNumbers';
import type { ApiError } from '@/lib/api';
import { listCustomers, type CustomerSummary } from '@/lib/customers';
import { listMaster, startingGodown, type WarehouseSummary } from '@/lib/inventory';
import { listProducts, type ProductSummary } from '@/lib/products';
import { TouchProductGrid } from '@/components/product/TouchProductGrid';
import { isSellable, shareAmount, shortageOf, type BatchShare } from '@/lib/batches';
import { codeOf, lineWithoutQuantity } from '@/lib/lines';
import { useProductThumbnails } from '@/lib/photos';
import {
  fetchProductBatches,
  fetchProductSerials,
  findSerial,
  getStockDocument,
  SerialStatus,
  StockDocumentType,
  type BatchStockRow,
  type SerialNumberView,
} from '@/lib/stock';
import {
  cancelSalesInvoice,
  createSalesInvoice,
  getCustomerAccount,
  getSalesInvoice,
  getSalesRateHints,
  isReturn,
  listSalesInvoices,
  postSalesInvoice,
  SalesDocumentKind,
  SalesInvoiceStatus,
  SalesPaymentMode,
  paidThroughBank,
  roundTotal,
  TaxMode,
  updateSalesInvoice,
  type CustomerAccount,
  type PagedResult,
  type SalesInvoiceDetail,
  type SalesInvoiceLineDetail,
  type SalesInvoiceSummary,
  type SalesLineInput,
  type SalesChargeInput,
} from '@/lib/sales';
import {
  getSalesOrder,
  OrderStatus,
  SalesOrderKind,
  type SalesOrderDetail,
} from '@/lib/orders';
import { getPurchaseInvoice } from '@/lib/purchase';
import {
  agreedFor,
  isPartlyBilled,
  discountOf,
  invoiceChoice,
  keepingItsShare,
  leftToBill,
  leftToReturn,
  openSalesOrders,
  postedPurchases,
  postedSales,
  salesOrderNamed,
  taxRateOf,
  unbilledNotes,
  unitsToReturn,
  type DiscountBasis,
  type InvoiceUnits,
} from '@/lib/loadFrom';
import { LoadFromButton, type ReferenceSource } from '@/components/ReferenceLoader';
import { lineAmounts, moneyAlways } from '@/lib/money';
import { taxHeads } from '@/lib/taxReturns';
import { shortcutFor, shortcutProps } from '@/lib/shortcuts';
import { ShortcutHints } from '@/components/ShortcutHints';
import {
  discardHeldSale,
  holdSale,
  takeHeldSale,
  useHeldSales,
  type HeldSale,
} from '@/lib/heldSales';
import { MENU_CHOSEN_EVENT } from '@/lib/shell';
import { useBookCurrency } from '@/lib/bookCurrency';
import { daysAgo, today as currentDay } from '@/lib/dates';
import { useEver } from '@/lib/useEver';
import { useOnHand } from '@/lib/onHand';
import { salesRight, useMay } from '@/lib/rights';
import { quantityText } from '@/lib/quantity';

const PAGE_SIZE = 25;

/** A line as the screen holds it, before it is worth sending. */
interface DraftLine {
  productId: string;
  quantity: string;
  freeQuantity?: string;
  rate: string;
  inclusiveRate?: string;
  taxPercentage: string;
  discount: string;
  /** What that discount was for, on a line loaded from another document. */
  discountFor?: DiscountBasis | undefined;
  /** The batch sold, where the product is tracked in batches. */
  batchNumber: string;
  /** The batch as a saved line remembers it, until somebody picks another. */
  expiresOn?: string;
  /** The units sold, where the product is tracked by serial number. */
  serialNumbers: readonly string[];
}

/** A product chosen for one line from the list Add item opens. */
interface PickRequest {
  readonly index: number;
  readonly productId: string;
  /** Tells one choice from the next, should the same product be chosen twice. */
  readonly nonce: number;
}

/** A rate with its tax in it, as its box shows it: to the currency's places, at least two. */
function inclusiveText(rate: number, taxPercent: number, places: number): string {
  return (rate * (1 + taxPercent / 100)).toFixed(Math.max(places, 2));
}

/**
 * The rate a line starts at under a tax mode.
 *
 * Non-tax is nothing; a taxed sale starts at the firm's own default rate from
 * Settings rather than a five written into the screen, so a firm whose VAT is not
 * five per cent is not correcting every line.
 */
function modeTaxRate(mode: 'NT' | 'TAX' | 'GST', defaultTaxRate: number): number {
  return mode === 'NT' ? 0 : mode === 'TAX' ? defaultTaxRate : 18;
}

/**
 * The rate a line starts at: on a tax invoice, the product's own rate from the tax rate
 * master where it has one, otherwise the mode's.
 */
function lineTaxRate(
  mode: 'NT' | 'TAX' | 'GST',
  product: ProductSummary | undefined,
  defaultTaxRate: number,
): number {
  return mode === 'TAX' && product?.taxPercentage != null
    ? product.taxPercentage
    : modeTaxRate(mode, defaultTaxRate);
}

/**
 * What a product sells at from its own master under a rate type. The rate types that
 * look elsewhere - the customer's quotation or last sale, the batch - start from retail,
 * which stands where there is nothing to take.
 */
function masterRate(product: ProductSummary, rateType: SalesRateType): number {
  if (rateType === 'wholesale') return product.wholesaleRate || product.retailRate;
  if (rateType === 'mrp') return product.maximumRetailPrice || product.retailRate;

  return product.retailRate;
}

const emptyLine: DraftLine = {
  productId: '',
  quantity: '1',
  freeQuantity: '0',
  rate: '',
  inclusiveRate: '',
  taxPercentage: '0',
  discount: '0',
  batchNumber: '',
  expiresOn: '',
  serialNumbers: [],
};

/** Every unit a line moves: those charged for, and those that go with them for nothing. */
function unitsOf(line: Pick<DraftLine, 'quantity' | 'freeQuantity'>): number {
  return (Number(line.quantity) || 0) + (Number(line.freeQuantity) || 0);
}

/** A quantity as its box holds it, without the tail a subtraction can leave. */
function trimmed(quantity: number): string {
  return String(Math.round(quantity * 1_000_000) / 1_000_000);
}

/** A saved line as the entry screen holds it, for a correction to start from. */
function linesFrom(line: SalesInvoiceLineDetail, places: number): DraftLine {
  const taxRate = taxRateOf(line);

  return {
    ...emptyLine,
    productId: line.productId,
    quantity: String(line.quantity),
    freeQuantity: String(line.freeQuantity ?? 0),
    rate: String(line.rate),
    inclusiveRate: inclusiveText(line.rate, taxRate, places),
    taxPercentage: String(taxRate),
    discount: String(line.discount),
    batchNumber: line.batchNumber ?? '',
    expiresOn: line.expiresOn ?? '',
    serialNumbers: line.serialNumbers ?? [],
  };
}

/**
 * Sales invoices and credit notes.
 *
 * One screen for both, because they are one kind of document: an invoice and a return
 * differ in which way the goods and the money move and not at all in shape, so two
 * screens would be two copies of the same grid and the second would drift. The kind is
 * chosen when a document is entered and shown as a badge in the list.
 *
 * Entering and posting are separate here as they are on the server. A draft has moved
 * nothing and can be abandoned; posting issues the stock, raises or credits the debt and
 * writes the books in one transaction, and what it produced is reported back rather than
 * left to be looked up.
 */
export function SalesPage({
  kind = SalesDocumentKind.invoice,
}: {
  readonly kind?: number;
} = {}): React.JSX.Element {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const isSalesReturn = isReturn(kind);
  const right = salesRight(isSalesReturn);
  const may = useMay(right);
  const today = currentDay();
  const monthStart = `${today.slice(0, 7)}-01`;

  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const kindFilter = isSalesReturn ? SalesDocumentKind.return : SalesDocumentKind.invoice;
  const [statusFilter, setStatusFilter] = useState<number | ''>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [entering, setEntering] = useState(false);
  const [viewing, setViewing] = useState<{ id: string; print?: boolean } | null>(null);
  // A bill taken off hold to finish, and the list of them, open over the sales list.
  const [resumed, setResumed] = useState<HeldSale<SaleDraft> | null>(null);
  const [showingHeld, setShowingHeld] = useState(false);
  const holdOn = useSettings((state) => state.allowHold !== false);
  const held = useHeldSales<SaleDraft>(kindFilter);

  // Opened on a particular invoice by another screen - a delivery note raising the
  // invoice that bills it - and the parameter dropped so a refresh lands on the list.
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const open = params.get('open');
    if (open) {
      setViewing({ id: open });
      setParams({}, { replace: true });
    }
  }, [params, setParams]);
  // The document being corrected, read back in full so the entry screen can start
  // from what it says.
  const [editing, setEditing] = useState<SalesInvoiceDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const filter = { from, to, kind: kindFilter, status: statusFilter, search };

  const query = useQuery<PagedResult<SalesInvoiceSummary>, ApiError>({
    queryKey: ['sales-invoices', from, to, kindFilter, statusFilter, search, page],
    queryFn: () => listSalesInvoices(filter, page, PAGE_SIZE),
  });

  const mutation = useMutation<string | null, ApiError, () => Promise<string | null>>({
    mutationFn: (action) => action(),
    onMutate: () => {
      setError(null);
      setNotice(null);
    },
    onSuccess: async (message) => {
      setNotice(message);
      window.setTimeout(() => setNotice(null), 5000);

      await queryClient.invalidateQueries({ queryKey: ['sales-invoices'] });
      await queryClient.invalidateQueries({ queryKey: ['sales-invoice'] });
    },
    // The server owns the rules — short stock, a missing tax account, a bill somebody
    // has paid against — so its own message is shown rather than one guessed at here.
    onError: (failure) => setError(failure.detail || failure.code),
  });

  const run = (action: () => Promise<string | null>): void => mutation.mutate(action);

  // Any change of filter goes back to the first page: staying on page four of a list
  // that now has two would show an empty screen and look broken.
  const narrow =
    <T,>(set: (value: T) => void) =>
    (value: T): void => {
      set(value);
      setPage(1);
    };

  const taxOn = useTaxOn();
  const allColumns: readonly GridColumn<SalesInvoiceSummary>[] = [
    {
      key: 'number',
      header: t('sales.number'),
      value: (row) => row.number,
      render: (row) => (
        <button
          type="button"
          onClick={() => setViewing({ id: row.salesInvoiceId, print: false })}
          className="cell-link font-mono"
        >
          {row.number}
        </button>
      ),
    },
    {
      key: 'reference',
      yields: 2,
      header: t('sales.referenceNo'),
      value: (row) => row.referenceNumber ?? '—',
    },
    { key: 'date', header: t('sales.date'), value: (row) => row.date },
    {
      key: 'time',
      yields: 1,
      header: t('sales.time'),
      value: (row) => timeOfSale(row.createdAtUtc),
    },
    {
      key: 'customer',
      header: t('sales.customer'),
      // A walk-in sale names the customer it was billed to, under the Primary account.
      value: (row) =>
        row.billingName ? `${row.billingName} (${row.customerName})` : row.customerName,
    },
    {
      key: 'paymentMode',
      yields: 7,
      header: t('purchase.paymentMode'),
      value: (row) => paymentModeLabel(row.paymentMode, t, row.onlinePaymentType),
      render: (row) => (
        <StatusBadge
          tone={
            row.paymentMode === SalesPaymentMode.cash
              ? 'success'
              : paidThroughBank(row.paymentMode)
                ? 'info'
                : 'neutral'
          }
          label={paymentModeLabel(row.paymentMode, t, row.onlinePaymentType)}
        />
      ),
    },
    {
      key: 'amountReceived',
      header: isSalesReturn ? t('sales.amountRefunded') : t('sales.amountReceived'),
      value: (row) => row.amountReceived,
      numeric: true,
      render: (row) => (row.amountReceived > 0 ? moneyAlways(row.amountReceived) : ''),
      hiddenByDefault: true,
    },
    {
      key: 'paymentReference',
      header: t('sales.paymentReference'),
      value: (row) => row.paymentReference ?? '',
      hiddenByDefault: true,
    },
    // Nobody named, the sale is whoever entered it: a counter that does not pick a
    // salesman credits the user signed in.
    {
      key: 'salesman',
      yields: 6,
      header: t('sales.salesman'),
      value: (row) => row.salesmanName ?? row.enteredByName ?? '',
    },
    {
      key: 'billingMan',
      header: t('sales.billingman'),
      value: (row) => row.billingManName ?? row.enteredByName ?? '',
      hiddenByDefault: true,
    },
    {
      key: 'lines',
      yields: 3,
      header: t('sales.lines'),
      value: (row) => row.lineCount,
      numeric: true,
    },
    {
      key: 'taxable',
      yields: 4,
      header: t('sales.taxable'),
      value: (row) => row.taxable,
      numeric: true,
      render: (row) => moneyAlways(row.taxable),
    },
    {
      key: 'discount',
      header: t('sales.itemDiscount'),
      value: (row) => row.discount,
      numeric: true,
      render: (row) => moneyAlways(row.discount),
      hiddenByDefault: true,
    },
    {
      key: 'tax',
      yields: 5,
      header: t('sales.tax'),
      value: (row) => row.tax,
      numeric: true,
      render: (row) => moneyAlways(row.tax),
    },
    {
      key: 'charges',
      header: t('sales.additionalLedgersTotal'),
      value: (row) => row.chargeTotal,
      numeric: true,
      render: (row) => moneyAlways(row.chargeTotal),
      hiddenByDefault: true,
    },
    {
      key: 'total',
      header: t('sales.total'),
      value: (row) => row.total,
      numeric: true,
      render: (row) => moneyAlways(row.total),
    },
    {
      key: 'narration',
      header: t('sales.narration'),
      value: (row) => row.narration ?? '',
      hiddenByDefault: true,
    },
    {
      key: 'status',
      header: t('sales.status'),
      value: (row) => statusLabel(row.status, t),
      render: (row) => (
        <StatusBadge
          tone={statusTone(row.status)}
          label={statusLabel(row.status, t)}
          struck={row.status === SalesInvoiceStatus.cancelled}
        />
      ),
    },
    {
      key: 'actions',
      header: '',
      value: () => '',
      requiredPermission: `${right}:print`,
      render: (row) => (
        <button
          type="button"
          onClick={() => setViewing({ id: row.salesInvoiceId, print: true })}
          className="row-action row-action-neutral inline-flex items-center gap-1"
          title={t('sales.print')}
          aria-label={`${t('sales.print')} ${row.number}`}
        >
          <IconPrinter className="size-3.5" />
          <span className="sm:hidden">{t('sales.print')}</span>
        </button>
      ),
    },
  ];
  // Without tax, the taxable and tax columns would only ever read the same as the total
  // and nothing.
  const columns = taxOn
    ? allColumns
    : allColumns.filter((column) => column.key !== 'taxable' && column.key !== 'tax');

  const controls = (
    <div className="filter-grid">
      <TextField
        label={t('sales.search')}
        type="search"
        value={search}
        onChange={(value) => narrow(setSearch)(value)}
        placeholder={t('sales.searchHint')}
      />

      <SelectField<number | ''>
        label={t('sales.status')}
        value={statusFilter}
        onChange={narrow<number | ''>(setStatusFilter)}
        options={[
          { value: '', label: t('sales.allStatuses') },
          { value: SalesInvoiceStatus.draft, label: t('sales.draft') },
          { value: SalesInvoiceStatus.posted, label: t('sales.posted') },
          { value: SalesInvoiceStatus.cancelled, label: t('sales.cancelled') },
        ]}
      />

      <DateField label={t('sales.from')} value={from} onChange={narrow(setFrom)} />
      <DateField label={t('sales.to')} value={to} onChange={narrow(setTo)} />
    </div>
  );

  return (
    <>
      <ReportFrame
        title={isSalesReturn ? t('sales.salesReturns') : t('sales.salesInvoices')}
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
              gridKey={isSalesReturn ? 'sales-returns' : 'sales-invoices'}
              rows={result.items}
              columns={columns}
              rowKey={(row) => row.salesInvoiceId}
              emptyMessage={isSalesReturn ? t('sales.noReturns') : t('sales.none')}
              actions={
                may('create') && (
                  <>
                    {holdOn && held.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowingHeld(true)}
                        className="btn-secondary btn-sm shrink-0 max-sm:min-h-9"
                      >
                        <IconClock className="size-3.5" />
                        {t('sales.heldBills', { count: held.length })}
                      </button>
                    )}
                    <GridAction
                      label={
                        isSalesReturn ? t('sales.newSalesReturn') : t('sales.newInvoice')
                      }
                      onClick={() => setEntering(true)}
                    />
                  </>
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

      {/* Outside the frame on purpose: it replaces its children with a skeleton
          whenever the list goes back to pending — a page change or a filter — and an
          invoice half entered should not go with them. */}
      {(entering || editing || resumed) && (
        <EntryDialog
          // A bill taken off hold is a fresh window: everything it starts with is its own.
          key={resumed?.id ?? (editing ? editing.header.salesInvoiceId : 'new')}
          initialKind={editing?.kind ?? kindFilter}
          {...(editing ? { editing } : {})}
          {...(resumed ? { held: resumed } : {})}
          onClose={() => {
            setEntering(false);
            setEditing(null);
            setResumed(null);
          }}
          onHeld={(message) => {
            setEntering(false);
            setEditing(null);
            setResumed(null);
            setNotice(message);
          }}
          onShowHeld={() => setShowingHeld(true)}
          onSaved={(message, printId) => {
            setEntering(false);
            setEditing(null);
            setResumed(null);
            setNotice(message);
            // Save and print: the posted document opens straight onto its print.
            if (printId) setViewing({ id: printId, print: true });
            void queryClient.invalidateQueries({ queryKey: ['sales-invoices'] });
            void queryClient.invalidateQueries({ queryKey: ['sales-invoice'] });
          }}
        />
      )}

      {showingHeld && (
        <HeldSalesDialog
          held={held}
          onClose={() => setShowingHeld(false)}
          onOpen={(id) => {
            // The bill on screen, if any, goes on hold as this one is taken up: the
            // window it is in says so as it closes.
            window.dispatchEvent(new Event(HOLD_OPEN_SALE_EVENT));
            const taken = takeHeldSale<SaleDraft>(id);
            setShowingHeld(false);

            if (taken) {
              setEntering(false);
              setEditing(null);
              setResumed(taken);
            }
          }}
        />
      )}

      {viewing && (
        <DocumentDialog
          id={viewing.id}
          initialPrint={viewing.print ?? false}
          busy={mutation.isPending}
          outcome={<ActionOutcome error={error} notice={notice} />}
          onClose={() => {
            setViewing(null);
            setError(null);
          }}
          onPost={(id) =>
            run(async () => {
              const posted = await postSalesInvoice(id);

              return t('sales.postedNotice', {
                number: posted.number,
                total: moneyAlways(posted.total),
              });
            })
          }
          onCancel={(id, reason) =>
            run(async () => {
              const held = await cancelSalesInvoice(id, reason);
              setViewing(null);

              return held
                ? t('approvals.heldNotice', { number: held.documentNumber })
                : t('sales.cancelledNotice');
            })
          }
          onEdit={(document) => {
            setViewing(null);
            setError(null);
            setEditing(document);
          }}
        />
      )}
    </>
  );
}

interface AdditionalLedgerItem {
  readonly id: string;
  readonly ledgerId: string;
  readonly isAddition: boolean;
  readonly amount: string;
}

/**
 * What a new sale was loaded from, where that is something it settles: an order it takes
 * its goods off, or a delivery note whose goods have already gone out.
 */
interface SaleSource {
  readonly kind: 'quotation' | 'salesOrder' | 'deliveryNote';
  readonly id: string;
  readonly number: string;
  /** Whose it is. An order can only be billed to the customer who placed it. */
  readonly customerId: string;
}

/**
 * A sale as the entry screen holds it, put on hold: everything typed into it, so it opens
 * again exactly as it was left.
 */
interface SaleDraft {
  readonly date: string;
  readonly customerId: string;
  readonly warehouseId: string;
  readonly reference: string;
  readonly returnsInvoiceId: string;
  readonly paymentMode: number;
  readonly onlineType: string;
  readonly salesman: string;
  readonly billingman: string;
  readonly taxMode: 'NT' | 'TAX' | 'GST';
  readonly rateType: SalesRateType;
  readonly narration: string;
  readonly billingName: string;
  readonly billingMobile?: string;
  readonly billingAddress?: string;
  readonly areaId?: string;
  readonly routeId?: string;
  readonly driverId?: string;
  readonly agentId?: string;
  readonly paidAmount: string;
  readonly paymentReference: string;
  readonly additionalLedgers: readonly AdditionalLedgerItem[];
  readonly lines: readonly DraftLine[];
  readonly source?: SaleSource | null;
}

/** Said to the open sale when another is taken off hold: it holds itself and makes way. */
const HOLD_OPEN_SALE_EVENT = 'erp:hold-open-sale';

/** Today's held bills, to take one up again or throw it away. */
function HeldSalesDialog({
  held,
  onOpen,
  onClose,
}: {
  readonly held: readonly HeldSale<SaleDraft>[];
  readonly onOpen: (id: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <Modal
      title={t('sales.heldTitle')}
      subtitle={t('sales.heldSubtitle')}
      icon={<IconClock className="size-5" />}
      onClose={onClose}
      size="form"
    >
      {held.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-ink-muted">
          {t('sales.noHeldBills')}
        </p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
          {held.map((bill) => (
            <li key={bill.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <span className="shrink-0 text-sm font-semibold whitespace-nowrap tabular-nums text-ink">
                {timeOfSale(bill.heldAt)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-ink">
                  {bill.party || '—'}
                </span>
                <span className="block text-xs text-ink-muted">
                  {t('invoice.itemCount', { count: bill.items })}
                </span>
              </span>
              <span className="text-sm font-semibold tabular-nums text-ink">
                {moneyAlways(bill.total)}
              </span>
              <span className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onOpen(bill.id)}
                  className="btn-primary btn-sm"
                >
                  {t('sales.openHeld')}
                </button>
                <button
                  type="button"
                  onClick={() => discardHeldSale(bill.id)}
                  aria-label={`${t('sales.discardHeld')}: ${bill.party}`}
                  title={t('sales.discardHeld')}
                  className="btn-icon size-8 text-ink-muted hover:text-red-600"
                >
                  <IconTrash className="size-4" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="form-actions">
        <ModalButton onClick={onClose}>{t('sales.close')}</ModalButton>
      </div>
    </Modal>
  );
}

/** Enters a draft: the header, then the lines. */
function EntryDialog({
  initialKind = SalesDocumentKind.invoice,
  editing,
  held,
  onClose,
  onSaved,
  onHeld,
  onShowHeld,
}: {
  readonly initialKind?: number;
  /** A saved document being corrected. Absent, a new one is being entered. */
  readonly editing?: SalesInvoiceDetail;
  /** A bill taken off hold, to finish. */
  readonly held?: HeldSale<SaleDraft>;
  readonly onClose: () => void;
  /** With the document's id when it should open for printing. */
  readonly onSaved: (message: string, printId?: string) => void;
  /** The bill went on hold, and the window closes. */
  readonly onHeld: (message: string) => void;
  /** Shows today's held bills, to take another up. */
  readonly onShowHeld: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const partyOption = usePartyOption();
  const settings = useSettings();
  const { places: bookPlaces, round: roundMoney } = useBookCurrency();
  const firmTaxes = useTaxOn();
  const godownsOn = useGodownsOn();
  const directSave = useDirectSave();
  const preferredWarehouseId = settings.preferredWarehouseId;

  // What the sales screen shows: each its own switch in Settings › Sales, so a counter
  // sees what it uses and nothing else.
  const showReference = settings.showSalesReference === true;
  const pickSalesmen = settings.pickSalesmen === true;
  const enableDriver = settings.enableDriver === true;
  const enableAgent = settings.enableAgent === true;
  const showBillingName = settings.showBillingName !== false;
  const showNarration = settings.showSalesNarration !== false;
  const showScan = settings.showSalesScan !== false;
  const loadFromOn = settings.allowLoadFrom !== false;
  const rateChange = settings.allowRateChange !== false;
  const chargesOn = useChargesShown('Sales');
  const chargesInBill = useChargesInBill();
  // Rounded as the firm rounds - or, for a document being corrected, as it was.
  const roundTo = editing ? (editing.roundTo ?? 0) : settings.salesRoundTo;
  // A new bill can be held; a saved one being corrected is the document itself.
  const holdable = settings.allowHold !== false && !editing;
  const heldCount = useHeldSales(initialKind).length;

  const today = currentDay();
  // Where a held bill was left, it opens again.
  const start = held?.draft;

  const [kind] = useState<number>(held?.kind ?? initialKind);
  const mayPrint = useMay(salesRight(isReturn(kind)))('print');
  const [date, setDate] = useState(editing?.date ?? start?.date ?? today);

  // The number the server will give this document, read from its own series. A
  // document being corrected already has its number and keeps it.
  const { next: nextNumber } = useNextNumber(
    editing
      ? null
      : isReturn(kind)
        ? DocumentType.salesReturn
        : DocumentType.salesInvoice,
    date,
  );
  const nextInvoiceNo =
    editing?.header.number ?? nextNumber ?? t('numbering.issuedOnSave');
  const [customerId, setCustomerId] = useState(
    editing?.customerLedgerId ?? start?.customerId ?? '',
  );
  const [warehouseId, setWarehouseId] = useState(
    editing?.warehouseId ?? start?.warehouseId ?? '',
  );
  const [reference, setReference] = useState(
    editing?.referenceNumber ?? start?.reference ?? '',
  );
  const [returnsInvoiceId, setReturnsInvoiceId] = useState(
    editing?.returnsInvoiceId ?? start?.returnsInvoiceId ?? '',
  );
  // The sale a return is against, for the units it sold and the tax it gives back.
  const returned = useQuery<SalesInvoiceDetail, ApiError>({
    queryKey: ['sales-invoice', returnsInvoiceId],
    queryFn: () => getSalesInvoice(returnsInvoiceId),
    enabled: isReturn(kind) && returnsInvoiceId !== '',
  });
  // A firm that charges no tax enters every sale without it. One that was taxed keeps its
  // tax all the same - corrected, it would otherwise lose it without a word - and what comes
  // back gives back the tax that was paid on it.
  const taxOn =
    firmTaxes ||
    (editing?.header.tax ?? 0) !== 0 ||
    (returned.data?.header.tax ?? 0) !== 0;
  const [editReason, setEditReason] = useState('');
  // As Settings › Sales starts a sale: cash, unless the firm chose otherwise - most of
  // what a shop sells is paid for there and then.
  const [paymentMode, setPaymentMode] = useState<number>(
    editing?.paymentMode ??
      start?.paymentMode ??
      (isReturn(initialKind) ? SalesPaymentMode.credit : salesPaymentModeOf(settings)),
  );
  const modeChosen = useRef(editing !== undefined || start !== undefined);
  // How an online sale was paid: one of the firm's online payment types, by name.
  const [onlineType, setOnlineType] = useState(
    editing?.onlinePaymentType ?? start?.onlineType ?? '',
  );
  // Employee ledgers. A default saved before these were pickers holds a name rather
  // than an id, and is dropped below for want of an employee to match.
  const [salesman, setSalesman] = useState<string>(
    editing
      ? (editing.salesmanLedgerId ?? '')
      : (start?.salesman ?? settings.defaultSalesman),
  );
  const [billingman, setBillingman] = useState<string>(
    editing
      ? (editing.billingManLedgerId ?? '')
      : (start?.billingman ?? settings.defaultBillingman),
  );
  const [chosenTaxMode, setTaxMode] = useState<'NT' | 'TAX' | 'GST'>(() => {
    const fallback = (settings.defaultTaxMode as 'NT' | 'TAX' | 'GST') || 'TAX';

    if (start) return start.taxMode;
    if (!editing) return fallback;

    return editing.mode === TaxMode.nonTax ? 'NT' : fallback === 'NT' ? 'TAX' : fallback;
  });
  const taxMode = taxOn ? chosenTaxMode : 'NT';
  const [rateType, setRateType] = useState<SalesRateType>(
    start?.rateType ?? (settings.defaultSalesRateType || 'retail'),
  );
  const reverseCalc = settings.enableReverseCalculation ?? false;
  const autoBatch = settings.enableAutoBatch ?? true;

  const [barcodeInput, setBarcodeInput] = useState('');
  const [barcodeNotice, setBarcodeNotice] = useState<string | null>(null);

  const [narration, setNarration] = useState(
    editing?.narration ?? start?.narration ?? '',
  );
  // The name the bill is made out to, typed for a walk-in customer on the Primary
  // account; a named customer's bill carries their own.
  const [billingName, setBillingName] = useState(
    editing?.billingName ?? start?.billingName ?? '',
  );
  // The walk-in customer's mobile and address, printed on the bill with the name.
  const [billingMobile, setBillingMobile] = useState(
    editing?.billingMobile ?? start?.billingMobile ?? '',
  );
  const [billingAddress, setBillingAddress] = useState(
    editing?.billingAddress ?? start?.billingAddress ?? '',
  );
  // The area and route the sale is made in: the customer's own, unless changed.
  const [areaId, setAreaId] = useState(editing?.areaId ?? start?.areaId ?? '');
  const [routeId, setRouteId] = useState(editing?.routeId ?? start?.routeId ?? '');
  // Who drove the goods out and the agent who brought the sale in, where the firm
  // records them: Settings › Sales, Enable Driver and Enable Agent.
  const [driverId, setDriverId] = useState(
    editing?.driverLedgerId ?? start?.driverId ?? '',
  );
  const [agentId, setAgentId] = useState(editing?.agentLedgerId ?? start?.agentId ?? '');
  const areas = useTerritories(TerritoryKind.area);
  const routes = useTerritories(TerritoryKind.route);
  // Blank means the whole bill for a cash or online sale and nothing for one on account;
  // a figure typed here is a part payment. A posted sale being corrected shows what it
  // took, unless that was the whole of it.
  const [paidAmount, setPaidAmount] = useState<string>(() =>
    start
      ? start.paidAmount
      : editing &&
          editing.amountReceived > 0 &&
          editing.amountReceived < editing.header.total
        ? String(editing.amountReceived)
        : '',
  );
  // Where the money paid with the sale goes: the settings' default cash or bank
  // account for the mode, or the one a corrected document already named.
  const [receivedInto] = useState(editing?.receivedIntoLedgerId ?? '');
  const [paymentReference, setPaymentReference] = useState(
    editing?.paymentReference ?? start?.paymentReference ?? '',
  );
  const [additionalLedgers, setAdditionalLedgers] = useState<
    readonly AdditionalLedgerItem[]
  >(() => {
    if (start) return start.additionalLedgers;
    if (editing) {
      return editing.charges.map((charge) => ({
        id: Math.random().toString(36).slice(2, 9),
        ledgerId: charge.ledgerId,
        isAddition: charge.isAddition,
        amount: String(charge.amount),
      }));
    }

    // A return starts with none; a sale with the amounts Settings gives its additional
    // ledgers - unless the firm keeps them off its sales. One no longer set up for a
    // sale is dropped when the setup arrives.
    if (isReturn(initialKind) || !chargesOn) return [];
    return (settings.defaultAdditionalLedgers ?? [])
      .filter(
        (l) =>
          l.transactionType === 'Sales' &&
          l.isDefaultActive &&
          Number(l.defaultAmount) > 0,
      )
      .map((l) => ({
        id: Math.random().toString(36).slice(2, 9),
        ledgerId: l.ledgerId,
        isAddition: l.isAddition,
        amount: l.defaultAmount,
      }));
  });

  /** Sets an additional ledger's amount, putting the ledger on the bill if it is not yet. */
  const setChargeAmount = (ledgerId: string, amount: string, adds: boolean): void =>
    setAdditionalLedgers((rows) =>
      rows.some((row) => row.ledgerId === ledgerId)
        ? rows.map((row) => (row.ledgerId === ledgerId ? { ...row, amount } : row))
        : [
            ...rows,
            {
              id: Math.random().toString(36).slice(2, 9),
              ledgerId,
              isAddition: adds,
              amount,
            },
          ],
    );

  // Started at the mode's rate. It used to start at '0', and choosing a product only
  // filled the rate in when the line had none — but '0' is a string, so it always
  // had one, and every line of a taxed invoice went out at zero per cent.
  const [lines, setLines] = useState<readonly DraftLine[]>(() =>
    start
      ? start.lines
      : editing
        ? editing.lines.map((line) => linesFrom(line, bookPlaces))
        : [
            {
              ...emptyLine,
              taxPercentage: String(
                modeTaxRate(
                  (settings.defaultTaxMode as 'NT' | 'TAX' | 'GST') || 'TAX',
                  settings.defaultTaxRate,
                ),
              ),
            },
          ],
  );

  // What a line or the bill already carries is shown and kept, whatever the settings now
  // offer: a corrected or a loaded sale would otherwise lose it without a word.
  const enableFreeQty = useEver(
    (settings.enableFreeQuantity ?? true) ||
      lines.some((line) => Number(line.freeQuantity) > 0),
  );
  const enableDiscount = useEver(
    (settings.enableItemDiscount ?? true) ||
      lines.some((line) => Number(line.discount) > 0),
  );
  const showCharges = useEver(
    chargesOn || additionalLedgers.some((row) => Number(row.amount) > 0),
  );

  // The order or delivery note this sale was loaded from, which saving it settles.
  const [source, setSource] = useState<SaleSource | null>(start?.source ?? null);
  // Counts what has been loaded, so that the lines it brings are new lines on the screen
  // rather than the old ones with something else in them.
  const [loads, setLoads] = useState(0);
  // An order is billed to whoever placed it, so another customer's sale leaves it alone.
  const billedOrder =
    source !== null && source.kind !== 'deliveryNote' && source.customerId === customerId
      ? source
      : null;
  const billedNote = source?.kind === 'deliveryNote' ? source : null;
  // The goods of a delivery note have gone: their batches and units are not to choose.
  const delivered = billedNote !== null || Boolean(editing?.deliveryNoteId);

  const [busy, setBusy] = useState(false);
  // Why the last save was refused, shown in the window the user is still in.
  const [failure, setFailure] = useState<string | null>(null);

  // A line just added, or just scanned onto, is scrolled to and picked out; Alt+A, or
  // Add item, leaves the cursor in the new line's product.
  const lineAttention = useLineAttention();

  // ---- Holding the bill.
  // Set once the bill is saved, thrown away or held, so that leaving the screen
  // afterwards does not hold it again.
  const finished = useRef(false);
  // The name a bill taken off hold was held under, which it goes back under.
  const heldId = useRef(held?.id);
  // Holds the bill as it stands now, if there is anything to hold; replaced on every
  // render, for the effects below that outlive the render that set them up.
  const holdNow = useRef<() => boolean>(() => false);
  const onHeldNow = useRef(onHeld);
  onHeldNow.current = onHeld;
  const onCloseNow = useRef(onClose);
  onCloseNow.current = onClose;

  /** The bill is done with: whatever was held of it goes from the list. */
  const finish = (): void => {
    finished.current = true;
    if (heldId.current) discardHeldSale(heldId.current);
  };

  /** Throws the bill away. */
  const close = (): void => {
    finish();
    onClose();
  };

  // Taken off hold, it is off the list while it is open; it goes back on only if it is
  // left unfinished.
  useEffect(() => {
    if (heldId.current) discardHeldSale(heldId.current);
  }, []);

  // Leaving the screen any way at all - the back button, a shortcut to another entry -
  // holds the bill rather than losing what was typed into it.
  useEffect(
    () => () => {
      if (!finished.current) holdNow.current();
    },
    [],
  );

  // The menu used, or another held bill taken up: this one goes on hold - or, with
  // nothing in it to hold, simply closes - and makes way.
  useEffect(() => {
    if (!holdable) return undefined;

    const leave = (): void => {
      if (finished.current) return;
      finished.current = true;

      if (holdNow.current()) onHeldNow.current(t('sales.heldNotice'));
      else onCloseNow.current();
    };

    window.addEventListener(MENU_CHOSEN_EVENT, leave);
    window.addEventListener(HOLD_OPEN_SALE_EVENT, leave);

    return () => {
      window.removeEventListener(MENU_CHOSEN_EVENT, leave);
      window.removeEventListener(HOLD_OPEN_SALE_EVENT, leave);
    };
  }, [holdable, t]);

  const customers = useQuery<readonly CustomerSummary[], ApiError>({
    queryKey: ['customers', 'picker'],
    queryFn: () => listCustomers('', true),
  });

  const selectedCustomer = useMemo(
    () => customers.data?.find((c) => c.customerId === customerId),
    [customers.data, customerId],
  );
  // A customer chosen afresh brings their own area and route; a bill being corrected
  // or taken off hold keeps what it had until the customer is changed.
  const territoryCustomer = useRef(customerId);
  useEffect(() => {
    if (!selectedCustomer || territoryCustomer.current === customerId) return;
    territoryCustomer.current = customerId;
    setAreaId(selectedCustomer.profile.areaId ?? '');
    setRouteId(selectedCustomer.profile.routeId ?? '');
  }, [customerId, selectedCustomer]);

  // The account a walk-in sale goes to - the firm's Primary customer, or the one
  // Settings › Sales names - whose bill is made out to whatever name the counter types.
  const isWalkIn =
    selectedCustomer !== undefined &&
    (selectedCustomer.isPrimary === true ||
      (settings.walkInCustomerId !== '' &&
        selectedCustomer.customerId === settings.walkInCustomerId));

  // What comes back from a named customer is credited to their account; a walk-in has no
  // account to hold it, so theirs is handed back - until somebody chooses otherwise.
  useEffect(() => {
    if (!isReturn(kind) || modeChosen.current) return;
    setPaymentMode(isWalkIn ? salesPaymentModeOf(settings) : SalesPaymentMode.credit);
  }, [isWalkIn, kind, settings]);

  // What the customer owes before this sale: their balance across everything posted to
  // them. It used to be their opening balance, which is what they owed the day the firm
  // started using the system and nothing since.
  const account = useQuery<CustomerAccount, ApiError>({
    queryKey: ['customer-account', customerId],
    queryFn: () => getCustomerAccount(customerId),
    enabled: customerId !== '',
    staleTime: 30 * 1000,
  });

  // A posted sale being corrected is already in that balance - its bill, and the receipt
  // for whatever was paid with it - so it is taken back out to show what came before it.
  const ownEffect =
    editing && editing.header.status === SalesInvoiceStatus.posted
      ? (isReturn(editing.kind) ? -1 : 1) *
        (editing.header.total - editing.amountReceived)
      : 0;
  const prevBalance = (account.data?.balance ?? 0) - ownEffect;

  // Nobody chosen yet: the firm's usual customer, while it still has them.
  const usualCustomerId = customers.data?.find(
    (customer) => customer.customerId === settings.defaultCustomerId,
  )?.customerId;
  useEffect(() => {
    if (!customerId && usualCustomerId) setCustomerId(usualCustomerId);
  }, [customerId, usualCustomerId]);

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

  // Where a payment goes: the cash in the drawer, or the bank a card or online payment
  // lands in.
  const cashAccounts = useMemo(
    () => (ledgers.data ?? []).filter((ledger) => ledger.kind === LedgerKind.cash),
    [ledgers.data],
  );
  const bankAccounts = useMemo(
    () => (ledgers.data ?? []).filter((ledger) => ledger.kind === LedgerKind.bank),
    [ledgers.data],
  );
  const receivingAccounts = paidThroughBank(paymentMode)
    ? bankAccounts
    : paymentMode === SalesPaymentMode.cash
      ? cashAccounts
      : [...cashAccounts, ...bankAccounts];

  // The online payment types offered - the active ones, and the one a corrected sale
  // already names - and the bank the one chosen settles into.
  const onlineOn = paymentMode === SalesPaymentMode.online;
  const onlineTypes = settings.onlinePaymentTypes.filter(
    (type) => type.active || type.name === (editing?.onlinePaymentType ?? ''),
  );
  const onlineChoices = onlineTypes.filter((type) => type.name.trim() !== '');
  const onlineLedger = onlineOn
    ? onlineChoices.find((type) => type.name === onlineType)?.ledgerId
    : undefined;

  // With one way to be paid online there is nothing to choose: it is that one.
  useEffect(() => {
    const only = onlineChoices.length === 1 ? onlineChoices[0] : undefined;

    if (onlineOn && only && onlineType === '') setOnlineType(only.name);
  }, [onlineOn, onlineChoices, onlineType]);

  // The account chosen, or the bank the online type settles into, or the firm's
  // default for the mode, or the first there is.
  const receivingAccountId = receivingAccounts.some(
    (ledger) => ledger.ledgerId === receivedInto,
  )
    ? receivedInto
    : onlineLedger && receivingAccounts.some((ledger) => ledger.ledgerId === onlineLedger)
      ? onlineLedger
      : (receivingAccounts.find(
          (ledger) =>
            ledger.ledgerId ===
            (paidThroughBank(paymentMode)
              ? settings.defaultBankLedgerId
              : settings.defaultCashLedgerId),
        )?.ledgerId ??
        receivingAccounts[0]?.ledgerId ??
        '');

  // The salesman and the billing man come from the employee master, so a sale is
  // credited to somebody a commission report can find.
  const employees = useMemo(
    () => (ledgers.data ?? []).filter((ledger) => ledger.kind === LedgerKind.employee),
    [ledgers.data],
  );
  // The driver a sale goes out with: whoever drives its route, else its area. A new sale
  // follows its area and route - the customer's, unless changed - until a driver is chosen
  // by hand; a bill being corrected or taken off hold keeps its own until its area or route
  // is changed.
  const routeDriver =
    routes.find((route) => route.id === routeId)?.driverLedgerId ??
    areas.find((area) => area.id === areaId)?.driverLedgerId ??
    '';
  const suggestedDriver = employees.some((employee) => employee.ledgerId === routeDriver)
    ? routeDriver
    : '';
  const driverFollows = useRef(editing === undefined && start === undefined);
  const driverPlace = useRef(`${areaId}|${routeId}`);
  const driverChosen = useRef(false);
  useEffect(() => {
    const place = `${areaId}|${routeId}`;
    if (place !== driverPlace.current) {
      driverPlace.current = place;
      if (!driverChosen.current) driverFollows.current = true;
    }
    if (driverFollows.current) setDriverId(suggestedDriver);
  }, [areaId, routeId, suggestedDriver]);

  const employeeOptions = useMemo(
    () =>
      // By name: the boxes are narrow, and the name is what the counter knows them by.
      employees.map((employee) => ({
        value: employee.ledgerId,
        label: employee.name,
        detail: employee.code,
      })),
    [employees],
  );
  const employeeId = (id: string): string | null =>
    employees.some((employee) => employee.ledgerId === id) ? id : null;
  // The agents a sale can name, from the agent master.
  const agents = useMemo(
    () => (ledgers.data ?? []).filter((ledger) => ledger.kind === LedgerKind.agent),
    [ledgers.data],
  );

  const lineColumnList: readonly LineColumn[] = [
    { key: 'product', label: t('sales.product'), defaultOn: true, fixed: true },
    ...productDetailColumns(t),
    { key: 'quantity', label: t('sales.quantity'), defaultOn: true, fixed: true },
    ...(enableFreeQty
      ? [{ key: 'freeQuantity', label: t('sales.freeQuantity'), defaultOn: true }]
      : []),
    { key: 'rate', label: t('sales.rate'), defaultOn: true, fixed: true },
    ...(enableDiscount
      ? [{ key: 'discount', label: t('sales.itemDiscount'), defaultOn: true }]
      : []),
    ...(taxOn
      ? [
          { key: 'taxPercent', label: t('sales.taxPercent'), defaultOn: true },
          { key: 'taxAmount', label: t('sales.taxAmount'), defaultOn: false },
        ]
      : []),
    { key: 'net', label: t('sales.net'), defaultOn: true, fixed: true },
    { key: 'lineTotal', label: t('sales.lineTotal'), defaultOn: true },
  ];
  const lineColumns = useLineColumns(
    isReturn(kind) ? 'sales-return' : 'sales',
    lineColumnList,
  );

  const onHand = useOnHand(warehouseId);

  // The counter's item search leaves out what the master hides from it. A line that
  // already holds such an item still shows it, and its code or barcode still finds it.
  // Every product's small picture, for the item search and the catalog.
  const thumbnails = useProductThumbnails();
  const productOptions = useMemo(
    () =>
      (products.data ?? [])
        .filter(
          (product) =>
            !product.hideInPos ||
            isReturn(kind) ||
            lines.some((line) => line.productId === product.id),
        )
        .map((product) => productOption(product, onHand(product.id), thumbnails)),
    [products.data, onHand, lines, kind, thumbnails],
  );

  const posProducts = useMemo(
    () =>
      (products.data ?? []).filter(
        (product) => product.isActive && (!product.hideInPos || isReturn(kind)),
      ),
    [products.data, kind],
  );

  const quantitiesInCart = useMemo(() => {
    const counts = new Map<string, number>();
    for (const line of lines) {
      if (line.productId) {
        const current = counts.get(line.productId) ?? 0;
        counts.set(line.productId, current + unitsOf(line));
      }
    }
    return counts;
  }, [lines]);

  const [showTouchGrid, setShowTouchGrid] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem('erp.sales.touchGrid');
      if (stored !== null) return stored === 'true';
    } catch {
      // Fall through to settings
    }
    return settings.showTouchCatalog === true;
  });

  const toggleTouchGrid = (): void => {
    setShowTouchGrid((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('erp.sales.touchGrid', String(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  };

  useEffect(() => {
    if (warehouseId !== '' || !warehouses.data) {
      return;
    }

    const chosen = startingGodown(warehouses.data, preferredWarehouseId, godownsOn);

    if (chosen) {
      setWarehouseId(chosen.id);
    }
  }, [warehouses.data, preferredWarehouseId, warehouseId, godownsOn]);

  const chargeSetup = useChargeSetup(isReturn(kind) ? 'salesReturn' : 'sales');

  // A default for a ledger since taken off the sales setup would be refused on saving,
  // so a new invoice drops it once the setup arrives. One being corrected keeps what
  // it carries.
  useEffect(() => {
    if (editing || chargeSetup === undefined) return;
    const configured = new Set(chargeSetup.map((charge) => charge.ledgerId));
    setAdditionalLedgers((current) =>
      current.every((row) => configured.has(row.ledgerId))
        ? current
        : current.filter((row) => configured.has(row.ledgerId)),
    );
  }, [editing, chargeSetup]);

  // The additional ledgers that count: none where the firm keeps them off its sales.
  const activeCharges = showCharges ? additionalLedgers : [];

  const additionalLedgersTotal = useMemo(() => {
    return activeCharges.reduce((acc, row) => {
      const amt = Number(row.amount);
      // A row with no account is not sent, so it is not counted either.
      if (row.ledgerId === '' || !Number.isFinite(amt) || amt <= 0) return acc;
      // The direction the server will post it in, from the firm's setup.
      const adds =
        chargeSetup?.find((charge) => charge.ledgerId === row.ledgerId)?.isAddition ??
        row.isAddition;
      return adds ? acc + amt : acc - amt;
    }, 0);
  }, [activeCharges, chargeSetup]);

  const totals = useMemo(() => {
    let gross = 0;
    let discount = 0;
    let tax = 0;
    let taxed = 0;

    for (const line of lines) {
      const lineQty = Number(line.quantity || 0);
      const lineRate = Number(line.rate || 0);
      const lineDisc = enableDiscount ? Number(line.discount || 0) : 0;
      const lineTaxPct = taxOn ? Number(line.taxPercentage || 0) : 0;

      // Each line is taxed on its value rounded to the currency, and its tax rounded
      // the same way, as the server does; summing unrounded figures put the screen a
      // cent away from the saved invoice.
      const { taxable: net, tax: onLine } = lineAmounts(
        {
          quantity: lineQty,
          rate: lineRate,
          discount: lineDisc,
          taxPercent: lineTaxPct,
        },
        bookPlaces,
      );

      if (net > 0) {
        gross += lineQty * lineRate;
        discount += lineDisc;
        taxed += net;
        tax += onLine;
      }
    }

    const safeGross = Number.isFinite(gross) ? gross : 0;
    const safeDiscount = Number.isFinite(discount) ? discount : 0;
    // The lines as taxed, each rounded, rather than gross less discount unrounded.
    const taxable = Number.isFinite(taxed) ? taxed : 0;

    return {
      gross: safeGross,
      discount: safeDiscount,
      tax,
      taxable,
      total: taxable + tax,
    };
  }, [lines, enableDiscount, taxOn, bookPlaces]);

  // Rounded as the server rounds it - to the firm's unit, then to the currency - with
  // what rounding moved it by set out as the round off.
  const unrounded = useMemo(() => {
    const raw = totals.total + additionalLedgersTotal;
    return Number.isFinite(raw) ? Math.max(0, raw) : 0;
  }, [totals.total, additionalLedgersTotal]);
  const grandTotal = roundTotal(unrounded, roundTo, bookPlaces);
  const roundOff = roundMoney(grandTotal - unrounded);

  // What the customer is paying now, or being refunded on a return. Blank is the whole
  // bill for cash or online and nothing on account; more than the bill is cash tendered,
  // and only the bill is received - the rest is change.
  const typedPaid = paidAmount.trim() === '' ? null : Number(paidAmount);
  const paidInFull =
    grandTotal > 0 &&
    (typedPaid === null
      ? paymentMode !== SalesPaymentMode.credit
      : Number.isFinite(typedPaid) && typedPaid >= grandTotal);
  const effectivePaid = useMemo(() => {
    if (paidInFull) return grandTotal;
    return typedPaid !== null && Number.isFinite(typedPaid) ? Math.max(0, typedPaid) : 0;
  }, [paidInFull, grandTotal, typedPaid]);

  // Where the customer stands once this document is posted: what they owed, plus the part
  // of this bill they are not paying now - or less the part of this return not refunded.
  const balanceAfter =
    prevBalance + (isReturn(kind) ? -1 : 1) * (grandTotal - effectivePaid);

  // The firm's credit-limit rule: ignored, a warning, or a refusal when the sale posts.
  const policies = useQuery<FirmPolicies, ApiError>({
    queryKey: ['firm-policies'],
    queryFn: getPolicies,
    staleTime: 60 * 1000,
  });
  const creditRule = policies.data?.creditLimit ?? CreditLimitPolicy.warn;

  // How far past their credit limit the unpaid part of this bill takes them, if it does.
  const overLimitBy = useMemo(() => {
    const limit = account.data?.creditLimit;
    if (limit === null || limit === undefined || isReturn(kind)) return 0;
    if (creditRule === CreditLimitPolicy.ignore) return 0;
    const unpaid = Math.max(0, grandTotal - effectivePaid);
    const ownOutstanding =
      editing && editing.header.status === SalesInvoiceStatus.posted
        ? Math.max(0, editing.header.total - editing.amountReceived)
        : 0;
    const after = (account.data?.outstanding ?? 0) - ownOutstanding + unpaid;
    return roundMoney(after - limit) > 0 ? after - limit : 0;
  }, [account.data, kind, grandTotal, effectivePaid, editing, creditRule]);

  // Cash handed over beyond the bill comes back as change: the amount paid is the one
  // box, and more than the bill typed into it is what was tendered.
  const changeBack = useMemo(() => {
    const tendered = typedPaid !== null && typedPaid > grandTotal ? typedPaid : 0;
    if (!Number.isFinite(tendered) || tendered <= 0) return 0;
    return Math.max(0, tendered - effectivePaid);
  }, [typedPaid, grandTotal, effectivePaid]);

  /** Sells from another warehouse, whose shelf holds other batches and other units. */
  const moveTo = (id: string): void => {
    setWarehouseId(id);

    if (id === warehouseId || isReturn(kind) || delivered) return;

    setLines((current) =>
      current.map((line) => ({
        ...line,
        batchNumber: '',
        expiresOn: '',
        serialNumbers: [],
      })),
    );
  };

  // ---- Loading from another document, found by its number.
  const referenceSources: readonly ReferenceSource[] = isReturn(kind)
    ? [
        {
          key: 'salesInvoice',
          label: t('references.salesInvoice'),
          right: 'sales:invoice',
          list: (search) => postedSales(search),
        },
      ]
    : [
        ...[
          {
            key: 'quotation',
            kind: SalesOrderKind.quotation,
            label: t('references.quotation'),
            right: 'sales:quotation',
          },
          {
            key: 'salesOrder',
            kind: SalesOrderKind.order,
            label: t('references.salesOrder'),
            right: 'sales:order',
          },
        ].map((source): ReferenceSource => ({
          key: source.key,
          label: source.label,
          right: source.right,
          list: (search) => openSalesOrders(source.kind, t('sales.draft'), search),
        })),
        {
          key: 'purchase',
          label: t('references.purchase'),
          right: 'purchase:invoice',
          list: (search) => postedPurchases(search),
        },
        {
          key: 'deliveryNote',
          label: t('references.deliveryNote'),
          right: 'sales:delivery-note',
          list: () => unbilledNotes(StockDocumentType.deliveryNote),
        },
      ];

  /** The tax mode another document was made in, as this screen knows the three of them. */
  const modeLike = (mode: number, taxes = taxOn): 'NT' | 'TAX' | 'GST' => {
    if (!taxes || mode === TaxMode.nonTax) return 'NT';
    if (taxMode !== 'NT') return taxMode;

    return settings.defaultTaxMode === 'GST' ? 'GST' : 'TAX';
  };

  /** Puts the lines another document brings on the screen, in place of those there. */
  const bring = (loaded: readonly DraftLine[]): void => {
    setLines(loaded);
    setLoads((count) => count + 1);
  };

  /** The charges an order quoted, as far as the firm bills them; they go with its first bill. */
  const chargesOf = (order: SalesOrderDetail): readonly AdditionalLedgerItem[] =>
    isPartlyBilled(order.lines)
      ? []
      : order.charges
          .filter(
            (charge) =>
              chargeSetup === undefined ||
              chargeSetup.some((row) => row.ledgerId === charge.ledgerId),
          )
          .map((charge) => ({
            id: Math.random().toString(36).slice(2, 9),
            ledgerId: charge.ledgerId,
            isAddition: charge.isAddition,
            amount: String(charge.amount),
          }));

  /**
   * What a product sells at to a customer under the rate type chosen: what they were last
   * quoted or charged, the batch's own rate, or the master's where there is neither.
   */
  const rateFor = async (
    product: ProductSummary,
    forCustomer: string,
    batch?: { readonly number: string; readonly warehouseId: string },
  ): Promise<number> => {
    const master = masterRate(product, rateType);

    try {
      if ((rateType === 'lastQuotation' || rateType === 'customerRate') && forCustomer) {
        const hints = await getSalesRateHints(forCustomer, product.id);
        const hint = rateType === 'lastQuotation' ? hints.lastQuotation : hints.lastSale;

        return hint?.rate ?? master;
      }

      if (rateType === 'batch' && batch?.number) {
        const batches = await fetchProductBatches(product.id, batch.warehouseId, true);

        return (
          batches.find((row) => row.batchNumber === batch.number)?.sellingRate || master
        );
      }
    } catch {
      // Not to be had; the master's rate stands.
    }

    return master;
  };

  const productOf = (id: string): ProductSummary | undefined =>
    (products.data ?? []).find((candidate) => candidate.id === id);

  const loadReference = async (sourceKey: string, id: string): Promise<void> => {
    if (sourceKey === 'salesInvoice') {
      const invoice = await getSalesInvoice(id);
      const left = leftToReturn(invoice.lines, bookPlaces);

      if (left.length === 0) {
        throw new Error(t('references.allCameBack', { number: invoice.header.number }));
      }

      setSource(null);
      setCustomerId(invoice.customerLedgerId);
      setWarehouseId(invoice.warehouseId);
      setReturnsInvoiceId(id);
      setReference(invoice.header.number);
      setTaxMode(modeLike(invoice.mode, taxOn || invoice.header.tax !== 0));
      bring(
        left.map((line) => ({ ...linesFrom(line, bookPlaces), ...discountOf(line) })),
      );
      return;
    }

    if (sourceKey === 'purchase') {
      // What was bought, at what it sells for rather than at what it cost.
      const purchase = await getPurchaseInvoice(id);
      const loaded = await Promise.all(
        purchase.lines.map(async (line) => {
          const product = productOf(line.productId);
          const rate = product ? await rateFor(product, customerId) : line.rate;
          const tax = taxOn ? lineTaxRate(taxMode, product, settings.defaultTaxRate) : 0;

          return {
            ...emptyLine,
            productId: line.productId,
            quantity: String(line.quantity),
            rate: String(rate),
            inclusiveRate: inclusiveText(rate, tax, bookPlaces),
            taxPercentage: String(tax),
          };
        }),
      );

      setSource(null);
      setReference(purchase.header.number);
      bring(loaded);
      return;
    }

    if (sourceKey === 'deliveryNote') {
      const note = await getStockDocument(id);
      const noteCustomer = note.partyLedgerId ?? '';
      // Filled from an order, it is billed at what the order agreed.
      const order = await salesOrderNamed(note.referenceNumber, noteCustomer);
      const mode = order ? modeLike(order.mode) : taxMode;
      const loaded = await Promise.all(
        note.lines.map(async (line) => {
          const product = productOf(line.productId);
          const agreed =
            order && agreedFor(order.lines, line.productId, line.quantity, bookPlaces);
          const rate =
            agreed?.rate ??
            (product
              ? await rateFor(product, noteCustomer, {
                  number: line.batchNumber ?? '',
                  warehouseId: note.warehouseId,
                })
              : line.rate);
          const tax =
            !taxOn || mode === 'NT'
              ? 0
              : (agreed?.taxPercentage ??
                lineTaxRate(mode, product, settings.defaultTaxRate));

          return {
            ...emptyLine,
            productId: line.productId,
            quantity: String(line.quantity),
            rate: String(rate),
            inclusiveRate: inclusiveText(rate, tax, bookPlaces),
            taxPercentage: String(tax),
            discount: String(agreed?.discount ?? 0),
            batchNumber: line.batchNumber ?? '',
            expiresOn: line.expiresOn ?? '',
            serialNumbers: line.serialNumbers ?? [],
          };
        }),
      );

      setSource({
        kind: 'deliveryNote',
        id,
        number: note.number,
        customerId: noteCustomer,
      });
      setCustomerId(noteCustomer);
      setWarehouseId(note.warehouseId);
      setReference(note.number);
      setTaxMode(mode);
      if (order) setAdditionalLedgers(chargesOf(order));
      bring(loaded);
      return;
    }

    const order = await getSalesOrder(id);
    const { number, status } = order.header;
    const quoted = sourceKey === 'quotation';

    // An offer can be sold from before it is marked accepted. An order cannot: until it is
    // confirmed there is nothing for the sale to take its goods off.
    if (!quoted && status === OrderStatus.draft) {
      throw new Error(t('references.confirmFirst', { number }));
    }

    const left = leftToBill(order.lines, bookPlaces);

    if (left.length === 0) {
      throw new Error(
        order.lines.some((line) => line.outstandingQuantity > 0)
          ? t('references.goneOnNote', { number })
          : t('references.nothingLeft', { number }),
      );
    }

    const mode = modeLike(order.mode);

    setSource(
      status === OrderStatus.confirmed
        ? {
            kind: quoted ? 'quotation' : 'salesOrder',
            id,
            number,
            customerId: order.customerLedgerId,
          }
        : null,
    );
    setCustomerId(order.customerLedgerId);
    setWarehouseId(order.warehouseId);
    setReference(number);
    setTaxMode(mode);
    setAdditionalLedgers(chargesOf(order));
    bring(
      left.map((line) => {
        const tax = mode === 'NT' ? 0 : line.taxPercentage;

        return {
          ...emptyLine,
          productId: line.productId,
          quantity: trimmed(line.quantity),
          rate: String(line.rate),
          inclusiveRate: inclusiveText(line.rate, tax, bookPlaces),
          taxPercentage: String(tax),
          ...discountOf(line),
        };
      }),
    );
  };

  /** Another customer. What they bring back is from their own sales, not the last one's. */
  const billTo = (id: string): void => {
    setCustomerId(id);
    if (id === customerId) return;

    setReturnsInvoiceId('');
    setFailure(null);
  };

  /** The sale a return is against. Until a line is entered, what is left of it is what comes back. */
  const returnAgainst = (id: string): void => {
    setReturnsInvoiceId(id);
    setFailure(null);

    if (!id || lines.some((line) => line.productId)) return;

    loadReference('salesInvoice', id).catch((problem: unknown) =>
      setFailure(problem instanceof Error ? problem.message : t('references.loadFailed')),
    );
  };

  // A product chosen from the list Add item opens, for the line still without one:
  // chosen by that line itself, so it starts at the rate and tax its own picker gives.
  const [pickFor, setPickFor] = useState<PickRequest | null>(null);

  // One item, one line; one empty line at a time.
  const guards = useLineGuards<DraftLine>({
    lines,
    setLines,
    blank: () => ({
      ...emptyLine,
      taxPercentage: String(modeTaxRate(taxMode, settings.defaultTaxRate)),
    }),
    attend: lineAttention.attend,
    choose: (index, productId) => setPickFor({ index, productId, nonce: Date.now() }),
    productOptions,
  });
  const change = (index: number, patch: Partial<DraftLine>): void =>
    guards.change(index, keepingItsShare(lines[index], patch, bookPlaces));

  /** A new, empty line at the foot, with the cursor in its product. */
  const addLine = (): void => {
    setLines((previous) => [
      ...previous,
      {
        ...emptyLine,
        taxPercentage: String(modeTaxRate(taxMode, settings.defaultTaxRate)),
      },
    ]);
    lineAttention.attend('last', { focus: true });
  };

  /** Makes one line into several, each out of a batch of its own. */
  const splitLine = (index: number, shares: readonly BatchShare[]): void =>
    setLines((previous) =>
      previous.flatMap((line, at) => {
        if (at !== index) return [line];

        // What is charged for is taken first, and what is left over is the free units.
        let toCharge = Number(line.quantity) || 0;
        const charged = shares.map((share) => {
          const part = Math.min(toCharge, share.quantity);
          toCharge -= part;
          return part;
        });
        const discounts = shareAmount(Number(line.discount) || 0, charged);

        return shares.map((share, part) => ({
          ...line,
          batchNumber: share.batchNumber,
          expiresOn: share.expiresOn,
          quantity: trimmed(charged[part] ?? 0),
          freeQuantity: trimmed(share.quantity - (charged[part] ?? 0)),
          discount: String(discounts[part] ?? 0),
          serialNumbers: share.serialNumbers,
        }));
      }),
    );

  const serialsOn = settings.enableSerialNumbers;

  /** Adds one unit of a product to the invoice, with its serial number if it has one. */
  const addScanned = (
    found: ProductSummary,
    serial: string | null,
    batchNumber = '',
  ): void => {
    const defaultTax = lineTaxRate(taxMode, found, settings.defaultTaxRate);
    const baseRate = masterRate(found, rateType);
    const incRate = inclusiveText(baseRate, defaultTax, bookPlaces);

    // A unit out of another batch cannot join a line that takes this one.
    const existingIndex = lines.findIndex(
      (l) =>
        l.productId === found.id &&
        (batchNumber === '' || l.batchNumber === '' || l.batchNumber === batchNumber),
    );
    const existing = existingIndex >= 0 ? lines[existingIndex] : undefined;

    if (existing && serial && existing.serialNumbers.includes(serial)) {
      setBarcodeNotice(t('serials.alreadyChosen', { number: serial }));
    } else if (existingIndex >= 0 && existing) {
      // One more of what is already on the invoice. A scanned unit joins its line's
      // serials, and the quantity only grows when every unit counted already has one,
      // so scanning the boxes of a line typed as "3" names those three.
      const serialNumbers = serial
        ? [...existing.serialNumbers, serial]
        : existing.serialNumbers;
      const counted = Number(existing.quantity || '0');
      const nextQty =
        serial && serialNumbers.length <= unitsOf(existing) ? counted : counted + 1;

      change(existingIndex, {
        quantity: String(nextQty),
        serialNumbers,
        ...(batchNumber && existing.batchNumber === '' ? { batchNumber } : {}),
      });
      lineAttention.attend(existingIndex);
      setBarcodeNotice(`${found.code}${serial ? ` · ${serial}` : ''} (Qty: ${nextQty})`);
    } else {
      const emptyIndex = lines.findIndex((l) => !l.productId);
      const newLine: DraftLine = {
        productId: found.id,
        quantity: '1',
        freeQuantity: '0',
        rate: String(baseRate),
        inclusiveRate: incRate,
        taxPercentage: String(defaultTax),
        discount: '0',
        batchNumber,
        expiresOn: '',
        serialNumbers: serial ? [serial] : [],
      };
      if (emptyIndex >= 0) {
        setLines((prev) => prev.map((l, idx) => (idx === emptyIndex ? newLine : l)));
        lineAttention.attend(emptyIndex);
      } else {
        setLines((prev) => [...prev, newLine]);
        lineAttention.attend('last');
      }
      setBarcodeNotice(
        `${t('sales.scanProductSuccess')}: ${found.code}${serial ? ` · ${serial}` : ''}`,
      );
    }

    setBarcodeInput('');
    window.setTimeout(() => setBarcodeNotice(null), 3000);
  };

  /*
    What a scan finds, most exact first.

    A product's own code; then, where the firm tracks serial numbers, a unit on the
    shelf whose number it is - which picks the product and the unit together, so
    scanning an IMEI is one action instead of choosing a phone and then choosing which
    one; then the server's own search, which also matches the product's barcodes. The
    old match took the first product whose name merely contained what was scanned, so
    a scan of "A4" could add whatever product happened to mention A4.
  */
  const handleBarcodeScan = async (scannedCode: string): Promise<void> => {
    const code = scannedCode.trim();
    if (!code) return;

    const all = products.data ?? [];
    const byCode = all.find((p) => p.code.toLowerCase() === code.toLowerCase());

    if (byCode) {
      addScanned(byCode, null);
      return;
    }

    if (serialsOn && !isReturn(kind)) {
      try {
        const units = await findSerial(code);
        const unit = units.find(
          (candidate) =>
            (candidate.status === SerialStatus.inStock ||
              candidate.status === SerialStatus.returnedFromCustomer) &&
            (warehouseId === '' || candidate.warehouseId === warehouseId),
        );
        const product = unit ? all.find((p) => p.id === unit.productId) : undefined;

        if (unit && product) {
          addScanned(product, unit.number, unit.batchNumber ?? '');
          return;
        }

        if (units.length > 0) {
          setBarcodeNotice(t('serials.notOnShelf', { number: code }));
          window.setTimeout(() => setBarcodeNotice(null), 3000);
          return;
        }
      } catch {
        // Not a serial number the server knows; fall through to the product search.
      }
    }

    try {
      const matches = await listProducts(code, '', false);
      const only = matches.length === 1 ? matches[0] : undefined;
      const product = only ? (all.find((p) => p.id === only.id) ?? only) : undefined;

      if (product) {
        addScanned(product, null);
        return;
      }
    } catch {
      // Fall through to "not found".
    }

    setBarcodeNotice(t('sales.scanProductNotFound'));
    window.setTimeout(() => setBarcodeNotice(null), 3000);
  };

  const handleTaxModeChange = (newMode: 'NT' | 'TAX' | 'GST'): void => {
    setTaxMode(newMode);
    setLines((prev) =>
      prev.map((l) => {
        const newTaxPct = lineTaxRate(
          newMode,
          (products.data ?? []).find((product) => product.id === l.productId),
          settings.defaultTaxRate,
        );
        const updated = { ...l, taxPercentage: String(newTaxPct) };
        if (reverseCalc && l.inclusiveRate) {
          const inc = Number(l.inclusiveRate);
          if (Number.isFinite(inc) && inc > 0) {
            updated.rate = (inc / (1 + newTaxPct / 100)).toFixed(4);
          }
        } else if (!reverseCalc && l.rate) {
          const r = Number(l.rate);
          if (Number.isFinite(r) && r > 0) {
            updated.inclusiveRate = inclusiveText(r, newTaxPct, bookPlaces);
          }
        }
        return updated;
      }),
    );
  };

  const handleRateTypeChange = (newRateType: SalesRateType): void => {
    setRateType(newRateType);
    setLines((prev) =>
      prev.map((l) => {
        if (!l.productId) return l;
        const prod = products.data?.find((p) => p.id === l.productId);
        if (!prod) return l;
        const baseRate = masterRate(prod, newRateType);
        const taxPct = Number(l.taxPercentage || 0);
        return {
          ...l,
          rate: String(baseRate),
          inclusiveRate: inclusiveText(baseRate, taxPct, bookPlaces),
        };
      }),
    );
  };

  // A card, online or credit sale is billed to somebody the firm can name - not the
  // walk-in account - where Settings › Sales asks for it: a card slip, a transfer or a
  // debt with nobody's name on it cannot be traced back to anyone.
  const namedCustomerWanted =
    settings.namedCustomerForNonCash !== false &&
    !isReturn(kind) &&
    paymentMode !== SalesPaymentMode.cash &&
    isWalkIn;
  const namedCustomerProblem = namedCustomerWanted
    ? t('sales.namedCustomerRequired', { mode: paymentModeLabel(paymentMode, t) })
    : null;
  // Paid online, it says how, where the firm has said which ways there are.
  const onlineTypeProblem =
    onlineOn && onlineChoices.length > 0 && onlineType === ''
      ? t('sales.onlineTypeRequired')
      : null;

  const { errors, submit } = useValidation<{
    date: string;
    customerId: string;
    warehouseId: string;
  }>((values) =>
    collect({
      date: required(values.date, t('sales.dateRequired')),
      customerId:
        required(values.customerId, t('sales.customerRequired')) ?? namedCustomerProblem,
      warehouseId: required(values.warehouseId, t('sales.warehouseRequired')),
      onlineType: onlineTypeProblem,
      lines: lines.some((line) => line.productId) ? null : t('sales.linesRequired'),
    }),
  );

  const lineErrors = useMemo(
    () =>
      lines.map((line) =>
        collect({
          quantity: line.productId
            ? numeric(line.quantity, t('sales.quantityInvalid'), {
                // A line may be free altogether: one of these with every two of those.
                min: Number(line.freeQuantity) > 0 ? 0 : 0.000001,
              })
            : null,
          freeQuantity: line.productId
            ? numeric(line.freeQuantity ?? '', t('sales.freeQuantityInvalid'), { min: 0 })
            : null,
          rate: line.productId
            ? numeric(line.rate, t('sales.rateInvalid'), { min: 0 })
            : null,
          taxPercentage: numeric(line.taxPercentage, t('sales.taxInvalid'), {
            min: 0,
            max: 100,
          }),
        }),
      ),
    [lines, t],
  );

  /**
   * Saves the document. Posting is the default - a sale saved is a sale made - and a
   * draft is the exception somebody asks for; `print` opens the posted copy to print.
   */
  const save = async (post: boolean, print = false): Promise<void> => {
    setFailure(null);
    if (
      !submit({ date, customerId, warehouseId }) ||
      lineErrors.some((line) => Object.keys(line).length > 0)
    ) {
      return;
    }

    const unfilled = lineWithoutQuantity(lines, (line) => unitsOf(line) > 0);

    if (unfilled >= 0) {
      setFailure(
        t('stock.quantityMissing', {
          product: codeOf(products.data, lines[unfilled]?.productId),
        }),
      );
      lineAttention.attend(unfilled, { focus: 'quantity' });
      return;
    }

    // What was paid with the sale, or handed back with the return. In full is sent as such,
    // so the server takes the figure from its own rounded total rather than this screen's
    // arithmetic.
    const payment = {
      amountReceived: paidInFull ? 0 : roundMoney(effectivePaid),
      paidInFull,
      receivedIntoLedgerId:
        paidInFull || effectivePaid > 0 ? receivingAccountId || null : null,
      paymentReference: paymentReference.trim() || null,
    };

    if (payment.receivedIntoLedgerId === null && (paidInFull || effectivePaid > 0)) {
      setFailure(t('sales.noReceivingAccount'));
      return;
    }

    setBusy(true);

    try {
      const payload: readonly SalesLineInput[] = lines
        .filter((line) => line.productId)
        .map((line) => ({
          productId: line.productId,
          quantity: Number(line.quantity),
          freeQuantity: Number(line.freeQuantity || 0),
          rate: Number(line.rate || 0),
          taxPercentage: taxOn ? Number(line.taxPercentage || 0) : 0,
          discount: enableDiscount ? Number(line.discount || 0) : 0,
          batchNumber: line.batchNumber || null,
          serialNumbers: line.serialNumbers,
        }));

      // A blank reference takes the invoice's own number, as the firm asked: the
      // number the server's series will issue, never one made up on this screen.
      const finalReference = reference.trim() || (editing ? '' : nextNumber || '');

      // The additional ledgers with an amount, as the server's charges.
      const chargesPayload: readonly SalesChargeInput[] = activeCharges
        .filter((row) => row.ledgerId !== '' && Number(row.amount) > 0)
        .map((row) => ({
          ledgerId: row.ledgerId,
          amount: Number(row.amount),
        }));

      const input = {
        date,
        customerLedgerId: customerId,
        warehouseId,
        lines: payload,
        kind,
        returnsInvoiceId: isReturn(kind) && returnsInvoiceId ? returnsInvoiceId : null,
        salesOrderId: billedOrder?.id ?? null,
        deliveryNoteId: billedNote?.id ?? null,
        referenceNumber: finalReference || null,
        narration: narration.trim() || null,
        // The name typed for a walk-in customer; a named one's bill carries their own.
        billingName: isWalkIn && showBillingName ? billingName.trim() || null : null,
        billingMobile: isWalkIn && showBillingName ? billingMobile.trim() || null : null,
        billingAddress:
          isWalkIn && showBillingName ? billingAddress.trim() || null : null,
        areaId: areaId || null,
        routeId: routeId || null,
        driverLedgerId: enableDriver
          ? driverId || null
          : (editing?.driverLedgerId ?? null),
        agentLedgerId: enableAgent ? agentId || null : (editing?.agentLedgerId ?? null),
        onlinePaymentType: onlineOn ? onlineType.trim() || null : null,
        roundTo,
        charges: chargesPayload,
        // Non-tax is the exception somebody chooses, so it is the one sent; otherwise
        // the server takes the mode from the firm's regime, or keeps the document's.
        mode:
          taxMode === 'NT'
            ? TaxMode.nonTax
            : editing && editing.mode !== TaxMode.nonTax
              ? editing.mode
              : editing
                ? TaxMode.tax
                : null,
        paymentMode,
        // Not asked for, nobody is named: the sale is the user's who entered it. A
        // corrected sale keeps whoever it named.
        salesmanLedgerId: pickSalesmen
          ? employeeId(salesman)
          : (editing?.salesmanLedgerId ?? null),
        billingManLedgerId: pickSalesmen
          ? employeeId(billingman)
          : (editing?.billingManLedgerId ?? null),
        ...payment,
      };

      if (editing) {
        const header = await updateSalesInvoice(editing.header.salesInvoiceId, {
          ...input,
          post,
          reason: editReason.trim() || null,
        });

        finish();

        if (isHeldForApproval(header)) {
          onSaved(t('approvals.heldNotice', { number: header.documentNumber }));
          return;
        }

        onSaved(
          post && editing.header.status !== SalesInvoiceStatus.posted
            ? t('sales.savedPostedNotice', { number: header.number })
            : t('sales.updatedNotice', { number: header.number }),
          print ? header.salesInvoiceId : undefined,
        );
        return;
      }

      const header = await createSalesInvoice({ ...input, post });

      finish();
      onSaved(
        post
          ? t('sales.savedPostedNotice', { number: header.number })
          : t('sales.savedNotice', { number: header.number }),
        print ? header.salesInvoiceId : undefined,
      );
    } catch (failure) {
      const api = failure as ApiError;
      setFailure(api.detail || api.code);
    } finally {
      setBusy(false);
    }
  };

  const documentTitle = editing
    ? t('sales.editDocument', { number: editing.header.number })
    : isReturn(kind)
      ? t('sales.newReturn')
      : t('sales.newInvoice');
  const totalLabel = isReturn(kind) ? t('invoice.returnTotal') : t('invoice.grandTotal');
  const paidNowLabel = isReturn(kind) ? t('sales.refundedNow') : t('sales.receivedNow');
  const draftAllowed =
    editing?.header.status !== SalesInvoiceStatus.posted &&
    ((settings.allowSaveDraft !== false && !directSave) || editing !== undefined);
  const itemCount = lines.filter((line) => line.productId !== '').length;
  // What the lines add up to, column by column, for the row of totals under them.
  const lineSums = lines.reduce(
    (sums, line) => {
      if (line.productId === '') return sums;
      const add = (value: string | undefined): number =>
        Number.isFinite(Number(value || 0)) ? Number(value || 0) : 0;
      return {
        quantity: sums.quantity + add(line.quantity),
        free: sums.free + add(line.freeQuantity),
        rate: sums.rate + add(reverseCalc ? line.inclusiveRate : line.rate),
      };
    },
    { quantity: 0, free: 0, rate: 0 },
  );

  // Who the bill is for, as the list of held bills names it.
  const partyName =
    (isWalkIn && billingName.trim()) || selectedCustomer?.name || t('invoice.noCustomer');

  holdNow.current = (): boolean => {
    if (!holdable || itemCount === 0) return false;

    const kept = holdSale<SaleDraft>({
      ...(heldId.current ? { id: heldId.current } : {}),
      kind,
      party: partyName,
      items: itemCount,
      total: grandTotal,
      draft: {
        date,
        customerId,
        warehouseId,
        reference,
        returnsInvoiceId,
        paymentMode,
        onlineType,
        salesman,
        billingman,
        taxMode,
        rateType,
        narration,
        billingName,
        billingMobile,
        billingAddress,
        areaId,
        routeId,
        driverId,
        agentId,
        paidAmount,
        paymentReference,
        additionalLedgers,
        lines,
        source,
      },
    });
    heldId.current = kept.id;

    return true;
  };

  /** Puts the bill on hold - Hold, or Alt+H - and closes the window for the next one. */
  const hold = (): void => {
    if (finished.current || !holdNow.current()) return;
    finished.current = true;
    onHeld(t('sales.heldNotice'));
  };

  // The ledgers' boxes, in the rates card or - where the firm keeps them there - in
  // the bill card among its figures.
  const chargeList = (
    <AdditionalLedgerList
      carried={additionalLedgers}
      setup={chargeSetup}
      nonTax={taxMode === 'NT'}
      ledgers={ledgers.data ?? []}
      allConfigured
      onAmount={setChargeAmount}
      onRemove={(ledgerId) =>
        setAdditionalLedgers((rows) => rows.filter((row) => row.ledgerId !== ledgerId))
      }
    />
  );
  const chargesInCard = showCharges && !chargesInBill;

  const saveOnly: InvoiceAction = {
    label: busy && !mayPrint ? t('common.saving') : t('sales.save'),
    onClick: () => void save(true),
    shortcut: 'save',
    disabled: busy,
  };
  const ratesCard = rateChange || taxOn || chargesInCard;

  return (
    <InvoiceWindow
      title={documentTitle}
      onClose={close}
      dirty={!editing && (itemCount > 0 || narration.trim() !== '')}
      holdsOnLeave={holdable}
      {...(holdable && itemCount > 0 ? { onHold: hold } : {})}
    >
      <InvoiceHeader
        icon={<IconDocument className="size-5" />}
        title={documentTitle}
        subtitle={
          editing
            ? t('invoice.editing', { number: editing.header.number })
            : held
              ? t('sales.resumedFrom', { time: timeOfSale(held.heldAt) })
              : isReturn(kind)
                ? t('invoice.newSalesReturn')
                : t('invoice.newSales')
        }
        source={
          billedNote
            ? {
                label: `${t('references.deliveryNote')} ${billedNote.number}`,
                meaning: t('references.billsNote', { number: billedNote.number }),
              }
            : billedOrder
              ? {
                  label: `${t(`references.${billedOrder.kind}`)} ${billedOrder.number}`,
                  meaning: t('references.takesOrder', { number: billedOrder.number }),
                  onRemove: () => setSource(null),
                  removeLabel: t('references.unlink', { number: billedOrder.number }),
                }
              : undefined
        }
      />

      <InvoiceBody>
        {failure && (
          <p role="alert" className="alert-error">
            {failure}
          </p>
        )}
        {editing && editing.header.status === SalesInvoiceStatus.posted && (
          <PostedEditBar
            hint={t('sales.editPostedHint')}
            label={t('sales.editReason')}
            reason={editReason}
            onReason={setEditReason}
          />
        )}

        <InvoiceCard>
          {/* Who, when, how they pay and the number; whatever else the firm turned on
              in Settings › Sales; and, at the end of the row, the box a scanner types
              into. The narration and the billing name are with the customer's details
              at the foot, and Load from is in the bar along the very bottom. */}
          <InvoiceFields>
            <div
              className="invoice-party"
              data-party-field
              {...shortcutProps('customer')}
            >
              <FormField
                label={t('sales.customer')}
                required
                error={errors['customerId'] ?? namedCustomerProblem ?? undefined}
              >
                <QuickAdd kind="customer" onCreated={billTo}>
                  <SearchSelect
                    value={customerId}
                    onChange={billTo}
                    options={(customers.data ?? []).map((customer) => ({
                      value: customer.customerId,
                      ...partyOption(customer),
                      ...(customer.contact.mobileNumber
                        ? { detail: customer.contact.mobileNumber }
                        : {}),
                    }))}
                    invalid={
                      errors['customerId'] !== undefined || namedCustomerProblem !== null
                    }
                    label={t('sales.customer')}
                    placeholder={`${t('sales.chooseCustomer')} (F2)`}
                  />
                </QuickAdd>
              </FormField>
            </div>

            <DateField
              label={t('sales.date')}
              required
              value={date}
              onChange={setDate}
              error={errors['date']}
            />

            <SelectField<number>
              label={t('sales.paymentMode')}
              value={paymentMode}
              onChange={(val) => {
                modeChosen.current = true;
                setPaymentMode(Number(val));
              }}
              options={[
                { value: SalesPaymentMode.cash, label: t('paymentModes.cash') },
                { value: SalesPaymentMode.card, label: t('paymentModes.card') },
                { value: SalesPaymentMode.online, label: t('paymentModes.online') },
                { value: SalesPaymentMode.credit, label: t('paymentModes.credit') },
              ]}
            />

            {/* Paid online: which of the firm's ways - beside the mode it belongs to. */}
            {onlineOn && onlineChoices.length > 0 && (
              <SelectField<string>
                label={t('sales.onlineType')}
                required
                value={onlineType}
                onChange={setOnlineType}
                error={errors['onlineType']}
                options={[
                  ...(onlineType === ''
                    ? [{ value: '', label: t('sales.chooseOnlineType') }]
                    : []),
                  ...onlineChoices.map((type) => ({
                    value: type.name,
                    label: type.name,
                  })),
                ]}
              />
            )}

            <TextField
              label={isReturn(kind) ? t('sales.returnNo') : t('sales.invoiceNo')}
              value={nextInvoiceNo}
              disabled
              onChange={() => {}}
            />
            {showReference && (
              <TextField
                label={t('sales.referenceNo')}
                value={reference}
                onChange={setReference}
                placeholder={nextNumber ?? ''}
              />
            )}
            {godownsOn && (
              <FormField
                label={t('sales.warehouse')}
                required
                error={errors['warehouseId']}
                className="invoice-pick"
              >
                <QuickAdd kind="warehouse" onCreated={moveTo}>
                  <SearchSelect
                    value={warehouseId}
                    onChange={moveTo}
                    options={(warehouses.data ?? []).map((warehouse) => ({
                      value: warehouse.id,
                      label: warehouse.name,
                      detail: warehouse.code,
                      ...(warehouse.isDefault
                        ? { meta: t('settings.masterDefault') }
                        : {}),
                    }))}
                    invalid={errors['warehouseId'] !== undefined}
                    label={t('sales.warehouse')}
                    placeholder={t('sales.chooseWarehouse')}
                  />
                </QuickAdd>
              </FormField>
            )}

            {pickSalesmen && (
              <>
                <FormField label={t('sales.salesman')} className="invoice-pick">
                  <QuickAdd kind="employee" onCreated={setSalesman}>
                    <SearchSelect
                      value={employeeId(salesman) ?? ''}
                      onChange={setSalesman}
                      options={employeeOptions}
                      clearable
                      label={t('sales.salesman')}
                      placeholder={
                        employees.length === 0
                          ? t('sales.noEmployees')
                          : t('common.choose')
                      }
                    />
                  </QuickAdd>
                </FormField>
                <FormField label={t('sales.billingman')} className="invoice-pick">
                  <QuickAdd kind="employee" onCreated={setBillingman}>
                    <SearchSelect
                      value={employeeId(billingman) ?? ''}
                      onChange={setBillingman}
                      options={employeeOptions}
                      clearable
                      label={t('sales.billingman')}
                      placeholder={
                        employees.length === 0
                          ? t('sales.noEmployees')
                          : t('common.choose')
                      }
                    />
                  </QuickAdd>
                </FormField>
              </>
            )}

            {isReturn(kind) && (
              <FormField label={t('sales.againstInvoice')} className="invoice-pick">
                <DocumentSelect
                  name={['sales-invoices', 'returnable', customerId]}
                  value={returnsInvoiceId}
                  onChange={returnAgainst}
                  clearable
                  disabled={customerId === ''}
                  label={t('sales.againstInvoice')}
                  placeholder={t('sales.noInvoice')}
                  list={async (search) =>
                    (await postedSales(search, customerId)).map(invoiceChoice)
                  }
                  chosen={
                    returned.data && {
                      value: returnsInvoiceId,
                      label: returned.data.header.number,
                      detail: returned.data.date,
                    }
                  }
                />
              </FormField>
            )}

            {/* At the end of its row, however many fields come before it. */}
            {showScan && (
              <div className="invoice-scan" {...shortcutProps('scan')}>
                <ScanField
                  value={barcodeInput}
                  onChange={setBarcodeInput}
                  onScan={() => void handleBarcodeScan(barcodeInput)}
                  label={t('invoice.scanLabel')}
                  placeholder={`${t('sales.barcodePlaceholder')} (F4)`}
                  notice={
                    barcodeNotice && (
                      <span
                        role="status"
                        className="font-medium text-brand-700 dark:text-brand-300"
                      >
                        {barcodeNotice}
                      </span>
                    )
                  }
                />
              </div>
            )}
          </InvoiceFields>
        </InvoiceCard>

        {/* The lines take whatever height the party and the money leave. Their
            columns are the user's to choose, remembered in this browser; on a phone
            each line is a card of its own. */}
        <InvoiceCard
          fill
          icon={<IconBox className="size-5" />}
          title={t('invoice.items')}
          meta={t('invoice.itemCount', { count: itemCount })}
          actions={
            <>
              <button
                type="button"
                onClick={toggleTouchGrid}
                className={clsx(
                  'btn-xs flex items-center gap-1.5 transition-colors max-sm:size-11 max-sm:justify-center max-sm:p-0',
                  showTouchGrid
                    ? 'bg-brand-600 text-white hover:bg-brand-700 dark:hover:bg-brand-500'
                    : 'btn-secondary',
                )}
                title={`${t('sales.touchCatalogTitle')} (${shortcutFor('catalog') || 'Alt+K'})`}
                {...shortcutProps('catalog')}
              >
                <IconGrid className="size-3.5" />
                <span className="hidden sm:inline">{t('sales.touchCatalog')}</span>
              </button>
              <AddLineButton onClick={() => guards.add(addLine)} />
              {guards.dialogs}
              {lineColumns.picker}
            </>
          }
        >
          {errors['lines'] && (
            <p className="field-message-error mb-2">{errors['lines']}</p>
          )}
          <div
            className={clsx(
              'min-w-0',
              showTouchGrid
                ? 'grid grid-cols-1 lg:grid-cols-[minmax(0,1.2fr)_360px] xl:grid-cols-[minmax(0,1.3fr)_440px] 2xl:grid-cols-[minmax(0,1.4fr)_500px] gap-4 items-stretch lg:flex-1 lg:min-h-0'
                : 'lg:flex lg:flex-1 lg:flex-col lg:min-h-0',
            )}
          >
            <div className="min-w-0 flex flex-col lg:flex-1 lg:min-h-0">
              <InvoiceLines>
                <table className="line-table sm:min-w-[40rem] lg:min-w-[46rem]">
                  <thead className="sticky top-0 z-10 bg-surface-2 text-start text-[13px] text-ink-muted">
                    <tr>
                      <LineNumberHeader />
                      <th className="px-3 py-2.5 text-start font-medium">
                        {t('sales.product')}
                      </th>
                      <ProductDetailHeaders shows={lineColumns.shows} labels={t} />
                      <th className="px-2 py-2.5 text-end font-medium">
                        {t('sales.quantity')}
                      </th>
                      {enableFreeQty && lineColumns.shows('freeQuantity') && (
                        <th className="px-2 py-2.5 text-end font-medium">
                          {t('sales.freeQuantity')}
                        </th>
                      )}
                      <th className="px-2 py-2.5 text-end font-medium">
                        {t('sales.rate')}
                        {reverseCalc ? ` (${t('sales.inclusiveRate')})` : ''}
                      </th>
                      {enableDiscount && lineColumns.shows('discount') && (
                        <th className="px-2 py-2.5 text-end font-medium">
                          {t('sales.itemDiscount')}
                        </th>
                      )}
                      {lineColumns.shows('taxPercent') && (
                        <th className="px-2 py-2.5 text-end font-medium">
                          {t('sales.taxPercent')}
                        </th>
                      )}
                      {lineColumns.shows('taxAmount') && (
                        <th className="px-2 py-2.5 text-end font-medium">
                          {t('sales.taxAmount')}
                        </th>
                      )}
                      <th className="px-2 py-2.5 text-end font-medium">
                        {t('sales.net')}
                      </th>
                      {lineColumns.shows('lineTotal') && (
                        <th className="px-2 py-2.5 text-end font-medium">
                          {t('sales.lineTotal')}
                        </th>
                      )}
                      <th className="line-action-column rounded-e-lg" />
                    </tr>
                  </thead>

                  <tbody ref={lineAttention.bodyRef}>
                    {lines.map((line, index) => (
                      <LineRow
                        key={`${loads}-${index}`}
                        number={index + 1}
                        line={line}
                        taxOn={taxOn}
                        delivered={delivered}
                        products={products.data ?? []}
                        productOptions={productOptions}
                        warehouseId={warehouseId}
                        serialDirection={isReturn(kind) ? 'back' : 'out'}
                        returnable={unitsToReturn(returned.data, line.productId)}
                        rateType={rateType}
                        customerId={customerId}
                        modeRate={modeTaxRate(taxMode, settings.defaultTaxRate)}
                        productTax={taxMode === 'TAX'}
                        reverseCalc={reverseCalc}
                        autoBatch={autoBatch}
                        enableFreeQty={enableFreeQty}
                        enableDiscount={enableDiscount}
                        rateLocked={!rateChange}
                        shows={lineColumns.shows}
                        columnCount={
                          4 +
                          lineColumnList.filter(
                            (column) =>
                              column.key !== 'product' &&
                              column.key !== 'quantity' &&
                              lineColumns.shows(column.key),
                          ).length
                        }
                        errors={lineErrors[index] ?? {}}
                        removable={lines.length > 1}
                        picked={pickFor?.index === index ? pickFor : null}
                        onPicked={() => setPickFor(null)}
                        onChange={(patch) => change(index, patch)}
                        takenBatches={lines
                          .filter(
                            (other, at) =>
                              at !== index &&
                              other.productId === line.productId &&
                              other.batchNumber !== '',
                          )
                          .map((other) => other.batchNumber)}
                        onSplit={(shares) => splitLine(index, shares)}
                        onRemove={() =>
                          setLines((previous) => previous.filter((_, at) => at !== index))
                        }
                      />
                    ))}
                  </tbody>
                  <LinesTotalRow
                    label={t('invoice.linesTotal')}
                    span={2 + shownProductDetails(lineColumns.shows)}
                    cells={[
                      {
                        key: 'quantity',
                        label: t('sales.quantity'),
                        value: quantityText(lineSums.quantity),
                      },
                      ...(enableFreeQty && lineColumns.shows('freeQuantity')
                        ? [
                            {
                              key: 'free',
                              label: t('sales.freeQuantity'),
                              value: quantityText(lineSums.free),
                            },
                          ]
                        : []),
                      {
                        key: 'rate',
                        label: t('sales.rate'),
                        value: moneyAlways(lineSums.rate),
                      },
                      ...(enableDiscount && lineColumns.shows('discount')
                        ? [
                            {
                              key: 'discount',
                              label: t('sales.itemDiscount'),
                              value: moneyAlways(totals.discount),
                            },
                          ]
                        : []),
                      ...(lineColumns.shows('taxPercent') ? [{ key: 'taxPercent' }] : []),
                      ...(lineColumns.shows('taxAmount')
                        ? [
                            {
                              key: 'taxAmount',
                              label: t('sales.taxAmount'),
                              value: moneyAlways(totals.tax),
                            },
                          ]
                        : []),
                      {
                        key: 'net',
                        label: t('sales.net'),
                        value: moneyAlways(totals.taxable),
                      },
                      ...(lineColumns.shows('lineTotal')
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
            </div>
            {showTouchGrid && (
              <div className="min-w-0 rounded-xl border border-line bg-surface-2/40 p-3 shadow-2xs flex flex-col h-[480px] lg:h-full lg:max-h-full overflow-hidden">
                <TouchProductGrid
                  products={posProducts}
                  onSelectProduct={(product) => addScanned(product, null)}
                  quantitiesInCart={quantitiesInCart}
                  currency={products.data?.[0]?.currency ?? ''}
                  rateType={rateType}
                  masterRate={masterRate}
                  onHand={onHand}
                  thumbnails={thumbnails}
                />
              </div>
            )}
          </div>
        </InvoiceCard>

        {/* Along the foot: who the bill is for, with the name it is made out to and
            its narration; whatever changes what it comes to - the rate, the tax, the
            additional ledgers - where the firm uses them; the payment, with what it
            leaves owing; and the bill: Total, the ledgers, Round off, Grand total. */}
        <InvoiceFooter>
          <PartyCard
            icon={<IconUser className="size-[18px]" />}
            title={t('invoice.customerDetails')}
            party={selectedCustomer}
            empty={t('invoice.noCustomer')}
            choose={t('invoice.chooseCustomer')}
            money={moneyAlways}
            hideDetails={isWalkIn && showBillingName}
          >
            {showBillingName && selectedCustomer && isWalkIn && (
              // A walk-in customer, typed at the counter: name, mobile and address,
              // printed on the bill.
              <fieldset className="min-w-0 space-y-2">
                <legend className="mb-1 text-[11px] font-bold tracking-wider text-ink-muted uppercase">
                  {t('sales.walkingCustomer')}
                </legend>
                <CompactField label={t('sales.customerName')}>
                  <input
                    value={billingName}
                    maxLength={120}
                    onChange={(event) => setBillingName(event.target.value)}
                    placeholder={t('sales.billingNamePlaceholder')}
                    className="field-input-sm"
                  />
                </CompactField>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <CompactField label={t('customers.mobile')}>
                    <input
                      value={billingMobile}
                      maxLength={20}
                      inputMode="tel"
                      autoComplete="off"
                      onChange={(event) => setBillingMobile(event.target.value)}
                      className="field-input-sm"
                    />
                  </CompactField>
                  <CompactField label={t('customers.address')}>
                    <input
                      value={billingAddress}
                      maxLength={250}
                      onChange={(event) => setBillingAddress(event.target.value)}
                      className="field-input-sm"
                    />
                  </CompactField>
                </div>
              </fieldset>
            )}
            {(areas.length > 0 || routes.length > 0) && (
              <div className="grid grid-cols-2 gap-2">
                <CompactField label={t('sales.area')}>
                  <SearchSelect
                    clearable
                    size="sm"
                    placeholder={t('common.none')}
                    value={areaId}
                    onChange={setAreaId}
                    options={areas.map((area) => ({ value: area.id, label: area.name }))}
                  />
                </CompactField>
                <CompactField label={t('sales.route')}>
                  <SearchSelect
                    clearable
                    size="sm"
                    placeholder={t('common.none')}
                    value={routeId}
                    onChange={setRouteId}
                    options={routes.map((route) => ({
                      value: route.id,
                      label: route.name,
                    }))}
                  />
                </CompactField>
              </div>
            )}
            {(enableDriver || enableAgent) && (
              <div className="grid grid-cols-2 gap-2">
                {enableDriver && (
                  <CompactField label={t('sales.driver')}>
                    <SearchSelect
                      clearable
                      size="sm"
                      label={t('sales.driver')}
                      placeholder={t('common.none')}
                      value={driverId}
                      onChange={(id) => {
                        // Chosen by hand, it stays: the area and route no longer decide it.
                        driverChosen.current = true;
                        driverFollows.current = false;
                        setDriverId(id);
                      }}
                      options={employees.map((employee) => ({
                        value: employee.ledgerId,
                        label: employee.name,
                      }))}
                    />
                  </CompactField>
                )}
                {enableAgent && (
                  <CompactField label={t('sales.agent')}>
                    <SearchSelect
                      clearable
                      size="sm"
                      label={t('sales.agent')}
                      placeholder={t('common.none')}
                      value={agentId}
                      onChange={setAgentId}
                      options={agents.map((agent) => ({
                        value: agent.ledgerId,
                        label: agent.name,
                      }))}
                    />
                  </CompactField>
                )}
              </div>
            )}
            {showNarration && (
              <NarrationInput
                compact
                value={narration}
                onChange={setNarration}
                label={t('invoice.narration')}
              />
            )}
          </PartyCard>

          {ratesCard && (
            <FooterSection
              icon={<IconPercent className="size-[18px]" />}
              title={t('invoice.ratesAndCharges')}
            >
              {(rateChange || taxOn) && (
                <div className="space-y-1.5">
                  {rateChange && (
                    <SelectField<SalesRateType>
                      size="sm"
                      className="field-beside"
                      label={t('sales.salesRateType')}
                      value={rateType}
                      onChange={(val) => handleRateTypeChange(val as SalesRateType)}
                      options={[
                        { value: 'retail', label: t('prefs.rateRetail') },
                        { value: 'wholesale', label: t('prefs.rateWholesale') },
                        { value: 'mrp', label: t('prefs.rateMrp') },
                        { value: 'lastQuotation', label: t('prefs.rateLastQuotation') },
                        { value: 'customerRate', label: t('prefs.rateCustomer') },
                        { value: 'batch', label: t('prefs.rateBatch') },
                      ]}
                    />
                  )}
                  {taxOn && (
                    <SelectField<'NT' | 'TAX' | 'GST'>
                      size="sm"
                      className="field-beside"
                      label={t('sales.taxMode')}
                      value={taxMode}
                      onChange={(val) => handleTaxModeChange(val as 'NT' | 'TAX' | 'GST')}
                      options={[
                        { value: 'NT', label: 'NT (0%)' },
                        { value: 'TAX', label: `TAX (${settings.defaultTaxRate}%)` },
                        { value: 'GST', label: 'GST (18%)' },
                      ]}
                    />
                  )}
                </div>
              )}
              {chargesInCard && (
                <div
                  className={clsx('space-y-1.5', (rateChange || taxOn) && 'mt-1.5')}
                  {...shortcutProps('charges')}
                >
                  {chargeList}
                </div>
              )}
            </FooterSection>
          )}

          <FooterSection
            icon={<IconCreditCard className="size-[18px]" />}
            title={
              isReturn(kind) ? t('invoice.refundDetails') : t('invoice.paymentDetails')
            }
          >
            <div className="grid grid-cols-2 gap-3 @min-[24rem]/card:grid-cols-3">
              {/* What is paid or refunded, and beside it - never under it - what proves it:
                  the card's approval code, the transfer's ID, or the change to hand back. */}
              <div className="col-span-2 grid grid-cols-2 gap-3 @min-[24rem]/card:col-span-3">
                <CompactField label={paidNowLabel}>
                  <input
                    {...shortcutProps('payment')}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    aria-label={paidNowLabel}
                    value={paidAmount}
                    placeholder={
                      paymentMode === SalesPaymentMode.credit
                        ? '0.00'
                        : moneyAlways(grandTotal)
                    }
                    onChange={(e) => setPaidAmount(e.target.value)}
                    className="field-input-sm text-end font-semibold tabular-nums"
                  />
                </CompactField>
                {paidThroughBank(paymentMode) ? (
                  <CompactField
                    label={
                      paymentMode === SalesPaymentMode.card
                        ? t('sales.cardApproval')
                        : t('sales.transactionId')
                    }
                  >
                    <input
                      value={paymentReference}
                      maxLength={60}
                      aria-label={
                        paymentMode === SalesPaymentMode.card
                          ? t('sales.cardApproval')
                          : t('sales.transactionId')
                      }
                      onChange={(e) => setPaymentReference(e.target.value)}
                      placeholder={
                        paymentMode === SalesPaymentMode.card
                          ? t('sales.cardApprovalPlaceholder')
                          : t('sales.transactionIdPlaceholder')
                      }
                      className="field-input-sm tabular-nums"
                    />
                  </CompactField>
                ) : (
                  paymentMode === SalesPaymentMode.cash &&
                  !isReturn(kind) && (
                    <ValueField
                      label={t('sales.changeBack')}
                      value={moneyAlways(changeBack)}
                      tone="good"
                    />
                  )
                )}
              </div>
              {isReturn(kind) ? (
                <ValueField
                  label={t('sales.thisReturn')}
                  value={grandTotal > 0 ? `−${moneyAlways(grandTotal)}` : moneyAlways(0)}
                />
              ) : (
                <ValueField
                  label={t('sales.billDue')}
                  value={moneyAlways(Math.max(0, grandTotal - effectivePaid))}
                  tone={roundMoney(grandTotal - effectivePaid) > 0 ? 'due' : 'strong'}
                />
              )}
              <ValueField
                label={t('sales.prevBalance')}
                value={
                  customerId === '' || account.isPending ? '—' : moneyAlways(prevBalance)
                }
              />
              {/* What the account comes to is the last word: a row of its own where the
                  three do not fit side by side. */}
              <ValueField
                className="col-span-2 @min-[24rem]/card:col-span-1"
                label={t('invoice.newBalance')}
                value={moneyAlways(balanceAfter)}
                tone={roundMoney(balanceAfter) > 0 ? 'due' : 'strong'}
              />
            </div>
            {overLimitBy > 0 && (
              <p
                role="alert"
                className="mt-2 text-xs font-medium text-amber-700 dark:text-amber-400"
              >
                {t('sales.overCreditLimit', {
                  limit: moneyAlways(account.data?.creditLimit ?? 0),
                  by: moneyAlways(overLimitBy),
                })}
                {creditRule === CreditLimitPolicy.block &&
                  ` ${t('sales.creditLimitBlocks')}`}
              </p>
            )}
          </FooterSection>

          <BillCard
            label={totalLabel}
            total={grandTotal}
            money={moneyAlways}
            {...(showCharges && chargesInBill
              ? {
                  charges: (
                    <div className="space-y-1.5" {...shortcutProps('charges')}>
                      {chargeList}
                    </div>
                  ),
                }
              : {})}
            breakdown={{
              items: itemCount,
              quantity: lineSums.quantity,
              gross: totals.gross,
              discount: totals.discount,
              taxable: totals.taxable,
              tax: totals.tax,
              showTax: taxOn,
              taxLabel:
                taxMode === 'TAX' ? t('sales.tax') : `${t('sales.tax')} (${taxMode})`,
              charges: showCharges
                ? chargeAmounts(
                    chargeSetup,
                    taxMode === 'NT',
                    additionalLedgers,
                    ledgers.data ?? [],
                    true,
                  )
                : [],
              subtotal: true,
              // Shown where the firm rounds, or where rounding moved anything at all.
              ...(roundTo > 0 || roundOff !== 0 ? { roundOff } : {}),
            }}
          />
        </InvoiceFooter>
      </InvoiceBody>

      <InvoiceActions
        start={
          (holdable || (loadFromOn && !editing)) && (
            <>
              {holdable && (
                <button
                  type="button"
                  onClick={hold}
                  disabled={busy || itemCount === 0}
                  {...shortcutProps('hold')}
                  title={`${t('invoice.hold')} (${shortcutFor('hold')})`}
                  className="btn-secondary px-3"
                >
                  <IconPause className="size-4" />
                  <span className="hidden sm:inline">{t('invoice.hold')}</span>
                </button>
              )}
              {holdable && heldCount > 0 && (
                <button
                  type="button"
                  onClick={onShowHeld}
                  aria-label={t('sales.heldBills', { count: heldCount })}
                  title={t('sales.heldBills', { count: heldCount })}
                  className="btn-ghost relative px-2.5 text-ink-muted"
                >
                  <IconClock className="size-4" />
                  <span className="tabular-nums">{heldCount}</span>
                </button>
              )}
              {loadFromOn && !editing && (
                <LoadFromButton sources={referenceSources} onLoad={loadReference} />
              )}
            </>
          )
        }
        hints={
          <ShortcutHints
            actions={[
              'customer',
              ...(showScan ? (['scan'] as const) : []),
              'add-line',
              'catalog',
              ...(showCharges ? (['charges'] as const) : []),
              'payment',
            ]}
          />
        }
        total={{ label: totalLabel, amount: moneyAlways(grandTotal) }}
        secondary={[
          ...(draftAllowed
            ? [
                {
                  label: t('sales.saveDraft'),
                  onClick: () => void save(false),
                  shortcut: 'draft' as const,
                  disabled: busy,
                },
              ]
            : []),
          ...(mayPrint ? [saveOnly] : []),
        ]}
        primary={
          mayPrint
            ? {
                label: busy ? t('common.saving') : t('sales.saveAndPrint'),
                icon: <IconPrinter className="size-4" />,
                onClick: () => void save(true, true),
                shortcut: 'print',
                disabled: busy,
              }
            : saveOnly
        }
      />
    </InvoiceWindow>
  );
}

/**
 * One line, and whatever the product it names needs beyond a quantity and a rate.
 */
function LineRow({
  number,
  line,
  taxOn,
  delivered,
  products,
  productOptions,
  warehouseId,
  serialDirection,
  returnable,
  rateType,
  customerId,
  modeRate,
  productTax,
  reverseCalc,
  autoBatch,
  enableFreeQty,
  enableDiscount,
  rateLocked = false,
  shows,
  columnCount,
  errors,
  removable,
  picked = null,
  onPicked,
  takenBatches,
  onSplit,
  onChange,
  onRemove,
}: {
  /** Its place on the document, from 1. */
  readonly number: number;
  readonly line: DraftLine;
  /** Whether the document charges tax at all. */
  readonly taxOn: boolean;
  /** Its goods went out on a delivery note, which says what batch and units they were. */
  readonly delivered: boolean;
  /** A product chosen for this line from the list Add item opens. */
  readonly picked?: PickRequest | null;
  /** The choice has been made, and is not to be made again. */
  readonly onPicked?: () => void;
  /** The batches other lines of the same product already sell from. */
  readonly takenBatches: readonly string[];
  /** Shares the line out over several batches, each on a line of its own. */
  readonly onSplit: (shares: readonly BatchShare[]) => void;
  readonly products: readonly ProductSummary[];
  readonly productOptions: ReturnType<typeof productOption>[];
  readonly warehouseId: string;
  /** Out of stock for a sale, back from the customer for a return. */
  readonly serialDirection: SerialDirection;
  /** The units of the sale being returned, where it says which they were. */
  readonly returnable: InvoiceUnits | undefined;
  readonly rateType: SalesRateType;
  /** The customer, for the rates they were last quoted or charged. */
  readonly customerId: string;
  /** The rate the tax mode starts a line at. */
  readonly modeRate: number;
  /** Whether a chosen product brings its own rate from the tax rate master. */
  readonly productTax: boolean;
  readonly reverseCalc: boolean;
  readonly autoBatch: boolean;
  readonly enableFreeQty: boolean;
  readonly enableDiscount: boolean;
  /** The rate is the product's, and cannot be typed over: Settings › Sales says so. */
  readonly rateLocked?: boolean;
  /** Whether the user has the column on. */
  readonly shows: (key: string) => boolean;
  /** How many columns the row has, for the batch and serial row beneath it. */
  readonly columnCount: number;
  readonly errors: Readonly<Record<string, string>>;
  readonly removable: boolean;
  readonly onChange: (patch: Partial<DraftLine>) => void;
  readonly onRemove: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();

  const product = products.find((candidate) => candidate.id === line.productId);
  const { places: bookPlaces } = useBookCurrency();
  const discount = enableDiscount ? Number(line.discount || 0) : 0;
  const net = Number(line.quantity) * Number(line.rate) - discount;
  const amounts = lineAmounts(
    {
      quantity: Number(line.quantity),
      rate: Number(line.rate),
      discount,
      taxPercent: taxOn ? Number(line.taxPercentage || 0) : 0,
    },
    bookPlaces,
  );

  const wanted = unitsOf(line);
  const needsBatch = product?.tracksBatches === true;
  const serialsOn = useSerialNumbersEnabled();
  // Offered where the firm has switched serial numbers on and the product is tracked
  // by them - never as a box on every line, and never demanded.
  const needsSerials = serialsOn && product?.tracksSerialNumbers === true;
  const [pickerOpen, setPickerOpen] = useState(false);
  const [offerPicker, setOfferPicker] = useState(false);

  // Goods coming back may belong to a batch nothing is left of, so a return offers those.
  const comingBack = serialDirection === 'back';
  const batches = useQuery<readonly BatchStockRow[], ApiError>({
    // The picker's own key: one answer serves both.
    queryKey: [
      'product-batches',
      line.productId,
      warehouseId,
      ...(comingBack ? ['all'] : []),
    ],
    queryFn: () => fetchProductBatches(line.productId, warehouseId, comingBack),
    enabled: needsBatch && !delivered && line.productId !== '' && warehouseId !== '',
  });

  // The line as it now stands, for answers that arrive after somebody has moved on.
  const latest = useRef(line);
  latest.current = line;

  /** The rate fields for a rate, at the line's own tax. */
  const priced = (rate: number): Partial<DraftLine> => ({
    rate: String(rate),
    inclusiveRate: inclusiveText(
      rate,
      Number(latest.current.taxPercentage || 0),
      bookPlaces,
    ),
  });

  /** A batch's own selling rate, where the counter sells at batch rates and it has one. */
  const batchRate = (batchNumber: string): Partial<DraftLine> => {
    if (rateType !== 'batch') return {};

    const chosen = (batches.data ?? []).find(
      (batch) => batch.batchNumber === batchNumber,
    );

    return chosen?.sellingRate ? priced(chosen.sellingRate) : {};
  };

  // The customer's last quotation or last sale, asked for when the product, the
  // customer or the rate type changes - never when a saved line is first shown, whose
  // rate somebody already chose. Where there is none, the master's rate stands.
  const hintKey = `${rateType}|${customerId}|${line.productId}`;
  const lastHintKey = useRef(hintKey);

  useEffect(() => {
    if (hintKey === lastHintKey.current) return;
    lastHintKey.current = hintKey;

    if (rateType !== 'lastQuotation' && rateType !== 'customerRate') return;
    if (!customerId || !line.productId) return;

    const productId = line.productId;

    getSalesRateHints(customerId, productId)
      .then((hints) => {
        const hint = rateType === 'lastQuotation' ? hints.lastQuotation : hints.lastSale;

        if (hint && latest.current.productId === productId) {
          onChange(priced(hint.rate));
        }
      })
      .catch(() => undefined);
  }, [hintKey]);

  // Switched to batch rates: the batch already picked takes its own.
  const lastRateType = useRef(rateType);

  useEffect(() => {
    if (rateType === lastRateType.current) return;
    lastRateType.current = rateType;

    const patch = line.batchNumber ? batchRate(line.batchNumber) : {};

    if (patch.rate) onChange(patch);
  }, [rateType]);

  // What the shelf holds, read only to decide whether to offer the picker the moment
  // a serialised product is chosen for a sale. The firm asked for exactly that: a popup
  // of the available numbers, when there are any.
  const serials = useQuery<readonly SerialNumberView[], ApiError>({
    queryKey: ['sales-line-serials', line.productId, warehouseId],
    queryFn: () => fetchProductSerials(line.productId, warehouseId),
    enabled:
      offerPicker &&
      serialDirection === 'out' &&
      line.productId !== '' &&
      warehouseId !== '',
  });

  useEffect(() => {
    if (!offerPicker || serialDirection !== 'out' || !serials.data) {
      return;
    }

    setOfferPicker(false);

    if (
      serials.data.some(
        (unit) =>
          unit.status === SerialStatus.inStock ||
          unit.status === SerialStatus.returnedFromCustomer,
      )
    ) {
      setPickerOpen(true);
    }
  }, [offerPicker, serialDirection, serials.data]);

  // Auto Batch FIFO
  useEffect(() => {
    if (
      autoBatch &&
      needsBatch &&
      !delivered &&
      (!line.batchNumber || line.batchNumber === '') &&
      batches.data &&
      batches.data.length > 0
    ) {
      // A sale takes the soonest to expire that can still be sold, passing over one that
      // another line already takes. What a customer brings back is not the firm's to
      // guess: it is filled in only where there is one batch it could be.
      const available = comingBack
        ? batches.data.length === 1
          ? batches.data[0]
          : undefined
        : (batches.data.find(
            (b) => isSellable(b) && !takenBatches.includes(b.batchNumber),
          ) ??
          batches.data.find(isSellable) ??
          batches.data[0]);
      if (available) {
        onChange({
          batchNumber: available.batchNumber,
          expiresOn: available.expiresOn ?? '',
          ...batchRate(available.batchNumber),
        });
      }
    }
  }, [autoBatch, needsBatch, delivered, line.batchNumber, batches.data]);

  // A batch named by a scan brings its number alone; its expiry is read off the shelf.
  useEffect(() => {
    if (!line.batchNumber || line.expiresOn) return;

    const named = batches.data?.find((b) => b.batchNumber === line.batchNumber);

    if (named?.expiresOn) onChange({ expiresOn: named.expiresOn });
  }, [line.batchNumber, line.expiresOn, batches.data]);

  const shortage =
    comingBack || !needsBatch
      ? null
      : shortageOf({
          batches: batches.data ?? [],
          chosen: line.batchNumber,
          quantity: wanted,
          serials: line.serialNumbers,
          taken: takenBatches,
        });

  const handleProductSelect = (value: string): void => {
    const chosen = products.find((candidate) => candidate.id === value);
    if (chosen) {
      const baseRate = masterRate(chosen, rateType);
      // A product chosen afresh starts at the mode's rate, like its price starts at
      // the master's: whatever the previous product on this line carried is not a
      // rate anybody chose for this one.
      const defaultTax =
        productTax && chosen.taxPercentage != null ? chosen.taxPercentage : modeRate;
      const incRate = inclusiveText(baseRate, defaultTax, bookPlaces);
      onChange({
        productId: value,
        rate: String(baseRate),
        inclusiveRate: incRate,
        taxPercentage: String(defaultTax),
        batchNumber: '',
        expiresOn: '',
        serialNumbers: [],
      });
      // A serialised product just chosen for goods going out: if the shelf holds
      // numbered units, the picker opens by itself (see the effect below).
      setOfferPicker(serialsOn && !delivered && chosen.tracksSerialNumbers);
    } else {
      onChange({
        productId: value,
        batchNumber: '',
        expiresOn: '',
        serialNumbers: [],
      });
    }
  };

  // Chosen from the product list instead of this line's own picker: the same choice.
  const lastPick = useRef<number | null>(null);
  useEffect(() => {
    if (!picked || lastPick.current === picked.nonce) return;
    lastPick.current = picked.nonce;
    handleProductSelect(picked.productId);
    onPicked?.();
    // Only a new pick runs it; the handler itself is new on every render.
  }, [picked]);

  // Good through its last day: a batch can still be sold on the day it expires.
  const lastDay = line.expiresOn ?? '';
  const isExpired = lastDay !== '' && lastDay < currentDay();
  const isNearExpiry = lastDay !== '' && !isExpired && lastDay <= daysAgo(-30);

  return (
    <>
      <tr data-line-row className="border-t border-line">
        <LineNumberCell number={number} />
        <td data-label={t('sales.product')} className="line-product px-2 py-1">
          <SearchSelect
            value={line.productId}
            onChange={handleProductSelect}
            options={productOptions}
            size="sm"
            label={t('sales.product')}
            placeholder={t('stock.choose')}
          />
        </td>
        <ProductDetailCells product={product} shows={shows} labels={t} />
        <NumberCell
          quantity
          label={t('sales.quantity')}
          concealed={!line.productId}
          value={line.quantity}
          error={errors['quantity']}
          onChange={(value) => onChange({ quantity: value })}
        />
        {enableFreeQty && shows('freeQuantity') && (
          <NumberCell
            holds="count"
            label={t('sales.freeQuantity')}
            concealed={!line.productId}
            value={line.freeQuantity ?? '0'}
            error={errors['freeQuantity']}
            onChange={(value) => onChange({ freeQuantity: value })}
          />
        )}
        {reverseCalc ? (
          <NumberCell
            holds="price"
            label={`${t('sales.rate')} (${t('sales.inclusiveRate')})`}
            concealed={!line.productId}
            value={line.inclusiveRate ?? ''}
            readOnly={rateLocked}
            error={errors['rate']}
            subtitle={
              line.rate
                ? t('sales.rateWithoutTax', { rate: moneyAlways(Number(line.rate)) })
                : undefined
            }
            onChange={(val) => {
              const inc = Number(val);
              const taxPct = Number(line.taxPercentage || 0);
              const exc =
                Number.isFinite(inc) && inc > 0
                  ? (inc / (1 + taxPct / 100)).toFixed(4)
                  : '';
              onChange({ inclusiveRate: val, rate: exc });
            }}
          />
        ) : (
          <NumberCell
            holds="price"
            label={t('sales.rate')}
            concealed={!line.productId}
            value={line.rate}
            readOnly={rateLocked}
            error={errors['rate']}
            subtitle={
              line.inclusiveRate
                ? t('sales.rateWithTax', {
                    rate: moneyAlways(Number(line.inclusiveRate)),
                  })
                : undefined
            }
            onChange={(val) => {
              const r = Number(val);
              const taxPct = Number(line.taxPercentage || 0);
              const inc =
                Number.isFinite(r) && r > 0 ? inclusiveText(r, taxPct, bookPlaces) : '';
              onChange({ rate: val, inclusiveRate: inc });
            }}
          />
        )}
        {enableDiscount && shows('discount') && (
          <NumberCell
            label={t('sales.itemDiscount')}
            concealed={!line.productId}
            value={line.discount}
            onChange={(value) => onChange({ discount: value })}
          />
        )}
        {shows('taxPercent') && (
          <NumberCell
            holds="count"
            label={t('sales.taxPercent')}
            concealed={!line.productId}
            value={line.taxPercentage}
            error={errors['taxPercentage']}
            onChange={(value) => onChange({ taxPercentage: value })}
          />
        )}
        {shows('taxAmount') && (
          <td
            data-label={t('sales.taxAmount')}
            className="px-2 py-1 text-end tabular-nums text-ink-muted"
          >
            {Number.isFinite(net) ? moneyAlways(amounts.tax) : '—'}
          </td>
        )}
        <td data-label={t('sales.net')} className="px-2 py-1 text-end tabular-nums">
          {Number.isFinite(net) ? moneyAlways(amounts.taxable) : '—'}
        </td>
        {shows('lineTotal') && (
          <td
            data-label={t('sales.lineTotal')}
            className="px-2 py-1 text-end font-semibold tabular-nums"
          >
            {Number.isFinite(net) ? moneyAlways(amounts.total) : '—'}
          </td>
        )}
        <td className="px-2 py-1 text-end">
          {removable && (
            <RemoveLineButton onClick={onRemove} label={t('sales.removeLine')} />
          )}
        </td>
      </tr>

      {delivered && (line.batchNumber !== '' || line.serialNumbers.length > 0) && (
        <tr className="border-t border-dashed border-line bg-surface-2/30">
          <td colSpan={columnCount} className="px-3 py-2">
            <MovedUnits
              batchNumber={line.batchNumber}
              expiresOn={line.expiresOn ?? ''}
              serialNumbers={line.serialNumbers}
            />
          </td>
        </tr>
      )}

      {!delivered && (needsBatch || needsSerials) && (
        <tr className="border-t border-dashed border-line bg-surface-2/30">
          <td colSpan={columnCount} className="px-3 py-2">
            <div className="flex flex-wrap items-center gap-4">
              {needsBatch && (
                <div className="flex flex-wrap items-center gap-2">
                  <Field label={t('sales.batch')} className="w-full sm:w-56">
                    <BatchPick
                      productId={line.productId}
                      warehouseId={warehouseId}
                      value={line.batchNumber}
                      byNumber
                      includeEmpty={comingBack}
                      onChange={(batchNumber, batch) =>
                        onChange({
                          batchNumber,
                          expiresOn: batch?.expiresOn ?? '',
                          // Units belong to a batch: those of another do not carry over.
                          serialNumbers: [],
                          ...batchRate(batchNumber),
                        })
                      }
                    />
                  </Field>

                  {line.expiresOn && (
                    <div className="mt-4">
                      <span
                        className={clsx(
                          'inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs tabular-nums font-medium',
                          isExpired
                            ? 'bg-red-50 text-red-700 dark:bg-red-500/20 dark:text-red-300 ring-1 ring-red-500/30'
                            : isNearExpiry
                              ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300 ring-1 ring-amber-500/30'
                              : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
                        )}
                      >
                        {isExpired ? t('sales.batchExpired') : t('sales.batchExpiresOn')}:{' '}
                        {line.expiresOn}
                      </span>
                    </div>
                  )}

                  {shortage && (
                    <div className="mt-4">
                      <BatchShort shortage={shortage} onSplit={onSplit} />
                    </div>
                  )}

                  {autoBatch && !comingBack && (
                    <div className="mt-4">
                      <span className="rounded bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
                        {t('sales.autoBatch')}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {needsSerials && (
                <div className="flex min-h-8 items-center self-end">
                  <SerialLineSummary
                    chosen={line.serialNumbers}
                    quantity={wanted}
                    onOpen={() => setPickerOpen(true)}
                  />
                </div>
              )}
            </div>
          </td>
        </tr>
      )}

      {pickerOpen && product && (
        <SerialPickerDialog
          productId={product.id}
          productLabel={`${product.code} — ${product.description}`}
          warehouseId={warehouseId}
          direction={serialDirection}
          chosen={line.serialNumbers}
          quantity={wanted}
          batchNumber={needsBatch ? line.batchNumber : ''}
          oneBatch={needsBatch}
          among={returnable}
          onClose={() => setPickerOpen(false)}
          onDone={(serialNumbers, units, batchNumber) => {
            const free = Math.min(Number(line.freeQuantity) || 0, units);
            onChange({
              serialNumbers,
              quantity: trimmed(units - free),
              freeQuantity: trimmed(free),
              // The units say which batch they are of, where it was not chosen first.
              ...(needsBatch &&
                !line.batchNumber &&
                batchNumber && { batchNumber, ...batchRate(batchNumber) }),
            });
            setPickerOpen(false);
          }}
        />
      )}
    </>
  );
}

/** Reads a document back, and offers what may still be done to it or printed. */
function DocumentDialog({
  id,
  busy,
  outcome,
  onClose,
  onPost,
  onCancel,
  onEdit,
  initialPrint = false,
}: {
  readonly id: string;
  readonly busy: boolean;
  /** What came of the last button pressed here. */
  readonly outcome: React.ReactNode;
  readonly onClose: () => void;
  readonly onPost: (id: string) => void;
  readonly onCancel: (id: string, reason: string) => void;
  readonly onEdit: (document: SalesInvoiceDetail) => void;
  readonly initialPrint?: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [activeTab, setActiveTab] = useState<'details' | 'print'>(
    initialPrint ? 'print' : 'details',
  );

  const query = useQuery<SalesInvoiceDetail, ApiError>({
    queryKey: ['sales-invoice', id],
    queryFn: () => getSalesInvoice(id),
  });

  const customers = useQuery<readonly CustomerSummary[], ApiError>({
    queryKey: ['customers', 'picker'],
    queryFn: () => listCustomers('', true),
  });

  const warehouses = useQuery<readonly WarehouseSummary[], ApiError>({
    queryKey: ['warehouses', false],
    queryFn: () => listMaster<WarehouseSummary>('warehouses', false),
  });

  // Who drove the goods out and the agent who brought the sale in, by name.
  const namedLedgers = useQuery<readonly LedgerSummary[], ApiError>({
    queryKey: ['ledgers'],
    queryFn: () => listLedgers(true),
    staleTime: 5 * 60 * 1000,
  });
  const ledgerName = (id: string | null | undefined): string | null =>
    id
      ? (namedLedgers.data?.find((ledger) => ledger.ledgerId === id)?.name ?? null)
      : null;

  const products = useQuery<readonly ProductSummary[], ApiError>({
    queryKey: ['products', 'picker'],
    queryFn: () => listProducts('', '', false),
  });

  const areas = useTerritories(TerritoryKind.area);
  const routes = useTerritories(TerritoryKind.route);
  const godownsOn = useGodownsOn();

  const document = query.data;
  const may = useMay(salesRight(document !== undefined && isReturn(document.kind)));
  const mayInvoices = useMay(salesRight(false));
  const printing = activeTab === 'print' && may('print');

  const warehouseName = warehouses.data?.find(
    (warehouse) => warehouse.id === document?.warehouseId,
  )?.name;
  const areaName = areas.find((area) => area.id === document?.areaId)?.name;
  const routeName = routes.find((route) => route.id === document?.routeId)?.name;

  const matchedCustomer = useMemo(
    () =>
      customers.data?.find(
        (c) =>
          c.customerId === document?.customerLedgerId ||
          c.code === document?.customerLedgerId,
      ),
    [customers.data, document?.customerLedgerId],
  );

  return (
    <Modal
      title={
        document?.header.number
          ? `${document.header.number} — ${printing ? t('sales.print') : t('sales.document')}`
          : t('sales.document')
      }
      onClose={onClose}
      size="fullscreen"
    >
      {query.isLoading && (
        <div className="space-y-3" aria-busy="true">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index}>
                <span className="skeleton block h-2 w-16 rounded" />
                <span className="skeleton mt-1.5 block h-4 w-24 rounded" />
              </div>
            ))}
          </div>
          <span className="skeleton block h-24 w-full rounded-lg" />
        </div>
      )}

      <LoadFailed query={query} />

      {document && (
        <div className="space-y-4">
          {/* View Tab Switcher & Status */}
          <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            {may('print') && (
              <div className="inline-flex rounded-xl bg-surface-2 p-1 border border-line">
                <button
                  type="button"
                  onClick={() => setActiveTab('details')}
                  className={clsx(
                    'rounded-lg px-3.5 py-1.5 text-xs font-semibold transition',
                    !printing
                      ? 'bg-surface text-ink shadow-sm'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  {t('sales.documentDetails')}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('print')}
                  className={clsx(
                    'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition',
                    printing
                      ? 'bg-primary-600 text-white shadow-sm'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  <IconPrinter className="size-3.5" />
                  <span>{t('sales.printInvoice')}</span>
                </button>
              </div>
            )}

            <div className="flex items-center gap-2">
              <StatusBadge
                tone={statusTone(document.header.status)}
                label={statusLabel(document.header.status, t)}
                struck={document.header.status === SalesInvoiceStatus.cancelled}
              />
            </div>
          </div>

          {printing ? (
            <PrintCenter
              document={printableSale(
                document,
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
              onDone={onClose}
            />
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3 bg-surface-2/30 p-3 rounded-xl border border-line">
                <Detail label={t('sales.date')} value={document.date} />
                <div>
                  <span className="text-xs text-ink-muted">{t('sales.customer')}</span>
                  <div className="mt-0.5 font-medium text-ink">
                    {matchedCustomer?.name || document.customerLedgerId || '—'}
                  </div>
                </div>
                <Detail label={t('sales.currency')} value={document.currency} />
                {document.returnsInvoiceNumber && (
                  <Detail
                    label={t('sales.againstInvoice')}
                    value={
                      <>
                        {mayInvoices('view') ? (
                          <Link
                            to={`/sales/invoices?open=${document.returnsInvoiceId}`}
                            className="cell-link"
                          >
                            {document.returnsInvoiceNumber}
                          </Link>
                        ) : (
                          document.returnsInvoiceNumber
                        )}
                        {document.returnsInvoiceDate &&
                          ` · ${document.returnsInvoiceDate}`}
                      </>
                    }
                  />
                )}
                {godownsOn && warehouseName && (
                  <Detail label={t('sales.warehouse')} value={warehouseName} />
                )}
                {/* A sale with no reference of its own takes its number, and a return often the
                    number of its sale: both are above already. */}
                {document.referenceNumber &&
                  document.referenceNumber !== document.header.number &&
                  document.referenceNumber !== document.returnsInvoiceNumber && (
                    <Detail
                      label={t('sales.referenceNo')}
                      value={document.referenceNumber}
                    />
                  )}
                {document.billingName && (
                  <Detail label={t('sales.billingName')} value={document.billingName} />
                )}
                {document.billingMobile && (
                  <Detail
                    label={t('sales.customerMobile')}
                    value={document.billingMobile}
                  />
                )}
                {document.billingAddress && (
                  <Detail
                    label={t('sales.customerAddress')}
                    value={document.billingAddress}
                  />
                )}
                {ledgerName(document.salesmanLedgerId) && (
                  <Detail
                    label={t('sales.salesman')}
                    value={ledgerName(document.salesmanLedgerId) ?? ''}
                  />
                )}
                {ledgerName(document.billingManLedgerId) && (
                  <Detail
                    label={t('sales.billingman')}
                    value={ledgerName(document.billingManLedgerId) ?? ''}
                  />
                )}
                {areaName && <Detail label={t('sales.area')} value={areaName} />}
                {routeName && <Detail label={t('sales.route')} value={routeName} />}
                {ledgerName(document.driverLedgerId) && (
                  <Detail
                    label={t('sales.driver')}
                    value={ledgerName(document.driverLedgerId) ?? ''}
                  />
                )}
                {ledgerName(document.agentLedgerId) && (
                  <Detail
                    label={t('sales.agent')}
                    value={ledgerName(document.agentLedgerId) ?? ''}
                  />
                )}
                <Detail
                  label={t('sales.paymentMode')}
                  value={paymentModeLabel(
                    document.paymentMode,
                    t,
                    document.onlinePaymentType,
                  )}
                />
                {document.amountReceived > 0 && (
                  <Detail
                    label={
                      isReturn(document.kind)
                        ? t('sales.amountRefunded')
                        : t('sales.amountReceived')
                    }
                    value={moneyAlways(document.amountReceived)}
                  />
                )}
                {document.paymentReference && (
                  <Detail
                    label={t('sales.paymentReference')}
                    value={document.paymentReference}
                  />
                )}
                {document.narration && (
                  <Detail
                    label={t('invoice.narration')}
                    value={document.narration}
                    className="sm:col-span-3"
                  />
                )}
              </div>

              <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
                <table className="line-table sm:min-w-[32rem]">
                  <thead className="text-xs text-ink-muted">
                    <tr>
                      <th className="px-2 py-1 text-start">#</th>
                      <th className="px-2 py-1 text-start">{t('sales.product')}</th>
                      <th className="px-2 py-1 text-end">{t('sales.quantity')}</th>
                      <th className="px-2 py-1 text-end">{t('sales.rate')}</th>
                      <th className="px-2 py-1 text-end">{t('sales.taxable')}</th>
                      <th className="px-2 py-1 text-end">{t('sales.tax')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {document.lines.map((line) => {
                      const prod = products.data?.find((p) => p.id === line.productId);
                      return (
                        <tr key={line.lineNumber} className="border-t border-line">
                          <td data-label="#" className="px-2 py-1">
                            {line.lineNumber}
                          </td>
                          <td data-label={t('sales.product')} className="px-2 py-1">
                            <span className="font-medium text-ink">
                              {prod?.description || prod?.code || line.productId}
                            </span>
                            {line.batchNumber && (
                              <span className="block text-xs text-ink-muted">
                                {t('stock.batch')}{' '}
                                <span className="font-mono">{line.batchNumber}</span>
                                {line.expiresOn && (
                                  <>
                                    {' · '}
                                    {t('stock.expiresOn')} <bdi>{line.expiresOn}</bdi>
                                  </>
                                )}
                              </span>
                            )}
                            {(line.serialNumbers ?? []).length > 0 && (
                              <div className="mt-0.5 flex flex-wrap gap-1">
                                <span className="text-[10px] text-purple-700 bg-purple-50 dark:bg-purple-950/40 dark:text-purple-300 px-1 rounded tabular-nums">
                                  {t('sales.serials')}:{' '}
                                  {(line.serialNumbers ?? []).join(', ')}
                                </span>
                              </div>
                            )}
                          </td>
                          <td
                            data-label={t('sales.quantity')}
                            className="px-2 py-1 text-end tabular-nums"
                          >
                            {quantityText(line.quantity)}
                            {line.freeQuantity > 0 && (
                              <span className="block text-xs text-ink-muted">
                                {t('sales.plusFree', {
                                  quantity: quantityText(line.freeQuantity),
                                })}
                              </span>
                            )}
                            {(line.returnedQuantity ?? 0) > 0 && (
                              <span className="block text-xs text-ink-muted">
                                {t('sales.returnedQuantity', {
                                  quantity: line.returnedQuantity,
                                })}
                              </span>
                            )}
                          </td>
                          <td
                            data-label={t('sales.rate')}
                            className="px-2 py-1 text-end tabular-nums"
                          >
                            {moneyAlways(line.rate)}
                          </td>
                          <td
                            data-label={t('sales.taxable')}
                            className="px-2 py-1 text-end tabular-nums"
                          >
                            {moneyAlways(line.taxable)}
                          </td>
                          <td
                            data-label={t('sales.tax')}
                            className="px-2 py-1 text-end tabular-nums"
                          >
                            {moneyAlways(line.tax)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/*
                The same ladder the draft was entered against. Gross and discount are
                added up from the lines because the header carries neither — it keeps the
                taxable value, which is what is left after the discount.
              */}
              <div className="flex flex-wrap items-end justify-end gap-6 pt-2">
                <DocumentTotals
                  gross={document.lines.reduce(
                    (running, line) => running + line.quantity * line.rate,
                    0,
                  )}
                  discount={document.lines.reduce(
                    (running, line) => running + line.discount,
                    0,
                  )}
                  tax={document.header.tax}
                  heads={taxHeads(document.lines)}
                  charges={document.header.chargeTotal}
                  rounding={document.header.roundingDifference}
                  currency={document.currency}
                />
              </div>

              <div className="form-actions items-end justify-between gap-3 max-sm:justify-start">
                {outcome}
                {may('print') && (
                  <div className="flex items-center gap-2">
                    <ModalButton shortcut="print" onClick={() => setActiveTab('print')}>
                      <span className="inline-flex items-center gap-1.5">
                        <IconPrinter className="size-4" />
                        {t('sales.print')}
                      </span>
                    </ModalButton>
                  </div>
                )}

                {/*
                  On a phone the two groups flow as one row of buttons, and the
                  reason for a cancellation gets a line of its own under them: wrapped
                  inside the right-hand group it landed in a corner, half the width of
                  the screen, below a button it had nothing to do with.
                */}
                <div className="flex flex-wrap items-end gap-2 max-sm:contents">
                  {document.header.status !== SalesInvoiceStatus.cancelled &&
                    may('edit') && (
                      <ModalButton disabled={busy} onClick={() => onEdit(document)}>
                        {t('sales.edit')}
                      </ModalButton>
                    )}

                  {document.header.status === SalesInvoiceStatus.draft &&
                    may('create') && (
                      <ModalButton primary disabled={busy} onClick={() => onPost(id)}>
                        {t('sales.post')}
                      </ModalButton>
                    )}

                  {document.header.status !== SalesInvoiceStatus.cancelled &&
                    may('delete') && (
                      <div className="flex flex-wrap items-end justify-end gap-2 max-sm:order-last max-sm:w-full max-sm:flex-nowrap">
                        <div className="max-sm:min-w-0 max-sm:flex-1">
                          <Field label={t('sales.cancelReason')}>
                            <input
                              value={reason}
                              onChange={(event) => setReason(event.target.value)}
                              className="field-input-sm"
                            />
                          </Field>
                        </div>
                        <ModalButton
                          disabled={busy || reason.trim() === ''}
                          onClick={() => onCancel(id, reason.trim())}
                        >
                          {t('sales.cancel')}
                        </ModalButton>
                      </div>
                    )}

                  <ModalButton onClick={onClose}>{t('sales.close')}</ModalButton>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

/** The time of day a sale was entered, in the reader's own clock. */
function timeOfSale(createdAtUtc: string): string {
  const at = new Date(createdAtUtc);

  return Number.isNaN(at.getTime())
    ? ''
    : at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** How a sale was paid, as the counter says it: "Online · Google Pay" where it says how. */
function paymentModeLabel(
  mode: number,
  t: (key: string) => string,
  onlineType?: string | null,
): string {
  if (mode === SalesPaymentMode.cash) return t('paymentModes.cash');
  if (mode === SalesPaymentMode.card) return t('paymentModes.card');
  if (mode === SalesPaymentMode.online) {
    return onlineType
      ? `${t('paymentModes.online')} · ${onlineType}`
      : t('paymentModes.online');
  }

  return t('paymentModes.credit');
}

function statusLabel(status: number, t: (key: string) => string): string {
  if (status === SalesInvoiceStatus.posted) return t('sales.posted');
  if (status === SalesInvoiceStatus.cancelled) return t('sales.cancelled');

  return t('sales.draft');
}

/** Posted is done, cancelled did not happen, and a draft is still somebody's to finish. */
function statusTone(status: number): StatusTone {
  if (status === SalesInvoiceStatus.posted) return 'success';
  if (status === SalesInvoiceStatus.cancelled) return 'danger';

  return 'warn';
}

function Detail({
  label,
  value,
  className,
}: {
  readonly label: string;
  readonly value: React.ReactNode;
  readonly className?: string;
}): React.JSX.Element {
  return (
    <div className={className}>
      <span className="text-xs text-ink-muted">{label}</span>
      <div className="tabular-nums text-ink">{value}</div>
    </div>
  );
}

function Field({
  label,
  className,
  children,
}: {
  readonly label: string;
  readonly className?: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <label
      className={clsx('flex min-w-0 flex-col gap-1 text-xs text-ink-muted', className)}
    >
      {label}
      {children}
    </label>
  );
}

/** Sales returns screen rendering the returns list and entry. */
export function SalesReturnsPage(): React.JSX.Element {
  return <SalesPage kind={SalesDocumentKind.return} />;
}
