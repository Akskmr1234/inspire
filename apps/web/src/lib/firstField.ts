/** The boxes a line of text or a figure is typed into: not a date, a tick or a picker. */
const TYPED =
  'input:not([type]), input[type="text"], input[type="search"], input[type="number"], input[type="tel"], input[type="email"], input[type="password"], textarea';

/**
 * Where the cursor starts in a window that has not said for itself.
 *
 * The box a scanner types into, where there is one, or else the first box to type in.
 * Never a button: left to itself a window puts the cursor on the first thing it can,
 * which is the cross that closes it - and a scanner is a keyboard that ends each code
 * with Enter, so the first scan into a new bill asked whether to close it. Nor a picker,
 * whose list opens when it is entered, over a window nobody has read yet.
 *
 * A touch screen's window takes the cursor itself: a box in it would bring the keyboard
 * up over half of it.
 */
export function focusFirstField(event: Event): void {
  const opened = event.currentTarget;
  if (!(opened instanceof HTMLElement)) return;

  event.preventDefault();

  const typed = window.matchMedia?.('(pointer: coarse)').matches
    ? undefined
    : [
        ...opened.querySelectorAll<HTMLInputElement>(
          '[data-shortcut="scan"] input, input.field-barcode',
        ),
        ...opened.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(TYPED),
      ].find(
        (box) =>
          !box.disabled && !box.readOnly && box.getAttribute('role') !== 'combobox',
      );

  (typed ?? opened).focus({ preventScroll: true });
}
