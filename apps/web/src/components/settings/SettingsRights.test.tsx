import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fixtureFor } from '@/test/fixtures';
import { renderPage } from '@/test/renderPage';
import { useSettings } from '@/stores/settings';

/*
  Everybody may read the firm's settings and only some may change them. Whoever may not was
  given every switch all the same, and what they chose stayed in their own browser: their
  screen said one thing and the rest of the firm's another.
*/

const { asked } = vi.hoisted(() => ({ asked: [] as string[] }));

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<typeof import('@/lib/api')>('@/lib/api')),
  request: vi.fn(async (path: string, options?: { method?: string }) => {
    asked.push(`${options?.method ?? 'GET'} ${path}`);
    return fixtureFor(path) ?? [];
  }),
}));

const { SettingsPage } = await import('@/pages/SettingsPage');
const { OnlinePaymentTypesPage } = await import('@/pages/OnlinePaymentTypesPage');

const boxes = (): readonly HTMLInputElement[] => [
  ...document.querySelectorAll<HTMLInputElement>('input, select'),
];

describe('settings for somebody who may only read them', () => {
  it('are switched off, and say why', async () => {
    renderPage(<SettingsPage />, '/?tab=sales', ['sales:invoice:view']);

    expect(screen.getByText('Your role can view this but not change it.')).toBeTruthy();
    await waitFor(() => expect(boxes().length).toBeGreaterThan(5));
    expect(boxes().filter((box) => !box.matches(':disabled'))).toEqual([]);
  });

  it('leave this browser’s own rows a page, and tell the firm nothing of it', async () => {
    vi.useFakeTimers();
    useSettings.setState({ sync: 'firm' });
    asked.length = 0;

    useSettings.getState().update({ pageSize: 40 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(asked).toEqual([]);

    useSettings.getState().update({ allowHold: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(asked.filter((call) => !call.startsWith('GET'))).toEqual([
      'PUT /settings/preferences',
    ]);
    vi.useRealTimers();
    useSettings.setState({ sync: 'local' });
  });

  it('leave out the register of firms and branches', () => {
    asked.length = 0;
    const { unmount } = renderPage(<SettingsPage />, '/', ['sales:invoice:view']);
    expect(screen.queryByRole('tab', { name: 'Firms' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Branches' })).toBeNull();
    expect(asked).not.toContain('GET /platform/firms');
    unmount();

    renderPage(<SettingsPage />, '/', ['platform:firm:view']);
    expect(screen.getByRole('tab', { name: 'Firms' })).toBeTruthy();
  });

  it('cover the ways of paying online, which are kept with them', async () => {
    useSettings.setState({
      onlinePaymentTypes: [{ id: 'o1', name: 'PhonePe', ledgerId: '', active: true }],
    });
    renderPage(<OnlinePaymentTypesPage />, '/', ['accounting:ledger:view']);

    await screen.findByDisplayValue('PhonePe');
    expect(boxes().filter((box) => !box.matches(':disabled'))).toEqual([]);
  });
});

describe('settings for somebody who may change them', () => {
  it('are all in reach', async () => {
    renderPage(<SettingsPage />, '/?tab=sales', ['platform:setting:edit']);

    expect(screen.queryByText('Your role can view this but not change it.')).toBeNull();
    // The rules the server enforces open once they have been read from it.
    await waitFor(() => {
      expect(boxes().length).toBeGreaterThan(5);
      expect(boxes().filter((box) => box.matches(':disabled'))).toEqual([]);
    });
  });
});
