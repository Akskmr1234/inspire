import type { EditRequestSummary } from '@/lib/approvals';
import { request } from '@/lib/api';
import type { PagedResult } from '@/lib/sales';

/**
 * The purchase documents. The specification gives purchase no section of its own —
 * it appears throughout §7, §9, §10 and §12 as the mirror of sales — so this follows
 * the sales module’s shape wherever the two are the same thing pointed two ways.
 *
 * A purchase and a debit note are one kind of document running in opposite directions,
 * which is why there is one set of endpoints and one screen rather than two of each. The
 * numbers are the server's enums, which the wire carries as integers.
 */
export const PurchaseDocumentKind = { invoice: 1, return: 2 } as const;

/** Where a purchase document stands. */
export const PurchaseInvoiceStatus = { draft: 1, posted: 2, cancelled: 3 } as const;

/**
 * How a purchase was paid for, numbered as a sale's is: on account, in cash, online
 * (a bank transfer or UPI) or by the firm's card.
 */
export const PurchasePaymentMode = { credit: 1, cash: 2, online: 3, card: 4 } as const;

/** A purchase document as the list shows it. */
export interface PurchaseInvoiceSummary {
  readonly purchaseInvoiceId: string;
  readonly number: string;
  readonly kind: number;
  readonly date: string;
  readonly supplierLedgerId: string;
  readonly supplierCode: string;
  readonly supplierName: string;
  readonly status: number;
  readonly currency: string;
  readonly supplierInvoiceNumber: string | null;
  readonly supplierInvoiceDate: string | null;
  readonly lineCount: number;
  readonly taxable: number;
  readonly tax: number;
  readonly total: number;
  /** How it was paid for. */
  readonly paymentMode?: number;
  /** What was paid with it. */
  readonly amountPaid?: number;
  /** How an online payment was made. */
  readonly onlinePaymentType?: string | null;
}

/** One tax head as it was charged on a line. */
export interface PurchaseInvoiceLineTax {
  readonly component: number;
  readonly percentage: number;
  readonly amount: number;
}

/** One line of a document, as read back. */
export interface PurchaseInvoiceLineDetail {
  readonly lineNumber: number;
  readonly productId: string;
  /** A number rather than an identifier: the purchase is what opens the batch. */
  readonly batchNumber: string | null;
  readonly expiresOn: string | null;
  readonly unitId: string;
  readonly quantity: number;
  readonly stockQuantity: number;
  readonly rate: number;
  readonly discount: number;
  readonly taxable: number;
  readonly tax: number;
  readonly components: readonly PurchaseInvoiceLineTax[];
  readonly serialNumbers: readonly string[];
  /** What the batch is to sell at, where it was stated. */
  readonly sellingRate?: number | null;
  /** How many have gone back to the supplier, and the units named among them. */
  readonly returnedQuantity?: number;
  readonly returnedSerialNumbers?: readonly string[] | null;
}

/** A charge carried beside the goods. */
export interface PurchaseInvoiceChargeDetail {
  readonly ledgerId: string;
  readonly amount: number;
  readonly isAddition: boolean;
}

/** The header figures of a document. */
export interface PurchaseInvoiceHeader {
  readonly purchaseInvoiceId: string;
  readonly number: string;
  readonly status: number;
  readonly taxable: number;
  readonly tax: number;
  readonly chargeTotal: number;
  readonly roundingDifference: number;
  readonly total: number;
}

/** A document in full. */
export interface PurchaseInvoiceDetail {
  readonly header: PurchaseInvoiceHeader;
  readonly date: string;
  readonly supplierLedgerId: string;
  readonly warehouseId: string;
  readonly mode: number;
  readonly currency: string;
  readonly supplierInvoiceNumber: string | null;
  readonly supplierInvoiceDate: string | null;
  readonly narration: string | null;
  readonly kind: number;
  readonly returnsInvoiceId: string | null;
  readonly lines: readonly PurchaseInvoiceLineDetail[];
  readonly charges: readonly PurchaseInvoiceChargeDetail[];
  readonly stockDocumentId: string | null;
  readonly billId: string | null;
  readonly journalVoucherId: string | null;
  /** How it was paid for. */
  readonly paymentMode?: number;
  /** What was paid to the supplier with it. */
  readonly amountPaid?: number;
  /** The cash or bank account the payment came out of. */
  readonly paidFromLedgerId?: string | null;
  /** The payment's own reference: a transfer's ID or a card's approval code. */
  readonly paymentReference?: string | null;
  /** The payment posting raised for it. */
  readonly paymentVoucherId?: string | null;
  /** How an online payment was made. */
  readonly onlinePaymentType?: string | null;
  /** The receipt note it bills, whose goods had already come in. */
  readonly receiptNoteId?: string | null;
  /** The number of the purchase a return is against. */
  readonly returnsInvoiceNumber?: string | null;
  /** The date of the purchase a return is against. */
  readonly returnsInvoiceDate?: string | null;
  /** The supplier's own number on that purchase. */
  readonly returnsSupplierInvoiceNumber?: string | null;
  /** The date on the supplier's own invoice. */
  readonly returnsSupplierInvoiceDate?: string | null;
}

/** What posting produced. */
export interface PostPurchaseInvoiceResponse {
  readonly purchaseInvoiceId: string;
  readonly number: string;
  /** Absent where nothing bought is kept in stock. */
  readonly stockDocumentId: string | null;
  readonly stockDocumentNumber: string | null;
  readonly billId: string | null;
  readonly journalVoucherId: string;
  readonly total: number;
}

/** One product on a document being entered. */
export interface PurchaseLineInput {
  readonly productId: string;
  readonly quantity: number;
  readonly rate: number;
  /**
   * The rate the supplier charged tax at, supplied per line.
   *
   * Read off their invoice rather than defaulted from the product master, which carries no
   * tax rate — see the note in the README.
   */
  readonly taxPercentage: number;
  readonly unitId?: string | null;
  readonly discount?: number;
  /** The batch the goods arrived in. Typed, not chosen: this is what opens it. */
  readonly batchNumber?: string | null;
  readonly expiresOn?: string | null;
  /** What the batch is to sell at, per entered unit. */
  readonly sellingRate?: number | null;
  readonly serialNumbers?: readonly string[];
}

/**
 * How a document treats tax, matching the API's TaxMode enum.
 *
 * Re-exported here rather than reached for through the sales module: a purchase
 * screen importing a sales constant is how the two end up coupled by accident.
 */
export const PurchaseTaxMode = { nonTax: 1, tax: 2, cst: 3 } as const;

/** One charge on a document being entered. */
export interface PurchaseChargeInput {
  readonly ledgerId: string;
  /** Always positive. The firm's charge matrix decides which way it moves the total. */
  readonly amount: number;
}

/** What the list is narrowed by. */
export interface PurchaseFilter {
  readonly from?: string;
  readonly to?: string;
  readonly kind?: number | '';
  readonly status?: number | '';
  readonly supplierLedgerId?: string;
  readonly search?: string;
}

/** Whether a kind of document sends goods back rather than buying them. */
export function isPurchaseReturn(kind: number): boolean {
  return kind === PurchaseDocumentKind.return;
}

/** Lists purchase documents, newest first. One page at a time. */
export async function listPurchaseInvoices(
  filter: PurchaseFilter,
  page: number,
  pageSize = 25,
): Promise<PagedResult<PurchaseInvoiceSummary>> {
  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });

  if (filter.from) query.set('from', filter.from);
  if (filter.to) query.set('to', filter.to);
  if (filter.kind !== '' && filter.kind !== undefined)
    query.set('kind', String(filter.kind));
  if (filter.status !== '' && filter.status !== undefined) {
    query.set('status', String(filter.status));
  }
  if (filter.supplierLedgerId) query.set('supplierLedgerId', filter.supplierLedgerId);
  if (filter.search?.trim()) query.set('search', filter.search.trim());

  return request<PagedResult<PurchaseInvoiceSummary>>(`/purchase/invoices?${query}`);
}

/** Reads one document, with its lines and what posting it produced. */
export async function getPurchaseInvoice(id: string): Promise<PurchaseInvoiceDetail> {
  return request<PurchaseInvoiceDetail>(`/purchase/invoices/${id}`);
}

/** What the entry screen sends, for a new document or a correction. */
export interface PurchaseInvoiceInput {
  readonly date: string;
  readonly supplierLedgerId: string;
  readonly warehouseId: string;
  readonly lines: readonly PurchaseLineInput[];
  readonly kind: number;
  /** Freight, packing, a settlement discount — whatever the document carries. */
  readonly charges?: readonly PurchaseChargeInput[];
  /** The tax mode. Omitted, the server defaults it from the firm's regime. */
  readonly mode?: number | null;
  readonly returnsInvoiceId?: string | null;
  /** The open order a new purchase fills. */
  readonly purchaseOrderId?: string | null;
  /** The receipt note a new purchase bills, whose goods have already come in. */
  readonly receiptNoteId?: string | null;
  readonly supplierInvoiceNumber?: string | null;
  readonly supplierInvoiceDate?: string | null;
  readonly narration?: string | null;
  /** In cash, online, by card or on account. */
  readonly paymentMode?: number;
  /** What is paid now. Ignored where paid in full. */
  readonly amountPaid?: number;
  /** Pays the whole total, as the server rounds it. */
  readonly paidInFull?: boolean;
  /** The cash or bank account the payment comes out of. */
  readonly paidFromLedgerId?: string | null;
  readonly paymentReference?: string | null;
  readonly onlinePaymentType?: string | null;
}

/**
 * Enters a document as a draft, or posts it in the same step where asked.
 *
 * Posting with it is all or nothing: refused, no draft is left behind, so putting it right
 * and saving again enters it once.
 */
export async function createPurchaseInvoice(
  input: PurchaseInvoiceInput & { readonly post?: boolean },
): Promise<PurchaseInvoiceHeader> {
  return request<PurchaseInvoiceHeader>('/purchase/invoices', {
    method: 'POST',
    body: input,
  });
}

/**
 * Corrects a purchase, keeping its number.
 *
 * A draft is rewritten (and posted if asked). A posted one has its receipt, bill and
 * journal cancelled and is posted again as corrected, in one step on the server. Refused
 * once the supplier has been paid against it or the goods it brought in have gone out.
 */
export async function updatePurchaseInvoice(
  id: string,
  input: PurchaseInvoiceInput & {
    readonly post?: boolean;
    readonly reason?: string | null;
  },
): Promise<PurchaseInvoiceHeader | EditRequestSummary> {
  return request<PurchaseInvoiceHeader | EditRequestSummary>(`/purchase/invoices/${id}`, {
    method: 'PUT',
    body: input,
  });
}

/** Cancels a posted document, putting back everything posting it moved. */
export async function cancelPurchaseInvoice(
  id: string,
  reason: string,
): Promise<EditRequestSummary | undefined> {
  return request<EditRequestSummary | undefined>(`/purchase/invoices/${id}/cancel`, {
    method: 'POST',
    body: { reason },
  });
}

/** Posts a draft: the goods arrive, the debt is raised or debited, the books follow. */
export async function postPurchaseInvoice(
  id: string,
  creditDays?: number | null,
): Promise<PostPurchaseInvoiceResponse> {
  return request<PostPurchaseInvoiceResponse>(`/purchase/invoices/${id}/post`, {
    method: 'POST',
    body: { creditDays: creditDays ?? null },
  });
}
