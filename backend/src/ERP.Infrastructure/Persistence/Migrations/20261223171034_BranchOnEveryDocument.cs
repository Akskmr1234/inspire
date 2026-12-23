using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ERP.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// Keeps on stock documents, job cards, returns and shifts the branch each was made in,
    /// and closes the counter's day branch by branch.
    /// </summary>
    public partial class BranchOnEveryDocument : Migration
    {
        /// <summary>Gives the records already there the branch they were made in.</summary>
        /// <remarks>
        /// <para>
        /// From the surest sign to the least: the bill a stock document delivered or received
        /// for, the journal it raised, its movements where they all happened in one branch,
        /// its warehouse's branch, and the firm's branch where it has only one. A record that
        /// none of these places keeps no branch and stays in every branch's sight, as it was:
        /// better seen by too many than lost to the people who made it.
        /// </para>
        /// <para>
        /// A day already closed keeps no branch in a firm of several, because closing it closed
        /// every till. Tenant by tenant, as the tables are behind row-level security.
        /// </para>
        /// </remarks>
        public const string Backfill = """
            DO $$
            DECLARE
                tenant record;
                single record;
            BEGIN
                FOR tenant IN SELECT id FROM tenants LOOP
                    PERFORM set_config('app.current_tenant', tenant.id::text, true);

                    UPDATE stock_documents d SET branch_id = bill.branch_id
                    FROM (
                        SELECT stock_document_id, branch_id FROM sales_invoices
                        UNION ALL SELECT stock_document_id, branch_id FROM sales_returns
                        UNION ALL SELECT stock_document_id, branch_id FROM purchase_invoices
                        UNION ALL SELECT stock_document_id, branch_id FROM purchase_returns
                    ) bill
                    WHERE bill.stock_document_id = d.id AND d.branch_id IS NULL;

                    UPDATE stock_documents d SET branch_id = v.branch_id
                    FROM vouchers v
                    WHERE v.id = d.journal_voucher_id AND d.branch_id IS NULL;

                    UPDATE stock_documents d SET branch_id = moved.branch_id
                    FROM (
                        SELECT document_id, min(branch_id::text)::uuid AS branch_id
                        FROM stock_ledger_entries
                        WHERE branch_id IS NOT NULL
                        GROUP BY document_id
                        HAVING count(DISTINCT branch_id) = 1
                    ) moved
                    WHERE moved.document_id = d.id AND d.branch_id IS NULL;

                    UPDATE job_cards j SET branch_id = s.branch_id
                    FROM sales_invoices s
                    WHERE s.id = j.sales_invoice_id AND j.branch_id IS NULL;

                    UPDATE rmas r SET branch_id = bill.branch_id
                    FROM (
                        SELECT id, branch_id FROM sales_invoices
                        UNION ALL SELECT id, branch_id FROM purchase_invoices
                    ) bill
                    WHERE (bill.id = r.sales_invoice_id OR bill.id = r.purchase_invoice_id)
                        AND r.branch_id IS NULL;

                    UPDATE stock_documents d SET branch_id = w.branch_id
                    FROM warehouses w
                    WHERE w.id = d.warehouse_id AND w.branch_id IS NOT NULL AND d.branch_id IS NULL;

                    UPDATE job_cards j SET branch_id = w.branch_id
                    FROM warehouses w
                    WHERE w.id = j.warehouse_id AND w.branch_id IS NOT NULL AND j.branch_id IS NULL;

                    UPDATE rmas r SET branch_id = w.branch_id
                    FROM warehouses w
                    WHERE w.id = r.warehouse_id AND w.branch_id IS NOT NULL AND r.branch_id IS NULL;

                    -- A shift is where its cashier billed, when they billed in one branch.
                    UPDATE pos_shifts p SET branch_id = sold.branch_id
                    FROM (
                        SELECT shift.id, min(s.branch_id::text)::uuid AS branch_id
                        FROM pos_shifts shift
                        JOIN sales_invoices s
                            ON s.firm_id = shift.firm_id
                            AND s.created_by = shift.user_id
                            AND s.created_at_utc >= shift.opened_at_utc
                            AND (shift.closed_at_utc IS NULL OR s.created_at_utc <= shift.closed_at_utc)
                        GROUP BY shift.id
                        HAVING count(DISTINCT s.branch_id) = 1
                    ) sold
                    WHERE sold.id = p.id AND p.branch_id IS NULL;

                    -- In a firm of one branch everything was made there.
                    FOR single IN
                        SELECT firm_id, min(id::text)::uuid AS branch_id
                        FROM branches
                        WHERE NOT is_deleted
                        GROUP BY firm_id
                        HAVING count(*) = 1
                    LOOP
                        UPDATE stock_documents SET branch_id = single.branch_id
                        WHERE firm_id = single.firm_id AND branch_id IS NULL;
                        UPDATE job_cards SET branch_id = single.branch_id
                        WHERE firm_id = single.firm_id AND branch_id IS NULL;
                        UPDATE rmas SET branch_id = single.branch_id
                        WHERE firm_id = single.firm_id AND branch_id IS NULL;
                        UPDATE pos_shifts SET branch_id = single.branch_id
                        WHERE firm_id = single.firm_id AND branch_id IS NULL;
                        UPDATE pos_day_closes SET branch_id = single.branch_id
                        WHERE firm_id = single.firm_id AND branch_id IS NULL;
                    END LOOP;
                END LOOP;

                PERFORM set_config('app.current_tenant', '', true);
            END $$;
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_pos_day_closes_firm_date",
                table: "pos_day_closes");

            migrationBuilder.AddColumn<Guid>(
                name: "branch_id",
                table: "stock_documents",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "branch_id",
                table: "rmas",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "branch_id",
                table: "pos_shifts",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "branch_id",
                table: "pos_day_closes",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "branch_id",
                table: "job_cards",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_pos_day_closes_firm_date_branch",
                table: "pos_day_closes",
                columns: new[] { "firm_id", "business_date", "branch_id" },
                unique: true);

            migrationBuilder.Sql(Backfill);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_pos_day_closes_firm_date_branch",
                table: "pos_day_closes");

            migrationBuilder.DropColumn(
                name: "branch_id",
                table: "stock_documents");

            migrationBuilder.DropColumn(
                name: "branch_id",
                table: "rmas");

            migrationBuilder.DropColumn(
                name: "branch_id",
                table: "pos_shifts");

            migrationBuilder.DropColumn(
                name: "branch_id",
                table: "pos_day_closes");

            migrationBuilder.DropColumn(
                name: "branch_id",
                table: "job_cards");

            migrationBuilder.CreateIndex(
                name: "ix_pos_day_closes_firm_date",
                table: "pos_day_closes",
                columns: new[] { "firm_id", "business_date" },
                unique: true);
        }
    }
}
