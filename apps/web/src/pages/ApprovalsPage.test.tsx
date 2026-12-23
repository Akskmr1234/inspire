import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { ApiError } from '@/lib/api';
import type { EditRequestSummary } from '@/lib/approvals';
import { fixtureFor } from '@/test/fixtures';
import { renderPage } from '@/test/renderPage';
import { setMatchingMedia } from '@/test/setup';

/*
  Changes to posted documents waiting for somebody to approve them. The window listed the
  lines as they would be and nothing else, so a changed customer, discount or payment was
  approved unseen, and a cancellation said nothing of what it would cancel.
*/

const asked = (over: Partial<EditRequestSummary>): EditRequestSummary => ({
  id: 'r1',
  kind: 1,
  documentId: 'inv1',
  documentNumber: 'SL/2026/0046',
  action: 1,
  reason: 'One more was taken',
  status: 1,
  requestedByName: 'sales1',
  requestedAtUtc: '2026-12-23T05:27:59Z',
  decidedByName: null,
  decidedAtUtc: null,
  decisionNote: null,
  canDecide: true,
  isOwn: false,
  ...over,
});

const SALE = {
  header: { salesInvoiceId: 'inv1', number: 'SL/2026/0046', status: 2, total: 3.15 },
  date: '2026-12-23',
  customerLedgerId: 'l4',
  warehouseId: 'w1',
  mode: 2,
  currency: 'QAR',
  referenceNumber: 'SL/2026/0046',
  narration: null,
  kind: 1,
  paymentMode: 1,
  amountReceived: 0,
  charges: [],
  lines: [
    {
      lineNumber: 1,
      productId: 'p1',
      quantity: 2,
      freeQuantity: 0,
      rate: 1.5,
      discount: 0,
      components: [{ percentage: 5 }],
      serialNumbers: [],
    },
  ],
};

const VOUCHER = {
  voucherId: 'v1',
  number: 'BP/2026/0002',
  type: 3,
  status: 2,
  date: '2026-12-14',
  currency: 'QAR',
  baseCurrency: 'QAR',
  exchangeRate: 1,
  referenceNumber: null,
  narration: null,
  paymentMode: null,
  lines: [
    {
      lineNumber: 1,
      ledgerId: 'l1',
      side: 1,
      debitAmount: 210.75,
      creditAmount: 0,
      narration: null,
    },
    {
      lineNumber: 2,
      ledgerId: 'l2',
      side: 2,
      debitAmount: 0,
      creditAmount: 210.75,
      narration: null,
    },
  ],
};

const QUANTITY_3 = {
  date: '2026-12-23',
  customerLedgerId: 'l4',
  warehouseId: 'w1',
  mode: 2,
  paymentMode: 1,
  lines: [{ productId: 'p1', quantity: 3, rate: 1.5, taxPercentage: 5 }],
};

const server = vi.hoisted(() => ({
  requests: [] as unknown[],
  payload: '{}',
  sent: vi.fn(),
  refuse: null as Error | null,
}));

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<typeof import('@/lib/api')>('@/lib/api')),
  request: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    if (options?.method === 'POST') {
      server.sent(path, options.body);
      if (server.refuse) throw server.refuse;
      return undefined;
    }

    const [, id] = /^\/platform\/edit-requests\/([^?]+)/.exec(path) ?? [];
    if (id) {
      const summary = (server.requests as EditRequestSummary[]).find((r) => r.id === id);
      return { summary, payload: server.payload };
    }
    if (path.startsWith('/platform/edit-requests')) return server.requests;
    if (path === '/sales/invoices/inv1') return SALE;
    if (path === '/accounting/vouchers/v1') return VOUCHER;
    return fixtureFor(path) ?? [];
  }),
}));

const { ApprovalsPage } = await import('./ApprovalsPage');

async function open(): Promise<HTMLElement> {
  setMatchingMedia();
  renderPage(<ApprovalsPage />);
  const list = await screen.findByRole('table');
  await userEvent.click(within(list).getAllByRole('button', { name: /2026/ })[0]!);
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByRole('button', { name: 'Open document' });
  return dialog;
}

const rowsOf = (table: HTMLElement): readonly string[] =>
  within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent)
        .join(' | '),
    );

beforeEach(() => {
  server.requests = [asked({})];
  server.payload = JSON.stringify(QUANTITY_3);
  server.sent.mockReset();
  server.refuse = null;
});

describe('a change waiting for approval', () => {
  it('says whose document it is, what would change, and how it would read', async () => {
    const dialog = await open();
    await within(dialog).findByText('What changes');

    expect(dialog.textContent).toContain('Noor Agencies');
    expect(dialog.textContent).toContain('3.15 QAR');
    const [changes, lines] = within(dialog).getAllByRole('table');
    expect(rowsOf(changes!)).toEqual([
      'P-0001 — A4 copier paper | 2 × 1.50 · Tax 5% | 3 × 1.50 · Tax 5%',
      'Total | 3.15 | 4.73',
    ]);
    expect(rowsOf(lines!)).toEqual(['P-0001 — A4 copier paper | 3 | 1.50 | 4.50']);
  });

  it('says what a cancellation would cancel', async () => {
    server.requests = [asked({ action: 2, reason: 'Sold to the wrong customer' })];
    const dialog = await open();

    await waitFor(() => expect(dialog.textContent).toContain('Noor Agencies'));
    expect(dialog.textContent).toContain('3.15 QAR');
    expect(within(dialog).queryByText('What changes')).toBeNull();
  });

  it('shows a voucher’s accounts, and opens the voucher over it', async () => {
    server.requests = [
      asked({ kind: 3, documentId: 'v1', documentNumber: 'BP/2026/0002' }),
    ];
    server.payload = JSON.stringify({
      date: '2026-12-14',
      lines: [
        { ledgerId: 'l1', side: 1, amount: 215.75 },
        { ledgerId: 'l2', side: 2, amount: 215.75 },
      ],
    });
    const dialog = await open();
    await within(dialog).findByText('What changes');
    expect(rowsOf(within(dialog).getAllByRole('table')[0]!)).toContain(
      'Total | 210.75 | 215.75',
    );

    await userEvent.click(within(dialog).getByRole('button', { name: 'Open document' }));
    await screen.findByRole('dialog', { name: /^BP\/2026\/0002/ });
  });

  it('is approved, with the note given', async () => {
    const dialog = await open();

    await userEvent.type(within(dialog).getByLabelText('Note'), 'Seen the slip');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));

    expect(server.sent).toHaveBeenCalledWith('/platform/edit-requests/r1/approve', {
      note: 'Seen the slip',
    });
    await screen.findByText('SL/2026/0046 approved.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is refused only with a reason', async () => {
    const dialog = await open();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Refuse' }));
    expect(within(dialog).getByRole('alert').textContent).toBe('Reason required.');
    expect(server.sent).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByLabelText('Note'), 'Goods have left');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Refuse' }));
    expect(server.sent).toHaveBeenCalledWith('/platform/edit-requests/r1/reject', {
      note: 'Goods have left',
    });
    await screen.findByText('SL/2026/0046 refused.');
  });

  it('stays open where it could not be made, saying why', async () => {
    server.refuse = new ApiError(409, 'Stock.Insufficient', 'Only 2 are in stock.');
    const dialog = await open();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(within(dialog).getByRole('alert').textContent).toBe('Only 2 are in stock.'),
    );
  });

  it('can be withdrawn by whoever asked, who may not decide it', async () => {
    server.requests = [asked({ canDecide: false, isOwn: true })];
    const dialog = await open();

    expect(within(dialog).queryByRole('button', { name: 'Approve' })).toBeNull();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Withdraw my request' }),
    );
    expect(server.sent.mock.calls[0]?.[0]).toBe('/platform/edit-requests/r1/withdraw');
    await screen.findByText('Withdrawn.');
  });

  it('once decided, says by whom, and compares nothing with the document since', async () => {
    server.requests = [
      asked({
        status: 3,
        canDecide: false,
        decidedByName: 'admin',
        decidedAtUtc: '2026-12-23T06:00:00Z',
        decisionNote: 'Goods have left',
      }),
    ];
    const dialog = await open();

    expect(dialog.textContent).toContain('Goods have left');
    expect(within(dialog).queryByText('What changes')).toBeNull();
    expect(rowsOf(within(dialog).getByRole('table'))).toHaveLength(1);
  });
});
