import { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { currentBranchId, currentFirmId } from '@/lib/api';
import { BranchSwitcher, useSwitchableBranches } from '@/components/BranchSwitcher';
import { FirmSwitcher, useSwitchableFirms } from '@/components/FirmSwitcher';
import { IconBuilding, IconChevron } from '@/components/icons';

/**
 * Where the session works - its firm and branch - as one button, opening a panel with
 * the two choices at full width.
 *
 * For a bar with no room for two pickers side by side. On a phone each got a quarter of
 * the width and showed "Inspir" and "Head"; on an upright tablet the two took so much
 * that the screen's own title had none. The button names the branch, with the firm above
 * it where there is more than one, and the panel shows both names whole. Nothing at all
 * for someone who works in one firm and one branch.
 *
 * The panel is put on the page itself and not in the bar. The bar blurs what passes
 * under it, which makes it the frame of anything fixed inside it: a shade meant to cover
 * the screen covered the bar alone, and a tap on the page left the panel open.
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

  if (firms.length < 2 && branches.length < 2) return null;

  const firm = firms.find((one) => one.firmId === currentFirmId());
  const branch = branches.find((one) => one.branchId === currentBranchId());
  const title = t('workplace.title');

  return (
    <div className={clsx('min-w-0', className)}>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          type="button"
          aria-label={`${title}: ${[firm?.name, branch?.name].filter(Boolean).join(', ')}`}
          className="group flex h-11 w-full min-w-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-start transition hover:border-line-strong active:scale-[0.98]"
        >
          {/* On the narrowest phones the name needs the room more than the icons do. */}
          <IconBuilding className="size-4 shrink-0 text-ink-subtle max-[22.5rem]:hidden" />
          {/* By their own letters: an English name on an Arabic screen is cut at its end,
              and not at the word it starts with. */}
          <span className="min-w-0 flex-1 leading-tight rtl:text-right">
            {firms.length > 1 && firm && (
              <span
                dir="auto"
                className="block truncate text-[0.6875rem] text-ink-muted rtl:text-right"
              >
                {firm.name}
              </span>
            )}
            <span
              dir="auto"
              className="block truncate text-sm font-medium text-ink max-[22.5rem]:text-[0.8125rem] rtl:text-right"
            >
              {branch?.name ?? firm?.name ?? title}
            </span>
          </span>
          <IconChevron className="size-4 shrink-0 rotate-90 text-ink-subtle transition-transform group-data-[state=open]:-rotate-90 max-[22.5rem]:hidden" />
        </Popover.Trigger>
        <Popover.Portal>
          <div>
            {/* Takes the tap that closes the panel, so it presses nothing under it. A button
                of its own, and not the library's locked page: Safari on a phone says
                nothing of a tap that lands on what cannot be pressed, and the panel stayed
                open over a page that answered to nothing. */}
            <button
              type="button"
              aria-label={t('common.close')}
              tabIndex={-1}
              onClick={() => setOpen(false)}
              className="fixed inset-0 z-40 cursor-default bg-black/20"
            />
            <Popover.Content
              aria-label={title}
              align="end"
              sideOffset={8}
              collisionPadding={12}
              className="z-50 w-(--radix-popover-content-available-width) space-y-3 rounded-xl border border-line bg-surface p-4 shadow-float sm:w-80"
            >
              <p className="text-sm font-semibold text-ink">{title}</p>
              <FirmSwitcher wide />
              <BranchSwitcher wide />
            </Popover.Content>
          </div>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
