import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';
import { useSettings } from '@/stores/settings';

/*
  What a stock entry fills in by itself. A delivery takes the goods that expire soonest,
  as the sale it stands for would; and goods coming in start at what they last cost, where
  a blank would bring them in at nothing and spend their whole price as a variance once
  the supplier's bill arrives.
*/

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(async (path: string) => {
      if (path.startsWith('/inventory/stock/batches')) {
        const [row] = fixtureFor(path) as readonly Record<string, unknown>[];
        // As the server lists them: the soonest to expire first.
        return [
          { ...row, batchId: 'old', batchNumber: 'OLD', daysToExpiry: -3, quantity: 9 },
          { ...row, batchId: 'none', batchNumber: 'GONE', daysToExpiry: 2, quantity: 0 },
          { ...row, batchId: 'soon', batchNumber: 'SOON', daysToExpiry: 20, quantity: 5 },
          { ...row, batchId: 'late', batchNumber: 'LATE', daysToExpiry: 90, quantity: 5 },
        ];
      }
      if (path.startsWith('/inventory/products?') || path === '/inventory/products') {
        const [paper] = fixtureFor(path) as readonly object[];
        return [
          paper,
          { ...paper, id: 'fit', code: 'FIT', description: 'Fitting', itemType: 2 },
        ];
      }
      const fixture = fixtureFor(path);
      if (fixture === undefined) {
        throw new actual.ApiError(404, 'Test.NoFixture', `No fixture for ${path}`);
      }
      return fixture;
    }),
  };
});

const { StockEntry } = await import('@/pages/StockOperationsPage');
const { StockDocumentType } = await import('@/lib/stock');

const WAREHOUSE = {
  id: 'w1',
  code: 'W',
  name: 'Main warehouse',
  isActive: true,
  isDefault: true,
  address: null,
} as never;

function enter(type: number, quantity = 2): void {
  setMatchingMedia();
  renderPage(
    <StockEntry
      warehouses={[WAREHOUSE]}
      lockedType={type}
      initialLines={[{ productId: 'p1', quantity }]}
      busy={false}
      onCancel={vi.fn()}
      onSubmit={vi.fn()}
    />,
    '/',
  );
}

/** The batch the line says, as somebody reading it sees. */
const batch = (): string =>
  screen.getByRole<HTMLInputElement>('combobox', { name: 'Batch' }).value;

async function save(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: /^Save/ }));
  await user.click(await screen.findByRole('button', { name: 'Yes' }));
}

beforeEach(() => {
  useSettings.setState({ enableAutoBatch: true });
});

describe('the batch goods go out of', () => {
  it.each([
    ['delivery note', StockDocumentType.deliveryNote],
    ['material issue', StockDocumentType.materialIssue],
  ])('is the soonest to expire on a %s, past what cannot be used', async (_, type) => {
    enter(type);

    await waitFor(() => expect(batch()).toContain('SOON'));
  });

  it('is asked for where the goods are a lot somebody has in hand', async () => {
    enter(StockDocumentType.damagedStock);

    await screen.findByRole('combobox', { name: 'Batch' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(batch()).toBe('');
  });

  it('is asked for where the firm would rather choose', async () => {
    useSettings.setState({ enableAutoBatch: false });
    enter(StockDocumentType.deliveryNote);

    await screen.findByRole('combobox', { name: 'Batch' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(batch()).toBe('');
  });
});

describe('a line asking for more than its batch holds', () => {
  /** Each line as its batch and quantity. */
  const lines = (): readonly string[] =>
    screen.getAllByRole<HTMLInputElement>('combobox', { name: 'Batch' }).map((picker) => {
      const row = picker.closest('tr')!;
      const quantity = within(row).getByLabelText<HTMLInputElement>('Quantity').value;
      return `${picker.value} x ${quantity}`;
    });

  it('takes the rest from the next to expire, on a line of its own', async () => {
    const user = userEvent.setup();
    enter(StockDocumentType.deliveryNote, 7);

    expect(await screen.findByText('Only 5 in this batch.')).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'Take the rest from other batches' }),
    );

    await waitFor(() => expect(lines()).toEqual(['SOON x 5', 'LATE x 2']));
    expect(screen.queryByText(/in this batch/)).toBeNull();
  });

  it('will not make up a delivery out of goods that have expired', async () => {
    enter(StockDocumentType.deliveryNote, 11);

    expect(await screen.findByText('Only 5 in this batch.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Take the rest/ })).toBeNull();
  });

  it('starts from the expired batch where that is what is being written off', async () => {
    const user = userEvent.setup();
    enter(StockDocumentType.damagedStock, 11);

    await user.click(await screen.findByRole('combobox', { name: 'Batch' }));
    await user.click(await screen.findByRole('option', { name: /OLD.*Expired/ }));
    await user.click(await screen.findByRole('button', { name: /Take the rest/ }));

    await waitFor(() => expect(lines()).toEqual(['OLD x 9', 'SOON x 2']));
  });
});

it('starts goods coming in at what they last cost', async () => {
  const user = userEvent.setup();
  setMatchingMedia();
  renderPage(
    <StockEntry
      warehouses={[WAREHOUSE]}
      lockedType={StockDocumentType.receiptNote}
      busy={false}
      onCancel={vi.fn()}
      onSubmit={vi.fn()}
    />,
    '/',
  );

  await user.click(await screen.findByRole('combobox', { name: 'Product' }));
  await user.click(await screen.findByRole('option', { name: /P-0001/ }));

  const row = screen.getByRole('combobox', { name: 'Product' }).closest('tr')!;
  await waitFor(() =>
    expect((within(row).getByLabelText('Rate') as HTMLInputElement).value).toBe('42.5'),
  );
});

it('moves goods and not services, and says so to a scanner', async () => {
  const user = userEvent.setup();
  enter(StockDocumentType.materialIssue);

  await user.click(await screen.findByRole('combobox', { name: 'Product' }));
  expect(await screen.findByRole('option', { name: /P-0001/ })).toBeTruthy();
  expect(screen.queryByRole('option', { name: /FIT/ })).toBeNull();
  await user.keyboard('{Escape}');

  await user.type(screen.getByPlaceholderText(/scan/i), 'FIT{Enter}');
  expect(await screen.findByText('FIT is not a stock item')).toBeTruthy();
});

it('asks why goods are written off before it lets them go', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  setMatchingMedia();
  renderPage(
    <StockEntry
      warehouses={[WAREHOUSE]}
      lockedType={StockDocumentType.damagedStock}
      initialLines={[{ productId: 'p1', quantity: 1 }]}
      reasonRequired
      busy={false}
      onCancel={vi.fn()}
      onSubmit={onSubmit}
    />,
    '/',
  );

  const lot = await screen.findByRole('combobox', { name: 'Batch' });
  await user.click(lot);
  await user.click(await screen.findByRole('option', { name: /SOON/ }));
  await save(user);

  expect(await screen.findByText('Enter a reason.')).toBeTruthy();
  expect(onSubmit).not.toHaveBeenCalled();

  await user.type(screen.getByLabelText(/^Reason/), 'Dropped');
  await save(user);

  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  expect(onSubmit.mock.calls[0]![0]).toMatchObject({
    narration: 'Dropped',
    lines: [{ productId: 'p1', quantity: 1, batchId: 'soon' }],
  });
});
