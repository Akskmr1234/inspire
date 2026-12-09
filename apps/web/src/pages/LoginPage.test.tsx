import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginPage } from './LoginPage';
import { renderPage } from '@/test/renderPage';
import { useSession } from '@/stores/session';
import { ApiError } from '@/lib/api';
import i18next from '@/i18n';

const signIn = vi.fn();

beforeEach(async () => {
  localStorage.clear();
  signIn.mockReset();
  useSession.setState({ signIn, language: 'en' });
  await i18next.changeLanguage('en');
});

async function fillCredentials() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('User name or email'), ' admin ');
  await user.type(screen.getByLabelText('Password', { exact: true }), ' secret ');
  return user;
}

describe('sign-in controls', () => {
  it('preserves the password while trimming identifiers and suppresses duplicate submits', async () => {
    let finish!: (value: null) => void;
    signIn.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderPage(<LoginPage />);
    const user = await fillCredentials();
    await user.type(screen.getByLabelText('Company code'), ' acme ');
    const form = screen.getByRole('button', { name: 'Sign in' }).closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(signIn).toHaveBeenCalledWith('admin', ' secret ', 'acme', null);
    expect(
      (screen.getByRole('button', { name: 'Signing in…' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await act(async () => finish(null));
    expect(
      (screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('shows server errors and returns focus to the enabled password field', async () => {
    signIn.mockRejectedValue(
      new ApiError(401, 'InvalidCredentials', 'Please check your credentials.'),
    );
    renderPage(<LoginPage />);
    const user = await fillCredentials();
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Please check your credentials.',
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByLabelText('Password', { exact: true }),
      ),
    );
  });

  it('reports a network failure and permits another attempt', async () => {
    signIn.mockRejectedValue(new TypeError('Failed to fetch'));
    renderPage(<LoginPage />);
    const user = await fillCredentials();
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not reach the server',
    );
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it('changes the remembered company and toggles password visibility', async () => {
    localStorage.setItem('erp.tenantCode', 'acme');
    renderPage(<LoginPage />);
    const user = userEvent.setup();
    expect(screen.queryByLabelText('Company code')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect((screen.getByLabelText('Company code') as HTMLInputElement).value).toBe(
      'acme',
    );
    expect(document.activeElement).toBe(screen.getByLabelText('Company code'));
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByLabelText('Password', { exact: true }).getAttribute('type')).toBe(
      'text',
    );
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(screen.getByLabelText('Password', { exact: true }).getAttribute('type')).toBe(
      'password',
    );
  });

  it('clears the password when advancing to the second factor', async () => {
    signIn.mockResolvedValue({
      ticket: 'test-ticket',
      expiresAtUtc: '2099-01-01T00:00:00Z',
      factors: [{ factorId: 'otp', kind: 1, label: 'Authenticator' }],
    });
    renderPage(<LoginPage />);
    const user = await fillCredentials();
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() =>
      expect(screen.queryByLabelText('Password', { exact: true })).toBeNull(),
    );
    expect(screen.getByRole('heading').textContent).toMatch(
      /verification|verify|factor/i,
    );
    expect(document.querySelector('input[type="password"]')).toBeNull();
  });
});
