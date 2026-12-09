import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderPage } from '@/test/renderPage';
import type { FirmThemes } from '@/lib/themes';

const LOGO = 'data:image/png;base64,iVBORw0KGgo=';

let stored: FirmThemes = { firm: {}, branches: [], roles: [], logo: null };

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');

  return {
    ...actual,
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      if (path === '/settings/themes' && options?.method === 'PUT') return undefined;
      if (path === '/settings/themes') return stored;
      if (path === '/settings/themes/mine') return {};
      if (path.startsWith('/auth/branding/')) {
        return {
          company: 'acme',
          name: 'Acme Group',
          firm: 'Acme Trading',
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
});

describe('the company’s sign-in page', () => {
  it('has a link to share, and says whose look it shows', async () => {
    useSession.setState({ tenantCode: 'acme' });
    renderPage(<ThemeSettings />);

    const link = (await screen.findByLabelText('Sign-in page')) as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/login/acme`);
    expect(
      await screen.findByText(
        'The sign-in page shows the logo and colours of \u2068Acme Trading\u2069, the company’s first firm.',
      ),
    ).toBeTruthy();
  });
});
