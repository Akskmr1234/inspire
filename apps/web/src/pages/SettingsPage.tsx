import { useTranslation } from 'react-i18next';
import { PosSettings } from '@/components/settings/PosSettings';
import { BranchSettings } from '@/components/settings/BranchSettings';
import { FirmSettings } from '@/components/settings/FirmSettings';
import { ThemeSettings } from '@/components/settings/ThemeSettings';
import { useSearchParams } from 'react-router-dom';
import { LockedNotice } from '@/components/Locked';
import { PageHeading } from '@/components/PageHeading';
import { PageTabs } from '@/components/PageTabs';
import {
  AccountsSettings,
  AdditionalLedgerSettings,
  DataSettings,
  GeneralSettings,
  InventorySettings,
  NumberingTab,
  PrintingSettings,
  PurchaseSettings,
  SalesSettings,
} from '@/components/settings/SettingsSections';
import { useSession } from '@/stores/session';
import { useSettings } from '@/stores/settings';

/**
 * The tabs, in the order a firm setting itself up works through them. What a new
 * document starts with sits with the documents it is for - the default customer under
 * Sales, the default supplier under Purchase - rather than in a tab of defaults of its own.
 */
const TABS = [
  'general',
  'sales',
  'pos',
  'purchase',
  'inventory',
  'accounts',
  'charges',
  'firms',
  'branches',
  'themes',
  'printing',
  'numbering',
  'data',
] as const;

type Tab = (typeof TABS)[number];

/**
 * The preferences screen, in tabs.
 *
 * Grouped by the part of the business a setting governs - what a sale does, what a
 * purchase does, what stock may do - rather than by how it is stored, so whoever is
 * setting up sales finds everything about sales in one place. The tab is in the
 * address, so a link can send somebody straight to the setting they need.
 *
 * Saved as each control is changed rather than behind a Save button. There is nothing
 * here that is only half-true midway through, and a settings screen that can be left
 * with unsaved changes is a settings screen people leave with unsaved changes.
 */
export function SettingsPage(): React.JSX.Element {
  const { t } = useTranslation();
  const can = useSession((state) => state.can);
  const sync = useSettings((state) => state.sync);
  const [params, setParams] = useSearchParams();

  // The firms and their branches are a register of their own, which not everybody may
  // read; the rest are settings, which everybody may.
  const seesFirms = can('platform:firm:view') || can('platform:user:view');
  const tabs = TABS.filter(
    (value) => seesFirms || !['firms', 'branches'].includes(value),
  );

  const asked = params.get('tab');
  const tab: Tab = tabs.includes(asked as Tab) ? (asked as Tab) : 'general';

  return (
    <section className="page">
      <PageHeading title={t('settings.title')} />

      <LockedNotice right="platform:setting:edit" />
      {sync === 'read-only' && (
        <p className="alert-warn text-sm">{t('settings.storedReadOnly')}</p>
      )}

      <PageTabs
        tabs={tabs.map((value) => ({ value, label: t(`prefs.tabs.${value}`) }))}
        value={tab}
        onChange={(next) =>
          setParams(next === 'general' ? {} : { tab: next }, { replace: true })
        }
      />

      {tab === 'general' && <GeneralSettings />}
      {tab === 'sales' && <SalesSettings />}
      {tab === 'pos' && <PosSettings />}
      {tab === 'purchase' && <PurchaseSettings />}
      {tab === 'inventory' && <InventorySettings />}
      {tab === 'accounts' && <AccountsSettings />}
      {tab === 'charges' && <AdditionalLedgerSettings />}
      {tab === 'firms' && <FirmSettings />}
      {tab === 'branches' && <BranchSettings />}
      {tab === 'themes' && <ThemeSettings />}
      {tab === 'printing' && <PrintingSettings />}
      {tab === 'numbering' && <NumberingTab />}
      {tab === 'data' && <DataSettings />}

      {/* Only when something is out of the ordinary; who may not change them is told at the top. */}
      {sync !== 'firm' && sync !== 'read-only' && (
        <p className="alert-warn text-xs">{t('settings.storedLocally')}</p>
      )}
    </section>
  );
}
