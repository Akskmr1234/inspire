import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { setMatchingMedia } from '@/test/setup';
import { renderPage } from '@/test/renderPage';
import { MasterFrame, MasterField } from '@/components/MasterFrame';
import { ApiError } from '@/lib/api';

/*
  What the masters are for is the list. The fields that add to one used to sit above
  it permanently — seven of them on the customer master — so the thing being read
  was read through whatever the form left over. They live in a dialog now, and these
  are the parts of that move that would be silently wrong rather than visibly broken:
  a form still on the page, a dialog that outlives the record it created, or one that
  closes over the message explaining why it failed.
*/

vi.mock('@/lib/grid', () => ({
  fetchGridLayout: vi.fn(async () => null),
  saveGridLayout: vi.fn(async () => undefined),
  resetGridLayout: vi.fn(async () => undefined),
}));

interface Row {
  readonly id: string;
  readonly code: string;
}

const rows: readonly Row[] = [
  { id: '1', code: 'C-001' },
  { id: '2', code: 'C-002' },
];

/** A master whose add form is one field and a button, standing in for six real ones. */
function frame(create: () => Promise<void> = async () => undefined) {
  return (
    <MasterFrame<Row>
      right="sales:customer"
      title="Customers"
      addTitle="New customer"
      queryKey="test-customers"
      fetchRows={async () => rows}
      columns={() => [
        { key: 'code', header: 'Code', value: (row) => row.code },
        {
          key: 'actions',
          header: '',
          value: () => '',
          render: (row) => <button type="button">Edit {row.code}</button>,
        },
      ]}
      rowKey={(row) => row.id}
      addForm={(run, busy) => (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            run(create);
          }}
        >
          <MasterField label="Code" value="" onChange={() => undefined} />
          <div className="form-actions">
            <button type="submit" disabled={busy}>
              Add
            </button>
          </div>
        </form>
      )}
    />
  );
}

beforeEach(() => {
  // Desktop, so the grid renders as a table rather than as cards.
  setMatchingMedia();
});

describe('the add form', () => {
  it('is not on the page until it is asked for', async () => {
    renderPage(frame(async () => undefined));

    await waitFor(() => expect(screen.getByText('C-001')).toBeTruthy());

    // The whole content area is the list. Nothing of the form is taking room from
    // it — not the fields, and not a row holding a lone submit button either.
    expect(screen.queryByLabelText('Code')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens in a dialog from the button beside the title', async () => {
    const user = userEvent.setup();
    renderPage(frame(async () => undefined));

    await waitFor(() => expect(screen.getByText('C-001')).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'New customer' }));

    const dialog = screen.getByRole('dialog');

    /*
      Modal is asserted by what it does, not by the hint it used to carry. The
      dialog used to say `aria-modal="true"`, which asks a screen reader to ignore
      the page behind it; Radix instead marks the page behind it hidden, which takes
      it out of the accessibility tree whether or not the reader honours the hint.
      The stronger of the two, so the test follows it.
    */
    const behind = [...document.body.children].filter(
      (element) => !element.contains(dialog),
    );

    expect(behind.length).toBeGreaterThan(0);
    expect(
      behind.every((element) => element.getAttribute('aria-hidden') === 'true'),
    ).toBe(true);

    expect(dialog.getAttribute('aria-labelledby')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
  });

  it('closes once the record is created, since the list behind it now says so', async () => {
    const user = userEvent.setup();
    renderPage(frame(async () => undefined));

    await waitFor(() => expect(screen.getByText('C-001')).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'New customer' }));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    // Saving asks first.
    expect(screen.getByRole('alertdialog').textContent).toContain('Do you want to save?');
    await user.click(screen.getByRole('button', { name: 'Yes' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('stays open on a refusal, with the reason in front of the fields', async () => {
    const user = userEvent.setup();
    const refuse = async (): Promise<void> => {
      throw new ApiError(409, 'Master.CodeTaken', 'That code is already in use.');
    };

    renderPage(frame(refuse));

    await waitFor(() => expect(screen.getByText('C-001')).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'New customer' }));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    // Saving asks first.
    expect(screen.getByRole('alertdialog').textContent).toContain('Do you want to save?');
    await user.click(screen.getByRole('button', { name: 'Yes' }));

    // Behind the dialog the message would be unreadable, and closing the dialog to
    // show it would take the fields away from the person about to correct them.
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());

    const dialog = screen.getByRole('dialog');

    expect(dialog.textContent).toContain('That code is already in use.');
    expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
  });

  it('is dismissed by Escape, like every other dialog here, once that is confirmed', async () => {
    const user = userEvent.setup();
    renderPage(frame(async () => undefined));

    await waitFor(() => expect(screen.getByText('C-001')).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'New customer' }));
    await user.keyboard('{Escape}');

    // "Do you want to close?" - No keeps the form, Yes closes it.
    expect(screen.getByRole('alertdialog').textContent).toContain(
      'Do you want to close?',
    );
    await user.click(screen.getByRole('button', { name: 'No' }));
    expect(screen.getByRole('dialog')).toBeTruthy();

    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('has a Cancel beside the save button, which asks before closing', async () => {
    const user = userEvent.setup();
    renderPage(frame(async () => undefined));

    await waitFor(() => expect(screen.getByText('C-001')).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'New customer' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));

    expect(screen.getByRole('alertdialog').textContent).toContain(
      'Do you want to close?',
    );
    await user.click(screen.getByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

/*
  A button the server is going to refuse is worse than none: the form is filled in before
  the refusal is read.
*/
describe('what the role may do with it', () => {
  it.each([
    ['look at it', ['sales:customer:view'], false, false],
    ['add to it', ['sales:customer:view', 'sales:customer:create'], true, false],
    ['correct it', ['sales:customer:view', 'sales:customer:edit'], false, true],
  ])('is all that somebody who may %s is offered', async (_, rights, adds, edits) => {
    renderPage(frame(), '/', rights);

    await waitFor(() => expect(screen.getByText('C-001')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'New customer' }) !== null).toBe(adds);
    expect(screen.queryByRole('button', { name: 'Edit C-001' }) !== null).toBe(edits);
  });
});
