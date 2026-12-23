import { beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fixtureFor } from '@/test/fixtures';
import { renderPage } from '@/test/renderPage';
import { useSettings } from '@/stores/settings';

/*
  A list that could not be read said that there were none: "No employees", to somebody
  who has forty of them and no connection.
*/

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, request: vi.fn() };
});

const { AgentsPage } = await import('@/pages/AgentsPage');
const { EmployeesPage } = await import('@/pages/EmployeesPage');
const { LedgerListPage } = await import('@/pages/LedgerListPage');
const { ServiceSalesPage } = await import('@/pages/ServiceSalesPage');
const { PaymentListPage, ReceiptListPage, JournalListPage } =
  await import('@/pages/VoucherListPage');
const { SettingsPage } = await import('@/pages/SettingsPage');
const { ApiError, request } = await import('@/lib/api');

const words = 'Could not reach the server. Check your connection and try again.';
let away = true;

beforeEach(() => {
  away = true;
  vi.mocked(request).mockImplementation(async (path) => {
    if (away) throw new ApiError(0, 'Http.Unreachable', words);
    if (path.includes('/vouchers') || path.includes('voucher-report')) {
      return { vouchers: [], totalDebit: 0, totalCredit: 0 };
    }
    return fixtureFor(path) ?? [];
  });
});

it.each([
  ['agents', <AgentsPage />, /No agents|No sales agents/],
  ['employees', <EmployeesPage />, /No employees/],
  ['ledgers', <LedgerListPage />, /No ledgers|No accounts/],
  ['service sales', <ServiceSalesPage />, /No service/],
  ['receipts', <ReceiptListPage />, /No receipts/],
  ['payments', <PaymentListPage />, /No payments/],
  ['journals', <JournalListPage />, /No journal/],
])('does not say there are no %s when they could not be read', async (_, page, none) => {
  const user = userEvent.setup();
  renderPage(page);

  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(words));
  expect(screen.queryByText(none)).toBeNull();
  expect(screen.getAllByText('This could not be loaded.').length).toBeGreaterThan(0);

  away = false;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.queryByText('This could not be loaded.')).toBeNull();
});

it('says in Settings that they are what this computer last had, until they are read', () => {
  useSettings.setState({ sync: 'unread' });
  renderPage(<SettingsPage />, '/settings');
  expect(screen.getByText(/could not be read yet/)).toBeTruthy();

  act(() => useSettings.setState({ sync: 'firm' }));
  expect(screen.queryByText(/could not be read yet/)).toBeNull();
  cleanup();
  useSettings.setState({ sync: 'local' });
});
