using ERP.Infrastructure.Persistence.Seeding;
using ERP.SharedKernel.Tenancy;
using Npgsql;

namespace ERP.Infrastructure.Tenancy;

/// <summary>Shows the dashboards of a firm with a store of its own to the roles they are for.</summary>
/// <remarks>
/// Roles are kept in the configuration database, and a new firm's dashboards used to look for
/// them in the firm's own store, where there are none: they were given to nobody, and nobody
/// saw them. A firm where any dashboard is given to anybody is left as it has been arranged.
/// </remarks>
internal static class FirmDashboardRoles
{
    /// <summary>Gives the built-in dashboards to their roles, where no dashboard is given to any.</summary>
    /// <param name="configuration">The configuration database, opened in the tenant's scope.</param>
    /// <param name="books">The firm's books, opened in the tenant's scope.</param>
    /// <param name="firmId">The firm.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>A task that completes when they are given.</returns>
    public static async Task GiveAsync(
        NpgsqlConnection configuration,
        NpgsqlConnection books,
        FirmId firmId,
        CancellationToken cancellationToken)
    {
        foreach (DashboardBlueprint blueprint in DashboardCatalogue.Default)
        {
            Guid[] roles = await RolesAsync(configuration, blueprint.RoleNames, cancellationToken);

            await using NpgsqlCommand give = books.CreateCommand();
            give.CommandText = """
                INSERT INTO dashboard_roles (dashboard_id, role_id, tenant_id)
                SELECT dashboard.id, role.id, dashboard.tenant_id
                FROM dashboards dashboard CROSS JOIN unnest(@roles) AS role(id)
                WHERE dashboard.firm_id = @firm AND dashboard.code = @code
                  AND NOT EXISTS (SELECT 1 FROM dashboard_roles)
                """;
            give.Parameters.AddWithValue("roles", roles);
            give.Parameters.AddWithValue("firm", firmId.Value);
            give.Parameters.AddWithValue("code", blueprint.Code);
            await give.ExecuteNonQueryAsync(cancellationToken);
        }
    }

    private static async Task<Guid[]> RolesAsync(
        NpgsqlConnection configuration,
        IReadOnlyList<string> names,
        CancellationToken cancellationToken)
    {
        await using NpgsqlCommand read = configuration.CreateCommand();
        read.CommandText = "SELECT COALESCE(array_agg(id), '{}') FROM roles WHERE name = ANY(@names)";
        read.Parameters.AddWithValue("names", names.ToArray());

        return (Guid[])(await read.ExecuteScalarAsync(cancellationToken))!;
    }
}
