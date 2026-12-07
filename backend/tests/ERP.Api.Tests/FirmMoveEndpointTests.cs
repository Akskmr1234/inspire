using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ERP.Application.Platform.Firms;
using ERP.Application.Purchase;
using Npgsql;

namespace ERP.Api.Tests;

/// <summary>Moving a firm that keeps its books in the configuration database into a schema of its own.</summary>
[Collection(ApiCollection.Name)]
public sealed class FirmMoveEndpointTests
{
    private const string Firms = "/api/v1/platform/firms";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private readonly ApiFactory _factory;

    public FirmMoveEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_firms_books_are_moved_whole_and_nothing_of_them_is_left_behind()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();

        HttpResponseMessage added = await admin.PostAsJsonAsync(Firms, new
        {
            Code = $"MV{tag}",
            Name = $"Moving {tag}",
            BaseCurrency = "SAR",
            Storage = FirmStorage.Shared,
        });
        added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());
        Guid firmId = (await added.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("firmId").GetGuid();

        HttpClient inFirm = await _factory.CreateAuthenticatedClientAsync();
        inFirm.DefaultRequestHeaders.Add("X-Erp-Firm", firmId.ToString());

        // Books worth moving: masters, a posted purchase with its lines, vouchers and stock.
        TestMasters masters = await TestMasters.ArrangeAsync(inFirm);
        HttpResponseMessage bought = await inFirm.PostAsJsonAsync("/api/v1/purchase/invoices", new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            masters.WarehouseId,
            Kind = 1,
            SupplierInvoiceNumber = $"S-{tag}",
            Lines = new[] { new { masters.ProductId, Quantity = 3m, Rate = 12.5m, TaxPercentage = 0m } },
        });
        bought.StatusCode.ShouldBe(HttpStatusCode.Created, await bought.Content.ReadAsStringAsync());
        PurchaseInvoiceResponse purchase = (await bought.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!;

        string configuration = new NpgsqlConnectionStringBuilder(_factory.DatabaseConnectionString).Database!;
        long ledgersBefore = await CountAsync(configuration, "SELECT count(*) FROM ledgers WHERE firm_id = @firm", firmId);
        long linesBefore = await CountAsync(
            configuration,
            "SELECT count(*) FROM purchase_invoice_lines l JOIN purchase_invoices i ON i.id = l.purchase_invoice_id WHERE i.firm_id = @firm",
            firmId);
        long layoutsBefore = await CountAsync(configuration, "SELECT count(*) FROM grid_layouts", firmId);
        ledgersBefore.ShouldBeGreaterThan(0);
        linesBefore.ShouldBe(1);

        HttpResponseMessage started = await admin.PostAsJsonAsync(
            $"{Firms}/{firmId}/move", new MoveFirmRequest(FirmStorage.Schema));
        started.StatusCode.ShouldBe(HttpStatusCode.Accepted, await started.Content.ReadAsStringAsync());

        FirmMoveStatus finished = await WaitAsync(admin, firmId);
        finished.State.ShouldBe("done", finished.Step);
        finished.Rows.ShouldBeGreaterThan(ledgersBefore);

        // Everything is where the firm now reads it...
        FirmDatabaseView view = (await admin.GetFromJsonAsync<FirmDatabaseView>($"{Firms}/{firmId}/database"))!;
        view.HasOwnDatabase.ShouldBeTrue();
        string schema = $"firm_mv{tag.ToLowerInvariant()}";
        (await CountAsync(view.Database!, $"SELECT count(*) FROM \"{schema}\".ledgers WHERE firm_id = @firm", firmId))
            .ShouldBe(ledgersBefore);
        (await CountAsync(
            view.Database!,
            $"SELECT count(*) FROM \"{schema}\".purchase_invoice_lines l JOIN \"{schema}\".purchase_invoices i ON i.id = l.purchase_invoice_id WHERE i.firm_id = @firm",
            firmId)).ShouldBe(1);

        HttpResponseMessage reread = await inFirm.GetAsync($"/api/v1/purchase/invoices/{purchase.PurchaseInvoiceId}");
        reread.StatusCode.ShouldBe(HttpStatusCode.OK, await reread.Content.ReadAsStringAsync());
        (await reread.Content.ReadAsStringAsync()).ShouldContain(purchase.Number);

        // ...nothing of the firm's own is left behind, and what is shared stays.
        (await CountAsync(configuration, "SELECT count(*) FROM ledgers WHERE firm_id = @firm", firmId)).ShouldBe(0);
        (await CountAsync(configuration, "SELECT count(*) FROM purchase_invoices WHERE firm_id = @firm", firmId)).ShouldBe(0);
        (await CountAsync(configuration, "SELECT count(*) FROM firms WHERE id = @firm", firmId)).ShouldBe(1);
        (await CountAsync(configuration, "SELECT count(*) FROM grid_layouts", firmId)).ShouldBeGreaterThanOrEqualTo(layoutsBefore);

        // The firm keeps working: another purchase lands in its schema.
        HttpResponseMessage again = await inFirm.PostAsJsonAsync("/api/v1/purchase/invoices", new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            masters.WarehouseId,
            Kind = 1,
            SupplierInvoiceNumber = $"T-{tag}",
            Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 5m, TaxPercentage = 0m } },
        });
        again.StatusCode.ShouldBe(HttpStatusCode.Created, await again.Content.ReadAsStringAsync());

        // Moving it again finds nothing to do, rather than an alarming mismatch.
        (await admin.PostAsJsonAsync($"{Firms}/{firmId}/move", new MoveFirmRequest(FirmStorage.Schema)))
            .StatusCode.ShouldBe(HttpStatusCode.Accepted);
        FirmMoveStatus repeated = await WaitAsync(admin, firmId);
        repeated.State.ShouldBe("done", repeated.Step);
        repeated.Rows.ShouldBe(0);
    }

    [Fact]
    public async Task A_firm_cannot_be_moved_to_shared()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        Guid firmId = (await admin.GetFromJsonAsync<List<JsonElement>>(Firms))![0].GetProperty("firmId").GetGuid();

        (await admin.PostAsJsonAsync($"{Firms}/{firmId}/move", new MoveFirmRequest(FirmStorage.Shared)))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
    }

    private static async Task<FirmMoveStatus> WaitAsync(HttpClient admin, Guid firmId)
    {
        DateTime giveUp = DateTime.UtcNow.AddMinutes(2);

        while (true)
        {
            FirmMoveStatus status = (await admin.GetFromJsonAsync<FirmMoveStatus>($"{Firms}/{firmId}/move"))!;

            if (status.State != "running" || DateTime.UtcNow > giveUp)
            {
                return status;
            }

            await Task.Delay(200);
        }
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
}
