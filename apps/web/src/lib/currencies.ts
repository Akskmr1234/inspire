/**
 * The currency each country trades in: its code and symbol, and what its main unit and
 * its subunit are called, as printed bills write an amount in words - "Rupees ... and
 * ... Paise", "Dirhams ... and ... Fils".
 *
 * Choosing a country in Settings fills these in; each can then be corrected on its own.
 */
export interface CountryCurrency {
  /** ISO 3166 country code. */
  readonly country: string;
  readonly name: string;
  /** ISO 4217 currency code. */
  readonly code: string;
  readonly symbol: string;
  /** The main unit, as an amount in words names it: Rupees, Dirhams. */
  readonly unit: string;
  /** The subunit: Paise, Fils. */
  readonly subunit: string;
  readonly unitArabic?: string;
  readonly subunitArabic?: string;
  /** How many decimal places the subunit takes: two for a hundred, three for a thousand. */
  readonly decimals: number;
  /** Whether amounts are counted in lakhs and crores rather than millions. */
  readonly indian?: boolean;
}

/** The countries offered, those the firm's customers trade in most first. */
export const COUNTRY_CURRENCIES: readonly CountryCurrency[] = [
  {
    country: 'AE',
    name: 'United Arab Emirates',
    code: 'AED',
    symbol: 'د.إ',
    unit: 'Dirhams',
    subunit: 'Fils',
    unitArabic: 'درهم',
    subunitArabic: 'فلس',
    decimals: 2,
  },
  {
    country: 'SA',
    name: 'Saudi Arabia',
    code: 'SAR',
    symbol: 'ر.س',
    unit: 'Riyals',
    subunit: 'Halalas',
    unitArabic: 'ريال',
    subunitArabic: 'هللة',
    decimals: 2,
  },
  {
    country: 'QA',
    name: 'Qatar',
    code: 'QAR',
    symbol: 'ر.ق',
    unit: 'Riyals',
    subunit: 'Dirhams',
    unitArabic: 'ريال',
    subunitArabic: 'درهم',
    decimals: 2,
  },
  {
    country: 'KW',
    name: 'Kuwait',
    code: 'KWD',
    symbol: 'د.ك',
    unit: 'Dinars',
    subunit: 'Fils',
    unitArabic: 'دينار',
    subunitArabic: 'فلس',
    decimals: 3,
  },
  {
    country: 'BH',
    name: 'Bahrain',
    code: 'BHD',
    symbol: 'د.ب',
    unit: 'Dinars',
    subunit: 'Fils',
    unitArabic: 'دينار',
    subunitArabic: 'فلس',
    decimals: 3,
  },
  {
    country: 'OM',
    name: 'Oman',
    code: 'OMR',
    symbol: 'ر.ع.',
    unit: 'Rials',
    subunit: 'Baisa',
    unitArabic: 'ريال',
    subunitArabic: 'بيسة',
    decimals: 3,
  },
  {
    country: 'IN',
    name: 'India',
    code: 'INR',
    symbol: '₹',
    unit: 'Rupees',
    subunit: 'Paise',
    unitArabic: 'روبية',
    subunitArabic: 'بيسة',
    decimals: 2,
    indian: true,
  },
  {
    country: 'PK',
    name: 'Pakistan',
    code: 'PKR',
    symbol: 'Rs',
    unit: 'Rupees',
    subunit: 'Paisa',
    unitArabic: 'روبية',
    subunitArabic: 'بيسة',
    decimals: 2,
    indian: true,
  },
  {
    country: 'BD',
    name: 'Bangladesh',
    code: 'BDT',
    symbol: '৳',
    unit: 'Taka',
    subunit: 'Poisha',
    decimals: 2,
    indian: true,
  },
  {
    country: 'NP',
    name: 'Nepal',
    code: 'NPR',
    symbol: 'रू',
    unit: 'Rupees',
    subunit: 'Paisa',
    decimals: 2,
    indian: true,
  },
  {
    country: 'LK',
    name: 'Sri Lanka',
    code: 'LKR',
    symbol: 'Rs',
    unit: 'Rupees',
    subunit: 'Cents',
    decimals: 2,
  },
  {
    country: 'JO',
    name: 'Jordan',
    code: 'JOD',
    symbol: 'د.ا',
    unit: 'Dinars',
    subunit: 'Fils',
    unitArabic: 'دينار',
    subunitArabic: 'فلس',
    decimals: 3,
  },
  {
    country: 'IQ',
    name: 'Iraq',
    code: 'IQD',
    symbol: 'ع.د',
    unit: 'Dinars',
    subunit: 'Fils',
    unitArabic: 'دينار',
    subunitArabic: 'فلس',
    decimals: 3,
  },
  {
    country: 'EG',
    name: 'Egypt',
    code: 'EGP',
    symbol: 'ج.م',
    unit: 'Pounds',
    subunit: 'Piastres',
    unitArabic: 'جنيه',
    subunitArabic: 'قرش',
    decimals: 2,
  },
  {
    country: 'TR',
    name: 'Türkiye',
    code: 'TRY',
    symbol: '₺',
    unit: 'Lira',
    subunit: 'Kurus',
    decimals: 2,
  },
  {
    country: 'GB',
    name: 'United Kingdom',
    code: 'GBP',
    symbol: '£',
    unit: 'Pounds',
    subunit: 'Pence',
    unitArabic: 'جنيه',
    subunitArabic: 'بنس',
    decimals: 2,
  },
  {
    country: 'US',
    name: 'United States',
    code: 'USD',
    symbol: '$',
    unit: 'Dollars',
    subunit: 'Cents',
    unitArabic: 'دولار',
    subunitArabic: 'سنت',
    decimals: 2,
  },
  {
    country: 'EU',
    name: 'Euro area',
    code: 'EUR',
    symbol: '€',
    unit: 'Euros',
    subunit: 'Cents',
    unitArabic: 'يورو',
    subunitArabic: 'سنت',
    decimals: 2,
  },
  {
    country: 'SG',
    name: 'Singapore',
    code: 'SGD',
    symbol: 'S$',
    unit: 'Dollars',
    subunit: 'Cents',
    decimals: 2,
  },
  {
    country: 'MY',
    name: 'Malaysia',
    code: 'MYR',
    symbol: 'RM',
    unit: 'Ringgit',
    subunit: 'Sen',
    decimals: 2,
  },
  {
    country: 'PH',
    name: 'Philippines',
    code: 'PHP',
    symbol: '₱',
    unit: 'Pesos',
    subunit: 'Centavos',
    decimals: 2,
  },
  {
    country: 'CN',
    name: 'China',
    code: 'CNY',
    symbol: '¥',
    unit: 'Yuan',
    subunit: 'Fen',
    decimals: 2,
  },
  {
    country: 'ZA',
    name: 'South Africa',
    code: 'ZAR',
    symbol: 'R',
    unit: 'Rand',
    subunit: 'Cents',
    decimals: 2,
  },
  {
    country: 'KE',
    name: 'Kenya',
    code: 'KES',
    symbol: 'KSh',
    unit: 'Shillings',
    subunit: 'Cents',
    decimals: 2,
  },
  {
    country: 'NG',
    name: 'Nigeria',
    code: 'NGN',
    symbol: '₦',
    unit: 'Naira',
    subunit: 'Kobo',
    decimals: 2,
  },
];

/** The country's currency, or undefined for one not in the list. */
export function currencyOfCountry(country: string): CountryCurrency | undefined {
  return COUNTRY_CURRENCIES.find((entry) => entry.country === country);
}

/** The places of each currency whose smallest unit is not a hundredth: the server's list. */
const PLACES: Readonly<Record<string, number>> = {
  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  TND: 3,
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  ISK: 0,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  PYG: 0,
  RWF: 0,
  UGX: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
  CLF: 4,
  UYW: 4,
};

/** How many decimal places a currency's amounts are kept to. */
export function currencyPlaces(code: string | null | undefined): number {
  return PLACES[(code ?? '').trim().toUpperCase()] ?? 2;
}

/** The money in use under ISO 4217, as the server knows it. */
const IN_USE = (
  'AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN ' +
  'BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD ' +
  'FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY ' +
  'KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP ' +
  'MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR ' +
  'RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT ' +
  'TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VED VES VND VUV WST XAF XCD XCG XOF XPF YER ' +
  'ZAR ZMW ZWG'
).split(' ');

/**
 * The currencies a firm can keep its books in, named in the language given: those of the
 * countries offered in Settings first, then the rest by code. One already in use that is
 * not among them is offered too, so that a list never shows a firm without its own.
 */
export function currencyOptions(
  language: string,
  current?: string,
): readonly { readonly value: string; readonly label: string }[] {
  const names = new Intl.DisplayNames([language], { type: 'currency' });
  const codes = new Set([
    ...COUNTRY_CURRENCIES.map((entry) => entry.code),
    ...IN_USE,
    ...(current ? [current] : []),
  ]);

  return [...codes].map((code) => {
    const name = /^[A-Z]{3}$/.test(code) ? names.of(code) : undefined;
    return { value: code, label: name && name !== code ? `${code} — ${name}` : code };
  });
}
