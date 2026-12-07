using ERP.Infrastructure.Tenancy;

namespace ERP.Infrastructure.Tests.Tenancy;

public sealed class FirmSchemaMigrationsSqlGeneratorTests
{
    [Fact]
    public void Sql_naming_public_is_aimed_at_the_current_schema_instead()
    {
        FirmSchemaMigrationsSqlGenerator.Rewrite("""ALTER TABLE public."ledgers" ENABLE ROW LEVEL SECURITY;""")
            .ShouldBe("""ALTER TABLE "ledgers" ENABLE ROW LEVEL SECURITY;""");

        FirmSchemaMigrationsSqlGenerator.Rewrite("""CREATE POLICY "p" ON "public"."ledgers" USING (true);""")
            .ShouldBe("""CREATE POLICY "p" ON "ledgers" USING (true);""");

        FirmSchemaMigrationsSqlGenerator.Rewrite("WHERE c.table_schema = 'public' AND c.table_name = target")
            .ShouldBe("WHERE c.table_schema = current_schema() AND c.table_name = target");
    }

    [Fact]
    public void Words_that_merely_contain_public_are_left_alone()
    {
        const string sql = "UPDATE ledgers SET is_public.x = 1; SELECT republic.name FROM republic";

        FirmSchemaMigrationsSqlGenerator.Rewrite(sql).ShouldBe(sql);
    }
}
