using ERP.Application.Accounting.Reports;
using ERP.Domain.Accounting;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence.Reporting;

/// <summary>Reads the open bills behind the outstanding and aging reports.</summary>
/// <remarks>
/// <para>
/// The settled figure is recomputed from the allocations dated on or before the
/// reporting date rather than read from the bill's own <c>SettledAmount</c>. The
/// stored figure is today's; using it would state last month's position with this
/// month's receipts already deducted, so a report re-run for a period end would
/// disagree with the one printed at the time. That is the kind of discrepancy an
/// auditor finds and nobody can explain.
/// </para>
/// <para>
/// It is also why the query cannot simply take unsettled bills: a bill settled last
/// week was open at the end of last month, and must appear in a report as at that
/// date.
/// </para>
/// </remarks>
public sealed class OutstandingBillsReader : IOutstandingBillsReader
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="OutstandingBillsReader"/> class.</summary>
    /// <param name="context">The database context.</param>
    public OutstandingBillsReader(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public async Task<IReadOnlyList<OutstandingBillRow>> ReadAsync(
        FirmId firmId,
        BillType type,
        DateOnly asAt,
        LedgerId? ledgerId,
        CancellationToken cancellationToken = default)
    {
        IQueryable<Bill> bills = _context.Bills
            .Where(b => b.FirmId == firmId && b.Type == type && b.BillDate <= asAt);

        if (ledgerId is { } party)
        {
            bills = bills.Where(b => b.LedgerId == party);
        }

        // A withdrawn bill is owed by nobody on any date. Unlike a settled one it was
        // never really due, so there is no reporting date on which it should reappear -
        // which is why it is excluded outright rather than by the allocation test below.
        bills = bills.Where(b => b.Status != BillStatus.Cancelled);

        // Settled bills are excluded unless something was allocated to them after the
        // reporting date, in which case they were still open on it. For the ordinary
        // case - a report as at today - no such allocation exists, and this collapses
        // to the filtered index covering open bills by party.
        bills = bills.Where(b =>
            b.Status != BillStatus.Settled
            || _context.BillAllocations.Any(a => a.BillId == b.Id && a.AllocatedOn > asAt));

        var candidates = await bills
            .Join(
                _context.Ledgers,
                bill => bill.LedgerId,
                ledger => ledger.Id,
                (bill, ledger) => new
                {
                    bill.Id,
                    LedgerId = ledger.Id,
                    LedgerCode = ledger.Code,
                    LedgerName = ledger.Name,
                    bill.BillNumber,
                    bill.BillDate,
                    bill.DueDate,
                    OriginalAmount = bill.OriginalAmount.Amount,
                    Currency = bill.OriginalAmount.Currency,
                })
            .ToListAsync(cancellationToken);

        if (candidates.Count == 0)
        {
            return [];
        }

        List<BillId> billIds = [.. candidates.Select(c => c.Id)];

        // Summed in one query rather than per bill. Loading them inside the loop
        // would be a round trip per bill, which on a debtors report covering a
        // year's invoices is thousands.
        Dictionary<BillId, decimal> settled = await _context.BillAllocations
            .Where(a => billIds.Contains(a.BillId) && a.AllocatedOn <= asAt)
            .GroupBy(a => a.BillId)
            .Select(group => new
            {
                BillId = group.Key,
                Amount = group.Sum(a => a.Amount.Amount),
            })
            .ToDictionaryAsync(row => row.BillId, row => row.Amount, cancellationToken);

        List<OutstandingBillRow> rows = new(candidates.Count);

        foreach (var candidate in candidates)
        {
            decimal allocated = settled.GetValueOrDefault(candidate.Id);

            // A bill fully settled on or before the reporting date is not
            // outstanding, and one whose only allocations came later is - which is
            // exactly what the recomputed figure decides.
            if (candidate.OriginalAmount <= allocated)
            {
                continue;
            }

            rows.Add(new OutstandingBillRow(
                candidate.Id.Value,
                candidate.LedgerId.Value,
                candidate.LedgerCode,
                candidate.LedgerName,
                candidate.BillNumber,
                candidate.BillDate,
                candidate.DueDate,
                candidate.OriginalAmount,
                allocated,
                candidate.Currency.Code));
        }

        return rows;
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<PartyBalanceRow>> ReadBalancesAsync(
        FirmId firmId,
        BillType type,
        DateOnly asAt,
        LedgerId? ledgerId,
        CancellationToken cancellationToken = default)
    {
        LedgerKind kind = type == BillType.Payable ? LedgerKind.Supplier : LedgerKind.Customer;

        IQueryable<Ledger> parties = _context.Ledgers.AsNoTracking()
            .Where(ledger => ledger.FirmId == firmId && ledger.Kind == kind);

        if (ledgerId is { } only)
        {
            parties = parties.Where(ledger => ledger.Id == only);
        }

        // Posted vouchers up to the date, as the ledger statement and the trial balance
        // count them.
        Dictionary<LedgerId, decimal> posted = await _context.VoucherLines.AsNoTracking()
            .Join(
                _context.Vouchers.Where(voucher =>
                    voucher.FirmId == firmId
                    && voucher.Status == VoucherStatus.Posted
                    && voucher.Date <= asAt),
                line => line.VoucherId,
                voucher => voucher.Id,
                (line, voucher) => line)
            .Join(parties, line => line.LedgerId, ledger => ledger.Id, (line, ledger) => line)
            .GroupBy(line => line.LedgerId)
            .Select(group => new
            {
                LedgerId = group.Key,
                Signed = group.Sum(line => line.Side == EntrySide.Debit
                    ? line.BaseAmount.Amount
                    : -line.BaseAmount.Amount),
            })
            .ToDictionaryAsync(row => row.LedgerId, row => row.Signed, cancellationToken);

        foreach (SettlementBetweenBranches settlement in await SettlementsBetweenBranches.ReadAsync(
            _context, firmId, ledgerId, asAt, cancellationToken))
        {
            posted[settlement.LedgerId] =
                posted.GetValueOrDefault(settlement.LedgerId) + settlement.Difference;
        }

        var ledgers = await parties
            .Select(ledger => new
            {
                ledger.Id,
                ledger.Code,
                ledger.Name,
                ledger.OpeningBalance,
                ledger.OpeningBalanceSide,
            })
            .ToListAsync(cancellationToken);

        return
        [
            .. ledgers
                .Where(ledger => ledger.OpeningBalance != 0m || posted.ContainsKey(ledger.Id))
                .Select(ledger =>
                {
                    decimal opening = ledger.OpeningBalanceSide == EntrySide.Debit
                        ? ledger.OpeningBalance
                        : -ledger.OpeningBalance;
                    decimal debit = opening + posted.GetValueOrDefault(ledger.Id);

                    return new PartyBalanceRow(
                        ledger.Id.Value,
                        ledger.Code,
                        ledger.Name,
                        type == BillType.Payable ? -debit : debit);
                }),
        ];
    }
}
