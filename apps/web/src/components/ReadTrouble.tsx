import { useCallback, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { IconWarning } from '@/components/icons';
import { isUnread } from '@/lib/unread';

/**
 * Says that part of the screen is missing because the server did not answer, and asks
 * for it again. A list says so itself where it would have been (`LoadFailed`), and this
 * then stays away; a picker with nothing in it, or a menu short of its entries, does not.
 */
export function ReadTrouble(): React.JSX.Element | null {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const cache = queryClient.getQueryCache();

  const troubled = useSyncExternalStore(
    useCallback((changed) => cache.subscribe(changed), [cache]),
    () => cache.getAll().some(isUnread),
  );

  if (!troubled) return null;

  // At the top, where neither a screen nor a window has a button in the middle; on a phone
  // the title takes all of that, so above the two rows of buttons a window ends with. Beside
  // the rest of the page and live, so that a window does not hide it from a screen reader.
  return createPortal(
    <div
      role="status"
      aria-live="polite"
      className="read-trouble no-print animate-rise pointer-events-none fixed inset-x-4 bottom-32 z-[60] flex justify-center sm:top-2 sm:bottom-auto"
    >
      <p className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3.5 py-2 text-sm text-ink shadow-float">
        <IconWarning className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span>{t('failure.partMissing')}</span>
        <button
          type="button"
          onClick={() => void queryClient.refetchQueries({ predicate: isUnread })}
          className="font-semibold whitespace-nowrap text-brand-700 underline underline-offset-2 dark:text-brand-300"
        >
          {t('common.retry')}
        </button>
      </p>
    </div>,
    document.body,
  );
}
