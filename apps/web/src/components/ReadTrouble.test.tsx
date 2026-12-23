import { afterEach, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useQuery } from '@tanstack/react-query';
import { ReadTrouble } from '@/components/ReadTrouble';
import { ApiError } from '@/lib/api';
import { renderPage } from '@/test/renderPage';

/*
  A picker that could not be read looks like one with nothing in it: "no customers"
  where there are hundreds. Nothing said the server had not answered.
*/

const read = vi.fn<() => Promise<readonly string[]>>();

function Picker(): React.JSX.Element {
  const customers = useQuery({ queryKey: ['customers'], queryFn: read });

  return (
    <>
      <ul>
        {(customers.data ?? []).map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
      <ReadTrouble />
    </>
  );
}

afterEach(() => {
  read.mockReset();
});

it('says a part is missing where the server did not answer, and reads it again', async () => {
  const user = userEvent.setup();
  read.mockRejectedValueOnce(new ApiError(0, 'Http.Unreachable', ''));
  renderPage(<Picker />);

  expect((await screen.findByRole('status')).textContent).toContain(
    'Part of this screen could not be loaded.',
  );
  read.mockResolvedValue(['Lamp House']);
  await user.click(screen.getByRole('button', { name: 'Try again' }));

  expect(await screen.findByText('Lamp House')).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
});

it.each([403, 404])(
  'keeps quiet about a refusal (%i), which is an answer',
  async (status) => {
    read.mockRejectedValue(new ApiError(status, 'Refused', ''));
    renderPage(<Picker />);

    await waitFor(() => expect(read).toHaveBeenCalled());
    await new Promise((done) => {
      setTimeout(done, 20);
    });
    expect(screen.queryByRole('status')).toBeNull();
  },
);
