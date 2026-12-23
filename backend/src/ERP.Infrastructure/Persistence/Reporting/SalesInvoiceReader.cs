using ERP.Application.Abstractions;
using ERP.Application.Abstractions.Persistence;
using ERP.Application.Sales;
using ERP.Domain.Accounting;
using ERP.Domain.Sales;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence.Reporting;

/// <summary>Reads pages of sales documents for a list.</summary>
/// <remarks>
/// <para>
/// The page is taken in the database and the totals are worked out afterwards, from the
/// documents themselves. Summing lines and charges in SQL would mean writing the rounding
/// rule a second time - to the currency's own scale, once, at the end - and the day the
/// two spellings disagreed, a list would contradict the invoice it lists.
/// </para>
/// <para>
/// That costs one extra fetch of the page's lines, which is a page's worth: fifty
/// documents of a few lines each. It is the whole reason for paging first and loading
/// second rather than loading and paging in memory.
/// </para>
/// </remarks>
public sealed class SalesInvoiceReader : ISalesInvoiceReader
{
    private readonly ErpDbContext _context;
    private readonly ConfigurationDbContext _configuration;

    /// <summary>Initialises a new instance of the <see cref="SalesInvoiceReader"/> class.</summary>
    /// <param name="context">The firm's books.</param>
    /// <param name="configuration">The configuration database, where users are.</param>
    public SalesInvoiceReader(ErpDbContext context, ConfigurationDbContext configuration)
    {
        _context = context;
        _configuration = configuration;
    }

    /// <inheritdoc />
    public async Task<PagedResult<SalesInvoiceSummary>> ListAsync(
        FirmId firmId,
        SalesInvoiceFilter filter,
        int page,
        int pageSize,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(filter);

        IQueryable<SalesInvoice> matching = Narrow(
            _context.SalesInvoices.Where(invoice => invoice.FirmId == firmId), filter);

        int total = await matching.CountAsync(cancellationToken);

        if (total == 0)
        {
            return PagedResult.Empty<SalesInvoiceSummary>(page, pageSize);
        }

        // Newest first, the last entered of a day at its top. The number breaks a tie: a
        // list whose order changed between one page and the next would show the same row
        // twice and skip another. It is not what orders the day, being text: number 10000
        // comes before number 9999.
        List<SalesInvoiceId> ids = await matching
            .OrderByDescending(invoice => invoice.Date)
            .ThenByDescending(invoice => invoice.CreatedAtUtc)
            .ThenByDescending(invoice => invoice.Number)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(invoice => invoice.Id)
            .ToListAsync(cancellationToken);

        List<SalesInvoice> documents = await _context.SalesInvoices
            .Include(invoice => invoice.Lines)
            .Include(invoice => invoice.Charges)
            .Where(invoice => ids.Contains(invoice.Id))
            .ToListAsync(cancellationToken);

        // The customers, and the salesmen and billing men, in one read: all three are
        // ledgers, and a page names a handful of each.
        List<LedgerId> named =
        [
            .. documents
                .SelectMany(d => new[] { d.CustomerLedgerId, d.SalesmanLedgerId, d.BillingManLedgerId })
                .OfType<LedgerId>()
                .Distinct(),
        ];

        Dictionary<LedgerId, Ledger> customers = await _context.Ledgers
            .Where(ledger => named.Contains(ledger.Id))
            .ToDictionaryAsync(ledger => ledger.Id, cancellationToken);

        // Who entered each one, by the name they go by now: the salesman and the billing
        // man, on a counter that does not name them separately.
        List<UserId> enteredBy = [.. documents.Select(document => document.CreatedBy).Distinct()];

        Dictionary<UserId, string> users = await _configuration.Users
            .Where(user => enteredBy.Contains(user.Id))
            .ToDictionaryAsync(user => user.Id, user => user.DisplayName, cancellationToken);

        // Ordered by the page's own order rather than by whatever the second query
        // returned, which is unordered by definition.
        List<SalesInvoiceSummary> rows =
        [
            .. ids
                .Select(id => documents.Find(document => document.Id == id))
                .Where(document => document is not null)
                .Select(document => Describe(document!, customers, users)),
        ];

        return new PagedResult<SalesInvoiceSummary>(rows, page, pageSize, total);
    }

    private IQueryable<SalesInvoice> Narrow(
        IQueryable<SalesInvoice> invoices,
        SalesInvoiceFilter filter)
    {
        if (filter.From is { } from)
        {
            invoices = invoices.Where(invoice => invoice.Date >= from);
        }

        if (filter.To is { } to)
        {
            invoices = invoices.Where(invoice => invoice.Date <= to);
        }

        if (filter.Kind is { } kind)
        {
            invoices = invoices.Where(invoice => invoice.Kind == kind);
        }

        if (filter.Status is { } status)
        {
            invoices = invoices.Where(invoice => invoice.Status == status);
        }

        if (filter.CustomerLedgerId is { } customer)
        {
            invoices = invoices.Where(invoice => invoice.CustomerLedgerId == customer);
        }

        if (filter.EnteredBy is { } enteredBy)
        {
            invoices = invoices.Where(invoice => invoice.CreatedBy == enteredBy);
        }

        // Every word has to be somewhere on the document, as the pickers on the screens ask it.
        foreach (string word in (filter.Search ?? string.Empty).Split(
            ' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            string term = $"%{word}%";

            invoices = invoices.Where(invoice =>
                EF.Functions.ILike(invoice.Number, term)
                || (invoice.ReferenceNumber != null && EF.Functions.ILike(invoice.ReferenceNumber, term))
                || (invoice.BillingName != null && EF.Functions.ILike(invoice.BillingName, term))
                || _context.Ledgers.Any(ledger =>
                    ledger.Id == invoice.CustomerLedgerId
                    && (EF.Functions.ILike(ledger.Name, term) || EF.Functions.ILike(ledger.Code, term))));
        }

        return invoices;
    }

    private static SalesInvoiceSummary Describe(
        SalesInvoice document,
        IReadOnlyDictionary<LedgerId, Ledger> customers,
        IReadOnlyDictionary<UserId, string> users)
    {
        Ledger? customer = customers.GetValueOrDefault(document.CustomerLedgerId);

        return new SalesInvoiceSummary(
            document.Id.Value,
            document.Number,
            document.Kind,
            document.Date,
            document.CustomerLedgerId.Value,
            customer?.Code ?? string.Empty,
            customer?.Name ?? string.Empty,
            document.Status,
            document.Currency.Code,
            document.ReferenceNumber,
            document.Lines.Count,
            document.Taxable.Amount,
            document.Tax.Amount,
            document.Total.Amount,
            document.CreatedAtUtc,
            document.PaymentMode,
            PersonName(document.SalesmanLedgerId),
            PersonName(document.BillingManLedgerId),
            document.Lines.Sum(line => line.Discount),
            document.ChargeTotal.Amount,
            document.Narration,
            document.AmountReceived,
            document.PaymentReference,
            document.BillingName,
            document.OnlinePaymentType,
            users.GetValueOrDefault(document.CreatedBy));

        string? PersonName(LedgerId? id) =>
            id is { } ledger ? customers.GetValueOrDefault(ledger)?.Name : null;
    }
}
