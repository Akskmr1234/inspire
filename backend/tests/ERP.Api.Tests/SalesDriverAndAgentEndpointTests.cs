using System.Net;
using System.Net.Http.Json;
using ERP.Application.Accounting.Ledgers;
using ERP.Application.Sales;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;

namespace ERP.Api.Tests;

/// <summary>
/// A sale names the employee who drove the goods out and the agent who brought it in,
/// where the firm records them. An agent is a ledger of its own kind, kept on its own
/// master and numbered on its own.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class SalesDriverAndAgentEndpointTests
{
    private const string Invoices = "/api/v1/sales/invoices";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="SalesDriverAndAgentEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public SalesDriverAndAgentEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task An_agent_is_a_ledger_of_its_own_kind_numbered_apart_from_the_accounts()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();

        LedgerDetail first = await LedgerAsync(admin, "2200", LedgerKind.Agent, "Agent");
        LedgerDetail second = await LedgerAsync(admin, "2200", LedgerKind.Agent, "Agent");

        first.Kind.ShouldBe(LedgerKind.Agent);
        first.Email.ShouldBe("agent@example.com");

        // Its own sequence: one after the other, whatever the accounts are numbered at.
        (int.Parse(second.Code, System.Globalization.CultureInfo.InvariantCulture)
            - int.Parse(first.Code, System.Globalization.CultureInfo.InvariantCulture)).ShouldBe(1);
    }

    [Fact]
    public async Task A_sale_keeps_its_driver_and_agent_through_a_correction()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);
        await ReceiveAsync(admin, masters);

        Guid driver = (await LedgerAsync(admin, "2100", LedgerKind.Employee, "Driver")).LedgerId;
        Guid agent = (await LedgerAsync(admin, "2200", LedgerKind.Agent, "Agent")).LedgerId;
        Guid otherAgent = (await LedgerAsync(admin, "2200", LedgerKind.Agent, "Agent")).LedgerId;

        HttpResponseMessage sold = await admin.PostAsJsonAsync(Invoices, Sale(masters, driver, agent));
        sold.StatusCode.ShouldBe(HttpStatusCode.Created, await sold.Content.ReadAsStringAsync());
        Guid sale = (await sold.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;

        SalesInvoiceDetail read = (await admin.GetFromJsonAsync<SalesInvoiceDetail>($"{Invoices}/{sale}"))!;
        read.DriverLedgerId.ShouldBe(driver);
        read.AgentLedgerId.ShouldBe(agent);

        // A correction that changes the agent and drops the driver.
        HttpResponseMessage edited = await admin.PutAsJsonAsync($"{Invoices}/{sale}", new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 15m, TaxPercentage = 0m } },
            AgentLedgerId = otherAgent,
        });
        edited.StatusCode.ShouldBe(HttpStatusCode.OK, await edited.Content.ReadAsStringAsync());

        read = (await admin.GetFromJsonAsync<SalesInvoiceDetail>($"{Invoices}/{sale}"))!;
        read.DriverLedgerId.ShouldBeNull();
        read.AgentLedgerId.ShouldBe(otherAgent);
    }

    [Fact]
    public async Task A_driver_must_be_an_employee_and_an_agent_an_agent()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);
        await ReceiveAsync(admin, masters);

        Guid employee = (await LedgerAsync(admin, "2100", LedgerKind.Employee, "Driver")).LedgerId;
        Guid agent = (await LedgerAsync(admin, "2200", LedgerKind.Agent, "Agent")).LedgerId;

        HttpResponseMessage agentDriving = await admin.PostAsJsonAsync(Invoices, Sale(masters, agent, null));
        agentDriving.StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await agentDriving.Content.ReadAsStringAsync()).ShouldContain("driver");

        HttpResponseMessage employeeAgent = await admin.PostAsJsonAsync(Invoices, Sale(masters, null, employee));
        employeeAgent.StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await employeeAgent.Content.ReadAsStringAsync()).ShouldContain("agent");
    }

    private static object Sale(TestMasters masters, Guid? driver, Guid? agent) => new
    {
        Date = Today,
        CustomerLedgerId = masters.CustomerId,
        masters.WarehouseId,
        Kind = 1,
        Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 15m, TaxPercentage = 0m } },
        DriverLedgerId = driver,
        AgentLedgerId = agent,
    };

    private static async Task<LedgerDetail> LedgerAsync(
        HttpClient client, string groupCode, LedgerKind kind, string name)
    {
        Guid group = (await client.GetFromJsonAsync<List<AccountGroupSummary>>(
            "/api/v1/accounting/account-groups"))!.Single(candidate => candidate.Code == groupCode).AccountGroupId;

        HttpResponseMessage response = await client.PostAsJsonAsync("/api/v1/accounting/ledgers", new
        {
            Name = $"{name} {Guid.NewGuid().ToString("N")[..6]}",
            AccountGroupId = group,
            Kind = kind,
            Email = $"{name.ToLowerInvariant()}@example.com",
        });
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());

        return (await response.Content.ReadFromJsonAsync<LedgerDetail>())!;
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
}
