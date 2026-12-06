using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ERP.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class FirmWideNumbering : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // A document number is unique across the firm, but a series nobody had set up
            // was opened for the branch that first needed it, starting at 1 in the firm's
            // format. The second branch to post a document of that kind was handed a number
            // the first had already used, and the save failed. Such series are now the
            // firm's, shared by every branch, and this moves the existing ones over.
            //
            // For each firm, document type and year with no firm-wide series yet, the
            // busiest branch's series becomes the firm's. Any other branch series in exactly
            // the same format would hand out the same numbers again: the firm's series
            // continues past the highest of them, and they are retired. A branch series in a
            // format of its own - a prefix an administrator gave that branch - is left as it
            // is, and is still found first for its branch.
            //
            // Tenant by tenant, as the series are behind row-level security.
            migrationBuilder.Sql("""
                DO $$
                DECLARE
                    tenant record;
                BEGIN
                    FOR tenant IN SELECT id FROM tenants LOOP
                        PERFORM set_config('app.current_tenant', tenant.id::text, true);

                        UPDATE numbering_series
                        SET branch_id = NULL
                        WHERE id IN (
                            SELECT DISTINCT ON (
                                       candidate.firm_id,
                                       candidate.document_type,
                                       candidate.financial_year_id)
                                   candidate.id
                            FROM numbering_series AS candidate
                            WHERE candidate.branch_id IS NOT NULL
                              AND candidate.is_active
                              AND NOT EXISTS (
                                  SELECT 1
                                  FROM numbering_series AS firm_wide
                                  WHERE firm_wide.firm_id = candidate.firm_id
                                    AND firm_wide.document_type = candidate.document_type
                                    AND firm_wide.financial_year_id
                                        IS NOT DISTINCT FROM candidate.financial_year_id
                                    AND firm_wide.branch_id IS NULL)
                            ORDER BY candidate.firm_id,
                                     candidate.document_type,
                                     candidate.financial_year_id,
                                     candidate.next_number DESC,
                                     candidate.id);

                        UPDATE numbering_series AS firm_wide
                        SET next_number = twins.highest
                        FROM (
                            SELECT shared.id, MAX(twin.next_number) AS highest
                            FROM numbering_series AS shared
                            JOIN numbering_series AS twin
                              ON twin.firm_id = shared.firm_id
                             AND twin.document_type = shared.document_type
                             AND twin.financial_year_id IS NOT DISTINCT FROM shared.financial_year_id
                             AND twin.branch_id IS NOT NULL
                             AND twin.is_active
                             AND twin.prefix IS NOT DISTINCT FROM shared.prefix
                             AND twin.suffix IS NOT DISTINCT FROM shared.suffix
                             AND twin.separator = shared.separator
                             AND twin.financial_year_label IS NOT DISTINCT FROM shared.financial_year_label
                             AND twin.number_length = shared.number_length
                            WHERE shared.branch_id IS NULL
                              AND shared.is_active
                            GROUP BY shared.id) AS twins
                        WHERE firm_wide.id = twins.id
                          AND twins.highest > firm_wide.next_number;

                        UPDATE numbering_series AS twin
                        SET is_active = false
                        WHERE twin.branch_id IS NOT NULL
                          AND twin.is_active
                          AND EXISTS (
                              SELECT 1
                              FROM numbering_series AS shared
                              WHERE shared.branch_id IS NULL
                                AND shared.is_active
                                AND shared.firm_id = twin.firm_id
                                AND shared.document_type = twin.document_type
                                AND shared.financial_year_id
                                    IS NOT DISTINCT FROM twin.financial_year_id
                                AND shared.prefix IS NOT DISTINCT FROM twin.prefix
                                AND shared.suffix IS NOT DISTINCT FROM twin.suffix
                                AND shared.separator = twin.separator
                                AND shared.financial_year_label
                                    IS NOT DISTINCT FROM twin.financial_year_label
                                AND shared.number_length = twin.number_length);
                    END LOOP;

                    PERFORM set_config('app.current_tenant', '', true);
                END $$;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Nothing to undo. Which branch a series came from is not kept, and putting
            // branch series back would bring back the duplicate numbers this removes.
        }
    }
}
