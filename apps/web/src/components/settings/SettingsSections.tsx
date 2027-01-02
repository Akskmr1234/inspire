import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import {
  CheckField,
  Field,
  NumberField,
  SelectField,
  TextField,
} from '@/components/Form';
import { NumberingSettings } from '@/components/NumberingSettings';
import { useBatchRules } from '@/components/BatchPick';
import { Locked } from '@/components/Locked';
import { ActionOutcome } from '@/components/Modal';
import { PolicySettings } from '@/components/PolicySettings';
import { DefaultSelectionSettings } from '@/components/settings/DefaultSelectionSettings';
import { SearchSelect } from '@/components/SearchSelect';
import { FinancialYearsSettings } from '@/components/settings/FinancialYearsSettings';
import { UploadSizes } from '@/components/settings/UploadSizes';
import { IconCheck, IconClose, IconPlus, IconSparkles } from '@/components/icons';
import { currentBranchId, currentFirmId, type ApiError } from '@/lib/api';
import { listCustomers, type CustomerSummary } from '@/lib/customers';
import {
  listMaster,
  type BrandSummary,
  type CategorySummary,
  type UnitSummary,
  type WarehouseSummary,
} from '@/lib/inventory';
import {
  AccountNature,
  isCashOrBank,
  LedgerKind,
  listLedgers,
  type LedgerSummary,
} from '@/lib/ledgers';
import {
  chargeSetupKey,
  mapCharge,
  setChargeDefault,
  setupName,
  useChargeSetup,
  withdrawCharge,
  type ChargeDocument,
  type ChargeSetup,
} from '@/lib/charges';
import {
  chargesAsAsked,
  chosenTax,
  readFirmTax,
  saveFirmTax,
  type FirmTax,
  type TaxChoice,
} from '@/lib/firmTax';
import { useMoney } from '@/lib/money';
import { useMyFirm, useWorkingBranch } from '@/lib/myFirm';
import { useCurrency } from '@/lib/currency';
import { COUNTRY_CURRENCIES, currencyOfCountry } from '@/lib/currencies';
import { PAYMENT_MODES } from '@/lib/paymentModes';
import { populateSampleTransactions } from '@/lib/sampleData';
import { stateName, statesFor, TaxRegime } from '@/lib/states';
import { listSuppliers, type SupplierSummary } from '@/lib/suppliers';
import { useSession } from '@/stores/session';
import {
  DECIMAL_CHOICES,
  MASTER_FORMS,
  purchasePaymentModeOf,
  ratesFor,
  ROUND_TO_CHOICES,
  salesPaymentModeOf,
  settingsForCurrency,
  useGodownsOn,
  useSettings,
  usualRate,
  useTaxOn,
  type MasterCursor,
  type OnlinePaymentType,
} from '@/stores/settings';
import { ledgerLabel, usePartyOption } from '@/lib/partyLabel';

/** The figure the decimal places are demonstrated on. Big enough to show a grouping separator. */
const SAMPLE = 1234.5678;

/**
 * A card on the settings screen: a heading and its controls.
 *
 * The hint is accepted and not shown: the firm asked for short labels and no
 * descriptions, so a card's title and its fields' labels say what it is for.
 */
export function SettingsCard({
  title,
  hint: _hint,
  wide = false,
  right = 'platform:setting:edit',
  children,
}: {
  readonly title: string;
  readonly hint?: string;
  /** Spans both columns, for a card whose controls are a table or a grid of their own. */
  readonly wide?: boolean;
  /**
   * What it takes to change what is on the card: the firm's settings, unless it says
   * otherwise. Null for one that is the user's own, or whose controls ask for themselves.
   */
  readonly right?: string | null;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <section className={clsx('settings-group card', wide && 'settings-group-wide')}>
      <header className="settings-group-head">
        <h2 className="text-[13px] font-semibold tracking-tight text-ink">{title}</h2>
      </header>

      <Locked right={right} className="settings-group-body">
        {children}
      </Locked>
    </section>
  );
}

/**
 * The cards of a settings tab, flowing in columns: one on a phone, two on a laptop and
 * three on a wide screen, each card as tall as its own settings rather than as its
 * neighbour's, so a tab reads in one window with little to scroll.
 */
export function Cards({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return <div className="settings-columns">{children}</div>;
}

// ------------------------------------------------------------------------- general

/**
 * The country the firm trades in and its currency: choosing a country fills in the code,
 * the symbol, the names of the unit and subunit and the decimal places, each of which can
 * then be corrected. Printed bills and reports name amounts with them.
 */
function CurrencyFields(): React.JSX.Element {
  const { t } = useTranslation();
  const settings = useSettings();
  const currency = useCurrency();
  const { moneyAlways } = useMoney();
  const books = useMyFirm().firm?.baseCurrency ?? '';
  const code = settings.currencyCode.trim().toUpperCase();

  return (
    <>
      <Field label={t('prefs.country')}>
        <SearchSelect
          value={settings.country}
          label={t('prefs.country')}
          placeholder={t('prefs.countryNone')}
          clearable
          onChange={(country) => {
            const chosen = currencyOfCountry(country);
            if (!chosen) {
              settings.update({ country: '' });
              return;
            }
            settings.update(settingsForCurrency(chosen));
          }}
          options={COUNTRY_CURRENCIES.map((entry) => ({
            value: entry.country,
            label: `${entry.name} — ${entry.code} (${entry.symbol})`,
          }))}
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <TextField
          label={t('prefs.currencyCode')}
          value={settings.currencyCode}
          maxLength={3}
          onChange={(value) => settings.update({ currencyCode: value.toUpperCase() })}
        />
        <TextField
          label={t('prefs.currencySymbol')}
          value={settings.currencySymbol}
          maxLength={8}
          onChange={(currencySymbol) => settings.update({ currencySymbol })}
        />
        <TextField
          label={t('prefs.currencyUnit')}
          value={settings.currencyUnit}
          maxLength={30}
          placeholder="Rupees"
          onChange={(currencyUnit) => settings.update({ currencyUnit })}
        />
        <TextField
          label={t('prefs.currencySubunit')}
          value={settings.currencySubunit}
          maxLength={30}
          placeholder="Paise"
          onChange={(currencySubunit) => settings.update({ currencySubunit })}
        />
        <TextField
          label={t('prefs.currencyUnitArabic')}
          value={settings.currencyUnitArabic}
          dir="rtl"
          maxLength={30}
          onChange={(currencyUnitArabic) => settings.update({ currencyUnitArabic })}
        />
        <TextField
          label={t('prefs.currencySubunitArabic')}
          value={settings.currencySubunitArabic}
          dir="rtl"
          maxLength={30}
          onChange={(currencySubunitArabic) => settings.update({ currencySubunitArabic })}
        />
      </div>

      <CheckField
        label={t('prefs.indianNumbering')}
        checked={settings.indianNumbering}
        onChange={(indianNumbering) => settings.update({ indianNumbering })}
      />

      {code !== '' && (
        <p className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-muted">
          <span className="font-medium text-ink">
            {currency.label(code)} {moneyAlways(120050.5)}
          </span>
          {' · '}
          {currency.words(120050.5, code)}
        </p>
      )}

      {code !== '' && books !== '' && books !== code && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          {t('prefs.currencyOtherBooks', { books, code })}
        </p>
      )}
    </>
  );
}

/**
 * Which field a new record's form starts in, chosen for each master separately:
 * the code, or the description (its name). An edit always starts on the name,
 * because a saved record's code is rarely what is being changed.
 */
function MasterCursorSettings(): React.JSX.Element {
  const { t } = useTranslation();
  const chosen = useSettings((state) => state.masterCursor);
  const update = useSettings((state) => state.update);
  const choices: readonly MasterCursor[] = ['code', 'name'];

  return (
    <SettingsCard title={t('prefs.cursorTitle')}>
      {/* Two to a row where the box itself has room for two names and their choices. */}
      <div className="@container">
        <ul className="grid grid-cols-1 gap-x-6 gap-y-1.5 @[32rem]:grid-cols-2">
          {MASTER_FORMS.map((form) => {
            const current = chosen?.[form] ?? 'code';
            const label = t(`prefs.cursorForms.${form}`);
            return (
              <li key={form} className="flex min-w-0 items-center justify-between gap-3">
                <span className="truncate text-sm text-ink">{label}</span>
                <div
                  role="radiogroup"
                  aria-label={label}
                  className="flex shrink-0 gap-0.5 rounded-lg border border-line bg-surface-2 p-0.5"
                >
                  {choices.map((choice) => (
                    <button
                      key={choice}
                      type="button"
                      role="radio"
                      aria-checked={current === choice}
                      onClick={() =>
                        update({ masterCursor: { ...chosen, [form]: choice } })
                      }
                      className={clsx(
                        'rounded-md px-2 py-0.5 text-xs font-medium transition',
                        'disabled:pointer-events-none disabled:opacity-50',
                        current === choice
                          ? 'bg-surface text-ink shadow-sm ring-1 ring-line'
                          : 'text-ink-muted hover:bg-surface/50 hover:text-ink',
                      )}
                    >
                      {choice === 'code' ? t('prefs.cursorCode') : t('prefs.cursorName')}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </SettingsCard>
  );
}

/** The firm's region and look, its tax, its decimals, its lists and its translation. */
export function GeneralSettings(): React.JSX.Element {
  const { t } = useTranslation();
  const settings = useSettings();
  const mayEdit = useSession((state) => state.can)('platform:setting:edit');

  // The branch this session is working in, whose decimal places the control below
  // sets. Null where the user holds none, and then the firm-wide value is edited.
  const branchId = currentBranchId();
  const { places } = useMoney();

  const decimalsLabel = (choice: number): string =>
    `${t('prefs.decimalPlaces', { count: choice })} — ${SAMPLE.toLocaleString(undefined, {
      minimumFractionDigits: choice,
      maximumFractionDigits: choice,
    })}`;

  return (
    <Cards>
      <DefaultSelectionSettings card={SettingsCard} />
      <SettingsCard title={t('prefs.regionTitle')} hint={t('prefs.regionHint')}>
        <CheckField
          label={t('prefs.gulfMode')}
          checked={settings.gulfMode}
          onChange={(gulfMode) => settings.update({ gulfMode })}
        />

        <Field label={t('prefs.theme')} hint={t('prefs.themeHint')}>
          <p className="text-sm text-ink-muted">
            {t('themes.inGeneral')}{' '}
            <Link
              to="/settings?tab=themes"
              className="font-medium text-brand-600 hover:underline dark:text-brand-300"
            >
              {t('themes.openThemes')}
            </Link>
          </p>
        </Field>
      </SettingsCard>

      {/* The rows a page holds are this screen's own; the rest of the card is the firm's. */}
      <SettingsCard
        title={t('prefs.displayTitle')}
        hint={t('prefs.displayHint')}
        right={null}
      >
        <SelectField
          label={t('prefs.partyDisplay')}
          value={settings.partyDisplay}
          disabled={!mayEdit}
          onChange={(partyDisplay) => settings.update({ partyDisplay })}
          options={[
            { value: 'codeAndName', label: t('prefs.partyCodeAndName') },
            { value: 'nameOnly', label: t('prefs.partyNameOnly') },
          ]}
        />
        <NumberField
          label={t('settings.pageSize')}
          hint={t('settings.pageSizeHint')}
          min={5}
          step="5"
          value={String(settings.pageSize)}
          onChange={(value) => {
            const parsed = Number(value);

            if (Number.isFinite(parsed) && parsed >= 5 && parsed <= 500) {
              settings.update({ pageSize: Math.round(parsed) });
            }
          }}
        />
      </SettingsCard>

      <MasterCursorSettings />

      <SettingsCard
        title={t('prefs.currencyTitle')}
        hint={
          branchId === null
            ? t('settings.decimalsHintFirm')
            : t('settings.decimalsHintBranch')
        }
      >
        <CurrencyFields />

        <SelectField
          label={t('settings.decimals')}
          hint={t('settings.decimalsFieldHint')}
          value={String(places)}
          onChange={(value) => {
            const chosen = Number(value);

            if (!DECIMAL_CHOICES.includes(chosen)) {
              return;
            }

            // A branch keeps its own answer; a session with no branch sets the firm's.
            if (branchId === null) {
              settings.update({ decimals: chosen });
              return;
            }

            settings.update({
              decimalsByBranch: { ...settings.decimalsByBranch, [branchId]: chosen },
            });
          }}
          options={DECIMAL_CHOICES.map((choice) => ({
            value: String(choice),
            label: decimalsLabel(choice),
          }))}
        />

        {branchId !== null && settings.decimalsByBranch[branchId] !== undefined && (
          <div className="form-actions">
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => {
                const { [branchId]: _removed, ...rest } = settings.decimalsByBranch;
                settings.update({ decimalsByBranch: rest });
              }}
            >
              {t('settings.decimalsFollowFirm', { count: settings.decimals })}
            </button>
          </div>
        )}
      </SettingsCard>

      <SettingsCard
        title={t('settings.translationTitle')}
        hint={t('settings.translationHint')}
      >
        <CheckField
          label={t('settings.autoTranslate')}
          hint={t('settings.autoTranslateHint')}
          checked={settings.autoTranslateArabic}
          onChange={(checked) => settings.update({ autoTranslateArabic: checked })}
        />

        <TextField
          label={t('settings.apiKey')}
          hint={t('settings.apiKeyHint')}
          value={settings.translationApiKey}
          onChange={(value) => settings.update({ translationApiKey: value })}
          placeholder={t('settings.apiKeyOptional')}
        />
      </SettingsCard>
      <SettingsCard title={t('prefs.savingTitle')} hint={t('policies.hint')}>
        <CheckField
          label={t('settings.directSave')}
          hint={t('settings.directSaveHint')}
          checked={settings.directSave === true}
          onChange={(directSave) => settings.update({ directSave })}
        />
        <CheckField
          label={t('settings.allowSaveDraft')}
          checked={settings.allowSaveDraft !== false}
          disabled={settings.directSave === true}
          onChange={(allowSaveDraft) => settings.update({ allowSaveDraft })}
        />
        <PolicySettings only={['editsRequireApproval']} />
      </SettingsCard>
      <SettingsCard title={t('uploads.title')}>
        <UploadSizes />
      </SettingsCard>
    </Cards>
  );
}

// ------------------------------------------------------------------------- shared

/** A choice of a master record a new document or master starts with; blank asks each time. */
function DefaultPicker({
  label,
  value,
  onChange,
  options,
  placeholder,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly placeholder?: string;
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <Field label={label}>
      <SearchSelect
        value={value}
        onChange={onChange}
        clearable
        placeholder={placeholder ?? t('settings.askEachTime')}
        label={label}
        options={options}
      />
    </Field>
  );
}

/** The firm's ledgers, every one, for the pickers that choose a default account. */
export function useAllLedgers(): readonly LedgerSummary[] {
  const ledgers = useQuery<readonly LedgerSummary[], ApiError>({
    queryKey: ['ledgers', false],
    queryFn: () => listLedgers(false),
  });

  return ledgers.data ?? [];
}

/** Ledgers of a kind, as picker options: code and name. */
function ledgerOptions(
  ledgers: readonly LedgerSummary[],
  kind?: number,
): readonly { value: string; label: string }[] {
  return ledgers
    .filter((ledger) => kind === undefined || ledger.kind === kind)
    .map((ledger) => ({
      value: ledger.ledgerId,
      // Read when the section draws, so a change of display shows the next time it does.
      label: ledgerLabel(ledger, useSettings.getState().partyDisplay),
    }));
}

// ------------------------------------------------------------------------- sales

/**
 * Everything about a sale, in the order somebody setting up a counter thinks of it:
 * what the sales screen shows, the rules a sale is held to, how it is paid and rounded,
 * the ways a customer pays online, and what a new sale starts with.
 */
export function SalesSettings(): React.JSX.Element {
  const { t } = useTranslation();
  const partyOption = usePartyOption();
  const settings = useSettings();
  const taxOn = useTaxOn();
  const ledgers = useAllLedgers();
  const { moneyAlways } = useMoney();

  const customers = useQuery<readonly CustomerSummary[], ApiError>({
    queryKey: ['customers', false],
    queryFn: () => listCustomers('', false),
  });

  // What the sales screen shows, each its own switch: a firm turns on what its
  // counter uses and nothing else is in the way.
  const screen: readonly {
    readonly key: SalesScreenSetting;
    readonly label: string;
  }[] = [
    { key: 'showSalesScan', label: t('prefs.showSalesScan') },
    { key: 'showTouchCatalog', label: t('prefs.showTouchCatalog') },
    { key: 'showSalesReference', label: t('prefs.showSalesReference') },
    { key: 'pickSalesmen', label: t('prefs.pickSalesmen') },
    { key: 'enableDriver', label: t('prefs.enableDriver') },
    { key: 'enableAgent', label: t('prefs.enableAgent') },
    { key: 'showBillingName', label: t('prefs.showBillingName') },
    { key: 'showSalesNarration', label: t('prefs.showSalesNarration') },
    { key: 'allowRateChange', label: t('prefs.allowRateChange') },
    { key: 'enableItemDiscount', label: t('prefs.itemDiscountColumn') },
    { key: 'enableFreeQuantity', label: t('prefs.freeQuantityColumn') },
    { key: 'enableReverseCalculation', label: t('prefs.inclusiveRates') },
    { key: 'allowLoadFrom', label: t('prefs.allowLoadFrom') },
    { key: 'allowHold', label: t('prefs.allowHold') },
  ];

  return (
    <Cards>
      <SettingsCard title={t('prefs.salesScreenTitle')}>
        <div className="settings-switches">
          {screen.map((option) => (
            <CheckField
              key={option.key}
              label={option.label}
              checked={settings[option.key] !== false}
              onChange={(checked) => settings.update({ [option.key]: checked })}
            />
          ))}
        </div>
      </SettingsCard>

      <SettingsCard title={t('prefs.salesRulesTitle')} hint={t('policies.hint')}>
        <DefaultPicker
          label={t('prefs.walkInCustomer')}
          value={settings.walkInCustomerId}
          onChange={(id) => settings.update({ walkInCustomerId: id })}
          options={(customers.data ?? []).map((customer) => ({
            value: customer.customerId,
            ...partyOption(customer),
          }))}
          placeholder={t('prefs.primaryCustomer')}
        />
        <CheckField
          label={t('prefs.namedCustomerForNonCash')}
          checked={settings.namedCustomerForNonCash !== false}
          onChange={(namedCustomerForNonCash) =>
            settings.update({ namedCustomerForNonCash })
          }
        />
        <PolicySettings only={['creditLimit', 'allowZeroValueSales']} />
      </SettingsCard>

      <SettingsCard title={t('prefs.salesPaymentTitle')}>
        <SelectField<number>
          label={t('prefs.defaultSalesPaymentMode')}
          value={salesPaymentModeOf(settings)}
          onChange={(mode) => settings.update({ defaultSalesPaymentMode: mode })}
          options={[
            { value: 2, label: t('paymentModes.cash') },
            { value: 4, label: t('paymentModes.card') },
            { value: 3, label: t('paymentModes.online') },
            { value: 1, label: t('paymentModes.credit') },
          ]}
        />
        <SelectField<number>
          label={t('prefs.salesRoundTo')}
          value={settings.salesRoundTo}
          onChange={(unit) => settings.update({ salesRoundTo: unit })}
          options={ROUND_TO_CHOICES.map((unit) => ({
            value: unit,
            label:
              unit === 0
                ? t('prefs.noRounding')
                : t('prefs.roundToNearest', { unit: moneyAlways(unit) }),
          }))}
        />
      </SettingsCard>

      <SettingsCard title={t('prefs.onlineTypesTitle')}>
        <Link
          to="/masters/online-payment-types"
          className="text-sm font-medium underline"
        >
          {t('prefs.manageOnlineTypes')}
        </Link>
      </SettingsCard>

      <SettingsCard title={t('prefs.salesDefaultsTitle')}>
        <DefaultPicker
          label={t('settings.defaultCustomer')}
          value={settings.defaultCustomerId}
          onChange={(id) => settings.update({ defaultCustomerId: id })}
          options={(customers.data ?? []).map((customer) => ({
            value: customer.customerId,
            ...partyOption(customer),
          }))}
        />
        {taxOn && (
          <SelectField
            label={t('settings.defaultTaxMode')}
            value={settings.defaultTaxMode}
            onChange={(mode) => settings.update({ defaultTaxMode: mode })}
            options={[
              { value: 'NT', label: t('prefs.taxModeNone') },
              { value: 'TAX', label: t('prefs.taxModeVat') },
              { value: 'GST', label: t('prefs.taxModeGst') },
            ]}
          />
        )}
        <SelectField
          label={t('settings.defaultSalesRateType')}
          value={settings.defaultSalesRateType}
          onChange={(type) => settings.update({ defaultSalesRateType: type })}
          options={[
            { value: 'retail', label: t('prefs.rateRetail') },
            { value: 'wholesale', label: t('prefs.rateWholesale') },
            { value: 'mrp', label: t('prefs.rateMrp') },
            { value: 'lastQuotation', label: t('prefs.rateLastQuotation') },
            { value: 'customerRate', label: t('prefs.rateCustomer') },
            { value: 'batch', label: t('prefs.rateBatch') },
          ]}
        />
        {settings.pickSalesmen && (
          <>
            <DefaultPicker
              label={t('settings.defaultSalesman')}
              value={settings.defaultSalesman}
              onChange={(id) => settings.update({ defaultSalesman: id })}
              options={ledgerOptions(ledgers, LedgerKind.employee)}
            />
            <DefaultPicker
              label={t('settings.defaultBillingman')}
              value={settings.defaultBillingman}
              onChange={(id) => settings.update({ defaultBillingman: id })}
              options={ledgerOptions(ledgers, LedgerKind.employee)}
            />
          </>
        )}
      </SettingsCard>
    </Cards>
  );
}

/** The switches on the sales screen card: every one a yes or no. */
type SalesScreenSetting =
  | 'showSalesScan'
  | 'showTouchCatalog'
  | 'showSalesReference'
  | 'pickSalesmen'
  | 'enableDriver'
  | 'enableAgent'
  | 'showBillingName'
  | 'showSalesNarration'
  | 'allowRateChange'
  | 'enableItemDiscount'
  | 'enableFreeQuantity'
  | 'enableReverseCalculation'
  | 'allowLoadFrom'
  | 'allowHold';

/**
 * The ways a customer pays online - Google Pay, PhonePe, Talabat - kept as a list the
 * firm adds to, renames and retires: a sale paid online offers the active ones, and
 * each can name the bank account it settles into.
 */
/** Providers offered with one click on the online payment types master. */
const COMMON_ONLINE_PROVIDERS = [
  'Google Pay',
  'PhonePe',
  'Paytm',
  'Talabat Pay',
  'Apple Pay',
];

export function OnlinePaymentTypes({
  ledgers,
}: {
  readonly ledgers: readonly LedgerSummary[];
}): React.JSX.Element {
  const { t } = useTranslation();
  const types = useSettings((state) => state.onlinePaymentTypes);
  const update = useSettings((state) => state.update);
  const [name, setName] = useState('');
  const [ledgerId, setLedgerId] = useState('');

  const banks = ledgerOptions(ledgers, LedgerKind.bank);
  const save = (next: readonly OnlinePaymentType[]): void =>
    update({ onlinePaymentTypes: next });
  const change = (id: string, patch: Partial<OnlinePaymentType>): void =>
    save(types.map((type) => (type.id === id ? { ...type, ...patch } : type)));

  const typed = name.trim();
  const taken = types.some(
    (type) => type.name.trim().toLowerCase() === typed.toLowerCase(),
  );

  // The providers most shops take, added in one go; any already listed are skipped.
  const missingCommon = COMMON_ONLINE_PROVIDERS.filter(
    (provider) =>
      !types.some((type) => type.name.trim().toLowerCase() === provider.toLowerCase()),
  );
  const addCommon = (): void =>
    save([
      ...types,
      ...missingCommon.map((provider) => ({
        id: crypto.randomUUID(),
        name: provider,
        ledgerId: '',
        active: true,
      })),
    ]);

  const add = (): void => {
    if (typed === '' || taken) return;
    save([...types, { id: crypto.randomUUID(), name: typed, ledgerId, active: true }]);
    setName('');
    setLedgerId('');
  };

  return (
    <>
      {types.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line p-4 text-center text-xs text-ink-muted">
          {t('prefs.noOnlineTypes')}
        </p>
      ) : (
        <div className="table-wrap">
          <table className="table text-sm">
            <thead>
              <tr>
                <th className="text-start">{t('prefs.onlineTypeName')}</th>
                <th className="text-start">{t('prefs.onlineTypeBank')}</th>
                <th className="text-center">{t('prefs.onlineTypeActive')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {types.map((type) => (
                <tr key={type.id}>
                  <td className="py-1.5">
                    <input
                      value={type.name}
                      maxLength={60}
                      aria-label={t('prefs.onlineTypeName')}
                      onChange={(event) => change(type.id, { name: event.target.value })}
                      className="field-input-sm w-full min-w-36"
                    />
                  </td>
                  <td className="min-w-56 py-1.5">
                    <SearchSelect
                      value={type.ledgerId}
                      onChange={(id) => change(type.id, { ledgerId: id })}
                      options={banks}
                      clearable
                      size="sm"
                      label={t('prefs.onlineTypeBank')}
                      placeholder={t('prefs.defaultBankAccount')}
                    />
                  </td>
                  <td className="py-1.5 text-center">
                    <input
                      type="checkbox"
                      aria-label={`${t('prefs.onlineTypeActive')}: ${type.name}`}
                      checked={type.active}
                      onChange={(event) =>
                        change(type.id, { active: event.target.checked })
                      }
                    />
                  </td>
                  <td className="py-1.5 text-end">
                    <button
                      type="button"
                      onClick={() => save(types.filter((other) => other.id !== type.id))}
                      aria-label={`${t('common.remove')}: ${type.name}`}
                      title={t('common.remove')}
                      className="rounded p-1 text-ink-muted transition hover:text-red-600"
                    >
                      <IconClose className="size-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
        <input
          value={name}
          maxLength={60}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
          aria-label={t('prefs.onlineTypeName')}
          placeholder={t('prefs.onlineTypePlaceholder')}
          aria-invalid={taken ? true : undefined}
          className={clsx('field-input-sm min-w-44 flex-1', taken && 'field-invalid')}
        />
        <div className="min-w-56 flex-1">
          <SearchSelect
            value={ledgerId}
            onChange={setLedgerId}
            options={banks}
            clearable
            size="sm"
            label={t('prefs.onlineTypeBank')}
            placeholder={t('prefs.defaultBankAccount')}
          />
        </div>
        <button
          type="button"
          disabled={typed === '' || taken}
          onClick={add}
          className="btn-secondary btn-sm flex items-center gap-1"
        >
          <IconPlus className="size-3.5" />
          {t('prefs.addOnlineType')}
        </button>
        {missingCommon.length > 0 && (
          <button type="button" onClick={addCommon} className="btn-ghost btn-sm">
            {t('prefs.addCommonOnlineTypes')}
          </button>
        )}
      </div>
      {taken && (
        <p className="text-xs text-red-600 dark:text-red-400">
          {t('prefs.onlineTypeTaken')}
        </p>
      )}
    </>
  );
}

// ------------------------------------------------------------------------- purchase

/** What a purchase does to the product master, and what a new one starts with. */
export function PurchaseSettings(): React.JSX.Element {
  const { t } = useTranslation();
  const partyOption = usePartyOption();
  const settings = useSettings();

  const suppliers = useQuery<readonly SupplierSummary[], ApiError>({
    queryKey: ['suppliers', false],
    queryFn: () => listSuppliers('', false),
  });

  return (
    <Cards>
      <SettingsCard title={t('prefs.purchaseRulesTitle')} hint={t('policies.hint')}>
        <PolicySettings only={['purchasesUpdateProductRates']} />
      </SettingsCard>

      <SettingsCard title={t('prefs.purchaseDefaultsTitle')}>
        <SelectField<number>
          label={t('purchase.defaultPaymentMode')}
          value={purchasePaymentModeOf(settings)}
          onChange={(mode) => settings.update({ defaultPurchasePaymentMode: mode })}
          options={[
            { value: 2, label: t('paymentModes.cash') },
            { value: 4, label: t('paymentModes.card') },
            { value: 3, label: t('paymentModes.online') },
            { value: 1, label: t('paymentModes.credit') },
          ]}
        />
        <DefaultPicker
          label={t('settings.defaultSupplier')}
          value={settings.defaultSupplierId}
          onChange={(id) => settings.update({ defaultSupplierId: id })}
          options={(suppliers.data ?? []).map((supplier) => ({
            value: supplier.supplierId,
            ...partyOption(supplier),
          }))}
        />
      </SettingsCard>
    </Cards>
  );
}

// ------------------------------------------------------------------------- inventory

/** The rules stock moves under, what the firm tracks, and what a new product starts with. */
export function InventorySettings(): React.JSX.Element {
  const { t } = useTranslation();
  const settings = useSettings();
  const godownsOn = useGodownsOn();

  const warehouses = useQuery<readonly WarehouseSummary[], ApiError>({
    queryKey: ['warehouses', false],
    queryFn: () => listMaster<WarehouseSummary>('warehouses', false),
  });
  const categories = useQuery<readonly CategorySummary[], ApiError>({
    queryKey: ['categories', false],
    queryFn: () => listMaster<CategorySummary>('categories', false),
  });
  const units = useQuery<readonly UnitSummary[], ApiError>({
    queryKey: ['units', false],
    queryFn: () => listMaster<UnitSummary>('units', false),
  });
  const brands = useQuery<readonly BrandSummary[], ApiError>({
    queryKey: ['brands', false],
    queryFn: () => listMaster<BrandSummary>('brands', false),
  });

  const batchRules = useBatchRules();

  // Asked for the branch worked in, as its decimals are: one of a firm of several, whose
  // documents start somewhere the firm's own answer does not say.
  const ofBranch = useWorkingBranch();
  const godownOptions = (warehouses.data ?? [])
    .filter((warehouse) => !warehouse.isTransit)
    .map((warehouse) => ({
      value: warehouse.id,
      label: `${warehouse.code} — ${warehouse.name}`,
    }));

  const coded = (
    rows: readonly { id: string; code: string; name: string }[] | undefined,
  ): readonly { value: string; label: string }[] =>
    (rows ?? []).map((row) => ({ value: row.id, label: `${row.code} — ${row.name}` }));

  return (
    <Cards>
      <SettingsCard title={t('prefs.trackingTitle')} hint={t('prefs.trackingHint')}>
        <CheckField
          label={t('settings.enableGodowns')}
          hint={t('settings.enableGodownsHint')}
          checked={settings.enableGodowns !== false}
          onChange={(enableGodowns) => settings.update({ enableGodowns })}
        />
        {godownsOn && (
          <DefaultPicker
            label={t('settings.preferredWarehouse')}
            value={settings.preferredWarehouseId}
            onChange={(id) => settings.update({ preferredWarehouseId: id })}
            options={godownOptions}
            placeholder={t('settings.warehouseFromMaster')}
          />
        )}
        {godownsOn && ofBranch && (
          <DefaultPicker
            label={t('settings.preferredWarehouseOf', { branch: ofBranch.name })}
            value={settings.preferredWarehouseByBranch[ofBranch.branchId] ?? ''}
            onChange={(id) => {
              const { [ofBranch.branchId]: _replaced, ...others } =
                settings.preferredWarehouseByBranch;
              settings.update({
                preferredWarehouseByBranch:
                  id === '' ? others : { ...others, [ofBranch.branchId]: id },
              });
            }}
            options={godownOptions}
            placeholder={t('settings.warehouseOfBranchUnset')}
          />
        )}
        <CheckField
          label={t('settings.enableDeviceAttributes')}
          hint={t('settings.enableDeviceAttributesHint')}
          checked={settings.enableDeviceAttributes}
          onChange={(checked) => settings.update({ enableDeviceAttributes: checked })}
        />
        <SelectField
          label={t('settings.quantityDecimals')}
          hint={t('settings.quantityDecimalsHint')}
          value={String(settings.quantityPlaces)}
          onChange={(value) => settings.update({ quantityPlaces: Number(value) })}
          options={DECIMAL_CHOICES.map((choice) => ({
            value: String(choice),
            label:
              choice === 0
                ? t('settings.quantityAsEntered')
                : `${t('prefs.decimalPlaces', { count: choice })} — ${(5).toLocaleString(
                    undefined,
                    { minimumFractionDigits: choice },
                  )}`,
          }))}
        />
      </SettingsCard>

      {/* Two features that stand on their own: a product may use either, both or none. */}
      <SettingsCard title={t('prefs.batchesTitle')}>
        <PolicySettings only={['batchManagement']} />
        <CheckField
          label={t('settings.enableAutoBatch')}
          hint={t('settings.enableAutoBatchHint')}
          checked={batchRules.managed && settings.enableAutoBatch}
          disabled={!batchRules.managed}
          onChange={(checked) => settings.update({ enableAutoBatch: checked })}
          className="ps-6"
        />
      </SettingsCard>

      <SettingsCard title={t('prefs.serialsTitle')}>
        <CheckField
          label={t('settings.enableSerialNumbers')}
          hint={t('settings.enableSerialNumbersHint')}
          checked={settings.enableSerialNumbers}
          onChange={(checked) => settings.update({ enableSerialNumbers: checked })}
        />
      </SettingsCard>

      <SettingsCard title={t('prefs.stockRulesTitle')} hint={t('policies.hint')}>
        <PolicySettings only={['negativeStock', 'transfersRequireApproval']} />
      </SettingsCard>

      <SettingsCard title={t('settings.productsTitle')} hint={t('settings.productsHint')}>
        <DefaultPicker
          label={t('settings.defaultCategory')}
          value={settings.defaultCategoryId}
          onChange={(id) => settings.update({ defaultCategoryId: id })}
          options={coded(categories.data)}
        />
        <DefaultPicker
          label={t('settings.defaultStockUnit')}
          value={settings.defaultStockUnitId}
          onChange={(id) => settings.update({ defaultStockUnitId: id })}
          options={coded(units.data)}
        />
        <DefaultPicker
          label={t('settings.defaultBrand')}
          value={settings.defaultBrandId}
          onChange={(id) => settings.update({ defaultBrandId: id })}
          options={coded(brands.data)}
        />
        <SelectField
          label={t('products.itemType')}
          value={String(settings.defaultItemType ?? 1)}
          onChange={(value) => settings.update({ defaultItemType: Number(value) })}
          options={[
            { value: '1', label: t('products.itemStock') },
            { value: '2', label: t('products.itemService') },
            { value: '3', label: t('products.itemNonStock') },
          ]}
        />
      </SettingsCard>
    </Cards>
  );
}

/** What each regime is called. */
const TAX_NAMES: Readonly<Record<number, string>> = {
  [TaxRegime.none]: 'settings.regimeNone',
  [TaxRegime.gccVat]: 'settings.regimeVat',
  [TaxRegime.indiaGst]: 'settings.regimeGst',
};

/**
 * Whether the firm charges tax, under which regime, from which state, and at which
 * rates. Under Accounts: it decides what every sale and purchase posts.
 *
 * The first three are the firm's own, which its books charge by, so they are saved with a
 * button rather than as they are touched: a tax half chosen - GST, and no state yet - is
 * one no bill may be raised under. The rates are only what the pickers offer.
 */
function TaxSettingsCard(): React.JSX.Element {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const settings = useSettings();
  const [ratesDraft, setRatesDraft] = useState(settings.taxRates.join(', '));
  const [draft, setDraft] = useState<TaxChoice | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const kept: TaxChoice = {
    taxEnabled: settings.taxEnabled !== false,
    taxRegime: settings.taxRegime,
    firmStateCode: settings.firmStateCode,
  };
  const shown = draft ?? kept;
  const states = statesFor(shown.taxRegime);

  const booksKey = ['firm-tax', currentFirmId()];
  const books = useQuery({ queryKey: booksKey, queryFn: readFirmTax });
  // Chosen here once, before the books were ever told of it.
  const behind = books.data != null && !chargesAsAsked(books.data, chosenTax(kept));

  const change = (patch: Partial<TaxChoice>): void => {
    setProblem(null);
    saving.reset();

    const next = { ...shown, ...patch };
    const same =
      next.taxEnabled === kept.taxEnabled &&
      next.taxRegime === kept.taxRegime &&
      next.firmStateCode === kept.firmStateCode;
    setDraft(same ? null : next);
  };

  const saving = useMutation<FirmTax, ApiError, TaxChoice>({
    mutationFn: (choice) => saveFirmTax(chosenTax(choice)),
    onSuccess: (saved, choice) => {
      queryClient.setQueryData(booksKey, saved);

      // The rates belong to the regime: a firm moved from VAT to GST would otherwise
      // still be offering five per cent and nothing else.
      const moved = choice.taxRegime !== settings.taxRegime;
      const rates = moved ? ratesFor(choice.taxRegime) : settings.taxRates;
      settings.update({
        ...choice,
        ...(moved
          ? { taxRates: rates, defaultTaxRate: usualRate(choice.taxRegime) }
          : {}),
      });
      setRatesDraft(rates.join(', '));
      setDraft(null);
    },
  });

  const save = (): void => {
    if (chosenTax(shown).regime === TaxRegime.indiaGst && shown.firmStateCode === '') {
      setProblem(t('settings.taxStateNeeded'));
      return;
    }

    setProblem(null);
    saving.mutate(shown);
  };

  const applyRates = (raw: string): void => {
    const parsed = raw
      .split(/[,\s]+/)
      .map((piece) => Number(piece))
      .filter((rate) => Number.isFinite(rate) && rate >= 0 && rate <= 100);

    // An unparseable list leaves the stored rates alone. Emptying the picker because
    // somebody was midway through typing "1" of "18" would be worse than ignoring the
    // keystroke.
    if (parsed.length > 0) {
      settings.update({ taxRates: parsed });
    }
  };

  return (
    <SettingsCard title={t('settings.taxTitle')} hint={t('settings.taxHint')}>
      <CheckField
        label={t('settings.taxEnabled')}
        checked={shown.taxEnabled}
        onChange={(taxEnabled) => change({ taxEnabled })}
      />
      <SelectField
        label={t('settings.regime')}
        value={shown.taxRegime}
        // The home state belongs to the regime: a firm moved from VAT to GST would
        // otherwise hold an emirate in the field that decides IGST.
        onChange={(taxRegime) =>
          change({
            taxRegime,
            firmStateCode: taxRegime === kept.taxRegime ? kept.firmStateCode : '',
          })
        }
        options={[
          { value: TaxRegime.gccVat, label: t('settings.regimeVat') },
          { value: TaxRegime.indiaGst, label: t('settings.regimeGst') },
          { value: TaxRegime.none, label: t('settings.regimeNone') },
        ]}
      />

      <Field
        label={t('settings.firmState')}
        hint={t('settings.firmStateHint')}
        className={states.length === 0 ? 'opacity-50' : ''}
      >
        <SearchSelect
          value={shown.firmStateCode}
          onChange={(firmStateCode) => change({ firmStateCode })}
          disabled={states.length === 0}
          clearable
          placeholder={t('settings.noState')}
          label={t('settings.firmState')}
          options={states.map((state) => ({
            value: state.code,
            label: `${state.code} — ${state.name}`,
          }))}
        />
      </Field>

      {(draft !== null || behind) && (
        <div className="space-y-2">
          <p className="alert-warn text-sm">
            {draft === null && books.data
              ? t('settings.taxBehind', {
                  tax: [
                    t(TAX_NAMES[books.data.regime] ?? 'settings.regimeNone'),
                    stateName(books.data.regime, books.data.stateCode),
                  ]
                    .filter((part) => part !== '')
                    .join(', '),
                })
              : t('settings.taxFromNowOn')}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={saving.isPending}
              onClick={save}
            >
              {saving.isPending ? t('common.saving') : t('settings.taxSave')}
            </button>
            {draft !== null && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={saving.isPending}
                onClick={() => {
                  setDraft(null);
                  setProblem(null);
                  saving.reset();
                }}
              >
                {t('common.cancel')}
              </button>
            )}
          </div>
        </div>
      )}
      <ActionOutcome
        error={
          problem ?? (saving.error ? saving.error.detail || saving.error.code : null)
        }
        notice={saving.isSuccess && draft === null ? t('settings.taxSaved') : null}
      />

      <TextField
        label={t('settings.taxRates')}
        hint={t('settings.taxRatesHint')}
        value={ratesDraft}
        onChange={(value) => {
          setRatesDraft(value);
          applyRates(value);
        }}
      />

      <SelectField
        label={t('settings.defaultTaxRate')}
        value={settings.defaultTaxRate}
        onChange={(rate) => settings.update({ defaultTaxRate: rate })}
        options={settings.taxRates.map((rate) => ({ value: rate, label: `${rate}%` }))}
      />
    </SettingsCard>
  );
}

// ------------------------------------------------------------------------- accounts

/** The accounts money moves through unless another is chosen, bill-wise settlement, and the years. */
export function AccountsSettings(): React.JSX.Element {
  const { t } = useTranslation();
  const settings = useSettings();
  const ledgers = useAllLedgers();
  // A payment debits, and a receipt credits, an account other than the cash or the bank.
  const others = ledgers.filter((ledger) => !isCashOrBank(ledger));

  return (
    <Cards>
      <TaxSettingsCard />

      <SettingsCard title={t('prefs.accountsTitle')} hint={t('prefs.accountsHint')}>
        <DefaultPicker
          label={t('prefs.defaultCash')}
          value={settings.defaultCashLedgerId}
          onChange={(id) => settings.update({ defaultCashLedgerId: id })}
          options={ledgerOptions(ledgers, LedgerKind.cash)}
          placeholder={t('prefs.firstCash')}
        />
        <DefaultPicker
          label={t('prefs.defaultBank')}
          value={settings.defaultBankLedgerId}
          onChange={(id) => settings.update({ defaultBankLedgerId: id })}
          options={ledgerOptions(ledgers, LedgerKind.bank)}
          placeholder={t('prefs.firstBank')}
        />
        <Field
          label={t('prefs.voucherPaymentMode')}
          hint={t('settings.defaultPaymentModeHint')}
        >
          <SearchSelect
            value={settings.defaultPaymentMode}
            onChange={(mode) => settings.update({ defaultPaymentMode: mode })}
            clearable
            placeholder={t('settings.askEachTime')}
            label={t('prefs.voucherPaymentMode')}
            options={PAYMENT_MODES.map((mode) => ({
              value: mode.value,
              label: t(mode.labelKey),
            }))}
          />
        </Field>
        <DefaultPicker
          label={t('prefs.paymentDebitAccount')}
          value={settings.defaultDebitAccountId}
          onChange={(id) => settings.update({ defaultDebitAccountId: id })}
          options={ledgerOptions(others)}
        />
        <DefaultPicker
          label={t('prefs.receiptCreditAccount')}
          value={settings.defaultCreditAccountId}
          onChange={(id) => settings.update({ defaultCreditAccountId: id })}
          options={ledgerOptions(others)}
        />
      </SettingsCard>

      <SettingsCard
        title={t('prefs.billWiseReceiptsTitle')}
        hint={t('prefs.billWiseHint')}
      >
        <CheckField
          label={t('prefs.billWise')}
          hint={t('prefs.billWiseReceiptsHint')}
          checked={settings.billWiseReceipts}
          onChange={(billWiseReceipts) => settings.update({ billWiseReceipts })}
        />
        <CheckField
          label={t('prefs.fillBills')}
          hint={t('prefs.fillBillsHint')}
          checked={settings.fillBillsOnReceipts}
          disabled={!settings.billWiseReceipts}
          onChange={(fillBillsOnReceipts) => settings.update({ fillBillsOnReceipts })}
        />
      </SettingsCard>

      <SettingsCard
        title={t('prefs.billWisePaymentsTitle')}
        hint={t('prefs.billWiseHint')}
      >
        <CheckField
          label={t('prefs.billWise')}
          hint={t('prefs.billWisePaymentsHint')}
          checked={settings.billWisePayments}
          onChange={(billWisePayments) => settings.update({ billWisePayments })}
        />
        <CheckField
          label={t('prefs.fillBills')}
          hint={t('prefs.fillBillsHint')}
          checked={settings.fillBillsOnPayments}
          disabled={!settings.billWisePayments}
          onChange={(fillBillsOnPayments) => settings.update({ fillBillsOnPayments })}
        />
      </SettingsCard>

      <SettingsCard title={t('years.title')} hint={t('years.hint')} right={null} wide>
        <FinancialYearsSettings />
      </SettingsCard>
    </Cards>
  );
}

// ------------------------------------------------------------------------- additional ledgers

/** The setups additional ledgers are kept in; a return shares its sale's or purchase's. */
const CHARGE_TABS: readonly ChargeDocument[] = [
  'sales',
  'salesOrder',
  'purchase',
  'purchaseOrder',
];

/**
 * The additional ledgers each kind of transaction carries: freight, packing, a standing
 * discount. Set up here once, with which way each moves the total and what it starts
 * at; every new document of that kind then shows them, waiting for an amount.
 */
export function AdditionalLedgerSettings(): React.JSX.Element {
  const { t } = useTranslation();
  const { moneyAlways } = useMoney();
  const settings = useSettings();
  const can = useSession((state) => state.can);
  const queryClient = useQueryClient();
  const [document, setDocument] = useState<ChargeDocument>('sales');
  const [ledgerId, setLedgerId] = useState('');
  const [adds, setAdds] = useState(true);

  const canEdit = can('accounting:additional-ledger:create');
  const mayEdit = can('platform:setting:edit');
  const setup = useChargeSetup(document);
  const type = setupName(document);

  const ledgers = useQuery<readonly LedgerSummary[], ApiError>({
    queryKey: ['ledgers'],
    queryFn: () => listLedgers(true),
    staleTime: 5 * 60 * 1000,
  });

  // Charge ledgers, and income and expense ledgers, not already on this setup: a
  // party, cash, bank or tax account has its own place on a document already.
  const offered = useMemo(() => {
    const already = new Set((setup ?? []).map((charge) => charge.ledgerId));

    return (ledgers.data ?? [])
      .filter(
        (ledger) =>
          (ledger.kind === LedgerKind.additionalCharge ||
            (ledger.kind === LedgerKind.general &&
              (ledger.nature === AccountNature.income ||
                ledger.nature === AccountNature.expense))) &&
          !already.has(ledger.ledgerId),
      )
      .map((ledger) => ({
        value: ledger.ledgerId,
        label: `${ledger.code} — ${ledger.name}`,
        detail: ledger.groupName,
      }));
  }, [ledgers.data, setup]);

  const all = settings.defaultAdditionalLedgers ?? [];
  const defaultOf = (id: string): string =>
    all.find((row) => row.transactionType === type && row.ledgerId === id)
      ?.defaultAmount ?? '';

  const setDefault = (charge: ChargeSetup, amount: string): void => {
    const exists = all.some(
      (row) => row.transactionType === type && row.ledgerId === charge.ledgerId,
    );

    settings.update({
      defaultAdditionalLedgers: exists
        ? all.map((row) =>
            row.transactionType === type && row.ledgerId === charge.ledgerId
              ? { ...row, defaultAmount: amount, isDefaultActive: true }
              : row,
          )
        : [
            ...all,
            {
              id: crypto.randomUUID(),
              transactionType: type,
              ledgerId: charge.ledgerId,
              isAddition: charge.isAddition,
              defaultAmount: amount,
              isDefaultActive: true,
            },
          ],
    });
  };

  const refresh = (): Promise<void> =>
    queryClient.invalidateQueries({ queryKey: chargeSetupKey(document) });

  const add = useMutation<ChargeSetup, ApiError>({
    mutationFn: () => mapCharge(document, ledgerId, adds),
    onSuccess: async () => {
      setLedgerId('');
      setAdds(true);
      await refresh();
    },
  });

  const remove = useMutation<void, ApiError, string>({
    mutationFn: (id) => withdrawCharge(document, id),
    onSuccess: async (_, id) => {
      settings.update({
        defaultAdditionalLedgers: all.filter(
          (row) => !(row.transactionType === type && row.ledgerId === id),
        ),
      });
      await refresh();
    },
  });

  const flag = useMutation<
    ChargeSetup,
    ApiError,
    { ledgerId: string; isDefault: boolean }
  >({
    mutationFn: ({ ledgerId: id, isDefault }) =>
      setChargeDefault(document, id, isDefault),
    onSuccess: refresh,
  });

  const failure = add.error ?? remove.error ?? flag.error;

  return (
    <Cards>
      <SettingsCard title={t('settings.chargesTitle')} right={null} wide>
        <CheckField
          label={t('prefs.chargesInBill')}
          disabled={!mayEdit}
          checked={settings.chargesInBill ?? false}
          onChange={(inBill) => settings.update({ chargesInBill: inBill })}
        />

        <div className="flex flex-wrap gap-1 rounded-lg border border-line bg-surface-2 p-1">
          {CHARGE_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setDocument(tab)}
              aria-pressed={document === tab}
              className={clsx(
                'rounded-md px-2.5 py-1 text-xs font-medium transition',
                document === tab
                  ? 'bg-surface text-ink shadow-sm ring-1 ring-line'
                  : 'text-ink-muted hover:bg-surface/50 hover:text-ink',
              )}
            >
              {t(`settings.chargeTabs.${tab}`)}
            </button>
          ))}
        </div>

        <CheckField
          label={t('prefs.showChargesOn', {
            document: t(`settings.chargeTabs.${document}`),
          })}
          disabled={!mayEdit}
          checked={!(settings.hiddenChargeSetups ?? []).includes(type)}
          onChange={(shown) =>
            settings.update({
              hiddenChargeSetups: shown
                ? (settings.hiddenChargeSetups ?? []).filter((name) => name !== type)
                : [...(settings.hiddenChargeSetups ?? []), type],
            })
          }
        />
        {/* The sales window shows every ledger set up here, so it has nothing to add. */}
        {type !== 'Sales' && (
          <CheckField
            label={t('prefs.addChargesOn', {
              document: t(`settings.chargeTabs.${document}`),
            })}
            disabled={!mayEdit}
            checked={!(settings.fixedChargeSetups ?? []).includes(type)}
            onChange={(addable) =>
              settings.update({
                fixedChargeSetups: addable
                  ? (settings.fixedChargeSetups ?? []).filter((name) => name !== type)
                  : [...(settings.fixedChargeSetups ?? []), type],
              })
            }
          />
        )}

        {failure && (
          <p role="alert" className="alert-error">
            {failure.detail || failure.code}
          </p>
        )}

        {setup === undefined ? (
          <p className="text-xs text-ink-muted">{t('common.loading')}</p>
        ) : setup.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line p-4 text-center text-xs text-ink-muted">
            {t('documents.noChargesSetUp')}
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table text-sm">
              <thead>
                <tr>
                  <th className="text-start">{t('documents.chargeAccount')}</th>
                  <th className="text-start">{t('settings.chargeEffect')}</th>
                  <th className="text-center">{t('settings.chargeIsDefault')}</th>
                  <th className="text-end">{t('settings.chargeDefault')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {setup.map((charge) => (
                  <tr key={charge.ledgerId}>
                    <td className="py-1.5">
                      {charge.code} — {charge.name}
                    </td>
                    <td
                      className={clsx(
                        'py-1.5 text-xs font-medium',
                        charge.isAddition
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400',
                      )}
                    >
                      {charge.isAddition
                        ? t('documents.chargeAdds')
                        : t('documents.chargeDeducts')}
                    </td>
                    <td className="py-1.5 text-center">
                      {!charge.isComputed && (
                        <input
                          type="checkbox"
                          aria-label={`${t('settings.chargeIsDefault')}: ${charge.name}`}
                          checked={charge.isDefault}
                          disabled={!canEdit || flag.isPending}
                          onChange={(event) =>
                            flag.mutate({
                              ledgerId: charge.ledgerId,
                              isDefault: event.target.checked,
                            })
                          }
                        />
                      )}
                    </td>
                    <td className="py-1.5 text-end">
                      {!charge.isComputed && (
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="any"
                          aria-label={t('settings.chargeDefault')}
                          placeholder={moneyAlways(0)}
                          disabled={!mayEdit}
                          value={defaultOf(charge.ledgerId)}
                          onChange={(event) => setDefault(charge, event.target.value)}
                          className="field-input-sm w-28 text-end font-mono tabular-nums"
                        />
                      )}
                    </td>
                    <td className="py-1.5 text-end">
                      {canEdit && !charge.isComputed && (
                        <button
                          type="button"
                          disabled={remove.isPending}
                          onClick={() => remove.mutate(charge.ledgerId)}
                          aria-label={t('documents.removeCharge')}
                          title={t('documents.removeCharge')}
                          className="rounded p-1 text-ink-muted transition hover:text-red-600"
                        >
                          <IconClose className="size-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {canEdit && (
          <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
            <div className="min-w-56 flex-1">
              <SearchSelect
                value={ledgerId}
                onChange={setLedgerId}
                options={offered}
                size="sm"
                label={t('documents.chargeAccount')}
                placeholder={t('documents.chooseCharge')}
              />
            </div>
            <select
              value={adds ? 'add' : 'deduct'}
              onChange={(event) => setAdds(event.target.value === 'add')}
              aria-label={t('settings.chargeEffect')}
              className="field-input-sm w-auto"
            >
              <option value="add">{t('documents.chargeAdds')}</option>
              <option value="deduct">{t('documents.chargeDeducts')}</option>
            </select>
            <button
              type="button"
              disabled={ledgerId === '' || add.isPending}
              onClick={() => add.mutate()}
              className="btn-secondary btn-sm flex items-center gap-1"
            >
              <IconPlus className="size-3.5" />
              {t('documents.addCharge')}
            </button>
          </div>
        )}
      </SettingsCard>
    </Cards>
  );
}

// ------------------------------------------------------------------------- printing

/** Where printing is set up: its own screens, per document and tax mode. */
export function PrintingSettings(): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <Cards>
      <SettingsCard
        title={t('printing.settingsTitle')}
        hint={t('printing.movedHint')}
        right={null}
      >
        <div className="flex flex-wrap gap-2">
          <Link to="/settings/printing" className="btn-secondary btn-sm">
            {t('printing.settingsTitle')}
          </Link>
          <Link to="/settings/print-templates" className="btn-secondary btn-sm">
            {t('printing.templatesTitle')}
          </Link>
        </div>
      </SettingsCard>
    </Cards>
  );
}

// ------------------------------------------------------------------------- numbering

/** The firm's document numbering series. */
export function NumberingTab(): React.JSX.Element {
  return (
    <div className="card card-body">
      <NumberingSettings />
    </div>
  );
}

// ------------------------------------------------------------------------- data

/** Bringing data in, clearing it out, and demonstration data to try the system on. */
export function DataSettings(): React.JSX.Element {
  const { t } = useTranslation();
  const can = useSession((state) => state.can);
  const queryClient = useQueryClient();
  const { firm } = useMyFirm();
  const [seeding, setSeeding] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [problems, setProblems] = useState<readonly string[]>([]);

  const seed = async (): Promise<void> => {
    try {
      setSeeding(true);
      setResult(null);
      setProblems([]);
      const made = await populateSampleTransactions();
      await queryClient.invalidateQueries();
      setResult(
        t('prefs.sampleDone', {
          sales: made.salesInvoicesCreated,
          purchases: made.purchaseInvoicesCreated,
          orders: made.ordersCreated,
          vouchers: made.vouchersCreated,
        }),
      );
      setProblems(made.problems);
    } catch {
      setResult(t('prefs.sampleFailed'));
    } finally {
      setSeeding(false);
    }
  };

  return (
    <Cards>
      {(can('platform:firm:edit') || can('platform:firm:delete')) && (
        <SettingsCard
          title={t('prefs.dataTitle')}
          hint={t('prefs.dataHint')}
          right={null}
        >
          <div className="flex flex-wrap gap-2">
            {can('platform:firm:edit') && (
              <Link to="/settings/import" className="btn-secondary btn-sm">
                {t('prefs.importData')}
              </Link>
            )}
            {can('platform:firm:delete') && (
              <Link to="/settings/data" className="btn-secondary btn-sm">
                {t('prefs.clearData')}
              </Link>
            )}
          </div>
        </SettingsCard>
      )}

      <SettingsCard title={t('prefs.resetTitle')}>
        <div>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => {
              if (window.confirm(t('prefs.resetConfirm'))) useSettings.getState().reset();
            }}
          >
            {t('settings.reset')}
          </button>
        </div>
      </SettingsCard>

      <SettingsCard
        title={t('prefs.sampleTitle')}
        hint={t('prefs.sampleHint')}
        right="platform:firm:edit"
      >
        <button
          type="button"
          disabled={seeding}
          // It writes invoices and vouchers into whichever firm is open, for good.
          onClick={() => {
            if (window.confirm(t('prefs.sampleConfirm', { firm: firm?.name ?? '' }))) {
              void seed();
            }
          }}
          className="btn-primary btn-sm flex items-center gap-1.5"
        >
          <IconSparkles className={clsx('size-3.5', seeding && 'animate-spin')} />
          {seeding ? t('prefs.sampleRunning') : t('prefs.sampleRun')}
        </button>

        {result && (
          <p className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            <IconCheck className="size-4 shrink-0" />
            {result}
          </p>
        )}

        {problems.length > 0 && (
          <ul className="alert-warn list-disc space-y-0.5 ps-6 text-xs">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
      </SettingsCard>
    </Cards>
  );
}
