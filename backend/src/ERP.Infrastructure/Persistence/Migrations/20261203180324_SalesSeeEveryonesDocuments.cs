using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ERP.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class SalesSeeEveryonesDocuments : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Seeing the sales documents other users entered is now a permission of its
            // own: without it a user sees only the quotations, orders, invoices and
            // returns they entered. Every role keeps what it saw before - except the
            // Sales Executive, the salesman, who from now on sees his own counter's
            // documents only. A firm's own salesman roles are left to its administrator
            // to untick, under Roles and menus.
            //
            // The permission is added here rather than left to the next start's seeding,
            // so the roles can be given it in the same step. Tenant by tenant, as the
            // grants are behind row-level security.
            migrationBuilder.Sql("""
                INSERT INTO permissions (id, module, resource, verb, code, description)
                SELECT gen_random_uuid(), 'sales', 'all-documents', 1, 'sales:all-documents:view',
                       'Sales documents other users entered; without it a user sees only their own'
                WHERE NOT EXISTS (
                    SELECT 1 FROM permissions WHERE code = 'sales:all-documents:view');

                DO $$
                DECLARE
                    tenant record;
                    see_all uuid;
                BEGIN
                    SELECT id INTO see_all FROM permissions WHERE code = 'sales:all-documents:view';

                    FOR tenant IN SELECT id FROM tenants LOOP
                        PERFORM set_config('app.current_tenant', tenant.id::text, true);

                        INSERT INTO role_permissions (role_id, permission_id, tenant_id)
                        SELECT role.id, see_all, role.tenant_id
                        FROM roles AS role
                        WHERE role.grants_all_permissions = false
                          AND role.is_deleted = false
                          AND role.name <> 'Sales Executive'
                        ON CONFLICT DO NOTHING;
                    END LOOP;

                    PERFORM set_config('app.current_tenant', '', true);
                END $$;
                """);

            // And the salesman can raise a bill at all. The built-in Sales Executive was
            // never given the godowns a bill leaves from or the cash and bank accounts a
            // payment goes into, so its entry windows came up with no warehouse to choose
            // and would not save; and a role seeded before the point of sale existed has
            // no way into the counter. Read access to both lists, and the counter - added
            // to the built-in role only, and only what it lacks.
            migrationBuilder.Sql("""
                DO $$
                DECLARE
                    tenant record;
                BEGIN
                    FOR tenant IN SELECT id FROM tenants LOOP
                        PERFORM set_config('app.current_tenant', tenant.id::text, true);

                        INSERT INTO role_permissions (role_id, permission_id, tenant_id)
                        SELECT role.id, permission.id, role.tenant_id
                        FROM roles AS role
                        CROSS JOIN permissions AS permission
                        WHERE role.name = 'Sales Executive'
                          AND role.is_system_role = true
                          AND role.is_deleted = false
                          AND permission.code IN (
                              'inventory:warehouse:view',
                              'accounting:ledger:view',
                              'sales:pos:view',
                              'sales:pos:create')
                        ON CONFLICT DO NOTHING;
                    END LOOP;

                    PERFORM set_config('app.current_tenant', '', true);
                END $$;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Everyone sees every sales document again, as before the permission existed.
            // The salesman's reads of the godowns, ledgers and counter stay: there is no
            // telling now which of them the role had already been given by hand.
            migrationBuilder.Sql("""
                DO $$
                DECLARE
                    tenant record;
                BEGIN
                    FOR tenant IN SELECT id FROM tenants LOOP
                        PERFORM set_config('app.current_tenant', tenant.id::text, true);

                        DELETE FROM role_permissions
                        WHERE permission_id IN (
                            SELECT id FROM permissions WHERE code = 'sales:all-documents:view');
                    END LOOP;

                    PERFORM set_config('app.current_tenant', '', true);
                END $$;

                DELETE FROM permissions WHERE code = 'sales:all-documents:view';
                """);
        }
    }
}
