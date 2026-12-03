using System.Net;
using System.Net.Http.Json;
using ERP.Api.Controllers;
using ERP.Application.Abstractions;
using ERP.Application.Platform.Users;
using ERP.Application.Sales;
using ERP.Domain.Inventory;

namespace ERP.Api.Tests;

/// <summary>
/// A salesman sees the sales documents he entered and nobody else's; a manager - anyone
/// who may see everyone's - sees them all.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class SalesVisibilityEndpointTests
{
    private const string Invoices = "/api/v1/sales/invoices";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private static readonly string[] SalesmanPermissions =
    [
        "sales:invoice:view", "sales:invoice:create", "sales:invoice:edit",
    ];

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="SalesVisibilityEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public SalesVisibilityEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_salesman_lists_and_opens_only_the_invoices_he_entered()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);
        await ReceiveAsync(admin, masters);

        HttpClient first = await UserAsync(admin, SalesmanPermissions);
        HttpClient second = await UserAsync(admin, SalesmanPermissions);

        Guid hers = await SellAsync(first, masters);
        Guid his = await SellAsync(second, masters);
        Guid managers = await SellAsync(admin, masters);

        // Each sees his own counter's bill among the firm's, and no other.
        IReadOnlyList<Guid> firstSees = await ListAsync(first);
        firstSees.ShouldContain(hers);
        firstSees.ShouldNotContain(his);
        firstSees.ShouldNotContain(managers);

        IReadOnlyList<Guid> secondSees = await ListAsync(second);
        secondSees.ShouldContain(his);
        secondSees.ShouldNotContain(hers);

        // Another's bill, opened by its address, is not there for him.
        (await second.GetAsync($"{Invoices}/{hers}")).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await first.GetAsync($"{Invoices}/{hers}")).StatusCode.ShouldBe(HttpStatusCode.OK);

        // The manager sees all three, and opens any.
        IReadOnlyList<Guid> adminSees = await ListAsync(admin);
        adminSees.ShouldContain(hers);
        adminSees.ShouldContain(his);
        adminSees.ShouldContain(managers);
        (await admin.GetAsync($"{Invoices}/{his}")).StatusCode.ShouldBe(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Whoever_may_see_everyones_sales_sees_bills_others_entered()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);
        await ReceiveAsync(admin, masters);

        HttpClient salesman = await UserAsync(admin, SalesmanPermissions);
        HttpClient supervisor = await UserAsync(
            admin, [.. SalesmanPermissions, "sales:all-documents:view"]);

        Guid sold = await SellAsync(salesman, masters);

        (await ListAsync(supervisor)).ShouldContain(sold);
        (await supervisor.GetAsync($"{Invoices}/{sold}")).StatusCode.ShouldBe(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_salesman_sees_how_much_is_in_stock_but_not_what_it_cost()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);
        await ReceiveAsync(admin, masters);

        HttpClient salesman = await UserAsync(admin, [.. SalesmanPermissions, "inventory:product:view"]);

        HttpResponseMessage onHand = await salesman.GetAsync(
            $"/api/v1/inventory/stock/on-hand?warehouseId={masters.WarehouseId}");
        onHand.StatusCode.ShouldBe(HttpStatusCode.OK, await onHand.Content.ReadAsStringAsync());

        string body = await onHand.Content.ReadAsStringAsync();
        body.ShouldNotContain("cost", Case.Insensitive);
        body.ShouldNotContain("value", Case.Insensitive);

        StockOnHand stock = (await onHand.Content.ReadFromJsonAsync<StockOnHand>())!;
        stock.Rows.Single(row => row.ProductId == masters.ProductId).Quantity.ShouldBe(20m);

        // What it is worth stays with the stock reports.
        (await salesman.GetAsync("/api/v1/inventory/stock/valuation"))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);
    }

    private static async Task<IReadOnlyList<Guid>> ListAsync(HttpClient client)
    {
        PagedResult<SalesInvoiceSummary> page = (await client.GetFromJsonAsync<PagedResult<SalesInvoiceSummary>>(
            $"{Invoices}?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}&pageSize=200"))!;

        return [.. page.Items.Select(invoice => invoice.SalesInvoiceId)];
    }

    private static async Task<Guid> SellAsync(HttpClient client, TestMasters masters)
    {
        HttpResponseMessage sold = await client.PostAsJsonAsync(Invoices, new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Kind = 1,
            Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 15m, TaxPercentage = 0m } },
            Post = false,
        });
        sold.StatusCode.ShouldBe(HttpStatusCode.Created, await sold.Content.ReadAsStringAsync());

        return (await sold.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;
    }

    private static async Task ReceiveAsync(HttpClient client, TestMasters masters)
    {
        HttpResponseMessage response = await client.PostAsJsonAsync("/api/v1/inventory/stock/documents", new
        {
            Type = StockDocumentType.MaterialReceipt,
            Date = Today,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = 20m, Rate = 10m } },
        });

        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
    }

    /// <summary>A user holding exactly the permissions given, through a role of their own.</summary>
    private async Task<HttpClient> UserAsync(HttpClient admin, string[] permissions)
    {
        string tag = Guid.NewGuid().ToString("N")[..8];

        HttpResponseMessage role = await admin.PostAsJsonAsync("/api/v1/platform/roles", new
        {
            Name = $"Counter {tag}",
            Description = "Sales at one counter",
            PermissionCodes = permissions,
            MenuCodes = Array.Empty<string>(),
        });
        role.StatusCode.ShouldBe(HttpStatusCode.Created, await role.Content.ReadAsStringAsync());
        Guid roleId = (await role.Content.ReadFromJsonAsync<RoleSummary>())!.RoleId;

        string userName = $"counter{tag}";
        string password = $"C-{tag}!";

        HttpResponseMessage user = await admin.PostAsJsonAsync("/api/v1/platform/users", new
        {
            UserName = userName,
            Email = $"{userName}@example.com",
            DisplayName = "Counter Salesman",
            Password = password,
            RoleIds = new[] { roleId },
        });
        user.StatusCode.ShouldBe(HttpStatusCode.Created, await user.Content.ReadAsStringAsync());

        return await _factory.CreateAuthenticatedClientAsync(userName, password);
    }
}
