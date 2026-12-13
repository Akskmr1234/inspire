using ERP.Application.Inventory.Masters;
using ERP.Domain.Inventory;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence.Repositories;

/// <summary>Reads and writes tax rates.</summary>
public sealed class TaxSlabRepository : ITaxSlabRepository
{
    private const string PrimarySql = """
        WITH adopted AS (
            UPDATE tax_slabs SET is_primary = true, is_active = true
            WHERE id = (
                SELECT id FROM tax_slabs
                WHERE firm_id = @firm AND lower(btrim(name)) = 'primary' AND percentage = 0
                ORDER BY created_at_utc
                LIMIT 1)
              AND NOT EXISTS (SELECT 1 FROM tax_slabs WHERE firm_id = @firm AND is_primary)
            RETURNING id)
        INSERT INTO tax_slabs (
            id, tenant_id, firm_id, code, name, name_arabic, percentage, is_default, is_active,
            is_primary, created_at_utc, created_by)
        SELECT gen_random_uuid(), firm.tenant_id, firm.id,
               CASE WHEN EXISTS (SELECT 1 FROM tax_slabs WHERE firm_id = @firm AND code = @code)
                    THEN @fallbackCode ELSE @code END,
               @name, @nameArabic, 0, false, true, true,
               now(), '00000000-0000-0000-0000-00000000513e'::uuid
        FROM firms firm
        WHERE firm.id = @firm
          AND NOT EXISTS (SELECT 1 FROM adopted)
          AND NOT EXISTS (SELECT 1 FROM tax_slabs WHERE firm_id = @firm AND is_primary)
        ON CONFLICT DO NOTHING
        """;

    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="TaxSlabRepository"/> class.</summary>
    /// <param name="context">The database context.</param>
    public TaxSlabRepository(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public async Task<IReadOnlyList<TaxSlab>> ListAsync(
        FirmId firmId,
        bool includeInactive,
        CancellationToken cancellationToken = default) =>
        await _context.TaxSlabs
            .AsNoTracking()
            .Where(slab => slab.FirmId == firmId && (includeInactive || slab.IsActive))
            .OrderBy(slab => slab.Percentage)
            .ThenBy(slab => slab.Name)
            .ToListAsync(cancellationToken);

    /// <inheritdoc />
    public Task<TaxSlab?> FindAsync(TaxSlabId id, CancellationToken cancellationToken = default) =>
        _context.TaxSlabs.FirstOrDefaultAsync(slab => slab.Id == id, cancellationToken);

    /// <inheritdoc />
    public Task<TaxSlab?> FindDefaultAsync(FirmId firmId, CancellationToken cancellationToken = default) =>
        _context.TaxSlabs.FirstOrDefaultAsync(
            slab => slab.FirmId == firmId && slab.IsDefault, cancellationToken);

    /// <inheritdoc />
    public void Add(TaxSlab slab) => _context.TaxSlabs.Add(slab);

    /// <inheritdoc />
    /// <remarks>
    /// As the Primary category is: a rate somebody already called Primary is adopted,
    /// otherwise one is added at nought per cent, coded <see cref="TaxSlab.PrimaryCode"/>
    /// or, where that code is taken, <see cref="TaxSlab.FallbackPrimaryCode"/>. One
    /// statement, and a filtered unique index allows one Primary rate per firm.
    /// </remarks>
    public async Task EnsurePrimaryAsync(FirmId firmId, CancellationToken cancellationToken = default) =>
        await _context.Database.ExecuteSqlRawAsync(
            PrimarySql,
            [
                new Npgsql.NpgsqlParameter("firm", firmId.Value),
                new Npgsql.NpgsqlParameter("code", TaxSlab.PrimaryCode),
                new Npgsql.NpgsqlParameter("fallbackCode", TaxSlab.FallbackPrimaryCode),
                new Npgsql.NpgsqlParameter("name", TaxSlab.PrimaryName),
                new Npgsql.NpgsqlParameter("nameArabic", "رئيسي"),
            ],
            cancellationToken);
}
