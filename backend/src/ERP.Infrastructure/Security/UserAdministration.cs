using ERP.Application.Abstractions.Security;
using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Platform.Users;
using ERP.Domain.Identity;
using ERP.Domain.Tenancy;
using ERP.Infrastructure.Persistence;
using ERP.SharedKernel.Abstractions;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Security;

/// <summary>The EF Core implementation of <see cref="IUserAdministration"/>.</summary>
/// <remarks>
/// <para>
/// Two rules hold whatever is asked. The tenant always keeps at least one active user
/// with a role that grants everything, so nobody can lock the firm out of its own
/// administration; and nobody deactivates themselves, which is the same mistake made by
/// one person.
/// </para>
/// <para>
/// Every change to who holds what is followed by clearing the cached permission sets, so
/// a role taken away stops working on the next request rather than two minutes later.
/// </para>
/// </remarks>
public sealed class UserAdministration : IUserAdministration
{
    private readonly ConfigurationDbContext _context;
    private readonly IPasswordHasher _passwordHasher;
    private readonly IPermissionChecker _permissionChecker;
    private readonly ITenantContext _tenantContext;
    private readonly ICurrentUser _currentUser;
    private readonly IClock _clock;
    private readonly IAdministrativeReach _reach;

    /// <summary>Initialises a new instance of the <see cref="UserAdministration"/> class.</summary>
    /// <param name="context">The database context.</param>
    /// <param name="passwordHasher">Hashes starting passwords.</param>
    /// <param name="permissionChecker">The permission cache, cleared on every change.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    /// <param name="currentUser">The administrator making the change.</param>
    /// <param name="clock">The clock.</param>
    /// <param name="reach">
    /// How far the administrator making the change reaches: a Firm Administrator manages only
    /// the people of their own firms, and gives no right they do not hold themselves.
    /// </param>
    public UserAdministration(
        ConfigurationDbContext context,
        IPasswordHasher passwordHasher,
        IPermissionChecker permissionChecker,
        ITenantContext tenantContext,
        ICurrentUser currentUser,
        IClock clock,
        IAdministrativeReach reach)
    {
        _context = context;
        _passwordHasher = passwordHasher;
        _permissionChecker = permissionChecker;
        _tenantContext = tenantContext;
        _currentUser = currentUser;
        _clock = clock;
        _reach = reach;
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<UserSummary>> ListUsersAsync(
        CancellationToken cancellationToken = default)
    {
        List<User> users = await _context.Users
            .AsNoTracking()
            .Include(user => user.Roles)
            .Include(user => user.FirmAccess)
            .OrderBy(user => user.UserName)
            .ToListAsync(cancellationToken);

        AdministrativeReach reach = await _reach.ReadAsync(cancellationToken);

        if (!reach.Unrestricted)
        {
            // Somebody who administers only their own firms sees the people of those firms,
            // and not the administrators of the whole company, whom they cannot manage.
            HashSet<RoleId> everything = [.. await _context.Roles
                .Where(role => role.GrantsAllPermissions)
                .Select(role => role.Id)
                .ToListAsync(cancellationToken)];

            users = users
                .Where(user => user.FirmAccess.Any(access => reach.Reaches(access.FirmId))
                    && !user.Roles.Any(link => everything.Contains(link.RoleId)))
                .ToList();
        }

        return [.. users.Select(Describe)];
    }

    /// <inheritdoc />
    public async Task<Result<UserSummary>> CreateUserAsync(
        SaveUserRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        Result policy = PasswordPolicy.Validate(request.Password);

        if (policy.IsFailure)
        {
            return Result.Failure<UserSummary>(policy.Error);
        }

        Result<IReadOnlyList<Role>> roles = await LoadRolesAsync(request.RoleIds, cancellationToken);

        if (roles.IsFailure)
        {
            return Result.Failure<UserSummary>(roles.Error);
        }

        Func<Role, bool> grantable = await GrantableAsync(cancellationToken);

        if (roles.Value.FirstOrDefault(role => !grantable(role)) is { } beyond)
        {
            return Result.Failure<UserSummary>(Beyond(beyond));
        }

        Result<User> created = User.Create(
            _tenantContext.TenantId,
            request.UserName,
            request.Email,
            request.DisplayName,
            _passwordHasher.Hash(request.Password!));

        if (created.IsFailure)
        {
            return Result.Failure<UserSummary>(created.Error);
        }

        User user = created.Value;

        Result unique = await EnsureUniqueAsync(user.UserName, user.Email, null, cancellationToken);

        if (unique.IsFailure)
        {
            return Result.Failure<UserSummary>(unique.Error);
        }

        user.SetContactDetails(request.DisplayName, request.MobileNumber);

        foreach (Role role in roles.Value)
        {
            user.AssignRole(role.Id);
        }

        // Unless the branches were chosen, every branch of the firm the person adding them
        // is working in - not every firm of the company, which made each new user free of
        // all of them until somebody thought to untick the rest. A user who could sign in
        // but reach no firm would see an empty screen with no reason, so it is never none.
        if (request.BranchIds is null)
        {
            AdministrativeReach reach = await _reach.ReadAsync(cancellationToken);
            FirmId? here = _tenantContext.FirmId;

            foreach (Firm firm in await _context.Firms.Include(firm => firm.Branches)
                .ToListAsync(cancellationToken))
            {
                bool given = here is { } current
                    ? firm.Id == current && reach.Reaches(firm.Id)
                    : reach.Reaches(firm.Id);

                foreach (Branch branch in given ? firm.Branches : [])
                {
                    user.GrantFirmAccess(firm.Id, branch.Id);
                }
            }
        }

        Result branches = await ApplyBranchesAsync(user, request.BranchIds, cancellationToken);

        if (branches.IsFailure)
        {
            return Result.Failure<UserSummary>(branches.Error);
        }

        if (!request.IsActive)
        {
            user.Deactivate();
        }

        _context.Users.Add(user);
        await _context.SaveChangesAsync(cancellationToken);

        return Result.Success(Describe(user));
    }

    /// <inheritdoc />
    public async Task<Result<UserSummary>> UpdateUserAsync(
        Guid userId,
        SaveUserRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        User? user = await _context.Users
            .Include(candidate => candidate.Roles)
            .Include(candidate => candidate.FirmAccess)
            .FirstOrDefaultAsync(candidate => candidate.Id == UserId.From(userId), cancellationToken);

        // Somebody outside the administrator's firms, or an administrator of the whole
        // company, is not theirs to change - and not theirs to know of either.
        if (user is null || !await _reach.ManagesAsync(user.Id, cancellationToken))
        {
            return Result.Failure<UserSummary>(Error.NotFound(
                "User.NotFound", "That user does not exist."));
        }

        Result<IReadOnlyList<Role>> roles = await LoadRolesAsync(request.RoleIds, cancellationToken);

        if (roles.IsFailure)
        {
            return Result.Failure<UserSummary>(roles.Error);
        }

        // A role the user already holds may stay whoever saves them; one being given has
        // to be within the rights of whoever gives it.
        Func<Role, bool> grantable = await GrantableAsync(cancellationToken);
        HashSet<RoleId> heldIds = [.. user.Roles.Select(link => link.RoleId)];

        if (roles.Value.FirstOrDefault(role => !heldIds.Contains(role.Id) && !grantable(role)) is { } beyond)
        {
            return Result.Failure<UserSummary>(Beyond(beyond));
        }

        List<Role> heldRoles = await _context.Roles
            .Include(role => role.Permissions)
            .Where(role => heldIds.Contains(role.Id))
            .ToListAsync(cancellationToken);

        if (!request.IsActive && user.Id == _currentUser.UserId)
        {
            return Result.Failure<UserSummary>(Error.BusinessRule(
                "User.CannotDeactivateSelf",
                "You cannot deactivate the account you are signed in with."));
        }

        Result email = user.ChangeEmail(request.Email);

        if (email.IsFailure)
        {
            return Result.Failure<UserSummary>(email.Error);
        }

        Result unique = await EnsureUniqueAsync(user.UserName, user.Email, user.Id, cancellationToken);

        if (unique.IsFailure)
        {
            return Result.Failure<UserSummary>(unique.Error);
        }

        user.SetContactDetails(request.DisplayName, request.MobileNumber);

        // The difference only: a role held before and after is left as it is, rather
        // than removed and added back as a second row with the same key.
        HashSet<RoleId> wanted = [.. roles.Value.Select(role => role.Id)];

        // And one being taken away, likewise: a role above the administrator's own rights is
        // left where it is.
        foreach (RoleId held in user.Roles.Select(link => link.RoleId).Where(id => !wanted.Contains(id)).ToList())
        {
            if (heldRoles.Find(role => role.Id == held) is not { } heldRole || grantable(heldRole))
            {
                user.RemoveRole(held);
            }
        }

        foreach (RoleId missing in wanted.Where(id => user.Roles.All(link => link.RoleId != id)).ToList())
        {
            user.AssignRole(missing);
        }

        if (request.IsActive)
        {
            user.Activate();
        }
        else
        {
            user.Deactivate();
        }

        Result administered = await EnsureAnAdministratorRemainsAsync(user, roles.Value, cancellationToken);

        if (administered.IsFailure)
        {
            return Result.Failure<UserSummary>(administered.Error);
        }

        Result branches = await ApplyBranchesAsync(user, request.BranchIds, cancellationToken);

        if (branches.IsFailure)
        {
            return Result.Failure<UserSummary>(branches.Error);
        }

        await _context.SaveChangesAsync(cancellationToken);
        await _permissionChecker.InvalidateAsync(user.Id, cancellationToken);

        return Result.Success(Describe(user));
    }

    /// <inheritdoc />
    public async Task<Result> ResetPasswordAsync(
        Guid userId,
        string password,
        CancellationToken cancellationToken = default)
    {
        Result policy = PasswordPolicy.Validate(password);

        if (policy.IsFailure)
        {
            return policy;
        }

        User? user = await _context.Users
            .FirstOrDefaultAsync(candidate => candidate.Id == UserId.From(userId), cancellationToken);

        if (user is null || !await _reach.ManagesAsync(user.Id, cancellationToken))
        {
            return Result.Failure(Error.NotFound("User.NotFound", "That user does not exist."));
        }

        user.ResetPassword(_passwordHasher.Hash(password), _clock.UtcNow);

        await _context.SaveChangesAsync(cancellationToken);

        return Result.Success();
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<RoleSummary>> ListRolesAsync(
        CancellationToken cancellationToken = default)
    {
        List<Role> roles = await _context.Roles
            .AsNoTracking()
            .Include(role => role.Permissions)
            .Include(role => role.Menus)
            .OrderByDescending(role => role.GrantsAllPermissions)
            .ThenBy(role => role.Name)
            .ToListAsync(cancellationToken);

        Dictionary<PermissionId, string> codes = await PermissionCodesAsync(cancellationToken);

        Dictionary<RoleId, int> holders = await _context.Set<UserRole>()
            .AsNoTracking()
            .GroupBy(link => link.RoleId)
            .Select(group => new { group.Key, Count = group.Count() })
            .ToDictionaryAsync(row => row.Key, row => row.Count, cancellationToken);

        return [.. roles.Select(role => Describe(role, codes, holders.GetValueOrDefault(role.Id)))];
    }

    /// <inheritdoc />
    public async Task<Result<RoleSummary>> CreateRoleAsync(
        SaveRoleRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        Result<Role> created = Role.Create(
            _tenantContext.TenantId, request.Name, request.Description ?? string.Empty);

        if (created.IsFailure)
        {
            return Result.Failure<RoleSummary>(created.Error);
        }

        Role role = created.Value;

        Result within = await EnsureWithinRightsAsync(request.PermissionCodes, cancellationToken);

        if (within.IsFailure)
        {
            return Result.Failure<RoleSummary>(within.Error);
        }

        Result named = await EnsureRoleNameFreeAsync(role.Name, null, cancellationToken);

        if (named.IsFailure)
        {
            return Result.Failure<RoleSummary>(named.Error);
        }

        Result granted = await ApplyAsync(role, request, cancellationToken);

        if (granted.IsFailure)
        {
            return Result.Failure<RoleSummary>(granted.Error);
        }

        _context.Roles.Add(role);
        await _context.SaveChangesAsync(cancellationToken);

        return Result.Success(Describe(role, await PermissionCodesAsync(cancellationToken), 0));
    }

    /// <inheritdoc />
    public async Task<Result<RoleSummary>> UpdateRoleAsync(
        Guid roleId,
        SaveRoleRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        Role? role = await _context.Roles
            .Include(candidate => candidate.Permissions)
            .Include(candidate => candidate.Menus)
            .FirstOrDefaultAsync(candidate => candidate.Id == RoleId.From(roleId), cancellationToken);

        if (role is null)
        {
            return Result.Failure<RoleSummary>(Error.NotFound("Role.NotFound", "That role does not exist."));
        }

        // Neither a role that already holds more than the administrator's own rights, nor
        // one changed to: either would let them reach past themselves through it.
        if (!(await GrantableAsync(cancellationToken))(role))
        {
            return Result.Failure<RoleSummary>(BeyondToChange(role));
        }

        Result within = await EnsureWithinRightsAsync(request.PermissionCodes, cancellationToken);

        if (within.IsFailure)
        {
            return Result.Failure<RoleSummary>(within.Error);
        }

        Result renamed = role.Rename(request.Name, request.Description ?? string.Empty);

        if (renamed.IsFailure)
        {
            return Result.Failure<RoleSummary>(renamed.Error);
        }

        Result named = await EnsureRoleNameFreeAsync(role.Name, role.Id, cancellationToken);

        if (named.IsFailure)
        {
            return Result.Failure<RoleSummary>(named.Error);
        }

        Result granted = await ApplyAsync(role, request, cancellationToken);

        if (granted.IsFailure)
        {
            return Result.Failure<RoleSummary>(granted.Error);
        }

        await _context.SaveChangesAsync(cancellationToken);
        await _permissionChecker.InvalidateTenantAsync(_tenantContext.TenantId, cancellationToken);

        int holders = await _context.Set<UserRole>().CountAsync(link => link.RoleId == role.Id, cancellationToken);

        return Result.Success(Describe(role, await PermissionCodesAsync(cancellationToken), holders));
    }

    /// <inheritdoc />
    public async Task<Result> DeleteRoleAsync(Guid roleId, CancellationToken cancellationToken = default)
    {
        Role? role = await _context.Roles
            .Include(candidate => candidate.Permissions)
            .FirstOrDefaultAsync(candidate => candidate.Id == RoleId.From(roleId), cancellationToken);

        if (role is null)
        {
            return Result.Failure(Error.NotFound("Role.NotFound", "That role does not exist."));
        }

        if (!(await GrantableAsync(cancellationToken))(role))
        {
            return Result.Failure(BeyondToChange(role));
        }

        Result deletable = role.EnsureDeletable();

        if (deletable.IsFailure)
        {
            return deletable;
        }

        int holders = await _context.Set<UserRole>().CountAsync(link => link.RoleId == role.Id, cancellationToken);

        if (holders > 0)
        {
            return Result.Failure(Error.BusinessRule(
                "Role.InUse",
                $"'{role.Name}' is held by {holders} user(s). Give them another role first."));
        }

        _context.Roles.Remove(role);
        await _context.SaveChangesAsync(cancellationToken);

        return Result.Success();
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<PermissionDefinition>> ListPermissionsAsync(
        CancellationToken cancellationToken = default) =>
        await _context.Permissions
            .AsNoTracking()
            .OrderBy(permission => permission.Module)
            .ThenBy(permission => permission.Resource)
            .ThenBy(permission => permission.Verb)
            .Select(permission => new PermissionDefinition(
                permission.Code,
                permission.Module,
                permission.Resource,
                permission.Verb.ToString().ToLowerInvariant(),
                permission.Description))
            .ToListAsync(cancellationToken);

    /// <summary>
    /// Gives a user exactly the chosen branches, across the tenant's firms, by difference:
    /// a branch held before and after is left as it is. Nothing chosen leaves them as
    /// they are; an empty choice is refused, since a user in no branch could do nothing.
    /// </summary>
    private async Task<Result> ApplyBranchesAsync(
        User user,
        IReadOnlyList<Guid>? requested,
        CancellationToken cancellationToken)
    {
        if (requested is null)
        {
            return Result.Success();
        }

        if (requested.Count == 0)
        {
            return Result.Failure(Error.Validation(
                "User.BranchRequired", "Choose at least one branch the user may work in."));
        }

        // Every firm the administrator manages - the whole company's, for its administrators:
        // the choice is of branches across all of them, and a firm left with none is a firm
        // the user no longer works in. Firms beyond them are left exactly as they are.
        AdministrativeReach reach = await _reach.ReadAsync(cancellationToken);
        List<Firm> firms = (await _context.Firms.Include(candidate => candidate.Branches)
            .ToListAsync(cancellationToken))
            .Where(firm => reach.Reaches(firm.Id))
            .ToList();

        // A branch of another firm that the user already works in is not the administrator's
        // to give or take, so a list that names it - their screen sends back what it was
        // given - leaves it alone rather than being refused.
        HashSet<BranchId> wanted = [.. requested.Select(BranchId.From)
            .Where(id => firms.Exists(firm => firm.Branches.Any(branch => branch.Id == id))
                || !user.FirmAccess.Any(access => access.BranchId == id))];

        if (wanted.Any(id => !firms.Exists(firm => firm.Branches.Any(branch => branch.Id == id))))
        {
            return Result.Failure(Error.Validation(
                "User.UnknownBranch",
                reach.Unrestricted
                    ? "One of the branches chosen is not a branch of any firm."
                    : "One of the branches chosen is not a branch of a firm you manage."));
        }

        // None left here is fine for somebody who still works in a firm beyond these; for
        // anybody else it would be a user who can do nothing.
        bool elsewhere = user.FirmAccess.Any(
            access => access.BranchId is not null && !firms.Exists(firm => firm.Id == access.FirmId));

        if (wanted.Count == 0 && !elsewhere)
        {
            return Result.Failure(Error.Validation(
                "User.BranchRequired", "Choose at least one branch the user may work in."));
        }

        foreach (Firm firm in firms)
        {
            foreach (BranchId branch in firm.Branches.Select(candidate => candidate.Id))
            {
                bool holds = user.FirmAccess.Any(
                    access => access.FirmId == firm.Id && access.BranchId == branch);

                if (wanted.Contains(branch) && !holds)
                {
                    user.GrantFirmAccess(firm.Id, branch);
                }
                else if (!wanted.Contains(branch) && holds)
                {
                    user.RevokeBranchAccess(firm.Id, branch);
                }
            }

            // Access to the firm as a whole, without a branch, goes with its last branch.
            if (firm.Branches.All(branch => !wanted.Contains(branch.Id)))
            {
                user.RevokeFirmAccess(firm.Id);
            }
        }

        return Result.Success();
    }

    private static UserSummary Describe(User user) =>
        new(
            user.Id.Value,
            user.UserName,
            user.Email,
            user.DisplayName,
            user.MobileNumber,
            user.IsActive,
            user.MustChangePassword,
            user.LockedOutUntilUtc is { } until && until > DateTimeOffset.UtcNow,
            user.LastLoginAtUtc,
            [.. user.Roles.Select(link => link.RoleId.Value)],
            [.. user.FirmAccess
                .Where(access => access.BranchId.HasValue)
                .Select(access => access.BranchId!.Value.Value)
                .Distinct()]);

    private static RoleSummary Describe(
        Role role,
        IReadOnlyDictionary<PermissionId, string> codes,
        int holders) =>
        new(
            role.Id.Value,
            role.Name,
            role.Description,
            role.IsSystemRole,
            role.GrantsAllPermissions,
            [.. role.Permissions.Select(grant => codes.GetValueOrDefault(grant.PermissionId)).OfType<string>().Order(StringComparer.Ordinal)],
            role.RestrictsMenu,
            [.. role.Menus.Select(menu => menu.MenuCode).Order(StringComparer.Ordinal)],
            holders);

    private async Task<Dictionary<PermissionId, string>> PermissionCodesAsync(
        CancellationToken cancellationToken) =>
        await _context.Permissions
            .AsNoTracking()
            .ToDictionaryAsync(permission => permission.Id, permission => permission.Code, cancellationToken);

    /// <summary>Grants the permissions and chooses the menus a request names.</summary>
    private async Task<Result> ApplyAsync(
        Role role,
        SaveRoleRequest request,
        CancellationToken cancellationToken)
    {
        // A role that holds everything holds it by its flag, and a list of codes beside
        // it would only be a second, contradictory answer.
        if (!role.GrantsAllPermissions)
        {
            HashSet<string> wanted = [.. (request.PermissionCodes ?? []).Select(code => code.Trim().ToLowerInvariant())];

            List<Permission> found = await _context.Permissions
                .Where(permission => wanted.Contains(permission.Code))
                .ToListAsync(cancellationToken);

            string? unknown = wanted.FirstOrDefault(code => !found.Exists(permission => permission.Code == code));

            if (unknown is not null)
            {
                return Result.Failure(Error.Validation(
                    "Role.UnknownPermission", $"'{unknown}' is not a permission."));
            }

            role.ReplacePermissions(found.Select(permission => permission.Id));
        }

        role.ChooseMenus(request.MenuCodes);

        return Result.Success();
    }

    /// <summary>
    /// Which roles the person signed in may give: any, for the whole company's
    /// administrators; for anybody else, none that grants everything and none holding a
    /// right they do not hold themselves.
    /// </summary>
    private async Task<Func<Role, bool>> GrantableAsync(CancellationToken cancellationToken)
    {
        AdministrativeReach reach = await _reach.ReadAsync(cancellationToken);

        if (reach.Unrestricted)
        {
            return _ => true;
        }

        Dictionary<PermissionId, string> codes = await PermissionCodesAsync(cancellationToken);

        return role => !role.GrantsAllPermissions
            && reach.MayGrant(role.Permissions.Select(link => codes.GetValueOrDefault(link.PermissionId, string.Empty)));
    }

    /// <summary>Refuses rights for a role beyond the person signed in's own.</summary>
    private async Task<Result> EnsureWithinRightsAsync(
        IReadOnlyList<string>? permissionCodes,
        CancellationToken cancellationToken)
    {
        AdministrativeReach reach = await _reach.ReadAsync(cancellationToken);

        return reach.MayGrant(permissionCodes ?? [])
            ? Result.Success()
            : Result.Failure(Error.Forbidden(
                "Role.BeyondYourRights", "A role cannot be given rights you do not have yourself."));
    }

    private static Error Beyond(Role role) =>
        Error.Forbidden(
            "User.RoleBeyondYourRights",
            $"You cannot give the role '{role.Name}': it holds rights you do not have yourself.");

    private static Error BeyondToChange(Role role) =>
        Error.Forbidden(
            "Role.BeyondYourRights",
            $"You cannot change the role '{role.Name}': it holds rights you do not have yourself.");

    private async Task<Result<IReadOnlyList<Role>>> LoadRolesAsync(
        IReadOnlyList<Guid>? roleIds,
        CancellationToken cancellationToken)
    {
        List<RoleId> wanted = [.. (roleIds ?? []).Distinct().Select(RoleId.From)];

        if (wanted.Count == 0)
        {
            return Result.Failure<IReadOnlyList<Role>>(Error.Validation(
                "User.RoleRequired", "A user needs at least one role, or they can do nothing."));
        }

        List<Role> roles = await _context.Roles
            .Include(role => role.Permissions)
            .Where(role => wanted.Contains(role.Id))
            .ToListAsync(cancellationToken);

        return roles.Count == wanted.Count
            ? Result.Success<IReadOnlyList<Role>>(roles)
            : Result.Failure<IReadOnlyList<Role>>(Error.NotFound(
                "Role.NotFound", "One of those roles does not exist."));
    }

    private async Task<Result> EnsureUniqueAsync(
        string userName,
        string email,
        UserId? except,
        CancellationToken cancellationToken)
    {
        bool nameTaken = await _context.Users.AnyAsync(
            user => user.UserName == userName && (except == null || user.Id != except),
            cancellationToken);

        if (nameTaken)
        {
            return Result.Failure(Error.Conflict(
                "User.UserNameTaken", $"The user name '{userName}' is already in use."));
        }

        bool emailTaken = await _context.Users.AnyAsync(
            user => user.Email == email && (except == null || user.Id != except),
            cancellationToken);

        return emailTaken
            ? Result.Failure(Error.Conflict(
                "User.EmailTaken", $"The email address '{email}' is already in use."))
            : Result.Success();
    }

    private async Task<Result> EnsureRoleNameFreeAsync(
        string name,
        RoleId? except,
        CancellationToken cancellationToken)
    {
        // A tenant holds a handful of roles, so they are compared here rather than by
        // asking the database to fold case, which would depend on its collation.
        List<string> names = await _context.Roles
            .Where(role => except == null || role.Id != except)
            .Select(role => role.Name)
            .ToListAsync(cancellationToken);

        bool taken = names.Any(existing => string.Equals(
            existing, name, StringComparison.OrdinalIgnoreCase));

        return taken
            ? Result.Failure(Error.Conflict("Role.NameTaken", $"A role named '{name}' already exists."))
            : Result.Success();
    }

    /// <summary>Refuses a change that would leave nobody able to administer the tenant.</summary>
    private async Task<Result> EnsureAnAdministratorRemainsAsync(
        User changed,
        IReadOnlyList<Role> itsRoles,
        CancellationToken cancellationToken)
    {
        if (changed.IsActive && itsRoles.Any(role => role.GrantsAllPermissions))
        {
            return Result.Success();
        }

        List<RoleId> everything = await _context.Roles
            .Where(role => role.GrantsAllPermissions)
            .Select(role => role.Id)
            .ToListAsync(cancellationToken);

        bool another = await _context.Users.AnyAsync(
            user => user.Id != changed.Id
                && user.IsActive
                && _context.Set<UserRole>().Any(link => link.UserId == user.Id && everything.Contains(link.RoleId)),
            cancellationToken);

        return another
            ? Result.Success()
            : Result.Failure(Error.BusinessRule(
                "User.LastAdministrator",
                $"'{changed.UserName}' is the only active administrator. Make somebody else "
                + "an administrator first."));
    }
}
