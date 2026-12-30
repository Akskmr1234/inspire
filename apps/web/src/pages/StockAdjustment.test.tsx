import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import '@/i18n';
import { fileOf } from '@/test/files';
import { fixtureFor } from '@/test/fixtures';
import { renderPage } from '@/test/renderPage';

/*
  A count is shown for review before it posts: what each difference is, and what it is
  worth to those who may see costs. What was posted is found again in the history, where
  the document's number opens it as it does on every other list.
*/

const POSTED = {
  documentId: 'pv2',
  number: 'PV/2026/0002',
  date: '2026-12-23',
  type: 5,
  status: 2,
  warehouseName: 'Main warehouse',
  productId: 'p1',
  productCode: 'P-0001',
  productName: 'A4 copier paper',
  stockUnitCode: 'BOX',
  batchNumber: null,
  previousQuantity: 12,
  actualQuantity: 9,
  adjustedQuantity: -3,
  value: -7.5,
  reason: 'Year-end count',
};

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');

  return {
    ...actual,
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      const clean = path.split('?')[0] ?? path;
      if (clean === '/inventory/stock/documents' && options?.method === 'POST') {
        return { stockDocumentId: 'pv2', number: 'PV/2026/0002', status: 2 };
      }
      if (clean === '/inventory/stock/valuation') {
        return {
          currency: 'QAR',
          totalValue: 30,
          rows: [{ productId: 'p1', quantity: 12, averageCost: 2.5, value: 30 }],
        };
      }
      if (clean === '/inventory/stock/history') return [POSTED];
      if (clean === '/inventory/stock/documents/pv2') {
        return {
          id: 'pv2',
          number: 'PV/2026/0002',
          type: 5,
          date: '2026-12-23',
          warehouseId: 'w1',
          warehouseName: 'Main warehouse',
          destinationWarehouseId: null,
          destinationWarehouseName: null,
          referenceNumber: null,
          narration: 'Year-end count',
          status: 2,
          currency: 'QAR',
          cancellationReason: null,
          lines: [],
          movements: [],
        };
      }
      const fixture = fixtureFor(path);
      if (clean === '/inventory/products') {
        // Counted in all, rather than batch by batch.
        return (fixture as object[]).map((row) => ({ ...row, tracksBatches: false }));
      }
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

const { StockAdjustmentPage } = await import('@/pages/StockAdjustmentPage');
const { StockOperationsPage } = await import('@/pages/StockOperationsPage');
const { ApiError, request } = await import('@/lib/api');

beforeEach(() => {
  vi.mocked(request).mockClear();
});

afterEach(() => {
  window.history.replaceState(null, '');
});

/** Counts nine of the twelve there should be, and opens the review. */
async function countNine(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  const row = (await screen.findByText(/A4 copier paper/)).closest('tr') as HTMLElement;
  await user.type(within(row).getByLabelText('Counted'), '9');
  await user.click(screen.getByRole('button', { name: 'Review differences' }));
  return screen.findByRole('dialog', { name: 'Review' });
}

it('says what a difference is worth before it posts', async () => {
  const user = userEvent.setup();
  renderPage(<StockAdjustmentPage />, '/inventory/stock-adjustment');

  const review = await countNine(user);
  const cells = within(within(review).getAllByRole('row')[1]!)
    .getAllByRole('cell')
    .slice(1)
    .map((cell) => cell.textContent);
  expect(cells).toEqual(['12', '9', '-3 BOX', '-7.50']);

  await user.click(within(review).getByRole('button', { name: 'Confirm adjustment' }));
  await waitFor(() => {
    const sent = vi
      .mocked(request)
      .mock.calls.find(([, options]) => options?.method === 'POST');
    expect(JSON.parse(JSON.stringify(sent?.[1]?.body))).toMatchObject({
      lines: [{ productId: 'p1', quantity: 9 }],
    });
  });

  // It lands on the history, and the number opens the document.
  const number = await screen.findByRole('link', { name: 'PV/2026/0002' });
  expect(number.getAttribute('href')).toBe('/inventory/stock?open=pv2');
});

it('reads no count sheet larger than the firm allows', async () => {
  const user = userEvent.setup();
  renderPage(<StockAdjustmentPage />, '/inventory/stock-adjustment');
  await screen.findByText(/A4 copier paper/);

  const sheet = document.querySelector<HTMLInputElement>('input[type=file]')!;
  await user.upload(sheet, fileOf('count.csv', 22.5, 'text/csv'));

  expect((await screen.findByRole('alert')).textContent).toBe(
    'count.csv is 22.5 MB. The largest file allowed here is 20 MB.',
  );
});

it('is not judged against stock that could not be read', async () => {
  const user = userEvent.setup();
  const answers = vi.mocked(request).getMockImplementation()!;
  vi.mocked(request).mockImplementation((path, options) =>
    path.startsWith('/inventory/stock/valuation')
      ? Promise.reject(new ApiError(0, 'Http.Unreachable', 'You are offline.'))
      : answers(path, options),
  );

  try {
    renderPage(<StockAdjustmentPage />, '/inventory/stock-adjustment');
    expect((await screen.findByRole('alert')).textContent).toContain('You are offline.');

    // Whatever is counted meanwhile waits: taken as none in stock, it would all be gain.
    await user.click(await screen.findByRole('combobox', { name: 'Add a product' }));
    await user.click(await screen.findByRole('option', { name: /A4 copier paper/ }));
    await user.type(await screen.findByLabelText('Counted'), '9');
    const review = screen.getByRole('button', { name: 'Review differences' });
    expect(review.matches(':disabled')).toBe(true);

    vi.mocked(request).mockImplementation(answers);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(review.matches(':disabled')).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    // Nine against the twelve there should be, not against none.
    expect(screen.getByLabelText('Counted').closest('tr')?.textContent).toContain('-3');
  } finally {
    vi.mocked(request).mockImplementation(answers);
  }
});

it('comes back to the history from the document its number opened', async () => {
  // What the browser's own router keeps with an address reached from another in the app.
  window.history.replaceState({ idx: 1 }, '');
  const user = userEvent.setup();
  renderPage(
    <Routes>
      <Route path="/inventory/stock-adjustment" element={<StockAdjustmentPage />} />
      <Route path="/inventory/stock" element={<StockOperationsPage />} />
    </Routes>,
    '/inventory/stock-adjustment',
  );

  await user.click(await screen.findByRole('tab', { name: 'History' }));
  await user.click(await screen.findByRole('link', { name: 'PV/2026/0002' }));
  expect(await screen.findByText('Year-end count')).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Back' }));
  expect(await screen.findByRole('link', { name: 'PV/2026/0002' })).toBeTruthy();
  expect(screen.getByRole('tab', { selected: true }).textContent).toBe('History');
});

it('keeps the value from somebody who may not see costs', async () => {
  const user = userEvent.setup();
  renderPage(<StockAdjustmentPage />, '/inventory/stock-adjustment', [
    'inventory:stock-adjustment:create',
  ]);

  const review = await countNine(user);
  expect(within(review).queryByRole('columnheader', { name: 'Value' })).toBeNull();
  expect(within(review).queryByText('-7.50')).toBeNull();
});
