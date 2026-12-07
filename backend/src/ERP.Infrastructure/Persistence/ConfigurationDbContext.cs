using ERP.Application.Abstractions.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence;

/// <summary>The configuration database: tenants, firms, users, roles and sign-in.</summary>
/// <remarks>
/// <para>
/// A firm's books may be kept in a database of its own, and <see cref="ErpDbContext"/>
/// follows the firm a request is for. Who may sign in, and to which firms, cannot: it
/// has to be known before there is a firm to follow. Everything about users, roles,
/// tenants and firms is therefore read and written here, always in the configuration
/// database, whichever firm the request is for.
/// </para>
/// <para>
/// The model is the same as the books', so a firm that has no database of its own keeps
/// its books here too, exactly as before.
/// </para>
/// </remarks>
public sealed class ConfigurationDbContext : ErpDbContext
{
    /// <summary>Initialises a new instance of the <see cref="ConfigurationDbContext"/> class.</summary>
    /// <param name="options">The context options.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    public ConfigurationDbContext(DbContextOptions<ConfigurationDbContext> options, ITenantContext tenantContext)
        : base(options, tenantContext)
    {
    }
}
