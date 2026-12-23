using ERP.Application.Abstractions.Security;
using ERP.Domain.Inventory;
using ERP.Domain.Purchase;
using ERP.Domain.Sales;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence.Reporting;

/// <summary>Reads what kind of document one already entered is, and so the right it is under.</summary>
public sealed class DocumentKindReader : IDocumentKindReader
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="DocumentKindReader"/> class.</summary>
    /// <param name="context">The database context.</param>
    public DocumentKindReader(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public async Task<string?> RightOfAsync(
        DocumentFamily family,
        Guid documentId,
        CancellationToken cancellationToken = default) => family switch
        {
            DocumentFamily.Sale => await _context.SalesInvoices
                .Where(document => document.Id == SalesInvoiceId.From(documentId))
                .Select(document => (SalesDocumentKind?)document.Kind)
                .FirstOrDefaultAsync(cancellationToken) is { } kind ? DocumentRights.Of(kind) : null,

            DocumentFamily.SalesOrder => await _context.SalesOrders
                .Where(document => document.Id == SalesOrderId.From(documentId))
                .Select(document => (SalesOrderKind?)document.Kind)
                .FirstOrDefaultAsync(cancellationToken) is { } kind ? DocumentRights.Of(kind) : null,

            DocumentFamily.Purchase => await _context.PurchaseInvoices
                .Where(document => document.Id == PurchaseInvoiceId.From(documentId))
                .Select(document => (PurchaseDocumentKind?)document.Kind)
                .FirstOrDefaultAsync(cancellationToken) is { } kind ? DocumentRights.Of(kind) : null,

            DocumentFamily.Stock => await _context.StockDocuments
                .Where(document => document.Id == StockDocumentId.From(documentId))
                .Select(document => (StockDocumentType?)document.Type)
                .FirstOrDefaultAsync(cancellationToken) is { } type ? DocumentRights.Of(type) : null,

            _ => throw new ArgumentOutOfRangeException(nameof(family), family, "No such family of documents."),
        };
}
