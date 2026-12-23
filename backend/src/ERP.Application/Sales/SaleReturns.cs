using System.Globalization;
using ERP.Application.Abstractions.Persistence;
using ERP.Application.Inventory.Stock;
using ERP.Domain.Inventory;
using ERP.Domain.Sales;
using ERP.SharedKernel.Results;

namespace ERP.Application.Sales;

/// <summary>What has come back of a sale, and what still may.</summary>
internal static class SaleReturns
{
    /// <summary>Checks that a return brings back goods its sale sold and has not had back.</summary>
    /// <param name="invoices">The sales invoice repository.</param>
    /// <param name="products">The product repository, for naming one there is too much of.</param>
    /// <param name="serials">The serial number repository, for naming a unit sold elsewhere.</param>
    /// <param name="returned">The return, with its lines.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>Success, or the reason the return cannot be against that sale.</returns>
    /// <remarks>
    /// One that names no sale has nothing to be held to, and a sale that cannot be found is
    /// left to posting to refuse. Asked when the return is saved, so whoever enters it hears at
    /// once, and again when it posts, because another may have posted since.
    /// </remarks>
    internal static async Task<Result> CheckAsync(
        ISalesInvoiceRepository invoices,
        IProductRepository products,
        ISerialNumberRepository serials,
        SalesInvoice returned,
        CancellationToken cancellationToken)
    {
        if (returned.ReturnsInvoiceId is not { } saleId
            || await invoices.FindAsync(saleId, cancellationToken) is not { } sale
            || sale.FirmId != returned.FirmId)
        {
            return Result.Success();
        }

        if (sale.Status != SalesInvoiceStatus.Posted)
        {
            return Result.Failure(Error.BusinessRule(
                "SalesReturn.InvoiceNotPosted",
                sale.Status == SalesInvoiceStatus.Cancelled
                    ? $"'{sale.Number}' has been cancelled, which already put its goods back."
                    : $"'{sale.Number}' is still a draft, so nothing on it has been sold."));
        }

        // The return's credit settles the bill of the sale it names, so naming somebody
        // else's would pay their debt.
        if (sale.CustomerLedgerId != returned.CustomerLedgerId)
        {
            return Result.Failure(Error.Validation(
                "SalesReturn.OtherCustomer", $"'{sale.Number}' is a sale to another customer."));
        }

        IReadOnlyList<SalesInvoice> others = await invoices.ReturnsOfAsync(saleId, cancellationToken);

        ReturnedGoods.Excess? excess = ReturnedGoods.FindExcess(
            GoodsOn(sale),
            others.Where(other => other.Id != returned.Id).SelectMany(GoodsOn),
            GoodsOn(returned));

        if (excess is null)
        {
            return await CheckUnitsAsync(products, serials, sale, returned, cancellationToken);
        }

        string code = await CodeOfAsync(products, excess.Product, cancellationToken);

        string sold = excess.Carried.ToString("0.######", CultureInfo.InvariantCulture);
        string back = excess.Before.ToString("0.######", CultureInfo.InvariantCulture);
        string left = excess.Left.ToString("0.######", CultureInfo.InvariantCulture);

        return Result.Failure(Error.BusinessRule(
            "SalesReturn.MoreThanSold",
            excess switch
            {
                { Before: 0m } =>
                    $"'{code}': '{sale.Number}' sold {sold}, so no more than that can come back against it.",
                { Left: 0m } => $"'{code}': all '{sale.Number}' sold has already come back.",
                _ => $"'{code}': '{sale.Number}' sold {sold} and {back} already came back, which leaves {left} to return.",
            }));
    }

    /// <summary>Works out what has come back of each line of a sale.</summary>
    /// <param name="invoices">The sales invoice repository.</param>
    /// <param name="sale">The sale.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>What came off each line, by its number; empty where nothing has.</returns>
    internal static async Task<IReadOnlyDictionary<int, ReturnedGoods.Taken>> ByLineAsync(
        ISalesInvoiceRepository invoices,
        SalesInvoice sale,
        CancellationToken cancellationToken)
    {
        if (sale.IsReturn || sale.Status != SalesInvoiceStatus.Posted)
        {
            return new Dictionary<int, ReturnedGoods.Taken>();
        }

        IReadOnlyList<SalesInvoice> returns = await invoices.ReturnsOfAsync(sale.Id, cancellationToken);
        IReadOnlyList<ReturnedGoods.Taken> taken = ReturnedGoods.Spread(
            GoodsOn(sale), returns.SelectMany(GoodsOn));

        return sale.Lines
            .Select((line, index) => (line.LineNumber, Taken: taken[index]))
            .ToDictionary(line => line.LineNumber, line => line.Taken);
    }

    /// <summary>Checks that the units coming back are ones the sale sold.</summary>
    private static async Task<Result> CheckUnitsAsync(
        IProductRepository products,
        ISerialNumberRepository serials,
        SalesInvoice sale,
        SalesInvoice returned,
        CancellationToken cancellationToken)
    {
        if (ReturnedGoods.FindStranger(GoodsOn(sale), GoodsOn(returned)) is not { } stranger)
        {
            return Result.Success();
        }

        SerialNumberId id = returned.Lines
            .SelectMany(line => line.Serials)
            .Select(serial => serial.SerialNumberId)
            .First(serial => serial.ToString() == stranger.Unit);

        IReadOnlyDictionary<SerialNumberId, SerialNumber> found = await serials.GetManyAsync(
            [id], cancellationToken);

        string code = await CodeOfAsync(products, stranger.Product, cancellationToken);
        string number = found.TryGetValue(id, out SerialNumber? unit) ? unit.Number : stranger.Unit;

        return Result.Failure(Error.BusinessRule(
            "SalesReturn.UnitNotSold", $"'{code}': unit '{number}' was not sold on '{sale.Number}'."));
    }

    private static async Task<string> CodeOfAsync(
        IProductRepository products,
        ProductId id,
        CancellationToken cancellationToken)
    {
        IReadOnlyDictionary<ProductId, Product> found = await products.GetManyAsync([id], cancellationToken);

        return found.TryGetValue(id, out Product? product) ? product.Code : id.ToString();
    }

    private static List<ReturnedGoods.Goods> GoodsOn(SalesInvoice invoice) =>
    [
        .. invoice.Lines.Select(line => new ReturnedGoods.Goods(
            line.ProductId,
            line.BatchId?.ToString(),
            line.StockQuantity,
            [.. line.Serials.Select(serial => serial.SerialNumberId.ToString())])),
    ];
}
