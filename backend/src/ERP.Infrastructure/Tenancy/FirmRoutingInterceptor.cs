using System.Data.Common;
using ERP.Application.Abstractions.Tenancy;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace ERP.Infrastructure.Tenancy;

/// <summary>Points the books' connection at the database of the firm the request is for.</summary>
/// <remarks>
/// <para>
/// Decided each time the connection is opened rather than once when the context is made:
/// a background job opens a firm's scope after its context already exists, and a firm's
/// connection must never be left aimed at another firm's database.
/// </para>
/// <para>
/// A firm with no database of its own, and anything outside a firm - sign-in, startup,
/// migrations - goes to the configuration database, as everything did before.
/// </para>
/// </remarks>
public sealed class FirmRoutingInterceptor : DbConnectionInterceptor
{
    private readonly ITenantContext _tenantContext;
    private readonly FirmDatabaseRegistry _registry;

    /// <summary>Initialises a new instance of the <see cref="FirmRoutingInterceptor"/> class.</summary>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    /// <param name="registry">The register of firm databases.</param>
    public FirmRoutingInterceptor(ITenantContext tenantContext, FirmDatabaseRegistry registry)
    {
        _tenantContext = tenantContext;
        _registry = registry;
    }

    /// <inheritdoc />
    public override InterceptionResult ConnectionOpening(
        DbConnection connection,
        ConnectionEventData eventData,
        InterceptionResult result)
    {
        ArgumentNullException.ThrowIfNull(connection);

        // EF opens synchronously only where a caller asked it to; the answer is almost
        // always already cached.
        Route(connection, ResolveAsync(CancellationToken.None).GetAwaiter().GetResult());

        return base.ConnectionOpening(connection, eventData, result);
    }

    /// <inheritdoc />
    public override async ValueTask<InterceptionResult> ConnectionOpeningAsync(
        DbConnection connection,
        ConnectionEventData eventData,
        InterceptionResult result,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(connection);

        Route(connection, await ResolveAsync(cancellationToken));

        return await base.ConnectionOpeningAsync(connection, eventData, result, cancellationToken);
    }

    private static void Route(DbConnection connection, string target)
    {
        // Only a closed connection is handed to this, so it can be re-aimed freely.
        connection.ConnectionString = target;
    }

    private async Task<string> ResolveAsync(CancellationToken cancellationToken)
    {
        if (_tenantContext.IsResolved && _tenantContext.FirmId is { } firmId)
        {
            string? own = await _registry.ConnectionStringForAsync(
                _tenantContext.TenantId, firmId, cancellationToken);

            if (own is not null)
            {
                return own;
            }
        }

        return _registry.ConfigurationConnectionString;
    }
}
