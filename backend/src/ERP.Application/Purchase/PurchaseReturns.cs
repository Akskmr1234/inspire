using System.Globalization;
using ERP.Application.Abstractions.Persistence;
using ERP.Application.Inventory.Stock;
using ERP.Domain.Inventory;
using ERP.Domain.Purchase;
using ERP.SharedKernel.Results;

namespace ERP.Application.Purchase;

/// <summary>What has gone back of a purchase, and what still may.</summary>
internal static class PurchaseReturns
{
    /// <summary>Checks that a return sends back goods its purchase brought in and has not sent already.</summary>
    /// <param name="invoices">The purchase invoice repository.</param>
    /// <param name="products">The product repository, for naming one there is too much of.</param>
    /// <param name="returned">The return, with its lines.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>Success, or the reason the return cannot be against that purchase.</returns>
    /// <remarks>
    /// One that names no purchase has nothing to be held to, and one that cannot be found is left
    /// to posting to refuse. Asked when the return is saved, so whoever enters it hears at
    /// once, and again when it posts, because another may have posted since.
    /// </remarks>
    internal static async Task<Result> CheckAsync(
        IPurchaseInvoiceRepository invoices,
        IProductRepository products,
        PurchaseInvoice returned,
        CancellationToken cancellationToken)
    {
        if (returned.ReturnsInvoiceId is not { } purchaseId
            || await invoices.FindAsync(purchaseId, cancellationToken) is not { } purchase
            || purchase.FirmId != returned.FirmId)
        {
            return Result.Success();
        }

        if (purchase.Status != PurchaseInvoiceStatus.Posted)
        {
            return Result.Failure(Error.BusinessRule(
                "PurchaseReturn.InvoiceNotPosted",
                purchase.Status == PurchaseInvoiceStatus.Cancelled
                    ? $"'{purchase.Number}' has been cancelled, which already sent its goods back."
                    : $"'{purchase.Number}' is still a draft, so nothing on it has come in."));
        }

        // The return's debit settles the bill of the purchase it names, so naming one from
        // another supplier would settle what the firm owes them.
        if (purchase.SupplierLedgerId != returned.SupplierLedgerId)
        {
            return Result.Failure(Error.Validation(
                "PurchaseReturn.OtherSupplier", $"'{purchase.Number}' is a purchase from another supplier."));
        }

        IReadOnlyList<PurchaseInvoice> others = await invoices.ReturnsOfAsync(purchaseId, cancellationToken);

        ReturnedGoods.Excess? excess = ReturnedGoods.FindExcess(
            GoodsOn(purchase),
            others.Where(other => other.Id != returned.Id).SelectMany(GoodsOn),
            GoodsOn(returned));

        if (excess is null)
        {
            return ReturnedGoods.FindStranger(GoodsOn(purchase), GoodsOn(returned)) is { } stranger
                ? Result.Failure(Error.BusinessRule(
                    "PurchaseReturn.UnitNotBought",
                    $"'{await CodeOfAsync(products, stranger.Product, cancellationToken)}': unit "
                    + $"'{stranger.Unit}' did not come in on '{purchase.Number}'."))
                : Result.Success();
        }

        string code = await CodeOfAsync(products, excess.Product, cancellationToken);

        string bought = excess.Carried.ToString("0.######", CultureInfo.InvariantCulture);
        string back = excess.Before.ToString("0.######", CultureInfo.InvariantCulture);
        string left = excess.Left.ToString("0.######", CultureInfo.InvariantCulture);

        return Result.Failure(Error.BusinessRule(
            "PurchaseReturn.MoreThanBought",
            excess switch
            {
                { Before: 0m } =>
                    $"'{code}': '{purchase.Number}' brought in {bought}, so no more than that can go back against it.",
                { Left: 0m } => $"'{code}': all '{purchase.Number}' brought in has already gone back.",
                _ => $"'{code}': '{purchase.Number}' brought in {bought} and {back} already went back, which leaves "
                    + $"{left} to return.",
            }));
    }

    /// <summary>Works out what has gone back of each line of a purchase.</summary>
    /// <param name="invoices">The purchase invoice repository.</param>
    /// <param name="purchase">The purchase.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>What came off each line, by its number; empty where nothing has.</returns>
    internal static async Task<IReadOnlyDictionary<int, ReturnedGoods.Taken>> ByLineAsync(
        IPurchaseInvoiceRepository invoices,
        PurchaseInvoice purchase,
        CancellationToken cancellationToken)
    {
        if (purchase.IsReturn || purchase.Status != PurchaseInvoiceStatus.Posted)
        {
            return new Dictionary<int, ReturnedGoods.Taken>();
        }

        IReadOnlyList<PurchaseInvoice> returns = await invoices.ReturnsOfAsync(purchase.Id, cancellationToken);
        IReadOnlyList<ReturnedGoods.Taken> taken = ReturnedGoods.Spread(
            GoodsOn(purchase), returns.SelectMany(GoodsOn));

        return purchase.Lines
            .Select((line, index) => (line.LineNumber, Taken: taken[index]))
            .ToDictionary(line => line.LineNumber, line => line.Taken);
    }

    private static async Task<string> CodeOfAsync(
        IProductRepository products,
        ProductId id,
        CancellationToken cancellationToken)
    {
        IReadOnlyDictionary<ProductId, Product> found = await products.GetManyAsync([id], cancellationToken);

        return found.TryGetValue(id, out Product? product) ? product.Code : id.ToString();
    }

    private static List<ReturnedGoods.Goods> GoodsOn(PurchaseInvoice invoice) =>
    [
        .. invoice.Lines.Select(line => new ReturnedGoods.Goods(
            line.ProductId,
            line.BatchNumber,
            line.StockQuantity,
            [.. line.Serials.Select(serial => serial.SerialNumber)])),
    ];
}
