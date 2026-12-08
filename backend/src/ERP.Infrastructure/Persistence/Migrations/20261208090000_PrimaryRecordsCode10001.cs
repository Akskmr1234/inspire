using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ERP.Infrastructure.Persistence.Migrations
{
    /// <summary>The Primary category, brand and warehouse are coded 10001 rather than PRIMARY.</summary>
    [DbContext(typeof(ErpDbContext))]
    [Migration("20261208090000_PrimaryRecordsCode10001")]
    public partial class PrimaryRecordsCode10001 : Migration
    {
        /// <summary>
        /// Recodes every firm's Primary category, brand and warehouse from PRIMARY to 10001.
        /// </summary>
        /// <remarks>
        /// <para>
        /// Tenant by tenant, as the three tables are behind row-level security. The Primary
        /// category and brand are the ones marked Primary; the Primary warehouse is marked
        /// only by its code, so it is the one coded PRIMARY.
        /// </para>
        /// <para>
        /// A firm whose master already has a record coded 10001 keeps both as they are:
        /// that record's code is somebody's, and is not taken from it.
        /// </para>
        /// </remarks>
        public const string Recode = """
            DO $$
            DECLARE
                tenant record;
            BEGIN
                FOR tenant IN SELECT id FROM tenants LOOP
                    PERFORM set_config('app.current_tenant', tenant.id::text, true);

                    UPDATE categories AS primary_record
                    SET code = '10001'
                    WHERE primary_record.is_primary = true
                      AND primary_record.code = 'PRIMARY'
                      AND NOT EXISTS (
                          SELECT 1 FROM categories other
                          WHERE other.firm_id = primary_record.firm_id
                            AND other.code = '10001');

                    UPDATE brands AS primary_record
                    SET code = '10001'
                    WHERE primary_record.is_primary = true
                      AND primary_record.code = 'PRIMARY'
                      AND NOT EXISTS (
                          SELECT 1 FROM brands other
                          WHERE other.firm_id = primary_record.firm_id
                            AND other.code = '10001');

                    UPDATE warehouses AS primary_record
                    SET code = '10001'
                    WHERE primary_record.code = 'PRIMARY'
                      AND NOT EXISTS (
                          SELECT 1 FROM warehouses other
                          WHERE other.firm_id = primary_record.firm_id
                            AND other.code = '10001');
                END LOOP;

                PERFORM set_config('app.current_tenant', '', true);
            END $$;
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(Recode);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Nothing to undo: an earlier build finds the Primary category and brand by their
            // flag rather than their code, and keeps a warehouse coded 10001 as it is.
        }
    }
}
