/**
 * How an amount is named in words: the currency's main unit and subunit, how many
 * decimal places the subunit takes, and whether the amount is counted in lakhs and crores.
 * Left out, the words are written as before: the fraction as hundredths, the currency
 * printed beside them by the caller.
 */
export interface WordsCurrency {
  /** The main unit: Rupees, Dirhams. */
  readonly unit?: string;
  /** The subunit: Paise, Fils. */
  readonly subunit?: string;
  /** Two where a hundred subunits make the unit, three where a thousand do. */
  readonly decimals?: number;
  /** Counted in lakhs and crores, as Indian invoices write it. */
  readonly indian?: boolean;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

/** Up to 999 in English words. */
function englishGroup(value: number): string {
  let n = value;
  let words = '';
  if (n >= 100) {
    words += ONES[Math.floor(n / 100)] + ' Hundred ';
    n %= 100;
  }
  if (n >= 20) {
    words += TENS[Math.floor(n / 10)] + ' ';
    n %= 10;
  }
  if (n > 0) {
    words += ONES[n] + ' ';
  }
  return words.trim();
}

/** A whole number in English words, in millions or in lakhs and crores. */
function englishWhole(whole: number, indian: boolean): string {
  const scales: readonly (readonly [number, string])[] = indian
    ? [
        [10_000_000, 'Crore'],
        [100_000, 'Lakh'],
        [1000, 'Thousand'],
      ]
    : [
        [1_000_000_000, 'Billion'],
        [1_000_000, 'Million'],
        [1000, 'Thousand'],
      ];

  let rest = whole;
  const parts: string[] = [];

  for (const [size, name] of scales) {
    const count = Math.floor(rest / size);
    if (count > 0) {
      // Crores above a hundred are counted in words themselves: "One Hundred Crore".
      parts.push(
        `${count >= 1000 ? englishWhole(count, indian) : englishGroup(count)} ${name}`,
      );
      rest %= size;
    }
  }

  if (rest > 0) parts.push(englishGroup(rest));

  return parts.join(' ').trim() || 'Zero';
}

/**
 * Converts an amount to English words for a printed document's grand total.
 *
 * With the currency's names: "Rupees One Lakh Twenty Thousand and Fifty Paise Only".
 * Without them: "One Thousand Two Hundred Fifty and 50/100 Only", the currency printed
 * beside it by the caller.
 */
export function amountInWords(amount: number, currency: WordsCurrency = {}): string {
  const named = Boolean(currency.unit);
  if (!Number.isFinite(amount) || amount <= 0) {
    return named ? `${currency.unit} Zero Only` : 'Zero Only';
  }

  const places = currency.decimals ?? 2;
  const scale = 10 ** places;
  let whole = Math.floor(amount);
  let fraction = Math.round((amount - whole) * scale);
  if (fraction >= scale) {
    whole += 1;
    fraction = 0;
  }

  const words = englishWhole(whole, currency.indian === true);

  if (!named) {
    return fraction > 0 ? `${words} and ${fraction}/${scale} Only` : `${words} Only`;
  }

  const subunit =
    fraction > 0 && places > 0
      ? currency.subunit
        ? ` and ${englishGroup(fraction)} ${currency.subunit}`
        : ` and ${fraction}/${scale}`
      : '';

  return `${currency.unit} ${words}${subunit} Only`;
}

const AR_ONES = [
  '',
  'واحد',
  'اثنان',
  'ثلاثة',
  'أربعة',
  'خمسة',
  'ستة',
  'سبعة',
  'ثمانية',
  'تسعة',
  'عشرة',
  'أحد عشر',
  'اثنا عشر',
  'ثلاثة عشر',
  'أربعة عشر',
  'خمسة عشر',
  'ستة عشر',
  'سبعة عشر',
  'ثمانية عشر',
  'تسعة عشر',
];
const AR_TENS = [
  '',
  '',
  'عشرون',
  'ثلاثون',
  'أربعون',
  'خمسون',
  'ستون',
  'سبعون',
  'ثمانون',
  'تسعون',
];
const AR_HUNDREDS = [
  '',
  'مائة',
  'مائتان',
  'ثلاثمائة',
  'أربعمائة',
  'خمسمائة',
  'ستمائة',
  'سبعمائة',
  'ثمانمائة',
  'تسعمائة',
];

/** Up to 999 in Arabic words, units before tens as the language reads them. */
function arabicGroup(n: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;

  if (hundreds > 0) parts.push(AR_HUNDREDS[hundreds]!);

  if (rest > 0 && rest < 20) {
    parts.push(AR_ONES[rest]!);
  } else if (rest >= 20) {
    const unit = rest % 10;
    parts.push(
      unit > 0
        ? `${AR_ONES[unit]!} و${AR_TENS[Math.floor(rest / 10)]!}`
        : AR_TENS[Math.floor(rest / 10)]!,
    );
  }

  return parts.join(' و');
}

/**
 * A scale word for a count of it: ألف, ألفان, three to ten آلاف, eleven and up ألف -
 * the forms an Arabic invoice prints, counting in the masculine.
 */
function arabicScale(
  count: number,
  one: string,
  two: string,
  few: string,
  many: string,
): string {
  if (count === 1) return one;
  if (count === 2) return two;

  const words = arabicGroup(count);
  const lastTwo = count % 100;

  return `${words} ${lastTwo >= 3 && lastTwo <= 10 ? few : many}`;
}

/**
 * The amount in Arabic words, for a document printed in Arabic and English.
 *
 * Whole units in words, followed by فقط ("only") as Gulf invoices write it. With the
 * currency's Arabic names the unit and the subunit are named ("ألف درهم و خمسون فلس فقط");
 * without them the fraction is written as hundredths and the currency printed beside it
 * by the caller, as in English.
 */
export function amountInWordsArabic(
  amount: number,
  currency: {
    readonly unit?: string;
    readonly subunit?: string;
    readonly decimals?: number;
  } = {},
): string {
  if (!Number.isFinite(amount) || amount <= 0) {
    return currency.unit ? `صفر ${currency.unit} فقط` : 'صفر فقط';
  }

  const places = currency.decimals ?? 2;
  const scale = 10 ** places;
  let whole = Math.floor(amount);
  let cents = Math.round((amount - whole) * scale);
  if (cents >= scale) {
    whole += 1;
    cents = 0;
  }

  const billions = Math.floor(whole / 1_000_000_000);
  const millions = Math.floor((whole % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((whole % 1_000_000) / 1000);
  const rest = whole % 1000;

  const parts: string[] = [];

  if (billions > 0) {
    parts.push(arabicScale(billions, 'مليار', 'ملياران', 'مليارات', 'مليار'));
  }
  if (millions > 0) {
    parts.push(arabicScale(millions, 'مليون', 'مليونان', 'ملايين', 'مليون'));
  }
  if (thousands > 0) {
    parts.push(arabicScale(thousands, 'ألف', 'ألفان', 'آلاف', 'ألف'));
  }
  if (rest > 0) {
    parts.push(arabicGroup(rest));
  }

  const words = parts.length > 0 ? parts.join(' و') : 'صفر';

  if (currency.unit) {
    const fraction =
      cents > 0
        ? currency.subunit
          ? ` و${arabicGroup(cents)} ${currency.subunit}`
          : ` و${String(cents)}/${scale}`
        : '';
    return `${words} ${currency.unit}${fraction} فقط`;
  }

  return cents > 0 ? `${words} و${String(cents)}/${scale} فقط` : `${words} فقط`;
}
