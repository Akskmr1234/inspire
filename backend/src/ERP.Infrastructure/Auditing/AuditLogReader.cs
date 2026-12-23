using System.Text.Json;
using ERP.Application.Platform.Audit;
using ERP.Infrastructure.Persistence;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace ERP.Infrastructure.Auditing;

/// <summary>Reads the audit trail from its own database.</summary>
/// <remarks>
/// The trail keeps identifiers, because a name can change and an identifier cannot. What
/// they are called is looked up when an entry is opened: in the firm's books, in the
/// configuration database, and - for what has gone since - in the trail itself.
/// </remarks>
public sealed class AuditLogReader : IAuditLogReader
{
    /// <summary>What the records in a firm's books are called.</summary>
    private static readonly string BookNames = string.Join(
        " UNION ALL ",
        Coded("ledgers", "name"),
        Coded("products", "description"),
        Coded("warehouses", "name"),
        Coded("units_of_measure", "name"),
        Coded("categories", "name"),
        Coded("brands", "name"),
        Coded("tax_slabs", "name"),
        Coded("account_groups", "name"),
        Coded("countries", "name"),
        Coded("regions", "name"),
        Called("territories", "name"),
        Called("financial_years", "code"),
        Called("batches", "number"),
        Called("cheques", "cheque_number"),
        Called("vouchers", "number"),
        Called("sales_invoices", "number"),
        Called("sales_returns", "number"),
        Called("sales_orders", "number"),
        Called("purchase_invoices", "number"),
        Called("purchase_returns", "number"),
        Called("purchase_orders", "number"),
        Called("stock_documents", "number"),
        Called("stock_transfer_requests", "number"),
        Called("job_cards", "number"),
        Called("rmas", "number"));

    /// <summary>What the records of the configuration database are called.</summary>
    private static readonly string ConfigurationNames = string.Join(
        " UNION ALL ",
        Coded("firms", "name"),
        Coded("branches", "name"),
        Called("users", "user_name"),
        Called("roles", "name"),
        // Permissions are the same for every tenant, and named by their code.
        "SELECT id AS \"Id\", code AS \"Name\" FROM permissions WHERE id = ANY(@ids)");

    private readonly IDbContextFactory<AuditDbContext> _audit;
    private readonly AuditStore _store;
    private readonly ErpDbContext _books;
    private readonly ConfigurationDbContext _configuration;

    /// <summary>Initialises a new instance of the <see cref="AuditLogReader"/> class.</summary>
    /// <param name="audit">Opens the audit database.</param>
    /// <param name="store">Where the trail is kept.</param>
    /// <param name="books">The books of the firm in session.</param>
    /// <param name="configuration">The configuration database.</param>
    public AuditLogReader(
        IDbContextFactory<AuditDbContext> audit,
        AuditStore store,
        ErpDbContext books,
        ConfigurationDbContext configuration)
    {
        _audit = audit;
        _store = store;
        _books = books;
        _configuration = configuration;
    }

    /// <inheritdoc />
    public async Task<AuditLogPage> ListAsync(
        TenantId tenantId,
        FirmId? firmId,
        ListAuditLogQuery query,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(query);

        await using AuditDbContext audit = await _audit.CreateDbContextAsync(cancellationToken);

        IQueryable<AuditEntry> entries = Visible(audit, tenantId, firmId);

        if (!string.IsNullOrWhiteSpace(query.Module))
        {
            entries = entries.Where(entry => entry.Module == query.Module);
        }

        if (query.UserId is { } user)
        {
            entries = entries.Where(entry => entry.UserId == user);
        }

        if (!string.IsNullOrWhiteSpace(query.Action))
        {
            entries = entries.Where(entry => entry.Action == query.Action);
        }

        if (query.From?.ToUniversalTime() is { } start)
        {
            entries = entries.Where(entry => entry.OccurredAtUtc >= start);
        }

        if (query.Until?.ToUniversalTime() is { } end)
        {
            entries = entries.Where(entry => entry.OccurredAtUtc < end);
        }

        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            string term = $"%{query.Search.Trim()}%";

            entries = entries.Where(entry =>
                (entry.RecordLabel != null && EF.Functions.ILike(entry.RecordLabel, term))
                || EF.Functions.ILike(entry.RecordId, term)
                || EF.Functions.ILike(entry.UserName, term));
        }

        int total = await entries.CountAsync(cancellationToken);

        List<AuditLogEntry> page = await entries
            .OrderByDescending(entry => entry.OccurredAtUtc)
            .ThenByDescending(entry => entry.Id)
            .Skip((query.Page - 1) * query.PageSize)
            .Take(query.PageSize)
            .Select(entry => new AuditLogEntry(
                entry.Id,
                entry.OccurredAtUtc,
                entry.UserId,
                entry.UserName,
                entry.Module,
                entry.EntityType,
                entry.RecordId,
                entry.RecordLabel,
                entry.Action,
                entry.OldValues,
                entry.NewValues,
                entry.BatchId))
            .ToListAsync(cancellationToken);

        return new AuditLogPage(page, query.Page, query.PageSize, total);
    }

    /// <inheritdoc />
    public async Task<IReadOnlyDictionary<Guid, string>?> NamesAsync(
        TenantId tenantId,
        FirmId? firmId,
        Guid entryId,
        CancellationToken cancellationToken = default)
    {
        await using AuditDbContext audit = await _audit.CreateDbContextAsync(cancellationToken);

        AuditEntry? entry = await Visible(audit, tenantId, firmId)
            .FirstOrDefaultAsync(row => row.Id == entryId, cancellationToken);

        if (entry is null)
        {
            return null;
        }

        Guid[] mentioned = Mentioned(entry);
        Dictionary<Guid, string> names = [];

        await AddNamesAsync(names, _books, BookNames, tenantId, mentioned, cancellationToken);
        await AddNamesAsync(names, _configuration, ConfigurationNames, tenantId, mentioned, cancellationToken);
        await AddRememberedAsync(names, audit, tenantId, mentioned, cancellationToken);

        return names;
    }

    /// <inheritdoc />
    public async Task<AuditLogFilters> FiltersAsync(TenantId tenantId, CancellationToken cancellationToken = default)
    {
        await using AuditDbContext audit = await _audit.CreateDbContextAsync(cancellationToken);

        Guid tenant = tenantId.Value;

        List<string> modules = await audit.Entries
            .Where(entry => entry.TenantId == tenant)
            .Select(entry => entry.Module)
            .Distinct()
            .OrderBy(module => module)
            .ToListAsync(cancellationToken);

        List<AuditLogUser> users = await audit.Entries
            .Where(entry => entry.TenantId == tenant)
            .GroupBy(entry => entry.UserId)
            .Select(group => new AuditLogUser(group.Key, group.Max(entry => entry.UserName)!))
            .ToListAsync(cancellationToken);

        return new AuditLogFilters(
            modules,
            [.. users.OrderBy(user => user.UserName, StringComparer.OrdinalIgnoreCase)],
            _store.IsSeparate);
    }

    /// <summary>The entries a firm may read: its own, and those tied to no firm.</summary>
    private static IQueryable<AuditEntry> Visible(AuditDbContext audit, TenantId tenantId, FirmId? firmId)
    {
        Guid tenant = tenantId.Value;
        Guid? firm = firmId?.Value;

        return audit.Entries
            .AsNoTracking()
            .Where(entry => entry.TenantId == tenant && (firm == null || entry.FirmId == null || entry.FirmId == firm));
    }

    private static string Coded(string table, string name) =>
        $"""
        SELECT id AS "Id",
               CASE WHEN lower(code) = lower({name}) THEN {name} ELSE code || ' {AuditTrail.NameSeparator} ' || {name} END AS "Name"
        FROM {table} WHERE tenant_id = @tenant AND id = ANY(@ids)
        """;

    private static string Called(string table, string name) =>
        $"""SELECT id AS "Id", {name} AS "Name" FROM {table} WHERE tenant_id = @tenant AND id = ANY(@ids)""";

    /// <summary>Every identifier in an entry's values, and the record's own.</summary>
    private static Guid[] Mentioned(AuditEntry entry)
    {
        HashSet<Guid> found = [];

        if (Guid.TryParse(entry.RecordId, out Guid record))
        {
            found.Add(record);
        }

        foreach (string values in new[] { entry.OldValues, entry.NewValues }.OfType<string>())
        {
            using JsonDocument document = JsonDocument.Parse(values);
            Collect(document.RootElement, found);
        }

        return [.. found];
    }

    private static void Collect(JsonElement value, HashSet<Guid> found)
    {
        switch (value.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (JsonProperty property in value.EnumerateObject())
                {
                    // A setting kept for each branch or customer has them in its name.
                    found.UnionWith(property.Name.Split('.')
                        .Select(part => Guid.TryParse(part, out Guid id) ? id : Guid.Empty)
                        .Where(id => id != Guid.Empty));

                    Collect(property.Value, found);
                }

                break;
            case JsonValueKind.Array:
                foreach (JsonElement item in value.EnumerateArray())
                {
                    Collect(item, found);
                }

                break;
            case JsonValueKind.String when value.TryGetGuid(out Guid id):
                found.Add(id);
                break;
            default:
                break;
        }
    }

    private static async Task AddNamesAsync(
        Dictionary<Guid, string> names,
        ErpDbContext context,
        string query,
        TenantId tenantId,
        Guid[] ids,
        CancellationToken cancellationToken)
    {
        List<NamedRecord> found = await context.Database
            .SqlQueryRaw<NamedRecord>(
                query,
                new NpgsqlParameter("tenant", tenantId.Value),
                new NpgsqlParameter("ids", ids))
            .ToListAsync(cancellationToken);

        foreach (NamedRecord record in found)
        {
            names[record.Id] = record.Name;
        }
    }

    /// <summary>Adds what has gone since by the last name the trail has for it.</summary>
    private static async Task AddRememberedAsync(
        Dictionary<Guid, string> names,
        AuditDbContext audit,
        TenantId tenantId,
        Guid[] ids,
        CancellationToken cancellationToken)
    {
        List<string> gone = [.. ids.Where(id => !names.ContainsKey(id)).Select(id => id.ToString())];

        if (gone.Count == 0)
        {
            return;
        }

        Guid tenant = tenantId.Value;

        var remembered = await audit.Entries
            .AsNoTracking()
            .Where(row => row.TenantId == tenant && gone.Contains(row.RecordId) && row.RecordLabel != null)
            .OrderBy(row => row.OccurredAtUtc)
            .Select(row => new { row.RecordId, row.RecordLabel })
            .ToListAsync(cancellationToken);

        foreach (var row in remembered)
        {
            names[Guid.Parse(row.RecordId)] = row.RecordLabel!;
        }
    }

    /// <summary>A record as the lookups return it.</summary>
    /// <param name="Id">The record.</param>
    /// <param name="Name">What it is called.</param>
    private sealed record NamedRecord(Guid Id, string Name);
}
