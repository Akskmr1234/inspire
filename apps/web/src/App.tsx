import { Suspense, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Allowed } from '@/components/Allowed';
import { AppShell } from '@/components/AppShell';
import { HomeRedirect } from '@/components/HomeRedirect';
import { ReadTrouble } from '@/components/ReadTrouble';
import { ServerAway } from '@/components/ServerAway';
import { SignInAgain } from '@/components/SignInAgain';
import { lazyScreen } from '@/lib/screens';
import { ReportSkeleton } from '@/components/ReportFrame';
import { ChangePasswordPage } from '@/pages/ChangePasswordPage';
import { FirstSignInPage } from '@/pages/FirstSignInPage';
import { LoginPage } from '@/pages/LoginPage';
import { safeNext } from '@/lib/branding';
import { applyPresentation, useSession } from '@/stores/session';

/*
  Every screen but the sign-in page is fetched on demand.

  Loaded eagerly the application is a single ~570 kB script, so opening the trial
  balance downloads the product editor, the stock ledger, the tax return and thirty
  others first. That is paid for on the slowest connection by the person least able
  to afford it — the branch user on a phone — and paid again on every deployment,
  because one changed line invalidates the whole bundle.

  `AppShell` and `LoginPage` stay eager: they are what the first paint needs in
  either state, and deferring them would only add a spinner before the spinner.
*/

const TrialBalancePage = lazyScreen(
  () => import('@/pages/TrialBalancePage'),
  'TrialBalancePage',
);
const VoucherEntryPage = lazyScreen(
  () => import('@/pages/VoucherEntryPage'),
  'VoucherEntryPage',
);
const PaymentEntryPage = lazyScreen(
  () => import('@/pages/VoucherEntryPage'),
  'PaymentEntryPage',
);
const ReceiptEntryPage = lazyScreen(
  () => import('@/pages/VoucherEntryPage'),
  'ReceiptEntryPage',
);
const ReceiptListPage = lazyScreen(
  () => import('@/pages/VoucherListPage'),
  'ReceiptListPage',
);
const PaymentListPage = lazyScreen(
  () => import('@/pages/VoucherListPage'),
  'PaymentListPage',
);
const JournalListPage = lazyScreen(
  () => import('@/pages/VoucherListPage'),
  'JournalListPage',
);
const LedgerListPage = lazyScreen(
  () => import('@/pages/LedgerListPage'),
  'LedgerListPage',
);
const ProfitAndLossPage = lazyScreen(
  () => import('@/pages/ProfitAndLossPage'),
  'ProfitAndLossPage',
);
const BalanceSheetPage = lazyScreen(
  () => import('@/pages/BalanceSheetPage'),
  'BalanceSheetPage',
);
const DayBookPage = lazyScreen(() => import('@/pages/DayBookPage'), 'DayBookPage');
const VoucherReportPage = lazyScreen(
  () => import('@/pages/VoucherReportPage'),
  'VoucherReportPage',
);
const TransactionSummaryPage = lazyScreen(
  () => import('@/pages/TransactionSummaryPage'),
  'TransactionSummaryPage',
);
const CashFlowPage = lazyScreen(() => import('@/pages/CashFlowPage'), 'CashFlowPage');
const LedgerStatementPage = lazyScreen(
  () => import('@/pages/LedgerStatementPage'),
  'LedgerStatementPage',
);
const OutstandingPage = lazyScreen(
  () => import('@/pages/OutstandingPage'),
  'OutstandingPage',
);
const MenuAdministrationPage = lazyScreen(
  () => import('@/pages/MenuAdministrationPage'),
  'MenuAdministrationPage',
);
const UsersPage = lazyScreen(() => import('@/pages/UsersPage'), 'UsersPage');
const RolesPage = lazyScreen(() => import('@/pages/RolesPage'), 'RolesPage');
const DataResetPage = lazyScreen(() => import('@/pages/DataResetPage'), 'DataResetPage');
const ImportPage = lazyScreen(() => import('@/pages/ImportPage'), 'ImportPage');
const PrintSettingsPage = lazyScreen(
  () => import('@/pages/PrintSettingsPage'),
  'PrintSettingsPage',
);
const PrintTemplatesPage = lazyScreen(
  () => import('@/pages/PrintTemplatesPage'),
  'PrintTemplatesPage',
);
const LedgersPage = lazyScreen(() => import('@/pages/LedgersPage'), 'LedgersPage');
const EmployeesPage = lazyScreen(() => import('@/pages/EmployeesPage'), 'EmployeesPage');
const AgentsPage = lazyScreen(() => import('@/pages/AgentsPage'), 'AgentsPage');
const OnlinePaymentTypesPage = lazyScreen(
  () => import('@/pages/OnlinePaymentTypesPage'),
  'OnlinePaymentTypesPage',
);
const CountriesPage = lazyScreen(() => import('@/pages/CountriesPage'), 'CountriesPage');
const TerritoriesPage = lazyScreen(
  () => import('@/pages/TerritoriesPage'),
  'TerritoriesPage',
);
const TaxRatesPage = lazyScreen(() => import('@/pages/TaxRatesPage'), 'TaxRatesPage');
const DashboardPage = lazyScreen(() => import('@/pages/DashboardPage'), 'DashboardPage');
const UnitsPage = lazyScreen(() => import('@/pages/UnitsPage'), 'UnitsPage');
const CategoriesPage = lazyScreen(
  () => import('@/pages/CategoriesPage'),
  'CategoriesPage',
);
const BrandsPage = lazyScreen(() => import('@/pages/CategoriesPage'), 'BrandsPage');
const WarehousesPage = lazyScreen(
  () => import('@/pages/WarehousesPage'),
  'WarehousesPage',
);
const CustomersPage = lazyScreen(() => import('@/pages/CustomersPage'), 'CustomersPage');
const ProductsPage = lazyScreen(() => import('@/pages/ProductsPage'), 'ProductsPage');
const SalesPage = lazyScreen(() => import('@/pages/SalesPage'), 'SalesPage');
const PosPage = lazyScreen(() => import('@/pages/PosPage'), 'PosPage');
const SalesReturnsPage = lazyScreen(
  () => import('@/pages/SalesPage'),
  'SalesReturnsPage',
);
const PurchasePage = lazyScreen(() => import('@/pages/PurchasePage'), 'PurchasePage');
const PurchaseReturnsPage = lazyScreen(
  () => import('@/pages/PurchasePage'),
  'PurchaseReturnsPage',
);
const PurchaseOrdersPage = lazyScreen(
  () => import('@/pages/OrdersPage'),
  'PurchaseOrdersPage',
);
const SalesOrdersPage = lazyScreen(() => import('@/pages/OrdersPage'), 'SalesOrdersPage');
const SalesQuotationsPage = lazyScreen(
  () => import('@/pages/OrdersPage'),
  'SalesQuotationsPage',
);
const SettingsPage = lazyScreen(() => import('@/pages/SettingsPage'), 'SettingsPage');
const OpeningStockPage = lazyScreen(
  () => import('@/pages/StockOperationsPage'),
  'OpeningStockPage',
);
const SuppliersPage = lazyScreen(() => import('@/pages/SuppliersPage'), 'SuppliersPage');
const TaxReturnsPage = lazyScreen(
  () => import('@/pages/TaxReturnsPage'),
  'TaxReturnsPage',
);
const BomsPage = lazyScreen(() => import('@/pages/ProductionPage'), 'BomsPage');
const StockSummaryPage = lazyScreen(
  () => import('@/pages/StockReportPages'),
  'StockSummaryPage',
);
const StockRegisterPage = lazyScreen(
  () => import('@/pages/StockPositionPages'),
  'StockRegisterPage',
);
const StockAgingPage = lazyScreen(
  () => import('@/pages/StockPositionPages'),
  'StockAgingPage',
);
const ProductHistoryPage = lazyScreen(
  () => import('@/pages/StockReportPages'),
  'ProductHistoryPage',
);
const SalesReportPage = lazyScreen(
  () => import('@/pages/TransactionReportPage'),
  'SalesReportPage',
);
const PurchaseReportPage = lazyScreen(
  () => import('@/pages/TransactionReportPage'),
  'PurchaseReportPage',
);
const ProfitReportPage = lazyScreen(
  () => import('@/pages/TransactionReportPage'),
  'ProfitReportPage',
);
const JobCardsPage = lazyScreen(() => import('@/pages/ServicePage'), 'JobCardsPage');
const ServiceSalesPage = lazyScreen(
  () => import('@/pages/ServiceSalesPage'),
  'ServiceSalesPage',
);
const ServiceSaleEntryPage = lazyScreen(
  () => import('@/pages/ServiceSalesPage'),
  'ServiceSaleEntryPage',
);
const RmasPage = lazyScreen(() => import('@/pages/RmaPage'), 'RmasPage');
const AuditLogPage = lazyScreen(() => import('@/pages/AuditLogPage'), 'AuditLogPage');
const ApprovalsPage = lazyScreen(() => import('@/pages/ApprovalsPage'), 'ApprovalsPage');
const ProductionPage = lazyScreen(
  () => import('@/pages/ProductionPage'),
  'ProductionPage',
);
const DeliveryNotesPage = lazyScreen(
  () => import('@/pages/StockOperationsPage'),
  'DeliveryNotesPage',
);
const ReceiptNotesPage = lazyScreen(
  () => import('@/pages/StockOperationsPage'),
  'ReceiptNotesPage',
);
const StockAdjustmentPage = lazyScreen(
  () => import('@/pages/StockAdjustmentPage'),
  'StockAdjustmentPage',
);
const DamagedStockPage = lazyScreen(
  () => import('@/pages/StockAdjustmentPage'),
  'DamagedStockPage',
);
const StockTransfersPage = lazyScreen(
  () => import('@/pages/StockTransfersPage'),
  'StockTransfersPage',
);
const StockOperationsPage = lazyScreen(
  () => import('@/pages/StockOperationsPage'),
  'StockOperationsPage',
);
const AccountGroupSummaryPage = lazyScreen(
  () => import('@/pages/AccountGroupSummaryPage'),
  'AccountGroupSummaryPage',
);
const PostDatedChequesPage = lazyScreen(
  () => import('@/pages/PostDatedChequesPage'),
  'PostDatedChequesPage',
);
const ChequeCalendarPage = lazyScreen(
  () => import('@/pages/ChequeCalendarPage'),
  'ChequeCalendarPage',
);
const ChequeRegisterPage = lazyScreen(
  () => import('@/pages/ChequeRegisterPage'),
  'ChequeRegisterPage',
);

const BatchStockPage = lazyScreen(
  () => import('@/pages/StockReportPages'),
  'BatchStockPage',
);
const BatchProfitPage = lazyScreen(
  () => import('@/pages/StockReportPages'),
  'BatchProfitPage',
);
const ExpiryReportPage = lazyScreen(
  () => import('@/pages/StockReportPages'),
  'ExpiryReportPage',
);
const SerialStockPage = lazyScreen(
  () => import('@/pages/StockReportPages'),
  'SerialStockPage',
);
const ItemMovementPage = lazyScreen(
  () => import('@/pages/StockReportPages'),
  'ItemMovementPage',
);
const StockLedgerPage = lazyScreen(
  () => import('@/pages/StockReportPages'),
  'StockLedgerPage',
);
const StockValuationPage = lazyScreen(
  () => import('@/pages/StockReportPages'),
  'StockValuationPage',
);
const ProfilePage = lazyScreen(() => import('@/pages/ProfilePage'), 'ProfilePage');

/* The cash and bank books are one component told which of the two it is. */
const CashBankBookPage = lazyScreen(
  () => import('@/pages/CashBankBookPage'),
  'CashBankBookPage',
);

/**
 * What a screen shows while its code is on the way.
 *
 * The report skeleton rather than a spinner: nearly every route under here is a
 * table, so the shape is right, and on a fast connection it flashes for a frame
 * instead of announcing itself.
 */
function RouteFallback(): React.JSX.Element {
  return (
    <div className="page">
      <div className="skeleton h-7 w-56 rounded" />
      <ReportSkeleton rows={5} />
    </div>
  );
}

/** Routing and the signed-in gate. */
/**
 * Sends somebody who is not signed in to the sign-in page, remembering the screen they
 * opened so they arrive on it once signed in - unless they had just signed out, when
 * whoever signs in next starts at home rather than where the last person was.
 */
function SignInRedirect(): React.JSX.Element {
  const location = useLocation();
  const endedByUser = useSession((state) => state.endedByUser);
  const next = endedByUser
    ? null
    : safeNext(`${location.pathname}${location.search}${location.hash}`);

  return (
    <Navigate to={next ? `/login?next=${encodeURIComponent(next)}` : '/login'} replace />
  );
}

export function App(): React.JSX.Element {
  const { t } = useTranslation();
  const {
    status,
    lapsed,
    mustChangePassword,
    mustCompleteProfile,
    theme,
    language,
    restore,
  } = useSession();

  useEffect(() => {
    applyPresentation(theme, language);
  }, [theme, language]);

  useEffect(() => {
    // A stored refresh token is exchanged before anything renders, so a reload
    // does not bounce a signed-in user back to the sign-in screen.
    if (status === 'unknown') {
      void restore();
    }
  }, [status, restore]);

  if (status === 'unknown') {
    return (
      <div className="grid min-h-screen place-items-center bg-canvas">
        <div className="flex items-center gap-3 text-sm text-ink-muted">
          <span className="size-4 animate-spin rounded-full border-2 border-line border-t-brand-600" />
          {t('common.loading')}
        </div>
      </div>
    );
  }

  if (status === 'unreachable') {
    return <ServerAway />;
  }

  if (status === 'signedOut') {
    return (
      <Routes>
        <Route path="/login/:company?" element={<LoginPage />} />
        <Route path="*" element={<SignInRedirect />} />
      </Routes>
    );
  }

  // A first sign-in: the user gives their email address and name, and their own
  // password where due, before anything else is reachable.
  if (mustCompleteProfile) {
    return <FirstSignInPage />;
  }

  return (
    <Suspense fallback={<RouteFallback />}>
      {lapsed ? <SignInAgain /> : <ReadTrouble />}
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/change-password" element={<ChangePasswordPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          {mustChangePassword && (
            <Route path="*" element={<Navigate to="/change-password" replace />} />
          )}
          {!mustChangePassword && (
            <>
              {/*
                Receipts, payments and journals each open on their list, with New
                above it; a row reopens on the screen it was entered on to be
                corrected. The old journal address still leads to the journal.
              */}
              <Route
                path="/accounting/vouchers/new"
                element={<Navigate to="/accounting/journals/new" replace />}
              />
              <Route path="/accounting/journals" element={<JournalListPage />} />
              <Route element={<Allowed right="accounting:voucher:create" />}>
                <Route path="/accounting/journals/new" element={<VoucherEntryPage />} />
              </Route>
              <Route
                path="/accounting/journals/:voucherId"
                element={<VoucherEntryPage />}
              />
              <Route path="/accounting/payments" element={<PaymentListPage />} />
              <Route element={<Allowed right="accounting:voucher:create" />}>
                <Route path="/accounting/payments/new" element={<PaymentEntryPage />} />
              </Route>
              <Route
                path="/accounting/payments/:voucherId"
                element={<PaymentEntryPage />}
              />
              <Route path="/accounting/receipts" element={<ReceiptListPage />} />
              <Route element={<Allowed right="accounting:voucher:create" />}>
                <Route path="/accounting/receipts/new" element={<ReceiptEntryPage />} />
              </Route>
              <Route
                path="/accounting/receipts/:voucherId"
                element={<ReceiptEntryPage />}
              />
              <Route path="/accounting/ledger-list" element={<LedgerListPage />} />
              <Route path="/accounting/trial-balance" element={<TrialBalancePage />} />
              <Route
                path="/accounting/account-group-summary"
                element={<AccountGroupSummaryPage />}
              />
              <Route path="/accounting/profit-and-loss" element={<ProfitAndLossPage />} />
              <Route path="/accounting/balance-sheet" element={<BalanceSheetPage />} />
              <Route path="/accounting/day-book" element={<DayBookPage />} />
              <Route path="/accounting/voucher-report" element={<VoucherReportPage />} />
              <Route
                path="/accounting/transaction-summary"
                element={<TransactionSummaryPage />}
              />
              <Route
                path="/accounting/cash-book"
                element={<CashBankBookPage book="cash-book" />}
              />
              <Route
                path="/accounting/bank-book"
                element={<CashBankBookPage book="bank-book" />}
              />
              <Route path="/accounting/cash-flow" element={<CashFlowPage />} />
              <Route
                path="/accounting/ledger-statement"
                element={<LedgerStatementPage />}
              />
              <Route
                path="/accounting/debtors"
                element={
                  <OutstandingPage key="debtors" side="debtors" initialView="aging" />
                }
              />
              <Route
                path="/accounting/creditors"
                element={
                  <OutstandingPage key="creditors" side="creditors" initialView="aging" />
                }
              />
              <Route
                path="/accounting/receivables"
                element={
                  <OutstandingPage
                    key="receivables"
                    side="debtors"
                    headingKey="nav.receivables"
                  />
                }
              />
              <Route
                path="/accounting/payables"
                element={
                  <OutstandingPage
                    key="payables"
                    side="creditors"
                    headingKey="nav.payables"
                  />
                }
              />
              <Route path="/accounting/tax-returns" element={<TaxReturnsPage />} />
              <Route path="/settings/menu" element={<MenuAdministrationPage />} />
              <Route path="/settings/users" element={<UsersPage />} />
              <Route path="/settings/roles" element={<RolesPage />} />
              <Route element={<Allowed right="platform:firm:delete" />}>
                <Route path="/settings/data" element={<DataResetPage />} />
              </Route>
              <Route element={<Allowed right="platform:firm:edit" />}>
                <Route path="/settings/import" element={<ImportPage />} />
              </Route>
              <Route path="/settings/printing" element={<PrintSettingsPage />} />
              <Route path="/settings/print-templates" element={<PrintTemplatesPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/accounting/ledgers" element={<LedgersPage />} />
              <Route path="/accounting/employees" element={<EmployeesPage />} />
              <Route path="/sales/agents" element={<AgentsPage />} />
              <Route
                path="/masters/online-payment-types"
                element={<OnlinePaymentTypesPage />}
              />
              <Route path="/sales/countries" element={<CountriesPage />} />
              <Route path="/sales/territories" element={<TerritoriesPage />} />
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/sales/invoices" element={<SalesPage />} />
              <Route element={<Allowed right="sales:pos:view" />}>
                <Route path="/sales/pos" element={<PosPage />} />
              </Route>
              <Route path="/sales/returns" element={<SalesReturnsPage />} />
              <Route path="/sales/customers" element={<CustomersPage />} />
              <Route path="/purchase/invoices" element={<PurchasePage />} />
              {/*
                Purchase returns get their own route rather than a Kind dropdown on
                the purchases screen, and the two order screens get the routes the
                seeded menu has been pointing at since the orders module was
                written — before these lines existed, both fell through the
                catch-all below and landed on the trial balance.
              */}
              <Route path="/purchase/returns" element={<PurchaseReturnsPage />} />
              <Route path="/purchase/orders" element={<PurchaseOrdersPage />} />
              <Route path="/sales/orders" element={<SalesOrdersPage />} />
              <Route path="/sales/quotations" element={<SalesQuotationsPage />} />
              <Route path="/purchase/suppliers" element={<SuppliersPage />} />
              <Route path="/inventory/products" element={<ProductsPage />} />
              <Route path="/inventory/tax-rates" element={<TaxRatesPage />} />
              <Route path="/inventory/stock" element={<StockOperationsPage />} />
              <Route path="/inventory/stock-transfers" element={<StockTransfersPage />} />
              <Route element={<Allowed right="inventory:stock-adjustment:view" />}>
                <Route
                  path="/inventory/stock-adjustment"
                  element={<StockAdjustmentPage />}
                />
              </Route>
              <Route path="/inventory/damaged-stock" element={<DamagedStockPage />} />
              <Route path="/sales/delivery-notes" element={<DeliveryNotesPage />} />
              <Route path="/inventory/boms" element={<BomsPage />} />
              <Route path="/inventory/production" element={<ProductionPage />} />
              <Route path="/inventory/stock-register" element={<StockRegisterPage />} />
              <Route path="/inventory/stock-aging" element={<StockAgingPage />} />
              <Route path="/inventory/stock-summary" element={<StockSummaryPage />} />
              <Route path="/inventory/product-history" element={<ProductHistoryPage />} />
              <Route path="/reports/sales" element={<SalesReportPage />} />
              <Route path="/reports/purchases" element={<PurchaseReportPage />} />
              <Route path="/reports/profit" element={<ProfitReportPage />} />
              <Route path="/service/sales" element={<ServiceSalesPage />} />
              <Route element={<Allowed right="service:job-card:create" />}>
                <Route path="/service/sales/new" element={<ServiceSaleEntryPage />} />
              </Route>
              <Route
                path="/service/sales/:jobCardId"
                element={<ServiceSaleEntryPage />}
              />
              <Route path="/service/job-cards" element={<JobCardsPage />} />
              <Route path="/service/rmas" element={<RmasPage />} />
              <Route path="/settings/audit-log" element={<AuditLogPage />} />
              <Route path="/settings/approvals" element={<ApprovalsPage />} />
              <Route path="/purchase/receipt-notes" element={<ReceiptNotesPage />} />
              <Route path="/inventory/opening-stock" element={<OpeningStockPage />} />
              <Route path="/inventory/valuation" element={<StockValuationPage />} />
              <Route path="/inventory/stock-ledger" element={<StockLedgerPage />} />
              <Route path="/inventory/item-movement" element={<ItemMovementPage />} />
              <Route path="/inventory/batch-stock" element={<BatchStockPage />} />
              <Route path="/inventory/batch-profit" element={<BatchProfitPage />} />
              <Route path="/inventory/expiry" element={<ExpiryReportPage />} />
              <Route path="/inventory/serials" element={<SerialStockPage />} />
              <Route path="/inventory/units" element={<UnitsPage />} />
              <Route path="/inventory/categories" element={<CategoriesPage />} />
              <Route path="/inventory/brands" element={<BrandsPage />} />
              <Route path="/inventory/warehouses" element={<WarehousesPage />} />
              <Route
                path="/accounting/post-dated-cheques"
                element={<PostDatedChequesPage />}
              />
              <Route
                path="/accounting/cheque-calendar"
                element={<ChequeCalendarPage />}
              />
              <Route
                path="/accounting/cheque-register"
                element={<ChequeRegisterPage />}
              />
              <Route path="*" element={<HomeRedirect />} />
            </>
          )}
        </Route>
      </Routes>
    </Suspense>
  );
}
