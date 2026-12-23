import type { TFunction } from 'i18next';
import { currentDecimals, lineAmounts, moneyAlways, unitCost } from '@/lib/money';
import { PurchasePaymentMode, type PurchaseInvoiceDetail } from '@/lib/purchase';
import { quantityText } from '@/lib/quantity';
import {
  roundTotal,
  SalesDocumentKind,
  SalesPaymentMode,
  TaxMode,
  type SalesInvoiceDetail,
} from '@/lib/sales';
import type { VoucherDetail } from '@/lib/vouchers';

/*
  What a change held for approval would alter, set beside what stands now.

  The change is kept as it was sent - the whole document as it would be - so what differs
  has to be worked out. Without it somebody was asked to approve a list of lines, with
  nothing to say which of them was new and nothing at all of a customer, a discount or a
  payment that had been changed.
*/

/** One thing a held change would alter, in words. */
export interface Change {
  readonly what: string;
  /** Blank where there is nothing now: a line the change adds. */
  readonly now: string;
  /** Blank where the change leaves nothing: a line it takes off. */
  readonly proposed: string;
}

/** What a document names by id, looked up. */
export interface Names {
  readonly account: (id: string) => string;
  readonly product: (id: string) => string;
  readonly warehouse: (id: string) => string;
  readonly place: (id: string) => string;
  /** Whether a charge adds to a bill, as the firm has it set up. */
  readonly adds: (ledgerId: string) => boolean;
}

/** A document as words: what its header says, its lines, and what it comes to. */
interface Facts {
  readonly header: readonly (readonly [what: string, text: string])[];
  readonly lines: readonly { readonly name: string; readonly text: string }[];
  readonly total: string;
}

interface GoodsLine {
  readonly productId: string;
  readonly quantity: number;
  readonly rate: number;
  readonly discount?: number | null;
  readonly freeQuantity?: number | null;
  readonly taxPercentage?: number | null;
  readonly batchNumber?: string | null;
  readonly expiresOn?: string | null;
  readonly sellingRate?: number | null;
  readonly serialNumbers?: readonly string[] | null;
}

interface Charge {
  readonly ledgerId: string;
  readonly amount: number;
}

/** What a corrected sale or purchase shares, as the request holds it. */
interface GoodsProposal {
  readonly date: string;
  readonly warehouseId: string;
  readonly mode?: number | null;
  readonly narration?: string | null;
  readonly paymentMode?: number;
  readonly onlinePaymentType?: string | null;
  readonly paymentReference?: string | null;
  readonly paidInFull?: boolean;
  readonly lines: readonly GoodsLine[];
  readonly charges?: readonly Charge[] | null;
}

/** A corrected sale, as the request holds it. */
export interface SalesProposal extends GoodsProposal {
  readonly customerLedgerId: string;
  readonly referenceNumber?: string | null;
  readonly billingName?: string | null;
  readonly billingMobile?: string | null;
  readonly billingAddress?: string | null;
  readonly salesmanLedgerId?: string | null;
  readonly billingManLedgerId?: string | null;
  readonly areaId?: string | null;
  readonly routeId?: string | null;
  readonly driverLedgerId?: string | null;
  readonly agentLedgerId?: string | null;
  readonly amountReceived?: number;
  readonly receivedIntoLedgerId?: string | null;
  readonly roundTo?: number;
}

/** A corrected purchase, as the request holds it. */
export interface PurchaseProposal extends GoodsProposal {
  readonly supplierLedgerId: string;
  readonly supplierInvoiceNumber?: string | null;
  readonly supplierInvoiceDate?: string | null;
  readonly amountPaid?: number;
  readonly paidFromLedgerId?: string | null;
}

/** A corrected voucher, as the request holds it. */
export interface VoucherProposal {
  readonly date: string;
  readonly referenceNumber?: string | null;
  readonly narration?: string | null;
  readonly paymentMode?: string | null;
  readonly lines: readonly {
    readonly ledgerId: string;
    readonly side: number;
    readonly amount: number;
    readonly narration?: string | null;
  }[];
}

const DEBIT = 1;

/** What a held correction of a sale or a return would alter. */
export function salesChanges(
  now: SalesInvoiceDetail,
  proposed: SalesProposal,
  names: Names,
  t: TFunction,
): readonly Change[] {
  const isReturn = now.kind === SalesDocumentKind.return;
  const facts = (sale: SalesProposal, total: number, received: number): Facts => ({
    header: [
      [t('sales.date'), sale.date],
      [t('sales.customer'), named(sale.customerLedgerId, names.account)],
      [t('sales.warehouse'), named(sale.warehouseId, names.warehouse)],
      [t('sales.taxMode'), taxModeText(sale.mode ?? now.mode, t)],
      // Left blank, a sale takes its own number for one.
      [t('sales.referenceNo'), sale.referenceNumber || now.header.number],
      [t('sales.billingName'), sale.billingName ?? ''],
      [t('sales.customerMobile'), sale.billingMobile ?? ''],
      [t('sales.customerAddress'), sale.billingAddress ?? ''],
      [t('sales.salesman'), named(sale.salesmanLedgerId, names.account)],
      [t('sales.billingman'), named(sale.billingManLedgerId, names.account)],
      [t('sales.area'), named(sale.areaId, names.place)],
      [t('sales.route'), named(sale.routeId, names.place)],
      [t('sales.driver'), named(sale.driverLedgerId, names.account)],
      [t('sales.agent'), named(sale.agentLedgerId, names.account)],
      [t('sales.paymentMode'), paymentText(sale, SalesPaymentMode, t)],
      [
        t(isReturn ? 'sales.amountRefunded' : 'sales.amountReceived'),
        received === 0 ? '' : moneyAlways(received),
      ],
      [
        t(isReturn ? 'purchase.paidFrom' : 'sales.receivedInto'),
        received === 0 ? '' : named(sale.receivedIntoLedgerId, names.account),
      ],
      [t('sales.paymentReference'), sale.paymentReference ?? ''],
      [t('invoice.narration'), sale.narration ?? ''],
      ...chargesText(sale.charges, names),
    ],
    lines: goodsText(sale.lines, sale.mode ?? now.mode, names, t),
    total: moneyAlways(total),
  });

  const total = roundTotal(
    goodsTotal(proposed, now.mode, names),
    proposed.roundTo ?? 0,
    currentDecimals(),
  );

  return changesBetween(
    facts(
      {
        ...now,
        // A sale only names its batch; when that expires is the batch's own to say.
        lines: now.lines.map((line) => ({ ...asEntered(line), expiresOn: null })),
      },
      now.header.total,
      now.amountReceived,
    ),
    facts(
      proposed,
      total,
      proposed.paidInFull ? total : Math.min(proposed.amountReceived ?? 0, total),
    ),
    t,
  );
}

/** What a held correction of a purchase or a purchase return would alter. */
export function purchaseChanges(
  now: PurchaseInvoiceDetail,
  proposed: PurchaseProposal,
  names: Names,
  t: TFunction,
): readonly Change[] {
  const facts = (purchase: PurchaseProposal, total: number, paid: number): Facts => ({
    header: [
      [t('purchase.date'), purchase.date],
      [t('purchase.supplier'), named(purchase.supplierLedgerId, names.account)],
      [t('purchase.warehouse'), named(purchase.warehouseId, names.warehouse)],
      [t('purchase.supplierInvoice'), purchase.supplierInvoiceNumber ?? ''],
      [t('purchase.supplierInvoiceDate'), purchase.supplierInvoiceDate ?? ''],
      [t('purchase.taxMode'), taxModeText(purchase.mode ?? now.mode, t)],
      [t('purchase.paymentMode'), paymentText(purchase, PurchasePaymentMode, t)],
      [t('purchase.paidNow'), paid === 0 ? '' : moneyAlways(paid)],
      [
        t('purchase.paidFrom'),
        paid === 0 ? '' : named(purchase.paidFromLedgerId, names.account),
      ],
      [t('sales.paymentReference'), purchase.paymentReference ?? ''],
      [t('purchase.narration'), purchase.narration ?? ''],
      ...chargesText(purchase.charges, names),
    ],
    lines: goodsText(purchase.lines, purchase.mode ?? now.mode, names, t),
    total: moneyAlways(total),
  });

  const total = roundTotal(goodsTotal(proposed, now.mode, names), 0, currentDecimals());

  return changesBetween(
    facts(
      { ...now, lines: now.lines.map(asEntered) },
      now.header.total,
      now.amountPaid ?? 0,
    ),
    facts(
      proposed,
      total,
      proposed.paidInFull ? total : Math.min(proposed.amountPaid ?? 0, total),
    ),
    t,
  );
}

/** What a held correction of a voucher would alter. */
export function voucherChanges(
  now: VoucherDetail,
  proposed: VoucherProposal,
  account: Names['account'],
  t: TFunction,
): readonly Change[] {
  const facts = (voucher: VoucherProposal): Facts => ({
    header: [
      [t('approvals.date'), voucher.date],
      [t('vouchers.reference'), voucher.referenceNumber ?? ''],
      [t('vouchers.paymentMode'), voucher.paymentMode ?? ''],
      [t('vouchers.narration'), voucher.narration ?? ''],
    ],
    lines: voucher.lines.map((line) => ({
      name: account(line.ledgerId),
      text: [
        `${t(line.side === DEBIT ? 'approvals.debit' : 'approvals.credit')} ${moneyAlways(line.amount)}`,
        line.narration ?? '',
      ]
        .filter(Boolean)
        .join(' · '),
    })),
    total: moneyAlways(
      voucher.lines
        .filter((line) => line.side === DEBIT)
        .reduce((sum, line) => sum + line.amount, 0),
    ),
  });

  return changesBetween(
    facts({
      ...now,
      lines: now.lines.map((line) => ({
        ...line,
        amount: line.side === DEBIT ? line.debitAmount : line.creditAmount,
      })),
    }),
    facts(proposed),
    t,
  );
}

/** What two states of a document say differently. */
function changesBetween(now: Facts, proposed: Facts, t: TFunction): readonly Change[] {
  const changes: Change[] = [];
  const add = (what: string, was: string, will: string): void => {
    if (was !== will) changes.push({ what, now: was, proposed: will });
  };

  const headings = [
    ...new Set([...now.header, ...proposed.header].map(([what]) => what)),
  ];
  const said = (facts: Facts, what: string): string =>
    facts.header.find(([heading]) => heading === what)?.[1].trim() ?? '';
  for (const what of headings) add(what, said(now, what), said(proposed, what));

  // A line is matched with the same goods, in the order they stand: a product on two
  // lines is compared first with first and second with second.
  const left = [...now.lines];
  for (const line of proposed.lines) {
    const place = left.findIndex((other) => other.name === line.name);
    const was = place < 0 ? undefined : left.splice(place, 1)[0];
    add(line.name, was?.text ?? '', line.text);
  }
  for (const line of left) add(line.name, line.text, '');

  add(t('sales.total'), now.total, proposed.total);

  return changes;
}

const named = (id: string | null | undefined, name: (id: string) => string): string =>
  id ? name(id) : '';

/** A saved line as it would be entered: one rate of tax, whichever heads it went to. */
function asEntered<
  T extends { readonly components: readonly { readonly percentage: number }[] },
>(line: T): T & { readonly taxPercentage: number } {
  return {
    ...line,
    taxPercentage: line.components.reduce((sum, head) => sum + head.percentage, 0),
  };
}

const taxOf = (line: GoodsLine, mode: number): number =>
  mode === TaxMode.nonTax ? 0 : Number((line.taxPercentage ?? 0).toFixed(4));

function goodsText(
  lines: readonly GoodsLine[],
  mode: number,
  names: Names,
  t: TFunction,
): Facts['lines'] {
  return lines.map((line) => ({
    name: names.product(line.productId),
    text: [
      `${quantityText(line.quantity)} × ${unitCost(line.rate)}`,
      line.freeQuantity
        ? t('sales.plusFree', { quantity: quantityText(line.freeQuantity) })
        : '',
      line.discount ? `${t('sales.itemDiscount')} ${moneyAlways(line.discount)}` : '',
      taxOf(line, mode) ? `${t('sales.tax')} ${taxOf(line, mode)}%` : '',
      line.batchNumber ? `${t('stock.batch')} ${line.batchNumber}` : '',
      line.expiresOn ? `${t('purchase.expiresOn')} ${line.expiresOn}` : '',
      line.sellingRate
        ? `${t('purchase.batchSellingRate')} ${moneyAlways(line.sellingRate)}`
        : '',
      line.serialNumbers?.length
        ? `${t('sales.serials')} ${line.serialNumbers.join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join(' · '),
  }));
}

/** What a corrected bill will come to, worked out as the entry screen does. */
function goodsTotal(proposed: GoodsProposal, modeNow: number, names: Names): number {
  const lines = proposed.lines.reduce((sum, line) => {
    const amounts = lineAmounts(
      {
        quantity: line.quantity,
        rate: line.rate,
        discount: line.discount ?? 0,
        taxPercent: taxOf(line, proposed.mode ?? modeNow),
      },
      currentDecimals(),
    );
    return sum + amounts.total;
  }, 0);

  return (proposed.charges ?? []).reduce(
    (sum, charge) => sum + (names.adds(charge.ledgerId) ? charge.amount : -charge.amount),
    lines,
  );
}

const chargesText = (
  charges: readonly Charge[] | null | undefined,
  names: Names,
): Facts['header'] =>
  (charges ?? []).map((charge) => [
    names.account(charge.ledgerId),
    moneyAlways(names.adds(charge.ledgerId) ? charge.amount : -charge.amount),
  ]);

function taxModeText(mode: number, t: TFunction): string {
  if (mode === TaxMode.nonTax) return t('purchase.modeNonTax');

  return t(mode === TaxMode.cst ? 'purchase.modeCst' : 'purchase.modeTax');
}

function paymentText(
  document: GoodsProposal,
  modes: { readonly cash: number; readonly card: number; readonly online: number },
  t: TFunction,
): string {
  if (document.paymentMode === modes.cash) return t('paymentModes.cash');
  if (document.paymentMode === modes.card) return t('paymentModes.card');
  if (document.paymentMode === modes.online) {
    return [t('paymentModes.online'), document.onlinePaymentType]
      .filter(Boolean)
      .join(' · ');
  }

  return t('paymentModes.credit');
}
