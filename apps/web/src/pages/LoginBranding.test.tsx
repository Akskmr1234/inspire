import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18next from '@/i18n';
import { ApiError } from '@/lib/api';
import type { LoginBranding } from '@/lib/branding';

vi.mock('@/lib/branding', async () => {
  const actual = await vi.importActual<typeof import('@/lib/branding')>('@/lib/branding');

  return { ...actual, fetchLoginBranding: vi.fn() };
});

const { LoginPage } = await import('./LoginPage');
const { fetchLoginBranding } = await import('@/lib/branding');
const { useSession } = await import('@/stores/session');

const LOGO = 'data:image/png;base64,iVBORw0KGgo=';

const acme: LoginBranding = {
  company: 'acme',
  name: 'Acme Group',
  firm: 'Acme Trading',
  logo: LOGO,
  accent: 'teal',
  mode: 'dark',
};

const missing = (): ApiError =>
  new ApiError(404, 'Branding.NotFound', 'No company has that code.');

/** Where the page has put the address. */
function Address(): React.JSX.Element {
  const location = useLocation();
  return <span data-testid="address">{`${location.pathname}${location.search}`}</span>;
}

function open(at: string): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });

  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route
            path="/login/:company?"
            element={
              <>
                <LoginPage />
                <Address />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const address = (): string => screen.getByTestId('address').textContent ?? '';
const themeCss = (): string => document.getElementById('erp-theme')?.textContent ?? '';

beforeEach(async () => {
  localStorage.clear();
  document.getElementById('erp-theme')?.remove();
  document.documentElement.classList.remove('dark');
  vi.mocked(fetchLoginBranding).mockReset();
  useSession.setState({ language: 'en', theme: 'light' });
  await i18next.changeLanguage('en');
});

describe('a company’s sign-in page', () => {
  it('opens in the look of the company its address names', async () => {
    vi.mocked(fetchLoginBranding).mockResolvedValue(acme);

    open('/login/ACME');

    expect(await screen.findByText('to \u2068Acme Trading\u2069')).toBeTruthy();
    expect(document.querySelectorAll(`img[src="${LOGO}"]`).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Acme Group').length).toBeGreaterThan(0);

    // Its colour and its dark, before anybody has signed in.
    expect(themeCss()).toContain('--color-brand-600');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // Asked about in lower case, and the address put in the company's own spelling.
    expect(fetchLoginBranding).toHaveBeenCalledWith('acme', expect.anything());
    await waitFor(() => expect(address()).toBe('/login/acme'));

    // Kept, for the next visit to open in it at once.
    expect(JSON.parse(localStorage.getItem('erp.loginBranding') ?? '{}')).toEqual(acme);
  });

  it('takes on a company’s look as its code is typed, and the address follows', async () => {
    vi.mocked(fetchLoginBranding).mockImplementation(async (code) => {
      if (code === 'acme') return acme;
      throw missing();
    });

    open('/login');
    const user = userEvent.setup();
    const box = screen.getByLabelText('Company code');

    await user.type(box, 'acmx');
    expect(
      await screen.findByText(
        'No company or firm has this code. Check it, or ask your administrator.',
      ),
    ).toBeTruthy();
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(address()).toBe('/login');
    expect(themeCss()).toBe('');

    await user.clear(box);
    await user.type(box, 'acme');
    expect(await screen.findByText('Found: \u2068Acme Trading\u2069')).toBeTruthy();
    await waitFor(() => expect(address()).toBe('/login/acme'));
    expect(themeCss()).toContain('--color-brand-600');

    // Cleared, the page is the application's own again.
    await user.clear(box);
    await waitFor(() => expect(address()).toBe('/login'));
    await waitFor(() => expect(themeCss()).toBe(''));
  });

  it('fills in the only company there is, on a device that has not signed in before', async () => {
    vi.mocked(fetchLoginBranding).mockImplementation(async (code) => {
      if (code === '' || code === 'acme') return acme;
      throw missing();
    });

    open('/login');

    expect(await screen.findByRole('button', { name: 'Change' })).toBeTruthy();
    expect(screen.queryByLabelText('Company code')).toBeNull();
    await waitFor(() => expect(address()).toBe('/login/acme'));
  });

  it('leaves a company code the person has started typing alone', async () => {
    let answer!: (branding: LoginBranding) => void;
    vi.mocked(fetchLoginBranding).mockImplementation((code) =>
      code === ''
        ? new Promise<LoginBranding>((resolve) => {
            answer = resolve;
          })
        : Promise.reject(missing()),
    );

    open('/login');
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Company code'), 'other');
    answer(acme);

    await waitFor(() =>
      expect(fetchLoginBranding).toHaveBeenCalledWith('other', expect.anything()),
    );
    expect((screen.getByLabelText('Company code') as HTMLInputElement).value).toBe(
      'other',
    );
  });

  it('takes a firm’s code, shows that firm, and signs in asking for it', async () => {
    const startech: LoginBranding = {
      company: 'acme',
      name: 'Acme Group',
      firm: 'Startech',
      firmCode: 'STRT',
      logo: LOGO,
      accent: 'orange',
      mode: null,
    };
    vi.mocked(fetchLoginBranding).mockResolvedValue(startech);
    const signIn = vi.fn(async () => null);
    useSession.setState({ signIn });

    open('/login/STRT');

    expect(await screen.findByText('to \u2068Startech\u2069')).toBeTruthy();
    // The address keeps the firm's code, which is what the people of the firm know.
    await waitFor(() => expect(address()).toBe('/login/strt'));
    expect(JSON.parse(localStorage.getItem('erp.loginBranding') ?? '{}').firmCode).toBe(
      'STRT',
    );

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('User name or email'), 'clerk');
    await user.type(screen.getByLabelText('Password', { exact: true }), 'secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(signIn).toHaveBeenCalledWith('clerk', 'secret', 'STRT', 'STRT');
  });

  it('keeps the last look up while the next code is asked about, with no plain look between', async () => {
    const beta: LoginBranding = {
      ...acme,
      company: 'beta',
      name: 'Beta Group',
      firm: 'Beta Foods',
      accent: 'rose',
    };
    let answer!: (branding: LoginBranding) => void;
    vi.mocked(fetchLoginBranding).mockImplementation((code) =>
      code === 'acme'
        ? Promise.resolve(acme)
        : code === 'beta'
          ? new Promise<LoginBranding>((resolve) => {
              answer = resolve;
            })
          : Promise.reject(missing()),
    );

    open('/login/acme');
    expect(await screen.findByText('to \u2068Acme Trading\u2069')).toBeTruthy();
    const teal = themeCss();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const box = screen.getByLabelText('Company code');
    await user.clear(box);
    await user.type(box, 'beta');
    await waitFor(() =>
      expect(fetchLoginBranding).toHaveBeenCalledWith('beta', expect.anything()),
    );

    // Still Acme's look while Beta's is on its way: no flash of the application's own.
    expect(screen.getByText('to \u2068Acme Trading\u2069')).toBeTruthy();
    expect(themeCss()).toBe(teal);
    expect(screen.getByText('Looking up the company…')).toBeTruthy();

    answer(beta);
    expect(await screen.findByText('to \u2068Beta Foods\u2069')).toBeTruthy();
    expect(themeCss()).not.toBe(teal);
    await waitFor(() => expect(address()).toBe('/login/beta'));
  });

  it('keeps the rest of the address, such as the screen to go to once signed in', async () => {
    localStorage.setItem('erp.tenantCode', 'acme');
    vi.mocked(fetchLoginBranding).mockResolvedValue(acme);

    open('/login?next=%2Fsales%2Finvoices');

    await waitFor(() => expect(address()).toBe('/login/acme?next=%2Fsales%2Finvoices'));
  });

  it('opens a link to a company that is gone with its code in the box, to put right', async () => {
    vi.mocked(fetchLoginBranding).mockRejectedValue(missing());

    open('/login/gone');

    expect(
      await screen.findByText(
        'No company or firm has this code. Check it, or ask your administrator.',
      ),
    ).toBeTruthy();
    expect((screen.getByLabelText('Company code') as HTMLInputElement).value).toBe(
      'gone',
    );
    await waitFor(() => expect(address()).toBe('/login'));
  });

  it('shows the look kept on this device while the server cannot be reached', async () => {
    localStorage.setItem('erp.tenantCode', 'acme');
    localStorage.setItem('erp.loginBranding', JSON.stringify(acme));
    vi.mocked(fetchLoginBranding).mockRejectedValue(new TypeError('Failed to fetch'));

    open('/login');

    expect(screen.getByText('to \u2068Acme Trading\u2069')).toBeTruthy();
    expect(themeCss()).toContain('--color-brand-600');
    await waitFor(() => expect(fetchLoginBranding).toHaveBeenCalled());
    expect(screen.getByText('to \u2068Acme Trading\u2069')).toBeTruthy();
    // Not moved to the company's address on the strength of what was kept alone.
    expect(address()).toBe('/login');
  });

  it('keeps the light or dark the person picked on this device over the company’s', async () => {
    localStorage.setItem('erp.theme', 'light');
    vi.mocked(fetchLoginBranding).mockResolvedValue(acme);

    open('/login/acme');

    expect(await screen.findByText('to \u2068Acme Trading\u2069')).toBeTruthy();
    expect(themeCss()).toContain('--color-brand-600');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});
