using ERP.Application.Abstractions.Security;
using ERP.Domain.Identity;
using ERP.Domain.Tenancy;
using ERP.Infrastructure.Persistence;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Security;

/// <summary>Where roles and the people holding them stand in the company's chain of administration.</summary>
internal static class RoleLevels
{
    /// <summary>The level of every role of the company, by its id.</summary>
    /// <param name="context">The configuration database, where roles are kept.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Each role's level.</returns>
    public static async Task<IReadOnlyDictionary<Guid, RoleLevel>> ReadAsync(
        ConfigurationDbContext context,
        CancellationToken cancellationToken)
    {
        var roles = await context.Roles
            .AsNoTracking()
            .Select(role => new { role.Id, role.GrantsAllPermissions })
            .ToListAsync(cancellationToken);

        var grants = await context.Set<RolePermission>()
            .AsNoTracking()
            .Join(
                context.Permissions,
                grant => grant.PermissionId,
                permission => permission.Id,
                (grant, permission) => new { grant.RoleId, permission.Code })
            .ToListAsync(cancellationToken);

        ILookup<RoleId, string> codes = grants.ToLookup(row => row.RoleId, row => row.Code);

        return roles.ToDictionary(
            role => role.Id.Value,
            role => RoleHierarchy.LevelOf(role.GrantsAllPermissions, codes[role.Id]));
    }

    /// <summary>A user's level: the highest of the roles they hold, or staff for one with none.</summary>
    /// <param name="roles">The roles they hold.</param>
    /// <param name="levels">Every role's level.</param>
    /// <returns>Their level.</returns>
    public static RoleLevel Of(IEnumerable<RoleId> roles, IReadOnlyDictionary<Guid, RoleLevel> levels) =>
        roles
            .Select(role => levels.GetValueOrDefault(role.Value, RoleLevel.Staff))
            .DefaultIfEmpty(RoleLevel.Staff)
            .Min();

    /// <summary>
    /// Gives somebody who administers firms - a Firm Administrator - every branch of the firms
    /// they work in, so they can switch to any branch they administer, one added since
    /// included. Nobody else is touched: an administrator of the whole company reaches every
    /// firm without working in it, and keeps the branches chosen for them.
    /// </summary>
    /// <param name="context">The configuration database.</param>
    /// <param name="user">The user, tracked, with their firm access loaded.</param>
    /// <param name="level">Their level.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Whether anything was given.</returns>
    public static async Task<bool> GiveEveryBranchTheyAdministerAsync(
        ConfigurationDbContext context,
        User user,
        RoleLevel level,
        CancellationToken cancellationToken)
    {
        if (level != RoleLevel.Firm)
        {
            return false;
        }

        HashSet<FirmId> theirs = [.. user.FirmAccess.Select(access => access.FirmId)];
        int before = user.FirmAccess.Count;

        foreach (Firm firm in (await context.Firms.Include(firm => firm.Branches).ToListAsync(cancellationToken))
            .Where(firm => theirs.Contains(firm.Id)))
        {
            foreach (Branch branch in firm.Branches)
            {
                user.GrantFirmAccess(firm.Id, branch.Id);
            }
        }

        return user.FirmAccess.Count != before;
    }

    /// <summary>
    /// The firms a user sees the whole of: every firm they work in for those who administer
    /// the company or its firms, and for anybody else those they work in without a branch
    /// being named, or whose every open branch is theirs. In the rest they are shown only
    /// their own branches' documents.
    /// </summary>
    /// <param name="context">The configuration database.</param>
    /// <param name="user">The user, with their firm access loaded.</param>
    /// <param name="level">Their level.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The firms.</returns>
    public static async Task<IReadOnlyCollection<FirmId>> FirmsSeenWholeAsync(
        ConfigurationDbContext context,
        User user,
        RoleLevel level,
        CancellationToken cancellationToken)
    {
        ILookup<FirmId, BranchId?> theirs = user.FirmAccess.ToLookup(access => access.FirmId, access => access.BranchId);

        if (level <= RoleLevel.Firm)
        {
            return [.. theirs.Select(firm => firm.Key)];
        }

        List<FirmId> worked = [.. theirs.Select(firm => firm.Key)];
        List<Firm> firms = await context.Firms
            .AsNoTracking()
            .Include(firm => firm.Branches)
            .Where(firm => worked.Contains(firm.Id))
            .ToListAsync(cancellationToken);

        return
        [
            .. firms
                .Where(firm => theirs[firm.Id].Contains(null)
                    || firm.Branches.Where(branch => branch.IsActive).All(branch => theirs[firm.Id].Contains(branch.Id)))
                .Select(firm => firm.Id),
        ];
    }
}
