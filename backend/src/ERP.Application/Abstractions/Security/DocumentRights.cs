using ERP.Application.Abstractions.Tenancy;
using ERP.Domain.Inventory;
using ERP.Domain.Purchase;
using ERP.Domain.Sales;
using ERP.SharedKernel.Results;

namespace ERP.Application.Abstractions.Security;

/// <summary>The documents whose kinds are each under a right of their own.</summary>
public enum DocumentFamily
{
    /// <summary>Sales invoices and sales returns.</summary>
    Sale = 1,

    /// <summary>Sales orders and quotations.</summary>
    SalesOrder = 2,

    /// <summary>Purchases and purchase returns.</summary>
    Purchase = 3,

    /// <summary>Stock documents: notes, transfers, counts, production and the rest.</summary>
    Stock = 4,
}

/// <summary>
/// Which right a document is under, where one screen's kind of document and another's are
/// kept in the same place.
/// </summary>
/// <remarks>
/// A sale and a sales return are one table, and a delivery note, a receipt note, a transfer
/// and a production entry are all stock documents; but a role is given each by itself -
/// somebody may take sales and not give money back. This is the one place that says which
/// right each kind is under, so that the screens, the server and the role editor agree.
/// </remarks>
public static class DocumentRights
{
    /// <summary>Sales invoices.</summary>
    public const string SalesInvoice = "sales:invoice";

    /// <summary>Sales returns.</summary>
    public const string SalesReturn = "sales:return";

    /// <summary>Sales orders.</summary>
    public const string SalesOrder = "sales:order";

    /// <summary>Quotations.</summary>
    public const string Quotation = "sales:quotation";

    /// <summary>Delivery notes.</summary>
    public const string DeliveryNote = "sales:delivery-note";

    /// <summary>Purchases.</summary>
    public const string PurchaseInvoice = "purchase:invoice";

    /// <summary>Purchase returns.</summary>
    public const string PurchaseReturn = "purchase:return";

    /// <summary>Receipt notes.</summary>
    public const string GoodsReceipt = "purchase:goods-receipt";

    /// <summary>
    /// Opening stock, receipts, issues, direct transfers, counts, adjustments and damaged stock.
    /// </summary>
    public const string StockAdjustment = "inventory:stock-adjustment";

    /// <summary>Production entries.</summary>
    public const string Production = "manufacturing:production";

    /// <summary>The right a sales document is under.</summary>
    /// <param name="kind">A sale or a return.</param>
    /// <returns>The right, without its verb.</returns>
    public static string Of(SalesDocumentKind kind) =>
        kind == SalesDocumentKind.Return ? SalesReturn : SalesInvoice;

    /// <summary>The right an order is under.</summary>
    /// <param name="kind">An order or a quotation.</param>
    /// <returns>The right, without its verb.</returns>
    public static string Of(SalesOrderKind kind) =>
        kind == SalesOrderKind.Quotation ? Quotation : SalesOrder;

    /// <summary>The right a purchase document is under.</summary>
    /// <param name="kind">A purchase or a return.</param>
    /// <returns>The right, without its verb.</returns>
    public static string Of(PurchaseDocumentKind kind) =>
        kind == PurchaseDocumentKind.Return ? PurchaseReturn : PurchaseInvoice;

    /// <summary>The right a stock document is under.</summary>
    /// <param name="type">What the document does to stock.</param>
    /// <returns>The right, without its verb.</returns>
    /// <remarks>
    /// The issues and receipts that sales and purchases raise for themselves are read as
    /// stock is, by whoever keeps it.
    /// </remarks>
    public static string Of(StockDocumentType type) => type switch
    {
        StockDocumentType.DeliveryNote => DeliveryNote,
        StockDocumentType.ReceiptNote => GoodsReceipt,
        StockDocumentType.Production => Production,
        _ => StockAdjustment,
    };
}

/// <summary>Whether the signed-in user may do something with a document of a given kind.</summary>
public interface IDocumentAccess
{
    /// <summary>Whether the user holds a right.</summary>
    /// <param name="resource">What the right is over, from <see cref="DocumentRights"/>.</param>
    /// <param name="verb">What is to be done: view, create, edit, delete or approve.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns><see langword="true"/> when they do.</returns>
    Task<bool> MayAsync(string resource, string verb, CancellationToken cancellationToken = default);

    /// <summary>Checks that the user holds a right.</summary>
    /// <param name="resource">What the right is over, from <see cref="DocumentRights"/>.</param>
    /// <param name="verb">What is to be done: view, create, edit, delete or approve.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Success, or the refusal to answer with.</returns>
    Task<Result> CheckAsync(string resource, string verb, CancellationToken cancellationToken = default);

    /// <summary>Checks that the user holds the right a document already entered is under.</summary>
    /// <param name="family">Which documents it is one of.</param>
    /// <param name="documentId">The document.</param>
    /// <param name="verb">What is to be done: view, create, edit, delete or approve.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>
    /// Success, or the refusal to answer with. A document that is not there is a success:
    /// whatever was to be done with it says so in its own words.
    /// </returns>
    Task<Result> CheckAsync(
        DocumentFamily family,
        Guid documentId,
        string verb,
        CancellationToken cancellationToken = default);
}

/// <summary>Reads what kind of document one already entered is.</summary>
public interface IDocumentKindReader
{
    /// <summary>The right a document is under.</summary>
    /// <param name="family">Which documents it is one of.</param>
    /// <param name="documentId">The document.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The right, without its verb, or null when there is no such document.</returns>
    Task<string?> RightOfAsync(
        DocumentFamily family,
        Guid documentId,
        CancellationToken cancellationToken = default);
}

/// <inheritdoc />
public sealed class DocumentAccess : IDocumentAccess
{
    /// <summary>What a caller without the right is told.</summary>
    public static readonly Error Refused = Error.Forbidden(
        "Permission.Missing",
        "Your role does not allow this. Whoever looks after your users can change what the role may do.");

    private readonly ICurrentUser _currentUser;
    private readonly IPermissionChecker _permissions;
    private readonly IDocumentKindReader _kinds;

    /// <summary>Initialises a new instance of the <see cref="DocumentAccess"/> class.</summary>
    /// <param name="currentUser">Who is signed in.</param>
    /// <param name="permissions">What they may do.</param>
    /// <param name="kinds">What kind a document is.</param>
    public DocumentAccess(
        ICurrentUser currentUser,
        IPermissionChecker permissions,
        IDocumentKindReader kinds)
    {
        _currentUser = currentUser;
        _permissions = permissions;
        _kinds = kinds;
    }

    /// <inheritdoc />
    public Task<bool> MayAsync(string resource, string verb, CancellationToken cancellationToken = default) =>
        _currentUser.IsAuthenticated
            ? _permissions.HasPermissionAsync(_currentUser.UserId, $"{resource}:{verb}", cancellationToken)
            : Task.FromResult(false);

    /// <inheritdoc />
    public async Task<Result> CheckAsync(
        string resource,
        string verb,
        CancellationToken cancellationToken = default) =>
        await MayAsync(resource, verb, cancellationToken) ? Result.Success() : Result.Failure(Refused);

    /// <inheritdoc />
    public async Task<Result> CheckAsync(
        DocumentFamily family,
        Guid documentId,
        string verb,
        CancellationToken cancellationToken = default) =>
        await _kinds.RightOfAsync(family, documentId, cancellationToken) is { } right
            ? await CheckAsync(right, verb, cancellationToken)
            : Result.Success();
}
