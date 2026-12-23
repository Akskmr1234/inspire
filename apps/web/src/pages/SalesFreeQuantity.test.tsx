import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';

/*
  The Free Qty beside a sale's quantity: units handed over with the ones sold. They were
  once added up on the screen and then thrown away, so the shelf held more on paper than
  it did; and a line with no quantity at all was left out of the bill without a word.
*/

const { DRAFT } = vi.hoisted(() => ({
  DRAFT: {
    header: {
      salesInvoiceId: 'si9',
      number: 'SI-9',
      kind: 1,
      status: 1,
      taxable: 100,
      tax: 0,
      chargeTotal: 0,
      roundingDifference: 0,
      total: 100,
    },
    date: '2026-12-01',
    customerLedgerId: 'l2',
    warehouseId: 'w1',
    mode: 2,
    isInterState: false,
    referenceNumber: null,
    narration: null,
    returnsInvoiceId: null,
    originalInvoiceId: null,
    originalInvoiceNumber: null,
    stockDocumentId: null,
    journalVoucherId: null,
    cancellationReason: null,
    paymentMode: 1,
    amountReceived: 0,
    lines: [
      {
        lineNumber: 1,
        productId: 'p1',
        unitOfMeasureId: 'u1',
        batchId: null,
        quantity: 2,
        freeQuantity: 1,
        stockQuantity: 3,
        rate: 50,
        discount: 0,
        taxable: 100,
        tax: 0,
        total: 100,
        components: [],
        serialNumbers: [],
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
      if (clean === '/sales/invoices/si9') {
        return options?.method === 'PUT' ? DRAFT.header : DRAFT;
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
const { request } = await import('@/lib/api');

type User = ReturnType<typeof userEvent.setup>;

afterEach(() => {
  vi.mocked(request).mockClear();
});

/** Opens the saved draft, which says what was given free, and then its entry window. */
async function openEntry(user: User): Promise<HTMLElement> {
  setMatchingMedia();
  renderPage(<SalesPage />, '/sales/invoices?open=si9');
  const view = await screen.findByRole('dialog', { name: /^SI-9/ });
  expect(within(view).getByText('+1 free')).toBeTruthy();
  await user.click(within(view).getByRole('button', { name: 'Edit' }));

  const free = await screen.findByLabelText('Free Qty');
  return free.closest('[role="dialog"]') as HTMLElement;
}

function put(): { body: { lines: readonly Record<string, unknown>[] } } | undefined {
  return vi
    .mocked(request)
    .mock.calls.find(
      ([path, options]) =>
        path === '/sales/invoices/si9' &&
        (options as { method?: string } | undefined)?.method === 'PUT',
    )?.[1] as { body: { lines: readonly Record<string, unknown>[] } } | undefined;
}

async function saveDraft(user: User, entry: HTMLElement): Promise<void> {
  await user.click(within(entry).getByRole('button', { name: /^Save draft/ }));
  await user.click(await screen.findByRole('button', { name: /^Yes/ }));
}

describe('units given free with a sale', () => {
  it('are kept through a correction, and changed with it', async () => {
    const user = userEvent.setup();
    const entry = await openEntry(user);
    const free = within(entry).getByLabelText('Free Qty') as HTMLInputElement;
    expect(free.value).toBe('1');

    await user.clear(free);
    await user.type(free, '4');
    await saveDraft(user, entry);

    await waitFor(() => expect(put()).toBeTruthy());
    expect(put()!.body.lines).toMatchObject([
      { productId: 'p1', quantity: 2, freeQuantity: 4, rate: 50 },
    ]);
  });

  it('may be the whole of a line, but a line of nothing is asked about', async () => {
    const user = userEvent.setup();
    const entry = await openEntry(user);

    await user.clear(within(entry).getByLabelText('Quantity'));
    await user.clear(within(entry).getByLabelText('Free Qty'));
    await saveDraft(user, entry);

    expect(await within(entry).findByText(/^Enter a quantity for /)).toBeTruthy();
    expect(put()).toBeUndefined();

    await user.type(within(entry).getByLabelText('Free Qty'), '1');
    await saveDraft(user, entry);

    await waitFor(() => expect(put()).toBeTruthy());
    expect(put()!.body.lines).toMatchObject([{ quantity: 0, freeQuantity: 1 }]);
  });
});
