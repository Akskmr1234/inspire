using ERP.Application.Sales;
using ERP.Domain.Accounting;
using ERP.Domain.Sales;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence.Repositories;

/// <summary>The PostgreSQL implementation of <see cref="IPosStore"/>.</summary>
public sealed class PosStore : IPosStore
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="PosStore"/> class.</summary>
    /// <param name="context">The database context.</param>
    public PosStore(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public Task<PosShift?> FindOpenShiftAsync(
        FirmId firmId,
        UserId userId,
        CancellationToken cancellationToken = default) =>
        _context.PosShifts
            .Where(shift => shift.FirmId == firmId && shift.UserId == userId && shift.ClosedAtUtc == null)
            .OrderByDescending(shift => shift.OpenedAtUtc)
            .FirstOrDefaultAsync(cancellationToken);

    /// <inheritdoc />
    public Task<PosShift?> FindShiftAsync(PosShiftId id, CancellationToken cancellationToken = default) =>
        _context.PosShifts.FirstOrDefaultAsync(shift => shift.Id == id, cancellationToken);

    /// <inheritdoc />
    public Task<int> CountOpenShiftsAsync(
        FirmId firmId,
        BranchId? branchId,
        DateOnly date,
        CancellationToken cancellationToken = default) =>
        _context.PosShifts.CountAsync(
            shift => shift.FirmId == firmId
                && (branchId == null
                    || EF.Property<BranchId?>(shift, BranchStamp.Property) == null
                    || EF.Property<BranchId?>(shift, BranchStamp.Property) == branchId)
                && shift.BusinessDate <= date
                && shift.ClosedAtUtc == null,
            cancellationToken);

    /// <inheritdoc />
    public Task<PosDayClose?> FindDayCloseAsync(
        FirmId firmId,
        BranchId? branchId,
        DateOnly date,
        CancellationToken cancellationToken = default) =>
        _context.PosDayCloses.FirstOrDefaultAsync(
            close => close.FirmId == firmId
                && (branchId == null
                    || EF.Property<BranchId?>(close, BranchStamp.Property) == null
                    || EF.Property<BranchId?>(close, BranchStamp.Property) == branchId)
                && close.BusinessDate == date,
            cancellationToken);

    /// <inheritdoc />
    public async Task<PosTakings> TakingsAsync(
        FirmId firmId,
        BranchId? branchId,
        DateOnly? date,
        UserId? userId,
        DateTimeOffset? fromUtc,
        DateTimeOffset? toUtc,
        CancellationToken cancellationToken = default)
    {
        IQueryable<SalesInvoice> invoices = _context.SalesInvoices.AsNoTracking()
            .Where(invoice => invoice.FirmId == firmId && invoice.Status == SalesInvoiceStatus.Posted);

        if (branchId is { } branch)
        {
            invoices = invoices.Where(invoice => invoice.BranchId == branch);
        }

        if (date is { } day)
        {
            invoices = invoices.Where(invoice => invoice.Date == day);
        }

        if (userId is { } user)
        {
            invoices = invoices.Where(invoice => invoice.CreatedBy == user);
        }

        if (fromUtc is { } from)
        {
            invoices = invoices.Where(invoice => invoice.CreatedAtUtc >= from);
        }

        if (toUtc is { } to)
        {
            invoices = invoices.Where(invoice => invoice.CreatedAtUtc <= to);
        }

        // A bill's total is worked out from its lines and charges rather than stored, so
        // the bills are read whole and added up here - a day's or a shift's are few.
        List<SalesInvoice> loaded = await invoices
            .Include(invoice => invoice.Lines)
            .Include(invoice => invoice.Charges)
            .AsSplitQuery()
            .ToListAsync(cancellationToken);

        // Money put down on a bill that is otherwise on account went into cash or a bank;
        // only the account it went into says which.
        List<LedgerId> partPaidInto = loaded
            .Where(invoice => invoice.PaymentMode == SalesPaymentMode.Credit && invoice.AmountReceived > 0m)
            .Select(invoice => invoice.ReceivedIntoLedgerId)
            .OfType<LedgerId>()
            .Distinct()
            .ToList();

        List<LedgerId> banks = partPaidInto.Count == 0
            ? []
            : await _context.Ledgers
                .AsNoTracking()
                .Where(ledger => partPaidInto.Contains(ledger.Id) && ledger.Kind == LedgerKind.Bank)
                .Select(ledger => ledger.Id)
                .ToListAsync(cancellationToken);

        int salesCount = 0;
        int returnsCount = 0;
        decimal sales = 0m;
        decimal returns = 0m;
        decimal cash = 0m;
        decimal card = 0m;
        decimal online = 0m;
        decimal credit = 0m;

        foreach (SalesInvoice invoice in loaded)
        {
            decimal total = invoice.Total.Amount;
            decimal sign = invoice.IsReturn ? -1m : 1m;

            if (invoice.IsReturn)
            {
                returnsCount++;
                returns += total;
            }
            else
            {
                salesCount++;
                sales += total;
            }

            // What changed hands with the bill; the rest is on the customer's account. A
            // bill marked cash, card or online with no amount on it was settled in full.
            decimal settled = invoice.AmountReceived;

            if (settled == 0m && invoice.PaymentMode != SalesPaymentMode.Credit)
            {
                settled = total;
            }

            credit += sign * (total - settled);

            switch (invoice.PaymentMode)
            {
                case SalesPaymentMode.Cash:
                    cash += sign * settled;
                    break;
                case SalesPaymentMode.Card:
                    card += sign * settled;
                    break;
                case SalesPaymentMode.Online:
                    online += sign * settled;
                    break;
                default:
                    if (invoice.ReceivedIntoLedgerId is { } into && banks.Contains(into))
                    {
                        online += sign * settled;
                    }
                    else
                    {
                        cash += sign * settled;
                    }

                    break;
            }
        }

        return new PosTakings(salesCount, returnsCount, sales, returns, cash, card, online, credit);
    }

    /// <inheritdoc />
    public void Add(PosShift shift) => _context.PosShifts.Add(shift);

    /// <inheritdoc />
    public void Add(PosDayClose close) => _context.PosDayCloses.Add(close);
}
