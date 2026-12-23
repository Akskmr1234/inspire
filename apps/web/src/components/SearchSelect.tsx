import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { Dated } from '@/components/Dated';

/**
 * One choice in a {@link SearchSelect}.
 *
 * `label` is what the box shows once the choice is made and the first thing the
 * search matches. `detail` and `meta` are the two lines a picker needs to be useful
 * without opening the record behind it — for a product, its description and what is
 * on the shelf — and both are searched too, because somebody typing a barcode is
 * typing something that appears in neither the label nor the description.
 */
export interface SelectOption {
  readonly value: string;
  readonly label: string;
  /** A second line under the label: a description, a group, an address. */
  readonly detail?: string;
  /** A figure held at the end of the row: stock on hand, a balance, a rate. */
  readonly meta?: string;
  /** Extra text the search should match but nothing needs to show. */
  readonly keywords?: string;
  /** Offered but refused, with the reason in `detail`. */
  readonly disabled?: boolean;
  /**
   * A small picture at the start of the row - a product's photograph. Null draws an
   * empty frame, for a row that could have one but does not, so the labels line up.
   */
  readonly image?: string | null;
  /** Shown at the start of the box while this choice is the one made: its picture. */
  readonly adornment?: ReactNode;
}

/** How many matches the list draws at once. */
const VISIBLE_LIMIT = 60;

function matches(option: SelectOption, needle: string): boolean {
  if (needle === '') {
    return true;
  }

  const haystack =
    `${option.label} ${option.detail ?? ''} ${option.meta ?? ''} ${option.keywords ?? ''}`.toLowerCase();

  // Every word has to appear somewhere, in any order. "blue 500" finds "500ml blue
  // paint", which a substring match on the whole phrase would not.
  return needle
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '')
    .every((word) => haystack.includes(word));
}

/**
 * How well a match answers what was typed, the best first: the code or barcode typed in
 * full, then a label starting with it, then one with a word that does, then the rest.
 * Typing a product's code and Enter is how a bill is entered, and the first product to
 * merely mention that code in its name is not the one meant.
 */
function closeness(option: SelectOption, needle: string): number {
  const typed = needle.toLowerCase();
  const label = option.label.toLowerCase();

  if (
    label === typed ||
    label.startsWith(`${typed} `) ||
    (option.keywords ?? '').toLowerCase().split(/\s+/).includes(typed)
  ) {
    return 0;
  }

  if (label.startsWith(typed)) {
    return 1;
  }

  return label.includes(` ${typed}`) ? 2 : 3;
}

/** The options that answer what was typed, the closest first and otherwise in order. */
function search(
  options: readonly SelectOption[],
  needle: string,
): readonly SelectOption[] {
  if (needle === '') {
    return options;
  }

  return options
    .filter((option) => matches(option, needle))
    .map((option) => ({ option, rank: closeness(option, needle) }))
    .sort((one, other) => one.rank - other.rank)
    .map(({ option }) => option);
}

/**
 * A dropdown you can type into.
 *
 * The native `<select>` this replaces has no search at all: on a chart of accounts
 * or a product master it is a list of several thousand rows that can only be walked,
 * and the browser's own type-ahead matches the first characters of an option — which
 * is the code, not the name somebody is looking up by. Every picker in the
 * application that reaches a master of any size uses this instead.
 *
 * The popup is positioned `fixed` and measured from the input rather than laid out
 * beneath it. A line-item table scrolls sideways inside `overflow-x-auto`, and an
 * absolutely positioned list inside that container is clipped at its edge — which is
 * exactly where the product picker lives.
 */
export function SearchSelect({
  value,
  onChange,
  options,
  placeholder,
  disabled = false,
  invalid = false,
  clearable = false,
  size = 'default',
  id,
  label,
  className,
  joined = false,
  onSearch,
  searching = false,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options: readonly SelectOption[];
  /** What the empty box says. Also the label of the "choose nothing" row. */
  readonly placeholder?: string;
  readonly disabled?: boolean;
  /** Draws the box in the error colour, for a mandatory field left empty. */
  readonly invalid?: boolean;
  /** Offers a row that puts the field back to empty. */
  readonly clearable?: boolean;
  readonly size?: 'default' | 'sm';
  readonly id?: string;
  /** Spoken name, where no visible label is associated with the box. */
  readonly label?: string | undefined;
  readonly className?: string;
  /** Squares the end edge, for a button joined on after it - a picker's Add. */
  readonly joined?: boolean;
  /** Told what is typed as it is typed, where more than the options can be looked for. */
  readonly onSearch?: (typed: string) => void;
  /** More options may be on their way, so an empty list is not yet an answer. */
  readonly searching?: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const listId = `${inputId}-list`;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Set by the keys and by opening, not by the mouse: a row under the pointer that is
  // scrolled fully into view moves out from under it.
  const following = useRef(false);

  const selected = options.find((option) => option.value === value);
  // While somebody types, the box holds their search, not the choice, so its picture
  // steps aside.
  const adorned =
    !open && selected?.adornment !== undefined && selected.adornment !== null;

  const needle = query.trim();
  const found = useMemo(() => search(options, needle), [options, needle]);
  const shown = found.slice(0, VISIBLE_LIMIT);

  // The way back to nothing stands at the head of the whole list, and steps aside for a
  // search: with it still first, typing a name and Enter chose nothing.
  const rows: readonly SelectOption[] =
    clearable && needle === ''
      ? [{ value: '', label: placeholder ?? t('common.none') }, ...shown]
      : shown;

  /**
   * Opens the list with the choice already made picked out, so Enter keeps it. It used
   * to open on the first row whatever the box held, and Enter - which moves from box to
   * box along a line - swapped the product, or the customer, for the first in the list.
   */
  const openList = (): void => {
    const chosen = rows.findIndex((option) => option.value === value);

    following.current = true;
    setOpen(true);
    setActive(value === '' ? 0 : chosen);
  };

  const closeList = (): void => {
    setQuery('');
    onSearch?.('');
    setOpen(false);
  };

  useEffect(() => {
    if (open && following.current) {
      list.current
        ?.querySelector('[data-active]')
        ?.scrollIntoView?.({ block: 'nearest' });
      following.current = false;
    }
  }, [open, active]);

  const pick = (option: SelectOption): void => {
    if (option.disabled) {
      return;
    }

    // Chosen again, it is left as it is: a line whose rate was typed over keeps it.
    if (option.value !== value) {
      onChange(option.value);
    }

    closeList();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();

      if (!open) {
        openList();
        return;
      }

      following.current = true;
      setActive((current) => {
        const next = event.key === 'ArrowDown' ? current + 1 : current - 1;
        return Math.max(0, Math.min(next, rows.length - 1));
      });

      return;
    }

    if (event.key === 'Enter' && open) {
      const option = rows[active];

      // The key is the list's while it is open, whether or not it has an answer: let
      // through, it would submit the form the picker is in.
      event.preventDefault();

      if (option) {
        pick(option);
      } else if (needle === '') {
        closeList();
      } else {
        event.stopPropagation();
      }

      return;
    }

    if (event.key === 'Escape' && open) {
      // Swallowed, so a picker inside a dialog closes the list rather than the
      // dialog it is sitting in.
      event.preventDefault();
      event.stopPropagation();
      closeList();
      return;
    }

    if (event.key === 'Tab' && open) {
      closeList();
    }
  };

  return (
    <Popover.Root open={open} onOpenChange={(next) => (next ? openList() : closeList())}>
      <Popover.Anchor asChild>
        <div className={clsx('relative', className)}>
          <input
            ref={input}
            id={inputId}
            type="text"
            role="combobox"
            autoComplete="off"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={
              open && rows[active] ? `${listId}-${String(active)}` : undefined
            }
            {...(label === undefined ? {} : { 'aria-label': label })}
            disabled={disabled}
            // What is chosen, beside the words for it: "all branches" is a choice of none.
            data-value={value}
            value={open ? query : (selected?.label ?? '')}
            placeholder={selected ? selected.label : (placeholder ?? t('common.choose'))}
            onFocus={openList}
            // Focus alone is not enough. Escape closes the list and leaves the caret
            // where it is, so the next click on the field fires no focus event and the
            // list stayed shut — the box looked live, took typing, and showed nothing.
            // Clicking opens and never closes: this is a box to type in, and a click to
            // put the caret between two words should not take the list away.
            onClick={() => {
              if (!open) openList();
            }}
            onChange={(event) => {
              setQuery(event.target.value);
              onSearch?.(event.target.value);
              setOpen(true);
              setActive(0);
              following.current = true;
            }}
            onKeyDown={onKeyDown}
            className={clsx(
              size === 'sm' ? 'field-input-sm' : 'field-input',
              'pe-8 font-medium text-ellipsis transition-all duration-150',
              adorned && (size === 'sm' ? 'ps-9' : 'ps-11'),
              joined && 'rounded-e-none',
              open && 'border-brand-500 ring-2 ring-brand-500/20',
              invalid && 'field-invalid',
            )}
          />

          {adorned && (
            <span className="absolute inset-y-0 start-1.5 flex items-center">
              {selected?.adornment}
            </span>
          )}

          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={clsx(
              'no-print pointer-events-none absolute inset-y-0 end-2.5 my-auto size-4 transition-transform duration-200',
              open ? 'rotate-180 text-brand-600 dark:text-brand-400' : 'text-ink-subtle',
            )}
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </div>
      </Popover.Anchor>

      <Popover.Portal>
        <Popover.Content
          ref={list}
          id={listId}
          role="listbox"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          // The box is outside the list as far as the popover can tell, and the focus
          // that opened it is still on its way up the page when the popover starts to
          // listen: it took that for somebody leaving, and shut the list as it opened.
          onInteractOutside={(event) => {
            if (event.target === input.current) event.preventDefault();
          }}
          onKeyDown={(event) => event.stopPropagation()}
          className="animate-drop z-[70] max-h-[min(18rem,var(--radix-popover-content-available-height))] w-[var(--radix-popover-trigger-width)] min-w-[min(16rem,calc(100vw-1rem))] max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-2xl border border-line/80 bg-surface/98 backdrop-blur-xl p-1.5 shadow-2xl ring-1 ring-black/10 dark:border-white/10 dark:ring-white/10"
        >
          {rows.length === 0 && (
            <p className="px-3 py-4 text-center text-xs text-ink-muted">
              {searching ? t('common.loading') : t('common.noMatches')}
            </p>
          )}

          {rows.map((option, index) => (
            <button
              key={option.value === '' ? '__none' : option.value}
              id={`${listId}-${String(index)}`}
              type="button"
              role="option"
              {...(index === active ? { 'data-active': '' } : {})}
              aria-selected={option.value === value}
              disabled={option.disabled === true}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => pick(option)}
              className={clsx(
                'group flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-start text-xs sm:text-sm transition-all duration-150',
                option.disabled === true && 'cursor-not-allowed opacity-50',
                index === active
                  ? 'bg-brand-500/10 text-brand-700 dark:bg-brand-500/20 dark:text-brand-200'
                  : 'text-ink hover:bg-surface-3',
                option.value === value &&
                  'font-semibold text-brand-600 dark:text-brand-300',
              )}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                {option.value === value && (
                  <svg
                    className="size-4 shrink-0 text-brand-600 dark:text-brand-400"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                  >
                    <path
                      fillRule="evenodd"
                      d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
                      clipRule="evenodd"
                    />
                  </svg>
                )}
                {option.image !== undefined &&
                  (option.image ? (
                    <img
                      src={option.image}
                      alt=""
                      loading="lazy"
                      draggable={false}
                      className="size-9 shrink-0 rounded-md bg-white object-cover ring-1 ring-line"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="size-9 shrink-0 rounded-md bg-surface-3"
                    />
                  ))}
                <div className="min-w-0 flex-1">
                  <span className="block truncate">
                    <Dated>{option.label}</Dated>
                  </span>
                  {option.detail && (
                    <span className="block truncate text-[11px] font-normal text-ink-muted">
                      <Dated>{option.detail}</Dated>
                    </span>
                  )}
                </div>
              </div>

              {option.meta && (
                <span className="shrink-0 rounded-md bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-ink-muted">
                  {option.meta}
                </span>
              )}
            </button>
          ))}

          {found.length > shown.length && (
            <p className="border-t border-line/60 px-3 py-1.5 text-xs text-ink-subtle">
              {t('common.moreMatches', { count: found.length - shown.length })}
            </p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * Chooses for somebody when there is nothing to choose between.
 *
 * A required picker that opens empty asks a question it already knows the answer
 * to: a firm with one warehouse, one unit of measure or one tax head makes every
 * new record wait on a dropdown with a single row in it. Where the master offers
 * exactly one usable option, or names one as its default, the field starts there
 * and the person filling the form is left to the fields that genuinely need them.
 *
 * Only ever fills a field that is empty. A choice already made — by the user, or
 * by a record being edited — is never overwritten.
 */
export function useDefaultChoice(
  value: string,
  options: readonly SelectOption[],
  onChange: (value: string) => void,
  /** A value the master marks as its default, preferred over the only-one rule. */
  preferred?: string,
): void {
  // Reduced to a string before it reaches the effect. The options are mapped fresh
  // on every render, so depending on the array itself would re-run this constantly;
  // depending on what it comes to does not.
  const fallback = useMemo(() => {
    const usable = options.filter(
      (option) => option.disabled !== true && option.value !== '',
    );

    if (preferred !== undefined && usable.some((option) => option.value === preferred)) {
      return preferred;
    }

    return usable.length === 1 ? (usable[0]?.value ?? '') : '';
  }, [options, preferred]);

  useEffect(() => {
    if (value === '' && fallback !== '') {
      onChange(fallback);
    }
  }, [value, fallback, onChange]);
}
