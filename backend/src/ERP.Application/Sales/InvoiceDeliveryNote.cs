using ERP.Application.Abstractions.Messaging;
using ERP.Application.Abstractions.Persistence;
using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Inventory.Masters;
using ERP.Application.Inventory.Stock;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using ERP.Domain.Numbering;
using ERP.Domain.Sales;
using ERP.Domain.Taxation;
using ERP.Domain.Tenancy;
using ERP.SharedKernel.Abstractions;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using ERP.SharedKernel.ValueObjects;

namespace ERP.Application.Sales;

/// <summary>Raises a draft invoice billing the goods of a delivery note.</summary>
/// <param name="DeliveryNoteId">The note.</param>
/// <param name="Date">The invoice date; today where none is given.</param>
public sealed record InvoiceDeliveryNoteCommand(Guid DeliveryNoteId, DateOnly? Date = null)
    : ICommand<SalesInvoiceResponse>, ITransactional;

/// <summary>Handles <see cref="InvoiceDeliveryNoteCommand"/>.</summary>
/// <remarks>
/// <para>
/// What comes out is a <b>draft</b>, priced at each product's retail rate and taxed at its
/// tax rate, for somebody to check and post. Posting it moves nothing: the goods left with
/// the note, and the invoice only bills them.
/// </para>
/// <para>
/// A note filled from an order still open is priced as the order agreed instead, and takes
/// its goods off it: delivering in between does not change what was agreed, and an order
/// delivered and billed is an order done with.
/// </para>
/// </remarks>
public sealed class InvoiceDeliveryNoteCommandHandler
    : ICommandHandler<InvoiceDeliveryNoteCommand, SalesInvoiceResponse>
{
    private readonly IStockDocumentRepository _documents;
    private readonly ISalesInvoiceRepository _invoices;
    private readonly IInventoryMasterRepository _masters;
    private readonly IProductRepository _products;
    private readonly IBatchRepository _batches;
    private readonly ISerialNumberRepository _serials;
    private readonly ITaxSlabRepository _taxSlabs;
    private readonly ISalesOrderRepository _orders;
    private readonly IAdditionalLedgerRepository _charges;
    private readonly ILedgerRepository _ledgers;
    private readonly INumberingSeriesRepository _numbering;
    private readonly IFinancialYearRepository _financialYears;
    private readonly IFirmRepository _firms;
    private readonly ITenantContext _tenantContext;
    private readonly IClock _clock;
    private readonly IUnitOfWork _unitOfWork;

    /// <summary>Initialises a new instance of the <see cref="InvoiceDeliveryNoteCommandHandler"/> class.</summary>
    /// <param name="documents">The stock document repository.</param>
    /// <param name="invoices">The sales invoice repository.</param>
    /// <param name="masters">The inventory master repository.</param>
    /// <param name="products">The product repository.</param>
    /// <param name="batches">The batch repository.</param>
    /// <param name="serials">The serial-number repository.</param>
    /// <param name="taxSlabs">The tax rate repository.</param>
    /// <param name="orders">The sales order repository.</param>
    /// <param name="charges">The additional-charge repository.</param>
    /// <param name="ledgers">The ledger repository.</param>
    /// <param name="numbering">The numbering-series repository.</param>
    /// <param name="financialYears">The financial-year repository.</param>
    /// <param name="firms">The firm repository.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    /// <param name="clock">The clock.</param>
    /// <param name="unitOfWork">The unit of work.</param>
    public InvoiceDeliveryNoteCommandHandler(
        IStockDocumentRepository documents,
        ISalesInvoiceRepository invoices,
        IInventoryMasterRepository masters,
        IProductRepository products,
        IBatchRepository batches,
        ISerialNumberRepository serials,
        ITaxSlabRepository taxSlabs,
        ISalesOrderRepository orders,
        IAdditionalLedgerRepository charges,
        ILedgerRepository ledgers,
        INumberingSeriesRepository numbering,
        IFinancialYearRepository financialYears,
        IFirmRepository firms,
        ITenantContext tenantContext,
        IClock clock,
        IUnitOfWork unitOfWork)
    {
        _documents = documents;
        _invoices = invoices;
        _masters = masters;
        _products = products;
        _batches = batches;
        _serials = serials;
        _taxSlabs = taxSlabs;
        _orders = orders;
        _charges = charges;
        _ledgers = ledgers;
        _numbering = numbering;
        _financialYears = financialYears;
        _firms = firms;
        _tenantContext = tenantContext;
        _clock = clock;
        _unitOfWork = unitOfWork;
    }

    /// <inheritdoc />
    public async Task<Result<SalesInvoiceResponse>> Handle(
        InvoiceDeliveryNoteCommand request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (_tenantContext.FirmId is not { } firmId || _tenantContext.BranchId is not { } branchId)
        {
            return Result.Failure<SalesInvoiceResponse>(Error.Forbidden(
                "SalesInvoice.NoFirmOrBranchSelected",
                "A firm and a branch must be selected before raising an invoice."));
        }

        StockDocument? note = await _documents.FindAsync(
            StockDocumentId.From(request.DeliveryNoteId), cancellationToken);

        if (note is null || note.FirmId != firmId || note.Type != StockDocumentType.DeliveryNote
            || note.PartyLedgerId is not { } customerId)
        {
            return Result.Failure<SalesInvoiceResponse>(Error.NotFound(
                "StockDocument.NoteNotFound", "No such delivery note in the selected firm."));
        }

        if (note.Status != StockDocumentStatus.Posted)
        {
            return Result.Failure<SalesInvoiceResponse>(Error.BusinessRule(
                "StockDocument.NoteNotPosted",
                $"Delivery note '{note.Number}' is {note.Status}; only a posted note can be billed."));
        }

        if (await _invoices.FindBillingDeliveryNoteAsync(note.Id, null, cancellationToken) is { } billed)
        {
            return Result.Failure<SalesInvoiceResponse>(Error.BusinessRule(
                "StockDocument.NoteAlreadyBilled",
                $"Delivery note '{note.Number}' is already billed by '{billed}'."));
        }

        Firm? firm = await _firms.FindAsync(firmId, cancellationToken);
        DateOnly date = request.Date ?? DateOnly.FromDateTime(_clock.UtcNow.UtcDateTime);
        FinancialYear? year = await _financialYears.FindContainingAsync(firmId, date, cancellationToken);
        Ledger? customer = await _ledgers.FindAsync(customerId, cancellationToken);
        Warehouse? warehouse = await _masters.FindWarehouseAsync(note.WarehouseId, cancellationToken);

        if (firm is null || year is null || customer is null || warehouse is null)
        {
            return Result.Failure<SalesInvoiceResponse>(Error.BusinessRule(
                "SalesInvoice.CannotRaise",
                $"No financial year covers {date:yyyy-MM-dd}, or the note's customer or warehouse no longer exists."));
        }

        IReadOnlyDictionary<ProductId, Product> products = await _products.GetManyAsync(
            [.. note.Lines.Select(line => line.ProductId).Distinct()], cancellationToken);

        IReadOnlyDictionary<UnitOfMeasureId, UnitOfMeasure> units = await _masters.GetUnitsAsync(
            [.. note.Lines.Select(line => line.UnitId).Distinct()], cancellationToken);

        IReadOnlyDictionary<BatchId, Batch> batches = await BatchResolver.ForDocumentAsync(
            note, _batches, cancellationToken);

        // The units the note named are the units being billed, so the invoice says which.
        IReadOnlyDictionary<SerialNumberId, SerialNumber> serials = await _serials.ForDocumentAsync(
            note.Id, cancellationToken);

        Dictionary<TaxSlabId, decimal> rates = (await _taxSlabs.ListAsync(firmId, true, cancellationToken))
            .ToDictionary(slab => slab.Id, slab => slab.Percentage);

        Result<string> number = await StockDocumentWriter.ReserveAsync(
            _numbering, _tenantContext.TenantId, DocumentTypes.SalesInvoice, firmId, branchId, year,
            cancellationToken);

        if (number.IsFailure)
        {
            return Result.Failure<SalesInvoiceResponse>(number.Error);
        }

        SalesOrder? order = await SalesOrderBilling.FindForNoteAsync(_orders, note, cancellationToken);

        Dictionary<SalesOrderLineId, decimal> taken = order is null
            ? []
            : SalesOrderBilling.TakenBy(
                order, [.. note.Lines.Select(line => (line.ProductId, line.Quantity))]);

        TaxMode mode = order?.Mode
            ?? (firm.TaxRegime == TaxRegime.None ? TaxMode.NonTax : TaxMode.Tax);

        Result<SalesInvoice> draft = SalesInvoice.CreateDraft(
            _tenantContext.TenantId, firmId, branchId, year, number.Value, date, customer, warehouse,
            mode, firm.BaseCurrency, salesOrderId: taken.Count == 0 ? null : order?.Id);

        if (draft.IsFailure)
        {
            return Result.Failure<SalesInvoiceResponse>(draft.Error);
        }

        SalesInvoice invoice = draft.Value;

        Result linked = invoice.BillDeliveryNote(note.Id);

        if (linked.IsFailure)
        {
            return Result.Failure<SalesInvoiceResponse>(linked.Error);
        }

        foreach (StockDocumentLine line in note.Lines.OrderBy(line => line.LineNumber))
        {
            Product product = products[line.ProductId];

            SalesOrderLine? agreed = order?.Lines.FirstOrDefault(
                ordered => ordered.ProductId == line.ProductId && ordered.UnitId == line.UnitId);

            // The retail rate is per stock unit; the line is priced in the unit it was
            // delivered in.
            decimal rate = agreed?.Rate
                ?? (line.Quantity == 0m
                    ? product.RetailRate.Amount
                    : decimal.Round(product.RetailRate.Amount * line.StockQuantity / line.Quantity, 4));

            // Apportioned, so part of an order delivered gives part of what was taken off it.
            decimal discount = agreed is null || agreed.Quantity == 0m
                ? 0m
                : decimal.Round(
                    agreed.Discount * line.Quantity / agreed.Quantity, 4, MidpointRounding.AwayFromZero);

            Result<TaxRate> taxRate = TaxRate.Create(
                agreed?.Components.Sum(component => component.Percentage)
                ?? (product.TaxSlabId is { } slab ? rates.GetValueOrDefault(slab) : 0m));

            if (taxRate.IsFailure)
            {
                return Result.Failure<SalesInvoiceResponse>(taxRate.Error);
            }

            TaxAssessment assessment = TaxCalculator.Calculate(
                Money.Of((line.Quantity * rate) - discount, invoice.Currency),
                taxRate.Value,
                SalesTaxContext.For(firm, customer, mode));

            Result<SalesInvoiceLine> added = invoice.AddLine(
                product,
                units[line.UnitId],
                line.Quantity,
                line.StockQuantity,
                rate,
                assessment,
                line.BatchId is { } batch ? batches.GetValueOrDefault(batch) : null,
                [
                    .. line.Serials.Select(named => serials.GetValueOrDefault(named.SerialNumberId))
                        .OfType<SerialNumber>(),
                ],
                discount);

            if (added.IsFailure)
            {
                return Result.Failure<SalesInvoiceResponse>(added.Error);
            }
        }

        if (order is not null && taken.Count > 0)
        {
            Result fulfilled = await FulfilAsync(invoice, order, taken, firmId, cancellationToken);

            if (fulfilled.IsFailure)
            {
                return Result.Failure<SalesInvoiceResponse>(fulfilled.Error);
            }
        }

        Result details = invoice.SetDetails(note.Number, note.Narration);

        if (details.IsFailure)
        {
            return Result.Failure<SalesInvoiceResponse>(details.Error);
        }

        _invoices.Add(invoice);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return Result.Success(CreateSalesInvoiceCommandHandler.Describe(invoice));
    }

    /// <summary>Takes the note's goods off the order it was filled from.</summary>
    /// <remarks>
    /// Whatever the order quoted beside the goods rides on the first invoice out of it, as it
    /// does when the order is converted.
    /// </remarks>
    private async Task<Result> FulfilAsync(
        SalesInvoice invoice,
        SalesOrder order,
        Dictionary<SalesOrderLineId, decimal> taken,
        FirmId firmId,
        CancellationToken cancellationToken)
    {
        if (!order.IsPartlyInvoiced && order.Charges.Count > 0)
        {
            IReadOnlyList<AdditionalLedger> billable = await _charges.ListForDocumentAsync(
                firmId, ChargeableDocument.Sales, cancellationToken);

            Result carried = SalesOrderBilling.CarryCharges(
                invoice, order, billable.ToDictionary(charge => charge.LedgerId));

            if (carried.IsFailure)
            {
                return carried;
            }
        }

        return order.RecordInvoiced(taken);
    }
}
