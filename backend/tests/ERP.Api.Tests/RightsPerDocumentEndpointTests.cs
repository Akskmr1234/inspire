using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ERP.Application.Abstractions;
using ERP.Application.Accounting.Reports;
using ERP.Application.Inventory.Production;
using ERP.Application.Inventory.Products;
using ERP.Application.Inventory.Stock;
using ERP.Application.Platform.Users;
using ERP.Application.Purchase;
using ERP.Application.Sales;
using ERP.Domain.Inventory;
using ERP.Domain.Purchase;
using ERP.Domain.Sales;

namespace ERP.Api.Tests;

/// <summary>
/// Each kind of document is under the right the role editor names for it, and a role can do
/// the whole of its own job with the rights it holds.
/// </summary>
/// <remarks>
/// A sale and a return are one table and one endpoint, and so are an order and a quotation,
/// and every stock document. The role editor lists them apart, so taking one away has to take
/// away that one and leave the other.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class RightsPerDocumentEndpointTests
{
    private const string Sales = "/api/v1/sales/invoices";
    private const string Orders = "/api/v1/sales/orders";
    private const string Purchases = "/api/v1/purchase/invoices";
    private const string Stock = "/api/v1/inventory/stock";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private static readonly string[] Units = ["ROLE-1", "ROLE-2"];
    private static readonly string[] FirstUnit = ["ROLE-1"];

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="RightsPerDocumentEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public RightsPerDocumentEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Whoever_may_only_sell_cannot_give_money_back_and_the_other_way_round()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);

        HttpClient seller = await _factory.HoldingAsync(
            admin, "sales:invoice:view", "sales:invoice:create", "sales:all-documents:view");
        HttpClient returns = await _factory.HoldingAsync(
            admin, "sales:return:view", "sales:return:create", "sales:all-documents:view");

        Guid sold = await SaveSaleAsync(seller, masters, SalesDocumentKind.Invoice);
        Guid returned = await SaveSaleAsync(returns, masters, SalesDocumentKind.Return);

        await RefusedAsync(await seller.PostAsJsonAsync(Sales, Sale(masters, SalesDocumentKind.Return)));
        await RefusedAsync(await returns.PostAsJsonAsync(Sales, Sale(masters, SalesDocumentKind.Invoice)));

        // Opened by its address, or corrected through it: still not theirs.
        await RefusedAsync(await seller.GetAsync($"{Sales}/{returned}"));
        await RefusedAsync(await returns.GetAsync($"{Sales}/{sold}"));

        // The list each may read is their own kind's, whether or not they say which.
        (await SalesSeenAsync(seller)).ShouldAllBe(row => row.Kind == SalesDocumentKind.Invoice);
        (await SalesSeenAsync(returns)).ShouldAllBe(row => row.Kind == SalesDocumentKind.Return);
        (await SalesSeenAsync(returns)).ShouldContain(row => row.SalesInvoiceId == returned);
        await RefusedAsync(await seller.GetAsync($"{Sales}?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}&kind=2"));
    }

    [Fact]
    public async Task Quotations_and_orders_are_each_under_their_own_right()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);

        HttpClient quoting = await _factory.HoldingAsync(
            admin, "sales:quotation:view", "sales:quotation:create", "sales:all-documents:view");
        HttpClient ordering = await _factory.HoldingAsync(
            admin, "sales:order:view", "sales:order:create", "sales:all-documents:view");

        (await quoting.PostAsJsonAsync(Orders, Order(masters, SalesOrderKind.Quotation)))
            .StatusCode.ShouldBe(HttpStatusCode.Created);
        (await ordering.PostAsJsonAsync(Orders, Order(masters, SalesOrderKind.Order)))
            .StatusCode.ShouldBe(HttpStatusCode.Created);

        await RefusedAsync(await quoting.PostAsJsonAsync(Orders, Order(masters, SalesOrderKind.Order)));
        await RefusedAsync(await ordering.PostAsJsonAsync(Orders, Order(masters, SalesOrderKind.Quotation)));
        await RefusedAsync(await quoting.GetAsync($"{Orders}?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}&kind=1"));
        (await quoting.GetAsync($"{Orders}?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}&kind=2"))
            .StatusCode.ShouldBe(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Purchases_and_purchase_returns_are_each_under_their_own_right()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);

        HttpClient buyer = await _factory.HoldingAsync(admin, "purchase:invoice:view", "purchase:invoice:create");
        HttpClient returns = await _factory.HoldingAsync(admin, "purchase:return:view", "purchase:return:create");

        (await buyer.PostAsJsonAsync(Purchases, Purchase(masters, PurchaseDocumentKind.Invoice)))
            .StatusCode.ShouldBe(HttpStatusCode.Created);
        (await returns.PostAsJsonAsync(Purchases, Purchase(masters, PurchaseDocumentKind.Return)))
            .StatusCode.ShouldBe(HttpStatusCode.Created);

        await RefusedAsync(await buyer.PostAsJsonAsync(Purchases, Purchase(masters, PurchaseDocumentKind.Return)));
        await RefusedAsync(await returns.PostAsJsonAsync(Purchases, Purchase(masters, PurchaseDocumentKind.Invoice)));

        PagedResult<PurchaseInvoiceSummary> seen = (await returns.GetFromJsonAsync<PagedResult<PurchaseInvoiceSummary>>(
            $"{Purchases}?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}&pageSize=200"))!;
        seen.Items.ShouldNotBeEmpty();
        seen.Items.ShouldAllBe(row => row.Kind == PurchaseDocumentKind.Return);
    }

    [Theory]
    [InlineData(StockDocumentType.DeliveryNote, "sales:delivery-note")]
    [InlineData(StockDocumentType.ReceiptNote, "purchase:goods-receipt")]
    [InlineData(StockDocumentType.MaterialReceipt, "inventory:stock-adjustment")]
    public async Task Each_stock_document_is_under_its_own_right(StockDocumentType type, string right)
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);
        await ReceiveAsync(admin, masters, 20m);

        StockDocumentType other = type == StockDocumentType.MaterialReceipt
            ? StockDocumentType.ReceiptNote
            : StockDocumentType.MaterialReceipt;

        HttpClient keeper = await _factory.HoldingAsync(admin, $"{right}:view", $"{right}:create");

        // Entered as a draft, and posted by whoever entered it: posting is part of entering.
        HttpResponseMessage draft = await keeper.PostAsJsonAsync($"{Stock}/documents", Move(masters, type, post: false));
        draft.StatusCode.ShouldBe(HttpStatusCode.Created, await draft.Content.ReadAsStringAsync());
        Guid id = (await draft.Content.ReadFromJsonAsync<CreateStockDocumentResponse>())!.StockDocumentId;

        HttpResponseMessage posted = await keeper.PostAsync($"{Stock}/documents/{id}/post", null);
        posted.StatusCode.ShouldBe(HttpStatusCode.OK, await posted.Content.ReadAsStringAsync());

        // Undoing it is a right apart.
        await RefusedAsync(await keeper.PostAsJsonAsync($"{Stock}/documents/{id}/cancel", new { Reason = "Not mine to undo" }));

        // Another kind is another right, whether entered, opened or listed.
        await RefusedAsync(await keeper.PostAsJsonAsync($"{Stock}/documents", Move(masters, other, post: false)));
        await RefusedAsync(await keeper.GetAsync(
            $"{Stock}/documents?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}&type={(int)other}"));

        IReadOnlyList<StockDocumentSummary> seen = (await keeper.GetFromJsonAsync<List<StockDocumentSummary>>(
            $"{Stock}/documents?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}"))!;
        seen.ShouldContain(row => row.Id == id);
        seen.ShouldAllBe(row => type == StockDocumentType.MaterialReceipt
            ? row.Type != StockDocumentType.DeliveryNote && row.Type != StockDocumentType.ReceiptNote
            : row.Type == type);
    }

    [Theory]
    [InlineData("Sales Executive")]
    [InlineData("POS Cashier")]
    public async Task Whoever_sells_can_sell_from_a_batch_and_by_serial_number_and_is_not_sent_the_cost(string role)
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters batched = await TrackedAsync(admin, batches: true);
        TestMasters numbered = await TrackedAsync(admin, batches: false);

        await MovedAsync(admin, batched, new { batched.ProductId, Quantity = 8m, Rate = 7m, BatchNumber = "B-1" });
        await MovedAsync(admin, numbered, new
        {
            numbered.ProductId, Quantity = 2m, Rate = 9m, SerialNumbers = Units,
        });

        HttpClient seller = await _factory.InSeededRoleAsync(admin, role);

        // What there is to sell, with nothing of what was paid for it.
        BatchStockRow batch = (await seller.GetFromJsonAsync<List<BatchStockRow>>(
            $"{Stock}/batches?productId={batched.ProductId}"))!.ShouldHaveSingleItem();
        batch.Quantity.ShouldBe(8m);
        batch.UnitCost.ShouldBe(0m);
        batch.Value.ShouldBe(0m);
        batch.PurchaseRate.ShouldBe(0m);

        List<SerialNumberView> units = (await seller.GetFromJsonAsync<List<SerialNumberView>>(
            $"{Stock}/serials?productId={numbered.ProductId}"))!;
        units.Count.ShouldBe(2);
        units.ShouldAllBe(unit => unit.UnitCost == 0m);

        ProductSummary product = await ProductAsync(seller, batched);
        product.Cost.ShouldBe(0m);
        product.StockQuantity.ShouldBe(8m);

        // And the sale itself, posted.
        foreach (object line in new object[]
        {
            new { batched.ProductId, Quantity = 1m, Rate = 15m, TaxPercentage = 0m, batch.BatchId },
            new { numbered.ProductId, Quantity = 1m, Rate = 20m, TaxPercentage = 0m, SerialNumbers = FirstUnit },
        })
        {
            TestMasters masters = line.GetType().GetProperty("BatchId") is null ? numbered : batched;

            HttpResponseMessage sold = await seller.PostAsJsonAsync(Sales, new
            {
                Date = Today,
                CustomerLedgerId = masters.CustomerId,
                masters.WarehouseId,
                Kind = 1,
                Lines = new[] { line },
                Post = true,
            });
            sold.StatusCode.ShouldBe(HttpStatusCode.Created, await sold.Content.ReadAsStringAsync());
        }

        // Whoever keeps the stock still works with what it cost.
        HttpClient keeper = await _factory.InSeededRoleAsync(admin, "Store Keeper");
        (await keeper.GetFromJsonAsync<List<BatchStockRow>>($"{Stock}/batches?productId={batched.ProductId}"))!
            .ShouldHaveSingleItem().UnitCost.ShouldBe(7m);
    }

    [Fact]
    public async Task A_sales_report_without_the_books_is_ones_own_sales_and_leaves_out_what_they_made()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);
        await ReceiveAsync(admin, masters, 20m);

        HttpClient first = await _factory.InSeededRoleAsync(admin, "Sales Executive");
        HttpClient second = await _factory.InSeededRoleAsync(admin, "Sales Executive");

        Guid hers = await SaveSaleAsync(first, masters, SalesDocumentKind.Invoice, post: true);
        Guid his = await SaveSaleAsync(second, masters, SalesDocumentKind.Invoice, post: true);

        TransactionReportRow own = (await ReportAsync(first, masters)).Rows.ShouldHaveSingleItem();
        own.Key.ShouldBe(hers.ToString());
        own.Cost.ShouldBeNull();
        own.Profit.ShouldBeNull();
        own.MarginPercent.ShouldBeNull();

        // Whoever reads the books reads everybody's, with the profit.
        TransactionReport books = await ReportAsync(admin, masters);
        books.Rows.Select(row => row.Key).ShouldBe([hers.ToString(), his.ToString()], ignoreOrder: true);
        books.Totals.Profit.ShouldNotBeNull();

        // And purchases are another report.
        await RefusedAsync(await first.GetAsync(
            $"/api/v1/reports/transactions?document=Purchase&from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}&groupBy=Bill"));
    }

    [Fact]
    public async Task A_salespersons_delivery_notes_are_their_own_and_carry_no_cost()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);
        await ReceiveAsync(admin, masters, 20m);

        HttpClient first = await _factory.InSeededRoleAsync(admin, "Sales Executive");
        HttpClient second = await _factory.InSeededRoleAsync(admin, "Sales Executive");

        HttpResponseMessage entered = await first.PostAsJsonAsync(
            $"{Stock}/documents", Move(masters, StockDocumentType.DeliveryNote, post: true));
        entered.StatusCode.ShouldBe(HttpStatusCode.Created, await entered.Content.ReadAsStringAsync());
        Guid note = (await entered.Content.ReadFromJsonAsync<CreateStockDocumentResponse>())!.StockDocumentId;

        string list = $"{Stock}/documents?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}&type={(int)StockDocumentType.DeliveryNote}";

        (await first.GetFromJsonAsync<List<StockDocumentSummary>>(list))!
            .Single(row => row.Id == note).TotalValue.ShouldBe(0m);
        (await second.GetFromJsonAsync<List<StockDocumentSummary>>(list))!
            .ShouldNotContain(row => row.Id == note);
        (await second.GetAsync($"{Stock}/documents/{note}")).StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_store_keeper_names_customers_and_suppliers_without_reading_their_terms()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var terms = new { CreditLimit = 5000m, CreditDays = 30, IsBillWise = true };

        foreach (string kind in new[] { "sales/customers", "purchase/suppliers" })
        {
            HttpResponseMessage added = await admin.PostAsJsonAsync(
                $"/api/v1/{kind}", new { Code = $"{char.ToUpperInvariant(kind[0])}{tag}", Name = $"{kind[..5]} on account {tag}", Terms = terms });
            added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());
        }

        HttpClient keeper = await _factory.InSeededRoleAsync(admin, "Store Keeper");

        CustomerResponse customer = await CustomerAsync(keeper, tag);
        customer.Name.ShouldBe($"sales on account {tag}");
        customer.Terms.CreditLimit.ShouldBeNull();
        customer.Terms.CreditDays.ShouldBeNull();
        (await SupplierAsync(keeper, tag)).Terms.CreditLimit.ShouldBeNull();

        (await CustomerAsync(admin, tag)).Terms.CreditLimit.ShouldBe(5000m);
        (await SupplierAsync(admin, tag)).Terms.CreditLimit.ShouldBe(5000m);

        // Reading one in full, or adding one, is for whoever keeps them.
        await RefusedAsync(await keeper.GetAsync($"/api/v1/sales/customers/{customer.CustomerId}"));
        await RefusedAsync(await keeper.PostAsJsonAsync("/api/v1/sales/customers", new { Name = "Not theirs to add" }));
    }

    [Fact]
    public async Task An_accountant_can_narrow_the_stock_reports_they_read()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        HttpClient accountant = await _factory.InSeededRoleAsync(admin, "Accountant");

        foreach (string filter in new[] { "products", "categories", "brands", "warehouses", "units" })
        {
            (await accountant.GetAsync($"/api/v1/inventory/{filter}"))
                .StatusCode.ShouldBe(HttpStatusCode.OK, filter);
        }

        (await accountant.GetAsync($"{Stock}/serials")).StatusCode.ShouldBe(HttpStatusCode.OK);

        // Reading them is not keeping them.
        await RefusedAsync(await accountant.PostAsJsonAsync(
            "/api/v1/inventory/warehouses", new { Code = "NOTMINE", Name = "Not mine" }));
    }

    [Fact]
    public async Task Whoever_keeps_the_stock_reads_what_the_count_sheet_and_the_opening_stock_are_filled_from()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);
        HttpClient keeper = await _factory.HoldingAsync(
            admin, "inventory:product:view", "inventory:stock-adjustment:view");
        string period = $"from={Today.AddDays(-30):yyyy-MM-dd}&to={Today:yyyy-MM-dd}";

        foreach (string report in new[]
        {
            "valuation", "batch-stock", $"ledger?productId={masters.ProductId}&{period}",
        })
        {
            (await keeper.GetAsync($"{Stock}/{report}")).StatusCode.ShouldBe(HttpStatusCode.OK, report);
        }

        // The reports the menu lists as reports stay behind the right to read reports.
        await RefusedAsync(await keeper.GetAsync($"{Stock}/movement?{period}"));

        HttpClient seller = await _factory.HoldingAsync(admin, "inventory:product:view");
        await RefusedAsync(await seller.GetAsync($"{Stock}/valuation"));
    }

    [Fact]
    public async Task Whoever_adds_users_can_choose_their_roles_without_being_able_to_change_one()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        HttpClient hiring = await _factory.HoldingAsync(admin, "platform:user:view", "platform:user:create");

        List<RoleSummary> offered = (await hiring.GetFromJsonAsync<List<RoleSummary>>("/api/v1/platform/roles"))!;
        offered.ShouldNotBeEmpty();

        await RefusedAsync(await hiring.PostAsJsonAsync("/api/v1/platform/roles", new
        {
            Name = "Not theirs to add",
            PermissionCodes = Array.Empty<string>(),
            MenuCodes = Array.Empty<string>(),
        }));
    }

    [Fact]
    public async Task Units_warehouses_and_categories_are_each_changed_under_their_own_right()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);

        HttpClient units = await _factory.HoldingAsync(admin, "inventory:unit:view", "inventory:unit:edit");
        HttpClient warehouses = await _factory.HoldingAsync(admin, "inventory:warehouse:view", "inventory:warehouse:edit");

        // The right's own holder reaches the change; the other is stopped before it.
        HttpResponseMessage own = await units.PostAsJsonAsync(
            $"/api/v1/inventory/UnitOfMeasure/{masters.UnitId}/active", new { IsActive = false });
        await RefusedAsync(await warehouses.PostAsJsonAsync(
            $"/api/v1/inventory/UnitOfMeasure/{masters.UnitId}/active", new { IsActive = false }));
        await RefusedAsync(await units.PostAsJsonAsync(
            $"/api/v1/inventory/Warehouse/{masters.WarehouseId}/active", new { IsActive = false }));

        own.StatusCode.ShouldBe(HttpStatusCode.NoContent, await own.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_bill_of_materials_is_read_by_whoever_produces_and_costed_only_for_who_may_see_costs()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters part = await TestMasters.ArrangeAsync(admin);
        TestMasters made = await TestMasters.ArrangeAsync(admin);
        await ReceiveAsync(admin, part, 10m);

        const string boms = "/api/v1/inventory/boms";
        HttpResponseMessage created = await admin.PostAsJsonAsync(boms, new
        {
            made.ProductId,
            OutputQuantity = 1m,
            Components = new[] { new { part.ProductId, Quantity = 2m } },
        });
        created.StatusCode.ShouldBe(HttpStatusCode.Created, await created.Content.ReadAsStringAsync());
        Guid id = await created.Content.ReadFromJsonAsync<Guid>();

        (await admin.GetFromJsonAsync<BillOfMaterialsDetail>($"{boms}/{id}"))!
            .Summary.EstimatedCost.ShouldBe(20m);

        HttpClient reader = await _factory.HoldingAsync(admin, "manufacturing:bom:view");
        BillOfMaterialsDetail seen = (await reader.GetFromJsonAsync<BillOfMaterialsDetail>($"{boms}/{id}"))!;
        seen.Components.ShouldHaveSingleItem().UnitCost.ShouldBe(0m);
        seen.Summary.EstimatedCost.ShouldBe(0m);
        (await reader.GetFromJsonAsync<List<BillOfMaterialsSummary>>(boms))!
            .Single(row => row.Id == id).EstimatedCost.ShouldBe(0m);

        await RefusedAsync(await reader.PutAsJsonAsync($"{boms}/{id}", new
        {
            made.ProductId,
            OutputQuantity = 1m,
            Components = new[] { new { part.ProductId, Quantity = 3m } },
        }));
    }

    [Fact]
    public async Task Print_layouts_are_kept_by_whoever_holds_their_right_and_settings_by_whoever_holds_theirs()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        HttpClient printer = await _factory.HoldingAsync(admin, "printing:template:view", "printing:template:edit");
        HttpClient keeper = await _factory.HoldingAsync(admin, "platform:setting:edit");

        const string settings = "/api/v1/settings";
        (await printer.PutAsJsonAsync($"{settings}/rights-test", new { Value = """{"a":1}""" }))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        await RefusedAsync(await keeper.PutAsJsonAsync($"{settings}/printing", new { Value = """{"a":1}""" }));
        (await keeper.PutAsJsonAsync($"{settings}/rights-test", new { Value = """{"a":1}""" }))
            .StatusCode.ShouldBe(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task A_refusal_says_why_rather_than_forbidden()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        HttpClient seller = await _factory.HoldingAsync(admin, "sales:invoice:view");

        // Refused by the endpoint's own policy, before anything of ours runs.
        await RefusedAsync(await seller.GetAsync("/api/v1/accounting/reports/trial-balance?asOn=2026-01-01"));

        // And somebody not signed in at all is asked to, not told about their role.
        HttpResponseMessage anonymous = await _factory.CreateAnonymousClient().GetAsync(Sales);
        anonymous.StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
        (await anonymous.Content.ReadAsStringAsync()).ShouldNotContain("Your role");
    }

    /// <summary>Refused for want of a right, in words somebody can act on.</summary>
    private static async Task RefusedAsync(HttpResponseMessage response)
    {
        string body = await response.Content.ReadAsStringAsync();
        response.StatusCode.ShouldBe(HttpStatusCode.Forbidden, body);

        using JsonDocument problem = JsonDocument.Parse(body);
        problem.RootElement.GetProperty("title").GetString().ShouldBe("Permission.Missing");
        problem.RootElement.GetProperty("detail").GetString()!.ShouldStartWith("Your role does not allow this.");
    }

    private static object Sale(TestMasters masters, SalesDocumentKind kind, bool post = false) => new
    {
        Date = Today,
        CustomerLedgerId = masters.CustomerId,
        masters.WarehouseId,
        Kind = kind,
        Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 15m, TaxPercentage = 0m } },
        Post = post,
    };

    private static async Task<Guid> SaveSaleAsync(
        HttpClient client, TestMasters masters, SalesDocumentKind kind, bool post = false)
    {
        HttpResponseMessage saved = await client.PostAsJsonAsync(Sales, Sale(masters, kind, post));
        saved.StatusCode.ShouldBe(HttpStatusCode.Created, await saved.Content.ReadAsStringAsync());

        return (await saved.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;
    }

    private static async Task<IReadOnlyList<SalesInvoiceSummary>> SalesSeenAsync(HttpClient client) =>
        (await client.GetFromJsonAsync<PagedResult<SalesInvoiceSummary>>(
            $"{Sales}?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}&pageSize=200"))!.Items;

    private static object Order(TestMasters masters, SalesOrderKind kind) => new
    {
        Date = Today,
        CustomerLedgerId = masters.CustomerId,
        masters.WarehouseId,
        Kind = kind,
        Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 15m, TaxPercentage = 0m } },
    };

    private static object Purchase(TestMasters masters, PurchaseDocumentKind kind) => new
    {
        Date = Today,
        SupplierLedgerId = masters.SupplierId,
        masters.WarehouseId,
        Kind = kind,
        Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 10m, TaxPercentage = 0m } },
    };

    private static object Move(TestMasters masters, StockDocumentType type, bool post) => new
    {
        Type = type,
        Date = Today,
        masters.WarehouseId,
        PartyLedgerId = type switch
        {
            StockDocumentType.DeliveryNote => masters.CustomerId,
            StockDocumentType.ReceiptNote => masters.SupplierId,
            _ => (Guid?)null,
        },
        PostImmediately = post,

        // Goods going out go at what they cost already, so only what comes in is given a rate.
        Lines = new object[]
        {
            type == StockDocumentType.DeliveryNote
                ? new { masters.ProductId, Quantity = 1m }
                : new { masters.ProductId, Quantity = 1m, Rate = 10m },
        },
    };

    private static Task ReceiveAsync(HttpClient admin, TestMasters masters, decimal quantity) =>
        MovedAsync(admin, masters, new { masters.ProductId, Quantity = quantity, Rate = 10m });

    private static async Task MovedAsync(HttpClient admin, TestMasters masters, object line)
    {
        HttpResponseMessage moved = await admin.PostAsJsonAsync($"{Stock}/documents", new
        {
            Type = StockDocumentType.MaterialReceipt,
            Date = Today,
            masters.WarehouseId,
            Lines = new[] { line },
        });
        moved.StatusCode.ShouldBe(HttpStatusCode.Created, await moved.Content.ReadAsStringAsync());
    }

    private static async Task<TestMasters> TrackedAsync(HttpClient admin, bool batches)
    {
        TestMasters masters = await TestMasters.ArrangeAsync(admin);

        HttpResponseMessage tracked = await admin.PutAsJsonAsync(
            $"/api/v1/inventory/products/{masters.ProductId}/stocking",
            new
            {
                PurchaseUnitId = masters.UnitId,
                SalesUnitId = masters.UnitId,
                TracksBatches = batches,
                TracksSerialNumbers = !batches,
            });
        tracked.StatusCode.ShouldBe(HttpStatusCode.NoContent, await tracked.Content.ReadAsStringAsync());

        return masters;
    }

    private static async Task<CustomerResponse> CustomerAsync(HttpClient client, string tag) =>
        (await client.GetFromJsonAsync<List<CustomerResponse>>("/api/v1/sales/customers"))!
            .Single(row => row.Code == $"S{tag}");

    private static async Task<SupplierResponse> SupplierAsync(HttpClient client, string tag) =>
        (await client.GetFromJsonAsync<List<SupplierResponse>>("/api/v1/purchase/suppliers"))!
            .Single(row => row.Code == $"P{tag}");

    private static async Task<ProductSummary> ProductAsync(HttpClient client, TestMasters masters) =>
        (await client.GetFromJsonAsync<List<ProductSummary>>(
            $"/api/v1/inventory/products?search={masters.ProductCode}"))!.Single(row => row.Id == masters.ProductId);

    private static async Task<TransactionReport> ReportAsync(HttpClient client, TestMasters masters) =>
        (await client.GetFromJsonAsync<TransactionReport>(
            $"/api/v1/reports/transactions?document=Sales&from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}"
            + $"&groupBy=Bill&partyLedgerId={masters.CustomerId}"))!;
}
