import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { NavLink } from 'react-router-dom';
import { iconFor } from '@/components/icons';
import { labelFor, type MenuEntry } from '@/lib/menu';
import { DEFAULT_SIDEBAR } from '@/lib/themes';
import { useSession } from '@/stores/session';

/*
  The panel a main menu entry opens beside the sidebar when pointed at.

  Inventory, Sales or Reports holds a dozen screens under three or four headings. Folded,
  the sidebar shows only the section's name; pointing at it lays every heading and every
  screen under it out in columns to the right, each a link, so a screen two levels down
  is one movement and one click away without unfolding anything.

  Only for a pointer that hovers - a mouse or trackpad. A finger has no hover: on a phone
  or tablet the sections still open as they always have, and beside a folded sidebar a tap
  opens the panel and a tap anywhere else puts it away.
*/

/** Where the panel opens: beside the entry pointed at. */
export interface FlyoutAnchor {
  /** The menu entry's code. */
  readonly code: string;
  /** The entry's top edge, in the viewport. */
  readonly top: number;
  /** The sidebar's edge the panel opens from, in the viewport, measured from the reading start. */
  readonly edge: number;
}

/** How long the pointer rests on an entry before its panel opens, so passing over does nothing. */
const OPEN_AFTER_MS = 140;

/** Moving from one entry to the next once a panel is open: quicker, it is already wanted. */
const SWITCH_AFTER_MS = 70;

/** How long the panel waits once the pointer leaves - long enough to cross into it. */
const CLOSE_AFTER_MS = 240;

function canHover(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches
  );
}

/**
 * Handlers for a mouse coming and going, and no others. A browser follows a finger's tap
 * with a mouse's events made up for old pages, and the last of them - the mouse leaving -
 * put away the panel the tap had just opened.
 */
export function onMouse<T extends Element>(
  enter: (element: T) => void,
  leave: () => void,
): {
  readonly onPointerEnter: (event: React.PointerEvent<T>) => void;
  readonly onPointerLeave: (event: React.PointerEvent<T>) => void;
} {
  return {
    onPointerEnter: (event) => {
      if (event.pointerType === 'mouse') enter(event.currentTarget);
    },
    onPointerLeave: (event) => {
      if (event.pointerType === 'mouse') leave();
    },
  };
}

/** The panel's state and the handlers the sidebar's entries and the panel itself call. */
export function useNavFlyout(): {
  readonly anchor: FlyoutAnchor | null;
  readonly hover: (code: string, element: HTMLElement) => void;
  /** Opens at once, without waiting and with or without a hovering pointer: a click. */
  readonly show: (code: string, element: HTMLElement) => void;
  readonly leave: () => void;
  readonly keep: () => void;
  readonly close: () => void;
} {
  const [anchor, setAnchor] = useState<FlyoutAnchor | null>(null);
  const opening = useRef<number | undefined>(undefined);
  const closing = useRef<number | undefined>(undefined);
  const shown = useRef(false);
  shown.current = anchor !== null;

  const keep = useCallback((): void => window.clearTimeout(closing.current), []);

  const close = useCallback((): void => {
    window.clearTimeout(opening.current);
    window.clearTimeout(closing.current);
    setAnchor(null);
  }, []);

  const place = useCallback((code: string, element: HTMLElement): void => {
    const row = element.getBoundingClientRect();
    const sidebar = element.closest('.app-sidebar')?.getBoundingClientRect() ?? row;
    const rtl = document.documentElement.dir === 'rtl';

    setAnchor({
      code,
      top: row.top,
      edge: rtl ? window.innerWidth - sidebar.left : sidebar.right,
    });
  }, []);

  const hover = useCallback(
    (code: string, element: HTMLElement): void => {
      if (!canHover()) return;

      window.clearTimeout(closing.current);
      window.clearTimeout(opening.current);

      opening.current = window.setTimeout(
        () => place(code, element),
        shown.current ? SWITCH_AFTER_MS : OPEN_AFTER_MS,
      );
    },
    [place],
  );

  const show = useCallback(
    (code: string, element: HTMLElement): void => {
      window.clearTimeout(closing.current);
      window.clearTimeout(opening.current);
      place(code, element);
    },
    [place],
  );

  const leave = useCallback((): void => {
    window.clearTimeout(opening.current);
    window.clearTimeout(closing.current);
    closing.current = window.setTimeout(() => setAnchor(null), CLOSE_AFTER_MS);
  }, []);

  // Escape puts it away, as it does every other panel, and so does a press on anything but
  // the panel and the sections themselves: a finger cannot move off it as a mouse does.
  useEffect(() => {
    if (!anchor) return;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close();
    };
    const onPress = (event: PointerEvent): void => {
      const pressed = event.target instanceof Element ? event.target : null;
      if (!pressed?.closest('.nav-flyout, .nav-group')) close();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPress);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPress);
    };
  }, [anchor, close]);

  useEffect(
    () => () => {
      window.clearTimeout(opening.current);
      window.clearTimeout(closing.current);
    },
    [],
  );

  return { anchor, hover, show, leave, keep, close };
}

/** One column of the panel: a heading and the screens under it. */
interface Column {
  readonly key: string;
  readonly title: string | null;
  readonly links: readonly { readonly entry: MenuEntry; readonly group: string | null }[];
}

/**
 * The section's entries as columns: the screens directly under it first, then one column
 * per heading, with anything nested deeper under its own small title inside that column.
 */
function columnsOf(entry: MenuEntry, language: string): Column[] {
  const direct = entry.children.filter((child) => child.route);
  const columns: Column[] = [];

  if (direct.length > 0) {
    columns.push({
      key: `${entry.code}:direct`,
      title: null,
      links: direct.map((child) => ({ entry: child, group: null })),
    });
  }

  const linksUnder = (
    heading: MenuEntry,
    group: string | null,
  ): { entry: MenuEntry; group: string | null }[] =>
    heading.children.flatMap((child) =>
      child.route
        ? [{ entry: child, group }]
        : linksUnder(child, labelFor(child, language)),
    );

  for (const heading of entry.children.filter((child) => !child.route)) {
    columns.push({
      key: heading.code,
      title: labelFor(heading, language),
      links: linksUnder(heading, null),
    });
  }

  return columns.filter((column) => column.links.length > 0);
}

/** The panel itself, beside the sidebar, outside it so nothing clips it. */
export function NavFlyout({
  entry,
  anchor,
  language,
  onKeep,
  onLeave,
  onNavigate,
}: {
  readonly entry: MenuEntry;
  readonly anchor: FlyoutAnchor;
  readonly language: string;
  readonly onKeep: () => void;
  readonly onLeave: () => void;
  readonly onNavigate: () => void;
}): React.JSX.Element {
  const panel = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(anchor.top);
  const columns = columnsOf(entry, language);
  const label = labelFor(entry, language);
  // Coloured as the side menu is: it is the same menu, opened out beside it.
  const sidebar = useSession((state) => state.sidebar);

  // Level with the entry where it fits; nudged up where it would run off the bottom.
  useLayoutEffect(() => {
    const height = panel.current?.offsetHeight ?? 0;
    setTop(Math.max(8, Math.min(anchor.top - 8, window.innerHeight - height - 8)));
  }, [anchor.top, entry.code]);

  return createPortal(
    <nav
      ref={panel}
      aria-label={label}
      className="nav-flyout"
      data-sidebar={sidebar ?? DEFAULT_SIDEBAR}
      style={{
        top,
        insetInlineStart: anchor.edge + 8,
        gridTemplateColumns: `repeat(${Math.max(1, Math.min(3, columns.length))}, minmax(11rem, 1fr))`,
      }}
      {...onMouse(onKeep, onLeave)}
    >
      <p className="nav-flyout-title">{label}</p>
      {columns.map((column) => (
        <div key={column.key} className="min-w-0 space-y-0.5">
          {column.title && <p className="nav-flyout-heading">{column.title}</p>}
          {column.links.map(({ entry: link, group }, index) => {
            const Icon = iconFor(link.icon, link.route);
            const previous = column.links[index - 1]?.group ?? null;

            return (
              <div key={link.id}>
                {group && group !== previous && (
                  <p className="nav-flyout-subheading">{group}</p>
                )}
                <NavLink
                  to={link.route!}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    isActive
                      ? 'nav-flyout-link nav-flyout-link-active'
                      : 'nav-flyout-link'
                  }
                >
                  <Icon />
                  <span className="truncate">{labelFor(link, language)}</span>
                </NavLink>
              </div>
            );
          })}
        </div>
      ))}
    </nav>,
    document.body,
  );
}
