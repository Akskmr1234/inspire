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
    private readonly ConfigurationDbContext _context;
    private readonly ICurrentUser _currentUser;
    private readonly IPermissionChecker _permissions;
    private AdministrativeReach? _read;
    private IReadOnlyDictionary<Guid, RoleLevel>? _levels;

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
            return _read = new AdministrativeReach(
                RoleLevel.Company, new HashSet<FirmId>(), new HashSet<BranchId>(), new HashSet<string>());
        }

        IReadOnlySet<string> held = await _permissions.GetPermissionsAsync(caller, cancellationToken);
        RoleLevel level = await LevelOfUserAsync(caller, cancellationToken);

        List<UserFirmAccess> access = await _context.Users
            .Where(user => user.Id == caller)
            .SelectMany(user => user.FirmAccess)
            .ToListAsync(cancellationToken);

        return _read = new AdministrativeReach(
            level,
            access.Select(row => row.FirmId).ToHashSet(),
            access.Where(row => row.BranchId.HasValue).Select(row => row.BranchId!.Value).ToHashSet(),
            held);
    }

    /// <inheritdoc />
    public async Task<bool> ManagesAsync(UserId userId, CancellationToken cancellationToken = default)
    {
        AdministrativeReach reach = await ReadAsync(cancellationToken);

        if (reach.Unrestricted)
        {
            return true;
        }

        List<UserFirmAccess> access = await _context.Users
            .Where(user => user.Id == userId)
            .SelectMany(user => user.FirmAccess)
            .ToListAsync(cancellationToken);

        bool within = access.Exists(row => row.BranchId is { } branch
            ? reach.ReachesBranch(row.FirmId, branch)
            : reach.Level == RoleLevel.Firm && reach.Reaches(row.FirmId));

        if (!within)
        {
            return false;
        }

        // Themselves, or somebody below them: never a peer or anybody above.
        return userId == _currentUser.UserId
            || await LevelOfUserAsync(userId, cancellationToken) > reach.Level;
    }

    /// <inheritdoc />
    public async Task<IReadOnlyDictionary<Guid, RoleLevel>> RoleLevelsAsync(CancellationToken cancellationToken = default)
    {
        if (_levels is not null)
        {
            return _levels;
        }

        return _levels = await RoleLevels.ReadAsync(_context, cancellationToken);
    }

    /// <summary>A user's level: the highest of their roles, or staff for one with none.</summary>
    private async Task<RoleLevel> LevelOfUserAsync(UserId userId, CancellationToken cancellationToken)
    {
        IReadOnlyDictionary<Guid, RoleLevel> levels = await RoleLevelsAsync(cancellationToken);

        List<RoleId> held = await _context.Set<UserRole>()
            .Where(link => link.UserId == userId)
            .Select(link => link.RoleId)
            .ToListAsync(cancellationToken);

        return RoleLevels.Of(held, levels);
    }
}
