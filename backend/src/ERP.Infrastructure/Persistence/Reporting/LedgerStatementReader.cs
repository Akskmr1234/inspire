using ERP.Application.Accounting.Reports;
using ERP.Domain.Accounting;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence.Reporting;

/// <summary>Reads the postings behind a statement of account.</summary>
/// <remarks>
/// Only <see cref="VoucherStatus.Posted"/> vouchers are counted, matching the
/// trial balance. A statement that included drafts would not reconcile with the
/// balance the same ledger shows on the trial balance, which is the first thing an
/// accountant checks.
/// </remarks>
public sealed class LedgerStatementReader : ILedgerStatementReader
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="LedgerStatementReader"/> class.</summary>
    /// <param name="context">The database context.</param>
    public LedgerStatementReader(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public async Task<LedgerStatementData?> ReadAsync(
        LedgerId ledgerId,
        FirmId firmId,
        DateOnly from,
        DateOnly to,
        CancellationToken cancellationToken = default) =>
        await ReadAsync(ledgerId, firmId, from, to, cashOnly: false, cancellationToken);

    /// <inheritdoc />
    public async Task<LedgerStatementData?> ReadCashAsync(
        LedgerId ledgerId,
        FirmId firmId,
        DateOnly from,
        DateOnly to,
        CancellationToken cancellationToken = default) =>
        await ReadAsync(ledgerId, firmId, from, to, cashOnly: true, cancellationToken);

    private async Task<LedgerStatementData?> ReadAsync(
        LedgerId ledgerId,
        FirmId firmId,
        DateOnly from,
        DateOnly to,
        bool cashOnly,
        CancellationToken cancellationToken)
    {
        var ledger = await _context.Ledgers
            .Where(l => l.Id == ledgerId && l.FirmId == firmId)
            .Join(
                _context.AccountGroups,
                l => l.AccountGroupId,
                g => g.Id,
                (l, g) => new
                {
                    l.Code,
                    l.Name,
                    GroupName = g.Name,
                    l.OpeningBalance,
                    l.OpeningBalanceSide,
                })
            .FirstOrDefaultAsync(cancellationToken);

        if (ledger is null)
        {
            return null;
        }

        // The balance brought forward: the ledger's stored opening position plus
        // every posting dated before the period. A list of the postings that moved cash
        // is not a statement of the account, so it brings nothing forward.
        decimal openingBalance = 0m;

        if (!cashOnly)
        {
            decimal priorPostings = await _context.VoucherLines
                .Where(line => line.LedgerId == ledgerId)
                .Join(
                    _context.Vouchers.Where(v =>
                        v.FirmId == firmId && v.Status == VoucherStatus.Posted && v.Date < from),
                    line => line.VoucherId,
                    voucher => voucher.Id,
                    (line, voucher) => line)
                .SumAsync(
                    line => line.Side == EntrySide.Debit
                        ? line.BaseAmount.Amount
                        : -line.BaseAmount.Amount,
                    cancellationToken);

            decimal storedOpening = ledger.OpeningBalanceSide == EntrySide.Debit
                ? ledger.OpeningBalance
                : -ledger.OpeningBalance;

            openingBalance = storedOpening + priorPostings;
        }

        // What was paid between the branches somebody is held to and the others, against a
        // party's bills. The list of what moved cash is of vouchers, not of an account.
        List<SettlementBetweenBranches> settlements = cashOnly
            ? []
            : await SettlementsBetweenBranches.ReadAsync(_context, firmId, ledgerId, to, cancellationToken);

        openingBalance += settlements
            .Where(settlement => settlement.Date < from)
            .Sum(settlement => settlement.Difference);

        IQueryable<Voucher> vouchers = _context.Vouchers.Where(v =>
            v.FirmId == firmId
            && v.Status == VoucherStatus.Posted
            && v.Date >= from
            && v.Date <= to);

        if (cashOnly)
        {
            // The same rule the cash flow statement counts by: a voucher with a line on
            // any cash or bank account. See CashFlowReader.
            IQueryable<LedgerId> cashLedgers = _context.Ledgers
                .Where(l =>
                    l.FirmId == firmId
                    && (l.Kind == LedgerKind.Cash || l.Kind == LedgerKind.Bank))
                .Select(l => l.Id);

            vouchers = vouchers.Where(v => _context.VoucherLines.Any(line =>
                line.VoucherId == v.Id && cashLedgers.Contains(line.LedgerId)));
        }

        // The postings themselves, joined to their voucher for the date, number, and
        // narration fallback.
        var postings = await _context.VoucherLines
            .Where(line => line.LedgerId == ledgerId)
            .Join(
                vouchers,
                line => line.VoucherId,
                voucher => voucher.Id,
                (line, voucher) => new
                {
                    voucher.Id,
                    voucher.Date,
                    voucher.Number,
                    voucher.Type,
                    voucher.ReferenceNumber,
                    VoucherNarration = voucher.Narration,
                    LineNarration = line.Narration,
                    line.Side,
                    Amount = line.BaseAmount.Amount,
                    line.LineNumber,
                })
            // Number as the tie-break, so two vouchers on the same date always
            // appear in the same order. Without it the statement's row order - and
            // therefore its running balance column - could differ between runs.
            .OrderBy(x => x.Date)
            .ThenBy(x => x.Number)
            .ThenBy(x => x.LineNumber)
            .ToListAsync(cancellationToken);

        // The contra ledgers, fetched in one query for every voucher involved rather
        // than one query per posting.
        //
        // The list is of VoucherId, not Guid, and the projection keeps the whole
        // identifier. The registered value converter has already collapsed VoucherId
        // to a single uuid column, so reaching into .Value inside an expression asks
        // EF Core to navigate inside a scalar and fails to translate - the same trap
        // documented on ErpDbContext.CurrentTenant.
        List<SettlementBetweenBranches> within = settlements.FindAll(settlement => settlement.Date >= from);
        List<VoucherId> voucherIds =
        [
            .. postings.Select(p => p.Id)
                .Concat(within.Select(settlement => settlement.VoucherId))
                .Distinct(),
        ];

        var contras = await _context.VoucherLines
            .Where(line => voucherIds.Contains(line.VoucherId) && line.LedgerId != ledgerId)
            .Join(
                _context.Ledgers,
                line => line.LedgerId,
                other => other.Id,
                (line, other) => new
                {
                    line.VoucherId,
                    line.Side,
                    other.Name,
                })
            .ToListAsync(cancellationToken);

        Dictionary<VoucherId, List<(EntrySide Side, string Name)>> contrasByVoucher = contras
            .GroupBy(c => c.VoucherId)
            .ToDictionary(g => g.Key, g => g.Select(c => (c.Side, c.Name)).ToList());

        // Only the opposite side counts as a contra. On a multi-line voucher the same-side
        // entries are siblings, not the counterpart, and listing them would make the
        // particulars column misleading.
        IReadOnlyList<string> ContrasOf(VoucherId voucher, EntrySide side) =>
            contrasByVoucher.TryGetValue(voucher, out var all)
                ? [.. all.Where(c => c.Side != side).Select(c => c.Name).Distinct()]
                : [];

        // What of each payment settled another branch's bill, which is that branch's to show.
        Dictionary<(VoucherId Voucher, EntrySide Side), decimal> elsewhere = within
            .Where(settlement => settlement.IsPaidHere)
            .GroupBy(settlement => (settlement.VoucherId, settlement.Side))
            .ToDictionary(group => group.Key, group => group.Sum(settlement => settlement.Amount));

        List<LedgerPosting> result = new(postings.Count);

        foreach (var posting in postings)
        {
            decimal amount = posting.Amount;

            if (elsewhere.TryGetValue((posting.Id, posting.Side), out decimal settled) && settled > 0m)
            {
                decimal taken = Math.Min(settled, amount);
                elsewhere[(posting.Id, posting.Side)] = settled - taken;
                amount -= taken;

                if (amount == 0m)
                {
                    continue;
                }
            }

            result.Add(new LedgerPosting(
                posting.Date,
                posting.Id.Value,
                posting.Number,
                posting.Type,
                posting.ReferenceNumber,
                posting.LineNarration ?? posting.VoucherNarration,
                ContrasOf(posting.Id, posting.Side),
                posting.Side,
                amount));
        }

        IEnumerable<LedgerPosting> paidElsewhere = within
            .Where(settlement => !settlement.IsPaidHere)
            .GroupBy(settlement => (settlement.VoucherId, settlement.Side))
            .Select(group => new LedgerPosting(
                group.First().Date,
                group.Key.VoucherId.Value,
                group.First().VoucherNumber,
                group.First().VoucherType,
                group.First().ReferenceNumber,
                group.First().Narration,
                ContrasOf(group.Key.VoucherId, group.Key.Side),
                group.Key.Side,
                group.Sum(settlement => settlement.Amount)));

        // Sorted again only by date, so the rows already in order keep it.
        result = [.. result.Concat(paidElsewhere).OrderBy(posting => posting.Date)];

        return new LedgerStatementData(
            ledger.Code,
            ledger.Name,
            ledger.GroupName,
            openingBalance,
            result);
    }
}
