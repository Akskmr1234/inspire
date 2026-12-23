import type { Query } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { unanswered } from '@/lib/api';

/** Whether something the screen reads is missing for want of an answer. */
export const isUnread = (query: Query): boolean =>
  query.state.status === 'error' &&
  query.getObserversCount() > 0 &&
  unanswered(query.state.error);

/**
 * What a list without rows says: that it is still being read, that it could not be, or
 * that there are none - which is only known once it has been.
 */
export function noRowsWords(
  t: TFunction,
  query: { readonly isPending: boolean; readonly isError: boolean },
  none: string,
): string {
  if (query.isPending) return t('common.loading');
  return query.isError ? t('failure.notLoaded') : none;
}
