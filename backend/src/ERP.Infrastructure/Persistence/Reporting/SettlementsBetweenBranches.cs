using ERP.Domain.Accounting;
using ERP.SharedKernel.Tenancy;
using ERP.SharedKernel.ValueObjects;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence.Reporting;

/// <summary>Finds what was paid in one branch against a bill of another.</summary>
/// <remarks>
/// <para>
/// A customer billed by one branch may pay at another. Somebody held to the first would see
/// the bill settled and no payment for it, and somebody held to the second a payment for
/// nothing. So for people held to their branches, a party's account is what their branches
/// posted, less what of it settled other branches' bills, and with what the others settled
/// of theirs: the balance their open bills then add up to.
/// </para>
/// <para>
/// Whoever sees the whole firm has both ends in front of them and needs none of this.
/// </para>
/// </remarks>
internal static class SettlementsBetweenBranches
{
    /// <summary>Lists the settlements with one end in the branches being shown and one outside.</summary>
    /// <param name="context">The database context, which knows the branches shown.</param>
    /// <param name="firmId">The firm.</param>
    /// <param name="ledgerId">One party, or <see langword="null"/> for all of them.</param>
    /// <param name="upTo">The last date to look at.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The settlements; none when every branch is shown.</returns>
    public static async Task<List<SettlementBetweenBranches>> ReadAsync(
        ErpDbContext context,
        FirmId firmId,
        LedgerId? ledgerId,
        DateOnly upTo,
        CancellationToken cancellationToken)
    {
        if (context.ShowsEveryBranch)
        {
            return [];
        }

        CurrencyCode currency = await context.Firms
            .Where(firm => firm.Id == firmId)
            .Select(firm => firm.BaseCurrency)
            .FirstOrDefaultAsync(cancellationToken);

        int places = currency.DecimalPlaces;
        IReadOnlyCollection<BranchId> shown = context.BranchesShown;

        return await (
            from allocation in context.BillAllocations.AsNoTracking()
            join bill in context.Bills.AsNoTracking() on allocation.BillId equals bill.Id
            join raised in context.Vouchers.AsNoTracking() on bill.OriginVoucherId equals raised.Id
            join paid in context.Vouchers.AsNoTracking() on allocation.VoucherId equals paid.Id
            where paid.FirmId == firmId
                && paid.Status == VoucherStatus.Posted
                && paid.Date <= upTo
                && (ledgerId == null || bill.LedgerId == ledgerId)
                && shown.Contains(paid.BranchId) != shown.Contains(raised.BranchId)
            select new SettlementBetweenBranches
            {
                LedgerId = bill.LedgerId,
                Date = paid.Date,
                IsPaidHere = shown.Contains(paid.BranchId),
                Side = bill.Type == BillType.Receivable ? EntrySide.Credit : EntrySide.Debit,
                Amount = Math.Round(allocation.Amount.Amount * paid.ExchangeRate, places),
                VoucherId = paid.Id,
                VoucherNumber = paid.Number,
                VoucherType = paid.Type,
                ReferenceNumber = paid.ReferenceNumber,
                Narration = paid.Narration,
            })
            .AcrossBranches()
            .ToListAsync(cancellationToken);
    }
}

/// <summary>A payment in one branch against a bill of another.</summary>
internal sealed class SettlementBetweenBranches
{
    /// <summary>Gets the party whose bill it settled.</summary>
    public LedgerId LedgerId { get; init; }

    /// <summary>Gets the date it was paid.</summary>
    public DateOnly Date { get; init; }

    /// <summary>
    /// Gets a value indicating whether the payment is the shown branches' and the bill
    /// another's, rather than the other way round.
    /// </summary>
    public bool IsPaidHere { get; init; }

    /// <summary>Gets the side of the party's account a payment of this kind is on.</summary>
    public EntrySide Side { get; init; }

    /// <summary>Gets the amount settled, in the firm's base currency.</summary>
    public decimal Amount { get; init; }

    /// <summary>Gets the voucher that paid it.</summary>
    public VoucherId VoucherId { get; init; }

    /// <summary>Gets the voucher's number.</summary>
    public string VoucherNumber { get; init; } = string.Empty;

    /// <summary>Gets the kind of voucher.</summary>
    public VoucherType VoucherType { get; init; }

    /// <summary>Gets the voucher's reference.</summary>
    public string? ReferenceNumber { get; init; }

    /// <summary>Gets the voucher's narration.</summary>
    public string? Narration { get; init; }

    /// <summary>
    /// Gets how the shown branches' side of the account differs from what they posted: a
    /// payment of theirs for another's bill comes off it, and another's for theirs goes on.
    /// Positive for a debit.
    /// </summary>
    public decimal Difference => (IsPaidHere ? -1m : 1m) * (Side == EntrySide.Debit ? Amount : -Amount);
}
