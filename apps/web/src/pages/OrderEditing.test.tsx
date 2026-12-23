import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';
import { useSession } from '@/stores/session';

/*
  A quotation or an order saved as a draft opens again in the window it was entered in,
  with everything it was saved with, and goes back under the number it has.
*/

const { sent, saved } = vi.hoisted(() => ({
  sent: [] as { path: string; method: string; body: Record<string, unknown> }[],
  saved: { status: 1 },
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(
      async (
        path: string,
        options?: { method?: string; body?: Record<string, unknown> },
      ) => {
        if (options?.method === 'PUT' || options?.method === 'POST') {
          sent.push({ path, method: options.method, body: options.body ?? {} });
          return { salesOrderId: 'so1', purchaseOrderId: 'po1', number: 'DOC-7' };
        }
        if (/\/orders\/[^/]+$/.test(path)) {
          return {
            header: {
              number: 'DOC-7',
              status: saved.status,
              taxable: 230,
              tax: 11.5,
              chargeTotal: 0,
              roundingDifference: 0,
              total: 241.5,
            },
            date: '2026-12-04',
            expectedOn: '2026-12-20',
            customerLedgerId: 'cu1',
            supplierLedgerId: 'su1',
            warehouseId: 'm1',
            mode: 2,
            currency: 'AED',
            referenceNumber: 'BY-PHONE',
            narration: 'Ring before delivery',
            closureReason: null,
            charges: [],
            lines: [
              {
                lineNumber: 1,
                productId: 'p1',
                unitId: 'box',
                quantity: 6,
                invoicedQuantity: 0,
                outstandingQuantity: 6,
                rate: 40,
                discount: 10,
                taxable: 230,
                tax: 11.5,
                components: [{ percentage: 5 }],
              },
            ],
          };
        }

        const fixture = fixtureFor(path);
        if (fixture === undefined) {
          throw new actual.ApiError(404, 'Test.NoFixture', `No fixture for ${path}`);
        }
        return fixture;
      },
    ),
  };
});

vi.mock('@/lib/grid', () => ({
  fetchGridLayout: vi.fn(async () => null),
  saveGridLayout: vi.fn(async () => undefined),
  resetGridLayout: vi.fn(async () => undefined),
}));

const { PurchaseOrdersPage, SalesOrdersPage, SalesQuotationsPage } =
  await import('@/pages/OrdersPage');

type User = ReturnType<typeof userEvent.setup>;

beforeEach(() => {
  setMatchingMedia();
  sent.length = 0;
  saved.status = 1;
});

afterEach(() => localStorage.clear());

/** Opens the order named in the list, as somebody holding these permissions. */
async function openOrder(
  user: User,
  page: React.JSX.Element,
  listed: string,
  permissions = ['*'],
): Promise<HTMLElement> {
  renderPage(page, '/');
  useSession.setState({ permissions: new Set(permissions) });
  await user.click(await screen.findByRole('button', { name: listed }));
  const window = await screen.findByRole('dialog');
  await within(window).findAllByText('DOC-7');

  return window;
}

function box(window: HTMLElement, name: string | RegExp): HTMLInputElement {
  return within(window).getByLabelText<HTMLInputElement>(name);
}

describe('a saved draft', () => {
  it.each([
    ['sales order', <SalesOrdersPage key="s" />, 'SO-1', '/sales/orders/', 'cu1'],
    ['quotation', <SalesQuotationsPage key="q" />, 'SO-1', '/sales/orders/', 'cu1'],
    [
      'purchase order',
      <PurchaseOrdersPage key="p" />,
      'PO-1',
      '/purchase/orders/',
      'su1',
    ],
  ])(
    'of a %s opens as it was saved and goes back in place',
    async (kind, page, listed, path, party) => {
      const user = userEvent.setup();
      await user.click(
        within(await openOrder(user, page, listed)).getByRole('button', { name: 'Edit' }),
      );

      const window = await screen.findByRole('dialog', { name: 'Edit DOC-7' });
      expect(box(window, 'Reference').value).toBe('BY-PHONE');
      expect(box(window, 'Quantity').value).toBe('6');
      expect(box(window, 'Rate').value).toBe('40');
      expect(box(window, 'Discount').value).toBe('10');
      expect(box(window, 'Tax %').value).toBe('5');
      expect(within(window).getByDisplayValue('DOC-7')).toBeTruthy();
      expect(within(window).queryByRole('button', { name: /Load from/ })).toBeNull();

      await user.clear(box(window, 'Quantity'));
      await user.type(box(window, 'Quantity'), '8');
      await user.click(within(window).getByRole('button', { name: /^Save/ }));
      const yes = screen.queryByRole('button', { name: /^Yes/ });
      if (yes) await user.click(yes);

      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]?.method).toBe('PUT');
      expect(sent[0]?.path.startsWith(path)).toBe(true);
      expect(sent[0]?.body).toMatchObject({
        date: '2026-12-04',
        expectedOn: '2026-12-20',
        warehouseId: 'm1',
        mode: 2,
        referenceNumber: 'BY-PHONE',
        narration: 'Ring before delivery',
        [kind === 'purchase order' ? 'supplierLedgerId' : 'customerLedgerId']: party,
        // Still in boxes, and the discount as it was given.
        lines: [
          {
            productId: 'p1',
            quantity: 8,
            rate: 40,
            discount: 10,
            taxPercentage: 5,
            unitId: 'box',
          },
        ],
      });
    },
  );

  it('offers no Edit once it is confirmed', async () => {
    const user = userEvent.setup();
    saved.status = 2;
    const window = await openOrder(user, <SalesOrdersPage />, 'SO-1');
    await within(window).findByRole('button', { name: 'Make invoice' });
    expect(within(window).queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it.each([
    ['only read it', ['sales:order:view'], []],
    ['raise it', ['sales:order:view', 'sales:order:create'], ['Confirm order']],
    ['correct it', ['sales:order:view', 'sales:order:edit'], ['Edit']],
    ['close it', ['sales:order:view', 'sales:order:delete'], ['Close order']],
  ])(
    'offers somebody who may %s nothing they would be refused',
    async (_, rights, offered) => {
      const user = userEvent.setup();
      const window = await openOrder(user, <SalesOrdersPage />, 'SO-1', rights);

      expect(
        ['Confirm order', 'Edit', 'Close order'].filter(
          (name) => within(window).queryByRole('button', { name }) !== null,
        ),
      ).toEqual(offered);
    },
  );
});
