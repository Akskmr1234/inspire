using ERP.Application.Abstractions.Tenancy;

namespace ERP.Application.Abstractions.Security;

/// <summary>Whether the signed-in user may see what goods cost.</summary>
/// <remarks>
/// A salesman picks products, batches and serial numbers to sell, and all three are kept
/// with what was paid for them. Hiding that on a screen is not hiding it: it has to be left
/// out of what is sent. Whoever buys, keeps stock, makes goods, keeps the product master or
/// reads the stock or accounts reports works with costs and sees them.
/// </remarks>
public interface ICostVisibility
{
    /// <summary>Whether costs are shown to the user.</summary>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns><see langword="true"/> when they are.</returns>
    Task<bool> SeesCostAsync(CancellationToken cancellationToken = default);
}

/// <inheritdoc />
public sealed class CostVisibility : ICostVisibility
{
    /// <summary>The rights whose work is done with costs in view; any one of them shows them.</summary>
    public static readonly IReadOnlyList<string> Rights =
    [
        "inventory:product:create",
        "inventory:product:edit",
        "inventory:report:view",
        "inventory:stock-adjustment:view",
        "manufacturing:bom:create",
        "manufacturing:bom:edit",
        "manufacturing:production:view",
        "purchase:order:view",
        "purchase:invoice:view",
        "purchase:return:view",
        "purchase:goods-receipt:view",
        "accounting:report:view",
    ];

    private readonly ICurrentUser _currentUser;
    private readonly IPermissionChecker _permissions;

    /// <summary>Initialises a new instance of the <see cref="CostVisibility"/> class.</summary>
    /// <param name="currentUser">Who is signed in.</param>
    /// <param name="permissions">What they may do.</param>
    public CostVisibility(ICurrentUser currentUser, IPermissionChecker permissions)
    {
        _currentUser = currentUser;
        _permissions = permissions;
    }

    /// <inheritdoc />
    public async Task<bool> SeesCostAsync(CancellationToken cancellationToken = default)
    {
        // Nobody signed in is a background job or the system itself, which reads
        // everything it is asked to.
        if (!_currentUser.IsAuthenticated)
        {
            return true;
        }

        foreach (string right in Rights)
        {
            if (await _permissions.HasPermissionAsync(_currentUser.UserId, right, cancellationToken))
            {
                return true;
            }
        }

        return false;
    }
}
