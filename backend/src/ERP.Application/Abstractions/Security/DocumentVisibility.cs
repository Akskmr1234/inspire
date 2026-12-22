using ERP.Application.Abstractions.Tenancy;
using ERP.SharedKernel.Tenancy;

namespace ERP.Application.Abstractions.Security;

/// <summary>
/// Whose sales documents the signed-in user may see: everyone's, or only the ones they
/// entered themselves.
/// </summary>
/// <remarks>
/// A salesman sees his own counter's documents - the quotations, orders, invoices and
/// returns he entered - and nobody else's. A branch manager and the roles above see
/// them all. The line between them is one permission, <see cref="DocumentVisibility.SeeEveryonesSales"/>,
/// so a firm can draw it where it likes in its own roles.
/// </remarks>
public interface IDocumentVisibility
{
    /// <summary>
    /// The user a list of sales documents is narrowed to: the one signed in, when they
    /// may see only what they entered; null when they may see everyone's.
    /// </summary>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The user to narrow to, or null for no narrowing.</returns>
    Task<UserId?> SalesEnteredByAsync(CancellationToken cancellationToken = default);

    /// <summary>
    /// The user a list of delivery notes is narrowed to. As for the sales they lead to -
    /// except that whoever keeps the stock reads every note against it.
    /// </summary>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The user to narrow to, or null for no narrowing.</returns>
    Task<UserId?> DeliveryNotesEnteredByAsync(CancellationToken cancellationToken = default);
}

/// <inheritdoc />
public sealed class DocumentVisibility : IDocumentVisibility
{
    /// <summary>The permission to see sales documents other users entered.</summary>
    public const string SeeEveryonesSales = "sales:all-documents:view";

    private const string KeepsStock = "inventory:stock-adjustment:view";

    private readonly ICurrentUser _currentUser;
    private readonly IPermissionChecker _permissions;

    /// <summary>Initialises a new instance of the <see cref="DocumentVisibility"/> class.</summary>
    /// <param name="currentUser">Who is signed in.</param>
    /// <param name="permissions">What they may do.</param>
    public DocumentVisibility(ICurrentUser currentUser, IPermissionChecker permissions)
    {
        _currentUser = currentUser;
        _permissions = permissions;
    }

    /// <inheritdoc />
    public async Task<UserId?> SalesEnteredByAsync(CancellationToken cancellationToken = default)
    {
        // Nobody signed in is a background job or the system itself, which reads
        // everything it is asked to.
        if (!_currentUser.IsAuthenticated)
        {
            return null;
        }

        return await _permissions.HasPermissionAsync(
            _currentUser.UserId, SeeEveryonesSales, cancellationToken)
            ? null
            : _currentUser.UserId;
    }

    /// <inheritdoc />
    public async Task<UserId?> DeliveryNotesEnteredByAsync(CancellationToken cancellationToken = default)
    {
        if (await SalesEnteredByAsync(cancellationToken) is not { } own)
        {
            return null;
        }

        return await _permissions.HasPermissionAsync(own, KeepsStock, cancellationToken) ? null : own;
    }
}
