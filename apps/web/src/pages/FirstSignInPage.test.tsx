import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '@/test/renderPage';

/*
  A user an administrator added gives their email address and name at their first
  sign-in, and their own password where the one they were given has to go.
*/

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    completeProfile: vi.fn(async () => ({
      accessToken: 'token',
      expiresAtUtc: '2030-01-01T00:00:00Z',
      refreshToken: 'refresh',
      mustChangePassword: false,
      mustCompleteProfile: false,
      displayName: 'Aisha Rahman',
    })),
    fetchPermissions: vi.fn(async () => ['sales.view']),
  };
});

const { FirstSignInPage } = await import('./FirstSignInPage');
const { useSession } = await import('@/stores/session');
const api = await import('@/lib/api');

afterEach(() => {
  useSession.setState({ mustCompleteProfile: false, mustChangePassword: false });
  vi.mocked(api.completeProfile).mockClear();
});

describe('the first sign-in', () => {
  it('takes the name, email and a new password, and carries on signed in', async () => {
    useSession.setState({ mustCompleteProfile: true, mustChangePassword: true });
    const user = userEvent.setup();
    renderPage(<FirstSignInPage />);

    await user.type(screen.getByLabelText(/^First name/), 'Aisha');
    await user.type(screen.getByLabelText(/^Last name/), 'Rahman');
    await user.type(screen.getByLabelText(/^Email address/), 'aisha@example.com');
    await user.type(screen.getByLabelText(/^Password you were given/), 'Given1');
    await user.type(screen.getByLabelText(/^New password/), 'Mine22');
    await user.type(screen.getByLabelText(/^Confirm new password/), 'Mine22');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() =>
      expect(api.completeProfile).toHaveBeenCalledWith({
        firstName: 'Aisha',
        lastName: 'Rahman',
        email: 'aisha@example.com',
        currentPassword: 'Given1',
        newPassword: 'Mine22',
      }),
    );
    await waitFor(() => expect(useSession.getState().mustCompleteProfile).toBe(false));
    expect(useSession.getState().displayName).toBe('Aisha Rahman');
  });

  it('asks for no password where none has to be changed', async () => {
    useSession.setState({ mustCompleteProfile: true, mustChangePassword: false });
    const user = userEvent.setup();
    renderPage(<FirstSignInPage />);

    expect(screen.queryByLabelText(/^New password/)).toBeNull();

    await user.type(screen.getByLabelText(/^First name/), 'Omar');
    await user.type(screen.getByLabelText(/^Last name/), 'Haddad');
    await user.type(screen.getByLabelText(/^Email address/), 'omar@example.com');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() =>
      expect(api.completeProfile).toHaveBeenCalledWith(
        expect.objectContaining({ currentPassword: null, newPassword: null }),
      ),
    );
  });

  it('refuses two different new passwords before asking the server', async () => {
    useSession.setState({ mustCompleteProfile: true, mustChangePassword: true });
    const user = userEvent.setup();
    renderPage(<FirstSignInPage />);

    await user.type(screen.getByLabelText(/^First name/), 'Aisha');
    await user.type(screen.getByLabelText(/^Last name/), 'Rahman');
    await user.type(screen.getByLabelText(/^Email address/), 'aisha@example.com');
    await user.type(screen.getByLabelText(/^Password you were given/), 'Given1');
    await user.type(screen.getByLabelText(/^New password/), 'Mine22');
    await user.type(screen.getByLabelText(/^Confirm new password/), 'Other3');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('Passwords differ.')).toBeTruthy();
    expect(api.completeProfile).not.toHaveBeenCalled();
  });
});
