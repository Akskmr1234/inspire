import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import {
  IconCheck,
  IconColumns,
  IconDotsVertical,
  IconDownload,
  IconLayers,
  IconLock,
  IconPlus,
  IconRefresh,
} from '@/components/icons';
import { SearchSelect } from '@/components/SearchSelect';
import { PrintedScope } from '@/components/PrintedScope';
import { asCaption, readFilters, type PrintedFilter } from '@/lib/printedFilters';
import { useMayTakeAway } from '@/lib/rights';
import { failureText } from '@/lib/api';
import { usePrinting } from '@/lib/usePrinting';
import { useSession } from '@/stores/session';
import { useSettings } from '@/stores/settings';
import { fetchGridLayout, resetGridLayout, saveGridLayout } from '@/lib/grid';
import { shortcutFor, shortcutProps } from '@/lib/shortcuts';

/**
 * One column of a grid.
 *
 * `value` returns what the cell holds; `render` decides how it looks. They are
 * separate because sorting, searching and export all need the value and none of them
 * can do anything useful with a React element - a column rendering a coloured badge
 * still has to sort and export as the word behind it.
 */
export interface GridColumn<TRow> {
  readonly key: string;
  readonly header: string;
  /** The underlying value, used for sorting, searching, and export. */
  readonly value: (row: TRow) => string | number | null;
  /** How the cell is drawn. Defaults to the value. */
  readonly render?: (row: TRow) => React.ReactNode;
  /** Right-aligns and uses tabular figures, for money and quantities. */
  readonly numeric?: boolean;
  /** Hidden until a user turns it on. */
  readonly hiddenByDefault?: boolean;
  /**
   * Given whatever width the other columns leave.
   *
   * For the one column carrying prose — a product description, a narration. Without
   * it every column shares the table's width equally, so a forty-character
   * description is wrapped to three lines beside a column holding "EA".
   */
  readonly wide?: boolean;
  /**
   * Dropped where the grid draws cards rather than a table.
   *
   * For an action the card already offers another way: every list here leads its
   * card with the identifying column, which is the link into the record, so a
   * button captioned "Open" beneath it is the same action twice and a row of
   * height on the screen that can least afford one.
   */
  readonly hideOnNarrow?: boolean;
  /**
   * Its turn to step aside when the list is wider than the screen: 1 goes first, and a
   * column without a turn always stays.
   *
   * A sales list has a dozen columns and a laptop has room for nine, so the total and
   * the status - the last two, and the two people look for - stood off the edge of the
   * screen while the time of the sale did not. It is still searched and still exported,
   * and ticked in the column picker it stays put and the list scrolls.
   */
  readonly yields?: number;
  /**
   * A `module:resource:verb` code the user must hold to see this column at all.
   *
   * The specification's role-based column visibility. Unlike hiding a column, this is
   * not a preference the user can override — though it is still a courtesy rather
   * than a security boundary, since the row was already sent to the browser. Genuinely
   * sensitive fields must be left out of the response, not merely out of the table.
   */
  readonly requiredPermission?: string;
}

/** Where a server-paged grid stands, and how to ask it for another page. */
export interface GridPaging {
  readonly page: number;
  readonly pageSize: number;
  readonly totalCount: number;
  readonly totalPages: number;
  readonly onPageChange: (page: number) => void;
}

/**
 * The data grid.
 *
 * Sorting, searching and column arrangement happen in the browser, which is the right
 * call for the lists this began with — a chart of accounts is a few hundred rows — and
 * makes typing in the search box instant rather than a round trip per keystroke.
 *
 * A list that outgrows the browser passes `paging`, and the grid then draws a pager and
 * says plainly that it is showing one page of a longer list. Sorting and the search box
 * are withdrawn in that mode rather than left working on the page in hand: a search that
 * quietly looked at fifty rows out of four thousand would answer "no such invoice" about
 * an invoice that exists, which is worse than not offering the box. The screen owns the
 * filters instead, because only the server can apply them to the whole list.
 *
 * Everything else — column picking, ordering, freezing, saved layouts, CSV export of
 * what is on screen — works the same either way.
 */
export function DataGrid<TRow>({
  gridKey,
  rows,
  columns,
  rowKey,
  emptyMessage,
  filters,
  actions,
  paging,
  pageSize,
  hideSearch = false,
  onVisibleColumnsChange,
}: {
  /** Identifies the grid, so a user's arrangement is remembered against it. */
  readonly gridKey: string;
  readonly rows: readonly TRow[];
  readonly columns: readonly GridColumn<TRow>[];
  readonly rowKey: (row: TRow) => string;
  readonly emptyMessage?: string;
  /**
   * A screen's own filters, for the ones with too few to earn a filter bar.
   *
   * A master has one — include withdrawn — and a bar of its own for it costs the
   * list a strip of the screen to hold a single checkbox. Beside the search box is
   * also where somebody narrowing a list looks for it.
   */
  readonly filters?: React.ReactNode;
  /**
   * What the screen does to the list rather than to a row of it — in practice the
   * button that opens its add form.
   *
   * It leads the toolbar's own controls rather than sitting up in the application
   * bar. Adding to a list is something you do while looking at the list, and the
   * hand that reaches for the column picker or the export is the one that reaches
   * for this.
   */
  readonly actions?: React.ReactNode;
  /** Supplied when the server holds the list and this is one page of it. */
  readonly paging?: GridPaging;
  /**
   * Withdraws the grid's own search box.
   *
   * For the screens that search on the server: two search boxes a hand's width
   * apart, narrowing the same list by different rules, is one more than anybody can
   * use. The screen's own box is the one that reaches the whole master.
   */
  readonly hideSearch?: boolean;
  /**
   * How many rows a page holds when the grid is paging itself.
   *
   * Defaults to whatever the installation is set to. A grid that is genuinely short
   * — a document's own lines — passes `0` to draw everything on one page.
   */
  readonly pageSize?: number;
  /**
   * Told which columns are on screen, by key, whenever that changes.
   *
   * For a report that adds its rows up to the columns being looked at: hide a
   * column and the rows that differed only in it become one.
   */
  readonly onVisibleColumnsChange?: (keys: readonly string[]) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { can } = useSession();
  const mayTakeAway = useMayTakeAway();
  const narrow = useIsNarrow();
  const settingsPageSize = useSettings((state) => state.pageSize);

  const [search, setSearch] = useState('');
  const [clientPage, setClientPage] = useState(1);
  const [columnSearch, setColumnSearch] = useState<Record<string, string>>({});
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDescending, setSortDescending] = useState(false);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [order, setOrder] = useState<readonly string[]>([]);
  const [frozen, setFrozen] = useState(0);
  const [widths, setWidths] = useState<Readonly<Record<string, number>>>({});
  const [showPicker, setShowPicker] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** Held while the arrangement is being written, so it cannot be written twice. */
  const [saving, setSaving] = useState(false);
  /**
   * Whether the arrangement is kept and shut.
   *
   * A grid somebody has arranged and saved is finished being arranged, and leaving
   * the picker a click away means the next stray click reorders a list that was
   * deliberately set. Locked once a layout is saved and once a saved one is loaded;
   * Edit layout is what opens it again.
   */
  const [locked, setLocked] = useState(false);

  // Columns the user is not entitled to never enter the arrangement at all, so they
  // cannot be turned on from the picker or restored by a stale saved layout.
  const permitted = useMemo(
    () =>
      columns.filter(
        (column) => !column.requiredPermission || can(column.requiredPermission),
      ),
    [columns, can],
  );

  // Applied once on mount. A layout saved when the grid had different columns is
  // reconciled rather than trusted: unknown keys are dropped and new columns appear
  // at the end, so a release that adds a column does not leave it invisible to
  // everybody who had already arranged the grid.
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const state = await fetchGridLayout(gridKey).catch(() => null);

      if (cancelled || !state) {
        return;
      }

      const known = new Set(permitted.map((column) => column.key));

      if (state.order) {
        setOrder(state.order.filter((key) => known.has(key)));
      }

      if (state.hidden) {
        setHidden(new Set(state.hidden.filter((key) => known.has(key))));
      }

      if (state.sortKey && known.has(state.sortKey)) {
        setSortKey(state.sortKey);
        setSortDescending(state.sortDescending ?? false);
      }

      if (typeof state.frozen === 'number') {
        setFrozen(state.frozen);
      }

      if (state.widths) {
        setWidths(
          Object.fromEntries(
            Object.entries(state.widths).filter(
              ([key, width]) => known.has(key) && Number.isFinite(width) && width > 0,
            ),
          ),
        );
      }

      // A layout came back, so this grid is one somebody arranged on purpose.
      setLocked(true);
    })();

    return () => {
      cancelled = true;
    };
    // Deliberately mount-only: re-reading the saved layout whenever the columns array
    // is rebuilt would overwrite whatever the user has just done to the grid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gridKey]);

  /**
   * The columns left out until somebody asks for them by name: the ones declared so, and
   * any with nothing in it from top to bottom. Six optional columns of blanks took the
   * width the customer's name and the total needed. Ticked in the picker, or arranged, a
   * column stands whatever it holds.
   */
  const resting = useMemo(
    () =>
      new Set(
        permitted
          .filter(
            (column, index) =>
              !order.includes(column.key) &&
              (column.hiddenByDefault || (index > 0 && holdsNothing(column, rows))),
          )
          .map((column) => column.key),
      ),
    [permitted, order, rows],
  );

  /** The columns the list has, whether or not this screen has the room to show them. */
  const chosen = useMemo(
    () =>
      arrange(permitted, order).filter(
        (column) => !hidden.has(column.key) && !resting.has(column.key),
      ),
    [permitted, order, hidden, resting],
  );

  // Joined, so the screen hears of a change of columns and not of every render.
  const chosenKeys = chosen.map((column) => column.key).join('\n');
  const announce = useRef(onVisibleColumnsChange);
  announce.current = onVisibleColumnsChange;

  useEffect(() => {
    announce.current?.(chosenKeys === '' ? [] : chosenKeys.split('\n'));
  }, [chosenKeys]);

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();

    const matches = rows.filter((row) => {
      // The global search leaves out the columns somebody has hidden: a row found by one
      // of those has nothing on screen to explain why it matched.
      const matchesGlobal =
        !needle ||
        chosen.some((column) =>
          String(column.value(row) ?? '')
            .toLowerCase()
            .includes(needle),
        );

      if (!matchesGlobal) {
        return false;
      }

      return Object.entries(columnSearch).every(([key, term]) => {
        if (!term.trim()) {
          return true;
        }

        const column = chosen.find((candidate) => candidate.key === key);

        return (
          !column ||
          String(column.value(row) ?? '')
            .toLowerCase()
            .includes(term.trim().toLowerCase())
        );
      });
    });

    const column = chosen.find((candidate) => candidate.key === sortKey);

    if (!column) {
      return matches;
    }

    // Copied before sorting: the rows belong to the caller, and sorting in place
    // would reorder their state behind their back.
    return [...matches].sort((left, right) => {
      const a = column.value(left);
      const b = column.value(right);

      // Blanks sort last whichever way the column is pointed, so turning a sort
      // around never fills the top of the screen with empty cells.
      if (a === null || a === '') {
        return b === null || b === '' ? 0 : 1;
      }

      if (b === null || b === '') {
        return -1;
      }

      const comparison =
        typeof a === 'number' && typeof b === 'number'
          ? a - b
          : String(a).localeCompare(String(b), undefined, { numeric: true });

      return sortDescending ? -comparison : comparison;
    });
  }, [rows, chosen, search, columnSearch, sortKey, sortDescending]);

  /*
    The grid pages itself when the server has not already.

    Every list in the application used to draw every row it held, however many that
    was, and said how many in one line of small type at the top of the toolbar. Two
    thousand rows of chart of accounts is a page nobody scrolls to the bottom of and
    a browser that stutters while they try. Paging in the browser costs nothing —
    the rows are already here — and gives the reader the same footer, with the same
    page numbers, as the lists the server pages.
  */
  const rowsPerPage = pageSize ?? settingsPageSize;
  const clientPaged = !paging && rowsPerPage > 0 && shown.length > rowsPerPage;
  const clientPages = clientPaged ? Math.ceil(shown.length / rowsPerPage) : 1;

  // Clamped rather than reset. Narrowing a search while on page nine should land on
  // the last page of what is left, not silently on a page that no longer exists.
  const currentClientPage = Math.min(Math.max(clientPage, 1), clientPages);

  // On paper there is no next page to turn to, so all of the list is printed.
  const printing = usePrinting();
  const visibleRows =
    clientPaged && !printing
      ? shown.slice(
          (currentClientPage - 1) * rowsPerPage,
          currentClientPage * rowsPerPage,
        )
      : shown;

  const tableBox = useRef<HTMLDivElement>(null);
  const yielding = useMemo(
    () =>
      chosen
        .filter((column) => column.yields !== undefined && !order.includes(column.key))
        .sort((one, other) => (one.yields ?? 0) - (other.yields ?? 0))
        .map((column) => column.key),
    [chosen, order],
  );
  const aside = useColumnsAside(tableBox, narrow ? NO_COLUMNS : yielding, visibleRows);

  // What narrows the list is in its boxes, which do not print: read as it goes to the
  // printer, so the sheet says which of the rows it has.
  const strip = useRef<HTMLDivElement>(null);
  const [narrowedBy, setNarrowedBy] = useState<readonly PrintedFilter[]>([]);

  useLayoutEffect(() => {
    if (printing) setNarrowedBy(readFilters(strip.current));
  }, [printing]);

  const printedFilters: readonly PrintedFilter[] = [
    { label: asCaption(t('grid.search')), value: search.trim() },
    ...narrowedBy,
    ...chosen.map((column) => ({
      label: column.header,
      value: columnSearch[column.key]?.trim() ?? '',
    })),
  ].filter((filter) => filter.value !== '');

  const visible = useMemo(
    () =>
      chosen.filter((column) => (narrow ? !column.hideOnNarrow : !aside.has(column.key))),
    [chosen, narrow, aside],
  );

  const toggleSort = (key: string): void => {
    // Withdrawn while the server holds the list: sorting the page in hand would put
    // the largest row on screen at the top of fifty and call it the largest of four
    // thousand.
    if (paging) {
      return;
    }

    if (sortKey === key) {
      setSortDescending((previous) => !previous);
    } else {
      setSortKey(key);
      setSortDescending(false);
    }
  };

  const toggleHidden = (key: string): void => {
    // A column hidden until asked for is shown by naming it in the order; taking it
    // out of the hidden set alone left it hidden, so it could never be switched on.
    if (resting.has(key) || aside.has(key)) {
      setOrder(
        arrange(permitted, order)
          .filter((column) => column.key === key || visible.includes(column))
          .map((column) => column.key),
      );
      setHidden((previous) => {
        const next = new Set(previous);
        next.delete(key);
        return next;
      });
      return;
    }

    setHidden((previous) => {
      const next = new Set(previous);

      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }

      return next;
    });
  };

  /** Puts a column at a numbered position among those shown, counting from one. */
  const moveTo = (key: string, position: number): void => {
    const current = visible.map((column) => column.key).filter((other) => other !== key);
    const target = Math.min(Math.max(Math.round(position) - 1, 0), current.length);

    setOrder([...current.slice(0, target), key, ...current.slice(target)]);
  };

  /** Sets a column's width in pixels, or lets it size itself again when blank. */
  const setWidth = (key: string, width: number | null): void =>
    setWidths((previous) => {
      const next = { ...previous };

      if (width === null || !Number.isFinite(width) || width <= 0) {
        delete next[key];
      } else {
        next[key] = Math.max(MIN_COLUMN_WIDTH, Math.round(width));
      }

      return next;
    });

  /**
   * Drags a column's edge to widen or narrow it. Measured from where the drag began,
   * and mirrored under Arabic, where the column's end edge is its left one.
   */
  const startResize = (key: string, event: React.PointerEvent<HTMLElement>): void => {
    event.preventDefault();
    event.stopPropagation();

    const cell = event.currentTarget.closest('th');
    const startX = event.clientX;
    const startWidth = cell?.getBoundingClientRect().width ?? widths[key] ?? 120;
    const direction = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;

    const onMove = (moved: PointerEvent): void =>
      setWidth(key, startWidth + (moved.clientX - startX) * direction);
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const move = (key: string, delta: number): void => {
    const current = visible.map((column) => column.key);
    const index = current.indexOf(key);
    const target = index + delta;

    if (index < 0 || target < 0 || target >= current.length) {
      return;
    }

    const next = [...current];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setOrder(next);
  };

  /** Says it was not kept, until the next try: left unsaid, it looks as though it was. */
  const notKept = (cause: unknown): void => {
    setSaved(null);
    setFailed(failureText(cause));
  };

  const persist = async (): Promise<void> => {
    setSaving(true);
    setFailed(null);

    try {
      await saveGridLayout(gridKey, {
        order: visible.map((column) => column.key),
        hidden: [...hidden],
        sortKey,
        sortDescending,
        frozen,
        widths,
      });
    } catch (cause) {
      notKept(cause);
      return;
    } finally {
      setSaving(false);
    }

    /*
      The picker closes on a save. Keeping the arrangement is the end of arranging
      it, and a panel of checkboxes left standing over the list afterwards invites
      the next click to be another column rather than the record somebody came for —
      the confirmation below says the arrangement is kept, and the list is what
      should be under it.
    */
    setShowPicker(false);
    setLocked(true);
    setSaved(t('grid.layoutSaved'));
    window.setTimeout(() => setSaved(null), 2000);
  };

  const restoreDefaults = async (): Promise<void> => {
    setFailed(null);
    try {
      await resetGridLayout(gridKey);
    } catch (cause) {
      notKept(cause);
      return;
    }
    setOrder([]);
    setHidden(new Set());
    setSortKey(null);
    setSortDescending(false);
    setFrozen(0);
    setWidths({});
    setColumnSearch({});
    // Nothing is kept any more, so there is nothing to keep shut.
    setLocked(false);
    setSaved(t('grid.layoutReset'));
    window.setTimeout(() => setSaved(null), 2000);
  };

  const exportCsv = (): void => {
    const escape = (raw: string): string =>
      // Quote anything holding a delimiter, a quote, or a newline, doubling internal
      // quotes. A ledger called "Smith, J" otherwise becomes two columns.
      /[",\n\r]/.test(raw) ? `"${raw.replaceAll('"', '""')}"` : raw;

    // A file has all the room it wants, so the columns this screen had none for are in
    // it; the column of buttons, which holds nothing, is not.
    const exported = chosen.filter((column) => column.header.trim() !== '');
    const lines = [
      exported.map((column) => escape(column.header)).join(','),
      ...shown.map((row) =>
        exported.map((column) => escape(String(column.value(row) ?? ''))).join(','),
      ),
    ];

    // A BOM, so Excel opens the file as UTF-8 rather than guessing at the code page
    // and turning every Arabic name into punctuation.
    const blob = new Blob([`﻿${lines.join('\r\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });

    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${gridKey}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3">
      {/*
        One row from `sm` up. On a phone the search leads and takes what width is
        left, the list's own button and the menu stay beside it, and the filters and
        the sort drop to a row of their own.

        It used to scroll sideways instead, so as not to push the list down — but
        what scrolled out of sight was the button that adds a record, on every
        master with a filter beside its search: the screen's one action was a
        swipe away and nothing said so.
      */}
      <PrintedScope filters={printedFilters} />
      {failed !== null && (
        <p role="alert" className="alert-error no-print text-sm">
          {t('grid.layoutNotKept', { reason: failed })}
        </p>
      )}
      <div className="no-print flex flex-wrap items-center gap-2">
        {!paging && !hideSearch && (
          <div className="relative order-1 min-w-[9rem] flex-1 sm:order-none sm:flex-none">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              className="pointer-events-none absolute inset-y-0 start-2.5 my-auto size-4 text-ink-subtle"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.6-3.6" />
            </svg>
            <input
              type="search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setClientPage(1);
              }}
              placeholder={t('grid.search')}
              aria-label={t('grid.search')}
              className="field-input-sm w-full ps-8 pe-6 sm:w-56"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setClientPage(1);
                }}
                className="absolute inset-y-0 end-1.5 my-auto grid size-5 place-items-center rounded text-ink-subtle hover:text-ink text-xs"
                aria-label={t('grid.clearSearch')}
              >
                ✕
              </button>
            )}
          </div>
        )}

        {(filters || (narrow && !paging)) && (
          <div
            ref={strip}
            className="grid-filters order-3 flex w-full flex-wrap items-center gap-2 sm:order-none sm:w-auto"
          >
            {filters}

            {/*
              Sorting lives in the column headers, and the card view has none — so
              without this a phone can search and export a list but never order it.
              Offered only where the headers are gone, and only where sorting applies
              at all: a server-paged grid sorts nothing on the client, for the same
              reason it hides the search box.
            */}
            {narrow && !paging && (
              <div className="grid-sort flex shrink-0 items-center gap-1.5">
                <SearchSelect
                  size="sm"
                  className="w-40"
                  label={t('grid.sortBy')}
                  placeholder={t('grid.sortNone')}
                  value={sortKey ?? ''}
                  onChange={(next) => {
                    setSortKey(next === '' ? null : next);
                    setSortDescending(false);
                  }}
                  options={visible
                    .filter((column) => column.header.trim() !== '')
                    .map((column) => ({ value: column.key, label: column.header }))}
                />

                {sortKey !== null && (
                  <GridButton
                    onClick={() => setSortDescending((value) => !value)}
                    label={t('grid.sortDirection')}
                  >
                    {sortDescending ? '▾' : '▴'}
                  </GridButton>
                )}
              </div>
            )}
          </div>
        )}

        {/*
          The controls, in two groups with a rule between them.

          Every list in the application carried the same six buttons in the same row
          as the button that adds a record, all outlined, all the same size, in the
          order they happened to be written in — so the one action that changes the
          data sat in a row of five that only rearrange the view of it, and no two
          screens agreed on where it was. The add button leads, filled; the view
          controls follow as one group, in one order, on every screen.
        */}
        <div className="order-2 ms-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1.5 sm:order-none">
          {saved && <span className="badge-success animate-pop">{saved}</span>}

          {actions}

          {actions && (
            <span aria-hidden="true" className="h-5 w-px bg-line max-sm:hidden" />
          )}

          {/*
            Every view control behind one button. The list's own action - the one
            that changes the data - is the only thing left standing beside the
            search; columns, layout, freezing and export are about how the list
            is looked at, and a row of five outlined buttons on every screen made
            the one that mattered hard to find.
          */}
          <Popover.Root open={showMenu} onOpenChange={setShowMenu}>
            <Popover.Trigger asChild>
              <button
                type="button"
                className={clsx(
                  'grid size-8 shrink-0 place-items-center rounded-lg border transition duration-150 max-sm:size-11',
                  showMenu || showPicker
                    ? 'border-brand-500 bg-brand-50 text-brand-700 shadow-xs dark:bg-brand-500/15 dark:text-brand-200'
                    : 'border-line bg-surface text-ink-muted hover:border-line-strong hover:bg-surface-3 hover:text-ink',
                )}
                title={t('grid.options')}
                aria-label={t('grid.options')}
              >
                <IconDotsVertical className="size-4" />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="end"
                sideOffset={4}
                className="animate-drop z-[70] w-56 rounded-xl border border-line bg-surface p-1.5 shadow-float ring-1 ring-black/5 dark:ring-white/10"
              >
                <div className="space-y-0.5">
                  {locked ? (
                    <MenuItem
                      icon={<IconColumns className="size-4" />}
                      title={t('grid.editLayoutHint')}
                      onClick={() => {
                        setShowMenu(false);
                        setLocked(false);
                        setShowPicker(true);
                      }}
                    >
                      {t('grid.editLayout')}
                    </MenuItem>
                  ) : (
                    <>
                      <MenuItem
                        icon={<IconColumns className="size-4" />}
                        title={t('grid.columnsHint')}
                        disabled={saving}
                        pressed={showPicker}
                        onClick={() => {
                          setShowMenu(false);
                          setShowPicker((value) => !value);
                        }}
                      >
                        {t('grid.columns')}
                      </MenuItem>
                      <MenuItem
                        icon={<IconLayers className="size-4" />}
                        title={t('grid.saveLayoutHint')}
                        disabled={saving}
                        onClick={() => {
                          setShowMenu(false);
                          void persist();
                        }}
                      >
                        {t('grid.saveLayout')}
                      </MenuItem>
                    </>
                  )}

                  {/* Freezing a column means nothing once the columns are gone. */}
                  {!narrow && (
                    <MenuItem
                      icon={<IconLock className="size-4" />}
                      title={t('grid.freezeHint')}
                      pressed={frozen > 0}
                      onClick={() => {
                        setShowMenu(false);
                        setFrozen((value) => (value === 0 ? 1 : 0));
                      }}
                    >
                      {frozen > 0 ? t('grid.unfreeze') : t('grid.freeze')}
                    </MenuItem>
                  )}

                  {mayTakeAway('export') && (
                    <MenuItem
                      icon={<IconDownload className="size-4" />}
                      title={t('grid.exportHint')}
                      onClick={() => {
                        setShowMenu(false);
                        exportCsv();
                      }}
                    >
                      {t('grid.exportCsv')}
                    </MenuItem>
                  )}

                  <div className="my-1 border-t border-line" />

                  <MenuItem
                    icon={<IconRefresh className="size-4" />}
                    title={t('grid.resetLayoutHint')}
                    danger
                    onClick={() => {
                      setShowMenu(false);
                      void restoreDefaults();
                    }}
                  >
                    {t('grid.resetLayout')}
                  </MenuItem>
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
      </div>

      {showPicker && (
        <div className="panel animate-drop flex flex-wrap gap-1.5">
          {/* Shown columns first, in the order they stand, each with its number;
              then the hidden ones. Typing a number moves the column there. */}
          {[
            ...visible,
            ...permitted.filter(
              (column) => !visible.some((candidate) => candidate.key === column.key),
            ),
          ].map((column) => {
            const isVisible = visible.some((candidate) => candidate.key === column.key);
            const position =
              visible.findIndex((candidate) => candidate.key === column.key) + 1;

            return (
              <div
                key={column.key}
                className={clsx(
                  'flex items-center gap-1 rounded-lg border px-2 py-1 text-xs transition',
                  isVisible
                    ? 'border-brand-500/40 bg-brand-50 text-brand-800 dark:bg-brand-500/12 dark:text-brand-200'
                    : 'border-line bg-surface text-ink-muted',
                )}
              >
                {isVisible && (
                  <input
                    type="number"
                    min={1}
                    max={visible.length}
                    value={position}
                    onChange={(event) => {
                      const typed = Number(event.target.value);
                      if (Number.isFinite(typed) && typed >= 1) {
                        moveTo(column.key, typed);
                      }
                    }}
                    aria-label={`${t('grid.position')} — ${column.header || t('grid.actions')}`}
                    title={t('grid.position')}
                    className="w-10 rounded border border-line bg-surface px-1 py-0.5 text-center font-mono text-[11px] tabular-nums text-ink"
                  />
                )}
                <label className="field-check cursor-pointer gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={isVisible}
                    onChange={() => toggleHidden(column.key)}
                  />
                  {column.header || t('grid.actions')}
                </label>
                {isVisible && (
                  <input
                    type="number"
                    min={MIN_COLUMN_WIDTH}
                    step={10}
                    placeholder={t('grid.auto')}
                    value={widths[column.key] ?? ''}
                    onChange={(event) =>
                      setWidth(
                        column.key,
                        event.target.value === '' ? null : Number(event.target.value),
                      )
                    }
                    aria-label={`${t('grid.width')} — ${column.header || t('grid.actions')}`}
                    title={t('grid.width')}
                    className="w-14 rounded border border-line bg-surface px-1 py-0.5 text-end font-mono text-[11px] tabular-nums text-ink"
                  />
                )}
                {/*
                  The labels say "earlier" and "later" rather than left and right,
                  which is right for both a table's columns and a card's fields. The
                  glyphs have to follow the reading direction to agree with them:
                  earlier is leftward in English and rightward in Arabic, so a fixed
                  `‹` would point at the wrong end of the order under Arabic.
                */}
                <button
                  type="button"
                  onClick={() => move(column.key, -1)}
                  className="rounded px-1 text-ink-subtle transition hover:bg-surface-3 hover:text-ink"
                  title={t('grid.moveLeft')}
                >
                  <span className="inline-block rtl:rotate-180">‹</span>
                </button>
                <button
                  type="button"
                  onClick={() => move(column.key, 1)}
                  className="rounded px-1 text-ink-subtle transition hover:bg-surface-3 hover:text-ink"
                  title={t('grid.moveRight')}
                >
                  <span className="inline-block rtl:rotate-180">›</span>
                </button>
              </div>
            );
          })}
          <div className="ms-auto flex items-center gap-1.5">
            <GridButton onClick={() => setShowPicker(false)}>
              {t('common.close')}
            </GridButton>
            <GridButton
              onClick={() => void persist()}
              disabled={saving}
              title={t('grid.saveLayoutHint')}
            >
              {t('grid.saveLayout')}
            </GridButton>
          </div>
        </div>
      )}

      {/*
        Below `sm` the grid stops being a table.

        A twelve-column ledger on a 375px screen is a horizontal scroll where every
        row has to be dragged across to be read, and the headings are off-screen for
        most of that journey — so a figure in the fourth column is a number with no
        label attached. As cards each row carries its own labels and nothing
        scrolls sideways.

        One or the other is rendered, not both hidden with a breakpoint class: a
        four-thousand-row chart of accounts would otherwise build twice.
      */}
      {narrow ? (
        <CardList
          rows={visibleRows}
          columns={visible}
          rowKey={rowKey}
          emptyMessage={emptyMessage ?? t('grid.noRows')}
        />
      ) : (
        <div ref={tableBox} className="table-wrap table-wrap-tall">
          <table className="table grid-table">
            {/*
            `z-20` on the header against `z-10` on a frozen body cell, so a frozen
            first column slides *under* the header rather than over it when the
            table is scrolled in both directions at once.
          */}
            <thead className="sticky top-0 z-20">
              <tr>
                {visible.map((column, index) => (
                  <th
                    key={column.key}
                    data-column={column.key}
                    aria-sort={
                      sortKey === column.key
                        ? sortDescending
                          ? 'descending'
                          : 'ascending'
                        : undefined
                    }
                    style={
                      widths[column.key] === undefined
                        ? undefined
                        : { width: widths[column.key], minWidth: widths[column.key] }
                    }
                    className={clsx(
                      'group/th select-none',
                      // Buttons, which nobody can press on paper.
                      column.header.trim() === '' && 'no-print',
                      index >= frozen && 'relative',
                      // Three alignments, decided by what the column holds rather
                      // than by the order it was declared in: figures end-aligned
                      // so a column of them shares a decimal point, an actions
                      // column end-aligned because its buttons belong against the
                      // edge of the row, and everything else on the reading edge.
                      // The headings follow their cells, which is the half that was
                      // missing — a right-aligned column of money under a
                      // left-aligned heading is a heading pointing at the wrong
                      // column.
                      column.numeric || column.header.trim() === ''
                        ? 'text-end'
                        : 'text-start',
                      column.wide &&
                        widths[column.key] === undefined &&
                        'w-[35%] min-w-64',
                      // A frozen column sticks to the logical start edge, so Arabic
                      // freezes from the right without a second rule.
                      index < frozen && 'sticky start-0 z-30 bg-surface-3',
                    )}
                  >
                    {/*
                    A real button, not a click handler on the cell. A `<th>` with an
                    onClick is reachable by mouse only — it takes no focus, answers
                    no Enter or Space, and is announced as a plain heading — so
                    sorting a grid was impossible from the keyboard. `aria-sort`
                    stays on the cell, which is where the specification puts it.
                  */}
                    {paging ? (
                      <span className="inline-flex items-center gap-1">
                        {column.header}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => toggleSort(column.key)}
                        className={clsx(
                          '-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5',
                          'font-semibold tracking-wider uppercase transition-colors',
                          'hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-500/40',
                          /*
                            The caret goes on the outside of the heading, not the
                            inside. Held in the layout at all times so the header
                            does not jump when a column is first sorted, it took ten
                            pixels at the end of every end-aligned heading — so COST
                            stopped ten pixels short of where 10.00 stopped, on every
                            money column of every list. Reversed on those, which puts
                            the word itself against the edge the figures are against.
                            Reversing the row rather than reordering the markup keeps
                            it right in Arabic, where the flex start edge is the
                            right one and `text-end` is the left.
                          */
                          column.numeric && 'flex-row-reverse',
                        )}
                      >
                        {column.header}
                        <span
                          aria-hidden="true"
                          className={clsx(
                            'transition-opacity',
                            sortKey === column.key
                              ? 'text-brand-600 opacity-100 dark:text-brand-300'
                              : // Held in the layout at zero opacity rather than
                                // absent, so the header does not jump sideways the
                                // first time a column is sorted.
                                'opacity-0',
                          )}
                        >
                          {sortKey === column.key && sortDescending ? '▾' : '▴'}
                        </span>
                      </button>
                    )}
                    {/* The edge to drag to make the column wider or narrower. */}
                    <span
                      aria-hidden="true"
                      onPointerDown={(event) => startResize(column.key, event)}
                      onDoubleClick={() => setWidth(column.key, null)}
                      className="no-print absolute inset-y-0 end-0 z-10 w-1.5 cursor-col-resize opacity-0 transition-opacity group-hover/th:bg-brand-500/40 group-hover/th:opacity-100"
                    />
                  </th>
                ))}
              </tr>
              {/*
                The per-column filters do not print: on a sheet they are a row of
                empty boxes under the headings, and nothing the reader can type in.

                Nor are they drawn over an empty grid. A row of boxes above the
                words "no documents in this range" offers a way to narrow nothing,
                and reads as furniture the screen forgot to take away.
              */}
              {!paging && rows.length > 0 && (
                <tr className="no-print">
                  {visible.map((column, index) => (
                    <th
                      key={column.key}
                      /*
                        Aligned with the column, not centred.

                        A `th` is centred by default, and an input with no alignment
                        of its own inherits it — so on the money columns the heading
                        sat at the right, the figures sat at the right, and what
                        somebody typed to narrow them sat in the middle. The box
                        fills the cell either way; it is the text inside it that was
                        landing in a third place.
                      */
                      className={clsx(
                        'bg-surface-3 px-2 pt-0 pb-2',
                        column.numeric ? 'text-end' : 'text-start',
                        index < frozen && 'sticky start-0 z-30',
                      )}
                    >
                      {/* Nothing to narrow an actions column by: its cells hold
                          buttons, and its `value` is the empty string on every
                          row. A box there was a box that did nothing. */}
                      {column.header.trim() !== '' && (
                        <input
                          type="search"
                          aria-label={`${t('grid.search')} — ${column.header}`}
                          value={columnSearch[column.key] ?? ''}
                          onChange={(event) => {
                            setColumnSearch((previous) => ({
                              ...previous,
                              [column.key]: event.target.value,
                            }));
                            setClientPage(1);
                          }}
                          /*
                            `min-w-16`, not `min-w-24`. The filter box is the widest
                            thing in a narrow column's heading, so its minimum became
                            every column's minimum: at 96px plus padding, a ten-column
                            report needed 1,120px and had 1,134px to live in, so the
                            last column was shaved by a sliver — which reads as a
                            rendering fault rather than as a table that scrolls. Four
                            characters is what anybody types into one of these.
                          */
                          className="w-full min-w-16 rounded-md border border-line bg-surface px-1.5 py-0.5 text-xs font-normal text-ink normal-case outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15"
                        />
                      )}
                    </th>
                  ))}
                </tr>
              )}
            </thead>

            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={visible.length} className="px-3 py-12 text-center">
                    <div className="mx-auto flex flex-col items-center justify-center gap-2">
                      <div className="grid size-10 place-items-center rounded-full bg-surface-3 text-ink-subtle">
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={1.6}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="size-5"
                          aria-hidden="true"
                        >
                          <circle cx="11" cy="11" r="7" />
                          <path d="m20 20-3.6-3.6" />
                        </svg>
                      </div>
                      <p className="text-sm font-medium text-ink-muted">
                        {emptyMessage ?? t('grid.noRows')}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                visibleRows.map((row) => (
                  <tr key={rowKey(row)} className="group">
                    {visible.map((column, index) => (
                      <td
                        key={column.key}
                        style={
                          widths[column.key] === undefined
                            ? undefined
                            : { maxWidth: widths[column.key] }
                        }
                        className={clsx(
                          'py-1.5',
                          widths[column.key] !== undefined && '[overflow-wrap:anywhere]',
                          // Where a cell may break inside a word. A table sizes a
                          // column to the longest thing in it that cannot be
                          // broken, and a barcode in a description stretched it by
                          // a hundred and eighty pixels — so the prose column, and
                          // any long unbroken run, breaks anywhere. Nothing else
                          // does: allowed to, a squeezed table cut its invoice
                          // numbers into "SL/202 / 6/0002" and its dates into four
                          // lines, where scrolling sideways would have kept them
                          // readable.
                          (column.wide || breaksAnywhere(column.value(row))) &&
                            '[overflow-wrap:anywhere]',
                          // A code, a date, a time, a short name: kept on one line,
                          // or the browser breaks it at its hyphens - "CUS-" over
                          // "1042", "2026-" over "10-18". Longer prose still wraps
                          // between its words.
                          !column.wide &&
                            keepsWhole(column.value(row)) &&
                            'whitespace-nowrap',
                          // And only so far: squeezed to its longest word, a firm's
                          // name ran to five lines and made its row five rows tall.
                          !column.wide &&
                            !column.numeric &&
                            widths[column.key] === undefined &&
                            leastWidth(column.value(row)),
                          column.numeric &&
                            'text-end font-mono whitespace-nowrap tabular-nums',
                          // An actions column, kept against the end of the row so
                          // the buttons line up down the table however wide the
                          // cells before them are.
                          column.header.trim() === '' &&
                            'no-print text-end whitespace-nowrap',
                          column.wide &&
                            widths[column.key] === undefined &&
                            'min-w-64 print:min-w-[32mm]!',
                          // The frozen cell repaints its own background on hover:
                          // it sits above the row, so the row's hover colour does
                          // not show through it and the stripe would otherwise
                          // break at the first column.
                          index < frozen &&
                            'sticky start-0 z-10 bg-surface group-hover:bg-surface-2',
                        )}
                      >
                        {column.render ? column.render(row) : (column.value(row) ?? '')}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/*
        The footer.

        Where the count and the pager both belong, and where neither of them was.
        The count was a line of small type wedged between the filters and the column
        picker at the top of the toolbar — read by nobody, because the answer to
        "how many are there" is looked for at the end of the list — and the pager
        was two buttons with a sentence between them, offered only when the server
        had already paged the list. Now every list ends the same way: how many rows
        there are, which of them is on screen, and numbered pages to reach the rest.
      */}
      <GridFooter
        totalCount={paging ? paging.totalCount : shown.length}
        unfilteredCount={paging ? paging.totalCount : rows.length}
        page={paging ? paging.page : printing ? 1 : currentClientPage}
        pageSize={paging ? paging.pageSize : rowsPerPage}
        totalPages={paging ? Math.max(paging.totalPages, 1) : printing ? 1 : clientPages}
        onPageChange={paging ? paging.onPageChange : setClientPage}
      />
    </div>
  );
}

/**
 * Which page numbers a pager draws.
 *
 * Never more than seven buttons: the first, the last, the current and its
 * neighbours, with a gap standing in for whatever is skipped. A hundred-page list
 * with a hundred buttons is a pager that wraps to four rows and hides the table.
 */
export function pageWindow(page: number, total: number): readonly (number | 'gap')[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }

  const pages = new Set<number>([1, total, page, page - 1, page + 1]);

  // The ends get a second number so the row does not change width as the current
  // page moves off them, which is what makes a pager feel like it is jumping.
  if (page <= 3) {
    pages.add(2).add(3).add(4);
  }

  if (page >= total - 2) {
    pages
      .add(total - 1)
      .add(total - 2)
      .add(total - 3);
  }

  const sorted = [...pages]
    .filter((candidate) => candidate >= 1 && candidate <= total)
    .sort((left, right) => left - right);

  const window: (number | 'gap')[] = [];
  let previous = 0;

  for (const candidate of sorted) {
    if (previous !== 0 && candidate - previous > 1) {
      window.push('gap');
    }

    window.push(candidate);
    previous = candidate;
  }

  return window;
}

/** How many rows there are, which of them are on screen, and the numbered pages. */
function GridFooter({
  totalCount,
  unfilteredCount,
  page,
  pageSize,
  totalPages,
  onPageChange,
}: {
  readonly totalCount: number;
  /** What the list holds before the grid's own search narrowed it. */
  readonly unfilteredCount: number;
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
  readonly onPageChange: (page: number) => void;
}): React.JSX.Element {
  const { t } = useTranslation();

  const first = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = pageSize > 0 ? Math.min(page * pageSize, totalCount) : totalCount;

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-3 text-xs text-ink-muted">
      <p className="whitespace-nowrap">
        {totalPages > 1
          ? t('grid.showingRange', { first, last, total: totalCount })
          : t('grid.totalRows', { count: totalCount })}
        {/* Said only when the two differ, so an unfiltered list is not told that it
            is showing all of what it holds. */}
        {unfilteredCount !== totalCount && (
          <span className="ms-1 text-ink-subtle">
            {t('grid.ofUnfiltered', { total: unfilteredCount })}
          </span>
        )}
      </p>

      {totalPages > 1 && (
        <nav
          aria-label={t('grid.pagination')}
          className="no-print flex flex-wrap items-center gap-1"
        >
          <GridButton
            onClick={() => onPageChange(page - 1)}
            disabled={page <= 1}
            label={t('grid.previousPage')}
          >
            <span className="inline-block rtl:rotate-180">‹</span>
          </GridButton>

          {pageWindow(page, totalPages).map((entry, index) =>
            entry === 'gap' ? (
              <span key={`gap-${index}`} className="px-1 text-ink-subtle">
                …
              </span>
            ) : (
              <GridButton
                key={entry}
                onClick={() => onPageChange(entry)}
                current={entry === page}
                label={t('grid.goToPage', { page: entry })}
              >
                {entry}
              </GridButton>
            ),
          )}

          <GridButton
            onClick={() => onPageChange(page + 1)}
            disabled={page >= totalPages}
            label={t('grid.nextPage')}
          >
            <span className="inline-block rtl:rotate-180">›</span>
          </GridButton>
        </nav>
      )}
    </div>
  );
}

/** How many characters a card's value may run to before it takes the card's whole width. */
const WIDE_CARD_VALUE = 22;

/** Tailwind's `sm`. Below it the grid is a list of cards rather than a table. */
const NARROW = '(max-width: 639px)';

/** The narrowest a column can be dragged or typed to, in pixels. */
const MIN_COLUMN_WIDTH = 48;

/**
 * Whether a cell's value reads as one item - a code, a date, a short name.
 *
 * Asked of whatever `value` returned, not of what its type promises: a column reading a
 * field the server left out hands back `undefined`, and that has to be a blank cell,
 * not a screen that will not render.
 */
function keepsWhole(value: string | number | null): boolean {
  return typeof value !== 'string' || value.length <= 16;
}

/**
 * The room a name or a sentence keeps in a crowded table: two lines of it, near enough.
 * Less of it on paper, whose print is smaller and whose edge nothing scrolls past.
 */
function leastWidth(value: string | number | null): string | false {
  if (keepsWhole(value) || breaksAnywhere(value)) return false;
  return String(value).length > 32
    ? 'min-w-52 print:min-w-[26mm]!'
    : 'min-w-32 print:min-w-[18mm]!';
}

/** Whether a column of words is blank, or a dash, on every row there is. */
function holdsNothing<TRow>(column: GridColumn<TRow>, rows: readonly TRow[]): boolean {
  return (
    !column.numeric &&
    column.header.trim() !== '' &&
    rows.length > 0 &&
    rows.every((row) => isBlank(column.value(row)))
  );
}

/** Nothing, however it is written - and `undefined`, as `keepsWhole` has it. */
function isBlank(value: string | number | null | undefined): boolean {
  return value === null || value === undefined || value === '' || value === '—';
}

/**
 * The columns in the order they were put in, with any the order does not mention back
 * beside the one declared before it.
 *
 * That is how a column a release adds, or one that has only now been filled in, shows up
 * where it belongs. Put at the end it stood past the buttons, where nobody looks.
 */
function arrange<TRow>(
  columns: readonly GridColumn<TRow>[],
  order: readonly string[],
): readonly GridColumn<TRow>[] {
  const arranged = order.flatMap((key) => columns.filter((column) => column.key === key));

  columns.forEach((column, index) => {
    if (arranged.includes(column)) return;

    const before = columns.slice(0, index).findLast((other) => arranged.includes(other));
    arranged.splice(before ? arranged.indexOf(before) + 1 : 0, 0, column);
  });

  return arranged;
}

/** One unbroken run too long to set a column's width by: a barcode, a serial number. */
function breaksAnywhere(value: string | number | null): boolean {
  return typeof value === 'string' && value.length > 16 && !/\s/.test(value);
}

const NO_COLUMNS: readonly string[] = [];
const NONE_ASIDE: ReadonlySet<string> = new Set();

/**
 * Which of the columns that may step aside have to, for the table to fit its box.
 *
 * Measured rather than read off the width of the screen: what a list needs depends on
 * its names and figures, on the sidebar beside it, and on which columns the reader is
 * allowed. A table too wide for its box is laid out at its narrowest, so its headings
 * give each column's least width in one reading, and the columns go before anything is
 * painted. One that has gone is only tried again when the box changes width or the
 * columns do, so they do not come and go as one page of rows gives way to the next.
 */
function useColumnsAside(
  box: React.RefObject<HTMLElement | null>,
  yielding: readonly string[],
  rows: readonly unknown[],
): ReadonlySet<string> {
  const [room, setRoom] = useState(0);
  const [aside, setAside] = useState(NONE_ASIDE);
  const candidates = yielding.join('\n');

  useEffect(() => {
    const element = box.current;

    if (!element || candidates === '' || typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    const observer = new ResizeObserver(() => setRoom(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, [box, candidates]);

  useLayoutEffect(() => setAside(NONE_ASIDE), [candidates, room]);

  useLayoutEffect(() => {
    const element = box.current;
    let excess = element ? element.scrollWidth - element.clientWidth : 0;

    if (!element || excess <= 1) return;

    const leaving = new Set(aside);

    for (const key of candidates.split('\n')) {
      if (excess <= 1) break;
      const heading = element.querySelector(`th[data-column="${CSS.escape(key)}"]`);

      if (heading) {
        leaving.add(key);
        excess -= heading.getBoundingClientRect().width;
      }
    }

    if (leaving.size > aside.size) setAside(leaving);
  }, [box, candidates, room, rows, aside]);

  return aside;
}

/**
 * Tracks whether the viewport is below the table breakpoint - or below another, for a
 * screen whose table needs more room than the grid's before it fits.
 */
export function useIsNarrow(media: string = NARROW): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(media).matches);

  useEffect(() => {
    const query = window.matchMedia(media);
    const onChange = (event: MediaQueryListEvent): void => setNarrow(event.matches);

    setNarrow(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [media]);

  return narrow;
}

/**
 * The grid as a list of cards, for screens too narrow to hold a table.
 *
 * The first column leads each card. It is the one that identifies the row — a code,
 * a document number, a name — and on every grid in this application it is also the
 * one carrying the link into the record, so it has to keep whatever `render` gave
 * it rather than being flattened to text.
 *
 * The rest become labelled pairs — but only the ones this row has something to
 * say for. A table can afford an empty cell, because the column above it supplies
 * the meaning; a card cannot, because the label travels with the row. A customer
 * with no mobile, no credit terms and no tax registration was drawing five labels
 * against five blanks, so the card was mostly the shape of the schema rather than
 * the record.
 *
 * A column with no header is an actions column, and its buttons go at the foot of
 * the card with nothing captioning them.
 */
function CardList<TRow>({
  rows,
  columns,
  rowKey,
  emptyMessage,
}: {
  readonly rows: readonly TRow[];
  readonly columns: readonly GridColumn<TRow>[];
  readonly rowKey: (row: TRow) => string;
  readonly emptyMessage: string;
}): React.JSX.Element {
  if (rows.length === 0) {
    return (
      <div className="card px-4 py-12 text-center">
        <div className="mx-auto flex flex-col items-center justify-center gap-2">
          <div className="grid size-10 place-items-center rounded-full bg-surface-3 text-ink-subtle">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.6}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-5"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.6-3.6" />
            </svg>
          </div>
          <p className="text-sm font-medium text-ink-muted">{emptyMessage}</p>
        </div>
      </div>
    );
  }

  const [lead, ...rest] = columns;
  const labelled = rest.filter((column) => column.header.trim() !== '');
  const actions = rest.filter((column) => column.header.trim() === '');

  return (
    <ul className="space-y-2">
      {rows.map((row) => (
        <li key={rowKey(row)} className="card card-body space-y-3 py-3">
          {/*
            `overflow-wrap: anywhere`, not `break-word`, on both halves of a card.

            A card is a grid of two tracks, and a track sizes itself to the longest
            thing that cannot be broken. Codes in this application are routinely one
            unbroken run — a barcode, a serial number, an SKU — so a fifty-character
            one with nowhere to wrap pushed the card two hundred pixels past the
            screen. `break-word` would wrap the text but still report the whole token
            as the track's minimum; `anywhere` is the one that also lets the track
            shrink, which is what a card on a phone needs.
          */}
          {lead && (
            <div className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">
              {lead.render ? lead.render(row) : (lead.value(row) ?? '')}
            </div>
          )}

          {/*
            Two fields to a line, each label over its value, rather than one field a
            line with the label beside it: a bill's ten fields were ten lines, and a
            phone showed one and a half bills at a time. A value too long for half
            the card - a customer's full name - takes the whole line, and the field
            after it moves up into the gap it would leave.
          */}
          <dl className="grid grid-flow-row-dense grid-cols-2 gap-x-4 gap-y-2 text-sm">
            {labelled
              // `render` is kept even where the value is blank: a column drawing a
              // badge or a control has something to show that the value does not
              // carry. Zero is a figure, not a blank.
              .filter((column) => {
                return column.render !== undefined || !isBlank(column.value(row));
              })
              .map((column) => {
                const value = column.value(row);
                const long = typeof value === 'string' && value.length > WIDE_CARD_VALUE;

                return (
                  <div key={column.key} className={clsx('min-w-0', long && 'col-span-2')}>
                    <dt className="text-[0.6875rem] tracking-wide text-ink-muted uppercase">
                      {column.header}
                    </dt>
                    <dd
                      className={clsx(
                        'mt-0.5 min-w-0 text-ink [overflow-wrap:anywhere]',
                        column.numeric && 'font-mono tabular-nums',
                      )}
                    >
                      {column.render ? column.render(row) : (value ?? '')}
                    </dd>
                  </div>
                );
              })}
          </dl>

          {actions.length > 0 && (
            <div className="flex flex-wrap gap-2 border-t border-line pt-3">
              {actions.map((column) => (
                <Fragment key={column.key}>
                  {column.render ? column.render(row) : (column.value(row) ?? '')}
                </Fragment>
              ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * The button that opens a screen's add form, at the head of the grid's controls.
 *
 * Filled where the controls beside it are outlined: they arrange the list and this
 * one adds to it, and a row of six identical buttons is a row with no primary
 * action in it. Sized to match them all the same, so the toolbar stays one row.
 */
export function GridAction({
  label,
  onClick,
}: {
  readonly label: string;
  readonly onClick: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      {...shortcutProps('new')}
      title={`${label} (${shortcutFor('new')})`}
      className="btn-primary btn-sm shrink-0 max-sm:text-sm"
    >
      <IconPlus className="size-3.5" />
      {label}
    </button>
  );
}

/** One entry of the view menu. */
function MenuItem({
  icon,
  children,
  onClick,
  title,
  disabled,
  pressed,
  danger,
}: {
  readonly icon: React.ReactNode;
  readonly children: React.ReactNode;
  readonly onClick: () => void;
  readonly title?: string;
  readonly disabled?: boolean;
  /** Ticked, for the toggles - the column picker and the freeze. */
  readonly pressed?: boolean;
  /** Drawn in red, for the entry that throws an arrangement away. */
  readonly danger?: boolean;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      {...(title === undefined ? {} : { title })}
      {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
      className={clsx(
        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium transition disabled:opacity-50 max-sm:py-2.5',
        danger
          ? 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10'
          : 'text-ink hover:bg-surface-3',
      )}
    >
      <span
        aria-hidden="true"
        className={clsx('grid size-4 place-items-center', !danger && 'text-ink-subtle')}
      >
        {icon}
      </span>
      <span className="flex-1">{children}</span>
      {pressed && <IconCheck className="size-4 text-brand-600 dark:text-brand-400" />}
    </button>
  );
}

function GridButton({
  onClick,
  children,
  disabled,
  pressed,
  label,
  title,
  current,
}: {
  readonly onClick: () => void;
  readonly children: React.ReactNode;
  /** Greyed and inert, so the ends of a pager cannot be walked past. */
  readonly disabled?: boolean;
  /** Held down, for the toggles — the column picker and the freeze. */
  readonly pressed?: boolean;
  /** Spoken name, for the buttons whose whole content is a glyph. */
  readonly label?: string;
  /** What the button does, on hover. Six two-word captions need the sentence. */
  readonly title?: string;
  /** The page being shown, for the numbered pager. */
  readonly current?: boolean;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      {...(label === undefined ? {} : { 'aria-label': label })}
      {...(title === undefined ? {} : { title })}
      {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
      {...(current === true ? { 'aria-current': 'page' as const } : {})}
      className={clsx(
        'shrink-0 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition duration-150',
        'active:scale-95 disabled:pointer-events-none disabled:opacity-40',
        // The toolbar is the same six controls at every width, and on a phone a
        // 24px button is a target you aim at rather than press.
        'max-sm:min-h-9 max-sm:px-3 max-sm:text-sm',
        pressed || current
          ? 'border-brand-500/40 bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200'
          : 'border-line bg-surface text-ink-muted hover:border-line-strong hover:bg-surface-3 hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}
