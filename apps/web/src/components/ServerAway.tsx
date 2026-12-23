import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/ReportFrame';
import { useSession } from '@/stores/session';

/** How often the server is tried again while this is on the screen. */
const RETRY_MS = 10_000;

/**
 * Shown when the application is opened and the server does not answer, so nobody can say
 * yet who is signed in. It tries again by itself, and at once when the connection is back.
 */
export function ServerAway(): React.JSX.Element {
  const { t } = useTranslation();
  const restore = useSession((state) => state.restore);
  const [trying, setTrying] = useState(false);

  const retry = useCallback(async (): Promise<void> => {
    setTrying(true);
    await restore();
    setTrying(false);
  }, [restore]);

  useEffect(() => {
    const again = (): void => void retry();
    const timer = window.setInterval(again, RETRY_MS);
    window.addEventListener('online', again);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', again);
    };
  }, [retry]);

  return (
    <div className="grid min-h-screen place-items-center bg-canvas p-4">
      <div role="alert" className="card w-full max-w-md space-y-4 p-6 text-center">
        <div className="space-y-1.5">
          <h1 className="text-lg font-semibold tracking-tight text-ink">
            {t('serverAway.title')}
          </h1>
          <p className="text-sm text-ink-muted">{t('serverAway.message')}</p>
        </div>
        <button
          type="button"
          onClick={() => void retry()}
          disabled={trying}
          className="btn-primary"
        >
          {trying && <Spinner />}
          {t('common.retry')}
        </button>
      </div>
    </div>
  );
}
