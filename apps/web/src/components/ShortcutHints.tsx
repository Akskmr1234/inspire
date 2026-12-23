import { useTranslation } from 'react-i18next';
import { describe, ENTRY_SHORTCUTS, type EntryAction } from '@/lib/shortcuts';

/**
 * The keys an entry screen answers to, in a line along its foot: learnt by being in
 * front of the person on every bill rather than in a list nobody opens.
 *
 * Wide screens only. On a phone there is no keyboard to press them with.
 */
export function ShortcutHints({
  actions,
  buying = false,
}: {
  readonly actions: readonly EntryAction[];
  /** A document from a supplier: the key that chooses the customer chooses them. */
  readonly buying?: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();

  const hint = (keys: string, label: string): React.JSX.Element => (
    <li key={keys} className="flex items-center gap-1 whitespace-nowrap">
      <kbd className="rounded border border-line bg-surface-2 px-1.5 py-px font-mono text-[10px] text-ink shadow-xs">
        {keys}
      </kbd>
      <span>{label}</span>
    </li>
  );

  return (
    <ul
      aria-label={t('shortcuts.title')}
      // One line, whatever the window has room for: the keys that do not fit wrap out of
      // sight rather than making the bar four lines tall. The way to all of them is first,
      // so it is the last to go - whole, over the edge, behind a first item of no width.
      className="hidden h-5 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2 overflow-hidden text-[11px] text-ink-muted lg:flex"
    >
      <li aria-hidden="true" className="-me-3 h-5 w-0" />
      {hint(describe({ code: 'Slash', alt: true }), t('shortcuts.hint.all'))}
      {actions.map((action) => {
        const shortcut = ENTRY_SHORTCUTS.find((candidate) => candidate.action === action);
        const word = action === 'customer' && buying ? 'supplier' : action;
        return shortcut ? hint(describe(shortcut), t(`shortcuts.hint.${word}`)) : null;
      })}
    </ul>
  );
}
