import type { TFunction } from 'i18next';
import { STOCK_WORDING } from '@/lib/auditLog';
import { localMoment } from '@/lib/dates';
import { quantityText } from '@/lib/quantity';
import { GCC_VAT_STATES, INDIA_GST_STATES } from '@/lib/states';

/* A recorded field and its value, in the words of the screens they came from. */

/** What was recorded, by field. */
export type AuditValues = Readonly<Record<string, unknown>>;

/** What an entry is read with. */
export interface AuditWords {
  readonly t: TFunction;
  readonly language: string;
  /** The places money is shown with. */
  readonly places: number;
  /** What the identifiers in the entry stand for. */
  readonly names: Readonly<Record<string, string>>;
  /** What a menu entry is called, where the reader's own menu has it. */
  readonly menuName: (code: string) => string | undefined;
}

/** An identifier, and nothing else. */
export const IDENTIFIER = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MOMENT = /^\d{4}-\d\d-\d\dT\d\d:\d\d/;

/** Says nothing to anybody but the database. */
export const TECHNICAL: ReadonlySet<string> = new Set(['Id', 'FirmId', 'BillId']);

const MONEY: ReadonlySet<string> = new Set([
  'amount',
  'amountPaid',
  'amountReceived',
  'baseAmount',
  'cost',
  'creditLimit',
  'discount',
  'estimatedCharge',
  'maximumRetailPrice',
  'openingBalance',
  'otherRate',
  'rate',
  'retailRate',
  'sellingRate',
  'taxAmount',
  'taxValue',
  'taxableAmount',
  'taxableValue',
  'wholesaleRate',
]);

const QUANTITIES: ReadonlySet<string> = new Set(['maximum', 'minimum', 'reorder']);

/** The fields that hold one of a set of choices, rather than something somebody typed. */
const CHOICES: ReadonlySet<string> = new Set([
  'account',
  'component',
  'condition',
  'costingMethod',
  'direction',
  'document',
  'itemType',
  'kind',
  'mfaMethod',
  'mode',
  'movement',
  'nature',
  'openingBalanceSide',
  'paymentMode',
  'schedule',
  'scope',
  'side',
  'status',
  'taxRegime',
  'type',
]);

/** Whether two recorded values are the same, lists and all. */
export function sameValue(one: unknown, other: unknown): boolean {
  return JSON.stringify(one) === JSON.stringify(other);
}

/** Whether nothing was recorded, or nothing entered. */
export function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

/** Whether a value is what a field holds before anybody chooses. */
export function isDefault(value: unknown): boolean {
  return isBlank(value) || value === false || value === 0;
}

/** The fields of either side, in the order they were recorded. */
export function union(one: AuditValues, other: AuditValues): readonly string[] {
  return [...new Set([...Object.keys(one), ...Object.keys(other)])];
}

/**
 * What a recorded field is about: `SalesmanLedgerId` the salesman, `Rates.Cost` the cost,
 * `PostedAtUtc` when it was posted.
 */
export function fieldKey(name: string): string {
  const parts = name.split('.');
  const last = parts.at(-1) ?? name;
  // "Amount.Amount" and "BaseAmount.Amount" are the figure and its other currency.
  const own = parts.length > 1 && last === 'Amount' ? (parts.at(-2) ?? last) : last;
  const bare = own
    .replace(/^AmountValue$/, 'Amount')
    .replace(/^(.+)LedgerId$/, '$1')
    .replace(/^(.+)Id$/, '$1')
    .replace(/^(.+)Utc$/, '$1');

  return bare.charAt(0).toLowerCase() + bare.slice(1);
}

/** What a field is called, by its key. */
export function fieldName(key: string, t: TFunction): string {
  return t(`auditLog.names.${key}`, { defaultValue: spaced(key) });
}

/** "roundingRule" as "Rounding rule", for a field nobody has worded yet. */
export function spaced(name: string): string {
  const words = name
    .replace(/[-_.]/g, ' ')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .trim();

  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Both sides of a field. An identifier nobody can name is given as it is only where the
 * field went from one record to another, so that the change is not lost.
 */
export function sides(
  key: string,
  before: unknown,
  after: unknown,
  words: AuditWords,
): { readonly before: string; readonly after: string } {
  return bothSides(before, after, (value) => valueText(key, value, words));
}

/** Both sides of anything, given how one is said and null where it cannot be. */
export function bothSides(
  before: unknown,
  after: unknown,
  say: (value: unknown) => string | null,
): { readonly before: string; readonly after: string } {
  const was = say(before);
  const now = say(after);

  return {
    before: was ?? (now === '' ? '' : String(before)),
    after: now ?? (was === '' ? '' : String(after)),
  };
}

/** A value as the screens write it, or null for an identifier with no name to it. */
export function valueText(key: string, value: unknown, words: AuditWords): string | null {
  const { t } = words;

  if (isBlank(value)) return '';
  if (typeof value === 'boolean') return t(value ? 'common.yes' : 'common.no');
  if (typeof value === 'number') return numberText(key, value, words.places);

  if (Array.isArray(value)) {
    return value
      .map((item: unknown) => valueText(key, item, words))
      .filter(Boolean)
      .join(', ');
  }

  if (typeof value === 'object') {
    return Object.entries(value as AuditValues)
      .filter(([name, item]) => !TECHNICAL.has(name) && !isBlank(item))
      .map(([name, item]) => {
        const text = valueText(fieldKey(name), item, words);
        return text ? `${fieldName(fieldKey(name), t)}: ${text}` : '';
      })
      .filter(Boolean)
      .join(' · ');
  }

  const text = String(value);

  if (IDENTIFIER.test(text)) return words.names[text.toLowerCase()] ?? null;
  if (MOMENT.test(text)) return localMoment(text);
  if (text.startsWith('data:image')) return t('auditLog.picture');
  if (key === 'countryCode') return countryName(text, words.language);
  if (key === 'stateCode') return stateName(text);
  if (key === 'menuCode') return words.menuName(text) ?? menuPath(text);

  return CHOICES.has(key) ? choiceText(key, text, t) : text;
}

/** Every decimal that was kept: a rate of 1.255 is not 1.26 to whoever is checking it. */
function numberText(key: string, value: number, places: number): string {
  if (MONEY.has(key)) {
    return value.toLocaleString(undefined, {
      minimumFractionDigits: places,
      maximumFractionDigits: Math.max(places, 6),
    });
  }

  return QUANTITIES.has(key) || /quantity$/i.test(key)
    ? quantityText(value)
    : value.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

/** One of a field's choices, in the words its own screen has for it. */
export function choiceText(key: string, value: string, t: TFunction): string {
  // "Profit and Loss" as the chart of accounts writes it, `ProfitAndLoss` here.
  const name = value.replace(/(?:^|\s+)(\w)/g, (_, letter: string) =>
    letter.toUpperCase(),
  );
  const lower = name.charAt(0).toLowerCase() + name.slice(1);

  const at =
    key === 'paymentMode'
      ? `paymentModes.${lower}`
      : key === 'movement' && name !== 'Unclassified'
        ? `products.movement${name}`
        : key === 'condition'
          ? `rma.conditions.${lower}`
          : key === 'type' && STOCK_WORDING[name] !== undefined
            ? STOCK_WORDING[name]
            : `auditLog.words.${name}`;

  return t(at, { defaultValue: value });
}

/** A country by its name, from the two letters it is kept by. */
export function countryName(code: string, language: string): string {
  try {
    return new Intl.DisplayNames([language], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** A state with its code, from the code its tax is worked out by. */
export function stateName(code: string): string {
  const state = [...INDIA_GST_STATES, ...GCC_VAT_STATES].find(
    (item) => item.code === code,
  );

  return state ? `${code} — ${state.name}` : code;
}

function menuPath(code: string): string {
  return code.split('.').map(spaced).join(' › ');
}
