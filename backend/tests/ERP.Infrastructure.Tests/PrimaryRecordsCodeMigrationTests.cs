using ERP.Application.Abstractions.Security;
using ERP.Domain.Taxation;
using ERP.Domain.Tenancy;
using ERP.Infrastructure.Persistence;
using ERP.Infrastructure.Persistence.Migrations;
using ERP.Infrastructure.Persistence.Seeding;
using ERP.Infrastructure.Tenancy;
using ERP.Infrastructure.Time;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Npgsql;

namespace ERP.Infrastructure.Tests;

/// <summary>
/// The migration that recodes every firm's Primary category, brand and warehouse from
/// PRIMARY to 10001.
/// </summary>
/// <remarks>
/// Run as the application role, which row-level security binds: a migration that forgot
/// to act tenant by tenant would reach no rows there, and this would see PRIMARY still.
/// </remarks>
[Collection(PostgresCollection.Name)]
public sealed class PrimaryRecordsCodeMigrationTests
{
    private const string PlantCategory = """
        INSERT INTO categories (id, tenant_id, firm_id, code, name, is_active, is_primary, created_at_utc, created_by)
        VALUES (@id, @tenant, @firm, @code, @name, true, @primary, now(), '00000000-0000-0000-0000-00000000513e')
        """;

    private const string PlantBrand = """
        INSERT INTO brands (id, tenant_id, firm_id, code, name, is_active, is_primary, created_at_utc, created_by)
        VALUES (@id, @tenant, @firm, @code, @name, true, @primary, now(), '00000000-0000-0000-0000-00000000513e')
        """;

    private const string PlantWarehouse = """
        INSERT INTO warehouses (id, tenant_id, firm_id, code, name, is_default, is_active, is_transit, created_at_utc, created_by)
        VALUES (@id, @tenant, @firm, @code, @name, false, true, false, now(), '00000000-0000-0000-0000-00000000513e')
        """;

    private const string ReadCode = """
        SELECT code FROM categories WHERE id = @id
        UNION ALL SELECT code FROM brands WHERE id = @id
        UNION ALL SELECT code FROM warehouses WHERE id = @id
        """;

    private readonly PostgresFixture _fixture;

    public PrimaryRecordsCodeMigrationTests(PostgresFixture fixture) => _fixture = fixture;

    [Fact]
    public async Task Primary_records_coded_PRIMARY_become_10001()
    {
        (TenantId tenant, FirmId firm) = await SeedAsync("primary-recode", "RECODE");

        Guid category = await PlantAsync(PlantCategory, tenant, firm, "PRIMARY", primary: true);
        Guid brand = await PlantAsync(PlantBrand, tenant, firm, "PRIMARY", primary: true);
        Guid warehouse = await PlantAsync(PlantWarehouse, tenant, firm, "PRIMARY", primary: true);
        Guid other = await PlantAsync(PlantCategory, tenant, firm, "10000", primary: false);

        await RecodeAsync();

        (await CodeOfAsync(category)).ShouldBe("10001");
        (await CodeOfAsync(brand)).ShouldBe("10001");
        (await CodeOfAsync(warehouse)).ShouldBe("10001");
        (await CodeOfAsync(other)).ShouldBe("10000");

        // Run again, as a migration that half-ran would be: nothing more changes.
        await RecodeAsync();
        (await CodeOfAsync(category)).ShouldBe("10001");
    }

    [Fact]
    public async Task A_firm_whose_10001_is_taken_keeps_both_records_as_they_are()
    {
        (TenantId tenant, FirmId firm) = await SeedAsync("primary-taken", "TAKEN");

        // Somebody's category and warehouse already hold 10001; its brands do not.
        Guid category = await PlantAsync(PlantCategory, tenant, firm, "PRIMARY", primary: true);
        Guid holder = await PlantAsync(PlantCategory, tenant, firm, "10001", primary: false);
        Guid warehouse = await PlantAsync(PlantWarehouse, tenant, firm, "PRIMARY", primary: true);
        Guid warehouseHolder = await PlantAsync(PlantWarehouse, tenant, firm, "10001", primary: false);
        Guid brand = await PlantAsync(PlantBrand, tenant, firm, "PRIMARY", primary: true);

        await RecodeAsync();

        (await CodeOfAsync(category)).ShouldBe("PRIMARY");
        (await CodeOfAsync(holder)).ShouldBe("10001");
        (await CodeOfAsync(warehouse)).ShouldBe("PRIMARY");
        (await CodeOfAsync(warehouseHolder)).ShouldBe("10001");
        (await CodeOfAsync(brand)).ShouldBe("10001");
    }

    /// <summary>Runs the migration's statement as the application, under row-level security.</summary>
    private async Task RecodeAsync()
    {
        await using NpgsqlConnection connection = new(_fixture.ConnectionString);
        await connection.OpenAsync();

        await using NpgsqlCommand command = new(PrimaryRecordsCode10001.Recode, connection);
        await command.ExecuteNonQueryAsync();
    }

    /// <summary>Adds a record as the owner, past row-level security, and returns its id.</summary>
    private async Task<Guid> PlantAsync(string sql, TenantId tenant, FirmId firm, string code, bool primary)
    {
        Guid id = Guid.NewGuid();

        await using NpgsqlConnection connection = new(_fixture.OwnerConnectionString);
        await connection.OpenAsync();

        await using NpgsqlCommand command = new(sql, connection);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("tenant", tenant.Value);
        command.Parameters.AddWithValue("firm", firm.Value);
        command.Parameters.AddWithValue("code", code);
        command.Parameters.AddWithValue("name", primary ? "Primary" : $"Holds {code}");

        // A warehouse has no Primary flag: the Primary one is known by its code alone.
        if (sql != PlantWarehouse)
        {
            command.Parameters.AddWithValue("primary", primary);
        }

        await command.ExecuteNonQueryAsync();

        return id;
    }

    /// <summary>Reads a record's code back as the owner.</summary>
    private async Task<string?> CodeOfAsync(Guid id)
    {
        await using NpgsqlConnection connection = new(_fixture.OwnerConnectionString);
        await connection.OpenAsync();

        await using NpgsqlCommand command = new(ReadCode, connection);
        command.Parameters.AddWithValue("id", id);

        return (string?)await command.ExecuteScalarAsync();
    }

    private async Task<(TenantId Tenant, FirmId Firm)> SeedAsync(string tenantCode, string firmCode)
    {
        AmbientTenantContext tenantContext = new();

        IPasswordHasher hasher = Substitute.For<IPasswordHasher>();
        hasher.Hash(Arg.Any<string>()).Returns("hashed");

        SeedOptions options = new()
        {
            TenantCode = tenantCode,
            TenantName = tenantCode,
            FirmCode = firmCode,
            FirmName = firmCode,
            BaseCurrency = "QAR",
            TaxRegime = TaxRegime.GccVat,
            TimeZoneId = "Asia/Qatar",
            AdministratorUserName = $"{tenantCode}-admin",
            AdministratorEmail = $"{tenantCode}@inspire.local",
            AdministratorPassword = "Seed-Pw-1",
        };

        await using ErpDbContext context = _fixture.CreateContext(tenantContext);

        await using ConfigurationDbContext configuration = _fixture.CreateConfigurationContext(tenantContext);
        DatabaseSeeder seeder = new(
            context,
            configuration,
            tenantContext,
            hasher,
            new SystemClock(),
            Options.Create(options),
            NullLogger<DatabaseSeeder>.Instance);

        Result<SeedSummary> summary = await seeder.SeedAsync();

        summary.IsSuccess.ShouldBeTrue(summary.IsFailure ? summary.Error.Description : null);

        Tenant tenant = await context.Tenants.FirstAsync(t => t.Code == tenantCode);

        using IDisposable scope = tenantContext.BeginScope(tenant.Id);

        Firm firm = await context.Firms.FirstAsync(f => f.Code == firmCode);

        return (tenant.Id, firm.Id);
    }
}
