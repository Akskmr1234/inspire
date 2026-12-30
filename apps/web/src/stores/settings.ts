import { create } from 'zustand';
import {
  ApiError,
  currentBranchId,
  currentFirmId,
  currentUserId,
  request,
  unanswered,
} from '@/lib/api';
import { TaxRegime } from '@/lib/states';
import { NO_DEFAULT_CHARGES, type DefaultCharge } from '@/lib/charges';
import {
  COUNTRY_CURRENCIES,
  currencyPlaces,
  type CountryCurrency,
} from '@/lib/currencies';
import { listMyFirms } from '@/lib/firms';
import { startingGodown, type WarehouseSummary } from '@/lib/inventory';
import { readFirmTax, type FirmTax } from '@/lib/firmTax';

/**
 * The preferences that decide how the screens behave, rather than what the server
 * holds.
 *
 * One set for each firm, with a copy in the browser: whether to call a translation
 * service, which tax rates to offer on a rate picker, how many rows a page holds. None
 * of them changes what any document means. The tax regime and the firm's state are the
 * exception in kind: the books charge by the firm's own record, and what is here is what
 * the screens show of it. The two are saved together under Settings; see
 * `src/lib/firmTax.ts`.
 */
/**
 * Where a sale's line rate comes from: one of the product's own rates, the customer's
 * last quotation, the customer's last sale, or the selling rate of the batch picked.
 * The last three start from retail where there is nothing to take.
 */
export type SalesRateType =
  'retail' | 'wholesale' | 'mrp' | 'lastQuotation' | 'customerRate' | 'batch';

/**
 * One way a customer pays online - Google Pay, PhonePe, Talabat - offered on a sale paid
 * online. The firm's own list, kept with its settings and named on each invoice it paid.
 */
export interface OnlinePaymentType {
  readonly id: string;
  readonly name: string;
  /** The bank account it settles into; blank uses the default bank account. */
  readonly ledgerId: string;
  /** Offered on new sales. Off, it stays on the bills already paid with it. */
  readonly active: boolean;
}

/** The units a sale's total can be rounded to. Zero rounds to the currency alone. */
export const ROUND_TO_CHOICES: readonly number[] = [0, 0.05, 0.1, 0.25, 0.5, 1, 5, 10];

/** The master forms whose starting field a firm chooses, in the order Settings lists them. */
export const MASTER_FORMS = [
  'products',
  'categories',
  'brands',
  'units',
  'warehouses',
  'taxRates',
  'customers',
  'suppliers',
  'agents',
  'employees',
  'ledgers',
  'countries',
] as const;
export type MasterForm = (typeof MASTER_FORMS)[number];

/** The field a new record's form starts on. */
export type MasterCursor = 'code' | 'name';

/** What a person chooses files for, each of which may have a largest size of its own. */
export const UPLOAD_PLACES = [
  'productPhotos',
  'partyPhotos',
  'returnPhotos',
  'logos',
  'countSheets',
  'importFiles',
] as const;
export type UploadPlace = (typeof UPLOAD_PLACES)[number];

export interface AppSettings {
  /**
   * Whether an Arabic name is filled in automatically from the English one.
   *
   * Off by default. It sends the text somebody typed to a translation service, and
   * that is a decision a firm makes rather than one made for them.
   */
  readonly autoTranslateArabic: boolean;
  /**
   * A Google Cloud Translation API key.
   *
   * Blank uses the public endpoint, which needs no key and is rate-limited by
   * Google as it sees fit. A firm translating a catalogue supplies its own.
   */
  readonly translationApiKey: string;
  /** The regime the firm charges under, which decides the state table and the heads. */
  readonly taxRegime: number;
  /** The firm's own state, which decides intra-state against inter-state. */
  readonly firmStateCode: string;
  /** The tax rates a rate picker offers, in the order it offers them. */
  readonly taxRates: readonly number[];
  /** The rate a new document line starts at. */
  readonly defaultTaxRate: number;
  /**
   * The warehouse a new document starts at, when the master has no default of its
   * own or the user prefers another.
   */
  readonly preferredWarehouseId: string;
  /** The warehouse a particular branch's documents start at, keyed by branch identifier. */
  readonly preferredWarehouseByBranch: Readonly<Record<string, string>>;
  /**
   * The category and the unit of measure a new product starts at.
   *
   * A firm that sells one kind of thing enters the same category on every product
   * it ever adds, and the same unit on most of them. Both stay mandatory — the
   * server needs them and the form still marks them — but a mandatory field that
   * already holds the right answer is one fewer dropdown between somebody and the
   * product they came to add. Blank means "ask", which is what a firm with a real
   * catalogue wants.
   */
  readonly defaultCategoryId: string;
  readonly defaultStockUnitId: string;
  /**
   * The payment mode a new receipt or payment starts at.
   *
   * A counter that takes cash all day was retyping "Cash" onto every voucher. Blank
   * means "ask", which is what a firm taking money four different ways wants.
   */
  readonly defaultPaymentMode: string;
  /**
   * The charge heads a new document starts with, keyed by document kind.
   *
   * Freight on every purchase, delivery on every invoice, a standing discount — the
   * heads a firm puts on the same documents every day and was adding by hand each
   * time, with the row forgotten often enough to matter. Held here rather than on
   * the server because the server has no endpoint for it: the charge matrix it does
   * hold says which way a head moves a total, not which heads a document starts
   * with.
   */
  readonly defaultCharges: Readonly<Record<string, readonly DefaultCharge[]>>;
  /** How many rows a paged list holds. */
  readonly pageSize: number;
  /**
   * How many decimal places money is shown to, when a branch says nothing else.
   *
   * Two for most of the world, three where a currency subdivides by a thousand —
   * the dinars of Bahrain, Kuwait, Jordan and Iraq, and the Omani rial — and zero
   * where it does not subdivide at all, which is how a yen or a franc price list
   * reads. It is a presentation decision throughout: the server keeps and posts the
   * full precision it was given, and this decides what a screen prints.
   */
  readonly decimals: number;
  /**
   * The country the firm trades in, as an ISO code; blank until chosen. Choosing one in
   * Settings fills in the currency below, each part of which can then be corrected.
   */
  readonly country: string;
  /** The currency's code, as documents carry it: INR, AED. Blank for the firm's own. */
  readonly currencyCode: string;
  /** The currency's symbol, printed beside amounts: ₹, د.إ. */
  readonly currencySymbol: string;
  /** The main unit as an amount in words names it: Rupees, Dirhams. */
  readonly currencyUnit: string;
  /** The subunit: Paise, Fils. */
  readonly currencySubunit: string;
  /** The main unit in Arabic, for bilingual prints. */
  readonly currencyUnitArabic: string;
  /** The subunit in Arabic. */
  readonly currencySubunitArabic: string;
  /** Whether an amount in words counts in lakhs and crores rather than millions. */
  readonly indianNumbering: boolean;
  /**
   * The places a particular branch shows, keyed by branch identifier.
   *
   * Branches keep their own numbering and print formats, and a firm running a
   * wholesale branch beside a retail counter routinely wants different precision on
   * each: three places where goods are priced by the thousand, two at the till. A
   * branch with no entry here follows `decimals`.
   */
  readonly decimalsByBranch: Readonly<Record<string, number>>;
  /**
   * The fewest decimals a quantity is written with; none writes it as it was entered.
   *
   * Not `quantityDecimals`, its name in an earlier release: that was saved as two for every
   * firm, chosen or not, and nothing read it.
   */
  readonly quantityPlaces: number;
  /** Whether device attributes (IMEI, Serial Number, Warranty, Model) are enabled. */
  readonly enableDeviceAttributes: boolean;
  /** Default sales rate type: retail, wholesale, or maximum retail price (MRP). */
  readonly defaultSalesRateType: SalesRateType;
  /** Default tax mode: NT (Non-Tax), TAX (VAT), or GST. */
  readonly defaultTaxMode: 'NT' | 'TAX' | 'GST';
  /** Default customer for sales transactions. */
  readonly defaultCustomerId: string;
  /** Default supplier for purchase transactions. */
  readonly defaultSupplierId: string;
  /** Default salesman identifier. */
  readonly defaultSalesman: string;
  /** Default billingman identifier. */
  readonly defaultBillingman: string;
  /** Whether reverse calculation is enabled on transaction entry. */
  readonly enableReverseCalculation: boolean;
  /** Whether free quantity column is enabled in sales entry. */
  readonly enableFreeQuantity: boolean;
  /** Whether per-item discount column is enabled in sales entry. */
  readonly enableItemDiscount: boolean;
  /** Whether automatic FIFO batch assignment is enabled. */
  readonly enableAutoBatch: boolean;
  /**
   * Whether serial numbers (IMEI) are offered on documents and products at all.
   *
   * Off by default: a firm that does not track handsets by number should never be
   * asked for one. On, the numbers are offered where a product is tracked by serial
   * number and are always optional.
   */
  readonly enableSerialNumbers: boolean;
  /** Default item type (1: Stocked, 2: Service, 3: Non-Stock). */
  readonly defaultItemType: number;
  /** Default brand identifier. */
  readonly defaultBrandId: string;
  /** Default debit account for payment vouchers. */
  readonly defaultDebitAccountId: string;
  /** Default credit account for receipt vouchers. */
  readonly defaultCreditAccountId: string;
  /**
   * The cash account a sale paid in cash is received into. Blank takes the firm's first
   * cash account, which is the only one most shops have.
   */
  readonly defaultCashLedgerId: string;
  /**
   * The bank account an online payment - Google Pay, a card - is received into, and the
   * bank a bank receipt or payment starts at. Blank takes the firm's first bank account.
   */
  readonly defaultBankLedgerId: string;
  /** Whether a receipt shows a bill-wise customer's pending bills. */
  readonly billWiseReceipts: boolean;
  /** Whether a receipt lets those bills be ticked and allocated, filling its amount. */
  readonly fillBillsOnReceipts: boolean;
  /** Whether a payment shows a bill-wise supplier's pending bills. */
  readonly billWisePayments: boolean;
  /** Whether a payment lets those bills be ticked and allocated, filling its amount. */
  readonly fillBillsOnPayments: boolean;
  /** Configured default additional ledgers per transaction type. */
  readonly defaultAdditionalLedgers: readonly DefaultAdditionalLedgerConfig[];
  /**
   * The theme every user starts in, as the firm chose it. Blank where it has not
   * chosen, which leaves it to the deployment: see src/lib/theme.ts.
   */
  readonly firmTheme: 'light' | 'dark' | '';
  /**
   * Whether the firm trades in the Gulf: Arabic names beside the English ones on the
   * masters, and documents that can be printed in both languages. Off, the Arabic
   * fields stay out of the way unless one already holds something.
   */
  readonly gulfMode: boolean;
  /**
   * Whether the top of the menu names the firm, and the branch, beside its logo.
   *
   * Off by default: a logo is the firm's name already, and alone it has the whole width
   * of the menu to be read at. A firm whose logo is a mark without its name, or that
   * wants the branch in sight, turns it on.
   */
  readonly showFirmNameInMenu: boolean;
  /**
   * Where the cursor starts on each master's form for a new record: its Code or its
   * Description (the name). A form not listed starts on its Code.
   */
  readonly masterCursor: Readonly<Partial<Record<MasterForm, MasterCursor>>>;
  /** The largest file anybody may choose, in megabytes, wherever one is asked for. */
  readonly maxUploadSize: number;
  /** The largest for one purpose, in megabytes, where it is not the same as for the rest. */
  readonly maxUploadSizeFor: Readonly<Partial<Record<UploadPlace, number>>>;
  /**
   * Whether the firm charges tax at all. Off, every tax field and column - the tax
   * mode, the rate on a line, the tax on a bill, the tax rate on a product - stays out
   * of sight, and documents are entered without tax.
   */
  readonly taxEnabled: boolean;
  /** Whether sales and purchases offer Save draft beside posting; off, they only post. */
  readonly allowSaveDraft: boolean;
  /**
   * Whether the firm keeps stock in more than one godown. Off, no screen asks which
   * godown: every document uses the default one and the godown columns stay hidden.
   */
  readonly enableGodowns: boolean;
  /**
   * Whether a transaction is final the moment it is saved: orders and quotations are
   * confirmed and stock documents posted in the same click, and no draft is offered.
   */
  readonly directSave: boolean;
  /**
   * Whether the firm's Primary records have been made its defaults. Done once: a
   * default cleared afterwards is somebody's choice, not a gap to fill again.
   */
  readonly primaryDefaultsApplied: boolean;
  /**
   * Whether a sale shows the reference number box. Off, a sale takes its own number as
   * its reference, and one loaded from a quotation or an order keeps that one's.
   */
  readonly showSalesReference: boolean;
  /**
   * Whether a sale asks for its salesman and billing man. Off, nobody is asked: the sale
   * is credited to whoever is signed in and entered it.
   */
  readonly pickSalesmen: boolean;
  /** Whether a sale asks which employee drove the goods out, beside its area and route. */
  readonly enableDriver: boolean;
  /** Whether a sale asks which agent brought it in, beside its area and route. */
  readonly enableAgent: boolean;
  /** Whether a sale shows the name it is billed to, under the customer's details. */
  readonly showBillingName: boolean;
  /** How customers and suppliers read in a dropdown: code and name, or the name alone. */
  readonly partyDisplay: 'codeAndName' | 'nameOnly';
  /** The point of sale's payment button chosen at the start of a bill. */
  readonly posDefaultPayment: 'cash' | 'card' | 'upi' | 'online';
  /** Whether the point of sale asks "Do you want to save?" before each bill. */
  readonly posAskBeforeSave: boolean;
  /** Whether the point of sale prints the bill as soon as it is paid. */
  readonly posAutoPrint: boolean;
  /** Whether cashiers may take returns at the point of sale. */
  readonly posAllowReturns: boolean;
  /** Whether cashiers may give a discount on a line at the point of sale. */
  readonly posAllowDiscount: boolean;
  /** Whether cashiers may change a line's rate at the point of sale. */
  readonly posAllowRateChange: boolean;
  /** Whether the point of sale shows the product catalog beside the bill. */
  readonly posShowCatalog: boolean;
  /** The online payment type a UPI payment is recorded as. */
  readonly posUpiMethod: string;
  /** Whether a sale shows the narration box, under the customer's details. */
  readonly showSalesNarration: boolean;
  /** Whether a sale shows the barcode box. */
  readonly showSalesScan: boolean;
  /** Whether the sales window shows the touch product catalog. */
  readonly showTouchCatalog: boolean;
  /** Whether a sale can be filled from a quotation, an order or a purchase. */
  readonly allowLoadFrom: boolean;
  /** Whether a sale can be put on hold and taken up again later in the day. */
  readonly allowHold: boolean;
  /** Whether the rate of a line, and the rate type of the bill, can be changed on a sale. */
  readonly allowRateChange: boolean;
  /** Whether a card, online or credit sale has to name a customer other than the Primary one. */
  readonly namedCustomerForNonCash: boolean;
  /**
   * The customer walk-in sales go to, where it is not the firm's Primary customer: a firm
   * that brought its customers in from another system has its cash customer among them,
   * and is given no Primary one. Blank, the Primary customer is the walk-in account.
   */
  readonly walkInCustomerId: string;
  /** The unit a sale's total is rounded to - 0.25, 1 - with the difference to Round Off. */
  readonly salesRoundTo: number;
  /**
   * How a new sale is paid, as the server numbers the modes: 2 cash, 4 card, 3 online,
   * 1 credit. Zero follows the vouchers' default: credit there is credit here, and
   * anything else is cash.
   */
  readonly defaultSalesPaymentMode: number;
  /**
   * How a new purchase is paid for, numbered as a sale's: 2 cash, 4 card, 3 online,
   * 1 credit. Zero puts it on account, as every purchase was before it could be paid.
   */
  readonly defaultPurchasePaymentMode: number;
  /** The ways a sale paid online can have been paid. */
  readonly onlinePaymentTypes: readonly OnlinePaymentType[];
  /**
   * The additional-ledger setups whose documents do not show additional ledgers at all,
   * by setup name: `Sales` for sales and returns, `SalesOrder`, `Purchase`, `PurchaseOrder`.
   */
  readonly hiddenChargeSetups: readonly string[];
  /**
   * The setups whose documents show only the ledgers set up as defaults, with no
   * picker on the bill to add another. Named as `hiddenChargeSetups` names them.
   */
  readonly fixedChargeSetups: readonly string[];
  /**
   * Whether the additional ledgers are entered inside the bill card, among its
   * figures, rather than in a card of their own beside it.
   */
  readonly chargesInBill: boolean;
}

export interface DefaultAdditionalLedgerConfig {
  readonly id: string;
  readonly transactionType: string;
  readonly ledgerId: string;
  readonly isAddition: boolean;
  readonly defaultAmount: string;
  readonly isDefaultActive: boolean;
}

/** The places a firm can choose between. Nothing sensible lies outside it. */
export const DECIMAL_CHOICES: readonly number[] = [0, 1, 2, 3, 4];

/** The rates a GST firm charges, and the rates a VAT firm does. */
export const GST_RATES: readonly number[] = [0, 0.25, 3, 5, 12, 18, 28, 40];

/** The Gulf's VAT rates. Two, and one of them is zero. */
export const VAT_RATES: readonly number[] = [0, 5];

/** How each setting begins, until a firm chooses. */
export const DEFAULTS: AppSettings = {
  autoTranslateArabic: false,
  showFirmNameInMenu: false,
  masterCursor: {},
  // Above what a phone's camera makes. A firm's whole books come in one file, a larger one.
  maxUploadSize: 20,
  maxUploadSizeFor: { importFiles: 100 },
  translationApiKey: '',
  taxRegime: TaxRegime.gccVat,
  taxEnabled: true,
  allowSaveDraft: true,
  enableGodowns: true,
  directSave: false,
  primaryDefaultsApplied: false,
  firmStateCode: '',
  taxRates: VAT_RATES,
  defaultTaxRate: 5,
  preferredWarehouseId: '',
  preferredWarehouseByBranch: {},
  defaultCategoryId: '',
  defaultStockUnitId: '',
  defaultPaymentMode: '',
  defaultCharges: NO_DEFAULT_CHARGES,
  pageSize: 25,
  decimals: 2,
  country: '',
  currencyCode: '',
  currencySymbol: '',
  currencyUnit: '',
  currencySubunit: '',
  currencyUnitArabic: '',
  currencySubunitArabic: '',
  indianNumbering: false,
  decimalsByBranch: {},
  quantityPlaces: 0,
  enableDeviceAttributes: true,
  defaultSalesRateType: 'retail',
  defaultTaxMode: 'TAX',
  defaultCustomerId: '',
  defaultSupplierId: '',
  defaultSalesman: '',
  defaultBillingman: '',
  enableReverseCalculation: true,
  enableFreeQuantity: true,
  enableItemDiscount: true,
  enableAutoBatch: true,
  enableSerialNumbers: false,
  defaultItemType: 1,
  defaultBrandId: '',
  defaultDebitAccountId: '',
  defaultCreditAccountId: '',
  defaultCashLedgerId: '',
  defaultBankLedgerId: '',
  billWiseReceipts: true,
  fillBillsOnReceipts: true,
  billWisePayments: true,
  fillBillsOnPayments: true,
  defaultAdditionalLedgers: [],
  firmTheme: '',
  gulfMode: true,
  showSalesReference: false,
  pickSalesmen: false,
  enableDriver: false,
  enableAgent: false,
  showBillingName: true,
  partyDisplay: 'codeAndName',
  posDefaultPayment: 'cash',
  posAskBeforeSave: false,
  posAutoPrint: true,
  posAllowReturns: true,
  posAllowDiscount: false,
  posAllowRateChange: false,
  posShowCatalog: true,
  posUpiMethod: 'UPI',
  showSalesNarration: true,
  showSalesScan: true,
  showTouchCatalog: false,
  allowLoadFrom: true,
  allowHold: true,
  allowRateChange: true,
  namedCustomerForNonCash: true,
  walkInCustomerId: '',
  salesRoundTo: 0,
  defaultSalesPaymentMode: 0,
  defaultPurchasePaymentMode: 0,
  onlinePaymentTypes: [],
  hiddenChargeSetups: [],
  fixedChargeSetups: [],
  chargesInBill: false,
};

/**
 * Brings settings written by an earlier release up to date.
 *
 * The standing charges each kind of document starts with were once kept in a second,
 * simpler list; they now live with the additional-ledger defaults, and an older copy's
 * list is folded in rather than left applying where nothing can show or change it.
 */
function upgrade(stored: AppSettings): AppSettings {
  const settings = withFirmTheme(stored);
  const legacy = Object.entries(settings.defaultCharges ?? {}).filter(
    ([, rows]) => rows.length > 0,
  );

  if (legacy.length === 0) {
    return settings;
  }

  const kinds: Record<string, string> = {
    sales: 'Sales',
    salesReturn: 'SalesReturn',
    salesOrder: 'SalesOrder',
    purchase: 'Purchase',
    purchaseReturn: 'PurchaseReturn',
    purchaseOrder: 'PurchaseOrder',
  };

  const folded: DefaultAdditionalLedgerConfig[] = legacy.flatMap(([kind, rows]) =>
    rows
      .filter((row) => row.ledgerId)
      .map((row, index) => ({
        id: `legacy-${kind}-${index}`,
        transactionType: kinds[kind] ?? kind,
        ledgerId: row.ledgerId,
        isAddition: true,
        defaultAmount: row.amount,
        isDefaultActive: true,
      })),
  );

  return {
    ...settings,
    defaultCharges: NO_DEFAULT_CHARGES,
    defaultAdditionalLedgers: [...(settings.defaultAdditionalLedgers ?? []), ...folded],
  };
}

/**
 * Reads the firm's theme from where an earlier release kept it.
 *
 * That was `defaultTheme`, written with every save and light unless somebody changed
 * it - so light there cannot be told from nobody having chosen, and is read as nobody
 * having chosen, which lets the deployment's default show. Dark was always a choice.
 */
function withFirmTheme(settings: AppSettings): AppSettings {
  const { defaultTheme, ...rest } = settings as AppSettings & {
    readonly defaultTheme?: unknown;
  };

  if (defaultTheme === undefined) {
    return settings;
  }

  return {
    ...rest,
    firmTheme: rest.firmTheme || (defaultTheme === 'dark' ? 'dark' : ''),
  };
}

const STORAGE_KEY = 'erp.settings';

/** Whose settings this browser's copy is: the firm they were last read for. */
const OWNER_KEY = 'erp.settings.firm';

/** What names a record of the one firm the settings are of, or the money it trades in. */
const FIRM_ONLY: readonly (keyof AppSettings)[] = [
  'primaryDefaultsApplied',
  'taxEnabled',
  'taxRegime',
  'firmStateCode',
  'taxRates',
  'defaultTaxRate',
  'firmTheme',
  'preferredWarehouseId',
  'preferredWarehouseByBranch',
  'defaultCategoryId',
  'defaultStockUnitId',
  'defaultBrandId',
  'defaultCustomerId',
  'defaultSupplierId',
  'walkInCustomerId',
  'defaultSalesman',
  'defaultBillingman',
  'defaultDebitAccountId',
  'defaultCreditAccountId',
  'defaultCashLedgerId',
  'defaultBankLedgerId',
  'defaultCharges',
  'defaultAdditionalLedgers',
  'decimals',
  'decimalsByBranch',
  'country',
  'currencyCode',
  'currencySymbol',
  'currencyUnit',
  'currencySubunit',
  'currencyUnitArabic',
  'currencySubunitArabic',
  'indianNumbering',
];

/**
 * One firm's setup as the start of another's: how its screens behave, without the
 * accounts, parties and warehouses only the first firm has, nor the money it trades in.
 */
function forAnotherFirm(settings: AppSettings): AppSettings {
  const copy: Record<string, unknown> = { ...settings };

  for (const key of FIRM_ONLY) {
    copy[key] = DEFAULTS[key];
  }

  return {
    ...(copy as unknown as AppSettings),
    onlinePaymentTypes: settings.onlinePaymentTypes.map((type) => ({
      ...type,
      ledgerId: '',
    })),
  };
}

/** The settings a country's currency fills in, each of which can then be corrected. */
export function settingsForCurrency(chosen: CountryCurrency): Partial<AppSettings> {
  return {
    country: chosen.country,
    currencyCode: chosen.code,
    currencySymbol: chosen.symbol,
    currencyUnit: chosen.unit,
    currencySubunit: chosen.subunit,
    currencyUnitArabic: chosen.unitArabic ?? '',
    currencySubunitArabic: chosen.subunitArabic ?? '',
    indianNumbering: chosen.indian === true,
    decimals: chosen.decimals,
  };
}

/** What the firm's own books say of its currency, for a firm that has not chosen yet. */
async function currencyOf(firmId: string | null): Promise<Partial<AppSettings>> {
  try {
    const code = (await listMyFirms()).find(
      (firm) => firm.firmId === firmId,
    )?.baseCurrency;
    if (!code) return {};

    const known = COUNTRY_CURRENCIES.find((entry) => entry.code === code);
    return known ? settingsForCurrency(known) : { decimals: currencyPlaces(code) };
  } catch {
    return {};
  }
}

/**
 * The settings with the tax the firm's books charge, where nobody chose it here.
 *
 * GCC VAT is what every firm's settings start with, so finding it says nothing about the
 * firm. A tax chosen since is kept, and Settings points out where the books are behind it.
 */
function withBooksTax(settings: AppSettings, books: FirmTax | null): AppSettings {
  if (
    books === null ||
    settings.taxEnabled === false ||
    settings.taxRegime !== DEFAULTS.taxRegime ||
    books.regime === settings.taxRegime
  ) {
    return settings;
  }

  return {
    ...settings,
    taxRegime: books.regime,
    firmStateCode: books.stateCode ?? '',
    taxRates: ratesFor(books.regime),
    defaultTaxRate: usualRate(books.regime),
  };
}

/** Whose settings this browser holds, or null where that was never noted. */
function owner(): string | null {
  try {
    return localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

function setOwner(firmId: string | null): void {
  try {
    if (firmId) localStorage.setItem(OWNER_KEY, firmId);
  } catch {
    // As `store` has it: the settings still apply for this session.
  }
}

function read(): AppSettings {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);

    if (!stored) {
      return DEFAULTS;
    }

    // Merged over the defaults rather than trusted whole: a stored blob written by
    // an older release is missing whatever has been added since, and spreading it
    // over the defaults is what stops a new setting arriving as `undefined`.
    return upgrade({ ...DEFAULTS, ...(JSON.parse(stored) as Partial<AppSettings>) });
  } catch {
    return DEFAULTS;
  }
}

/**
 * Settings that stay with this browser instead of following the firm.
 *
 * How many rows a list shows is a question about the screen in front of somebody,
 * and a laptop and a wall-mounted counter display want different answers.
 */
const DEVICE_ONLY: readonly (keyof AppSettings)[] = ['pageSize'];

/** The name the firm's copy is stored under on the server. */
const SERVER_KEY = 'preferences';

/** Where the firm's copy stands, for the screen that edits it. */
export type SettingsSync =
  /** Not yet read from the server: what is on screen is this browser's copy. */
  | 'local'
  /** As `local`, the server not having answered. It is asked again. */
  | 'unread'
  /** Read from, and kept in step with, the firm's copy. */
  | 'firm'
  /** As `firm`, but the latest changes could not be sent yet; they are tried again. */
  | 'unsent'
  /** The firm's copy could be read but this user may not change it. */
  | 'read-only';

interface SettingsState extends AppSettings {
  /** Where these settings came from, and whether changes reach the firm. */
  readonly sync: SettingsSync;
  /** Changes some of the settings and writes them back. */
  update: (patch: Partial<AppSettings>) => void;
  /** Puts everything back to what a fresh installation starts with. */
  reset: () => void;
  /**
   * Replaces this browser's copy with the firm's.
   *
   * Called once somebody is signed in. A firm that has never saved its settings is
   * seeded from the first workstation that has, so the counter that was set up
   * before this change carries its setup to every other one.
   *
   * False where the server did not answer. The screens then go by this browser's copy,
   * which may be another firm's, so it is to be asked for again.
   */
  hydrate: () => Promise<boolean>;
}

/** The part of the settings the firm shares. */
function shared(settings: AppSettings): Partial<AppSettings> {
  const copy: Record<string, unknown> = { ...settings };

  for (const key of DEVICE_ONLY) {
    delete copy[key];
  }

  return copy as Partial<AppSettings>;
}

/** Only the settings themselves, without the store's own fields and actions. */
function settingsOf(state: SettingsState): AppSettings {
  const copy: Record<string, unknown> = {};

  for (const key of Object.keys(DEFAULTS) as (keyof AppSettings)[]) {
    copy[key] = state[key];
  }

  return copy as unknown as AppSettings;
}

function store(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // A browser with storage disabled still gets the setting for this session.
    // Losing it on reload is a smaller failure than refusing to apply it.
  }
}

/** Where changes wait until the firm's copy has them. */
const UNSAVED_KEY = 'erp.settings.unsaved';

/** After the last change, so a field typed a character at a time is saved once. */
const SAVE_AFTER_MS = 600;

/** Between one failed try and the next. */
const RETRY_AFTER_MS = 20_000;

/** Left longer than this, a change may undo what somebody has decided since. */
const UNSAVED_FOR_MS = 24 * 60 * 60 * 1000;

/** Changes the firm's copy has not got yet, and whose they are. */
interface Unsaved {
  readonly firmId: string | null;
  readonly userId: string | null;
  readonly at: number;
  readonly changes: Partial<AppSettings>;
}

let waiting: Unsaved | null = null;
let timer: number | undefined;
/** One at a time: a save never overtakes the one before it, nor the first read. */
let turn: Promise<void> = Promise.resolve();
/** While the firm's copy is first being read, when a change is already meant for it. */
let reading = false;

/** Remembered in the browser too, so closing the page does not lose them. */
function setWaiting(next: Unsaved | null): void {
  waiting = next;

  try {
    if (next) localStorage.setItem(UNSAVED_KEY, JSON.stringify(next));
    else localStorage.removeItem(UNSAVED_KEY);
  } catch {
    // As `store` has it: they still go out while the page stays open.
  }
}

/** Whether some changes are this person's, for the firm in session, and still meant. */
function stillMeant(unsaved: Unsaved | null): unsaved is Unsaved {
  return (
    unsaved !== null &&
    unsaved.firmId === currentFirmId() &&
    unsaved.userId === currentUserId() &&
    Date.now() - unsaved.at < UNSAVED_FOR_MS
  );
}

/** What was changed here on an earlier visit and never reached the firm. */
function leftBehind(): Partial<AppSettings> {
  try {
    const kept = JSON.parse(
      localStorage.getItem(UNSAVED_KEY) ?? 'null',
    ) as Unsaved | null;

    return stillMeant(kept) ? kept.changes : {};
  } catch {
    return {};
  }
}

/** Has some changes written to the firm's copy, a moment after the last of them. */
function saveToFirm(changes: Partial<AppSettings>): void {
  setWaiting({
    firmId: currentFirmId(),
    userId: currentUserId(),
    at: Date.now(),
    changes: { ...(stillMeant(waiting) ? waiting.changes : {}), ...changes },
  });
  sendAfter(SAVE_AFTER_MS);
}

function sendAfter(delay: number): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void sendWaiting(), delay);
}

function sendWaiting(): Promise<void> {
  window.clearTimeout(timer);
  turn = turn.then(sendNow);
  return turn;
}

/**
 * Writes what is waiting over the firm's copy as it stands now.
 *
 * Only what was changed here: another counter may have changed something else since this
 * one read them, and sending the whole of this browser's copy would put that back. What
 * the other counter changed is taken up here at the same time.
 *
 * A refusal is remembered rather than retried: a user without the right to change the
 * firm's settings keeps their changes in this browser, and the screen says so. Any other
 * failure is tried again, and the screen says that instead.
 */
async function sendNow(): Promise<void> {
  const sent = waiting;

  // Another firm's by now, they wait for the next time theirs is opened.
  if (!stillMeant(sent)) return;

  try {
    const [held, books] = await Promise.all([readHeld(), readFirmTax()]);
    const next = {
      ...asScreensUse(held ?? {}, books, settingsOf(useSettings.getState())),
      ...sent.changes,
    };

    await request<void>(`/settings/${SERVER_KEY}`, {
      method: 'PUT',
      body: { value: JSON.stringify(shared(next)) },
    });

    // Whatever changed again while this was on its way is still to be sent.
    const since = Object.fromEntries(
      Object.entries(waiting?.changes ?? {}).filter(
        ([key, value]) => sent.changes[key as keyof AppSettings] !== value,
      ),
    ) as Partial<AppSettings>;

    setWaiting(
      waiting && Object.keys(since).length > 0 ? { ...waiting, changes: since } : null,
    );

    const now = { ...next, ...since, ...ownToDevice(useSettings.getState()) };
    useSettings.setState({ ...now, sync: 'firm' });
    store(now);
  } catch (failure) {
    if (failure instanceof ApiError && failure.status === 403) {
      setWaiting(null);
      useSettings.setState({ sync: 'read-only' });
      return;
    }

    useSettings.setState({ sync: 'unsent' });
    sendAfter(RETRY_AFTER_MS);
  }
}

/**
 * Sends what the firm has not got yet, where the session is about to leave it: signing
 * out, or opening another firm. Not waited for long, since the server may be out of
 * reach; what does not get through goes out the next time this firm is opened.
 */
export async function settleSettings(): Promise<void> {
  if (!stillMeant(waiting)) return;

  await Promise.race([
    sendWaiting(),
    new Promise<void>((done) => {
      window.setTimeout(done, 2000);
    }),
  ]);
}

/** The firm's copy as it was saved, or null where nobody has saved one. */
async function readHeld(): Promise<Partial<AppSettings> | null> {
  const { value } = await request<{ readonly value: string | null }>(
    `/settings/${SERVER_KEY}`,
  );

  return value ? (JSON.parse(value) as Partial<AppSettings>) : null;
}

/**
 * The firm's copy as the screens use it, with what stays with this browser.
 *
 * Over the defaults, as `read` does, so a setting added since the firm last saved
 * arrives at its default rather than as `undefined`.
 */
function asScreensUse(
  held: Partial<AppSettings>,
  books: FirmTax | null,
  local: AppSettings,
): AppSettings {
  return withBooksTax(upgrade({ ...DEFAULTS, ...held, ...ownToDevice(local) }), books);
}

/** The settings that stay with this browser. */
function ownToDevice(settings: AppSettings): Partial<AppSettings> {
  return Object.fromEntries(
    DEVICE_ONLY.map((key) => [key, settings[key]]),
  ) as Partial<AppSettings>;
}

export const useSettings = create<SettingsState>((set, get) => ({
  ...read(),
  sync: 'local',

  update: (patch) => {
    const next: AppSettings = {
      ...settingsOf(get()),
      ...patch,
    };

    set(next);
    store(next);

    // A setting of this browser's own has nothing to tell the firm, and somebody without
    // the right to change the firm's would be refused for it.
    const changes = Object.fromEntries(
      Object.entries(patch).filter(
        ([key]) => !DEVICE_ONLY.includes(key as keyof AppSettings),
      ),
    ) as Partial<AppSettings>;

    if ((reading || followsFirm(get().sync)) && Object.keys(changes).length > 0) {
      saveToFirm(changes);
    }
  },

  reset: () => {
    const { sync, taxEnabled, taxRegime, firmStateCode } = get();
    // What a firm starts with is not only this list: its books say what tax they charge
    // and in which currency, and putting the screens back changes neither.
    const fresh: AppSettings =
      sync === 'local' || sync === 'unread'
        ? DEFAULTS
        : {
            ...DEFAULTS,
            taxEnabled,
            taxRegime,
            firmStateCode,
            taxRates: ratesFor(taxRegime),
            defaultTaxRate: usualRate(taxRegime),
          };

    set(fresh);

    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // As above.
    }

    if (followsFirm(sync)) {
      saveToFirm(shared(fresh));
    }

    if (sync !== 'local' && sync !== 'unread') {
      void currencyOf(currentFirmId()).then((money) => get().update(money));
    }
  },

  hydrate: () => {
    reading = true;
    const answered = turn
      .then(() => readFirmCopy(set, get))
      // Whatever went wrong, the screens have this browser's copy and saving goes on.
      .then(
        () => true,
        (cause: unknown) => !unanswered(cause),
      );
    // Not answered, it is still to be read, and what is changed until then is the firm's.
    turn = answered.then((read) => {
      reading = !read;
      if (!read && get().sync === 'local') set({ sync: 'unread' });
    });
    return answered;
  },
}));

/** Whether changes made here are the firm's: it is kept in step, or will be again. */
function followsFirm(sync: SettingsSync): boolean {
  return sync === 'firm' || sync === 'unsent';
}

/** Puts the firm's copy in place of this browser's. See `SettingsState.hydrate`. */
async function readFirmCopy(
  set: (settings: Partial<SettingsState>) => void,
  get: () => SettingsState,
): Promise<void> {
  // Asked for alongside, so neither waits for the other.
  const booksTax = readFirmTax();
  const held = await readHeld();
  const local = settingsOf(get());
  const here = currentFirmId();

  if (held === null) {
    // Nobody has saved the firm's settings yet. If this browser was set up, its
    // setup becomes the firm's; if the user may not do that, it stays local. Set up
    // for another firm, it leaves behind what only that one has.
    const from = owner();
    const start = from !== null && from !== here ? forAnotherFirm(local) : local;
    const next = withBooksTax(
      start.currencyCode === '' && start.country === ''
        ? { ...start, ...(await currencyOf(here)) }
        : start,
      await booksTax,
    );

    set({ ...next, sync: 'firm' });
    store(next);
    setOwner(here);

    if (JSON.stringify(shared(next)) !== JSON.stringify(shared(DEFAULTS))) {
      saveToFirm(shared(next));
    }

    return;
  }

  // With what was changed here and never got there: the page was closed on it, or the
  // server was out of reach.
  const books = await booksTax;
  const left = leftBehind();
  const next = { ...asScreensUse(held, books, local), ...left };

  set({ ...next, sync: 'firm' });
  store(next);
  setOwner(here);

  if (Object.keys(left).length > 0) saveToFirm(left);
}

/** The rates that suit a regime, for the screen that resets them. */
export function ratesFor(regime: number): readonly number[] {
  return regime === TaxRegime.indiaGst ? GST_RATES : VAT_RATES;
}

/** The rate most goods are taxed at under a regime, which a line starts from. */
export function usualRate(regime: number): number {
  return regime === TaxRegime.indiaGst ? 18 : 5;
}

/** Whether tax is shown and charged: switched on in Settings, under a regime that has it. */
export function useTaxOn(): boolean {
  return useSettings(
    (state) => state.taxEnabled !== false && state.taxRegime !== TaxRegime.none,
  );
}

/** Whether godowns are in use; off, the default godown is used and never asked for. */
export function useGodownsOn(): boolean {
  return useSettings((state) => state.enableGodowns !== false);
}

/**
 * The godown a new document starts in: Settings › Inventory's, while the firm still has
 * it, else the branch's own, else the master's default. Blank where there are several and
 * nobody has said which.
 */
export function useStartingGodown(warehouses: readonly WarehouseSummary[]): string {
  const branchId = currentBranchId();
  const ofFirm = useSettings((state) => state.preferredWarehouseId);
  const ofBranch = useSettings((state) =>
    branchId === null ? '' : (state.preferredWarehouseByBranch[branchId] ?? ''),
  );
  const godownsOn = useGodownsOn();

  return startingGodown(warehouses, { branchId, ofBranch, ofFirm, godownsOn })?.id ?? '';
}

/** The column keys that say where stock is held. */
const PLACE_COLUMNS: ReadonlySet<string> = new Set(['warehouse', 'godown', 'branch']);

/**
 * A report's columns, less the ones naming a godown or its branch while godowns are
 * switched off: with one godown they would say the same thing on every row.
 */
export function useGodownColumns<T extends { readonly key: string }>(
  columns: readonly T[],
): readonly T[] {
  const godownsOn = useGodownsOn();

  return godownsOn ? columns : columns.filter((column) => !PLACE_COLUMNS.has(column.key));
}

/** Whether a transaction is final the moment it is saved, with no draft or confirm step. */
export function useDirectSave(): boolean {
  return useSettings((state) => state.directSave === true);
}

/**
 * How a new sale is paid, as the server numbers the modes: the firm's choice, or - where
 * it has made none - credit when its receipts default to credit, and cash otherwise.
 */
export function salesPaymentModeOf(
  settings: Pick<AppSettings, 'defaultSalesPaymentMode' | 'defaultPaymentMode'>,
): number {
  if ([1, 2, 3, 4].includes(settings.defaultSalesPaymentMode)) {
    return settings.defaultSalesPaymentMode;
  }

  return settings.defaultPaymentMode === 'Credit' ? 1 : 2;
}

/** How a new purchase is paid for: the firm's choice, or on account where it has made none. */
export function purchasePaymentModeOf(
  settings: Pick<AppSettings, 'defaultPurchasePaymentMode'>,
): number {
  return [1, 2, 3, 4].includes(settings.defaultPurchasePaymentMode)
    ? settings.defaultPurchasePaymentMode
    : 1;
}

/**
 * Whether a kind of document shows its additional ledgers, by the name of the setup it
 * draws on: `Sales` for sales and their returns, `SalesOrder`, `Purchase`, `PurchaseOrder`.
 */
export function useChargesShown(setup: string): boolean {
  return useSettings((state) => !(state.hiddenChargeSetups ?? []).includes(setup));
}

/** Whether a kind of document lets the bill add a ledger beyond its defaults. */
export function useChargesAddable(setup: string): boolean {
  return useSettings((state) => !(state.fixedChargeSetups ?? []).includes(setup));
}

/** Whether the additional ledgers are entered inside the bill card. */
export function useChargesInBill(): boolean {
  return useSettings((state) => state.chargesInBill ?? false);
}

/** Where the cursor starts on a master's form for a new record: Settings › General. */
export function useMasterCursor(form: MasterForm): MasterCursor {
  return useSettings((state) => state.masterCursor?.[form] ?? 'code');
}
