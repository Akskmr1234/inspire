using ERP.Application.Abstractions.Persistence;
using ERP.Domain.Inventory;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;

namespace ERP.Application.Inventory.Stock;

/// <summary>How much of a line one batch supplies.</summary>
/// <param name="Batch">The batch.</param>
/// <param name="StockQuantity">What comes out of it, in stock units.</param>
internal sealed record BatchShare(Batch Batch, decimal StockQuantity);

/// <summary>Chooses the batches goods go out of, where nobody has.</summary>
/// <remarks>
/// For a document raised from another one - an invoice from an order, a bill from a job -
/// where the goods were agreed before anybody stood in front of the shelf. The soonest to
/// expire goes first and then the oldest, across as many batches as it takes, which is what
/// somebody picking the goods would do. The document it fills in is a draft, so whoever
/// hands the goods over can still say it was a different batch.
/// </remarks>
internal static class BatchAllocator
{
    /// <summary>Shares a quantity out over the batches on the shelf.</summary>
    /// <param name="reader">The batch positions.</param>
    /// <param name="batches">The batch repository.</param>
    /// <param name="product">The product, which is tracked in batches.</param>
    /// <param name="warehouseId">Where the goods come from.</param>
    /// <param name="stockQuantity">How much is wanted, in stock units.</param>
    /// <param name="on">The date the goods go out, for passing over what has expired.</param>
    /// <param name="mayBeSplit">
    /// Whether the line can become several. False where it was entered in another unit, whose
    /// quantity may not divide between batches: one batch has to hold all of it.
    /// </param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>What each batch supplies, or the reason there is not enough.</returns>
    internal static async Task<Result<IReadOnlyList<BatchShare>>> AllocateAsync(
        IBatchReader reader,
        IBatchRepository batches,
        Product product,
        WarehouseId warehouseId,
        decimal stockQuantity,
        DateOnly on,
        bool mayBeSplit,
        CancellationToken cancellationToken)
    {
        IReadOnlyList<BatchStockRow> held =
        [
            .. (await reader.ForProductAsync(
                    product.FirmId, product.Id, warehouseId, includeEmpty: false, on, cancellationToken))
                .Where(row => row.Quantity > 0m && row.DaysToExpiry is not < 0),
        ];

        List<(Guid BatchId, decimal Quantity)> taken = [];

        if (held.FirstOrDefault(row => row.Quantity >= stockQuantity) is { } whole
            && (!mayBeSplit || whole == held[0]))
        {
            taken.Add((whole.BatchId, stockQuantity));
        }
        else if (mayBeSplit)
        {
            decimal wanted = stockQuantity;

            foreach (BatchStockRow row in held)
            {
                if (wanted <= 0m)
                {
                    break;
                }

                decimal share = Math.Min(row.Quantity, wanted);
                taken.Add((row.BatchId, share));
                wanted -= share;
            }

            if (wanted > 0m)
            {
                taken.Clear();
            }
        }

        if (taken.Count == 0)
        {
            return Result.Failure<IReadOnlyList<BatchShare>>(Error.BusinessRule(
                "Batch.NotEnoughOnShelf",
                $"'{product.Code}' is tracked in batches, and those in stock hold "
                + $"{held.Sum(row => row.Quantity):0.######} of the {stockQuantity:0.######} needed"
                + (mayBeSplit ? "." : " without splitting the line between them.")));
        }

        IReadOnlyDictionary<BatchId, Batch> found = await batches.GetManyAsync(
            [.. taken.Select(share => BatchId.From(share.BatchId))], cancellationToken);

        return Result.Success<IReadOnlyList<BatchShare>>(
        [
            .. taken.Select(share => new BatchShare(
                found[BatchId.From(share.BatchId)], share.Quantity)),
        ]);
    }
}
