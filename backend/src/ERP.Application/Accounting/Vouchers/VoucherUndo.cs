using ERP.Application.Abstractions.Persistence;
using ERP.Domain.Accounting;
using ERP.SharedKernel.Abstractions;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.ValueObjects;

namespace ERP.Application.Accounting.Vouchers;

/// <summary>
/// Takes back what a voucher did beyond its own lines: the bills it settled, the bills it
/// raised and the cheques it recorded.
/// </summary>
/// <remarks>
/// The same work whoever undoes the voucher: somebody cancelling or correcting it by hand, or
/// the sale or purchase it was paid with being cancelled. A receipt taken with a sale can be
/// corrected by hand afterwards, so by the time the sale is cancelled it may have settled
/// another bill or recorded a cheque. Left alone, those would go on pointing at a voucher that
/// is no longer in the books.
/// </remarks>
internal sealed class VoucherUndo
{
    private readonly IBillRepository _bills;
    private readonly IChequeRepository _cheques;
    private readonly IClock _clock;

    /// <summary>Initialises a new instance of the <see cref="VoucherUndo"/> class.</summary>
    /// <param name="bills">The bill repository.</param>
    /// <param name="cheques">The cheque repository.</param>
    /// <param name="clock">The clock.</param>
    public VoucherUndo(IBillRepository bills, IChequeRepository cheques, IClock clock)
    {
        _bills = bills;
        _cheques = cheques;
        _clock = clock;
    }

    /// <summary>Checks a sale's or purchase's own payment is still for that document alone.</summary>
    /// <param name="voucher">The receipt or payment the document raised.</param>
    /// <param name="own">How much of it is for the document.</param>
    /// <param name="document">The document's number.</param>
    /// <param name="undoing">What is being done to the document: "cancel" or "edit".</param>
    /// <returns>Success, or why the voucher has to be dealt with first.</returns>
    /// <remarks>
    /// Corrected by hand to take in another bill, the voucher holds money that has nothing to
    /// do with the document, and cancelling it with the document would lose that money.
    /// </remarks>
    public static Result CheckOnlyFor(Voucher voucher, decimal own, string document, string undoing)
    {
        Money other = voucher.TotalDebit - Money.Of(own, voucher.Currency);

        return voucher.Status != VoucherStatus.Posted || other.Amount <= 0m
            ? Result.Success()
            : Result.Failure(Error.BusinessRule(
                "Voucher.HoldsOtherMoney",
                $"'{voucher.Number}' was made with '{document}' and has been changed since: "
                + $"{other} of it is for something else. Cancel or correct '{voucher.Number}' "
                + $"first, then {undoing} '{document}'."));
    }

    /// <summary>Says whether a voucher can be undone, before anything is touched.</summary>
    /// <param name="voucher">The voucher.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Success, or what has moved on since the voucher was entered.</returns>
    public async Task<Result> CheckAsync(Voucher voucher, CancellationToken cancellationToken)
    {
        IReadOnlyList<Bill> raised = await _bills.FindRaisedByAsync(voucher.Id, cancellationToken);

        foreach (Bill bill in raised.Where(bill => bill.Status != BillStatus.Cancelled))
        {
            if (!bill.SettledAmount.IsZero)
            {
                return Result.Failure(Error.BusinessRule(
                    "Bill.PartlySettled",
                    $"Bill '{bill.BillNumber}', raised by '{voucher.Number}', has "
                    + $"{bill.SettledAmount} settled against it. Cancel the vouchers that "
                    + "settled it first."));
            }
        }

        IReadOnlyList<Cheque> cheques =
            await _cheques.FindRecordedByAsync(voucher.Id, cancellationToken);

        Cheque? presented = cheques.FirstOrDefault(
            cheque => cheque.Status is ChequeStatus.Deposited or ChequeStatus.Cleared);

        return presented is null
            ? Result.Success()
            : Result.Failure(Error.BusinessRule(
                "Cheque.AlreadyPresented",
                $"Cheque '{presented.ChequeNumber}' on '{voucher.Number}' has already gone "
                + "to the bank. Bounce or reverse it from the cheque register instead."));
    }

    /// <summary>Gives back what a voucher settled, and withdraws what it raised and recorded.</summary>
    /// <param name="voucher">The voucher.</param>
    /// <param name="note">Why, kept on the cheques it withdraws.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Success, or the first thing that could not be withdrawn.</returns>
    public async Task<Result> TakeBackAsync(
        Voucher voucher,
        string note,
        CancellationToken cancellationToken)
    {
        foreach (Bill bill in await _bills.FindAllocatedByAsync(voucher.Id, cancellationToken))
        {
            bill.ReleaseAllocationsFrom(voucher.Id);
        }

        IReadOnlyList<Bill> raised = await _bills.FindRaisedByAsync(voucher.Id, cancellationToken);

        foreach (Bill bill in raised.Where(bill => bill.Status != BillStatus.Cancelled))
        {
            Result withdrawn = bill.Cancel();

            if (withdrawn.IsFailure)
            {
                return withdrawn;
            }
        }

        DateOnly today = DateOnly.FromDateTime(_clock.UtcNow.UtcDateTime);
        IReadOnlyList<Cheque> cheques =
            await _cheques.FindRecordedByAsync(voucher.Id, cancellationToken);

        foreach (Cheque cheque in cheques.Where(cheque => cheque.Status == ChequeStatus.Pending))
        {
            Result withdrawn = cheque.Cancel(note, today);

            if (withdrawn.IsFailure)
            {
                return withdrawn;
            }
        }

        return Result.Success();
    }
}
