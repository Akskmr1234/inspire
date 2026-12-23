import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { request } from '@/lib/api';
import { renderPage } from '@/test/renderPage';
import { SalesReportPage } from '@/pages/TransactionReportPage';

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  request: vi.fn(),
}));

const row = {
  key: '2026-12',
  code: null,
  name: '2026-12',
  bills: 2,
  quantity: 3,
  amount: 100,
  tax: 5,
  others: 0,
  total: 105,
};

beforeEach(() => {
  vi.mocked(request).mockImplementation((path: string) =>
    Promise.resolve(
      path.includes('/reports/')
        ? {
            from: '2026-12-01',
            to: '2026-12-23',
            currency: 'QAR',
            groupBy: 'Month',
            rows: [row],
            totals: row,
          }
        : [],
    ),
  );
});

afterEach(() => vi.mocked(request).mockReset());

const goesToThePrinter = (): void =>
  act(() => {
    window.dispatchEvent(new Event('beforeprint'));
  });
const scope = (): string => document.querySelector('.print-scope')?.textContent ?? '';

it('says on paper what it is narrowed to, though the filters are put away', async () => {
  renderPage(<SalesReportPage />);

  // The report's own, and not the one that unfolds the whole bar on a phone.
  const toggle = (await screen.findAllByRole('button', { name: 'Filters' })).at(-1)!;
  fireEvent.click(toggle);
  fireEvent.change(await screen.findByLabelText('Mode'), {
    target: { value: 'NonTax' },
  });
  fireEvent.click(toggle);

  // Out of sight, and still what the figures are of.
  expect(screen.getByLabelText('Mode').closest('[hidden]')).toBeTruthy();
  goesToThePrinter();
  expect(scope()).toContain('Mode: NT');

  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.queryByLabelText('Mode')).toBeNull();
});
