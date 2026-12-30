import { afterEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import {
  auditRecordName,
  auditSummary,
  mentionsIdentifiers,
  readAuditEntry,
  type AuditReading,
} from '@/lib/auditDetail';
import type { AuditLogEntry } from '@/lib/auditLog';
import { SETTING_CHOICES, SETTING_WORDING } from '@/lib/auditSettings';
import { localMoment } from '@/lib/dates';
import { DEFAULT_POLICIES } from '@/lib/policies';
import { BUILT_IN_TEMPLATES } from '@/lib/printing';
import { useSettings } from '@/stores/settings';

/*
  An entry of the audit trail, worded. The trail holds what the database wrote - a column
  and an identifier - and whoever opened one was left to work out that `CustomerLedgerId`
  going from one GUID to another meant the bill had been moved to somebody else.
*/

const RECORD = '01a2a134-0000-7000-8000-000000000001';
const FATIMA = '01a2a134-0000-7000-8000-00000000c100';
const NOOR = '01a2a134-0000-7000-8000-00000000c101';
const PEN = '01a2a134-0000-7000-8000-00000000d001';
const PAD = '01a2a134-0000-7000-8000-00000000d002';
const LOST = '01a2a134-0000-7000-8000-00000000ffff';

const NAMES = {
  [FATIMA]: 'C100 — Fatima Stores',
  [NOOR]: 'C101 — Al Noor',
  [PEN]: 'PEN-BL — Blue pen',
  [PAD]: 'NB-A5 — Notebook',
};

const entry = (over: {
  readonly entityType?: string;
  readonly recordLabel?: string | null;
  readonly action?: string;
  readonly was?: unknown;
  readonly now?: unknown;
}): AuditLogEntry => ({
  id: 'e1',
  occurredAtUtc: '2026-12-23T09:52:47Z',
  userId: 'u1',
  userName: 'admin',
  module: 'Sales',
  entityType: over.entityType ?? 'SalesInvoice',
  recordId: RECORD,
  recordLabel: over.recordLabel === undefined ? 'SL/2026/0046' : over.recordLabel,
  action: over.action ?? 'Update',
  oldValues: over.was === undefined ? null : JSON.stringify(over.was),
  newValues: over.now === undefined ? null : JSON.stringify(over.now),
  batchId: 'b1',
});

const read = (item: AuditLogEntry, names: Record<string, string> = NAMES): AuditReading =>
  readAuditEntry(item, {
    t: i18n.t,
    language: i18n.language,
    places: 2,
    names,
    menuName: (code) => (code === 'sales.invoices' ? 'Sales invoices' : undefined),
  });

/** Each field as "name: before → after", which is how the assertions read best. */
const said = (reading: AuditReading): readonly string[] =>
  reading.fields.map((field) => `${field.label}: ${field.before} → ${field.after}`);

const lines = (reading: AuditReading, table = 0): readonly string[] =>
  (reading.tables[table]?.lines ?? []).map(
    (line) =>
      `${line.change}: ${line.cells
        .map((cell) =>
          cell.before === cell.after ? cell.after : `${cell.before} → ${cell.after}`,
        )
        .join(' | ')}`,
  );

describe('an entry of the audit log, worded', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('names who a changed bill was for, and says the rest as the screens do', () => {
    const changed = entry({
      was: {
        CustomerLedgerId: FATIMA,
        PaymentMode: 'Credit',
        Status: 'Draft',
        PostedAtUtc: null,
        Mode: 'NonTax',
        AmountReceived: 0,
      },
      now: {
        CustomerLedgerId: NOOR,
        PaymentMode: 'Card',
        Status: 'Posted',
        PostedAtUtc: '2026-12-23T09:52:47.123456+00:00',
        Mode: 'Tax',
        AmountReceived: 1250.5,
      },
    });

    expect(said(read(changed))).toEqual([
      'Status: Draft → Posted',
      'Customer: C100 — Fatima Stores → C101 — Al Noor',
      'Tax mode: Non-tax → Tax',
      'Payment mode: Credit → Card',
      'Amount received: 0.00 → 1,250.50',
      `Posted at:  → ${localMoment('2026-12-23T09:52:47.123456+00:00')}`,
    ]);
    expect(auditSummary(changed, i18n.t).slice(0, 2)).toEqual([
      'Status: Posted',
      'Customer',
    ]);
  });

  it('keeps every decimal of a rate', () => {
    const changed = entry({
      entityType: 'Product',
      was: { 'Rates.Cost': 1.25, 'Levels.Reorder': 5 },
      now: { 'Rates.Cost': 1.255, 'Levels.Reorder': 12.5 },
    });

    expect(said(read(changed))).toEqual([
      'Cost: 1.25 → 1.255',
      'Reorder level: 5 → 12.5',
    ]);
  });

  it('shows a new record without what nobody chose', () => {
    const made = entry({
      action: 'Create',
      now: {
        Id: 'x',
        FirmId: 'f',
        Number: 'SL/2026/0046',
        CustomerLedgerId: FATIMA,
        IsActive: false,
        IsReturn: false,
        Narration: null,
        AmountReceived: 0,
        Currency: 'QAR',
        'Total.Currency': 'QAR',
      },
    });
    const reading = read(made);

    expect(reading.single).toBe(true);
    // Whether it is in use is said either way; the rest of the noes and nothings are not.
    expect(said(reading)).toEqual([
      'Number:  → SL/2026/0046',
      'Customer:  → C100 — Fatima Stores',
      'Active:  → No',
      'Currency:  → QAR',
    ]);
    expect(auditSummary(made, i18n.t)).toEqual([]);
  });

  it('leaves out an identifier nobody can name, unless it is the change', () => {
    const made = entry({ action: 'Create', now: { Number: 'A', WarehouseId: LOST } });
    expect(said(read(made))).toEqual(['Number:  → A']);

    const moved = entry({ was: { WarehouseId: LOST }, now: { WarehouseId: PEN } });
    expect(said(read(moved))).toEqual([`Warehouse: ${LOST} → PEN-BL — Blue pen`]);
  });

  it('shows a field there is no wording for under its own name', () => {
    const changed = entry({ was: { RoundingRule: 'Up' }, now: { RoundingRule: 'Down' } });

    expect(said(read(changed))).toEqual(['Rounding rule: Up → Down']);
  });

  it('says a voucher is in another currency only where it is', () => {
    const voucher = (currency: string, rate: number): AuditReading =>
      read(
        entry({
          entityType: 'Voucher',
          action: 'Create',
          now: { Currency: currency, BaseCurrency: 'QAR', ExchangeRate: rate },
        }),
      );

    expect(said(voucher('QAR', 1))).toEqual(['Currency:  → QAR']);
    expect(said(voucher('USD', 3.64))).toEqual([
      'Base currency:  → QAR',
      'Currency:  → USD',
      'Exchange rate:  → 3.64',
    ]);
  });
});

describe('the lines of an entry', () => {
  const line = (over: object): object => ({
    Id: 'a',
    SalesInvoiceId: RECORD,
    LineNumber: 1,
    ProductId: PEN,
    Quantity: 2,
    StockQuantity: 2,
    'Rate.Amount': 1.5,
    'Rate.Currency': 'QAR',
    Discount: 0,
    ...over,
  });

  it('lists the lines of a new record under their product', () => {
    const reading = read(
      entry({
        action: 'Create',
        now: { SalesInvoiceLine: [line({}), line({ LineNumber: 2, ProductId: PAD })] },
      }),
    );

    // Neither the bill itself, the stock unit's same quantity nor a discount of nothing.
    expect(reading.tables[0]?.title).toBe('Lines');
    expect(reading.tables[0]?.columns.map((column) => column.label)).toEqual([
      'Line',
      'Product',
      'Quantity',
      'Rate',
    ]);
    expect(lines(reading)).toEqual([
      'added:  → 1 |  → PEN-BL — Blue pen |  → 2 |  → 1.50',
      'added:  → 2 |  → NB-A5 — Notebook |  → 2 |  → 1.50',
    ]);
  });

  it('knows a line again after a correction put new ones in their place', () => {
    const corrected = entry({
      was: {
        SalesInvoiceLine: [
          line({ Id: 'a' }),
          line({ Id: 'b', LineNumber: 2, ProductId: PAD, Quantity: 1, StockQuantity: 1 }),
          line({ Id: 'c', LineNumber: 3, ProductId: LOST }),
        ],
      },
      now: {
        SalesInvoiceLine: [
          line({ Id: 'd' }),
          line({ Id: 'e', LineNumber: 2, ProductId: PAD, Quantity: 5, StockQuantity: 5 }),
        ],
      },
    });
    const reading = read(corrected);

    // The pen is as it was; the pad is more of the same, not one gone and another come.
    expect(reading.tables[0]?.lines.map((item) => item.change)).toEqual([
      'changed',
      'removed',
    ]);
    expect(lines(reading)[0]).toBe('changed: 2 | NB-A5 — Notebook | 1 → 5 | 1.50');
    expect(auditSummary(corrected, i18n.t)).toEqual(['Lines']);
  });

  it('says nothing of lines that were only written again', () => {
    const again = entry({
      was: { SalesInvoiceLine: [line({ Id: 'a' }), line({ Id: 'b', ProductId: PAD })] },
      now: { SalesInvoiceLine: [line({ Id: 'c', ProductId: PAD }), line({ Id: 'd' })] },
    });

    expect(read(again)).toMatchObject({ fields: [], tables: [] });
    expect(auditSummary(again, i18n.t)).toEqual([]);
  });

  it('says a line was removed, and not that the ones under it moved up', () => {
    const removed = entry({
      was: { SalesInvoiceLine: [line({}), line({ LineNumber: 2, ProductId: PAD })] },
      now: { SalesInvoiceLine: [line({ Id: 'z', ProductId: PAD })] },
    });

    expect(read(removed).tables[0]?.lines.map((item) => item.change)).toEqual([
      'removed',
    ]);
    expect(auditSummary(removed, i18n.t)).toEqual(['Lines']);
  });

  it("lays a role's rights out as its editor does", () => {
    const sale = (verb: string): string => `right-${verb}`;
    const rights = {
      [sale('view')]: 'sales:invoice:view',
      [sale('create')]: 'sales:invoice:create',
      [sale('delete')]: 'sales:invoice:delete',
    };
    const reading = read(
      entry({
        entityType: 'Role',
        was: { RolePermission: [{ RoleId: RECORD, PermissionId: sale('delete') }] },
        now: {
          RolePermission: [
            { RoleId: RECORD, PermissionId: sale('view') },
            { RoleId: RECORD, PermissionId: sale('create') },
          ],
        },
      }),
      rights,
    );

    const area = i18n.t('roles.rights.sales.invoice');
    expect(reading.tables[0]?.title).toBe('Permissions');
    expect(lines(reading)).toEqual([
      `removed: ${area} →  | ${i18n.t('roles.verbs.delete')} → `,
      `added:  → ${area} |  → ${['create', 'view']
        .map((verb) => i18n.t(`roles.verbs.${verb}`))
        .sort()
        .join(', ')}`,
    ]);
  });

  it("names a role's menus as the menu does", () => {
    const reading = read(
      entry({
        entityType: 'Role',
        was: { RoleMenu: [] },
        now: {
          RoleMenu: [
            { RoleId: RECORD, MenuCode: 'sales.invoices' },
            { RoleId: RECORD, MenuCode: 'old.day-book' },
          ],
        },
      }),
    );

    expect(lines(reading).map((text) => text.split(' → ')[1])).toEqual([
      'Sales invoices',
      'Old › Day book',
    ]);
  });
});

describe('settings in the audit log', () => {
  const settings = (key: string, was: object | undefined, now: object): AuditLogEntry =>
    entry({
      entityType: 'FirmSetting',
      recordLabel: key,
      action: was ? 'Update' : 'Create',
      was,
      now,
    });

  it('says which setting changed, and in the words it was chosen by', () => {
    const changed = settings(
      'preferences',
      {
        country: 'QA',
        defaultCustomerId: FATIMA,
        'masterCursor.products': 'code',
        posDefaultPayment: 'cash',
        taxRegime: 1,
        numbersBatches: false,
      },
      {
        country: 'IN',
        defaultCustomerId: NOOR,
        'masterCursor.products': 'name',
        posDefaultPayment: 'upi',
        taxRegime: 2,
        numbersBatches: true,
      },
    );

    expect(auditRecordName(changed, i18n.t)).toBe('Preferences');
    expect(said(read(changed))).toEqual([
      'Country: Qatar → India',
      `${i18n.t('settings.defaultCustomer')}: C100 — Fatima Stores → C101 — Al Noor`,
      `${i18n.t('prefs.cursorTitle')} › ${i18n.t('prefs.cursorForms.products')}: ${i18n.t('prefs.cursorCode')} → ${i18n.t('prefs.cursorName')}`,
      `${i18n.t('posSettings.defaultPayment')}: Cash → UPI`,
      `${i18n.t('settings.regime')}: ${i18n.t('settings.regimeVat')} → ${i18n.t('settings.regimeGst')}`,
    ]);
    expect(auditSummary(changed, i18n.t)).toHaveLength(5);

    // What an update of the program brought, as it begins, is nobody's change.
    const brought = settings(
      'preferences',
      { a: 1 },
      {
        a: 1,
        newThing: false,
        b: '',
        maxUploadSize: 20,
        'maxUploadSizeFor.importFiles': 100,
      },
    );
    expect(said(read(brought))).toEqual([]);
    expect(auditSummary(brought, i18n.t)).toEqual([]);
  });

  it('says for which files the largest size changed', () => {
    const changed = settings(
      'preferences',
      { maxUploadSize: 20, 'maxUploadSizeFor.importFiles': 100 },
      { maxUploadSize: 5, 'maxUploadSizeFor.productPhotos': 2 },
    );

    expect(said(read(changed))).toEqual([
      'Maximum file upload size (MB): 20 → 5',
      'Maximum file upload size (MB) › Import data files: 100 → ',
      'Maximum file upload size (MB) › Product photos:  → 2',
    ]);
  });

  it('names a print setting by its document and a theme by its branch', () => {
    const printing = settings(
      'printing',
      {
        'profiles.salesInvoice.tax.first.copies': 1,
        'templates.shop.name': 'Shop',
        'templates.shop.company.name': 'Fatima',
        'templates.shop.show.batch': false,
      },
      {
        'profiles.salesInvoice.tax.first.copies': 2,
        'templates.shop.name': 'Shop roll',
        'templates.shop.company.name': 'Fatima Stores',
        'templates.shop.show.batch': true,
      },
    );
    expect(read(printing).fields.map((field) => field.label)).toEqual([
      `${i18n.t('printing.documents.salesInvoice')} › ${i18n.t('printing.modes.tax')} › ${i18n.t('printing.copies')}`,
      `${i18n.t('printing.template')} › Shop › ${i18n.t('printing.templateName')}`,
      `${i18n.t('printing.template')} › Shop › ${i18n.t('printing.companyName')}`,
      `${i18n.t('printing.template')} › Shop › ${i18n.t('printing.showSection')} › ${i18n.t('printing.show.batch')}`,
    ]);

    const themes = settings(
      'themes',
      { [`branches.${PEN}.theme.mode`]: 'light' },
      { [`branches.${PEN}.theme.mode`]: 'dark', [`branches.${PEN}.branchId`]: PEN },
    );
    expect(said(read(themes))).toEqual([
      `${i18n.t('themes.branches')} › PEN-BL — Blue pen › ${i18n.t('themes.mode')}: ${i18n.t('themes.light')} → ${i18n.t('themes.dark')}`,
    ]);
  });

  it('reads the entries from before the log told one setting from another', () => {
    const whole = settings(
      'policies',
      { Id: 'x', Key: 'policies', Value: '{"negativeStock":"block","batchExpiry":true}' },
      { Id: 'x', Key: 'policies', Value: '{"negativeStock":"allow","batchExpiry":true}' },
    );
    expect(said(read(whole))).toEqual([
      `${i18n.t('policies.negativeStock')}: ${i18n.t('policies.block')} → ${i18n.t('policies.ignore')}`,
    ]);

    // Only the beginning was kept of a longer block, which says nothing of what changed.
    const begun = settings(
      'preferences',
      { Id: 'x', Key: 'preferences', Value: '{"allowHold":true,"cou… (2125 characters)' },
      { Id: 'x', Key: 'preferences', Value: '{"allowHold":true,"cou… (2127 characters)' },
    );
    expect(read(begun)).toMatchObject({ cutShort: true, fields: [], tables: [] });
    expect(auditSummary(begun, i18n.t)).toEqual([]);
  });

  it('has words for everything a firm can set, in both languages', () => {
    const { sync: _, ...state } = useSettings.getState();
    const kept = Object.entries(state)
      .filter(([, value]) => typeof value !== 'function')
      .map(([name]) => name)
      // One stays with the browser, the other is the program's own note to itself.
      .filter((name) => !['pageSize', 'primaryDefaultsApplied'].includes(name));
    const [layout] = BUILT_IN_TEMPLATES;
    const printed = (['show', 'columns', 'company', 'footer', 'style'] as const).flatMap(
      (part) => Object.keys(layout?.[part] ?? {}).map((name) => `${part}.${name}`),
    );

    expect(
      [...kept, ...Object.keys(DEFAULT_POLICIES), ...printed].filter(
        (name) => SETTING_WORDING[name] === undefined,
      ),
    ).toEqual([]);

    const wording = [
      ...Object.values(SETTING_WORDING),
      ...Object.values(SETTING_CHOICES).flatMap((choices) => Object.values(choices)),
    ];
    for (const lng of ['en', 'ar']) {
      expect(wording.filter((key) => !i18n.exists(key, { lng }))).toEqual([]);
    }
  });
});

describe('what clearing the data took away', () => {
  it('is counted as the screen counts it', () => {
    const cleared = entry({
      entityType: 'DataReset',
      recordLabel: 'Rajwa Phones',
      action: 'Delete',
      was: { products: 2500, Scope: 'Everything', tillShifts: 0, brands: 4 },
    });

    expect(said(read(cleared))).toEqual([
      `Cleared: ${i18n.t('auditLog.words.Everything')} → `,
      `${i18n.t('dataReset.kinds.brands')}: 4 → `,
      `${i18n.t('dataReset.kinds.products')}: 2,500 → `,
    ]);
    expect(auditSummary(cleared, i18n.t)).toEqual([i18n.t('auditLog.words.Everything')]);
  });
});

describe('whether names have to be asked for', () => {
  it('is only where something besides the record itself is mentioned', () => {
    expect(mentionsIdentifiers(entry({ now: { Id: RECORD, Code: 'A' } }))).toBe(false);
    expect(mentionsIdentifiers(entry({ now: { CustomerLedgerId: FATIMA } }))).toBe(true);
  });
});

describe('the audit log in Arabic', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('says it in Arabic', async () => {
    await i18n.changeLanguage('ar');

    expect(
      said(read(entry({ was: { Status: 'Draft' }, now: { Status: 'Cancelled' } }))),
    ).toEqual([
      `${i18n.t('auditLog.names.status', { lng: 'ar' })}: ${i18n.t('auditLog.words.Draft', { lng: 'ar' })} → ${i18n.t('auditLog.words.Cancelled', { lng: 'ar' })}`,
    ]);
    expect(i18n.t('auditLog.names.status')).toMatch(/[\u0600-\u06ff]/);
  });
});
