import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { Modal, ModalButton } from '@/components/Modal';

/*
  The focus handling is Radix's now rather than a hundred lines of our own, and these
  are here so that stays true. Every one of them is behaviour a keyboard user cannot
  work without and a mouse user never notices, which is exactly the kind that gets
  quietly switched off — a stray `modal={false}`, a portal moved, a `Dialog.Title`
  dropped because it looked redundant beside the heading.
*/

function open(onClose = vi.fn()): { readonly onClose: ReturnType<typeof vi.fn> } {
  render(
    <Modal title="New customer" onClose={onClose}>
      <input aria-label="Name" />
      <button type="button">Add</button>
    </Modal>,
  );

  return { onClose };
}

describe('a dialog', () => {
  it('names itself from its own title, rather than repeating it in a label', () => {
    open();

    const dialog = screen.getByRole('dialog');
    const labelledBy = dialog.getAttribute('aria-labelledby');

    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy ?? '')?.textContent).toBe('New customer');
  });

  it('takes the page behind it out of the accessibility tree', () => {
    open();

    const dialog = screen.getByRole('dialog');
    const behind = [...document.body.children].filter(
      (element) => !element.contains(dialog),
    );

    expect(behind.length).toBeGreaterThan(0);
    expect(
      behind.every((element) => element.getAttribute('aria-hidden') === 'true'),
    ).toBe(true);
  });

  it('moves focus into itself, so the first Tab is inside and not behind', async () => {
    open();

    await waitFor(() => {
      expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    });
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    const { onClose } = open();

    await user.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalled();
  });

  it('closes from the button that says it does', async () => {
    const user = userEvent.setup();
    const { onClose } = open();

    await user.click(screen.getByRole('button', { name: 'Close' }));

    expect(onClose).toHaveBeenCalled();
  });

  it('stays open when clicked outside the dialog', async () => {
    const user = userEvent.setup();
    const { onClose } = open();

    // Radix attaches its outside-pointerdown listener on a zero-delay timer after mount.
    await new Promise((resolve) => setTimeout(resolve, 0));

    const dialog = screen.getByRole('dialog');
    const overlay = dialog.parentElement?.previousElementSibling;

    expect(overlay).toBeTruthy();

    if (overlay) {
      await user.click(overlay);
      await user.pointer({ keys: '[MouseRight]', target: overlay });
    }

    expect(onClose).not.toHaveBeenCalled();
  });

  it('cycles Tab within itself rather than walking into the page behind', async () => {
    const user = userEvent.setup();
    open();

    const dialog = screen.getByRole('dialog');

    for (let press = 0; press < 6; press += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });

  /*
    jsdom lays nothing out, so this pins the rule rather than the pixels. The body is
    a column that scrolls; a child with \`overflow\` set has no automatic minimum
    height, so without this the line table's sideways scroller was squeezed to zero
    the moment a purchase was taller than the dialog, and its product row hid under
    the Add line button.
  */
  it('never lets its content shrink to fit, so a tall document scrolls instead', () => {
    open();

    const body = screen.getByRole('dialog').querySelector('.overflow-y-auto');

    expect(body?.className).toContain('[&>*]:shrink-0');
  });

  it('asks about its own Add and Cancel, not the window it was opened from', async () => {
    const user = userEvent.setup();
    const added = vi.fn();
    const closedInner = vi.fn();
    const closedOuter = vi.fn();

    function Product(): React.JSX.Element {
      const [adding, setAdding] = useState(true);
      return (
        <Modal title="New product" onClose={closedOuter}>
          <form onSubmit={(event) => event.preventDefault()}>
            <input aria-label="Description" />
            <div className="form-actions">
              <button type="button">Cancel</button>
              <button type="submit">Save</button>
            </div>
          </form>
          {adding && (
            <Modal
              title="New category"
              size="form"
              onClose={() => {
                closedInner();
                setAdding(false);
              }}
            >
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  added();
                }}
              >
                <input aria-label="Name" />
                <div className="form-actions">
                  <button type="button">Cancel</button>
                  <button type="submit">Add</button>
                </div>
              </form>
            </Modal>
          )}
        </Modal>
      );
    }

    render(<Product />);
    const category = (): HTMLElement =>
      screen.getByRole('dialog', { name: 'New category' });

    // Add: the category window asks, and saving goes through on yes.
    await user.type(within(category()).getByLabelText('Name'), 'Paper');
    await user.click(within(category()).getByRole('button', { name: 'Add' }));
    await user.click(within(category()).getByRole('button', { name: 'Yes' }));
    expect(added).toHaveBeenCalledTimes(1);

    // Cancel: the category window asks to close, and only it closes.
    await user.click(within(category()).getByRole('button', { name: 'Cancel' }));
    await user.click(within(category()).getByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(closedInner).toHaveBeenCalledTimes(1));
    expect(closedOuter).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'New product' })).toBeTruthy();
  });
});

describe('a window that shows a document', () => {
  it('prints from its button without asking whether to save', async () => {
    const user = userEvent.setup();
    const print = vi.fn();
    render(
      <Modal title="SL/2026/0042" onClose={vi.fn()}>
        <ModalButton onClick={print} shortcut="print">
          Print
        </ModalButton>
      </Modal>,
    );

    const button = screen.getByRole('button', { name: /^Print/ });
    // What Ctrl+P presses.
    expect(button.getAttribute('data-shortcut')).toBe('print');

    await user.click(button);
    expect(print).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull();
  });

  it('closes without asking, for there is nothing in it to lose', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Modal title="SL/2026/0042" onClose={onClose}>
        <ModalButton onClick={vi.fn()} shortcut="print">
          Print
        </ModalButton>
      </Modal>,
    );

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });
});
