using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ERP.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class PrimaryWarehouseAndTaxRate : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "is_primary",
                table: "warehouses",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "is_primary",
                table: "tax_slabs",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateIndex(
                name: "ix_warehouses_primary",
                table: "warehouses",
                column: "firm_id",
                unique: true,
                filter: "is_primary = true");

            migrationBuilder.CreateIndex(
                name: "ix_tax_slabs_primary",
                table: "tax_slabs",
                column: "firm_id",
                unique: true,
                filter: "is_primary = true");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_warehouses_primary",
                table: "warehouses");

            migrationBuilder.DropIndex(
                name: "ix_tax_slabs_primary",
                table: "tax_slabs");

            migrationBuilder.DropColumn(
                name: "is_primary",
                table: "warehouses");

            migrationBuilder.DropColumn(
                name: "is_primary",
                table: "tax_slabs");
        }
    }
}
