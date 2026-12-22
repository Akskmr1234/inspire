using ERP.Application.Abstractions.Messaging;
using ERP.Application.Abstractions.Persistence;
using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Inventory.Masters;
using ERP.Application.Inventory.Stock;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using ERP.Domain.Numbering;
using ERP.Domain.Purchase;
using ERP.Domain.Taxation;
using ERP.Domain.Tenancy;
using ERP.SharedKernel.Abstractions;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using ERP.SharedKernel.ValueObjects;

namespace ERP.Application.Purchase;

/// <summary>Raises a draft purchase paying for the goods of a receipt note.</summary>
/// <param name="ReceiptNoteId">The note.</param>
/// <param name="Date">The purchase date; today where none is given.</param>
/// <param name="SupplierInvoiceNumber">The supplier's own invoice number, where it is known.</param>
public sealed record InvoiceReceiptNoteCommand(
    Guid ReceiptNoteId,
    DateOnly? Date = null,
    string? SupplierInvoiceNumber = null) : ICommand<PurchaseInvoiceResponse>, ITransactional;

/// <summary>Handles <see cref="InvoiceReceiptNoteCommand"/>.</summary>
/// <remarks>
/// <para>
/// What comes out is a <b>draft</b> at the rates the goods were received at, taxed at each
/// product's tax rate, for somebody to check against the supplier's invoice and post.
/// Posting it moves nothing: the goods came in with the note.
/// </para>
/// <para>
/// A note received against an order still open takes its goods off that order, and is taxed
/// as the order was: receiving in between does not leave the order owed.
/// </para>
/// </remarks>
public sealed class InvoiceReceiptNoteCommandHandler
    : ICommandHandler<InvoiceReceiptNoteCommand, PurchaseInvoiceResponse>
{
    private readonly IStockDocumentRepository _documents;
    private readonly IPurchaseInvoiceRepository _invoices;
    private readonly IInventoryMasterRepository _masters;
    private readonly IProductRepository _products;
    private readonly IBatchRepository _batches;
    private readonly ISerialNumberRepository _serials;
    private readonly ITaxSlabRepository _taxSlabs;
    private readonly IPurchaseOrderRepository _orders;
    private readonly IAdditionalLedgerRepository _charges;
    private readonly ILedgerRepository _ledgers;
    private readonly INumberingSeriesRepository _numbering;
    private readonly IFinancialYearRepository _financialYears;
    private readonly IFirmRepository _firms;
    private readonly ITenantContext _tenantContext;
    private readonly IClock _clock;
    private readonly IUnitOfWork _unitOfWork;

    /// <summary>Initialises a new instance of the <see cref="InvoiceReceiptNoteCommandHandler"/> class.</summary>
    /// <param name="documents">The stock document repository.</param>
    /// <param name="invoices">The purchase invoice repository.</param>
    /// <param name="masters">The inventory master repository.</param>
    /// <param name="products">The product repository.</param>
    /// <param name="batches">The batch repository.</param>
    /// <param name="serials">The serial-number repository.</param>
    /// <param name="taxSlabs">The tax rate repository.</param>
    /// <param name="orders">The purchase order repository.</param>
    /// <param name="charges">The additional-charge repository.</param>
    /// <param name="ledgers">The ledger repository.</param>
    /// <param name="numbering">The numbering-series repository.</param>
    /// <param name="financialYears">The financial-year repository.</param>
    /// <param name="firms">The firm repository.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    /// <param name="clock">The clock.</param>
    /// <param name="unitOfWork">The unit of work.</param>
    public InvoiceReceiptNoteCommandHandler(
        IStockDocumentRepository documents,
        IPurchaseInvoiceRepository invoices,
        IInventoryMasterRepository masters,
        IProductRepository products,
        IBatchRepository batches,
        ISerialNumberRepository serials,
        ITaxSlabRepository taxSlabs,
        IPurchaseOrderRepository orders,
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
    public async Task<Result<PurchaseInvoiceResponse>> Handle(
        InvoiceReceiptNoteCommand request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (_tenantContext.FirmId is not { } firmId || _tenantContext.BranchId is not { } branchId)
        {
            return Result.Failure<PurchaseInvoiceResponse>(Error.Forbidden(
                "PurchaseInvoice.NoFirmOrBranchSelected",
                "A firm and a branch must be selected before raising a purchase."));
        }

        StockDocument? note = await _documents.FindAsync(
            StockDocumentId.From(request.ReceiptNoteId), cancellationToken);

        if (note is null || note.FirmId != firmId || note.Type != StockDocumentType.ReceiptNote
            || note.PartyLedgerId is not { } supplierId)
        {
            return Result.Failure<PurchaseInvoiceResponse>(Error.NotFound(
                "StockDocument.NoteNotFound", "No such receipt note in the selected firm."));
        }

        if (note.Status != StockDocumentStatus.Posted)
        {
            return Result.Failure<PurchaseInvoiceResponse>(Error.BusinessRule(
                "StockDocument.NoteNotPosted",
                $"Receipt note '{note.Number}' is {note.Status}; only a posted note can be billed."));
        }

        if (await _invoices.FindBillingReceiptNoteAsync(note.Id, null, cancellationToken) is { } billed)
        {
            return Result.Failure<PurchaseInvoiceResponse>(Error.BusinessRule(
                "StockDocument.NoteAlreadyBilled",
                $"Receipt note '{note.Number}' is already billed by '{billed}'."));
        }

        Firm? firm = await _firms.FindAsync(firmId, cancellationToken);
        DateOnly date = request.Date ?? DateOnly.FromDateTime(_clock.UtcNow.UtcDateTime);
        FinancialYear? year = await _financialYears.FindContainingAsync(firmId, date, cancellationToken);
        Ledger? supplier = await _ledgers.FindAsync(supplierId, cancellationToken);
        Warehouse? warehouse = await _masters.FindWarehouseAsync(note.WarehouseId, cancellationToken);

        if (firm is null || year is null || supplier is null || warehouse is null)
        {
            return Result.Failure<PurchaseInvoiceResponse>(Error.BusinessRule(
                "PurchaseInvoice.CannotRaise",
                $"No financial year covers {date:yyyy-MM-dd}, or the note's supplier or warehouse no longer exists."));
        }

        IReadOnlyDictionary<ProductId, Product> products = await _products.GetManyAsync(
            [.. note.Lines.Select(line => line.ProductId).Distinct()], cancellationToken);

        IReadOnlyDictionary<UnitOfMeasureId, UnitOfMeasure> units = await _masters.GetUnitsAsync(
            [.. note.Lines.Select(line => line.UnitId).Distinct()], cancellationToken);

        IReadOnlyDictionary<BatchId, Batch> batches = await BatchResolver.ForDocumentAsync(
            note, _batches, cancellationToken);

        // The units the note took in are the units being paid for, so the bill says which.
        IReadOnlyDictionary<SerialNumberId, SerialNumber> serials = await _serials.ForDocumentAsync(
            note.Id, cancellationToken);

        Dictionary<TaxSlabId, decimal> rates = (await _taxSlabs.ListAsync(firmId, true, cancellationToken))
            .ToDictionary(slab => slab.Id, slab => slab.Percentage);

        Result<string> number = await StockDocumentWriter.ReserveAsync(
            _numbering, _tenantContext.TenantId, DocumentTypes.PurchaseInvoice, firmId, branchId, year,
            cancellationToken);

        if (number.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(number.Error);
        }

        PurchaseOrder? order = await PurchaseOrderBilling.FindForNoteAsync(
            _orders, note, cancellationToken);

        Dictionary<PurchaseOrderLineId, decimal> taken = order is null
            ? []
            : PurchaseOrderBilling.TakenBy(
                order, [.. note.Lines.Select(line => (line.ProductId, line.Quantity))]);

        TaxMode mode = order?.Mode
            ?? (firm.TaxRegime == TaxRegime.None ? TaxMode.NonTax : TaxMode.Tax);

        Result<PurchaseInvoice> draft = PurchaseInvoice.CreateDraft(
            _tenantContext.TenantId, firmId, branchId, year, number.Value, date, supplier, warehouse,
            mode, firm.BaseCurrency, purchaseOrderId: taken.Count == 0 ? null : order?.Id);

        if (draft.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(draft.Error);
        }

        PurchaseInvoice invoice = draft.Value;

        foreach (StockDocumentLine line in note.Lines.OrderBy(line => line.LineNumber))
        {
            Product product = products[line.ProductId];

            // The note's rate is per stock unit; the line is priced in the unit it came in.
            decimal rate = line.Quantity == 0m
                ? line.Rate
                : decimal.Round(line.Rate * line.StockQuantity / line.Quantity, 4);

            PurchaseOrderLine? agreed = order?.Lines.FirstOrDefault(
                ordered => ordered.ProductId == line.ProductId && ordered.UnitId == line.UnitId);

            Result<TaxRate> taxRate = TaxRate.Create(
                agreed?.Components.Sum(component => component.Percentage)
                ?? (product.TaxSlabId is { } slab ? rates.GetValueOrDefault(slab) : 0m));

            if (taxRate.IsFailure)
            {
                return Result.Failure<PurchaseInvoiceResponse>(taxRate.Error);
            }

            TaxAssessment assessment = TaxCalculator.Calculate(
                Money.Of(line.Quantity * rate, invoice.Currency),
                taxRate.Value,
                PurchaseTaxContext.For(firm, supplier, mode));

            Batch? batch = line.BatchId is { } batchId ? batches.GetValueOrDefault(batchId) : null;

            Result<PurchaseInvoiceLine> added = invoice.AddLine(
                product,
                units[line.UnitId],
                line.Quantity,
                line.StockQuantity,
                rate,
                assessment,
                batch?.Number,
                batch?.ExpiresOn,
                [
                    .. line.Serials.Select(named => serials.GetValueOrDefault(named.SerialNumberId))
                        .OfType<SerialNumber>()
                        .Select(serial => serial.Number),
                ]);

            if (added.IsFailure)
            {
                return Result.Failure<PurchaseInvoiceResponse>(added.Error);
            }
        }

        Result linked = invoice.BillReceiptNote(note.Id);

        if (linked.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(linked.Error);
        }

        if (order is not null && taken.Count > 0)
        {
            Result fulfilled = await FulfilAsync(invoice, order, taken, firmId, cancellationToken);

            if (fulfilled.IsFailure)
            {
                return Result.Failure<PurchaseInvoiceResponse>(fulfilled.Error);
            }
        }

        Result details = invoice.SetSupplierDocument(
            request.SupplierInvoiceNumber, null, $"Against receipt note {note.Number}");

        if (details.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(details.Error);
        }

        _invoices.Add(invoice);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return Result.Success(CreatePurchaseInvoiceCommandHandler.Describe(invoice));
    }

    /// <summary>Takes the note's goods off the order it was received against.</summary>
    /// <remarks>
    /// Whatever the order agreed beside the goods rides on the first purchase out of it, as it
    /// does when the order is converted.
    /// </remarks>
    private async Task<Result> FulfilAsync(
        PurchaseInvoice invoice,
        PurchaseOrder order,
        Dictionary<PurchaseOrderLineId, decimal> taken,
        FirmId firmId,
        CancellationToken cancellationToken)
    {
        if (!order.IsPartlyInvoiced && order.Charges.Count > 0)
        {
            IReadOnlyList<AdditionalLedger> billable = await _charges.ListForDocumentAsync(
                firmId, ChargeableDocument.Purchase, cancellationToken);

            Result carried = PurchaseOrderBilling.CarryCharges(
                invoice, order, billable.ToDictionary(charge => charge.LedgerId));

            if (carried.IsFailure)
            {
                return carried;
            }
        }

        return order.RecordInvoiced(taken);
    }
}
