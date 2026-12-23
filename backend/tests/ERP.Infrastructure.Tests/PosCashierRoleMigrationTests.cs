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
/// The migration that gives every company the POS Cashier role, for installations that
/// seeded once and then turned seeding off.
/// </summary>
/// <remarks>
/// Run as the application role, which row-level security binds: a migration that forgot
/// to act tenant by tenant would add nothing there.
/// </remarks>
[Collection(PostgresCollection.Name)]
public sealed class PosCashierRoleMigrationTests
{
    private const string Forget = """
        DELETE FROM role_menus WHERE role_id IN (SELECT id FROM roles WHERE tenant_id = @tenant AND name = 'POS Cashier');
        DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE tenant_id = @tenant AND name = 'POS Cashier');
        DELETE FROM roles WHERE tenant_id = @tenant AND name = 'POS Cashier';
        """;

    private const string Describe = """
        SELECT role.restricts_menu,
               role.is_system_role,
               (SELECT string_agg(permission.code, ',' ORDER BY permission.code)
                FROM role_permissions held JOIN permissions permission ON permission.id = held.permission_id
                WHERE held.role_id = role.id),
               (SELECT string_agg(menu.menu_code, ',') FROM role_menus menu WHERE menu.role_id = role.id),
               (SELECT count(*) FROM roles same WHERE same.tenant_id = role.tenant_id AND same.name = role.name)
        FROM roles role
        WHERE role.tenant_id = @tenant AND role.name = 'POS Cashier'
        """;

    /// <summary>What the migration gives. Refunds came later, by one that follows it.</summary>
    private const string FirstRights =
        "accounting:ledger:view,inventory:batch:view,inventory:product:view,inventory:serial-number:view,"
        + "inventory:warehouse:view,sales:customer:view,sales:invoice:create,sales:invoice:print,"
        + "sales:invoice:view,sales:pos:create,sales:pos:view";

    /// <summary>
    /// What a new company's cashier is seeded with: refunds as well, and no right over batches,
    /// which are read by whoever sells from them.
    /// </summary>
    private const string SeededRights =
        "accounting:ledger:view,inventory:product:view,inventory:serial-number:view,"
        + "inventory:warehouse:view,sales:customer:view,sales:invoice:create,sales:invoice:print,"
        + "sales:invoice:view,sales:pos:create,sales:pos:view,"
        + "sales:return:create,sales:return:print,sales:return:view";

    private readonly PostgresFixture _fixture;

    public PosCashierRoleMigrationTests(PostgresFixture fixture) => _fixture = fixture;

    [Fact]
    public async Task A_new_company_is_seeded_with_the_role()
    {
        TenantId tenant = await SeedAsync("pos-seeded", "POSSEED");

        Description role = (await DescribeAsync(tenant))!;
        role.Rights.ShouldBe(SeededRights);
        role.Menus.ShouldBe("transactions.pos");
        role.RestrictsMenu.ShouldBeTrue();
        role.IsSystemRole.ShouldBeTrue();
    }

    [Fact]
    public async Task A_company_without_the_role_is_given_it_once()
    {
        TenantId tenant = await SeedAsync("pos-later", "POSLATER");
        await RunAsync(Forget, tenant);
        (await DescribeAsync(tenant)).ShouldBeNull();

        await RunAsync(PosCashierRole.Add, null);

        Description role = (await DescribeAsync(tenant))!;
        role.Rights.ShouldBe(FirstRights);
        role.Menus.ShouldBe("transactions.pos");
        role.RestrictsMenu.ShouldBeTrue();

        // Run again, as a migration that half-ran would be: still the one role.
        await RunAsync(PosCashierRole.Add, null);
        (await DescribeAsync(tenant))!.Count.ShouldBe(1);

        // The later one brings it to what a new company's cashier has: refunds too.
        await RunAsync(RightsPerDocument.CarryOver, null);
        string[] rights = (await DescribeAsync(tenant))!.Rights.Split(',');
        SeededRights.Split(',').Where(code => !rights.Contains(code)).ShouldBeEmpty();
    }

    [Fact]
    public async Task A_company_that_changed_its_role_keeps_it_as_it_is()
    {
        TenantId tenant = await SeedAsync("pos-changed", "POSCHANGE");
        await RunAsync(
            """
            DELETE FROM role_permissions
            WHERE role_id IN (SELECT id FROM roles WHERE tenant_id = @tenant AND name = 'POS Cashier')
              AND permission_id IN (SELECT id FROM permissions WHERE code = 'sales:invoice:print');
            """,
            tenant);

        await RunAsync(PosCashierRole.Add, null);

        (await DescribeAsync(tenant))!.Rights.ShouldNotContain("sales:invoice:print");
    }

    private sealed record Description(bool RestrictsMenu, bool IsSystemRole, string Rights, string Menus, long Count);

    /// <summary>Runs a statement: the migration's as the application, under row-level security; any other as the owner.</summary>
    private async Task RunAsync(string sql, TenantId? tenant)
    {
        await using NpgsqlConnection connection =
            new(tenant is null ? _fixture.ConnectionString : _fixture.OwnerConnectionString);
        await connection.OpenAsync();

        await using NpgsqlCommand command = new(sql, connection);
        if (tenant is { } id)
        {
            command.Parameters.AddWithValue("tenant", id.Value);
        }

        await command.ExecuteNonQueryAsync();
    }

    /// <summary>Reads the company's POS Cashier back as the owner; null where it has none.</summary>
    private async Task<Description?> DescribeAsync(TenantId tenant)
    {
        await using NpgsqlConnection connection = new(_fixture.OwnerConnectionString);
        await connection.OpenAsync();

        await using NpgsqlCommand command = new(Describe, connection);
        command.Parameters.AddWithValue("tenant", tenant.Value);

        await using NpgsqlDataReader reader = await command.ExecuteReaderAsync();

        if (!await reader.ReadAsync())
        {
            return null;
        }

        string Text(int column) => reader.IsDBNull(column) ? string.Empty : reader.GetString(column);

        return new Description(reader.GetBoolean(0), reader.GetBoolean(1), Text(2), Text(3), reader.GetInt64(4));
    }

    private async Task<TenantId> SeedAsync(string tenantCode, string firmCode)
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

        return (await context.Tenants.FirstAsync(t => t.Code == tenantCode)).Id;
    }
}
