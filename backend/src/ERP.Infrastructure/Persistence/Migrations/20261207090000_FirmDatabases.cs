using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ERP.Infrastructure.Persistence.Migrations
{
    /// <summary>The register of firm databases, in the configuration database.</summary>
    /// <remarks>
    /// Not part of the EF model: it is read while a context's connection is being opened,
    /// by <c>FirmDatabaseRegistry</c> through Npgsql, so no context can own it.
    /// </remarks>
    [DbContext(typeof(ErpDbContext))]
    [Migration("20261207090000_FirmDatabases")]
    public partial class FirmDatabases : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                CREATE TABLE IF NOT EXISTS firm_databases (
                    firm_id uuid NOT NULL,
                    tenant_id uuid NOT NULL,
                    host character varying(255) NOT NULL,
                    port integer NOT NULL,
                    database_name character varying(63) NOT NULL,
                    username character varying(63) NOT NULL,
                    protected_password text NOT NULL,
                    created_at_utc timestamp with time zone NOT NULL,
                    modified_at_utc timestamp with time zone,
                    CONSTRAINT pk_firm_databases PRIMARY KEY (firm_id),
                    CONSTRAINT fk_firm_databases_firms_firm_id FOREIGN KEY (firm_id)
                        REFERENCES firms (id) ON DELETE CASCADE,
                    CONSTRAINT ck_firm_databases_port CHECK (port BETWEEN 1 AND 65535)
                );

                CREATE INDEX IF NOT EXISTS ix_firm_databases_tenant ON firm_databases (tenant_id);

                ALTER TABLE firm_databases ENABLE ROW LEVEL SECURITY;
                ALTER TABLE firm_databases FORCE ROW LEVEL SECURITY;
                DROP POLICY IF EXISTS "firm_databases_tenant_isolation" ON firm_databases;
                CREATE POLICY "firm_databases_tenant_isolation" ON firm_databases
                    USING (tenant_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid)
                    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid);
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS firm_databases;");
        }
    }
}
