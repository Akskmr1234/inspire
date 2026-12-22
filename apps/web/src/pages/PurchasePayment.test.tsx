import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';

/*
  A purchase is paid for as a sale is: on account, in cash, online or by card, in full
  or in part, out of the firm's cash or bank account. The screen sends how, and the
  server raises the payment against the purchase's own bill.
*/

const { BILL } = vi.hoisted(() => ({
  BILL: {
    header: {
      purchaseInvoiceId: 'pi9',
      number: 'PUR-9',
      status: 1,
      taxable: 100,
      tax: 0,
      chargeTotal: 0,
      roundingDifference: 0,
      total: 100,
    },
    date: '2026-12-16',
    supplierLedgerId: 'su1',
    warehouseId: 'm1',
    mode: 1,
    currency: 'QAR',
    supplierInvoiceNumber: 'INV-900',
    supplierInvoiceDate: null,
    narration: null,
    kind: 1,
    returnsInvoiceId: null,
    charges: [],
    stockDocumentId: null,
    billId: null,
    journalVoucherId: null,
    receiptNoteId: null,
    paymentMode: 1,
    amountPaid: 0,
    lines: [
      {
        lineNumber: 1,
        productId: 'p1',
        batchNumber: null,
        expiresOn: null,
        unitId: 'u1',
        quantity: 10,
        stockQuantity: 10,
        rate: 10,
        discount: 0,
        taxable: 100,
        tax: 0,
        components: [],
        serialNumbers: [],
        sellingRate: null,
      },
    ],
  },
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      const clean = path.split('?')[0] ?? path;
      if (clean === '/purchase/invoices/pi9' && options?.method === 'PUT') {
        return BILL.header;
      }
      if (clean === '/purchase/invoices/pi9') return BILL;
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
const { ApiError, request } = await import('@/lib/api');
const { useSettings } = await import('@/stores/settings');

afterEach(() => {
  vi.mocked(request).mockClear();
  useSettings.setState({ defaultPurchasePaymentMode: 0 });
});

/** Opens the draft for correction and returns the entry window. */
async function openEntry(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  renderPage(<PurchasePage />, '/purchase/invoices?open=pi9');
  const view = await screen.findByRole('dialog', { name: 'PUR-9' });
  await user.click(within(view).getByRole('button', { name: 'Edit' }));
  const paid = await screen.findByLabelText('Paid now');
  return paid.closest('[role="dialog"]') as HTMLElement;
}

/** Saves, answering yes to "save?". */
async function save(
  user: ReturnType<typeof userEvent.setup>,
  entry: HTMLElement,
  how: 'Save draft' | 'Save & post' = 'Save draft',
): Promise<void> {
  await user.click(within(entry).getByRole('button', { name: new RegExp(`^${how}`) }));
  await user.click(await screen.findByRole('button', { name: /^Yes/ }));
}

/** What the correction sent. */
async function sent(): Promise<Record<string, unknown>> {
  let body: Record<string, unknown> | undefined;
  await waitFor(() => {
    const call = vi
      .mocked(request)
      .mock.calls.find(
        ([path, options]) =>
          path === '/purchase/invoices/pi9' &&
          (options as { method?: string } | undefined)?.method === 'PUT',
      );
    expect(call).toBeTruthy();
    body = (call![1] as { body: Record<string, unknown> }).body;
  });
  return body!;
}

async function chooseMode(
  user: ReturnType<typeof userEvent.setup>,
  entry: HTMLElement,
  mode: string,
): Promise<void> {
  await user.click(within(entry).getByRole('combobox', { name: 'Payment Mode' }));
  await user.click(screen.getByRole('option', { name: mode }));
}

describe('paying for a purchase', () => {
  it('pays a cash purchase in full out of the cash account', async () => {
    const user = userEvent.setup();
    const entry = await openEntry(user);

    await chooseMode(user, entry, 'Cash');
    expect(within(entry).getByText('Cash in hand')).toBeTruthy();
    await save(user, entry);

    expect(await sent()).toMatchObject({
      paymentMode: 2,
      paidInFull: true,
      amountPaid: 0,
      paidFromLedgerId: 'l1',
    });
  });

  it('puts a credit purchase on account, paying nothing', async () => {
    const user = userEvent.setup();
    const entry = await openEntry(user);

    await save(user, entry);

    expect(await sent()).toMatchObject({
      paymentMode: 1,
      paidInFull: false,
      amountPaid: 0,
      paidFromLedgerId: null,
    });
  });

  it('pays part of a cash purchase and leaves the rest owing', async () => {
    const user = userEvent.setup();
    const entry = await openEntry(user);

    await chooseMode(user, entry, 'Cash');
    await user.type(within(entry).getByLabelText('Paid now'), '40');
    expect(within(entry).getByText('60.00')).toBeTruthy();
    await save(user, entry);

    expect(await sent()).toMatchObject({
      paymentMode: 2,
      paidInFull: false,
      amountPaid: 40,
      paidFromLedgerId: 'l1',
    });
  });

  it('keeps a draft as one, or posts it as it is saved', async () => {
    const user = userEvent.setup();

    await save(user, await openEntry(user));
    expect(await sent()).toMatchObject({ post: false });
    expect(await screen.findByText('PUR-9 updated.')).toBeTruthy();
    cleanup();

    vi.mocked(request).mockClear();
    await save(user, await openEntry(user), 'Save & post');
    expect(await sent()).toMatchObject({ post: true });
    expect(await screen.findByText('PUR-9 posted: 100.00.')).toBeTruthy();
  });

  it('stays open and says why when the books refuse it', async () => {
    const user = userEvent.setup();
    const entry = await openEntry(user);
    vi.mocked(request).mockImplementationOnce(async () => {
      throw new ApiError(422, 'StockDocument.SerialNumbersNeeded', 'Choose the numbers.');
    });

    await save(user, entry, 'Save & post');

    expect(await within(entry).findByText('Choose the numbers.')).toBeTruthy();
    expect(within(entry).getByLabelText('Paid now')).toBeTruthy();
  });

  it('starts a new purchase in the mode chosen in Settings', async () => {
    useSettings.setState({ defaultPurchasePaymentMode: 2 });
    const { purchasePaymentModeOf } = await import('@/stores/settings');
    expect(purchasePaymentModeOf(useSettings.getState())).toBe(2);
    useSettings.setState({ defaultPurchasePaymentMode: 0 });
    expect(purchasePaymentModeOf(useSettings.getState())).toBe(1);
  });
});
