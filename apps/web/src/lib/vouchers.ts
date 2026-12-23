import { request } from '@/lib/api';
import { stockRight } from '@/lib/rights';
import { StockDocumentType } from '@/lib/stock';

/** Voucher types, matching the API's VoucherType enum. */
export const VoucherType = {
  cashReceipt: 1,
  bankReceipt: 2,
  cashPayment: 3,
  bankPayment: 4,
  journal: 5,
  contra: 6,
  openingBalance: 7,
} as const;

/** The three kinds of money document, each with a list and an entry screen of its own. */
export type VoucherKind = 'receipt' | 'payment' | 'journal';

/** The voucher types each kind's list shows. */
export const KIND_TYPES: Record<VoucherKind, readonly number[]> = {
  receipt: [VoucherType.cashReceipt, VoucherType.bankReceipt],
  payment: [VoucherType.cashPayment, VoucherType.bankPayment],
  journal: [VoucherType.journal, VoucherType.contra],
};

/** Where each kind's list lives; its entry screen is `/new` beneath it, and `/:id` edits. */
export const KIND_PATH: Record<VoucherKind, string> = {
  receipt: '/accounting/receipts',
  payment: '/accounting/payments',
  journal: '/accounting/journals',
};

/** The kind a voucher type is entered and listed as. */
export function kindOf(type: number): VoucherKind {
  if (type === VoucherType.cashReceipt || type === VoucherType.bankReceipt) {
    return 'receipt';
  }

  if (type === VoucherType.cashPayment || type === VoucherType.bankPayment) {
    return 'payment';
  }

  return 'journal';
}

/** A voucher's names for the `voucherTypes.<name>` lookup, by wire value. */
export const TYPE_NAME: Record<number, string> = {
  1: 'CashReceipt',
  2: 'BankReceipt',
  3: 'CashPayment',
  4: 'BankPayment',
  5: 'Journal',
  6: 'Contra',
  7: 'OpeningBalance',
};

/**
 * The `voucherTypes.<name>` key for a type as the server sends it - its number, or its
 * name - or null for one this version does not know.
 */
export function voucherTypeKey(type: number | string | null | undefined): string | null {
  if (type === null || type === undefined || type === '') {
    return null;
  }

  const name = TYPE_NAME[Number(type)] ?? String(type);

  return Object.values(TYPE_NAME).includes(name) ? `voucherTypes.${name}` : null;
}

/** The voucher statuses, keyed by wire value. */
export const VoucherStatus = { draft: 1, posted: 2, cancelled: 3 } as const;

/** The transaction that wrote a voucher, where one did. */
export interface VoucherOrigin {
  /** Its kind as the server names it: Sales, SalesReturn, Purchase, PurchaseReceipt… */
  readonly type: string;
  readonly id: string;
  readonly number: string;
  readonly isStockDocument: boolean;
  /**
   * Whether the entry is that transaction's alone to change: the journal behind an
   * invoice is, and the receipt taken with it can still be corrected as a receipt.
   */
  readonly ownsEntry: boolean;
}

/** Whether a voucher can be corrected or cancelled as itself. */
export function isOpenToChange(voucher: {
  readonly status: number;
  readonly origin?: VoucherOrigin | null;
}): boolean {
  return voucher.status !== VoucherStatus.cancelled && !voucher.origin?.ownsEntry;
}

/** Where the document behind a voucher opens, and what somebody needs to see it there. */
export function originPlace(
  origin: VoucherOrigin,
): { readonly to: string; readonly permission: string } | null {
  if (origin.isStockDocument) {
    const kind = `${origin.type.charAt(0).toLowerCase()}${origin.type.slice(1)}`;
    const type = (StockDocumentType as Readonly<Record<string, number>>)[kind];

    return {
      to: `/inventory/stock?open=${origin.id}`,
      permission: `${stockRight(type ?? StockDocumentType.materialReceipt)}:view`,
    };
  }

  const place = {
    Sales: ['/sales/invoices', 'sales:invoice:view'],
    SalesReturn: ['/sales/returns', 'sales:return:view'],
    Purchase: ['/purchase/invoices', 'purchase:invoice:view'],
    PurchaseReturn: ['/purchase/returns', 'purchase:return:view'],
  }[origin.type];

  return place === undefined
    ? null
    : { to: `${place[0]}?open=${origin.id}`, permission: place[1] ?? '' };
}

/** One voucher on a list. */
export interface VoucherListLine {
  readonly voucherId: string;
  readonly date: string;
  readonly voucherNumber: string;
  readonly type: number;
  readonly status: number;
  readonly referenceNumber: string | null;
  readonly narration: string | null;
  readonly currency: string;
  readonly exchangeRate: number;
  readonly documentAmount: number;
  readonly baseAmount: number;
  /** The ledgers debited, by name. */
  readonly debitLedgers: string | null;
  /** The ledgers credited, by name. */
  readonly creditLedgers: string | null;
  readonly origin?: VoucherOrigin | null;
}

export interface VoucherList {
  readonly from: string;
  readonly to: string;
  readonly currency: string;
  readonly vouchers: readonly VoucherListLine[];
  readonly voucherCount: number;
  readonly totalBaseAmount: number;
}

/** Lists one kind's vouchers over a period. */
export function listVouchers(
  kind: VoucherKind,
  from: string,
  to: string,
  status: string,
): Promise<VoucherList> {
  const params = new URLSearchParams({ from, to });

  for (const type of KIND_TYPES[kind]) {
    params.append('types', String(type));
  }

  if (status) {
    params.set('status', status);
  }

  return request<VoucherList>(`/accounting/vouchers?${params.toString()}`);
}

/** A bill a voucher settled. */
export interface VoucherSettlement {
  readonly billId: string;
  readonly ledgerId: string;
  readonly billNumber: string;
  readonly billDate: string;
  readonly dueDate: string;
  readonly billAmount: number;
  /** What is still owed after this voucher. */
  readonly outstanding: number;
  /** What this voucher settled. */
  readonly amount: number;
}

/** A cheque a voucher recorded. */
export interface VoucherCheque {
  readonly partyLedgerId: string;
  readonly chequeNumber: string;
  readonly instrumentDate: string;
  readonly amount: number;
  readonly bankLedgerId: string | null;
  readonly drawnOnBank: string | null;
  readonly accountNumber: string | null;
  readonly inFavourOf: string | null;
}

/** A voucher as the server reads it back, to be reopened on its entry screen. */
export interface VoucherDetail {
  readonly voucherId: string;
  readonly number: string;
  readonly type: number;
  readonly status: number;
  readonly date: string;
  readonly currency: string;
  readonly baseCurrency: string;
  readonly exchangeRate: number;
  readonly referenceNumber: string | null;
  readonly narration: string | null;
  readonly paymentMode: string | null;
  readonly lines: readonly {
    readonly lineNumber: number;
    readonly ledgerId: string;
    readonly side: number;
    readonly debitAmount: number;
    readonly creditAmount: number;
    readonly narration: string | null;
  }[];
  readonly settlements?: readonly VoucherSettlement[] | null;
  readonly cheques?: readonly VoucherCheque[] | null;
  readonly origin?: VoucherOrigin | null;
}

export function getVoucher(voucherId: string): Promise<VoucherDetail> {
  return request<VoucherDetail>(`/accounting/vouchers/${voucherId}`);
}
