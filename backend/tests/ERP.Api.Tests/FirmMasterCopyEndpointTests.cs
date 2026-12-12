using System.Net;
using System.Net.Http.Json;
using ERP.Application.Inventory.Masters;
using ERP.Application.Inventory.Products;
using ERP.Application.Parties;
using ERP.Application.Platform.Firms;
using ERP.Application.Sales;

namespace ERP.Api.Tests;

/// <summary>
/// A firm copying the masters chosen from another firm of the company: new records of its
/// own, pointing at one another, and nothing it already had made twice.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class FirmMasterCopyEndpointTests
{
    private const string Firms = "/api/v1/platform/firms";
    private const string Inventory = "/api/v1/inventory";
    private const string Customers = "/api/v1/sales/customers";

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="FirmMasterCopyEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public FirmMasterCopyEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_new_firm_gets_the_masters_chosen_pointing_at_its_own_records()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        Source source = await SourceAsync(admin);

        // A schema of its own, as a new firm has by default: copied across two stores.
        Guid target = await AddFirmAsync(admin, "CT");

        CopyMastersResult result = await CopyAsync(admin, target, source.FirmId, CopiedMasters.Products, CopiedMasters.Customers);

        // What products and customers need came with them; warehouses, not asked for, did not.
        result.Masters.ShouldBe(
        [
            CopiedMasters.Units, CopiedMasters.Categories, CopiedMasters.Brands, CopiedMasters.TaxRates,
            CopiedMasters.AccountGroups, CopiedMasters.Customers, CopiedMasters.Products,
        ]);
        Records(result, "products").Copied.ShouldBe(1);
        Records(result, "barcodes").Copied.ShouldBe(1);
        Records(result, CopiedMasters.Customers).Copied.ShouldBe(1);

        // The firm's own seeded chart is used, not copied a second time.
        Records(result, CopiedMasters.AccountGroups).AlreadyThere.ShouldBeGreaterThan(0);

        HttpClient inTarget = await InFirmAsync(target);

        List<UnitSummary> units = (await inTarget.GetFromJsonAsync<List<UnitSummary>>($"{Inventory}/units"))!;
        UnitSummary each = units.Single(unit => unit.Code == $"EA{source.Tag}");
        UnitSummary box = units.Single(unit => unit.Code == $"BX{source.Tag}");
        each.Id.ShouldNotBe(source.EachId);
        box.BaseUnitId.ShouldBe(each.Id);

        List<CategorySummary> categories =
            (await inTarget.GetFromJsonAsync<List<CategorySummary>>($"{Inventory}/categories"))!;
        CategorySummary parent = categories.Single(category => category.Code == $"CP{source.Tag}");
        CategorySummary child = categories.Single(category => category.Code == $"CC{source.Tag}");
        child.ParentId.ShouldBe(parent.Id);

        List<BrandSummary> brands = (await inTarget.GetFromJsonAsync<List<BrandSummary>>($"{Inventory}/brands"))!;
        BrandSummary brand = brands.Single(candidate => candidate.Code == $"BR{source.Tag}");

        ProductSummary summary = (await inTarget.GetFromJsonAsync<List<ProductSummary>>(
            $"{Inventory}/products?search=P{source.Tag}"))!.Single(product => product.Code == $"P{source.Tag}");
        summary.Id.ShouldNotBe(source.ProductId);

        ProductDetail product = (await inTarget.GetFromJsonAsync<ProductDetail>($"{Inventory}/products/{summary.Id}"))!;
        product.CategoryId.ShouldBe(child.Id);
        product.StockUnitId.ShouldBe(each.Id);
        product.BrandId.ShouldBe(brand.Id);
        product.Barcodes.ShouldHaveSingleItem().Barcode.ShouldBe(source.Barcode);

        (await inTarget.GetFromJsonAsync<List<WarehouseSummary>>($"{Inventory}/warehouses"))!
            .ShouldNotContain(warehouse => warehouse.Code == $"W{source.Tag}");

        // A customer, without the other firm's opening balance.
        CustomerResponse customer = (await inTarget.GetFromJsonAsync<List<CustomerResponse>>(Customers))!
            .Single(candidate => candidate.Code == $"C{source.Tag}");
        customer.OpeningBalance.ShouldBe(0m);

        // The firm copied from is as it was.
        HttpClient inSource = await InFirmAsync(source.FirmId);
        (await inSource.GetFromJsonAsync<List<CustomerResponse>>(Customers))!
            .Single(candidate => candidate.Code == $"C{source.Tag}").OpeningBalance.ShouldBe(250m);
        (await inSource.GetFromJsonAsync<ProductDetail>($"{Inventory}/products/{source.ProductId}"))!
            .Barcodes.ShouldHaveSingleItem().Barcode.ShouldBe(source.Barcode);
    }

    [Fact]
    public async Task Copying_again_adds_nothing_the_firm_already_has()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        Source source = await SourceAsync(admin);
        Guid target = await AddFirmAsync(admin, "CA");

        await CopyAsync(admin, target, source.FirmId, CopiedMasters.Products, CopiedMasters.Warehouses);
        CopyMastersResult again = await CopyAsync(admin, target, source.FirmId, CopiedMasters.Products, CopiedMasters.Warehouses);

        again.Records.Sum(records => records.Copied).ShouldBe(0);
        Records(again, "products").AlreadyThere.ShouldBe(1);
        Records(again, CopiedMasters.Warehouses).AlreadyThere.ShouldBe(1);

        // The product the firm already has keeps its own barcodes.
        Records(again, "barcodes").AlreadyThere.ShouldBe(1);

        HttpClient inTarget = await InFirmAsync(target);
        (await inTarget.GetFromJsonAsync<List<ProductSummary>>($"{Inventory}/products?search=P{source.Tag}"))!
            .Count(product => product.Code == $"P{source.Tag}").ShouldBe(1);

        // Its warehouse is in its own head office.
        WarehouseSummary warehouse = (await inTarget.GetFromJsonAsync<List<WarehouseSummary>>($"{Inventory}/warehouses"))!
            .Single(candidate => candidate.Code == $"W{source.Tag}");
        FirmSummary firm = (await admin.GetFromJsonAsync<List<FirmSummary>>(Firms))!.Single(candidate => candidate.FirmId == target);
        warehouse.BranchId.ShouldBe(firm.Branches.Single(branch => branch.IsHeadOffice).BranchId);
    }

    [Fact]
    public async Task A_master_not_copied_is_looked_up_in_the_firm_by_its_name()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        Guid sourceId = await AddFirmAsync(admin, "CL", FirmStorage.Shared);
        Guid target = await AddFirmAsync(admin, "CL");
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();

        // The firm copied from has a customer in an area and on a route.
        HttpClient inSource = await InFirmAsync(sourceId);
        Guid area = await TerritoryAsync(inSource, 1, $"Wakra {tag}");
        Guid route = await TerritoryAsync(inSource, 2, $"Van {tag}");
        HttpResponseMessage made = await inSource.PostAsJsonAsync(Customers, new
        {
            Code = $"C{tag}",
            Name = $"Placed customer {tag}",
            Profile = new { AreaId = area, RouteId = route },
        });
        made.StatusCode.ShouldBe(HttpStatusCode.Created, await made.Content.ReadAsStringAsync());

        // The new firm has an area of that name already, and no such route.
        HttpClient inTarget = await InFirmAsync(target);
        Guid ownArea = await TerritoryAsync(inTarget, 1, $"Wakra {tag}");

        CopyMastersResult result = await CopyAsync(admin, target, sourceId, CopiedMasters.Customers);
        result.Masters.ShouldNotContain(CopiedMasters.Places);

        CustomerResponse customer = (await inTarget.GetFromJsonAsync<List<CustomerResponse>>(Customers))!
            .Single(candidate => candidate.Code == $"C{tag}");
        customer.Profile.AreaId.ShouldBe(ownArea);
        customer.Profile.RouteId.ShouldBeNull();
    }

    [Fact]
    public async Task A_routes_driver_is_the_new_firms_own_employee()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        Guid sourceId = await AddFirmAsync(admin, "CD", FirmStorage.Shared);
        Guid target = await AddFirmAsync(admin, "CD");
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();

        HttpClient inSource = await InFirmAsync(sourceId);
        (Guid driver, string driverName) = await PlacesEndpointTests.EmployeeAsync(inSource, tag);
        HttpResponseMessage made = await inSource.PostAsJsonAsync("/api/v1/parties/territories", new
        {
            Kind = 2,
            Name = $"Van {tag}",
            DriverLedgerId = driver,
        });
        made.StatusCode.ShouldBe(HttpStatusCode.Created, await made.Content.ReadAsStringAsync());

        await CopyAsync(admin, target, sourceId, CopiedMasters.Places, CopiedMasters.Employees);

        HttpClient inTarget = await InFirmAsync(target);
        TerritorySummary route = (await inTarget.GetFromJsonAsync<List<TerritorySummary>>("/api/v1/parties/territories?kind=2"))!
            .Single(territory => territory.Name == $"Van {tag}");
        route.DriverName.ShouldBe(driverName);
        route.DriverLedgerId.ShouldNotBeNull();
        route.DriverLedgerId.ShouldNotBe(driver);
    }

    [Fact]
    public async Task A_barcode_another_product_of_the_company_has_is_left_off()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        Source source = await SourceAsync(admin);

        // Sharing the configuration database with the firm copied from, where its barcode is.
        Guid target = await AddFirmAsync(admin, "CB", FirmStorage.Shared);

        CopyMastersResult result = await CopyAsync(admin, target, source.FirmId, CopiedMasters.Products);

        Records(result, "products").Copied.ShouldBe(1);
        Records(result, "barcodes").ShouldBe(new CopiedRecords("barcodes", 0, 0, 1));

        HttpClient inTarget = await InFirmAsync(target);
        ProductSummary summary = (await inTarget.GetFromJsonAsync<List<ProductSummary>>(
            $"{Inventory}/products?search=P{source.Tag}"))!.Single(product => product.Code == $"P{source.Tag}");
        (await inTarget.GetFromJsonAsync<ProductDetail>($"{Inventory}/products/{summary.Id}"))!.Barcodes.ShouldBeEmpty();
    }

    [Fact]
    public async Task A_copy_is_refused_from_the_firm_itself_from_no_firm_or_of_nothing()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        Guid target = await AddFirmAsync(admin, "CR", FirmStorage.Shared);

        (await admin.PostAsJsonAsync($"{Firms}/{target}/copy-masters", new CopyMastersRequest(target, [CopiedMasters.Units])))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await admin.PostAsJsonAsync($"{Firms}/{target}/copy-masters", new CopyMastersRequest(Guid.NewGuid(), [CopiedMasters.Units])))
            .StatusCode.ShouldBe(HttpStatusCode.NotFound);

        FirmSummary other = (await admin.GetFromJsonAsync<List<FirmSummary>>(Firms))!.First(firm => firm.FirmId != target);
        (await admin.PostAsJsonAsync($"{Firms}/{target}/copy-masters", new CopyMastersRequest(other.FirmId, ["invoices"])))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await admin.PostAsJsonAsync($"{Firms}/{target}/copy-masters", new CopyMastersRequest(other.FirmId, [])))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
    }

    private static CopiedRecords Records(CopyMastersResult result, string records) =>
        result.Records.Single(candidate => candidate.Records == records);

    private static async Task<CopyMastersResult> CopyAsync(HttpClient admin, Guid target, Guid from, params string[] masters)
    {
        HttpResponseMessage response = await admin.PostAsJsonAsync(
            $"{Firms}/{target}/copy-masters", new CopyMastersRequest(from, masters));
        response.StatusCode.ShouldBe(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());

        return (await response.Content.ReadFromJsonAsync<CopyMastersResult>())!;
    }

    private static async Task<Guid> AddFirmAsync(HttpClient admin, string prefix, FirmStorage? storage = null)
    {
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();

        HttpResponseMessage added = await admin.PostAsJsonAsync(Firms, new
        {
            Code = $"{prefix}{tag}",
            Name = $"Copy {prefix} {tag}",
            BaseCurrency = "QAR",
            Storage = storage,
        });
        added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());

        return (await added.Content.ReadFromJsonAsync<FirmSummary>())!.FirmId;
    }

    /// <summary>A client working in a firm, signed in after the firm was added so it may.</summary>
    private async Task<HttpClient> InFirmAsync(Guid firmId)
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        client.DefaultRequestHeaders.Add("X-Erp-Firm", firmId.ToString());

        return client;
    }

    /// <summary>A firm of its own with one of each master the tests copy, so no other test disturbs them.</summary>
    private async Task<Source> SourceAsync(HttpClient admin)
    {
        Guid firmId = await AddFirmAsync(admin, "CS", FirmStorage.Shared);
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        HttpClient client = await InFirmAsync(firmId);

        Guid each = await MasterAsync(client, "units", new { Code = $"EA{tag}", Name = $"Each {tag}" });
        await MasterAsync(client, "units", new { Code = $"BX{tag}", Name = $"Box {tag}", BaseUnitId = each, ConversionFactor = 12m });
        Guid parent = await MasterAsync(client, "categories", new { Code = $"CP{tag}", Name = $"Paint {tag}" });
        Guid child = await MasterAsync(client, "categories", new { Code = $"CC{tag}", Name = $"Emulsion {tag}", ParentId = parent });
        Guid brand = await MasterAsync(client, "brands", new { Code = $"BR{tag}", Name = $"Brand {tag}" });
        await MasterAsync(client, "warehouses", new { Code = $"W{tag}", Name = $"Store {tag}" });

        HttpResponseMessage made = await client.PostAsJsonAsync($"{Inventory}/products", new
        {
            Code = $"P{tag}",
            Description = $"Wall paint {tag}",
            CategoryId = child,
            StockUnitId = each,
            BrandId = brand,
            ItemType = 1,
            Rates = new { CostingMethod = 2, RetailRate = 12.5m },
        });
        made.StatusCode.ShouldBe(HttpStatusCode.Created, await made.Content.ReadAsStringAsync());
        Guid product = await made.Content.ReadFromJsonAsync<Guid>();

        string barcode = $"88{Random.Shared.NextInt64(1_000_000_000, 9_999_999_999)}";
        HttpResponseMessage coded = await client.PostAsJsonAsync(
            $"{Inventory}/products/{product}/barcodes", new { Barcode = barcode, RetailRate = 13m });
        coded.IsSuccessStatusCode.ShouldBeTrue(await coded.Content.ReadAsStringAsync());

        HttpResponseMessage customer = await client.PostAsJsonAsync(Customers, new
        {
            Code = $"C{tag}",
            Name = $"Customer {tag}",
            OpeningBalance = 250m,
        });
        customer.StatusCode.ShouldBe(HttpStatusCode.Created, await customer.Content.ReadAsStringAsync());

        return new Source(firmId, tag, each, product, barcode);
    }

    private static async Task<Guid> TerritoryAsync(HttpClient client, int kind, string name)
    {
        HttpResponseMessage response = await client.PostAsJsonAsync("/api/v1/parties/territories", new { Kind = kind, Name = name });
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());

        return await response.Content.ReadFromJsonAsync<Guid>();
    }

    private static async Task<Guid> MasterAsync(HttpClient client, string resource, object body)
    {
        HttpResponseMessage response = await client.PostAsJsonAsync($"{Inventory}/{resource}", body);
        response.StatusCode.ShouldBe(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());

        return await response.Content.ReadFromJsonAsync<Guid>();
    }

    private sealed record Source(Guid FirmId, string Tag, Guid EachId, Guid ProductId, string Barcode);
}
