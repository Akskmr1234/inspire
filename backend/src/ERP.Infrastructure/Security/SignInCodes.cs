using ERP.Application.Abstractions.Tenancy;
using ERP.Domain.Tenancy;
using ERP.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Security;

/// <summary>
/// What a code typed on the sign-in screen names, where no company has it: a firm, by the
/// firm's own code.
/// </summary>
/// <remarks>
/// <para>
/// A company's firms are often businesses of their own, and the people in each know it by
/// its code (STRT for Startech) rather than by the company's. So a code that is no
/// company's is looked for among the firms, and signs in to the company that has it.
/// </para>
/// <para>
/// Firms are kept apart by company in the database, so each company is asked in turn,
/// under its own scope. A code more than one company has a firm with names nobody in
/// particular, and is no match: the company's own code tells them apart.
/// </para>
/// </remarks>
internal static class SignInCodes
{
    /// <summary>Finds the one active firm with this code, and the active company it is in.</summary>
    /// <param name="context">The configuration store, where companies and firms are.</param>
    /// <param name="tenantContext">The ambient tenant scope, set for each company in turn.</param>
    /// <param name="code">The code, in any case.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The company and the firm; null where no firm, or more than one, has the code.</returns>
    public static async Task<(Tenant Tenant, Firm Firm)?> FindFirmAsync(
        ConfigurationDbContext context,
        ITenantContext tenantContext,
        string code,
        CancellationToken cancellationToken)
    {
        string firmCode = code.Trim().ToUpperInvariant();

        if (firmCode.Length == 0)
        {
            return null;
        }

        List<Tenant> tenants = await context.Tenants
            .AsNoTracking()
            .Where(row => row.IsActive)
            .OrderBy(row => row.Code)
            .ToListAsync(cancellationToken);

        (Tenant Tenant, Firm Firm)? found = null;

        foreach (Tenant tenant in tenants)
        {
            Firm? firm;

            using (tenantContext.BeginScope(tenant.Id))
            {
                firm = await context.Firms
                    .AsNoTracking()
                    .FirstOrDefaultAsync(
                        row => row.TenantId == tenant.Id && row.Code == firmCode && row.IsActive,
                        cancellationToken);
            }

            if (firm is null)
            {
                continue;
            }

            if (found is not null)
            {
                return null;
            }

            found = (tenant, firm);
        }

        return found;
    }
}
