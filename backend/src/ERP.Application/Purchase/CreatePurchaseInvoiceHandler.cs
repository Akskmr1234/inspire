using ERP.Application.Abstractions.Messaging;
using ERP.Application.Abstractions.Persistence;
using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Inventory.Stock;
using ERP.Application.Platform.Settings;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using ERP.Domain.Numbering;
using ERP.Domain.Purchase;
using ERP.Domain.Taxation;
using ERP.Domain.Tenancy;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using ERP.SharedKernel.ValueObjects;
using MediatR;

namespace ERP.Application.Purchase;

/// <summary>Handles <see cref="CreatePurchaseInvoiceCommand"/>.</summary>
/// <remarks>
/// <para>
/// Everything is loaded and checked before anything is built, for the reason the sales
/// side loads the same way: a product from another firm found halfway through would leave
/// a reserved number burnt on a document that never existed, and a gap in a sequence is
/// exactly what an auditor asks about.
/// </para>
/// <para>
/// Shorter than its sales counterpart by the whole of the batch and serial resolution,
/// which is the difference the two documents were split over: a sale has to find goods
/// that exist, and a purchase only has to write down what the supplier's document says.
/// The numbers become real when the receipt posts, and until then they are text.
/// </para>
/// </remarks>
public sealed class CreatePurchaseInvoiceCommandHandler
    : ICommandHandler<CreatePurchaseInvoiceCommand, PurchaseInvoiceResponse>,
        ICommandHandler<UpdatePurchaseInvoiceCommand, PurchaseInvoiceResponse>
{
    private readonly IPurchaseInvoiceRepository _invoices;
    private readonly IInventoryMasterRepository _masters;
    private readonly IProductRepository _products;
    private readonly IAdditionalLedgerRepository _charges;
    private readonly ILedgerRepository _ledgers;
    private readonly INumberingSeriesRepository _numbering;
    private readonly IFinancialYearRepository _financialYears;
    private readonly IFirmRepository _firms;
    private readonly IPurchaseOrderRepository _orders;
    private readonly IStockDocumentRepository _documents;
    private readonly ITenantContext _tenantContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ISender _sender;
    private readonly IFirmPolicyReader? _policies;

    /// <summary>Initialises a new instance of the <see cref="CreatePurchaseInvoiceCommandHandler"/> class.</summary>
    /// <param name="invoices">The purchase invoice repository.</param>
    /// <param name="masters">The inventory master repository.</param>
    /// <param name="products">The product repository.</param>
    /// <param name="charges">The additional-charge repository.</param>
    /// <param name="ledgers">The nominal ledger repository.</param>
    /// <param name="numbering">The numbering-series repository.</param>
    /// <param name="financialYears">The financial-year repository.</param>
    /// <param name="firms">The firm repository.</param>
    /// <param name="orders">The purchase order repository.</param>
    /// <param name="documents">The stock document repository.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    /// <param name="unitOfWork">The unit of work.</param>
    /// <param name="sender">
    /// <param name="policies">Whether goods arriving unnumbered are given a batch number.</param>
    /// Sends the reopening and the posting an edit wraps, which join this transaction.
    /// </param>
    public CreatePurchaseInvoiceCommandHandler(
        IPurchaseInvoiceRepository invoices,
        IInventoryMasterRepository masters,
        IProductRepository products,
        IAdditionalLedgerRepository charges,
        ILedgerRepository ledgers,
        INumberingSeriesRepository numbering,
        IFinancialYearRepository financialYears,
        IFirmRepository firms,
        IPurchaseOrderRepository orders,
        IStockDocumentRepository documents,
        ITenantContext tenantContext,
        IUnitOfWork unitOfWork,
        ISender sender,
        IFirmPolicyReader? policies = null)
    {
        _policies = policies;
        _invoices = invoices;
        _masters = masters;
        _products = products;
        _charges = charges;
        _ledgers = ledgers;
        _numbering = numbering;
        _financialYears = financialYears;
        _firms = firms;
        _orders = orders;
        _documents = documents;
        _tenantContext = tenantContext;
        _unitOfWork = unitOfWork;
        _sender = sender;
    }

    /// <inheritdoc />
    public async Task<Result<PurchaseInvoiceResponse>> Handle(
        CreatePurchaseInvoiceCommand request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (_tenantContext.FirmId is not { } firmId
            || _tenantContext.BranchId is not { } branchId)
        {
            return Result.Failure<PurchaseInvoiceResponse>(Error.Forbidden(
                "PurchaseInvoice.NoFirmOrBranchSelected",
                "A firm and a branch must be selected before entering a purchase."));
        }

        Result<Context> loaded = await LoadAsync(request, firmId, cancellationToken);

        if (loaded.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(loaded.Error);
        }

        Context context = loaded.Value;

        Result<Source> source = await FindSourceAsync(
            request, firmId, context.Supplier.Id, cancellationToken);

        if (source.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(source.Error);
        }

        // Before a number is reserved, so the commonest mistake in a purchase ledger -
        // keying the same supplier invoice twice, and reclaiming its input tax twice -
        // is reported as itself rather than burning a number on a document that is about
        // to be refused.
        if (request.SupplierInvoiceNumber?.Trim() is { Length: > 0 } reference
            && await _invoices.IsSupplierInvoiceNumberInUseAsync(
                firmId, context.Supplier.Id, reference, cancellationToken: cancellationToken))
        {
            return Result.Failure<PurchaseInvoiceResponse>(Error.Conflict(
                "PurchaseInvoice.SupplierInvoiceAlreadyEntered",
                $"'{context.Supplier.Name}' invoice '{reference}' is already on file."));
        }

        Result numbered = await EnsureBatchesNumberedAsync(request, context, firmId, cancellationToken);

        if (numbered.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(numbered.Error);
        }

        Result<string> number = await ReserveAsync(
            request.Kind, firmId, branchId, context.Year, cancellationToken);

        if (number.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(number.Error);
        }

        TaxMode mode = request.Mode ?? DefaultModeFor(context);

        Result<PurchaseInvoice> draft = PurchaseInvoice.CreateDraft(
            _tenantContext.TenantId,
            firmId,
            branchId,
            context.Year,
            number.Value,
            request.Date,
            context.Supplier,
            context.Warehouse,
            mode,
            context.Firm.BaseCurrency,
            request.Kind,
            request.ReturnsInvoiceId is { } returns ? PurchaseInvoiceId.From(returns) : null,
            source.Value.Order?.Id);

        if (draft.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(draft.Error);
        }

        PurchaseInvoice invoice = draft.Value;

        Result lined = AddLines(invoice, request, context, mode);

        if (lined.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(lined.Error);
        }

        Result returnable = await PurchaseReturns.CheckAsync(
            _invoices, _products, invoice, cancellationToken);

        if (returnable.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(returnable.Error);
        }

        Result charged = AddCharges(invoice, request, context);

        if (charged.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(charged.Error);
        }

        Result details = invoice.SetSupplierDocument(
            request.SupplierInvoiceNumber, request.SupplierInvoiceDate, request.Narration);

        if (details.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(details.Error);
        }

        Result paid = ApplyPayment(invoice, request, context);

        if (paid.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(paid.Error);
        }

        Result billed = source.Value.BillTo(invoice);

        if (billed.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(billed.Error);
        }

        _invoices.Add(invoice);

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        if (request.Post)
        {
            Result posted = await SendAsync(
                new PostPurchaseInvoiceCommand(invoice.Id.Value), cancellationToken);

            if (posted.IsFailure)
            {
                return Result.Failure<PurchaseInvoiceResponse>(posted.Error);
            }
        }

        return Result.Success(Describe(invoice));
    }

    /// <inheritdoc />
    public async Task<Result<PurchaseInvoiceResponse>> Handle(
        UpdatePurchaseInvoiceCommand request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (_tenantContext.FirmId is not { } firmId)
        {
            return Result.Failure<PurchaseInvoiceResponse>(Error.Forbidden(
                "PurchaseInvoice.NoFirmSelected",
                "A firm must be selected before correcting a purchase."));
        }

        PurchaseInvoiceId id = PurchaseInvoiceId.From(request.PurchaseInvoiceId);
        PurchaseInvoice? invoice = await _invoices.FindAsync(id, cancellationToken);

        if (invoice is null || invoice.FirmId != firmId)
        {
            return Result.Failure<PurchaseInvoiceResponse>(Error.NotFound(
                "PurchaseInvoice.NotFound", "That purchase does not exist in the selected firm."));
        }

        if (invoice.Status == PurchaseInvoiceStatus.Cancelled)
        {
            return Result.Failure<PurchaseInvoiceResponse>(Error.BusinessRule(
                "PurchaseInvoice.Cancelled",
                $"'{invoice.Number}' has been cancelled and cannot be edited. Enter it again "
                + "as a new purchase."));
        }

        bool wasPosted = invoice.Status == PurchaseInvoiceStatus.Posted;

        if (wasPosted)
        {
            string reason = string.IsNullOrWhiteSpace(request.Reason)
                ? "corrected"
                : request.Reason.Trim();

            Result reopened = await SendAsync(
                new ReopenPurchaseInvoiceCommand(request.PurchaseInvoiceId, reason),
                cancellationToken);

            if (reopened.IsFailure)
            {
                return Result.Failure<PurchaseInvoiceResponse>(reopened.Error);
            }
        }

        // The kind is the document's own: a purchase edited into a return would be a debit
        // note numbered in the purchase series.
        CreatePurchaseInvoiceCommand changes = request.Changes with { Kind = invoice.Kind };

        Result<Context> loaded = await LoadAsync(changes, firmId, cancellationToken);

        if (loaded.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(loaded.Error);
        }

        // A purchase that charged tax keeps it when the firm no longer records any: putting
        // its narration right would otherwise change what the supplier's bill comes to.
        Context context = loaded.Value.Firm.TaxRegime == TaxRegime.None
            ? loaded.Value with { Charged = loaded.Value.Charged ?? PurchaseTaxContext.ChargedOn(invoice) }
            : loaded.Value;

        if (changes.SupplierInvoiceNumber?.Trim() is { Length: > 0 } reference
            && await _invoices.IsSupplierInvoiceNumberInUseAsync(
                firmId, context.Supplier.Id, reference, id, cancellationToken))
        {
            return Result.Failure<PurchaseInvoiceResponse>(Error.Conflict(
                "PurchaseInvoice.SupplierInvoiceAlreadyEntered",
                $"'{context.Supplier.Name}' invoice '{reference}' is already on file."));
        }

        Result numbered = await EnsureBatchesNumberedAsync(changes, context, firmId, cancellationToken);

        if (numbered.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(numbered.Error);
        }

        TaxMode mode = changes.Mode ?? invoice.Mode;

        Result revised = invoice.Revise(
            context.Year,
            changes.Date,
            context.Supplier,
            context.Warehouse,
            mode,
            changes.ReturnsInvoiceId is { } returns ? PurchaseInvoiceId.From(returns) : null);

        if (revised.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(revised.Error);
        }

        Result lined = AddLines(invoice, changes, context, mode);

        if (lined.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(lined.Error);
        }

        Result returnable = await PurchaseReturns.CheckAsync(
            _invoices, _products, invoice, cancellationToken);

        if (returnable.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(returnable.Error);
        }

        Result charged = AddCharges(invoice, changes, context);

        if (charged.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(charged.Error);
        }

        Result details = invoice.SetSupplierDocument(
            changes.SupplierInvoiceNumber, changes.SupplierInvoiceDate, changes.Narration);

        if (details.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(details.Error);
        }

        Result paid = ApplyPayment(invoice, changes, context);

        if (paid.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(paid.Error);
        }

        Result ordered = await ResyncOrderAsync(invoice, cancellationToken);

        if (ordered.IsFailure)
        {
            return Result.Failure<PurchaseInvoiceResponse>(ordered.Error);
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        if (wasPosted || request.Post)
        {
            Result posted = await SendAsync(
                new PostPurchaseInvoiceCommand(request.PurchaseInvoiceId), cancellationToken);

            if (posted.IsFailure)
            {
                return Result.Failure<PurchaseInvoiceResponse>(posted.Error);
            }
        }

        return Result.Success(Describe(invoice));
    }

    /// <summary>Describes a purchase as it now stands.</summary>
    /// <param name="invoice">The document.</param>
    /// <returns>Its figures.</returns>
    internal static PurchaseInvoiceResponse Describe(PurchaseInvoice invoice) =>
        new(
            invoice.Id.Value,
            invoice.Number,
            invoice.Status,
            invoice.Taxable.Amount,
            invoice.Tax.Amount,
            invoice.ChargeTotal.Amount,
            invoice.RoundingDifference.Amount,
            invoice.Total.Amount);

    /// <summary>The mode a firm's purchases open in, from its own regime.</summary>
    /// <remarks>
    /// Without tax where the firm has no regime - though a return of what it once bought
    /// with tax still claims that tax back.
    /// </remarks>
    private static TaxMode DefaultModeFor(Context context) =>
        context.Firm.TaxRegime == TaxRegime.None && context.Charged is null ? TaxMode.NonTax : TaxMode.Tax;

    /// <summary>Refuses a line with no batch number where the firm numbers its own.</summary>
    /// <remarks>
    /// Posting is where a number would be given, so posting is where the firm's rule decides
    /// anything. Asked here as well because this is when somebody still has the carton in
    /// front of them; finding out when the purchase is posted sends them back to look for it.
    /// </remarks>
    private async Task<Result> EnsureBatchesNumberedAsync(
        CreatePurchaseInvoiceCommand request,
        Context context,
        FirmId firmId,
        CancellationToken cancellationToken)
    {
        if (_policies is null || request.Kind == PurchaseDocumentKind.Return)
        {
            return Result.Success();
        }

        Product? unnumbered = request.Lines
            .Where(line => string.IsNullOrWhiteSpace(line.BatchNumber))
            .Select(line => context.Products[ProductId.From(line.ProductId)])
            .FirstOrDefault(product => product.TracksBatches);

        if (unnumbered is null
            || (await _policies.GetAsync(firmId, cancellationToken)).NumbersBatches)
        {
            return Result.Success();
        }

        return Result.Failure(Error.Validation(
            "PurchaseInvoice.BatchNumberRequired",
            $"Enter a batch number for '{unnumbered.Code}', or switch on Auto Batch in "
            + "Settings to have one given."));
    }

    /// <summary>Builds each line, converting its quantity and assessing its tax.</summary>
    private static Result AddLines(
        PurchaseInvoice invoice,
        CreatePurchaseInvoiceCommand request,
        Context context,
        TaxMode mode)
    {
        foreach (PurchaseInvoiceLineInput input in request.Lines)
        {
            Product product = context.Products[ProductId.From(input.ProductId)];
            UnitOfMeasure stockUnit = context.Units[product.StockUnitId];

            UnitOfMeasure entryUnit = input.UnitId is { } unitId
                ? context.Units[UnitOfMeasureId.From(unitId)]
                : stockUnit;

            Result<decimal> stockQuantity = UnitOfMeasure.Convert(
                input.Quantity, entryUnit, stockUnit);

            if (stockQuantity.IsFailure)
            {
                return Result.Failure(stockQuantity.Error);
            }

            Result<TaxRate> rate = TaxRate.Create(input.TaxPercentage);

            if (rate.IsFailure)
            {
                return Result.Failure(rate.Error);
            }

            Money taxable = Money.Of(
                (input.Quantity * input.Rate) - input.Discount, invoice.Currency);

            TaxAssessment assessment = TaxCalculator.Calculate(
                taxable, rate.Value, ContextFor(context, mode));

            Result<PurchaseInvoiceLine> added = invoice.AddLine(
                product,
                entryUnit,
                input.Quantity,
                stockQuantity.Value,
                input.Rate,
                assessment,
                input.BatchNumber,
                input.ExpiresOn,
                input.SerialNumbers,
                input.Discount,
                input.SellingRate);

            if (added.IsFailure)
            {
                return Result.Failure(added.Error);
            }
        }

        return Result.Success();
    }

    /// <summary>The tax conditions this document is entered under.</summary>
    /// <remarks>
    /// The place-of-supply comparison selects IGST over CGST plus SGST, and it is inert
    /// outside the GST regime. It reads the supplier's state rather than the customer's,
    /// which is the only thing that changes from the sales side: a purchase from another
    /// state is an inter-state supply in the direction the firm is receiving it. Shared
    /// with the order, because it is one question and two copies would eventually disagree.
    /// </remarks>
    private static TaxContext ContextFor(Context context, TaxMode mode) =>
        mode != TaxMode.NonTax && context.Charged is { } charged
            ? charged
            : PurchaseTaxContext.For(context.Firm, context.Supplier, mode);

    /// <summary>Adds the charges the caller entered.</summary>
    private static Result AddCharges(
        PurchaseInvoice invoice,
        CreatePurchaseInvoiceCommand request,
        Context context)
    {
        foreach (PurchaseInvoiceChargeInput input in request.Charges ?? [])
        {
            if (!context.Charges.TryGetValue(
                LedgerId.From(input.LedgerId), out AdditionalLedger? mapping))
            {
                return Result.Failure(Error.NotFound(
                    "PurchaseInvoice.ChargeNotMapped",
                    "That charge is not one this firm carries on a purchase document."));
            }

            Result<PurchaseInvoiceCharge> added = invoice.AddCharge(mapping, input.Amount);

            if (added.IsFailure)
            {
                return Result.Failure(added.Error);
            }
        }

        return Result.Success();
    }

    /// <summary>Loads and checks everything the lines name, before any of it is used.</summary>
    private async Task<Result<Context>> LoadAsync(
        CreatePurchaseInvoiceCommand request,
        FirmId firmId,
        CancellationToken cancellationToken)
    {
        Firm? firm = await _firms.FindAsync(firmId, cancellationToken);

        if (firm is null)
        {
            return Result.Failure<Context>(Error.NotFound(
                "Firm.NotFound", "The selected firm no longer exists."));
        }

        FinancialYear? year = await _financialYears.FindContainingAsync(
            firmId, request.Date, cancellationToken);

        if (year is null)
        {
            return Result.Failure<Context>(Error.BusinessRule(
                "FinancialYear.NotFoundForDate",
                $"No financial year covers {request.Date:yyyy-MM-dd}. Create one before "
                + "recording a purchase on that date."));
        }

        Ledger? supplier = await _ledgers.FindAsync(
            LedgerId.From(request.SupplierLedgerId), cancellationToken);

        if (supplier is null || supplier.FirmId != firmId)
        {
            return Result.Failure<Context>(Error.NotFound(
                "PurchaseInvoice.SupplierNotFound",
                "That supplier account is not in the selected firm."));
        }

        Warehouse? warehouse = await _masters.FindWarehouseAsync(
            WarehouseId.From(request.WarehouseId), cancellationToken);

        if (warehouse is null || warehouse.FirmId != firmId)
        {
            return Result.Failure<Context>(Error.NotFound(
                "PurchaseInvoice.WarehouseNotFound",
                "That warehouse is not in the selected firm."));
        }

        // A return is against a purchase. The returns are kept apart from the purchases,
        // and the link points only at the purchases, so naming another return is refused
        // here, plainly. An invoice that cannot be found is left to posting, as it was.
        PurchaseInvoice? original = request.ReturnsInvoiceId is { } returned
            ? await _invoices.FindAsync(PurchaseInvoiceId.From(returned), cancellationToken)
            : null;

        if (original is { IsReturn: true })
        {
            return Result.Failure<Context>(Error.Validation(
                "PurchaseInvoice.ReturnsAReturn",
                "A return is against a purchase, not another return."));
        }

        List<ProductId> productIds =
            [.. request.Lines.Select(line => ProductId.From(line.ProductId)).Distinct()];

        IReadOnlyDictionary<ProductId, Product> products =
            await _products.GetManyAsync(productIds, cancellationToken);

        foreach (ProductId id in productIds)
        {
            if (!products.TryGetValue(id, out Product? product) || product.FirmId != firmId)
            {
                return Result.Failure<Context>(Error.NotFound(
                    "PurchaseInvoice.ProductNotFound",
                    $"Product {id} is not in the selected firm."));
            }

            if (!product.IsActive)
            {
                return Result.Failure<Context>(Error.BusinessRule(
                    "PurchaseInvoice.ProductWithdrawn",
                    $"'{product.Code}' has been withdrawn from use."));
            }
        }

        IReadOnlyDictionary<UnitOfMeasureId, UnitOfMeasure> units =
            await _masters.GetUnitsAsync(
                [
                    .. request.Lines
                        .Where(line => line.UnitId is not null)
                        .Select(line => UnitOfMeasureId.From(line.UnitId!.Value))
                        .Concat(products.Values.Select(product => product.StockUnitId))
                        .Distinct(),
                ],
                cancellationToken);

        foreach (PurchaseInvoiceLineInput line in request.Lines)
        {
            if (line.UnitId is { } unitId
                && (!units.TryGetValue(UnitOfMeasureId.From(unitId), out UnitOfMeasure? unit)
                    || unit.FirmId != firmId))
            {
                return Result.Failure<Context>(Error.NotFound(
                    "PurchaseInvoice.UnitNotFound",
                    $"Unit {unitId} is not in the selected firm."));
            }
        }

        IReadOnlyList<AdditionalLedger> mapped = await _charges.ListForDocumentAsync(
            firmId, ChargeableDocument.Purchase, cancellationToken);

        // Read here and judged by the purchase, which knows whether it is a return and
        // whether anything was paid at all.
        bool paying = request.AmountPaid > 0m || request.PaidInFull;

        Ledger? paidFrom = paying && request.PaidFromLedgerId is { } fromId
            ? await _ledgers.FindAsync(LedgerId.From(fromId), cancellationToken)
            : null;

        if (paying && request.PaidFromLedgerId is not null
            && (paidFrom is null || paidFrom.FirmId != firmId))
        {
            return Result.Failure<Context>(Error.NotFound(
                "PurchaseInvoice.PaidFromNotFound",
                "That cash or bank account does not exist in the selected firm."));
        }

        return Result.Success(new Context(
            firm,
            year,
            supplier,
            warehouse,
            products,
            units,
            mapped.ToDictionary(charge => charge.LedgerId),
            paidFrom,
            original?.FirmId == firmId ? PurchaseTaxContext.ChargedOn(original) : null));
    }

    /// <summary>Records how the purchase was paid for, once its total is known.</summary>
    /// <remarks>
    /// After the lines and charges, so "paid in full" takes the total posting will see.
    /// </remarks>
    private static Result ApplyPayment(
        PurchaseInvoice invoice,
        CreatePurchaseInvoiceCommand request,
        Context context)
    {
        Result terms = invoice.SetPaymentTerms(request.PaymentMode, request.OnlinePaymentType);

        if (terms.IsFailure)
        {
            return terms;
        }

        decimal paid = request.PaidInFull && !invoice.IsReturn
            ? Math.Max(invoice.Total.Amount, 0m)
            : request.AmountPaid;

        return invoice.SetPayment(paid, context.PaidFrom, request.PaymentReference);
    }

    /// <summary>Puts the order's figures right after a purchase raised from it changes.</summary>
    /// <remarks>
    /// The sales side's rule, mirrored: what the purchase took off the order before the
    /// edit is given back and what it carries now is taken, by product, as far as the order
    /// goes. An order somebody has closed is left as it is.
    /// </remarks>
    private async Task<Result> ResyncOrderAsync(
        PurchaseInvoice invoice,
        CancellationToken cancellationToken)
    {
        if (invoice.PurchaseOrderId is not { } orderId)
        {
            return Result.Success();
        }

        PurchaseOrder? order = await _orders.FindAsync(orderId, cancellationToken);

        if (order is null
            || order.Status is not (PurchaseOrderStatus.Confirmed or PurchaseOrderStatus.Completed))
        {
            return Result.Success();
        }

        Dictionary<PurchaseOrderLineId, decimal> released = PurchaseOrderBilling.GivenBack(
            order,
            await _invoices.BilledFromOrderAsync(orderId, invoice.Id, cancellationToken));

        if (released.Count > 0)
        {
            Result given = order.ReleaseInvoiced(released);

            if (given.IsFailure)
            {
                return given;
            }
        }

        Dictionary<PurchaseOrderLineId, decimal> taken = PurchaseOrderBilling.TakenBy(
            order, [.. invoice.Lines.Select(line => (line.ProductId, line.Quantity))]);

        return taken.Count == 0 ? Result.Success() : order.RecordInvoiced(taken);
    }

    /// <summary>Finds what the purchase was loaded from, refusing what it cannot bill.</summary>
    /// <remarks>
    /// A note received against an order still open to the supplier bills that order too, though
    /// the caller names only the note: the goods it took in are the goods ordered.
    /// </remarks>
    private async Task<Result<Source>> FindSourceAsync(
        CreatePurchaseInvoiceCommand request,
        FirmId firmId,
        LedgerId supplier,
        CancellationToken cancellationToken)
    {
        PurchaseOrder? order = null;
        StockDocument? note = null;

        if (request.PurchaseOrderId is { } orderId)
        {
            Result<PurchaseOrder> found = await PurchaseOrderLookup.ResolveAsync(
                _orders, _tenantContext, orderId, cancellationToken);

            if (found.IsFailure)
            {
                return Result.Failure<Source>(found.Error);
            }

            Result open = PurchaseOrderBilling.Check(found.Value, supplier);

            if (open.IsFailure)
            {
                return Result.Failure<Source>(open.Error);
            }

            order = found.Value;
        }

        if (request.ReceiptNoteId is { } noteId)
        {
            note = await _documents.FindAsync(StockDocumentId.From(noteId), cancellationToken);

            string? billedBy = await _invoices.FindBillingReceiptNoteAsync(
                StockDocumentId.From(noteId), null, cancellationToken);

            Result billable = NoteBilling.CheckBillable(
                note is null || note.FirmId != firmId ? null : note,
                StockDocumentType.ReceiptNote,
                supplier,
                billedBy);

            if (billable.IsFailure)
            {
                return Result.Failure<Source>(billable.Error);
            }

            order ??= await PurchaseOrderBilling.FindForNoteAsync(_orders, note!, cancellationToken);
        }

        if (order is null)
        {
            return Result.Success(new Source(null, [], note));
        }

        Dictionary<PurchaseOrderLineId, decimal> taken = PurchaseOrderBilling.TakenBy(
            order,
            [.. request.Lines.Select(line => (ProductId.From(line.ProductId), line.Quantity))]);

        // Every line ordered was taken off the purchase before it was saved: it is not the
        // order's any more.
        return Result.Success(new Source(taken.Count == 0 ? null : order, taken, note));
    }

    /// <summary>Sends a command that joins this transaction, and hands back its failure.</summary>
    /// <remarks>
    /// A nested command that fails throws to unwind the transaction it joined; caught here,
    /// its failure becomes this command's, and this command's own rollback undoes the lot.
    /// </remarks>
    private async Task<Result> SendAsync<TCommand>(
        TCommand command,
        CancellationToken cancellationToken)
        where TCommand : notnull
    {
        try
        {
            object? response = await _sender.Send((object)command, cancellationToken);

            return response as Result ?? Result.Success();
        }
        catch (TransactionRollbackException rollback) when (rollback.Response is Result failed)
        {
            return failed;
        }
    }

    /// <summary>Takes the next number, creating the series if there is none.</summary>
    /// <remarks>
    /// A separate series per kind, as the sales side has: a debit note is not a gap in the
    /// purchase sequence, and an auditor asking why PU/2026/0004 does not exist deserves a
    /// better answer than "it was a return".
    /// </remarks>
    private async Task<Result<string>> ReserveAsync(
        PurchaseDocumentKind kind,
        FirmId firmId,
        BranchId branchId,
        FinancialYear year,
        CancellationToken cancellationToken)
    {
        bool isReturn = kind == PurchaseDocumentKind.Return;

        string documentType = isReturn
            ? DocumentTypes.PurchaseReturn
            : DocumentTypes.PurchaseInvoice;

        NumberingSeries? series = await _numbering.FindForUpdateAsync(
            documentType, firmId, branchId, year.Id, cancellationToken);

        if (series is null)
        {
            Result<NumberingSeries> created = NumberingSeries.CreateDefault(
                _tenantContext.TenantId, firmId, documentType, year.Id);

            if (created.IsFailure)
            {
                return Result.Failure<string>(created.Error);
            }

            series = created.Value;
            NumberingDefaults.Apply(series, year.Code);

            _numbering.Add(series);
        }

        return series.Reserve();
    }

    /// <summary>The order a purchase takes goods off, and the note it bills.</summary>
    /// <param name="Order">The order, where it was loaded from one.</param>
    /// <param name="Taken">What it takes off each of the order's lines.</param>
    /// <param name="Note">The receipt note, where it bills one.</param>
    private sealed record Source(
        PurchaseOrder? Order,
        Dictionary<PurchaseOrderLineId, decimal> Taken,
        StockDocument? Note)
    {
        /// <summary>Has the purchase bill the note, and the order count what it took.</summary>
        /// <param name="invoice">The purchase, with its lines on.</param>
        /// <returns>Success, or the reason either was refused.</returns>
        public Result BillTo(PurchaseInvoice invoice)
        {
            Result noted = Note is null ? Result.Success() : invoice.BillReceiptNote(Note.Id);

            return noted.IsFailure || Order is null ? noted : Order.RecordInvoiced(Taken);
        }
    }

    /// <summary>Everything the lines name, loaded and checked in one pass.</summary>
    private sealed record Context(
        Firm Firm,
        FinancialYear Year,
        Ledger Supplier,
        Warehouse Warehouse,
        IReadOnlyDictionary<ProductId, Product> Products,
        IReadOnlyDictionary<UnitOfMeasureId, UnitOfMeasure> Units,
        IReadOnlyDictionary<LedgerId, AdditionalLedger> Charges,
        Ledger? PaidFrom,
        TaxContext? Charged);
}
