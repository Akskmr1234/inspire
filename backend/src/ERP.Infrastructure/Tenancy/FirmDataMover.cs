using System.Globalization;
using System.Text;
using ERP.Application.Platform.Firms;
using ERP.Infrastructure.Persistence;
using ERP.SharedKernel.Tenancy;
using Npgsql;

namespace ERP.Infrastructure.Tenancy;

/// <summary>How far a move has got.</summary>
/// <param name="Tables">Tables copied so far.</param>
/// <param name="Rows">Rows copied so far.</param>
/// <param name="Step">What it is doing.</param>
public sealed record FirmMoveProgress(int Tables, long Rows, string Step);

/// <summary>Moves a firm's books out of the configuration database into a schema or database of its own.</summary>
/// <remarks>
/// <para>
/// Which tables are the firm's is read from the database itself, so a table added later is
/// moved without this knowing of it. A table with a <c>firm_id</c> holds the firm's rows
/// where that is the firm. A table without one belongs to whatever its foreign key points
/// at: a document's lines are the firm's because the document is. A table that reaches no
/// firm - a user's grid layouts, the tenant's own lists - is shared: it is copied, and kept.
/// </para>
/// <para>In this order, and stopping at the first thing that does not hold:</para>
/// <list type="number">
/// <item><description>the firm's store is made, as for a new firm;</description></item>
/// <item><description>every table is copied, parents before children, skipping rows already
/// there - so a move that stopped part way is simply run again;</description></item>
/// <item><description>every table is compared: the same rows, and the same total in every
/// numeric column, on both sides;</description></item>
/// <item><description>only then is the firm pointed at its store;</description></item>
/// <item><description>and only then are its rows removed from the configuration database,
/// all in one transaction, children before parents.</description></item>
/// </list>
/// <para>
/// Nobody should be working in the firm while it moves: a document saved in the old place
/// after its table was copied would be left behind, and the comparison would stop the move.
/// </para>
/// </remarks>
public sealed class FirmDataMover
{
    /// <summary>Tables that stay in the configuration database: sign-in, and the copy of the firm itself.</summary>
    private static readonly HashSet<string> Configuration = new(StringComparer.Ordinal)
    {
        "__EFMigrationsHistory", "tenants", "firms", "branches", "users", "roles", "permissions",
        "role_permissions", "role_menus", "user_roles", "user_firm_access", "refresh_tokens",
        "user_mfa_factors", "firm_databases",
    };

    private readonly FirmDatabaseRegistry _registry;
    private readonly FirmStoreProvisioner _provisioner;

    /// <summary>Initialises a new instance of the <see cref="FirmDataMover"/> class.</summary>
    /// <param name="registry">The register of firm databases.</param>
    /// <param name="provisioner">Makes the firm's store.</param>
    public FirmDataMover(FirmDatabaseRegistry registry, FirmStoreProvisioner provisioner)
    {
        _registry = registry;
        _provisioner = provisioner;
    }

    /// <summary>Moves a firm's books into a store of its own.</summary>
    /// <param name="tenantId">The firm's tenant.</param>
    /// <param name="firmId">The firm.</param>
    /// <param name="storage">A schema or a database of its own.</param>
    /// <param name="progress">Told how far it has got.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>How much was moved.</returns>
    /// <exception cref="InvalidOperationException">Something did not hold; nothing was removed.</exception>
    public async Task<FirmMoveProgress> MoveAsync(
        TenantId tenantId,
        FirmId firmId,
        FirmStorage storage,
        IProgress<FirmMoveProgress> progress,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(progress);

        string configuration = _registry.ConfigurationConnectionString;
        List<MovedTable> tables = await PlanAsync(configuration, cancellationToken);

        string? target = await _registry.ConnectionStringForAsync(tenantId, firmId, cancellationToken);

        if (target is null)
        {
            progress.Report(new FirmMoveProgress(0, 0, "Making the firm's store"));
            (string tenantCode, string firmCode) = await CodesAsync(configuration, tenantId, firmId, cancellationToken);

            // Made, but not yet used: the firm is pointed at it only once its books are there.
            target = await _provisioner.PrepareUnregisteredAsync(
                tenantId, tenantCode, firmId, firmCode, storage, cancellationToken);
        }

        await using NpgsqlConnection source = await OpenAsync(configuration, tenantId, cancellationToken);
        await using NpgsqlConnection destination = await OpenAsync(target, tenantId, cancellationToken);

        // Moved already, and nothing of it left behind: there is nothing to do.
        if (await LeftBehindAsync(source, tables, tenantId, firmId, cancellationToken) == 0
            && await _registry.ConnectionStringForAsync(tenantId, firmId, cancellationToken) is not null)
        {
            return new FirmMoveProgress(0, 0, "Already moved");
        }

        int copiedTables = 0;
        long copiedRows = 0;

        foreach (MovedTable table in tables)
        {
            progress.Report(new FirmMoveProgress(copiedTables, copiedRows, $"Copying {table.Name}"));
            copiedRows += await CopyAsync(source, destination, table, tenantId, firmId, cancellationToken);
            copiedTables++;
        }

        progress.Report(new FirmMoveProgress(copiedTables, copiedRows, "Comparing"));

        foreach (MovedTable table in tables)
        {
            string query = table.CompareSql(tenantId, firmId);
            string before = await ScalarTextAsync(source, query, cancellationToken);
            string after = await ScalarTextAsync(destination, query, cancellationToken);

            if (!string.Equals(before, after, StringComparison.Ordinal))
            {
                throw new InvalidOperationException(
                    $"'{table.Name}' does not match after copying (was {before}, now {after}). "
                    + "Nothing was removed and the firm still works from the configuration database. "
                    + "Make sure nobody is working in it, then move it again.");
            }
        }

        // From here the firm's books are read from its store.
        if (await _registry.ConnectionStringForAsync(tenantId, firmId, cancellationToken) is null)
        {
            (string tenantCode, string firmCode) = await CodesAsync(configuration, tenantId, firmId, cancellationToken);
            await _provisioner.RegisterAsync(tenantId, firmId, tenantCode, firmCode, storage, cancellationToken);
        }

        progress.Report(new FirmMoveProgress(copiedTables, copiedRows, "Removing the old copy"));
        await RemoveAsync(source, tables, tenantId, firmId, cancellationToken);

        return new FirmMoveProgress(copiedTables, copiedRows, "Done");
    }

    private static async Task<NpgsqlConnection> OpenAsync(
        string connectionString,
        TenantId tenantId,
        CancellationToken cancellationToken)
    {
        NpgsqlConnection connection = new(connectionString);

        try
        {
            await connection.OpenAsync(cancellationToken);
            await using NpgsqlCommand scope = connection.CreateCommand();
            scope.CommandText = $"SELECT set_config('{RowLevelSecurity.TenantSetting}', @tenant, false)";
            scope.Parameters.AddWithValue("tenant", tenantId.Value.ToString());
            await scope.ExecuteNonQueryAsync(cancellationToken);

            return connection;
        }
        catch
        {
            await connection.DisposeAsync();
            throw;
        }
    }

    private static async Task<(string Tenant, string Firm)> CodesAsync(
        string configuration,
        TenantId tenantId,
        FirmId firmId,
        CancellationToken cancellationToken)
    {
        await using NpgsqlConnection connection = await OpenAsync(configuration, tenantId, cancellationToken);
        await using NpgsqlCommand command = connection.CreateCommand();
        command.CommandText = "SELECT t.code, f.code FROM firms f JOIN tenants t ON t.id = f.tenant_id WHERE f.id = @firm";
        command.Parameters.AddWithValue("firm", firmId.Value);
        await using NpgsqlDataReader reader = await command.ExecuteReaderAsync(cancellationToken);

        return await reader.ReadAsync(cancellationToken)
            ? (reader.GetString(0), reader.GetString(1))
            : throw new InvalidOperationException("There is no such firm.");
    }

    /// <summary>Reads the tables to move from the catalogue, parents first.</summary>
    private static async Task<List<MovedTable>> PlanAsync(string configuration, CancellationToken cancellationToken)
    {
        await using NpgsqlConnection connection = new(configuration);
        await connection.OpenAsync(cancellationToken);

        Dictionary<string, MovedTable> tables = new(StringComparer.Ordinal);

        await using (NpgsqlCommand command = connection.CreateCommand())
        {
            command.CommandText = """
                SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod),
                       pg_get_serial_sequence(quote_ident(c.relname), a.attname) IS NOT NULL
                FROM pg_class c
                JOIN pg_namespace n ON n.oid = c.relnamespace
                JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relispartition
                  AND a.attgenerated = ''
                ORDER BY c.relname, a.attnum
                """;
            await using NpgsqlDataReader reader = await command.ExecuteReaderAsync(cancellationToken);

            while (await reader.ReadAsync(cancellationToken))
            {
                string name = reader.GetString(0);

                if (Configuration.Contains(name))
                {
                    continue;
                }

                if (!tables.TryGetValue(name, out MovedTable? table))
                {
                    table = new MovedTable(name);
                    tables.Add(name, table);
                }

                table.Columns.Add(new MovedColumn(reader.GetString(1), reader.GetString(2), reader.GetBoolean(3)));
            }
        }

        List<(string Child, string Column, string Parent, string ParentColumn)> keys = [];

        await using (NpgsqlCommand command = connection.CreateCommand())
        {
            command.CommandText = """
                SELECT child.relname, child_column.attname, parent.relname, parent_column.attname
                FROM pg_constraint k
                JOIN pg_class child ON child.oid = k.conrelid
                JOIN pg_namespace n ON n.oid = child.relnamespace
                JOIN pg_class parent ON parent.oid = k.confrelid
                JOIN pg_attribute child_column ON child_column.attrelid = k.conrelid AND child_column.attnum = k.conkey[1]
                JOIN pg_attribute parent_column ON parent_column.attrelid = k.confrelid AND parent_column.attnum = k.confkey[1]
                WHERE k.contype = 'f' AND n.nspname = 'public' AND array_length(k.conkey, 1) = 1
                ORDER BY child.relname, child_column.attname
                """;
            await using NpgsqlDataReader reader = await command.ExecuteReaderAsync(cancellationToken);

            while (await reader.ReadAsync(cancellationToken))
            {
                keys.Add((reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3)));
            }
        }

        // Parents before children; a table referring to itself is one statement and needs no order.
        List<MovedTable> ordered = [];
        HashSet<string> placed = new(StringComparer.Ordinal);
        HashSet<string> visiting = new(StringComparer.Ordinal);

        void Place(MovedTable table)
        {
            if (placed.Contains(table.Name))
            {
                return;
            }

            if (!visiting.Add(table.Name))
            {
                throw new InvalidOperationException($"The tables refer to one another in a circle through '{table.Name}'.");
            }

            foreach (var key in keys.Where(key => key.Child == table.Name && key.Parent != table.Name))
            {
                if (tables.TryGetValue(key.Parent, out MovedTable? parent))
                {
                    Place(parent);
                }
            }

            visiting.Remove(table.Name);
            placed.Add(table.Name);
            table.Classify(keys.Where(key => key.Child == table.Name && key.Parent != table.Name), tables);
            ordered.Add(table);
        }

        foreach (MovedTable table in tables.Values.OrderBy(table => table.Name, StringComparer.Ordinal))
        {
            Place(table);
        }

        return ordered;
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage(
        "Security",
        "S2077:Formatting SQL queries is security-sensitive",
        Justification = "Table and column names come from the database's own catalogue and are quoted; the identifiers are GUIDs.")]
    private static async Task<long> CopyAsync(
        NpgsqlConnection source,
        NpgsqlConnection destination,
        MovedTable table,
        TenantId tenantId,
        FirmId firmId,
        CancellationToken cancellationToken)
    {
        string columns = table.ColumnList;
        string staging = $"moving_{table.Name}";

        await using (NpgsqlCommand prepare = destination.CreateCommand())
        {
            prepare.CommandText = $"""
                DROP TABLE IF EXISTS pg_temp."{staging}";
                CREATE TEMP TABLE "{staging}" AS SELECT {columns} FROM "{table.Name}" WITH NO DATA;
                """;
            await prepare.ExecuteNonQueryAsync(cancellationToken);
        }

        // Binary COPY straight from one server's output to the other's input: no row is
        // turned into an object on the way.
        await using (Stream from = await source.BeginRawBinaryCopyAsync(
            $"COPY (SELECT {columns} FROM \"{table.Name}\" WHERE {table.Filter(tenantId, firmId)}) TO STDOUT (FORMAT BINARY)",
            cancellationToken))
        await using (Stream into = await destination.BeginRawBinaryCopyAsync(
            $"COPY \"{staging}\" ({columns}) FROM STDIN (FORMAT BINARY)",
            cancellationToken))
        {
            await from.CopyToAsync(into, cancellationToken);
        }

        long rows;

        await using (NpgsqlCommand insert = destination.CreateCommand())
        {
            insert.CommandText = $"""
                INSERT INTO "{table.Name}" ({columns}) OVERRIDING SYSTEM VALUE
                SELECT {columns} FROM "{staging}"
                ON CONFLICT DO NOTHING
                """;
            rows = await insert.ExecuteNonQueryAsync(cancellationToken);
        }

        foreach (string column in table.Columns.Where(column => column.HasSequence).Select(column => column.Name))
        {
            await using NpgsqlCommand sequence = destination.CreateCommand();
            sequence.CommandText = $"""
                SELECT setval(pg_get_serial_sequence('"{table.Name}"', '{column}'),
                              GREATEST((SELECT max("{column}") FROM "{table.Name}"), 1))
                """;
            await sequence.ExecuteNonQueryAsync(cancellationToken);
        }

        return rows;
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage(
        "Security",
        "S2077:Formatting SQL queries is security-sensitive",
        Justification = "Table names come from the database's own catalogue and are quoted; the identifiers are GUIDs.")]
    private static async Task<long> LeftBehindAsync(
        NpgsqlConnection source,
        List<MovedTable> tables,
        TenantId tenantId,
        FirmId firmId,
        CancellationToken cancellationToken)
    {
        long rows = 0;

        foreach (MovedTable table in tables.Where(table => table.IsFirms && table.HasFirmColumn))
        {
            await using NpgsqlCommand count = source.CreateCommand();
            count.CommandText = $"SELECT count(*) FROM \"{table.Name}\" WHERE {table.Filter(tenantId, firmId)}";
            rows += (long)(await count.ExecuteScalarAsync(cancellationToken) ?? 0L);
        }

        return rows;
    }

    private static async Task<string> ScalarTextAsync(NpgsqlConnection connection, string sql, CancellationToken cancellationToken)
    {
        await using NpgsqlCommand command = connection.CreateCommand();
        command.CommandText = sql;

        return Convert.ToString(await command.ExecuteScalarAsync(cancellationToken), CultureInfo.InvariantCulture) ?? string.Empty;
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage(
        "Security",
        "S2077:Formatting SQL queries is security-sensitive",
        Justification = "Table names come from the database's own catalogue and are quoted; the identifiers are GUIDs.")]
    private static async Task RemoveAsync(
        NpgsqlConnection source,
        List<MovedTable> tables,
        TenantId tenantId,
        FirmId firmId,
        CancellationToken cancellationToken)
    {
        await using NpgsqlTransaction transaction = await source.BeginTransactionAsync(cancellationToken);

        // Children before parents, and only what is the firm's alone.
        foreach (MovedTable table in Enumerable.Reverse(tables).Where(table => table.IsFirms))
        {
            await using NpgsqlCommand delete = source.CreateCommand();
            delete.Transaction = transaction;
            delete.CommandText = $"DELETE FROM \"{table.Name}\" WHERE {table.Filter(tenantId, firmId)}";
            await delete.ExecuteNonQueryAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
    }

    private sealed record MovedColumn(string Name, string Type, bool HasSequence);

    /// <summary>A table to move, and how its rows that are the firm's are found.</summary>
    private sealed class MovedTable(string name)
    {
        private string _filter = "true";

        public string Name { get; } = name;

        public List<MovedColumn> Columns { get; } = [];

        /// <summary>Gets whether its rows are the firm's alone, to be removed once moved; otherwise shared, and kept.</summary>
        public bool IsFirms { get; private set; }

        /// <summary>Gets whether it names the firm itself, rather than through a parent.</summary>
        public bool HasFirmColumn => Has("firm_id");

        public string ColumnList => string.Join(", ", Columns.Select(column => $"\"{column.Name}\""));

        public string Filter(TenantId tenantId, FirmId firmId) => _filter
            .Replace("{tenant}", Literal(tenantId.Value), StringComparison.Ordinal)
            .Replace("{firm}", Literal(firmId.Value), StringComparison.Ordinal);

        /// <summary>Decides, parents already decided, which of its rows are the firm's.</summary>
        public void Classify(
            IEnumerable<(string Child, string Column, string Parent, string ParentColumn)> keys,
            Dictionary<string, MovedTable> tables)
        {
            if (Has("firm_id"))
            {
                _filter = "\"firm_id\" = {firm}";
                IsFirms = true;
                return;
            }

            foreach (var key in keys)
            {
                if (tables.TryGetValue(key.Parent, out MovedTable? parent) && parent.IsFirms)
                {
                    _filter = $"\"{key.Column}\" IN (SELECT \"{key.ParentColumn}\" FROM \"{parent.Name}\" WHERE {parent._filter})";
                    IsFirms = true;
                    return;
                }
            }

            _filter = Has("tenant_id") ? "\"tenant_id\" = {tenant}" : "true";
        }

        /// <summary>The same rows on either side: how many, and the total of every numeric column.</summary>
        public string CompareSql(TenantId tenantId, FirmId firmId)
        {
            IEnumerable<string> totals = Columns
                .Where(column => IsNumeric(column.Type))
                .Select(column => $", coalesce(sum(\"{column.Name}\"), 0)");

            return $"SELECT concat_ws('|', count(*){string.Concat(totals)}) FROM \"{Name}\" WHERE {Filter(tenantId, firmId)}";
        }

        private static bool IsNumeric(string type) =>
            type.StartsWith("numeric", StringComparison.Ordinal)
            || type is "integer" or "bigint" or "smallint" or "double precision" or "real";

        private static string Literal(Guid value) => $"'{value:D}'::uuid";

        private bool Has(string column) => Columns.Exists(candidate => candidate.Name == column);
    }
}
