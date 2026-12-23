import { useTranslation } from 'react-i18next';
import { useSettings } from '@/stores/settings';

/**
 * Says so when a change to the firm's settings has not reached the firm: refused, or
 * not sent yet and being tried again. Nothing at all while they are in step.
 */
export function SettingsNotice(): React.JSX.Element | null {
  const { t } = useTranslation();
  const sync = useSettings((state) => state.sync);

  if (sync !== 'read-only' && sync !== 'unsent') return null;

  return (
    <p role="status" className="alert-warn text-sm">
      {t(sync === 'unsent' ? 'settings.notSavedYet' : 'settings.storedReadOnly')}
    </p>
  );
}
