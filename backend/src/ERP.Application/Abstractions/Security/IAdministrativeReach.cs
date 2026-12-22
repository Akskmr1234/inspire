using ERP.SharedKernel.Tenancy;

namespace ERP.Application.Abstractions.Security;

/// <summary>Where a role stands in the company's chain of administration.</summary>
/// <remarks>
/// Read from what a role may do rather than from its name, so a seeded role keeps its place
/// when it is renamed and a role somebody makes takes the place its rights give it.
/// </remarks>
public enum RoleLevel
{
    /// <summary>Administers the whole company: a role that grants everything, such as Super Administrator.</summary>
    Company = 0,

    /// <summary>Administers firms and everybody in them: a role that may change firms, such as Firm Administrator.</summary>
    Firm = 1,

    /// <summary>Administers the people of their branches: a role that may add or change users, such as Branch Manager.</summary>
    Branch = 2,

    /// <summary>Administers nobody: Accountant, Sales Executive, Store Keeper and the like.</summary>
    Staff = 3,
}

/// <summary>Works out where a role stands from what it may do.</summary>
public static class RoleHierarchy
{
    /// <summary>The level of a role.</summary>
    /// <param name="grantsEverything">Whether the role grants every right.</param>
    /// <param name="permissionCodes">Its rights, as <c>module:resource:verb</c> codes.</param>
    /// <returns>
    /// Company for everything; Firm where it may change firms or add branches to them; Branch
    /// where it may add or change users; Staff otherwise.
    /// </returns>
    public static RoleLevel LevelOf(bool grantsEverything, IEnumerable<string> permissionCodes)
    {
        ArgumentNullException.ThrowIfNull(permissionCodes);

        if (grantsEverything)
        {
            return RoleLevel.Company;
        }

        HashSet<string> codes = [.. permissionCodes.Select(code => code.Trim().ToLowerInvariant())];

        if (codes.Contains("platform:firm:edit")
            || codes.Contains("platform:firm:create")
            || codes.Contains("platform:branch:create"))
        {
            return RoleLevel.Firm;
        }

        return codes.Contains("platform:user:create") || codes.Contains("platform:user:edit")
            ? RoleLevel.Branch
            : RoleLevel.Staff;
    }

    /// <summary>The name a level is shown by.</summary>
    /// <param name="level">The level.</param>
    /// <returns><c>company</c>, <c>firm</c>, <c>branch</c> or <c>staff</c>.</returns>
    public static string NameOf(RoleLevel level) => level switch
    {
        RoleLevel.Company => "company",
        RoleLevel.Firm => "firm",
        RoleLevel.Branch => "branch",
        _ => "staff",
    };
}

/// <summary>How far the person signed in may administer: whom, where, and which roles they may give.</summary>
/// <param name="Level">Their place in the chain: the highest of their roles.</param>
/// <param name="Firms">The firms they work in.</param>
/// <param name="Branches">The branches they work in.</param>
/// <param name="Permissions">The rights they hold, which are the only ones they may write into a role.</param>
/// <remarks>
/// <para>
/// An administrator of the whole company reaches everything. A Firm Administrator reaches the
/// firms they work in - every branch of them, and everybody there below them. A Branch Manager
/// reaches the branches they work in, and the staff there.
/// </para>
/// <para>
/// Each gives only roles below their own: a Firm Administrator a Branch Manager's and the
/// staff's, a Branch Manager the staff's - Sales Executive, Store Keeper, Accountant - and
/// nobody but the company's administrators the Super Administrator's. Nobody writes a right
/// they do not hold into a role, or the right to manage roles would be the right to everything.
/// </para>
/// </remarks>
public sealed record AdministrativeReach(
    RoleLevel Level,
    IReadOnlySet<FirmId> Firms,
    IReadOnlySet<BranchId> Branches,
    IReadOnlySet<string> Permissions)
{
    /// <summary>Gets whether they administer the whole company.</summary>
    public bool Unrestricted => Level == RoleLevel.Company;

    /// <summary>Whether a firm is one they work in - or any, for the company's administrators.</summary>
    /// <param name="firm">The firm.</param>
    /// <returns>True where it is.</returns>
    public bool Reaches(FirmId firm) => Unrestricted || Firms.Contains(firm);

    /// <summary>Whether a branch is one they administer.</summary>
    /// <param name="firm">The firm it belongs to.</param>
    /// <param name="branch">The branch.</param>
    /// <returns>Any branch of their firms for a Firm Administrator; their own branches below that.</returns>
    public bool ReachesBranch(FirmId firm, BranchId branch) =>
        Unrestricted || (Level == RoleLevel.Firm ? Firms.Contains(firm) : Branches.Contains(branch));

    /// <summary>Whether they may give a role at a level: only one below their own.</summary>
    /// <param name="level">The role's level.</param>
    /// <returns>True where they may.</returns>
    public bool MayAssign(RoleLevel level) => Unrestricted || level > Level;

    /// <summary>Whether they may write every one of a set of rights into a role.</summary>
    /// <param name="permissionCodes">The rights, as <c>module:resource:verb</c> codes.</param>
    /// <returns>True where they hold all of them.</returns>
    public bool MayGrant(IEnumerable<string> permissionCodes) =>
        Unrestricted || permissionCodes.All(code => Permissions.Contains(code.Trim().ToLowerInvariant()));
}

/// <summary>Reads how far the person signed in may administer.</summary>
public interface IAdministrativeReach
{
    /// <summary>Reads it, once a request.</summary>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Their reach.</returns>
    Task<AdministrativeReach> ReadAsync(CancellationToken cancellationToken = default);

    /// <summary>
    /// Whether a user is one they may manage: anybody, for the whole company's administrators;
    /// otherwise themselves, or somebody below them who works where they administer.
    /// </summary>
    /// <param name="userId">The user.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>True where they may.</returns>
    Task<bool> ManagesAsync(UserId userId, CancellationToken cancellationToken = default);

    /// <summary>The level of every role of the company.</summary>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Each role's level, by its id.</returns>
    Task<IReadOnlyDictionary<Guid, RoleLevel>> RoleLevelsAsync(CancellationToken cancellationToken = default);
}
