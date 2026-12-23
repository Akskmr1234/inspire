import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import i18n from '@/i18n';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { holdSale } from '@/lib/heldSales';
import { useSettings } from '@/stores/settings';

/*
  Clearing a firm's data. What will go is counted in words before anybody confirms it, and
  what named a record that went is let go of: a default in Settings, and a bill on hold.
*/

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');

  return {
    ...actual,
    request: vi.fn(
      async (path: string, options?: { method?: string; body?: unknown }) => {
        const clean = path.split('?')[0] ?? path;
        if (clean === '/platform/data') {
          return {
            firmName: 'Inspire Trading',
            firmCode: 'MAIN',
            transactions: { salesInvoices: 12, tillShifts: 3 },
            masters: { products: 40, areas: 5 },
          };
        }
        if (clean === '/platform/data/reset') {
          const { scope } = options?.body as { scope: number };
          return {
            scope,
            removed: {
              salesInvoices: 12,
              tillShifts: 3,
              ...(scope === 2 ? { products: 40, areas: 5 } : {}),
            },
          };
        }
        if (options?.method) return undefined;
        if (clean === '/sales/customers') {
          const [party] = fixtureFor(clean) as readonly object[];
          return [{ ...party, customerId: 'primary', isPrimary: true }];
        }
        const fixture = fixtureFor(path);
        if (fixture === undefined) {
          throw new actual.ApiError(404, 'Test.NoFixture', `No fixture for ${path}`);
        }
        return fixture;
      },
    ),
  };
});

const { DataResetPage } = await import('@/pages/DataResetPage');
const { request } = await import('@/lib/api');

const before = useSettings.getState();

beforeEach(() => {
  holdSale({ kind: 1, party: 'Somebody', items: 1, total: 10, draft: {} });
});

afterEach(async () => {
  vi.mocked(request).mockClear();
  useSettings.setState(before);
  localStorage.clear();
  await i18n.changeLanguage('en');
});

/** The bills on hold in this browser. */
const onHold = (): readonly unknown[] =>
  Object.keys(localStorage)
    .filter((key) => key.startsWith('erp.held-sales'))
    .flatMap((key) => JSON.parse(localStorage.getItem(key)!) as unknown[]);

/** Clears one level, typing the firm's name as it asks. */
async function clear(level: 'transactions' | 'everything'): Promise<void> {
  const user = userEvent.setup();
  renderPage(<DataResetPage />, '/settings/data');

  await user.click(
    await screen.findByRole('button', { name: new RegExp(`^Clear ${level}`, 'i') }),
  );
  const dialog = await screen.findByRole('dialog');
  const confirm = within(dialog).getAllByRole('button').at(-1)!;
  expect(confirm.matches(':disabled')).toBe(true);
  await user.type(within(dialog).getByRole('textbox'), 'inspire trading');
  await user.click(confirm);
}

describe('clearing a firm’s data', () => {
  it('counts what will go in plain words, in both languages', async () => {
    renderPage(<DataResetPage />, '/settings/data');

    const shifts = await screen.findAllByText('Till shifts');
    expect(shifts).toHaveLength(2);
    expect(shifts[0]!.nextElementSibling!.textContent).toBe('3');
    // Only the second level takes the masters.
    expect(screen.getAllByText('Areas and routes')).toHaveLength(1);

    await i18n.changeLanguage('ar');
    expect(await screen.findAllByText('ورديات نقطة البيع')).toHaveLength(2);
  });

  it('says what went, and throws away bills held against goods that are gone', async () => {
    useSettings.setState({ defaultCashLedgerId: 'l1', defaultCustomerId: 'cu1' });
    expect(onHold()).toHaveLength(1);
    await clear('transactions');

    expect(await screen.findByText('Sales & returns: 12 · Till shifts: 3')).toBeTruthy();
    expect(onHold()).toHaveLength(0);
    // The masters stay, and so does what Settings say of them.
    expect(useSettings.getState()).toMatchObject({
      defaultCashLedgerId: 'l1',
      defaultCustomerId: 'cu1',
    });
  });

  it('lets go of every default naming somebody or something that went with the masters', async () => {
    useSettings.setState({
      sync: 'local',
      defaultCustomerId: 'gone',
      walkInCustomerId: 'gone',
      defaultSalesman: 'gone',
      defaultBankLedgerId: 'gone',
      defaultCashLedgerId: 'l1',
      preferredWarehouseId: 'gone',
      onlinePaymentTypes: [
        { id: 'o1', name: 'Fawran', ledgerId: 'gone', active: true },
        { id: 'o2', name: 'Till link', ledgerId: 'l1', active: true },
      ],
      defaultAdditionalLedgers: [],
    });
    await clear('everything');

    await waitFor(() =>
      expect(useSettings.getState()).toMatchObject({
        // The Primary customer is the default again.
        defaultCustomerId: 'primary',
        walkInCustomerId: '',
        defaultSalesman: '',
        defaultBankLedgerId: '',
        // Setup's own cash account is still there.
        defaultCashLedgerId: 'l1',
        preferredWarehouseId: '',
        primaryDefaultsApplied: true,
      }),
    );
    expect(
      useSettings
        .getState()
        .onlinePaymentTypes.map(({ name, ledgerId }) => [name, ledgerId]),
    ).toEqual([
      ['Fawran', ''],
      ['Till link', 'l1'],
    ]);
  });
});
