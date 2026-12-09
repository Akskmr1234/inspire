using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Platform.Settings;
using ERP.Domain.Tenancy;
using ERP.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace ERP.Infrastructure.Security;

/// <summary>Reads a company's sign-in look: the logo and colours of its first firm.</summary>
/// <remarks>
/// <para>
/// Nobody is signed in to ask, so the company is found by its code in the configuration
/// store, as signing in finds it, and its firm and settings are read inside a scope of
/// that company - each in a fresh service scope, so the stores open under it, as the
/// background jobs that read every company's settings do.
/// </para>
/// <para>
/// The company's first firm stands for it: the one first by code, which is the firm a
/// person works in until they switch, and the only one a company of one firm has. A
/// company with no firm yet still has its name.
/// </para>
/// </remarks>
public sealed class LoginBrandingReader : ILoginBrandingReader
{
    private readonly ConfigurationDbContext _context;
    private readonly IServiceScopeFactory _scopes;
    private readonly ITenantContext _tenantContext;

    /// <summary>Initialises a new instance of the <see cref="LoginBrandingReader"/> class.</summary>
    /// <param name="context">The configuration store, where companies are.</param>
    /// <param name="scopes">For a service scope per company and firm.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    public LoginBrandingReader(
        ConfigurationDbContext context,
        IServiceScopeFactory scopes,
        ITenantContext tenantContext)
    {
        _context = context;
        _scopes = scopes;
        _tenantContext = tenantContext;
    }

    /// <inheritdoc />
    public async Task<LoginBranding?> ReadAsync(string company, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(company);

        string code = company.Trim().ToLowerInvariant();

        Tenant? tenant = await _context.Tenants
            .AsNoTracking()
            .FirstOrDefaultAsync(row => row.Code == code && row.IsActive, cancellationToken);

        return tenant is null ? null : await ReadAsync(tenant, cancellationToken);
    }

    /// <inheritdoc />
    public async Task<LoginBranding?> ReadOnlyCompanyAsync(CancellationToken cancellationToken = default)
    {
        // Two at most, as signing in with no code takes them: one is the company, more is
        // a code to ask for.
        List<Tenant> tenants = await _context.Tenants
            .AsNoTracking()
            .Where(row => row.IsActive)
            .Take(2)
            .ToListAsync(cancellationToken);

        return tenants.Count == 1 ? await ReadAsync(tenants[0], cancellationToken) : null;
    }

    private async Task<LoginBranding> ReadAsync(Tenant tenant, CancellationToken cancellationToken)
    {
        Firm? firm;

        using (_tenantContext.BeginScope(tenant.Id))
        {
            using IServiceScope scope = _scopes.CreateScope();

            firm = await scope.ServiceProvider.GetRequiredService<ErpDbContext>().Firms
                .AsNoTracking()
                .Where(row => row.TenantId == tenant.Id && row.IsActive)
                .OrderBy(row => row.Code)
                .ThenBy(row => row.CreatedAtUtc)
                .FirstOrDefaultAsync(cancellationToken);
        }

        if (firm is null)
        {
            return new LoginBranding(tenant.Code, tenant.Name, null, null, null, null);
        }

        FirmThemes themes;

        using (_tenantContext.BeginScope(tenant.Id, firm.Id))
        {
            using IServiceScope scope = _scopes.CreateScope();

            themes = await scope.ServiceProvider.GetRequiredService<IFirmThemeReader>()
                .GetAsync(firm.Id, cancellationToken);
        }

        return new LoginBranding(
            tenant.Code,
            tenant.Name,
            firm.Name,
            themes.Logo,
            themes.Firm?.Accent,
            themes.Firm?.Mode);
    }
}
