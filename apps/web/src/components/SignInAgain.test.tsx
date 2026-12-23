import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useQuery } from '@tanstack/react-query';
import { SignInAgain } from '@/components/SignInAgain';
import { ApiError } from '@/lib/api';
import { useSession } from '@/stores/session';
import { renderPage } from '@/test/renderPage';

/*
  A session can end while an invoice is half typed: the password was changed on another
  computer, or the laptop was shut for a fortnight. Save then answered "Unauthorized",
  and the only way on was to reload the page and type it all again.
*/

const before = useSession.getState();
const signInAgain = vi.fn<(password: string) => Promise<null>>();
const read = vi.fn<() => Promise<string>>();

/** A bill being typed, and a list that was refused when the session ended. */
function Screen(): React.JSX.Element {
  const lapsed = useSession((state) => state.lapsed);
  const list = useQuery({ queryKey: ['list'], queryFn: read });

  return (
    <>
      <input aria-label="Narration" />
      <p>{list.data ?? 'No list'}</p>
      {lapsed && <SignInAgain />}
    </>
  );
}

beforeEach(() => {
  signInAgain.mockReset().mockImplementation(async () => {
    useSession.setState({ lapsed: false });
    return null;
  });
  read.mockReset().mockRejectedValue(new ApiError(401, 'Unauthorized', 'Ended.'));
  useSession.setState({ signInAgain, lapsed: false });
});

afterEach(() => {
  useSession.setState(before);
});

it('takes the password over the screen, which stays as it was and reads again', async () => {
  const user = userEvent.setup();
  renderPage(<Screen />);
  await user.type(screen.getByLabelText('Narration'), 'Half a bill');
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  useSession.setState({ lapsed: true });

  const password = await screen.findByLabelText(/Password for .*Test User/);
  expect(password.getAttribute('autocomplete')).toBe('current-password');
  expect(document.activeElement).toBe(password);
  read.mockResolvedValue('The list');
  await user.type(password, 'secret{Enter}');

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(signInAgain).toHaveBeenCalledWith('secret');
  expect(await screen.findByText('The list')).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>('Narration').value).toBe('Half a bill');
});

it('says why a password was not taken, and asks for it again', async () => {
  const user = userEvent.setup();
  signInAgain.mockRejectedValue(
    new ApiError(401, 'Auth.InvalidCredentials', 'The password is not right.'),
  );
  renderPage(<Screen />);
  useSession.setState({ lapsed: true });

  await user.type(await screen.findByLabelText(/Password for/), 'wrong{Enter}');

  expect((await screen.findByRole('alert')).textContent).toBe(
    'The password is not right.',
  );
  expect(screen.getByLabelText<HTMLInputElement>(/Password for/).value).toBe('');
  expect(screen.getByRole('button', { name: 'Sign in' }).matches(':disabled')).toBe(
    false,
  );
});

it('can be put away, to look at the screen or copy from it', async () => {
  const user = userEvent.setup();
  renderPage(<Screen />);
  useSession.setState({ lapsed: true });

  await user.click(await screen.findByRole('button', { name: 'Cancel' }));
  // It holds nothing to lose, so it does not ask whether to close.
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
