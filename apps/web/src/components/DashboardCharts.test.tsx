import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '@/test/renderPage';
import type { DashboardCharts as Charts } from '@/lib/dashboardCharts';

/*
  The charts under the dashboard, against answers shaped like the server's.

  What matters is what is drawn and what is left out: a chart the reader may not open
  the report for must not appear at all - a flat line would say nothing was sold - and
  every chart must hand its figures over as a table for anyone who cannot read them
  off a picture.
*/

let answer: Charts;

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');

  return { ...actual, request: vi.fn(async () => answer) };
});

const { DashboardCharts } = await import('@/components/DashboardCharts');
const { request } = await import('@/lib/api');
const { rangeOf } = await import('@/lib/dashboardCharts');
const { localDay } = await import('@/lib/dates');

/** The paths the charts were asked for, in order. */
const asked = (): string[] =>
  vi.mocked(request).mock.calls.map((call) => String(call[0]));

const staff = [
  { name: 'Asha', sales: 5_000, profit: 1_000, bills: 20 },
  { name: 'Bilal', sales: 3_000, profit: 450, bills: 12 },
  { name: 'Chen', sales: 1_000, profit: -50, bills: 4 },
];

function days(sales: (index: number) => number): Charts['dailySales'] {
  return Array.from({ length: 30 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 9, 5 + index)).toISOString().slice(0, 10);
    return { date, sales: sales(index), bills: sales(index) > 0 ? 3 : 0 };
  });
}

const months = [
  '2025-12',
  '2026-01',
  '2026-02',
  '2026-03',
  '2026-04',
  '2026-05',
  '2026-06',
  '2026-07',
  '2026-08',
  '2026-09',
  '2026-10',
  '2026-11',
];

function everything(): Charts {
  return {
    asAt: '2026-11-03',
    currency: 'QAR',
    dailySales: days((index) => 1000 + index * 10),
    months: months.map((month, index) => ({
      month,
      sales: 20_000 + index * 1_000,
      purchases: 15_000 + index * 500,
      profit: index === 2 ? -1_500 : 3_000 + index * 100,
    })),
    paymentModes: [
      { mode: 2, amount: 600, bills: 6 },
      { mode: 4, amount: 300, bills: 2 },
      { mode: 1, amount: 100, bills: 1 },
    ],
    topProducts: [
      { label: 'Memory card 64 GB', detail: '05813', amount: 450, quantity: 3 },
    ],
    topCategories: [{ label: 'Memory cards', detail: null, amount: 450, quantity: 3 }],
    receivables: [
      { fromDays: 0, toDays: 0, amount: 500 },
      { fromDays: 1, toDays: 30, amount: 300 },
      { fromDays: 31, toDays: 60, amount: 0 },
      { fromDays: 61, toDays: 90, amount: 0 },
      { fromDays: 91, toDays: null, amount: 200 },
    ],
  };
}

beforeEach(() => {
  answer = everything();
  vi.mocked(request).mockClear();
});

describe('DashboardCharts', () => {
  it('draws every chart the reader may read', async () => {
    renderPage(<DashboardCharts />);

    for (const title of [
      'Sales by day',
      'How customers paid',
      'Sales and purchases',
      'Profit',
      'Top products',
      'Top categories',
      'What customers owe',
    ]) {
      expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    }
  });

  it('takes what customers have on account off what they owe', async () => {
    answer = { ...everything(), receivablesOnAccount: -250 };
    renderPage(<DashboardCharts />);

    const card = (
      await screen.findByRole('heading', { name: 'What customers owe' })
    ).closest('figure') as HTMLElement;
    expect(card.textContent).toContain('750.00');
    const row = within(card).getByText('On account').closest('li') as HTMLElement;
    expect(row.textContent).toContain('-250.00');
    expect(row.querySelector('[style*="width"]')).toBeNull();
  });

  it('leaves out a chart the reader may not read rather than drawing it flat', async () => {
    answer = { ...everything(), months: null, receivables: null };
    renderPage(<DashboardCharts />);

    expect(await screen.findByRole('heading', { name: 'Sales by day' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Profit' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Sales and purchases' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'What customers owe' })).toBeNull();
  });

  it('draws nothing at all for a reader who may read none of them', async () => {
    answer = {
      asAt: '2026-11-03',
      currency: 'QAR',
      dailySales: null,
      months: null,
      paymentModes: null,
      topProducts: null,
      topCategories: null,
      receivables: null,
    };
    const { container } = renderPage(<DashboardCharts />);

    // Not even the period picker: there is nothing for it to change.
    await waitFor(() => expect(container.querySelector('section')).toBeNull());
    expect(container.querySelector('figure')).toBeNull();
  });

  it('says there were no sales rather than drawing a line along zero', async () => {
    answer = { ...everything(), dailySales: days(() => 0) };
    renderPage(<DashboardCharts />);

    expect(await screen.findByText('No sales in this period.')).toBeTruthy();
  });

  it('names a column of only purchases for what it is', async () => {
    answer = {
      ...everything(),
      months: months.map((month) => ({
        month,
        sales: null,
        purchases: 1_000,
        profit: null,
      })),
    };
    renderPage(<DashboardCharts />);

    expect(await screen.findByRole('heading', { name: 'Purchases' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Profit' })).toBeNull();
  });

  it('writes each payment mode with its share of the month', async () => {
    renderPage(<DashboardCharts />);

    const card = (
      await screen.findByRole('heading', { name: 'How customers paid' })
    ).closest('figure');
    const scope = within(card as HTMLElement);

    expect(scope.getByText('Cash')).toBeTruthy();
    expect(scope.getByText('Card')).toBeTruthy();
    expect(scope.getByText('Credit')).toBeTruthy();
    expect(
      scope.getByText((60 / 100).toLocaleString(undefined, { style: 'percent' })),
    ).toBeTruthy();
  });

  it('hands every chart over as a table', async () => {
    const user = userEvent.setup();
    renderPage(<DashboardCharts />);

    const card = (await screen.findByRole('heading', { name: 'Sales by day' })).closest(
      'figure',
    );
    const scope = within(card as HTMLElement);

    await user.click(scope.getByRole('button', { name: 'Table' }));

    const table = scope.getByRole('table');
    // A header and one row a day, the quiet days included.
    expect(within(table).getAllByRole('row')).toHaveLength(31);
    expect(
      scope.getByRole('button', { name: 'Chart' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('ages what customers owe into the age-wise report columns, in order', async () => {
    const user = userEvent.setup();
    renderPage(<DashboardCharts />);

    const card = (
      await screen.findByRole('heading', { name: 'What customers owe' })
    ).closest('figure');
    const scope = within(card as HTMLElement);

    await user.click(scope.getByRole('button', { name: 'Table' }));

    const names = within(scope.getByRole('table'))
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent);

    expect(names).toEqual([
      'Not yet due',
      '1–30 days',
      '31–60 days',
      '61–90 days',
      'Over 90 days',
    ]);
  });

  it('covers today until another period is chosen, and follows each choice', async () => {
    const user = userEvent.setup();
    renderPage(<DashboardCharts />);

    const today = localDay(new Date());
    await waitFor(() =>
      expect(asked()).toContain(`/dashboards/charts?from=${today}&to=${today}`),
    );
    expect(
      screen.getByRole('button', { name: 'Today' }).getAttribute('aria-pressed'),
    ).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Last month' }));

    const last = rangeOf('lastMonth', new Date());
    await waitFor(() =>
      expect(asked()).toContain(`/dashboards/charts?from=${last.from}&to=${last.to}`),
    );
    expect(last.from.endsWith('-01')).toBe(true);
    expect(
      screen.getByRole('button', { name: 'Last month' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('asks for no custom period that runs backwards, and says why', async () => {
    const user = userEvent.setup();
    renderPage(<DashboardCharts />);

    await screen.findByRole('heading', { name: 'Sales by day' });
    await user.click(screen.getByRole('button', { name: 'Custom' }));

    // A date picker hands over a whole date at once, not a keystroke at a time.
    const pick = (label: string, value: string): void => {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    };
    pick('To', '2026-01-10');
    pick('From', '2026-02-10');

    expect((await screen.findByRole('alert')).textContent).toMatch(
      /on or before the last/,
    );
    expect(asked().some((path) => path.includes('from=2026-02-10'))).toBe(false);

    pick('From', '2026-01-01');

    await waitFor(() =>
      expect(asked()).toContain('/dashboards/charts?from=2026-01-01&to=2026-01-10'),
    );
  });

  it('draws every employee as a share of the sales and of the profit, and ranks them', async () => {
    answer = { ...everything(), employees: staff };
    renderPage(<DashboardCharts />);

    for (const title of [
      'Sales by employee',
      'Profit by employee',
      'Employee performance',
    ]) {
      expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    }

    const sales = within(
      screen
        .getByRole('heading', { name: 'Sales by employee' })
        .closest('figure') as HTMLElement,
    );
    expect(sales.getByRole('img', { name: 'Sales by employee' })).toBeTruthy();
    // Each share written out, not left to the size of an arc: 5,000 of 9,000.
    expect(sales.getByText('55.6%')).toBeTruthy();
    expect(sales.getByText('Asha')).toBeTruthy();

    // A loss is listed with the rest, but is no slice of the profit.
    const profitCard = screen
      .getByRole('heading', { name: 'Profit by employee' })
      .closest('figure') as HTMLElement;
    const profit = within(profitCard);
    expect(profit.getByText('Chen')).toBeTruthy();
    expect(profit.getAllByText('—')).toHaveLength(1);
    expect(profitCard.querySelectorAll('svg path')).toHaveLength(2);
  });

  it('folds everyone after the sixth into others, but ranks them all', async () => {
    answer = {
      ...everything(),
      employees: Array.from({ length: 9 }, (_, index) => ({
        name: `Person ${index + 1}`,
        sales: 900 - index * 100,
        profit: null,
        bills: 1,
      })),
    };
    renderPage(<DashboardCharts />);

    const sales = within(
      (await screen.findByRole('heading', { name: 'Sales by employee' })).closest(
        'figure',
      ) as HTMLElement,
    );
    expect(sales.getByText('3 others')).toBeTruthy();
    expect(sales.queryByText('Person 7')).toBeNull();

    const ranking = within(
      screen
        .getByRole('heading', { name: 'Employee performance' })
        .closest('figure') as HTMLElement,
    );
    expect(ranking.getByText('Person 9')).toBeTruthy();

    // Nobody here may read the accounts: no profit to share out.
    expect(screen.queryByRole('heading', { name: 'Profit by employee' })).toBeNull();
  });

  it('leaves the employees out for a salesman, who sees only his own bills', async () => {
    answer = { ...everything(), employees: null };
    renderPage(<DashboardCharts />);

    await screen.findByRole('heading', { name: 'Sales by day' });
    expect(screen.queryByRole('heading', { name: 'Sales by employee' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Employee performance' })).toBeNull();
  });
});
