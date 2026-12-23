import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OpeningStockTab } from '@/components/product/OpeningStockTab';
import type { UnitSummary } from '@/lib/inventory';
import type { ProductDetail } from '@/lib/products';
import { renderPage } from '@/test/renderPage';

/*
  An opening stock entry already posted is put right by the server in one step. It was two
  requests from here - cancel it, then enter it again - and where the second was refused,
  as another expiry date on a batch always was, the opening stock was gone.
*/

const { sent, refuse } = vi.hoisted(() => ({
  sent: [] as { path: string; body: unknown }[],
  // From the first request on, unless from a later one.
  refuse: { with: null as Error | null, after: 0, reading: null as Error | null },
}));

const entry = {
  id: 'd1',
  number: 'OS/2026/0001',
  type: 1,
  date: '2026-01-01',
  warehouseId: 'w1',
  warehouseName: 'Main warehouse',
  status: 2,
  referenceNumber: null,
  narration: null,
  movements: [],
  lines: [
    {
      id: 'l1',
      productId: 'p1',
      quantity: 10,
      stockQuantity: 10,
      rate: 4,
      remarks: null,
      batchNumber: 'LOT-1',
      expiresOn: '2026-12-31',
      serialNumbers: [],
    },
  ],
};

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(
      async (path: string, options?: { method?: string; body?: unknown }) => {
        if (options?.method === 'POST') {
          sent.push({ path, body: options.body });
          if (refuse.with && sent.length > refuse.after) throw refuse.with;
          return undefined;
        }
        if (path.startsWith('/inventory/stock/ledger')) {
          if (refuse.reading) throw refuse.reading;
          return { rows: [{ documentId: 'd1', documentType: 1 }] };
        }
        if (path.startsWith('/inventory/stock/documents/')) return entry;
        if (path.startsWith('/inventory/warehouses')) {
          return [{ id: 'w1', code: 'W1', name: 'Main warehouse', isDefault: true }];
        }
        return [];
      },
    ),
  };
});

const { ApiError } = await import('@/lib/api');

const product = {
  id: 'p1',
  code: 'P-1',
  stockUnitId: 'u1',
  currency: 'AED',
  cost: 4,
  retailRate: 6,
  tracksBatches: true,
  tracksSerialNumbers: false,
} as unknown as ProductDetail;

const units = [{ id: 'u1', code: 'PCS' }] as unknown as readonly UnitSummary[];

const open = async (rights: readonly string[] = ['*']): Promise<HTMLElement> => {
  renderPage(<OpeningStockTab product={product} units={units} />, '/', rights);
  const number = await screen.findByText('OS/2026/0001');
  return number.closest('tr') as HTMLElement;
};

beforeEach(() => {
  sent.length = 0;
  refuse.with = null;
  refuse.after = 0;
  refuse.reading = null;
});

describe('new opening stock', () => {
  it('is not brought in twice where only a later entry of it is refused', async () => {
    const user = userEvent.setup();
    await open();

    // One entry a date: the first is taken, the second is not.
    const quantities = (): HTMLElement[] => screen.getAllByLabelText('Quantity');
    const dates = (): HTMLElement[] => screen.getAllByLabelText('Date');
    await user.type(quantities()[0]!, '5');
    await user.click(screen.getByRole('button', { name: 'Add row' }));
    await user.type(quantities()[1]!, '7');
    fireEvent.change(dates()[0]!, { target: { value: '2026-01-05' } });
    fireEvent.change(dates()[1]!, { target: { value: '2025-01-05' } });

    refuse.with = new ApiError(422, 'Period.Closed', 'That year is closed.');
    refuse.after = 1;
    await user.click(screen.getByRole('button', { name: 'Save opening stock' }));
    expect((await screen.findByRole('alert')).textContent).toBe('That year is closed.');
    expect(sent.map(({ body }) => (body as { date: string }).date)).toEqual([
      '2026-01-05',
      '2025-01-05',
    ]);

    // Only what was refused is still there to be put right and saved.
    expect(quantities().map((box) => (box as HTMLInputElement).value)).toEqual(['7']);
    refuse.with = null;
    fireEvent.change(dates()[0]!, { target: { value: '2026-01-06' } });
    await user.click(screen.getByRole('button', { name: 'Save opening stock' }));
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]?.body).toMatchObject({
      date: '2026-01-06',
      lines: [{ quantity: 7 }],
    });
  });

  it('is not said to be missing where it could not be read', async () => {
    refuse.reading = new ApiError(0, 'Http.Unreachable', 'Could not reach the server.');
    renderPage(<OpeningStockTab product={product} units={units} />);

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not reach the server.',
    );
    expect(screen.queryByText(/No opening stock entered/)).toBeNull();
  });
});

describe('an opening stock entry already posted', () => {
  it('is corrected in one step, with only its own line sent', async () => {
    const user = userEvent.setup();
    const row = await open();

    await user.click(within(row).getByRole('button', { name: 'Edit' }));
    const editing = screen.getByRole('button', { name: 'Update' }).closest('tr');
    const quantity = within(editing as HTMLElement).getByLabelText('Quantity');
    await user.clear(quantity);
    await user.type(quantity, '8');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.path).toBe('/inventory/stock/documents/d1/lines/l1/correct');
    expect(sent[0]?.body).toMatchObject({
      date: '2026-01-01',
      warehouseId: 'w1',
      line: {
        productId: 'p1',
        quantity: 8,
        rate: 4,
        batchNumber: 'LOT-1',
        expiresOn: '2026-12-31',
      },
    });
  });

  it('is still being corrected, with the reason, where that is refused', async () => {
    const user = userEvent.setup();
    refuse.with = new ApiError(422, 'Batch.DatesDiffer', 'Batch TAKEN has other dates.');
    const row = await open();

    await user.click(within(row).getByRole('button', { name: 'Edit' }));
    await user.click(screen.getByRole('button', { name: 'Update' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Batch TAKEN has other dates.',
    );
    expect(sent).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Update' })).toBeTruthy();
  });

  it('does not go on saying the last one was done beside why this one was not', async () => {
    const user = userEvent.setup();
    const row = await open();

    await user.click(within(row).getByRole('button', { name: 'Edit' }));
    await user.click(screen.getByRole('button', { name: 'Update' }));
    await screen.findByText('Opening stock updated.');

    refuse.with = new ApiError(
      422,
      'BatchBalance.ReceiptConsumed',
      'Some of it is sold.',
    );
    const again = (await screen.findByText('OS/2026/0001')).closest('tr') as HTMLElement;
    await user.click(within(again).getByRole('button', { name: 'Edit' }));
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await screen.findByText('Some of it is sold.');
    expect(screen.queryByText('Opening stock updated.')).toBeNull();
  });

  it('is taken out the same way', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    const row = await open();

    await user.click(within(row).getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body).toMatchObject({ line: null });
    vi.restoreAllMocks();
  });

  it('is left to whoever may cancel one, and new ones to whoever may enter one', async () => {
    const row = await open([
      'inventory:stock-adjustment:view',
      'inventory:stock-adjustment:create',
    ]);

    expect(within(row).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(within(row).queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save opening stock' })).toBeTruthy();
  });

  it('is all there is for whoever may only look', async () => {
    await open(['inventory:stock-adjustment:view']);

    expect(screen.queryByRole('button', { name: 'Save opening stock' })).toBeNull();
  });
});
