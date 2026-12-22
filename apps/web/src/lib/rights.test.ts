import { describe, expect, it } from 'vitest';
import costVisibility from '../../../../backend/src/ERP.Application/Abstractions/Security/CostVisibility.cs?raw';
import catalogue from '../../../../backend/src/ERP.Infrastructure/Persistence/Seeding/PermissionCatalogue.cs?raw';
import app from '@/App.tsx?raw';
import i18next from '@/i18n';
import {
  orderRight,
  purchaseRight,
  rightOverScreen,
  salesRight,
  SCREEN_RIGHTS,
  SEES_COST,
  stockRight,
} from '@/lib/rights';
import { StockDocumentType } from '@/lib/stock';

/** Every right the role editor offers, as the server lists them: its code and its verbs. */
const OFFERED = [
  ...catalogue
    .slice(
      catalogue.indexOf('IReadOnlyList<ResourceDefinition> Resources'),
      catalogue.indexOf('RetiredResources { get; }'),
    )
    .matchAll(/new\(\s*"([a-z-]+)",\s*"([a-z-]+)",\s*(\w+|\[[^\]]*\])/g),
].map(([, module = '', resource = '', verbs = '']) => ({
  code: `${module}:${resource}`,
  key: `${module}.${resource}`,
  // The named sets are for masters, documents and reports, and all of them print.
  prints: !verbs.startsWith('[') || verbs.includes('Print'),
}));

const PRINTABLE = OFFERED.filter((right) => right.prints).map((right) => right.code);

/** Screens with nothing to print or export that a role is asked about. */
const NOTHING_TO_TAKE = [
  '/login/:company?',
  '/change-password',
  '/profile',
  '/dashboard',
  '/settings',
  '/settings/menu',
  '/settings/users',
  '/settings/roles',
  '/settings/data',
  '/settings/import',
  '/settings/printing',
  '/settings/print-templates',
  '/settings/approvals',
];

describe('the right a screen is printed and exported under', () => {
  it('is known for every screen that has something to take away', () => {
    const paths = [...app.matchAll(/path="(\/[^"*]*)"/g)].map((match) => match[1] ?? '');
    expect(paths.length).toBeGreaterThan(60);

    const unknown = paths.filter(
      (path) => rightOverScreen(path) === null && !NOTHING_TO_TAKE.includes(path),
    );

    expect(unknown).toEqual([]);
  });

  it('is one the role editor offers, and every one it offers is some screen’s', () => {
    expect([...new Set(Object.values(SCREEN_RIGHTS))].sort()).toEqual(
      [...PRINTABLE].sort(),
    );
  });

  it('goes by the closest address, not the first that fits', () => {
    expect(rightOverScreen('/inventory/stock')).toBe('inventory:stock-adjustment');
    expect(rightOverScreen('/inventory/stock-summary')).toBe('inventory:report');
    expect(rightOverScreen('/accounting/receipts/new')).toBe('accounting:voucher');
    expect(rightOverScreen('/accounting/trial-balance')).toBe('accounting:report');
    expect(rightOverScreen('/settings')).toBeNull();
  });
});

describe('the right a document is under', () => {
  it('tells a return, a quotation and each note from what they are kept with', () => {
    expect(salesRight(false)).toBe('sales:invoice');
    expect(salesRight(true)).toBe('sales:return');
    expect(purchaseRight(true)).toBe('purchase:return');
    expect(orderRight('sales', true)).toBe('sales:quotation');
    expect(orderRight('sales', false)).toBe('sales:order');
    expect(orderRight('purchase', false)).toBe('purchase:order');
    expect(stockRight(StockDocumentType.deliveryNote)).toBe('sales:delivery-note');
    expect(stockRight(StockDocumentType.receiptNote)).toBe('purchase:goods-receipt');
    expect(stockRight(StockDocumentType.production)).toBe('manufacturing:production');
    expect(stockRight(StockDocumentType.openingStock)).toBe('inventory:stock-adjustment');
  });
});

describe('the rights the server has', () => {
  it('are all named in the role editor, in both languages', () => {
    expect(OFFERED.length).toBeGreaterThan(40);

    const unnamed = ['en', 'ar'].flatMap((language) =>
      OFFERED.filter(
        ({ key }) =>
          !i18next.exists(`roles.rights.${key}`, { lng: language, fallbackLng: [] }),
      ).map(({ code }) => `${language} ${code}`),
    );

    expect(unnamed).toEqual([]);
  });

  it('show costs to the same people here as there', () => {
    const listed = costVisibility.slice(
      costVisibility.indexOf('Rights ='),
      costVisibility.indexOf('private readonly'),
    );

    expect([...SEES_COST].sort()).toEqual(
      [...listed.matchAll(/"([a-z-]+:[a-z-]+:[a-z]+)"/g)].map((match) => match[1]).sort(),
    );
  });
});
