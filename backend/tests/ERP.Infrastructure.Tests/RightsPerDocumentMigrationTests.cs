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
/// The migration that gives existing roles the rights now checked for work they already do.
/// </summary>
/// <remarks>
/// Run as the application role, which row-level security binds, against a company set up as
/// one from before the rights were split: its roles hold the invoice's right and not the
/// return's, and its menu asks for the invoice's.
/// </remarks>
[Collection(PostgresCollection.Name)]
public sealed class RightsPerDocumentMigrationTests
{
    /// <summary>Makes a role holding exactly some rights, as a company would have made its own.</summary>
    private const string AddRole = """
        INSERT INTO roles (id, tenant_id, name, description, is_system_role, grants_all_permissions, restricts_menu, is_deleted, created_at_utc, created_by)
        VALUES (@role, @tenant, @name, '', false, @everything, false, false, now(), gen_random_uuid());
        INSERT INTO role_permissions (role_id, permission_id, tenant_id)
        SELECT @role, id, @tenant FROM permissions WHERE code = ANY (@codes);
        """;

    private const string Rights = """
        SELECT coalesce(string_agg(permission.code, ',' ORDER BY permission.code), '')
        FROM role_permissions held JOIN permissions permission ON permission.id = held.permission_id
        WHERE held.role_id = @role
        """;

    private readonly PostgresFixture _fixture;

    public RightsPerDocumentMigrationTests(PostgresFixture fixture) => _fixture = fixture;

    [Fact]
    public async Task A_role_is_given_the_rights_split_out_of_the_ones_it_holds_and_no_others()
    {
        TenantId tenant = await SeedAsync("rights-split", "RSPLIT");
        Guid counter = await RoleAsync(tenant, "Counter", "sales:invoice:view", "sales:invoice:create");
        Guid keeper = await RoleAsync(tenant, "Keeper", "inventory:stock-adjustment:view", "inventory:stock-adjustment:create");
        Guid books = await RoleAsync(tenant, "Books", "accounting:voucher:create", "platform:setting:edit");

        await RunAsync(RightsPerDocument.CarryOver);

        // Returns were taken with the invoice's right: view and create, and neither edit nor
        // delete, which this role never had. Whatever could be seen could be printed.
        (await RightsAsync(counter)).ShouldBe(
        [
            "sales:invoice:create", "sales:invoice:export", "sales:invoice:print", "sales:invoice:view",
            "sales:return:create", "sales:return:export", "sales:return:print", "sales:return:view",
        ]);

        IReadOnlyList<string> stock = await RightsAsync(keeper);
        stock.ShouldContain("sales:delivery-note:create");
        stock.ShouldContain("purchase:goods-receipt:create");
        stock.ShouldContain("manufacturing:production:create");
        stock.ShouldContain("inventory:serial-number:view");
        stock.ShouldNotContain("sales:delivery-note:delete");
        stock.ShouldNotContain("sales:invoice:view");

        IReadOnlyList<string> accounts = await RightsAsync(books);
        accounts.ShouldContain("accounting:voucher:view");
        accounts.ShouldContain("accounting:voucher:print");
        accounts.ShouldContain("printing:template:edit");
        accounts.ShouldContain("platform:financial-year:create");
        accounts.ShouldNotContain("accounting:voucher:delete");
    }

    [Fact]
    public async Task Run_again_it_changes_nothing_and_a_role_that_holds_everything_is_left_alone()
    {
        TenantId tenant = await SeedAsync("rights-twice", "RTWICE");
        Guid counter = await RoleAsync(tenant, "Counter", "sales:order:view", "sales:order:edit");
        Guid owner = await RoleAsync(tenant, "Owner", everything: true, "sales:order:view");

        await RunAsync(RightsPerDocument.CarryOver);
        IReadOnlyList<string> once = await RightsAsync(counter);
        await RunAsync(RightsPerDocument.CarryOver);

        (await RightsAsync(counter)).ShouldBe(once);
        once.ShouldContain("sales:quotation:edit");
        (await RightsAsync(owner)).ShouldBe(["sales:order:view"]);
    }

    [Fact]
    public async Task The_menu_asks_for_the_new_right_unless_the_company_chose_one_of_its_own()
    {
        TenantId tenant = await SeedAsync("rights-menu", "RMENU");

        // As it was before, but for the delivery notes, which this company put under a right
        // of its own choosing.
        await MenuAsync(tenant, "transactions.sales-returns", "sales:invoice:view");
        await MenuAsync(tenant, "reports.sales", "accounting:report:view");
        await MenuAsync(tenant, "transactions.delivery-notes", "sales:order:view");

        await RunAsync(RightsPerDocument.CarryOver);

        (await MenuAsync(tenant, "transactions.sales-returns")).ShouldBe("sales:return:view");
        (await MenuAsync(tenant, "reports.sales")).ShouldBe("sales:report:view");
        (await MenuAsync(tenant, "transactions.delivery-notes")).ShouldBe("sales:order:view");
        (await MenuAsync(tenant, "transactions.sales")).ShouldBe("sales:invoice:view");
    }

    private async Task<Guid> RoleAsync(TenantId tenant, string name, params string[] codes) =>
        await RoleAsync(tenant, name, everything: false, codes);

    private async Task<Guid> RoleAsync(TenantId tenant, string name, bool everything, params string[] codes)
    {
        Guid role = Guid.NewGuid();
        await using NpgsqlConnection connection = await OwnerAsync();
        await using NpgsqlCommand command = new(AddRole, connection);
        command.Parameters.AddWithValue("role", role);
        command.Parameters.AddWithValue("tenant", tenant.Value);
        command.Parameters.AddWithValue("name", name);
        command.Parameters.AddWithValue("everything", everything);
        command.Parameters.AddWithValue("codes", codes);
        (await command.ExecuteNonQueryAsync()).ShouldBe(1 + codes.Length);

        return role;
    }

    private async Task<IReadOnlyList<string>> RightsAsync(Guid role)
    {
        await using NpgsqlConnection connection = await OwnerAsync();
        await using NpgsqlCommand command = new(Rights, connection);
        command.Parameters.AddWithValue("role", role);

        return ((string)(await command.ExecuteScalarAsync())!).Split(',', StringSplitOptions.RemoveEmptyEntries);
    }

    private async Task MenuAsync(TenantId tenant, string code, string permission)
    {
        await using NpgsqlConnection connection = await OwnerAsync();
        await using NpgsqlCommand command = new(
            "UPDATE menu_items SET required_permission = @permission WHERE tenant_id = @tenant AND code = @code", connection);
        command.Parameters.AddWithValue("permission", permission);
        command.Parameters.AddWithValue("tenant", tenant.Value);
        command.Parameters.AddWithValue("code", code);
        (await command.ExecuteNonQueryAsync()).ShouldBe(1);
    }

    private async Task<string?> MenuAsync(TenantId tenant, string code)
    {
        await using NpgsqlConnection connection = await OwnerAsync();
        await using NpgsqlCommand command = new(
            "SELECT required_permission FROM menu_items WHERE tenant_id = @tenant AND code = @code", connection);
        command.Parameters.AddWithValue("tenant", tenant.Value);
        command.Parameters.AddWithValue("code", code);

        return (string?)await command.ExecuteScalarAsync();
    }

    private async Task<NpgsqlConnection> OwnerAsync()
    {
        NpgsqlConnection connection = new(_fixture.OwnerConnectionString);
        await connection.OpenAsync();

        return connection;
    }

    /// <summary>Runs the migration's statement as the application, under row-level security.</summary>
    private async Task RunAsync(string sql)
    {
        await using NpgsqlConnection connection = new(_fixture.ConnectionString);
        await connection.OpenAsync();
        await using NpgsqlCommand command = new(sql, connection);
        await command.ExecuteNonQueryAsync();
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
