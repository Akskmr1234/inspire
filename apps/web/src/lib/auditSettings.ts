import type { TFunction } from 'i18next';
import { DEFAULTS } from '@/stores/settings';
import {
  bothSides,
  countryName,
  IDENTIFIER,
  isBlank,
  isDefault,
  sameValue,
  spaced,
  stateName,
  union,
  valueText,
  type AuditValues,
  type AuditWords,
} from '@/lib/auditValues';

/*
  The firm's settings as the trail keeps them: one by one, by where each is in its block -
  `taxEnabled`, `profiles.salesInvoice.tax.first.copies` - and worded here as the Settings
  screens word them.
*/

/** One setting, as it stood before and after. */
export interface AuditSetting {
  readonly key: string;
  readonly label: string;
  readonly before: string;
  readonly after: string;
}

/** A long text of which only the beginning was kept. */
const CUT_SHORT = /… \(\d+ characters\)$/;

/** Kept for the program's own use, not settings anybody chose. */
const UNSAID_SETTINGS: ReadonlySet<string> = new Set([
  'allowsNegativeStock',
  'numbersBatches',
  'primaryDefaultsApplied',
]);

/** What each setting is called where it is set. */
export const SETTING_WORDING: Readonly<Record<string, string>> = {
  allowHold: 'prefs.allowHold',
  allowLoadFrom: 'prefs.allowLoadFrom',
  allowRateChange: 'prefs.allowRateChange',
  allowSaveDraft: 'settings.allowSaveDraft',
  allowZeroValueSales: 'policies.allowZeroValueSales',
  autoBatchNumbers: 'policies.autoBatchNumbers',
  autoTranslateArabic: 'settings.autoTranslate',
  batchExpiry: 'policies.batchExpiry',
  batchManagement: 'policies.batchManagement',
  billWisePayments: 'prefs.billWisePaymentsTitle',
  billWiseReceipts: 'prefs.billWiseReceiptsTitle',
  chargesInBill: 'prefs.chargesInBill',
  country: 'prefs.country',
  creditLimit: 'policies.creditLimit',
  currencyCode: 'prefs.currencyCode',
  currencySubunit: 'prefs.currencySubunit',
  currencySubunitArabic: 'prefs.currencySubunitArabic',
  currencySymbol: 'prefs.currencySymbol',
  currencyUnit: 'prefs.currencyUnit',
  currencyUnitArabic: 'prefs.currencyUnitArabic',
  decimals: 'settings.decimalsTitle',
  decimalsByBranch: 'settings.decimalsTitle',
  defaultAdditionalLedgers: 'settings.additionalLedgerDefaults',
  defaultBankLedgerId: 'prefs.defaultBank',
  defaultBillingman: 'settings.defaultBillingman',
  defaultBrandId: 'settings.defaultBrand',
  defaultCashLedgerId: 'prefs.defaultCash',
  defaultCategoryId: 'settings.defaultCategory',
  defaultCharges: 'settings.additionalLedgerDefaults',
  defaultCreditAccountId: 'prefs.receiptCreditAccount',
  defaultCustomerId: 'settings.defaultCustomer',
  defaultDebitAccountId: 'prefs.paymentDebitAccount',
  defaultItemType: 'products.itemType',
  defaultPaymentMode: 'prefs.voucherPaymentMode',
  defaultPurchasePaymentMode: 'purchase.defaultPaymentMode',
  defaultSalesPaymentMode: 'prefs.defaultSalesPaymentMode',
  defaultSalesRateType: 'settings.defaultSalesRateType',
  defaultSalesman: 'settings.defaultSalesman',
  defaultStockUnitId: 'settings.defaultStockUnit',
  defaultSupplierId: 'settings.defaultSupplier',
  defaultTaxMode: 'settings.defaultTaxMode',
  defaultTaxRate: 'settings.defaultTaxRate',
  directSave: 'settings.directSave',
  editsRequireApproval: 'policies.editsRequireApproval',
  enableAgent: 'prefs.enableAgent',
  enableAutoBatch: 'settings.enableAutoBatch',
  enableDeviceAttributes: 'settings.enableDeviceAttributes',
  enableDriver: 'prefs.enableDriver',
  enableFreeQuantity: 'settings.enableFreeQuantity',
  enableGodowns: 'settings.enableGodowns',
  enableItemDiscount: 'settings.enableItemDiscount',
  enableReverseCalculation: 'settings.enableReverseCalculation',
  enableSerialNumbers: 'settings.enableSerialNumbers',
  fillBillsOnPayments: 'auditLog.settings.fillBillsOnPayments',
  fillBillsOnReceipts: 'auditLog.settings.fillBillsOnReceipts',
  firmStateCode: 'settings.firmState',
  firmTheme: 'prefs.theme',
  fixedChargeSetups: 'auditLog.settings.fixedChargeSetups',
  gulfMode: 'prefs.gulfMode',
  hiddenChargeSetups: 'auditLog.settings.hiddenChargeSetups',
  indianNumbering: 'prefs.indianNumbering',
  masterCursor: 'prefs.cursorTitle',
  maxUploadSize: 'auditLog.settings.maxUploadSize',
  maxUploadSizeFor: 'auditLog.settings.maxUploadSize',
  namedCustomerForNonCash: 'prefs.namedCustomerForNonCash',
  negativeStock: 'policies.negativeStock',
  onlinePaymentTypes: 'prefs.onlineTypesTitle',
  partyDisplay: 'prefs.partyDisplay',
  pickSalesmen: 'prefs.pickSalesmen',
  posAllowDiscount: 'posSettings.allowDiscount',
  posAllowRateChange: 'posSettings.allowRateChange',
  posAllowReturns: 'posSettings.allowReturns',
  posAskBeforeSave: 'posSettings.askBeforeSave',
  posAutoPrint: 'posSettings.autoPrint',
  posDefaultPayment: 'posSettings.defaultPayment',
  posShowCatalog: 'posSettings.showCatalog',
  posUpiMethod: 'posSettings.upiMethod',
  preferredWarehouseByBranch: 'settings.preferredWarehouse',
  preferredWarehouseId: 'settings.preferredWarehouse',
  purchasesUpdateProductRates: 'policies.purchasesUpdateProductRates',
  quantityPlaces: 'settings.quantityDecimals',
  salesRoundTo: 'prefs.salesRoundTo',
  showBillingName: 'prefs.showBillingName',
  showFirmNameInMenu: 'themes.showFirmName',
  showSalesNarration: 'prefs.showSalesNarration',
  showSalesReference: 'prefs.showSalesReference',
  showSalesScan: 'prefs.showSalesScan',
  showTouchCatalog: 'prefs.showTouchCatalog',
  taxEnabled: 'settings.taxEnabled',
  taxRates: 'settings.taxRates',
  taxRegime: 'settings.regime',
  transfersRequireApproval: 'policies.transfersRequireApproval',
  translationApiKey: 'settings.apiKey',
  walkInCustomerId: 'prefs.walkInCustomer',

  // Printing
  bilingual: 'printing.bilingual',
  copies: 'printing.copies',
  copyLabels: 'printing.copyLabels',
  customerPrint: 'auditLog.names.customer',
  preview: 'printing.preview',
  printer: 'printing.printer',
  second: 'printing.secondPrint',
  template: 'printing.template',
  templates: 'printing.template',
  paper: 'printing.paper',
  title: 'printing.titleOverride',
  columns: 'printing.columnsSection',
  show: 'printing.showSection',
  'columns.discount': 'printing.columns.discount',
  'columns.rate': 'printing.columns.rate',
  'columns.tax': 'printing.columns.tax',
  'columns.taxPercent': 'printing.columns.taxPercent',
  'columns.unit': 'printing.columns.unit',
  'company.details': 'printing.companyDetails',
  'company.fromFirm': 'printing.companyFromFirm',
  'company.logo': 'printing.logo',
  'company.name': 'printing.companyName',
  'company.nameArabic': 'printing.companyNameArabic',
  'company.taxNumber': 'printing.taxNumber',
  'footer.note': 'printing.note',
  'footer.signatureLeft': 'printing.signatureLeft',
  'footer.signatureRight': 'printing.signatureRight',
  'footer.terms': 'printing.termsLabel',
  'show.amountInWords': 'printing.show.amountInWords',
  'show.arabicTitle': 'printing.show.arabicTitle',
  'show.batch': 'printing.show.batch',
  'show.narration': 'printing.show.narration',
  'show.partyAddress': 'printing.show.partyAddress',
  'show.partyTaxNumber': 'printing.show.partyTaxNumber',
  'show.productCode': 'printing.show.productCode',
  'show.reference': 'printing.show.reference',
  'show.serials': 'printing.show.serials',
  'show.signatures': 'printing.show.signatures',
  'show.warehouse': 'printing.show.warehouse',
  'style.accent': 'printing.accent',
  'style.borders': 'printing.borders',
  'style.fontScale': 'printing.fontSize',

  // Themes
  accent: 'themes.accent',
  branches: 'themes.branches',
  firm: 'themes.firm',
  logo: 'themes.logo',
  mode: 'themes.mode',
  roles: 'themes.roles',
  sidebar: 'themes.sidebar',
  textSize: 'themes.textSize',

  // What an online payment type and a default charge are made of.
  active: 'prefs.onlineTypeActive',
  defaultAmount: 'settings.chargeDefault',
  isAddition: 'auditLog.names.isAddition',
  isDefaultActive: 'settings.chargeIsDefault',
  ledgerId: 'auditLog.names.ledger',
  name: 'auditLog.names.name',
  transactionType: 'settings.chargesDocument',
};

const PAYMENT_MODE_NUMBERS = {
  '1': 'paymentModes.credit',
  '2': 'paymentModes.cash',
  '3': 'paymentModes.online',
  '4': 'paymentModes.card',
};

const LIMITS = {
  allow: 'policies.ignore',
  block: 'policies.block',
  ignore: 'policies.ignore',
  warn: 'policies.warn',
};

const CHARGE_SETUPS = {
  Purchase: 'settings.chargeTabs.purchase',
  PurchaseOrder: 'settings.chargeTabs.purchaseOrder',
  Sales: 'settings.chargeTabs.sales',
  SalesOrder: 'settings.chargeTabs.salesOrder',
};

/** What a setting's choices are called where it is set. */
export const SETTING_CHOICES: Readonly<Record<string, Readonly<Record<string, string>>>> =
  {
    creditLimit: LIMITS,
    defaultItemType: {
      '1': 'auditLog.words.Stock',
      '2': 'auditLog.words.Service',
      '3': 'auditLog.words.NonStock',
    },
    defaultPurchasePaymentMode: PAYMENT_MODE_NUMBERS,
    defaultSalesPaymentMode: PAYMENT_MODE_NUMBERS,
    defaultPaymentMode: {
      Card: 'paymentModes.card',
      Cash: 'paymentModes.cash',
      Cheque: 'paymentModes.cheque',
      Credit: 'paymentModes.credit',
      Online: 'paymentModes.online',
    },
    defaultSalesRateType: {
      batch: 'prefs.rateBatch',
      customerRate: 'prefs.rateCustomer',
      lastQuotation: 'prefs.rateLastQuotation',
      mrp: 'prefs.rateMrp',
      retail: 'prefs.rateRetail',
      wholesale: 'prefs.rateWholesale',
    },
    defaultTaxMode: {
      GST: 'prefs.taxModeGst',
      NT: 'prefs.taxModeNone',
      TAX: 'prefs.taxModeVat',
    },
    firmTheme: { dark: 'prefs.dark', light: 'prefs.light' },
    fixedChargeSetups: CHARGE_SETUPS,
    fontScale: {
      large: 'printing.fontScales.large',
      normal: 'printing.fontScales.normal',
      small: 'printing.fontScales.small',
    },
    hiddenChargeSetups: CHARGE_SETUPS,
    masterCursor: { code: 'prefs.cursorCode', name: 'prefs.cursorName' },
    mode: { dark: 'themes.dark', light: 'themes.light', system: 'themes.system' },
    negativeStock: LIMITS,
    paper: {
      '58mm': 'printing.papers.58mm',
      '80mm': 'printing.papers.80mm',
      A4: 'printing.papers.A4',
      A5: 'printing.papers.A5',
    },
    partyDisplay: {
      codeAndName: 'prefs.partyCodeAndName',
      nameOnly: 'prefs.partyNameOnly',
    },
    posDefaultPayment: {
      card: 'paymentModes.card',
      cash: 'paymentModes.cash',
      online: 'paymentModes.online',
      upi: 'pos.upi',
    },
    sidebar: {
      dark: 'themes.sidebarDark',
      plain: 'themes.sidebarPlain',
      solid: 'themes.sidebarSolid',
      tinted: 'themes.sidebarTinted',
    },
    taxRegime: {
      '0': 'settings.regimeNone',
      '1': 'settings.regimeVat',
      '2': 'settings.regimeGst',
    },
    textSize: {
      large: 'themes.large',
      normal: 'themes.normal',
      small: 'themes.small',
      xsmall: 'themes.xsmall',
    },
    transactionType: CHARGE_SETUPS,
  };

/** Between the parts of a setting's name: the document, tax or not, and what about it. */
const PATH = ' › ';

/** What a list of settings knows its items by, as the trail reads them. */
const IDENTITIES = ['id', 'branchId', 'roleId'] as const;

/** The parts of a setting's path that only say where in the block it is kept. */
const KEPT_IN: ReadonlySet<string> = new Set([
  'company',
  'enabled',
  'first',
  'footer',
  'profiles',
  'style',
  'theme',
]);

/**
 * The settings in what was recorded, one by one.
 *
 * An entry from before the trail did this itself holds the whole block as its text: short
 * ones whole, which can still be told apart here, long ones only as they began.
 */
function settingsIn(values: AuditValues): Record<string, unknown> {
  const { Id: _id, FirmId: _firm, Key: _key, Value: text, ...settings } = values;
  if (typeof text !== 'string') return settings;

  try {
    const laidOut: Record<string, unknown> = { ...settings };
    layOut('', JSON.parse(text) as unknown, laidOut);
    return laidOut;
  } catch {
    return { ...settings, Value: text };
  }
}

function layOut(path: string, value: unknown, into: Record<string, unknown>): void {
  const at = (name: string): string => (path === '' ? name : `${path}.${name}`);

  if (typeof value !== 'object' || value === null) {
    into[path === '' ? 'Value' : path] = value;
  } else if (!Array.isArray(value)) {
    for (const [name, item] of Object.entries(value)) layOut(at(name), item, into);
  } else if (
    value.length > 0 &&
    value.every((item: unknown) => identityOf(item) !== '')
  ) {
    for (const item of value) layOut(at(identityOf(item)), item, into);
  } else {
    into[path] = value;
  }
}

function identityOf(item: unknown): string {
  if (typeof item !== 'object' || item === null) return '';

  const known = IDENTITIES.map((name) => (item as AuditValues)[name]);
  return known.find((id): id is string => typeof id === 'string' && id !== '') ?? '';
}

/**
 * The settings an entry changed, each as it was and as it became - or null where all that
 * was kept is how the block began, as it used to be.
 */
export function readSettings(
  before: AuditValues,
  after: AuditValues,
  words: AuditWords,
): readonly AuditSetting[] | null {
  const was = settingsIn(before);
  const now = settingsIn(after);

  if (isCutShort(was['Value']) || isCutShort(now['Value'])) return null;

  return changedSettings(was, now)
    .map((path) => ({
      key: path,
      label: settingName(path, words.t, words.names),
      ...bothSides(was[path], now[path], (value) => settingText(path, value, words)),
    }))
    .filter((setting) => setting.before !== setting.after);
}

/** What the settings an entry changed are called. */
export function namesOfChangedSettings(
  before: AuditValues,
  after: AuditValues,
  t: TFunction,
): readonly string[] {
  const was = settingsIn(before);
  const now = settingsIn(after);

  return isCutShort(was['Value']) || isCutShort(now['Value'])
    ? []
    : [...new Set(changedSettings(was, now).map((path) => settingName(path, t, {})))];
}

/** How each setting begins, by where it is kept. */
const AT_FIRST: Record<string, unknown> = {};
layOut('', DEFAULTS, AT_FIRST);

/**
 * Where the settings an entry changed are kept. One that was not there before and is off,
 * empty or as every firm's begins came with an update of the program: nobody chose it.
 */
function changedSettings(was: AuditValues, now: AuditValues): readonly string[] {
  return union(was, now).filter(
    (path) =>
      !UNSAID_SETTINGS.has(path) &&
      !IDENTITIES.some((name) => path.endsWith(`.${name}`)) &&
      !sameValue(was[path], now[path]) &&
      !(isDefault(was[path]) && isDefault(now[path])) &&
      !(was[path] === undefined && sameValue(now[path], AT_FIRST[path])),
  );
}

function isCutShort(value: unknown): boolean {
  return typeof value === 'string' && CUT_SHORT.test(value);
}

/** What a setting is called: whose it is or what document it is for, and what it sets. */
function settingName(
  path: string,
  t: TFunction,
  names: Readonly<Record<string, string>>,
): string {
  const parts = path.split('.');
  const [list] = parts;

  const named = parts.flatMap((part, index): readonly string[] => {
    if (IDENTIFIER.test(part)) {
      const name = names[part.toLowerCase()];
      return name === undefined ? [] : [name];
    }
    if (KEPT_IN.has(part)) return [];

    // What the second part names depends on the list: a form, a document, a layout.
    if (index === 1 && list === 'masterCursor') return [t(`prefs.cursorForms.${part}`)];
    if (index === 1 && list === 'maxUploadSizeFor') return [t(`uploads.places.${part}`)];
    if (index === 1 && list === 'profiles') return [t(`printing.documents.${part}`)];
    if (index === 2 && list === 'profiles') return [t(`printing.modes.${part}`)];
    if (index === 1 && list === 'templates') return [spaced(part)];
    if (index === 2 && list === 'templates' && part === 'name') {
      return [t('printing.templateName')];
    }

    const wording =
      SETTING_WORDING[`${parts[index - 1] ?? ''}.${part}`] ?? SETTING_WORDING[part];
    return [wording === undefined ? spaced(part) : t(wording)];
  });

  return named.join(PATH);
}

function settingText(path: string, value: unknown, words: AuditWords): string | null {
  const parts = path.split('.');
  // A branch's decimals, a form's cursor: the choice is the setting's, not the branch's.
  const own = parts[0] === 'masterCursor' ? 'masterCursor' : (parts.at(-1) ?? path);
  const choices = SETTING_CHOICES[own];

  if (choices !== undefined) {
    const chosen = (item: unknown): string => {
      const wording = choices[String(item)];
      return wording === undefined ? '' : words.t(wording);
    };

    if (Array.isArray(value)) return value.map(chosen).filter(Boolean).join(', ');
    if (!isBlank(value)) return chosen(value) || (value === 0 ? '' : String(value));
    return '';
  }

  if (own === 'country' && typeof value === 'string' && value !== '') {
    return countryName(value, words.language);
  }
  if (own === 'firmStateCode' && typeof value === 'string' && value !== '') {
    return stateName(value);
  }

  return valueText(own, value, words);
}
