import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';

/*
  A document's window covers the page it opened from. What comes of a button in it - why a
  cancel was refused, which invoice an order became - is said in the window, not behind it.
*/

const { answer, DOCUMENT } = vi.hoisted(() => ({
  answer: { refusal: '' },
  DOCUMENT: {
    header: {
      number: 'DOC-1',
      status: 2,
      taxable: 100,
      tax: 0,
      chargeTotal: 0,
      roundingDifference: 0,
      total: 100,
    },
    date: '2026-12-01',
    expectedOn: null,
    customerLedgerId: 'cu1',
    supplierLedgerId: 'su1',
    warehouseId: 'm1',
    mode: 1,
    currency: 'AED',
    kind: 1,
    charges: [],
    lines: [
      {
        lineNumber: 1,
        productId: 'p1',
        unitId: 'u1',
        quantity: 1,
        invoicedQuantity: 0,
        outstandingQuantity: 1,
        freeQuantity: 0,
        rate: 100,
        discount: 0,
        taxable: 100,
        tax: 0,
        components: [],
        serialNumbers: [],
      },
    ],
  },
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      if (options?.method === 'POST') {
        if (answer.refusal) throw new actual.ApiError(422, 'Test.No', answer.refusal);
        return { number: 'SI/9' };
      }
      if (/\/(invoices|orders)\/[^/]+$/.test(path)) return DOCUMENT;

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

type User = ReturnType<typeof userEvent.setup>;

const REFUSAL = "Goods from 'DOC-1' came back on 'SR/1'. Cancel that return first.";

beforeEach(() => {
  setMatchingMedia();
  answer.refusal = '';
});

afterEach(() => localStorage.clear());

/** Opens the document named in a list. */
async function openDocument(
  user: User,
  screenOf: React.JSX.Element,
  listed: string,
): Promise<HTMLElement> {
  renderPage(screenOf, '/');
  await user.click(await screen.findByRole('button', { name: listed }));

  const window = await screen.findByRole('dialog');
  await within(window).findByRole('button', { name: /^Cancel document|^Make invoice/ });

  return window;
}

describe("a document's window", () => {
  it.each([
    ['sale', <SalesPage key="s" />, 'INV-1'],
    ['purchase', <PurchasePage key="p" />, 'PUR-1'],
  ])('says why a %s could not be cancelled', async (_, screenOf, listed) => {
    const user = userEvent.setup();
    answer.refusal = REFUSAL;
    const window = await openDocument(user, screenOf, listed);

    await user.type(within(window).getByLabelText('Reason'), 'Mistake');
    await user.click(within(window).getByRole('button', { name: 'Cancel document' }));

    expect((await within(window).findByRole('alert')).textContent).toBe(REFUSAL);

    // Closed, and it is not left over the list for the next document to be blamed for.
    await user.click(within(window).getAllByRole('button', { name: 'Close' })[0]!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText(REFUSAL)).toBeNull();
  });

  it('names the invoice an order became', async () => {
    const user = userEvent.setup();
    const window = await openDocument(user, <SalesOrdersPage />, 'SO-1');

    await user.click(within(window).getByRole('button', { name: 'Make invoice' }));

    expect((await within(window).findByRole('status')).textContent).toMatch(/SI\/9/);
  });
});
