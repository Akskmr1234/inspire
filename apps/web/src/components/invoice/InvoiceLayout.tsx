import {
  Children,
  createContext,
  Fragment,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { ConfirmPrompt } from '@/components/ConfirmPrompt';
import { Field } from '@/components/Form';
import {
  IconBarcode,
  IconClose,
  IconLink,
  IconMenu,
  IconPause,
  IconPlus,
  IconReceipt,
  IconSearch,
  IconTrash,
} from '@/components/icons';
import { focusFirstField } from '@/lib/firstField';
import { useMenuLeaveGuard } from '@/lib/leaveGuard';
import { openMenu } from '@/lib/shell';
import {
  activeDialog,
  actOn,
  buttonFor,
  shortcutFor,
  shortcutProps,
  type EntryAction,
} from '@/lib/shortcuts';
import { quantityText } from '@/lib/quantity';

/*
  The pieces every invoice is built from - sales and purchase, their returns, orders
  and quotations - so the screens read alike: a header that names the document, the
  party in two lines under it, the items taking whatever height is left, the money
  under them, and the buttons that save it along the very foot.
*/

/** Asks to close the window: straight away, or after asking when there is work in it. */
const RequestClose = createContext<() => void>(() => {});

/** Whether the window sits beside the sidebar, leaving the menu to be used. */
const Docked = createContext(false);

/**
 * The whole window an invoice is entered in.
 *
 * A dialog still - Escape closes it, focus stays inside, the list stays underneath -
 * but with no title bar of its own: the invoice's header is the title bar, and the
 * bar along its foot holds the buttons that finish it.
 *
 * With work in it (`dirty`), Escape, the cross and Cancel ask before throwing it
 * away - or, where the bill can be held (`onHold`), whether to hold it instead. A box
 * of figures takes the whole of what is in it when it is entered, so a quantity of 1
 * is typed over rather than typed after.
 *
 * `docked` leaves the application's menu where it can be used: the window sits beside
 * the sidebar rather than over it, and on a phone its header has the menu button the
 * window covers. It is for a bill that holds itself when its screen is left, so going
 * somewhere else from the menu loses nothing.
 */
export function InvoiceWindow({
  title,
  onClose,
  dirty = false,
  onHold,
  docked = true,
  holdsOnLeave = false,
  children,
}: {
  /** What a screen reader announces the window as. */
  readonly title: string;
  readonly onClose: () => void;
  /** Something has been entered that closing would lose. */
  readonly dirty?: boolean;
  /** Puts the bill on hold and closes the window; offered beside discarding it. */
  readonly onHold?: () => void;
  /**
   * Beside the sidebar, with the menu left usable - as every transaction window is, so
   * the menu never disappears while a document is entered.
   */
  readonly docked?: boolean;
  /**
   * Whether the window puts itself on hold when its screen goes - a new sale - so the
   * menu may take it away without asking. Any other docked window asks first.
   */
  readonly holdsOnLeave?: boolean;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const [confirming, setConfirming] = useState(false);
  const clicked = useRef<EventTarget | null>(null);
  // A link chosen from the menu beside it: "Do you want to close?", then there.
  const leave = useMenuLeaveGuard(docked && !holdsOnLeave);

  // Every way out asks first - "Do you want to close?" - and, with work entered,
  // says it will be lost and offers to hold the bill where that is possible.
  const requestClose = (): void => setConfirming(true);

  return (
    <Dialog.Root open modal={!docked} onOpenChange={(open) => !open && requestClose()}>
      <Dialog.Portal>
        {!docked && (
          <Dialog.Overlay className="no-print fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-md dark:bg-black/80" />
        )}
        <Dialog.Content
          aria-describedby={undefined}
          {...(docked && holdsOnLeave ? { 'data-holds-on-leave': '' } : {})}
          /*
            Prevent outside clicks or interactions from closing the window (including
            when docked beside the menu); it should only close via explicit close
            actions, Escape, or submission.
          */
          onOpenAutoFocus={focusFirstField}
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          className={clsx(
            'invoice-window animate-rise fixed flex flex-col bg-canvas outline-none',
            docked
              ? 'inset-y-0 end-0 start-0 z-40 lg:start-[var(--app-sidebar-width,0px)] lg:border-s lg:border-line lg:shadow-float'
              : 'inset-0 z-50',
          )}
          onFocusCapture={(event) => {
            const field = event.target;
            if (
              field instanceof HTMLInputElement &&
              (field.type === 'number' || field.inputMode === 'decimal')
            ) {
              field.select();
              clicked.current = field;
            }
          }}
          // The click that focused the box would otherwise put the caret where it
          // landed and undo the selection.
          onMouseUpCapture={(event) => {
            if (clicked.current === event.target) event.preventDefault();
            clicked.current = null;
          }}
        >
          <Dialog.Title className="sr-only">{title}</Dialog.Title>
          <Docked.Provider value={docked}>
            <RequestClose.Provider value={requestClose}>
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
                {children}
              </div>
            </RequestClose.Provider>
          </Docked.Provider>
          {confirming && (
            <ClosePrompt
              dirty={dirty}
              onKeep={() => setConfirming(false)}
              onClose={onClose}
              {...(onHold ? { onHold } : {})}
            />
          )}
          {leave.leavingTo !== null && (
            <ClosePrompt
              dirty={dirty}
              onKeep={leave.stay}
              onClose={() => {
                onClose();
                leave.go();
              }}
            />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * "Do you want to close?" With work entered it says that work will be lost, keeps
 * the focus on No, and offers to hold the bill where it can be held.
 */
function ClosePrompt({
  dirty,
  onKeep,
  onClose,
  onHold,
}: {
  readonly dirty: boolean;
  readonly onKeep: () => void;
  readonly onClose: () => void;
  readonly onHold?: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <ConfirmPrompt
      title={t('common.confirmClose')}
      {...(dirty ? { body: t('invoice.discardBody') } : {})}
      danger={dirty}
      focusCancel={dirty}
      onConfirm={onClose}
      onCancel={onKeep}
    >
      {dirty && onHold && (
        <button type="button" onClick={onHold} className="btn-secondary">
          <IconPause className="size-4" />
          {t('invoice.hold')}
        </button>
      )}
    </ConfirmPrompt>
  );
}

/** A way to finish the invoice: a button in the bar along its foot. */
export interface InvoiceAction {
  readonly label: string;
  readonly onClick: () => void;
  readonly shortcut?: EntryAction;
  readonly disabled?: boolean;
  readonly icon?: React.ReactNode;
}

/** The document an entry was loaded from, whose goods it bills. */
export interface EntrySource {
  /** Its kind and number. */
  readonly label: string;
  /** What saving does to it, said on hover. */
  readonly meaning: string;
  /** Leaves it alone after all, where the entry can stand without it. */
  readonly onRemove?: () => void;
  readonly removeLabel?: string;
}

/**
 * The top of an invoice: what it is, and the way out of it. The buttons that finish
 * it are along the foot, under the total they save.
 */
export function InvoiceHeader({
  icon,
  title,
  subtitle,
  source,
}: {
  readonly icon: React.ReactNode;
  readonly title: string;
  readonly subtitle?: string;
  /** The order or note it bills, where it was loaded from one. */
  readonly source?: EntrySource | undefined;
}): React.JSX.Element {
  const { t } = useTranslation();
  const onCancel = useContext(RequestClose);
  const docked = useContext(Docked);

  return (
    <header className="sticky top-0 z-20 border-b border-line/70 bg-canvas">
      <div className="flex w-full items-center gap-3 px-3 py-2 sm:px-4 short:py-1.5">
        {/* The window covers the bar's menu button; on a wide screen the sidebar is
            beside it instead. */}
        {docked && (
          <button
            type="button"
            onClick={openMenu}
            aria-label={t('nav.openMenu')}
            title={t('invoice.menuHolds')}
            className="btn-icon -ms-1 size-9 shrink-0 lg:hidden"
          >
            <IconMenu />
          </button>
        )}
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-300">
          {icon}
        </span>
        <div className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:gap-3">
          <h2 className="truncate text-lg font-bold tracking-tight text-ink">{title}</h2>
          {subtitle && (
            <p className="hidden truncate text-sm text-ink-muted sm:block">{subtitle}</p>
          )}
          {source && (
            <span
              title={source.meaning}
              className="mt-0.5 inline-flex w-fit max-w-full shrink-0 items-center gap-1 rounded-full bg-brand-500/10 px-2 py-0.5 text-xs font-medium text-brand-700 sm:mt-0 dark:text-brand-300"
            >
              <IconLink className="size-3.5 shrink-0" />
              <span className="truncate">{source.label}</span>
              {source.onRemove && (
                <button
                  type="button"
                  onClick={source.onRemove}
                  aria-label={source.removeLabel}
                  title={source.removeLabel}
                  className="-me-1 grid size-5 place-items-center rounded-full hover:bg-brand-500/20"
                >
                  <IconClose className="size-3" />
                </button>
              )}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label={t('common.close')}
          title={`${t('common.close')} (Esc)`}
          className="btn-icon size-9 shrink-0 rounded-full text-ink-muted hover:bg-surface-3 hover:text-ink"
        >
          <IconClose className="size-5" />
        </button>
      </div>
    </header>
  );
}

/**
 * The bar along the foot of an invoice, held in view however far it scrolls: the
 * keys the screen answers to, and the buttons that finish it - every way to save
 * its own button, its key on it, the main one last and coloured.
 *
 * On a phone or a tablet, where the bill's card may be a scroll away, the total is
 * on the bar beside the buttons that save it - and on a wide screen too, whenever
 * the window is too short for the bill's own total to be in view.
 */
export function InvoiceActions({
  primary,
  secondary = [],
  hints,
  total,
  start,
}: {
  readonly primary: InvoiceAction;
  readonly secondary?: readonly InvoiceAction[];
  readonly hints?: React.ReactNode;
  readonly total?: { readonly label: string; readonly amount: string };
  /** At the bar's start, away from the buttons that save: Hold, and Load from. */
  readonly start?: React.ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();
  const onCancel = useContext(RequestClose);
  const bar = useRef<HTMLElement>(null);
  const billInView = useBillTotalInView(bar);
  // Every way to save asks first - the button or its key alike, since the keys
  // click the button.
  const [asking, setAsking] = useState<InvoiceAction | null>(null);

  const button = (action: InvoiceAction, main: boolean): React.JSX.Element => (
    <button
      key={action.label}
      type="button"
      onClick={() => setAsking(action)}
      disabled={action.disabled}
      {...(action.shortcut ? shortcutProps(action.shortcut) : {})}
      title={action.shortcut ? shortcutFor(action.shortcut) : undefined}
      className={clsx(
        main ? 'btn-primary' : 'btn-secondary',
        'flex-1 px-3 whitespace-nowrap max-[22.5rem]:px-2 sm:flex-none sm:px-4',
      )}
    >
      {action.icon && <span className="hidden sm:inline-flex">{action.icon}</span>}
      {action.label}
      {action.shortcut && (
        <kbd
          className={clsx(
            'hidden rounded px-1.5 py-px font-mono text-[10px] font-medium @[62rem]/actions:inline',
            main ? 'bg-black/20 text-white' : 'bg-surface-3 text-ink-muted',
          )}
        >
          {shortcutFor(action.shortcut)}
        </kbd>
      )}
    </button>
  );

  return (
    <footer
      ref={bar}
      className="sticky bottom-0 z-20 border-t border-line/70 bg-canvas shadow-[0_-4px_12px_-8px_rgb(15_23_42/0.15)]"
    >
      {/* By the bar's own width, as the sidebar beside it takes a share of the window's.
          The keys' names stand on the buttons only where every button fits with them, and
          the buttons go on to a second line before the last of them goes over the edge.
          The prompt below is outside: fixed to the window, it cannot be in a container. */}
      <div className="@container/actions">
        <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 sm:px-4">
          {start && <div className="flex shrink-0 items-center gap-2">{start}</div>}
          {total && (
            <div
              className={clsx(
                'flex min-w-0 items-baseline justify-between gap-2 sm:basis-auto sm:flex-col sm:items-start sm:gap-0',
                // Beside the buttons at the start on a phone, rather than a row of its own.
                start ? 'flex-1 sm:flex-none' : 'basis-full',
                billInView && 'lg:hidden',
              )}
            >
              <span className="text-xs text-ink-muted">{total.label}</span>
              <span className="text-lg leading-tight font-bold text-brand-600 tabular-nums dark:text-brand-300">
                {total.amount}
              </span>
            </div>
          )}
          {hints && <div className="hidden min-w-0 flex-1 lg:flex">{hints}</div>}
          <div className="flex w-full flex-wrap items-center gap-2 sm:ms-auto sm:w-auto">
            {/* Where a phone has three ways to save, this one is left to the cross at the
                head of the window: four across, two of them ran onto a second line. */}
            <button
              type="button"
              onClick={onCancel}
              className={clsx(
                'btn-secondary px-3 sm:px-4',
                secondary.length > 1 && 'max-sm:hidden',
              )}
            >
              {t('common.cancel')}
            </button>
            {secondary.map((action) => button(action, false))}
            {button(primary, true)}
          </div>
        </div>
      </div>
      {asking && (
        <ConfirmPrompt
          title={t('common.confirmSave')}
          body={asking.label}
          onConfirm={() => {
            const action = asking;
            setAsking(null);
            action.onClick();
          }}
          onCancel={() => setAsking(null)}
        />
      )}
    </footer>
  );
}

/**
 * Whether the bill's total, in its card at the bottom right, is in view: not
 * scrolled away, and not under the bar along the window's foot. Assumed so until the
 * browser says otherwise, and always so where it cannot say.
 */
function useBillTotalInView(bar: React.RefObject<HTMLElement | null>): boolean {
  const [inView, setInView] = useState(true);

  useEffect(() => {
    const footer = bar.current;
    const scroller = footer?.parentElement;
    const figure = scroller?.querySelector('[data-bill-total]');

    if (!footer || !scroller || !figure || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const watcher = new IntersectionObserver(
      ([entry]) => setInView(entry !== undefined && entry.intersectionRatio > 0.99),
      {
        root: scroller,
        // The bar sits over the foot of the scroll; under it is out of view.
        rootMargin: `0px 0px -${footer.offsetHeight}px 0px`,
        threshold: [0, 1],
      },
    );

    watcher.observe(figure);
    return () => watcher.disconnect();
  }, [bar]);

  return inView;
}

/**
 * The body of an invoice, the window's full width: the party, the items, and the
 * money along the foot.
 *
 * On a wide screen it is exactly the window's height - the items card stretches to
 * fill what the party and the money leave, and its lines scroll inside it - and when
 * the window is too short even for that, the whole of it scrolls. On a narrow
 * screen the cards simply stack.
 */
export function InvoiceBody({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="flex w-full flex-1 flex-col gap-2.5 px-3 py-2.5 sm:px-4 short:gap-2 short:py-2">
      {children}
    </div>
  );
}

/** Over a posted document being corrected: what saving it does, and why it is being changed. */
export function PostedEditBar({
  hint,
  label,
  reason,
  onReason,
}: {
  readonly hint: string;
  readonly label: string;
  readonly reason: string;
  readonly onReason: (reason: string) => void;
}): React.JSX.Element {
  return (
    <div className="alert-warn flex flex-wrap items-center gap-x-4 gap-y-2 py-2 text-xs">
      <p className="min-w-52 flex-1">{hint}</p>
      <label className="flex min-w-0 grow items-center gap-2 sm:grow-0">
        <span className="shrink-0 font-medium">{label}</span>
        <input
          value={reason}
          onChange={(event) => onReason(event.target.value)}
          className="field-input-sm min-w-0 grow sm:w-72"
          maxLength={400}
        />
      </label>
    </div>
  );
}

/** A card of an invoice, under a heading with its icon - or with none, for the party. */
export function InvoiceCard({
  icon,
  title,
  meta,
  actions,
  fill = false,
  children,
  className,
}: {
  readonly icon?: React.ReactNode;
  readonly title?: string;
  /** Beside the title, quieter: "3 items". */
  readonly meta?: React.ReactNode;
  /** At the end of the heading row. */
  readonly actions?: React.ReactNode;
  /** Takes whatever height the window has left, on a wide screen: the items. */
  readonly fill?: boolean;
  readonly children: React.ReactNode;
  readonly className?: string;
}): React.JSX.Element {
  return (
    <section
      className={clsx(
        'min-w-0 rounded-2xl border border-line bg-surface shadow-card',
        fill ? 'lg:flex lg:flex-1 lg:flex-col' : 'shrink-0',
        className,
      )}
    >
      {/*
        The heading wraps, so on a phone the buttons go under the title rather than
        off the edge: "Items", its count, the catalogue, Add item and Line columns are
        wider than 390px together.
      */}
      {title && (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-line/70 px-3 py-1.5 sm:px-4 short:py-1">
          <span className="shrink-0 text-brand-600 dark:text-brand-300">{icon}</span>
          <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
          {meta && (
            <span className="text-xs whitespace-nowrap text-ink-muted">{meta}</span>
          )}
          {actions && (
            <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
              {actions}
            </div>
          )}
        </div>
      )}
      <div
        className={clsx(
          'p-3 sm:p-3.5 short:p-2.5',
          fill && 'lg:flex lg:min-h-0 lg:flex-1 lg:flex-col',
        )}
      >
        {children}
      </div>
    </section>
  );
}

/**
 * The boxes along the top of a document, each taking the share of the row it needs: the
 * party (`invoice-party`) the most, a picker with a button on it (`invoice-pick`) more
 * than a date or a number, and the scan box (`invoice-scan`), which comes last, whatever
 * is left. How many fit a row goes by the window's own width, which beside the menu is a
 * good deal less than the screen's - two on a phone, where one to a row put the lines a
 * dozen boxes down. The shares are in `index.css`.
 */
export function InvoiceFields({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    // Over the cards after it: what a scan found drops down onto them.
    <div className="@container relative z-10">
      <div className="invoice-fields">{children}</div>
    </div>
  );
}

/**
 * Where the lines' table goes, inside the items card.
 *
 * On a wide screen it stretches to the card's height and scrolls inside it, under a
 * header row that stays put - laid out of the flow, so a long bill grows the
 * scroll rather than the window. It keeps at least two-fifths of the screen's height
 * for the lines, and more for what it holds, up to four lines or so: the items are
 * what the window is for, and a slot a line or two high had the counter scrolling
 * a box the size of a receipt. Where that and the money under it do not fit, the
 * window scrolls as a whole, and the bar along the foot keeps the total in view.
 * On a narrow screen it is as long as its lines.
 *
 * Enter moves on, as Tab does, through a line's boxes and on to the next line's
 * product - adding a line after the last one, once it names a product. Its
 * picker's Enter is its own until it has chosen; then it moves on too.
 */
export function InvoiceLines({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const content = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | null>(null);

  useEffect(() => {
    const box = content.current;
    if (!box || typeof ResizeObserver === 'undefined') return;

    const watcher = new ResizeObserver(() =>
      setRoom(Math.min(box.offsetHeight, LINES_ROOM)),
    );
    watcher.observe(box);
    return () => watcher.disconnect();
  }, []);

  return (
    <div
      className="@container/lines relative lg:min-h-[max(15rem,42vh,var(--lines-room,10rem))] lg:flex-1"
      style={
        room === null
          ? undefined
          : ({ '--lines-room': `${room}px` } as React.CSSProperties)
      }
      onKeyDown={moveOnEnter}
    >
      <div className="-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0 lg:absolute lg:inset-0 lg:overflow-auto">
        <div ref={content}>{children}</div>
      </div>
    </div>
  );
}

/** The most the lines keep for themselves, in pixels: the header, four lines, the totals. */
const LINES_ROOM = 288;

/** The boxes a line is typed into, its own row and the batch row under it. */
function lineBoxes(row: Element): HTMLInputElement[] {
  const rows: Element[] = [row];

  for (
    let next = row.nextElementSibling;
    next && !next.matches('[data-line-row]');
    next = next.nextElementSibling
  ) {
    rows.push(next);
  }

  return rows.flatMap((part) =>
    Array.from(
      part.querySelectorAll<HTMLInputElement>(
        'input:not([disabled]):not([readonly]):not([type="checkbox"]):not([type="hidden"])',
      ),
    ),
  );
}

/** The line a box belongs to: the row it is in, or the one over its batch row. */
function lineOf(box: HTMLElement): Element | null {
  let row: Element | null = box.closest('tr');

  while (row && !row.matches('[data-line-row]')) {
    row = row.previousElementSibling;
  }

  return row;
}

/**
 * Enter in a line: the next box, the next line's product, or a new line. Exported so a
 * list of lines outside an invoice - a bill of materials - moves the same way.
 */
export function moveOnEnter(event: React.KeyboardEvent<HTMLElement>): void {
  if (
    event.key !== 'Enter' ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.nativeEvent.isComposing
  ) {
    return;
  }

  const box = event.target;
  const row = box instanceof HTMLInputElement ? lineOf(box) : null;
  if (!(box instanceof HTMLInputElement) || !row) return;

  // A picker chose something only if it took the key for itself.
  if (box.getAttribute('role') === 'combobox' && !event.defaultPrevented) return;

  // The key is this handler's from here on: inside a form, Enter in a box would
  // otherwise also submit it - and save the document mid-entry.
  event.preventDefault();

  const boxes = lineBoxes(row);
  const next = boxes[boxes.indexOf(box) + 1];

  if (next) {
    next.focus();
    return;
  }

  let following = row.nextElementSibling;
  while (following && !following.matches('[data-line-row]')) {
    following = following.nextElementSibling;
  }

  if (following) {
    lineBoxes(following)[0]?.focus();
    return;
  }

  // The last box of the last line: another line, unless this one is still empty.
  const product = row.querySelector<HTMLInputElement>('[role="combobox"]');
  if (product && product.value.trim() !== '') buttonFor('add-line')?.click();
}

/**
 * Picks out a line once it is on screen - scrolled to, where the lines scroll, and
 * lit up for a moment - and, asked to, puts the cursor in its product: the line a
 * scan just added to, or the one Add item just made. `bodyRef` goes on the lines'
 * `<tbody>`, whose rows carry `data-line-row`.
 */
export function useLineAttention(): {
  readonly bodyRef: React.RefObject<HTMLTableSectionElement | null>;
  readonly attend: (
    line: number | 'last',
    options?: { readonly focus?: boolean | 'quantity' },
  ) => void;
} {
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const [wanted, setWanted] = useState<{
    readonly line: number | 'last';
    readonly focus: boolean | 'quantity';
  } | null>(null);

  useEffect(() => {
    if (!wanted) return;
    setWanted(null);

    const rows = bodyRef.current?.querySelectorAll<HTMLElement>('[data-line-row]');
    if (!rows || rows.length === 0) return;

    const row = wanted.line === 'last' ? rows[rows.length - 1] : rows[wanted.line];
    if (!row) return;

    // Only where the lines scroll inside their card; on a phone the page would jump
    // away from the scan box the next scan is typed into.
    if (window.matchMedia('(min-width: 64rem)').matches) {
      row.scrollIntoView({ block: 'nearest' });
    }

    row.classList.remove('line-flash');
    // Read back, so the browser starts the animation again for a line lit twice.
    void row.offsetWidth;
    row.classList.add('line-flash');

    if (wanted.focus === 'quantity') {
      // Its quantity, selected, so what is typed replaces it.
      const box = row.querySelector<HTMLInputElement>('[data-line-quantity]');
      box?.focus();
      box?.select();
    } else if (wanted.focus) {
      row.querySelector<HTMLInputElement>('[role="combobox"]')?.focus();
    }
  }, [wanted]);

  return {
    bodyRef,
    attend: (line, options) => setWanted({ line, focus: options?.focus ?? false }),
  };
}

/** Adds a line: in the items card's heading, where it stays in view, with its key. */
export function AddLineButton({
  onClick,
  keyed = true,
}: {
  readonly onClick: () => void;
  /** Whether the key presses this one: off for the second list of a form with two. */
  readonly keyed?: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <button
      {...(keyed ? shortcutProps('add-line') : {})}
      type="button"
      onClick={onClick}
      title={
        keyed
          ? `${t('invoice.addItem')} (${shortcutFor('add-line')})`
          : t('invoice.addItem')
      }
      className="inline-flex min-h-[26px] items-center gap-1.5 rounded-lg border border-brand-500/30 bg-brand-50 px-2.5 py-1 text-xs font-semibold whitespace-nowrap max-sm:min-h-11 max-sm:text-sm text-brand-700 transition hover:border-brand-500/50 hover:bg-brand-100 dark:bg-brand-500/15 dark:text-brand-200 dark:hover:bg-brand-500/25"
    >
      <IconPlus className="size-3.5" />
      {t('invoice.addItem')}
      {keyed && (
        <kbd className="hidden rounded bg-white/70 px-1 py-px font-mono text-[10px] font-medium text-brand-700/80 md:inline dark:bg-white/10 dark:text-brand-200/80">
          {shortcutFor('add-line')}
        </kbd>
      )}
    </button>
  );
}

/**
 * Over the lines of a form shorter than a whole document - a return, a transfer
 * request, a job's parts: what they are, how many there are, and the button that adds
 * one, where a document has them too.
 */
export function LinesHeading({
  title,
  count,
  onAdd,
  keyed = true,
  children,
}: {
  readonly title: string;
  readonly count: number;
  /** Left out where the lines can no longer be changed. */
  readonly onAdd?: (() => void) | undefined;
  /** Whether the key for a new line adds it here: see {@link AddLineButton}. */
  readonly keyed?: boolean;
  /** Any other way of filling these lines, before the button that adds one. */
  readonly children?: React.ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
      <h3 className="text-sm font-semibold text-ink">
        {title}{' '}
        <span className="text-xs font-normal whitespace-nowrap text-ink-muted">
          {t('invoice.itemCount', { count })}
        </span>
      </h3>
      {(onAdd || children) && (
        <div className="flex flex-wrap items-center gap-2">
          {children}
          {onAdd && <AddLineButton onClick={onAdd} keyed={keyed} />}
        </div>
      )}
    </div>
  );
}

/**
 * Under the lines while none of them names a product yet: the two ways to start,
 * with their keys, where the first item will appear.
 */
export function LinesEmptyHint({
  scan = true,
}: {
  /** Whether the screen has a scan box to point at. */
  readonly scan?: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 rounded-xl border border-dashed border-line-strong/70 px-4 py-3 text-center text-sm text-ink-muted">
      <p className="inline-flex items-center gap-2 font-medium text-ink">
        <IconBarcode className="size-5 text-brand-600 dark:text-brand-300" />
        {t('invoice.emptyLinesTitle')}
      </p>
      <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs">
        {scan && (
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-line bg-surface-2 px-1.5 py-px font-mono text-[10px]">
              {shortcutFor('scan')}
            </kbd>
            {t('invoice.emptyLinesScan')}
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <kbd className="rounded border border-line bg-surface-2 px-1.5 py-px font-mono text-[10px]">
            {shortcutFor('add-line')}
          </kbd>
          {t('invoice.emptyLinesAdd')}
        </span>
        <span className="inline-flex items-center gap-1">
          <kbd className="rounded border border-line bg-surface-2 px-1.5 py-px font-mono text-[10px]">
            Enter
          </kbd>
          {t('invoice.emptyLinesEnter')}
        </span>
      </p>
    </div>
  );
}

/** The heading over the lines' numbers. */
export function LineNumberHeader(): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <th className="line-number-column rounded-s-lg py-2.5 ps-3 pe-1 text-start font-medium">
      <span aria-hidden="true">#</span>
      <span className="sr-only">{t('invoice.lineNumber')}</span>
    </th>
  );
}

/** A line's number, so "the third one" can be found and said. */
export function LineNumberCell({
  number,
}: {
  readonly number: number;
}): React.JSX.Element {
  return (
    <td className="line-number-cell py-1 ps-3 pe-1 text-start text-xs font-medium text-ink-subtle tabular-nums">
      {number}
    </td>
  );
}

/**
 * The foot of an invoice, under its lines: its cards - the party, the rates, the
 * payment, the bill - side by side where there is room, so they take the height of the
 * tallest rather than the sum of them all. How many there are decides the columns; see
 * `.invoice-foot`.
 */
export function InvoiceFooter({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="@container/foot shrink-0">
      <div className="invoice-foot" data-cards={Children.toArray(children).length}>
        {children}
      </div>
    </div>
  );
}

/** One card of the foot, under a heading - with, at its far end, what it comes to. */
export function FooterSection({
  icon,
  title,
  aside,
  highlight = false,
  children,
  className,
}: {
  readonly icon?: React.ReactNode;
  readonly title?: string;
  readonly aside?: React.ReactNode;
  /** Tinted and bordered in the brand colour: the bill's total. */
  readonly highlight?: boolean;
  readonly children: React.ReactNode;
  readonly className?: string | undefined;
}): React.JSX.Element {
  return (
    <section
      className={clsx(
        '@container/card flex min-w-0 flex-col rounded-2xl border p-3.5 shadow-card short:p-3',
        highlight
          ? 'border-brand-500/35 bg-brand-50 dark:bg-brand-500/10'
          : 'border-line bg-surface',
        className,
      )}
    >
      {title && (
        <div className="mb-2 flex items-center gap-2 short:mb-1.5">
          {icon && (
            <span className="shrink-0 text-brand-600 dark:text-brand-300">{icon}</span>
          )}
          <h4 className="text-sm font-semibold text-ink">{title}</h4>
          {aside && <div className="ms-auto min-w-0">{aside}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** A small caption over its box: the payment's fields, two to a row on the foot. */
export function CompactField({
  label,
  children,
  className,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
  readonly className?: string;
}): React.JSX.Element {
  return (
    <label className={clsx('flex min-w-0 flex-col gap-1', className)}>
      <span className="truncate text-xs text-ink-muted">{label}</span>
      {children}
    </label>
  );
}

/**
 * A figure in the shape of a field - the caption over a box - for the payment's
 * worked-out amounts, so they line up with the boxes typed into beside them.
 */
export function ValueField({
  label,
  value,
  tone = 'plain',
  className,
}: {
  readonly label: string;
  readonly value: string;
  /** `due` for money still owed, `good` for change to hand back. */
  readonly tone?: 'plain' | 'strong' | 'due' | 'good';
  readonly className?: string;
}): React.JSX.Element {
  return (
    <div className={clsx('flex min-w-0 flex-col gap-1', className)}>
      <span className="truncate text-xs text-ink-muted">{label}</span>
      <span
        className={clsx(
          'flex min-h-8 grow items-center justify-end rounded-lg bg-surface-2 px-2.5 text-sm tabular-nums',
          tone === 'plain' ? 'font-medium text-ink' : 'font-semibold',
          tone === 'strong' && 'text-ink',
          tone === 'due' && 'text-red-600 dark:text-red-400',
          tone === 'good' && 'text-emerald-700 dark:text-emerald-400',
        )}
      >
        <span className="bidi-text min-w-0 truncate" title={value}>
          {value}
        </span>
      </span>
    </div>
  );
}

/** What a bill is built from, for its card to set out line by line. */
export interface BillBreakdown {
  /** Lines with a product on them. */
  readonly items: number;
  readonly quantity: number;
  /** The goods at their rates, before any discount. */
  readonly gross: number;
  /** What came off the lines. Positive: it is shown as a deduction. */
  readonly discount: number;
  /** What the tax is worked on: the lines less their discounts. */
  readonly taxable: number;
  readonly tax: number;
  readonly showTax: boolean;
  /** The tax line's caption where it says more than "Tax": "Tax (GST)". */
  readonly taxLabel?: string;
  /** Each additional ledger with an amount, signed the way it moves the total. */
  readonly charges: readonly { readonly label: string; readonly amount: number }[];
  /**
   * The goods' total - after their discounts, with their tax - set out as a total of its
   * own before the additional ledgers and the round off, as a sale's bill reads: Total,
   * the ledgers, Round off, Grand total.
   */
  readonly subtotal?: boolean;
  /** What rounding moved the total by; absent where the document is not rounded. */
  readonly roundOff?: number;
}

/**
 * The bill, picked out: how it comes to its total - the items and their quantity,
 * the goods, what came off them, the tax, and each additional ledger with what it
 * adds or takes off - and the total itself at the foot, in the bottom corner, where
 * a bill's total is read.
 */
export function BillCard({
  label,
  total,
  breakdown,
  money,
  charges: chargeEditor,
}: {
  readonly label: string;
  readonly total: number;
  readonly breakdown: BillBreakdown;
  readonly money: (value: number) => string;
  /**
   * The additional ledgers to enter here, among the bill's figures, where the firm
   * keeps them in the bill rather than in a card of their own. Drawn in place of
   * their figures, which the boxes already show.
   */
  readonly charges?: React.ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();
  const {
    items,
    quantity,
    gross,
    discount,
    taxable,
    tax,
    showTax,
    taxLabel,
    charges,
    subtotal = false,
    roundOff,
  } = breakdown;
  const signed = (value: number): string =>
    `${value < 0 ? '−' : '+'}${money(Math.abs(value))}`;

  return (
    <FooterSection
      highlight
      icon={<IconReceipt className="size-5" />}
      title={t('invoice.bill')}
    >
      <div className="divide-y divide-brand-500/15">
        <div className="pb-1">
          <FigureRow
            label={t('invoice.items')}
            value={t('invoice.itemsQty', { count: items, qty: quantityText(quantity) })}
          />
          <FigureRow label={t('invoice.itemsTotal')} value={money(gross)} />
          {discount !== 0 && (
            <FigureRow
              label={t('documents.discount')}
              value={`−${money(Math.abs(discount))}`}
            />
          )}
          {showTax && <FigureRow label={t('documents.taxable')} value={money(taxable)} />}
          {(showTax || tax !== 0) && (
            <FigureRow label={taxLabel ?? t('documents.tax')} value={money(tax)} />
          )}
        </div>
        {subtotal && (
          <div className="py-1">
            <FigureRow
              label={t('invoice.total')}
              value={money(taxable + tax)}
              muted={false}
            />
          </div>
        )}
        {chargeEditor && <div className="py-1.5">{chargeEditor}</div>}
        {((!chargeEditor && charges.length > 0) || roundOff !== undefined) && (
          <div className="pt-1">
            {(chargeEditor ? [] : charges).map((charge) => (
              <FigureRow
                key={charge.label}
                label={
                  <span className="block truncate" title={charge.label}>
                    {charge.label}
                  </span>
                }
                value={signed(charge.amount)}
              />
            ))}
            {roundOff !== undefined && (
              <FigureRow label={t('invoice.roundOff')} value={signed(roundOff)} />
            )}
          </div>
        )}
      </div>
      <BillTotal label={label} value={money(total)} />
    </FooterSection>
  );
}

/** What a document comes to, large, along the foot of its last card. */
export function BillTotal({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}): React.JSX.Element {
  return (
    <div
      data-bill-total
      className="mt-auto flex items-baseline justify-between gap-3 border-t border-brand-500/25 pt-2"
    >
      <span className="text-sm font-semibold text-ink">{label}</span>
      <span className="truncate text-2xl leading-tight font-bold text-brand-600 tabular-nums sm:text-3xl short:text-2xl dark:text-brand-300">
        {value}
      </span>
    </div>
  );
}

/** One figure in the row of totals under the lines, under the column it adds up. */
export interface LinesTotalCell {
  readonly key: string;
  /** The column's caption, for the phone, where the row is a card. */
  readonly label?: string;
  readonly value?: string;
}

/**
 * The row under the lines that adds them up, column by column - quantity, rate,
 * discount, tax, net, total - held at the foot of the lines however far they
 * scroll, as the header row is held at their head.
 */
export function LinesTotalRow({
  label,
  span,
  cells,
}: {
  readonly label: string;
  /** How many columns the caption covers: the product's and any beside it. */
  readonly span: number;
  /** The rest of the row, one per column, the last the actions column. */
  readonly cells: readonly LinesTotalCell[];
}): React.JSX.Element {
  return (
    <tfoot className="sticky bottom-0 z-10 bg-surface-2 text-sm font-semibold text-ink">
      <tr>
        <td colSpan={span} className="rounded-s-lg px-3 py-2.5 text-start">
          {label}
        </td>
        {cells.map((cell, index) => (
          <td
            key={cell.key}
            {...(cell.label ? { 'data-label': cell.label } : {})}
            className={clsx(
              'px-2 py-2.5 text-end whitespace-nowrap tabular-nums',
              index === cells.length - 1 && 'rounded-e-lg',
            )}
          >
            {cell.value ?? ''}
          </td>
        ))}
      </tr>
    </tfoot>
  );
}

/** The fields a party's card can show: a customer's or a supplier's. */
export interface PartyDetails {
  readonly code: string;
  readonly name: string;
  readonly contact: {
    readonly mobileNumber: string | null;
    readonly phone: string | null;
    readonly addressLine1: string | null;
    readonly addressLine2: string | null;
  };
  readonly terms: {
    readonly creditLimit: number | null;
    readonly creditDays: number | null;
  };
  readonly taxDetails: { readonly registrationNumber: string | null };
}

/**
 * Puts the cursor in the open invoice's party picker - the customer or supplier box,
 * marked `data-party-field` - with its list open.
 */
export function focusPartyField(): void {
  const field = activeDialog()?.querySelector<HTMLElement>('[data-party-field]');
  if (field) actOn(field);
}

/**
 * Who the document is for, at a glance: the party's name and code, how to reach
 * them, their tax registration, and the credit they are allowed. With nobody chosen,
 * a button that goes to the box to choose them in.
 */
export function PartyCard({
  icon,
  title,
  party,
  empty,
  choose,
  money,
  className,
  hideDetails = false,
  children,
}: {
  readonly icon: React.ReactNode;
  readonly title: string;
  readonly party: PartyDetails | undefined;
  /**
   * Leave out the account's mobile, address, tax number and credit: a walk-in sale's
   * account has none, and the customer's own are typed in the fields below instead.
   */
  readonly hideDetails?: boolean;
  /** Said when nobody is chosen yet. */
  readonly empty: string;
  /** The button's caption when nobody is chosen: "Choose customer". */
  readonly choose?: string;
  readonly money: (value: number) => string;
  readonly className?: string;
  /** Fields that belong with the party, under its details: the billing name, the narration. */
  readonly children?: React.ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();

  const rows: readonly (readonly [string, string])[] = party
    ? [
        [
          t('customers.mobile'),
          [party.contact.mobileNumber, party.contact.phone].filter(Boolean).join(' · '),
        ],
        [
          t('customers.address'),
          [party.contact.addressLine1, party.contact.addressLine2]
            .filter(Boolean)
            .join(', '),
        ],
        // The short caption: an Indian number is fifteen characters, and has to stay whole.
        [t('invoice.taxNo'), party.taxDetails.registrationNumber ?? ''],
        [
          t('customers.creditLimit'),
          party.terms.creditLimit == null
            ? ''
            : party.terms.creditDays
              ? t('invoice.creditTerms', {
                  limit: money(party.terms.creditLimit),
                  days: party.terms.creditDays,
                })
              : money(party.terms.creditLimit),
        ],
      ]
    : [];

  return (
    <FooterSection icon={icon} title={title} className={className}>
      {party ? (
        <>
          <p
            className="bidi-text line-clamp-2 text-sm font-semibold text-ink"
            title={party.name}
          >
            {party.name}
          </p>
          {/* The code under the name, unless it is the name over again. */}
          {party.code.trim().localeCompare(party.name.trim(), undefined, {
            sensitivity: 'base',
          }) !== 0 && <p className="text-xs text-ink-muted">{party.code}</p>}
          {/* Only what the account has: a caption with nothing after it - no tax
              number, no credit limit, no address - is left out rather than dashed. */}
          <div className={clsx('@container mt-2', hideDetails && 'hidden')}>
            {/* The captions take the room they need and no more: a number cut short is no
                number, and the card is a narrow one. */}
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
              {rows
                .filter(([, value]) => value.trim() !== '')
                .map(([label, value]) => (
                  <Fragment key={label}>
                    <dt className="text-ink-muted">{label}</dt>
                    <dd
                      className={clsx(
                        'line-clamp-3 text-ink wrap-anywhere',
                        // A long number in a card too narrow to hold it beside its caption
                        // goes under it, whole, rather than breaking in the middle.
                        value.length > 12 &&
                          !value.includes(' ') &&
                          '@max-[14rem]:col-span-2',
                      )}
                      title={value}
                    >
                      {value}
                    </dd>
                  </Fragment>
                ))}
            </dl>
          </div>
        </>
      ) : (
        <div className="flex flex-1 flex-col items-start gap-2.5">
          <p className="text-sm text-ink-muted">{empty}</p>
          {choose && (
            <button
              type="button"
              onClick={focusPartyField}
              className="btn-secondary btn-sm"
            >
              <IconSearch className="size-3.5" />
              {choose}
            </button>
          )}
        </div>
      )}
      {children && (
        <div className="mt-3 space-y-2.5 border-t border-line pt-3 short:mt-2 short:pt-2">
          {children}
        </div>
      )}
    </FooterSection>
  );
}

/** A line of figures where the value is right-aligned: the bill's breakdown. */
export function FigureRow({
  label,
  value,
  muted = true,
}: {
  readonly label: React.ReactNode;
  readonly value: React.ReactNode;
  readonly muted?: boolean;
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5 text-sm short:py-px">
      <span className={muted ? 'text-ink-muted' : 'font-medium text-ink'}>{label}</span>
      <span className="font-medium text-ink tabular-nums">{value}</span>
    </div>
  );
}

/** The longest narration any document takes, as the server holds it. */
export const NARRATION_LIMIT = 500;

/**
 * The narration, as one line among the party's fields - with how much of it is
 * used beside the caption once something is typed.
 */
export function NarrationInput({
  value,
  onChange,
  label,
  required = false,
  className,
  compact = false,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly label: string;
  /** Whether the document says why, rather than only having the room to. */
  readonly required?: boolean;
  readonly className?: string;
  /** The small box of a card in the foot, rather than the full height of the fields. */
  readonly compact?: boolean;
}): React.JSX.Element {
  const id = useId();

  return (
    <Field
      label={label}
      required={required}
      htmlFor={id}
      className={className}
      aside={value.length > 0 ? `${value.length}/${NARRATION_LIMIT}` : undefined}
    >
      {/* A text area, so Enter starts a new line instead of submitting the form and
          saving the document. Ctrl+Enter still saves. */}
      <textarea
        id={id}
        value={value}
        maxLength={NARRATION_LIMIT}
        rows={compact ? 2 : 3}
        onChange={(event) => onChange(event.target.value)}
        className={clsx(
          compact ? 'field-input-sm' : 'field-input',
          'h-auto resize-y py-1.5',
        )}
      />
    </Field>
  );
}

/** Takes a line off the document: a bin, the same on every invoice. */
export function RemoveLineButton({
  onClick,
  label,
  disabled = false,
}: {
  readonly onClick: () => void;
  readonly label: string;
  /** The last line of a document, which cannot go. */
  readonly disabled?: boolean;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="inline-grid size-9 place-items-center rounded-lg border border-line text-ink-muted transition hover:border-red-300 hover:bg-red-50 hover:text-red-600 disabled:pointer-events-none disabled:opacity-40 dark:hover:bg-red-500/10 dark:hover:text-red-400"
    >
      <IconTrash className="size-4" />
    </button>
  );
}

/**
 * A numeric input cell in the lines table: aligned to the right (end) directly
 * beneath its header across all resolutions, formatted in monospaced tabular numerals.
 */
export function NumberCell({
  value,
  onChange,
  label,
  error,
  subtitle,
  placeholder,
  readOnly = false,
  step = 'any',
  min = '0',
  concealed = false,
  quantity = false,
  holds = quantity ? 'count' : 'amount',
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly label: string;
  /** The line's quantity: where the cursor goes when a line is to be counted again. */
  readonly quantity?: boolean;
  /** What it has to have room for. A percentage takes no more than a count does. */
  readonly holds?: 'count' | 'amount' | 'price';
  /**
   * Not shown yet - a line's quantity and rate wait for its product. The box is
   * still there, invisible, so Enter from the product lands in it and it appears.
   */
  readonly concealed?: boolean;
  readonly error?: string | undefined;
  readonly subtitle?: string | undefined;
  readonly placeholder?: string | undefined;
  /** Shown, not typed into - and passed over by Enter and Tab. */
  readonly readOnly?: boolean;
  readonly step?: string;
  readonly min?: string;
}): React.JSX.Element {
  const noted = subtitle !== undefined && !concealed;

  return (
    // In a table the note hangs in the room under the box, so the box itself stays in
    // line with the others along its row.
    <td
      data-label={label}
      className={clsx('px-2 text-end', noted ? 'py-1 sm:relative sm:py-3' : 'py-1')}
    >
      <input
        type="number"
        inputMode="decimal"
        step={step}
        min={min}
        aria-label={label}
        value={value}
        placeholder={placeholder}
        readOnly={readOnly}
        tabIndex={readOnly || concealed ? -1 : undefined}
        aria-invalid={error ? true : undefined}
        {...(quantity ? { 'data-line-quantity': '' } : {})}
        {...(concealed ? { 'data-concealed': '' } : {})}
        onChange={(event) => onChange(event.target.value)}
        className={clsx(
          'field-input-sm ms-auto text-end font-mono tabular-nums',
          `line-${holds}`,
          readOnly && 'bg-surface-2 text-ink-muted',
          error && 'field-invalid',
          concealed &&
            'pointer-events-none opacity-0 focus:pointer-events-auto focus:opacity-100',
        )}
      />
      {noted && (
        <span className="col-start-2 mt-0.5 block text-end text-[10px] text-ink-muted tabular-nums sm:absolute sm:end-2 sm:top-[calc(50%+1rem)] sm:mt-0 sm:leading-3 sm:whitespace-nowrap">
          {subtitle}
        </span>
      )}
    </td>
  );
}
