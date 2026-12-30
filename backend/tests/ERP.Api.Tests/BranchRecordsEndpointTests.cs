using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ERP.Application.Accounting.Reports;
using ERP.Application.Inventory.Stock;
using ERP.Application.Platform.Approvals;
using ERP.Application.Platform.Dashboards;
using ERP.Application.Platform.Settings;
using ERP.Application.Purchase;
using ERP.Application.Sales;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using ERP.Domain.Sales;
using ERP.Domain.Service;
using static ERP.Api.Tests.TwoBranches;

namespace ERP.Api.Tests;

/// <summary>
/// The rest of what belongs to one branch of a firm - orders, cheques, service work, serial
/// numbers, changes waiting for approval - and what is only for people who work in every one.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class BranchRecordsEndpointTests
{
    private const string Manager = "Branch Manager";
    private const string SalesOrders = "/api/v1/sales/orders";
    private const string PurchaseOrders = "/api/v1/purchase/orders";

    private static readonly string Period = $"from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}";

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="BranchRecordsEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public BranchRecordsEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task An_order_is_confirmed_filled_and_seen_in_the_branch_that_took_it()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync(Manager, firm.First);
        HttpClient second = await firm.SomebodyAsync(Manager, firm.Second);

        Guid sold = (await ReadAsync<SalesOrderResponse>(
            await second.PostAsJsonAsync(SalesOrders, new
            {
                Date = Today,
                CustomerLedgerId = firm.Masters.CustomerId,
                WarehouseId = firm.SecondStore,
                Lines = new[] { new { firm.Masters.ProductId, Quantity = 1m, Rate = 40m, TaxPercentage = 0m } },
            }),
            HttpStatusCode.Created)).SalesOrderId;
        Guid bought = (await ReadAsync<PurchaseOrderResponse>(
            await second.PostAsJsonAsync(PurchaseOrders, new
            {
                Date = Today,
                SupplierLedgerId = firm.Masters.SupplierId,
                WarehouseId = firm.SecondStore,
                Lines = new[] { new { firm.Masters.ProductId, Quantity = 1m, Rate = 10m, TaxPercentage = 0m } },
            }),
            HttpStatusCode.Created)).PurchaseOrderId;

        foreach (string order in new[] { $"{SalesOrders}/{sold}", $"{PurchaseOrders}/{bought}" })
        {
            await RefusedAsync(await first.GetAsync(order), "opening it");
            await RefusedAsync(await first.PostAsJsonAsync($"{order}/confirm", new { }), "confirming it");
            await SucceedsAsync(second.PostAsJsonAsync($"{order}/confirm", new { }));
            await RefusedAsync(await first.PostAsJsonAsync($"{order}/convert", new { }), "filling it");
            await RefusedAsync(await first.PostAsJsonAsync($"{order}/close", new { Reason = "Mistake" }), "closing it");
        }

        foreach ((HttpClient client, bool sees) in new[] { (first, false), (second, true), (firm.Owner, true) })
        {
            (await MentionsAsync(client, SalesOrders, sold)).ShouldBe(sees);
            (await MentionsAsync(client, PurchaseOrders, bought)).ShouldBe(sees);
        }

        // Filled by somebody who has the first branch selected, the bill is still the second's.
        SalesInvoiceResponse bill = await ReadAsync<SalesInvoiceResponse>(
            await firm.Owner.PostAsJsonAsync($"{SalesOrders}/{sold}/convert", new { }), HttpStatusCode.Created);
        (await second.GetAsync($"{Sales}/{bill.SalesInvoiceId}")).StatusCode.ShouldBe(HttpStatusCode.OK);
        await RefusedAsync(await first.GetAsync($"{Sales}/{bill.SalesInvoiceId}"), "opening the bill made from it");
    }

    [Fact]
    public async Task A_cheque_is_banked_by_the_branch_that_took_it()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync("Accountant", firm.First);
        HttpClient second = await firm.SomebodyAsync("Accountant", firm.Second);
        Guid bank = await LedgerAsync(firm, LedgerKind.Bank);

        await SucceedsAsync(second.PostAsJsonAsync(Vouchers, new
        {
            Type = VoucherType.BankReceipt,
            Date = Today,
            PostImmediately = true,
            Lines = new object[]
            {
                new { LedgerId = bank, Side = EntrySide.Debit, Amount = 30m },
                new
                {
                    LedgerId = firm.Masters.CustomerId,
                    Side = EntrySide.Credit,
                    Amount = 30m,
                    Cheques = new[] { new { ChequeNumber = "000123", InstrumentDate = Today, Amount = 30m } },
                },
            },
        }));

        ChequeReportLine cheque = (await ChequesAsync(second)).ShouldHaveSingleItem();
        (await ChequesAsync(first)).ShouldBeEmpty();
        (await ChequesAsync(firm.Owner)).ShouldHaveSingleItem();

        object deposit = new { BankLedgerId = bank, DepositedOn = Today };
        string one = $"/api/v1/accounting/cheques/{cheque.ChequeId}/deposit";
        await RefusedAsync(await first.PostAsJsonAsync(one, deposit), "banking it");
        await SucceedsAsync(second.PostAsJsonAsync(one, deposit));
    }

    [Fact]
    public async Task Service_work_stays_with_the_branch_that_took_it_in()
    {
        const string cards = "/api/v1/service/job-cards";
        const string rmas = "/api/v1/service/rmas";
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync(Manager, firm.First);
        HttpClient second = await firm.SomebodyAsync(Manager, firm.Second);

        // Out of the warehouse both branches share, so only where it was taken in tells.
        Guid card = await ReadAsync<Guid>(
            await second.PostAsJsonAsync(cards, new
            {
                Date = Today,
                firm.Masters.WarehouseId,
                CustomerLedgerId = firm.Masters.CustomerId,
                Customer = new { Name = "Walk-in Ahmed", Mobile = "55512345", AddressLine1 = "Souq street" },
                PaymentMode = SalesPaymentMode.Cash,
                Device = new { ItemName = "Mobile phone" },
                Work = new { ServiceType = "Repair", Fault = "Screen broken", EstimatedCharge = 75m },
                Lines = new[] { new { firm.Masters.ProductId, Quantity = 1m, Rate = 30m } },
            }),
            HttpStatusCode.Created);
        Guid rma = await ReadAsync<Guid>(
            await second.PostAsJsonAsync(rmas, new
            {
                Date = Today,
                Direction = RmaDirection.FromCustomer,
                PartyLedgerId = firm.Masters.CustomerId,
                firm.Masters.WarehouseId,
                Reason = "Does not switch on",
                Lines = new[] { new { firm.Masters.ProductId, Quantity = 1m } },
            }),
            HttpStatusCode.Created);

        foreach ((string list, Guid id) in new[] { (cards, card), (rmas, rma) })
        {
            (await MentionsAsync(first, $"{list}?{Period}", id)).ShouldBeFalse();
            (await MentionsAsync(second, $"{list}?{Period}", id)).ShouldBeTrue();
            (await MentionsAsync(firm.Owner, $"{list}?{Period}", id)).ShouldBeTrue();
            await RefusedAsync(await first.GetAsync($"{list}/{id}"), "opening it");
            await RefusedAsync(
                await first.PostAsJsonAsync($"{list}/{id}/cancel", new { Reason = "Mistake", Note = "Mistake" }),
                "cancelling it");
        }

        // Billed by the owner, who has the first branch selected, it is the second's sale.
        SalesInvoiceResponse bill = await ReadAsync<SalesInvoiceResponse>(
            await firm.Owner.PostAsJsonAsync($"{cards}/{card}/sales-invoice", new { }), HttpStatusCode.Created);
        (await second.GetAsync($"{Sales}/{bill.SalesInvoiceId}")).StatusCode.ShouldBe(HttpStatusCode.OK);
        await RefusedAsync(await first.GetAsync($"{Sales}/{bill.SalesInvoiceId}"), "opening the bill made from it");
    }

    [Fact]
    public async Task A_change_waits_for_an_approver_of_its_own_branch()
    {
        const string requests = "/api/v1/platform/edit-requests";
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync(Manager, firm.First);
        HttpClient second = await firm.SomebodyAsync(Manager, firm.Second);
        HttpClient clerk = await firm.SomebodyAsync("Sales Executive", firm.Second);
        await SucceedsAsync(firm.Owner.PutAsJsonAsync(
            "/api/v1/settings/policies", FirmPolicies.Default with { EditsRequireApproval = true }));

        SalesInvoiceDetail sold = await firm.SellAsync(clerk, firm.SecondStore, 40m);
        EditRequestSummary asked = await ReadAsync<EditRequestSummary>(
            await clerk.PutAsJsonAsync($"{Sales}/{sold.Header.SalesInvoiceId}", firm.Sale(firm.SecondStore, 45m)),
            HttpStatusCode.Accepted);

        (await first.GetFromJsonAsync<List<EditRequestSummary>>(requests))!.ShouldBeEmpty();
        await RefusedAsync(await first.GetAsync($"{requests}/{asked.Id}"), "opening the request");
        await RefusedAsync(await first.PostAsJsonAsync($"{requests}/{asked.Id}/approve", new { }), "approving it");
        await RefusedAsync(
            await first.PostAsJsonAsync($"{requests}/{asked.Id}/reject", new { Note = "No" }), "rejecting it");

        (await second.GetFromJsonAsync<List<EditRequestSummary>>(requests))!
            .ShouldHaveSingleItem().CanDecide.ShouldBeTrue();
        await SucceedsAsync(second.PostAsJsonAsync($"{requests}/{asked.Id}/approve", new { }));
        (await second.GetFromJsonAsync<SalesInvoiceDetail>($"{Sales}/{sold.Header.SalesInvoiceId}"))!
            .Header.Total.ShouldBe(45m);
    }

    [Fact]
    public async Task A_serial_number_is_offered_only_where_the_unit_is()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync(Manager, firm.First);
        HttpClient second = await firm.SomebodyAsync(Manager, firm.Second);
        TestMasters phones = await TestMasters.ArrangeAsync(firm.Owner, serialised: true);
        string tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();

        foreach ((HttpClient client, Guid store, string number) in
            new[] { (first, firm.FirstStore, $"{tag}-1"), (second, firm.SecondStore, $"{tag}-2") })
        {
            Guid bought = (await ReadAsync<PurchaseInvoiceResponse>(
                await client.PostAsJsonAsync(Purchases, new
                {
                    Date = Today,
                    SupplierLedgerId = phones.SupplierId,
                    WarehouseId = store,
                    Kind = 1,
                    SupplierInvoiceNumber = number,
                    Lines = new[]
                    {
                        new
                        {
                            phones.ProductId,
                            Quantity = 1m,
                            Rate = 10m,
                            TaxPercentage = 0m,
                            SerialNumbers = new[] { number },
                        },
                    },
                }),
                HttpStatusCode.Created)).PurchaseInvoiceId;
            await SucceedsAsync(client.PostAsJsonAsync($"{Purchases}/{bought}/post", new { }));
        }

        (await SerialsAsync(first, $"serials?productId={phones.ProductId}")).ShouldBe([$"{tag}-1"]);
        (await SerialsAsync(second, $"serials?productId={phones.ProductId}")).ShouldBe([$"{tag}-2"]);
        (await SerialsAsync(firm.Owner, $"serials?productId={phones.ProductId}"))
            .ShouldBe([$"{tag}-1", $"{tag}-2"], ignoreOrder: true);
        (await SerialsAsync(first, $"serials/find?number={tag}-2")).ShouldBeEmpty();
        (await SerialsAsync(second, $"serials/find?number={tag}-2")).ShouldBe([$"{tag}-2"]);

        // The number is still taken: a unit is itself, whichever branch is asked.
        HttpResponseMessage again = await first.PostAsJsonAsync($"{Stock}/documents", new
        {
            Type = StockDocumentType.MaterialReceipt,
            Date = Today,
            WarehouseId = firm.FirstStore,
            Lines = new[]
            {
                new { phones.ProductId, Quantity = 1m, Rate = 10m, SerialNumbers = new[] { $"{tag}-2" } },
            },
        });
        again.IsSuccessStatusCode.ShouldBeFalse(await again.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task What_covers_the_whole_firm_is_for_people_who_work_in_all_of_it()
    {
        const string data = "/api/v1/platform/data";
        const string log = "/api/v1/platform/audit-log";
        TwoBranches firm = await ArrangeAsync(_factory);
        string[] rights = ["platform:firm:delete", "platform:audit-log:view"];
        HttpClient one = await firm.SomebodyHoldingAsync(rights, firm.First);
        HttpClient all = await firm.SomebodyHoldingAsync(rights, firm.First, firm.Second);

        await RefusedAsync(await one.GetAsync(data), "seeing what clearing would take");
        await RefusedAsync(
            await one.PostAsJsonAsync($"{data}/reset", new { Scope = 1, Confirmation = "x" }), "clearing the firm");
        await RefusedAsync(await one.GetAsync(log), "reading the audit log");
        await RefusedAsync(await one.GetAsync($"{log}/filters"), "asking whose changes there are");

        (await all.GetAsync(data)).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await all.GetAsync(log)).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await all.GetAsync($"{log}/filters")).StatusCode.ShouldBe(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_panel_with_a_query_of_its_own_says_why_it_is_not_drawn_for_one_branch()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        Guid dashboard = (await firm.Owner.GetFromJsonAsync<DashboardsResponse>("/api/v1/dashboards"))!
            .Dashboards[0].Id;
        Guid panel = await ReadAsync<Guid>(
            await firm.Owner.PostAsJsonAsync($"/api/v1/dashboards/{dashboard}/widgets", new
            {
                Query = "SELECT code AS label, 1::numeric AS value FROM ledgers LIMIT 3",
                Title = "Custom panel",
                Kind = 3,
                SortOrder = 900,
            }),
            HttpStatusCode.Created);

        async Task<DashboardMetric> DrawnAsync(HttpClient client) =>
            (await client.GetFromJsonAsync<DashboardDataResponse>($"/api/v1/dashboards/{dashboard}/data"))!
                .Metrics.Single(metric => metric.WidgetId == panel);

        // The query is whatever somebody wrote, and nothing says which rows of it are a branch's.
        (await DrawnAsync(firm.Owner)).Series.ShouldNotBeEmpty();
        DashboardMetric withheld = await DrawnAsync(
            await firm.SomebodyAlsoHoldingAsync("Accountant", ["reporting:dashboard:create"], firm.First));
        withheld.Series.ShouldBeEmpty();
        withheld.Error.ShouldNotBeNull().ShouldContain("every branch");
    }

    private static async Task<bool> MentionsAsync(HttpClient client, string list, Guid id) =>
        (await client.GetStringAsync(list)).Contains(id.ToString(), StringComparison.OrdinalIgnoreCase);

    private static async Task<IReadOnlyList<ChequeReportLine>> ChequesAsync(HttpClient client) =>
        (await client.GetFromJsonAsync<ChequeRegisterResponse>($"{Reports}/cheque-register?{Period}"))!.Cheques;

    private static async Task<List<string>> SerialsAsync(HttpClient client, string question) =>
    [
        .. (await client.GetFromJsonAsync<List<SerialNumberView>>($"{Stock}/{question}"))!.Select(unit => unit.Number),
    ];

    private static async Task<Guid> LedgerAsync(TwoBranches firm, LedgerKind kind) =>
        (await firm.Owner.GetFromJsonAsync<List<JsonElement>>("/api/v1/accounting/ledgers"))!
            .First(ledger => ledger.GetProperty("kind").GetInt32() == (int)kind)
            .GetProperty("ledgerId").GetGuid();

    private static async Task SucceedsAsync(Task<HttpResponseMessage> request)
    {
        HttpResponseMessage response = await request;

        response.IsSuccessStatusCode.ShouldBeTrue(
            $"{(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
    }
}
