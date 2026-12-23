using System.Net;
using System.Net.Http.Json;
using ERP.Application.Accounting.Reports;
using ERP.Application.Inventory.Stock;
using ERP.Application.Platform.Firms;
using ERP.Application.Purchase;
using ERP.Application.Sales;
using ERP.Domain.Inventory;
using ERP.Domain.Purchase;
using ERP.Domain.Sales;
using ERP.Domain.Taxation;

namespace ERP.Api.Tests;

/// <summary>Tests that the tax chosen in Settings is the tax the firm's books charge.</summary>
/// <remarks>
/// Each works in a firm of its own: the firm every other test shares charges VAT, and has
/// to go on doing so.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class FirmTaxEndpointTests
{
    private const string Firms = "/api/v1/platform/firms";
    private const string Tax = "/api/v1/settings/tax";
    private const string Kerala = "32";
    private const string TamilNadu = "33";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private readonly ApiFactory _factory;

    public FirmTaxEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_firm_put_on_gst_charges_its_own_state_two_heads_and_any_other_one()
    {
        (HttpClient client, _) = await InAFirmOfItsOwnAsync("INR");
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, masters);
        Guid before = await SellAsync(client, masters, masters.CustomerId, 5m);

        FirmTax changed = await SaveAsync(client, new { Regime = TaxRegime.IndiaGst, StateCode = Kerala });
        changed.ShouldBe(new FirmTax(TaxRegime.IndiaGst, Kerala));
        (await client.GetFromJsonAsync<FirmTax>(Tax)).ShouldBe(changed);

        Guid near = await SellAsync(client, masters, await CustomerInAsync(client, Kerala), 18m);
        Guid far = await SellAsync(client, masters, await CustomerInAsync(client, TamilNadu), 18m);

        (await HeadsAsync(client, near)).ShouldBe(
            [(TaxComponentType.Cgst, 9m, 18m), (TaxComponentType.Sgst, 9m, 18m)]);
        (await HeadsAsync(client, far)).ShouldBe([(TaxComponentType.Igst, 18m, 36m)]);

        // What was sold before keeps the tax it was sold with.
        (await HeadsAsync(client, before)).ShouldBe([(TaxComponentType.Vat, 5m, 10m)]);

        TaxSummaryReport summary = (await client.GetFromJsonAsync<TaxSummaryReport>(
            $"/api/v1/accounting/reports/tax-summary?from={Today.AddDays(-1):yyyy-MM-dd}&to={Today:yyyy-MM-dd}"))!;
        summary.Regime.ShouldBe(TaxRegime.IndiaGst);
        summary.IsReconciled.ShouldBeTrue();
        summary.Lines.Single(line => line.Component == TaxComponentType.Igst).OutputTax.ShouldBe(36m);
        summary.Lines.Single(line => line.Component == TaxComponentType.Vat).OutputTax.ShouldBe(10m);
    }

    [Fact]
    public async Task A_purchase_from_another_state_is_charged_igst()
    {
        (HttpClient client, _) = await InAFirmOfItsOwnAsync("INR");
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await SaveAsync(client, new { Regime = TaxRegime.IndiaGst, StateCode = Kerala });

        HttpResponseMessage supplier = await client.PostAsJsonAsync("/api/v1/purchase/suppliers", new
        {
            Code = $"S{Guid.NewGuid():N}"[..8].ToUpperInvariant(),
            Name = "A supplier over the border",
            TaxDetails = new { StateCode = TamilNadu },
        });
        supplier.StatusCode.ShouldBe(HttpStatusCode.Created, await supplier.Content.ReadAsStringAsync());

        HttpResponseMessage bought = await client.PostAsJsonAsync("/api/v1/purchase/invoices", new
        {
            Date = Today,
            SupplierLedgerId = (await supplier.Content.ReadFromJsonAsync<SupplierResponse>())!.SupplierId,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = 2m, Rate = 100m, TaxPercentage = 18m } },
            Post = true,
        });
        bought.StatusCode.ShouldBe(HttpStatusCode.Created, await bought.Content.ReadAsStringAsync());

        InputTaxReport input = (await client.GetFromJsonAsync<InputTaxReport>(
            $"/api/v1/accounting/reports/input-tax?from={Today.AddDays(-1):yyyy-MM-dd}&to={Today:yyyy-MM-dd}"))!;
        InputTaxRow row = input.Rows.ShouldHaveSingleItem();
        row.Component.ShouldBe(TaxComponentType.Igst);
        row.TaxAmount.ShouldBe(36m);
    }

    [Fact]
    public async Task Gst_needs_the_firms_state_and_a_refusal_leaves_the_tax_as_it_was()
    {
        (HttpClient client, _) = await InAFirmOfItsOwnAsync("INR");

        (string Error, object Request)[] refused =
        [
            ("Firm.StateCodeRequiredForGst", new { Regime = TaxRegime.IndiaGst }),
            ("Firm.StateCodeRequiredForGst", new { Regime = TaxRegime.IndiaGst, StateCode = " " }),
            ("Firm.UnknownTaxRegime", new { Regime = 7, StateCode = Kerala }),
            ("Firm.StateCodeTooLong", new { Regime = TaxRegime.GccVat, StateCode = "A state typed out" }),
        ];

        foreach ((string error, object request) in refused)
        {
            HttpResponseMessage response = await client.PutAsJsonAsync(Tax, request);
            response.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
            (await response.Content.ReadAsStringAsync()).ShouldContain(error);
        }

        (await client.GetFromJsonAsync<FirmTax>(Tax)).ShouldBe(new FirmTax(TaxRegime.GccVat, null));
    }

    [Fact]
    public async Task A_firm_charging_no_tax_bills_a_delivery_note_without_any()
    {
        (HttpClient client, _) = await InAFirmOfItsOwnAsync("KWD");
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, masters);
        await SaveAsync(client, new { Regime = TaxRegime.None });

        // Nothing in the request says how to tax it, so it goes by the firm.
        (await client.PutAsJsonAsync($"/api/v1/inventory/products/{masters.ProductId}/rates", new
        {
            CostingMethod = CostingMethod.AverageRate,
            Cost = 5m,
            RetailRate = 8m,
        })).StatusCode.ShouldBe(HttpStatusCode.NoContent);

        HttpResponseMessage noted = await client.PostAsJsonAsync("/api/v1/inventory/stock/documents", new
        {
            Type = (int)StockDocumentType.DeliveryNote,
            Date = Today,
            masters.WarehouseId,
            PartyLedgerId = masters.CustomerId,
            Lines = new[] { new { masters.ProductId, Quantity = 2m } },
            PostImmediately = true,
        });
        noted.StatusCode.ShouldBe(HttpStatusCode.Created, await noted.Content.ReadAsStringAsync());
        Guid note = (await noted.Content.ReadFromJsonAsync<CreateStockDocumentResponse>())!.StockDocumentId;

        HttpResponseMessage billed = await client.PostAsJsonAsync(
            $"/api/v1/inventory/stock/documents/{note}/sales-invoice", new { Date = Today });
        billed.IsSuccessStatusCode.ShouldBeTrue(await billed.Content.ReadAsStringAsync());
        SalesInvoiceResponse bill = (await billed.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!;
        bill.Tax.ShouldBe(0m);
        bill.Total.ShouldBe(16m);
    }

    [Theory]
    [InlineData(TaxRegime.None, null)]
    [InlineData(TaxRegime.IndiaGst, Kerala)]
    public async Task What_comes_back_gives_back_the_tax_it_was_sold_or_bought_with(
        TaxRegime now, string? state)
    {
        (HttpClient client, _) = await InAFirmOfItsOwnAsync("QAR");
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, masters);
        Guid sold = await SellAsync(client, masters, masters.CustomerId, 5m);
        PurchaseInvoiceResponse bought = await BuyAsync(client, masters);

        await SaveAsync(client, new { Regime = now, StateCode = state });

        // The customer paid a hundred and five for one, whatever the firm charges since.
        HttpResponseMessage returned = await client.PostAsJsonAsync("/api/v1/sales/invoices", new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Kind = SalesDocumentKind.Return,
            ReturnsInvoiceId = sold,
            Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 100m, TaxPercentage = 5m } },
            Post = true,
        });
        returned.StatusCode.ShouldBe(HttpStatusCode.Created, await returned.Content.ReadAsStringAsync());
        SalesInvoiceResponse credit = (await returned.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!;
        credit.Total.ShouldBe(105m);
        (await HeadsAsync(client, credit.SalesInvoiceId)).ShouldBe([(TaxComponentType.Vat, 5m, 5m)]);

        HttpResponseMessage sentBack = await client.PostAsJsonAsync("/api/v1/purchase/invoices", new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            masters.WarehouseId,
            Kind = PurchaseDocumentKind.Return,
            ReturnsInvoiceId = bought.PurchaseInvoiceId,
            Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 100m, TaxPercentage = 5m } },
            Post = true,
        });
        sentBack.StatusCode.ShouldBe(HttpStatusCode.Created, await sentBack.Content.ReadAsStringAsync());
        (await sentBack.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!.Total.ShouldBe(105m);

        TaxSummaryLine vat = (await client.GetFromJsonAsync<TaxSummaryReport>(
            $"/api/v1/accounting/reports/tax-summary?from={Today.AddDays(-1):yyyy-MM-dd}&to={Today:yyyy-MM-dd}"))!
            .Lines.Single(line => line.Component == TaxComponentType.Vat);
        (vat.OutputTax, vat.InputTax).ShouldBe((5m, 5m));
    }

    [Fact]
    public async Task A_taxed_bill_keeps_its_tax_when_it_is_corrected_after_the_firm_stops_charging_any()
    {
        (HttpClient client, _) = await InAFirmOfItsOwnAsync("QAR");
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await ReceiveAsync(client, masters);
        Guid sold = await SellAsync(client, masters, masters.CustomerId, 5m);
        PurchaseInvoiceResponse bought = await BuyAsync(client, masters);
        await SaveAsync(client, new { Regime = TaxRegime.None });

        object[] lines = [new { masters.ProductId, Quantity = 2m, Rate = 100m, TaxPercentage = 5m }];

        HttpResponseMessage sale = await client.PutAsJsonAsync($"/api/v1/sales/invoices/{sold}", new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Lines = lines,
            Narration = "Deliver to the back door",
            Reason = "The narration was missing",
        });
        sale.StatusCode.ShouldBe(HttpStatusCode.OK, await sale.Content.ReadAsStringAsync());
        (await sale.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.Total.ShouldBe(210m);
        (await HeadsAsync(client, sold)).ShouldBe([(TaxComponentType.Vat, 5m, 10m)]);

        HttpResponseMessage purchase = await client.PutAsJsonAsync(
            $"/api/v1/purchase/invoices/{bought.PurchaseInvoiceId}", new
            {
                Date = Today,
                SupplierLedgerId = masters.SupplierId,
                masters.WarehouseId,
                Lines = lines,
                Reason = "Entered in a hurry",
            });
        purchase.StatusCode.ShouldBe(HttpStatusCode.OK, await purchase.Content.ReadAsStringAsync());
        (await purchase.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!.Total.ShouldBe(210m);

        // The next sale has none, whatever the request says.
        (await HeadsAsync(client, await SellAsync(client, masters, masters.CustomerId, 5m))).ShouldBeEmpty();
    }

    [Fact]
    public async Task A_firm_added_from_one_on_gst_starts_in_the_same_state()
    {
        (HttpClient client, _) = await InAFirmOfItsOwnAsync("INR");
        await SaveAsync(client, new { Regime = TaxRegime.IndiaGst, StateCode = Kerala });

        HttpResponseMessage added = await client.PostAsJsonAsync(
            Firms, new SaveFirmRequest(Code(), "The second shop", null, "INR", "32ABCDE1234F1Z5"));
        added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());
        FirmSummary second = (await added.Content.ReadFromJsonAsync<FirmSummary>())!;
        second.TaxRegistrationNumber.ShouldBe("32ABCDE1234F1Z5");

        HttpClient there = await ClientInAsync(second);
        (await there.GetFromJsonAsync<FirmTax>(Tax)).ShouldBe(new FirmTax(TaxRegime.IndiaGst, Kerala));

        // Its own books have the accounts GST posts to, and rates to charge it at.
        TestMasters masters = await TestMasters.ArrangeAsync(there);
        await ReceiveAsync(there, masters);
        Guid sale = await SellAsync(there, masters, masters.CustomerId, 18m);
        (await HeadsAsync(there, sale)).Select(head => head.Component)
            .ShouldBe([TaxComponentType.Cgst, TaxComponentType.Sgst]);

        // Correcting its name leaves its tax alone.
        (await there.PutAsJsonAsync(
            $"{Firms}/{second.FirmId}", new SaveFirmRequest(second.Code, "The third shop", null, "INR", null)))
            .StatusCode.ShouldBe(HttpStatusCode.OK);
        (await there.GetFromJsonAsync<FirmTax>(Tax)).ShouldBe(new FirmTax(TaxRegime.IndiaGst, Kerala));
    }

    [Fact]
    public async Task The_tax_is_read_by_everybody_and_changed_by_whoever_may_change_settings()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        HttpClient reader = await _factory.HoldingAsync(admin, "sales:invoice:view");

        (await reader.GetFromJsonAsync<FirmTax>(Tax))!.Regime.ShouldBe(TaxRegime.GccVat);
        (await reader.PutAsJsonAsync(Tax, new { Regime = TaxRegime.None }))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        (await admin.GetFromJsonAsync<FirmTax>(Tax))!.Regime.ShouldBe(TaxRegime.GccVat);
    }

    // ------------------------------------------------------------------ helpers

    private static string Code() => $"T{Guid.NewGuid():N}"[..8].ToUpperInvariant();

    private static async Task<FirmTax> SaveAsync(HttpClient client, object request)
    {
        HttpResponseMessage response = await client.PutAsJsonAsync(Tax, request);
        response.StatusCode.ShouldBe(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());

        return (await response.Content.ReadFromJsonAsync<FirmTax>())!;
    }

    private static async Task ReceiveAsync(HttpClient client, TestMasters masters)
    {
        HttpResponseMessage response = await client.PostAsJsonAsync("/api/v1/inventory/stock/documents", new
        {
            Type = (int)StockDocumentType.MaterialReceipt,
            Date = Today,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = 100m, Rate = 10m } },
            PostImmediately = true,
        });
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
    }

    private static async Task<Guid> CustomerInAsync(HttpClient client, string state)
    {
        HttpResponseMessage response = await client.PostAsJsonAsync("/api/v1/sales/customers", new
        {
            Code = Code(),
            Name = $"A customer in {state}",
            TaxDetails = new { StateCode = state },
        });
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());

        return (await response.Content.ReadFromJsonAsync<CustomerResponse>())!.CustomerId;
    }

    /// <summary>Sells two at a hundred and posts it.</summary>
    private static async Task<Guid> SellAsync(
        HttpClient client, TestMasters masters, Guid customer, decimal percentage)
    {
        HttpResponseMessage response = await client.PostAsJsonAsync("/api/v1/sales/invoices", new
        {
            Date = Today,
            CustomerLedgerId = customer,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = 2m, Rate = 100m, TaxPercentage = percentage } },
            Post = true,
        });
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());

        return (await response.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;
    }

    /// <summary>Buys two at a hundred, taxed at five per cent, and posts it.</summary>
    private static async Task<PurchaseInvoiceResponse> BuyAsync(HttpClient client, TestMasters masters)
    {
        HttpResponseMessage response = await client.PostAsJsonAsync("/api/v1/purchase/invoices", new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = 2m, Rate = 100m, TaxPercentage = 5m } },
            Post = true,
        });
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());

        return (await response.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!;
    }

    private static async Task<(TaxComponentType Component, decimal Percentage, decimal Amount)[]> HeadsAsync(
        HttpClient client, Guid invoice)
    {
        SalesInvoiceDetail read = (await client.GetFromJsonAsync<SalesInvoiceDetail>(
            $"/api/v1/sales/invoices/{invoice}"))!;

        return
        [
            .. read.Lines.ShouldHaveSingleItem().Components
                .OrderBy(head => head.Component)
                .Select(head => (head.Component, head.Percentage, head.Amount)),
        ];
    }

    private async Task<(HttpClient Client, FirmSummary Firm)> InAFirmOfItsOwnAsync(string currency)
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        HttpResponseMessage added = await admin.PostAsJsonAsync(
            Firms, new SaveFirmRequest(Code(), "A firm with its own tax", null, currency, null));
        added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());
        FirmSummary firm = (await added.Content.ReadFromJsonAsync<FirmSummary>())!;

        return (await ClientInAsync(firm), firm);
    }

    private async Task<HttpClient> ClientInAsync(FirmSummary firm)
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        client.DefaultRequestHeaders.Add("X-Erp-Firm", firm.FirmId.ToString());
        client.DefaultRequestHeaders.Add("X-Erp-Branch", firm.Branches[0].BranchId.ToString());

        return client;
    }
}
