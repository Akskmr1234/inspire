using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Platform.Settings;
using ERP.Domain.Tenancy;
using ERP.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace ERP.Infrastructure.Security;

/// <summary>Reads a company's or a firm's sign-in look: its name, logo and colours.</summary>
/// <remarks>
/// <para>
/// Nobody is signed in to ask, so the company is found by its code in the configuration
/// store, as signing in finds it, and its firm and settings are read inside a scope of
/// that company - each in a fresh service scope, so the stores open under it, as the
/// background jobs that read every company's settings do.
/// </para>
/// <para>
/// A company's code shows its only firm's look where it has one firm, and its name alone
/// where it has several. A firm's code - where no company has that code - shows that
/// firm's look, and signs in to its company.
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

        if (tenant is not null)
        {
            return await ReadCompanyAsync(tenant, cancellationToken);
        }

        // No company's code: a firm's, as signing in takes it too.
        (Tenant Tenant, Firm Firm)? found =
            await SignInCodes.FindFirmAsync(_context, _tenantContext, company, cancellationToken);

        return found is { } match
            ? await ReadFirmAsync(match.Tenant, match.Firm, match.Firm.Code, cancellationToken)
            : null;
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

        return tenants.Count == 1 ? await ReadCompanyAsync(tenants[0], cancellationToken) : null;
    }

    /// <summary>
    /// A company's own look: its only firm's, where it has one firm. A company of several
    /// firms - often several businesses - has no one logo to show: its name, and the
    /// application's colours, with each firm's own look a firm code away.
    /// </summary>
    private async Task<LoginBranding> ReadCompanyAsync(Tenant tenant, CancellationToken cancellationToken)
    {
        List<Firm> firms;

        using (_tenantContext.BeginScope(tenant.Id))
        {
            using IServiceScope scope = _scopes.CreateScope();

            firms = await scope.ServiceProvider.GetRequiredService<ErpDbContext>().Firms
                .AsNoTracking()
                .Where(row => row.TenantId == tenant.Id && row.IsActive)
                .Take(2)
                .ToListAsync(cancellationToken);
        }

        return firms.Count == 1
            ? await ReadFirmAsync(tenant, firms[0], null, cancellationToken)
            : new LoginBranding(tenant.Code, tenant.Name, null, null, null, null);
    }

    private async Task<LoginBranding> ReadFirmAsync(
        Tenant tenant,
        Firm firm,
        string? firmCode,
        CancellationToken cancellationToken)
    {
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
            themes.Firm?.Mode,
            firmCode);
    }
}
