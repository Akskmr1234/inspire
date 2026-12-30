using ERP.Application.Abstractions.Tenancy;
using ERP.Infrastructure.Persistence;
using ERP.Infrastructure.Persistence.Reporting;
using ERP.Infrastructure.Tenancy;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;

namespace ERP.Infrastructure.Tests;

/// <summary>
/// The filter that shows somebody only their own branches' documents, against PostgreSQL:
/// every one of them has to become SQL, which only a real database says.
/// </summary>
/// <remarks>What each shows and hides is in the API's tests, over whole documents.</remarks>
[Collection(PostgresCollection.Name)]
public sealed class BranchFilterTests
{
    /// <summary>What belongs to a branch, or stands in a warehouse that does.</summary>
    private static readonly string[] Held =
    [
        "BatchBalance", "Bill", "Cheque", "EditRequest", "JobCard", "PosDayClose", "PosShift", "PurchaseInvoice",
        "PurchaseOrder", "Rma", "SalesInvoice", "SalesOrder", "SerialNumber", "StockBalance", "StockDocument",
        "StockLedgerEntry", "StockTransferRequest", "Voucher",
    ];

    private readonly PostgresFixture _fixture;

    /// <summary>Initialises a new instance of the <see cref="BranchFilterTests"/> class.</summary>
    /// <param name="fixture">The shared PostgreSQL instance.</param>
    public BranchFilterTests(PostgresFixture fixture) => _fixture = fixture;

    /// <summary>Every kind of record there is a filter on is read, both held to branches and not.</summary>
    [Fact]
    public async Task Every_branch_filter_reads_from_the_database()
    {
        AmbientTenantContext scope = new();
        scope.BeginScope(TenantId.From(Guid.NewGuid()), FirmId.From(Guid.NewGuid()), BranchId.From(Guid.NewGuid()));
        await using ErpDbContext context = _fixture.CreateContext(scope);

        List<IEntityType> filtered =
        [
            .. context.Model.GetEntityTypes()
                .Where(type => type.FindDeclaredQueryFilter(ErpDbContext.BranchFilter) is not null),
        ];
        filtered.Select(type => type.ClrType.Name).Order(StringComparer.Ordinal).ShouldBe(Held);

        foreach (IEntityType type in filtered)
        {
            await ReadAsync(context, type.ClrType);
        }

        using (scope.Show([BranchId.From(Guid.NewGuid()), BranchId.From(Guid.NewGuid())]))
        {
            foreach (IEntityType type in filtered)
            {
                await ReadAsync(context, type.ClrType);
            }
        }
    }

    /// <summary>Every kind of identifier a request can carry is looked up.</summary>
    [Fact]
    public async Task Every_kind_of_record_can_be_asked_for_its_branch()
    {
        AmbientTenantContext scope = new();
        scope.BeginScope(TenantId.From(Guid.NewGuid()), FirmId.From(Guid.NewGuid()), BranchId.From(Guid.NewGuid()));
        await using ErpDbContext context = _fixture.CreateContext(scope);
        RecordBranchReader reader = new(context);

        foreach (BranchRecord kind in Enum.GetValues<BranchRecord>().Where(kind => kind != BranchRecord.Branch))
        {
            (await reader.FindAsync(kind, Guid.NewGuid(), TestContext.Current.CancellationToken)).ShouldBeNull();
        }
    }

    private static async Task ReadAsync(ErpDbContext context, Type record)
    {
        IQueryable<object> rows = (IQueryable<object>)typeof(DbContext)
            .GetMethod(nameof(DbContext.Set), Type.EmptyTypes)!
            .MakeGenericMethod(record)
            .Invoke(context, null)!;

        (await rows.AsNoTracking().ToListAsync(TestContext.Current.CancellationToken)).ShouldBeEmpty();
    }
}
