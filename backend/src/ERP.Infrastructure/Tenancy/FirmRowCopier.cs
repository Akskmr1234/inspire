using ERP.Infrastructure.Persistence;
using ERP.SharedKernel.Tenancy;
using Npgsql;

namespace ERP.Infrastructure.Tenancy;

/// <summary>Copies a firm's own records from the configuration database into its books.</summary>
/// <remarks>
/// <para>
/// The tenant, the firm and its branches are kept in the configuration database, where
/// sign-in and the firm switcher read them. The books refer to them too - every document
/// names its firm and branch - so a firm keeping its books elsewhere holds a copy, brought
/// up to date whenever they change.
/// </para>
/// <para>
/// Column by column, as the configuration database has them, so a column added to either
/// table is copied without this having to know of it.
/// </para>
/// </remarks>
internal static class FirmRowCopier
{
    /// <summary>Brings the copy of a firm's tenant, firm and branches up to date.</summary>
    /// <param name="source">The configuration database, opened.</param>
    /// <param name="destination">The firm's books, opened.</param>
    /// <param name="tenantId">The firm's tenant.</param>
    /// <param name="firmId">The firm.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>A task that completes when the copy matches.</returns>
    public static async Task CopyAsync(
        NpgsqlConnection source,
        NpgsqlConnection destination,
        TenantId tenantId,
        FirmId firmId,
        CancellationToken cancellationToken)
    {
        await ScopeAsync(source, tenantId, cancellationToken);
        await ScopeAsync(destination, tenantId, cancellationToken);

        await CopyTableAsync(source, destination, "tenants", "id = @tenant", tenantId, firmId, cancellationToken);
        await CopyTableAsync(source, destination, "firms", "id = @firm", tenantId, firmId, cancellationToken);
        await CopyTableAsync(source, destination, "branches", "firm_id = @firm", tenantId, firmId, cancellationToken);
    }

    private static async Task ScopeAsync(NpgsqlConnection connection, TenantId tenantId, CancellationToken cancellationToken)
    {
        await using NpgsqlCommand command = connection.CreateCommand();
        command.CommandText = $"SELECT set_config('{RowLevelSecurity.TenantSetting}', @tenant, false)";
        command.Parameters.AddWithValue("tenant", tenantId.Value.ToString());
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage(
        "Security",
        "S2077:Formatting SQL queries is security-sensitive",
        Justification = "The table names are constants above; the column names are read from the database's own catalogue and quoted.")]
    private static async Task CopyTableAsync(
        NpgsqlConnection source,
        NpgsqlConnection destination,
        string table,
        string where,
        TenantId tenantId,
        FirmId firmId,
        CancellationToken cancellationToken)
    {
        await using NpgsqlCommand read = source.CreateCommand();
        read.CommandText = $"SELECT * FROM {table} WHERE {where}";
        read.Parameters.AddWithValue("tenant", tenantId.Value);
        read.Parameters.AddWithValue("firm", firmId.Value);

        List<string> columns = [];
        List<string> types = [];
        List<object?[]> rows = [];

        await using (NpgsqlDataReader reader = await read.ExecuteReaderAsync(cancellationToken))
        {
            for (int i = 0; i < reader.FieldCount; i++)
            {
                columns.Add(reader.GetName(i));
                types.Add(reader.GetDataTypeName(i));
            }

            while (await reader.ReadAsync(cancellationToken))
            {
                object[] row = new object[reader.FieldCount];
                reader.GetValues(row);
                rows.Add(row);
            }
        }

        if (rows.Count == 0)
        {
            return;
        }

        string names = string.Join(", ", columns.Select(column => $"\"{column}\""));
        string values = string.Join(", ", columns.Select((_, i) => $"@p{i}"));
        string updates = string.Join(", ", columns
            .Where(column => column != "id")
            .Select(column => $"\"{column}\" = excluded.\"{column}\""));

        foreach (object?[] row in rows)
        {
            await using NpgsqlCommand write = destination.CreateCommand();
            write.CommandText = $"INSERT INTO {table} ({names}) VALUES ({values}) ON CONFLICT (id) DO UPDATE SET {updates}";

            for (int i = 0; i < columns.Count; i++)
            {
                write.Parameters.Add(new NpgsqlParameter($"p{i}", row[i] ?? DBNull.Value) { DataTypeName = types[i] });
            }

            await write.ExecuteNonQueryAsync(cancellationToken);
        }
    }
}
