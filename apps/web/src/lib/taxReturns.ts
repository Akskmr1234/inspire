import { request } from '@/lib/api';

/**
 * The VAT and GST returns of section 7.3.
 *
 * One set of endpoints serves both regimes, answering in whichever heads the firm's own
 * one uses — so this file has no notion of "the VAT report" and "the GST report", and
 * neither does the screen. What arrives is what the firm actually charges.
 */
export const TaxRegime = { none: 0, gccVat: 1, indiaGst: 2 } as const;

/** The heads a document can carry, as the wire numbers them. */
export const TaxComponent = {
  vat: 1,
  cgst: 2,
  sgst: 3,
  igst: 4,
  cess: 5,
  foodCess: 6,
  cst: 7,
} as const;

/** What a head is called on screen. */
const COMPONENT_NAMES: Readonly<Record<number, string>> = {
  [TaxComponent.vat]: 'VAT',
  [TaxComponent.cgst]: 'CGST',
  [TaxComponent.sgst]: 'SGST',
  [TaxComponent.igst]: 'IGST',
  [TaxComponent.cess]: 'Cess',
  [TaxComponent.foodCess]: 'Food cess',
  [TaxComponent.cst]: 'CST',
};

/**
 * Names a head.
 *
 * Not translated: CGST is CGST in every language a return is filed in, and a localised
 * spelling of a statutory head is one more thing for somebody to reconcile against a
 * portal that will not have translated it.
 */
export function componentName(component: number): string {
  return COMPONENT_NAMES[component] ?? `#${component}`;
}

/** One head a document charged, at one rate. */
export interface TaxHead {
  readonly component: number;
  readonly percentage: number;
  readonly amount: number;
}

/**
 * What a document charged under each head and rate, or nothing where all it charged is
 * VAT: that is the one tax, and "Tax" already says it. A GST bill has to state its CGST
 * and SGST, or its IGST, apart.
 */
export function taxHeads(
  lines: readonly { readonly components: readonly TaxHead[] }[],
): readonly TaxHead[] {
  const heads = new Map<string, TaxHead>();

  for (const { component, percentage, amount } of lines.flatMap(
    (line) => line.components,
  )) {
    const key = `${component}|${percentage}`;
    const sofar = heads.get(key)?.amount ?? 0;
    // Adding fractions leaves dust in the last places; six are more than money has.
    heads.set(key, {
      component,
      percentage,
      amount: Number((sofar + amount).toFixed(6)),
    });
  }

  const all = [...heads.values()].filter((head) => head.amount !== 0);

  return all.every((head) => head.component === TaxComponent.vat)
    ? []
    : all.sort((a, b) => a.percentage - b.percentage || a.component - b.component);
}

/** A head with its rate, as a bill names it: CGST 9%. */
export const headName = (head: TaxHead): string =>
  `${componentName(head.component)} ${head.percentage}%`;

/** What one head came to over the period. */
export interface TaxHeadTotal {
  readonly component: number;
  readonly taxAmount: number;
}

/** One document's charge under one head. */
export interface OutputTaxRow {
  readonly documentId: string;
  readonly number: string;
  readonly kind: number;
  readonly date: string;
  readonly customerCode: string;
  readonly customerName: string;
  readonly taxRegistrationNumber: string | null;
  readonly stateCode: string | null;
  readonly component: number;
  readonly percentage: number;
  readonly taxableAmount: number;
  readonly taxAmount: number;
}

/** The output tax of a period. */
export interface OutputTaxReport {
  readonly from: string;
  readonly to: string;
  readonly regime: number;
  readonly currency: string;
  readonly taxableSupplies: number;
  readonly zeroRatedSupplies: number;
  readonly totals: readonly TaxHeadTotal[];
  readonly rows: readonly OutputTaxRow[];
}

/** One head of input tax, from a purchase or from a hand-written journal. */
export interface InputTaxRow {
  readonly documentId: string;
  readonly number: string;
  /** Absent where no purchase document produced the row. */
  readonly kind: number | null;
  readonly date: string;
  readonly supplierCode: string;
  readonly supplierName: string;
  readonly taxRegistrationNumber: string | null;
  /** What a reclaim is made against, and what a return reports the line under. */
  readonly supplierInvoiceNumber: string | null;
  readonly component: number;
  readonly percentage: number;
  /** Absent where nothing knows it — every row a journal produced. */
  readonly taxableAmount: number | null;
  readonly taxAmount: number;
  readonly narration: string | null;
}

/** The input tax of a period. */
export interface InputTaxReport {
  readonly from: string;
  readonly to: string;
  readonly regime: number;
  readonly currency: string;
  readonly taxablePurchases: number;
  readonly zeroRatedPurchases: number;
  readonly totals: readonly TaxHeadTotal[];
  readonly rows: readonly InputTaxRow[];
}

/** One head's position for the period. */
export interface TaxSummaryLine {
  readonly component: number;
  readonly outputTax: number;
  readonly inputTax: number;
  readonly netPayable: number;
  readonly outputTaxPosted: number;
  readonly difference: number;
  readonly inputTaxPosted: number;
  readonly inputDifference: number;
}

/** What the firm owes the state for a period. */
export interface TaxSummaryReport {
  readonly from: string;
  readonly to: string;
  readonly regime: number;
  readonly currency: string;
  readonly taxableSupplies: number;
  readonly zeroRatedSupplies: number;
  readonly taxablePurchases: number;
  readonly zeroRatedPurchases: number;
  readonly lines: readonly TaxSummaryLine[];
  readonly netPayable: number;
  /**
   * Whether every head's ledger agrees with its documents.
   *
   * False is not an error. It means output tax reached the books by some route other
   * than a sales document, and somebody should look before filing.
   */
  readonly isReconciled: boolean;
}

const REPORTS = '/accounting/reports';

/** Reads what the firm owes for a period, head by head. */
export function getTaxSummary(from: string, to: string): Promise<TaxSummaryReport> {
  return request<TaxSummaryReport>(`${REPORTS}/tax-summary?from=${from}&to=${to}`);
}

/** Reads the output tax charged over a period, document by document. */
export function getOutputTax(from: string, to: string): Promise<OutputTaxReport> {
  return request<OutputTaxReport>(`${REPORTS}/output-tax?from=${from}&to=${to}`);
}

/** Reads the input tax incurred over a period, posting by posting. */
export function getInputTax(from: string, to: string): Promise<InputTaxReport> {
  return request<InputTaxReport>(`${REPORTS}/input-tax?from=${from}&to=${to}`);
}
