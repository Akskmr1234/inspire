using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Migrations;

#pragma warning disable EF1001 // The provider's options type is internal API; the generator needs it to be constructed.
using Npgsql.EntityFrameworkCore.PostgreSQL.Infrastructure.Internal;

namespace ERP.Infrastructure.Tenancy;

/// <summary>Applies the books' migrations inside whichever schema the connection's search path names first.</summary>
/// <remarks>
/// <para>
/// The tables EF creates are named without a schema, so they land in the firm's schema on
/// their own. Hand-written SQL in older migrations names <c>public</c> outright - the
/// row-level-security statements above all - and would reach past the firm's schema to
/// another firm's tables, or to none. Here the qualifier is dropped, and a lookup of
/// <c>table_schema = 'public'</c> asks for the current schema instead.
/// </para>
/// <para>
/// Used only to bring a firm's own schema or database up to date. The configuration
/// database is migrated exactly as it always was.
/// </para>
/// </remarks>
public sealed partial class FirmSchemaMigrationsSqlGenerator : NpgsqlMigrationsSqlGenerator
{
    /// <summary>Initialises a new instance of the <see cref="FirmSchemaMigrationsSqlGenerator"/> class.</summary>
    /// <param name="dependencies">The generator's dependencies.</param>
    /// <param name="npgsqlSingletonOptions">The provider's options.</param>
    public FirmSchemaMigrationsSqlGenerator(
        MigrationsSqlGeneratorDependencies dependencies,
        INpgsqlSingletonOptions npgsqlSingletonOptions)
        : base(dependencies, npgsqlSingletonOptions)
    {
    }

    /// <summary>Rewrites hand-written SQL to the current schema.</summary>
    /// <param name="sql">The SQL as the migration wrote it.</param>
    /// <returns>The SQL as it is run.</returns>
    public static string Rewrite(string sql)
    {
        ArgumentNullException.ThrowIfNull(sql);

        string unqualified = PublicQualifier().Replace(sql, string.Empty);

        return PublicSchemaLookup().Replace(unqualified, "${column} = current_schema()");
    }

    /// <inheritdoc />
    protected override void Generate(SqlOperation operation, IModel? model, MigrationCommandListBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(operation);

        operation.Sql = Rewrite(operation.Sql);
        base.Generate(operation, model, builder);
    }

    [GeneratedRegex(@"(?<![\w""])(?:public|""public"")\.(?=[""\w])", RegexOptions.IgnoreCase)]
    private static partial Regex PublicQualifier();

    [GeneratedRegex(@"(?<column>\b(?:\w+\.)?(?:table_schema|schemaname|nspname))\s*=\s*'public'", RegexOptions.IgnoreCase)]
    private static partial Regex PublicSchemaLookup();
}
#pragma warning restore EF1001
