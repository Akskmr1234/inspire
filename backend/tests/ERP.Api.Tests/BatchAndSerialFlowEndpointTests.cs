using System.Net;
using System.Net.Http.Json;
using ERP.Application.Inventory.Stock;
using ERP.Application.Platform.Settings;
using ERP.Application.Purchase;
using ERP.Application.Sales;
using ERP.Domain.Inventory;

namespace ERP.Api.Tests;

/// <summary>Batches and serial numbers through every document that moves stock.</summary>
/// <remarks>
/// What the firm asked for in one place: numbers given to batches as goods arrive, or typed
/// where the firm would rather; units named or not as they come and go; and the two kept in
/// step with the stock whichever screen moved it.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class BatchAndSerialFlowEndpointTests
{
    private const string Stock = "/api/v1/inventory/stock";
    private const string Purchases = "/api/v1/purchase/invoices";
    private const string Sales = "/api/v1/sales/invoices";
    private const string Policies = "/api/v1/settings/policies";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="BatchAndSerialFlowEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public BatchAndSerialFlowEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_purchase_with_no_batch_number_is_given_the_next_one_and_keeps_it_when_corrected()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, batches: true);
        DateOnly expiry = Today.AddDays(90);

        Guid first = await BuyAsync(client, masters, new { masters.ProductId, Quantity = 10m, Rate = 5m });
        await BuyAsync(client, masters, new { masters.ProductId, Quantity = 4m, Rate = 6m, ExpiresOn = expiry });

        // The bill says which batch the goods went into, so it prints and a return can name it.
        (await PurchaseAsync(client, first)).Lines.Single().BatchNumber.ShouldBe("A001");

        IReadOnlyList<BatchStockRow> held = await BatchesAsync(client, masters);
        held.Single(row => row.BatchNumber == "A001").Quantity.ShouldBe(10m);
        held.Single(row => row.BatchNumber == "A002").ExpiresOn.ShouldBe(expiry);

        // Corrected to eight, with the expiry nobody had to hand the first time: the same
        // batch, not a third one.
        HttpResponseMessage corrected = await client.PutAsJsonAsync(
            $"{Purchases}/{first}",
            Purchase(masters, new
            {
                masters.ProductId, Quantity = 8m, Rate = 5m, BatchNumber = "A001", ExpiresOn = expiry,
            }));

        corrected.StatusCode.ShouldBe(HttpStatusCode.OK, await corrected.Content.ReadAsStringAsync());

        held = await BatchesAsync(client, masters);
        held.Count.ShouldBe(2);
        held.Single(row => row.BatchNumber == "A001").Quantity.ShouldBe(8m);
        held.Single(row => row.BatchNumber == "A001").ExpiresOn.ShouldBe(expiry);
    }

    [Fact]
    public async Task With_auto_batch_off_the_number_has_to_be_entered()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, batches: true);

        try
        {
            await SetAsync(client, new FirmPolicies(AutoBatchNumbers: false));

            HttpResponseMessage purchase = await client.PostAsJsonAsync(
                Purchases, Purchase(masters, new { masters.ProductId, Quantity = 3m, Rate = 5m }));
            purchase.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
            (await purchase.Content.ReadAsStringAsync()).ShouldContain("PurchaseInvoice.BatchNumberRequired");

            HttpResponseMessage opening = await MoveAsync(
                client, StockDocumentType.OpeningStock, masters,
                new { masters.ProductId, Quantity = 3m, Rate = 5m });
            opening.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
            (await opening.Content.ReadAsStringAsync()).ShouldContain("StockDocument.BatchNumberRequired");

            // Typed, it goes in; and a purchase typed the same way joins the same batch.
            await MovedAsync(
                client, StockDocumentType.OpeningStock, masters,
                new { masters.ProductId, Quantity = 3m, Rate = 5m, BatchNumber = "LOT-9" });
            await BuyAsync(client, masters, new { masters.ProductId, Quantity = 2m, Rate = 5m, BatchNumber = "lot-9" });

            BatchStockRow only = (await BatchesAsync(client, masters)).Single();
            only.BatchNumber.ShouldBe("LOT-9");
            only.Quantity.ShouldBe(5m);
        }
        finally
        {
            await SetAsync(client, FirmPolicies.Default);
        }
    }

    [Fact]
    public async Task A_product_joins_batch_tracking_only_where_the_firm_uses_it_and_leaves_it_only_empty()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);

        try
        {
            await SetAsync(client, new FirmPolicies(BatchManagement: false));

            HttpResponseMessage refused = await TrackAsync(client, masters, batches: true, serials: false);
            refused.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
            (await refused.Content.ReadAsStringAsync()).ShouldContain("Product.BatchManagementOff");
        }
        finally
        {
            await SetAsync(client, FirmPolicies.Default);
        }

        (await TrackAsync(client, masters, batches: true, serials: false))
            .StatusCode.ShouldBe(HttpStatusCode.NoContent);
        await BuyAsync(client, masters, new { masters.ProductId, Quantity = 3m, Rate = 5m });

        HttpResponseMessage held = await TrackAsync(client, masters, batches: false, serials: false);
        held.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await held.Content.ReadAsStringAsync()).ShouldContain("Product.BatchTrackingHoldsStock");
    }

    [Fact]
    public async Task An_order_is_invoiced_out_of_the_batches_that_expire_first()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, batches: true);

        await BuyAsync(client, masters, new { masters.ProductId, Quantity = 10m, Rate = 5m, BatchNumber = "LATER", ExpiresOn = Today.AddDays(200) });
        await BuyAsync(client, masters, new { masters.ProductId, Quantity = 4m, Rate = 5m, BatchNumber = "SOONER", ExpiresOn = Today.AddDays(20) });
        await BuyAsync(client, masters, new { masters.ProductId, Quantity = 9m, Rate = 5m, BatchNumber = "GONE", ExpiresOn = Today.AddDays(-1) });

        Guid order = await OrderAsync(client, masters, 6m);

        HttpResponseMessage converted = await client.PostAsJsonAsync(
            $"/api/v1/sales/orders/{order}/convert", new { });
        converted.StatusCode.ShouldBe(HttpStatusCode.Created, await converted.Content.ReadAsStringAsync());
        SalesInvoiceResponse invoice = (await converted.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!;
        invoice.Taxable.ShouldBe(60m);

        await PostedAsync(client, $"{Sales}/{invoice.SalesInvoiceId}");

        // The bill names each batch and when it expires, for the screen and for the print.
        (await client.GetFromJsonAsync<SalesInvoiceDetail>($"{Sales}/{invoice.SalesInvoiceId}"))!
            .Lines.Select(line => (line.BatchNumber, line.ExpiresOn, line.Quantity))
            .ShouldBe([("SOONER", Today.AddDays(20), 4m), ("LATER", Today.AddDays(200), 2m)]);

        // Four from the one that expires first and the other two from the next. The batch
        // already past its date is left alone.
        IReadOnlyList<BatchStockRow> left = await BatchesAsync(client, masters);
        left.ShouldNotContain(row => row.BatchNumber == "SOONER");
        left.Single(row => row.BatchNumber == "LATER").Quantity.ShouldBe(8m);
        left.Single(row => row.BatchNumber == "GONE").Quantity.ShouldBe(9m);

        // More than the batches hold is refused as itself, before a draft is raised.
        Guid tooMuch = await OrderAsync(client, masters, 20m);
        HttpResponseMessage refused = await client.PostAsJsonAsync(
            $"/api/v1/sales/orders/{tooMuch}/convert", new { });
        refused.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await refused.Content.ReadAsStringAsync()).ShouldContain("Batch.NotEnoughOnShelf");
    }

    [Fact]
    public async Task Units_written_off_or_found_missing_leave_the_shelf_and_come_back_if_that_is_undone()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, serials: true);
        string[] units = Units(3);

        await MovedAsync(
            client, StockDocumentType.OpeningStock, masters,
            new { masters.ProductId, Quantity = 5m, Rate = 100m, SerialNumbers = units });

        // An adjustment down names the unit that went.
        await MovedAsync(
            client, StockDocumentType.StockAdjustment, masters,
            new { masters.ProductId, Quantity = -1m, SerialNumbers = new[] { units[0] } });
        (await ShelfAsync(client, masters)).ShouldBe([units[1], units[2]], ignoreOrder: true);

        // A count of three where four are expected, naming the one that is missing.
        CreateStockDocumentResponse count = await MovedAsync(
            client, StockDocumentType.PhysicalVerification, masters,
            new { masters.ProductId, Quantity = 3m, SerialNumbers = new[] { units[1] } });
        (await ShelfAsync(client, masters)).ShouldBe([units[2]]);

        HttpResponseMessage undone = await client.PostAsJsonAsync(
            $"{Stock}/documents/{count.StockDocumentId}/cancel", new { Reason = "Found behind the counter" });
        undone.StatusCode.ShouldBe(HttpStatusCode.NoContent, await undone.Content.ReadAsStringAsync());
        (await ShelfAsync(client, masters)).ShouldBe([units[1], units[2]], ignoreOrder: true);

        // Naming more units than the count differs by would lose one that is on the shelf.
        HttpResponseMessage tooMany = await MoveAsync(
            client, StockDocumentType.PhysicalVerification, masters,
            new { masters.ProductId, Quantity = 4m, SerialNumbers = new[] { units[1] } });
        tooMany.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await tooMany.Content.ReadAsStringAsync()).ShouldContain("StockDocument.SerialCountMismatch");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Once_only_numbered_units_are_left_the_ones_going_out_have_to_be_named(bool batches)
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, batches, serials: true);
        string[] units = Units(3);
        string? batch = batches ? "A001" : null;

        await MovedAsync(
            client, StockDocumentType.OpeningStock, masters,
            new { masters.ProductId, Quantity = 4m, Rate = 100m, BatchNumber = batch, SerialNumbers = units });

        // One of the four has no number, so one can go by quantity alone and two cannot.
        await RefusedAsync(
            client, StockDocumentType.MaterialIssue, masters,
            new { masters.ProductId, Quantity = 2m, BatchNumber = batch },
            "Only 1 in stock without a serial number. Choose the ones to take.");
        await MovedAsync(
            client, StockDocumentType.MaterialIssue, masters,
            new { masters.ProductId, Quantity = 1m, BatchNumber = batch });

        await RefusedAsync(
            client, StockDocumentType.DamagedStock, masters,
            new { masters.ProductId, Quantity = 1m, BatchNumber = batch },
            "Every unit in stock has a serial number. Choose the ones to take.");
        await RefusedAsync(
            client, StockDocumentType.PhysicalVerification, masters,
            new { masters.ProductId, Quantity = 2m, BatchNumber = batch },
            "Every unit in stock has a serial number. Choose the ones that are missing.");

        // Two go out and only one of them is named: the other is still one of the three.
        await RefusedAsync(
            client, StockDocumentType.DeliveryNote, masters,
            new { masters.ProductId, Quantity = 2m, BatchNumber = batch, SerialNumbers = new[] { units[0] } },
            "Every unit in stock has a serial number. Choose the ones to take.",
            masters.CustomerId);
        await MovedAsync(
            client, StockDocumentType.DeliveryNote, masters,
            new { masters.ProductId, Quantity = 2m, BatchNumber = batch, SerialNumbers = units[..2] },
            masters.CustomerId);

        (await ShelfAsync(client, masters)).ShouldBe([units[2]]);
    }

    [Fact]
    public async Task A_sale_or_purchase_return_of_the_last_numbered_units_has_to_name_them()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, serials: true);
        string[] units = Units(2);

        await BuyAsync(client, masters, new { masters.ProductId, Quantity = 2m, Rate = 100m, SerialNumbers = units });

        object[] unnamed = [new { masters.ProductId, Quantity = 1m, Rate = 100m, TaxPercentage = 0m }];

        HttpResponseMessage[] refusals =
        [
            await client.PostAsJsonAsync(Sales, new
            {
                Date = Today,
                CustomerLedgerId = masters.CustomerId,
                masters.WarehouseId,
                Kind = 1,
                Post = true,
                Lines = unnamed,
            }),
            await client.PostAsJsonAsync(Purchases, new
            {
                Date = Today,
                SupplierLedgerId = masters.SupplierId,
                masters.WarehouseId,
                Kind = 2,
                Post = true,
                Lines = unnamed,
            }),
        ];

        foreach (HttpResponseMessage refused in refusals)
        {
            string body = await refused.Content.ReadAsStringAsync();
            refused.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity, body);
            body.ShouldContain("StockDocument.SerialNumbersNeeded");
        }

        (await ShelfAsync(client, masters)).ShouldBe(units, ignoreOrder: true);

        await SellAsync(client, masters, new { masters.ProductId, Quantity = 1m, Rate = 150m, SerialNumbers = units[..1] });
        (await ShelfAsync(client, masters)).ShouldBe([units[1]]);
    }

    [Fact]
    public async Task Each_unit_says_whether_it_is_held_sold_or_back_with_the_supplier()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, serials: true);
        string[] units = Units(3);

        await BuyAsync(client, masters, new { masters.ProductId, Quantity = 4m, Rate = 100m, SerialNumbers = units });

        await SellAsync(client, masters, new { masters.ProductId, Quantity = 2m, Rate = 150m, SerialNumbers = new[] { units[0] } });

        HttpResponseMessage back = await client.PostAsJsonAsync(Purchases, new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            masters.WarehouseId,
            Kind = 2,
            Lines = new object[] { new { masters.ProductId, Quantity = 1m, Rate = 100m, SerialNumbers = new[] { units[1] } } },
        });
        back.StatusCode.ShouldBe(HttpStatusCode.Created, await back.Content.ReadAsStringAsync());
        await PostedAsync(
            client, $"{Purchases}/{(await back.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!.PurchaseInvoiceId}");

        List<SerialNumberView> all = (await client.GetFromJsonAsync<List<SerialNumberView>>(
            $"{Stock}/serials?productId={masters.ProductId}&includeGone=true"))!;

        SerialNumberView sold = all.Single(unit => unit.Number == units[0]);
        sold.Status.ShouldBe(SerialStatus.Issued);
        sold.LastDocumentType.ShouldBe(StockDocumentType.SalesIssue);
        sold.LastDocumentNumber.ShouldNotBeNullOrWhiteSpace();

        all.Single(unit => unit.Number == units[1]).Status.ShouldBe(SerialStatus.ReturnedToSupplier);
        all.Single(unit => unit.Number == units[2]).Status.ShouldBe(SerialStatus.InStock);

        // Repaired and sent back, it is received again under the number on its case.
        await BuyAsync(client, masters, new { masters.ProductId, Quantity = 1m, Rate = 20m, SerialNumbers = new[] { units[1] } });
        (await ShelfAsync(client, masters)).ShouldBe([units[1], units[2]], ignoreOrder: true);
    }

    [Fact]
    public async Task The_units_and_batches_on_a_note_reach_the_bill_raised_from_it()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, batches: true, serials: true);
        string[] units = Units(2);

        CreateStockDocumentResponse received = await MovedAsync(
            client, StockDocumentType.ReceiptNote, masters,
            new { masters.ProductId, Quantity = 3m, Rate = 10m, SerialNumbers = units }, masters.SupplierId);

        HttpResponseMessage billed = await client.PostAsJsonAsync(
            $"{Stock}/documents/{received.StockDocumentId}/purchase-invoice", new { Date = Today });
        billed.StatusCode.ShouldBe(HttpStatusCode.Created, await billed.Content.ReadAsStringAsync());
        Guid purchase = (await billed.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!.PurchaseInvoiceId;

        PurchaseInvoiceLineDetail bought = (await PurchaseAsync(client, purchase)).Lines.Single();
        bought.BatchNumber.ShouldBe("A001");
        bought.SerialNumbers.ShouldBe(units, ignoreOrder: true);
        await PostedAsync(client, $"{Purchases}/{purchase}");

        CreateStockDocumentResponse delivered = await MovedAsync(
            client, StockDocumentType.DeliveryNote, masters,
            new { masters.ProductId, Quantity = 1m, BatchNumber = "A001", SerialNumbers = new[] { units[0] } },
            masters.CustomerId);

        StockDocumentDetail note = (await client.GetFromJsonAsync<StockDocumentDetail>(
            $"{Stock}/documents/{delivered.StockDocumentId}"))!;
        note.Lines.Single().SerialNumbers.ShouldBe([units[0]]);

        HttpResponseMessage invoiced = await client.PostAsJsonAsync(
            $"{Stock}/documents/{delivered.StockDocumentId}/sales-invoice", new { Date = Today });
        invoiced.StatusCode.ShouldBe(HttpStatusCode.Created, await invoiced.Content.ReadAsStringAsync());
        Guid sale = (await invoiced.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;

        (await client.GetFromJsonAsync<SalesInvoiceDetail>($"{Sales}/{sale}"))!
            .Lines.Single().SerialNumbers.ShouldBe([units[0]]);

        (await ShelfAsync(client, masters)).ShouldBe([units[1]]);
        (await BatchesAsync(client, masters)).Single().Quantity.ShouldBe(2m);
    }

    [Fact]
    public async Task A_note_loaded_into_a_new_bill_keeps_its_batch_and_units_without_moving_them_again()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, batches: true, serials: true);
        string[] units = Units(3);

        CreateStockDocumentResponse received = await MovedAsync(
            client, StockDocumentType.ReceiptNote, masters,
            new { masters.ProductId, Quantity = 3m, Rate = 10m, SerialNumbers = units }, masters.SupplierId);

        // As the entry screen sends it: the lines typed out again, and the note they came from.
        Guid purchase = await BilledAsync<PurchaseInvoiceResponse>(client, Purchases, new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            masters.WarehouseId,
            Lines = new[]
            {
                new { masters.ProductId, Quantity = 3m, Rate = 10m, BatchNumber = "A001", SerialNumbers = units },
            },
            ReceiptNoteId = received.StockDocumentId,
            Post = true,
        }, bill => bill.PurchaseInvoiceId);

        PurchaseInvoiceLineDetail bought = (await PurchaseAsync(client, purchase)).Lines.Single();
        bought.BatchNumber.ShouldBe("A001");
        bought.SerialNumbers.ShouldBe(units, ignoreOrder: true);
        (await ShelfAsync(client, masters)).ShouldBe(units, ignoreOrder: true);
        (await BatchesAsync(client, masters)).Single().Quantity.ShouldBe(3m);

        CreateStockDocumentResponse delivered = await MovedAsync(
            client, StockDocumentType.DeliveryNote, masters,
            new { masters.ProductId, Quantity = 2m, BatchNumber = "A001", SerialNumbers = units[..2] },
            masters.CustomerId);

        // The units have left the shelf by now, and the bill for them still names them.
        Guid sale = await BilledAsync<SalesInvoiceResponse>(client, Sales, new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Lines = new[]
            {
                new { masters.ProductId, Quantity = 2m, Rate = 25m, BatchNumber = "A001", SerialNumbers = units[..2] },
            },
            DeliveryNoteId = delivered.StockDocumentId,
            Post = true,
        }, bill => bill.SalesInvoiceId);

        SalesInvoiceDetail sold = (await client.GetFromJsonAsync<SalesInvoiceDetail>($"{Sales}/{sale}"))!;
        sold.Lines.Single().BatchNumber.ShouldBe("A001");
        sold.Lines.Single().SerialNumbers.ShouldBe(units[..2], ignoreOrder: true);
        (await ShelfAsync(client, masters)).ShouldBe([units[2]]);
        (await BatchesAsync(client, masters)).Single().Quantity.ShouldBe(1m);
    }

    [Fact]
    public async Task What_was_delivered_in_date_is_billed_after_it_expires_and_no_more_of_it_goes_out()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, batches: true);
        await BuyAsync(client, masters, new { masters.ProductId, Quantity = 9m, Rate = 5m, BatchNumber = "LOT", ExpiresOn = Today.AddDays(20) });

        // The bill raised from a note is priced at the retail rate.
        (await client.PutAsJsonAsync($"/api/v1/inventory/products/{masters.ProductId}/rates", new
        {
            CostingMethod = CostingMethod.AverageRate,
            Cost = 5m,
            RetailRate = 8m,
        })).StatusCode.ShouldBe(HttpStatusCode.NoContent);

        object line = new { masters.ProductId, Quantity = 2m, BatchNumber = "LOT" };
        CreateStockDocumentResponse first = await MovedAsync(
            client, StockDocumentType.DeliveryNote, masters, line, masters.CustomerId);
        CreateStockDocumentResponse second = await MovedAsync(
            client, StockDocumentType.DeliveryNote, masters, line, masters.CustomerId);

        Guid lot = (await BatchesAsync(client, masters)).Single().BatchId;
        HttpResponseMessage dated = await client.PutAsJsonAsync(
            $"{Stock}/batches/{lot}/dates", new { ManufacturedOn = (DateOnly?)null, ExpiresOn = Today.AddDays(-1) });
        dated.StatusCode.ShouldBe(HttpStatusCode.NoContent, await dated.Content.ReadAsStringAsync());

        // Nothing more of it goes to a customer, on a note or on a bill of its own.
        HttpResponseMessage late = await MoveAsync(
            client, StockDocumentType.DeliveryNote, masters, line, masters.CustomerId);
        late.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await late.Content.ReadAsStringAsync()).ShouldContain("StockDocument.BatchExpired");

        // The bill raised from the note, and the one keyed in against it, both still go through.
        HttpResponseMessage raised = await client.PostAsJsonAsync(
            $"{Stock}/documents/{first.StockDocumentId}/sales-invoice", new { Date = Today });
        raised.StatusCode.ShouldBe(HttpStatusCode.Created, await raised.Content.ReadAsStringAsync());
        await PostedAsync(
            client, $"{Sales}/{(await raised.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId}");

        await BilledAsync<SalesInvoiceResponse>(client, Sales, new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = 2m, Rate = 8m, BatchNumber = "LOT" } },
            DeliveryNoteId = second.StockDocumentId,
            Post = true,
        }, bill => bill.SalesInvoiceId);

        (await BatchesAsync(client, masters)).Single().Quantity.ShouldBe(5m);
    }

    [Fact]
    public async Task Goods_come_back_into_their_batch_at_what_that_batch_cost()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, batches: true);

        await BuyAsync(client, masters, new { masters.ProductId, Quantity = 1m, Rate = 90m, BatchNumber = "DEAR" });
        await BuyAsync(client, masters, new { masters.ProductId, Quantity = 9m, Rate = 10m, BatchNumber = "CHEAP" });

        object[] both =
        [
            new { masters.ProductId, Quantity = 1m, Rate = 120m, BatchNumber = "DEAR" },
            new { masters.ProductId, Quantity = 3m, Rate = 120m, BatchNumber = "CHEAP" },
        ];

        // One sale out of both batches, then all of it back: against the sale the first time,
        // and at the till, which names no sale, the second.
        Guid sale = await BillAsync(client, masters, both);
        (await CostsAsync(client, masters)).ShouldBe(["CHEAP 6 at 10", "DEAR 0 at 90"]);

        await BillAsync(client, masters, both, isReturn: true, against: sale);
        (await CostsAsync(client, masters)).ShouldBe(["CHEAP 9 at 10", "DEAR 1 at 90"]);

        await BillAsync(client, masters, both);
        await BillAsync(client, masters, both, isReturn: true);
        (await CostsAsync(client, masters)).ShouldBe(["CHEAP 9 at 10", "DEAR 1 at 90"]);
    }

    [Fact]
    public async Task The_register_and_the_aging_value_a_batch_at_its_own_cost()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, batches: true);

        await BuyAsync(client, masters, new { masters.ProductId, Quantity = 2m, Rate = 90m, BatchNumber = "DEAR" });
        await BuyAsync(client, masters, new { masters.ProductId, Quantity = 9m, Rate = 10m, BatchNumber = "CHEAP" });
        await SellAsync(client, masters, new { masters.ProductId, Quantity = 1m, Rate = 120m, BatchNumber = "DEAR" });

        // One dear and nine cheap: 180 in the books. At the product's average the two rows
        // would read 18 and 162, which adds up the same and says the wrong thing of each.
        foreach (string report in (string[])["register", "aging"])
        {
            StockPositionReport stock = (await client.GetFromJsonAsync<StockPositionReport>(
                $"{Stock}/{report}?productId={masters.ProductId}"))!;

            stock.Rows
                .OrderBy(row => row.BatchNumber, StringComparer.Ordinal)
                .Select(row => (row.BatchNumber, row.Quantity, row.Rate, row.Value))
                .ShouldBe([("CHEAP", 9m, 10m, 90m), ("DEAR", 1m, 90m, 90m)], report);
            stock.TotalValue.ShouldBe(180m, report);
        }
    }

    private static Task<Guid> BillAsync(
        HttpClient client, TestMasters masters, object[] lines, bool isReturn = false, Guid? against = null) =>
        BilledAsync<SalesInvoiceResponse>(client, Sales, new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Lines = lines,
            Kind = isReturn ? 2 : 1,
            ReturnsInvoiceId = against,
            Post = true,
        }, bill => bill.SalesInvoiceId);

    private static async Task<IReadOnlyList<string>> CostsAsync(HttpClient client, TestMasters masters) =>
        [
            .. (await client.GetFromJsonAsync<BatchStockReport>(
                $"{Stock}/batch-stock?productId={masters.ProductId}&includeZero=true"))!.Rows
                .OrderBy(row => row.BatchNumber, StringComparer.Ordinal)
                .Select(row => $"{row.BatchNumber} {row.Quantity:0.##} at {row.UnitCost:0.##}"),
        ];

    private static async Task<Guid> BilledAsync<TBill>(
        HttpClient client, string bills, object body, Func<TBill, Guid> idOf)
    {
        HttpResponseMessage billed = await client.PostAsJsonAsync(bills, body);
        billed.StatusCode.ShouldBe(HttpStatusCode.Created, await billed.Content.ReadAsStringAsync());

        return idOf((await billed.Content.ReadFromJsonAsync<TBill>())!);
    }

    private static string[] Units(int count)
    {
        string tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();

        return [.. Enumerable.Range(1, count).Select(index => $"SN-{tag}-{index}")];
    }

    private static async Task<TestMasters> TrackedAsync(HttpClient client, bool batches = false, bool serials = false)
    {
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        HttpResponseMessage tracked = await TrackAsync(client, masters, batches, serials);
        tracked.StatusCode.ShouldBe(HttpStatusCode.NoContent, await tracked.Content.ReadAsStringAsync());

        return masters;
    }

    private static Task<HttpResponseMessage> TrackAsync(
        HttpClient client, TestMasters masters, bool batches, bool serials) =>
        client.PutAsJsonAsync($"/api/v1/inventory/products/{masters.ProductId}/stocking", new
        {
            PurchaseUnitId = masters.UnitId,
            SalesUnitId = masters.UnitId,
            TracksBatches = batches,
            TracksSerialNumbers = serials,
        });

    private static async Task SetAsync(HttpClient client, FirmPolicies policies)
    {
        HttpResponseMessage saved = await client.PutAsJsonAsync(Policies, policies);
        saved.StatusCode.ShouldBe(HttpStatusCode.NoContent, await saved.Content.ReadAsStringAsync());
    }

    private static object Purchase(TestMasters masters, object line) => new
    {
        Date = Today,
        SupplierLedgerId = masters.SupplierId,
        masters.WarehouseId,
        Kind = 1,
        Lines = new[] { line },
    };

    private static async Task<Guid> BuyAsync(HttpClient client, TestMasters masters, object line)
    {
        HttpResponseMessage entered = await client.PostAsJsonAsync(Purchases, Purchase(masters, line));
        entered.StatusCode.ShouldBe(HttpStatusCode.Created, await entered.Content.ReadAsStringAsync());
        Guid id = (await entered.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!.PurchaseInvoiceId;
        await PostedAsync(client, $"{Purchases}/{id}");

        return id;
    }

    private static async Task SellAsync(HttpClient client, TestMasters masters, object line)
    {
        HttpResponseMessage entered = await client.PostAsJsonAsync(Sales, new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Kind = 1,
            Lines = new[] { line },
        });
        entered.StatusCode.ShouldBe(HttpStatusCode.Created, await entered.Content.ReadAsStringAsync());
        await PostedAsync(
            client, $"{Sales}/{(await entered.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId}");
    }

    private static async Task<Guid> OrderAsync(HttpClient client, TestMasters masters, decimal quantity)
    {
        HttpResponseMessage entered = await client.PostAsJsonAsync("/api/v1/sales/orders", new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = quantity, Rate = 10m, TaxPercentage = 0m } },
        });
        entered.StatusCode.ShouldBe(HttpStatusCode.Created, await entered.Content.ReadAsStringAsync());
        Guid id = (await entered.Content.ReadFromJsonAsync<SalesOrderResponse>())!.SalesOrderId;

        HttpResponseMessage confirmed = await client.PostAsJsonAsync($"/api/v1/sales/orders/{id}/confirm", new { });
        confirmed.StatusCode.ShouldBe(HttpStatusCode.OK, await confirmed.Content.ReadAsStringAsync());

        return id;
    }

    private static async Task PostedAsync(HttpClient client, string document)
    {
        HttpResponseMessage posted = await client.PostAsJsonAsync($"{document}/post", new { });
        posted.StatusCode.ShouldBe(HttpStatusCode.OK, await posted.Content.ReadAsStringAsync());
    }

    private static Task<HttpResponseMessage> MoveAsync(
        HttpClient client, StockDocumentType type, TestMasters masters, object line, Guid? party = null) =>
        client.PostAsJsonAsync($"{Stock}/documents", new
        {
            Type = type,
            Date = Today,
            masters.WarehouseId,
            PartyLedgerId = party,
            Lines = new[] { line },
        });

    private static async Task<CreateStockDocumentResponse> MovedAsync(
        HttpClient client, StockDocumentType type, TestMasters masters, object line, Guid? party = null)
    {
        HttpResponseMessage moved = await MoveAsync(client, type, masters, line, party);
        moved.StatusCode.ShouldBe(HttpStatusCode.Created, await moved.Content.ReadAsStringAsync());

        return (await moved.Content.ReadFromJsonAsync<CreateStockDocumentResponse>())!;
    }

    private static async Task RefusedAsync(
        HttpClient client,
        StockDocumentType type,
        TestMasters masters,
        object line,
        string why,
        Guid? party = null)
    {
        HttpResponseMessage refused = await MoveAsync(client, type, masters, line, party);
        string body = await refused.Content.ReadAsStringAsync();

        refused.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity, body);
        body.ShouldContain("StockDocument.SerialNumbersNeeded");
        body.ShouldContain(why);
    }

    private static async Task<PurchaseInvoiceDetail> PurchaseAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<PurchaseInvoiceDetail>($"{Purchases}/{id}"))!;

    private static async Task<IReadOnlyList<BatchStockRow>> BatchesAsync(HttpClient client, TestMasters masters) =>
        (await client.GetFromJsonAsync<BatchStockReport>($"{Stock}/batch-stock?productId={masters.ProductId}"))!.Rows;

    private static async Task<IReadOnlyList<string>> ShelfAsync(HttpClient client, TestMasters masters) =>
        [
            .. (await client.GetFromJsonAsync<List<SerialNumberView>>(
                $"{Stock}/serials?productId={masters.ProductId}&warehouseId={masters.WarehouseId}"))!
                .Select(unit => unit.Number),
        ];
}
