using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Platform.Firms;
using ERP.Infrastructure.Persistence;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace ERP.Infrastructure.Tenancy;

/// <summary>Registers the database each firm keeps its books in.</summary>
/// <remarks>
/// A database is accepted only once Inspire can sign in to it and it already holds the
/// firm - its schema applied and the firm's own record present. Pointing a firm at an
/// empty or wrong database would leave every screen of that firm failing, so that is
/// refused here instead.
/// </remarks>
public sealed class FirmDatabaseAdministration : IFirmDatabaseAdministration
{
    private const int DefaultPort = 5432;

    private readonly ConfigurationDbContext _context;
    private readonly FirmDatabaseRegistry _registry;
    private readonly FirmDatabaseSecrets _secrets;
    private readonly ITenantContext _tenantContext;

    /// <summary>Initialises a new instance of the <see cref="FirmDatabaseAdministration"/> class.</summary>
    /// <param name="context">The configuration database.</param>
    /// <param name="registry">The register of firm databases.</param>
    /// <param name="secrets">Protects the stored passwords.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    public FirmDatabaseAdministration(
        ConfigurationDbContext context,
        FirmDatabaseRegistry registry,
        FirmDatabaseSecrets secrets,
        ITenantContext tenantContext)
    {
        _context = context;
        _registry = registry;
        _secrets = secrets;
        _tenantContext = tenantContext;
    }

    /// <inheritdoc />
    public async Task<Result<FirmDatabaseView>> GetAsync(Guid firmId, CancellationToken cancellationToken = default)
    {
        if (!await FirmExistsAsync(firmId, cancellationToken))
        {
            return FirmNotFound();
        }

        return await DescribeAsync(firmId, cancellationToken);
    }

    /// <inheritdoc />
    public async Task<Result<FirmDatabaseView>> SaveAsync(
        Guid firmId,
        SaveFirmDatabaseRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (!await FirmExistsAsync(firmId, cancellationToken))
        {
            return FirmNotFound();
        }

        if (!_secrets.IsConfigured)
        {
            return Result.Failure<FirmDatabaseView>(Error.BusinessRule(
                "FirmDatabase.NoKey",
                $"Firm databases cannot be registered until '{FirmDatabaseSecrets.KeySetting}' is configured "
                + "with 32 random bytes, base64 encoded."));
        }

        int port = request.Port ?? DefaultPort;

        if (string.IsNullOrWhiteSpace(request.Host)
            || string.IsNullOrWhiteSpace(request.Database)
            || string.IsNullOrWhiteSpace(request.Username)
            || string.IsNullOrEmpty(request.Password)
            || port is < 1 or > 65535)
        {
            return Result.Failure<FirmDatabaseView>(Error.Validation(
                "FirmDatabase.Incomplete",
                "The server, port, database, login and password are all needed."));
        }

        FirmDatabaseLocation location = new(
            request.Host.Trim(), port, request.Database.Trim(), request.Username.Trim());

        Result reachable = await CheckAsync(
            _registry.Build(location, request.Password), _tenantContext.TenantId, firmId, cancellationToken);

        if (reachable.IsFailure)
        {
            return Result.Failure<FirmDatabaseView>(reachable.Error);
        }

        await _registry.SaveAsync(
            _tenantContext.TenantId, new FirmId(firmId), location, request.Password, cancellationToken);

        return await DescribeAsync(firmId, cancellationToken);
    }

    /// <inheritdoc />
    public async Task<Result<FirmDatabaseView>> RemoveAsync(Guid firmId, CancellationToken cancellationToken = default)
    {
        if (!await FirmExistsAsync(firmId, cancellationToken))
        {
            return FirmNotFound();
        }

        await _registry.RemoveAsync(_tenantContext.TenantId, new FirmId(firmId), cancellationToken);

        return await DescribeAsync(firmId, cancellationToken);
    }

    private static Result<FirmDatabaseView> FirmNotFound() =>
        Result.Failure<FirmDatabaseView>(Error.NotFound("Firm.NotFound", "There is no such firm."));

    private static async Task<Result> CheckAsync(
        string connectionString,
        TenantId tenantId,
        Guid firmId,
        CancellationToken cancellationToken)
    {
        try
        {
            await using NpgsqlConnection connection = new(connectionString);
            await connection.OpenAsync(cancellationToken);

            await using NpgsqlCommand command = connection.CreateCommand();

            // Behind row-level security there, as here, so the tenant is set first.
            command.CommandText = $"SELECT set_config('{RowLevelSecurity.TenantSetting}', @tenant, false)";
            command.Parameters.AddWithValue("tenant", tenantId.Value.ToString());
            await command.ExecuteNonQueryAsync(cancellationToken);

            command.Parameters.Clear();
            command.CommandText = "SELECT count(*) FROM firms WHERE id = @firm";
            command.Parameters.AddWithValue("firm", firmId);
            long found = (long)(await command.ExecuteScalarAsync(cancellationToken) ?? 0L);

            return found == 1
                ? Result.Success()
                : Result.Failure(Error.BusinessRule(
                    "FirmDatabase.WrongDatabase",
                    "That database does not hold this firm. Set it up for the firm before switching to it."));
        }
        catch (PostgresException exception) when (exception.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            return Result.Failure(Error.BusinessRule(
                "FirmDatabase.NotSetUp",
                "That database has no Inspire tables yet. Set it up for the firm before switching to it."));
        }
        catch (Exception exception) when (exception is NpgsqlException or TimeoutException or ArgumentException)
        {
            return Result.Failure(Error.BusinessRule(
                "FirmDatabase.Unreachable",
                $"Inspire could not sign in to that database: {exception.Message}"));
        }
    }

    private Task<bool> FirmExistsAsync(Guid firmId, CancellationToken cancellationToken)
    {
        FirmId id = new(firmId);

        return _context.Firms.AnyAsync(firm => firm.Id == id, cancellationToken);
    }

    private async Task<Result<FirmDatabaseView>> DescribeAsync(Guid firmId, CancellationToken cancellationToken)
    {
        FirmDatabaseLocation? location = await _registry.FindAsync(
            _tenantContext.TenantId, new FirmId(firmId), cancellationToken);

        return Result.Success(location is null
            ? new FirmDatabaseView(firmId, false, null, null, null, null)
            : new FirmDatabaseView(firmId, true, location.Host, location.Port, location.Database, location.Username));
    }
}
