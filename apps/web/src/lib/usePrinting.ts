import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

/**
 * Whether the page is on its way to a printer.
 *
 * Drawn before the browser takes its copy of the page, so a screen can put on paper
 * what it only shows a part of at a time: a list of forty rows printed the
 * twenty-five it had up.
 */
export function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    // The browser copies the page as soon as this returns, so it is drawn by then.
    const start = (): void => flushSync(() => setPrinting(true));
    const end = (): void => setPrinting(false);

    window.addEventListener('beforeprint', start);
    window.addEventListener('afterprint', end);

    return () => {
      window.removeEventListener('beforeprint', start);
      window.removeEventListener('afterprint', end);
    };
  }, []);

  return printing;
}
