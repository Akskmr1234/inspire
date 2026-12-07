using System.Collections.Concurrent;
using ERP.Infrastructure.Persistence;
using ERP.SharedKernel.Abstractions;
using ERP.SharedKernel.Tenancy;
using Npgsql;

namespace ERP.Infrastructure.Tenancy;

/// <summary>Where a firm's database is, as registered in the configuration database.</summary>
/// <param name="Host">The server.</param>
/// <param name="Port">The port.</param>
/// <param name="Database">The database name.</param>
/// <param name="Username">The login the application uses for it.</param>
/// <param name="Schema">
/// The schema the firm's books are in, where they share the customer's database with its
/// other firms; <see langword="null"/> where the database is the firm's alone.
/// </param>
public sealed record FirmDatabaseLocation(string Host, int Port, string Database, string Username, string? Schema = null);

/// <summary>A firm's entry in the register.</summary>
/// <param name="TenantId">The firm's tenant.</param>
/// <param name="FirmId">The firm.</param>
/// <param name="Location">Where its books are.</param>
public sealed record FirmDatabaseEntry(TenantId TenantId, FirmId FirmId, FirmDatabaseLocation Location);

/// <summary>The register of firm databases, kept in the configuration database.</summary>
/// <remarks>
/// <para>
/// A firm with no entry keeps its books in the configuration database, as every firm did
/// before. A firm with one has them in its own database, and every request for that firm
/// is connected there by <see cref="FirmRoutingInterceptor"/>.
/// </para>
/// <para>
/// Read with Npgsql directly rather than through a context: the lookup happens while a
/// context's connection is being opened, and a context cannot be asked where its own
/// connection should go. Answers are kept for a minute, so the register is not read on
/// every query; a change made here clears its entry at once.
/// </para>
/// </remarks>
public sealed class FirmDatabaseRegistry
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(1);

    private readonly string _configuration;
    private readonly FirmDatabaseSecrets _secrets;
    private readonly IClock _clock;
    private readonly ConcurrentDictionary<FirmId, (string? ConnectionString, DateTimeOffset Until)> _cache = new();

    /// <summary>Initialises a new instance of the <see cref="FirmDatabaseRegistry"/> class.</summary>
    /// <param name="configurationConnectionString">The configuration database's connection string.</param>
    /// <param name="secrets">Protects the stored passwords.</param>
    /// <param name="clock">The clock.</param>
    public FirmDatabaseRegistry(string configurationConnectionString, FirmDatabaseSecrets secrets, IClock clock)
    {
        _configuration = configurationConnectionString;
        _secrets = secrets;
        _clock = clock;
    }

    /// <summary>Gets the configuration database's connection string.</summary>
    public string ConfigurationConnectionString => _configuration;

    /// <summary>The connection string for a firm's books.</summary>
    /// <param name="tenantId">The firm's tenant.</param>
    /// <param name="firmId">The firm.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>Its own database's, or <see langword="null"/> where its books are in the configuration database.</returns>
    public async Task<string?> ConnectionStringForAsync(
        TenantId tenantId,
        FirmId firmId,
        CancellationToken cancellationToken = default)
    {
        DateTimeOffset now = _clock.UtcNow;

        if (_cache.TryGetValue(firmId, out var cached) && cached.Until > now)
        {
            return cached.ConnectionString;
        }

        (FirmDatabaseLocation Location, string ProtectedPassword)? found =
            await ReadAsync(tenantId, firmId, cancellationToken);

        string? connectionString = found is { } entry
            ? Build(entry.Location, _secrets.Unprotect(entry.ProtectedPassword))
            : null;

        _cache[firmId] = (connectionString, now + Lifetime);

        return connectionString;
    }

    /// <summary>Where a firm's database is, without its password.</summary>
    /// <param name="tenantId">The firm's tenant.</param>
    /// <param name="firmId">The firm.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The location, or <see langword="null"/> where the firm has no database of its own.</returns>
    public async Task<FirmDatabaseLocation?> FindAsync(
        TenantId tenantId,
        FirmId firmId,
        CancellationToken cancellationToken = default) =>
        (await ReadAsync(tenantId, firmId, cancellationToken))?.Location;

    /// <summary>Records, or replaces, where a firm's database is.</summary>
    /// <param name="tenantId">The firm's tenant.</param>
    /// <param name="firmId">The firm.</param>
    /// <param name="location">Where it is.</param>
    /// <param name="password">The login's password, encrypted before it is stored.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>A task that completes when it is recorded.</returns>
    public async Task SaveAsync(
        TenantId tenantId,
        FirmId firmId,
        FirmDatabaseLocation location,
        string password,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(location);

        string protectedPassword = _secrets.Protect(password);

        await using NpgsqlConnection connection = await OpenAsync(tenantId, cancellationToken);
        await using NpgsqlCommand command = connection.CreateCommand();
        command.CommandText = """
            INSERT INTO firm_databases
                (firm_id, tenant_id, host, port, database_name, schema_name, username, protected_password, created_at_utc)
            VALUES (@firm, @tenant, @host, @port, @database, @schema, @username, @password, @now)
            ON CONFLICT (firm_id) DO UPDATE SET
                host = excluded.host,
                port = excluded.port,
                database_name = excluded.database_name,
                schema_name = excluded.schema_name,
                username = excluded.username,
                protected_password = excluded.protected_password,
                modified_at_utc = excluded.created_at_utc
            """;
        command.Parameters.AddWithValue("firm", firmId.Value);
        command.Parameters.AddWithValue("tenant", tenantId.Value);
        command.Parameters.AddWithValue("host", location.Host);
        command.Parameters.AddWithValue("port", location.Port);
        command.Parameters.AddWithValue("database", location.Database);
        command.Parameters.AddWithValue("schema", (object?)location.Schema ?? DBNull.Value);
        command.Parameters.AddWithValue("username", location.Username);
        command.Parameters.AddWithValue("password", protectedPassword);
        command.Parameters.AddWithValue("now", _clock.UtcNow);
        await command.ExecuteNonQueryAsync(cancellationToken);

        _cache.TryRemove(firmId, out _);
    }

    /// <summary>Removes a firm's entry, so its books are read from the configuration database again.</summary>
    /// <param name="tenantId">The firm's tenant.</param>
    /// <param name="firmId">The firm.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>Whether there was an entry.</returns>
    public async Task<bool> RemoveAsync(
        TenantId tenantId,
        FirmId firmId,
        CancellationToken cancellationToken = default)
    {
        await using NpgsqlConnection connection = await OpenAsync(tenantId, cancellationToken);
        await using NpgsqlCommand command = connection.CreateCommand();
        command.CommandText = "DELETE FROM firm_databases WHERE firm_id = @firm";
        command.Parameters.AddWithValue("firm", firmId.Value);
        int removed = await command.ExecuteNonQueryAsync(cancellationToken);

        _cache.TryRemove(firmId, out _);

        return removed > 0;
    }

    /// <summary>Builds the connection string for a location, keeping the configuration database's other settings.</summary>
    /// <param name="location">Where the database is.</param>
    /// <param name="password">The login's password.</param>
    /// <returns>The connection string.</returns>
    public string Build(FirmDatabaseLocation location, string password)
    {
        ArgumentNullException.ThrowIfNull(location);

        // Pooling, SSL and timeouts carry over from the configuration database's, so a firm
        // database is reached the way the deployment already reaches its server.
        NpgsqlConnectionStringBuilder builder = new(_configuration)
        {
            Host = location.Host,
            Port = location.Port,
            Database = location.Database,
            Username = location.Username,
            Password = password,
        };

        // A firm sharing the customer's database is found through the search path: every
        // table is named without a schema, so its own schema comes first, and public after
        // it for anything installed server-wide.
        if (location.Schema is { Length: > 0 } schema)
        {
            builder.SearchPath = $"\"{schema}\", public";
        }

        return builder.ConnectionString;
    }

    /// <summary>Lists every firm in the register, across every tenant.</summary>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The entries, each with its connection string.</returns>
    /// <remarks>For bringing every firm's books up to date when the application starts.</remarks>
    public async Task<IReadOnlyList<(FirmDatabaseEntry Entry, Func<string> ConnectionString)>> ListAllAsync(
        CancellationToken cancellationToken = default)
    {
        List<TenantId> tenants = [];

        await using (NpgsqlConnection connection = new(_configuration))
        {
            await connection.OpenAsync(cancellationToken);
            await using NpgsqlCommand command = connection.CreateCommand();
            command.CommandText = "SELECT id FROM tenants";
            await using NpgsqlDataReader reader = await command.ExecuteReaderAsync(cancellationToken);

            while (await reader.ReadAsync(cancellationToken))
            {
                tenants.Add(new TenantId(reader.GetGuid(0)));
            }
        }

        // The connection string is built on demand, so a password that cannot be read is
        // that one firm's failure, met when its turn comes, rather than the whole list's.
        List<(FirmDatabaseEntry, Func<string>)> entries = [];

        foreach (TenantId tenant in tenants)
        {
            await using NpgsqlConnection connection = await OpenAsync(tenant, cancellationToken);
            await using NpgsqlCommand command = connection.CreateCommand();
            command.CommandText = """
                SELECT firm_id, host, port, database_name, username, schema_name, protected_password
                FROM firm_databases
                """;
            await using NpgsqlDataReader reader = await command.ExecuteReaderAsync(cancellationToken);

            while (await reader.ReadAsync(cancellationToken))
            {
                FirmDatabaseLocation location = new(
                    reader.GetString(1),
                    reader.GetInt32(2),
                    reader.GetString(3),
                    reader.GetString(4),
                    reader.IsDBNull(5) ? null : reader.GetString(5));

                string protectedPassword = reader.GetString(6);

                entries.Add((
                    new FirmDatabaseEntry(tenant, new FirmId(reader.GetGuid(0)), location),
                    () => Build(location, _secrets.Unprotect(protectedPassword))));
            }
        }

        return entries;
    }

    private async Task<(FirmDatabaseLocation Location, string ProtectedPassword)?> ReadAsync(
        TenantId tenantId,
        FirmId firmId,
        CancellationToken cancellationToken)
    {
        await using NpgsqlConnection connection = await OpenAsync(tenantId, cancellationToken);
        await using NpgsqlCommand command = connection.CreateCommand();
        command.CommandText = """
            SELECT host, port, database_name, username, protected_password, schema_name
            FROM firm_databases
            WHERE firm_id = @firm
            """;
        command.Parameters.AddWithValue("firm", firmId.Value);

        await using NpgsqlDataReader reader = await command.ExecuteReaderAsync(cancellationToken);

        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return (
            new FirmDatabaseLocation(
                reader.GetString(0),
                reader.GetInt32(1),
                reader.GetString(2),
                reader.GetString(3),
                reader.IsDBNull(5) ? null : reader.GetString(5)),
            reader.GetString(4));
    }

    private async Task<NpgsqlConnection> OpenAsync(TenantId tenantId, CancellationToken cancellationToken)
    {
        NpgsqlConnection connection = new(_configuration);

        try
        {
            await connection.OpenAsync(cancellationToken);

            // The register is behind row-level security like every tenant's table.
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
}
