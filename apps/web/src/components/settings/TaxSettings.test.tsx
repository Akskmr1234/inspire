import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fixtureFor } from '@/test/fixtures';
import { renderPage } from '@/test/renderPage';

/*
  Settings let a firm choose India GST and its state, and only the screens heard of it: the
  books went on charging VAT. The three of them are now saved to the firm the books read.
*/

const { books, puts } = vi.hoisted(() => ({
  books: { regime: 1, stateCode: null as string | null, refuse: false },
  puts: [] as unknown[],
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(
      async (path: string, options?: { method?: string; body?: unknown }) => {
        if (path === '/settings/tax' && options?.method === 'PUT') {
          if (books.refuse) {
            throw new actual.ApiError(400, 'Firm.X', 'The books said no.');
          }
          puts.push(options.body);
          return options.body;
        }
        if (path === '/settings/tax') {
          return { regime: books.regime, stateCode: books.stateCode };
        }
        return fixtureFor(path) ?? [];
      },
    ),
  };
});

const { AccountsSettings } = await import('./SettingsSections');
const { useSettings } = await import('@/stores/settings');

const VAT = {
  taxEnabled: true,
  taxRegime: 1,
  firmStateCode: '',
  taxRates: [0, 5],
  defaultTaxRate: 5,
};

beforeEach(() => {
  Object.assign(books, { regime: 1, stateCode: null, refuse: false });
  puts.length = 0;
  useSettings.setState({ ...VAT, sync: 'local' });
});

afterEach(() => useSettings.setState({ ...VAT }));

/** Opens a box and picks the choice named. */
async function pick(
  user: ReturnType<typeof userEvent.setup>,
  box: string,
  choice: RegExp,
): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: box }));
  await user.click(await screen.findByRole('option', { name: choice }));
}

const saveButton = (): HTMLElement | null =>
  screen.queryByRole('button', { name: 'Save tax' });

describe('the tax a firm charges', () => {
  it('is saved to the books, state and all, and then followed by the screens', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsSettings />);
    expect(saveButton()).toBeNull();

    await pick(user, 'Tax regime', /India GST/);
    // Nothing has changed until it is saved, and it cannot be without a state.
    expect(useSettings.getState().taxRegime).toBe(1);
    await user.click(saveButton()!);
    expect(screen.getByRole('alert').textContent).toContain('Choose the state');
    expect(puts).toEqual([]);

    await pick(user, 'Firm state', /Kerala/);
    await user.click(saveButton()!);

    await waitFor(() => expect(puts).toEqual([{ regime: 2, stateCode: '32' }]));
    await screen.findByText(/^Saved\. New documents are taxed this way/);
    expect(useSettings.getState()).toMatchObject({
      taxRegime: 2,
      firmStateCode: '32',
      defaultTaxRate: 18,
    });
    expect(useSettings.getState().taxRates).toContain(28);
    expect(saveButton()).toBeNull();
  });

  it('is none with the switch off, and can be left as it was', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsSettings />);

    await user.click(screen.getByRole('checkbox', { name: 'Charge tax' }));
    expect(useSettings.getState().taxEnabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(saveButton()).toBeNull();

    await user.click(screen.getByRole('checkbox', { name: 'Charge tax' }));
    await user.click(saveButton()!);
    await waitFor(() => expect(puts).toEqual([{ regime: 0, stateCode: null }]));
    // The regime is kept for when it is switched on again.
    await waitFor(() => expect(useSettings.getState().taxEnabled).toBe(false));
    expect(useSettings.getState().taxRegime).toBe(1);
  });

  it('says so where the books are behind what was once chosen here', async () => {
    const user = userEvent.setup();
    useSettings.setState({ taxRegime: 2, firmStateCode: '32' });
    renderPage(<AccountsSettings />);

    await screen.findByText(/^Your books are still set to GCC VAT\./);
    await user.click(saveButton()!);
    await waitFor(() => expect(puts).toEqual([{ regime: 2, stateCode: '32' }]));
    await waitFor(() => expect(screen.queryByText(/still set to/)).toBeNull());
  });

  it('stays as it was where the books refuse it', async () => {
    const user = userEvent.setup();
    books.refuse = true;
    renderPage(<AccountsSettings />);

    await pick(user, 'Tax regime', /No tax/);
    await user.click(saveButton()!);
    expect((await screen.findByRole('alert')).textContent).toBe('The books said no.');
    expect(useSettings.getState().taxRegime).toBe(1);
    expect(saveButton()).toBeTruthy();
  });

  it('is not for somebody who may only read the settings', async () => {
    useSettings.setState({ taxRegime: 2, firmStateCode: '32' });
    renderPage(<AccountsSettings />, '/', ['sales:invoice:view']);

    await screen.findByText(/^Your books are still set to/);
    expect(saveButton()?.matches(':disabled')).toBe(true);
  });
});
