using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ERP.Application.Inventory.Stock;
using ERP.Application.Platform.Audit;
using ERP.Application.Sales;
using ERP.Domain.Inventory;
using ERP.Infrastructure.Auditing;
using ERP.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace ERP.Api.Tests;

/// <summary>
/// The audit trail: every change to a master or a transaction written to a database of its
/// own, with the values before and after, and refused any change once written.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class AuditLogEndpointTests
{
    private const string Audit = "/api/v1/platform/audit-log";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="AuditLogEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public AuditLogEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_master_is_followed_from_creation_through_each_change_with_its_old_and_new_values()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);

        (await client.PutAsJsonAsync($"/api/v1/inventory/products/{masters.ProductId}/rates", new
        {
            CostingMethod = CostingMethod.AverageRate,
            Cost = 11m,
            RetailRate = 19m,
        })).StatusCode.ShouldBe(HttpStatusCode.NoContent);

        AuditLogPage page = (await client.GetFromJsonAsync<AuditLogPage>(
            $"{Audit}?module=Product&search={masters.ProductCode}"))!;

        page.Items.Select(entry => entry.Action).ShouldBe(["Update", "Create"]);

        // Called by its code and its name, so either finds it.
        AuditLogEntry created = page.Items[1];
        string description = $"A test product {masters.ProductCode[^6..]}";
        created.RecordLabel.ShouldBe($"{masters.ProductCode} — {description}");
        (await client.GetFromJsonAsync<AuditLogPage>($"{Audit}?module=Product&search={description}"))!
            .Items.Select(entry => entry.RecordId).ShouldBe([created.RecordId, created.RecordId]);
        created.RecordId.ShouldBe(masters.ProductId.ToString());
        created.UserName.ShouldBe(ApiFactory.AdminUserName);
        created.OldValues.ShouldBeNull();
        created.NewValues.ShouldNotBeNull().ShouldContain(masters.ProductCode);

        // An edit records only what changed, before and after.
        AuditLogEntry changed = page.Items[0];
        using JsonDocument before = JsonDocument.Parse(changed.OldValues.ShouldNotBeNull());
        using JsonDocument after = JsonDocument.Parse(changed.NewValues.ShouldNotBeNull());
        before.RootElement.GetProperty("Rates.RetailRate").GetDecimal().ShouldBe(0m);
        after.RootElement.GetProperty("Rates.RetailRate").GetDecimal().ShouldBe(19m);
        after.RootElement.TryGetProperty("Code", out _).ShouldBeFalse();

        AuditLogFilters filters = (await client.GetFromJsonAsync<AuditLogFilters>($"{Audit}/filters"))!;
        filters.Modules.ShouldContain("Product");
        filters.Modules.ShouldContain("Customer");
        filters.IsSeparateDatabase.ShouldBeTrue();
    }

    [Fact]
    public async Task An_edit_to_an_invoice_is_one_entry_that_says_which_lines_came_and_went()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);

        HttpResponseMessage drafted = await client.PostAsJsonAsync("/api/v1/sales/invoices", new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Kind = 1,
            Lines = new[] { new { masters.ProductId, Quantity = 2m, Rate = 15m, TaxPercentage = 0m } },
        });
        drafted.StatusCode.ShouldBe(HttpStatusCode.Created, await drafted.Content.ReadAsStringAsync());
        SalesInvoiceResponse invoice = (await drafted.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!;

        (await client.PutAsJsonAsync($"/api/v1/sales/invoices/{invoice.SalesInvoiceId}", new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = 3m, Rate = 15m, TaxPercentage = 0m } },
        })).StatusCode.ShouldBe(HttpStatusCode.OK);

        AuditLogPage page = (await client.GetFromJsonAsync<AuditLogPage>(
            $"{Audit}?module=Sales&search={invoice.Number}"))!;

        // The reset tests legitimately reuse document numbers. The immutable audit
        // retains those older documents, so identify this invoice by its stable ID.
        List<AuditLogEntry> entries = page.Items
            .Where(entry => entry.RecordId == invoice.SalesInvoiceId.ToString()).ToList();
        entries.Select(entry => entry.Action).ShouldBe(["Update", "Create"]);
        using JsonDocument before = JsonDocument.Parse(entries[0].OldValues.ShouldNotBeNull());
        using JsonDocument after = JsonDocument.Parse(entries[0].NewValues.ShouldNotBeNull());
        before.RootElement.GetProperty("SalesInvoiceLine")[0].GetProperty("Quantity").GetDecimal().ShouldBe(2m);
        after.RootElement.GetProperty("SalesInvoiceLine")[0].GetProperty("Quantity").GetDecimal().ShouldBe(3m);
    }

    [Fact]
    public async Task What_an_entry_mentions_is_named_even_after_it_has_gone()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);

        HttpResponseMessage drafted = await client.PostAsJsonAsync("/api/v1/sales/invoices", new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Kind = 1,
            Lines = new[] { new { masters.ProductId, Quantity = 2m, Rate = 15m, TaxPercentage = 0m } },
        });
        drafted.StatusCode.ShouldBe(HttpStatusCode.Created, await drafted.Content.ReadAsStringAsync());
        SalesInvoiceResponse invoice = (await drafted.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!;

        // The product is removed outright, as clearing the firm's data would.
        await using (AsyncServiceScope scope = _factory.Services.CreateAsyncScope())
        {
            await using NpgsqlConnection books = new(
                scope.ServiceProvider.GetRequiredService<ErpDbContext>().Database.GetConnectionString());
            await books.OpenAsync();
            await using NpgsqlCommand remove = new(
                """
                SELECT set_config('app.current_tenant', (SELECT id::text FROM tenants LIMIT 1), false);
                DELETE FROM sales_invoices WHERE id = @invoice;
                DELETE FROM products WHERE id = @product;
                """,
                books);
            remove.Parameters.AddWithValue("invoice", invoice.SalesInvoiceId);
            remove.Parameters.AddWithValue("product", masters.ProductId);
            await remove.ExecuteNonQueryAsync();
        }

        AuditLogEntry entry = (await client.GetFromJsonAsync<AuditLogPage>(
            $"{Audit}?module=Sales&search={invoice.SalesInvoiceId}"))!.Items.Single();

        Dictionary<Guid, string> names =
            (await client.GetFromJsonAsync<Dictionary<Guid, string>>($"{Audit}/{entry.Id}/names"))!;

        string suffix = masters.ProductCode[^6..];
        names[masters.CustomerId].ShouldBe($"TCU{suffix} — Customer {suffix}");
        names[masters.WarehouseId].ShouldBe($"TWH{suffix} — Store {suffix}");
        names[masters.UnitId].ShouldBe($"TEA{suffix} — Each {suffix}");
        names[masters.ProductId].ShouldBe($"{masters.ProductCode} — A test product {suffix}");
        names[invoice.SalesInvoiceId].ShouldBe(invoice.Number);
        names.Values.ShouldNotContain(name => string.IsNullOrWhiteSpace(name));

        (await client.GetAsync($"{Audit}/{Guid.NewGuid()}/names")).StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_change_to_the_settings_says_which_of_them_changed_and_never_shows_a_key()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        string block = $"audit-{Guid.NewGuid():N}"[..30];

        await SaveAsync("""
            {"taxEnabled":true,"country":"QA","apiKey":"","filler":"{long}",
             "templates":[{"id":"a4","paper":"A4","copies":1},{"id":"roll","paper":"80mm"}],
             "branches":[{"branchId":"north","theme":{"accent":"teal"}}]}
            """);

        // The same length as before, and well past what the trail keeps of one text.
        await SaveAsync("""
            {"taxEnabled":true,"country":"IN","apiKey":"do-not-keep-this","filler":"{long}",
             "templates":[{"id":"roll","paper":"80mm"},{"id":"a4","paper":"A5","copies":1}],"rates":[0,5],
             "branches":[{"branchId":"north","theme":{"accent":"rose"}}]}
            """);

        AuditLogPage page = (await client.GetFromJsonAsync<AuditLogPage>($"{Audit}?module=Settings&search={block}"))!;
        page.Items.Select(entry => entry.Action).ShouldBe(["Update", "Create"]);

        using JsonDocument before = JsonDocument.Parse(page.Items[0].OldValues.ShouldNotBeNull());
        using JsonDocument after = JsonDocument.Parse(page.Items[0].NewValues.ShouldNotBeNull());

        before.RootElement.EnumerateObject().Select(setting => setting.Name)
            .ShouldBe(["country", "apiKey", "templates.a4.paper", "branches.north.theme.accent"], ignoreOrder: true);
        after.RootElement.EnumerateObject().Select(setting => setting.Name)
            .ShouldBe(
                ["country", "apiKey", "templates.a4.paper", "rates", "branches.north.theme.accent"],
                ignoreOrder: true);

        before.RootElement.GetProperty("country").GetString().ShouldBe("QA");
        after.RootElement.GetProperty("country").GetString().ShouldBe("IN");
        after.RootElement.GetProperty("templates.a4.paper").GetString().ShouldBe("A5");
        after.RootElement.GetProperty("rates").GetArrayLength().ShouldBe(2);
        before.RootElement.GetProperty("apiKey").GetString().ShouldBeEmpty();
        after.RootElement.GetProperty("apiKey").GetString().ShouldNotBeNullOrEmpty();
        page.Items.ShouldAllBe(entry => !entry.NewValues!.Contains("do-not-keep-this"));

        async Task SaveAsync(string document)
        {
            string value = document.Replace("{long}", new string('x', 900), StringComparison.Ordinal);

            (await client.PutAsJsonAsync($"/api/v1/settings/{block}", new { Value = value }))
                .StatusCode.ShouldBe(HttpStatusCode.NoContent);
        }
    }

    [Fact]
    public async Task A_line_changed_where_it_stands_says_which_line_it_is()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        TestMasters elsewhere = await TestMasters.ArrangeAsync(client);

        HttpResponseMessage raised = await client.PostAsJsonAsync("/api/v1/inventory/stock-transfers", new
        {
            Date = Today,
            FromWarehouseId = masters.WarehouseId,
            ToWarehouseId = elsewhere.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = 6m } },
        });
        raised.StatusCode.ShouldBe(HttpStatusCode.Created, await raised.Content.ReadAsStringAsync());
        StockTransferResponse request = (await raised.Content.ReadFromJsonAsync<StockTransferResponse>())!;

        HttpResponseMessage approved = await client.PostAsJsonAsync(
            $"/api/v1/inventory/stock-transfers/{request.StockTransferRequestId}/approve",
            new { Lines = new[] { new { masters.ProductId, Quantity = 4m } } });
        approved.StatusCode.ShouldBe(HttpStatusCode.OK, await approved.Content.ReadAsStringAsync());

        AuditLogEntry change = (await client.GetFromJsonAsync<AuditLogPage>(
            $"{Audit}?action=Update&search={request.StockTransferRequestId}"))!.Items.Single();

        using JsonDocument after = JsonDocument.Parse(change.NewValues.ShouldNotBeNull());
        JsonElement line = after.RootElement.GetProperty("StockTransferRequestLine")[0];
        line.GetProperty("ApprovedQuantity").GetDecimal().ShouldBe(4m);
        line.GetProperty("ProductId").GetGuid().ShouldBe(masters.ProductId);
        line.GetProperty("LineNumber").GetInt32().ShouldBe(1);
        line.TryGetProperty("Quantity", out _).ShouldBeFalse();
    }

    [Fact]
    public async Task The_days_asked_for_are_the_readers_own()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);

        AuditLogEntry entry = (await client.GetFromJsonAsync<AuditLogPage>(
            $"{Audit}?module=Product&search={masters.ProductCode}"))!.Items.Single();

        (await CountAsync(entry.OccurredAtUtc, entry.OccurredAtUtc.AddMinutes(1))).ShouldBe(1);
        (await CountAsync(entry.OccurredAtUtc.AddMinutes(-1), entry.OccurredAtUtc)).ShouldBe(0);

        // The same moments, as a clock in India writes them.
        TimeSpan india = TimeSpan.FromMinutes(330);
        (await CountAsync(entry.OccurredAtUtc.ToOffset(india), entry.OccurredAtUtc.AddMinutes(1).ToOffset(india)))
            .ShouldBe(1);

        async Task<int> CountAsync(DateTimeOffset from, DateTimeOffset until) =>
            (await client.GetFromJsonAsync<AuditLogPage>(
                $"{Audit}?module=Product&search={masters.ProductCode}"
                + $"&from={Uri.EscapeDataString(from.ToString("O"))}&until={Uri.EscapeDataString(until.ToString("O"))}"))!
            .TotalCount;
    }

    [Fact]
    public async Task The_trail_refuses_to_be_changed_or_deleted_even_at_the_database()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        await TestMasters.ArrangeAsync(client);

        AuditStore store = _factory.Services.GetRequiredService<AuditStore>();
        store.IsSeparate.ShouldBeTrue();

        await using NpgsqlConnection connection = new(store.ConnectionString);
        await connection.OpenAsync();

        foreach (string statement in new[]
        {
            "UPDATE audit.audit_entries SET action = 'Tampered'",
            "DELETE FROM audit.audit_entries",
            "TRUNCATE audit.audit_entries",
        })
        {
            await using NpgsqlCommand command = new(statement, connection);

            (await Should.ThrowAsync<PostgresException>(() => command.ExecuteNonQueryAsync()))
                .MessageText.ShouldContain("cannot be changed or deleted");
        }

        await using NpgsqlCommand count = new("SELECT count(*) FROM audit.audit_entries", connection);
        ((long)(await count.ExecuteScalarAsync())!).ShouldBeGreaterThan(0);
    }
}
