import { useEffect, useState } from 'react';
import { renewForGrants } from '@/lib/api';

/**
 * The firms or branches this session may switch to, out of those the user holds.
 *
 * The session's token lists them as they were at sign-in, and the server goes by the
 * token. One granted since - by an administrator, or the user on their own account - is
 * held but not yet carried, so the session is renewed for it, once, and it is offered
 * as soon as the new token is in: no signing out and in again.
 */
export function useSessionGrants(
  held: readonly string[] | undefined,
  carried: () => readonly string[],
): readonly string[] {
  const [, setRenewals] = useState(0);
  const key = (held ?? []).join(',');

  useEffect(() => {
    if (key === '') return;
    let live = true;

    void renewForGrants(key.split(','), carried()).then((renewed) => {
      if (renewed && live) setRenewals((count) => count + 1);
    });

    return () => {
      live = false;
    };
  }, [key, carried]);

  return carried();
}
