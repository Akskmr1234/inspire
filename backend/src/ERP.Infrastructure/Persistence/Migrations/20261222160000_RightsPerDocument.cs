using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ERP.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// Gives existing roles the rights that are now checked for work they already do.
    /// </summary>
    [DbContext(typeof(ErpDbContext))]
    [Migration("20261222160000_RightsPerDocument")]
    public partial class RightsPerDocument : Migration
    {
        /// <summary>
        /// Adds the rights not in the catalogue yet, carries each role's rights over to the
        /// ones split out of them, and points the menu at those.
        /// </summary>
        /// <remarks>
        /// <para>
        /// Returns, quotations, delivery notes, receipt notes, production and bills of
        /// materials had rights of their own in the role editor that nothing checked: each was
        /// done under the invoice's, the order's, the stock adjustment's or the product's. Now
        /// that they are checked, a role that could do the work before holds the right it is
        /// done under, so nobody finds something they do every day refused. What a company
        /// does not want a role to do, it can now untick.
        /// </para>
        /// <para>
        /// Print and Export are the same: any list that could be seen could be printed and
        /// exported, so every role that sees one keeps both until somebody takes them away.
        /// </para>
        /// <para>
        /// Only adds: no right is taken from any role, a role that holds everything is left as
        /// it is, and a menu entry whose right a company changed keeps theirs. Tenant by
        /// tenant, as roles and menus are behind row-level security. A firm's own database has
        /// its menu and no roles.
        /// </para>
        /// </remarks>
        public const string CarryOver = """
            INSERT INTO permissions (id, module, resource, verb, code, description)
            SELECT gen_random_uuid(), wanted.module, wanted.resource, wanted.verb, wanted.code, wanted.description
            FROM (VALUES
                ('platform', 'firm', 1, 'platform:firm:view', 'View Firms, importing into them (edit) and erasing their data (delete)'),
                ('platform', 'firm', 2, 'platform:firm:create', 'Create Firms, importing into them (edit) and erasing their data (delete)'),
                ('platform', 'firm', 3, 'platform:firm:edit', 'Edit Firms, importing into them (edit) and erasing their data (delete)'),
                ('platform', 'firm', 4, 'platform:firm:delete', 'Delete Firms, importing into them (edit) and erasing their data (delete)'),
                ('platform', 'branch', 1, 'platform:branch:view', 'View Branches'),
                ('platform', 'branch', 2, 'platform:branch:create', 'Create Branches'),
                ('platform', 'branch', 3, 'platform:branch:edit', 'Edit Branches'),
                ('platform', 'financial-year', 2, 'platform:financial-year:create', 'Create Financial years'),
                ('platform', 'financial-year', 3, 'platform:financial-year:edit', 'Edit Financial years'),
                ('platform', 'user', 1, 'platform:user:view', 'View Users'),
                ('platform', 'user', 2, 'platform:user:create', 'Create Users'),
                ('platform', 'user', 3, 'platform:user:edit', 'Edit Users'),
                ('platform', 'role', 1, 'platform:role:view', 'View Roles and what they may do'),
                ('platform', 'role', 2, 'platform:role:create', 'Create Roles and what they may do'),
                ('platform', 'role', 3, 'platform:role:edit', 'Edit Roles and what they may do'),
                ('platform', 'role', 4, 'platform:role:delete', 'Delete Roles and what they may do'),
                ('platform', 'menu', 1, 'platform:menu:view', 'View The menu'),
                ('platform', 'menu', 2, 'platform:menu:create', 'Create The menu'),
                ('platform', 'menu', 3, 'platform:menu:edit', 'Edit The menu'),
                ('platform', 'menu', 4, 'platform:menu:delete', 'Delete The menu'),
                ('platform', 'setting', 3, 'platform:setting:edit', 'Edit Settings, which everybody may read'),
                ('platform', 'audit-log', 1, 'platform:audit-log:view', 'View The audit trail'),
                ('platform', 'audit-log', 6, 'platform:audit-log:print', 'Print The audit trail'),
                ('platform', 'audit-log', 7, 'platform:audit-log:export', 'Export The audit trail'),
                ('platform', 'numbering-series', 3, 'platform:numbering-series:edit', 'Edit Document numbering'),
                ('accounting', 'account-group', 2, 'accounting:account-group:create', 'Create Account groups'),
                ('accounting', 'account-group', 3, 'accounting:account-group:edit', 'Edit Account groups'),
                ('accounting', 'ledger', 1, 'accounting:ledger:view', 'View Ledgers, employees, agents and the chart of accounts'),
                ('accounting', 'ledger', 2, 'accounting:ledger:create', 'Create Ledgers, employees, agents and the chart of accounts'),
                ('accounting', 'ledger', 3, 'accounting:ledger:edit', 'Edit Ledgers, employees, agents and the chart of accounts'),
                ('accounting', 'ledger', 6, 'accounting:ledger:print', 'Print Ledgers, employees, agents and the chart of accounts'),
                ('accounting', 'ledger', 7, 'accounting:ledger:export', 'Export Ledgers, employees, agents and the chart of accounts'),
                ('accounting', 'additional-ledger', 2, 'accounting:additional-ledger:create', 'Create Additional charges on documents: adding, changing and removing them'),
                ('accounting', 'voucher', 1, 'accounting:voucher:view', 'View Receipts, payments, journals, and contras'),
                ('accounting', 'voucher', 2, 'accounting:voucher:create', 'Create Receipts, payments, journals, and contras'),
                ('accounting', 'voucher', 3, 'accounting:voucher:edit', 'Edit Receipts, payments, journals, and contras'),
                ('accounting', 'voucher', 4, 'accounting:voucher:delete', 'Delete Receipts, payments, journals, and contras'),
                ('accounting', 'voucher', 5, 'accounting:voucher:approve', 'Approve Receipts, payments, journals, and contras'),
                ('accounting', 'voucher', 6, 'accounting:voucher:print', 'Print Receipts, payments, journals, and contras'),
                ('accounting', 'voucher', 7, 'accounting:voucher:export', 'Export Receipts, payments, journals, and contras'),
                ('accounting', 'cheque', 3, 'accounting:cheque:edit', 'Edit Cheques: depositing, clearing, bouncing and stopping them'),
                ('accounting', 'report', 1, 'accounting:report:view', 'View Accounting reports, with cost and profit'),
                ('accounting', 'report', 6, 'accounting:report:print', 'Print Accounting reports, with cost and profit'),
                ('accounting', 'report', 7, 'accounting:report:export', 'Export Accounting reports, with cost and profit'),
                ('inventory', 'product', 1, 'inventory:product:view', 'View Products and tax rates'),
                ('inventory', 'product', 2, 'inventory:product:create', 'Create Products and tax rates'),
                ('inventory', 'product', 3, 'inventory:product:edit', 'Edit Products and tax rates'),
                ('inventory', 'product', 6, 'inventory:product:print', 'Print Products and tax rates'),
                ('inventory', 'product', 7, 'inventory:product:export', 'Export Products and tax rates'),
                ('inventory', 'category', 1, 'inventory:category:view', 'View Categories, sub-classes, and brands'),
                ('inventory', 'category', 2, 'inventory:category:create', 'Create Categories, sub-classes, and brands'),
                ('inventory', 'category', 3, 'inventory:category:edit', 'Edit Categories, sub-classes, and brands'),
                ('inventory', 'category', 6, 'inventory:category:print', 'Print Categories, sub-classes, and brands'),
                ('inventory', 'category', 7, 'inventory:category:export', 'Export Categories, sub-classes, and brands'),
                ('inventory', 'unit', 1, 'inventory:unit:view', 'View Units of measurement'),
                ('inventory', 'unit', 2, 'inventory:unit:create', 'Create Units of measurement'),
                ('inventory', 'unit', 3, 'inventory:unit:edit', 'Edit Units of measurement'),
                ('inventory', 'unit', 6, 'inventory:unit:print', 'Print Units of measurement'),
                ('inventory', 'unit', 7, 'inventory:unit:export', 'Export Units of measurement'),
                ('inventory', 'warehouse', 1, 'inventory:warehouse:view', 'View Warehouses'),
                ('inventory', 'warehouse', 2, 'inventory:warehouse:create', 'Create Warehouses'),
                ('inventory', 'warehouse', 3, 'inventory:warehouse:edit', 'Edit Warehouses'),
                ('inventory', 'warehouse', 6, 'inventory:warehouse:print', 'Print Warehouses'),
                ('inventory', 'warehouse', 7, 'inventory:warehouse:export', 'Export Warehouses'),
                ('inventory', 'batch', 3, 'inventory:batch:edit', 'Edit Batches: correcting their dates and selling rates'),
                ('inventory', 'serial-number', 1, 'inventory:serial-number:view', 'View The register of serial numbers'),
                ('inventory', 'serial-number', 6, 'inventory:serial-number:print', 'Print The register of serial numbers'),
                ('inventory', 'serial-number', 7, 'inventory:serial-number:export', 'Export The register of serial numbers'),
                ('inventory', 'stock-adjustment', 1, 'inventory:stock-adjustment:view', 'View Opening stock, receipts, issues, adjustments, counts and damaged stock'),
                ('inventory', 'stock-adjustment', 2, 'inventory:stock-adjustment:create', 'Create Opening stock, receipts, issues, adjustments, counts and damaged stock'),
                ('inventory', 'stock-adjustment', 4, 'inventory:stock-adjustment:delete', 'Delete Opening stock, receipts, issues, adjustments, counts and damaged stock'),
                ('inventory', 'stock-adjustment', 5, 'inventory:stock-adjustment:approve', 'Approve Opening stock, receipts, issues, adjustments, counts and damaged stock'),
                ('inventory', 'stock-adjustment', 6, 'inventory:stock-adjustment:print', 'Print Opening stock, receipts, issues, adjustments, counts and damaged stock'),
                ('inventory', 'stock-adjustment', 7, 'inventory:stock-adjustment:export', 'Export Opening stock, receipts, issues, adjustments, counts and damaged stock'),
                ('inventory', 'stock-transfer', 1, 'inventory:stock-transfer:view', 'View Stock transfer requests between locations'),
                ('inventory', 'stock-transfer', 2, 'inventory:stock-transfer:create', 'Create Stock transfer requests between locations'),
                ('inventory', 'stock-transfer', 3, 'inventory:stock-transfer:edit', 'Edit Stock transfer requests between locations'),
                ('inventory', 'stock-transfer', 4, 'inventory:stock-transfer:delete', 'Delete Stock transfer requests between locations'),
                ('inventory', 'stock-transfer', 5, 'inventory:stock-transfer:approve', 'Approve Stock transfer requests between locations'),
                ('inventory', 'stock-transfer', 6, 'inventory:stock-transfer:print', 'Print Stock transfer requests between locations'),
                ('inventory', 'stock-transfer', 7, 'inventory:stock-transfer:export', 'Export Stock transfer requests between locations'),
                ('inventory', 'report', 1, 'inventory:report:view', 'View Inventory reports, with cost'),
                ('inventory', 'report', 6, 'inventory:report:print', 'Print Inventory reports, with cost'),
                ('inventory', 'report', 7, 'inventory:report:export', 'Export Inventory reports, with cost'),
                ('sales', 'quotation', 1, 'sales:quotation:view', 'View Sales quotations'),
                ('sales', 'quotation', 2, 'sales:quotation:create', 'Create Sales quotations'),
                ('sales', 'quotation', 3, 'sales:quotation:edit', 'Edit Sales quotations'),
                ('sales', 'quotation', 4, 'sales:quotation:delete', 'Delete Sales quotations'),
                ('sales', 'quotation', 6, 'sales:quotation:print', 'Print Sales quotations'),
                ('sales', 'quotation', 7, 'sales:quotation:export', 'Export Sales quotations'),
                ('sales', 'order', 1, 'sales:order:view', 'View Sales orders'),
                ('sales', 'order', 2, 'sales:order:create', 'Create Sales orders'),
                ('sales', 'order', 3, 'sales:order:edit', 'Edit Sales orders'),
                ('sales', 'order', 4, 'sales:order:delete', 'Delete Sales orders'),
                ('sales', 'order', 6, 'sales:order:print', 'Print Sales orders'),
                ('sales', 'order', 7, 'sales:order:export', 'Export Sales orders'),
                ('sales', 'delivery-note', 1, 'sales:delivery-note:view', 'View Delivery notes'),
                ('sales', 'delivery-note', 2, 'sales:delivery-note:create', 'Create Delivery notes'),
                ('sales', 'delivery-note', 4, 'sales:delivery-note:delete', 'Delete Delivery notes'),
                ('sales', 'delivery-note', 5, 'sales:delivery-note:approve', 'Approve Delivery notes'),
                ('sales', 'delivery-note', 6, 'sales:delivery-note:print', 'Print Delivery notes'),
                ('sales', 'delivery-note', 7, 'sales:delivery-note:export', 'Export Delivery notes'),
                ('sales', 'invoice', 1, 'sales:invoice:view', 'View Sales invoices'),
                ('sales', 'invoice', 2, 'sales:invoice:create', 'Create Sales invoices'),
                ('sales', 'invoice', 3, 'sales:invoice:edit', 'Edit Sales invoices'),
                ('sales', 'invoice', 4, 'sales:invoice:delete', 'Delete Sales invoices'),
                ('sales', 'invoice', 5, 'sales:invoice:approve', 'Approve Sales invoices'),
                ('sales', 'invoice', 6, 'sales:invoice:print', 'Print Sales invoices'),
                ('sales', 'invoice', 7, 'sales:invoice:export', 'Export Sales invoices'),
                ('sales', 'return', 1, 'sales:return:view', 'View Sales returns'),
                ('sales', 'return', 2, 'sales:return:create', 'Create Sales returns'),
                ('sales', 'return', 3, 'sales:return:edit', 'Edit Sales returns'),
                ('sales', 'return', 4, 'sales:return:delete', 'Delete Sales returns'),
                ('sales', 'return', 6, 'sales:return:print', 'Print Sales returns'),
                ('sales', 'return', 7, 'sales:return:export', 'Export Sales returns'),
                ('sales', 'customer', 1, 'sales:customer:view', 'View Customers, countries, areas and routes'),
                ('sales', 'customer', 2, 'sales:customer:create', 'Create Customers, countries, areas and routes'),
                ('sales', 'customer', 3, 'sales:customer:edit', 'Edit Customers, countries, areas and routes'),
                ('sales', 'customer', 6, 'sales:customer:print', 'Print Customers, countries, areas and routes'),
                ('sales', 'customer', 7, 'sales:customer:export', 'Export Customers, countries, areas and routes'),
                ('sales', 'report', 1, 'sales:report:view', 'View The sales report'),
                ('sales', 'report', 6, 'sales:report:print', 'Print The sales report'),
                ('sales', 'report', 7, 'sales:report:export', 'Export The sales report'),
                ('sales', 'all-documents', 1, 'sales:all-documents:view', 'View Sales documents other users entered; without it a user sees only their own'),
                ('sales', 'pos', 1, 'sales:pos:view', 'View Point of sale: open the counter (view), open and close one''s own shift (create), close the day (approve)'),
                ('sales', 'pos', 2, 'sales:pos:create', 'Create Point of sale: open the counter (view), open and close one''s own shift (create), close the day (approve)'),
                ('sales', 'pos', 5, 'sales:pos:approve', 'Approve Point of sale: open the counter (view), open and close one''s own shift (create), close the day (approve)'),
                ('purchase', 'order', 1, 'purchase:order:view', 'View Purchase orders'),
                ('purchase', 'order', 2, 'purchase:order:create', 'Create Purchase orders'),
                ('purchase', 'order', 3, 'purchase:order:edit', 'Edit Purchase orders'),
                ('purchase', 'order', 4, 'purchase:order:delete', 'Delete Purchase orders'),
                ('purchase', 'order', 6, 'purchase:order:print', 'Print Purchase orders'),
                ('purchase', 'order', 7, 'purchase:order:export', 'Export Purchase orders'),
                ('purchase', 'goods-receipt', 1, 'purchase:goods-receipt:view', 'View Receipt notes'),
                ('purchase', 'goods-receipt', 2, 'purchase:goods-receipt:create', 'Create Receipt notes'),
                ('purchase', 'goods-receipt', 4, 'purchase:goods-receipt:delete', 'Delete Receipt notes'),
                ('purchase', 'goods-receipt', 5, 'purchase:goods-receipt:approve', 'Approve Receipt notes'),
                ('purchase', 'goods-receipt', 6, 'purchase:goods-receipt:print', 'Print Receipt notes'),
                ('purchase', 'goods-receipt', 7, 'purchase:goods-receipt:export', 'Export Receipt notes'),
                ('purchase', 'invoice', 1, 'purchase:invoice:view', 'View Purchase invoices'),
                ('purchase', 'invoice', 2, 'purchase:invoice:create', 'Create Purchase invoices'),
                ('purchase', 'invoice', 3, 'purchase:invoice:edit', 'Edit Purchase invoices'),
                ('purchase', 'invoice', 4, 'purchase:invoice:delete', 'Delete Purchase invoices'),
                ('purchase', 'invoice', 5, 'purchase:invoice:approve', 'Approve Purchase invoices'),
                ('purchase', 'invoice', 6, 'purchase:invoice:print', 'Print Purchase invoices'),
                ('purchase', 'invoice', 7, 'purchase:invoice:export', 'Export Purchase invoices'),
                ('purchase', 'return', 1, 'purchase:return:view', 'View Purchase returns'),
                ('purchase', 'return', 2, 'purchase:return:create', 'Create Purchase returns'),
                ('purchase', 'return', 3, 'purchase:return:edit', 'Edit Purchase returns'),
                ('purchase', 'return', 4, 'purchase:return:delete', 'Delete Purchase returns'),
                ('purchase', 'return', 6, 'purchase:return:print', 'Print Purchase returns'),
                ('purchase', 'return', 7, 'purchase:return:export', 'Export Purchase returns'),
                ('purchase', 'supplier', 1, 'purchase:supplier:view', 'View Suppliers'),
                ('purchase', 'supplier', 2, 'purchase:supplier:create', 'Create Suppliers'),
                ('purchase', 'supplier', 3, 'purchase:supplier:edit', 'Edit Suppliers'),
                ('purchase', 'supplier', 6, 'purchase:supplier:print', 'Print Suppliers'),
                ('purchase', 'supplier', 7, 'purchase:supplier:export', 'Export Suppliers'),
                ('purchase', 'report', 1, 'purchase:report:view', 'View The purchase report'),
                ('purchase', 'report', 6, 'purchase:report:print', 'Print The purchase report'),
                ('purchase', 'report', 7, 'purchase:report:export', 'Export The purchase report'),
                ('manufacturing', 'bom', 1, 'manufacturing:bom:view', 'View Bills of materials'),
                ('manufacturing', 'bom', 2, 'manufacturing:bom:create', 'Create Bills of materials'),
                ('manufacturing', 'bom', 3, 'manufacturing:bom:edit', 'Edit Bills of materials'),
                ('manufacturing', 'bom', 6, 'manufacturing:bom:print', 'Print Bills of materials'),
                ('manufacturing', 'bom', 7, 'manufacturing:bom:export', 'Export Bills of materials'),
                ('manufacturing', 'production', 1, 'manufacturing:production:view', 'View Production entries'),
                ('manufacturing', 'production', 2, 'manufacturing:production:create', 'Create Production entries'),
                ('manufacturing', 'production', 4, 'manufacturing:production:delete', 'Delete Production entries'),
                ('manufacturing', 'production', 5, 'manufacturing:production:approve', 'Approve Production entries'),
                ('manufacturing', 'production', 6, 'manufacturing:production:print', 'Print Production entries'),
                ('manufacturing', 'production', 7, 'manufacturing:production:export', 'Export Production entries'),
                ('service', 'job-card', 1, 'service:job-card:view', 'View Service job cards'),
                ('service', 'job-card', 2, 'service:job-card:create', 'Create Service job cards'),
                ('service', 'job-card', 3, 'service:job-card:edit', 'Edit Service job cards'),
                ('service', 'job-card', 4, 'service:job-card:delete', 'Delete Service job cards'),
                ('service', 'job-card', 6, 'service:job-card:print', 'Print Service job cards'),
                ('service', 'job-card', 7, 'service:job-card:export', 'Export Service job cards'),
                ('service', 'rma', 1, 'service:rma:view', 'View Return merchandise authorisations'),
                ('service', 'rma', 2, 'service:rma:create', 'Create Return merchandise authorisations'),
                ('service', 'rma', 3, 'service:rma:edit', 'Edit Return merchandise authorisations'),
                ('service', 'rma', 4, 'service:rma:delete', 'Delete Return merchandise authorisations'),
                ('service', 'rma', 5, 'service:rma:approve', 'Approve Return merchandise authorisations'),
                ('service', 'rma', 6, 'service:rma:print', 'Print Return merchandise authorisations'),
                ('service', 'rma', 7, 'service:rma:export', 'Export Return merchandise authorisations'),
                ('reporting', 'dashboard', 2, 'reporting:dashboard:create', 'Create Dashboards everybody sees: arranging and removing them'),
                ('reporting', 'dashboard', 4, 'reporting:dashboard:delete', 'Delete Dashboards everybody sees: arranging and removing them'),
                ('printing', 'template', 1, 'printing:template:view', 'View Print layouts'),
                ('printing', 'template', 3, 'printing:template:edit', 'Edit Print layouts')
            ) AS wanted (module, resource, verb, code, description)
            WHERE NOT EXISTS (SELECT 1 FROM permissions held WHERE held.code = wanted.code);

            DO $$
            DECLARE
                tenant record;
            BEGIN
                FOR tenant IN SELECT id FROM tenants LOOP
                    PERFORM set_config('app.current_tenant', tenant.id::text, true);

                    -- The rights split out of another, for whoever holds that one.
                    INSERT INTO role_permissions (role_id, permission_id, tenant_id)
                    SELECT DISTINCT role.id, given.id, role.tenant_id
                    FROM (VALUES
                        ('sales:invoice:view', 'sales:return:view'),
                        ('sales:invoice:create', 'sales:return:create'),
                        ('sales:invoice:edit', 'sales:return:edit'),
                        ('sales:invoice:delete', 'sales:return:delete'),
                        ('sales:order:view', 'sales:quotation:view'),
                        ('sales:order:create', 'sales:quotation:create'),
                        ('sales:order:edit', 'sales:quotation:edit'),
                        ('sales:order:delete', 'sales:quotation:delete'),
                        ('purchase:invoice:view', 'purchase:return:view'),
                        ('purchase:invoice:create', 'purchase:return:create'),
                        ('purchase:invoice:edit', 'purchase:return:edit'),
                        ('purchase:invoice:delete', 'purchase:return:delete'),
                        ('inventory:stock-adjustment:view', 'sales:delivery-note:view'),
                        ('inventory:stock-adjustment:create', 'sales:delivery-note:create'),
                        ('inventory:stock-adjustment:delete', 'sales:delivery-note:delete'),
                        ('inventory:stock-adjustment:approve', 'sales:delivery-note:approve'),
                        ('inventory:stock-adjustment:view', 'purchase:goods-receipt:view'),
                        ('inventory:stock-adjustment:create', 'purchase:goods-receipt:create'),
                        ('inventory:stock-adjustment:delete', 'purchase:goods-receipt:delete'),
                        ('inventory:stock-adjustment:approve', 'purchase:goods-receipt:approve'),
                        ('inventory:stock-adjustment:view', 'manufacturing:production:view'),
                        ('inventory:stock-adjustment:create', 'manufacturing:production:create'),
                        ('inventory:stock-adjustment:delete', 'manufacturing:production:delete'),
                        ('inventory:stock-adjustment:approve', 'manufacturing:production:approve'),
                        ('inventory:product:view', 'manufacturing:bom:view'),
                        ('inventory:product:create', 'manufacturing:bom:create'),
                        ('inventory:product:edit', 'manufacturing:bom:edit'),
                        ('accounting:ledger:create', 'accounting:account-group:create'),
                        ('accounting:ledger:edit', 'accounting:account-group:edit'),
                        ('inventory:stock-adjustment:edit', 'inventory:batch:edit'),
                        ('inventory:stock-adjustment:view', 'inventory:serial-number:view'),
                        ('inventory:report:view', 'inventory:serial-number:view'),
                        ('inventory:category:edit', 'inventory:unit:edit'),
                        ('inventory:category:edit', 'inventory:warehouse:edit'),
                        ('accounting:report:view', 'sales:report:view'),
                        ('accounting:report:view', 'purchase:report:view'),
                        ('accounting:voucher:create', 'accounting:voucher:view'),
                        ('platform:firm:edit', 'platform:branch:create'),
                        ('platform:firm:edit', 'platform:branch:edit'),
                        ('platform:setting:edit', 'platform:financial-year:create'),
                        ('platform:setting:edit', 'platform:financial-year:edit'),
                        ('platform:setting:view', 'printing:template:view'),
                        ('platform:setting:edit', 'printing:template:edit')
                    ) AS split (held_code, given_code)
                    JOIN permissions held ON held.code = split.held_code
                    JOIN permissions given ON given.code = split.given_code
                    JOIN role_permissions link ON link.permission_id = held.id
                    JOIN roles role ON role.id = link.role_id
                    WHERE role.is_deleted = false
                      AND role.grants_all_permissions = false
                    ON CONFLICT DO NOTHING;

                    -- Print and Export, for whoever sees what there is to print and export.
                    INSERT INTO role_permissions (role_id, permission_id, tenant_id)
                    SELECT DISTINCT role.id, given.id, role.tenant_id
                    FROM (VALUES
                        ('platform:audit-log'),
                        ('accounting:ledger'),
                        ('accounting:voucher'),
                        ('accounting:report'),
                        ('inventory:product'),
                        ('inventory:category'),
                        ('inventory:unit'),
                        ('inventory:warehouse'),
                        ('inventory:serial-number'),
                        ('inventory:stock-adjustment'),
                        ('inventory:stock-transfer'),
                        ('inventory:report'),
                        ('sales:quotation'),
                        ('sales:order'),
                        ('sales:delivery-note'),
                        ('sales:invoice'),
                        ('sales:return'),
                        ('sales:customer'),
                        ('sales:report'),
                        ('purchase:order'),
                        ('purchase:goods-receipt'),
                        ('purchase:invoice'),
                        ('purchase:return'),
                        ('purchase:supplier'),
                        ('purchase:report'),
                        ('manufacturing:bom'),
                        ('manufacturing:production'),
                        ('service:job-card'),
                        ('service:rma')
                    ) AS listed (what)
                    JOIN permissions held ON held.code = listed.what || ':view'
                    JOIN permissions given ON given.code IN (listed.what || ':print', listed.what || ':export')
                    JOIN role_permissions link ON link.permission_id = held.id
                    JOIN roles role ON role.id = link.role_id
                    WHERE role.is_deleted = false
                      AND role.grants_all_permissions = false
                    ON CONFLICT DO NOTHING;

                    -- The menu, where the company has not chosen a right of its own.
                    UPDATE menu_items AS item
                    SET required_permission = changed.now_code
                    FROM (VALUES
                        ('transactions.sales-quotations', 'sales:order:view', 'sales:quotation:view'),
                        ('transactions.delivery-notes', 'inventory:stock-adjustment:view', 'sales:delivery-note:view'),
                        ('transactions.sales-returns', 'sales:invoice:view', 'sales:return:view'),
                        ('transactions.receipt-notes', 'inventory:stock-adjustment:view', 'purchase:goods-receipt:view'),
                        ('transactions.purchase-returns', 'purchase:invoice:view', 'purchase:return:view'),
                        ('transactions.production', 'inventory:stock-adjustment:view', 'manufacturing:production:view'),
                        ('transactions.receipts', 'accounting:voucher:create', 'accounting:voucher:view'),
                        ('transactions.payments', 'accounting:voucher:create', 'accounting:voucher:view'),
                        ('transactions.voucher-entry', 'accounting:voucher:create', 'accounting:voucher:view'),
                        ('masters.boms', 'inventory:product:view', 'manufacturing:bom:view'),
                        ('reports.sales', 'accounting:report:view', 'sales:report:view'),
                        ('reports.purchases', 'accounting:report:view', 'purchase:report:view'),
                        ('inventory-reports.serials', 'inventory:report:view', 'inventory:serial-number:view'),
                        ('settings.printing', 'platform:setting:view', 'printing:template:view')
                    ) AS changed (code, was_code, now_code)
                    WHERE item.code = changed.code
                      AND item.required_permission = changed.was_code;
                END LOOP;

                PERFORM set_config('app.current_tenant', '', true);
            END $$;
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(CarryOver);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Left in place: an earlier build checks none of these rights, and its screens
            // open for whoever holds the ones they were split from.
        }
    }
}
