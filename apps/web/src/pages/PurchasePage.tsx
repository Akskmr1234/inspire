import { isHeldForApproval } from '@/lib/approvals';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { usePartyOption } from '@/lib/partyLabel';
import { Link, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { DataGrid, GridAction, type GridColumn } from '@/components/DataGrid';
import { ActionOutcome, Modal, ModalButton } from '@/components/Modal';
import { LoadFailed } from '@/components/LoadFailed';
import { ReportFrame } from '@/components/ReportFrame';
import { DateField, Field, SelectField, TextField } from '@/components/Form';
import { DocumentSelect } from '@/components/DocumentSelect';
import { SearchSelect } from '@/components/SearchSelect';
import { QuickAdd } from '@/components/QuickAdd';
import { StatusBadge, type StatusTone } from '@/components/StatusBadge';
import {
  IconBox,
  IconCreditCard,
  IconDocument,
  IconPercent,
  IconPrinter,
  IconTruck,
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
} from '@/components/invoice/InvoiceLayout';
import { useLineGuards } from '@/components/invoice/LineGuards';
import { MovedUnits } from '@/components/invoice/MovedUnits';
import { ShortcutHints } from '@/components/ShortcutHints';
import {
  ChargesPanel,
  DocumentTotals,
  chargeTotal,
  productDetailColumns,
  ProductDetailCells,
  ProductDetailHeaders,
  shownProductDetails,
  productOption,
  useDefaultCharges,
  useLineColumns,
  type DraftCharge,
  type LineColumn,
} from '@/components/DocumentLines';
import { useProductThumbnails } from '@/lib/photos';
import type { ApiError } from '@/lib/api';
import { listMaster, startingGodown, type WarehouseSummary } from '@/lib/inventory';
import { LedgerKind, listLedgers, type LedgerSummary } from '@/lib/ledgers';
import { listProducts, type ProductSummary } from '@/lib/products';
import { addScanned, BarcodeScan } from '@/components/BarcodeScan';
import { listSuppliers, type SupplierSummary } from '@/lib/suppliers';
import { getStockDocument, StockDocumentType } from '@/lib/stock';
import { paidThroughBank, type PagedResult } from '@/lib/sales';
import { collect, numeric, required, useValidation } from '@/lib/validation';
import {
  useChargesAddable,
  useChargesInBill,
  useChargesShown,
  useDirectSave,
  purchasePaymentModeOf,
  useGodownsOn,
  useSettings,
  useTaxOn,
} from '@/stores/settings';
import { DocumentType, useNextNumber } from '@/lib/numbering';
import { chargeAmounts, useChargeSetup } from '@/lib/charges';
import { PrintCenter } from '@/components/print/PrintCenter';
import { printablePurchase } from '@/lib/printing';
import { BatchNumberInput, BatchPick, useBatchRules } from '@/components/BatchPick';
import { shareAmount, type BatchShare } from '@/lib/batches';
import {
  SerialLineSummary,
  SerialPickerDialog,
  useSerialNumbersEnabled,
} from '@/components/SerialNumbers';
import {
  cancelPurchaseInvoice,
  createPurchaseInvoice,
  getPurchaseInvoice,
  isPurchaseReturn,
  listPurchaseInvoices,
  postPurchaseInvoice,
  PurchaseDocumentKind,
  PurchaseInvoiceStatus,
  PurchasePaymentMode,
  PurchaseTaxMode,
  updatePurchaseInvoice,
  type PurchaseInvoiceDetail,
  type PurchaseInvoiceSummary,
  type PurchaseLineInput,
} from '@/lib/purchase';
import { getPurchaseOrder, OrderStatus, type PurchaseOrderDetail } from '@/lib/orders';
import {
  agreedFor,
  isPartlyBilled,
  discountOf,
  invoiceChoice,
  keepingItsShare,
  leftToBill,
  leftToReturn,
  openPurchaseOrders,
  postedPurchases,
  purchaseOrderNamed,
  taxRateOf,
  unbilledNotes,
  unitsToReturn,
  type DiscountBasis,
  type InvoiceUnits,
} from '@/lib/loadFrom';
import { LoadFromButton, type ReferenceSource } from '@/components/ReferenceLoader';
import { lineAmounts, moneyAlways, type LineAmounts } from '@/lib/money';
import { taxHeads } from '@/lib/taxReturns';
import { useBookCurrency } from '@/lib/bookCurrency';
import { shortcutProps } from '@/lib/shortcuts';
import { codeOf, lineWithoutQuantity } from '@/lib/lines';
import { today as currentDay } from '@/lib/dates';
import { useEver } from '@/lib/useEver';
import { useOnHand } from '@/lib/onHand';
import { purchaseRight, useMay } from '@/lib/rights';
import { quantityText } from '@/lib/quantity';

/** A line as the screen holds it, before it is worth sending. */
interface DraftLine {
  readonly key: string;
  productId: string;
  quantity: string;
  rate: string;
  taxPercentage: string;
  discount: string;
  /** What that discount was for, on a line loaded from another document. */
  discountFor?: DiscountBasis | undefined;
  /**
   * The batch the goods arrived in, typed rather than chosen.
   *
   * The difference from the sales screen that matters. A sale picks a batch off a shelf;
   * a purchase is usually the moment one comes into existence, so this is read off the
   * carton and the receipt opens it.
   */
  batchNumber: string;
  expiresOn: string;
  /** What the batch is to sell at, where the firm prices by batch. Blank for the product's rates. */
  sellingRate: string;
  /** The numbers on the units arriving, one per line as they are keyed in. */
  serialNumbers: string;
}

function emptyLine(taxRate: number): DraftLine {
  return {
    key: crypto.randomUUID(),
    productId: '',
    quantity: '1',
    rate: '',
    taxPercentage: String(taxRate),
    discount: '0',
    batchNumber: '',
    expiresOn: '',
    sellingRate: '',
    serialNumbers: '',
  };
}

/** A saved line as the entry screen holds it, for a correction to start from. */
function lineFrom(line: PurchaseInvoiceDetail['lines'][number]): DraftLine {
  return {
    key: crypto.randomUUID(),
    productId: line.productId,
    quantity: String(line.quantity),
    rate: String(line.rate),
    taxPercentage: String(taxRateOf(line)),
    discount: String(line.discount),
    batchNumber: line.batchNumber ?? '',
    expiresOn: line.expiresOn ?? '',
    sellingRate: line.sellingRate ? String(line.sellingRate) : '',
    serialNumbers: line.serialNumbers.join('\n'),
  };
}

/** Splits a keyed-in block of serial numbers into the numbers it names. */
function splitSerials(entered: string): readonly string[] {
  return entered
    .split(/[\n,;]/)
    .map((number) => number.trim())
    .filter((number) => number !== '');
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

/**
 * Purchases and purchase returns.
 *
 * Two menu entries and two screens, from one component told which it is. They were
 * one screen with a Kind dropdown, which is how a storekeeper sending goods back
 * arrived at a form that opens on "Purchase" and has to be switched — and how the
 * list of purchases came up carrying returns among them. What they are is one kind
 * of document running in opposite directions, so the code stays one; what somebody
 * is doing when they open the screen is one or the other, so the screens are two.
 *
 * Entering and posting are separate here as they are on the server: a draft has moved
 * nothing and can be corrected while somebody keys it off the supplier's invoice;
 * posting receives the stock, raises the debt and writes the books in one transaction.
 *
 * Cancelling is for a document that should never have been entered. Goods the firm has
 * accepted and is sending back go on a purchase return instead — and a cancellation can
 * be refused because the goods are already gone, which is the server's answer to say
 * rather than this screen's to predict.
 */
export function PurchasePage({
  kind = PurchaseDocumentKind.invoice,
}: {
  /** Which of the two documents this screen is for. */
  readonly kind?: number;
} = {}): React.JSX.Element {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const pageSize = useSettings((state) => state.pageSize);

  const isReturn = isPurchaseReturn(kind);
  const may = useMay(purchaseRight(isReturn));

  const today = currentDay();
  const monthStart = `${today.slice(0, 7)}-01`;

  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [statusFilter, setStatusFilter] = useState<number | ''>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [entering, setEntering] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);

  // Opened on a particular purchase by another screen - a receipt note raising the
  // purchase that pays for it - and the parameter dropped so a refresh lands on the list.
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const open = params.get('open');
    if (open) {
      setViewing(open);
      setParams({}, { replace: true });
    }
  }, [params, setParams]);
  // The document being corrected, read back in full so the entry screen starts from it.
  const [editing, setEditing] = useState<PurchaseInvoiceDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // The kind is the screen's, not a filter: this list is purchases or it is returns.
  const filter = { from, to, kind, status: statusFilter, search };

  const query = useQuery<PagedResult<PurchaseInvoiceSummary>, ApiError>({
    queryKey: ['purchase-invoices', kind, from, to, statusFilter, search, page, pageSize],
    queryFn: () => listPurchaseInvoices(filter, page, pageSize),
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

      await queryClient.invalidateQueries({ queryKey: ['purchase-invoices'] });
      await queryClient.invalidateQueries({ queryKey: ['purchase-invoice'] });
    },
    // The server owns the rules — a missing account, a batch that does not exist, a
    // supplier invoice already entered — so its own message is shown.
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
  /** How a purchase on the list was paid for, in words. */
  const paymentOf = (row: PurchaseInvoiceSummary): string =>
    purchasePaymentLabel(
      row.paymentMode ?? PurchasePaymentMode.credit,
      t,
      row.onlinePaymentType,
    );

  const allColumns: readonly GridColumn<PurchaseInvoiceSummary>[] = [
    {
      key: 'number',
      header: t('purchase.number'),
      value: (row) => row.number,
      // The document number opens the document, which is what somebody clicks on
      // every other list in the application. It was a button captioned "Open" at
      // the far end of eleven columns.
      render: (row) => (
        <button
          type="button"
          onClick={() => setViewing(row.purchaseInvoiceId)}
          className="cell-link"
        >
          {row.number}
        </button>
      ),
    },
    { key: 'date', header: t('purchase.date'), value: (row) => row.date },
    { key: 'supplier', header: t('purchase.supplier'), value: (row) => row.supplierName },
    {
      key: 'supplierInvoice',
      yields: 4,
      header: t('purchase.supplierInvoice'),
      // Shown by default rather than hidden: it is what somebody holding the supplier's
      // document is looking the entry up by.
      value: (row) => row.supplierInvoiceNumber ?? '',
    },
    {
      key: 'supplierInvoiceDate',
      header: t('purchase.supplierInvoiceDate'),
      value: (row) => row.supplierInvoiceDate ?? '',
      hiddenByDefault: true,
    },
    {
      key: 'lines',
      yields: 1,
      header: t('purchase.lines'),
      value: (row) => row.lineCount,
      numeric: true,
    },
    {
      key: 'taxable',
      yields: 2,
      header: t('purchase.taxable'),
      value: (row) => row.taxable,
      numeric: true,
      render: (row) => moneyAlways(row.taxable),
    },
    {
      key: 'tax',
      yields: 3,
      header: t('purchase.tax'),
      value: (row) => row.tax,
      numeric: true,
      render: (row) => moneyAlways(row.tax),
    },
    {
      key: 'total',
      header: t('purchase.total'),
      value: (row) => row.total,
      numeric: true,
      render: (row) => moneyAlways(row.total),
    },
    {
      key: 'paymentMode',
      yields: 5,
      header: t('purchase.paymentMode'),
      value: paymentOf,
      render: (row) => (
        <StatusBadge
          tone={
            row.paymentMode === PurchasePaymentMode.cash
              ? 'success'
              : paidThroughBank(row.paymentMode ?? PurchasePaymentMode.credit)
                ? 'info'
                : 'neutral'
          }
          label={paymentOf(row)}
        />
      ),
    },
    {
      key: 'amountPaid',
      header: t('purchase.paidNow'),
      value: (row) => row.amountPaid ?? 0,
      numeric: true,
      hiddenByDefault: true,
      render: (row) =>
        (row.amountPaid ?? 0) > 0 ? moneyAlways(row.amountPaid ?? 0) : '',
    },
    {
      key: 'status',
      header: t('purchase.status'),
      value: (row) => statusLabel(row.status, t),
      render: (row) => (
        <StatusBadge
          tone={statusTone(row.status)}
          label={statusLabel(row.status, t)}
          struck={row.status === PurchaseInvoiceStatus.cancelled}
        />
      ),
    },
  ];
  // A return takes no payment, so its list doesn't call each of them "Credit".
  const without = new Set([
    ...(taxOn ? [] : ['taxable', 'tax']),
    ...(isReturn ? ['paymentMode', 'amountPaid'] : []),
  ]);
  const columns = allColumns.filter((column) => !without.has(column.key));

  const controls = (
    <div className="filter-grid">
      <DateField label={t('purchase.from')} value={from} onChange={narrow(setFrom)} />
      <DateField label={t('purchase.to')} value={to} onChange={narrow(setTo)} />

      <SelectField<number | ''>
        label={t('purchase.status')}
        value={statusFilter}
        onChange={narrow<number | ''>(setStatusFilter)}
        options={[
          { value: '', label: t('purchase.allStatuses') },
          { value: PurchaseInvoiceStatus.draft, label: t('purchase.draft') },
          { value: PurchaseInvoiceStatus.posted, label: t('purchase.posted') },
          { value: PurchaseInvoiceStatus.cancelled, label: t('purchase.cancelled') },
        ]}
      />

      <TextField
        label={t('purchase.search')}
        type="search"
        value={search}
        onChange={(value) => narrow(setSearch)(value)}
        placeholder={t('purchase.searchHint')}
      />
    </div>
  );

  return (
    <>
      <ReportFrame
        title={isReturn ? t('nav.purchaseReturns') : t('nav.purchase')}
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
              gridKey={isReturn ? 'purchase-returns' : 'purchase-invoices'}
              rows={result.items}
              columns={columns}
              rowKey={(row) => row.purchaseInvoiceId}
              emptyMessage={isReturn ? t('purchase.noReturns') : t('purchase.none')}
              actions={
                may('create') && (
                  <GridAction
                    label={isReturn ? t('purchase.newReturn') : t('purchase.newInvoice')}
                    onClick={() => setEntering(true)}
                  />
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
      {(entering || editing) && (
        <EntryDialog
          kind={editing?.kind ?? kind}
          {...(editing ? { editing } : {})}
          onClose={() => {
            setEntering(false);
            setEditing(null);
          }}
          onSaved={(message) => {
            setEntering(false);
            setEditing(null);
            setNotice(message);
            void queryClient.invalidateQueries({ queryKey: ['purchase-invoices'] });
            void queryClient.invalidateQueries({ queryKey: ['purchase-invoice'] });
          }}
        />
      )}

      {viewing && (
        <DocumentDialog
          id={viewing}
          busy={mutation.isPending}
          outcome={<ActionOutcome error={error} notice={notice} />}
          onClose={() => {
            setViewing(null);
            setError(null);
          }}
          onPost={(id) =>
            run(async () => {
              const posted = await postPurchaseInvoice(id);

              return t('purchase.postedNotice', {
                number: posted.number,
                total: moneyAlways(posted.total),
              });
            })
          }
          onCancel={(id, reason) =>
            run(async () => {
              const held = await cancelPurchaseInvoice(id, reason);
              setViewing(null);

              return held
                ? t('approvals.heldNotice', { number: held.documentNumber })
                : t('purchase.cancelledNotice');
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

/** The purchase-returns screen: the same component, told which document it is for. */
export function PurchaseReturnsPage(): React.JSX.Element {
  return <PurchasePage kind={PurchaseDocumentKind.return} />;
}

/** What the entry dialog holds while a document is being keyed in. */
interface HeaderDraft {
  date: string;
  supplierId: string;
  warehouseId: string;
  supplierInvoiceNumber: string;
  supplierInvoiceDate: string;
  returnsInvoiceId: string;
  narration: string;
}

/**
 * What a new purchase was loaded from, which saving it settles: an order it fills, or a
 * receipt note whose goods are already on the shelf.
 */
interface PurchaseSource {
  readonly kind: 'purchaseOrder' | 'receiptNote';
  readonly id: string;
  readonly number: string;
  /** Whose it is. An order can only be filled by the supplier it was placed with. */
  readonly supplierId: string;
}

/** Enters a draft: the header, the lines, then whatever is charged beside them. */
function EntryDialog({
  kind,
  editing,
  onClose,
  onSaved,
}: {
  readonly kind: number;
  /** A saved document being corrected. Absent, a new one is being entered. */
  readonly editing?: PurchaseInvoiceDetail;
  readonly onClose: () => void;
  readonly onSaved: (message: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const partyOption = usePartyOption();
  const {
    taxRates,
    defaultTaxRate,
    preferredWarehouseId,
    defaultSupplierId,
    allowSaveDraft,
  } = useSettings();
  const { places: bookPlaces, round: roundMoney } = useBookCurrency();
  const firmTaxes = useTaxOn();
  const godownsOn = useGodownsOn();
  const directSave = useDirectSave();
  // Direct save makes every purchase final as it is saved, so there is no draft to offer.
  // One already saved as a draft can still be kept as one.
  const allowDrafts =
    editing?.header.status !== PurchaseInvoiceStatus.posted &&
    ((allowSaveDraft !== false && !directSave) || editing !== undefined);

  const isReturn = isPurchaseReturn(kind);
  const today = currentDay();

  const [chosenMode, setMode] = useState<number>(
    editing?.mode ?? (firmTaxes ? PurchaseTaxMode.tax : PurchaseTaxMode.nonTax),
  );
  const [draft, setDraft] = useState<HeaderDraft>({
    date: editing?.date ?? today,
    supplierId: editing?.supplierLedgerId ?? '',
    warehouseId: editing?.warehouseId ?? '',
    supplierInvoiceNumber: editing?.supplierInvoiceNumber ?? '',
    supplierInvoiceDate: editing?.supplierInvoiceDate ?? '',
    returnsInvoiceId: editing?.returnsInvoiceId ?? '',
    narration: editing?.narration ?? '',
  });
  // The purchase a return is against, for the units it brought in and the tax it paid.
  const returned = useQuery<PurchaseInvoiceDetail, ApiError>({
    queryKey: ['purchase-invoice', draft.returnsInvoiceId],
    queryFn: () => getPurchaseInvoice(draft.returnsInvoiceId),
    enabled: isReturn && draft.returnsInvoiceId !== '',
  });

  // A firm that charges no tax enters every purchase without it. One that was taxed keeps
  // its tax all the same - corrected, it would otherwise lose it without a word - and what
  // goes back takes the tax that was paid on it.
  const taxOn =
    firmTaxes ||
    (editing?.header.tax ?? 0) !== 0 ||
    (returned.data?.header.tax ?? 0) !== 0;
  const mode = taxOn ? chosenMode : PurchaseTaxMode.nonTax;
  // Marked non-tax, nothing on it is taxed. The lines keep their rates, for when it is
  // marked taxable again.
  const isTaxed = mode !== PurchaseTaxMode.nonTax;
  const [editReason, setEditReason] = useState('');
  // The number the series will issue this document, read without reserving it. The
  // field said "issued when the draft is saved" and nothing more; now it says which.
  const { next: nextNumber } = useNextNumber(
    editing
      ? null
      : isReturn
        ? DocumentType.purchaseReturn
        : DocumentType.purchaseInvoice,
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
  // The order or receipt note this purchase was loaded from, which saving it settles.
  const [source, setSource] = useState<PurchaseSource | null>(null);
  // An order is filled by whoever it was placed with, so another supplier's purchase
  // leaves it alone.
  const filledOrder =
    source?.kind === 'purchaseOrder' && source.supplierId === draft.supplierId
      ? source
      : null;
  const billedNote = source?.kind === 'receiptNote' ? source : null;
  // The goods of a receipt note are in: their batches and units are not to enter again.
  const received = billedNote !== null || Boolean(editing?.receiptNoteId);

  const [busy, setBusy] = useState(false);
  // Why the last save was refused, shown in the window the user is still in.
  const [failure, setFailure] = useState<string | null>(null);

  // How the purchase is paid for, as a sale is: on account, in cash, online or by card.
  // A return pays nothing; money back from a supplier is a receipt of its own.
  const defaultPurchasePaymentMode = useSettings(
    (state) => state.defaultPurchasePaymentMode,
  );
  const onlinePaymentTypes = useSettings((state) => state.onlinePaymentTypes);
  const defaultCashLedgerId = useSettings((state) => state.defaultCashLedgerId);
  const defaultBankLedgerId = useSettings((state) => state.defaultBankLedgerId);
  const [paymentMode, setPaymentMode] = useState<number>(() =>
    isReturn
      ? PurchasePaymentMode.credit
      : (editing?.paymentMode ?? purchasePaymentModeOf({ defaultPurchasePaymentMode })),
  );
  const [onlineType, setOnlineType] = useState(editing?.onlinePaymentType ?? '');
  // Blank is the whole bill for cash, card or online, and nothing on account.
  const [paidAmount, setPaidAmount] = useState<string>(() => {
    const paid = editing?.amountPaid ?? 0;
    return editing && paid > 0 && paid < editing.header.total ? String(paid) : '';
  });
  const [paymentReference, setPaymentReference] = useState(
    editing?.paymentReference ?? '',
  );

  const suppliers = useQuery<readonly SupplierSummary[], ApiError>({
    queryKey: ['suppliers', 'picker'],
    queryFn: () => listSuppliers('', true),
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

  const chargesAddable = useChargesAddable('Purchase');
  const chargesInBill = useChargesInBill();
  const chargeSetup = useChargeSetup(isReturn ? 'purchaseReturn' : 'purchase');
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
  // Additional ledgers only where the firm uses them on purchases - or where a purchase
  // being corrected, or the order one was loaded from, carries some, which it keeps.
  const chargesOn = useChargesShown('Purchase');
  const chargesShown = useEver(
    chargesOn || charges.some((charge) => Number(charge.amount) > 0),
  );
  const activeCharges = chargesShown ? charges : [];
  useDefaultCharges(
    isReturn ? 'purchaseReturn' : 'purchase',
    editing ? [] : (ledgers.data ?? []),
    setCharges,
    chargeSetup,
  );

  // What is on the shelf, for the product picker. One call for the whole master
  // rather than one per line, and stale for a minute: a purchase being keyed in is
  // not a stock take, and the figure is context rather than a control.
  const onHand = useOnHand(draft.warehouseId);

  const thumbnails = useProductThumbnails();
  const productOptions = useMemo(
    () =>
      (products.data ?? []).map((product) =>
        productOption(product, onHand(product.id), thumbnails),
      ),
    [products.data, onHand, thumbnails],
  );

  // The supplier a new purchase starts with, as Settings › Purchase has it - a sale starts
  // with its usual customer the same way. What goes back is to whoever sent it, so a
  // return waits to be told.
  const usualSupplierId = suppliers.data?.find(
    (supplier) => supplier.supplierId === defaultSupplierId,
  )?.supplierId;
  useEffect(() => {
    if (editing || isReturn || !usualSupplierId) return;

    setDraft((current) =>
      current.supplierId === '' ? { ...current, supplierId: usualSupplierId } : current,
    );
  }, [editing, isReturn, usualSupplierId]);

  /*
    The warehouse a purchase starts at.

    Every purchase in a firm with one store went to the same warehouse, and the
    screen made somebody choose it from a dropdown every time — then refused the
    document if they forgot. The master already records which warehouse is the
    default; Settings can override it for a workstation that receives somewhere
    else. Applied once, and only while the field is still empty, so it never
    overwrites a choice somebody has made.
  */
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
    { key: 'product', label: t('purchase.product'), defaultOn: true, fixed: true },
    ...productDetailColumns(t),
    { key: 'quantity', label: t('purchase.quantity'), defaultOn: true, fixed: true },
    { key: 'rate', label: t('purchase.rate'), defaultOn: true, fixed: true },
    { key: 'discount', label: t('purchase.discount'), defaultOn: true },
    ...(isTaxed
      ? [
          { key: 'taxPercent', label: t('purchase.taxPercent'), defaultOn: true },
          { key: 'taxAmount', label: t('purchase.taxAmount'), defaultOn: false },
        ]
      : []),
    { key: 'net', label: t('purchase.net'), defaultOn: true, fixed: true },
    { key: 'lineTotal', label: t('sales.lineTotal'), defaultOn: true },
  ];

  const columns = useLineColumns('purchase', lineColumns);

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

  const chargesTotal = chargeTotal(activeCharges, ledgers.data ?? [], chargeSetup);

  // The payment: which accounts it can come out of, the one it does, and how much.
  const payable = roundMoney(totals.taxable + totals.tax + chargesTotal);
  const throughBank =
    paymentMode === PurchasePaymentMode.online ||
    paymentMode === PurchasePaymentMode.card;
  const cashAccounts = (ledgers.data ?? []).filter(
    (ledger) => ledger.kind === LedgerKind.cash,
  );
  const bankAccounts = (ledgers.data ?? []).filter(
    (ledger) => ledger.kind === LedgerKind.bank,
  );
  const payingAccounts = throughBank
    ? bankAccounts
    : paymentMode === PurchasePaymentMode.cash
      ? cashAccounts
      : [...cashAccounts, ...bankAccounts];

  // The online payment types offered - the active ones, and the one a corrected purchase
  // already names - and the bank the one chosen pays out of.
  const onlineOn = paymentMode === PurchasePaymentMode.online;
  const onlineChoices = onlinePaymentTypes.filter(
    (type) =>
      (type.active || type.name === (editing?.onlinePaymentType ?? '')) &&
      type.name.trim() !== '',
  );
  const onlineLedger = onlineOn
    ? onlineChoices.find((type) => type.name === onlineType)?.ledgerId
    : undefined;

  // With one way to pay online there is nothing to choose: it is that one.
  useEffect(() => {
    const only = onlineChoices.length === 1 ? onlineChoices[0] : undefined;

    if (onlineOn && only && onlineType === '') setOnlineType(only.name);
  }, [onlineOn, onlineChoices, onlineType]);

  // The account a corrected purchase already names, or the bank the online type pays
  // out of, or the firm's default for the mode, or the first there is - as a sale's.
  const chosenAccount = editing?.paidFromLedgerId ?? '';
  const paidFromId = payingAccounts.some((ledger) => ledger.ledgerId === chosenAccount)
    ? chosenAccount
    : onlineLedger && payingAccounts.some((ledger) => ledger.ledgerId === onlineLedger)
      ? onlineLedger
      : (payingAccounts.find(
          (ledger) =>
            ledger.ledgerId === (throughBank ? defaultBankLedgerId : defaultCashLedgerId),
        )?.ledgerId ??
        payingAccounts[0]?.ledgerId ??
        '');
  const paidFrom = payingAccounts.find((ledger) => ledger.ledgerId === paidFromId);

  const typedPaid = paidAmount.trim() === '' ? null : Number(paidAmount);
  const paidInFull =
    !isReturn &&
    payable > 0 &&
    (typedPaid === null
      ? paymentMode !== PurchasePaymentMode.credit
      : Number.isFinite(typedPaid) && typedPaid >= payable);
  const effectivePaid = isReturn
    ? 0
    : paidInFull
      ? payable
      : typedPaid !== null && Number.isFinite(typedPaid)
        ? Math.max(0, typedPaid)
        : 0;

  // A line just added, or just scanned onto, is scrolled to and picked out; Add item
  // leaves the cursor in the new line's product.
  const lineAttention = useLineAttention();
  const batchRules = useBatchRules();

  // One item, one line; one empty line at a time. The batch number is typed, so it is
  // checked with the expiry rather than a letter at a time.
  const guards = useLineGuards<DraftLine>({
    lines,
    setLines,
    blank: () => emptyLine(defaultTaxRate),
    attend: lineAttention.attend,
    choose: (index, productId) =>
      guards.change(index, productPatch(products.data ?? [], productId)),
    productOptions,
    triggers: ['productId', 'expiresOn'],
  });
  const change = (index: number, patch: Partial<DraftLine>): void =>
    guards.change(index, keepingItsShare(lines[index], patch, bookPlaces));

  /** A new, empty line at the foot, with the cursor in its product. */
  const addLine = (): void => {
    setLines((previous) => [...previous, emptyLine(defaultTaxRate)]);
    lineAttention.attend('last', { focus: true });
  };

  const { errors, submit } = useValidation<HeaderDraft>((values) =>
    collect({
      date: required(values.date, t('purchase.dateRequired')),
      supplierId: required(values.supplierId, t('purchase.supplierRequired')),
      warehouseId: required(values.warehouseId, t('purchase.warehouseRequired')),
      // Every purchase names the supplier's own invoice; a return is against one.
      supplierInvoiceNumber: isReturn
        ? null
        : required(values.supplierInvoiceNumber, t('purchase.supplierInvoiceMissing')),
      supplierInvoiceDate:
        values.supplierInvoiceDate !== '' && values.supplierInvoiceNumber.trim() === ''
          ? t('purchase.invoiceDateNeedsNumber')
          : null,
      lines: lines.some((line) => line.productId) ? null : t('purchase.linesRequired'),
    }),
  );

  const lineErrors = useMemo(
    () =>
      lines.map((line) =>
        collect({
          quantity: line.productId
            ? numeric(line.quantity, t('purchase.quantityInvalid'), { min: 0.000001 })
            : null,
          rate: line.productId
            ? numeric(line.rate, t('purchase.rateInvalid'), { min: 0 })
            : null,
          discount: numeric(line.discount, t('purchase.discountInvalid'), { min: 0 }),
          taxPercentage: numeric(line.taxPercentage, t('purchase.taxInvalid'), {
            min: 0,
            max: 100,
          }),
        }),
      ),
    [lines, t],
  );

  /** Saves the document; with `post`, posts it straight after. */
  const save = async (post = false): Promise<void> => {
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

    // A batch the server will not number for itself, asked for while the carton is here.
    const unnumbered = lines.find(
      (line) =>
        Number(line.quantity) > 0 &&
        line.batchNumber.trim() === '' &&
        !received &&
        (isReturn || !batchRules.autoNumbers) &&
        products.data?.some((p) => p.id === line.productId && p.tracksBatches),
    );

    if (unnumbered) {
      setFailure(
        t('stock.batchMissing', {
          product: codeOf(products.data, unnumbered.productId),
        }),
      );
      return;
    }

    if (!isReturn && (paidInFull || effectivePaid > 0) && paidFromId === '') {
      setFailure(t('purchase.noPayingAccount'));
      return;
    }

    if (onlineOn && onlineChoices.length > 0 && onlineType.trim() === '') {
      setFailure(t('sales.chooseOnlineType'));
      return;
    }

    setBusy(true);

    try {
      const payload: readonly PurchaseLineInput[] = lines
        .filter((line) => line.productId)
        .map((line) => ({
          productId: line.productId,
          quantity: Number(line.quantity),
          rate: Number(line.rate || 0),
          taxPercentage: isTaxed ? Number(line.taxPercentage || 0) : 0,
          discount: Number(line.discount || 0),
          batchNumber: line.batchNumber.trim() || null,
          expiresOn: line.expiresOn || null,
          sellingRate: Number(line.sellingRate) > 0 ? Number(line.sellingRate) : null,
          serialNumbers: splitSerials(line.serialNumbers),
        }));

      const input = {
        date: draft.date,
        supplierLedgerId: draft.supplierId,
        warehouseId: draft.warehouseId,
        lines: payload,
        kind,
        mode,
        charges: activeCharges
          .filter((charge) => charge.ledgerId && Number(charge.amount) > 0)
          .map((charge) => ({
            ledgerId: charge.ledgerId,
            // Always positive on the wire: the firm's charge matrix decides which
            // way each one moves the total, and a negative freight would be a
            // second, contradictory answer.
            amount: Math.abs(Number(charge.amount)),
          })),
        returnsInvoiceId:
          isReturn && draft.returnsInvoiceId ? draft.returnsInvoiceId : null,
        purchaseOrderId: filledOrder?.id ?? null,
        receiptNoteId: billedNote?.id ?? null,
        supplierInvoiceNumber: draft.supplierInvoiceNumber.trim() || null,
        // Only sent with the number it belongs to: a date on its own is a fact about a
        // document nobody can identify, and the server refuses it.
        supplierInvoiceDate: draft.supplierInvoiceNumber.trim()
          ? draft.supplierInvoiceDate || null
          : null,
        narration: draft.narration.trim() || null,
        // What was paid with it. In full is sent as such, so the server takes the figure
        // from its own rounded total rather than this screen's arithmetic.
        ...(isReturn
          ? { paymentMode: PurchasePaymentMode.credit }
          : {
              paymentMode,
              amountPaid: paidInFull ? 0 : roundMoney(effectivePaid),
              paidInFull,
              paidFromLedgerId:
                paidInFull || effectivePaid > 0 ? paidFromId || null : null,
              paymentReference: paymentReference.trim() || null,
              onlinePaymentType: onlineOn ? onlineType.trim() || null : null,
            }),
      };

      if (editing) {
        const header = await updatePurchaseInvoice(editing.header.purchaseInvoiceId, {
          ...input,
          post,
          reason: editReason.trim() || null,
        });

        onSaved(
          isHeldForApproval(header)
            ? t('approvals.heldNotice', { number: header.documentNumber })
            : post && editing.header.status !== PurchaseInvoiceStatus.posted
              ? t('purchase.postedNotice', {
                  number: header.number,
                  total: moneyAlways(header.total),
                })
              : t('purchase.updatedNotice', { number: header.number }),
        );
        return;
      }

      const header = await createPurchaseInvoice({ ...input, post });

      onSaved(
        post
          ? t('purchase.postedNotice', {
              number: header.number,
              total: moneyAlways(header.total),
            })
          : t('purchase.savedNotice', { number: header.number }),
      );
    } catch (failure) {
      const api = failure as ApiError;
      setFailure(api.detail || api.code);
    } finally {
      setBusy(false);
    }
  };

  // ---- Loading from another document, found by its number.
  const referenceSources: readonly ReferenceSource[] = isReturn
    ? [
        {
          key: 'purchaseInvoice',
          label: t('references.purchaseInvoice'),
          right: 'purchase:invoice',
          list: (search) => postedPurchases(search),
        },
      ]
    : [
        {
          key: 'purchaseOrder',
          label: t('references.purchaseOrder'),
          right: 'purchase:order',
          list: (search) => openPurchaseOrders(t('purchase.draft'), search),
        },
        {
          key: 'receiptNote',
          label: t('references.receiptNote'),
          right: 'purchase:goods-receipt',
          list: () => unbilledNotes(StockDocumentType.receiptNote),
        },
      ];

  /** The charges an order agreed, as far as the firm bills them; its first bill has them. */
  const chargesOf = (order: PurchaseOrderDetail): readonly DraftCharge[] =>
    isPartlyBilled(order.lines)
      ? []
      : order.charges
          .filter(
            (charge) =>
              chargeSetup === undefined ||
              chargeSetup.some((row) => row.ledgerId === charge.ledgerId),
          )
          .map((charge) => ({
            key: crypto.randomUUID(),
            ledgerId: charge.ledgerId,
            amount: String(charge.amount),
          }));

  const loadReference = async (sourceKey: string, id: string): Promise<void> => {
    if (sourceKey === 'purchaseInvoice') {
      const invoice = await getPurchaseInvoice(id);
      const left = leftToReturn(invoice.lines, bookPlaces);

      if (left.length === 0) {
        throw new Error(t('references.allWentBack', { number: invoice.header.number }));
      }

      setDraft((current) => ({
        ...current,
        supplierId: invoice.supplierLedgerId,
        warehouseId: invoice.warehouseId,
        returnsInvoiceId: id,
      }));
      setMode(invoice.mode);
      setLines(left.map((line) => ({ ...lineFrom(line), ...discountOf(line) })));
      return;
    }

    if (sourceKey === 'receiptNote') {
      const note = await getStockDocument(id);
      const noteSupplier = note.partyLedgerId ?? '';
      const order = await purchaseOrderNamed(note.referenceNumber, noteSupplier);
      // What the note says the goods cost is what they came in at; the order is what says
      // how they are taxed.
      const loaded = note.lines.map((line): DraftLine => {
        const agreed =
          order && agreedFor(order.lines, line.productId, line.quantity, bookPlaces);
        const product = products.data?.find((row) => row.id === line.productId);

        return {
          ...emptyLine(0),
          productId: line.productId,
          quantity: String(line.quantity),
          rate: String(line.rate),
          taxPercentage: String(
            taxOn
              ? (agreed?.taxPercentage ?? product?.taxPercentage ?? defaultTaxRate)
              : 0,
          ),
          batchNumber: line.batchNumber ?? '',
          expiresOn: line.expiresOn ?? '',
          serialNumbers: (line.serialNumbers ?? []).join('\n'),
        };
      });

      setSource({
        kind: 'receiptNote',
        id,
        number: note.number,
        supplierId: noteSupplier,
      });
      setDraft((current) => ({
        ...current,
        supplierId: noteSupplier,
        warehouseId: note.warehouseId,
        narration: current.narration || note.number,
      }));
      if (order) {
        setMode(order.mode);
        setCharges(chargesOf(order));
      }
      setLines(loaded);
      return;
    }

    const order = await getPurchaseOrder(id);
    const { number, status } = order.header;

    if (status === OrderStatus.draft) {
      throw new Error(t('references.confirmFirst', { number }));
    }

    const left = leftToBill(order.lines, bookPlaces);

    if (left.length === 0) {
      throw new Error(
        order.lines.some((line) => line.outstandingQuantity > 0)
          ? t('references.arrivedOnNote', { number })
          : t('references.nothingLeft', { number }),
      );
    }

    setSource({
      kind: 'purchaseOrder',
      id,
      number,
      supplierId: order.supplierLedgerId,
    });
    setDraft((current) => ({
      ...current,
      supplierId: order.supplierLedgerId,
      warehouseId: order.warehouseId,
      narration: current.narration || number,
    }));
    setMode(order.mode);
    setCharges(chargesOf(order));
    setLines(
      left.map((line) => ({
        ...emptyLine(0),
        productId: line.productId,
        quantity: String(line.quantity),
        rate: String(line.rate),
        ...discountOf(line),
        taxPercentage: String(taxOn ? line.taxPercentage : 0),
      })),
    );
  };

  const set = <TField extends keyof HeaderDraft>(
    field: TField,
    value: HeaderDraft[TField],
  ): void => setDraft((current) => ({ ...current, [field]: value }));

  /** Another supplier. What goes back to them is from their own purchases. */
  const buyFrom = (id: string): void => {
    if (id === draft.supplierId) return;

    setDraft((current) => ({ ...current, supplierId: id, returnsInvoiceId: '' }));
    setFailure(null);
  };

  /** The purchase a return is against. Until a line is entered, what is left of it goes back. */
  const returnAgainst = (id: string): void => {
    set('returnsInvoiceId', id);
    setFailure(null);

    if (!id || lines.some((line) => line.productId)) return;

    loadReference('purchaseInvoice', id).catch((problem: unknown) =>
      setFailure(problem instanceof Error ? problem.message : t('references.loadFailed')),
    );
  };

  /** Makes one line of a return into several, each out of a batch of its own. */
  const splitLine = (index: number, shares: readonly BatchShare[]): void =>
    setLines((previous) =>
      previous.flatMap((line, at) => {
        if (at !== index) return [line];

        const discounts = shareAmount(
          Number(line.discount) || 0,
          shares.map((share) => share.quantity),
        );

        return shares.map((share, part) => ({
          ...line,
          key: part === 0 ? line.key : crypto.randomUUID(),
          batchNumber: share.batchNumber,
          quantity: String(share.quantity),
          discount: String(discounts[part] ?? 0),
          serialNumbers: share.serialNumbers.join('\n'),
        }));
      }),
    );

  /** Another warehouse. What goes back from it is of the batches and units on its shelf. */
  const moveTo = (id: string): void => {
    set('warehouseId', id);

    if (!isReturn || id === draft.warehouseId) return;

    setLines((current) =>
      current.map((line) => ({ ...line, batchNumber: '', serialNumbers: '' })),
    );
  };

  const documentTitle = editing
    ? t('purchase.editDocument', { number: editing.header.number })
    : isReturn
      ? t('purchase.newReturn')
      : t('purchase.newInvoice');
  const billTotal = totals.taxable + totals.tax + chargesTotal;
  const totalLabel = isReturn ? t('invoice.returnTotal') : t('invoice.billTotal');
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
            ? t('invoice.editing', { number: editing.header.number })
            : isReturn
              ? t('invoice.newPurchaseReturn')
              : t('invoice.newPurchase')
        }
        source={
          billedNote
            ? {
                label: `${t('references.receiptNote')} ${billedNote.number}`,
                meaning: t('references.billsNote', { number: billedNote.number }),
              }
            : filledOrder
              ? {
                  label: `${t('references.purchaseOrder')} ${filledOrder.number}`,
                  meaning: t('references.takesOrder', { number: filledOrder.number }),
                  onRemove: () => setSource(null),
                  removeLabel: t('references.unlink', { number: filledOrder.number }),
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
        {editing && editing.header.status === PurchaseInvoiceStatus.posted && (
          <PostedEditBar
            hint={t('purchase.editPostedHint')}
            label={t('purchase.editReason')}
            reason={editReason}
            onReason={setEditReason}
          />
        )}

        <InvoiceCard>
          {/* Two lines on a wide screen: who, when and the numbers; then what fills
              the lines without typing them - a new purchase from its order, a new
              return from the purchase it sends goods back against, or a scan. */}
          <InvoiceFields>
            <div
              className="invoice-party"
              data-party-field
              {...shortcutProps('customer')}
            >
              <Field label={t('purchase.supplier')} required error={errors['supplierId']}>
                <QuickAdd kind="supplier" onCreated={buyFrom}>
                  <SearchSelect
                    value={draft.supplierId}
                    onChange={buyFrom}
                    options={(suppliers.data ?? []).map((supplier) => ({
                      value: supplier.supplierId,
                      ...partyOption(supplier),
                      ...(supplier.contact.mobileNumber
                        ? { detail: supplier.contact.mobileNumber }
                        : {}),
                    }))}
                    invalid={errors['supplierId'] !== undefined}
                    label={t('purchase.supplier')}
                    placeholder={`${t('purchase.chooseSupplier')} (F2)`}
                  />
                </QuickAdd>
              </Field>
            </div>

            <DateField
              label={t('purchase.date')}
              required
              value={draft.date}
              onChange={(value) => set('date', value)}
              error={errors['date']}
            />

            {!isReturn && (
              <SelectField<number>
                label={t('sales.paymentMode')}
                value={paymentMode}
                onChange={(value) => setPaymentMode(Number(value))}
                options={[
                  { value: PurchasePaymentMode.cash, label: t('paymentModes.cash') },
                  { value: PurchasePaymentMode.card, label: t('paymentModes.card') },
                  { value: PurchasePaymentMode.online, label: t('paymentModes.online') },
                  { value: PurchasePaymentMode.credit, label: t('paymentModes.credit') },
                ]}
              />
            )}

            {/* Paid online: which of the firm's ways - beside the mode it belongs to. */}
            {onlineOn && !isReturn && onlineChoices.length > 0 && (
              <SelectField<string>
                label={t('sales.onlineType')}
                required
                value={onlineType}
                onChange={setOnlineType}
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

            {/*
              The document's own number is not asked for: it is issued by the
              branch's numbering series when the draft is saved. The supplier's
              number, which the firm does not issue, is beside it and mandatory
              on a tax invoice.
            */}
            <Field label={t('purchase.documentNumber')}>
              <input
                value={editing?.header.number ?? nextNumber ?? t('purchase.numberOnSave')}
                disabled
                className="field-input"
              />
            </Field>

            <TextField
              label={t('purchase.supplierInvoice')}
              required={!isReturn}
              value={draft.supplierInvoiceNumber}
              onChange={(value) => set('supplierInvoiceNumber', value)}
              error={errors['supplierInvoiceNumber']}
            />

            <DateField
              label={t('purchase.supplierInvoiceDate')}
              value={draft.supplierInvoiceDate}
              onChange={(value) => set('supplierInvoiceDate', value)}
              error={errors['supplierInvoiceDate']}
            />

            {godownsOn && (
              <Field
                label={t('purchase.warehouse')}
                required
                error={errors['warehouseId']}
                className="invoice-pick"
              >
                <QuickAdd kind="warehouse" onCreated={moveTo}>
                  <SearchSelect
                    value={draft.warehouseId}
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
                    label={t('purchase.warehouse')}
                    placeholder={t('purchase.chooseWarehouse')}
                  />
                </QuickAdd>
              </Field>
            )}

            {isReturn && (
              <Field label={t('purchase.againstInvoice')} className="invoice-pick">
                {/* Only this supplier's: offering somebody else's would be offering a mistake. */}
                <DocumentSelect
                  name={['purchase-invoices', 'returnable', draft.supplierId]}
                  value={draft.returnsInvoiceId}
                  onChange={returnAgainst}
                  clearable
                  disabled={draft.supplierId === ''}
                  label={t('purchase.againstInvoice')}
                  placeholder={t('purchase.noInvoice')}
                  list={async (search) =>
                    (await postedPurchases(search, draft.supplierId)).map(invoiceChoice)
                  }
                  chosen={
                    returned.data && {
                      value: draft.returnsInvoiceId,
                      label: returned.data.header.number,
                      detail: returned.data.date,
                    }
                  }
                />
              </Field>
            )}

            <div className="invoice-scan" {...shortcutProps('scan')}>
              <BarcodeScan
                products={products.data ?? []}
                onScan={(product) => {
                  // At the product's cost and its own tax rate, as choosing it in
                  // the picker does.
                  const next = addScanned(lines, product, () => ({
                    ...emptyLine(defaultTaxRate),
                    productId: product.id,
                    rate: product.cost ? String(product.cost) : '',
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
            <table className="line-table sm:min-w-[40rem] lg:min-w-[44rem]">
              <thead className="sticky top-0 z-10 bg-surface-2 text-[13px] text-ink-muted">
                <tr>
                  <LineNumberHeader />
                  <th className="px-3 py-2.5 text-start font-medium">
                    {t('purchase.product')}
                  </th>
                  <ProductDetailHeaders shows={columns.shows} labels={t} />
                  <th className="px-2 py-2.5 text-end font-medium">
                    {t('purchase.quantity')}
                  </th>
                  <th className="px-2 py-2.5 text-end font-medium">
                    {t('purchase.rate')}
                  </th>
                  {columns.shows('discount') && (
                    <th className="px-2 py-2.5 text-end font-medium">
                      {t('purchase.discount')}
                    </th>
                  )}
                  {columns.shows('taxPercent') && (
                    <th className="px-2 py-2.5 text-end font-medium">
                      {t('purchase.taxPercent')}
                    </th>
                  )}
                  {columns.shows('taxAmount') && (
                    <th className="px-2 py-2.5 text-end font-medium">
                      {t('purchase.taxAmount')}
                    </th>
                  )}
                  <th className="px-2 py-2.5 text-end font-medium">
                    {t('purchase.net')}
                  </th>
                  {columns.shows('lineTotal') && (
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
                    key={line.key}
                    number={index + 1}
                    line={line}
                    taxed={isTaxed}
                    isReturn={isReturn}
                    returnable={unitsToReturn(returned.data, line.productId)}
                    received={received}
                    warehouseId={draft.warehouseId}
                    products={products.data ?? []}
                    productOptions={productOptions}
                    taxRates={taxRates}
                    columns={columns}
                    errors={lineErrors[index] ?? {}}
                    removable={lines.length > 1}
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
                span={2 + shownProductDetails(columns.shows)}
                cells={[
                  {
                    key: 'quantity',
                    label: t('purchase.quantity'),
                    value: quantityText(lineSums.quantity),
                  },
                  {
                    key: 'rate',
                    label: t('purchase.rate'),
                    value: moneyAlways(lineSums.rate),
                  },
                  ...(columns.shows('discount')
                    ? [
                        {
                          key: 'discount',
                          label: t('purchase.discount'),
                          value: moneyAlways(totals.discount),
                        },
                      ]
                    : []),
                  ...(columns.shows('taxPercent') ? [{ key: 'taxPercent' }] : []),
                  ...(columns.shows('taxAmount')
                    ? [
                        {
                          key: 'taxAmount',
                          label: t('purchase.taxAmount'),
                          value: moneyAlways(totals.tax),
                        },
                      ]
                    : []),
                  {
                    key: 'net',
                    label: t('purchase.net'),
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
            icon={<IconTruck className="size-[18px]" />}
            title={t('invoice.supplierDetails')}
            party={suppliers.data?.find(
              (supplier) => supplier.supplierId === draft.supplierId,
            )}
            empty={t('invoice.noSupplier')}
            choose={t('invoice.chooseSupplier')}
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

          {!isReturn && (
            <FooterSection
              icon={<IconCreditCard className="size-[18px]" />}
              title={t('invoice.paymentDetails')}
            >
              <div className="grid grid-cols-2 gap-x-3 gap-y-3">
                <CompactField label={t('purchase.paidNow')}>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    aria-label={t('purchase.paidNow')}
                    value={paidAmount}
                    placeholder={
                      paymentMode === PurchasePaymentMode.credit
                        ? '0.00'
                        : moneyAlways(payable)
                    }
                    onChange={(event) => setPaidAmount(event.target.value)}
                    className="field-input-sm text-end font-semibold tabular-nums"
                  />
                </CompactField>
                {throughBank ? (
                  <CompactField
                    label={
                      paymentMode === PurchasePaymentMode.card
                        ? t('sales.cardApproval')
                        : t('sales.transactionId')
                    }
                  >
                    <input
                      value={paymentReference}
                      maxLength={60}
                      aria-label={
                        paymentMode === PurchasePaymentMode.card
                          ? t('sales.cardApproval')
                          : t('sales.transactionId')
                      }
                      onChange={(event) => setPaymentReference(event.target.value)}
                      placeholder={
                        paymentMode === PurchasePaymentMode.card
                          ? t('sales.cardApprovalPlaceholder')
                          : t('sales.transactionIdPlaceholder')
                      }
                      className="field-input-sm tabular-nums"
                    />
                  </CompactField>
                ) : (
                  <ValueField
                    label={t('purchase.paidFrom')}
                    value={effectivePaid > 0 ? (paidFrom?.name ?? '—') : '—'}
                  />
                )}
                <ValueField
                  label={t('purchase.billDue')}
                  value={moneyAlways(Math.max(0, payable - effectivePaid))}
                  tone={roundMoney(payable - effectivePaid) > 0 ? 'due' : 'strong'}
                />
                {throughBank && (
                  <ValueField
                    label={t('purchase.paidFrom')}
                    value={effectivePaid > 0 ? (paidFrom?.name ?? '—') : '—'}
                  />
                )}
              </div>
            </FooterSection>
          )}

          <BillCard
            {...(chargesShown && chargesInBill ? { charges: chargePanel } : {})}
            label={totalLabel}
            total={billTotal}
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
            buying
            actions={[
              'customer',
              'scan',
              'add-line',
              ...(chargesShown ? (['charges'] as const) : []),
            ]}
          />
        }
        total={{ label: totalLabel, amount: moneyAlways(billTotal) }}
        secondary={
          allowDrafts
            ? [
                {
                  label: t('purchase.saveDraft'),
                  onClick: () => void save(),
                  shortcut: 'draft',
                  disabled: busy,
                },
              ]
            : []
        }
        primary={
          editing?.header.status === PurchaseInvoiceStatus.posted
            ? {
                label: busy ? t('common.saving') : t('common.save'),
                onClick: () => void save(true),
                shortcut: 'save',
                disabled: busy,
              }
            : {
                label: busy ? t('common.saving') : t('purchase.saveAndPost'),
                onClick: () => void save(true),
                shortcut: 'save',
                disabled: busy,
              }
        }
      />
    </InvoiceWindow>
  );
}

/**
 * One line, and whatever the product it names needs beyond a quantity and a rate.
 *
 * The batch and the serial numbers are typed rather than chosen, which is the whole
 * difference from the sales line: a purchase brings goods into existence, so there is
 * nothing on a shelf yet to offer. A return is the exception - the goods are leaving, so
 * the batch it names has to be one that already exists.
 */
/**
 * What choosing a product does to a line: the batch and the units belong to the product
 * chosen before, so they are dropped rather than carried onto a different one, and the
 * line starts at the product's cost and its own rate from the tax rate master.
 */
function productPatch(
  products: readonly ProductSummary[],
  productId: string,
): Partial<DraftLine> {
  const chosen = products.find((candidate) => candidate.id === productId);

  return {
    productId,
    batchNumber: '',
    expiresOn: '',
    serialNumbers: '',
    ...(chosen?.taxPercentage != null
      ? { taxPercentage: String(chosen.taxPercentage) }
      : {}),
    ...(chosen?.cost ? { rate: String(chosen.cost) } : {}),
  };
}

function LineRow({
  number,
  line,
  taxed,
  isReturn,
  returnable,
  received,
  warehouseId,
  products,
  productOptions,
  taxRates,
  columns,
  errors,
  removable,
  takenBatches,
  onSplit,
  onChange,
  onRemove,
}: {
  /** Its place on the document, from 1. */
  readonly number: number;
  readonly line: DraftLine;
  /** Whether the document is taxed at all. */
  readonly taxed: boolean;
  readonly isReturn: boolean;
  /** The units of the purchase being returned, where it says which they were. */
  readonly returnable: InvoiceUnits | undefined;
  /** Its goods came in on a receipt note, which says what batch and units they are. */
  readonly received: boolean;
  /** Where the goods go to or come from, for the units a return can send back. */
  readonly warehouseId: string;
  readonly products: readonly ProductSummary[];
  readonly productOptions: ReturnType<typeof productOption>[];
  readonly taxRates: readonly number[];
  readonly columns: ReturnType<typeof useLineColumns>;
  readonly errors: Readonly<Record<string, string>>;
  readonly removable: boolean;
  /** The batches other lines of the same product already send back from. */
  readonly takenBatches: readonly string[];
  /** Shares the line out over several batches, each on a line of its own. */
  readonly onSplit: (shares: readonly BatchShare[]) => void;
  readonly onChange: (patch: Partial<DraftLine>) => void;
  readonly onRemove: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();

  const product = products.find((candidate) => candidate.id === line.productId);
  const { places: bookPlaces } = useBookCurrency();
  const { taxable: net, tax, total } = amountsOf(line, taxed, bookPlaces);

  const wanted = Number(line.quantity);
  const needsBatch = product?.tracksBatches === true;
  const batchRules = useBatchRules();
  // Offered only where the firm has switched serial numbers on, and always optional:
  // a purchase of five may name five, four, two or none of them.
  const serialsOn = useSerialNumbersEnabled();
  const needsSerials = serialsOn && product?.tracksSerialNumbers === true;
  const [pickerOpen, setPickerOpen] = useState(false);

  /*
    How far the batch and serial sub-row reaches: the number, product, quantity, rate,
    net and the action column, plus whichever optional columns are on. Counted rather than
    fixed because the row above it is counted too, and a sub-row that stops short
    leaves a gap in the middle of a line somebody is filling in.
  */
  const span =
    5 +
    [
      'productCode',
      'productUnit',
      'productRetail',
      'productMrp',
      'discount',
      'taxPercent',
      'taxAmount',
      'lineTotal',
    ].filter((key) => columns.shows(key)).length;

  return (
    <>
      <tr data-line-row className="border-t border-line">
        <LineNumberCell number={number} />
        <td data-label={t('purchase.product')} className="line-product px-2 py-1">
          {/*
            The picker shows what each product is and what is on the shelf, and it
            can be typed into. It was a native select listing `code — description`
            and nothing else, so choosing what to reorder meant opening the stock
            report in another tab, and finding a product meant scrolling.
          */}
          <SearchSelect
            value={line.productId}
            onChange={(value) => onChange(productPatch(products, value))}
            options={productOptions}
            size="sm"
            label={t('purchase.product')}
            placeholder={t('stock.choose')}
          />
        </td>

        <ProductDetailCells product={product} shows={columns.shows} labels={t} />

        <NumberCell
          quantity
          concealed={!line.productId}
          value={line.quantity}
          error={errors['quantity']}
          label={t('purchase.quantity')}
          onChange={(value) => onChange({ quantity: value })}
        />
        <NumberCell
          holds="price"
          concealed={!line.productId}
          value={line.rate}
          error={errors['rate']}
          label={t('purchase.rate')}
          onChange={(value) => onChange({ rate: value })}
        />

        {columns.shows('discount') && (
          <NumberCell
            concealed={!line.productId}
            value={line.discount}
            error={errors['discount']}
            label={t('purchase.discount')}
            onChange={(value) => onChange({ discount: value })}
          />
        )}

        {columns.shows('taxPercent') && (
          <td data-label={t('purchase.taxPercent')} className="px-2 py-1 text-end">
            {/*
              A list of the rates the firm actually charges, plus whatever is typed.
              Under GST there are seven of them and mistyping 18 as 1.8 is a return
              that has to be amended; a picker of the firm's own rates is what the
              Settings screen exists to fill.
            */}
            <input
              type="number"
              list="erp-tax-rates"
              step="0.01"
              min="0"
              max="100"
              inputMode="decimal"
              aria-label={t('purchase.taxPercent')}
              value={line.taxPercentage}
              onChange={(event) => onChange({ taxPercentage: event.target.value })}
              className={clsx(
                'field-input-sm line-count ms-auto text-end tabular-nums',
                errors['taxPercentage'] && 'field-invalid',
              )}
            />
            <datalist id="erp-tax-rates">
              {taxRates.map((rate) => (
                <option key={rate} value={rate} />
              ))}
            </datalist>
          </td>
        )}

        {columns.shows('taxAmount') && (
          <td
            data-label={t('purchase.taxAmount')}
            className="px-2 py-1 text-end tabular-nums text-ink-muted"
          >
            {moneyAlways(tax)}
          </td>
        )}

        <td data-label={t('purchase.net')} className="px-2 py-1 text-end tabular-nums">
          {Number.isFinite(net) ? moneyAlways(net) : '—'}
        </td>

        {columns.shows('lineTotal') && (
          <td
            data-label={t('sales.lineTotal')}
            className="px-2 py-1 text-end font-semibold tabular-nums"
          >
            {Number.isFinite(net) ? moneyAlways(total) : '—'}
          </td>
        )}

        <td className="px-2 py-1 text-end">
          {removable && (
            <RemoveLineButton onClick={onRemove} label={t('purchase.removeLine')} />
          )}
        </td>
      </tr>

      {Object.values(errors).some(Boolean) && (
        <tr>
          <td colSpan={span} className="px-2 pb-1">
            <p className="field-message-error">
              {Object.values(errors).filter(Boolean).join(' ')}
            </p>
          </td>
        </tr>
      )}

      {received && (line.batchNumber !== '' || line.serialNumbers !== '') && (
        <tr className="border-t border-dashed border-line">
          <td colSpan={span} className="px-3 py-2">
            <MovedUnits
              batchNumber={line.batchNumber}
              expiresOn={line.expiresOn}
              serialNumbers={splitSerials(line.serialNumbers)}
            />
          </td>
        </tr>
      )}

      {!received && (needsBatch || needsSerials) && (
        <tr className="border-t border-dashed border-line">
          <td colSpan={span} className="px-2 pb-2">
            <div className="flex flex-wrap items-start gap-4">
              {needsBatch && (
                <>
                  {/* What goes back comes out of a batch on the shelf; what arrives is
                      read off the carton. */}
                  {isReturn ? (
                    <Field label={t('purchase.batch')} className="w-full sm:w-56">
                      <BatchPick
                        productId={line.productId}
                        warehouseId={warehouseId}
                        value={line.batchNumber}
                        byNumber
                        pickOnly
                        take={{
                          quantity: wanted,
                          serials: splitSerials(line.serialNumbers),
                          taken: takenBatches,
                          // Goods past their date are what a supplier takes back.
                          expiredToo: true,
                          onSplit,
                        }}
                        onChange={(value) =>
                          // Units belong to a batch: those of another do not carry over.
                          onChange({ batchNumber: value, serialNumbers: '' })
                        }
                      />
                    </Field>
                  ) : (
                    <BatchNumberInput
                      productId={line.productId}
                      warehouseId={warehouseId}
                      label={t('purchase.batch')}
                      value={line.batchNumber}
                      onChange={(value) => onChange({ batchNumber: value })}
                      className="w-full sm:w-40"
                    />
                  )}

                  {/* An expiry belongs to a batch, and only a purchase can state one:
                      a return is sending back goods whose batch is already on file with
                      its dates, and restating them is refused. */}
                  {!isReturn && batchRules.expiry && (
                    <DateField
                      label={t('purchase.expiresOn')}
                      size="sm"
                      value={line.expiresOn}
                      onChange={(value) => onChange({ expiresOn: value })}
                    />
                  )}

                  {/* What the batch sells at, offered by the sales screen when the
                      counter sells at batch-wise rates. */}
                  {!isReturn && (
                    <TextField
                      label={t('purchase.batchSellingRate')}
                      size="sm"
                      value={line.sellingRate}
                      onChange={(value) =>
                        onChange({ sellingRate: value.replace(/[^0-9.]/g, '') })
                      }
                      placeholder={t('purchase.batchSellingRateHint')}
                      className="w-full sm:w-36"
                    />
                  )}
                </>
              )}

              {needsSerials && (
                <div className="flex min-h-8 items-center self-end">
                  <SerialLineSummary
                    chosen={splitSerials(line.serialNumbers)}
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
          // A purchase brings new numbers in; a return to the supplier sends back
          // units that are on the shelf.
          direction={isReturn ? 'out' : 'in'}
          chosen={splitSerials(line.serialNumbers)}
          quantity={wanted}
          batchNumber={isReturn ? line.batchNumber : ''}
          oneBatch={isReturn && needsBatch}
          among={returnable}
          onClose={() => setPickerOpen(false)}
          onDone={(serials, quantity, batchNumber) => {
            onChange({
              serialNumbers: serials.join('\n'),
              quantity: String(quantity),
              // The units say which batch they are of, where it was not chosen first.
              ...(isReturn && needsBatch && !line.batchNumber && { batchNumber }),
            });
            setPickerOpen(false);
          }}
        />
      )}
    </>
  );
}

/** Reads a document back, and offers what may still be done to it. */
function DocumentDialog({
  id,
  busy,
  outcome,
  onClose,
  onPost,
  onCancel,
  onEdit,
}: {
  readonly id: string;
  readonly busy: boolean;
  /** What came of the last button pressed here. */
  readonly outcome: React.ReactNode;
  readonly onClose: () => void;
  readonly onPost: (id: string) => void;
  readonly onCancel: (id: string, reason: string) => void;
  readonly onEdit: (document: PurchaseInvoiceDetail) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [printing, setPrinting] = useState(false);

  const query = useQuery<PurchaseInvoiceDetail, ApiError>({
    queryKey: ['purchase-invoice', id],
    queryFn: () => getPurchaseInvoice(id),
  });

  // What the bill names by id - its supplier, godown and products - looked up from the
  // same lists the entry window reads, so a bill opened after entering one costs nothing.
  const suppliers = useQuery<readonly SupplierSummary[], ApiError>({
    queryKey: ['suppliers', 'picker'],
    queryFn: () => listSuppliers('', true),
  });
  const warehouses = useQuery<readonly WarehouseSummary[], ApiError>({
    queryKey: ['warehouses', false],
    queryFn: () => listMaster<WarehouseSummary>('warehouses', false),
  });
  const products = useQuery<readonly ProductSummary[], ApiError>({
    queryKey: ['products', 'picker'],
    queryFn: () => listProducts('', '', false),
  });

  const document = query.data;
  const isReturn = document?.kind === PurchaseDocumentKind.return;
  const may = useMay(purchaseRight(isReturn));
  const mayInvoices = useMay(purchaseRight(false));
  const godownsOn = useGodownsOn();
  const supplier = suppliers.data?.find(
    (candidate) => candidate.supplierId === document?.supplierLedgerId,
  );
  const warehouse = warehouses.data?.find(
    (candidate) => candidate.id === document?.warehouseId,
  );
  const productOf = (productId: string): ProductSummary | undefined =>
    products.data?.find((product) => product.id === productId);

  if (printing && document) {
    return (
      <Modal
        title={document.header.number}
        size="fullscreen"
        onClose={() => setPrinting(false)}
      >
        <PurchasePrint document={document} onDone={() => setPrinting(false)} />
      </Modal>
    );
  }

  return (
    <Modal title={document?.header.number ?? t('purchase.document')} onClose={onClose}>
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
        <>
          <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
            <Detail
              label={t(isReturn ? 'purchase.returnNo' : 'purchase.documentNumber')}
              value={document.header.number}
            />
            <Detail label={t('purchase.date')} value={document.date} />
            <Detail
              label={t('purchase.supplier')}
              value={
                supplier
                  ? `${supplier.code} — ${supplier.name}`
                  : suppliers.isPending
                    ? '…'
                    : '—'
              }
            />
            {godownsOn && (
              <Detail
                label={t('purchase.warehouse')}
                value={warehouse ? warehouse.name : warehouses.isPending ? '…' : '—'}
              />
            )}
            {/* The one field on this panel that is a state rather than a fact, so it
                gets the badge the list uses rather than the mono type the rest do. */}
            <div>
              <span className="text-xs text-ink-muted">{t('purchase.status')}</span>
              <div className="mt-0.5">
                <StatusBadge
                  tone={statusTone(document.header.status)}
                  label={statusLabel(document.header.status, t)}
                  struck={document.header.status === PurchaseInvoiceStatus.cancelled}
                />
              </div>
            </div>
            <Detail label={t('purchase.currency')} value={document.currency} />
            {document.returnsInvoiceNumber && (
              <Detail
                label={t('purchase.againstInvoice')}
                value={
                  <>
                    {mayInvoices('view') ? (
                      <Link
                        to={`/purchase/invoices?open=${document.returnsInvoiceId}`}
                        className="cell-link"
                      >
                        {document.returnsInvoiceNumber}
                      </Link>
                    ) : (
                      document.returnsInvoiceNumber
                    )}
                    {document.returnsInvoiceDate && ` · ${document.returnsInvoiceDate}`}
                  </>
                }
              />
            )}
            {/* Every purchase names the supplier's own invoice; a return may name none. */}
            {(!isReturn || document.supplierInvoiceNumber) && (
              <Detail
                label={t('purchase.supplierInvoice')}
                value={document.supplierInvoiceNumber ?? '—'}
              />
            )}
            {(!isReturn || document.supplierInvoiceDate) && (
              <Detail
                label={t('purchase.supplierInvoiceDate')}
                value={document.supplierInvoiceDate ?? '—'}
              />
            )}
            {!isReturn && (
              <Detail
                label={t('purchase.paymentMode')}
                value={purchasePaymentLabel(
                  document.paymentMode ?? PurchasePaymentMode.credit,
                  t,
                  document.onlinePaymentType,
                )}
              />
            )}
            {(document.amountPaid ?? 0) > 0 && (
              <Detail
                label={t('purchase.paidNow')}
                value={moneyAlways(document.amountPaid ?? 0)}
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
                label={t('purchase.narration')}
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
                  <th className="px-2 py-1 text-start">{t('purchase.product')}</th>
                  <th className="px-2 py-1 text-start">{t('purchase.batch')}</th>
                  <th className="px-2 py-1 text-end">{t('purchase.quantity')}</th>
                  <th className="px-2 py-1 text-end">{t('purchase.rate')}</th>
                  <th className="px-2 py-1 text-end">{t('purchase.taxable')}</th>
                  <th className="px-2 py-1 text-end">{t('purchase.tax')}</th>
                </tr>
              </thead>
              <tbody>
                {document.lines.map((line) => {
                  const product = productOf(line.productId);
                  return (
                    <tr key={line.lineNumber} className="border-t border-line">
                      <td data-label="#" className="px-2 py-1">
                        {line.lineNumber}
                      </td>
                      <td data-label={t('purchase.product')} className="px-2 py-1">
                        <span className="font-medium text-ink">
                          {product
                            ? `${product.code} — ${product.description}`
                            : products.isPending
                              ? '…'
                              : line.productId}
                        </span>
                        {line.expiresOn && (
                          <span className="block text-xs text-ink-muted">
                            {t('purchase.expiresOn')} <bdi>{line.expiresOn}</bdi>
                          </span>
                        )}
                        {line.serialNumbers.length > 0 && (
                          <span className="block font-mono text-xs break-words text-ink-muted">
                            {line.serialNumbers.join(', ')}
                          </span>
                        )}
                      </td>
                      <td
                        data-label={t('purchase.batch')}
                        className="px-2 py-1 tabular-nums text-xs"
                      >
                        {line.batchNumber ?? '—'}
                      </td>
                      <td
                        data-label={t('purchase.quantity')}
                        className="px-2 py-1 text-end tabular-nums"
                      >
                        {quantityText(line.quantity)}
                        {(line.returnedQuantity ?? 0) > 0 && (
                          <span className="block text-xs text-ink-muted">
                            {t('sales.returnedQuantity', {
                              quantity: line.returnedQuantity,
                            })}
                          </span>
                        )}
                      </td>
                      <td
                        data-label={t('purchase.rate')}
                        className="px-2 py-1 text-end tabular-nums"
                      >
                        {moneyAlways(line.rate)}
                      </td>
                      <td
                        data-label={t('purchase.taxable')}
                        className="px-2 py-1 text-end tabular-nums"
                      >
                        {moneyAlways(line.taxable)}
                      </td>
                      <td
                        data-label={t('purchase.tax')}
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
            The same ladder the draft was entered against, rather than four money
            figures scattered among the dates and the supplier's reference. A bill
            reads down: what the goods came to, what came off, what is taxable, the
            tax, the charges, and what is owed. Gross and discount are added up from
            the lines because the header carries neither — it keeps the taxable value,
            which is what is left after the discount.
          */}
          <div className="flex flex-wrap items-end justify-end gap-6">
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

          {document.header.status === PurchaseInvoiceStatus.draft && (
            <>
              {/*
                Where the supplier's invoice number is actually needed. The draft
                was allowed to exist without it; posting is what makes the input
                tax reclaimable, and a purchase posted without the number is one
                somebody has to find again at a return.
              */}
              {document.kind !== PurchaseDocumentKind.return &&
                document.mode === PurchaseTaxMode.tax &&
                !document.supplierInvoiceNumber && (
                  <p className="alert-warn text-xs">
                    {t('purchase.supplierInvoiceMissing')}
                  </p>
                )}
            </>
          )}
        </>
      )}

      {/* Everything that can be done with the document, along the foot. */}
      <div className="form-actions items-end">
        {outcome}
        {document && may('print') && (
          <ModalButton shortcut="print" onClick={() => setPrinting(true)}>
            <IconPrinter className="size-4" />
            {t('printing.print')}
          </ModalButton>
        )}
        <div className="ms-auto flex flex-wrap items-end justify-end gap-2">
          {document && document.header.status !== PurchaseInvoiceStatus.cancelled && (
            <>
              {may('edit') && (
                <ModalButton disabled={busy} onClick={() => onEdit(document)}>
                  {t('purchase.edit')}
                </ModalButton>
              )}
              {may('delete') && (
                <>
                  <TextField
                    label={t('purchase.cancelReason')}
                    className="max-sm:min-w-0 max-sm:flex-1"
                    size="sm"
                    value={reason}
                    onChange={setReason}
                  />
                  <ModalButton
                    disabled={busy || reason.trim() === ''}
                    onClick={() => onCancel(id, reason.trim())}
                  >
                    {t('purchase.cancelDocument')}
                  </ModalButton>
                </>
              )}
            </>
          )}
          <ModalButton onClick={onClose}>{t('purchase.close')}</ModalButton>
          {document &&
            document.header.status === PurchaseInvoiceStatus.draft &&
            may('create') && (
              <ModalButton primary disabled={busy} onClick={() => onPost(id)}>
                {t('purchase.post')}
              </ModalButton>
            )}
        </div>
      </div>
    </Modal>
  );
}

function statusLabel(status: number, t: (key: string) => string): string {
  if (status === PurchaseInvoiceStatus.posted) return t('purchase.posted');
  if (status === PurchaseInvoiceStatus.cancelled) return t('purchase.cancelled');

  return t('purchase.draft');
}

/** Posted is done, cancelled did not happen, and a draft is still somebody's to finish. */
function statusTone(status: number): StatusTone {
  if (status === PurchaseInvoiceStatus.posted) return 'success';
  if (status === PurchaseInvoiceStatus.cancelled) return 'danger';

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

/** A purchase on paper, with what it names looked up. */
function PurchasePrint({
  document,
  onDone,
}: {
  readonly document: PurchaseInvoiceDetail;
  readonly onDone: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();

  const suppliers = useQuery<readonly SupplierSummary[], ApiError>({
    queryKey: ['suppliers', 'picker'],
    queryFn: () => listSuppliers('', true),
  });
  const warehouses = useQuery<readonly WarehouseSummary[], ApiError>({
    queryKey: ['warehouses', false],
    queryFn: () => listMaster<WarehouseSummary>('warehouses', false),
  });
  const products = useQuery<readonly ProductSummary[], ApiError>({
    queryKey: ['products', 'picker'],
    queryFn: () => listProducts('', '', false),
  });

  if (suppliers.isPending || warehouses.isPending || products.isPending) {
    return <p className="text-sm text-ink-muted">{t('common.loading')}</p>;
  }

  return (
    <PrintCenter
      document={printablePurchase(
        document,
        {
          suppliers: suppliers.data ?? [],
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
      onDone={onDone}
    />
  );
}

/** How a purchase was paid for, in words. */
function purchasePaymentLabel(
  mode: number,
  t: (key: string) => string,
  onlineType?: string | null,
): string {
  if (mode === PurchasePaymentMode.cash) return t('paymentModes.cash');
  if (mode === PurchasePaymentMode.card) return t('paymentModes.card');
  if (mode === PurchasePaymentMode.online) {
    return onlineType
      ? `${t('paymentModes.online')} · ${onlineType}`
      : t('paymentModes.online');
  }

  return t('paymentModes.credit');
}
