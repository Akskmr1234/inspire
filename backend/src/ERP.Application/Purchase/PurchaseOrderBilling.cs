using ERP.Application.Abstractions.Persistence;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using ERP.Domain.Purchase;
using ERP.SharedKernel.Results;

namespace ERP.Application.Purchase;

/// <summary>Taking goods off an order for the purchase that pays for them.</summary>
/// <remarks>
/// By product rather than by line, because a line of a purchase does not name the order line
/// it came from: somebody loaded the order, and may have added, dropped or split lines since.
/// </remarks>
internal static class PurchaseOrderBilling
{
    /// <summary>Checks that a purchase from a supplier may be raised from an order.</summary>
    /// <param name="order">The order.</param>
    /// <param name="supplier">The supplier the purchase is billed by.</param>
    /// <returns>Success, or the reason it may not.</returns>
    internal static Result Check(PurchaseOrder order, LedgerId supplier)
    {
        if (!order.IsOpen)
        {
            return Result.Failure(Error.BusinessRule(
                "PurchaseOrder.NotOpen",
                $"Order '{order.Number}' is {order.Status}, so no purchase can be raised "
                + "from it."));
        }

        return order.SupplierLedgerId == supplier
            ? Result.Success()
            : Result.Failure(Error.Validation(
                "PurchaseOrder.OtherSupplier",
                $"Order '{order.Number}' is to a different supplier."));
    }

    /// <summary>Finds the order a receipt note was made out against, while it is open.</summary>
    /// <param name="orders">The purchase order repository.</param>
    /// <param name="note">The note, whose reference is the order's number.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The order, or <see langword="null"/> where the note names none to the supplier.</returns>
    /// <remarks>
    /// A note keeps the number of the order it was received against as its reference, and that
    /// is all it keeps. Billing it is what fulfils the order, so this is where the two meet.
    /// </remarks>
    internal static async Task<PurchaseOrder?> FindForNoteAsync(
        IPurchaseOrderRepository orders,
        StockDocument note,
        CancellationToken cancellationToken)
    {
        if (note.ReferenceNumber is not { Length: > 0 } reference)
        {
            return null;
        }

        PurchaseOrder? order = await orders.FindByNumberAsync(
            note.FirmId, reference, cancellationToken);

        return order is { IsOpen: true }
            && order.SupplierLedgerId == note.PartyLedgerId
                ? order
                : null;
    }

    /// <summary>What a purchase of some goods takes off each line of an order.</summary>
    /// <param name="order">The order.</param>
    /// <param name="bought">What the purchase carries, by product.</param>
    /// <returns>The quantity for each line it touches; empty where it buys nothing ordered.</returns>
    /// <remarks>
    /// As far as the order goes. More than it still has outstanding is a purchase beyond the
    /// order, which is the buyer's business.
    /// </remarks>
    internal static Dictionary<PurchaseOrderLineId, decimal> TakenBy(
        PurchaseOrder order,
        IReadOnlyList<(ProductId Product, decimal Quantity)> bought) =>
        Match(order.Lines, bought, line => line.OutstandingQuantity);

    /// <summary>Works out how much of what an order still owes has moved on notes, unbilled.</summary>
    /// <param name="documents">The stock document repository.</param>
    /// <param name="order">The order.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The quantity for each line it touches.</returns>
    /// <remarks>
    /// Those goods are billed by billing their note. A purchase raised for them from the order as
    /// well would move them a second time.
    /// </remarks>
    internal static async Task<Dictionary<PurchaseOrderLineId, decimal>> OnNotesAsync(
        IStockDocumentRepository documents,
        PurchaseOrder order,
        CancellationToken cancellationToken)
    {
        IReadOnlyDictionary<ProductId, decimal> received = await documents.AwaitingBillAsync(
            order.FirmId,
            StockDocumentType.ReceiptNote,
            order.SupplierLedgerId,
            order.Number,
            cancellationToken);

        return TakenBy(order, [.. received.Select(moved => (moved.Key, moved.Value))]);
    }

    /// <summary>What a purchase leaving an order gives each of its lines back.</summary>
    /// <param name="order">The order.</param>
    /// <param name="others">What the order's other purchases still carry, by product.</param>
    /// <returns>The quantity to give each line back; empty where the others account for it all.</returns>
    /// <remarks>
    /// Worked out from the others rather than from the purchase's own lines. One of more than was
    /// left took only what was left, and giving back all it carried would reopen goods
    /// another purchase has billed.
    /// </remarks>
    internal static Dictionary<PurchaseOrderLineId, decimal> GivenBack(
        PurchaseOrder order,
        IReadOnlyDictionary<ProductId, decimal> others) =>
        Match(
            order.Lines,
            [
                .. order.Lines.GroupBy(line => line.ProductId).Select(lines => (
                    lines.Key,
                    lines.Sum(line => line.InvoicedQuantity)
                        - Math.Min(
                            lines.Sum(line => line.Quantity),
                            others.GetValueOrDefault(lines.Key)))),
            ],
            line => line.InvoicedQuantity);

    /// <summary>Carries the order's charges onto the purchase, where the matrix allows it.</summary>
    /// <param name="invoice">The purchase.</param>
    /// <param name="order">The order.</param>
    /// <param name="billable">The charges a purchase may carry, by ledger.</param>
    /// <returns>Success, or the reason a charge was refused.</returns>
    /// <remarks>
    /// An order's charges are mapped to <c>PurchaseOrder</c> and a purchase's to
    /// <c>Purchase</c>, so the same ledger has to be mapped for both before an agreed charge
    /// can be paid. One mapped to orders alone is skipped rather than refused: the goods
    /// should still come in, and the charge is somebody's to add.
    /// </remarks>
    internal static Result CarryCharges(
        PurchaseInvoice invoice,
        PurchaseOrder order,
        IReadOnlyDictionary<LedgerId, AdditionalLedger> billable)
    {
        foreach (PurchaseOrderCharge agreed in order.Charges)
        {
            if (!billable.TryGetValue(agreed.LedgerId, out AdditionalLedger? mapping))
            {
                continue;
            }

            Result<PurchaseInvoiceCharge> added = invoice.AddCharge(mapping, agreed.Amount.Amount);

            if (added.IsFailure)
            {
                return Result.Failure(added.Error);
            }
        }

        return Result.Success();
    }

    /// <summary>Spreads quantities of each product across the order lines that have room.</summary>
    private static Dictionary<PurchaseOrderLineId, decimal> Match(
        IReadOnlyList<PurchaseOrderLine> lines,
        IReadOnlyList<(ProductId Product, decimal Quantity)> wanted,
        Func<PurchaseOrderLine, decimal> room)
    {
        Dictionary<PurchaseOrderLineId, decimal> matched = [];
        Dictionary<PurchaseOrderLineId, decimal> left = lines.ToDictionary(line => line.Id, room);

        foreach ((ProductId product, decimal quantity) in wanted)
        {
            decimal remaining = quantity;

            foreach (PurchaseOrderLineId lineId in lines
                .Where(line => line.ProductId == product)
                .Select(line => line.Id))
            {
                if (remaining <= 0m)
                {
                    break;
                }

                decimal taken = Math.Min(remaining, left[lineId]);

                if (taken <= 0m)
                {
                    continue;
                }

                matched[lineId] = matched.GetValueOrDefault(lineId) + taken;
                left[lineId] -= taken;
                remaining -= taken;
            }
        }

        return matched;
    }
}
