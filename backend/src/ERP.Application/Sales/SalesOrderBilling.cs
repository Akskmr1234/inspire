using ERP.Application.Abstractions.Persistence;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using ERP.Domain.Sales;
using ERP.SharedKernel.Results;

namespace ERP.Application.Sales;

/// <summary>Taking goods off an order for the sale that bills them.</summary>
/// <remarks>
/// By product rather than by line, because a line of a sale does not name the order line it
/// came from: somebody loaded the order, and may have added, dropped or split lines since.
/// </remarks>
internal static class SalesOrderBilling
{
    /// <summary>Checks that a sale to a customer may be raised from an order.</summary>
    /// <param name="order">The order.</param>
    /// <param name="customer">The customer the sale bills.</param>
    /// <returns>Success, or the reason it may not.</returns>
    internal static Result Check(SalesOrder order, LedgerId customer)
    {
        if (!order.IsOpen)
        {
            return Result.Failure(Error.BusinessRule(
                "SalesOrder.NotOpen",
                $"Order '{order.Number}' is {order.Status}, so no invoice can be raised "
                + "from it."));
        }

        return order.CustomerLedgerId == customer
            ? Result.Success()
            : Result.Failure(Error.Validation(
                "SalesOrder.OtherCustomer",
                $"Order '{order.Number}' is from a different customer."));
    }

    /// <summary>Finds the order a delivery note was made out against, while it is open.</summary>
    /// <param name="orders">The sales order repository.</param>
    /// <param name="note">The note, whose reference is the order's number.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The order, or <see langword="null"/> where the note names none of the customer's.</returns>
    /// <remarks>
    /// A note keeps the number of the order it was filled from as its reference, and that is
    /// all it keeps. Billing it is what fulfils the order, so this is where the two meet.
    /// </remarks>
    internal static async Task<SalesOrder?> FindForNoteAsync(
        ISalesOrderRepository orders,
        StockDocument note,
        CancellationToken cancellationToken)
    {
        if (note.ReferenceNumber is not { Length: > 0 } reference)
        {
            return null;
        }

        SalesOrder? order = await orders.FindByNumberAsync(
            note.FirmId, reference, cancellationToken);

        return order is { IsOpen: true, IsQuotation: false }
            && order.CustomerLedgerId == note.PartyLedgerId
                ? order
                : null;
    }

    /// <summary>What a sale of some goods takes off each line of an order.</summary>
    /// <param name="order">The order.</param>
    /// <param name="sold">What the sale carries, by product.</param>
    /// <returns>The quantity for each line it touches; empty where it sells nothing ordered.</returns>
    /// <remarks>
    /// As far as the order goes. More than it still has outstanding is a sale beyond the
    /// order, which is the customer's business.
    /// </remarks>
    internal static Dictionary<SalesOrderLineId, decimal> TakenBy(
        SalesOrder order,
        IReadOnlyList<(ProductId Product, decimal Quantity)> sold) =>
        Match(order.Lines, sold, line => line.OutstandingQuantity);

    /// <summary>Works out how much of what an order still owes has moved on notes, unbilled.</summary>
    /// <param name="documents">The stock document repository.</param>
    /// <param name="order">The order.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The quantity for each line it touches.</returns>
    /// <remarks>
    /// Those goods are billed by billing their note. A sale raised for them from the order as
    /// well would move them a second time.
    /// </remarks>
    internal static async Task<Dictionary<SalesOrderLineId, decimal>> OnNotesAsync(
        IStockDocumentRepository documents,
        SalesOrder order,
        CancellationToken cancellationToken)
    {
        IReadOnlyDictionary<ProductId, decimal> delivered = await documents.AwaitingBillAsync(
            order.FirmId,
            StockDocumentType.DeliveryNote,
            order.CustomerLedgerId,
            order.Number,
            cancellationToken);

        return TakenBy(order, [.. delivered.Select(moved => (moved.Key, moved.Value))]);
    }

    /// <summary>What a sale leaving an order gives each of its lines back.</summary>
    /// <param name="order">The order.</param>
    /// <param name="others">What the order's other sales still carry, by product.</param>
    /// <returns>The quantity to give each line back; empty where the others account for it all.</returns>
    /// <remarks>
    /// Worked out from the others rather than from the sale's own lines. One of more than was
    /// left took only what was left, and giving back all it carried would reopen goods
    /// another sale has billed.
    /// </remarks>
    internal static Dictionary<SalesOrderLineId, decimal> GivenBack(
        SalesOrder order,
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

    /// <summary>Carries the order's charges onto the invoice, where the matrix allows it.</summary>
    /// <param name="invoice">The invoice.</param>
    /// <param name="order">The order.</param>
    /// <param name="billable">The charges an invoice may carry, by ledger.</param>
    /// <returns>Success, or the reason a charge was refused.</returns>
    /// <remarks>
    /// An order's charges are mapped to <c>SalesOrder</c> and an invoice's to <c>Sales</c>,
    /// so the same ledger has to be mapped for both before a quoted charge can be billed. A
    /// charge the firm quotes on orders but has never mapped to invoices is skipped rather
    /// than refused: the goods should still go out, and the charge is somebody's to add.
    /// </remarks>
    internal static Result CarryCharges(
        SalesInvoice invoice,
        SalesOrder order,
        IReadOnlyDictionary<LedgerId, AdditionalLedger> billable)
    {
        foreach (SalesOrderCharge quoted in order.Charges)
        {
            if (!billable.TryGetValue(quoted.LedgerId, out AdditionalLedger? mapping))
            {
                continue;
            }

            Result<SalesInvoiceCharge> added = invoice.AddCharge(mapping, quoted.Amount.Amount);

            if (added.IsFailure)
            {
                return Result.Failure(added.Error);
            }
        }

        return Result.Success();
    }

    /// <summary>Spreads quantities of each product across the order lines that have room.</summary>
    private static Dictionary<SalesOrderLineId, decimal> Match(
        IReadOnlyList<SalesOrderLine> lines,
        IReadOnlyList<(ProductId Product, decimal Quantity)> wanted,
        Func<SalesOrderLine, decimal> room)
    {
        Dictionary<SalesOrderLineId, decimal> matched = [];
        Dictionary<SalesOrderLineId, decimal> left = lines.ToDictionary(line => line.Id, room);

        foreach ((ProductId product, decimal quantity) in wanted)
        {
            decimal remaining = quantity;

            foreach (SalesOrderLineId lineId in lines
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
