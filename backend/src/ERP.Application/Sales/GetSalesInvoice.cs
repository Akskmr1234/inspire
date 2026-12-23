using ERP.Application.Abstractions.Messaging;
using ERP.Application.Abstractions.Persistence;
using ERP.Application.Abstractions.Security;
using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Inventory.Stock;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using ERP.Domain.Sales;
using ERP.Domain.Taxation;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;

namespace ERP.Application.Sales;

/// <summary>Reads one invoice, with its lines, its charges, and what posting it produced.</summary>
/// <param name="SalesInvoiceId">The invoice.</param>
public sealed record GetSalesInvoiceQuery(Guid SalesInvoiceId) : IQuery<SalesInvoiceDetail>;

/// <summary>One tax head as it was charged on a line.</summary>
/// <param name="Component">The head: VAT, CGST, SGST, IGST, cess.</param>
/// <param name="Percentage">The rate it was charged at.</param>
/// <param name="Amount">What that came to.</param>
public sealed record SalesInvoiceLineTaxDetail(
    TaxComponentType Component,
    decimal Percentage,
    decimal Amount);

/// <summary>One line of an invoice.</summary>
/// <param name="LineNumber">Its position, from one.</param>
/// <param name="ProductId">The product sold.</param>
/// <param name="BatchId">The batch it came out of, where the product is batched.</param>
/// <param name="UnitId">The unit the quantity was entered in.</param>
/// <param name="Quantity">How many were charged for, in that unit.</param>
/// <param name="StockQuantity">Everything that moved, free units and all, in the stock unit.</param>
/// <param name="Rate">What one went for.</param>
/// <param name="Discount">What came off before tax.</param>
/// <param name="Taxable">What the line comes to before tax.</param>
/// <param name="Tax">The tax on it.</param>
/// <param name="Components">That tax, head by head, as the engine assessed it.</param>
/// <param name="SerialNumberIds">The units sold, where the product is serialised.</param>
/// <param name="SerialNumbers">The same units by their numbers, as a correction sends them back.</param>
/// <param name="BatchNumber">The number of the batch it came out of, as the bill names it.</param>
/// <param name="ExpiresOn">When that batch expires, where it does.</param>
/// <param name="FreeQuantity">How many went with them for nothing, in the entered unit.</param>
/// <param name="ReturnedQuantity">How many of all of those have come back, in the entered unit.</param>
/// <param name="ReturnedSerialNumbers">The units among them that have.</param>
public sealed record SalesInvoiceLineDetail(
    int LineNumber,
    Guid ProductId,
    Guid? BatchId,
    Guid UnitId,
    decimal Quantity,
    decimal StockQuantity,
    decimal Rate,
    decimal Discount,
    decimal Taxable,
    decimal Tax,
    IReadOnlyList<SalesInvoiceLineTaxDetail> Components,
    IReadOnlyList<Guid> SerialNumberIds,
    IReadOnlyList<string> SerialNumbers,
    string? BatchNumber = null,
    DateOnly? ExpiresOn = null,
    decimal FreeQuantity = 0m,
    decimal ReturnedQuantity = 0m,
    IReadOnlyList<string>? ReturnedSerialNumbers = null);

/// <summary>One charge carried beside the goods.</summary>
/// <param name="LedgerId">The account it posts to.</param>
/// <param name="Amount">What it comes to, always positive.</param>
/// <param name="IsAddition">Whether it adds to the total rather than deducting.</param>
public sealed record SalesInvoiceChargeDetail(Guid LedgerId, decimal Amount, bool IsAddition);

/// <summary>An invoice in full.</summary>
/// <param name="Header">Its number, status and figures.</param>
/// <param name="Date">The invoice date.</param>
/// <param name="CustomerLedgerId">The customer billed.</param>
/// <param name="WarehouseId">The warehouse the goods leave.</param>
/// <param name="Mode">The tax mode it was entered under.</param>
/// <param name="Currency">The currency it is stated in.</param>
/// <param name="ReferenceNumber">The customer's own reference.</param>
/// <param name="Narration">What is printed on it.</param>
/// <param name="Lines">What was sold.</param>
/// <param name="Charges">What was carried beside it.</param>
/// <param name="StockDocumentId">The issue that took the goods off the shelf, once posted.</param>
/// <param name="BillId">The bill the customer owes, once posted.</param>
/// <param name="JournalVoucherId">The journal in the nominal ledger, once posted.</param>
/// <param name="Kind">Whether it is a sale or a return.</param>
/// <param name="ReturnsInvoiceId">For a return, the invoice it is against.</param>
/// <param name="PaymentMode">Paid in cash at the counter, or on credit.</param>
/// <param name="SalesmanLedgerId">The employee who made the sale.</param>
/// <param name="BillingManLedgerId">The employee who billed it.</param>
/// <param name="CreatedAtUtc">When it was entered.</param>
/// <param name="AmountReceived">What the customer paid with the sale.</param>
/// <param name="ReceivedIntoLedgerId">The cash or bank account it went into.</param>
/// <param name="PaymentReference">An online payment's transaction ID.</param>
/// <param name="ReceiptVoucherId">The receipt posting raised for the payment.</param>
/// <param name="DeliveryNoteId">The delivery note whose goods it bills, where it bills one.</param>
/// <param name="BillingName">The name it is made out to, where it says one.</param>
/// <param name="OnlinePaymentType">How an online payment was made.</param>
/// <param name="RoundTo">The unit its total was rounded to; zero for the currency alone.</param>
/// <param name="BillingMobile">A walk-in customer's mobile number.</param>
/// <param name="BillingAddress">A walk-in customer's address.</param>
/// <param name="AreaId">The area the sale was made in.</param>
/// <param name="RouteId">The route the sale was made on.</param>
/// <param name="DriverLedgerId">The employee who drove the goods out.</param>
/// <param name="AgentLedgerId">The agent who brought the sale in.</param>
/// <param name="ReturnsInvoiceNumber">The number of the invoice a return is against.</param>
/// <param name="ReturnsInvoiceDate">The date of the invoice a return is against.</param>
public sealed record SalesInvoiceDetail(
    SalesInvoiceResponse Header,
    DateOnly Date,
    Guid CustomerLedgerId,
    Guid WarehouseId,
    TaxMode Mode,
    string Currency,
    string? ReferenceNumber,
    string? Narration,
    IReadOnlyList<SalesInvoiceLineDetail> Lines,
    IReadOnlyList<SalesInvoiceChargeDetail> Charges,
    Guid? StockDocumentId,
    Guid? BillId,
    Guid? JournalVoucherId,
    SalesDocumentKind Kind,
    Guid? ReturnsInvoiceId,
    SalesPaymentMode PaymentMode,
    Guid? SalesmanLedgerId,
    Guid? BillingManLedgerId,
    DateTimeOffset CreatedAtUtc,
    decimal AmountReceived = 0m,
    Guid? ReceivedIntoLedgerId = null,
    string? PaymentReference = null,
    Guid? ReceiptVoucherId = null,
    Guid? DeliveryNoteId = null,
    string? BillingName = null,
    string? OnlinePaymentType = null,
    decimal RoundTo = 0m,
    string? BillingMobile = null,
    string? BillingAddress = null,
    Guid? AreaId = null,
    Guid? RouteId = null,
    Guid? DriverLedgerId = null,
    Guid? AgentLedgerId = null,
    string? ReturnsInvoiceNumber = null,
    DateOnly? ReturnsInvoiceDate = null);

/// <summary>Handles <see cref="GetSalesInvoiceQuery"/>.</summary>
/// <remarks>
/// Read through the same repository the posting uses rather than through a reader of its
/// own. An invoice is small - a few dozen lines at most - and one screen reading it wants
/// exactly what posting wants: the lines, their tax per head, the charges, and the units.
/// </remarks>
public sealed class GetSalesInvoiceQueryHandler
    : IQueryHandler<GetSalesInvoiceQuery, SalesInvoiceDetail>
{
    private readonly ISalesInvoiceRepository _invoices;
    private readonly ISerialNumberRepository _serials;
    private readonly IBatchRepository _batches;
    private readonly ITenantContext _tenantContext;
    private readonly IDocumentVisibility _visibility;

    /// <summary>Initialises a new instance of the <see cref="GetSalesInvoiceQueryHandler"/> class.</summary>
    /// <param name="invoices">The sales invoice repository.</param>
    /// <param name="serials">The serial-number repository.</param>
    /// <param name="batches">The batch repository.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    /// <param name="visibility">Whose documents the user may see.</param>
    public GetSalesInvoiceQueryHandler(
        ISalesInvoiceRepository invoices,
        ISerialNumberRepository serials,
        IBatchRepository batches,
        ITenantContext tenantContext,
        IDocumentVisibility visibility)
    {
        _invoices = invoices;
        _serials = serials;
        _batches = batches;
        _tenantContext = tenantContext;
        _visibility = visibility;
    }

    /// <inheritdoc />
    public async Task<Result<SalesInvoiceDetail>> Handle(
        GetSalesInvoiceQuery request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (_tenantContext.FirmId is not { } firmId)
        {
            return Result.Failure<SalesInvoiceDetail>(Error.Forbidden(
                "SalesInvoice.NoFirmSelected",
                "A firm must be selected to read an invoice."));
        }

        SalesInvoice? invoice = await _invoices.FindAsync(
            SalesInvoiceId.From(request.SalesInvoiceId), cancellationToken);

        // Somebody else's invoice, to one who may see only their own, is no more there
        // than one of another firm's.
        UserId? enteredBy = await _visibility.SalesEnteredByAsync(cancellationToken);

        if (invoice is null || invoice.FirmId != firmId ||
            (enteredBy is { } own && invoice.CreatedBy != own))
        {
            return Result.Failure<SalesInvoiceDetail>(Error.NotFound(
                "SalesInvoice.NotFound", "That invoice does not exist in the selected firm."));
        }

        List<SerialNumberId> unitIds =
            [.. invoice.Lines.SelectMany(line => line.Serials.Select(serial => serial.SerialNumberId))];

        IReadOnlyDictionary<SerialNumberId, SerialNumber> units = unitIds.Count == 0
            ? new Dictionary<SerialNumberId, SerialNumber>()
            : await _serials.GetManyAsync(unitIds, cancellationToken);

        List<BatchId> batchIds =
            [.. invoice.Lines.Select(line => line.BatchId).OfType<BatchId>().Distinct()];

        IReadOnlyDictionary<BatchId, Batch> batches = batchIds.Count == 0
            ? new Dictionary<BatchId, Batch>()
            : await _batches.GetManyAsync(batchIds, cancellationToken);

        Batch? BatchOf(SalesInvoiceLine line) =>
            line.BatchId is { } batchId ? batches.GetValueOrDefault(batchId) : null;

        IReadOnlyDictionary<int, ReturnedGoods.Taken> returned = await SaleReturns.ByLineAsync(
            _invoices, invoice, cancellationToken);

        // A credit note says which bill it takes from, by the number and date on it.
        SalesInvoice? original = invoice.ReturnsInvoiceId is { } originalId
            ? await _invoices.FindAsync(originalId, cancellationToken)
            : null;

        return Result.Success(new SalesInvoiceDetail(
            CreateSalesInvoiceCommandHandler.Describe(invoice),
            invoice.Date,
            invoice.CustomerLedgerId.Value,
            invoice.WarehouseId.Value,
            invoice.Mode,
            invoice.Currency.Code,
            invoice.ReferenceNumber,
            invoice.Narration,
            [
                .. invoice.Lines.OrderBy(line => line.LineNumber).Select(line =>
                    new SalesInvoiceLineDetail(
                        line.LineNumber,
                        line.ProductId.Value,
                        line.BatchId?.Value,
                        line.UnitId.Value,
                        line.Quantity,
                        line.StockQuantity,
                        line.Rate,
                        line.Discount,
                        line.TaxableAmount.Amount,
                        line.TaxAmount.Amount,
                        [
                            .. line.Components.Select(component =>
                                new SalesInvoiceLineTaxDetail(
                                    component.Type, component.Percentage, component.Amount)),
                        ],
                        [.. line.Serials.Select(serial => serial.SerialNumberId.Value)],
                        [
                            .. line.Serials
                                .Select(serial => units.GetValueOrDefault(serial.SerialNumberId)?.Number)
                                .OfType<string>(),
                        ],
                        BatchOf(line)?.Number,
                        BatchOf(line)?.ExpiresOn,
                        line.FreeQuantity,
                        ReturnedOf(line, returned),
                        [
                            .. line.Serials
                                .Where(serial => returned.GetValueOrDefault(line.LineNumber)?.Units
                                    .Contains(serial.SerialNumberId.ToString()) == true)
                                .Select(serial => units.GetValueOrDefault(serial.SerialNumberId)?.Number)
                                .OfType<string>(),
                        ])),
            ],
            [
                .. invoice.Charges.Select(charge =>
                    new SalesInvoiceChargeDetail(
                        charge.LedgerId.Value, charge.Amount.Amount, charge.IsAddition)),
            ],
            invoice.StockDocumentId?.Value,
            invoice.BillId?.Value,
            invoice.JournalVoucherId?.Value,
            invoice.Kind,
            invoice.ReturnsInvoiceId?.Value,
            invoice.PaymentMode,
            invoice.SalesmanLedgerId?.Value,
            invoice.BillingManLedgerId?.Value,
            invoice.CreatedAtUtc,
            invoice.AmountReceived,
            invoice.ReceivedIntoLedgerId?.Value,
            invoice.PaymentReference,
            invoice.ReceiptVoucherId?.Value,
            invoice.DeliveryNoteId?.Value,
            invoice.BillingName,
            invoice.OnlinePaymentType,
            invoice.RoundTo,
            invoice.BillingMobile,
            invoice.BillingAddress,
            invoice.AreaId?.Value,
            invoice.RouteId?.Value,
            invoice.DriverLedgerId?.Value,
            invoice.AgentLedgerId?.Value,
            original?.Number,
            original?.Date));
    }

    /// <summary>How many of a line have come back, counted as the line counts them.</summary>
    private static decimal ReturnedOf(
        SalesInvoiceLine line,
        IReadOnlyDictionary<int, ReturnedGoods.Taken> returned) =>
        returned.GetValueOrDefault(line.LineNumber) is { Quantity: > 0m } taken
            ? decimal.Round(
                taken.Quantity * (line.Quantity + line.FreeQuantity) / line.StockQuantity, 6)
            : 0m;
}
