import { afterEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import {
  purchaseChanges,
  salesChanges,
  voucherChanges,
  type Change,
  type Names,
  type SalesProposal,
} from '@/lib/proposedChanges';
import type { PurchaseInvoiceDetail } from '@/lib/purchase';
import type { SalesInvoiceDetail } from '@/lib/sales';
import type { VoucherDetail } from '@/lib/vouchers';
import { useSettings } from '@/stores/settings';

/*
  What an approver is asked to approve. The held change is the whole document as it would
  be, so what differs from the one that stands has to be worked out - and anything it
  misses is approved unseen.
*/

const NAMES: Names = {
  account: (id) =>
    ({
      c1: 'Fatima Stores',
      c2: 'Gulf Trading LLC',
      s1: 'Doha Mobile Distribution',
      cash: 'Cash in Hand',
      bank: 'Qatar National Bank',
      power: 'Electricity and water',
      freight: 'Freight',
      deduction: 'Special discount',
    })[id] ?? id,
  product: (id) => ({ p1: 'PEN-BL — Ballpoint pen', p2: 'NB-A5 — Notebook' })[id] ?? id,
  warehouse: (id) => ({ w1: 'Primary', w2: 'Shop floor' })[id] ?? id,
  place: (id) => ({ a1: 'West Bay' })[id] ?? id,
  adds: (id) => id !== 'deduction',
};

const SALE = {
  header: { number: 'SL/2026/0046', total: 3.15 },
  date: '2026-12-23',
  customerLedgerId: 'c1',
  warehouseId: 'w1',
  mode: 2,
  currency: 'QAR',
  // A sale saved without a reference takes its own number for one.
  referenceNumber: 'SL/2026/0046',
  narration: null,
  kind: 1,
  paymentMode: 1,
  salesmanLedgerId: null,
  billingManLedgerId: null,
  amountReceived: 0,
  receivedIntoLedgerId: null,
  paymentReference: null,
  charges: [],
  lines: [
    {
      productId: 'p1',
      quantity: 2,
      freeQuantity: 0,
      rate: 1.5,
      discount: 0,
      // CGST and SGST are one rate to whoever typed it.
      components: [{ percentage: 2.5 }, { percentage: 2.5 }],
      serialNumbers: [],
      batchNumber: null,
    },
  ],
} as unknown as SalesInvoiceDetail;

/** The sale sent back exactly as it stands. */
const SAME: SalesProposal = {
  date: '2026-12-23',
  customerLedgerId: 'c1',
  warehouseId: 'w1',
  mode: 2,
  referenceNumber: null,
  narration: null,
  paymentMode: 1,
  amountReceived: 0,
  charges: [],
  lines: [{ productId: 'p1', quantity: 2, rate: 1.5, taxPercentage: 5 }],
};

const inWords = (changes: readonly Change[]): readonly string[] =>
  changes.map(({ what, now, proposed }) => `${what}: ${now || '—'} → ${proposed || '—'}`);

const ofSale = (over: Partial<SalesProposal>, now = SALE): readonly string[] =>
  inWords(salesChanges(now, { ...SAME, ...over }, NAMES, i18n.t));

afterEach(() => useSettings.setState({ decimals: 2 }));

describe('what a held correction of a sale would alter', () => {
  it('is nothing where it was sent back as it stands', () => {
    expect(ofSale({})).toEqual([]);
  });

  it('names a changed quantity, and what the bill then comes to', () => {
    const lines = [{ productId: 'p1', quantity: 3, rate: 1.5, taxPercentage: 5 }];

    expect(ofSale({ lines })).toEqual([
      'PEN-BL — Ballpoint pen: 2 × 1.50 · Tax 5% → 3 × 1.50 · Tax 5%',
      'Total: 3.15 → 4.73',
    ]);
  });

  it('names a line put on, one taken off, and what each carries', () => {
    const lines = [
      {
        productId: 'p2',
        quantity: 1,
        rate: 20,
        discount: 5,
        freeQuantity: 1,
        taxPercentage: 0,
        batchNumber: 'A001',
        serialNumbers: ['S1', 'S2'],
      },
    ];

    expect(ofSale({ lines })).toEqual([
      'NB-A5 — Notebook: — → 1 × 20.00 · +1 free · Discount 5.00 · Batch A001 · Serial numbers S1, S2',
      'PEN-BL — Ballpoint pen: 2 × 1.50 · Tax 5% → —',
      'Total: 3.15 → 15.00',
    ]);
  });

  it('names whose it is, how it is paid and everything else on its header', () => {
    expect(
      ofSale({
        date: '2026-12-22',
        customerLedgerId: 'c2',
        warehouseId: 'w2',
        referenceNumber: 'LPO 12',
        areaId: 'a1',
        paymentMode: 3,
        onlinePaymentType: 'Fawran',
        paidInFull: true,
        receivedIntoLedgerId: 'bank',
        paymentReference: 'TX-9',
        narration: 'Rang to change it',
        charges: [
          { ledgerId: 'freight', amount: 10 },
          { ledgerId: 'deduction', amount: 3 },
        ],
      }),
    ).toEqual([
      'Date: 2026-12-23 → 2026-12-22',
      'Customer: Fatima Stores → Gulf Trading LLC',
      'Warehouse: Primary → Shop floor',
      'Ref. No: SL/2026/0046 → LPO 12',
      'Area: — → West Bay',
      'Payment Mode: Credit → Online · Fawran',
      'Received: — → 10.15',
      'Received into: — → Qatar National Bank',
      'Transaction ID: — → TX-9',
      'Narration / remarks: — → Rang to change it',
      'Freight: — → 10.00',
      'Special discount: — → -3.00',
      'Total: 3.15 → 10.15',
    ]);
  });

  it('counts no tax where it is to be saved without', () => {
    expect(ofSale({ mode: 1 })).toEqual([
      'Tax Mode: Taxable → No tax',
      'PEN-BL — Ballpoint pen: 2 × 1.50 · Tax 5% → 2 × 1.50',
      'Total: 3.15 → 3.00',
    ]);
  });

  it('calls what a return gives back a refund', () => {
    const back = { ...SALE, kind: 2 } as SalesInvoiceDetail;

    expect(
      ofSale({ paymentMode: 2, paidInFull: true, receivedIntoLedgerId: 'cash' }, back),
    ).toEqual([
      'Payment Mode: Credit → Cash',
      'Refunded: — → 3.15',
      'Paid from: — → Cash in Hand',
    ]);
  });
});

describe('what a held correction of a purchase would alter', () => {
  const PURCHASE = {
    header: { number: 'PU/2026/0018', total: 5.25 },
    date: '2026-12-22',
    supplierLedgerId: 's1',
    warehouseId: 'w1',
    mode: 2,
    currency: 'QAR',
    supplierInvoiceNumber: 'INV-1',
    supplierInvoiceDate: null,
    narration: null,
    kind: 1,
    charges: [],
    paymentMode: 1,
    amountPaid: 0,
    lines: [
      {
        productId: 'p1',
        quantity: 1,
        rate: 5,
        discount: 0,
        components: [{ percentage: 5 }],
        batchNumber: 'A001',
        expiresOn: '2027-01-31',
        serialNumbers: [],
      },
    ],
  } as unknown as PurchaseInvoiceDetail;

  it('names the supplier’s bill, a batch’s expiry and what was paid', () => {
    expect(
      inWords(
        purchaseChanges(
          PURCHASE,
          {
            date: '2026-12-22',
            supplierLedgerId: 's1',
            warehouseId: 'w1',
            mode: 2,
            supplierInvoiceNumber: 'INV-10',
            supplierInvoiceDate: '2026-12-20',
            paymentMode: 2,
            amountPaid: 2,
            paidFromLedgerId: 'cash',
            lines: [
              {
                productId: 'p1',
                quantity: 1,
                rate: 5,
                taxPercentage: 5,
                batchNumber: 'A001',
                expiresOn: '2028-01-31',
              },
            ],
          },
          NAMES,
          i18n.t,
        ),
      ),
    ).toEqual([
      'Supplier invoice: INV-1 → INV-10',
      'Their date: — → 2026-12-20',
      'Payment: Credit → Cash',
      'Paid now: — → 2.00',
      'Paid from: — → Cash in Hand',
      'PEN-BL — Ballpoint pen: 1 × 5.00 · Tax 5% · Batch A001 · Expires 2027-01-31 → 1 × 5.00 · Tax 5% · Batch A001 · Expires 2028-01-31',
    ]);
  });
});

describe('what a held correction of a voucher would alter', () => {
  const VOUCHER = {
    number: 'BP/2026/0002',
    date: '2026-12-14',
    currency: 'QAR',
    referenceNumber: null,
    narration: null,
    paymentMode: null,
    lines: [
      {
        ledgerId: 'power',
        side: 1,
        debitAmount: 210.75,
        creditAmount: 0,
        narration: null,
      },
      {
        ledgerId: 'bank',
        side: 2,
        debitAmount: 0,
        creditAmount: 210.75,
        narration: null,
      },
    ],
  } as unknown as VoucherDetail;

  it('names the accounts and amounts, by the side they stand on', () => {
    expect(
      inWords(
        voucherChanges(
          VOUCHER,
          {
            date: '2026-12-14',
            referenceNumber: 'KM-77',
            lines: [
              { ledgerId: 'power', side: 1, amount: 215.75, narration: 'December' },
              { ledgerId: 'cash', side: 2, amount: 215.75 },
            ],
          },
          NAMES.account,
          i18n.t,
        ),
      ),
    ).toEqual([
      'Ref / Inv no.: — → KM-77',
      'Electricity and water: Debit 210.75 → Debit 215.75 · December',
      'Cash in Hand: — → Credit 215.75',
      'Qatar National Bank: Credit 210.75 → —',
      'Total: 210.75 → 215.75',
    ]);
  });
});
