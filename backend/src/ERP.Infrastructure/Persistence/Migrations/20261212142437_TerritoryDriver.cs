using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ERP.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class TerritoryDriver : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "driver_ledger_id",
                table: "territories",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_territories_driver",
                table: "territories",
                column: "driver_ledger_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_territories_driver",
                table: "territories");

            migrationBuilder.DropColumn(
                name: "driver_ledger_id",
                table: "territories");
        }
    }
}
