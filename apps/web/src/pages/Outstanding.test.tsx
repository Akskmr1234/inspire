import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { request } from '@/lib/api';
import { renderPage } from '@/test/renderPage';
import { OutstandingPage } from '@/pages/OutstandingPage';

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  request: vi.fn(),
}));

const bill = {
  billId: 'b1',
  billNumber: 'SL/2026/0007',
  billDate: '2026-11-01',
  dueDate: '2026-12-01',
  originalAmount: 1000,
  settledAmount: 0,
  outstandingAmount: 1000,
  daysOverdue: 22,
  currency: 'QAR',
};

const zenith = {
  ledgerId: 'l1',
  ledgerCode: 'C100',
  ledgerName: 'Zenith Stores',
  totalOutstanding: 600,
  totalOverdue: 1000,
  bills: [bill],
  onAccount: -400,
};

const mansoor = {
  ledgerId: 'l2',
  ledgerCode: 'C101',
  ledgerName: 'Al Mansoor',
  totalOutstanding: 750,
  totalOverdue: 0,
  bills: [],
  onAccount: 750,
};

const debtors = {
  asAt: '2026-12-23',
  currency: 'QAR',
  parties: [zenith, mansoor],
  totalOutstanding: 1350,
  totalOverdue: 1000,
  totalOnAccount: 350,
  currencies: ['QAR'],
};

const aging = {
  asAt: '2026-12-23',
  currency: 'QAR',
  bucketLabels: ['1-30 days', '31-60 days', '61-90 days', 'Over 90 days'],
  rows: [
    {
      ledgerId: 'l1',
      ledgerCode: 'C100',
      ledgerName: 'Zenith Stores',
      notDue: 0,
      buckets: [1000, 0, 0, 0],
      onAccount: -400,
      total: 600,
    },
  ],
  totalNotDue: 0,
  bucketTotals: [1000, 0, 0, 0],
  totalOnAccount: -400,
  total: 600,
  currencies: ['QAR'],
};

let answers: Record<string, unknown>;

beforeEach(() => {
  answers = { '/debtors?': debtors, '/debtors-aging?': aging };
  vi.mocked(request).mockImplementation((path: string) => {
    const found = Object.entries(answers).find(([part]) => path.includes(part));
    return Promise.resolve(found?.[1] ?? []);
  });
});

afterEach(() => vi.mocked(request).mockReset());

describe('what customers owe', () => {
  it('shows what stands on account beside the bills, so each comes to their balance', async () => {
    renderPage(<OutstandingPage side="debtors" />);

    const party = await screen.findByRole('button', { name: /Zenith Stores/ });
    expect(party.textContent).toContain('C100 · 1 bill · On account -400.00');
    expect(party.textContent).toContain('600.00');

    // Only a balance, so no "0 bills" and not the same figure twice.
    const other = screen.getByRole('button', { name: /Al Mansoor/ });
    expect(other.textContent).toContain('C101 · On account');
    expect(other.textContent).not.toContain('bill');
    expect(other.textContent?.match(/750\.00/g)).toHaveLength(1);

    fireEvent.click(party);
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('SL/2026/0007');
    expect(rows[1]?.textContent).toContain('On account');
    expect(rows[1]?.textContent).toContain('-400.00');
  });

  it('opens and closes everybody at once, so the whole list can be printed', async () => {
    const other = { ...bill, billId: 'b2', billNumber: 'SL/2026/0009' };
    answers['/debtors?'] = {
      ...debtors,
      parties: [zenith, { ...mansoor, bills: [other] }],
    };
    renderPage(<OutstandingPage side="debtors" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Expand All' }));
    expect(screen.getByText('SL/2026/0007')).toBeTruthy();
    expect(screen.getByText('SL/2026/0009')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Collapse All' }));
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says nothing about it where every balance is in bills', async () => {
    const settled = { ...zenith, totalOutstanding: 1000, onAccount: 0 };
    answers['/debtors?'] = {
      ...debtors,
      parties: [settled],
      totalOutstanding: 1000,
      totalOnAccount: 0,
    };
    renderPage(<OutstandingPage side="debtors" />);

    fireEvent.click(await screen.findByRole('button', { name: /Zenith Stores/ }));
    expect(screen.queryByText(/On account/)).toBeNull();
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2);
  });

  it('gives it a column of its own when read by age', async () => {
    renderPage(<OutstandingPage side="debtors" initialView="aging" />);

    const table = await screen.findByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((heading) => heading.textContent),
    ).toEqual([
      'Party',
      'Not yet due',
      '1–30 days',
      '31–60 days',
      '61–90 days',
      'Over 90 days',
      'On account',
      'Total',
    ]);
    const cells = within(table).getAllByRole('row')[1]?.querySelectorAll('td');
    expect([...(cells ?? [])].slice(-2).map((cell) => cell.textContent)).toEqual([
      '-400.00',
      '600.00',
    ]);
  });

  it('does not call the accounts settled when no bill is overdue', async () => {
    answers['/debtors?'] = {
      ...debtors,
      parties: [],
      totalOutstanding: 0,
      totalOverdue: 0,
      totalOnAccount: 0,
    };
    renderPage(<OutstandingPage side="debtors" />);

    expect(await screen.findByText('Nothing owed.')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Overdue only' }));
    expect(await screen.findByText('No bill is past its due date.')).toBeTruthy();
    expect(screen.queryByText('Nothing owed.')).toBeNull();
  });
});
