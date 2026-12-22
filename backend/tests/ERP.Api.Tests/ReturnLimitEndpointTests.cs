using System.Net;
using System.Net.Http.Json;
using ERP.Application.Inventory.Stock;
using ERP.Application.Purchase;
using ERP.Application.Sales;
using ERP.Domain.Inventory;
using ERP.Domain.Sales;

namespace ERP.Api.Tests;

/// <summary>A return against an invoice, held to what that invoice moved.</summary>
/// <remarks>
/// Goods come back once. A return for more than was sold, a second one for goods already back,
/// and cancelling the sale after its return each put goods on the shelf that never left it.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class ReturnLimitEndpointTests
{
    private const string Stock = "/api/v1/inventory/stock";
    private const string Sales = "/api/v1/sales/invoices";
    private const string Purchases = "/api/v1/purchase/invoices";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private readonly ApiFactory _factory;

    public ReturnLimitEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task The_returns_of_a_sale_bring_back_no_more_than_it_sold()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, Line(masters, 20m), masters);
        Guid sale = await SavedAsync(client, Sales, Sale(masters, 5m));

        await RefusedAsync(client, Sales, Sale(masters, 6m, against: sale), "SalesReturn.MoreThanSold", "sold 5");
        Guid first = await SavedAsync(client, Sales, Sale(masters, 3m, against: sale));

        // Two left, however many returns they come back on.
        await RefusedAsync(client, Sales, Sale(masters, 3m, against: sale), "SalesReturn.MoreThanSold", "leaves 2 to return");
        await SavedAsync(client, Sales, Sale(masters, 2m, against: sale));
        await RefusedAsync(client, Sales, Sale(masters, 1m, against: sale), "SalesReturn.MoreThanSold", "sold has already come back");
        (await OnHandAsync(client, masters)).ShouldBe(20m);

        // A return corrected is not counted against itself, and one cancelled is not counted.
        await RefusedAsync(
            client, $"{Sales}/{first}", Sale(masters, 4m, against: sale), "SalesReturn.MoreThanSold", "sold 5", HttpMethod.Put);
        await CancelledAsync(client, $"{Sales}/{first}");
        await SavedAsync(client, Sales, Sale(masters, 3m, against: sale));
    }

    [Fact]
    public async Task Two_drafts_of_one_return_are_not_both_posted()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, Line(masters, 20m), masters);
        Guid sale = await SavedAsync(client, Sales, Sale(masters, 5m));

        Guid first = await SavedAsync(client, Sales, Sale(masters, 5m, against: sale, post: false));
        Guid second = await SavedAsync(client, Sales, Sale(masters, 5m, against: sale, post: false));

        (await client.PostAsJsonAsync($"{Sales}/{first}/post", new { })).StatusCode.ShouldBe(HttpStatusCode.OK);
        await RefusedAsync(client, $"{Sales}/{second}/post", new { }, "SalesReturn.MoreThanSold", "sold has already come back");
        (await OnHandAsync(client, masters)).ShouldBe(20m);
    }

    [Fact]
    public async Task Something_the_sale_never_carried_can_still_come_back_with_it()
    {
        // A mistake somebody at a counter should be able to make: the goods are in their hands.
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        TestMasters other = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, Line(masters, 5m), masters);
        Guid sale = await SavedAsync(client, Sales, Sale(masters, 1m));

        await SavedAsync(client, Sales, Sale(masters with { ProductId = other.ProductId }, 2m, against: sale));
    }

    [Fact]
    public async Task A_return_is_against_a_posted_sale_of_the_same_customer()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        TestMasters other = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, Line(masters, 20m), masters);

        Guid sale = await SavedAsync(client, Sales, Sale(masters, 5m, post: false));
        await RefusedAsync(client, Sales, Sale(masters, 1m, against: sale), "SalesReturn.InvoiceNotPosted", "still a draft");

        (await client.PostAsJsonAsync($"{Sales}/{sale}/post", new { })).StatusCode.ShouldBe(HttpStatusCode.OK);
        await RefusedAsync(
            client,
            Sales,
            Sale(masters with { CustomerId = other.CustomerId }, 1m, against: sale),
            "SalesReturn.OtherCustomer",
            "another customer",
            status: HttpStatusCode.BadRequest);

        await CancelledAsync(client, $"{Sales}/{sale}");
        await RefusedAsync(client, Sales, Sale(masters, 1m, against: sale), "SalesReturn.InvoiceNotPosted", "has been cancelled");
        (await OnHandAsync(client, masters)).ShouldBe(20m);
    }

    [Fact]
    public async Task A_sale_is_not_undone_while_goods_from_it_are_back()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, Line(masters, 20m), masters);

        // Paid in cash and refunded in cash, so no bill is left to say a return was made.
        Guid sale = await SavedAsync(client, Sales, Sale(masters, 5m, mode: SalesPaymentMode.Cash));
        Guid back = await SavedAsync(client, Sales, Sale(masters, 2m, against: sale, mode: SalesPaymentMode.Cash));
        (await OnHandAsync(client, masters)).ShouldBe(17m);

        await RefusedAsync(client, $"{Sales}/{sale}/cancel", new { Reason = "Keyed twice" }, "SalesInvoice.HasReturns", "Cancel that return first.");
        await RefusedAsync(
            client, $"{Sales}/{sale}", Sale(masters, 4m), "SalesInvoice.HasReturns", "then edit the invoice", HttpMethod.Put);
        (await OnHandAsync(client, masters)).ShouldBe(17m);

        await CancelledAsync(client, $"{Sales}/{back}");
        await CancelledAsync(client, $"{Sales}/{sale}");
        (await OnHandAsync(client, masters)).ShouldBe(20m);
    }

    [Fact]
    public async Task A_purchase_sends_back_no_more_than_it_brought_in()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        TestMasters other = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, Line(masters, 20m), masters);
        Guid purchase = await SavedAsync(client, Purchases, Purchase(masters, 5m, paid: true));

        await RefusedAsync(client, Purchases, Purchase(masters, 6m, against: purchase), "PurchaseReturn.MoreThanBought", "brought in 5");
        await RefusedAsync(
            client,
            Purchases,
            Purchase(masters with { SupplierId = other.SupplierId }, 1m, against: purchase),
            "PurchaseReturn.OtherSupplier",
            "another supplier",
            status: HttpStatusCode.BadRequest);

        Guid back = await SavedAsync(client, Purchases, Purchase(masters, 4m, against: purchase));
        await RefusedAsync(client, Purchases, Purchase(masters, 2m, against: purchase), "PurchaseReturn.MoreThanBought", "leaves 1 to return");
        (await PurchaseAsync(client, purchase)).Lines.Single().ReturnedQuantity.ShouldBe(4m);
        (await OnHandAsync(client, masters)).ShouldBe(21m);

        // Paid for when it was bought, so its bill says nothing of the return.
        await RefusedAsync(client, $"{Purchases}/{purchase}/cancel", new { Reason = "Keyed twice" }, "PurchaseInvoice.HasReturns", "Cancel that return first.");
        await RefusedAsync(
            client, $"{Purchases}/{purchase}", Purchase(masters, 4m), "PurchaseInvoice.HasReturns", "then edit the purchase", HttpMethod.Put);

        await CancelledAsync(client, $"{Purchases}/{back}");
        (await PurchaseAsync(client, purchase)).Lines.Single().ReturnedQuantity.ShouldBe(0m);
        await CancelledAsync(client, $"{Purchases}/{purchase}");
        (await OnHandAsync(client, masters)).ShouldBe(20m);
    }

    [Fact]
    public async Task Each_line_says_how_much_of_it_has_come_back()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await TrackAsync(client, masters, batches: true);

        await ReceiveAsync(client, Line(masters, 10m, batch: "LOT-1"), masters);
        await ReceiveAsync(client, Line(masters, 10m, batch: "LOT-2"), masters);
        Guid sale = await SavedAsync(
            client, Sales, Sale(masters, [Line(masters, 6m, batch: "LOT-1"), Line(masters, 4m, batch: "LOT-2")]));

        // Off the line of its own batch, though the other comes first.
        await SavedAsync(client, Sales, Sale(masters, [Line(masters, 3m, batch: "LOT-2")], against: sale));
        (await SaleAsync(client, sale)).Lines.Select(line => line.ReturnedQuantity).ShouldBe([0m, 3m]);

        // More of a batch than its line sold is still goods from the sale.
        await SavedAsync(client, Sales, Sale(masters, [Line(masters, 2m, batch: "LOT-2")], against: sale));
        (await SaleAsync(client, sale)).Lines.Select(line => line.ReturnedQuantity).ShouldBe([1m, 4m]);
    }

    [Fact]
    public async Task Each_line_names_the_units_of_it_that_have_come_back()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client, serialised: true);
        string tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        string[] units = [$"{tag}-1", $"{tag}-2", $"{tag}-3"];

        Guid purchase = await SavedAsync(client, Purchases, Purchase(masters, 4m, units: units));
        Guid sale = await SavedAsync(client, Sales, Sale(masters, [Line(masters, 4m, units: units)]));
        await SavedAsync(client, Sales, Sale(masters, [Line(masters, 2m, units: units[1..2])], against: sale));

        SalesInvoiceLineDetail sold = (await SaleAsync(client, sale)).Lines.Single();
        sold.ReturnedQuantity.ShouldBe(2m);
        sold.ReturnedSerialNumbers.ShouldBe([units[1]]);

        // And on to the supplier, off the purchase that brought them in.
        await SavedAsync(client, Purchases, Purchase(masters, 1m, against: purchase, units: units[1..2]));
        PurchaseInvoiceLineDetail bought = (await PurchaseAsync(client, purchase)).Lines.Single();
        bought.ReturnedQuantity.ShouldBe(1m);
        bought.ReturnedSerialNumbers.ShouldBe([units[1]]);
    }

    [Fact]
    public async Task A_unit_comes_back_against_the_invoice_it_was_on()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client, serialised: true);
        string tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        string[] units = [$"{tag}-1", $"{tag}-2", $"{tag}-3", $"{tag}-4"];

        await SavedAsync(client, Purchases, Purchase(masters, 2m, units: units[..2]));
        Guid purchase = await SavedAsync(client, Purchases, Purchase(masters, 3m, units: units[2..]));
        await RefusedAsync(
            client, Purchases, Purchase(masters, 2m, against: purchase, units: units[..2]), "PurchaseReturn.UnitNotBought", $"unit '{units[0]}'");

        Guid one = await SavedAsync(client, Sales, Sale(masters, [Line(masters, 1m, units: units[..1])]));
        Guid other = await SavedAsync(client, Sales, Sale(masters, [Line(masters, 3m, units: units[1..3])]));
        await RefusedAsync(
            client, Sales, Sale(masters, [Line(masters, 1m, units: units[1..2])], against: one), "SalesReturn.UnitNotSold", $"unit '{units[1]}'");

        // That sale left one of its units unnamed, which is the most that may be another's.
        await RefusedAsync(
            client, Sales, Sale(masters, [Line(masters, 2m, units: [units[0], units[3]])], against: other), "SalesReturn", units[0]);
        await SavedAsync(client, Sales, Sale(masters, [Line(masters, 2m, units: units[..2])], against: other));
    }

    private static object Line(TestMasters masters, decimal quantity, string? batch = null, string[]? units = null) => new
    {
        masters.ProductId,
        Quantity = quantity,
        Rate = 20m,
        TaxPercentage = 0m,
        BatchNumber = batch,
        SerialNumbers = units,
    };

    private static object Sale(
        TestMasters masters,
        decimal quantity,
        Guid? against = null,
        SalesPaymentMode mode = SalesPaymentMode.Credit,
        bool post = true) =>
        Sale(masters, [Line(masters, quantity)], against, mode, post);

    /// <summary>A sale, or a return against one.</summary>
    private static object Sale(
        TestMasters masters,
        object[] lines,
        Guid? against = null,
        SalesPaymentMode mode = SalesPaymentMode.Credit,
        bool post = true) => new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Kind = against is null ? 1 : 2,
            ReturnsInvoiceId = against,
            PaymentMode = mode,
            Lines = lines,
            Post = post,
        };

    /// <summary>A purchase, or a return against one.</summary>
    private static object Purchase(
        TestMasters masters,
        decimal quantity,
        Guid? against = null,
        bool paid = false,
        string[]? units = null) => new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            masters.WarehouseId,
            Kind = against is null ? 1 : 2,
            ReturnsInvoiceId = against,
            PaymentMode = paid ? 2 : 1,
            Lines = new[] { Line(masters, quantity, units: units) },
            Post = true,
        };

    /// <summary>Saves a document, and answers with its id.</summary>
    private static async Task<Guid> SavedAsync(HttpClient client, string documents, object body)
    {
        HttpResponseMessage saved = await client.PostAsJsonAsync(documents, body);
        saved.StatusCode.ShouldBe(HttpStatusCode.Created, await saved.Content.ReadAsStringAsync());

        return documents == Sales
            ? (await saved.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId
            : (await saved.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!.PurchaseInvoiceId;
    }

    private static async Task RefusedAsync(
        HttpClient client,
        string address,
        object body,
        string code,
        string why,
        HttpMethod? method = null,
        HttpStatusCode status = HttpStatusCode.UnprocessableEntity)
    {
        using HttpRequestMessage request = new(method ?? HttpMethod.Post, address) { Content = JsonContent.Create(body) };
        HttpResponseMessage refused = await client.SendAsync(request);
        string said = await refused.Content.ReadAsStringAsync();

        refused.StatusCode.ShouldBe(status, said);
        said.ShouldContain(code);
        said.ShouldContain(why);
    }

    private static async Task CancelledAsync(HttpClient client, string document)
    {
        HttpResponseMessage cancelled = await client.PostAsJsonAsync($"{document}/cancel", new { Reason = "Keyed wrongly" });
        cancelled.StatusCode.ShouldBe(HttpStatusCode.NoContent, await cancelled.Content.ReadAsStringAsync());
    }

    private static async Task ReceiveAsync(HttpClient client, object line, TestMasters masters)
    {
        HttpResponseMessage response = await client.PostAsJsonAsync($"{Stock}/documents", new
        {
            Type = StockDocumentType.MaterialReceipt,
            Date = Today,
            masters.WarehouseId,
            Lines = new[] { line },
        });
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
    }

    private static async Task TrackAsync(HttpClient client, TestMasters masters, bool batches) =>
        (await client.PutAsJsonAsync($"/api/v1/inventory/products/{masters.ProductId}/stocking", new
        {
            PurchaseUnitId = masters.UnitId,
            SalesUnitId = masters.UnitId,
            TracksBatches = batches,
        })).StatusCode.ShouldBe(HttpStatusCode.NoContent);

    private static async Task<SalesInvoiceDetail> SaleAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<SalesInvoiceDetail>($"{Sales}/{id}"))!;

    private static async Task<PurchaseInvoiceDetail> PurchaseAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<PurchaseInvoiceDetail>($"{Purchases}/{id}"))!;

    private static async Task<decimal> OnHandAsync(HttpClient client, TestMasters masters) =>
        (await client.GetFromJsonAsync<StockValuationReport>(
            $"{Stock}/valuation?warehouseId={masters.WarehouseId}&includeZero=true"))!
            .Rows.Where(row => row.ProductId == masters.ProductId)
            .Sum(row => row.Quantity);
}
