import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';

/*
  Each setting sits on the tab it belongs to, once: tax with the accounts, the places
  quantities are shown to with the stock, and putting every setting back with the
  firm's data, where it asks first.
*/

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(async (path: string) => fixtureFor(path) ?? []),
  };
});

const sections = await import('./SettingsSections');
const { useSettings } = await import('@/stores/settings');

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the settings tabs', () => {
  it('keeps tax under Accounts and not under General', () => {
    const { unmount } = renderPage(<sections.GeneralSettings />);
    expect(screen.queryByRole('heading', { name: 'Tax' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Country and currency' })).toBeTruthy();
    unmount();

    renderPage(<sections.AccountsSettings />);
    expect(screen.getByRole('heading', { name: 'Tax' })).toBeTruthy();
  });

  it('keeps the places quantities are shown to under Inventory', () => {
    const { unmount } = renderPage(<sections.GeneralSettings />);
    expect(screen.queryByText('Qty decimals')).toBeNull();
    unmount();

    renderPage(<sections.InventorySettings />);
    expect(screen.getByText('Qty decimals')).toBeTruthy();
  });

  it('asks before putting every setting back', async () => {
    const user = userEvent.setup();
    useSettings.setState({ pageSize: 77 });
    renderPage(<sections.DataSettings />);

    vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    await user.click(screen.getByRole('button', { name: 'Reset all settings' }));
    expect(useSettings.getState().pageSize).toBe(77);

    vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    await user.click(screen.getByRole('button', { name: 'Reset all settings' }));
    expect(useSettings.getState().pageSize).not.toBe(77);
  });
});
