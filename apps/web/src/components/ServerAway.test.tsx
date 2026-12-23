import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@/i18n';
import { ServerAway } from '@/components/ServerAway';
import { useSession } from '@/stores/session';

/*
  Opened while the server was away, the application showed "Loading…" for ever: not
  being able to ask whether there is a session was never told from still asking.
*/

const before = useSession.getState();
const restore = vi.fn<() => Promise<void>>();

beforeEach(() => {
  vi.useFakeTimers();
  restore.mockReset().mockResolvedValue(undefined);
  useSession.setState({ restore });
});

afterEach(() => {
  vi.useRealTimers();
  useSession.setState(before);
});

it('says so, and tries again by itself', async () => {
  render(<ServerAway />);
  expect(screen.getByRole('alert').textContent).toContain('Could not reach the server');
  expect(restore).not.toHaveBeenCalled();

  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(restore).toHaveBeenCalledTimes(1);
});

it('tries at once when asked to, and when the connection is back', async () => {
  render(<ServerAway />);

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  });
  expect(restore).toHaveBeenCalledTimes(1);

  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });
  expect(restore).toHaveBeenCalledTimes(2);
});
