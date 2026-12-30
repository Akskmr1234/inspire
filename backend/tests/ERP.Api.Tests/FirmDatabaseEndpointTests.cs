using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Platform.Dashboards;
using ERP.Application.Platform.Firms;
using ERP.Infrastructure.Persistence;
using ERP.Infrastructure.Tenancy;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace ERP.Api.Tests;

/// <summary>A firm with a database of its own: its books there, its users still in the configuration database.</summary>
[Collection(ApiCollection.Name)]
public sealed class FirmDatabaseEndpointTests
{
    private const string Firms = "/api/v1/platform/firms";

    private readonly ApiFactory _factory;

    public FirmDatabaseEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_firm_given_its_own_database_reads_its_books_there_and_back_again_when_taken_away()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        Guid firmId = await AddFirmAsync(admin, tag);

        HttpClient inFirm = await _factory.CreateAuthenticatedClientAsync();
        inFirm.DefaultRequestHeaders.Add("X-Erp-Firm", firmId.ToString());

        // Set up in the configuration database: a chart of accounts was seeded.
        (await CountLedgersAsync(inFirm)).ShouldBeGreaterThan(0);

        // A database holding the firm and nothing else of its books yet.
        string database = $"firm_{tag.ToLowerInvariant()}";
        await CreateFirmDatabaseAsync(database, firmId);
        NpgsqlConnectionStringBuilder server = new(_factory.DatabaseConnectionString);

        HttpResponseMessage moved = await admin.PutAsJsonAsync(
            $"{Firms}/{firmId}/database",
            new SaveFirmDatabaseRequest(server.Host!, server.Port, database, server.Username!, server.Password!));
        moved.StatusCode.ShouldBe(HttpStatusCode.OK, await moved.Content.ReadAsStringAsync());

        FirmDatabaseView view = (await admin.GetFromJsonAsync<FirmDatabaseView>($"{Firms}/{firmId}/database"))!;
        view.HasOwnDatabase.ShouldBeTrue();
        view.Database.ShouldBe(database);

        // Its books are now read from its own database, which has no ledgers; signing in,
        // its users and its permissions still come from the configuration database.
        (await CountLedgersAsync(inFirm)).ShouldBe(0);
        HttpClient freshSignIn = await _factory.CreateAuthenticatedClientAsync();
        freshSignIn.DefaultRequestHeaders.Add("X-Erp-Firm", firmId.ToString());
        (await CountLedgersAsync(freshSignIn)).ShouldBe(0);

        // The password is stored, never shown, and not in plain text.
        string stored = await StoredPasswordAsync(firmId);
        stored.ShouldNotContain(server.Password!);
        (await moved.Content.ReadFromJsonAsync<JsonElement>()).TryGetProperty("password", out _).ShouldBeFalse();

        // Taken away, the books are read from the configuration database again.
        (await admin.DeleteAsync($"{Firms}/{firmId}/database")).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await CountLedgersAsync(inFirm)).ShouldBeGreaterThan(0);
    }

    [Fact]
    public async Task A_database_that_does_not_hold_the_firm_is_refused()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        Guid firmId = await AddFirmAsync(admin);
        NpgsqlConnectionStringBuilder server = new(_factory.DatabaseConnectionString);

        // The server's maintenance database: reachable, but no Inspire tables.
        HttpResponseMessage refused = await admin.PutAsJsonAsync(
            $"{Firms}/{firmId}/database",
            new SaveFirmDatabaseRequest(server.Host!, server.Port, "postgres", server.Username!, server.Password!));

        refused.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await admin.GetFromJsonAsync<FirmDatabaseView>($"{Firms}/{firmId}/database"))!
            .HasOwnDatabase.ShouldBeFalse();

        HttpResponseMessage wrongPassword = await admin.PutAsJsonAsync(
            $"{Firms}/{firmId}/database",
            new SaveFirmDatabaseRequest(server.Host!, server.Port, server.Database!, server.Username!, "not-the-password"));

        wrongPassword.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
    }

    [Fact]
    public async Task A_new_firm_gets_a_schema_of_its_own_in_the_customers_database_by_default()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();

        HttpResponseMessage added = await admin.PostAsJsonAsync(Firms, new
        {
            Code = $"FS{tag}",
            Name = $"Firm schema {tag}",
            BaseCurrency = "SAR",
        });
        added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());
        Guid firmId = (await added.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("firmId").GetGuid();

        FirmDatabaseView view = (await admin.GetFromJsonAsync<FirmDatabaseView>($"{Firms}/{firmId}/database"))!;
        view.HasOwnDatabase.ShouldBeTrue();
        string configuration = new NpgsqlConnectionStringBuilder(_factory.DatabaseConnectionString).Database!;
        view.Database.ShouldBe($"{configuration}_{ApiFactory.TenantCode}".ToLowerInvariant());

        // Set up in its schema: a chart of accounts there, and none in the configuration database.
        HttpClient inFirm = await _factory.CreateAuthenticatedClientAsync();
        inFirm.DefaultRequestHeaders.Add("X-Erp-Firm", firmId.ToString());
        (await CountLedgersAsync(inFirm)).ShouldBeGreaterThan(0);

        string schema = $"firm_fs{tag.ToLowerInvariant()}";
        (await CountAsync(view.Database!, $"SELECT count(*) FROM \"{schema}\".ledgers WHERE firm_id = @firm", firmId))
            .ShouldBeGreaterThan(0);
        (await CountAsync(configuration, "SELECT count(*) FROM ledgers WHERE firm_id = @firm", firmId)).ShouldBe(0);

        // A branch added later reaches the copy its books refer to.
        HttpResponseMessage branch = await admin.PostAsJsonAsync("/api/v1/platform/branches", new
        {
            Code = $"B{tag}",
            Name = $"Branch {tag}",
            FirmId = firmId,
        });
        branch.StatusCode.ShouldBe(HttpStatusCode.Created, await branch.Content.ReadAsStringAsync());
        (await CountAsync(view.Database!, $"SELECT count(*) FROM \"{schema}\".branches WHERE firm_id = @firm", firmId))
            .ShouldBe(2);
    }

    [Fact]
    public async Task A_firm_whose_books_cannot_be_opened_is_taken_back_and_can_be_added_again()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        object firm = new { Code = $"FX{tag}", Name = $"Firm taken back {tag}", BaseCurrency = "KWD" };

        // Something of the same name already stands where one of its tables goes.
        string schema = $"firm_fx{tag.ToLowerInvariant()}";
        string customers = $"{new NpgsqlConnectionStringBuilder(_factory.DatabaseConnectionString).Database}_{ApiFactory.TenantCode}"
            .ToLowerInvariant();
        await EnsureDatabaseAsync(customers);
        await RunAsync(customers, $"CREATE SCHEMA \"{schema}\"; CREATE TABLE \"{schema}\".ledgers (id uuid)");

        (await admin.PostAsJsonAsync(Firms, firm)).StatusCode.ShouldBe(HttpStatusCode.InternalServerError);
        (await admin.GetFromJsonAsync<JsonElement>(Firms)).EnumerateArray()
            .ShouldNotContain(listed => listed.GetProperty("code").GetString() == $"FX{tag}");

        // Put right, the same firm is added as though nothing had happened.
        await RunAsync(customers, $"DROP SCHEMA \"{schema}\" CASCADE");
        HttpResponseMessage added = await admin.PostAsJsonAsync(Firms, firm);
        added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());

        HttpClient inFirm = await _factory.CreateAuthenticatedClientAsync();
        inFirm.DefaultRequestHeaders.Add(
            "X-Erp-Firm",
            (await added.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("firmId").GetGuid().ToString());
        (await CountLedgersAsync(inFirm)).ShouldBeGreaterThan(0);
    }

    [Fact]
    public async Task A_firm_may_be_given_a_database_of_its_own_instead()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        Guid firmId = await AddFirmAsync(admin, tag, FirmStorage.Database);

        FirmDatabaseView view = (await admin.GetFromJsonAsync<FirmDatabaseView>($"{Firms}/{firmId}/database"))!;
        string configuration = new NpgsqlConnectionStringBuilder(_factory.DatabaseConnectionString).Database!;
        view.Database.ShouldBe($"{configuration}_{ApiFactory.TenantCode}_fd{tag}".ToLowerInvariant());

        (await CountAsync(view.Database!, "SELECT count(*) FROM ledgers WHERE firm_id = @firm", firmId))
            .ShouldBeGreaterThan(0);
    }

    [Fact]
    public async Task A_firm_with_a_store_of_its_own_shows_its_dashboard_to_the_roles_it_is_for()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        Guid firmId = await AddFirmAsync(admin, tag, FirmStorage.Schema);
        FirmDatabaseView view = (await admin.GetFromJsonAsync<FirmDatabaseView>($"{Firms}/{firmId}/database"))!;
        HttpClient inFirm = await _factory.CreateAuthenticatedClientAsync();
        inFirm.DefaultRequestHeaders.Add("X-Erp-Firm", firmId.ToString());

        (await ShownAsync()).ShouldNotBeEmpty("a new firm's dashboard is there from the start");

        // As such a firm was left before: its dashboard given to nobody.
        await RunAsync(view.Database!, $"DELETE FROM \"firm_fd{tag.ToLowerInvariant()}\".dashboard_roles");
        (await ShownAsync()).ShouldBeEmpty();

        // Put right when the server next starts, which brings every firm's store up to date.
        await _factory.WithServiceAsync<FirmStoreProvisioner>(stores => stores.MigrateAllAsync());
        (await ShownAsync()).ShouldNotBeEmpty();

        async Task<IReadOnlyList<DashboardView>> ShownAsync() =>
            (await inFirm.GetFromJsonAsync<DashboardsResponse>("/api/v1/dashboards"))!.Dashboards;
    }

    private async Task<long> CountAsync(string database, string sql, Guid firmId)
    {
        string connectionString = new NpgsqlConnectionStringBuilder(_factory.DatabaseConnectionString) { Database = database }
            .ConnectionString;
        await using NpgsqlConnection connection = new(connectionString);
        await connection.OpenAsync();
        await using NpgsqlCommand command = connection.CreateCommand();
        command.CommandText = sql;
        command.Parameters.AddWithValue("firm", firmId);

        return (long)(await command.ExecuteScalarAsync())!;
    }

    /// <summary>Adds a firm of its own, so moving it disturbs no other test.</summary>
    private static async Task<Guid> AddFirmAsync(
        HttpClient admin,
        string? tag = null,
        FirmStorage storage = FirmStorage.Shared)
    {
        tag ??= Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();

        HttpResponseMessage added = await admin.PostAsJsonAsync(Firms, new
        {
            Code = $"FD{tag}",
            Name = $"Firm database {tag}",
            BaseCurrency = "SAR",
            Storage = storage,
        });
        added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());

        return (await added.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("firmId").GetGuid();
    }

    private static async Task<int> CountLedgersAsync(HttpClient client)
    {
        HttpResponseMessage response = await client.GetAsync("/api/v1/accounting/ledgers");
        response.StatusCode.ShouldBe(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());

        JsonElement body = await response.Content.ReadFromJsonAsync<JsonElement>();

        return body.ValueKind == JsonValueKind.Array
            ? body.GetArrayLength()
            : body.GetProperty("items").GetArrayLength();
    }

    /// <summary>Creates a database with Inspire's schema, holding the firm's tenant, firm and branches.</summary>
    private async Task CreateFirmDatabaseAsync(string database, Guid firmId)
    {
        await using (NpgsqlConnection server = new(_factory.DatabaseConnectionString))
        {
            await server.OpenAsync();
            await using NpgsqlCommand create = server.CreateCommand();
            create.CommandText = $"CREATE DATABASE \"{database}\"";
            await create.ExecuteNonQueryAsync();
        }

        string target = new NpgsqlConnectionStringBuilder(_factory.DatabaseConnectionString) { Database = database }
            .ConnectionString;

        await _factory.WithServiceAsync<ITenantContext>(async tenantContext =>
        {
            DbContextOptions<ErpDbContext> options = new DbContextOptionsBuilder<ErpDbContext>()
                .UseNpgsql(target, npgsql => npgsql.MigrationsAssembly(typeof(ErpDbContext).Assembly.FullName))
                .Options;
            await using ErpDbContext context = new(options, tenantContext);
            await context.Database.MigrateAsync();
        });

        // Run as the server's superuser, which row-level security does not apply to.
        await using NpgsqlConnection source = new(_factory.DatabaseConnectionString);
        await using NpgsqlConnection destination = new(target);
        await source.OpenAsync();
        await destination.OpenAsync();

        await CopyAsync(source, destination, "tenants", "id = (SELECT tenant_id FROM firms WHERE id = @firm)", firmId);
        await CopyAsync(source, destination, "firms", "id = @firm", firmId);
        await CopyAsync(source, destination, "branches", "firm_id = @firm", firmId);
    }

    private static async Task CopyAsync(
        NpgsqlConnection source,
        NpgsqlConnection destination,
        string table,
        string where,
        Guid firmId)
    {
        await using NpgsqlCommand read = source.CreateCommand();
        read.CommandText = $"SELECT * FROM {table} WHERE {where}";
        read.Parameters.AddWithValue("firm", firmId);

        List<object?[]> rows = [];
        List<string> columns = [];

        await using (NpgsqlDataReader reader = await read.ExecuteReaderAsync())
        {
            for (int i = 0; i < reader.FieldCount; i++)
            {
                columns.Add(reader.GetName(i));
            }

            while (await reader.ReadAsync())
            {
                object?[] values = new object?[reader.FieldCount];
                reader.GetValues(values!);
                rows.Add(values);
            }
        }

        foreach (object?[] row in rows)
        {
            await using NpgsqlCommand write = destination.CreateCommand();
            write.CommandText =
                $"INSERT INTO {table} ({string.Join(", ", columns.Select(c => $"\"{c}\""))}) "
                + $"VALUES ({string.Join(", ", columns.Select((_, i) => $"@p{i}"))})";

            for (int i = 0; i < columns.Count; i++)
            {
                write.Parameters.AddWithValue($"p{i}", row[i] ?? DBNull.Value);
            }

            await write.ExecuteNonQueryAsync();
        }
    }

    /// <summary>Makes the company's database, where no test before this one has.</summary>
    private async Task EnsureDatabaseAsync(string database)
    {
        await using NpgsqlConnection connection = new(_factory.DatabaseConnectionString);
        await connection.OpenAsync();
        await using NpgsqlCommand exists = connection.CreateCommand();
        exists.CommandText = "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = @name)";
        exists.Parameters.AddWithValue("name", database);

        if (await exists.ExecuteScalarAsync() is not true)
        {
            await using NpgsqlCommand create = new($"CREATE DATABASE \"{database}\"", connection);
            await create.ExecuteNonQueryAsync();
        }
    }

    private async Task RunAsync(string database, string sql)
    {
        await using NpgsqlConnection connection = new(
            new NpgsqlConnectionStringBuilder(_factory.DatabaseConnectionString) { Database = database }.ConnectionString);
        await connection.OpenAsync();
        await using NpgsqlCommand command = new(sql, connection);
        await command.ExecuteNonQueryAsync();
    }

    private async Task<string> StoredPasswordAsync(Guid firmId)
    {
        await using NpgsqlConnection connection = new(_factory.DatabaseConnectionString);
        await connection.OpenAsync();
        await using NpgsqlCommand command = connection.CreateCommand();
        command.CommandText = "SELECT protected_password FROM firm_databases WHERE firm_id = @firm";
        command.Parameters.AddWithValue("firm", firmId);

        return (string)(await command.ExecuteScalarAsync())!;
    }
}
