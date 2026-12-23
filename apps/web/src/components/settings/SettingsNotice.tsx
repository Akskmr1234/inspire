import { useTranslation } from 'react-i18next';
import { useSettings, type SettingsSync } from '@/stores/settings';

/** What each state out of the ordinary has to say for itself. */
const WORDS: Partial<Record<SettingsSync, string>> = {
  unread: 'settings.notReadYet',
  unsent: 'settings.notSavedYet',
  'read-only': 'settings.storedReadOnly',
};

/**
 * Says so when the firm's settings could not be read yet, or a change to them has not
 * reached the firm: refused, or not sent yet. Nothing at all while they are in step.
 */
export function SettingsNotice(): React.JSX.Element | null {
  const { t } = useTranslation();
  const words = WORDS[useSettings((state) => state.sync)];

  if (!words) return null;

  return (
    <p role="status" className="alert-warn text-sm">
      {t(words)}
    </p>
  );
}
