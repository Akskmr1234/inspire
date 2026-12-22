import { daysAgo, today } from '@/lib/dates';
import type { SelectOption } from '@/components/SearchSelect';
import { moneyAlways, roundMoney } from '@/lib/money';
import {
  getPurchaseOrder,
  getSalesOrder,
  listPurchaseOrders,
  listSalesOrders,
  OrderStatus,
  type OrderLineDetail,
  type PurchaseOrderDetail,
  type PurchaseOrderSummary,
  type SalesOrderDetail,
  type SalesOrderSummary,
} from '@/lib/orders';
import {
  listPurchaseInvoices,
  PurchaseDocumentKind,
  PurchaseInvoiceStatus,
} from '@/lib/purchase';
import { listSalesInvoices, SalesDocumentKind, SalesInvoiceStatus } from '@/lib/sales';
import { listUnbilledNotes } from '@/lib/stock';

/**
 * What a new document can be loaded from, and what is left of it to load.
 *
 * An order is billed once, and so are the goods on a note. Everything here is about what
 * has not been billed yet: a list that offered an order already invoiced, or a line that
 * offered goods already delivered, would be offering to bill them twice.
 */

/** One document a new one can be loaded from. */
export interface ReferenceOption {
  readonly id: string;
  readonly number: string;
  readonly date: string;
  readonly party: string;
  /** What it comes to; null where it names no price, as a delivery note does not. */
  readonly total: number | null;
  /** Anything else worth knowing before picking it: that it is still a draft. */
  readonly remark?: string;
  /** What else it may be looked for by, without being shown: a reference, a party's code. */
  readonly keywords?: string;
}

/** A posted invoice as a picker of one party's own shows it: their name goes without saying. */
export function invoiceChoice(option: ReferenceOption): SelectOption {
  return {
    value: option.id,
    label: option.number,
    detail: [option.date, option.remark].filter(Boolean).join(' · '),
    ...(option.total === null ? {} : { meta: moneyAlways(option.total) }),
    ...(option.keywords ? { keywords: option.keywords } : {}),
  };
}

/** The words of a document's other names, for a picker to match. */
function alsoKnownAs(...names: readonly (string | null | undefined)[]): {
  readonly keywords?: string;
} {
  const keywords = names.filter(Boolean).join(' ');

  return keywords ? { keywords } : {};
}

/** The most documents of one kind offered at a time. */
const MOST = 100;

/** How far back a note that nobody has billed is still offered. */
const NOTE_DAYS = 365;

function newestFirst(options: readonly ReferenceOption[]): readonly ReferenceOption[] {
  return [...options].sort(
    (one, other) =>
      other.date.localeCompare(one.date) || other.number.localeCompare(one.number),
  );
}

function salesOption(row: SalesOrderSummary, remark?: string): ReferenceOption {
  return {
    id: row.salesOrderId,
    number: row.number,
    date: row.date,
    party: row.customerName,
    total: row.total,
    ...(remark ? { remark } : {}),
    ...alsoKnownAs(row.customerCode, row.referenceNumber),
  };
}

function purchaseOption(row: PurchaseOrderSummary, remark?: string): ReferenceOption {
  return {
    id: row.purchaseOrderId,
    number: row.number,
    date: row.date,
    party: row.supplierName,
    total: row.total,
    ...(remark ? { remark } : {}),
    ...alsoKnownAs(row.supplierCode, row.referenceNumber),
  };
}

/**
 * The sales orders - or quotations - with something left to bill, and the drafts.
 *
 * The drafts are named as such rather than left out: somebody looking for one they have
 * just entered should find it, and find out why it cannot be billed yet.
 */
export async function openSalesOrders(
  kind: number,
  draft: string,
  search: string,
): Promise<readonly ReferenceOption[]> {
  const [open, drafts] = await Promise.all([
    listSalesOrders({ search, outstandingOnly: true }, 1, MOST, kind),
    listSalesOrders({ search, status: OrderStatus.draft }, 1, MOST, kind),
  ]);

  return newestFirst([
    ...open.items.map((row) => salesOption(row)),
    ...drafts.items.map((row) => salesOption(row, draft)),
  ]);
}

/** The purchase orders with something left to bill, and the drafts. */
export async function openPurchaseOrders(
  draft: string,
  search: string,
): Promise<readonly ReferenceOption[]> {
  const [open, drafts] = await Promise.all([
    listPurchaseOrders({ search, outstandingOnly: true }, 1, MOST),
    listPurchaseOrders({ search, status: OrderStatus.draft }, 1, MOST),
  ]);

  return newestFirst([
    ...open.items.map((row) => purchaseOption(row)),
    ...drafts.items.map((row) => purchaseOption(row, draft)),
  ]);
}

/** The posted sales a return can be against, newest first. */
export async function postedSales(
  search: string,
  customerId = '',
): Promise<readonly ReferenceOption[]> {
  const found = await listSalesInvoices(
    {
      kind: SalesDocumentKind.invoice,
      status: SalesInvoiceStatus.posted,
      customerLedgerId: customerId,
      search,
    },
    1,
    MOST,
  );

  return found.items.map((row) => ({
    id: row.salesInvoiceId,
    number: row.number,
    date: row.date,
    party: row.billingName || row.customerName,
    total: row.total,
    ...alsoKnownAs(row.customerName, row.customerCode, row.referenceNumber),
  }));
}

/** The posted purchases goods can be sent back against, newest first. */
export async function postedPurchases(
  search: string,
  supplierId = '',
): Promise<readonly ReferenceOption[]> {
  const found = await listPurchaseInvoices(
    {
      kind: PurchaseDocumentKind.invoice,
      status: PurchaseInvoiceStatus.posted,
      supplierLedgerId: supplierId,
      search,
    },
    1,
    MOST,
  );

  return found.items.map((row) => ({
    id: row.purchaseInvoiceId,
    number: row.number,
    date: row.date,
    party: row.supplierName,
    total: row.total,
    // Theirs is the number on the paper somebody is holding.
    ...(row.supplierInvoiceNumber ? { remark: row.supplierInvoiceNumber } : {}),
    ...alsoKnownAs(row.supplierCode),
  }));
}

/** The delivery or receipt notes of the last year that nobody has billed yet. */
export async function unbilledNotes(type: number): Promise<readonly ReferenceOption[]> {
  const notes = await listUnbilledNotes(daysAgo(NOTE_DAYS), today(), type);

  return newestFirst(
    notes.map((note) => ({
      id: note.id,
      number: note.number,
      date: note.date,
      party: note.partyName ?? '',
      // What the goods cost the firm, which is not what the bill will come to.
      total: null,
      ...(note.referenceNumber ? { remark: note.referenceNumber } : {}),
    })),
  );
}

/** The rate a line was taxed at: its heads added up, or worked back from the amounts. */
export function taxRateOf(line: {
  readonly tax: number;
  readonly taxable: number;
  readonly components?: readonly { readonly percentage: number }[];
}): number {
  // CGST and SGST make the GST rate between them.
  const heads = (line.components ?? []).reduce((sum, head) => sum + head.percentage, 0);

  if (heads > 0) return heads;

  return line.taxable > 0 ? Math.round((line.tax / line.taxable) * 10_000) / 100 : 0;
}

/** Part of an ordered line, at what was agreed for it. */
export interface AgreedLine {
  readonly productId: string;
  readonly quantity: number;
  readonly rate: number;
  /** The discount on this much of it. */
  readonly discount: number;
  readonly taxPercentage: number;
}

/** So much of an ordered line, with the share of its discount that goes with it. */
function partOf(line: OrderLineDetail, quantity: number, places: number): AgreedLine {
  const discount = line.quantity > 0 ? (line.discount * quantity) / line.quantity : 0;

  return {
    productId: line.productId,
    quantity,
    rate: line.rate,
    discount: roundMoney(discount, places),
    taxPercentage: taxRateOf(line),
  };
}

/**
 * What is left of an order's lines to bill: still owed, and not already gone out or come
 * in on a note that is waiting for its own bill.
 */
export function leftToBill(
  lines: readonly OrderLineDetail[],
  places: number,
): readonly AgreedLine[] {
  return lines.flatMap((line) => {
    const left =
      Math.round((line.outstandingQuantity - (line.notedQuantity ?? 0)) * 1_000_000) /
      1_000_000;

    return left > 0 ? [partOf(line, left, places)] : [];
  });
}

/** One line of a posted invoice, as far as returning it goes. */
interface ReturnableLine {
  readonly quantity: number;
  readonly freeQuantity?: number;
  readonly discount: number;
  readonly serialNumbers?: readonly string[];
  readonly returnedQuantity?: number;
  readonly returnedSerialNumbers?: readonly string[] | null;
}

/**
 * What of an invoice's lines can still be returned: less what its other returns have
 * taken, with the units and the share of the discount that go with the rest.
 *
 * What was charged for is taken to come back first, so the units left over at the end are
 * the ones that went for nothing.
 */
export function leftToReturn<TLine extends ReturnableLine>(
  lines: readonly TLine[],
  places: number,
): readonly TLine[] {
  const exact = (quantity: number): number =>
    Math.round(quantity * 1_000_000) / 1_000_000;

  return lines.flatMap((line) => {
    const returned = line.returnedQuantity ?? 0;
    if (returned <= 0) return [line];

    const left = exact(line.quantity + (line.freeQuantity ?? 0) - returned);
    if (left <= 0) return [];

    const quantity = Math.max(0, exact(line.quantity - returned));
    const gone = new Set(line.returnedSerialNumbers ?? []);

    return [
      {
        ...line,
        quantity,
        ...(line.freeQuantity === undefined
          ? {}
          : { freeQuantity: exact(left - quantity) }),
        discount: roundMoney(
          line.quantity > 0 ? (line.discount * quantity) / line.quantity : 0,
          places,
        ),
        serialNumbers: (line.serialNumbers ?? []).filter((number) => !gone.has(number)),
      },
    ];
  });
}

/** The units a return can name: those of the invoice it is against. */
export interface InvoiceUnits {
  /** The invoice's number. */
  readonly invoice: string;
  /** Its units of one product that have not come back. */
  readonly numbers: readonly string[];
}

/**
 * The units of a product that an invoice carried and has not had back.
 *
 * Nothing where it left any of them unnamed, since a unit it does not list may then be
 * the one it did not name.
 */
export function unitsToReturn(
  invoice:
    | {
        readonly header: { readonly number: string };
        readonly lines: readonly (ReturnableLine & { readonly productId: string })[];
      }
    | undefined,
  productId: string,
): InvoiceUnits | undefined {
  const lines = invoice?.lines.filter((line) => line.productId === productId) ?? [];
  const named = lines.flatMap((line) => line.serialNumbers ?? []);
  const carried = lines.reduce(
    (sum, line) => sum + line.quantity + (line.freeQuantity ?? 0),
    0,
  );
  if (!invoice || named.length === 0 || named.length < carried) return undefined;

  const gone = new Set(lines.flatMap((line) => line.returnedSerialNumbers ?? []));

  return {
    invoice: invoice.header.number,
    numbers: named.filter((number) => !gone.has(number)),
  };
}

/** How much of a line its discount was given on. */
export interface DiscountBasis {
  readonly quantity: number;
  readonly discount: number;
}

/** A loaded line's discount, as an entry screen holds it, and what it was given on. */
export function discountOf(line: DiscountBasis): {
  readonly discount: string;
  readonly discountFor?: DiscountBasis;
} {
  const { quantity, discount } = line;

  return {
    discount: String(discount),
    ...(discount > 0 && quantity > 0 ? { discountFor: { quantity, discount } } : {}),
  };
}

/**
 * A change to a line, with the discount it was loaded with following its quantity.
 *
 * An invoice's discount is off the whole line. Returning one of four, or billing half of
 * what was ordered, takes only that much of it - until somebody types a discount of their
 * own, which stays as typed.
 */
export function keepingItsShare<
  TLine extends { readonly discountFor?: DiscountBasis | undefined },
>(
  line: TLine | undefined,
  patch: Partial<TLine & { quantity: string; discount: string; productId: string }>,
  places: number,
): typeof patch {
  if (!line?.discountFor) return patch;

  if (patch.discount !== undefined || patch.productId !== undefined) {
    return { ...patch, discountFor: undefined };
  }
  if (patch.quantity === undefined) return patch;

  const { quantity, discount } = line.discountFor;
  const share = (discount * (Number(patch.quantity) || 0)) / quantity;

  return { ...patch, discount: String(roundMoney(share, places)) };
}

/** Whether part of an order has been billed, so the charges it quoted have gone with it. */
export function isPartlyBilled(lines: readonly OrderLineDetail[]): boolean {
  return lines.some((line) => line.invoicedQuantity > 0);
}

/** What an order agreed for some of a product, for a note whose goods it asked for. */
export function agreedFor(
  lines: readonly OrderLineDetail[],
  productId: string,
  quantity: number,
  places: number,
): AgreedLine | undefined {
  const line = lines.find((ordered) => ordered.productId === productId);

  return line ? partOf(line, quantity, places) : undefined;
}

/**
 * The open order a delivery note was filled from, which it names by number and by
 * nothing else.
 */
export async function salesOrderNamed(
  number: string | null | undefined,
  customerId: string,
): Promise<SalesOrderDetail | null> {
  if (!number?.trim() || !customerId) return null;

  const found = await listSalesOrders(
    { search: number.trim(), partyLedgerId: customerId, status: OrderStatus.confirmed },
    1,
    MOST,
  );
  const row = found.items.find((order) => order.number === number.trim());

  return row ? getSalesOrder(row.salesOrderId) : null;
}

/** The open order a receipt note came in against. */
export async function purchaseOrderNamed(
  number: string | null | undefined,
  supplierId: string,
): Promise<PurchaseOrderDetail | null> {
  if (!number?.trim() || !supplierId) return null;

  const found = await listPurchaseOrders(
    { search: number.trim(), partyLedgerId: supplierId, status: OrderStatus.confirmed },
    1,
    MOST,
  );
  const row = found.items.find((order) => order.number === number.trim());

  return row ? getPurchaseOrder(row.purchaseOrderId) : null;
}
