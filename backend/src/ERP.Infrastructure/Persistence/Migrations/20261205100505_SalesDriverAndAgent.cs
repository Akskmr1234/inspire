using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ERP.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class SalesDriverAndAgent : Migration
    {
        private const string SystemUser = "00000000-0000-0000-0000-00000000513e";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "agent_ledger_id",
                table: "sales_returns",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "driver_ledger_id",
                table: "sales_returns",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "agent_ledger_id",
                table: "sales_invoices",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "driver_ledger_id",
                table: "sales_invoices",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_sales_returns_agent_ledger_id",
                table: "sales_returns",
                column: "agent_ledger_id");

            migrationBuilder.CreateIndex(
                name: "IX_sales_returns_driver_ledger_id",
                table: "sales_returns",
                column: "driver_ledger_id");

            migrationBuilder.CreateIndex(
                name: "IX_sales_invoices_agent_ledger_id",
                table: "sales_invoices",
                column: "agent_ledger_id");

            migrationBuilder.CreateIndex(
                name: "IX_sales_invoices_driver_ledger_id",
                table: "sales_invoices",
                column: "driver_ledger_id");

            migrationBuilder.AddForeignKey(
                name: "FK_sales_invoices_ledgers_agent_ledger_id",
                table: "sales_invoices",
                column: "agent_ledger_id",
                principalTable: "ledgers",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_sales_invoices_ledgers_driver_ledger_id",
                table: "sales_invoices",
                column: "driver_ledger_id",
                principalTable: "ledgers",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_sales_returns_ledgers_agent_ledger_id",
                table: "sales_returns",
                column: "agent_ledger_id",
                principalTable: "ledgers",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_sales_returns_ledgers_driver_ledger_id",
                table: "sales_returns",
                column: "driver_ledger_id",
                principalTable: "ledgers",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            // The Agents master in every firm's menu, beside Employees under the same
            // heading: start-up seeding adds new menu entries to the first firm only.
            // A firm that has it already, or has no Employees entry to stand beside, is
            // left as it is.
            migrationBuilder.Sql($"""
                DO $$
                DECLARE
                    tenant record;
                BEGIN
                    FOR tenant IN SELECT id FROM tenants LOOP
                        PERFORM set_config('app.current_tenant', tenant.id::text, true);

                        UPDATE menu_items AS sibling
                        SET sort_order = sibling.sort_order + 1
                        FROM menu_items AS employees
                        WHERE employees.code = 'masters.employees'
                          AND sibling.firm_id = employees.firm_id
                          AND sibling.parent_id IS NOT DISTINCT FROM employees.parent_id
                          AND sibling.sort_order > employees.sort_order
                          AND NOT EXISTS (
                              SELECT 1 FROM menu_items AS agents
                              WHERE agents.firm_id = employees.firm_id
                                AND agents.code = 'masters.agents');

                        INSERT INTO menu_items (
                            id, tenant_id, firm_id, parent_id, code, label, label_arabic,
                            icon, route, module, sort_order, required_permission,
                            is_enabled, is_system, created_at_utc, created_by)
                        SELECT gen_random_uuid(), employees.tenant_id, employees.firm_id,
                               employees.parent_id, 'masters.agents', 'Agents', 'الوكلاء',
                               NULL, '/sales/agents', 'sales', employees.sort_order + 1,
                               'accounting:ledger:view', true, true, now(),
                               '{SystemUser}'::uuid
                        FROM menu_items AS employees
                        WHERE employees.code = 'masters.employees'
                          AND NOT EXISTS (
                              SELECT 1 FROM menu_items AS agents
                              WHERE agents.firm_id = employees.firm_id
                                AND agents.code = 'masters.agents');
                    END LOOP;

                    PERFORM set_config('app.current_tenant', '', true);
                END $$;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // The Agents entry goes with the master's sales fields; the firms' other
            // entries keep the order they have now.
            migrationBuilder.Sql("""
                DO $$
                DECLARE
                    tenant record;
                BEGIN
                    FOR tenant IN SELECT id FROM tenants LOOP
                        PERFORM set_config('app.current_tenant', tenant.id::text, true);
                        DELETE FROM menu_items WHERE code = 'masters.agents' AND is_system;
                    END LOOP;

                    PERFORM set_config('app.current_tenant', '', true);
                END $$;
                """);

            migrationBuilder.DropForeignKey(
                name: "FK_sales_invoices_ledgers_agent_ledger_id",
                table: "sales_invoices");

            migrationBuilder.DropForeignKey(
                name: "FK_sales_invoices_ledgers_driver_ledger_id",
                table: "sales_invoices");

            migrationBuilder.DropForeignKey(
                name: "FK_sales_returns_ledgers_agent_ledger_id",
                table: "sales_returns");

            migrationBuilder.DropForeignKey(
                name: "FK_sales_returns_ledgers_driver_ledger_id",
                table: "sales_returns");

            migrationBuilder.DropIndex(
                name: "IX_sales_returns_agent_ledger_id",
                table: "sales_returns");

            migrationBuilder.DropIndex(
                name: "IX_sales_returns_driver_ledger_id",
                table: "sales_returns");

            migrationBuilder.DropIndex(
                name: "IX_sales_invoices_agent_ledger_id",
                table: "sales_invoices");

            migrationBuilder.DropIndex(
                name: "IX_sales_invoices_driver_ledger_id",
                table: "sales_invoices");

            migrationBuilder.DropColumn(
                name: "agent_ledger_id",
                table: "sales_returns");

            migrationBuilder.DropColumn(
                name: "driver_ledger_id",
                table: "sales_returns");

            migrationBuilder.DropColumn(
                name: "agent_ledger_id",
                table: "sales_invoices");

            migrationBuilder.DropColumn(
                name: "driver_ledger_id",
                table: "sales_invoices");
        }
    }
}
