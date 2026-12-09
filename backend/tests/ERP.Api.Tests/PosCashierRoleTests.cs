using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ERP.Application.Platform.Firms;
using ERP.Application.Platform.Users;

namespace ERP.Api.Tests;

/// <summary>The POS Cashier: the point of sale, and nothing else.</summary>
[Collection(ApiCollection.Name)]
public sealed class PosCashierRoleTests
{
    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="PosCashierRoleTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public PosCashierRoleTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_cashiers_menu_is_the_point_of_sale_and_the_rest_is_closed_to_them()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();

        RoleSummary cashierRole = (await admin.GetFromJsonAsync<List<RoleSummary>>("/api/v1/platform/roles"))!
            .Single(role => role.Name == "POS Cashier");
        cashierRole.IsSystemRole.ShouldBeTrue();
        cashierRole.RestrictsMenu.ShouldBeTrue();
        cashierRole.MenuCodes.ShouldBe(["transactions.pos"]);
        cashierRole.PermissionCodes.ShouldContain("sales:pos:create");
        cashierRole.PermissionCodes.ShouldNotContain("sales:pos:approve");
        cashierRole.PermissionCodes.ShouldNotContain("sales:all-documents:view");

        FirmSummary firm = (await admin.GetFromJsonAsync<List<FirmSummary>>("/api/v1/platform/firms/mine"))!
            .Single(row => row.Code == "MAIN");
        Guid branch = firm.Branches[0].BranchId;

        string userName = $"cashier{Guid.NewGuid():N}"[..16];
        const string password = "Cashier-Pw1!";
        HttpResponseMessage created = await admin.PostAsJsonAsync(
            "/api/v1/platform/users",
            new SaveUserRequest(
                userName, $"{userName}@example.test", "Counter cashier", null, password, [cashierRole.RoleId], BranchIds: [branch]));
        created.StatusCode.ShouldBe(HttpStatusCode.Created, await created.Content.ReadAsStringAsync());

        HttpClient cashier = await _factory.CreateAuthenticatedClientAsync(userName, password);
        cashier.DefaultRequestHeaders.Add("X-Erp-Firm", firm.FirmId.ToString());
        cashier.DefaultRequestHeaders.Add("X-Erp-Branch", branch.ToString());

        // The menu: the counter alone.
        using JsonDocument menu = JsonDocument.Parse(await cashier.GetStringAsync("/api/v1/menu"));
        List<string> routes = [];
        Collect(menu.RootElement.GetProperty("items"), routes);
        routes.ShouldBe(["/sales/pos"]);

        // The counter opens, and what a bill needs can be read.
        (await cashier.GetAsync("/api/v1/sales/pos/status")).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await cashier.GetAsync("/api/v1/inventory/products")).StatusCode.ShouldBe(HttpStatusCode.OK);

        // Everything else is closed: the books, purchases, closing the day.
        (await cashier.GetAsync("/api/v1/purchase/invoices")).StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        (await cashier.GetAsync("/api/v1/accounting/reports/trial-balance")).StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        (await cashier.PostAsJsonAsync("/api/v1/sales/pos/day/close", new { }))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);
    }

    private static void Collect(JsonElement entries, List<string> routes)
    {
        foreach (JsonElement entry in entries.EnumerateArray())
        {
            if (entry.TryGetProperty("route", out JsonElement route) && route.ValueKind == JsonValueKind.String)
            {
                routes.Add(route.GetString()!);
            }

            if (entry.TryGetProperty("children", out JsonElement children))
            {
                Collect(children, routes);
            }
        }
    }
}
