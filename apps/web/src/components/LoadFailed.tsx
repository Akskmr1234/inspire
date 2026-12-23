import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import type { ApiError } from '@/lib/api';
import { isUnread } from '@/lib/unread';

/**
 * Why something could not be read, with a way to ask for it again. Shown in place of
 * what was asked for: a window left empty says neither.
 */
export function LoadFailed({
  query,
}: {
  readonly query: {
    readonly error: ApiError | null;
    readonly refetch: () => unknown;
  };
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  if (!query.error) return null;

  const retry = (): void => {
    void query.refetch();
    // The lost connection took more than this with it: a picker, or a part of the menu.
    // Once each: what is already being asked for again is not asked for twice.
    void queryClient.refetchQueries({ predicate: isUnread }, { cancelRefetch: false });
  };

  return (
    <div
      role="alert"
      className="alert-error load-failed flex flex-wrap items-baseline gap-x-3 gap-y-1"
    >
      <p>{query.error.detail || query.error.code}</p>
      <button
        type="button"
        onClick={retry}
        className="no-print font-semibold underline underline-offset-2 hover:no-underline"
      >
        {t('common.retry')}
      </button>
    </div>
  );
}
