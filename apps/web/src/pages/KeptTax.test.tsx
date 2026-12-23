import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';
import { TaxRegime } from '@/lib/taxReturns';
import { useSettings } from '@/stores/settings';

/*
  A firm that stops charging tax still has the bills it charged it on. One corrected used
  to lose its tax without a word, and one returned gave back less than was paid for it.
  And on a purchase or an order marked non-tax, the screen went on adding the tax the
  server was never going to charge.
*/

const { BILL } = vi.hoisted(() => ({
  BILL: {
    header: {
      salesInvoiceId: 'si9',
      purchaseInvoiceId: 'pi9',
      number: 'INV-9',
      kind: 1,
      status: 1,
      taxable: 200,
      tax: 10,
      chargeTotal: 0,
      roundingDifference: 0,
      total: 210,
    },
    date: '2026-12-01',
    customerLedgerId: 'cu1',
    supplierLedgerId: 'su1',
    warehouseId: 'm1',
    mode: 2,
    currency: 'QAR',
    kind: 1,
    isInterState: false,
    referenceNumber: null,
    narration: null,
    supplierInvoiceNumber: 'THEIRS-9',
    supplierInvoiceDate: null,
    returnsInvoiceId: null,
    stockDocumentId: null,
    journalVoucherId: null,
    cancellationReason: null,
    paymentMode: 1,
    amountReceived: 0,
    amountPaid: 0,
    lines: [
      {
        lineNumber: 1,
        productId: 'p1',
        unitId: 'u1',
        unitOfMeasureId: 'u1',
        batchId: null,
        batchNumber: null,
        expiresOn: null,
        quantity: 2,
        freeQuantity: 0,
        stockQuantity: 2,
        rate: 100,
        discount: 0,
        taxable: 200,
        tax: 10,
        total: 210,
        components: [{ component: 1, percentage: 5, amount: 10 }],
        serialNumbers: [],
        sellingRate: null,
        returnedQuantity: 0,
      },
    ],
    charges: [],
    changes: [],
  },
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      const clean = path.split('?')[0] ?? path;
      if (/^\/(sales|purchase)\/invoices\/(si|pi)9$/.test(clean)) {
        return options?.method === 'PUT' ? BILL.header : BILL;
      }
      if (options?.method === 'POST') return { number: 'NEW-1', status: 1, total: 105 };
      if (/^\/(sales|purchase)\/invoices$/.test(clean)) {
        const list = fixtureFor(path) as { items: readonly object[] };
        return { ...list, items: [{ ...list.items[0], ...BILL.header, status: 2 }] };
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

const { SalesPage } = await import('@/pages/SalesPage');
const { PurchasePage } = await import('@/pages/PurchasePage');
const { SalesOrdersPage } = await import('@/pages/OrdersPage');
const { SalesDocumentKind, TaxMode } = await import('@/lib/sales');
const { PurchaseDocumentKind } = await import('@/lib/purchase');
const { request } = await import('@/lib/api');

type User = ReturnType<typeof userEvent.setup>;

beforeEach(() => {
  setMatchingMedia();
  useSettings.setState({ taxEnabled: false });
});

afterEach(() => {
  vi.mocked(request).mockClear();
  useSettings.setState({ taxEnabled: true, taxRegime: TaxRegime.gccVat });
  localStorage.clear();
});

/** What was sent to be saved, new or corrected. */
async function saved(path: string, method: 'POST' | 'PUT'): Promise<object> {
  const find = (): unknown =>
    vi
      .mocked(request)
      .mock.calls.find(
        ([to, options]) =>
          to === path && (options as { method?: string } | undefined)?.method === method,
      )?.[1];
  await waitFor(() => expect(find()).toBeTruthy());

  return (find() as { body: object }).body;
}

async function saveDraft(user: User, entry: HTMLElement): Promise<void> {
  await user.click(within(entry).getByRole('button', { name: /^Save draft/ }));
  await user.click(await screen.findByRole('button', { name: /^Yes/ }));
}

async function openNew(user: User, page: React.JSX.Element): Promise<HTMLElement> {
  renderPage(page, '/');
  await user.click((await screen.findAllByRole('button', { name: /^New/ }))[0]!);

  return screen.findByRole('dialog');
}

async function choose(
  user: User,
  entry: HTMLElement,
  box: string,
  option: RegExp,
): Promise<void> {
  await user.click(within(entry).getByRole('combobox', { name: box }));
  await user.click(await screen.findByRole('option', { name: option }));
}

const taxOf = (entry: HTMLElement): string =>
  within(entry).getByLabelText<HTMLInputElement>('Tax %').value;

describe('a firm that has stopped charging tax', () => {
  it('enters a new sale without any', async () => {
    const user = userEvent.setup();
    const entry = await openNew(user, <SalesPage />);
    await choose(user, entry, 'Customer', /Gulf Trading/);
    await user.click(within(entry).getAllByRole('combobox', { name: 'Product' })[0]!);
    await user.click(await screen.findByRole('option', { name: /A4 copier paper/i }));

    expect(within(entry).queryByLabelText('Tax %')).toBeNull();
    await saveDraft(user, entry);

    expect(await saved('/sales/invoices', 'POST')).toMatchObject({
      mode: TaxMode.nonTax,
      lines: [{ taxPercentage: 0 }],
    });
  });

  it('gives back the tax a sale was made with', async () => {
    const user = userEvent.setup();
    const entry = await openNew(user, <SalesPage kind={SalesDocumentKind.return} />);
    await choose(user, entry, 'Customer', /Gulf Trading/);
    await choose(user, entry, 'Against invoice', /^INV-9/);

    await waitFor(() => expect(taxOf(entry)).toBe('5'));
    expect(within(entry).getAllByText('210.00').length).toBeGreaterThan(0);
    await saveDraft(user, entry);

    // No mode of its own: the server takes the sale's.
    expect(await saved('/sales/invoices', 'POST')).toMatchObject({
      returnsInvoiceId: 'si9',
      mode: null,
      lines: [{ quantity: 2, rate: 100, taxPercentage: 5 }],
    });
  });

  it('claims back the tax a purchase was made with', async () => {
    const user = userEvent.setup();
    const entry = await openNew(
      user,
      <PurchasePage kind={PurchaseDocumentKind.return} />,
    );
    await choose(user, entry, 'Supplier', /Gulf Trading/);
    await choose(user, entry, 'Against purchase', /^INV-9/);

    await waitFor(() => expect(taxOf(entry)).toBe('5'));
    await saveDraft(user, entry);

    expect(await saved('/purchase/invoices', 'POST')).toMatchObject({
      returnsInvoiceId: 'pi9',
      mode: TaxMode.tax,
      lines: [{ quantity: 2, rate: 100, taxPercentage: 5 }],
    });
  });

  it.each([
    ['sale', <SalesPage key="s" />, '/sales/invoices', 'si9'],
    ['purchase', <PurchasePage key="p" />, '/purchase/invoices', 'pi9'],
  ])('keeps the tax on a %s it corrects', async (_, page, path, id) => {
    const user = userEvent.setup();
    renderPage(page, `${path}?open=${id}`);
    const view = await screen.findByRole('dialog', { name: /^INV-9/ });
    await user.click(within(view).getByRole('button', { name: 'Edit' }));
    const entry = (await screen.findByLabelText('Tax %')).closest('[role="dialog"]');

    expect(taxOf(entry as HTMLElement)).toBe('5');
    await saveDraft(user, entry as HTMLElement);

    expect(await saved(`${path}/${id}`, 'PUT')).toMatchObject({
      mode: 2,
      lines: [{ taxPercentage: 5 }],
    });
  });
});

describe('a document marked non-tax', () => {
  beforeEach(() => useSettings.setState({ taxEnabled: true }));

  it.each([
    ['purchase', <PurchasePage key="p" />, 'Product', 'Tax treatment'],
    ['order', <SalesOrdersPage key="o" />, 'Product', 'Tax treatment'],
  ])('is not taxed on the screen either: %s', async (_, page, product, treatment) => {
    const user = userEvent.setup();
    const entry = await openNew(user, page);
    await user.click(within(entry).getAllByRole('combobox', { name: product })[0]!);
    await user.click(await screen.findByRole('option', { name: /A4 copier paper/i }));
    const rate = taxOf(entry);
    expect(Number(rate)).toBeGreaterThan(0);

    await choose(user, entry, treatment, /^No tax/);
    expect(within(entry).queryByLabelText('Tax %')).toBeNull();

    // Taxable after all: the rates are as they were.
    await choose(user, entry, treatment, /^Taxable/);
    expect(taxOf(entry)).toBe(rate);
  });
});
