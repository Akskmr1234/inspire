using System.Globalization;
using System.Text;
using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Platform.Firms;
using ERP.Infrastructure.Persistence;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace ERP.Infrastructure.Tenancy;

/// <summary>Creates, and keeps up to date, the schema or database a firm keeps its books in.</summary>
/// <remarks>
/// <para>
/// <see cref="FirmStorage.Schema"/>: one database per customer, named after the
/// configuration database and the tenant's code, with a schema in it for each firm.
/// <see cref="FirmStorage.Database"/>: a database for the firm alone.
/// <see cref="FirmStorage.Shared"/>: the books stay in the configuration database, as every
/// firm's did before.
/// </para>
/// <para>
/// Made on the same server, signed in to with the application's own login, and recorded in
/// the register of firm databases with that login's password encrypted. Its schema is the
/// books' migrations, applied there; it holds a copy of the firm's tenant, firm and branch
/// records for the books to refer to, and no users: those stay in the configuration database.
/// </para>
/// </remarks>
public sealed partial class FirmStoreProvisioner
{
    private readonly FirmDatabaseRegistry _registry;
    private readonly FirmDatabaseSecrets _secrets;
    private readonly ITenantContext _tenantContext;
    private readonly ILogger<FirmStoreProvisioner> _logger;

    /// <summary>Initialises a new instance of the <see cref="FirmStoreProvisioner"/> class.</summary>
    /// <param name="registry">The register of firm databases.</param>
    /// <param name="secrets">Protects the stored passwords.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    /// <param name="logger">The logger.</param>
    public FirmStoreProvisioner(
        FirmDatabaseRegistry registry,
        FirmDatabaseSecrets secrets,
        ITenantContext tenantContext,
        ILogger<FirmStoreProvisioner> logger)
    {
        _registry = registry;
        _secrets = secrets;
        _tenantContext = tenantContext;
        _logger = logger;
    }

    /// <summary>Says whether the books can be kept as asked, and if not, why not.</summary>
    /// <param name="storage">Where they are to be kept.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>Success, or the reason it cannot be done here.</returns>
    public async Task<Result> CheckAsync(FirmStorage storage, CancellationToken cancellationToken = default)
    {
        if (storage == FirmStorage.Shared)
        {
            return Result.Success();
        }

        if (!_secrets.IsConfigured)
        {
            return Result.Failure(Error.BusinessRule(
                "Firm.StorageNotConfigured",
                $"A firm cannot have a schema or database of its own until '{FirmDatabaseSecrets.KeySetting}' "
                + "is configured with 32 random bytes, base64 encoded."));
        }

        await using NpgsqlConnection connection = new(_registry.ConfigurationConnectionString);
        await connection.OpenAsync(cancellationToken);
        await using NpgsqlCommand command = connection.CreateCommand();
        command.CommandText = "SELECT rolsuper OR rolcreatedb FROM pg_roles WHERE rolname = current_user";

        return await command.ExecuteScalarAsync(cancellationToken) is true
            ? Result.Success()
            : Result.Failure(Error.BusinessRule(
                "Firm.CannotCreateDatabase",
                "Inspire's database login may not create databases, so the firm cannot have a schema or "
                + "database of its own. Grant it CREATEDB, or keep the firm's books with the others."));
    }

    /// <summary>Makes the schema or database a new firm keeps its books in, and records it.</summary>
    /// <param name="tenantId">The firm's tenant.</param>
    /// <param name="tenantCode">The tenant's code, which names the customer's database.</param>
    /// <param name="firmId">The firm, already saved in the configuration database.</param>
    /// <param name="firmCode">The firm's code, which names its schema or database.</param>
    /// <param name="storage">Where its books are to be kept.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>A task that completes when the firm's books can be written.</returns>
    public Task ProvisionAsync(
        TenantId tenantId,
        string tenantCode,
        FirmId firmId,
        string firmCode,
        FirmStorage storage,
        CancellationToken cancellationToken = default) =>
        ProvisionAsync(tenantId, tenantCode, firmId, firmCode, storage, register: true, cancellationToken);

    /// <summary>
    /// Makes a firm's store without pointing the firm at it: a firm whose books are being moved
    /// is pointed at its store only once they are there.
    /// </summary>
    /// <param name="tenantId">The firm's tenant.</param>
    /// <param name="tenantCode">The tenant's code.</param>
    /// <param name="firmId">The firm.</param>
    /// <param name="firmCode">The firm's code.</param>
    /// <param name="storage">A schema or a database of its own.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The store's connection string.</returns>
    public async Task<string> PrepareUnregisteredAsync(
        TenantId tenantId,
        string tenantCode,
        FirmId firmId,
        string firmCode,
        FirmStorage storage,
        CancellationToken cancellationToken = default)
    {
        await ProvisionAsync(tenantId, tenantCode, firmId, firmCode, storage, register: false, cancellationToken);
        (FirmDatabaseLocation location, string password) = Locate(tenantCode, firmCode, storage);

        return _registry.Build(location, password);
    }

    private async Task ProvisionAsync(
        TenantId tenantId,
        string tenantCode,
        FirmId firmId,
        string firmCode,
        FirmStorage storage,
        bool register,
        CancellationToken cancellationToken)
    {
        if (storage == FirmStorage.Shared)
        {
            return;
        }

        (FirmDatabaseLocation location, string password) = Locate(tenantCode, firmCode, storage);

        await CreateDatabaseAsync(location.Database, cancellationToken);

        if (location.Schema is { } schema)
        {
            await CreateSchemaAsync(_registry.Build(location with { Schema = null }, password), schema, cancellationToken);
        }

        await PrepareAsync(_registry.Build(location, password), tenantId, firmId, cancellationToken);

        if (register)
        {
            await _registry.SaveAsync(tenantId, firmId, location, password, cancellationToken);
        }

        LogProvisioned(_logger, firmCode, location.Database, location.Schema ?? "public");
    }

    /// <summary>Points a firm at the store made for it.</summary>
    /// <param name="tenantId">The firm's tenant.</param>
    /// <param name="firmId">The firm.</param>
    /// <param name="tenantCode">The tenant's code.</param>
    /// <param name="firmCode">The firm's code.</param>
    /// <param name="storage">A schema or a database of its own.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>A task that completes when the firm's books are read from it.</returns>
    public Task RegisterAsync(
        TenantId tenantId,
        FirmId firmId,
        string tenantCode,
        string firmCode,
        FirmStorage storage,
        CancellationToken cancellationToken = default)
    {
        (FirmDatabaseLocation location, string password) = Locate(tenantCode, firmCode, storage);

        return _registry.SaveAsync(tenantId, firmId, location, password, cancellationToken);
    }

    private (FirmDatabaseLocation Location, string Password) Locate(string tenantCode, string firmCode, FirmStorage storage)
    {
        NpgsqlConnectionStringBuilder configuration = new(_registry.ConfigurationConnectionString);
        string stem = configuration.Database ?? "inspire";

        FirmDatabaseLocation location = storage == FirmStorage.Schema
            ? new FirmDatabaseLocation(
                configuration.Host ?? "localhost",
                configuration.Port,
                Name($"{stem}_{tenantCode}"),
                configuration.Username ?? string.Empty,
                Name($"firm_{firmCode}"))
            : new FirmDatabaseLocation(
                configuration.Host ?? "localhost",
                configuration.Port,
                Name($"{stem}_{tenantCode}_{firmCode}"),
                configuration.Username ?? string.Empty);

        return (location, configuration.Password ?? string.Empty);
    }

    /// <summary>Brings the copy of a firm's tenant, firm and branches in its books up to date.</summary>
    /// <param name="tenantId">The firm's tenant.</param>
    /// <param name="firmId">The firm.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>A task that completes when they match; at once for a firm with no store of its own.</returns>
    public async Task SyncAsync(TenantId tenantId, FirmId firmId, CancellationToken cancellationToken = default)
    {
        string? connectionString = await _registry.ConnectionStringForAsync(tenantId, firmId, cancellationToken);

        if (connectionString is null)
        {
            return;
        }

        await using NpgsqlConnection source = new(_registry.ConfigurationConnectionString);
        await using NpgsqlConnection destination = new(connectionString);
        await source.OpenAsync(cancellationToken);
        await destination.OpenAsync(cancellationToken);

        await FirmRowCopier.CopyAsync(source, destination, tenantId, firmId, cancellationToken);
    }

    /// <summary>Brings every firm's own books up to date: their schema, and their copy of the firm.</summary>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>A task that completes when all are up to date.</returns>
    public async Task MigrateAllAsync(CancellationToken cancellationToken = default)
    {
        foreach ((FirmDatabaseEntry entry, Func<string> connectionString) in await _registry.ListAllAsync(cancellationToken))
        {
            // One firm whose store cannot be reached - its server down, its password stored
            // under a key since changed - is logged and left; the others still start, and
            // only that firm's screens fail until it is put right.
            try
            {
                await PrepareAsync(connectionString(), entry.TenantId, entry.FirmId, cancellationToken);
                LogMigrated(_logger, entry.Location.Database, entry.Location.Schema ?? "public");
            }
            catch (Exception exception) when (exception is NpgsqlException
                or System.Security.Cryptography.CryptographicException
                or InvalidOperationException
                or TimeoutException)
            {
                LogNotMigrated(_logger, exception, entry.Location.Database, entry.Location.Schema ?? "public");
            }
        }
    }

    /// <summary>A name PostgreSQL accepts without quoting: lower case letters, digits and underscores.</summary>
    /// <param name="name">The name wanted.</param>
    /// <returns>The name as it is used.</returns>
    public static string Name(string name)
    {
        ArgumentNullException.ThrowIfNull(name);

        StringBuilder safe = new();

        foreach (char character in name.ToLowerInvariant())
        {
            safe.Append(character is (>= 'a' and <= 'z') or (>= '0' and <= '9') or '_' ? character : '_');
        }

        if (safe.Length == 0 || char.IsDigit(safe[0]))
        {
            safe.Insert(0, '_');
        }

        return safe.Length > 63 ? safe.ToString(0, 63) : safe.ToString();
    }

    [LoggerMessage(EventId = 4201, Level = LogLevel.Information, Message = "Firm {Firm} keeps its books in database '{Database}', schema '{Schema}'.")]
    private static partial void LogProvisioned(ILogger logger, string firm, string database, string schema);

    [LoggerMessage(EventId = 4202, Level = LogLevel.Information, Message = "Brought the books in database '{Database}', schema '{Schema}' up to date.")]
    private static partial void LogMigrated(ILogger logger, string database, string schema);

    [LoggerMessage(EventId = 4203, Level = LogLevel.Error, Message = "Could not bring the books in database '{Database}', schema '{Schema}' up to date; that firm's screens will fail until it is put right.")]
    private static partial void LogNotMigrated(ILogger logger, Exception exception, string database, string schema);

    [System.Diagnostics.CodeAnalysis.SuppressMessage(
        "Security",
        "S2077:Formatting SQL queries is security-sensitive",
        Justification = "CREATE DATABASE takes no parameters; the name has been through Name().")]
    private async Task CreateDatabaseAsync(string database, CancellationToken cancellationToken)
    {
        await using NpgsqlConnection connection = new(_registry.ConfigurationConnectionString);
        await connection.OpenAsync(cancellationToken);

        await using NpgsqlCommand exists = connection.CreateCommand();
        exists.CommandText = "SELECT 1 FROM pg_database WHERE datname = @name";
        exists.Parameters.AddWithValue("name", database);

        if (await exists.ExecuteScalarAsync(cancellationToken) is not null)
        {
            return;
        }

        try
        {
            await using NpgsqlCommand create = connection.CreateCommand();
            create.CommandText = $"CREATE DATABASE \"{database}\"";
            await create.ExecuteNonQueryAsync(cancellationToken);
        }
        catch (PostgresException exception) when (exception.SqlState == PostgresErrorCodes.DuplicateDatabase)
        {
            // Made by another firm of the same customer in the meantime.
        }
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage(
        "Security",
        "S2077:Formatting SQL queries is security-sensitive",
        Justification = "CREATE SCHEMA takes no parameters; the name has been through Name().")]
    private static async Task CreateSchemaAsync(string connectionString, string schema, CancellationToken cancellationToken)
    {
        await using NpgsqlConnection connection = new(connectionString);
        await connection.OpenAsync(cancellationToken);
        await using NpgsqlCommand command = connection.CreateCommand();
        command.CommandText = string.Create(CultureInfo.InvariantCulture, $"CREATE SCHEMA IF NOT EXISTS \"{schema}\"");
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private async Task PrepareAsync(
        string connectionString,
        TenantId tenantId,
        FirmId firmId,
        CancellationToken cancellationToken)
    {
        DbContextOptions<ErpDbContext> options = new DbContextOptionsBuilder<ErpDbContext>()
            .UseNpgsql(connectionString, npgsql => npgsql.MigrationsAssembly(typeof(ErpDbContext).Assembly.FullName))
            .ReplaceService<IMigrationsSqlGenerator, FirmSchemaMigrationsSqlGenerator>()
            .Options;

        await using (ErpDbContext context = new(options, _tenantContext))
        {
            await context.Database.MigrateAsync(cancellationToken);
        }

        await using NpgsqlConnection destination = new(connectionString);
        await destination.OpenAsync(cancellationToken);

        // Users and roles are the configuration database's alone; the books' references to
        // them are kept, without a key into tables that are empty here.
        await using (NpgsqlCommand detach = destination.CreateCommand())
        {
            detach.CommandText = """
                DO $$
                DECLARE
                    reference record;
                BEGIN
                    FOR reference IN
                        SELECT referring.relname AS table_name, constraint_row.conname AS constraint_name
                        FROM pg_constraint AS constraint_row
                        JOIN pg_class AS referring ON referring.oid = constraint_row.conrelid
                        JOIN pg_namespace AS namespace ON namespace.oid = referring.relnamespace
                        JOIN pg_class AS referred ON referred.oid = constraint_row.confrelid
                        WHERE constraint_row.contype = 'f'
                          AND namespace.nspname = current_schema()
                          AND referred.relname IN ('users', 'roles', 'permissions')
                          AND referring.relname NOT IN (
                              'users', 'roles', 'permissions', 'user_roles', 'role_permissions', 'role_menus',
                              'refresh_tokens', 'user_mfa_factors', 'user_firm_access')
                    LOOP
                        EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', reference.table_name, reference.constraint_name);
                    END LOOP;
                END $$;
                """;
            await detach.ExecuteNonQueryAsync(cancellationToken);
        }

        await using NpgsqlConnection source = new(_registry.ConfigurationConnectionString);
        await source.OpenAsync(cancellationToken);

        await FirmRowCopier.CopyAsync(source, destination, tenantId, firmId, cancellationToken);
        await FirmDashboardRoles.GiveAsync(source, destination, firmId, cancellationToken);
    }
}
