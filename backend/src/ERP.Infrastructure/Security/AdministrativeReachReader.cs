using ERP.Application.Abstractions.Security;
using ERP.Application.Abstractions.Tenancy;
using ERP.Domain.Identity;
using ERP.Infrastructure.Persistence;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Security;

/// <summary>Reads how far the person signed in may administer, from the configuration database.</summary>
public sealed class AdministrativeReachReader : IAdministrativeReach
{
    /// <summary>What the permission checker returns for a role that grants everything.</summary>
    private const string Everything = "*";

    private readonly ConfigurationDbContext _context;
    private readonly ICurrentUser _currentUser;
    private readonly IPermissionChecker _permissions;
    private AdministrativeReach? _read;

    /// <summary>Initialises a new instance of the <see cref="AdministrativeReachReader"/> class.</summary>
    /// <param name="context">The configuration database, where users, roles and firm access are kept.</param>
    /// <param name="currentUser">The person signed in.</param>
    /// <param name="permissions">The rights people hold.</param>
    public AdministrativeReachReader(
        ConfigurationDbContext context,
        ICurrentUser currentUser,
        IPermissionChecker permissions)
    {
        _context = context;
        _currentUser = currentUser;
        _permissions = permissions;
    }

    /// <inheritdoc />
    public async Task<AdministrativeReach> ReadAsync(CancellationToken cancellationToken = default)
    {
        if (_read is not null)
        {
            return _read;
        }

        UserId caller = _currentUser.UserId;

        // The platform acting for itself - seeding, a job - is not somebody to be confined.
        if (caller == UserId.System)
        {
            return _read = new AdministrativeReach(true, new HashSet<FirmId>(), new HashSet<string>());
        }

        IReadOnlySet<string> held = await _permissions.GetPermissionsAsync(caller, cancellationToken);

        bool everything = held.Contains(Everything)
            || await _context.Roles.AnyAsync(
                role => role.GrantsAllPermissions
                    && _context.Set<UserRole>().Any(link => link.UserId == caller && link.RoleId == role.Id),
                cancellationToken);

        List<FirmId> firms = await _context.Users
            .Where(user => user.Id == caller)
            .SelectMany(user => user.FirmAccess.Select(access => access.FirmId))
            .Distinct()
            .ToListAsync(cancellationToken);

        return _read = new AdministrativeReach(everything, firms.ToHashSet(), held);
    }

    /// <inheritdoc />
    public async Task<bool> ManagesAsync(UserId userId, CancellationToken cancellationToken = default)
    {
        AdministrativeReach reach = await ReadAsync(cancellationToken);

        if (reach.Unrestricted)
        {
            return true;
        }

        List<FirmId> firms = [.. reach.Firms];

        bool inMyFirms = await _context.Users
            .Where(user => user.Id == userId)
            .SelectMany(user => user.FirmAccess)
            .AnyAsync(access => firms.Contains(access.FirmId), cancellationToken);

        bool companyAdministrator = await _context.Roles.AnyAsync(
            role => role.GrantsAllPermissions
                && _context.Set<UserRole>().Any(link => link.UserId == userId && link.RoleId == role.Id),
            cancellationToken);

        return inMyFirms && !companyAdministrator;
    }
}
