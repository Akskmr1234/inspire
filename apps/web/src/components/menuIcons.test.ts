import { describe, expect, it } from 'vitest';
import { IconDot, MENU_ICONS, headingIconFor, iconFor } from '@/components/icons';

/** Every screen of the default menu, as the server's catalogue lists them. */
const CATALOGUE_SCREENS = [
  '/dashboard',
  '/inventory/products',
  '/inventory/categories',
  '/inventory/brands',
  '/inventory/units',
  '/inventory/tax-rates',
  '/inventory/warehouses',
  '/inventory/boms',
  '/inventory/opening-stock',
  '/accounting/ledger-list',
  '/accounting/ledgers',
  '/sales/customers',
  '/purchase/suppliers',
  '/accounting/employees',
  '/sales/agents',
  '/masters/online-payment-types',
  '/sales/countries',
  '/sales/territories',
  '/sales/quotations',
  '/sales/orders',
  '/sales/delivery-notes',
  '/sales/pos',
  '/sales/invoices',
  '/sales/returns',
  '/purchase/orders',
  '/purchase/receipt-notes',
  '/purchase/invoices',
  '/purchase/returns',
  '/accounting/receipts',
  '/accounting/payments',
  '/accounting/journals',
  '/accounting/post-dated-cheques',
  '/accounting/cheque-calendar',
  '/accounting/cheque-register',
  '/inventory/stock',
  '/inventory/stock-transfers',
  '/inventory/stock-adjustment',
  '/inventory/damaged-stock',
  '/inventory/production',
  '/service/sales',
  '/service/job-cards',
  '/service/rmas',
  '/reports/sales',
  '/reports/purchases',
  '/reports/profit',
  '/accounting/ledger-statement',
  '/accounting/day-book',
  '/accounting/cash-book',
  '/accounting/bank-book',
  '/accounting/voucher-report',
  '/accounting/transaction-summary',
  '/accounting/debtors',
  '/accounting/receivables',
  '/accounting/creditors',
  '/accounting/payables',
  '/accounting/trial-balance',
  '/accounting/account-group-summary',
  '/accounting/profit-and-loss',
  '/accounting/balance-sheet',
  '/accounting/cash-flow',
  '/accounting/tax-returns',
  '/inventory/valuation',
  '/inventory/stock-register',
  '/inventory/stock-aging',
  '/inventory/stock-summary',
  '/inventory/stock-ledger',
  '/inventory/product-history',
  '/inventory/item-movement',
  '/inventory/batch-stock',
  '/inventory/expiry',
  '/inventory/batch-profit',
  '/inventory/serials',
  '/settings',
  '/settings/users',
  '/settings/roles',
  '/settings/approvals',
  '/settings/menu',
  '/settings/printing',
  '/settings/print-templates',
  '/settings/audit-log',
  '/settings/import',
  '/settings/data',
];

const TOP_HEADINGS = [
  'masters',
  'sales',
  'purchase',
  'accounts',
  'inventory',
  'service',
  'reports',
  'settings',
];

describe('the menu’s icons', () => {
  it('give every screen of the default menu a picture of its own', () => {
    const icons = CATALOGUE_SCREENS.map((route) => iconFor(null, route));

    for (const [index, icon] of icons.entries()) {
      expect(icon, CATALOGUE_SCREENS[index]).not.toBe(IconDot);
    }

    const seen = new Map<unknown, string>();
    for (const [index, icon] of icons.entries()) {
      const route = CATALOGUE_SCREENS[index]!;
      expect(seen.get(icon), `${route} looks like ${seen.get(icon)}`).toBeUndefined();
      seen.set(icon, route);
    }
  });

  it('give no heading the picture of a screen or of another heading', () => {
    const screens = new Set(Object.values(MENU_ICONS.screens));
    const headings = Object.entries(MENU_ICONS.headings);

    expect(new Set(headings.map(([, icon]) => icon)).size).toBe(headings.length);
    for (const [code, icon] of headings) {
      expect(screens.has(icon), code).toBe(false);
    }
    for (const code of TOP_HEADINGS) {
      expect(headingIconFor(null, code), code).toBe(MENU_ICONS.headings[code]);
    }
  });

  it('keep a picture an administrator chose, and find one for an address they added', () => {
    expect(iconFor('users', '/settings/users')).not.toBe(
      iconFor(null, '/settings/users'),
    );
    expect(iconFor(null, '/sales/invoices?status=open')).toBe(
      iconFor(null, '/sales/invoices'),
    );
    expect(iconFor(null, '/inventory/something-new')).not.toBe(IconDot);
  });
});
