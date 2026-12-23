import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DocumentSelect } from '@/components/DocumentSelect';
import type { SelectOption } from '@/components/SearchSelect';
import { renderPage } from '@/test/renderPage';

/*
  A firm has more invoices than a list can hold. The newest are offered, and any other is
  found by typing.
*/

const newest: readonly SelectOption[] = [
  { value: 'n2', label: 'SI/900', detail: 'Doha Books' },
  { value: 'n1', label: 'SI/899', detail: 'Doha Books' },
];
const old: SelectOption = { value: 'old', label: 'SI/12', detail: 'Doha Books' };

const list = vi.fn();
const onChange = vi.fn();

function Picker({
  start = '',
  chosen,
}: {
  readonly start?: string;
  readonly chosen?: SelectOption;
}): React.JSX.Element {
  const [value, setValue] = useState(start);

  return (
    <DocumentSelect
      name={['invoices', 'c1']}
      label="Invoice"
      placeholder="None"
      value={value}
      onChange={(id) => {
        setValue(id);
        onChange(id);
      }}
      list={list}
      chosen={chosen}
    />
  );
}

const box = (): HTMLInputElement => screen.getByRole('combobox', { name: 'Invoice' });
const offered = (): readonly (string | null)[] =>
  screen.queryAllByRole('option').map((option) => option.textContent);

beforeEach(() => {
  onChange.mockReset();
  list.mockReset();
  list.mockImplementation((search: string) =>
    Promise.resolve(search === '' ? newest : search === 'SI/12' ? [old] : []),
  );
});

describe('a picker of documents', () => {
  it('opens on the newest, and finds an older one by its number', async () => {
    const user = userEvent.setup();
    renderPage(<Picker />);

    await user.click(box());
    await waitFor(() =>
      expect(offered()).toEqual(['SI/900Doha Books', 'SI/899Doha Books']),
    );

    await user.type(box(), 'SI/12');
    await user.click(await screen.findByRole('option', { name: /SI\/12/ }));

    expect(onChange).toHaveBeenCalledWith('old');
    // Back on the newest, which it is not among, the box still says which one it is.
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(''));
    await waitFor(() => expect(box().value).toBe('SI/12'));
  });

  it('asks once for what was typed, not for every letter of it', async () => {
    const user = userEvent.setup();
    renderPage(<Picker />);

    await user.click(box());
    await user.type(box(), 'SI/12');
    await screen.findByRole('option', { name: /SI\/12/ });

    expect(list.mock.calls.map(([search]) => search)).toEqual(['', 'SI/12']);
  });

  it('does not say there is nothing while it is still looking', async () => {
    const user = userEvent.setup();
    renderPage(<Picker />);

    await user.click(box());
    await user.type(box(), 'zzz');

    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(await screen.findByText('Nothing matches that.')).toBeTruthy();
  });

  it('names the one it was given, however old', async () => {
    renderPage(<Picker start="old" chosen={old} />);

    await waitFor(() => expect(box().value).toBe('SI/12'));
  });
});
