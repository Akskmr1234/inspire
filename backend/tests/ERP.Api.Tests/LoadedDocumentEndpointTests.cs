using System.Net;
using System.Net.Http.Json;
using ERP.Application.Abstractions;
using ERP.Application.Inventory.Stock;
using ERP.Application.Purchase;
using ERP.Application.Sales;
using ERP.Domain.Inventory;
using ERP.Domain.Purchase;
using ERP.Domain.Sales;

namespace ERP.Api.Tests;

/// <summary>
/// A sale or purchase entered from another document - an order, a delivery or receipt note -
/// rather than raised from it: the entry screen's Load from.
/// </summary>
/// <remarks>
/// What is checked is that the document it came from knows. Goods that went with a note do not
/// leave a second time, and goods billed come off the order they were ordered on.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class LoadedDocumentEndpointTests
{
    private const string Stock = "/api/v1/inventory/stock";
    private const string Sales = "/api/v1/sales";
    private const string Purchase = "/api/v1/purchase";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private readonly ApiFactory _factory;

    public LoadedDocumentEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_sale_loaded_from_a_delivery_note_bills_it_and_takes_nothing_more_out()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, masters, 10m);
        Guid note = await NoteAsync(client, StockDocumentType.DeliveryNote, masters, 3m);
        (await AwaitingBillAsync(client)).ShouldContain(note);

        SalesInvoiceResponse sale = await SellAsync(client, masters, 3m, deliveryNoteId: note);

        (await OnHandAsync(client, masters)).ShouldBe(7m);
        (await AwaitingBillAsync(client)).ShouldNotContain(note);

        StockDocumentDetail billed = await ReadNoteAsync(client, note);
        billed.InvoiceId.ShouldBe(sale.SalesInvoiceId);

        // Billed once: the counter that loads it again is told so, and nothing is saved.
        HttpResponseMessage again = await PostSaleAsync(client, masters, 3m, deliveryNoteId: note);
        again.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await again.Content.ReadAsStringAsync()).ShouldContain("StockDocument.NoteAlreadyBilled");
        (await OnHandAsync(client, masters)).ShouldBe(7m);
    }

    [Fact]
    public async Task A_sale_loaded_from_a_delivery_note_bills_exactly_what_was_delivered()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, masters, 10m);
        Guid note = await NoteAsync(client, StockDocumentType.DeliveryNote, masters, 3m);

        HttpResponseMessage more = await PostSaleAsync(client, masters, 4m, deliveryNoteId: note);

        more.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await more.Content.ReadAsStringAsync()).ShouldContain("StockDocument.NoteQuantityDiffers");

        // The refusal left no draft behind it: the note is still there to be billed.
        (await ReadNoteAsync(client, note)).InvoiceId.ShouldBeNull();
        await SellAsync(client, masters, 3m, deliveryNoteId: note);
    }

    [Fact]
    public async Task A_sale_loaded_from_an_order_takes_its_goods_off_the_order()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, masters, 20m);
        Guid order = await OrderedAsync(client, masters, 10m);

        await SellAsync(client, masters, 4m, salesOrderId: order);
        SalesOrderDetail midway = await OrderAsync(client, order);
        midway.Header.Status.ShouldBe(SalesOrderStatus.Confirmed);
        midway.Lines[0].OutstandingQuantity.ShouldBe(6m);

        // More than was left: the extra is a sale beyond the order.
        SalesInvoiceResponse rest = await SellAsync(client, masters, 8m, salesOrderId: order);
        SalesOrderDetail filled = await OrderAsync(client, order);
        filled.Header.Status.ShouldBe(SalesOrderStatus.Completed);
        filled.Lines[0].OutstandingQuantity.ShouldBe(0m);

        // Nothing is left on it to bill.
        HttpResponseMessage again = await PostSaleAsync(client, masters, 1m, salesOrderId: order);
        again.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await again.Content.ReadAsStringAsync()).ShouldContain("SalesOrder.NotOpen");

        // Cancelling the sale puts its goods back on order.
        (await client.PostAsJsonAsync(
            $"{Sales}/invoices/{rest.SalesInvoiceId}/cancel", new { Reason = "Not collected" }))
            .StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await OrderAsync(client, order)).Lines[0].OutstandingQuantity.ShouldBe(6m);
    }

    [Fact]
    public async Task A_sale_is_raised_only_from_a_confirmed_order_of_the_same_customer()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        TestMasters others = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, masters, 10m);

        Guid draft = await OrderedAsync(client, masters, 5m, confirm: false);
        HttpResponseMessage early = await PostSaleAsync(client, masters, 5m, salesOrderId: draft);
        early.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await early.Content.ReadAsStringAsync()).ShouldContain("SalesOrder.NotOpen");

        Guid order = await OrderedAsync(client, masters, 5m);
        HttpResponseMessage astray = await PostSaleAsync(
            client, masters with { CustomerId = others.CustomerId }, 5m, salesOrderId: order);
        astray.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await astray.Content.ReadAsStringAsync()).ShouldContain("SalesOrder.OtherCustomer");

        (await OrderAsync(client, order)).Lines[0].OutstandingQuantity.ShouldBe(5m);
    }

    [Fact]
    public async Task Billing_a_note_filled_from_an_order_finishes_the_order_at_its_own_price()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, masters, 20m);

        // The shelf price has moved since the order was taken at 50.
        (await client.PutAsJsonAsync($"/api/v1/inventory/products/{masters.ProductId}/rates", new
        {
            CostingMethod = CostingMethod.AverageRate,
            Cost = 20m,
            RetailRate = 70m,
        })).StatusCode.ShouldBe(HttpStatusCode.NoContent);

        Guid order = await OrderedAsync(client, masters, 10m, discount: 20m);
        string number = (await OrderAsync(client, order)).Header.Number;

        // Six of the ten delivered: billed at what was agreed, with six tenths of the discount.
        Guid first = await NoteAsync(client, StockDocumentType.DeliveryNote, masters, 6m, number);
        HttpResponseMessage raised = await client.PostAsJsonAsync(
            $"{Stock}/documents/{first}/sales-invoice", new { Date = Today });
        raised.StatusCode.ShouldBe(HttpStatusCode.Created, await raised.Content.ReadAsStringAsync());
        (await raised.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.Taxable.ShouldBe(288m);
        (await OrderAsync(client, order)).Lines[0].OutstandingQuantity.ShouldBe(4m);

        // The rest, through the entry screen, which names the note alone.
        Guid second = await NoteAsync(client, StockDocumentType.DeliveryNote, masters, 4m, number);
        await SellAsync(client, masters, 4m, deliveryNoteId: second);
        (await OrderAsync(client, order)).Header.Status.ShouldBe(SalesOrderStatus.Completed);
        (await OnHandAsync(client, masters)).ShouldBe(10m);
    }

    [Fact]
    public async Task An_order_is_billed_for_what_no_delivery_note_has_taken()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, masters, 20m);
        Guid order = await OrderedAsync(client, masters, 10m);
        string number = (await OrderAsync(client, order)).Header.Number;
        Guid note = await NoteAsync(client, StockDocumentType.DeliveryNote, masters, 6m, number);

        // Six are at the customer's already, waiting for the note to be billed.
        SalesOrderDetail delivered = await OrderAsync(client, order);
        delivered.Lines[0].OutstandingQuantity.ShouldBe(10m);
        delivered.Lines[0].NotedQuantity.ShouldBe(6m);

        // So the order's own bill is for the other four, and posting it takes out only those.
        HttpResponseMessage raised = await client.PostAsJsonAsync($"{Sales}/orders/{order}/convert", new { });
        raised.StatusCode.ShouldBe(HttpStatusCode.Created, await raised.Content.ReadAsStringAsync());
        SalesInvoiceResponse sale = (await raised.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!;
        sale.Taxable.ShouldBe(200m);
        (await client.PostAsJsonAsync($"{Sales}/invoices/{sale.SalesInvoiceId}/post", new { }))
            .IsSuccessStatusCode.ShouldBeTrue();
        (await OnHandAsync(client, masters)).ShouldBe(10m);

        HttpResponseMessage again = await client.PostAsJsonAsync($"{Sales}/orders/{order}/convert", new { });
        again.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await again.Content.ReadAsStringAsync()).ShouldContain("SalesOrder.OnDeliveryNotes");

        await SellAsync(client, masters, 6m, deliveryNoteId: note);
        SalesOrderDetail filled = await OrderAsync(client, order);
        filled.Header.Status.ShouldBe(SalesOrderStatus.Completed);
        filled.Lines[0].NotedQuantity.ShouldBe(0m);
        (await OnHandAsync(client, masters)).ShouldBe(10m);
    }

    [Fact]
    public async Task A_purchase_order_is_billed_for_what_no_receipt_note_has_brought()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        Guid order = await RequestedAsync(client, masters, 10m);
        string number = (await RequestAsync(client, order)).Header.Number;
        Guid note = await NoteAsync(client, StockDocumentType.ReceiptNote, masters, 6m, number);

        (await RequestAsync(client, order)).Lines[0].NotedQuantity.ShouldBe(6m);

        HttpResponseMessage raised = await client.PostAsJsonAsync($"{Purchase}/orders/{order}/convert", new { });
        raised.StatusCode.ShouldBe(HttpStatusCode.Created, await raised.Content.ReadAsStringAsync());
        (await raised.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!.Taxable.ShouldBe(80m);

        HttpResponseMessage again = await client.PostAsJsonAsync($"{Purchase}/orders/{order}/convert", new { });
        again.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await again.Content.ReadAsStringAsync()).ShouldContain("PurchaseOrder.OnReceiptNotes");

        await BuyAsync(client, masters, 6m, receiptNoteId: note);
        (await RequestAsync(client, order)).Header.Status.ShouldBe(PurchaseOrderStatus.Completed);
    }

    [Fact]
    public async Task A_purchase_loaded_from_an_order_takes_its_goods_off_the_order()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        Guid order = await RequestedAsync(client, masters, 10m);

        await BuyAsync(client, masters, 4m, purchaseOrderId: order);
        (await RequestAsync(client, order)).Lines[0].OutstandingQuantity.ShouldBe(6m);

        PurchaseInvoiceResponse rest = await BuyAsync(client, masters, 6m, purchaseOrderId: order);
        (await RequestAsync(client, order)).Header.Status.ShouldBe(PurchaseOrderStatus.Completed);
        (await OnHandAsync(client, masters)).ShouldBe(10m);

        (await client.PostAsJsonAsync(
            $"{Purchase}/invoices/{rest.PurchaseInvoiceId}/cancel", new { Reason = "Sent back" }))
            .StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await RequestAsync(client, order)).Lines[0].OutstandingQuantity.ShouldBe(6m);
    }

    [Fact]
    public async Task A_purchase_loaded_from_a_receipt_note_pays_for_it_and_finishes_its_order()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        Guid order = await RequestedAsync(client, masters, 10m);
        string number = (await RequestAsync(client, order)).Header.Number;

        // Half billed on the entry screen, half raised from the note itself.
        Guid first = await NoteAsync(client, StockDocumentType.ReceiptNote, masters, 5m, number);
        PurchaseInvoiceResponse entered = await BuyAsync(client, masters, 5m, receiptNoteId: first);
        (await OnHandAsync(client, masters)).ShouldBe(5m);
        (await ReadNoteAsync(client, first)).InvoiceId.ShouldBe(entered.PurchaseInvoiceId);
        (await RequestAsync(client, order)).Lines[0].OutstandingQuantity.ShouldBe(5m);

        HttpResponseMessage again = await PostPurchaseAsync(client, masters, 5m, receiptNoteId: first);
        again.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await again.Content.ReadAsStringAsync()).ShouldContain("StockDocument.NoteAlreadyBilled");

        Guid second = await NoteAsync(client, StockDocumentType.ReceiptNote, masters, 5m, number);
        HttpResponseMessage raised = await client.PostAsJsonAsync(
            $"{Stock}/documents/{second}/purchase-invoice", new { });
        raised.StatusCode.ShouldBe(HttpStatusCode.Created, await raised.Content.ReadAsStringAsync());
        (await RequestAsync(client, order)).Header.Status.ShouldBe(PurchaseOrderStatus.Completed);
        (await OnHandAsync(client, masters)).ShouldBe(10m);
    }

    [Fact]
    public async Task A_document_to_load_from_is_found_by_its_number_or_its_party()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        string tag = masters.ProductCode[3..];
        await ReceiveAsync(client, masters, 20m);

        SalesInvoiceResponse sale = await SellAsync(client, masters, 1m);
        PurchaseInvoiceResponse purchase = await BuyAsync(client, masters, 1m);
        Guid order = await OrderedAsync(client, masters, 1m);
        Guid request = await RequestedAsync(client, masters, 1m);

        // By name, by code, and by a number and a name together, in any order.
        foreach (string search in new[] { $"customer {tag}", $"tcu{tag}", $"{tag} {sale.Number}" })
        {
            (await FoundAsync<SalesInvoiceSummary>(client, $"{Sales}/invoices", search))
                .Select(row => row.SalesInvoiceId).ShouldBe([sale.SalesInvoiceId], search);
        }

        foreach (string search in new[] { $"{tag} supplier", $"tsp{tag}", $"{purchase.Number} {tag}" })
        {
            (await FoundAsync<PurchaseInvoiceSummary>(client, $"{Purchase}/invoices", search))
                .Select(row => row.PurchaseInvoiceId).ShouldBe([purchase.PurchaseInvoiceId], search);
        }

        (await FoundAsync<SalesOrderSummary>(client, $"{Sales}/orders", $"customer {tag}"))
            .Select(row => row.SalesOrderId).ShouldBe([order]);
        (await FoundAsync<PurchaseOrderSummary>(client, $"{Purchase}/orders", $"supplier {tag}"))
            .Select(row => row.PurchaseOrderId).ShouldBe([request]);

        // Every word has to be there: the right customer with a number of nobody's is nothing.
        (await FoundAsync<SalesInvoiceSummary>(client, $"{Sales}/invoices", $"{tag} NOPE/1")).ShouldBeEmpty();
    }

    private static async Task<IReadOnlyList<TRow>> FoundAsync<TRow>(HttpClient client, string list, string search) =>
        (await client.GetFromJsonAsync<PagedResult<TRow>>(
            $"{list}?page=1&pageSize=50&search={Uri.EscapeDataString(search)}"))!.Items;

    private static async Task<SalesInvoiceResponse> SellAsync(
        HttpClient client,
        TestMasters masters,
        decimal quantity,
        Guid? salesOrderId = null,
        Guid? deliveryNoteId = null)
    {
        HttpResponseMessage response = await PostSaleAsync(
            client, masters, quantity, salesOrderId, deliveryNoteId);
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());

        return (await response.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!;
    }

    private static Task<HttpResponseMessage> PostSaleAsync(
        HttpClient client,
        TestMasters masters,
        decimal quantity,
        Guid? salesOrderId = null,
        Guid? deliveryNoteId = null) =>
        client.PostAsJsonAsync($"{Sales}/invoices", new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = quantity, Rate = 50m } },
            SalesOrderId = salesOrderId,
            DeliveryNoteId = deliveryNoteId,
            Post = true,
        });

    private static async Task<PurchaseInvoiceResponse> BuyAsync(
        HttpClient client,
        TestMasters masters,
        decimal quantity,
        Guid? purchaseOrderId = null,
        Guid? receiptNoteId = null)
    {
        HttpResponseMessage response = await PostPurchaseAsync(
            client, masters, quantity, purchaseOrderId, receiptNoteId);
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());

        return (await response.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!;
    }

    private static Task<HttpResponseMessage> PostPurchaseAsync(
        HttpClient client,
        TestMasters masters,
        decimal quantity,
        Guid? purchaseOrderId = null,
        Guid? receiptNoteId = null) =>
        client.PostAsJsonAsync($"{Purchase}/invoices", new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = quantity, Rate = 20m } },
            PurchaseOrderId = purchaseOrderId,
            ReceiptNoteId = receiptNoteId,
            Post = true,
        });

    private static async Task<Guid> OrderedAsync(
        HttpClient client,
        TestMasters masters,
        decimal quantity,
        decimal discount = 0m,
        bool confirm = true)
    {
        HttpResponseMessage created = await client.PostAsJsonAsync($"{Sales}/orders", new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = quantity, Rate = 50m, Discount = discount } },
        });
        created.StatusCode.ShouldBe(HttpStatusCode.Created, await created.Content.ReadAsStringAsync());
        Guid id = (await created.Content.ReadFromJsonAsync<SalesOrderResponse>())!.SalesOrderId;

        if (confirm)
        {
            HttpResponseMessage confirmed = await client.PostAsJsonAsync($"{Sales}/orders/{id}/confirm", new { });
            confirmed.IsSuccessStatusCode.ShouldBeTrue(await confirmed.Content.ReadAsStringAsync());
        }

        return id;
    }

    private static async Task<SalesOrderDetail> OrderAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<SalesOrderDetail>($"{Sales}/orders/{id}"))!;

    private static async Task<Guid> RequestedAsync(HttpClient client, TestMasters masters, decimal quantity)
    {
        HttpResponseMessage created = await client.PostAsJsonAsync($"{Purchase}/orders", new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = quantity, Rate = 20m } },
        });
        created.StatusCode.ShouldBe(HttpStatusCode.Created, await created.Content.ReadAsStringAsync());
        Guid id = (await created.Content.ReadFromJsonAsync<PurchaseOrderResponse>())!.PurchaseOrderId;

        HttpResponseMessage confirmed = await client.PostAsJsonAsync($"{Purchase}/orders/{id}/confirm", new { });
        confirmed.IsSuccessStatusCode.ShouldBeTrue(await confirmed.Content.ReadAsStringAsync());

        return id;
    }

    private static async Task<PurchaseOrderDetail> RequestAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<PurchaseOrderDetail>($"{Purchase}/orders/{id}"))!;

    private static async Task<Guid> NoteAsync(
        HttpClient client,
        StockDocumentType type,
        TestMasters masters,
        decimal quantity,
        string? reference = null)
    {
        HttpResponseMessage response = await client.PostAsJsonAsync($"{Stock}/documents", new
        {
            Type = type,
            Date = Today,
            masters.WarehouseId,
            PartyLedgerId = type == StockDocumentType.DeliveryNote ? masters.CustomerId : masters.SupplierId,
            ReferenceNumber = reference,
            Lines = new[]
            {
                // Goods going out are valued at what they cost; only goods coming in say a rate.
                new { masters.ProductId, Quantity = quantity, Rate = type == StockDocumentType.ReceiptNote ? 20m : 0m },
            },
        });
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());

        return (await response.Content.ReadFromJsonAsync<CreateStockDocumentResponse>())!.StockDocumentId;
    }

    private static async Task<StockDocumentDetail> ReadNoteAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<StockDocumentDetail>($"{Stock}/documents/{id}"))!;

    /// <summary>The notes a new bill can be loaded from, as the entry screen asks for them.</summary>
    private static async Task<IReadOnlyList<Guid>> AwaitingBillAsync(HttpClient client) =>
        [
            .. (await client.GetFromJsonAsync<IReadOnlyList<StockDocumentSummary>>(
                $"{Stock}/documents?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}&awaitingBill=true"))!
                .Select(note => note.Id),
        ];

    private static async Task ReceiveAsync(HttpClient client, TestMasters masters, decimal quantity)
    {
        HttpResponseMessage response = await client.PostAsJsonAsync($"{Stock}/documents", new
        {
            Type = StockDocumentType.MaterialReceipt,
            Date = Today,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = quantity, Rate = 20m } },
        });
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
    }

    private static async Task<decimal> OnHandAsync(HttpClient client, TestMasters masters) =>
        (await client.GetFromJsonAsync<StockValuationReport>(
            $"{Stock}/valuation?warehouseId={masters.WarehouseId}&includeZero=true"))!
            .Rows.Where(row => row.ProductId == masters.ProductId)
            .Sum(row => row.Quantity);
}
