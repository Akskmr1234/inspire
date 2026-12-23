import { beforeEach, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import '@/i18n';
import { fixtureFor } from '@/test/fixtures';
import { renderPage } from '@/test/renderPage';

/*
  A return's window says which bill it takes from, and opens it for somebody who may read
  bills. It named the customer and the goods, and nothing led from a credit note back to
  what had been sold. A purchase's window says how it was paid for.
*/

const { SALE, PURCHASE } = vi.hoisted(() => {
  const line = {
    lineNumber: 1,
    productId: 'p1',
    batchNumber: null,
    expiresOn: null,
    unitId: 'u1',
    quantity: 1,
    freeQuantity: 0,
    stockQuantity: 1,
    rate: 60,
    discount: 0,
    taxable: 60,
    tax: 3,
    components: [],
    serialNumbers: [],
    sellingRate: null,
  };
  const figures = {
    status: 2,
    taxable: 60,
    tax: 3,
    chargeTotal: 0,
    roundingDifference: 0,
    total: 63,
  };
  const both = {
    date: '2026-12-22',
    warehouseId: 'm1',
    mode: 2,
    currency: 'QAR',
    narration: null,
    lines: [line],
    charges: [],
    stockDocumentId: null,
    billId: null,
    journalVoucherId: null,
    paymentReference: null,
  };

  return {
    SALE: {
      ...both,
      header: { ...figures, salesInvoiceId: 'sr1', number: 'SR/2026/0011' },
      customerLedgerId: 'cu1',
      // The number of its sale, which the return took for its reference.
      referenceNumber: 'SL/2026/0042',
      kind: 2,
      returnsInvoiceId: 's42',
      returnsInvoiceNumber: 'SL/2026/0042',
      returnsInvoiceDate: '2026-12-20',
      paymentMode: 2,
      salesmanLedgerId: null,
      billingManLedgerId: null,
      createdAtUtc: '2026-12-22T09:00:00Z',
      amountReceived: 63,
      receivedIntoLedgerId: null,
      receiptVoucherId: null,
    },
    PURCHASE: {
      ...both,
      header: { ...figures, purchaseInvoiceId: 'pr1', number: 'PR/2026/0007' },
      supplierLedgerId: 'su1',
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      kind: 2,
      returnsInvoiceId: 'p16',
      returnsInvoiceNumber: 'PU/2026/0016',
      returnsInvoiceDate: '2026-12-19',
    },
  };
});

let purchase: object = PURCHASE;

/** What the purchase list holds. */
const ONLINE = {
  purchaseInvoiceId: 'pi1',
  number: 'PUR-1',
  kind: 1,
  date: '2026-07-09',
  supplierLedgerId: 'su1',
  supplierCode: 'S-220',
  supplierName: 'Emirates Paper Co',
  supplierInvoiceNumber: 'INV-1',
  supplierInvoiceDate: null,
  currency: 'QAR',
  lineCount: 1,
  taxable: 1,
  tax: 0,
  total: 1,
  status: 2,
  paymentMode: 3,
  onlinePaymentType: 'Fawran',
  amountPaid: 1,
};

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');

  return {
    ...actual,
    request: vi.fn(async (path: string) => {
      const clean = path.split('?')[0] ?? path;
      if (clean === '/sales/invoices/sr1') return SALE;
      if (clean === '/purchase/invoices/pr1') return purchase;
      if (clean === '/purchase/invoices') {
        return { items: [ONLINE], page: 1, pageSize: 50, totalCount: 1, totalPages: 1 };
      }
      const fixture = fixtureFor(path);
      if (fixture === undefined) {
        throw new actual.ApiError(404, 'Test.NoFixture', `No fixture for ${path}`);
      }
      return fixture;
    }),
  };
});

vi.mock('@/lib/grid', () => ({
  fetchGridLayout: vi.fn(async () => null),
  saveGridLayout: vi.fn(async () => undefined),
  resetGridLayout: vi.fn(async () => undefined),
}));

const { SalesReturnsPage } = await import('@/pages/SalesPage');
const { PurchasePage, PurchaseReturnsPage } = await import('@/pages/PurchasePage');

beforeEach(() => {
  purchase = PURCHASE;
});

/** What a window says under a caption. */
const under = async (dialog: HTMLElement, caption: string): Promise<string | null> =>
  (await within(dialog).findByText(caption)).parentElement?.textContent ?? null;

it('leads from a sales return to the bill it takes from', async () => {
  renderPage(<SalesReturnsPage />, '/sales/returns?open=sr1');
  const view = await screen.findByRole('dialog', { name: /SR\/2026\/0011/ });

  const bill = await within(view).findByRole('link', { name: 'SL/2026/0042' });
  expect(bill.getAttribute('href')).toBe('/sales/invoices?open=s42');
  expect(await under(view, 'Against invoice')).toBe(
    'Against invoiceSL/2026/0042 · 2026-12-20',
  );
  // Its reference is that same number, which is not said twice.
  expect(within(view).queryByText('Reference')).toBeNull();
});

it('leads from a purchase return to the purchase it takes from', async () => {
  renderPage(<PurchaseReturnsPage />, '/purchase/returns?open=pr1');
  const view = await screen.findByRole('dialog', { name: /PR\/2026\/0007/ });

  const bill = await within(view).findByRole('link', { name: 'PU/2026/0016' });
  expect(bill.getAttribute('href')).toBe('/purchase/invoices?open=p16');
});

it('names the bill without a link for somebody who may read only returns', async () => {
  renderPage(<SalesReturnsPage />, '/sales/returns?open=sr1', ['sales:return:view']);
  const view = await screen.findByRole('dialog', { name: /SR\/2026\/0011/ });

  expect(await under(view, 'Against invoice')).toContain('SL/2026/0042');
  expect(within(view).queryByRole('link', { name: 'SL/2026/0042' })).toBeNull();
});

it('names the online payment on the purchase list, and none on the returns', async () => {
  const { unmount } = renderPage(<PurchasePage />, '/purchase/invoices');
  expect(await screen.findByText('Online · Fawran')).toBeTruthy();
  unmount();

  renderPage(<PurchaseReturnsPage />, '/purchase/returns');
  expect(await screen.findByText('PUR-1')).toBeTruthy();
  expect(screen.queryByText('Online · Fawran')).toBeNull();
  expect(screen.queryByRole('columnheader', { name: /Payment/ })).toBeNull();
});

it('says how a purchase was paid for, and how much', async () => {
  purchase = {
    ...PURCHASE,
    kind: 1,
    returnsInvoiceId: null,
    returnsInvoiceNumber: null,
    returnsInvoiceDate: null,
    supplierInvoiceNumber: 'INV-19',
    paymentMode: 3,
    onlinePaymentType: 'Fawran',
    amountPaid: 40,
    paymentReference: 'TX-7781',
  };
  renderPage(<PurchasePage />, '/purchase/invoices?open=pr1');
  const view = await screen.findByRole('dialog', { name: /PR\/2026\/0007/ });

  expect(await under(view, 'Payment')).toBe('PaymentOnline · Fawran');
  expect(await under(view, 'Paid now')).toBe('Paid now40.00');
  expect(within(view).getByText('TX-7781')).toBeTruthy();
});
