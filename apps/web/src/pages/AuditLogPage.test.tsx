import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '@/i18n';
import { ApiError } from '@/lib/api';
import type { AuditLogEntry } from '@/lib/auditLog';
import { AuditLogPage } from '@/pages/AuditLogPage';
import { renderPage } from '@/test/renderPage';
import { setMatchingMedia } from '@/test/setup';

/*
  The audit log on screen. An entry listed the database's own columns and identifiers, and
  the list only counted them, so finding who had moved a bill to another customer meant
  opening every entry and knowing the customers by their GUIDs.
*/

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  request,
}));

vi.mock('@/lib/grid', () => ({
  fetchGridLayout: vi.fn(async () => null),
  saveGridLayout: vi.fn(async () => undefined),
  resetGridLayout: vi.fn(async () => undefined),
}));

const FATIMA = '01a2a134-0000-7000-8000-00000000c100';
const NOOR = '01a2a134-0000-7000-8000-00000000c101';

const entry = (over: Partial<AuditLogEntry>): AuditLogEntry => ({
  id: 'moved',
  occurredAtUtc: '2026-12-23T09:52:47Z',
  userId: 'u1',
  userName: 'sales1',
  module: 'Sales invoice',
  entityType: 'SalesInvoice',
  recordId: '01a2a134-0000-7000-8000-000000000001',
  recordLabel: 'SL/2026/0046',
  action: 'Update',
  oldValues: JSON.stringify({ CustomerLedgerId: FATIMA, Narration: null }),
  newValues: JSON.stringify({ CustomerLedgerId: NOOR, Narration: 'As asked' }),
  batchId: 'b1',
  ...over,
});

const MADE = entry({
  id: 'made',
  entityType: 'AdditionalLedger',
  module: 'Additional ledger',
  recordLabel: null,
  action: 'Create',
  oldValues: null,
  newValues: JSON.stringify({ Document: 'SalesOrder', IsActive: true }),
});

const answers = (names: unknown): void => {
  request.mockImplementation((path: string) => {
    if (path.includes('/names')) {
      return names instanceof Error ? Promise.reject(names) : Promise.resolve(names);
    }
    if (path.includes('/filters')) {
      return Promise.resolve({ modules: [], users: [], isSeparateDatabase: true });
    }

    return Promise.resolve({
      items: [entry({}), MADE],
      page: 1,
      pageSize: 50,
      totalCount: 2,
    });
  });
};

const open = async (n: number): Promise<HTMLElement> => {
  const links = await waitFor(() => {
    const found = document.querySelectorAll<HTMLElement>('main .cell-link, .cell-link');
    expect(found.length).toBe(2);
    return found;
  });
  await userEvent.click(links[n] as HTMLElement);

  return screen.findByRole('dialog');
};

describe('the audit log', () => {
  beforeEach(() => {
    request.mockReset();
    setMatchingMedia();
  });

  afterEach(async () => {
    cleanup();
    await i18n.changeLanguage('en');
  });

  it('lists what was changed, and no identifier for a record without a name', async () => {
    answers({});
    renderPage(<AuditLogPage />);

    expect(await screen.findByText('Customer, Narration')).toBeTruthy();
    expect(document.body.textContent).not.toContain('01a2a134');
  });

  it('names whom a bill was moved from and to', async () => {
    answers({ [FATIMA]: 'C100 — Fatima Stores', [NOOR]: 'C101 — Al Noor' });
    renderPage(<AuditLogPage />);
    const window = await open(0);

    const row = (await within(window).findByText('C101 — Al Noor')).closest('tr');
    expect(row?.textContent).toBe('CustomerC100 — Fatima StoresC101 — Al Noor');
    expect(within(window).queryByText(/CustomerLedgerId/)).toBeNull();
    expect(request).toHaveBeenCalledWith('/platform/audit-log/moved/names');
  });

  it('shows the record as it was written once that is asked for', async () => {
    answers({ [FATIMA]: 'C100 — Fatima Stores', [NOOR]: 'C101 — Al Noor' });
    renderPage(<AuditLogPage />);
    const window = await open(0);

    await userEvent.click(within(window).getByLabelText('Show everything recorded'));

    const row = within(window).getByText('CustomerLedgerId').closest('tr');
    expect(row?.textContent).toBe(`CustomerLedgerId${FATIMA}${NOOR}`);
    expect(window.textContent).toContain('01a2a134-0000-7000-8000-000000000001');
  });

  it('does not ask for names where nothing needs one', async () => {
    answers({});
    renderPage(<AuditLogPage />);
    const window = await open(1);

    expect(within(window).getByText('Sales order')).toBeTruthy();
    expect(within(window).getByRole('heading').textContent).toBe('Additional ledger');
    expect(request.mock.calls.some(([path]) => String(path).includes('/names'))).toBe(
      false,
    );
  });

  it('says why the names are missing, and still what changed', async () => {
    answers(new ApiError(503, 'Audit.Unavailable', 'The audit log cannot be read.'));
    renderPage(<AuditLogPage />);
    const window = await open(0);

    expect((await within(window).findByRole('alert')).textContent).toContain(
      'The audit log cannot be read.',
    );
    expect(within(window).getByText('As asked')).toBeTruthy();
    expect(within(window).getByText(FATIMA)).toBeTruthy();
  });

  it('is in Arabic for whoever reads it in Arabic', async () => {
    await i18n.changeLanguage('ar');
    answers({ [FATIMA]: 'C100 — Fatima Stores', [NOOR]: 'C101 — Al Noor' });
    renderPage(<AuditLogPage />);
    const window = await open(0);

    const row = (await within(window).findByText('C101 — Al Noor')).closest('tr');
    expect(row?.textContent).toBe('العميلC100 — Fatima StoresC101 — Al Noor');
  });
});
