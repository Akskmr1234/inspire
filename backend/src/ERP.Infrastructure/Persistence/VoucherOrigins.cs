using ERP.Application.Accounting.Vouchers;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence;

/// <summary>Reads back which transaction wrote each voucher, from the link kept on it.</summary>
internal static class VoucherOrigins
{
    private const string SalesReturn = nameof(StockDocumentType.SalesReturn);
    private const string PurchaseReturn = nameof(StockDocumentType.PurchaseReturn);

    /// <summary>Finds the transactions behind some vouchers.</summary>
    /// <param name="context">The database context.</param>
    /// <param name="vouchers">The vouchers to look at.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The transaction behind each voucher; nothing for one entered by hand.</returns>
    public static async Task<IReadOnlyDictionary<VoucherId, VoucherOrigin>> ReadAsync(
        ErpDbContext context,
        IQueryable<Voucher> vouchers,
        CancellationToken cancellationToken)
    {
        var linked = await vouchers
            .Where(v => EF.Property<Guid?>(v, VoucherSources.Id) != null)
            .Select(v => new
            {
                v.Id,
                v.Type,
                Source = EF.Property<Guid?>(v, VoucherSources.Id),
                Kind = EF.Property<string?>(v, VoucherSources.Type),
                Number = EF.Property<string?>(v, VoucherSources.Number),
            })
            .ToListAsync(cancellationToken);

        // Goods coming back carry one name on the invoice's side and on the shelf's, so for
        // those the stock documents themselves are asked which they are.
        List<StockDocumentId> returns =
        [
            .. linked
                .Where(row => row.Source is not null && row.Kind is SalesReturn or PurchaseReturn)
                .Select(row => StockDocumentId.From(row.Source.GetValueOrDefault()))
                .Distinct(),
        ];

        HashSet<StockDocumentId> onShelf = returns.Count == 0
            ? []
            : [.. await context.StockDocuments
                .Where(document => returns.Contains(document.Id))
                .Select(document => document.Id)
                .ToListAsync(cancellationToken)];

        Dictionary<VoucherId, VoucherOrigin> origins = new(linked.Count);

        foreach (var row in linked)
        {
            if (row.Source is not { } source || row.Kind is not { } kind)
            {
                continue;
            }

            bool stock = kind is SalesReturn or PurchaseReturn
                ? onShelf.Contains(StockDocumentId.From(source))
                : Enum.TryParse<StockDocumentType>(kind, out _);

            origins[row.Id] = new VoucherOrigin(
                kind,
                source,
                row.Number ?? string.Empty,
                stock,
                row.Type == VoucherType.Journal || kind.StartsWith("Cheque", StringComparison.Ordinal));
        }

        return origins;
    }
}
