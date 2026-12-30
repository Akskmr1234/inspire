using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ERP.Application.Platform.Branches;
using ERP.Application.Platform.Firms;
using ERP.Application.Platform.Users;
using ERP.Application.Purchase;
using ERP.Application.Sales;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using ERP.Domain.Sales;

namespace ERP.Api.Tests;

/// <summary>
/// A firm with two branches, each with a warehouse of its own and stock in it, and one customer,
/// one supplier and one product they both trade with.
/// </summary>
internal sealed class TwoBranches
{
    internal const string Sales = "/api/v1/sales/invoices";
    internal const string Purchases = "/api/v1/purchase/invoices";
    internal const string Vouchers = "/api/v1/accounting/vouchers";
    internal const string Reports = "/api/v1/accounting/reports";
    internal const string Stock = "/api/v1/inventory/stock";
    internal const string Transfers = "/api/v1/inventory/stock-transfers";
    internal const string Warehouses = "/api/v1/inventory/warehouses";

    internal static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private const string Password = "Branch-Pw1!";

    private readonly ApiFactory _factory;
    private readonly HttpClient _admin;

    private TwoBranches(ApiFactory factory, HttpClient admin)
    {
        _factory = factory;
        _admin = admin;
    }

    /// <summary>Gets the firm.</summary>
    internal Guid FirmId { get; private init; }

    /// <summary>Gets the first branch.</summary>
    internal Guid First { get; private init; }

    /// <summary>Gets the second branch.</summary>
    internal Guid Second { get; private init; }

    /// <summary>Gets the first branch's warehouse.</summary>
    internal Guid FirstStore { get; private set; }

    /// <summary>Gets the second branch's warehouse.</summary>
    internal Guid SecondStore { get; private set; }

    /// <summary>Gets what both branches trade in; its warehouse belongs to neither.</summary>
    internal TestMasters Masters { get; private set; } = null!;

    /// <summary>Gets the administrator, working in the first branch. They see the whole firm.</summary>
    internal HttpClient Owner { get; private set; } = null!;

    /// <summary>Sets up the firm, with ten of the product in each branch's warehouse at 10 each.</summary>
    /// <param name="factory">The shared host.</param>
    /// <returns>The firm.</returns>
    internal static async Task<TwoBranches> ArrangeAsync(ApiFactory factory)
    {
        HttpClient admin = await factory.CreateAuthenticatedClientAsync();

        HttpResponseMessage added = await admin.PostAsJsonAsync("/api/v1/platform/firms", new SaveFirmRequest(
            $"T{Guid.NewGuid():N}"[..8].ToUpperInvariant(), "Two Branches", null, "QAR", null));
        FirmSummary firm = await ReadAsync<FirmSummary>(added, HttpStatusCode.Created);

        HttpResponseMessage branch = await admin.PostAsJsonAsync("/api/v1/platform/branches", new SaveBranchRequest(
            $"B{Guid.NewGuid():N}"[..6].ToUpperInvariant(), "Second branch", null, null, null, null, true, firm.FirmId));
        Guid second = (await ReadAsync<BranchSummary>(branch, HttpStatusCode.Created)).BranchId;

        TwoBranches firms = new(factory, admin)
        {
            FirmId = firm.FirmId,
            First = firm.Branches[0].BranchId,
            Second = second,
        };

        // A new sign-in, which carries the new firm.
        firms.Owner = await firms.OwnerInAsync(firms.First);
        firms.Masters = await TestMasters.ArrangeAsync(firms.Owner, billWise: true);
        firms.FirstStore = await WarehouseAsync(firms.Owner, firms.First);
        firms.SecondStore = await WarehouseAsync(firms.Owner, firms.Second);

        HttpClient there = await firms.OwnerInAsync(firms.Second);
        await firms.BuyAsync(firms.Owner, firms.FirstStore);
        await firms.BuyAsync(there, firms.SecondStore);

        return firms;
    }

    /// <summary>The administrator, working in a branch.</summary>
    /// <param name="branch">The branch.</param>
    /// <returns>A signed-in client.</returns>
    internal async Task<HttpClient> OwnerInAsync(Guid branch) =>
        Working(await _factory.CreateAuthenticatedClientAsync(), branch);

    /// <summary>Somebody in a built-in role who works in some of the branches.</summary>
    /// <param name="role">The role's name.</param>
    /// <param name="branches">Their branches, the one they work in first.</param>
    /// <returns>A signed-in client.</returns>
    internal async Task<HttpClient> SomebodyAsync(string role, params Guid[] branches) =>
        await InRolesAsync([await RoleAsync(role)], branches);

    /// <summary>Somebody with exactly the rights given, who works in some of the branches.</summary>
    /// <param name="permissions">Their rights.</param>
    /// <param name="branches">Their branches, the one they work in first.</param>
    /// <returns>A signed-in client.</returns>
    internal async Task<HttpClient> SomebodyHoldingAsync(string[] permissions, params Guid[] branches) =>
        await InRolesAsync([await RoleHoldingAsync(permissions)], branches);

    /// <summary>Somebody in a built-in role who holds some rights besides, in some of the branches.</summary>
    /// <param name="role">The role's name.</param>
    /// <param name="permissions">Their other rights.</param>
    /// <param name="branches">Their branches, the one they work in first.</param>
    /// <returns>A signed-in client.</returns>
    internal async Task<HttpClient> SomebodyAlsoHoldingAsync(
        string role, string[] permissions, params Guid[] branches) =>
        await InRolesAsync([await RoleAsync(role), await RoleHoldingAsync(permissions)], branches);

    /// <summary>Adds a warehouse.</summary>
    /// <param name="client">Who adds it.</param>
    /// <param name="branch">The branch it is said to belong to, or null to say none.</param>
    /// <returns>Its identifier.</returns>
    internal static async Task<Guid> WarehouseAsync(HttpClient client, Guid? branch)
    {
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();

        return await ReadAsync<Guid>(
            await client.PostAsJsonAsync(
                Warehouses, new { Code = $"W{tag}", Name = $"Store {tag}", BranchId = branch }),
            HttpStatusCode.Created);
    }

    /// <summary>Buys ten of the product at 10, on credit.</summary>
    /// <param name="client">Who buys.</param>
    /// <param name="warehouse">Where it goes.</param>
    /// <returns>The purchase.</returns>
    internal async Task<Guid> BuyAsync(HttpClient client, Guid warehouse)
    {
        PurchaseInvoiceResponse bought = await ReadAsync<PurchaseInvoiceResponse>(
            await client.PostAsJsonAsync(Purchases, new
            {
                Date = Today,
                SupplierLedgerId = Masters.SupplierId,
                WarehouseId = warehouse,
                Kind = 1,
                SupplierInvoiceNumber = $"S-{Guid.NewGuid():N}"[..12],
                Lines = new[] { new { Masters.ProductId, Quantity = 10m, Rate = 10m, TaxPercentage = 0m } },
            }),
            HttpStatusCode.Created);

        HttpResponseMessage posted = await client.PostAsJsonAsync(
            $"{Purchases}/{bought.PurchaseInvoiceId}/post", new { });
        posted.StatusCode.ShouldBe(HttpStatusCode.OK, await posted.Content.ReadAsStringAsync());

        return bought.PurchaseInvoiceId;
    }

    /// <summary>Sells one of the product on credit, and posts it.</summary>
    /// <param name="client">Who sells.</param>
    /// <param name="warehouse">Where it leaves from.</param>
    /// <param name="rate">What it sells at.</param>
    /// <returns>The sale.</returns>
    internal async Task<SalesInvoiceDetail> SellAsync(HttpClient client, Guid warehouse, decimal rate)
    {
        SalesInvoiceResponse sold = await ReadAsync<SalesInvoiceResponse>(
            await client.PostAsJsonAsync(Sales, Sale(warehouse, rate)), HttpStatusCode.Created);

        return (await client.GetFromJsonAsync<SalesInvoiceDetail>($"{Sales}/{sold.SalesInvoiceId}"))!;
    }

    /// <summary>The body of a sale of one of the product.</summary>
    /// <param name="warehouse">Where it leaves from.</param>
    /// <param name="rate">What it sells at.</param>
    /// <returns>The body.</returns>
    internal object Sale(Guid warehouse, decimal rate) => new
    {
        Date = Today,
        CustomerLedgerId = Masters.CustomerId,
        WarehouseId = warehouse,
        PaymentMode = SalesPaymentMode.Credit,
        Lines = new[] { new { Masters.ProductId, Quantity = 1m, Rate = rate, TaxPercentage = 0m } },
        Post = true,
    };

    /// <summary>Takes cash from the customer.</summary>
    /// <param name="client">Who takes it.</param>
    /// <param name="amount">How much.</param>
    /// <param name="bill">The bill it settles, or null to leave it on account.</param>
    /// <returns>The response.</returns>
    internal async Task<HttpResponseMessage> ReceiveAsync(HttpClient client, decimal amount, Guid? bill = null)
    {
        Guid cash = (await Owner.GetFromJsonAsync<List<JsonElement>>("/api/v1/accounting/ledgers"))!
            .First(ledger => ledger.GetProperty("kind").GetInt32() == (int)LedgerKind.Cash)
            .GetProperty("ledgerId").GetGuid();
        object[] references = bill is { } settled
            ? [new { Kind = 2, Amount = amount, BillId = settled }]
            : [];

        return await client.PostAsJsonAsync(Vouchers, new
        {
            Type = VoucherType.CashReceipt,
            Date = Today,
            PostImmediately = true,
            Lines = new object[]
            {
                new { LedgerId = cash, Side = EntrySide.Debit, Amount = amount },
                new
                {
                    LedgerId = Masters.CustomerId,
                    Side = EntrySide.Credit,
                    Amount = amount,
                    BillReferences = references,
                },
            },
        });
    }

    /// <summary>Asks for one of the product to move between warehouses.</summary>
    /// <param name="client">Who asks.</param>
    /// <param name="from">Where it leaves from.</param>
    /// <param name="to">Where it goes.</param>
    /// <returns>The response.</returns>
    internal Task<HttpResponseMessage> AskForAsync(HttpClient client, Guid from, Guid to) =>
        client.PostAsJsonAsync(Transfers, new
        {
            Date = Today,
            FromWarehouseId = from,
            ToWarehouseId = to,
            Lines = new[] { new { Masters.ProductId, Quantity = 1m } },
        });

    /// <summary>Takes one of the product out of a warehouse.</summary>
    /// <param name="client">Who does.</param>
    /// <param name="warehouse">The warehouse.</param>
    /// <returns>The response.</returns>
    internal Task<HttpResponseMessage> IssueAsync(HttpClient client, Guid warehouse) =>
        client.PostAsJsonAsync($"{Stock}/documents", new
        {
            Type = StockDocumentType.MaterialIssue,
            Date = Today,
            WarehouseId = warehouse,
            Lines = new[] { new { Masters.ProductId, Quantity = 1m } },
        });

    /// <summary>Reads a response's body, having checked its status.</summary>
    /// <typeparam name="T">What the body holds.</typeparam>
    /// <param name="response">The response.</param>
    /// <param name="expected">The status it should have.</param>
    /// <returns>The body.</returns>
    internal static async Task<T> ReadAsync<T>(HttpResponseMessage response, HttpStatusCode expected)
    {
        response.StatusCode.ShouldBe(expected, await response.Content.ReadAsStringAsync());

        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    /// <summary>Checks that somebody was told a branch is not theirs.</summary>
    /// <param name="response">The response.</param>
    /// <param name="because">What was tried.</param>
    /// <returns>A task that completes once checked.</returns>
    internal static async Task RefusedAsync(HttpResponseMessage response, string because)
    {
        string body = await response.Content.ReadAsStringAsync();

        response.StatusCode.ShouldBe(HttpStatusCode.Forbidden, $"{because}: {body}");
        JsonDocument.Parse(body).RootElement.GetProperty("title").GetString()
            .ShouldBe("Branch.NotYours", because);
    }

    private async Task<Guid> RoleAsync(string name) =>
        (await _admin.GetFromJsonAsync<List<RoleSummary>>("/api/v1/platform/roles"))!
            .Single(candidate => candidate.Name == name).RoleId;

    private async Task<Guid> RoleHoldingAsync(string[] permissions)
    {
        HttpResponseMessage role = await _admin.PostAsJsonAsync("/api/v1/platform/roles", new
        {
            Name = $"Only these {Guid.NewGuid():N}"[..24],
            Description = "Exactly the rights a test is about",
            PermissionCodes = permissions,
            MenuCodes = Array.Empty<string>(),
        });

        return (await ReadAsync<RoleSummary>(role, HttpStatusCode.Created)).RoleId;
    }

    private async Task<HttpClient> InRolesAsync(Guid[] roles, Guid[] branches)
    {
        string userName = $"w{Guid.NewGuid():N}"[..12];

        HttpResponseMessage made = await _admin.PostAsJsonAsync("/api/v1/platform/users", new SaveUserRequest(
            userName, $"{userName}@example.test", "Somebody", null, Password, roles, true, branches));
        made.StatusCode.ShouldBe(HttpStatusCode.Created, await made.Content.ReadAsStringAsync());

        return Working(await _factory.CreateAuthenticatedClientAsync(userName, Password), branches[0]);
    }

    private HttpClient Working(HttpClient client, Guid branch)
    {
        client.DefaultRequestHeaders.Add("X-Erp-Firm", FirmId.ToString());
        client.DefaultRequestHeaders.Add("X-Erp-Branch", branch.ToString());

        return client;
    }
}
