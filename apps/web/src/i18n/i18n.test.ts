import { describe, expect, it } from 'vitest';
import i18next from '@/i18n';

/*
  Two failures found by opening the application and looking at it: the chart of
  accounts printed `ledgerKinds.undefined` in a column, and the day book printed
  `reports.voucherCount`. Both are the same shape — a key that does not resolve,
  rendered as a dotted path at the person using the screen.
*/

describe('translation coverage', () => {
  it('names every ledger kind the API can return', () => {
    // Eight in the domain enum. Charge accounts are seeded with the standard
    // chart, so a firm has them from its first day and the three that were
    // missing were not exotic.
    for (const kind of [
      'General',
      'Cash',
      'Bank',
      'Customer',
      'Supplier',
      'Employee',
      'Tax',
      'AdditionalCharge',
    ]) {
      const text = i18next.t(`ledgerKinds.${kind}`);

      expect(text).not.toContain('ledgerKinds.');
      expect(text.length).toBeGreaterThan(0);
    }
  });

  it('names every account nature', () => {
    for (const nature of ['Asset', 'Liability', 'Equity', 'Income', 'Expense']) {
      expect(i18next.t(`accountNatures.${nature}`)).not.toContain('accountNatures.');
    }
  });
});

describe('a key that does not resolve', () => {
  it('degrades to a phrase rather than a dotted path', () => {
    expect(i18next.t('nowhere.voucherCount')).toBe('Voucher count');
    expect(i18next.t('some.namespace.newInvoice')).toBe('New invoice');
  });

  it('shows a dash where the key itself ends in nothing meaningful', () => {
    // What `t(`ledgerKinds.${MAP[kind]}`)` produces when the map has no entry.
    expect(i18next.t('ledgerKinds.undefined')).toBe('—');
  });

  it('still resolves the keys that do exist', () => {
    expect(i18next.t('common.close')).toBe('Close');
  });
});

/** Every key of a language's wording, as the dotted path a screen asks for. */
function keysOf(language: string): ReadonlySet<string> {
  const found = new Set<string>();
  const walk = (node: object, path: string): void => {
    for (const [key, value] of Object.entries(node)) {
      const at = path ? `${path}.${key}` : key;
      if (typeof value === 'object' && value !== null) walk(value as object, at);
      else found.add(at);
    }
  };

  walk(i18next.getResourceBundle(language, 'translation') as object, '');
  return found;
}

const PLURAL = /_(zero|one|two|few|many|other)$/;

describe('the wording in both languages', () => {
  const english = keysOf('en');
  const arabic = keysOf('ar');
  const stem = (key: string): string => key.replace(PLURAL, '');
  const stems = (keys: ReadonlySet<string>): ReadonlySet<string> =>
    new Set([...keys].map(stem));

  it('says in Arabic everything it says in English', () => {
    const has = stems(arabic);
    expect([...stems(english)].filter((key) => !has.has(key))).toEqual([]);
  });

  it('says in English everything it says in Arabic', () => {
    const has = stems(english);
    expect([...stems(arabic)].filter((key) => !has.has(key))).toEqual([]);
  });

  it('counts in Arabic with all six forms the language has', () => {
    // With two of the six, 3 is worded as 100 is and 2 is not worded as two at all.
    const counted = [...arabic].filter((key) => key.endsWith('_other')).map(stem);
    const short = counted.filter(
      (key) =>
        // Worded without a number on its own as well, so any form left out reads as that.
        !arabic.has(key) &&
        ['zero', 'one', 'two', 'few', 'many'].some(
          (form) => !arabic.has(`${key}_${form}`),
        ),
    );

    expect(counted.length).toBeGreaterThan(10);
    expect(short).toEqual([]);
  });

  it('has words for every key the screens ask for', () => {
    const sources = import.meta.glob<string>(
      ['../**/*.ts', '../**/*.tsx', '!../**/*.test.*'],
      {
        query: '?raw',
        import: 'default',
        eager: true,
      },
    );
    const has = stems(english);
    const missing = new Set<string>();

    for (const [file, text] of Object.entries(sources)) {
      for (const [, key] of text.matchAll(/\bt\(\s*'([\w.-]+)'/g)) {
        if (key !== undefined && !has.has(key)) missing.add(`${key} (${file})`);
      }
    }

    expect([...missing]).toEqual([]);
  });
});
