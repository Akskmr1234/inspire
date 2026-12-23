import { beforeEach, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fixtureFor } from '@/test/fixtures';
import { renderPage } from '@/test/renderPage';

/*
  A window on a document that could not be read - no connection, or a link to one that is
  gone - stayed empty: a title, and nothing under it to say why.
*/

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, request: vi.fn() };
});

const { SalesPage } = await import('@/pages/SalesPage');
const { PurchasePage } = await import('@/pages/PurchasePage');
const { SalesOrdersPage } = await import('@/pages/OrdersPage');
const { StockOperationsPage } = await import('@/pages/StockOperationsPage');
const { JobCardsPage } = await import('@/pages/ServicePage');
const { RmasPage } = await import('@/pages/RmaPage');
const { VoucherView } = await import('@/components/VoucherView');
const { ApiError, request } = await import('@/lib/api');

const words = 'Could not reach the server. Check your connection and try again.';
let asked = 0;

beforeEach(() => {
  asked = 0;
  vi.mocked(request).mockImplementation(async (path) => {
    if (path.includes('unread')) {
      asked += 1;
      throw new ApiError(0, 'Http.Unreachable', words);
    }
    const fixture = fixtureFor(path);
    if (fixture === undefined) throw new ApiError(404, 'Test.NoFixture', `None: ${path}`);
    return fixture;
  });
});

it.each([
  ['a sale', <SalesPage />, '/sales/invoices'],
  ['a purchase', <PurchasePage />, '/purchase/invoices'],
  ['a stock document', <StockOperationsPage />, '/inventory/stock'],
  ['a job card', <JobCardsPage />, '/service/jobs'],
  ['an RMA', <RmasPage />, '/service/rmas'],
  ['a voucher', <VoucherView voucherId="unread" onClose={() => undefined} />, '/'],
])('says why %s cannot be shown, and reads it again', async (_, page, path) => {
  const user = userEvent.setup();
  renderPage(page, `${path}?open=unread`);

  const alert = await waitFor(() => {
    const found = screen
      .getAllByRole('alert')
      .find((each) => each.textContent?.includes(words));
    if (!found) throw new Error('Nothing is said yet');
    return found;
  });
  const before = asked;
  await user.click(within(alert).getByRole('button', { name: 'Try again' }));

  await waitFor(() => expect(asked).toBeGreaterThan(before));
});

it('says so of an order opened from its list too', async () => {
  const user = userEvent.setup();
  const orders = fixtureFor('/sales/orders') as { readonly items: readonly object[] };
  vi.mocked(request).mockImplementation(async (path) => {
    if (path.startsWith('/sales/orders/')) {
      throw new ApiError(0, 'Http.Unreachable', words);
    }
    return path.startsWith('/sales/orders') ? orders : fixtureFor(path);
  });
  renderPage(<SalesOrdersPage />, '/sales/orders');
  await user.click((await screen.findAllByRole('button', { name: /^SO/ }))[0]!);

  expect((await screen.findByRole('alert')).textContent).toContain(words);
});
