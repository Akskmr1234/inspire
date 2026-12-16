using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ERP.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class PurchasePaymentMode : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<decimal>(
                name: "amount_paid",
                table: "purchase_returns",
                type: "numeric(19,4)",
                precision: 19,
                scale: 4,
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.AddColumn<string>(
                name: "online_payment_type",
                table: "purchase_returns",
                type: "character varying(60)",
                maxLength: 60,
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "paid_from_ledger_id",
                table: "purchase_returns",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "payment_mode",
                table: "purchase_returns",
                type: "integer",
                nullable: false,
                defaultValue: 1);

            migrationBuilder.AddColumn<string>(
                name: "payment_reference",
                table: "purchase_returns",
                type: "character varying(60)",
                maxLength: 60,
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "payment_voucher_id",
                table: "purchase_returns",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "amount_paid",
                table: "purchase_invoices",
                type: "numeric(19,4)",
                precision: 19,
                scale: 4,
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.AddColumn<string>(
                name: "online_payment_type",
                table: "purchase_invoices",
                type: "character varying(60)",
                maxLength: 60,
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "paid_from_ledger_id",
                table: "purchase_invoices",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "payment_mode",
                table: "purchase_invoices",
                type: "integer",
                nullable: false,
                defaultValue: 1);

            migrationBuilder.AddColumn<string>(
                name: "payment_reference",
                table: "purchase_invoices",
                type: "character varying(60)",
                maxLength: 60,
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "payment_voucher_id",
                table: "purchase_invoices",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_purchase_returns_paid_from_ledger_id",
                table: "purchase_returns",
                column: "paid_from_ledger_id");

            migrationBuilder.CreateIndex(
                name: "IX_purchase_returns_payment_voucher_id",
                table: "purchase_returns",
                column: "payment_voucher_id");

            migrationBuilder.CreateIndex(
                name: "IX_purchase_invoices_paid_from_ledger_id",
                table: "purchase_invoices",
                column: "paid_from_ledger_id");

            migrationBuilder.CreateIndex(
                name: "IX_purchase_invoices_payment_voucher_id",
                table: "purchase_invoices",
                column: "payment_voucher_id");

            migrationBuilder.AddForeignKey(
                name: "FK_purchase_invoices_ledgers_paid_from_ledger_id",
                table: "purchase_invoices",
                column: "paid_from_ledger_id",
                principalTable: "ledgers",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_purchase_invoices_vouchers_payment_voucher_id",
                table: "purchase_invoices",
                column: "payment_voucher_id",
                principalTable: "vouchers",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_purchase_returns_ledgers_paid_from_ledger_id",
                table: "purchase_returns",
                column: "paid_from_ledger_id",
                principalTable: "ledgers",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_purchase_returns_vouchers_payment_voucher_id",
                table: "purchase_returns",
                column: "payment_voucher_id",
                principalTable: "vouchers",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_purchase_invoices_ledgers_paid_from_ledger_id",
                table: "purchase_invoices");

            migrationBuilder.DropForeignKey(
                name: "FK_purchase_invoices_vouchers_payment_voucher_id",
                table: "purchase_invoices");

            migrationBuilder.DropForeignKey(
                name: "FK_purchase_returns_ledgers_paid_from_ledger_id",
                table: "purchase_returns");

            migrationBuilder.DropForeignKey(
                name: "FK_purchase_returns_vouchers_payment_voucher_id",
                table: "purchase_returns");

            migrationBuilder.DropIndex(
                name: "IX_purchase_returns_paid_from_ledger_id",
                table: "purchase_returns");

            migrationBuilder.DropIndex(
                name: "IX_purchase_returns_payment_voucher_id",
                table: "purchase_returns");

            migrationBuilder.DropIndex(
                name: "IX_purchase_invoices_paid_from_ledger_id",
                table: "purchase_invoices");

            migrationBuilder.DropIndex(
                name: "IX_purchase_invoices_payment_voucher_id",
                table: "purchase_invoices");

            migrationBuilder.DropColumn(
                name: "amount_paid",
                table: "purchase_returns");

            migrationBuilder.DropColumn(
                name: "online_payment_type",
                table: "purchase_returns");

            migrationBuilder.DropColumn(
                name: "paid_from_ledger_id",
                table: "purchase_returns");

            migrationBuilder.DropColumn(
                name: "payment_mode",
                table: "purchase_returns");

            migrationBuilder.DropColumn(
                name: "payment_reference",
                table: "purchase_returns");

            migrationBuilder.DropColumn(
                name: "payment_voucher_id",
                table: "purchase_returns");

            migrationBuilder.DropColumn(
                name: "amount_paid",
                table: "purchase_invoices");

            migrationBuilder.DropColumn(
                name: "online_payment_type",
                table: "purchase_invoices");

            migrationBuilder.DropColumn(
                name: "paid_from_ledger_id",
                table: "purchase_invoices");

            migrationBuilder.DropColumn(
                name: "payment_mode",
                table: "purchase_invoices");

            migrationBuilder.DropColumn(
                name: "payment_reference",
                table: "purchase_invoices");

            migrationBuilder.DropColumn(
                name: "payment_voucher_id",
                table: "purchase_invoices");
        }
    }
}
