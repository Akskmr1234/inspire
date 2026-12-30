import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fileOf } from '@/test/files';
import { renderPage } from '@/test/renderPage';
import type { FirmThemes } from '@/lib/themes';

const LOGO = 'data:image/png;base64,iVBORw0KGgo=';

let stored: FirmThemes = { firm: {}, branches: [], roles: [], logo: null };

/** Whether the firm's code names this firm alone, or another company has one like it. */
let firmCodeUnique = true;

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');

  return {
    ...actual,
    currentFirmId: () => 'firm-strt',
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      if (path === '/settings/themes' && options?.method === 'PUT') return undefined;
      if (path === '/settings/themes') return stored;
      if (path === '/settings/themes/mine') return {};
      if (path === '/platform/firms/mine') {
        return [{ firmId: 'firm-strt', code: 'STRT', name: 'Startech', branches: [] }];
      }
      if (path === '/auth/branding/strt') {
        return {
          company: 'acme',
          name: 'Acme Group',
          firm: firmCodeUnique ? 'Startech' : null,
          firmCode: firmCodeUnique ? 'STRT' : null,
          logo: null,
          accent: null,
          mode: null,
        };
      }
      return [];
    }),
  };
});

vi.mock('@/lib/branding', async () => {
  const actual = await vi.importActual<typeof import('@/lib/branding')>('@/lib/branding');

  return { ...actual, prepareLogo: vi.fn(async () => LOGO) };
});

const { ThemeSettings } = await import('./ThemeSettings');
const { request } = await import('@/lib/api');
const { useSession } = await import('@/stores/session');
const { useSettings } = await import('@/stores/settings');

/** The themes each save sent, in order. */
const saves = (): FirmThemes[] =>
  vi
    .mocked(request)
    .mock.calls.filter(
      ([path, options]) =>
        path === '/settings/themes' && (options as { method?: string })?.method === 'PUT',
    )
    .map(([, options]) => (options as { body: FirmThemes }).body);

beforeEach(() => {
  firmCodeUnique = true;
  stored = { firm: { accent: 'teal' }, branches: [], roles: [], logo: null };
  vi.mocked(request).mockClear();
  localStorage.clear();
});

describe('the firm’s logo', () => {
  it('is uploaded, saved with the themes and taken off again', async () => {
    renderPage(<ThemeSettings />);
    useSession.setState({ tenantCode: 'acme' });
    const user = userEvent.setup();

    const picture = new File(['logo'], 'logo.png', { type: 'image/png' });
    const input = (await screen.findByLabelText('Upload logo')) as HTMLInputElement;
    // Once the firm's themes have been read: a logo saved before would drop them.
    await waitFor(() => expect(input.disabled).toBe(false));
    await user.upload(input, picture);

    await waitFor(() => expect(saves().at(-1)?.logo).toBe(LOGO));
    // Saved with the rest of the firm's theme, not instead of it.
    expect(saves().at(-1)?.firm?.accent).toBe('teal');
    expect(document.querySelectorAll(`img[src="${LOGO}"]`).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(saves().at(-1)?.logo).toBeNull());
  });

  it('is no larger than the firm allows', async () => {
    renderPage(<ThemeSettings />);
    const user = userEvent.setup();

    const input = (await screen.findByLabelText('Upload logo')) as HTMLInputElement;
    await waitFor(() => expect(input.disabled).toBe(false));
    await user.upload(input, fileOf('banner.png', 21, 'image/png'));

    expect(
      await screen.findByText(
        'banner.png is 21 MB. The largest file allowed here is 20 MB.',
      ),
    ).toBeTruthy();
    expect(saves()).toEqual([]);
  });

  it('stays when something else about the theme is changed', async () => {
    stored = { firm: {}, branches: [], roles: [], logo: LOGO };
    renderPage(<ThemeSettings />);
    const user = userEvent.setup();

    const large = (await screen.findByRole('button', {
      name: 'Large',
    })) as HTMLButtonElement;
    await waitFor(() => expect(large.closest('fieldset')?.disabled).toBe(false));
    await user.click(large);

    await waitFor(() => expect(saves().at(-1)?.firm?.textSize).toBe('large'));
    expect(saves().at(-1)?.logo).toBe(LOGO);
  });

  it('leaves the firm’s name out of the menu until the firm asks for it', async () => {
    stored = { firm: {}, branches: [], roles: [], logo: LOGO };
    renderPage(<ThemeSettings />);
    const user = userEvent.setup();

    const named = (await screen.findByLabelText(
      'Show the firm’s name beside the logo in the menu',
    )) as HTMLInputElement;
    expect(named.checked).toBe(false);
    await waitFor(() => expect(named.disabled).toBe(false));

    await user.click(named);

    expect(named.checked).toBe(true);
    expect(useSettings.getState().showFirmNameInMenu).toBe(true);
    useSettings.getState().update({ showFirmNameInMenu: false });
  });
});

describe('a theme', () => {
  it('chosen just before leaving the tab is kept', async () => {
    const { unmount } = renderPage(<ThemeSettings />);
    const user = userEvent.setup();

    const large = await screen.findByRole('button', { name: 'Large' });
    await waitFor(() => expect(large.closest('fieldset')?.disabled).toBe(false));
    await user.click(large);
    unmount();

    await waitFor(() =>
      expect(saves().map((theme) => theme.firm?.textSize)).toEqual(['large']),
    );
  });
});

describe('the firm’s sign-in page', () => {
  it('has a link to share by the firm’s own code', async () => {
    useSession.setState({ tenantCode: 'acme' });
    renderPage(<ThemeSettings />);

    expect(
      await screen.findByText(/Share this link with the people of this firm/),
    ).toBeTruthy();
    const link = screen.getByLabelText('Sign-in page') as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/login/strt`);
    expect(screen.getAllByText('Startech').length).toBeGreaterThan(0);
  });

  it('falls back to the company’s link where another company has a firm with the code', async () => {
    firmCodeUnique = false;
    useSession.setState({ tenantCode: 'acme' });
    renderPage(<ThemeSettings />);

    const link = (await screen.findByLabelText('Sign-in page')) as HTMLInputElement;
    await waitFor(() => expect(link.value).toBe(`${window.location.origin}/login/acme`));
    expect(
      await screen.findByText(/Another company has a firm with this code/),
    ).toBeTruthy();
  });
});
