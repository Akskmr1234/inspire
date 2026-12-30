using System.Net;
using System.Net.Http.Json;
using ERP.Api.Controllers;
using ERP.Application.Abstractions;
using ERP.Application.Accounting.Reports;
using ERP.Application.Accounting.Vouchers;
using ERP.Application.Inventory.Masters;
using ERP.Application.Inventory.Stock;
using ERP.Application.Platform.Branches;
using ERP.Application.Purchase;
using ERP.Application.Sales;
using ERP.Domain.Sales;
using static ERP.Api.Tests.TwoBranches;

namespace ERP.Api.Tests;

/// <summary>
/// Whoever works in one branch of a firm sees and changes that branch's documents, money and
/// stock, and nobody else's; whoever works in every branch sees the whole firm.
/// </summary>
/// <remarks>
/// Every refusal here was a document somebody could open before: the firm was all that was
/// asked about, and a branch was only a name on the page.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class BranchLimitEndpointTests
{
    private const string Manager = "Branch Manager";

    private static readonly string Period = $"from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}";

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="BranchLimitEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public BranchLimitEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Each_branch_lists_opens_and_changes_its_own_sales()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync(Manager, firm.First);
        HttpClient second = await firm.SomebodyAsync(Manager, firm.Second);

        SalesInvoiceDetail here = await firm.SellAsync(first, firm.FirstStore, 100m);
        SalesInvoiceDetail there = await firm.SellAsync(second, firm.SecondStore, 40m);

        (await SalesOfAsync(first)).ShouldBe([here.Header.SalesInvoiceId]);
        (await SalesOfAsync(second)).ShouldBe([there.Header.SalesInvoiceId]);

        // Whoever looks after the firm, and whoever works in each of its branches, sees both.
        Guid[] both = [here.Header.SalesInvoiceId, there.Header.SalesInvoiceId];
        (await SalesOfAsync(firm.Owner)).ShouldBe(both, ignoreOrder: true);
        (await SalesOfAsync(await firm.SomebodyAsync("Firm Administrator", firm.First))).ShouldBe(both, ignoreOrder: true);
        (await SalesOfAsync(await firm.SomebodyAsync(Manager, firm.First, firm.Second))).ShouldBe(both, ignoreOrder: true);

        string theirs = $"{Sales}/{there.Header.SalesInvoiceId}";
        await RefusedAsync(await first.GetAsync(theirs), "opening it");
        await RefusedAsync(await first.PutAsJsonAsync(theirs, firm.Sale(firm.FirstStore, 1m)), "changing it");
        await RefusedAsync(await first.PostAsJsonAsync($"{theirs}/post", new { }), "posting it");
        await RefusedAsync(await first.PostAsJsonAsync($"{theirs}/cancel", new { Reason = "Mistake" }), "cancelling it");
        await RefusedAsync(
            await first.PostAsJsonAsync(Sales, firm.Sale(firm.SecondStore, 1m)), "selling from their warehouse");
        await RefusedAsync(
            await first.PostAsJsonAsync(Sales, new
            {
                Date = Today,
                CustomerLedgerId = firm.Masters.CustomerId,
                WarehouseId = firm.FirstStore,
                Kind = 2,
                ReturnsInvoiceId = there.Header.SalesInvoiceId,
                Lines = new[] { new { firm.Masters.ProductId, Quantity = 1m, Rate = 40m, TaxPercentage = 0m } },
            }),
            "taking back what they sold");

        // Nothing of it happened.
        (await second.GetFromJsonAsync<SalesInvoiceDetail>(theirs))!.Header.ShouldBe(there.Header);
    }

    [Fact]
    public async Task Each_branch_reports_on_what_it_sold_and_bought()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync(Manager, firm.First);
        HttpClient second = await firm.SomebodyAsync(Manager, firm.Second);
        await firm.SellAsync(first, firm.FirstStore, 100m);
        await firm.SellAsync(second, firm.SecondStore, 40m);

        (decimal Sold, decimal Cost)[] profits =
            [await ProfitAsync(first), await ProfitAsync(second), await ProfitAsync(firm.Owner)];
        profits.ShouldBe([(100m, 10m), (40m, 10m), (140m, 20m)]);

        // Each branch bought ten at 10 before any of it was sold.
        foreach ((HttpClient client, int bought) in new[] { (first, 1), (second, 1), (firm.Owner, 2) })
        {
            (await client.GetFromJsonAsync<PagedResult<PurchaseInvoiceSummary>>(Purchases))!
                .TotalCount.ShouldBe(bought);
        }

        // The books of a branch are the vouchers it raised: goods in, a sale and its cost.
        ProfitAndLossResponse books = (await first.GetFromJsonAsync<ProfitAndLossResponse>(
            $"{Reports}/profit-and-loss?{Period}"))!;
        books.Income.Sum(line => line.Amount).ShouldBe(100m);
        (await firm.Owner.GetFromJsonAsync<ProfitAndLossResponse>($"{Reports}/profit-and-loss?{Period}"))!
            .Income.Sum(line => line.Amount).ShouldBe(140m);
    }

    [Fact]
    public async Task What_a_customer_owes_is_told_branch_by_branch_and_adds_up()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync(Manager, firm.First);
        HttpClient second = await firm.SomebodyAsync(Manager, firm.Second);
        SalesInvoiceDetail here = await firm.SellAsync(first, firm.FirstStore, 100m);
        await firm.SellAsync(second, firm.SecondStore, 40m);

        await AccountsShouldBeAsync(firm, first, second, 100m, 40m);

        // Money taken here on account is this branch's until it is set against a bill.
        (await firm.ReceiveAsync(first, 10m)).StatusCode.ShouldBe(HttpStatusCode.Created);
        await AccountsShouldBeAsync(firm, first, second, 90m, 40m);

        // Somebody who works in both takes money in the second branch for the first's bill. It
        // comes off what is owed to the first, though the cash is in the second's till.
        await RefusedAsync(await firm.ReceiveAsync(second, 25m, here.BillId), "settling their bill");
        (await firm.ReceiveAsync(await firm.OwnerInAsync(firm.Second), 25m, here.BillId))
            .StatusCode.ShouldBe(HttpStatusCode.Created);
        await AccountsShouldBeAsync(firm, first, second, 65m, 40m);

        LedgerStatementResponse statement = (await first.GetFromJsonAsync<LedgerStatementResponse>(
            $"{Reports}/ledger-statement/{firm.Masters.CustomerId}?{Period}"))!;
        statement.Lines.Select(line => line.Debit - line.Credit).ShouldBe([100m, -10m, -25m], ignoreOrder: true);
        statement.ClosingBalance.ShouldBe(65m);

        // In the second branch that money was never theirs to count, so it is not on theirs.
        LedgerStatementResponse other = (await second.GetFromJsonAsync<LedgerStatementResponse>(
            $"{Reports}/ledger-statement/{firm.Masters.CustomerId}?{Period}"))!;
        other.Lines.Select(line => line.Debit - line.Credit).ShouldBe([40m]);
        other.ClosingBalance.ShouldBe(40m);
    }

    [Fact]
    public async Task A_credit_limit_is_one_limit_however_many_branches_sell()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync(Manager, firm.First);
        HttpClient second = await firm.SomebodyAsync(Manager, firm.Second);
        string customer = $"/api/v1/sales/customers/{firm.Masters.CustomerId}";

        await SucceedsAsync(firm.Owner.PutAsJsonAsync(
            customer, new { Name = "On a limit", Terms = new { CreditLimit = 150m } }));

        await firm.SellAsync(first, firm.FirstStore, 100m);

        // The second branch has sold them nothing, and can still only sell them 50 more.
        CustomerAccount account = (await second.GetFromJsonAsync<CustomerAccount>($"{customer}/account"))!;
        account.Balance.ShouldBe(0m);
        account.Available.ShouldBe(50m);
        account.IsOverLimit.ShouldBeFalse();
    }

    [Fact]
    public async Task Each_branch_keeps_its_own_vouchers()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync("Accountant", firm.First);
        HttpClient second = await firm.SomebodyAsync("Accountant", firm.Second);

        Guid taken = (await ReadAsync<CreateVoucherResponse>(await firm.ReceiveAsync(second, 25m), HttpStatusCode.Created))
            .VoucherId;

        (await VouchersOfAsync(second)).ShouldContain(taken);
        (await VouchersOfAsync(first)).ShouldNotContain(taken);
        (await VouchersOfAsync(firm.Owner)).ShouldContain(taken);

        await RefusedAsync(await first.GetAsync($"{Vouchers}/{taken}"), "opening it");
        await RefusedAsync(
            await first.PostAsJsonAsync($"{Vouchers}/{taken}/cancel", new { Reason = "Mistake" }), "cancelling it");

        // The cash book opens and closes on what each of them took.
        (await CashAsync(first, taken)).ShouldBe(0);
        (await CashAsync(second, taken)).ShouldBe(1);
    }

    [Fact]
    public async Task Stock_is_seen_and_moved_only_in_ones_own_warehouses_and_the_shared_ones()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync(Manager, firm.First);
        HttpClient second = await firm.SomebodyAsync(Manager, firm.Second);
        await firm.BuyAsync(await firm.OwnerInAsync(firm.Second), firm.Masters.WarehouseId);

        (await StockedAsync(first)).ShouldBe([firm.FirstStore, firm.Masters.WarehouseId], ignoreOrder: true);
        (await StockedAsync(second)).ShouldBe([firm.SecondStore, firm.Masters.WarehouseId], ignoreOrder: true);
        (await StockedAsync(firm.Owner))
            .ShouldBe([firm.FirstStore, firm.SecondStore, firm.Masters.WarehouseId], ignoreOrder: true);

        await RefusedAsync(
            await first.GetAsync($"{Stock}/on-hand?warehouseId={firm.SecondStore}"), "asking what they hold");
        await RefusedAsync(await firm.IssueAsync(first, firm.SecondStore), "taking goods out of it");

        Guid issued = (await ReadAsync<CreateStockDocumentResponse>(
            await firm.IssueAsync(second, firm.SecondStore), HttpStatusCode.Created)).StockDocumentId;

        (await StockDocumentsOfAsync(second)).ShouldContain(issued);
        (await StockDocumentsOfAsync(first)).ShouldNotContain(issued);
        await RefusedAsync(await first.GetAsync($"{Stock}/documents/{issued}"), "opening the document");
        await RefusedAsync(
            await first.PostAsJsonAsync($"{Stock}/documents/{issued}/cancel", new { Reason = "Mistake" }),
            "cancelling the document");

        // Goods out of the warehouse they share are the document of whoever took them.
        Guid shared = (await ReadAsync<CreateStockDocumentResponse>(
            await firm.IssueAsync(second, firm.Masters.WarehouseId), HttpStatusCode.Created)).StockDocumentId;
        (await StockDocumentsOfAsync(first)).ShouldNotContain(shared);
        (await QuantityAsync(first, firm.Masters.WarehouseId)).ShouldBe(9m);
    }

    [Fact]
    public async Task A_transfer_is_both_branches_business_and_each_does_its_own_end_of_it()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync(Manager, firm.First);
        HttpClient second = await firm.SomebodyAsync(Manager, firm.Second);
        Guid another = await WarehouseAsync(firm.Owner, firm.Second);

        await RefusedAsync(
            await firm.AskForAsync(first, firm.SecondStore, another), "moving goods between two of theirs");

        // The first branch asks the second for one of its ten.
        Guid asked = (await ReadAsync<StockTransferResponse>(
            await firm.AskForAsync(first, firm.SecondStore, firm.FirstStore), HttpStatusCode.Created))
            .StockTransferRequestId;
        string transfer = $"{Transfers}/{asked}";

        foreach (HttpClient either in new[] { first, second })
        {
            (await either.GetFromJsonAsync<List<StockTransferSummary>>($"{Transfers}?{Period}"))!
                .Select(row => row.Id).ShouldBe([asked]);
            (await either.GetFromJsonAsync<StockTransferDetail>(transfer))!
                .Lines.ShouldHaveSingleItem().AvailableAtSource.ShouldBe(10m);
        }

        object goods = new { Date = Today, Lines = new[] { new { firm.Masters.ProductId, Quantity = 1m } } };

        // Whoever gives the goods agrees and sends them; whoever gets them receives them.
        await RefusedAsync(await first.PostAsJsonAsync($"{transfer}/approve", new { }), "agreeing for the other branch");
        await SucceedsAsync(second.PostAsJsonAsync($"{transfer}/approve", new { }));
        await RefusedAsync(await first.PostAsJsonAsync($"{transfer}/dispatch", goods), "sending what is not theirs");
        await SucceedsAsync(second.PostAsJsonAsync($"{transfer}/dispatch", goods));
        await RefusedAsync(
            await second.PostAsJsonAsync($"{transfer}/receive", new { Date = Today }), "receiving for the other branch");
        await SucceedsAsync(first.PostAsJsonAsync($"{transfer}/receive", new { Date = Today }));

        (await QuantityAsync(first, firm.FirstStore)).ShouldBe(11m);
        (await QuantityAsync(second, firm.SecondStore)).ShouldBe(9m);
    }

    [Fact]
    public async Task A_warehouse_is_its_branchs_and_only_the_whole_firm_can_move_it()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync(Manager, firm.First);

        // One added without a word about its branch is where its maker works.
        Guid added = await WarehouseAsync(first, branch: null);
        WarehouseSummary listed = (await WarehousesOfAsync(first)).Single(warehouse => warehouse.Id == added);
        listed.BranchId.ShouldBe(firm.First);
        await RefusedAsync(
            await first.PostAsJsonAsync(Warehouses, new { Code = "THEIRS", Name = "Theirs", BranchId = firm.Second }),
            "adding one to their branch");

        // The other branch's are not listed, except to pick where goods should come from.
        (await WarehousesOfAsync(first)).ShouldNotContain(warehouse => warehouse.Id == firm.SecondStore);
        (await WarehousesOfAsync(first)).ShouldContain(warehouse => warehouse.Id == firm.Masters.WarehouseId);
        (await WarehousesOfAsync(first, "?everyBranch=true")).ShouldContain(warehouse => warehouse.Id == firm.SecondStore);

        // Named as it was, it can be corrected; it cannot be given away, taken, or made the
        // one every branch starts with.
        string own = $"/api/v1/inventory/warehouse/{added}";
        await SucceedsAsync(first.PutAsJsonAsync(own, new { Name = "Back room", BranchId = firm.First }));
        await RefusedAsync(
            await first.PutAsJsonAsync(own, new { Name = "Back room", BranchId = (Guid?)null }), "sharing it");
        await RefusedAsync(
            await first.PutAsJsonAsync(
                $"/api/v1/inventory/warehouse/{firm.Masters.WarehouseId}",
                new { Name = "Ours now", BranchId = firm.First }),
            "taking a shared one");
        await RefusedAsync(
            await first.PutAsJsonAsync(
                $"/api/v1/inventory/warehouse/{firm.SecondStore}", new { Name = "Ours", BranchId = firm.Second }),
            "renaming theirs");
        await RefusedAsync(await first.PostAsJsonAsync($"{Warehouses}/{added}/default", new { }), "making it the default");

        // Whoever works in every branch can do all of it.
        await SucceedsAsync(firm.Owner.PutAsJsonAsync(own, new { Name = "Back room", BranchId = firm.Second }));
        (await WarehousesOfAsync(first)).ShouldNotContain(warehouse => warehouse.Id == added);
        await SucceedsAsync(firm.Owner.PutAsJsonAsync(own, new { Name = "Back room", BranchId = (Guid?)null }));
        (await WarehousesOfAsync(first)).ShouldContain(warehouse => warehouse.Id == added);
        (await firm.Owner.PutAsJsonAsync(own, new { Name = "Back room", BranchId = Guid.NewGuid() }))
            .StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Each_branch_opens_counts_and_closes_its_own_till()
    {
        const string pos = "/api/v1/sales/pos";
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient cashier = await firm.SomebodyAsync("POS Cashier", firm.First);
        HttpClient manager = await firm.SomebodyAsync(Manager, firm.First);
        HttpClient other = await firm.SomebodyAsync(Manager, firm.Second);

        PosShiftView shift = await ReadAsync<PosShiftView>(
            await cashier.PostAsJsonAsync($"{pos}/shifts", new { OpeningCash = 50m }), HttpStatusCode.OK);
        PosShiftView theirs = await ReadAsync<PosShiftView>(
            await other.PostAsJsonAsync($"{pos}/shifts", new { OpeningCash = 20m }), HttpStatusCode.OK);
        await CashSaleAsync(firm, cashier, firm.FirstStore, 15m);
        await CashSaleAsync(firm, other, firm.SecondStore, 40m);

        PosDayView day = (await manager.GetFromJsonAsync<PosDayView>($"{pos}/day"))!;
        day.Takings.SalesTotal.ShouldBe(15m);
        day.OpenShifts.ShouldBe(1);

        await RefusedAsync(
            await manager.PostAsJsonAsync($"{pos}/shifts/{theirs.ShiftId}/close", new { CountedCash = 60m }),
            "counting their drawer");

        // The first branch closes its day while the second goes on selling.
        await SucceedsAsync(cashier.PostAsJsonAsync($"{pos}/shifts/{shift.ShiftId}/close", new { CountedCash = 65m }));
        PosDayView closed = await ReadAsync<PosDayView>(
            await manager.PostAsJsonAsync($"{pos}/day/close", new { Date = day.Date }), HttpStatusCode.OK);
        closed.Takings.SalesTotal.ShouldBe(15m);
        (await cashier.GetFromJsonAsync<PosStatusResponse>($"{pos}/status"))!.DayClosed.ShouldBeTrue();

        PosDayView still = (await other.GetFromJsonAsync<PosDayView>($"{pos}/day"))!;
        still.IsClosed.ShouldBeFalse();
        still.OpenShifts.ShouldBe(1);
        still.Takings.SalesTotal.ShouldBe(40m);
        await CashSaleAsync(firm, other, firm.SecondStore, 5m);
    }

    [Fact]
    public async Task What_is_done_to_a_document_is_done_in_its_own_branch()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync(Manager, firm.First);
        HttpClient second = await firm.SomebodyAsync(Manager, firm.Second);

        // A draft of the first branch, posted by somebody who has the second one selected.
        Guid draft = (await ReadAsync<SalesInvoiceResponse>(
            await first.PostAsJsonAsync(Sales, new
            {
                Date = Today,
                CustomerLedgerId = firm.Masters.CustomerId,
                WarehouseId = firm.FirstStore,
                Lines = new[] { new { firm.Masters.ProductId, Quantity = 1m, Rate = 100m, TaxPercentage = 0m } },
            }),
            HttpStatusCode.Created)).SalesInvoiceId;
        HttpClient owner = await firm.OwnerInAsync(firm.Second);
        await SucceedsAsync(owner.PostAsJsonAsync($"{Sales}/{draft}/post", new { }));

        // Its journal, its bill and the goods it sent are the first branch's with it.
        SalesInvoiceDetail posted = (await first.GetFromJsonAsync<SalesInvoiceDetail>($"{Sales}/{draft}"))!;
        (await first.GetAsync($"{Vouchers}/{posted.JournalVoucherId}")).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await first.GetAsync($"{Stock}/documents/{posted.StockDocumentId}")).StatusCode.ShouldBe(HttpStatusCode.OK);
        await RefusedAsync(await second.GetAsync($"{Vouchers}/{posted.JournalVoucherId}"), "opening its journal");
        await RefusedAsync(
            await second.GetAsync($"{Stock}/documents/{posted.StockDocumentId}"), "opening its delivery");
        (await AccountAsync(firm, first)).ShouldBe(100m);
        (await AccountAsync(firm, second)).ShouldBe(0m);
    }

    [Fact]
    public async Task Once_there_is_a_branch_they_do_not_work_in_they_see_only_theirs()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient both = await firm.SomebodyAsync(Manager, firm.First, firm.Second);

        // Every branch there is, so the whole firm: what was made in no branch included.
        await SucceedsAsync(both.PostAsJsonAsync(
            $"{Warehouses}/{firm.FirstStore}/default", new { }));

        await SucceedsAsync(firm.Owner.PostAsJsonAsync("/api/v1/platform/branches", new SaveBranchRequest(
            $"C{Guid.NewGuid():N}"[..6].ToUpperInvariant(), "Third branch", null, null, null, null, true, firm.FirmId)));

        // From their next sign-in they are two branches' people in a firm of three.
        HttpClient two = await firm.SomebodyAsync(Manager, firm.First, firm.Second);
        await RefusedAsync(
            await two.PostAsJsonAsync($"{Warehouses}/{firm.SecondStore}/default", new { }),
            "choosing for the third");
        SalesInvoiceDetail sold = await firm.SellAsync(await firm.OwnerInAsync(firm.Second), firm.SecondStore, 40m);
        (await SalesOfAsync(two)).ShouldBe([sold.Header.SalesInvoiceId]);
    }

    private static async Task AccountsShouldBeAsync(
        TwoBranches firm, HttpClient first, HttpClient second, decimal inFirst, decimal inSecond)
    {
        (HttpClient Who, decimal Owed)[] expected =
            [(first, inFirst), (second, inSecond), (firm.Owner, inFirst + inSecond)];

        foreach ((HttpClient client, decimal owed) in expected)
        {
            (await AccountAsync(firm, client)).ShouldBe(owed);

            (await client.GetFromJsonAsync<OutstandingBillsResponse>(
                $"{Reports}/debtors?asAt={Today:yyyy-MM-dd}&ledgerId={firm.Masters.CustomerId}"))!
                .TotalOutstanding.ShouldBe(owed);
        }
    }

    private static async Task<decimal> AccountAsync(TwoBranches firm, HttpClient client) =>
        (await client.GetFromJsonAsync<CustomerAccount>(
            $"/api/v1/sales/customers/{firm.Masters.CustomerId}/account"))!.Balance;

    private static async Task<List<Guid>> SalesOfAsync(HttpClient client) =>
    [
        .. (await client.GetFromJsonAsync<PagedResult<SalesInvoiceSummary>>(Sales))!
            .Items.Select(sale => sale.SalesInvoiceId),
    ];

    private static async Task<(decimal Sold, decimal Cost)> ProfitAsync(HttpClient client)
    {
        SalesProfitReport profit = (await client.GetFromJsonAsync<SalesProfitReport>($"{Sales}/profit?{Period}"))!;

        return (profit.Rows.Sum(row => row.Sales), profit.Rows.Sum(row => row.Cost));
    }

    private static async Task<List<Guid>> VouchersOfAsync(HttpClient client) =>
    [
        .. (await client.GetFromJsonAsync<VoucherReportResponse>($"{Vouchers}?{Period}"))!
            .Vouchers.Select(line => line.VoucherId),
    ];

    private static async Task<int> CashAsync(HttpClient client, Guid voucher)
    {
        string book = await client.GetStringAsync($"{Reports}/cash-book?{Period}");

        return book.Contains(voucher.ToString(), StringComparison.OrdinalIgnoreCase) ? 1 : 0;
    }

    private static async Task<List<Guid>> StockedAsync(HttpClient client) =>
    [
        .. (await client.GetFromJsonAsync<StockOnHand>($"{Stock}/on-hand"))!
            .Rows.Select(row => row.WarehouseId).Distinct(),
    ];

    private static async Task<decimal> QuantityAsync(HttpClient client, Guid warehouse) =>
        (await client.GetFromJsonAsync<StockOnHand>($"{Stock}/on-hand?warehouseId={warehouse}"))!
            .Rows.Sum(row => row.Quantity);

    private static async Task<List<Guid>> StockDocumentsOfAsync(HttpClient client) =>
    [
        .. (await client.GetFromJsonAsync<List<StockDocumentSummary>>($"{Stock}/documents?{Period}"))!
            .Select(document => document.Id),
    ];

    private static async Task<List<WarehouseSummary>> WarehousesOfAsync(HttpClient client, string query = "") =>
        (await client.GetFromJsonAsync<List<WarehouseSummary>>($"{Warehouses}{query}"))!;

    private static async Task CashSaleAsync(TwoBranches firm, HttpClient client, Guid warehouse, decimal rate) =>
        await SucceedsAsync(client.PostAsJsonAsync(Sales, new
        {
            Date = Today,
            CustomerLedgerId = firm.Masters.CustomerId,
            WarehouseId = warehouse,
            PaymentMode = SalesPaymentMode.Cash,
            Lines = new[] { new { firm.Masters.ProductId, Quantity = 1m, Rate = rate, TaxPercentage = 0m } },
            Post = true,
        }));

    private static async Task SucceedsAsync(Task<HttpResponseMessage> request)
    {
        HttpResponseMessage response = await request;

        response.IsSuccessStatusCode.ShouldBeTrue(
            $"{(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
    }
}
