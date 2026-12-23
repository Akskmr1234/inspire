import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { useSession } from '@/stores/session';

/**
 * Controls that take a right to change, shown to whoever may read them.
 *
 * Without the right every box and button inside is switched off, by the one thing a
 * browser has for it: a disabled fieldset. The server refuses the change anyway; what it
 * cannot do is stop somebody working through a page of switches before finding out.
 */
export function Locked({
  right,
  className,
  children,
}: {
  /** What it takes to change them; null where the controls answer for themselves. */
  readonly right: string | null;
  readonly className?: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const can = useSession((state) => state.can);

  return (
    <fieldset
      disabled={right !== null && !can(right)}
      className={clsx('min-w-0', className)}
    >
      {children}
    </fieldset>
  );
}

/** Says why the controls below are switched off, where they are. */
export function LockedNotice({
  right,
}: {
  readonly right: string;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const can = useSession((state) => state.can);

  return can(right) ? null : (
    <p className="alert-warn text-sm">{t('common.readOnlyRole')}</p>
  );
}
