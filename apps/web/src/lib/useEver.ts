import { useRef } from 'react';

/**
 * Whether something has been so at any time since this was first drawn.
 *
 * For a column shown because a line carries something in it - a discount on a bill loaded
 * while the firm offers none. Going by the lines alone, it would vanish from under
 * somebody the moment they cleared the figure to type another.
 */
export function useEver(now: boolean): boolean {
  const ever = useRef(now);

  if (now) ever.current = true;

  return ever.current;
}
