import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import * as api from '@/lib/api';
import { ApiError } from '@/lib/api';
import { ImportPage } from '@/pages/ImportPage';
import { fileOf } from '@/test/files';
import { fixtureFor } from '@/test/fixtures';
import { renderPage } from '@/test/renderPage';

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof api>()),
  request: vi.fn(),
}));

const request = vi.mocked(api.request);

const shop = {
  format: 'easyretail',
  version: 1,
  database: 'EasyRetail2025',
  asAt: '2026-11-30',
  exportedAt: '2026-12-01T09:30:00',
  company: { name: 'RAJWA PHONES', city: 'Doha', bookBegin: '2024-01-01' },
  groups: [],
  ledgers: [
    { id: 1, name: 'Cash', groupId: 7, opening: 0, balance: 300, postings: 3 },
    { id: 3, name: 'Sales', groupId: 14, opening: 0, balance: -300, postings: 2 },
  ],
  customers: [],
  suppliers: [],
  employees: [],
  categories: [],
  subClasses: [],
  brands: [],
  units: [],
  warehouses: [],
  products: [{ id: 1, code: 'A', name: 'Phone' }],
  barcodes: [],
  stock: [{ productId: 1, warehouseId: 1, batch: '', quantity: 2, cost: 50 }],
};

const step = { created: 1, matched: 0, alreadyImported: 0, skipped: 0, warnings: [] };

/** Answers each step of an import; `stock` says what the last one does. */
function answer(profitCarried: number, stock: () => unknown = () => step): void {
  request.mockImplementation((path: string) => {
    if (path.endsWith('/balances')) {
      return Promise.resolve({
        step,
        totalDebit: 300,
        totalCredit: 300,
        profitCarried,
        difference: 0,
      }) as never;
    }
    if (path.endsWith('/stock')) return Promise.resolve().then(stock) as never;
    if (path.includes('/import/')) return Promise.resolve(step) as never;
    return Promise.resolve(fixtureFor(path)) as never;
  });
}

async function importShop(
  data: typeof shop = shop,
): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  renderPage(<ImportPage />);
  // The test browser's files can't be read as text, which every real one can.
  const file = Object.assign(
    new File(['{}'], 'easyretail-export.json', { type: 'application/json' }),
    { text: () => Promise.resolve(JSON.stringify(data)) },
  );
  await user.upload(await screen.findByLabelText('Choose export file'), file);
  await screen.findByText('RAJWA PHONES');
  await user.click(screen.getByRole('button', { name: 'Import now' }));
  return user;
}

/** The figure beside a caption among the opening balances set. */
const figure = (caption: string): string | null =>
  screen.getByText(caption).nextElementSibling?.textContent ?? null;

describe('importing from EasyRetail', () => {
  beforeEach(() => {
    request.mockReset();
  });

  it('reads no file larger than the firm allows', async () => {
    answer(0);
    const user = userEvent.setup();
    renderPage(<ImportPage />);
    expect(screen.getByText('Up to 100 MB')).toBeTruthy();

    const text = vi.fn();
    const file = fileOf('easyretail-export.json', 120.4, 'application/json');
    await user.upload(
      await screen.findByLabelText('Choose export file'),
      Object.assign(file, { text }),
    );

    expect(
      await screen.findByText(
        'easyretail-export.json is 120.4 MB. The largest file allowed here is 100 MB.',
      ),
    ).toBeTruthy();
    expect(text).not.toHaveBeenCalled();
  });

  it('calls a profit a profit, without a minus', async () => {
    answer(-85964.35);
    await importShop();

    await screen.findByText('Import finished.');
    expect(figure('Profit to equity')).toBe('85,964.35');
    expect(screen.queryByText('Loss to equity')).toBeNull();
  });

  it('and a loss a loss', async () => {
    answer(1200);
    await importShop();

    await screen.findByText('Import finished.');
    expect(figure('Loss to equity')).toBe('1,200.00');
  });

  it('counts a note up over the batches, rather than saying it once for each', async () => {
    const left = [29, 34];
    answer(0, () => ({
      ...step,
      warnings: [
        `${left.shift()} stock quantities were zero or below, and were left out.`,
        'Unit Metre now takes 3 decimal places.',
      ],
    }));
    // One row more than goes in one request.
    const rows = Array.from({ length: 1001 }, (_, index) => ({
      ...shop.stock[0]!,
      batch: `B${index}`,
    }));
    await importShop({ ...shop, stock: rows });

    await screen.findByText('Import finished.');
    const stock = screen.getByText('Opening stock').closest('li')!;
    const notes = within(stock).getAllByRole('listitem', { hidden: true });
    expect(notes.map((note) => note.textContent)).toEqual([
      '63 stock quantities were zero or below, and were left out.',
      'Unit Metre now takes 3 decimal places.',
      'Unit Metre now takes 3 decimal places.',
    ]);
  });

  it('says why a step was refused, and finishes when run again', async () => {
    let refuse = true;
    answer(0, () => {
      if (refuse) {
        throw new ApiError(
          422,
          'FinancialYear.NotFoundForDate',
          'No financial year covers 2026-11-30.',
        );
      }
      return step;
    });
    const user = await importShop();

    await screen.findByText('Import failed. Fix and run again.');
    const stock = screen.getByText('Opening stock').closest('li')!;
    expect(within(stock).getByText('No financial year covers 2026-11-30.')).toBeTruthy();

    refuse = false;
    await user.click(screen.getByRole('button', { name: 'Run again' }));

    await screen.findByText('Import finished.');
    await waitFor(() =>
      expect(screen.queryByText('Import failed. Fix and run again.')).toBeNull(),
    );
  });
});
