import type { TFunction } from 'i18next';
import { parseAuditValues, type AuditLogEntry } from '@/lib/auditLog';
import { namesOfChangedSettings, readSettings } from '@/lib/auditSettings';
import {
  choiceText,
  fieldKey,
  fieldName,
  isBlank,
  isDefault,
  sameValue,
  sides,
  spaced,
  TECHNICAL,
  union,
  valueText,
  type AuditValues,
  type AuditWords,
} from '@/lib/auditValues';

/*
  What an entry of the audit trail says, in the words of the screens it came from.

  The trail keeps what the database does: `CustomerLedgerId` and an identifier, `NonTax`,
  `2026-12-23T09:52:47+00:00`. That is the evidence, and it can still be looked at whole,
  but whoever opens an entry wants to read that the customer was Fatima Stores and is now
  Al Noor. Nothing is guessed: a field there is no wording for is shown under its own name,
  and an identifier nobody can name is left to the full record.
*/

/** One field, as it stood before and after. */
export interface AuditField {
  readonly key: string;
  readonly label: string;
  readonly before: string;
  readonly after: string;
}

/** One line of a record: a product on a bill, a right of a role. */
export interface AuditLine {
  readonly key: string;
  readonly change: 'added' | 'removed' | 'changed';
  /** One for each column. */
  readonly cells: readonly { readonly before: string; readonly after: string }[];
}

/** The lines of a record that came, went or changed. */
export interface AuditTable {
  readonly key: string;
  readonly title: string;
  readonly columns: readonly {
    readonly key: string;
    readonly label: string;
    readonly numeric: boolean;
  }[];
  readonly lines: readonly AuditLine[];
}

/** An entry, worded. */
export interface AuditReading {
  /** Whether there is only one side to show: what was entered, or what was removed. */
  readonly single: boolean;
  readonly fields: readonly AuditField[];
  readonly tables: readonly AuditTable[];
  /** Settings the trail kept only the beginning of, as it used to. */
  readonly cutShort: boolean;
}

/** Read first, in this order; the rest follow by name. */
const FIRST: readonly string[] = [
  'status',
  'number',
  'date',
  'code',
  'name',
  'nameArabic',
  'description',
  'descriptionArabic',
  'userName',
  'displayName',
  'firstName',
  'lastName',
  'type',
  'kind',
  'direction',
  'customer',
  'supplier',
  'party',
  'customerName',
  'mobile',
  'itemName',
  'mode',
  'paymentMode',
  'onlinePaymentType',
  'amount',
  'amountReceived',
  'amountPaid',
  'warehouse',
  'fromWarehouse',
  'toWarehouse',
  'destinationWarehouse',
  'category',
  'brand',
  'stockUnit',
  'cost',
  'retailRate',
  'wholesaleRate',
  'maximumRetailPrice',
  'accountGroup',
  'openingBalance',
  'openingBalanceSide',
  'narration',
  'cancellationReason',
];

const LINE_FIRST: readonly string[] = [
  'lineNumber',
  'at',
  'userName',
  'status',
  'account',
  'component',
  'direction',
  'product',
  'ledger',
  'barcode',
  'batch',
  'batchNumber',
  'expiresOn',
  'serialNumber',
  'side',
  'quantity',
  'unit',
  'freeQuantity',
  'stockQuantity',
  'approvedQuantity',
  'dispatchedQuantity',
  'invoicedQuantity',
  'rate',
  'sellingRate',
  'discount',
  'taxableValue',
  'taxableAmount',
  'taxValue',
  'taxAmount',
  'amount',
  'isAddition',
  'firm',
  'branch',
];

/** The lists a record can hold, besides its lines and charges. */
const LISTS: Readonly<Record<string, string>> = {
  ProductBarcode: 'auditLog.lists.barcodes',
  RolePermission: 'auditLog.lists.permissions',
  RoleMenu: 'auditLog.lists.menus',
  UserRole: 'auditLog.lists.roles',
  UserFirmAccess: 'auditLog.lists.access',
  RmaEvent: 'auditLog.lists.history',
  RmaPhoto: 'auditLog.lists.photos',
  InventoryAccountAssignment: 'auditLog.lists.accounts',
  TaxAccountAssignment: 'auditLog.lists.accounts',
  MfaFactor: 'auditLog.lists.factors',
};

/** What tells one line from another where they have no identifier, or were replaced. */
const TELLING: readonly string[] = ['ProductId', 'Barcode', 'Account', 'LedgerId'];

/** Reads an entry as a person would tell it. */
export function readAuditEntry(entry: AuditLogEntry, words: AuditWords): AuditReading {
  const before = parseAuditValues(entry.oldValues);
  const after = parseAuditValues(entry.newValues);

  if (isSettings(entry)) {
    const settings = readSettings(before, after, words);
    return {
      single: entry.action === 'Create',
      fields: settings ?? [],
      tables: [],
      cutShort: settings === null,
    };
  }
  if (isReset(entry)) return readReset(before, words);

  const single = entry.action === 'Create' || Object.keys(after).length === 0;
  const fields: AuditField[] = [];
  const tables: AuditTable[] = [];

  for (const name of union(before, after)) {
    if (isList(before[name]) || isList(after[name])) {
      const table = readList(
        name,
        linesOf(before[name]),
        linesOf(after[name]),
        entry.recordId,
        words,
      );
      if (table !== null) tables.push(table);
      continue;
    }

    if (!worthShowing(name, before, after)) continue;

    const key = fieldKey(name);
    const field = {
      key: name,
      label: fieldName(key, words.t),
      ...sides(key, before[name], after[name], words),
    };

    // What a record was given without anybody choosing it - no discount, not discontinued -
    // would bury what they did choose. Whether it is in use is always worth saying.
    if (single && isDefault(before[name] ?? after[name]) && name !== 'IsActive') continue;
    if (field.before === field.after) continue;
    fields.push(field);
  }

  return { single, fields: inOrder(fields, FIRST), tables, cutShort: false };
}

/** The names of what an entry changed, for the list: nothing where it made or removed. */
export function auditSummary(entry: AuditLogEntry, t: TFunction): readonly string[] {
  const before = parseAuditValues(entry.oldValues);
  const after = parseAuditValues(entry.newValues);

  if (isReset(entry)) return [choiceText('scope', String(before['Scope'] ?? ''), t)];
  if (entry.action !== 'Update') return [];

  if (isSettings(entry)) return namesOfChangedSettings(before, after, t);

  const names = union(before, after).filter((name) =>
    isList(before[name]) || isList(after[name])
      ? linesDiffer(linesOf(before[name]), linesOf(after[name]), entry.recordId)
      : worthShowing(name, before, after),
  );
  const named = names.map((name) => {
    const list = isList(before[name]) || isList(after[name]);
    const key = list ? name : fieldKey(name);
    const label = list ? listName(name, t) : fieldName(key, t);
    const status = key === 'status' && typeof after[name] === 'string';

    return {
      key: name,
      label: status ? `${label}: ${choiceText(key, after[name] as string, t)}` : label,
    };
  });

  return [...new Set(inOrder(named, FIRST).map((item) => item.label))];
}

/** What the record is called: settings by the name of their screen. */
export function auditRecordName(entry: AuditLogEntry, t: TFunction): string {
  const label = entry.recordLabel ?? '';

  return isSettings(entry)
    ? t(`auditLog.blocks.${label}`, { defaultValue: label })
    : label;
}

/** Whether an entry mentions anything by an identifier that somebody could put a name to. */
export function mentionsIdentifiers(entry: AuditLogEntry): boolean {
  const mentioned = `${entry.oldValues ?? ''} ${entry.newValues ?? ''}`.match(
    /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi,
  );

  return (mentioned ?? []).some(
    (id) => id.toLowerCase() !== entry.recordId.toLowerCase(),
  );
}

function isSettings(entry: AuditLogEntry): boolean {
  return entry.entityType === 'FirmSetting';
}

function isReset(entry: AuditLogEntry): boolean {
  return entry.entityType === 'DataReset';
}

function isList(value: unknown): boolean {
  return Array.isArray(value) && value.some((item) => typeof item === 'object');
}

function linesOf(value: unknown): readonly AuditValues[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is AuditValues => typeof item === 'object' && item !== null,
      )
    : [];
}

function worthShowing(name: string, before: AuditValues, after: AuditValues): boolean {
  if (TECHNICAL.has(name) || name.endsWith('.Currency')) return false;
  if (isBlank(before[name]) && isBlank(after[name])) return false;

  // A voucher in the firm's own currency need not say so twice, nor at what rate.
  const values = { ...before, ...after };
  if (name === 'BaseCurrency') return values['Currency'] !== values['BaseCurrency'];
  if (name === 'ExchangeRate') return values['Currency'] !== values['BaseCurrency'];

  return true;
}

function inOrder<TItem extends { readonly key: string; readonly label: string }>(
  items: readonly TItem[],
  first: readonly string[],
): readonly TItem[] {
  const place = (item: TItem): number => {
    const at = first.indexOf(fieldKey(item.key));
    return at < 0 ? first.length : at;
  };

  return [...items].sort(
    (one, other) => place(one) - place(other) || one.label.localeCompare(other.label),
  );
}

function listName(name: string, t: TFunction): string {
  if (LISTS[name] !== undefined) return t(LISTS[name]);
  if (name.endsWith('Line')) return t('auditLog.lists.lines');
  if (name.endsWith('Charge')) return t('auditLog.lists.charges');

  return spaced(name);
}

interface Pair {
  readonly was: AuditValues | undefined;
  readonly now: AuditValues | undefined;
}

/** Lines up what a record's lines were with what they are now. */
function readList(
  name: string,
  before: readonly AuditValues[],
  after: readonly AuditValues[],
  recordId: string,
  words: AuditWords,
): AuditTable | null {
  if (name === 'RolePermission') return readPermissions(before, after, words);

  const pairs = pairUp(before, after, recordId);
  const names = [
    ...new Set(pairs.flatMap(({ was, now }) => union(was ?? {}, now ?? {}))),
  ];
  const columns = inOrder(
    names
      .filter((field) => says(field, pairs, recordId, words))
      .map((field) => ({
        key: field,
        label: fieldName(fieldKey(field), words.t),
        numeric:
          field !== 'LineNumber' &&
          pairs.some(({ was, now }) => typeof (now ?? was)?.[field] === 'number'),
      })),
    LINE_FIRST,
  );

  const lines = pairs.flatMap(({ was, now }, index): readonly AuditLine[] => {
    const cells = columns.map(({ key }) =>
      sides(fieldKey(key), was?.[key], now?.[key], words),
    );
    const changed = was !== undefined && now !== undefined;

    // Removing the first line moves up all the others, which are not changed by it.
    const stands = cells.every(
      (cell, at) => cell.before === cell.after || columns[at]?.key === 'LineNumber',
    );
    if (changed && stands) return [];

    return [
      {
        key: String(index),
        change: changed ? 'changed' : was === undefined ? 'added' : 'removed',
        cells,
      },
    ];
  });

  return columns.length === 0 || lines.length === 0
    ? null
    : { key: name, title: listName(name, words.t), columns, lines };
}

/** What a line says, whatever its identifier, its place and the record it is of. */
function contentOf(line: AuditValues, recordId: string): string {
  return JSON.stringify(
    Object.entries(line)
      .filter(
        ([name, value]) => !['Id', 'LineNumber'].includes(name) && value !== recordId,
      )
      .sort(([one], [other]) => one.localeCompare(other)),
  );
}

/** Whether lines say anything else than they did, and were not only written again. */
function linesDiffer(
  before: readonly AuditValues[],
  after: readonly AuditValues[],
  recordId: string,
): boolean {
  const contents = (lines: readonly AuditValues[]): readonly string[] =>
    lines.map((line) => contentOf(line, recordId)).sort();

  return !sameValue(contents(before), contents(after));
}

/**
 * Matches the lines there were with the lines there are.
 *
 * Correcting a bill replaces its lines, so the identifiers are new ones each time: a line
 * is known again by saying the same, or else by its product or account.
 */
function pairUp(
  before: readonly AuditValues[],
  after: readonly AuditValues[],
  recordId: string,
): readonly Pair[] {
  const matched = new Map<AuditValues, AuditValues>();
  const left = new Set(after);
  const passes: readonly ((line: AuditValues) => unknown)[] = [
    (line) => line['Id'],
    (line) => contentOf(line, recordId),
    ...TELLING.map((name) => (line: AuditValues) => line[name]),
  ];

  for (const told of passes) {
    const waiting = new Map<unknown, AuditValues[]>();
    for (const line of left) {
      const by = told(line);
      if (!isBlank(by)) waiting.set(by, [...(waiting.get(by) ?? []), line]);
    }

    for (const was of before) {
      const now = matched.has(was) ? undefined : waiting.get(told(was))?.shift();
      if (now === undefined) continue;
      matched.set(was, now);
      left.delete(now);
    }
  }

  return [
    ...before.map((was) => ({ was, now: matched.get(was) })),
    ...[...left].map((now) => ({ was: undefined, now })),
  ];
}

/** Whether a column has anything to say on any of the lines. */
function says(
  field: string,
  pairs: readonly Pair[],
  recordId: string,
  words: AuditWords,
): boolean {
  if (field === 'Id' || field.endsWith('Currency')) return false;

  const rows = pairs
    .flatMap(({ was, now }) => [was, now])
    .filter((row) => row !== undefined);
  const all = (test: (row: AuditValues) => boolean): boolean => rows.every(test);

  // The record the line is of, the user again beside their name, and a figure that is only
  // the one before it: the stock unit's quantity, the firm's currency.
  if (all((row) => isBlank(row[field]) || row[field] === recordId)) return false;
  if (field === 'UserId' && all((row) => !isBlank(row['UserName']))) return false;
  if (field === 'StockQuantity' && all((row) => row[field] === row['Quantity']))
    return false;
  if (
    field === 'BaseAmount.Amount' &&
    all((row) => row[field] === row['Amount.Amount'])
  ) {
    return false;
  }

  return rows.some(
    (row) =>
      !isDefault(row[field]) && valueText(fieldKey(field), row[field], words) !== null,
  );
}

/** A role's rights as its editor lays them out: what they are over, and what they allow. */
function readPermissions(
  before: readonly AuditValues[],
  after: readonly AuditValues[],
  words: AuditWords,
): AuditTable | null {
  const { t, names } = words;
  const held = (lines: readonly AuditValues[]): readonly string[] =>
    lines.map((line) => String(line['PermissionId'] ?? '').toLowerCase());
  const was = held(before);
  const now = held(after);

  const lines = (change: 'added' | 'removed', ids: readonly string[]): AuditLine[] => {
    const allowed = new Map<string, string[]>();

    for (const id of ids) {
      const [module, resource, verb] = (names[id] ?? '').split(':');
      if (!module || !resource || !verb) continue;

      const over = t(`roles.rights.${module}.${resource}`, {
        defaultValue: spaced(resource),
      });
      const verbs = allowed.get(over) ?? [];
      verbs.push(t(`roles.verbs.${verb}`, { defaultValue: spaced(verb) }));
      allowed.set(over, verbs);
    }

    return [...allowed.entries()]
      .sort(([one], [other]) => one.localeCompare(other))
      .map(([over, verbs]) => {
        const texts = [
          over,
          verbs.sort((one, other) => one.localeCompare(other)).join(', '),
        ];

        return {
          key: `${change} ${over}`,
          change,
          cells: texts.map((text) =>
            change === 'added'
              ? { before: '', after: text }
              : { before: text, after: '' },
          ),
        };
      });
  };

  const all = [
    ...lines(
      'removed',
      was.filter((id) => !now.includes(id)),
    ),
    ...lines(
      'added',
      now.filter((id) => !was.includes(id)),
    ),
  ];

  return all.length === 0
    ? null
    : {
        key: 'RolePermission',
        title: listName('RolePermission', t),
        columns: [
          { key: 'over', label: fieldName('permission', t), numeric: false },
          { key: 'allowed', label: fieldName('allowed', t), numeric: false },
        ],
        lines: all,
      };
}

/** What clearing a firm's data took away, counted as the screen counts it. */
function readReset(before: AuditValues, words: AuditWords): AuditReading {
  const fields = Object.entries(before)
    .filter(([, value]) => !isDefault(value))
    .map(([name, value]) =>
      name === 'Scope'
        ? {
            key: name,
            label: fieldName('scope', words.t),
            before: choiceText('scope', String(value), words.t),
            after: '',
          }
        : {
            key: name,
            label: words.t(`dataReset.kinds.${name}`, { defaultValue: spaced(name) }),
            before: Number(value).toLocaleString(),
            after: '',
          },
    );

  return {
    single: true,
    fields: inOrder(fields, ['scope']),
    tables: [],
    cutShort: false,
  };
}
