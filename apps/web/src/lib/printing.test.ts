import { describe, expect, it } from 'vitest';
import {
  parseSetup,
  printableOrder,
  printableSale,
  profileFor,
  templateFor,
  withFirm,
  type PrintCompany,
  type TotalKey,
} from '@/lib/printing';
import type { CustomerSummary } from '@/lib/customers';
import type { SalesOrderDetail } from '@/lib/orders';
import type { SalesInvoiceDetail } from '@/lib/sales';

const labels: Record<TotalKey, string> = {
  taxable: 'Taxable',
  tax: 'Tax',
  charges: 'Charges',
  roundOff: 'Round off',
};

const named = {
  customerId: 'c-1',
  code: '1001',
  name: 'Rashid Trading',
  nameArabic: null,
  contact: {
    mobileNumber: '5551 0000',
    phone: null,
    email: null,
    addressLine1: 'Street 4',
    addressLine2: 'Doha',
  },
  taxDetails: { registrationNumber: 'TRN-9' },
} as unknown as CustomerSummary;

const primary = {
  ...named,
  customerId: 'c-primary',
  code: '1000',
  name: 'Primary Customer',
  contact: {
    mobileNumber: null,
    phone: null,
    email: null,
    addressLine1: null,
    addressLine2: null,
  },
  taxDetails: { registrationNumber: null },
} as unknown as CustomerSummary;

function invoice(over: Partial<SalesInvoiceDetail>): SalesInvoiceDetail {
  return {
    header: {
      salesInvoiceId: 'i-1',
      number: 'SL/1',
      status: 2,
      taxable: 10,
      tax: 0,
      chargeTotal: 0,
      roundingDifference: 0,
      total: 10,
    },
    date: '2026-11-22',
    customerLedgerId: 'c-primary',
    warehouseId: 'w-1',
    mode: 2,
    currency: 'QAR',
    referenceNumber: null,
    narration: null,
    lines: [],
    charges: [],
    stockDocumentId: null,
    billId: null,
    journalVoucherId: null,
    kind: 1,
    returnsInvoiceId: null,
    paymentMode: 2,
    salesmanLedgerId: null,
    billingManLedgerId: null,
    createdAtUtc: '2026-11-22T00:00:00Z',
    amountReceived: 0,
    receivedIntoLedgerId: null,
    paymentReference: null,
    receiptVoucherId: null,
    ...over,
  } as SalesInvoiceDetail;
}

const lookups = { customers: [named, primary], products: [], warehouses: [] };

describe('what a printed sale says of its goods', () => {
  it('names the batch each line came out of and when it expires', () => {
    const line = {
      lineNumber: 1,
      productId: 'p-1',
      quantity: 2,
      rate: 5,
      discount: 0,
      taxable: 10,
      tax: 0,
      components: [],
      serialNumbers: ['SN-1'],
      batchNumber: 'A001',
      expiresOn: '2028-06-30',
    } as unknown as SalesInvoiceDetail['lines'][number];

    const [printed] = printableSale(invoice({ lines: [line] }), lookups, labels).goods;

    expect(printed).toMatchObject({
      batch: 'A001',
      expiresOn: '2028-06-30',
      serials: ['SN-1'],
    });
  });

  it('shows them on layouts saved before the choice was there', () => {
    const saved = JSON.stringify({
      templates: [{ id: 'mine', name: 'Mine', show: { serials: false } }],
    });

    expect(parseSetup(saved).templates[0]?.show).toMatchObject({
      batch: true,
      serials: false,
    });
  });
});

describe('the tax a printed sale totals', () => {
  const taxed = (
    ...components: readonly { component: number; percentage: number; amount: number }[]
  ): SalesInvoiceDetail =>
    invoice({
      header: { ...invoice({}).header, taxable: 200, tax: 36, total: 236 },
      lines: [
        {
          lineNumber: 1,
          productId: 'p-1',
          quantity: 2,
          rate: 100,
          discount: 0,
          taxable: 200,
          tax: 36,
          components,
          serialNumbers: [],
        } as unknown as SalesInvoiceDetail['lines'][number],
      ],
    });
  const totals = (sale: SalesInvoiceDetail): readonly (readonly [string, number])[] =>
    printableSale(sale, lookups, labels).totals.map((row) => [row.label, row.amount]);

  it('is each head by itself under GST, as the bill has to state it', () => {
    expect(
      totals(
        taxed(
          { component: 2, percentage: 9, amount: 18 },
          { component: 3, percentage: 9, amount: 18 },
        ),
      ),
    ).toEqual([
      ['Taxable', 200],
      ['CGST 9%', 18],
      ['SGST 9%', 18],
    ]);
  });

  it('is one figure under VAT', () => {
    expect(totals(taxed({ component: 1, percentage: 18, amount: 36 }))).toEqual([
      ['Taxable', 200],
      ['Tax', 36],
    ]);
  });
});

describe('the tax a printed order states', () => {
  const order = (components: readonly unknown[], tax: number): SalesOrderDetail =>
    ({
      header: {
        number: 'SQ/1',
        taxable: 6.5,
        tax,
        chargeTotal: 0,
        roundingDifference: 0,
        total: 6.5 + tax,
      },
      date: '2026-12-23',
      customerLedgerId: 'c-1',
      warehouseId: 'w-1',
      mode: 1,
      currency: 'QAR',
      referenceNumber: null,
      narration: null,
      lines: [
        {
          lineNumber: 1,
          productId: 'p-1',
          quantity: 5,
          rate: 1.4,
          discount: 0.5,
          taxable: 6.5,
          tax,
          components,
        },
      ],
    }) as unknown as SalesOrderDetail;

  it('is at the rate it was agreed at, not the rate its rounding comes to', () => {
    const printed = printableOrder(
      order([{ component: 1, percentage: 5, amount: 0.33 }], 0.33),
      true,
      lookups,
      labels,
    );

    expect(printed.goods[0]?.taxPercent).toBe(5);
    expect(printed.totals.map((row) => [row.label, row.amount])).toEqual([
      ['Taxable', 6.5],
      ['Tax', 0.33],
    ]);
  });

  it('is each head by itself under GST, as on the bill it becomes', () => {
    const printed = printableOrder(
      order(
        [
          { component: 2, percentage: 9, amount: 0.59 },
          { component: 3, percentage: 9, amount: 0.58 },
        ],
        1.17,
      ),
      false,
      lookups,
      labels,
    );

    expect(printed.goods[0]?.taxPercent).toBe(18);
    expect(printed.totals.map((row) => [row.label, row.amount])).toEqual([
      ['Taxable', 6.5],
      ['CGST 9%', 0.59],
      ['SGST 9%', 0.58],
    ]);
  });
});

describe('how a bill at the till prints', () => {
  const invoices = { ...profileFor(parseSetup(null), 'salesInvoice', 'tax') };
  const setup = {
    ...parseSetup(null),
    profiles: {
      'salesInvoice.tax': { ...invoices, first: { ...invoices.first, copies: 3 } },
    },
  };

  it('is however the sales invoices do, until it is set for itself', () => {
    expect(profileFor(setup, 'posBill', 'tax').first.copies).toBe(3);

    const own = {
      ...setup,
      profiles: { ...setup.profiles, 'posBill.tax': { ...invoices, preview: false } },
    };

    expect(profileFor(own, 'posBill', 'tax')).toMatchObject({
      preview: false,
      first: { copies: invoices.first.copies },
    });
    expect(profileFor(own, 'salesInvoice', 'tax').first.copies).toBe(3);
  });
});

describe('who a printed sale is made out to', () => {
  it('is the walk-in customer the counter typed: name, address and mobile', () => {
    const printed = printableSale(
      invoice({
        billingName: 'Ahmed Ali',
        billingMobile: '5550 1234',
        billingAddress: 'Al Sadd, Doha',
      }),
      lookups,
      labels,
    );

    expect(printed.party?.name).toBe('Ahmed Ali');
    expect(printed.party?.lines).toEqual(['Al Sadd, Doha', '5550 1234']);
  });

  it('is a named customer with their own name, address and mobile', () => {
    const printed = printableSale(invoice({ customerLedgerId: 'c-1' }), lookups, labels);

    expect(printed.party?.name).toBe('Rashid Trading');
    expect(printed.party?.lines).toEqual(['Street 4, Doha', '5551 0000']);
  });
});

describe('who a document is from', () => {
  const firm: PrintCompany = {
    fromFirm: true,
    name: 'Inspire Trading',
    nameArabic: '',
    details: 'Salwa Road\n4444 1111',
    taxNumber: 'TRN-1',
    logo: '',
  };
  const head = (saved: unknown): PrintCompany =>
    withFirm(
      templateFor(
        parseSetup(saved === undefined ? null : JSON.stringify({ templates: [saved] })),
        'a4',
      ),
      firm,
    ).company;

  it('is the firm itself until a layout is given details of its own', () => {
    expect(head(undefined).name).toBe('Inspire Trading');
    // As an earlier release saved a layout nobody had filled in.
    expect(
      head({
        id: 'a4',
        company: { name: '', nameArabic: '', details: '', taxNumber: '', logo: '' },
      }),
    ).toEqual(firm);
  });

  it('is whatever a layout says of its own, and nothing it leaves out', () => {
    expect(head({ id: 'a4', company: { name: 'Inspire Retail' } })).toMatchObject({
      name: 'Inspire Retail',
      details: '',
      taxNumber: '',
    });
  });

  it('is nobody on a layout for paper with a letterhead', () => {
    expect(head({ id: 'a4', company: { fromFirm: false } }).name).toBe('');
  });
});
