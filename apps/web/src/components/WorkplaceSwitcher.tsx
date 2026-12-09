import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { currentBranchId, currentFirmId } from '@/lib/api';
import { BranchSwitcher, useSwitchableBranches } from '@/components/BranchSwitcher';
import { FirmSwitcher, useSwitchableFirms } from '@/components/FirmSwitcher';
import { IconBuilding, IconChevron } from '@/components/icons';

/**
 * Where the session works - its firm and branch - as one button on a phone, opening
 * a panel with the two choices at full width.
 *
 * A phone's bar has room for one name, not two pickers side by side: at 390px each
 * got a quarter of the width and showed "Inspir" and "Head". The button gives the
 * branch the room the screen's title would take on a wider screen, with the firm
 * above it where there is more than one, and the panel shows both names whole.
 * Nothing at all for someone who works in one firm and one branch.
 */
export function WorkplaceSwitcher({
  className,
}: {
  readonly className?: string;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const firms = useSwitchableFirms();
  const branches = useSwitchableBranches();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return undefined;

    const close = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };

    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open]);

  if (firms.length < 2 && branches.length < 2) return null;

  const firm = firms.find((one) => one.firmId === currentFirmId());
  const branch = branches.find((one) => one.branchId === currentBranchId());
  const title = t('workplace.title');

  return (
    <div className={clsx('min-w-0', className)}>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`${title}: ${[firm?.name, branch?.name].filter(Boolean).join(', ')}`}
        onClick={() => setOpen((shown) => !shown)}
        className="flex h-11 w-full min-w-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-start transition hover:border-line-strong active:scale-[0.98]"
      >
        {/* On the narrowest phones the name needs the room more than the icons do. */}
        <IconBuilding className="size-4 shrink-0 text-ink-subtle max-[22.5rem]:hidden" />
        <span className="min-w-0 flex-1 leading-tight">
          {firms.length > 1 && firm && (
            <span className="block truncate text-[0.6875rem] text-ink-muted">
              {firm.name}
            </span>
          )}
          <span className="block truncate text-sm font-medium text-ink max-[22.5rem]:text-[0.8125rem]">
            {branch?.name ?? firm?.name ?? title}
          </span>
        </span>
        <IconChevron
          className={clsx(
            'size-4 shrink-0 text-ink-subtle transition-transform max-[22.5rem]:hidden',
            open ? '-rotate-90' : 'rotate-90',
          )}
        />
      </button>

      {open && (
        <>
          {/* Anywhere outside the panel closes it, as a tap away does on a phone. */}
          <button
            type="button"
            aria-label={t('common.close')}
            tabIndex={-1}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 cursor-default bg-black/20"
          />
          <div
            id={panelId}
            role="dialog"
            aria-label={title}
            className="fixed inset-x-3 top-16 z-50 space-y-3 rounded-xl border border-line bg-surface p-4 shadow-float"
          >
            <p className="text-sm font-semibold text-ink">{title}</p>
            <FirmSwitcher wide />
            <BranchSwitcher wide />
          </div>
        </>
      )}
    </div>
  );
}
