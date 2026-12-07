using System.Net;
using System.Net.Http.Json;
using ERP.Application.Platform.Branches;
using ERP.Application.Platform.Numbering;
using ERP.Application.Purchase;
using ERP.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace ERP.Api.Tests;

/// <summary>Tests for document numbering, end to end through the real host.</summary>
/// <remarks>
/// The entry screens used to invent their own numbers - "INV-1001" above a series that
/// would issue "SL/2026/0007" - and the settings screen offered prefixes the server never
/// saw. What these pin is that the number a screen is shown is the one the document gets,
/// and that a format set through the API is the one the next document carries.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class NumberingEndpointTests
{
    private const string Numbering = "/api/v1/numbering";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private readonly ApiFactory _factory;

    public NumberingEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Default_numbers_are_unique_when_two_branches_create_and_post_purchases()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        List<Guid> branches = [];

        for (int index = 0; index < 2; index++)
        {
            string code = $"NB{Guid.NewGuid():N}"[..8].ToUpperInvariant();
            HttpResponseMessage added = await admin.PostAsJsonAsync(
                "/api/v1/platform/branches",
                new SaveBranchRequest(code, $"Numbering {code}", null, null, null, null));
            added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());
            branches.Add((await added.Content.ReadFromJsonAsync<BranchSummary>())!.BranchId);
        }

        List<string> numbers = [];
        foreach (Guid branch in branches)
        {
            // Refresh the grants after creating the branches and select each explicitly.
            HttpClient client = await _factory.CreateAuthenticatedClientAsync();
            client.DefaultRequestHeaders.Add("X-Erp-Branch", branch.ToString());
            TestMasters masters = await TestMasters.ArrangeAsync(client);
            HttpResponseMessage created = await client.PostAsJsonAsync("/api/v1/purchase/invoices", new
            {
                Date = Today,
                SupplierLedgerId = masters.SupplierId,
                masters.WarehouseId,
                Kind = 1,
                SupplierInvoiceNumber = $"N-{Guid.NewGuid():N}"[..12],
                Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 10m, TaxPercentage = 0m } },
            });
            created.StatusCode.ShouldBe(HttpStatusCode.Created, await created.Content.ReadAsStringAsync());
            PurchaseInvoiceResponse invoice = (await created.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!;
            numbers.Add(invoice.Number);

            HttpResponseMessage posted = await client.PostAsJsonAsync(
                $"/api/v1/purchase/invoices/{invoice.PurchaseInvoiceId}/post", new { });
            posted.StatusCode.ShouldBe(HttpStatusCode.OK, await posted.Content.ReadAsStringAsync());
        }

        numbers.Distinct(StringComparer.Ordinal).Count().ShouldBe(2);
    }

    [Fact]
    public async Task Every_document_a_user_enters_is_listed_with_its_next_number()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();

        List<DocumentNumberingView> rows =
            (await client.GetFromJsonAsync<List<DocumentNumberingView>>(Numbering))!;

        rows.Select(row => row.DocumentType).ShouldContain("sales.invoice");
        rows.Select(row => row.DocumentType).ShouldContain("purchase.return");
        rows.Count.ShouldBe(12);

        foreach (DocumentNumberingView row in rows)
        {
            row.Next.ShouldStartWith(row.Prefix ?? string.Empty);
        }
    }

    [Fact]
    public async Task A_format_set_here_is_the_one_the_next_document_carries()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);

        string prefix = $"POX{Guid.NewGuid().ToString("N")[..4].ToUpperInvariant()}";

        HttpResponseMessage set = await client.PutAsJsonAsync(
            $"{Numbering}/purchase.order",
            new { Prefix = prefix, Separator = "-", IncludeYear = false });

        set.StatusCode.ShouldBe(HttpStatusCode.OK, await set.Content.ReadAsStringAsync());

        DocumentNumberingView peeked = (await client.GetFromJsonAsync<DocumentNumberingView>(
            $"{Numbering}/purchase.order/next?date={Today:yyyy-MM-dd}"))!;

        peeked.Next.ShouldStartWith($"{prefix}-");

        HttpResponseMessage created = await client.PostAsJsonAsync(
            "/api/v1/purchase/orders",
            new
            {
                Date = Today,
                SupplierLedgerId = masters.SupplierId,
                WarehouseId = masters.WarehouseId,
                Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 10m, TaxPercentage = 0m } },
            });

        created.StatusCode.ShouldBe(HttpStatusCode.Created, await created.Content.ReadAsStringAsync());

        // The number previewed is the number issued. Peeking reserved nothing, so
        // nothing else took it in between.
        (await created.Content.ReadFromJsonAsync<PurchaseOrderResponse>())!.Number
            .ShouldBe(peeked.Next);

        // Back to the default, so the other order tests see the format they expect.
        await client.PutAsJsonAsync(
            $"{Numbering}/purchase.order", new { Prefix = "PO", Separator = "/", IncludeYear = true });
    }

    [Fact]
    public async Task The_counter_moves_forward_and_never_back()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();

        DocumentNumberingView before = (await client.GetFromJsonAsync<DocumentNumberingView>(
            $"{Numbering}/sales.order/next"))!;

        HttpResponseMessage forward = await client.PutAsJsonAsync(
            $"{Numbering}/sales.order",
            new { before.Prefix, Separator = before.Separator, before.IncludeYear, NextNumber = before.NextNumber + 50 });

        forward.StatusCode.ShouldBe(HttpStatusCode.OK, await forward.Content.ReadAsStringAsync());

        // Back would reissue numbers documents already carry.
        HttpResponseMessage back = await client.PutAsJsonAsync(
            $"{Numbering}/sales.order",
            new { before.Prefix, Separator = before.Separator, before.IncludeYear, NextNumber = before.NextNumber });

        back.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
    }

    [Fact]
    public async Task Two_branches_share_the_firms_numbers_rather_than_each_starting_at_one()
    {
        // A number is unique across the firm. Each branch used to open a series of its own,
        // starting at 1 in the same format, so the second branch to buy was handed a number
        // the first had already used and the save failed.
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(admin);
        string tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();

        HttpResponseMessage opened = await admin.PostAsJsonAsync(
            "/api/v1/platform/branches",
            new SaveBranchRequest($"NB{tag}", $"Numbering {tag}", null, null, null, null));
        opened.StatusCode.ShouldBe(HttpStatusCode.Created, await opened.Content.ReadAsStringAsync());

        List<BranchSummary> branches =
            (await admin.GetFromJsonAsync<List<BranchSummary>>("/api/v1/platform/branches"))!;
        Guid headOffice = branches.Single(row => row.IsHeadOffice).BranchId;
        Guid second = branches.Single(row => row.Code == $"NB{tag}").BranchId;

        PurchaseInvoiceResponse inHeadOffice = await BuyInAsync(headOffice, masters);
        PurchaseInvoiceResponse inSecond = await BuyInAsync(second, masters);

        inSecond.Number.ShouldNotBe(inHeadOffice.Number);
        (await BranchOfAsync(inHeadOffice.PurchaseInvoiceId)).ShouldBe(headOffice);
        (await BranchOfAsync(inSecond.PurchaseInvoiceId)).ShouldBe(second);
    }

    [Fact]
    public async Task A_document_type_that_is_not_numbered_here_is_refused()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();

        HttpResponseMessage response = await client.GetAsync($"{Numbering}/nonsense.type/next");

        response.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
    }

    /// <summary>Records a purchase in a branch, through a sign-in that carries it.</summary>
    private async Task<PurchaseInvoiceResponse> BuyInAsync(Guid branchId, TestMasters masters)
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        client.DefaultRequestHeaders.Add("X-Erp-Branch", branchId.ToString());

        HttpResponseMessage bought = await client.PostAsJsonAsync("/api/v1/purchase/invoices", new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            masters.WarehouseId,
            Kind = 1,
            SupplierInvoiceNumber = $"S-{Guid.NewGuid():N}"[..12],
            Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 10m, TaxPercentage = 0m } },
        });

        bought.StatusCode.ShouldBe(HttpStatusCode.Created, await bought.Content.ReadAsStringAsync());
        return (await bought.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!;
    }

    /// <summary>The branch a purchase was recorded in.</summary>
    private async Task<Guid> BranchOfAsync(Guid purchaseInvoiceId)
    {
        Guid branch = Guid.Empty;
        await _factory.WithServiceAsync<ErpDbContext>(async context =>
            branch = await context.Database
                .SqlQueryRaw<Guid>(
                    "SELECT branch_id AS \"Value\" FROM purchase_invoices WHERE id = {0}",
                    purchaseInvoiceId)
                .SingleAsync());
        return branch;
    }
}
