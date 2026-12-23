import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';

/*
  Most vouchers in the books were written by something else: the journal behind a sale,
  the receipt taken with it, the cost of the goods. The lists offered to edit and cancel
  all of them, and the server refused every one but the receipt - after the form had been
  filled in. What these pin is that a voucher says where it came from, opens it, and offers
  only what will be accepted.
*/

const JOURNAL = 'aaaaaaaa-0000-0000-0000-000000000001';
const RECEIPT = 'aaaaaaaa-0000-0000-0000-000000000002';
const BY_HAND = 'aaaaaaaa-0000-0000-0000-000000000003';
const SALE = 'bbbbbbbb-0000-0000-0000-000000000001';
const CUSTOMER = 'cccccccc-0000-0000-0000-000000000001';
const CASH = 'cccccccc-0000-0000-0000-000000000002';

const sale = { type: 'Sales', id: SALE, number: 'SL/2026/0006', isStockDocument: false };

const row = (
  voucherId: string,
  over: Record<string, unknown>,
): Record<string, unknown> => ({
  voucherId,
  date: '2026-12-01',
  type: 5,
  status: 2,
  referenceNumber: null,
  narration: null,
  currency: 'QAR',
  exchangeRate: 1,
  documentAmount: 105,
  baseAmount: 105,
  debitLedgers: 'Fatima Stores',
  creditLedgers: 'Sales Account',
  origin: null,
  ...over,
});

const rows = [
  row(JOURNAL, {
    voucherNumber: 'JV/2026/0037',
    narration: 'Sales invoice SL/2026/0006',
    origin: { ...sale, ownsEntry: true },
  }),
  row(BY_HAND, { voucherNumber: 'JV/2026/0020' }),
];

const list = {
  from: '2026-12-01',
  to: '2026-12-31',
  currency: 'QAR',
  vouchers: rows,
  voucherCount: rows.length,
  totalBaseAmount: 210,
  countByStatus: { 2: 2 },
  currencies: ['QAR'],
};

const ledger = (
  ledgerId: string,
  code: string,
  name: string,
  kind: number,
  isBillWise: boolean,
) => ({
  ledgerId,
  code,
  name,
  nameArabic: null,
  kind,
  groupCode: '1200',
  groupName: 'Sundry Debtors',
  isBillWise,
  isActive: true,
});

/** Whether the customer's receipts are set against bills. */
let billWise = false;

/** How the receipt says it was paid; null on one saved without saying. */
let paidBy: string | null = 'Cash';

const detail = (
  voucherId: string,
  over: Record<string, unknown>,
): Record<string, unknown> => ({
  voucherId,
  number: 'CR/2026/0009',
  type: 1,
  status: 2,
  date: '2026-12-01',
  currency: 'QAR',
  baseCurrency: 'QAR',
  exchangeRate: 1,
  referenceNumber: 'SL/2026/0006',
  narration: 'Received with sales invoice SL/2026/0006',
  paymentMode: 'Cash',
  lines: [
    {
      lineNumber: 1,
      ledgerId: CASH,
      side: 1,
      debitAmount: 105,
      creditAmount: 0,
      narration: null,
    },
    {
      lineNumber: 2,
      ledgerId: CUSTOMER,
      side: 2,
      debitAmount: 0,
      creditAmount: 105,
      narration: null,
    },
  ],
  settlements: [
    {
      billId: 'dddddddd-0000-0000-0000-000000000001',
      ledgerId: CUSTOMER,
      billNumber: 'SL/2026/0006',
      billDate: '2026-12-01',
      dueDate: '2026-12-31',
      billAmount: 105,
      outstanding: 0,
      amount: 105,
    },
  ],
  cheques: [],
  origin: { ...sale, ownsEntry: false },
  ...over,
});

const sent: { readonly path: string; readonly body: Record<string, unknown> }[] = [];

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');

  return {
    ...actual,
    request: vi.fn((path: string, options?: { method?: string; body?: unknown }) => {
      if (options?.method === 'PUT') {
        sent.push({ path, body: options.body as Record<string, unknown> });
        return Promise.resolve({ voucherId: RECEIPT, number: 'CR/2026/0009', status: 2 });
      }
      if (path.startsWith('/accounting/vouchers/open-bills')) return Promise.resolve([]);
      if (path === `/accounting/vouchers/${RECEIPT}`)
        return Promise.resolve(detail(RECEIPT, { paymentMode: paidBy }));
      if (path === `/accounting/vouchers/${JOURNAL}`) {
        return Promise.resolve(
          detail(JOURNAL, {
            number: 'JV/2026/0037',
            type: 5,
            settlements: [],
            origin: { ...sale, ownsEntry: true },
          }),
        );
      }
      if (/^\/accounting\/(vouchers\?|reports\/voucher-report)/.test(path)) {
        return Promise.resolve(list);
      }
      if (path.startsWith('/accounting/ledgers')) {
        return Promise.resolve([
          ledger(CASH, 'CASH', 'Cash in Hand', 2, false),
          ledger(CUSTOMER, 'C101', 'Fatima Stores', 4, billWise),
        ]);
      }

      const fixture = fixtureFor(path);

      return fixture === undefined
        ? Promise.reject(new actual.ApiError(404, 'Test.NoFixture', path))
        : Promise.resolve(fixture);
    }),
  };
});

const { JournalListPage } = await import('@/pages/VoucherListPage');
const { VoucherReportPage } = await import('@/pages/VoucherReportPage');
const { ReceiptEntryPage, VoucherEntryPage } = await import('@/pages/VoucherEntryPage');

const rowOf = (number: string): HTMLElement => {
  const found = screen.getAllByText(number)[0]?.closest('tr');
  if (!found) throw new Error(`no row for ${number}`);
  return found;
};

beforeEach(() => {
  sent.length = 0;
  billWise = false;
  paidBy = 'Cash';
  setMatchingMedia();
});

describe.each([
  ['the journals list', <JournalListPage key="list" />, '/accounting/journals', 'Cancel'],
  [
    'the voucher report',
    <VoucherReportPage key="report" />,
    '/accounting/voucher-report',
    'Cancel',
  ],
])('%s', (_name, page, at, cancel) => {
  it('leads from a sale’s journal to the sale, and leaves changing it to the sale', async () => {
    renderPage(page, at);
    await screen.findAllByText('JV/2026/0037');

    const written = within(rowOf('JV/2026/0037'));
    expect(written.getByRole('link', { name: 'SL/2026/0006' }).getAttribute('href')).toBe(
      `/sales/invoices?open=${SALE}`,
    );
    expect(written.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(written.queryByRole('button', { name: cancel })).toBeNull();
    expect(written.getByRole('button', { name: 'Print' })).toBeTruthy();

    const entered = within(rowOf('JV/2026/0020'));
    expect(entered.getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(entered.getByRole('button', { name: cancel })).toBeTruthy();
  });

  it('opens a sale’s journal to be read, saying where to change it', async () => {
    const user = userEvent.setup();
    renderPage(page, at);
    await screen.findAllByText('JV/2026/0037');

    await user.click(
      within(rowOf('JV/2026/0037')).getByRole('button', { name: 'JV/2026/0037' }),
    );

    const dialog = await screen.findByRole('dialog');
    await waitFor(() =>
      expect(dialog.textContent).toContain('This entry was written by SL/2026/0006'),
    );
    expect(within(dialog).queryByRole('button', { name: /save/i })).toBeNull();
  });
});

describe('a party’s pending bills on a phone', () => {
  it('keeps what a bill is owed, and what goes to it, in view', async () => {
    setMatchingMedia('(max-width: 639px)', '(max-width: 767px)', '(max-width: 1023px)');
    billWise = true;
    renderPage(
      <Routes>
        <Route path="/accounting/receipts/:voucherId" element={<ReceiptEntryPage />} />
      </Routes>,
      `/accounting/receipts/${RECEIPT}`,
    );

    const share = await screen.findByLabelText('Allocate');
    expect((share as HTMLInputElement).value).toBe('105');
    // Listed as blocks: a table's last columns were off the side of the screen.
    expect(share.closest('table')).toBeNull();
    expect(share.closest('li')?.textContent).toContain('105.00');
    expect(screen.getByText(/^1 bill · 105\.00 due$/)).toBeTruthy();
  });
});

describe('a voucher opened by its address', () => {
  it('shows a sale’s journal to be read rather than as a form that would be refused', async () => {
    renderPage(
      <Routes>
        <Route path="/accounting/journals/:voucherId" element={<VoucherEntryPage />} />
      </Routes>,
      `/accounting/journals/${JOURNAL}`,
    );

    const dialog = await screen.findByRole('dialog');
    await waitFor(() =>
      expect(dialog.textContent).toContain('This entry was written by'),
    );
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it.each([
    [false, undefined],
    [true, [{ kind: 2, amount: 105, billId: 'dddddddd-0000-0000-0000-000000000001' }]],
  ])(
    'corrects the receipt taken with a sale, naming its bill only where bills are offered (%s)',
    async (isBillWise, references) => {
      billWise = isBillWise;
      const user = userEvent.setup();
      renderPage(
        <Routes>
          <Route path="/accounting/receipts/:voucherId" element={<ReceiptEntryPage />} />
          <Route path="/accounting/receipts" element={<p>the receipts list</p>} />
        </Routes>,
        `/accounting/receipts/${RECEIPT}`,
      );

      await user.click(await screen.findByRole('button', { name: 'Save changes' }));
      await user.click(await screen.findByRole('button', { name: 'Yes' }));
      await screen.findByText('the receipts list');

      const lines = sent[0]?.body['lines'] as { readonly billReferences?: unknown }[];
      expect(lines.map((line) => line.billReferences)).toContainEqual(references);
      expect(lines.some((line) => Array.isArray(line.billReferences))).toBe(isBillWise);
    },
  );

  it.each([
    ['Cheque', 'Cheque'],
    [null, ''],
  ])('leaves how it was paid as saved (%s)', async (mode, box) => {
    paidBy = mode;
    const user = userEvent.setup();
    renderPage(
      <Routes>
        <Route path="/accounting/receipts/:voucherId" element={<ReceiptEntryPage />} />
        <Route path="/accounting/receipts" element={<p>the receipts list</p>} />
      </Routes>,
      `/accounting/receipts/${RECEIPT}`,
    );

    const shown = await screen.findByRole<HTMLInputElement>('combobox', {
      name: 'Payment mode',
    });
    expect(shown.value).toBe(box);
    if (mode !== null) return;

    // It used to be saved as paid in cash, whichever account it went through.
    expect(shown.placeholder).toBe('Not stated');
    await user.click(await screen.findByRole('button', { name: 'Save changes' }));
    await user.click(await screen.findByRole('button', { name: 'Yes' }));
    await screen.findByText('the receipts list');
    expect(sent[0]?.body['paymentMode']).toBeNull();
  });
});
