using System.Net;
using System.Net.Http.Json;
using ERP.Application.Purchase;
using ERP.Application.Sales;
using ERP.Domain.Accounting;

namespace ERP.Api.Tests;

/// <summary>
/// What a customer or supplier owed, or was owed, when the books were taken on, and the
/// side it is on.
/// </summary>
/// <remarks>
/// Usually a customer owes and a supplier is owed. One who had paid in advance is on the
/// other side, and correcting anything else about them must not move them across.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class PartyOpeningBalanceEndpointTests
{
    private const string Customers = "/api/v1/sales/customers";
    private const string Suppliers = "/api/v1/purchase/suppliers";

    private readonly ApiFactory _factory;

    public PartyOpeningBalanceEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_customers_advance_stays_an_advance_when_they_are_edited()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        string name = $"Prepaid {Tag()}";

        CustomerResponse created = await SendAsync<CustomerResponse>(
            client, HttpMethod.Post, Customers, new { Name = name, OpeningBalance = 250m, OpeningSide = EntrySide.Credit });
        created.OpeningSide.ShouldBe(EntrySide.Credit);
        string one = $"{Customers}/{created.CustomerId}";

        // A new telephone number, from a screen that sends back the amount it was shown.
        CustomerResponse edited = await SendAsync<CustomerResponse>(
            client, HttpMethod.Put, one, new { Name = name, Contact = new { Phone = "44001122" }, OpeningBalance = 250m });
        edited.OpeningBalance.ShouldBe(250m);
        edited.OpeningSide.ShouldBe(EntrySide.Credit);

        CustomerResponse corrected = await SendAsync<CustomerResponse>(
            client, HttpMethod.Put, one, new { Name = name, OpeningBalance = 300m, OpeningSide = EntrySide.Debit });
        corrected.OpeningBalance.ShouldBe(300m);
        corrected.OpeningSide.ShouldBe(EntrySide.Debit);
    }

    [Fact]
    public async Task A_suppliers_opening_balance_can_be_corrected()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        string name = $"Supplier {Tag()}";

        SupplierResponse created = await SendAsync<SupplierResponse>(
            client, HttpMethod.Post, Suppliers, new { Name = name, OpeningBalance = 90m });
        created.OpeningSide.ShouldBe(EntrySide.Credit);
        string one = $"{Suppliers}/{created.SupplierId}";

        // Not mentioned, it is left alone.
        SupplierResponse renamed = await SendAsync<SupplierResponse>(
            client, HttpMethod.Put, one, new { Name = $"{name} LLC" });
        renamed.OpeningBalance.ShouldBe(90m);

        SupplierResponse corrected = await SendAsync<SupplierResponse>(
            client, HttpMethod.Put, one, new { Name = name, OpeningBalance = 900m });
        corrected.OpeningBalance.ShouldBe(900m);
        corrected.OpeningSide.ShouldBe(EntrySide.Credit);
    }

    [Fact]
    public async Task A_party_who_opened_with_nothing_is_given_the_usual_side()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        string name = $"Nothing {Tag()}";

        SupplierResponse created = await SendAsync<SupplierResponse>(
            client, HttpMethod.Post, Suppliers, new { Name = name, OpeningSide = EntrySide.Debit });
        created.OpeningSide.ShouldBe(EntrySide.Credit);

        SupplierResponse opened = await SendAsync<SupplierResponse>(
            client, HttpMethod.Put, $"{Suppliers}/{created.SupplierId}", new { Name = name, OpeningBalance = 40m });
        opened.OpeningSide.ShouldBe(EntrySide.Credit);
    }

    private static async Task<TBody> SendAsync<TBody>(
        HttpClient client, HttpMethod method, string path, object body)
    {
        using HttpRequestMessage request = new(method, path) { Content = JsonContent.Create(body) };
        HttpResponseMessage response = await client.SendAsync(request);
        response.StatusCode.ShouldBeOneOf(HttpStatusCode.OK, HttpStatusCode.Created);

        return (await response.Content.ReadFromJsonAsync<TBody>())!;
    }

    private static string Tag() => Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
}
