import { useContext, useEffect, useRef, useState } from 'react';
import { UNSAFE_NavigationContext } from 'react-router-dom';
import { menuChosen } from '@/lib/shell';

/**
 * Asks before the menu takes somebody away from a window docked beside it.
 *
 * A transaction window sits beside the sidebar, so the menu stays in reach while a bill
 * is entered - and a link chosen from it would take the screen, and the bill with it,
 * away. While `asking` is true, a link chosen from the sidebar, its panel or the phone's
 * menu is held: the window asks, and either goes there or stays as it was.
 *
 * Caught before the link's own handler, in the capture phase on the document, so
 * nothing about the menu has to know which windows ask.
 */
export function useMenuLeaveGuard(asking: boolean | (() => boolean)): {
  /** Where the menu was asked to go, while the window is asking. */
  readonly leavingTo: string | null;
  /** Stays, as though the link had not been chosen. */
  readonly stay: () => void;
  /** Goes where the menu was asked to. */
  readonly go: () => void;
} {
  // The router's own history, where there is one: a window can be opened outside it.
  const router = useContext(UNSAFE_NavigationContext);
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  const armed = useRef(asking);
  armed.current = asking;

  useEffect(() => {
    const onClick = (event: MouseEvent): void => {
      const ask = armed.current;
      if (
        !(typeof ask === 'function' ? ask() : ask) ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      const target = event.target instanceof Element ? event.target : null;
      const link = target?.closest('.app-sidebar a[href], .nav-flyout a[href]');
      if (!(link instanceof HTMLAnchorElement)) return;

      event.preventDefault();
      event.stopPropagation();

      const url = new URL(link.href, window.location.href);
      setLeavingTo(`${url.pathname}${url.search}${url.hash}`);
    };

    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  return {
    leavingTo,
    stay: () => setLeavingTo(null),
    go: () => {
      const to = leavingTo;
      setLeavingTo(null);
      if (to === null) return;
      menuChosen();
      if (router) router.navigator.push(to);
      else window.location.assign(to);
    },
  };
}
