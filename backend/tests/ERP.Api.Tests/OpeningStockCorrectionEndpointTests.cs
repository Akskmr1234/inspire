using System.Net;
using System.Net.Http.Json;
using ERP.Application.Inventory.Stock;
using ERP.Domain.Inventory;

namespace ERP.Api.Tests;

/// <summary>Putting a posted opening stock entry right.</summary>
/// <remarks>
/// The product window did it in two requests: cancel the entry, then enter it again. The
/// second could be refused - another expiry date on the same batch always was - and by then
/// the opening stock was gone. Other products on the entry came back in the wrong unit.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class OpeningStockCorrectionEndpointTests
{
    private const string Stock = "/api/v1/inventory/stock";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);
    private static readonly string[] Units = ["SN-1", "SN-2"];

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="OpeningStockCorrectionEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public OpeningStockCorrectionEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Another_expiry_date_is_given_to_the_batch_even_once_some_of_it_is_sold()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, batches: true);
        DateOnly wrong = Today.AddDays(30);
        DateOnly right = Today.AddDays(300);

        StockDocumentDetail entry = await OpenAsync(
            client, masters, new { masters.ProductId, Quantity = 10m, Rate = 4m, BatchNumber = "LOT-1", ExpiresOn = wrong });
        await MoveAsync(
            client, StockDocumentType.MaterialIssue, masters,
            new { masters.ProductId, Quantity = 3m, BatchNumber = "LOT-1" });

        HttpResponseMessage corrected = await CorrectAsync(client, entry, 0, new
        {
            Reason = "Wrong date on the carton",
            Line = new { masters.ProductId, Quantity = 10m, Rate = 4m, BatchNumber = "lot-1", ExpiresOn = right },
        });

        corrected.StatusCode.ShouldBe(HttpStatusCode.NoContent, await corrected.Content.ReadAsStringAsync());
        BatchStockRow batch = (await BatchesAsync(client, masters)).Single();
        batch.ExpiresOn.ShouldBe(right);
        batch.Quantity.ShouldBe(7m);

        // Nothing moved, so the entry is the one it was.
        (await ReadAsync(client, entry.Id)).Status.ShouldBe(StockDocumentStatus.Posted);
    }

    [Fact]
    public async Task A_correction_that_is_refused_leaves_the_entry_standing()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TrackedAsync(client, batches: true);

        await OpenAsync(client, masters, new
        {
            masters.ProductId, Quantity = 5m, Rate = 4m, BatchNumber = "TAKEN", ExpiresOn = Today.AddDays(60),
        });
        StockDocumentDetail entry = await OpenAsync(client, masters, new
        {
            masters.ProductId, Quantity = 10m, Rate = 4m, BatchNumber = "LOT-1", ExpiresOn = Today.AddDays(30),
        });

        HttpResponseMessage refused = await CorrectAsync(client, entry, 0, new
        {
            Reason = "Wrong batch",
            Line = new
            {
                masters.ProductId, Quantity = 10m, Rate = 4m, BatchNumber = "TAKEN", ExpiresOn = Today.AddDays(90),
            },
        });

        refused.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await refused.Content.ReadAsStringAsync()).ShouldContain("Batch.DatesDiffer");
        (await ReadAsync(client, entry.Id)).Status.ShouldBe(StockDocumentStatus.Posted);
        (await BatchesAsync(client, masters)).Sum(row => row.Quantity).ShouldBe(15m);
    }

    [Fact]
    public async Task The_other_products_on_the_entry_come_back_as_they_were_entered()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters first = await TrackedAsync(client, batches: true);
        TestMasters second = await TrackedAsync(client, serials: true);
        Guid carton = await CartonAsync(client, second.UnitId, 12m);

        StockDocumentDetail entry = await OpenAsync(
            client,
            first,
            new { first.ProductId, Quantity = 10m, Rate = 4m, BatchNumber = "LOT-1", ExpiresOn = Today.AddDays(30) },
            new
            {
                second.ProductId, Quantity = 2m, UnitId = carton, Rate = 7m, Remarks = "Top shelf",
                SerialNumbers = Units,
            });

        HttpResponseMessage corrected = await CorrectAsync(client, entry, 0, new
        {
            Reason = "Counted again",
            Line = new
            {
                first.ProductId, Quantity = 8m, Rate = 5m, BatchNumber = "LOT-1", ExpiresOn = Today.AddDays(45),
            },
        });
        corrected.StatusCode.ShouldBe(HttpStatusCode.NoContent, await corrected.Content.ReadAsStringAsync());

        BatchStockRow batch = (await BatchesAsync(client, first)).Single();
        batch.Quantity.ShouldBe(8m);
        batch.ExpiresOn.ShouldBe(Today.AddDays(45));

        StockDocumentDetail stands = await StandingAsync(client, first);
        stands.Lines.Count.ShouldBe(2);
        stands.Lines[0].Rate.ShouldBe(5m);
        stands.Lines[1].UnitId.ShouldBe(carton);
        stands.Lines[1].Quantity.ShouldBe(2m);
        stands.Lines[1].StockQuantity.ShouldBe(24m);
        stands.Lines[1].Rate.ShouldBe(7m);
        stands.Lines[1].Remarks.ShouldBe("Top shelf");
        stands.Lines[1].SerialNumbers.ShouldBe(Units, ignoreOrder: true);
        (await ReadAsync(client, entry.Id)).Status.ShouldBe(StockDocumentStatus.Cancelled);
    }

    [Fact]
    public async Task A_product_withdrawn_since_does_not_keep_the_others_from_being_put_right()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters first = await TestMasters.ArrangeAsync(client);
        TestMasters withdrawn = await TestMasters.ArrangeAsync(client);

        StockDocumentDetail entry = await OpenAsync(
            client,
            first,
            new { first.ProductId, Quantity = 10m, Rate = 4m },
            new { withdrawn.ProductId, Quantity = 6m, Rate = 7m });

        (await client.PostAsJsonAsync(
            $"/api/v1/inventory/products/{withdrawn.ProductId}/active", new { Value = false }))
            .StatusCode.ShouldBe(HttpStatusCode.NoContent);

        HttpResponseMessage corrected = await CorrectAsync(client, entry, 0, new
        {
            Reason = "Counted again",
            Line = new { first.ProductId, Quantity = 8m, Rate = 4m },
        });
        corrected.StatusCode.ShouldBe(HttpStatusCode.NoContent, await corrected.Content.ReadAsStringAsync());

        StockDocumentDetail stands = await StandingAsync(client, first);
        stands.Lines[0].Quantity.ShouldBe(8m);
        stands.Lines[1].ProductId.ShouldBe(withdrawn.ProductId);
        stands.Lines[1].Quantity.ShouldBe(6m);
    }

    [Fact]
    public async Task A_line_goes_on_its_own_when_it_is_given_another_date_and_away_when_it_is_taken_out()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters first = await TestMasters.ArrangeAsync(client);
        TestMasters second = await TestMasters.ArrangeAsync(client);
        DateOnly earlier = Today.AddDays(-1);

        StockDocumentDetail entry = await OpenAsync(
            client,
            first,
            new { first.ProductId, Quantity = 10m, Rate = 4m },
            new { second.ProductId, Quantity = 6m, Rate = 7m });

        HttpResponseMessage moved = await CorrectAsync(client, entry, 1, new
        {
            Reason = "Counted the day before",
            Date = earlier,
            Line = new { second.ProductId, Quantity = 6m, Rate = 7m },
        });
        moved.StatusCode.ShouldBe(HttpStatusCode.NoContent, await moved.Content.ReadAsStringAsync());

        IReadOnlyList<StockDocumentDetail> standing = await AllStandingAsync(client, first, earlier);
        standing.Single(document => document.Date == earlier).Lines.Single().ProductId.ShouldBe(second.ProductId);
        StockDocumentDetail rest = standing.Single(document => document.Date == Today);
        rest.Lines.Single().ProductId.ShouldBe(first.ProductId);

        HttpResponseMessage gone = await CorrectAsync(client, rest, 0, new { Reason = "Never here" });
        gone.StatusCode.ShouldBe(HttpStatusCode.NoContent, await gone.Content.ReadAsStringAsync());

        (await AllStandingAsync(client, first, earlier)).Single().Date.ShouldBe(earlier);
    }

    [Fact]
    public async Task Only_opening_stock_is_put_right_this_way()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        CreateStockDocumentResponse receipt = await MoveAsync(
            client, StockDocumentType.MaterialReceipt, masters, new { masters.ProductId, Quantity = 3m, Rate = 4m });

        HttpResponseMessage refused = await CorrectAsync(
            client, await ReadAsync(client, receipt.StockDocumentId), 0, new { Reason = "Wrong" });

        refused.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await refused.Content.ReadAsStringAsync()).ShouldContain("StockDocument.NotOpeningStock");
    }

    private static async Task<TestMasters> TrackedAsync(HttpClient client, bool batches = false, bool serials = false)
    {
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        HttpResponseMessage tracked = await client.PutAsJsonAsync(
            $"/api/v1/inventory/products/{masters.ProductId}/stocking",
            new
            {
                PurchaseUnitId = masters.UnitId,
                SalesUnitId = masters.UnitId,
                TracksBatches = batches,
                TracksSerialNumbers = serials,
            });
        tracked.StatusCode.ShouldBe(HttpStatusCode.NoContent, await tracked.Content.ReadAsStringAsync());

        return masters;
    }

    private static async Task<Guid> CartonAsync(HttpClient client, Guid of, decimal holds)
    {
        string suffix = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        HttpResponseMessage created = await client.PostAsJsonAsync(
            "/api/v1/inventory/units",
            new { Code = $"CT{suffix}", Name = $"Carton {suffix}", BaseUnitId = of, ConversionFactor = holds });
        created.StatusCode.ShouldBe(HttpStatusCode.Created, await created.Content.ReadAsStringAsync());

        return await created.Content.ReadFromJsonAsync<Guid>();
    }

    private static async Task<StockDocumentDetail> OpenAsync(
        HttpClient client, TestMasters masters, params object[] lines)
    {
        CreateStockDocumentResponse entered = await MoveAsync(client, StockDocumentType.OpeningStock, masters, lines);

        return await ReadAsync(client, entered.StockDocumentId);
    }

    private static async Task<CreateStockDocumentResponse> MoveAsync(
        HttpClient client, StockDocumentType type, TestMasters masters, params object[] lines)
    {
        HttpResponseMessage moved = await client.PostAsJsonAsync(
            $"{Stock}/documents", new { Type = type, Date = Today, masters.WarehouseId, Lines = lines });
        moved.StatusCode.ShouldBe(HttpStatusCode.Created, await moved.Content.ReadAsStringAsync());

        return (await moved.Content.ReadFromJsonAsync<CreateStockDocumentResponse>())!;
    }

    private static Task<HttpResponseMessage> CorrectAsync(
        HttpClient client, StockDocumentDetail entry, int line, object body) =>
        client.PostAsJsonAsync($"{Stock}/documents/{entry.Id}/lines/{entry.Lines[line].Id}/correct", body);

    private static async Task<StockDocumentDetail> ReadAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<StockDocumentDetail>($"{Stock}/documents/{id}"))!;

    private static async Task<StockDocumentDetail> StandingAsync(HttpClient client, TestMasters masters) =>
        (await AllStandingAsync(client, masters, Today)).Single();

    /// <summary>The posted opening stock entries in a warehouse nothing else uses.</summary>
    private static async Task<IReadOnlyList<StockDocumentDetail>> AllStandingAsync(
        HttpClient client, TestMasters masters, DateOnly from)
    {
        List<StockDocumentSummary> listed = (await client.GetFromJsonAsync<List<StockDocumentSummary>>(
            $"{Stock}/documents?from={from:yyyy-MM-dd}&to={Today:yyyy-MM-dd}"
            + $"&warehouseId={masters.WarehouseId}&status={(int)StockDocumentStatus.Posted}"))!;
        List<StockDocumentDetail> documents = [];

        foreach (StockDocumentSummary summary in listed)
        {
            documents.Add(await ReadAsync(client, summary.Id));
        }

        return documents;
    }

    private static async Task<IReadOnlyList<BatchStockRow>> BatchesAsync(HttpClient client, TestMasters masters) =>
        (await client.GetFromJsonAsync<BatchStockReport>($"{Stock}/batch-stock?productId={masters.ProductId}"))!.Rows;
}
