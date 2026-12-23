using System.Net;
using System.Net.Http.Json;
using ERP.Application.Platform.Dashboards;
using ERP.Application.Platform.Users;
using ERP.Domain.Inventory;

namespace ERP.Api.Tests;

/// <summary>
/// Tests for the charts under the dashboard, end to end through the real host.
/// </summary>
/// <remarks>
/// Every chart can come back empty without anything having gone wrong - a firm with no
/// trading yet has nothing to draw - so these check the shape a chart is drawn on: every
/// day and every month present, the age-wise columns in order, and a chart the caller
/// may not read left out rather than drawn as a flat line.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class DashboardChartEndpointTests
{
    private const string Charts = "/api/v1/dashboards/charts";

    private readonly ApiFactory _factory;

    public DashboardChartEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Every_chart_reaches_the_administrator()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();

        DashboardChartsResponse charts =
            (await client.GetFromJsonAsync<DashboardChartsResponse>(Charts))!;

        charts.Currency.ShouldNotBeNullOrWhiteSpace();
        charts.DailySales.ShouldNotBeNull();
        charts.PaymentModes.ShouldNotBeNull();
        charts.TopProducts.ShouldNotBeNull();
        charts.TopCategories.ShouldNotBeNull();
        charts.Receivables.ShouldNotBeNull();
        charts.Months.ShouldNotBeNull().ShouldAllBe(month =>
            month.Sales != null && month.Purchases != null && month.Profit != null);
    }

    [Fact]
    public async Task Every_day_and_every_month_is_drawn_the_quiet_ones_included()
    {
        // A chart that skipped the days and months without trading would close the gap
        // and show a quiet spell as steady business.
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();

        DashboardChartsResponse charts = (await client.GetFromJsonAsync<DashboardChartsResponse>(
            $"{Charts}?asAt=2026-06-30"))!;

        charts.AsAt.ShouldBe(new DateOnly(2026, 6, 30));

        charts.DailySales.ShouldNotBeNull().Select(day => day.Date).ShouldBe(
            Enumerable.Range(0, 30).Select(offset => new DateOnly(2026, 6, 1).AddDays(offset)));

        charts.Months.ShouldNotBeNull().Select(month => month.Month).ShouldBe(
            [
                "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12",
                "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
            ]);
    }

    [Fact]
    public async Task What_customers_owe_is_aged_into_the_age_wise_reports_columns()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();

        DashboardChartsResponse charts =
            (await client.GetFromJsonAsync<DashboardChartsResponse>(Charts))!;

        charts.Receivables.ShouldNotBeNull()
            .Select(age => (age.FromDays, age.ToDays))
            .ShouldBe([(0, 0), (1, 30), (31, 60), (61, 90), (91, (int?)null)]);
    }

    [Fact]
    public async Task A_chart_the_caller_may_not_read_is_left_out_rather_than_drawn_flat()
    {
        // A counter clerk who may open the sales bills sees what they add up to, but not
        // the books: no profit, no purchases, nothing about what customers owe.
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        string suffix = Guid.NewGuid().ToString("N")[..8];

        HttpResponseMessage role = await admin.PostAsJsonAsync(
            "/api/v1/platform/roles",
            new SaveRoleRequest($"Counter {suffix}", null, ["sales:invoice:view"], null));
        role.StatusCode.ShouldBe(HttpStatusCode.Created, await role.Content.ReadAsStringAsync());
        RoleSummary created = (await role.Content.ReadFromJsonAsync<RoleSummary>())!;

        const string password = "Counter-Pw1!";
        string userName = $"counter{suffix}";

        HttpResponseMessage user = await admin.PostAsJsonAsync(
            "/api/v1/platform/users",
            new SaveUserRequest(
                userName, $"{userName}@example.test", "Counter clerk", null, password, [created.RoleId]));
        user.StatusCode.ShouldBe(HttpStatusCode.Created, await user.Content.ReadAsStringAsync());

        HttpClient clerk = await _factory.CreateAuthenticatedClientAsync(userName, password);

        DashboardChartsResponse charts =
            (await clerk.GetFromJsonAsync<DashboardChartsResponse>(Charts))!;

        charts.DailySales.ShouldNotBeNull().Count.ShouldBe(30);
        charts.PaymentModes.ShouldNotBeNull();
        charts.TopProducts.ShouldNotBeNull();
        charts.TopCategories.ShouldNotBeNull();
        charts.Months.ShouldBeNull();
        charts.Receivables.ShouldBeNull();
    }

    [Fact]
    public async Task A_chosen_period_is_what_the_periods_charts_cover()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();

        // Three days, drawn with the rest of their week so one day is never a lone dot.
        DashboardChartsResponse days = (await client.GetFromJsonAsync<DashboardChartsResponse>(
            $"{Charts}?from=2026-06-10&to=2026-06-12"))!;

        days.AsAt.ShouldBe(new DateOnly(2026, 6, 12));
        days.From.ShouldBe(new DateOnly(2026, 6, 10));
        days.DailySales.ShouldNotBeNull().Select(day => day.Date).ShouldBe(
            Enumerable.Range(0, 7).Select(offset => new DateOnly(2026, 6, 6).AddDays(offset)));

        // Two months, day by day; the trend stays twelve months to the period's end.
        DashboardChartsResponse months = (await client.GetFromJsonAsync<DashboardChartsResponse>(
            $"{Charts}?from=2026-05-01&to=2026-06-30"))!;

        months.DailySales.ShouldNotBeNull().Count.ShouldBe(61);
        months.DailySales[0].Date.ShouldBe(new DateOnly(2026, 5, 1));
        months.Months.ShouldNotBeNull().Count.ShouldBe(12);
        months.Months[^1].Month.ShouldBe("2026-06");
    }

    [Theory]
    [InlineData("from=2026-06-12&to=2026-06-10")]
    [InlineData("from=2025-01-01&to=2026-06-30")]
    public async Task A_period_that_runs_backwards_or_past_a_year_is_refused(string period)
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();

        HttpResponseMessage response = await client.GetAsync($"{Charts}?{period}");

        response.StatusCode.ShouldBe(HttpStatusCode.BadRequest, await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Each_employees_sales_and_profit_are_the_registers_by_salesman()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);
        DateOnly today = DateOnly.FromDateTime(DateTime.UtcNow);

        HttpResponseMessage received = await admin.PostAsJsonAsync("/api/v1/inventory/stock/documents", new
        {
            Type = StockDocumentType.MaterialReceipt,
            Date = today,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = 20m, Rate = 10m } },
        });
        received.StatusCode.ShouldBe(HttpStatusCode.Created, await received.Content.ReadAsStringAsync());

        (HttpClient seller, string name) = await UserAsync(
            admin,
            ["sales:invoice:view", "sales:invoice:create", "sales:invoice:edit", "sales:return:view", "sales:return:create"]);

        // Two at 15, no tax, out of stock that cost 10 each: 30 sold, 10 made.
        HttpResponseMessage sold = await seller.PostAsJsonAsync("/api/v1/sales/invoices", new
        {
            Date = today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Kind = 1,
            Lines = new[] { new { masters.ProductId, Quantity = 2m, Rate = 15m, TaxPercentage = 0m } },
            Post = true,
        });
        sold.StatusCode.ShouldBe(HttpStatusCode.Created, await sold.Content.ReadAsStringAsync());

        DashboardChartsResponse charts = (await admin.GetFromJsonAsync<DashboardChartsResponse>(
            $"{Charts}?from={today:yyyy-MM-dd}&to={today:yyyy-MM-dd}"))!;

        EmployeeSales employee = charts.Employees.ShouldNotBeNull().Single(one => one.Name == name);
        employee.Sales.ShouldBe(30m);
        employee.Profit.ShouldBe(10m);
        employee.Bills.ShouldBe(1);

        // Largest first, so the ring and the ranking read from the top seller down.
        charts.Employees.Select(one => one.Sales).ShouldBeInOrder(SortDirection.Descending);

        // The seller himself sees only his own bills, so not his colleagues' takings.
        DashboardChartsResponse his = (await seller.GetFromJsonAsync<DashboardChartsResponse>(
            $"{Charts}?from={today:yyyy-MM-dd}&to={today:yyyy-MM-dd}"))!;

        his.Employees.ShouldBeNull();
        his.DailySales.ShouldNotBeNull().Sum(day => day.Sales).ShouldBe(30m);
        his.DailySales.Sum(day => day.Bills).ShouldBe(1);
        his.PaymentModes.ShouldNotBeNull().Single().Amount.ShouldBe(30m);
        his.TopProducts.ShouldNotBeNull().Single().Amount.ShouldBe(30m);
        his.TopCategories.ShouldNotBeNull().Single().Amount.ShouldBe(30m);

        // One comes back: it comes off what he sold, and is not one bill more.
        HttpResponseMessage returned = await seller.PostAsJsonAsync("/api/v1/sales/invoices", new
        {
            Date = today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Kind = 2,
            Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 15m, TaxPercentage = 0m } },
            Post = true,
        });
        returned.StatusCode.ShouldBe(HttpStatusCode.Created, await returned.Content.ReadAsStringAsync());

        DashboardChartsResponse after = (await seller.GetFromJsonAsync<DashboardChartsResponse>(
            $"{Charts}?from={today:yyyy-MM-dd}&to={today:yyyy-MM-dd}"))!;
        after.DailySales.ShouldNotBeNull().Sum(day => day.Sales).ShouldBe(15m);
        after.DailySales.Sum(day => day.Bills).ShouldBe(1);
        after.PaymentModes.ShouldNotBeNull().Sum(mode => mode.Bills).ShouldBe(1);

        DashboardChartsResponse everybody = (await admin.GetFromJsonAsync<DashboardChartsResponse>(
            $"{Charts}?from={today:yyyy-MM-dd}&to={today:yyyy-MM-dd}"))!;
        everybody.Employees.ShouldNotBeNull().Single(one => one.Name == name).Bills.ShouldBe(1);
    }

    [Fact]
    public async Task Profit_by_employee_is_only_for_whoever_may_read_the_accounts()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();

        (HttpClient manager, _) = await UserAsync(
            admin, ["sales:invoice:view", "sales:all-documents:view"]);

        DashboardChartsResponse charts =
            (await manager.GetFromJsonAsync<DashboardChartsResponse>(Charts))!;

        charts.Employees.ShouldNotBeNull().ShouldAllBe(one => one.Profit == null);
        charts.Months.ShouldBeNull();
    }

    [Fact]
    public async Task The_charts_refuse_an_anonymous_caller()
    {
        HttpClient client = _factory.CreateAnonymousClient();

        (await client.GetAsync(Charts)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
    }

    /// <summary>A user holding exactly the permissions given, through a role of their own.</summary>
    private async Task<(HttpClient Client, string DisplayName)> UserAsync(HttpClient admin, string[] permissions)
    {
        string tag = Guid.NewGuid().ToString("N")[..8];

        HttpResponseMessage role = await admin.PostAsJsonAsync(
            "/api/v1/platform/roles",
            new SaveRoleRequest($"Seller {tag}", null, permissions, null));
        role.StatusCode.ShouldBe(HttpStatusCode.Created, await role.Content.ReadAsStringAsync());
        RoleSummary created = (await role.Content.ReadFromJsonAsync<RoleSummary>())!;

        string userName = $"seller{tag}";
        string password = $"S-{tag}!";
        string displayName = $"Seller {tag}";

        HttpResponseMessage user = await admin.PostAsJsonAsync(
            "/api/v1/platform/users",
            new SaveUserRequest(
                userName, $"{userName}@example.test", displayName, null, password, [created.RoleId]));
        user.StatusCode.ShouldBe(HttpStatusCode.Created, await user.Content.ReadAsStringAsync());

        return (await _factory.CreateAuthenticatedClientAsync(userName, password), displayName);
    }
}
