import clsx from 'clsx';

/** Tabs across the top of a screen that does several related things. */
export function PageTabs<TTab extends string>({
  tabs,
  value,
  onChange,
}: {
  readonly tabs: readonly { readonly value: TTab; readonly label: string }[];
  readonly value: TTab;
  readonly onChange: (tab: TTab) => void;
}): React.JSX.Element {
  return (
    <nav role="tablist" className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((tab, index) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={tab.value === value}
          tabIndex={tab.value === value ? 0 : -1}
          onClick={() => onChange(tab.value)}
          onKeyDown={(event) => {
            const rtl =
              event.currentTarget.closest('[dir]')?.getAttribute('dir') === 'rtl';
            const next = event.key === (rtl ? 'ArrowLeft' : 'ArrowRight');
            const previous = event.key === (rtl ? 'ArrowRight' : 'ArrowLeft');
            if (!next && !previous && event.key !== 'Home' && event.key !== 'End') return;
            event.preventDefault();
            const target =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? tabs.length - 1
                  : (index + (next ? 1 : -1) + tabs.length) % tabs.length;
            const chosen = tabs[target];
            if (!chosen) return;
            onChange(chosen.value);
            event.currentTarget.parentElement
              ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
              [target]?.focus();
          }}
          className={clsx(
            '-mb-px shrink-0 border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition',
            tab.value === value
              ? 'border-brand-600 text-brand-700 dark:border-brand-400 dark:text-brand-300'
              : 'border-transparent text-ink-muted hover:border-line-strong hover:text-ink',
          )}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  );
}
