using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ERP.Infrastructure.Persistence.Migrations
{
    /// <summary>Adds the POS Cashier role to every company: the point of sale and nothing else.</summary>
    [DbContext(typeof(ErpDbContext))]
    [Migration("20261210090000_PosCashierRole")]
    public partial class PosCashierRole : Migration
    {
        /// <summary>
        /// Makes sure the rights the role holds exist, then gives every company that has no
        /// role of that name the POS Cashier: those rights, and a menu of the point of sale.
        /// </summary>
        /// <remarks>
        /// <para>
        /// As the seed catalogue has it for a new company; an installation that seeded once
        /// and then turned seeding off gets it here. Tenant by tenant, as roles and their
        /// rights and menus are behind row-level security.
        /// </para>
        /// <para>
        /// A company that already has a role called POS Cashier keeps it as it is: it is
        /// somebody's, made or changed on purpose.
        /// </para>
        /// </remarks>
        public const string Add = """
            INSERT INTO permissions (id, module, resource, verb, code, description)
            SELECT gen_random_uuid(), wanted.module, wanted.resource, wanted.verb, wanted.code, wanted.description
            FROM (VALUES
                ('sales', 'pos', 1, 'sales:pos:view', 'View Point of sale: open the counter (view), open and close one''s own shift (create), close the day (approve)'),
                ('sales', 'pos', 2, 'sales:pos:create', 'Create Point of sale: open the counter (view), open and close one''s own shift (create), close the day (approve)'),
                ('sales', 'invoice', 1, 'sales:invoice:view', 'View Sales invoices'),
                ('sales', 'invoice', 2, 'sales:invoice:create', 'Create Sales invoices'),
                ('sales', 'invoice', 6, 'sales:invoice:print', 'Print Sales invoices'),
                ('sales', 'customer', 1, 'sales:customer:view', 'View Customers'),
                ('inventory', 'product', 1, 'inventory:product:view', 'View The product master'),
                ('inventory', 'batch', 1, 'inventory:batch:view', 'View Batches and expiry'),
                ('inventory', 'serial-number', 1, 'inventory:serial-number:view', 'View Serial numbers and warranties'),
                ('inventory', 'warehouse', 1, 'inventory:warehouse:view', 'View Warehouses, racks, and bins'),
                ('accounting', 'ledger', 1, 'accounting:ledger:view', 'View Ledgers and the chart of accounts')
            ) AS wanted (module, resource, verb, code, description)
            WHERE NOT EXISTS (SELECT 1 FROM permissions held WHERE held.code = wanted.code);

            DO $$
            DECLARE
                tenant record;
                cashier uuid;
            BEGIN
                FOR tenant IN SELECT id FROM tenants LOOP
                    PERFORM set_config('app.current_tenant', tenant.id::text, true);

                    IF NOT EXISTS (
                        SELECT 1 FROM roles
                        WHERE tenant_id = tenant.id AND name = 'POS Cashier' AND is_deleted = false)
                    THEN
                        cashier := gen_random_uuid();

                        INSERT INTO roles (
                            id, tenant_id, name, description, firm_id, is_system_role,
                            grants_all_permissions, is_deleted, restricts_menu, created_at_utc, created_by)
                        VALUES (
                            cashier, tenant.id, 'POS Cashier',
                            'The point of sale and nothing else: sells at the counter and opens and closes their own shift. Closing the day is a manager''s.',
                            NULL, true, false, false, true, now(), '00000000-0000-0000-0000-000000000000');

                        INSERT INTO role_permissions (role_id, permission_id, tenant_id)
                        SELECT cashier, permission.id, tenant.id
                        FROM permissions permission
                        WHERE permission.code IN (
                            'sales:pos:view', 'sales:pos:create',
                            'sales:invoice:view', 'sales:invoice:create', 'sales:invoice:print',
                            'sales:customer:view',
                            'inventory:product:view', 'inventory:batch:view',
                            'inventory:serial-number:view', 'inventory:warehouse:view',
                            'accounting:ledger:view');

                        INSERT INTO role_menus (role_id, menu_code, tenant_id)
                        VALUES (cashier, 'transactions.pos', tenant.id);
                    END IF;
                END LOOP;

                PERFORM set_config('app.current_tenant', '', true);
            END $$;
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(Add);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Left in place: people may already have been given the role, and taking it away
            // would leave them unable to sign in to anything.
        }
    }
}
