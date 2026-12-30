import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';
import { useSettings } from '@/stores/settings';

/*
  A bill at the counter asks the cashier for none of these: who it is billed to, which
  store the goods leave and which account the money lands in all come from Settings. The
  Primary customer was billed whoever Settings named, and a store or an account that had
  since gone was sent all the same, so that the till could take no money at all.
*/

const { SALE } = vi.hoisted(() => ({
  SALE: {
    header: {
      salesInvoiceId: 'i1',
      number: 'SL/1',
      date: '2026-12-23',
      warehouseId: 'main',
      status: 2,
      currency: 'QAR',
      gross: 61,
      lineDiscount: 0,
      billDiscount: 0,
      discountTotal: 0,
      taxable: 61,
      tax: 0,
      chargeTotal: 0,
      roundingDifference: 0,
      total: 61,
      pricingMode: 1,
      reference: null,
      narration: null,
    },
    customerLedgerId: 'primary',
    kind: 1,
    billing: { name: null, address: null, mobile: null },
    charges: [],
    paymentMode: 2,
    amountReceived: 61,
    lines: [],
  },
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  const first = (path: string): object => (fixtureFor(path) as readonly object[])[0]!;
  const account = (ledgerId: string, kind: number): object => ({
    ledgerId,
    code: ledgerId,
    name: ledgerId,
    kind,
    isActive: true,
  });

  return {
    ...actual,
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      const clean = path.split('?')[0] ?? path;
      if (options?.method === 'POST') {
        return { salesInvoiceId: 'i1', number: 'SL/1', total: 61 };
      }
      if (clean === '/sales/invoices/i1') {
        return SALE;
      }
      if (clean === '/sales/pos/status') {
        return {
          today: '2026-12-23',
          dayClosed: false,
          shift: {
            shiftId: 's1',
            businessDate: '2026-12-23',
            openedAtUtc: '2026-12-23T06:00:00Z',
            openingCash: 100,
            closedAtUtc: null,
            expectedCash: 100,
            countedCash: null,
            notes: null,
            takings: {},
          },
        };
      }
      if (clean === '/sales/customers') {
        const party = first(clean);
        return [
          { ...party, customerId: 'primary', name: 'Primary Customer', isPrimary: true },
          { ...party, customerId: 'counter', name: 'Counter sales', isPrimary: false },
        ];
      }
      if (clean === '/inventory/products') {
        return [{ ...first(clean), tracksBatches: false }];
      }
      if (clean === '/inventory/warehouses') {
        const main = first(clean);
        return [
          {
            ...main,
            id: 'transit',
            name: 'On the way',
            isDefault: false,
            isTransit: true,
          },
          { ...main, id: 'main', name: 'Main store', isDefault: true },
          { ...main, id: 'shop', name: 'Shop floor', isDefault: false },
        ];
      }
      if (clean === '/accounting/ledgers') {
        return [
          account('till', 2),
          account('safe', 2),
          account('qnb', 3),
          account('cbq', 3),
        ];
      }
      if (clean === '/inventory/products/photos/thumbnails') return {};
      const fixture = fixtureFor(path);
      if (fixture === undefined) {
        throw new actual.ApiError(404, 'Test.NoFixture', `No fixture for ${path}`);
      }
      return fixture;
    }),
  };
});

const { PosPage } = await import('@/pages/PosPage');
const { ApiError, request } = await import('@/lib/api');

const before = useSettings.getState();
/** The till as it answers when nothing is wrong. */
const answers = vi.mocked(request).getMockImplementation()!;

beforeEach(() => {
  setMatchingMedia();
  // The bill is drawn to fit its window, which jsdom has no measure of.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  useSettings.setState({ posAskBeforeSave: false, posAutoPrint: false });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(request).mockReset().mockImplementation(answers);
  useSettings.setState(before);
});

/** Sells one of the first product, paid the given way, and answers what was sent. */
async function sell(paid: 'Cash' | 'Card' = 'Cash'): Promise<Record<string, unknown>> {
  const user = userEvent.setup();
  renderPage(<PosPage />, '/sales/pos');

  await user.click(await screen.findByRole('button', { name: /A4 copier paper/ }));
  await user.click(screen.getByRole('radio', { name: paid }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Pay/ }).matches(':disabled')).toBe(false),
  );
  await user.click(screen.getByRole('button', { name: /^Pay/ }));

  return waitFor(() => {
    const call = vi
      .mocked(request)
      .mock.calls.find(
        ([path, options]) =>
          path === '/sales/invoices' &&
          (options as { method?: string } | undefined)?.method === 'POST',
      );
    if (!call) throw new Error('Nothing has been sold yet');
    return (call[1] as { body: Record<string, unknown> }).body;
  });
}

describe('a bill at the counter', () => {
  it('is for the walk-in customer chosen in Settings, though the Primary one is listed first', async () => {
    useSettings.setState({ walkInCustomerId: 'counter' });

    expect(await sell()).toMatchObject({ customerLedgerId: 'counter' });
  });

  it('is for the Primary customer where Settings name nobody the firm still has', async () => {
    useSettings.setState({ walkInCustomerId: 'gone' });

    expect(await sell()).toMatchObject({ customerLedgerId: 'primary' });
  });

  it('takes the goods from the store chosen in Settings, and puts the money where they say', async () => {
    useSettings.setState({
      preferredWarehouseId: 'shop',
      defaultCashLedgerId: 'safe',
    });

    expect(await sell()).toMatchObject({
      warehouseId: 'shop',
      receivedIntoLedgerId: 'safe',
      paidInFull: true,
    });
  });

  it('uses what the firm still has where the store and the account have gone', async () => {
    useSettings.setState({ preferredWarehouseId: 'gone', defaultCashLedgerId: 'gone' });

    expect(await sell()).toMatchObject({
      warehouseId: 'main',
      receivedIntoLedgerId: 'till',
    });
  });

  it('puts a card payment into the firm’s bank account', async () => {
    useSettings.setState({ defaultBankLedgerId: 'cbq', defaultCashLedgerId: 'safe' });

    expect(await sell('Card')).toMatchObject({
      paymentMode: 4,
      receivedIntoLedgerId: 'cbq',
    });
  });
});

describe('what a tile says is left', () => {
  it('is what the store the till sells from holds, read again once a bill is paid', async () => {
    useSettings.setState({ preferredWarehouseId: 'shop' });
    let left = 7;
    vi.mocked(request).mockImplementation((path, options) => {
      if (path.startsWith('/inventory/stock/on-hand')) {
        const store = new URLSearchParams(path.split('?')[1]).get('warehouseId');
        return Promise.resolve({
          rows: [
            {
              productId: 'p1',
              warehouseId: store,
              quantity: store === 'shop' ? left : 99,
            },
          ],
        });
      }
      if (options?.method === 'POST') left -= 1;
      return answers(path, options);
    });

    await sell();

    expect(await screen.findByText('6 in stock')).toBeTruthy();
    expect(screen.queryByText('99 in stock')).toBeNull();
  });
});

describe('a till the server does not answer', () => {
  const words = 'Could not reach the server. Check your connection and try again.';

  /** Leaves some of what the till asks for without an answer. */
  function unanswered(...paths: readonly string[]): void {
    vi.mocked(request).mockImplementation((path, options) =>
      paths.some((lost) => path.startsWith(lost))
        ? Promise.reject(new ApiError(0, 'Http.Unreachable', words))
        : answers(path, options),
    );
  }

  it('says so, rather than asking for a shift that may well be open', async () => {
    const user = userEvent.setup();
    unanswered('/sales/pos/status');
    renderPage(<PosPage />, '/sales/pos');

    expect((await screen.findByRole('alert')).textContent).toContain(words);
    expect(screen.queryByRole('button', { name: 'Open shift' })).toBeNull();

    vi.mocked(request).mockImplementation(answers);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /A4 copier paper/ })).toBeTruthy();
  });

  it('has made the sale all the same when only its copy to print is not to be had', async () => {
    const user = userEvent.setup();
    useSettings.setState({ posAutoPrint: true });
    unanswered('/sales/invoices/i1');
    await sell();

    // Nothing is left on the screen for the customer to be charged for again.
    expect((await screen.findByRole('alert')).textContent).toBe(
      `The bill is saved, but could not be opened to print: ${words}`,
    );
    expect(screen.getByRole('status').textContent).toContain('SL/1');
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Pay/ }).matches(':disabled')).toBe(true);

    vi.mocked(request).mockImplementation(answers);
    await user.keyboard('{F9}');
    expect(await screen.findByRole('dialog', { name: 'Print bill' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says why there is nothing to sell', async () => {
    unanswered('/inventory/products');
    renderPage(<PosPage />, '/sales/pos');

    expect((await screen.findByRole('alert')).textContent).toContain(words);
  });
});
