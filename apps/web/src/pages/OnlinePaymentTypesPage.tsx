import { useTranslation } from 'react-i18next';
import { Locked, LockedNotice } from '@/components/Locked';
import { PageHeading } from '@/components/PageHeading';
import { SettingsNotice } from '@/components/settings/SettingsNotice';
import {
  OnlinePaymentTypes,
  useAllLedgers,
} from '@/components/settings/SettingsSections';

/** They are kept with the firm's settings. */
const RIGHT = 'platform:setting:edit';

/**
 * The online payment master: Google Pay, PhonePe, Paytm, Talabat Pay and any other way
 * customers pay online, each with the bank account it settles into. The active ones are
 * offered as the Online payment type wherever a sale is paid online.
 */
export function OnlinePaymentTypesPage(): React.JSX.Element {
  const { t } = useTranslation();
  const ledgers = useAllLedgers();

  return (
    <section className="page">
      <PageHeading title={t('prefs.onlineTypesTitle')} />
      <LockedNotice right={RIGHT} />
      <SettingsNotice />
      <Locked right={RIGHT} className="card card-body space-y-3">
        <OnlinePaymentTypes ledgers={ledgers} />
      </Locked>
    </section>
  );
}
