using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ERP.Infrastructure.Persistence.Migrations
{
    /// <summary>A firm's books may be a schema of the customer's database rather than a database of their own.</summary>
    [DbContext(typeof(ErpDbContext))]
    [Migration("20261207120000_FirmDatabaseSchemas")]
    public partial class FirmDatabaseSchemas : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                ALTER TABLE firm_databases ADD COLUMN IF NOT EXISTS schema_name character varying(63);
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("ALTER TABLE firm_databases DROP COLUMN IF EXISTS schema_name;");
        }
    }
}
