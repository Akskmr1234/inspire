import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';

/*
  A screen's title and the line describing it, carried by the application bar
  rather than by the screen itself.

  The bar is on every page already and is half empty — a wordmark at one edge and
  three switches at the other. Naming the screen again underneath it spent a whole
  row of the content area saying what the highlighted menu entry and the bar could
  say between them, and that row came out of the list: on a laptop it is the
  difference between eleven rows of a stock ledger and fourteen.

  The heading is moved with a portal rather than by lifting the text into a store
  the shell reads. A screen keeps naming itself where it is rendered, in one place
  with its subtitle and the controls belonging beside it, and there is no window
  during a navigation where the bar shows the departed screen's name because the
  arriving one has not registered yet.
*/

/** The bar's offer to the screens below it. */
interface HeadingSlot {
  /** Where a heading is rendered, or null when there is no shell around it. */
  readonly element: HTMLElement | null;
  /** Marks the slot as filled for as long as a heading is mounted. */
  readonly occupy: () => () => void;
}

const HeadingSlotContext = createContext<HeadingSlot | null>(null);

export const HeadingSlotProvider = HeadingSlotContext.Provider;

/**
 * The shell's half of the arrangement: the node headings are portalled into, and
 * whether one is currently there.
 *
 * `occupied` exists so the bar can drop the wordmark it shows on a narrow screen
 * once a screen has claimed the space. Counted rather than a flag, because a
 * navigation mounts the incoming screen before unmounting the outgoing one and a
 * flag would be switched off by the departing heading a moment after the arriving
 * one switched it on.
 */
export function useHeadingSlot(): {
  readonly slot: HeadingSlot;
  readonly setElement: (element: HTMLElement | null) => void;
  readonly occupied: boolean;
} {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [count, setCount] = useState(0);

  const occupy = useCallback(() => {
    setCount((value) => value + 1);
    return () => setCount((value) => value - 1);
  }, []);

  const slot = useMemo(() => ({ element, occupy }), [element, occupy]);

  return { slot, setElement, occupied: count > 0 };
}

/**
 * Whether the screen is a phone's. Below 640px the bar is taken up by the menu, the
 * search and the firm and branch switches, and a heading sent there is cut off - its
 * buttons with it - so on a phone the heading stays at the top of the page.
 */
const PHONE = '(max-width: 639px)';

function usePhone(): boolean {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches);

  useEffect(() => {
    const query = window.matchMedia(PHONE);
    const onChange = (event: MediaQueryListEvent): void => setPhone(event.matches);

    setPhone(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  return phone;
}

/**
 * One screen's heading.
 *
 * Rendered into the application bar where there is one, and in place where there is
 * not — a screen mounted on its own in a test still says what it is, and the
 * fallback is what the print copy below is modelled on.
 */
export function PageHeading({
  title,
  subtitle,
  actions,
}: {
  readonly title: string;
  /** A line beside the title, for a period or a scope the title cannot carry. */
  readonly subtitle?: string | undefined;
  /** The one or two controls that belong with the title rather than with the body. */
  readonly actions?: React.ReactNode;
}): React.JSX.Element {
  const slot = useContext(HeadingSlotContext);
  const phone = usePhone();
  const element = slot?.element ?? null;
  const occupy = slot?.occupy;

  useEffect(() => {
    if (!element || !occupy) {
      return;
    }

    return occupy();
  }, [element, occupy]);

  // On a phone the heading - and the buttons beside it, such as New user - stays in
  // the page, where there is room for it; the bar still counts as taken, so the
  // shell does not put its wordmark back in the space the switches need.
  const inBar = element !== null && !phone;
  const hasSubtitle = subtitle !== undefined && subtitle !== '';

  const heading = (
    <>
      {/*
        Title and subtitle side by side once there is room for them. Stacked in a
        56px bar they fit, but only just, and on a phone the subtitle is a period
        that reads perfectly well under the name.
      */}
      <div className={inBar ? 'topbar-heading' : 'min-w-0'}>
        {/* By its own letters: a product's English name on an Arabic screen is cut at its
            end, where there is no room for it, and not at the code it starts with. */}
        <h1 dir="auto" className={inBar ? 'topbar-title' : 'page-title'}>
          {title}
        </h1>
        {hasSubtitle && (
          <p className={inBar ? 'topbar-subtitle' : 'page-subtitle mt-0.5'}>{subtitle}</p>
        )}
      </div>
      {/*
        Grouped rather than loose: `.page-header` justifies its children apart, which
        would leave two buttons at opposite ends of the row with the heading between them.
        In the bar they stay on its one line and the title gives way, down to the share it
        always keeps (`.topbar-heading`); on the page they go on to the next.
      */}
      {actions && (
        <div
          className={clsx(
            'flex items-center gap-2',
            inBar ? 'shrink-0' : 'min-w-0 flex-wrap',
          )}
        >
          {actions}
        </div>
      )}
    </>
  );

  if (!inBar) {
    return <header className="page-header">{heading}</header>;
  }

  return (
    <>
      {createPortal(heading, element)}

      {/*
        The bar is `no-print`, so without this a trial balance would reach the
        auditor as a page of figures with nothing on it saying which report they
        are. Hidden on screen, where the bar is already carrying it.

        The class alone, never the `hidden` attribute. Tailwind's preflight sets
        `[hidden] { display: none !important }` in `@layer base`, and an important
        declaration in a layer beats an important declaration in none — the cascade
        reverses layer order for important — so `.print-only`'s print rule could
        never win against the attribute, and the sheet printed with no heading at
        all. The attribute was there to keep `space-y` from spending a gap on an
        invisible element, which this version of Tailwind does not do anyway: it
        spaces with `> :not(:last-child) { margin-block-end }`, and an element with
        no box has no margin to give.
      */}
      <header className="print-only">
        <h1 className="page-title">{title}</h1>
        {hasSubtitle && <p className="page-subtitle mt-0.5">{subtitle}</p>}
      </header>
    </>
  );
}
