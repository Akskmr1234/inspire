import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import '@/i18n';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';

/*
  A saved purchase, opened from the list, says what was bought and from whom. Its
  lines carry only ids; the products, the supplier and the godown are looked up by
  them, and a bill that showed quantities and rates against no product at all told
  the person opening it nothing they could check against the paper.
*/

const bill = {
  header: {
    purchaseInvoiceId: 'pi1',
    number: 'PUR-1',
    status: 2,
    taxable: 90,
    tax: 4.5,
    chargeTotal: 0,
    roundingDifference: 0,
    total: 94.5,
  },
  date: '2026-11-27',
  supplierLedgerId: 'su1',
  warehouseId: 'm1',
  mode: 2,
  currency: 'QAR',
  supplierInvoiceNumber: 'INV-7781',
  supplierInvoiceDate: null,
  narration: null,
  kind: 1,
  returnsInvoiceId: null,
  charges: [],
  stockDocumentId: null,
  billId: null,
  journalVoucherId: null,
  receiptNoteId: null,
  lines: [
    {
      lineNumber: 1,
      productId: 'p1',
      batchNumber: 'B-7',
      expiresOn: '2027-06-30',
      unitId: 'u1',
      quantity: 10,
      stockQuantity: 10,
      rate: 9,
      discount: 0,
      taxable: 90,
      tax: 4.5,
      components: [],
      serialNumbers: [],
      sellingRate: null,
    },
  ],
};

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(async (path: string) => {
      const clean = path.split('?')[0] ?? path;
      if (clean === '/purchase/invoices/pi1') return bill;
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

const { PurchasePage } = await import('@/pages/PurchasePage');

describe('a saved purchase, opened', () => {
  it('names the product on each line, and the supplier and godown', async () => {
    renderPage(<PurchasePage />, '/purchase/invoices?open=pi1');

    const dialog = await screen.findByRole('dialog', { name: 'PUR-1' });
    const product = await within(dialog).findByText('P-0001 — A4 copier paper');
    expect(product).toBeTruthy();
    expect(within(dialog).getByText(/2027-06-30/)).toBeTruthy();
    expect(await within(dialog).findByText('S-220 — Gulf Trading LLC')).toBeTruthy();
    expect(within(dialog).getByText('A master record')).toBeTruthy();
  });
});
