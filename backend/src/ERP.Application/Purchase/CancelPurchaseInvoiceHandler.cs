using ERP.Application.Abstractions.Messaging;
using ERP.Application.Abstractions.Persistence;
using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Accounting.Vouchers;
using ERP.Application.Inventory.Stock;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using ERP.Domain.Purchase;
using ERP.Domain.Tenancy;
using ERP.SharedKernel.Abstractions;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using ERP.SharedKernel.ValueObjects;
using FluentValidation;

namespace ERP.Application.Purchase;

/// <summary>Cancels a posted purchase, putting back everything posting it moved.</summary>
/// <param name="PurchaseInvoiceId">The document.</param>
/// <param name="Reason">Why. Required, and kept on the document.</param>
/// <remarks>
/// For a purchase that should never have been entered - the supplier's invoice keyed
/// twice, or against the wrong supplier. Goods the firm has accepted and is sending back
/// go on a purchase return instead, which is a document of its own: the difference is
/// whether anything really happened, and a stock ledger that cannot tell the two apart is
/// one nobody can reconcile against a shelf.
/// </remarks>
public sealed record CancelPurchaseInvoiceCommand(Guid PurchaseInvoiceId, string Reason)
    : ICommand, ITransactional;

/// <summary>Takes a posted purchase back to a draft, so it can be corrected and posted again.</summary>
/// <param name="PurchaseInvoiceId">The purchase.</param>
/// <param name="Reason">Why, written onto the receipt and the journal that are cancelled.</param>
/// <remarks>
/// The first half of editing a posted purchase, and never sent on its own by the API: a
/// purchase left reopened would be goods the books no longer show. <see
/// cref="UpdatePurchaseInvoiceCommand"/> sends it, revises the draft and posts it again
/// inside the one transaction.
/// </remarks>
public sealed record ReopenPurchaseInvoiceCommand(Guid PurchaseInvoiceId, string Reason)
    : ICommand, ITransactional;

/// <summary>Validates <see cref="CancelPurchaseInvoiceCommand"/>.</summary>
public sealed class CancelPurchaseInvoiceCommandValidator
    : AbstractValidator<CancelPurchaseInvoiceCommand>
{
    /// <summary>Initialises a new instance of the <see cref="CancelPurchaseInvoiceCommandValidator"/> class.</summary>
    public CancelPurchaseInvoiceCommandValidator()
    {
        RuleFor(c => c.PurchaseInvoiceId).NotEqual(Guid.Empty);

        RuleFor(c => c.Reason)
            .NotEmpty().WithMessage("A reason is required when cancelling a purchase.")
            .MaximumLength(500);
    }
}

/// <summary>Handles <see cref="CancelPurchaseInvoiceCommand"/>.</summary>
/// <remarks>
/// <para>
/// The mirror of posting, and the same rule: one transaction, or nothing. A purchase whose
/// goods came off the shelf but whose bill stayed outstanding would be a debt for stock the
/// firm no longer holds.
/// </para>
/// <para>
/// It can fail where a sale's cancellation cannot, and the reason is worth knowing: taking
/// a receipt back removes goods from a shelf, and if they have since been sold or issued
/// there is nothing left to remove. The stock document's own reversal refuses that, which
/// is the right answer - what the firm has is a purchase whose goods are gone, and that is
/// a return or a write-off rather than a cancellation.
/// </para>
/// <para>
/// Both journals are cancelled rather than reversed by contras, as on the sales side: a
/// voucher's own cancellation keeps its number and its lines and takes it out of the
/// balances, and a contra would say the same thing twice.
/// </para>
/// </remarks>
public sealed class CancelPurchaseInvoiceCommandHandler
    : ICommandHandler<CancelPurchaseInvoiceCommand>, ICommandHandler<ReopenPurchaseInvoiceCommand>
{
    private readonly IPurchaseInvoiceRepository _invoices;
    private readonly IPurchaseOrderRepository _orders;
    private readonly IStockDocumentRepository _documents;
    private readonly IStockLedgerRepository _stockLedger;
    private readonly IProductRepository _products;
    private readonly IBatchRepository _batches;
    private readonly ISerialNumberRepository _serials;
    private readonly IBillRepository _bills;
    private readonly IVoucherRepository _vouchers;
    private readonly VoucherUndo _voucherUndo;
    private readonly IFirmRepository _firms;
    private readonly ITenantContext _tenantContext;
    private readonly IClock _clock;
    private readonly IUnitOfWork _unitOfWork;
    private readonly StockPoster _poster;
    private readonly StockJournalPoster _stockJournal;

    /// <summary>Initialises a new instance of the <see cref="CancelPurchaseInvoiceCommandHandler"/> class.</summary>
    /// <param name="invoices">The purchase invoice repository.</param>
    /// <param name="orders">The purchase order repository.</param>
    /// <param name="documents">The stock document repository.</param>
    /// <param name="stockLedger">The stock ledger repository.</param>
    /// <param name="products">The product repository.</param>
    /// <param name="batches">The batch repository.</param>
    /// <param name="serials">The serial-number repository.</param>
    /// <param name="balances">The stock balance repository.</param>
    /// <param name="batchBalances">The batch position repository.</param>
    /// <param name="accounts">The inventory account map repository.</param>
    /// <param name="numbering">The numbering-series repository.</param>
    /// <param name="financialYears">The financial-year repository.</param>
    /// <param name="bills">The bill repository.</param>
    /// <param name="vouchers">The voucher repository.</param>
    /// <param name="cheques">The cheque repository.</param>
    /// <param name="firms">The firm repository.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    /// <param name="clock">The clock.</param>
    /// <param name="unitOfWork">The unit of work.</param>
    public CancelPurchaseInvoiceCommandHandler(
        IPurchaseInvoiceRepository invoices,
        IPurchaseOrderRepository orders,
        IStockDocumentRepository documents,
        IStockLedgerRepository stockLedger,
        IProductRepository products,
        IBatchRepository batches,
        ISerialNumberRepository serials,
        IStockBalanceRepository balances,
        IBatchBalanceRepository batchBalances,
        IInventoryAccountMapRepository accounts,
        INumberingSeriesRepository numbering,
        IFinancialYearRepository financialYears,
        IBillRepository bills,
        IVoucherRepository vouchers,
        IChequeRepository cheques,
        IFirmRepository firms,
        ITenantContext tenantContext,
        IClock clock,
        IUnitOfWork unitOfWork)
    {
        _invoices = invoices;
        _orders = orders;
        _documents = documents;
        _stockLedger = stockLedger;
        _products = products;
        _batches = batches;
        _serials = serials;
        _bills = bills;
        _vouchers = vouchers;
        _voucherUndo = new VoucherUndo(bills, cheques, clock);
        _firms = firms;
        _tenantContext = tenantContext;
        _clock = clock;
        _unitOfWork = unitOfWork;
        _poster = new StockPoster(balances, batchBalances, serials, stockLedger);
        _stockJournal = new StockJournalPoster(accounts, vouchers, numbering, financialYears);
    }

    /// <inheritdoc />
    public Task<Result> Handle(
        CancelPurchaseInvoiceCommand request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        return UndoAsync(request.PurchaseInvoiceId, request.Reason, reopen: false, cancellationToken);
    }

    /// <inheritdoc />
    public Task<Result> Handle(
        ReopenPurchaseInvoiceCommand request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        return UndoAsync(request.PurchaseInvoiceId, request.Reason, reopen: true, cancellationToken);
    }

    /// <summary>Puts back what posting moved, then cancels the purchase or reopens it.</summary>
    /// <remarks>
    /// One path for both, because what has to be put back is the same either way. They part
    /// at the end: a cancelled purchase gives its order the goods back and keeps its links
    /// to what it raised, while a reopened one is still the delivery against that order and
    /// drops the links, last, once they have been followed.
    /// </remarks>
    private async Task<Result> UndoAsync(
        Guid purchaseInvoiceId,
        string reason,
        bool reopen,
        CancellationToken cancellationToken)
    {
        if (_tenantContext.FirmId is not { } firmId)
        {
            return Result.Failure(Error.Forbidden(
                "PurchaseInvoice.NoFirmSelected",
                "A firm must be selected to cancel a purchase."));
        }

        PurchaseInvoice? invoice = await _invoices.FindAsync(
            PurchaseInvoiceId.From(purchaseInvoiceId), cancellationToken);

        if (invoice is null || invoice.FirmId != firmId)
        {
            return Result.Failure(Error.NotFound(
                "PurchaseInvoice.NotFound",
                "That purchase does not exist in the selected firm."));
        }

        Firm? firm = await _firms.FindAsync(firmId, cancellationToken);

        if (firm is null)
        {
            return Result.Failure(Error.NotFound(
                "Firm.NotFound", "The selected firm no longer exists."));
        }

        // Every refusal has its say before anything is touched. The transaction would roll
        // back a half-done cancellation anyway, but an aggregate left cancelled in memory
        // after a refusal is a trap for whatever reads it next - and the check that
        // matters most here, whether the firm has already paid, is a read.
        //
        // Goods a return sent back have left the shelf already, and undoing the purchase
        // would take them off it again. The bill does not show it where they were paid for in
        // cash.
        if (!invoice.IsReturn
            && await _invoices.ReturnsOfAsync(invoice.Id, cancellationToken) is [{ } goodsBack, ..])
        {
            return Result.Failure(Error.BusinessRule(
                "PurchaseInvoice.HasReturns",
                $"Goods from '{invoice.Number}' went back on '{goodsBack.Number}'. Cancel that "
                + (reopen ? "return first, then edit the purchase." : "return first.")));
        }

        Result<Bill?> bill = await FindBillAsync(invoice, cancellationToken);

        if (bill.IsFailure)
        {
            return Result.Failure(bill.Error);
        }

        // The payment the purchase raised for what was paid with it goes with the purchase:
        // it is the same event, and refusing to cancel a cash purchase because its own cash
        // had been paid would make every cash purchase impossible to correct. Money paid any
        // other way - a payment entered later, a return debited against it - still blocks.
        Voucher? ownPayment = invoice.PaymentVoucherId is { } paymentId
            ? await _vouchers.FindAsync(paymentId, cancellationToken)
            : null;

        decimal ownSettlement = bill.Value is { } paidBill && ownPayment is not null
            ? paidBill.Allocations
                .Where(allocation => allocation.VoucherId == ownPayment.Id)
                .Sum(allocation => allocation.Amount.Amount)
            : 0m;

        if (bill.Value is { } outstanding
            && outstanding.SettledAmount.Amount - ownSettlement != 0m)
        {
            return Result.Failure(Error.BusinessRule(
                "Bill.PartlySettled",
                $"Bill '{outstanding.BillNumber}' has {outstanding.SettledAmount} allocated "
                + "against it and cannot be withdrawn. "
                + (reopen
                    ? "Cancel the payment or return set against it first, then edit the purchase."
                    : "Raise a purchase return instead, which leaves the payment where it was made.")));
        }

        // Somebody may have corrected the payment by hand since: to take in another bill, or
        // to say it was paid by cheque.
        if (ownPayment is { Status: not VoucherStatus.Cancelled })
        {
            Result ownMoney = VoucherUndo.CheckOnlyFor(
                ownPayment, ownSettlement, invoice.Number, reopen ? "edit" : "cancel");

            Result undoable = ownMoney.IsFailure
                ? ownMoney
                : await _voucherUndo.CheckAsync(ownPayment, cancellationToken);

            if (undoable.IsFailure)
            {
                return undoable;
            }
        }

        if (reopen && invoice.Status != PurchaseInvoiceStatus.Posted)
        {
            return Result.Failure(Error.BusinessRule(
                "PurchaseInvoice.NotPosted",
                $"Only a posted purchase can be reopened, and '{invoice.Number}' is {invoice.Status}."));
        }

        Result cancelled = reopen ? Result.Success() : invoice.Cancel(reason);

        if (cancelled.IsFailure)
        {
            return cancelled;
        }

        if (ownPayment is { Status: not VoucherStatus.Cancelled })
        {
            string why = $"Purchase {invoice.Number} {(reopen ? "edited" : "cancelled")}: {reason}";

            Result takenBack = await _voucherUndo.TakeBackAsync(ownPayment, why, cancellationToken);
            Result unpaid = takenBack.IsFailure ? takenBack : ownPayment.Cancel(why);

            if (unpaid.IsFailure)
            {
                return unpaid;
            }
        }

        Result withdrawn = bill.Value?.Cancel() ?? Result.Success();

        if (withdrawn.IsFailure)
        {
            return withdrawn;
        }

        Result released = await ReleaseDebitAsync(invoice, cancellationToken);

        if (released.IsFailure)
        {
            return released;
        }

        string note = reopen ? $"edited: {reason}" : $"cancelled: {reason}";

        Result taken = await TakeGoodsBackAsync(invoice, firm, note, cancellationToken);

        if (taken.IsFailure)
        {
            return taken;
        }

        Result reversed = await CancelJournalAsync(invoice, note, cancellationToken);

        if (reversed.IsFailure)
        {
            return reversed;
        }

        Result reopened = reopen
            ? invoice.Reopen()
            : await ReleaseOrderAsync(invoice, cancellationToken);

        if (reopened.IsFailure)
        {
            return reopened;
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return Result.Success();
    }

    /// <summary>Puts back onto the order what this purchase had taken off it.</summary>
    /// <remarks>
    /// The reason the purchase remembers the order it came from. Without it the order would
    /// go on believing goods had arrived against a purchase that no longer exists, and the
    /// outstanding figure a buyer chases from would be short.
    /// <para>
    /// Matched by product rather than by line, because a purchase line does not carry the
    /// order line it came from: the quantities on a converted purchase are the order's own,
    /// and where an order lists a product twice the quantity is put back against the lines
    /// in turn. The same shape as the sales side's, which is what makes the two behave
    /// alike.
    /// </para>
    /// <para>
    /// An order somebody has since closed deliberately stays closed. Reopening it would put
    /// an order back in front of a buyer who was told to stop chasing it, and the refusal is
    /// swallowed here on purpose: the cancellation is about the purchase, and an order
    /// nobody will fill again is not a reason to refuse it.
    /// </para>
    /// </remarks>
    private async Task<Result> ReleaseOrderAsync(
        PurchaseInvoice invoice,
        CancellationToken cancellationToken)
    {
        if (invoice.PurchaseOrderId is not { } orderId)
        {
            return Result.Success();
        }

        PurchaseOrder? order = await _orders.FindAsync(orderId, cancellationToken);

        if (order is null)
        {
            return Result.Success();
        }

        order.ReleaseInvoiced(PurchaseOrderBilling.GivenBack(
            order,
            await _invoices.BilledFromOrderAsync(orderId, invoice.Id, cancellationToken)));

        return Result.Success();
    }

    /// <summary>Finds the debt the purchase raised, if it raised one.</summary>
    private async Task<Result<Bill?>> FindBillAsync(
        PurchaseInvoice invoice,
        CancellationToken cancellationToken)
    {
        if (invoice.BillId is not { } billId)
        {
            return Result.Success<Bill?>(null);
        }

        IReadOnlyDictionary<BillId, Bill> found = await _bills.GetManyAsync(
            [billId], cancellationToken);

        return found.TryGetValue(billId, out Bill? bill)
            ? Result.Success<Bill?>(bill)
            : Result.Failure<Bill?>(Error.NotFound(
                "PurchaseInvoice.BillMissing",
                $"The bill purchase '{invoice.Number}' raised no longer exists."));
    }

    /// <summary>Puts back what a cancelled return had set against the purchase's bill.</summary>
    /// <remarks>
    /// A return raises no bill of its own - it allocates a debit against the bill of the
    /// purchase it names. Cancelling the journal takes the supplier's ledger back, but the
    /// allocation is a fact about a bill and nothing else removes it: left behind, the
    /// purchase would read as settled by a debit note that no longer exists, and the
    /// creditors report would understate what the firm owes.
    /// </remarks>
    private async Task<Result> ReleaseDebitAsync(
        PurchaseInvoice invoice,
        CancellationToken cancellationToken)
    {
        if (!invoice.IsReturn
            || invoice.JournalVoucherId is not { } journalId
            || invoice.ReturnsInvoiceId is not { } originalId)
        {
            return Result.Success();
        }

        PurchaseInvoice? original = await _invoices.FindAsync(originalId, cancellationToken);

        if (original?.BillId is not { } billId)
        {
            return Result.Success();
        }

        IReadOnlyDictionary<BillId, Bill> found = await _bills.GetManyAsync(
            [billId], cancellationToken);

        if (found.TryGetValue(billId, out Bill? bill))
        {
            bill.ReleaseAllocationsFrom(journalId);
        }

        return Result.Success();
    }

    /// <summary>Takes the goods back off the shelf, at what they arrived at.</summary>
    /// <remarks>
    /// Through the stock document's own cancellation, so the reversal is valued at the
    /// cost each movement was made at rather than at today's average - which is what keeps
    /// a cancellation from quietly restating the value of everything else on the shelf.
    /// The receipt's journal goes with it.
    /// </remarks>
    private async Task<Result> TakeGoodsBackAsync(
        PurchaseInvoice invoice,
        Firm firm,
        string reason,
        CancellationToken cancellationToken)
    {
        // Goods that came in on a receipt note stay on the shelf: cancelling the purchase
        // un-bills them, and the note waits for another invoice.
        if (invoice.StockDocumentId is not { } documentId || documentId == invoice.ReceiptNoteId)
        {
            return Result.Success();
        }

        StockDocument? document = await _documents.FindAsync(documentId, cancellationToken);

        if (document is null)
        {
            return Result.Failure(Error.NotFound(
                "PurchaseInvoice.ReceiptMissing",
                $"The receipt purchase '{invoice.Number}' raised no longer exists."));
        }

        Result cancelled = document.Cancel($"Purchase {invoice.Number} {reason}");

        if (cancelled.IsFailure)
        {
            return cancelled;
        }

        IReadOnlyList<StockLedgerEntry> movements =
            await _stockLedger.ForDocumentAsync(document.Id, cancellationToken);

        IReadOnlyDictionary<ProductId, Product> products = await _products.GetManyAsync(
            [.. document.Lines.Select(line => line.ProductId).Distinct()], cancellationToken);

        IReadOnlyDictionary<BatchId, Batch> batches = await BatchResolver.ForDocumentAsync(
            document, _batches, cancellationToken);

        IReadOnlyDictionary<SerialNumberId, SerialNumber> serials =
            await _serials.ForDocumentAsync(document.Id, cancellationToken);

        Result reversed = await _poster.ReverseAsync(
            document, movements, products, batches, serials, firm.BaseCurrency,
            _clock.UtcNow, cancellationToken);

        return reversed.IsFailure
            ? reversed
            : await _stockJournal.WithdrawAsync(document, reason, cancellationToken);
    }

    /// <summary>Takes the purchase back out of the nominal ledger.</summary>
    private async Task<Result> CancelJournalAsync(
        PurchaseInvoice invoice,
        string reason,
        CancellationToken cancellationToken)
    {
        if (invoice.JournalVoucherId is not { } journalId)
        {
            return Result.Success();
        }

        Voucher? journal = await _vouchers.FindAsync(journalId, cancellationToken);

        if (journal is null)
        {
            return Result.Failure(Error.NotFound(
                "PurchaseInvoice.JournalMissing",
                $"The journal purchase '{invoice.Number}' raised no longer exists."));
        }

        return journal.Status == VoucherStatus.Cancelled
            ? Result.Success()
            : journal.Cancel($"Purchase {invoice.Number} {reason}");
    }
}
