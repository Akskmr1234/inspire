import clsx from 'clsx';

/** One way of looking at the same figures. */
export interface ViewOption<TView extends string> {
  readonly value: TView;
  readonly label: string;
  readonly icon?: (props: { readonly className?: string }) => React.JSX.Element;
}

/**
 * The choice between ways of looking at one report: a tree or a register, one column or
 * two. The same control on every report, at the far end of its filters.
 */
export function ViewSwitch<TView extends string>({
  label,
  value,
  options,
  onChange,
}: {
  /** What is being chosen, for a reader who cannot see that the buttons are one group. */
  readonly label: string;
  readonly value: TView;
  readonly options: readonly ViewOption<TView>[];
  readonly onChange: (value: TView) => void;
}): React.JSX.Element {
  return (
    <div role="group" aria-label={label} className="view-switch">
      {options.map(({ value: option, label: name, icon: Icon }) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
          className={clsx('view-switch-option', option === value && 'is-chosen')}
        >
          {Icon && <Icon className="size-4 shrink-0" />}
          <span>{name}</span>
        </button>
      ))}
    </div>
  );
}
