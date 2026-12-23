import { useSession } from '@/stores/session';
import { StockDocumentType } from '@/lib/stock';

/** What may be done with something, as the role editor's columns name it. */
export type Verb = 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'print' | 'export';

/**
 * What the signed-in user may do with one kind of thing.
 *
 * `const may = useMay('sales:return')`, then `may('create')`. For hiding what the server
 * would refuse; the server checks for itself.
 */
export function useMay(right: string): (verb: Verb) => boolean {
  const can = useSession((state) => state.can);

  return (verb) => can(`${right}:${verb}`);
}

/** The right a sales document is under: a return has one of its own. */
export const salesRight = (isReturn: boolean): string =>
  isReturn ? 'sales:return' : 'sales:invoice';

/** The right a purchase document is under: a return has one of its own. */
export const purchaseRight = (isReturn: boolean): string =>
  isReturn ? 'purchase:return' : 'purchase:invoice';

/** The right an order is under: a quotation has one of its own. */
export const orderRight = (kind: 'purchase' | 'sales', quotation: boolean): string =>
  kind === 'purchase' ? 'purchase:order' : quotation ? 'sales:quotation' : 'sales:order';

/**
 * The right a stock document is under. A delivery note, a receipt note and a production
 * entry each have their own; the rest of what moves stock shares one. As the server's
 * DocumentRights has it.
 */
export function stockRight(type: number): string {
  switch (type) {
    case StockDocumentType.deliveryNote:
      return 'sales:delivery-note';
    case StockDocumentType.receiptNote:
      return 'purchase:goods-receipt';
    case StockDocumentType.production:
      return 'manufacturing:production';
    default:
      return 'inventory:stock-adjustment';
  }
}

/**
 * The rights whose work is done with costs in view. Without any of them the server sends
 * nothing in place of a cost, and a column of noughts would read as goods that cost
 * nothing, so the column goes too. As the server's CostVisibility has it.
 */
export const SEES_COST = [
  'inventory:product:create',
  'inventory:product:edit',
  'inventory:report:view',
  'inventory:stock-adjustment:view',
  'manufacturing:bom:create',
  'manufacturing:bom:edit',
  'manufacturing:production:view',
  'purchase:order:view',
  'purchase:invoice:view',
  'purchase:return:view',
  'purchase:goods-receipt:view',
  'accounting:report:view',
] as const;

/** Whether the signed-in user is shown what goods cost. */
export function useSeesCost(): boolean {
  const can = useSession((state) => state.can);

  return SEES_COST.some(can);
}

/**
 * The right each screen's Print and Export are under, by the start of its address; the
 * longest that fits is the one that counts.
 *
 * Neither takes anything the reader does not already have in front of them, so there is
 * nothing for the server to refuse: it is the screen that has to leave the buttons out. A
 * screen that is not here has nothing to print or export, or nothing a role is asked about.
 */
export const SCREEN_RIGHTS: Readonly<Record<string, string>> = {
  '/sales/invoices': 'sales:invoice',
  '/sales/pos': 'sales:invoice',
  '/sales/returns': 'sales:return',
  '/sales/orders': 'sales:order',
  '/sales/quotations': 'sales:quotation',
  '/sales/delivery-notes': 'sales:delivery-note',
  '/sales/customers': 'sales:customer',
  '/sales/countries': 'sales:customer',
  '/sales/territories': 'sales:customer',
  '/sales/agents': 'accounting:ledger',

  '/purchase/invoices': 'purchase:invoice',
  '/purchase/returns': 'purchase:return',
  '/purchase/orders': 'purchase:order',
  '/purchase/receipt-notes': 'purchase:goods-receipt',
  '/purchase/suppliers': 'purchase:supplier',

  '/inventory/products': 'inventory:product',
  '/inventory/tax-rates': 'inventory:product',
  '/inventory/categories': 'inventory:category',
  '/inventory/brands': 'inventory:category',
  '/inventory/units': 'inventory:unit',
  '/inventory/warehouses': 'inventory:warehouse',
  '/inventory/stock': 'inventory:stock-adjustment',
  '/inventory/stock-adjustment': 'inventory:stock-adjustment',
  '/inventory/damaged-stock': 'inventory:stock-adjustment',
  '/inventory/opening-stock': 'inventory:stock-adjustment',
  '/inventory/stock-transfers': 'inventory:stock-transfer',
  '/inventory/boms': 'manufacturing:bom',
  '/inventory/production': 'manufacturing:production',
  '/inventory/serials': 'inventory:serial-number',
  '/inventory/batch-profit': 'accounting:report',
  // Everything else under stock is a report.
  '/inventory': 'inventory:report',

  '/reports/sales': 'sales:report',
  '/reports/purchases': 'purchase:report',
  '/reports/profit': 'accounting:report',

  '/service/sales': 'service:job-card',
  '/service/job-cards': 'service:job-card',
  '/service/rmas': 'service:rma',

  '/accounting/journals': 'accounting:voucher',
  '/accounting/payments': 'accounting:voucher',
  '/accounting/receipts': 'accounting:voucher',
  '/accounting/ledger-list': 'accounting:ledger',
  '/accounting/ledgers': 'accounting:ledger',
  '/accounting/employees': 'accounting:ledger',
  '/masters/online-payment-types': 'accounting:ledger',
  // Everything else under accounts is a report, the cheque screens included.
  '/accounting': 'accounting:report',

  '/settings/audit-log': 'platform:audit-log',
};

/** The right over what a screen shows, by its address; null where no role is asked. */
export function rightOverScreen(path: string): string | null {
  let found: string | null = null;
  let length = 0;

  for (const [start, right] of Object.entries(SCREEN_RIGHTS)) {
    if (start.length > length && (path === start || path.startsWith(`${start}/`))) {
      found = right;
      length = start.length;
    }
  }

  return found;
}

/**
 * Whether the screen on show may be printed or exported.
 *
 * Read off the address bar rather than the router, so a list can ask wherever it is put.
 */
export function useMayTakeAway(): (verb: 'print' | 'export') => boolean {
  const can = useSession((state) => state.can);
  const right = rightOverScreen(window.location.pathname);

  return (verb) => right === null || can(`${right}:${verb}`);
}
