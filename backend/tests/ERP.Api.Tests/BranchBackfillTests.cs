using System.Net;
using System.Net.Http.Json;
using ERP.Application.Sales;
using ERP.Domain.Sales;
using ERP.Infrastructure.Persistence.Migrations;
using ERP.Infrastructure.Tenancy;
using Npgsql;
using static ERP.Api.Tests.TwoBranches;

namespace ERP.Api.Tests;

/// <summary>
/// The migration that gives the documents already in a firm's books the branch they were made in.
/// </summary>
/// <remarks>
/// Run on what two branches really entered, with the branch taken off again, in the firm's own
/// schema and as a login that row-level security binds, which is how it meets a customer's books.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class BranchBackfillTests
{
    private const string Pos = "/api/v1/sales/pos";
    private const string Cards = "/api/v1/service/job-cards";

    private const string ReadBranches = """
        SELECT id, branch_id FROM stock_documents
        UNION ALL SELECT id, branch_id FROM job_cards
        UNION ALL SELECT id, branch_id FROM rmas
        UNION ALL SELECT id, branch_id FROM pos_shifts
        UNION ALL SELECT id, branch_id FROM pos_day_closes
        """;

    private const string ForgetBranches = """
        UPDATE stock_documents SET branch_id = NULL;
        UPDATE job_cards SET branch_id = NULL;
        UPDATE rmas SET branch_id = NULL;
        UPDATE pos_shifts SET branch_id = NULL;
        UPDATE pos_day_closes SET branch_id = NULL;
        """;

    private readonly ApiFactory _factory;

    public BranchBackfillTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Documents_from_before_are_given_the_branch_they_were_made_in()
    {
        TwoBranches firm = await ArrangeAsync(_factory);
        HttpClient first = await firm.SomebodyAsync("Branch Manager", firm.First);
        HttpClient second = await firm.SomebodyAsync("Branch Manager", firm.Second);
        string books = await BooksAsync(firm.FirmId);

        // The second branch's work out of the warehouse both share, so the warehouse tells nothing.
        await firm.BuyAsync(second, firm.Masters.WarehouseId);
        await firm.SellAsync(second, firm.Masters.WarehouseId, 20m);
        (await firm.IssueAsync(second, firm.Masters.WarehouseId)).IsSuccessStatusCode.ShouldBeTrue();
        Guid billed = await CardAsync(second, firm);
        await ReadAsync<object>(
            await second.PostAsJsonAsync($"{Cards}/{billed}/sales-invoice", new { }), HttpStatusCode.Created);
        PosShiftView sold = await OpenTillAsync(second);
        await firm.SellAsync(second, firm.SecondStore, 20m);

        // Nothing says where these were made once the branch is off them.
        Guid waiting = await CardAsync(second, firm);
        PosShiftView idle = await OpenTillAsync(first);
        PosDayView day = (await first.GetFromJsonAsync<PosDayView>($"{Pos}/day"))!;
        (await first.PostAsJsonAsync($"{Pos}/shifts/{idle.ShiftId}/close", new { CountedCash = 50m }))
            .IsSuccessStatusCode.ShouldBeTrue();
        (await first.PostAsJsonAsync($"{Pos}/day/close", new { day.Date })).IsSuccessStatusCode.ShouldBeTrue();

        Dictionary<Guid, Guid?> made = await BranchesAsync(books);
        made.Values.ShouldAllBe(branch => branch != null, "everything is made in some branch");
        made.Values.Distinct().Count().ShouldBe(2);

        await RunAsync(books, ForgetBranches);
        await RunBoundAsync(books, BranchOnEveryDocument.Backfill);

        Dictionary<Guid, Guid?> told = await BranchesAsync(books);
        List<Guid> unknown = [.. told.Where(row => row.Value is null).Select(row => row.Key)];
        unknown.Count.ShouldBe(3, "the card not billed, the till that sold nothing and the day");
        unknown.ShouldContain(waiting);
        unknown.ShouldContain(idle.ShiftId);
        told[billed].ShouldBe(firm.Second);
        told[sold.ShiftId].ShouldBe(firm.Second);
        told.Where(row => row.Value is not null).ShouldAllBe(row => made[row.Key] == row.Value);

        // A firm of one branch made everything there.
        await RunAsync(books, $"UPDATE branches SET is_deleted = true WHERE id = '{firm.Second}'");
        await RunBoundAsync(books, BranchOnEveryDocument.Backfill);

        Dictionary<Guid, Guid?> settled = await BranchesAsync(books);
        unknown.ShouldAllBe(id => settled[id] == firm.First);
        told.Where(row => row.Value is not null).ShouldAllBe(row => settled[row.Key] == row.Value);
    }

    private static async Task<Guid> CardAsync(HttpClient client, TwoBranches firm) =>
        await ReadAsync<Guid>(
            await client.PostAsJsonAsync(Cards, new
            {
                Date = Today,
                firm.Masters.WarehouseId,
                CustomerLedgerId = firm.Masters.CustomerId,
                Customer = new { Name = "Walk-in Ahmed", Mobile = "55512345", AddressLine1 = "Souq street" },
                PaymentMode = SalesPaymentMode.Cash,
                Device = new { ItemName = "Mobile phone" },
                Work = new { ServiceType = "Repair", Fault = "Screen broken", EstimatedCharge = 75m },
                Lines = new[] { new { firm.Masters.ProductId, Quantity = 1m, Rate = 30m } },
            }),
            HttpStatusCode.Created);

    private static async Task<PosShiftView> OpenTillAsync(HttpClient client) =>
        await ReadAsync<PosShiftView>(
            await client.PostAsJsonAsync($"{Pos}/shifts", new { OpeningCash = 50m }), HttpStatusCode.OK);

    private static async Task<Dictionary<Guid, Guid?>> BranchesAsync(string books)
    {
        await using NpgsqlConnection connection = new(books);
        await connection.OpenAsync();
        await using NpgsqlCommand command = new(ReadBranches, connection);
        await using NpgsqlDataReader reader = await command.ExecuteReaderAsync();
        Dictionary<Guid, Guid?> branches = [];

        while (await reader.ReadAsync())
        {
            branches.Add(reader.GetGuid(0), await reader.IsDBNullAsync(1) ? null : reader.GetGuid(1));
        }

        return branches;
    }

    private static async Task RunAsync(string books, string sql)
    {
        await using NpgsqlConnection connection = new(books);
        await connection.OpenAsync();
        await using NpgsqlCommand command = new(sql, connection);
        await command.ExecuteNonQueryAsync();
    }

    /// <summary>Runs a statement as a login that sees no tenant's rows but the one it names.</summary>
    private static Task RunBoundAsync(string books, string sql)
    {
        string role = $"bound_{Guid.NewGuid():N}";
        string schema = new NpgsqlConnectionStringBuilder(books).SearchPath!.Split(',')[0].Trim('"', ' ');

        return RunAsync(books, $"""
            CREATE ROLE {role} NOSUPERUSER NOBYPASSRLS;
            GRANT USAGE ON SCHEMA "{schema}" TO {role};
            GRANT SELECT, UPDATE ON ALL TABLES IN SCHEMA "{schema}" TO {role};
            SET ROLE {role};
            {sql}
            RESET ROLE;
            """);
    }

    private async Task<string> BooksAsync(Guid firmId)
    {
        string? books = null;

        await _factory.WithServiceAsync<FirmDatabaseRegistry>(async registry =>
            books = (await registry.ListAllAsync())
                .Single(store => store.Entry.FirmId.Value == firmId)
                .ConnectionString());

        return books.ShouldNotBeNull();
    }
}
