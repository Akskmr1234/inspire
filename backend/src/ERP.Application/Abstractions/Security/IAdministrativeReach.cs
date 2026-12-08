using ERP.SharedKernel.Tenancy;

namespace ERP.Application.Abstractions.Security;

/// <summary>How far the person signed in may administer: which firms, and which rights they may hand on.</summary>
/// <param name="Unrestricted">
/// Whether they administer the whole company: a role that grants everything, such as Super
/// Administrator, or the platform itself acting.
/// </param>
/// <param name="Firms">The firms they work in; for anybody else, the only firms they administer.</param>
/// <param name="Permissions">The rights they hold, which are the only ones they may give to a role or a user.</param>
/// <remarks>
/// A Firm Administrator holds the right to manage users, roles and firms, but only within the
/// firms they work in: they see and change those firms, their branches and the people who
/// work in them, and nobody else. And nobody can give a right they do not hold themselves - a
/// role with more in it than their own, or the Super Administrator's - or the right to manage
/// users would be the right to everything.
/// </remarks>
public sealed record AdministrativeReach(
    bool Unrestricted,
    IReadOnlySet<FirmId> Firms,
    IReadOnlySet<string> Permissions)
{
    /// <summary>Whether a firm is one they administer.</summary>
    /// <param name="firm">The firm.</param>
    /// <returns>True for the whole company's administrators, and for a firm they work in.</returns>
    public bool Reaches(FirmId firm) => Unrestricted || Firms.Contains(firm);

    /// <summary>Whether they may hand on every one of a set of rights.</summary>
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
    /// otherwise somebody who works in one of their firms and is not an administrator of the
    /// whole company.
    /// </summary>
    /// <param name="userId">The user.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>True where they may.</returns>
    Task<bool> ManagesAsync(UserId userId, CancellationToken cancellationToken = default);
}
