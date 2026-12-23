using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ERP.Application.Inventory.Stock;
using ERP.Application.Platform.Audit;
using ERP.Application.Platform.Data;
using ERP.Application.Purchase;
using ERP.Application.Sales;

namespace ERP.Api.Tests;

/// <summary>A firm's data can be cleared, to hand it over or to test from nothing.</summary>
/// <remarks>
/// The firm asked for a way to clear the masters or the transactions for a new customer or
/// for testing. These clear the seeded firm through the real host and check that what
/// setup created is still there to start again with.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class DataResetEndpointTests
{
    private const string Reset = "/api/v1/platform/data/reset";
    private const string FirmName = "Inspire Trading";
    private const string Pos = "/api/v1/sales/pos";
    private const string Rates = "/api/v1/inventory/tax-rates";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private readonly ApiFactory _factory;

    public DataResetEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Transactions_go_first_and_then_everything_but_the_setup()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        string tag = Guid.NewGuid().ToString("N")[..6];

        HttpResponseMessage bought = await client.PostAsJsonAsync("/api/v1/purchase/invoices", new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            WarehouseId = masters.WarehouseId,
            Kind = 1,
            SupplierInvoiceNumber = $"R-{tag}",
            Lines = new[] { new { masters.ProductId, Quantity = 4m, Rate = 10m, TaxPercentage = 0m } },
        });
        bought.StatusCode.ShouldBe(HttpStatusCode.Created, await bought.Content.ReadAsStringAsync());
        Guid purchaseId = (await bought.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!.PurchaseInvoiceId;
        (await client.PostAsJsonAsync($"/api/v1/purchase/invoices/{purchaseId}/post", new { }))
            .StatusCode.ShouldBe(HttpStatusCode.OK);

        HttpResponseMessage sold = await client.PostAsJsonAsync("/api/v1/sales/invoices", new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            WarehouseId = masters.WarehouseId,
            Kind = 1,
            Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 25m, TaxPercentage = 0m } },
        });
        Guid saleId = (await sold.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;
        (await client.PostAsJsonAsync($"/api/v1/sales/invoices/{saleId}/post", new { }))
            .StatusCode.ShouldBe(HttpStatusCode.OK);

        // Not confirmed, nothing happens.
        (await client.PostAsJsonAsync(Reset, new { Scope = DataResetScope.Transactions, Confirmation = "yes" }))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await client.GetAsync($"/api/v1/sales/invoices/{saleId}")).StatusCode.ShouldBe(HttpStatusCode.OK);

        HttpResponseMessage cleared = await client.PostAsJsonAsync(
            Reset, new { Scope = DataResetScope.Transactions, Confirmation = FirmName });
        cleared.StatusCode.ShouldBe(HttpStatusCode.OK, await cleared.Content.ReadAsStringAsync());
        DataResetResult result = (await cleared.Content.ReadFromJsonAsync<DataResetResult>())!;
        result.Removed["salesInvoices"].ShouldBeGreaterThanOrEqualTo(1);
        result.Removed.Keys.ShouldContain("vouchers");

        // The documents and the stock are gone; the product and the customer are not.
        (await client.GetAsync($"/api/v1/sales/invoices/{saleId}")).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await client.GetAsync($"/api/v1/purchase/invoices/{purchaseId}")).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await client.GetAsync($"/api/v1/inventory/products/{masters.ProductId}")).StatusCode.ShouldBe(HttpStatusCode.OK);

        StockLedgerReport ledger = (await client.GetFromJsonAsync<StockLedgerReport>(
            $"/api/v1/inventory/stock/ledger?productId={masters.ProductId}&from={Today.AddDays(-1):yyyy-MM-dd}&to={Today.AddDays(1):yyyy-MM-dd}"))!;
        ledger.ClosingQuantity.ShouldBe(0m);
        ledger.Rows.ShouldBeEmpty();

        // Everything: the product goes too, and the seeded cash ledger stays.
        HttpResponseMessage wiped = await client.PostAsJsonAsync(
            Reset, new { Scope = DataResetScope.Everything, Confirmation = "MAIN" });
        wiped.StatusCode.ShouldBe(HttpStatusCode.OK, await wiped.Content.ReadAsStringAsync());

        (await client.GetAsync($"/api/v1/inventory/products/{masters.ProductId}")).StatusCode.ShouldBe(HttpStatusCode.NotFound);

        List<LedgerRow> ledgers = (await client.GetFromJsonAsync<List<LedgerRow>>("/api/v1/accounting/ledgers?activeOnly=false"))!;
        ledgers.ShouldContain(row => row.Code == "CASH");
        ledgers.ShouldNotContain(row => row.LedgerId == masters.CustomerId);

        // With nothing left, the firm is given its Primary customer, supplier and godown,
        // and a unit, the first time each list is read - and only the once.
        CustomerResponse customer = await PrimaryCustomerAsync(client);
        customer.Code.ShouldBe("1000");
        (await PrimaryCustomerAsync(client)).CustomerId.ShouldBe(customer.CustomerId);

        SupplierResponse supplier = (await client.GetFromJsonAsync<List<SupplierResponse>>("/api/v1/purchase/suppliers"))!
            .ShouldHaveSingleItem();
        supplier.IsPrimary.ShouldBeTrue();
        // Both Primary parties are 1000: codes are unique within a kind of ledger.
        supplier.Code.ShouldBe("1000");

        // The default every sale starts with cannot be withdrawn.
        (await client.PutAsJsonAsync($"/api/v1/sales/customers/{customer.CustomerId}/active", new { IsActive = false }))
            .StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);

        List<WarehouseRow> warehouses = (await client.GetFromJsonAsync<List<WarehouseRow>>("/api/v1/inventory/warehouses"))!;
        WarehouseRow godown = warehouses.ShouldHaveSingleItem();
        godown.Name.ShouldBe("Primary");
        godown.IsDefault.ShouldBeTrue();
        (await client.GetFromJsonAsync<List<WarehouseRow>>("/api/v1/inventory/warehouses"))!.ShouldHaveSingleItem();

        (await client.GetFromJsonAsync<List<UnitRow>>("/api/v1/inventory/units"))!
            .ShouldHaveSingleItem().Code.ShouldBe("NOS");

        // A second clear keeps the Primary customer, as it keeps the Primary category.
        (await client.PostAsJsonAsync(Reset, new { Scope = DataResetScope.Everything, Confirmation = "MAIN" }))
            .StatusCode.ShouldBe(HttpStatusCode.OK);
        (await PrimaryCustomerAsync(client)).CustomerId.ShouldBe(customer.CustomerId);

        // And the firm can start again at once.
        await TestMasters.ArrangeAsync(client);
    }

    [Fact]
    public async Task The_till_the_areas_and_the_firms_own_tax_rates_go_too_and_it_is_on_the_record()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();

        // Another test may have closed today at this firm's till already.
        (await client.PostAsJsonAsync(Reset, new { Scope = DataResetScope.Transactions, Confirmation = "MAIN" }))
            .EnsureSuccessStatusCode();

        // A till opened and its day closed, which kept it shut for the rest of the day.
        (await client.PostAsJsonAsync($"{Pos}/shifts", new { OpeningCash = 50m })).EnsureSuccessStatusCode();
        PosStatusResponse status = (await client.GetFromJsonAsync<PosStatusResponse>($"{Pos}/status"))!;
        (await client.PostAsJsonAsync($"{Pos}/shifts/{status.Shift!.ShiftId}/close", new { CountedCash = 50m }))
            .EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync($"{Pos}/day/close", new { })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync($"{Pos}/shifts", new { OpeningCash = 50m }))
            .StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);

        // An area, and a tax rate of the firm's own as its default.
        (await client.PostAsJsonAsync("/api/v1/parties/territories", new { Kind = 1, Name = $"Area {tag}" }))
            .EnsureSuccessStatusCode();
        HttpResponseMessage rate = await client.PostAsJsonAsync(
            Rates, new { Code = $"R{tag}", Name = $"Rate {tag}", Percentage = 7m, IsDefault = true });
        rate.StatusCode.ShouldBe(HttpStatusCode.Created, await rate.Content.ReadAsStringAsync());

        DataResetPreview preview = (await client.GetFromJsonAsync<DataResetPreview>("/api/v1/platform/data"))!;
        preview.Transactions["tillShifts"].ShouldBeGreaterThanOrEqualTo(1);
        preview.Masters["areas"].ShouldBeGreaterThanOrEqualTo(1);
        preview.Masters["taxRates"].ShouldBeGreaterThanOrEqualTo(1);

        HttpResponseMessage wiped = await client.PostAsJsonAsync(
            Reset, new { Scope = DataResetScope.Everything, Confirmation = "MAIN" });
        wiped.StatusCode.ShouldBe(HttpStatusCode.OK, await wiped.Content.ReadAsStringAsync());
        DataResetResult result = (await wiped.Content.ReadFromJsonAsync<DataResetResult>())!;
        result.Removed["tillShifts"].ShouldBe(preview.Transactions["tillShifts"]);
        result.Removed["areas"].ShouldBe(preview.Masters["areas"]);
        result.Removed["taxRates"].ShouldBe(preview.Masters["taxRates"]);

        // The till opens again today, and is left closed for whoever opens it next.
        (await client.PostAsJsonAsync($"{Pos}/shifts", new { OpeningCash = 50m })).EnsureSuccessStatusCode();
        PosStatusResponse reopened = (await client.GetFromJsonAsync<PosStatusResponse>($"{Pos}/status"))!;
        (await client.PostAsJsonAsync($"{Pos}/shifts/{reopened.Shift!.ShiftId}/close", new { CountedCash = 50m }))
            .EnsureSuccessStatusCode();
        (await client.GetFromJsonAsync<List<object>>("/api/v1/parties/territories?kind=1"))!.ShouldBeEmpty();

        List<TaxRateRow> rates = (await client.GetFromJsonAsync<List<TaxRateRow>>(Rates))!;
        rates.ShouldNotContain(row => row.Code == $"R{tag}");
        rates.Single(row => row.IsDefault).Code.ShouldBe("VAT-5");

        // Whoever did it is on the record, with what went.
        AuditLogPage trail = (await client.GetFromJsonAsync<AuditLogPage>(
            "/api/v1/platform/audit-log?page=1&pageSize=5&module=Clear%20data"))!;
        AuditLogEntry entry = trail.Items[0];
        entry.RecordLabel.ShouldBe(FirmName);
        entry.Action.ShouldBe("Delete");
        entry.UserName.ShouldNotBeEmpty();

        using JsonDocument went = JsonDocument.Parse(entry.OldValues!);
        went.RootElement.GetProperty("Scope").GetString().ShouldBe("Everything");
        went.RootElement.GetProperty("tillShifts").GetInt32().ShouldBe(result.Removed["tillShifts"]);

        await TestMasters.ArrangeAsync(client);
    }

    private static async Task<CustomerResponse> PrimaryCustomerAsync(HttpClient client) =>
        (await client.GetFromJsonAsync<List<CustomerResponse>>("/api/v1/sales/customers"))!
            .Where(row => row.IsPrimary)
            .ShouldHaveSingleItem();

    private sealed record WarehouseRow(Guid Id, string Code, string Name, bool IsDefault);

    private sealed record UnitRow(Guid Id, string Code, string Name);

    private sealed record LedgerRow(Guid LedgerId, string Code, string Name);

    private sealed record TaxRateRow(Guid Id, string Code, bool IsDefault);
}
