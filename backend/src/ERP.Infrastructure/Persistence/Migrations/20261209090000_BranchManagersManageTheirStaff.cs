using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ERP.Infrastructure.Persistence.Migrations
{
    /// <summary>The seeded Branch Manager adds and changes the people of their branches.</summary>
    [DbContext(typeof(ErpDbContext))]
    [Migration("20261209090000_BranchManagersManageTheirStaff")]
    public partial class BranchManagersManageTheirStaff : Migration
    {
        /// <summary>
        /// Gives every company's seeded Branch Manager role the right to add and change users,
        /// and to read the roles to give them.
        /// </summary>
        /// <remarks>
        /// <para>
        /// The seeded roles are set up once and then left as each company configured them, so
        /// the right a new installation's Branch Manager is given has to reach an existing one
        /// here. Only those three rights are added, only to the seeded role, and nothing it holds
        /// is taken away. What a Branch Manager may do with them is kept to the staff of their
        /// own branches by the user administration itself.
        /// </para>
        /// <para>
        /// Tenant by tenant, as roles are behind row-level security. Users and roles are the
        /// configuration database's alone; in a firm's own database there are none, and this
        /// finds nothing to do.
        /// </para>
        /// </remarks>
        public const string Grant = """
            DO $$
            DECLARE
                tenant record;
            BEGIN
                FOR tenant IN SELECT id FROM tenants LOOP
                    PERFORM set_config('app.current_tenant', tenant.id::text, true);

                    INSERT INTO role_permissions (role_id, permission_id, tenant_id)
                    SELECT role.id, permission.id, role.tenant_id
                    FROM roles role
                    CROSS JOIN permissions permission
                    WHERE role.is_system_role = true
                      AND role.is_deleted = false
                      AND role.grants_all_permissions = false
                      AND role.name = 'Branch Manager'
                      AND permission.code IN ('platform:user:create', 'platform:user:edit', 'platform:role:view')
                      AND NOT EXISTS (
                          SELECT 1 FROM role_permissions held
                          WHERE held.role_id = role.id AND held.permission_id = permission.id);
                END LOOP;

                PERFORM set_config('app.current_tenant', '', true);
            END $$;
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(Grant);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Left in place: an earlier build reads them as the rights they are, and a company
            // may since have come to rely on its Branch Managers adding their own staff.
        }
    }
}
