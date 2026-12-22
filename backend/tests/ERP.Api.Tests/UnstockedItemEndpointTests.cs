using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ERP.Application.Accounting.Ledgers;
using ERP.Application.Accounting.Vouchers;
using ERP.Application.Inventory.Stock;
using ERP.Application.Purchase;
using ERP.Application.Sales;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using ERP.Domain.Purchase;
using ERP.Domain.Sales;

namespace ERP.Api.Tests;

/// <summary>
/// What a sale and a purchase do with things that are never in stock - labour, a delivery
/// fee, a consumable - on their own and beside goods.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class UnstockedItemEndpointTests
{
    private const string Sales = "/api/v1/sales/invoices";
    private const string Purchases = "/api/v1/purchase/invoices";
    private const string Vouchers = "/api/v1/accounting/vouchers";
    private const string Stock = "/api/v1/inventory/stock";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="UnstockedItemEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public UnstockedItemEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Labour_alone_is_sold_and_cancelled_without_a_stock_document()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        Guid labour = await ItemAsync(client, masters, ItemType.Service);

        PostSalesInvoiceResponse posted = await SellAsync(client, masters, new
        {
            PaymentMode = SalesPaymentMode.Cash,
            AmountReceived = 40m,
            ReceivedIntoLedgerId = await CashAsync(client),
        }, Line(labour, 1m, 40m));

        posted.StockDocumentId.ShouldBeNull();
        posted.StockDocumentNumber.ShouldBeNull();
        posted.Total.ShouldBe(40m);

        SalesInvoiceDetail sale = await SaleAsync(client, posted.SalesInvoiceId);
        sale.StockDocumentId.ShouldBeNull();
        sale.ReceiptVoucherId.ShouldNotBeNull();

        // The whole of it is income: there is no cost to set against it.
        (await PostedToAsync(client, posted.JournalVoucherId, "SALES")).ShouldBe(-40m);

        HttpResponseMessage cancelled = await client.PostAsJsonAsync(
            $"{Sales}/{posted.SalesInvoiceId}/cancel", new { Reason = "Not done after all" });
        cancelled.StatusCode.ShouldBe(
            HttpStatusCode.NoContent, await cancelled.Content.ReadAsStringAsync());
        (await SaleAsync(client, posted.SalesInvoiceId)).Header.Status
            .ShouldBe(SalesInvoiceStatus.Cancelled);
    }

    [Fact]
    public async Task Only_the_goods_of_a_sale_with_labour_leave_the_shelf_and_come_back()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        Guid labour = await ItemAsync(client, masters, ItemType.Service);
        await BuyAsync(client, masters, new { }, Line(masters.ProductId, 5m, 20m));

        PostSalesInvoiceResponse posted = await SellAsync(client, masters, new { },
            Line(labour, 1m, 15m), Line(masters.ProductId, 2m, 30m));

        posted.Total.ShouldBe(75m);
        StockDocumentDetail issue = await DocumentAsync(client, posted.StockDocumentId);
        issue.Lines.Single().ProductId.ShouldBe(masters.ProductId);
        (await OnHandAsync(client, masters)).ShouldBe(3m);

        // Both are given back: the goods to the shelf, and what both were charged.
        PostSalesInvoiceResponse back = await SellAsync(client, masters, new
        {
            Kind = 2,
            ReturnsInvoiceId = posted.SalesInvoiceId,
        }, Line(labour, 1m, 15m), Line(masters.ProductId, 2m, 30m));

        back.Total.ShouldBe(75m);
        (await DocumentAsync(client, back.StockDocumentId)).Lines.Single().ProductId
            .ShouldBe(masters.ProductId);
        (await OnHandAsync(client, masters)).ShouldBe(5m);

        // Giving back labour alone moves nothing either.
        PostSalesInvoiceResponse repaired = await SellAsync(
            client, masters, new { }, Line(labour, 1m, 15m));
        PostSalesInvoiceResponse waived = await SellAsync(client, masters, new
        {
            Kind = 2,
            ReturnsInvoiceId = repaired.SalesInvoiceId,
        }, Line(labour, 1m, 15m));

        waived.StockDocumentId.ShouldBeNull();
        (await PostedToAsync(client, waived.JournalVoucherId, "SALES-RETURN")).ShouldBe(15m);
    }

    [Theory]
    [InlineData(ItemType.Service)]
    [InlineData(ItemType.NonStock)]
    public async Task What_is_not_kept_in_stock_is_written_off_as_it_is_bought(ItemType type)
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        Guid item = await ItemAsync(client, masters, type);

        PostPurchaseInvoiceResponse posted = await BuyAsync(
            client, masters, new { }, Line(item, 2m, 25m));

        posted.StockDocumentId.ShouldBeNull();
        posted.StockDocumentNumber.ShouldBeNull();
        (await PostedToAsync(client, posted.JournalVoucherId, "CONSUMPTION")).ShouldBe(50m);
        (await PostedToAsync(client, posted.JournalVoucherId, "GOODS-RECEIVED")).ShouldBe(0m);

        HttpResponseMessage cancelled = await client.PostAsJsonAsync(
            $"{Purchases}/{posted.PurchaseInvoiceId}/cancel", new { Reason = "Billed twice" });
        cancelled.StatusCode.ShouldBe(
            HttpStatusCode.NoContent, await cancelled.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_purchase_of_goods_and_a_service_keeps_the_goods_and_expenses_the_service()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        Guid fitting = await ItemAsync(client, masters, ItemType.Service);

        PostPurchaseInvoiceResponse posted = await BuyAsync(client, masters, new { },
            Line(fitting, 1m, 12m), Line(masters.ProductId, 4m, 20m));

        (await DocumentAsync(client, posted.StockDocumentId)).Lines.Single().ProductId
            .ShouldBe(masters.ProductId);
        (await PostedToAsync(client, posted.JournalVoucherId, "GOODS-RECEIVED")).ShouldBe(80m);
        (await PostedToAsync(client, posted.JournalVoucherId, "CONSUMPTION")).ShouldBe(12m);

        // Half the goods go back at a better price than they cost, with the fitting waived:
        // the clearing account is left with nothing and the difference is the firm's gain.
        PostPurchaseInvoiceResponse back = await BuyAsync(client, masters, new
        {
            Kind = (int)PurchaseDocumentKind.Return,
            ReturnsInvoiceId = posted.PurchaseInvoiceId,
        }, Line(fitting, 1m, 12m), Line(masters.ProductId, 2m, 22m));

        back.Total.ShouldBe(56m);
        (await PostedToAsync(client, back.JournalVoucherId, "GOODS-RECEIVED")).ShouldBe(-40m);
        (await PostedToAsync(client, back.JournalVoucherId, "CONSUMPTION")).ShouldBe(-12m);
        (await PostedToAsync(client, back.JournalVoucherId, "STOCK-VARIANCE")).ShouldBe(-4m);
        (await OnHandAsync(client, masters)).ShouldBe(2m);
    }

    [Fact]
    public async Task A_note_s_goods_can_be_billed_with_the_service_that_went_with_them()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        Guid delivery = await ItemAsync(client, masters, ItemType.Service);

        // Received first and billed after, with what the supplier charged to bring them.
        Guid received = await NoteAsync(client, masters, StockDocumentType.ReceiptNote, 5m, 20m);
        PostPurchaseInvoiceResponse bought = await BuyAsync(client, masters, new
        {
            ReceiptNoteId = received,
        }, Line(masters.ProductId, 5m, 20m), Line(delivery, 1m, 9m));

        bought.StockDocumentId.ShouldBe(received);
        (await PostedToAsync(client, bought.JournalVoucherId, "GOODS-RECEIVED")).ShouldBe(100m);
        (await PostedToAsync(client, bought.JournalVoucherId, "CONSUMPTION")).ShouldBe(9m);

        // Delivered first and billed after, with a fee for it.
        Guid delivered = await NoteAsync(client, masters, StockDocumentType.DeliveryNote, 3m, 0m);
        PostSalesInvoiceResponse sold = await SellAsync(client, masters, new
        {
            DeliveryNoteId = delivered,
        }, Line(masters.ProductId, 3m, 30m), Line(delivery, 1m, 10m));

        sold.StockDocumentId.ShouldBe(delivered);
        sold.Total.ShouldBe(100m);
        (await OnHandAsync(client, masters)).ShouldBe(2m);
    }

    [Fact]
    public async Task A_job_with_a_part_and_labour_is_billed_and_paid()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        Guid labour = await ItemAsync(client, masters, ItemType.Service);
        await BuyAsync(client, masters, new { }, Line(masters.ProductId, 5m, 20m));

        HttpResponseMessage taken = await client.PostAsJsonAsync("/api/v1/service/job-cards", new
        {
            Date = Today,
            masters.WarehouseId,
            CustomerLedgerId = masters.CustomerId,
            Customer = new { Name = "Counter customer", Mobile = "0550001122" },
            PaymentMode = SalesPaymentMode.Cash,
            Device = new { ItemName = "Phone" },
            Work = new { ServiceType = "Repair", Fault = "Screen broken" },
            Lines = new[] { Line(masters.ProductId, 1m, 60m), Line(labour, 1m, 25m) },
        });
        taken.StatusCode.ShouldBe(HttpStatusCode.Created, await taken.Content.ReadAsStringAsync());
        Guid job = await taken.Content.ReadFromJsonAsync<Guid>();

        HttpResponseMessage billed = await client.PostAsJsonAsync(
            $"/api/v1/service/job-cards/{job}/sales-invoice",
            new { PaidInFull = true, ReceivedIntoLedgerId = await CashAsync(client) });
        billed.StatusCode.ShouldBe(HttpStatusCode.Created, await billed.Content.ReadAsStringAsync());
        Guid invoice = (await billed.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;

        HttpResponseMessage posted = await client.PostAsJsonAsync($"{Sales}/{invoice}/post", new { });
        posted.StatusCode.ShouldBe(HttpStatusCode.OK, await posted.Content.ReadAsStringAsync());

        SalesInvoiceDetail sale = await SaleAsync(client, invoice);
        sale.Header.Total.ShouldBe(85m);
        sale.AmountReceived.ShouldBe(85m);
        sale.ReceiptVoucherId.ShouldNotBeNull();
        (await OnHandAsync(client, masters)).ShouldBe(4m);
    }

    // ------------------------------------------------------------------ scaffolding

    private static object Line(Guid productId, decimal quantity, decimal rate) =>
        new { ProductId = productId, Quantity = quantity, Rate = rate, TaxPercentage = 0m };

    /// <summary>Adds an item of a type beside the test's product, in its category and unit.</summary>
    private static async Task<Guid> ItemAsync(HttpClient client, TestMasters masters, ItemType type)
    {
        JsonElement beside = await client.GetFromJsonAsync<JsonElement>(
            $"/api/v1/inventory/products/{masters.ProductId}");
        string code = $"TSV{Guid.NewGuid().ToString("N")[..8].ToUpperInvariant()}";

        HttpResponseMessage response = await client.PostAsJsonAsync("/api/v1/inventory/products", new
        {
            Code = code,
            Description = $"{type} {code}",
            CategoryId = beside.GetProperty("categoryId").GetGuid(),
            StockUnitId = masters.UnitId,
            ItemType = type,
        });
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());

        return await response.Content.ReadFromJsonAsync<Guid>();
    }

    private static async Task<PostSalesInvoiceResponse> SellAsync(
        HttpClient client, TestMasters masters, object more, params object[] lines)
    {
        Guid id = (await EnterAsync(client, Sales, new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Lines = lines,
        }, more)).GetProperty("salesInvoiceId").GetGuid();

        HttpResponseMessage posted = await client.PostAsJsonAsync($"{Sales}/{id}/post", new { });
        posted.StatusCode.ShouldBe(HttpStatusCode.OK, await posted.Content.ReadAsStringAsync());

        return (await posted.Content.ReadFromJsonAsync<PostSalesInvoiceResponse>())!;
    }

    private static async Task<PostPurchaseInvoiceResponse> BuyAsync(
        HttpClient client, TestMasters masters, object more, params object[] lines)
    {
        Guid id = (await EnterAsync(client, Purchases, new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            masters.WarehouseId,
            SupplierInvoiceNumber = $"INV-{Guid.NewGuid().ToString("N")[..8]}",
            SupplierInvoiceDate = Today,
            Lines = lines,
        }, more)).GetProperty("purchaseInvoiceId").GetGuid();

        HttpResponseMessage posted = await client.PostAsJsonAsync($"{Purchases}/{id}/post", new { });
        posted.StatusCode.ShouldBe(HttpStatusCode.OK, await posted.Content.ReadAsStringAsync());

        return (await posted.Content.ReadFromJsonAsync<PostPurchaseInvoiceResponse>())!;
    }

    /// <summary>Enters a document from what every one of them says and what this one adds.</summary>
    private static async Task<JsonElement> EnterAsync(
        HttpClient client, string address, object document, object more)
    {
        Dictionary<string, object?> body = document.GetType().GetProperties()
            .Concat(more.GetType().GetProperties())
            .ToDictionary(
                property => property.Name,
                property => property.GetValue(
                    property.DeclaringType == more.GetType() ? more : document));

        HttpResponseMessage response = await client.PostAsJsonAsync(address, body);
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());

        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task<Guid> NoteAsync(
        HttpClient client, TestMasters masters, StockDocumentType type, decimal quantity, decimal rate)
    {
        HttpResponseMessage response = await client.PostAsJsonAsync($"{Stock}/documents", new
        {
            Type = type,
            Date = Today,
            masters.WarehouseId,
            PartyLedgerId = type == StockDocumentType.DeliveryNote ? masters.CustomerId : masters.SupplierId,
            Lines = new[] { new { masters.ProductId, Quantity = quantity, Rate = rate } },
        });
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());

        return (await response.Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("stockDocumentId").GetGuid();
    }

    private static async Task<SalesInvoiceDetail> SaleAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<SalesInvoiceDetail>($"{Sales}/{id}"))!;

    private static async Task<StockDocumentDetail> DocumentAsync(HttpClient client, Guid? id) =>
        (await client.GetFromJsonAsync<StockDocumentDetail>($"{Stock}/documents/{id.ShouldNotBeNull()}"))!;

    /// <summary>What a journal put on one of the firm's accounts: debits above nothing.</summary>
    private static async Task<decimal> PostedToAsync(HttpClient client, Guid? journalId, string code)
    {
        Guid account = (await client.GetFromJsonAsync<List<LedgerSummary>>("/api/v1/accounting/ledgers"))!
            .Single(ledger => ledger.Code == code).LedgerId;
        VoucherDetailResponse journal = (await client.GetFromJsonAsync<VoucherDetailResponse>(
            $"{Vouchers}/{journalId.ShouldNotBeNull()}"))!;

        return journal.Lines
            .Where(line => line.LedgerId == account)
            .Sum(line => line.DebitAmount - line.CreditAmount);
    }

    private static async Task<Guid> CashAsync(HttpClient client) =>
        (await client.GetFromJsonAsync<List<LedgerSummary>>("/api/v1/accounting/ledgers"))!
            .First(ledger => ledger.Kind == LedgerKind.Cash).LedgerId;

    private static async Task<decimal> OnHandAsync(HttpClient client, TestMasters masters) =>
        (await client.GetFromJsonAsync<StockValuationReport>(
            $"{Stock}/valuation?warehouseId={masters.WarehouseId}&includeZero=true"))!
            .Rows.Where(row => row.ProductId == masters.ProductId)
            .Sum(row => row.Quantity);
}
