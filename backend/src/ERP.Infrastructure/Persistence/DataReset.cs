using ERP.Application.Abstractions.Storage;
using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Platform.Data;
using ERP.Domain.Accounting;
using ERP.Domain.Taxation;
using ERP.Domain.Tenancy;
using ERP.Infrastructure.Auditing;
using ERP.Infrastructure.Persistence.Seeding;
using ERP.SharedKernel.Files;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;

namespace ERP.Infrastructure.Persistence;

/// <summary>The PostgreSQL implementation of <see cref="IDataReset"/>.</summary>
/// <remarks>
/// <para>
/// Plain SQL, in the order the foreign keys demand, because the aggregates would refuse
/// most of it by design - a posted invoice cannot be deleted, only cancelled - and a reset
/// is precisely the one occasion that rule is meant not to apply. Every statement names the
/// firm, and the connection carries the tenant, so row-level security still confines it.
/// </para>
/// <para>
/// The ledgers the chart of accounts seeded are kept by their codes; everything else under
/// the firm's ledgers - customers, suppliers, anything added - goes with "everything".
/// </para>
/// </remarks>
public sealed class DataReset : IDataReset
{
    /// <summary>The ledgers of the firm's own: everything but the chart's and the Primary parties.</summary>
    /// <remarks>By kind as well as by code: a party may hold a code that setup has given an account since.</remarks>
    private const string OwnLedgers =
        "firm_id = @firm AND NOT is_primary AND (kind = ANY(@personal) OR NOT (code = ANY(@kept)))";

    /// <summary>The kinds that are people, whom setup never makes: they go whatever their code.</summary>
    private static readonly LedgerKind[] PersonalKinds =
        [LedgerKind.Customer, LedgerKind.Supplier, LedgerKind.Employee, LedgerKind.Agent];

    private static readonly Step[] Transactions =
    [
        // Links back to other documents first, so the documents can go in any order.
        new("UPDATE sales_invoices SET returns_invoice_id = NULL WHERE firm_id = @firm"),

        // Before the invoices that billed them; their lines go with them.
        new("DELETE FROM job_cards WHERE firm_id = @firm", "jobCards"),
        new("DELETE FROM rmas WHERE firm_id = @firm", "rmas"),
        new("DELETE FROM edit_requests WHERE firm_id = @firm", "approvals"),
        new("UPDATE purchase_invoices SET returns_invoice_id = NULL WHERE firm_id = @firm"),
        // Returns are kept in tables of their own, and name the invoices they return.
        new("DELETE FROM sales_returns WHERE firm_id = @firm", "salesInvoices"),
        new("DELETE FROM sales_invoices WHERE firm_id = @firm", "salesInvoices"),
        new("DELETE FROM purchase_returns WHERE firm_id = @firm", "purchaseInvoices"),
        new("DELETE FROM purchase_invoices WHERE firm_id = @firm", "purchaseInvoices"),
        new("DELETE FROM sales_orders WHERE firm_id = @firm", "orders"),
        new("DELETE FROM purchase_orders WHERE firm_id = @firm", "orders"),

        // Before the stock documents its dispatch and receipt point at; its lines go with it.
        new("DELETE FROM stock_transfer_requests WHERE firm_id = @firm", "transfers"),
        new("DELETE FROM cheques WHERE firm_id = @firm", "cheques"),
        new("DELETE FROM bills WHERE firm_id = @firm"),
        new("DELETE FROM stock_ledger_entries WHERE firm_id = @firm"),
        new("""
            DELETE FROM stock_document_line_serials WHERE stock_document_line_id IN (
                SELECT line.id FROM stock_document_lines line
                JOIN stock_documents document ON document.id = line.stock_document_id
                WHERE document.firm_id = @firm)
            """),
        new("DELETE FROM serial_numbers WHERE firm_id = @firm", "serialNumbers"),
        new("DELETE FROM stock_documents WHERE firm_id = @firm", "stockDocuments"),
        new("DELETE FROM batch_balances WHERE firm_id = @firm"),
        new("DELETE FROM stock_balances WHERE firm_id = @firm"),
        new("DELETE FROM batches WHERE firm_id = @firm", "batches"),
        new("DELETE FROM vouchers WHERE firm_id = @firm", "vouchers"),
        // The till's shifts add up sales that are gone, and a day closed on them would keep
        // the till shut for the rest of it.
        new("DELETE FROM pos_shifts WHERE firm_id = @firm", "tillShifts"),
        new("DELETE FROM pos_day_closes WHERE firm_id = @firm"),
        // Opening stock brought in from another system is a transaction like any other;
        // its links go with it, so the next import enters it again.
        new("DELETE FROM import_links WHERE firm_id = @firm AND kind = 'stock'"),
        new("UPDATE numbering_series SET next_number = starting_number WHERE firm_id = @firm"),
    ];

    private static readonly Step[] Masters =
    [
        // Every record imported from another system is cleared below, so nothing it was
        // linked to is left: a fresh import starts from nothing.
        new("DELETE FROM import_links WHERE firm_id = @firm"),
        new("DELETE FROM bills_of_materials WHERE firm_id = @firm", "billsOfMaterials"),
        new("DELETE FROM products WHERE firm_id = @firm", "products"),
        new("UPDATE categories SET parent_id = NULL WHERE firm_id = @firm"),
        // The Primary category and brand stay: new records are filed under them.
        new("DELETE FROM categories WHERE firm_id = @firm AND NOT is_primary", "categories"),
        new("DELETE FROM brands WHERE firm_id = @firm AND NOT is_primary", "brands"),
        new("UPDATE units_of_measure SET base_unit_id = NULL WHERE firm_id = @firm"),
        new("DELETE FROM units_of_measure WHERE firm_id = @firm", "units"),
        // As is the Primary warehouse: stock always has somewhere to be.
        new("DELETE FROM warehouses WHERE firm_id = @firm AND NOT is_primary", "warehouses"),
        new("""
            UPDATE warehouses SET is_default = true, is_active = true
            WHERE firm_id = @firm AND is_primary
              AND NOT EXISTS (SELECT 1 FROM warehouses WHERE firm_id = @firm AND is_default)
            """),
        // The rates setup created stay, and one of them is what new products start with.
        new("DELETE FROM tax_slabs WHERE firm_id = @firm AND NOT is_primary AND NOT (code = ANY(@rates))", "taxRates"),
        new("""
            UPDATE tax_slabs SET is_default = true, is_active = true
            WHERE id = (
                SELECT id FROM tax_slabs WHERE firm_id = @firm
                ORDER BY code = @usualRate DESC, is_primary, percentage DESC LIMIT 1)
              AND NOT EXISTS (SELECT 1 FROM tax_slabs WHERE firm_id = @firm AND is_default)
            """),
        new($"DELETE FROM additional_ledgers WHERE firm_id = @firm AND ledger_id IN (SELECT id FROM ledgers WHERE {OwnLedgers})"),
        new($"DELETE FROM inventory_account_assignments WHERE ledger_id IN (SELECT id FROM ledgers WHERE {OwnLedgers})"),
        new($"DELETE FROM tax_account_assignments WHERE ledger_id IN (SELECT id FROM ledgers WHERE {OwnLedgers})"),
        // The Primary customer and supplier stay, as the Primary category and brand do.
        new($"DELETE FROM ledgers WHERE {OwnLedgers}", "parties"),
        new("UPDATE ledgers SET opening_balance = 0, area_id = NULL, route_id = NULL WHERE firm_id = @firm"),
        // With the customers on them and the drivers who drove them.
        new("DELETE FROM territories WHERE firm_id = @firm", "areas"),
        // The masters start again from nothing, so their automatic codes start again
        // from 10000; a code still held by a kept record is stepped over as ever.
        new("DELETE FROM master_code_sequences WHERE firm_id = @firm"),
    ];

    /// <summary>How long one step may take: a busy firm's documents go a line at a time.</summary>
    private static readonly TimeSpan LongestStep = TimeSpan.FromMinutes(10);

    private readonly ErpDbContext _context;
    private readonly ITenantContext _tenantContext;
    private readonly IFileStore _files;
    private readonly AuditTrail _audit;

    /// <summary>Initialises a new instance of the <see cref="DataReset"/> class.</summary>
    /// <param name="context">The database context.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    /// <param name="files">Where photographs are kept, when file storage is on.</param>
    /// <param name="audit">The audit trail, which plain SQL goes past unless told.</param>
    public DataReset(ErpDbContext context, ITenantContext tenantContext, IFileStore files, AuditTrail audit)
    {
        _context = context;
        _tenantContext = tenantContext;
        _files = files;
        _audit = audit;
    }

    /// <inheritdoc />
    public async Task<Result<DataResetPreview>> PreviewAsync(CancellationToken cancellationToken = default)
    {
        if (_tenantContext.FirmId is not { } firmId)
        {
            return Result.Failure<DataResetPreview>(Error.Forbidden(
                "DataReset.NoFirmSelected", "A firm must be selected to clear its data."));
        }

        if (_tenantContext.Branches is not null)
        {
            return Result.Failure<DataResetPreview>(BranchErrors.AffectsEveryBranch("Clearing data"));
        }

        Firm? firm = await _context.Firms.AsNoTracking()
            .FirstOrDefaultAsync(candidate => candidate.Id == firmId, cancellationToken);

        if (firm is null)
        {
            return Result.Failure<DataResetPreview>(Error.NotFound(
                "Firm.NotFound", "The selected firm no longer exists."));
        }

        string[] kept = KeptLedgers();
        string[] rates = KeptRates();

        Dictionary<string, int> transactions = new(StringComparer.Ordinal)
        {
            ["salesInvoices"] = await _context.SalesInvoices.CountAsync(x => x.FirmId == firmId, cancellationToken),
            ["purchaseInvoices"] = await _context.PurchaseInvoices.CountAsync(x => x.FirmId == firmId, cancellationToken),
            ["orders"] = await _context.SalesOrders.CountAsync(x => x.FirmId == firmId, cancellationToken)
                + await _context.PurchaseOrders.CountAsync(x => x.FirmId == firmId, cancellationToken),
            ["stockDocuments"] = await _context.StockDocuments.CountAsync(x => x.FirmId == firmId, cancellationToken),
            ["transfers"] = await _context.StockTransferRequests.CountAsync(x => x.FirmId == firmId, cancellationToken),
            ["jobCards"] = await _context.JobCards.CountAsync(x => x.FirmId == firmId, cancellationToken),
            ["rmas"] = await _context.Rmas.CountAsync(x => x.FirmId == firmId, cancellationToken),
            ["vouchers"] = await _context.Vouchers.CountAsync(x => x.FirmId == firmId, cancellationToken),
            ["cheques"] = await _context.Cheques.CountAsync(x => x.FirmId == firmId, cancellationToken),
            ["tillShifts"] = await _context.PosShifts.CountAsync(x => x.FirmId == firmId, cancellationToken),
        };

        Dictionary<string, int> masters = new(StringComparer.Ordinal)
        {
            ["products"] = await _context.Products.CountAsync(x => x.FirmId == firmId, cancellationToken),
            ["parties"] = await _context.Ledgers.CountAsync(
                x => x.FirmId == firmId
                    && !x.IsPrimary
                    && (PersonalKinds.Contains(x.Kind) || !kept.Contains(x.Code)),
                cancellationToken),
            ["warehouses"] = await _context.Warehouses.CountAsync(
                x => x.FirmId == firmId && !x.IsPrimary, cancellationToken),
            ["categories"] = await _context.Categories.CountAsync(
                x => x.FirmId == firmId && !x.IsPrimary, cancellationToken),
            ["brands"] = await _context.Brands.CountAsync(x => x.FirmId == firmId && !x.IsPrimary, cancellationToken),
            ["units"] = await _context.UnitsOfMeasure.CountAsync(x => x.FirmId == firmId, cancellationToken),
            ["taxRates"] = await _context.TaxSlabs.CountAsync(
                x => x.FirmId == firmId && !x.IsPrimary && !rates.Contains(x.Code), cancellationToken),
            ["areas"] = await _context.Territories.CountAsync(x => x.FirmId == firmId, cancellationToken),
        };

        return Result.Success(new DataResetPreview(firm.Name, firm.Code, transactions, masters));
    }

    /// <inheritdoc />
    public async Task<Result<DataResetResult>> ResetAsync(
        DataResetScope scope,
        string confirmation,
        CancellationToken cancellationToken = default)
    {
        if (_tenantContext.FirmId is not { } firmId)
        {
            return Result.Failure<DataResetResult>(Error.Forbidden(
                "DataReset.NoFirmSelected", "A firm must be selected to clear its data."));
        }

        if (_tenantContext.Branches is not null)
        {
            return Result.Failure<DataResetResult>(BranchErrors.AffectsEveryBranch("Clearing data"));
        }

        if (!Enum.IsDefined(scope))
        {
            return Result.Failure<DataResetResult>(Error.Validation(
                "DataReset.UnknownScope", $"'{scope}' is not something that can be cleared."));
        }

        Firm? firm = await _context.Firms.AsNoTracking()
            .FirstOrDefaultAsync(candidate => candidate.Id == firmId, cancellationToken);

        if (firm is null)
        {
            return Result.Failure<DataResetResult>(Error.NotFound(
                "Firm.NotFound", "The selected firm no longer exists."));
        }

        // Named, so a reset is never one click away from somebody who meant another firm.
        string typed = confirmation?.Trim() ?? string.Empty;

        if (!string.Equals(typed, firm.Name, StringComparison.OrdinalIgnoreCase)
            && !string.Equals(typed, firm.Code, StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure<DataResetResult>(Error.Validation(
                "DataReset.NotConfirmed",
                $"Type the firm's name, '{firm.Name}', to confirm. Nothing was cleared."));
        }

        Step[] steps = scope == DataResetScope.Everything ? [.. Transactions, .. Masters] : Transactions;

        // The photographs of whatever goes are in file storage, not in the rows; note what
        // is there now, so what the reset takes with it can be deleted afterwards.
        HashSet<string> filesBefore = await StoredFilesAsync(firmId, cancellationToken);

        _context.Database.SetCommandTimeout(LongestStep);
        IExecutionStrategy strategy = _context.Database.CreateExecutionStrategy();

        Dictionary<string, int> removed = await strategy.ExecuteAsync(async () =>
        {
            await using IDbContextTransaction transaction =
                await _context.Database.BeginTransactionAsync(cancellationToken);

            Dictionary<string, int> counts = new(StringComparer.Ordinal);

            foreach (Step step in steps)
            {
                int rows = await _context.Database.ExecuteSqlRawAsync(
                    step.Sql, Parameters(firm), cancellationToken);

                if (rows > 0 && step.Kind is { } kind)
                {
                    counts[kind] = counts.GetValueOrDefault(kind) + rows;
                }
            }

            if (scope == DataResetScope.Everything
                && await RemoveOwnGroupsAsync(firmId, cancellationToken) is > 0 and int groups)
            {
                counts["accountGroups"] = groups;
            }

            await transaction.CommitAsync(cancellationToken);

            return counts;
        });

        if (filesBefore.Count > 0)
        {
            filesBefore.ExceptWith(await StoredFilesAsync(firmId, CancellationToken.None));

            foreach (string file in filesBefore)
            {
                await _files.DeleteAsync(file, CancellationToken.None);
            }
        }

        await _audit.RecordAsync(
            "Clear data",
            nameof(DataReset),
            firmId.Value,
            firm.Name,
            "Delete",
            [
                KeyValuePair.Create<string, object?>("Scope", scope.ToString()),
                .. removed.Select(pair => KeyValuePair.Create<string, object?>(pair.Key, pair.Value)),
            ],
            CancellationToken.None);

        return Result.Success(new DataResetResult(scope, removed));
    }

    /// <summary>What the steps are told: the firm, and what setup created for it.</summary>
    private static object[] Parameters(Firm firm) =>
    [
        new NpgsqlParameter("firm", firm.Id.Value),
        new NpgsqlParameter("kept", KeptLedgers()),
        new NpgsqlParameter("personal", PersonalKinds.Select(kind => (int)kind).ToArray()),
        new NpgsqlParameter("rates", KeptRates()),
        new NpgsqlParameter("usualRate", ChartOfAccountsTemplate.TaxRatesFor(firm.TaxRegime)[^1].Code),
    ];

    /// <summary>Every photograph of the firm's that is kept in file storage.</summary>
    private async Task<HashSet<string>> StoredFilesAsync(FirmId firmId, CancellationToken cancellationToken)
    {
        HashSet<string> files = new(StringComparer.Ordinal);

        if (!_files.IsEnabled)
        {
            return files;
        }

        const string Prefix = StoredFile.Prefix;

        files.UnionWith(await _context.ProductPhotos.AsNoTracking()
            .Where(photo => photo.FirmId == firmId && photo.Content.StartsWith(Prefix))
            .Select(photo => photo.Content)
            .ToListAsync(cancellationToken));

        files.UnionWith(await _context.ProductPhotos.AsNoTracking()
            .Where(photo => photo.FirmId == firmId && photo.Thumbnail != null && photo.Thumbnail.StartsWith(Prefix))
            .Select(photo => photo.Thumbnail!)
            .ToListAsync(cancellationToken));

        files.UnionWith(await _context.PartyPhotos.AsNoTracking()
            .Where(photo => photo.FirmId == firmId && photo.Content.StartsWith(Prefix))
            .Select(photo => photo.Content)
            .ToListAsync(cancellationToken));

        files.UnionWith(await _context.RmaPhotos.AsNoTracking()
            .Where(photo => photo.Content.StartsWith(Prefix)
                && _context.Rmas.Any(rma => rma.Id == photo.RmaId && rma.FirmId == firmId))
            .Select(photo => photo.Content)
            .ToListAsync(cancellationToken));

        return files;
    }

    /// <summary>The ledgers the chart of accounts seeded, which a reset keeps.</summary>
    /// <remarks>
    /// Those of every tax system, not only the one the firm is under now: a firm that changed
    /// from one to the other still has its first tax's heads posting to those accounts.
    /// </remarks>
    private static string[] KeptLedgers() =>
    [
        .. ChartOfAccountsTemplate.CommonLedgers.Select(ledger => ledger.Code),
        .. Enum.GetValues<TaxRegime>()
            .SelectMany(ChartOfAccountsTemplate.TaxLedgersFor)
            .Select(ledger => ledger.Code),
    ];

    /// <summary>The tax rates setup created, of every tax system as the ledgers are.</summary>
    private static string[] KeptRates() =>
    [
        .. Enum.GetValues<TaxRegime>()
            .SelectMany(ChartOfAccountsTemplate.TaxRatesFor)
            .Select(rate => rate.Code)
            .Distinct(),
    ];

    /// <summary>Removes the groups the firm added, deepest first, keeping the seeded tree.</summary>
    /// <remarks>
    /// Kept by the template's codes as well as the system flag: only the roots carry the
    /// flag, and Sundry Debtors and Sundry Creditors - children - are what customers and
    /// suppliers are created under.
    /// </remarks>
    private async Task<int> RemoveOwnGroupsAsync(FirmId firmId, CancellationToken cancellationToken)
    {
        int total = 0;

        string[] seeded =
        [
            .. ChartOfAccountsTemplate.Roots.Select(group => group.Code),
            .. ChartOfAccountsTemplate.Children.Select(group => group.Code),
        ];

        // A group the firm added can hold another it added, so the leaves go first and the
        // loop repeats until a pass removes nothing.
        while (true)
        {
            int rows = await _context.Database.ExecuteSqlRawAsync(
                """
                DELETE FROM account_groups grp
                WHERE grp.firm_id = @firm AND NOT grp.is_system_group
                  AND NOT (grp.code = ANY(@seeded))
                  AND NOT EXISTS (SELECT 1 FROM account_groups child WHERE child.parent_id = grp.id)
                  AND NOT EXISTS (SELECT 1 FROM ledgers ledger WHERE ledger.account_group_id = grp.id)
                """,
                [new NpgsqlParameter("firm", firmId.Value), new NpgsqlParameter("seeded", seeded)],
                cancellationToken);

            if (rows == 0)
            {
                return total;
            }

            total += rows;
        }
    }

    /// <summary>One statement of a reset.</summary>
    /// <param name="Sql">What it runs.</param>
    /// <param name="Kind">What it removes, as the person clearing it knows it; none where they would not.</param>
    private sealed record Step(string Sql, string? Kind = null);
}
