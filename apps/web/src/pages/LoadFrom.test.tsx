import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';
import { useSettings } from '@/stores/settings';

/*
  "Load from" on a new sale, purchase or note. It used to copy the lines and forget where
  they came from: a sale loaded from a delivery note took the goods off the shelf a second
  time, and one loaded from an order left the order waiting for goods already sold.
*/

const { DOCUMENTS, LISTS } = vi.hoisted(() => {
  const ordered = {
    lineNumber: 1,
    productId: 'p1',
    unitId: 'u1',
    quantity: 10,
    invoicedQuantity: 2,
    notedQuantity: 3,
    outstandingQuantity: 8,
    rate: 55,
    discount: 20,
    taxable: 530,
    tax: 26.5,
    components: [{ percentage: 5 }],
  };
  const order = (number: string, status: number, lines: readonly object[]): object => ({
    header: { number, status },
    date: '2026-12-01',
    expectedOn: null,
    customerLedgerId: 'cu1',
    supplierLedgerId: 'su1',
    warehouseId: 'm1',
    mode: 2,
    currency: 'AED',
    referenceNumber: null,
    narration: null,
    closureReason: null,
    charges: [],
    lines,
  });
  const gone = { ...ordered, notedQuantity: 8 };
  const fitting = { ...ordered, lineNumber: 2, productId: 'fit', notedQuantity: 0 };
  const note = (number: string, type: number, party: string): object => ({
    id: number,
    number,
    type,
    date: '2026-12-02',
    warehouseId: 'm1',
    warehouseName: 'A master record',
    referenceNumber: 'SO/1',
    status: 2,
    partyLedgerId: party,
    partyName: 'Gulf Trading LLC',
    movements: [],
    lines: [
      {
        id: 'l1',
        lineNumber: 1,
        productId: 'p1',
        quantity: 3,
        stockQuantity: 3,
        rate: 40,
        remarks: null,
        batchId: 'b9',
        batchNumber: 'LOT-9',
        expiresOn: '2027-06-01',
        serialNumbers: ['SN-1', 'SN-2'],
      },
    ],
  });
  // Ten sold at two off for the lot, four of them back already with one unit named.
  const invoice = (number: string, returned: number): object => ({
    header: { number, status: 2 },
    date: '2026-12-01',
    customerLedgerId: 'cu1',
    supplierLedgerId: 'su1',
    warehouseId: 'm1',
    mode: 2,
    currency: 'AED',
    kind: 1,
    charges: [],
    lines: [
      {
        lineNumber: 1,
        productId: 'p1',
        unitId: 'u1',
        quantity: 10,
        freeQuantity: 0,
        rate: 55,
        discount: 20,
        taxable: 530,
        tax: 26.5,
        components: [{ percentage: 5 }],
        batchNumber: 'LOT-9',
        expiresOn: null,
        serialNumbers: ['SN-1', 'SN-2'],
        returnedQuantity: returned,
        returnedSerialNumbers: returned > 0 ? ['SN-1'] : [],
      },
    ],
  });
  const row = (id: string, number: string, status: number): object => ({
    salesOrderId: id,
    purchaseOrderId: id,
    salesInvoiceId: id,
    purchaseInvoiceId: id,
    number,
    date: '2026-12-01',
    customerName: 'Gulf Trading LLC',
    supplierName: 'Gulf Trading LLC',
    status,
    total: 556.5,
  });

  return {
    DOCUMENTS: {
      '/sales/orders/o1': order('SO/1', 2, [ordered]),
      '/sales/orders/o2': order('SO/2', 1, [ordered]),
      '/sales/orders/o3': order('SO/3', 2, [gone]),
      '/sales/orders/o4': order('SO/4', 2, [fitting, ordered]),
      '/sales/orders/o5': order('SO/5', 2, [fitting, gone]),
      '/purchase/orders/o1': order('PO/1', 2, [ordered]),
      '/sales/invoices/i1': invoice('SI/1', 4),
      '/sales/invoices/i2': invoice('SI/2', 10),
      '/purchase/invoices/i1': invoice('PI/1', 4),
      '/purchase/invoices/i2': invoice('PI/2', 10),
      '/inventory/stock/documents/DN/1': note('DN/1', 12, 'cu1'),
      '/inventory/stock/documents/RN/1': note('RN/1', 13, 'su1'),
    } as Record<string, object>,
    LISTS: {
      open: [
        row('o1', 'SO/1', 2),
        row('o3', 'SO/3', 2),
        row('o4', 'SO/4', 2),
        row('o5', 'SO/5', 2),
      ],
      drafts: [row('o2', 'SO/2', 1)],
      sales: [row('i1', 'SI/1', 2), row('i2', 'SI/2', 2)],
      purchases: [row('i1', 'PI/1', 2), row('i2', 'PI/2', 2)],
    },
  };
});

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      const [clean = path, query = ''] = path.split('?');
      if (DOCUMENTS[clean]) return DOCUMENTS[clean];
      if (clean === '/sales/orders' || clean === '/purchase/orders') {
        const items = query.includes('outstanding') ? LISTS.open : LISTS.drafts;
        return {
          items: query.includes('search') ? LISTS.open : items,
          totalCount: items.length,
        };
      }
      if (options?.method === undefined && clean.endsWith('/invoices')) {
        const list = fixtureFor(path) as { items: readonly object[] };
        const named = clean === '/sales/invoices' ? LISTS.sales : LISTS.purchases;
        return { ...list, items: named.map((one) => ({ ...list.items[0], ...one })) };
      }
      if (clean === '/inventory/stock/documents' && query.includes('awaitingBill')) {
        const number = query.includes('type=13') ? 'RN/1' : 'DN/1';
        return [DOCUMENTS[`/inventory/stock/documents/${number}`]];
      }
      if (clean === '/inventory/products') {
        const [paper] = fixtureFor(path) as readonly object[];
        return [
          paper,
          { ...paper, id: 'fit', code: 'FIT', description: 'Fitting', itemType: 2 },
        ];
      }
      if (clean === '/inventory/warehouses') {
        const [main] = fixtureFor(path) as readonly object[];
        return [
          main,
          { ...main, id: 'm2', code: 'SHOP', name: 'Shop', isDefault: false },
        ];
      }
      if (options?.method === 'POST') {
        return { number: 'NEW-1', status: 2, total: 100 };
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
const { StockEntry } = await import('@/pages/StockOperationsPage');
const { StockDocumentType } = await import('@/lib/stock');
const { SalesDocumentKind } = await import('@/lib/sales');
const { PurchaseDocumentKind } = await import('@/lib/purchase');
const { request } = await import('@/lib/api');

type User = ReturnType<typeof userEvent.setup>;

beforeEach(() => {
  setMatchingMedia();
  useSettings.setState({ enableAutoBatch: true });
});

afterEach(() => {
  vi.mocked(request).mockClear();
  localStorage.clear();
});

/** Opens a list's new-document window. */
async function openNew(user: User, screenOf: React.JSX.Element): Promise<HTMLElement> {
  renderPage(screenOf, '/');
  await user.click((await screen.findAllByRole('button', { name: /^New/ }))[0]!);

  return screen.findByRole('dialog');
}

/** Picks a document in Load from: its kind, where there is a choice, then its number. */
async function load(user: User, kind: string, number: string): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Load from' }));
  const kinds = screen.queryByRole('combobox', { name: 'Load from' });
  if (kinds) await user.selectOptions(kinds, kind);
  await user.click(screen.getByRole('combobox', { name: `Load from: ${kind}` }));
  await user.click(
    await screen.findByRole('option', { name: new RegExp(`^${number}\\b`) }),
  );
}

/** What was sent to be saved. */
async function saved(path: string): Promise<Record<string, unknown>> {
  await waitFor(() =>
    expect(
      vi
        .mocked(request)
        .mock.calls.some(
          ([to, options]) =>
            to === path &&
            (options as { method?: string } | undefined)?.method === 'POST',
        ),
    ).toBe(true),
  );
  const call = vi
    .mocked(request)
    .mock.calls.find(
      ([to, options]) =>
        to === path && (options as { method?: string } | undefined)?.method === 'POST',
    );

  return (call![1] as { body: Record<string, unknown> }).body;
}

async function press(user: User, entry: HTMLElement, name: RegExp): Promise<void> {
  await user.click(within(entry).getByRole('button', { name }));
  await user.click(await screen.findByRole('button', { name: /^Yes/ }));
}

describe('a sale loaded from an order', () => {
  it('bills what is left of it, and says which order it fills', async () => {
    const user = userEvent.setup();
    const entry = await openNew(user, <SalesPage />);

    await load(user, 'Sales order', 'SO/1');
    expect(await within(entry).findByText('Sales order SO/1')).toBeTruthy();

    // Ten ordered, two billed, three out on a note: five to bill, with half the discount.
    expect((within(entry).getByLabelText('Quantity') as HTMLInputElement).value).toBe(
      '5',
    );
    expect((within(entry).getByLabelText('Discount') as HTMLInputElement).value).toBe(
      '10',
    );
    await press(user, entry, /^Save draft/);

    expect(await saved('/sales/invoices')).toMatchObject({
      customerLedgerId: 'cu1',
      salesOrderId: 'o1',
      deliveryNoteId: null,
      lines: [{ productId: 'p1', quantity: 5, rate: 55, discount: 10, taxPercentage: 5 }],
    });
  });

  it('leaves the order alone where somebody says so', async () => {
    const user = userEvent.setup();
    const entry = await openNew(user, <SalesPage />);

    await load(user, 'Sales order', 'SO/1');
    await user.click(
      await within(entry).findByRole('button', { name: 'Leave SO/1 as it is' }),
    );
    expect(within(entry).queryByText('Sales order SO/1')).toBeNull();
    await press(user, entry, /^Save draft/);

    expect(await saved('/sales/invoices')).toMatchObject({
      salesOrderId: null,
      lines: [{ quantity: 5 }],
    });
  });

  it('still fills it after being put on hold and taken up again', async () => {
    const user = userEvent.setup();
    const entry = await openNew(user, <SalesPage />);

    await load(user, 'Sales order', 'SO/1');
    await within(entry).findByText('Sales order SO/1');
    await user.click(within(entry).getByRole('button', { name: /^Hold/ }));

    await user.click(await screen.findByRole('button', { name: /1 held bill/ }));
    await user.click(await screen.findByRole('button', { name: 'Open' }));
    const again = (await screen.findByText('Sales order SO/1')).closest('[role=dialog]');
    await press(user, again as HTMLElement, /^Save draft/);

    expect(await saved('/sales/invoices')).toMatchObject({ salesOrderId: 'o1' });
  });

  it('takes its goods from the shelf it is moved to', async () => {
    const user = userEvent.setup();
    useSettings.setState({ enableAutoBatch: false });
    const entry = await openNew(user, <SalesPage />);
    const batch = (): HTMLInputElement =>
      within(entry).getByRole<HTMLInputElement>('combobox', { name: 'Batch' });

    await load(user, 'Sales order', 'SO/1');
    await within(entry).findByText('Sales order SO/1');
    await user.click(batch());
    await user.click(await screen.findByRole('option', { name: /B-2608/ }));
    expect(batch().value).toContain('B-2608');

    await user.click(within(entry).getByRole('combobox', { name: 'Warehouse' }));
    await user.click(await screen.findByRole('option', { name: /Shop/ }));

    await waitFor(() => expect(batch().value).toBe(''));
  });

  it('is refused, with the reason, where there is nothing it can bill', async () => {
    const user = userEvent.setup();
    await openNew(user, <SalesPage />);

    await load(user, 'Sales order', 'SO/2');
    expect(await screen.findByText(/^SO\/2 is still a draft/)).toBeTruthy();

    await user.click(screen.getByRole('combobox', { name: 'Load from: Sales order' }));
    await user.click(await screen.findByRole('option', { name: /^SO\/3\b/ }));
    expect(await screen.findByText(/has gone out on a delivery note/)).toBeTruthy();
  });
});

describe('a sale loaded from a delivery note', () => {
  it('bills the goods as they went out, without choosing them again', async () => {
    const user = userEvent.setup();
    const entry = await openNew(user, <SalesPage />);

    await load(user, 'Delivery note', 'DN/1');
    expect(await within(entry).findByText('Delivery note DN/1')).toBeTruthy();
    expect(within(entry).getByText('LOT-9')).toBeTruthy();
    expect(within(entry).getByText('SN-2')).toBeTruthy();
    expect(within(entry).queryByRole('combobox', { name: 'Batch' })).toBeNull();
    await press(user, entry, /^Save draft/);

    // At the price the order agreed, not the shelf's and not what the goods cost.
    expect(await saved('/sales/invoices')).toMatchObject({
      deliveryNoteId: 'DN/1',
      salesOrderId: null,
      lines: [
        {
          productId: 'p1',
          quantity: 3,
          rate: 55,
          discount: 6,
          batchNumber: 'LOT-9',
          serialNumbers: ['SN-1', 'SN-2'],
        },
      ],
    });
  });
});

describe('a purchase', () => {
  const invoiced = async (user: User, entry: HTMLElement): Promise<void> => {
    await user.type(within(entry).getByLabelText(/^Supplier invoice/), 'INV-1');
  };

  it('fills the order it was loaded from', async () => {
    const user = userEvent.setup();
    const entry = await openNew(user, <PurchasePage />);

    await load(user, 'Purchase order', 'SO/1');
    expect(await within(entry).findByText('Purchase order PO/1')).toBeTruthy();
    await invoiced(user, entry);
    await press(user, entry, /^Save draft/);

    expect(await saved('/purchase/invoices')).toMatchObject({
      supplierLedgerId: 'su1',
      purchaseOrderId: 'o1',
      receiptNoteId: null,
      lines: [{ productId: 'p1', quantity: 5, rate: 55, discount: 10 }],
    });
  });

  it('pays for what came in on the receipt note it was loaded from', async () => {
    const user = userEvent.setup();
    const entry = await openNew(user, <PurchasePage />);

    await load(user, 'Receipt note', 'RN/1');
    expect(await within(entry).findByText('Receipt note RN/1')).toBeTruthy();
    expect(within(entry).getByText('LOT-9')).toBeTruthy();
    expect(within(entry).queryByRole('textbox', { name: 'Batch' })).toBeNull();
    await invoiced(user, entry);
    await press(user, entry, /^Save draft/);

    // At what the note says the goods cost, which is what they were brought in at.
    expect(await saved('/purchase/invoices')).toMatchObject({
      receiptNoteId: 'RN/1',
      purchaseOrderId: null,
      lines: [
        {
          quantity: 3,
          rate: 40,
          batchNumber: 'LOT-9',
          expiresOn: '2027-06-01',
          serialNumbers: ['SN-1', 'SN-2'],
        },
      ],
    });
  });
});

describe('a return', () => {
  const choose = async (user: User, field: string, option: RegExp): Promise<void> => {
    await user.click(screen.getByRole('combobox', { name: field }));
    await user.click(await screen.findByRole('option', { name: option }));
  };

  it('brings back what is left of the sale it is loaded from', async () => {
    const user = userEvent.setup();
    const entry = await openNew(user, <SalesPage kind={SalesDocumentKind.return} />);

    await load(user, 'Sales invoice', 'SI/1');
    await waitFor(() =>
      expect((within(entry).getByLabelText('Quantity') as HTMLInputElement).value).toBe(
        '6',
      ),
    );
    await press(user, entry, /^Save draft/);

    expect(await saved('/sales/invoices')).toMatchObject({
      kind: 2,
      returnsInvoiceId: 'i1',
      lines: [{ quantity: 6, discount: 12, serialNumbers: ['SN-2'] }],
    });
  });

  it('gives back only the discount that went with what is returned', async () => {
    const user = userEvent.setup();
    const entry = await openNew(user, <SalesPage kind={SalesDocumentKind.return} />);

    await load(user, 'Sales invoice', 'SI/1');
    const quantity = await within(entry).findByLabelText('Quantity');
    await waitFor(() => expect((quantity as HTMLInputElement).value).toBe('6'));
    await user.clear(quantity);
    await user.type(quantity, '3');
    await press(user, entry, /^Save draft/);

    expect(await saved('/sales/invoices')).toMatchObject({
      lines: [{ quantity: 3, discount: 6 }],
    });
  });

  it('says so where the whole sale is back already', async () => {
    const user = userEvent.setup();
    await openNew(user, <SalesPage kind={SalesDocumentKind.return} />);

    await load(user, 'Sales invoice', 'SI/2');

    expect(
      await screen.findByText(/^Everything on SI\/2 has already come back/),
    ).toBeTruthy();
  });

  it('fills itself from the sale chosen as the one it is against', async () => {
    const user = userEvent.setup();
    const entry = await openNew(user, <SalesPage kind={SalesDocumentKind.return} />);

    await choose(user, 'Customer', /Gulf Trading/);
    await choose(user, 'Against invoice', /^SI\/1/);

    await waitFor(() =>
      expect((within(entry).getByLabelText('Quantity') as HTMLInputElement).value).toBe(
        '6',
      ),
    );
  });

  it('sends back what is left of the purchase it is loaded from', async () => {
    const user = userEvent.setup();
    const entry = await openNew(
      user,
      <PurchasePage kind={PurchaseDocumentKind.return} />,
    );

    await load(user, 'Purchase invoice', 'PI/2');
    expect(
      await screen.findByText(/^Everything on PI\/2 has already gone back/),
    ).toBeTruthy();

    await choose(user, 'Load from: Purchase invoice', /^PI\/1/);
    await waitFor(() =>
      expect((within(entry).getByLabelText('Quantity') as HTMLInputElement).value).toBe(
        '6',
      ),
    );
    await press(user, entry, /^Save draft/);

    expect(await saved('/purchase/invoices')).toMatchObject({
      kind: 2,
      returnsInvoiceId: 'i1',
      lines: [{ quantity: 6, discount: 12, serialNumbers: ['SN-2'] }],
    });
  });
});

describe('a note loaded from an order', () => {
  const open = (type: number): void => {
    renderPage(
      <StockEntry
        warehouses={[
          { id: 'm1', code: 'M', name: 'Main', isActive: true, isDefault: true } as never,
        ]}
        lockedType={type}
        busy={false}
        onCancel={vi.fn()}
        onSubmit={vi.fn()}
      />,
      '/',
    );
  };
  const valueOf = (label: string): string =>
    (screen.getByLabelText(label) as HTMLInputElement).value;

  it('sends out what has not gone out yet', async () => {
    const user = userEvent.setup();
    open(StockDocumentType.deliveryNote);

    await load(user, 'Sales order', 'SO/1');

    await waitFor(() => expect(valueOf('Quantity')).toBe('5'));
  });

  it('brings in what has not come in yet, at what one of them costs', async () => {
    const user = userEvent.setup();
    open(StockDocumentType.receiptNote);

    await load(user, 'Purchase order', 'SO/1');

    // 55 each, less a tenth of the 20 off ten of them.
    await waitFor(() => expect(valueOf('Rate')).toBe('53'));
    expect(valueOf('Quantity')).toBe('5');
  });

  it('leaves a service for the bill, which is all that can carry one', async () => {
    const user = userEvent.setup();
    open(StockDocumentType.deliveryNote);

    await load(user, 'Sales order', 'SO/4');

    await waitFor(() => expect(valueOf('Quantity')).toBe('5'));
    expect(screen.getAllByLabelText('Quantity')).toHaveLength(1);

    await load(user, 'Sales order', 'SO/5');
    expect(await screen.findByText(/^What is left on SO\/5 is services/)).toBeTruthy();
  });

  it('waits for the order to be confirmed', async () => {
    const user = userEvent.setup();
    open(StockDocumentType.deliveryNote);

    await load(user, 'Sales order', 'SO/2');

    expect(await screen.findByText(/^SO\/2 is still a draft/)).toBeTruthy();
  });
});
