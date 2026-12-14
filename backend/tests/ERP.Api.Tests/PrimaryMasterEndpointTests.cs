using System.Net;
using System.Net.Http.Json;
using ERP.Application.Inventory.Masters;
using ERP.Application.Inventory.Products;
using ERP.Application.Platform.Branches;
using ERP.Application.Platform.Firms;

namespace ERP.Api.Tests;

/// <summary>The Primary category, brand, warehouse and tax rate: always there, one each, and kept as they are.</summary>
[Collection(ApiCollection.Name)]
public sealed class PrimaryMasterEndpointTests
{
    private const string Inventory = "/api/v1/inventory";

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="PrimaryMasterEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public PrimaryMasterEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Every_firm_has_one_Primary_category_and_brand_which_cannot_be_changed_or_withdrawn()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();

        // Read twice: made the first time, and not made again.
        await client.GetFromJsonAsync<List<CategorySummary>>($"{Inventory}/categories");
        CategorySummary category = (await client.GetFromJsonAsync<List<CategorySummary>>(
            $"{Inventory}/categories?includeInactive=true"))!.Where(row => row.IsPrimary).ShouldHaveSingleItem();
        category.Name.ShouldBe("Primary", StringCompareShould.IgnoreCase);
        category.IsActive.ShouldBeTrue();

        await client.GetFromJsonAsync<List<BrandSummary>>($"{Inventory}/brands");
        BrandSummary brand = (await client.GetFromJsonAsync<List<BrandSummary>>(
            $"{Inventory}/brands?includeInactive=true"))!.Where(row => row.IsPrimary).ShouldHaveSingleItem();
        brand.Name.ShouldBe("Primary", StringCompareShould.IgnoreCase);

        // It is what every new record defaults to, so it stays exactly as it is.
        (await client.PostAsJsonAsync($"{Inventory}/Category/{category.Id}/active", new { IsActive = false }))
            .StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await client.PutAsJsonAsync($"{Inventory}/Category/{category.Id}", new { Name = "Renamed" }))
            .StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await client.PostAsJsonAsync($"{Inventory}/Brand/{brand.Id}/active", new { IsActive = false }))
            .StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await client.PutAsJsonAsync($"{Inventory}/Brand/{brand.Id}", new { Name = "Renamed" }))
            .StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);

        // A product can be filed under both.
        Guid unit = await CreateAsync(client, "units", new { Code = $"PU{Guid.NewGuid():N}"[..10], Name = $"Primary unit {Guid.NewGuid():N}"[..24] });
        HttpResponseMessage product = await client.PostAsJsonAsync($"{Inventory}/products", new
        {
            Description = $"Filed under Primary {Guid.NewGuid():N}"[..32],
            CategoryId = category.Id,
            BrandId = brand.Id,
            StockUnitId = unit,
            ItemType = 1,
        });
        product.StatusCode.ShouldBe(HttpStatusCode.Created, await product.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_new_firms_Primary_category_brand_and_warehouse_are_10001_and_its_own_numbering_passes_over_it()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        HttpResponseMessage added = await admin.PostAsJsonAsync(
            "/api/v1/platform/firms",
            new SaveFirmRequest($"P{Guid.NewGuid():N}"[..8].ToUpperInvariant(), "Primary Codes", null, "QAR", null));
        added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());
        FirmSummary firm = (await added.Content.ReadFromJsonAsync<FirmSummary>())!;

        // A new sign-in carries the new firm; the switch header then reaches it.
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        client.DefaultRequestHeaders.Add("X-Erp-Firm", firm.FirmId.ToString());
        client.DefaultRequestHeaders.Add("X-Erp-Branch", firm.Branches[0].BranchId.ToString());

        (await client.GetFromJsonAsync<List<CategorySummary>>($"{Inventory}/categories"))!
            .Where(row => row.IsPrimary).ShouldHaveSingleItem().Code.ShouldBe("10001");
        (await client.GetFromJsonAsync<List<BrandSummary>>($"{Inventory}/brands"))!
            .Where(row => row.IsPrimary).ShouldHaveSingleItem().Code.ShouldBe("10001");

        WarehouseSummary warehouse = (await client.GetFromJsonAsync<List<WarehouseSummary>>($"{Inventory}/warehouses"))!
            .Where(row => !row.IsTransit).ShouldHaveSingleItem();
        warehouse.Code.ShouldBe("10001");
        warehouse.Name.ShouldBe("Primary");
        warehouse.IsDefault.ShouldBeTrue();

        // Records added without a code are numbered from 10000, and the next one after it
        // is 10002: 10001 is the Primary record's.
        Guid first = await CreateAsync(client, "categories", new { Name = "Numbered first" });
        Guid second = await CreateAsync(client, "categories", new { Name = "Numbered second" });
        List<CategorySummary> categories = (await client.GetFromJsonAsync<List<CategorySummary>>($"{Inventory}/categories"))!;
        categories.Single(row => row.Id == first).Code.ShouldBe("10000");
        categories.Single(row => row.Id == second).Code.ShouldBe("10002");

        Guid brand = await CreateAsync(client, "brands", new { Name = "Numbered brand" });
        Guid otherBrand = await CreateAsync(client, "brands", new { Name = "Numbered brand two" });
        List<BrandSummary> brands = (await client.GetFromJsonAsync<List<BrandSummary>>($"{Inventory}/brands"))!;
        brands.Single(row => row.Id == brand).Code.ShouldBe("10000");
        brands.Single(row => row.Id == otherBrand).Code.ShouldBe("10002");

        // And a typed 10001 is refused, as any code another record holds is.
        (await client.PostAsJsonAsync($"{Inventory}/categories", new { Code = "10001", Name = "Typed over Primary" }))
            .StatusCode.ShouldBe(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task Every_firm_has_a_Primary_warehouse_and_tax_rate_kept_as_they_are()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();

        // A firm with godowns of its own still has its Primary one, once.
        await client.GetFromJsonAsync<List<WarehouseSummary>>($"{Inventory}/warehouses");
        WarehouseSummary warehouse = (await client.GetFromJsonAsync<List<WarehouseSummary>>(
            $"{Inventory}/warehouses?includeInactive=true"))!.Where(row => row.IsPrimary).ShouldHaveSingleItem();
        warehouse.Name.ShouldBe("Primary", StringCompareShould.IgnoreCase);
        warehouse.IsActive.ShouldBeTrue();

        (await client.PostAsJsonAsync($"{Inventory}/Warehouse/{warehouse.Id}/active", new { IsActive = false }))
            .StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await client.PutAsJsonAsync($"{Inventory}/Warehouse/{warehouse.Id}", new { Name = "Renamed" }))
            .StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);

        // The Primary tax rate is no tax, beside the firm's own exempt rate at the same
        // nought per cent.
        await client.GetFromJsonAsync<List<TaxSlabSummary>>($"{Inventory}/tax-rates");
        List<TaxSlabSummary> rates = (await client.GetFromJsonAsync<List<TaxSlabSummary>>(
            $"{Inventory}/tax-rates?includeInactive=true"))!;
        TaxSlabSummary rate = rates.Where(row => row.IsPrimary).ShouldHaveSingleItem();
        rate.Name.ShouldBe("Primary", StringCompareShould.IgnoreCase);
        rate.Percentage.ShouldBe(0m);
        rate.IsActive.ShouldBeTrue();
        rates.ShouldContain(row => row.Code == "EXEMPT" && row.Percentage == 0m && !row.IsPrimary);

        (await client.PostAsJsonAsync($"{Inventory}/tax-rates/{rate.Id}/active", new { IsActive = false }))
            .StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await client.PutAsJsonAsync($"{Inventory}/tax-rates/{rate.Id}", new { Name = "Renamed", Percentage = 0m }))
            .StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);

        // A product can carry it.
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        ProductDetail product = (await client.GetFromJsonAsync<ProductDetail>(
            $"{Inventory}/products/{masters.ProductId}"))!;
        (await client.PutAsJsonAsync(
            $"{Inventory}/products/{masters.ProductId}/classification",
            new { product.CategoryId, BrandId = (Guid?)null, TaxSlabId = rate.Id }))
            .StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await client.GetFromJsonAsync<ProductDetail>($"{Inventory}/products/{masters.ProductId}"))!
            .TaxSlabId.ShouldBe(rate.Id);
    }

    [Fact]
    public async Task A_new_firms_first_branch_is_its_Primary_branch_10000()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        HttpResponseMessage added = await admin.PostAsJsonAsync(
            "/api/v1/platform/firms",
            new SaveFirmRequest($"B{Guid.NewGuid():N}"[..8].ToUpperInvariant(), "Primary Branch Firm", null, "QAR", null));
        added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());
        FirmSummary firm = (await added.Content.ReadFromJsonAsync<FirmSummary>())!;

        BranchSummary branch = firm.Branches.ShouldHaveSingleItem();
        branch.Code.ShouldBe("10000");
        branch.Name.ShouldBe("Primary Branch");
        branch.IsHeadOffice.ShouldBeTrue();

        // Its own tax rates start with the Primary one at 10001.
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        client.DefaultRequestHeaders.Add("X-Erp-Firm", firm.FirmId.ToString());
        client.DefaultRequestHeaders.Add("X-Erp-Branch", branch.BranchId.ToString());
        (await client.GetFromJsonAsync<List<TaxSlabSummary>>($"{Inventory}/tax-rates"))!
            .Where(row => row.IsPrimary).ShouldHaveSingleItem().Code.ShouldBe("10001");
    }

    private static async Task<Guid> CreateAsync(HttpClient client, string resource, object body)
    {
        HttpResponseMessage response = await client.PostAsJsonAsync($"{Inventory}/{resource}", body);
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        return await response.Content.ReadFromJsonAsync<Guid>();
    }
}
