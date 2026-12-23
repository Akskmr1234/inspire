using System.Net;
using System.Net.Http.Json;
using ERP.Application.Abstractions;
using ERP.Application.Accounting.Ledgers;
using ERP.Application.Accounting.Reports;
using ERP.Application.Accounting.Vouchers;
using ERP.Application.Platform.Dashboards;
using ERP.Application.Purchase;
using ERP.Application.Sales;
using ERP.Domain.Accounting;
using ERP.Domain.Sales;

namespace ERP.Api.Tests;

/// <summary>
/// What a customer pays with a sale: in cash or online, in full or in part, received into
/// the account it went to and set against the sale's own bill - and the customer's account
/// as the counter sees it beside the next sale.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class SalesPaymentEndpointTests
{
    private const string Invoices = "/api/v1/sales/invoices";
    private const string Customers = "/api/v1/sales/customers";
    private const string Vouchers = "/api/v1/accounting/vouchers";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="SalesPaymentEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public SalesPaymentEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_cash_sale_paid_in_full_is_settled_when_it_posts_and_its_receipt_goes_if_it_is_cancelled()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await BuyAsync(client, masters);
        Guid cash = await LedgerOfKindAsync(client, LedgerKind.Cash);

        HttpResponseMessage sold = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            PaymentMode = SalesPaymentMode.Cash,
            AmountReceived = 15m,
            ReceivedIntoLedgerId = cash,
            Post = true,
        }));
        sold.StatusCode.ShouldBe(HttpStatusCode.Created, await sold.Content.ReadAsStringAsync());
        SalesInvoiceResponse invoice = (await sold.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!;

        SalesInvoiceDetail detail = (await client.GetFromJsonAsync<SalesInvoiceDetail>(
            $"{Invoices}/{invoice.SalesInvoiceId}"))!;
        detail.AmountReceived.ShouldBe(15m);
        detail.ReceivedIntoLedgerId.ShouldBe(cash);
        detail.ReceiptVoucherId.ShouldNotBeNull();

        // An ordinary cash receipt, in the cash book where any other would be.
        VoucherDetailResponse receipt = (await client.GetFromJsonAsync<VoucherDetailResponse>(
            $"{Vouchers}/{detail.ReceiptVoucherId}"))!;
        receipt.Type.ShouldBe(VoucherType.CashReceipt);
        receipt.Status.ShouldBe(VoucherStatus.Posted);
        receipt.TotalDebit.ShouldBe(15m);
        receipt.PaymentMode.ShouldBe("Cash");
        receipt.Lines.ShouldContain(line => line.LedgerId == cash && line.Side == EntrySide.Debit);
        receipt.Lines.ShouldContain(line =>
            line.LedgerId == masters.CustomerId && line.Side == EntrySide.Credit);

        // Nothing is left owing, either way it is counted.
        CustomerAccount account = await AccountAsync(client, masters.CustomerId);
        account.Balance.ShouldBe(0m);
        account.Outstanding.ShouldBe(0m);

        // Cancelling the sale takes its receipt with it rather than being refused for it.
        HttpResponseMessage cancelled = await client.PostAsJsonAsync(
            $"{Invoices}/{invoice.SalesInvoiceId}/cancel", new { Reason = "Rung up twice" });
        cancelled.StatusCode.ShouldBe(HttpStatusCode.NoContent, await cancelled.Content.ReadAsStringAsync());

        (await client.GetFromJsonAsync<VoucherDetailResponse>($"{Vouchers}/{detail.ReceiptVoucherId}"))!
            .Status.ShouldBe(VoucherStatus.Cancelled);

        account = await AccountAsync(client, masters.CustomerId);
        account.Balance.ShouldBe(0m);
        account.Outstanding.ShouldBe(0m);
    }

    [Fact]
    public async Task An_online_part_payment_goes_to_the_bank_with_its_transaction_id_and_follows_an_edit()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await BuyAsync(client, masters);
        Guid bank = await LedgerOfKindAsync(client, LedgerKind.Bank);

        HttpResponseMessage sold = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            PaymentMode = SalesPaymentMode.Online,
            AmountReceived = 10m,
            ReceivedIntoLedgerId = bank,
            PaymentReference = "  GPAY-4471-2290  ",
            Post = true,
        }));
        sold.StatusCode.ShouldBe(HttpStatusCode.Created, await sold.Content.ReadAsStringAsync());
        Guid id = (await sold.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;

        SalesInvoiceDetail detail = (await client.GetFromJsonAsync<SalesInvoiceDetail>($"{Invoices}/{id}"))!;
        detail.PaymentMode.ShouldBe(SalesPaymentMode.Online);
        detail.PaymentReference.ShouldBe("GPAY-4471-2290");

        VoucherDetailResponse receipt = (await client.GetFromJsonAsync<VoucherDetailResponse>(
            $"{Vouchers}/{detail.ReceiptVoucherId}"))!;
        receipt.Type.ShouldBe(VoucherType.BankReceipt);
        receipt.ReferenceNumber.ShouldBe("GPAY-4471-2290");
        receipt.PaymentMode.ShouldBe("Online");

        // Paid ten of fifteen: five is still owed, on the bill and on the account.
        CustomerAccount account = await AccountAsync(client, masters.CustomerId);
        account.Balance.ShouldBe(5m);
        account.Outstanding.ShouldBe(5m);

        PagedResult<SalesInvoiceSummary> page = (await client.GetFromJsonAsync<PagedResult<SalesInvoiceSummary>>(
            $"{Invoices}?customerLedgerId={masters.CustomerId}"))!;
        SalesInvoiceSummary row = page.Items.Single(item => item.SalesInvoiceId == id);
        row.AmountReceived.ShouldBe(10m);
        row.PaymentReference.ShouldBe("GPAY-4471-2290");

        // Corrected to two units, paid in full: the first receipt is cancelled and the
        // corrected sale raises its own, and the invoice keeps its number.
        HttpResponseMessage edited = await client.PutAsJsonAsync($"{Invoices}/{id}", new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            WarehouseId = masters.WarehouseId,
            Lines = new[] { new { masters.ProductId, Quantity = 2m, Rate = 15m, TaxPercentage = 0m } },
            PaymentMode = SalesPaymentMode.Online,
            AmountReceived = 30m,
            ReceivedIntoLedgerId = bank,
            PaymentReference = "GPAY-4471-2291",
            Reason = "Two were taken",
        });
        edited.StatusCode.ShouldBe(HttpStatusCode.OK, await edited.Content.ReadAsStringAsync());

        SalesInvoiceDetail corrected = (await client.GetFromJsonAsync<SalesInvoiceDetail>($"{Invoices}/{id}"))!;
        corrected.Header.Status.ShouldBe(SalesInvoiceStatus.Posted);
        corrected.ReceiptVoucherId.ShouldNotBeNull();
        corrected.ReceiptVoucherId.ShouldNotBe(detail.ReceiptVoucherId);

        (await client.GetFromJsonAsync<VoucherDetailResponse>($"{Vouchers}/{detail.ReceiptVoucherId}"))!
            .Status.ShouldBe(VoucherStatus.Cancelled);

        account = await AccountAsync(client, masters.CustomerId);
        account.Balance.ShouldBe(0m);
        account.Outstanding.ShouldBe(0m);
    }

    [Fact]
    public async Task A_statement_can_keep_to_what_moved_cash()
    {
        // Sold for fifteen and paid ten: the account has both, and the cash flow statement
        // behind it only the ten.
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await BuyAsync(client, masters);
        Guid bank = await LedgerOfKindAsync(client, LedgerKind.Bank);

        HttpResponseMessage sold = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            PaymentMode = SalesPaymentMode.Online,
            AmountReceived = 10m,
            ReceivedIntoLedgerId = bank,
            Post = true,
        }));
        sold.StatusCode.ShouldBe(HttpStatusCode.Created, await sold.Content.ReadAsStringAsync());

        string statement = $"/api/v1/accounting/reports/ledger-statement/{masters.CustomerId}"
            + $"?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}";

        LedgerStatementResponse whole = (await client.GetFromJsonAsync<LedgerStatementResponse>(statement))!;
        whole.TotalDebit.ShouldBe(15m);
        whole.TotalCredit.ShouldBe(10m);
        whole.ClosingBalance.ShouldBe(5m);

        LedgerStatementResponse cash = (await client.GetFromJsonAsync<LedgerStatementResponse>(
            $"{statement}&cashOnly=true"))!;
        cash.Lines.ShouldHaveSingleItem().Credit.ShouldBe(10m);
        cash.OpeningBalance.ShouldBe(0m);
        cash.TotalDebit.ShouldBe(0m);
    }

    [Fact]
    public async Task A_card_payment_goes_to_the_bank_with_its_approval_code()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await BuyAsync(client, masters);
        Guid bank = await LedgerOfKindAsync(client, LedgerKind.Bank);

        HttpResponseMessage sold = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            PaymentMode = SalesPaymentMode.Card,
            AmountReceived = 15m,
            ReceivedIntoLedgerId = bank,
            PaymentReference = "APPR-0091",
            Post = true,
        }));
        sold.StatusCode.ShouldBe(HttpStatusCode.Created, await sold.Content.ReadAsStringAsync());
        Guid id = (await sold.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;

        SalesInvoiceDetail detail = (await client.GetFromJsonAsync<SalesInvoiceDetail>($"{Invoices}/{id}"))!;
        detail.PaymentMode.ShouldBe(SalesPaymentMode.Card);

        VoucherDetailResponse receipt = (await client.GetFromJsonAsync<VoucherDetailResponse>(
            $"{Vouchers}/{detail.ReceiptVoucherId}"))!;
        receipt.Type.ShouldBe(VoucherType.BankReceipt);
        receipt.ReferenceNumber.ShouldBe("APPR-0091");
        receipt.PaymentMode.ShouldBe("Card");
    }

    [Fact]
    public async Task A_payment_must_fit_the_bill_and_go_into_a_cash_or_bank_account()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await BuyAsync(client, masters);
        Guid cash = await LedgerOfKindAsync(client, LedgerKind.Cash);

        int before = await CountAsync(client, masters.CustomerId);

        // More than the bill: change handed back is not money received. Refused, and the
        // sale saved in the same request is not left behind as a draft.
        HttpResponseMessage tooMuch = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            PaymentMode = SalesPaymentMode.Cash,
            AmountReceived = 20m,
            ReceivedIntoLedgerId = cash,
            Post = true,
        }));
        tooMuch.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity, await tooMuch.Content.ReadAsStringAsync());
        (await CountAsync(client, masters.CustomerId)).ShouldBe(before);

        // Somewhere the money went is required.
        HttpResponseMessage nowhere = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            PaymentMode = SalesPaymentMode.Cash,
            AmountReceived = 15m,
        }));
        nowhere.StatusCode.ShouldBe(HttpStatusCode.BadRequest, await nowhere.Content.ReadAsStringAsync());

        // And it is a cash or bank account, not the customer's own.
        HttpResponseMessage intoCustomer = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            PaymentMode = SalesPaymentMode.Cash,
            AmountReceived = 15m,
            ReceivedIntoLedgerId = masters.CustomerId,
        }));
        intoCustomer.StatusCode.ShouldBe(HttpStatusCode.BadRequest, await intoCustomer.Content.ReadAsStringAsync());

        // A sale on account takes nothing and raises no receipt.
        HttpResponseMessage credit = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            PaymentMode = SalesPaymentMode.Credit,
            Post = true,
        }));
        credit.StatusCode.ShouldBe(HttpStatusCode.Created, await credit.Content.ReadAsStringAsync());
        Guid id = (await credit.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;

        SalesInvoiceDetail detail = (await client.GetFromJsonAsync<SalesInvoiceDetail>($"{Invoices}/{id}"))!;
        detail.ReceiptVoucherId.ShouldBeNull();

        CustomerAccount account = await AccountAsync(client, masters.CustomerId);
        account.Outstanding.ShouldBe(15m);
        account.Balance.ShouldBe(15m);

        // Somebody who is not a customer has no customer account.
        (await client.GetAsync($"{Customers}/{masters.SupplierId}/account"))
            .StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Paid_in_full_takes_the_rounded_total_the_server_bills()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await BuyAsync(client, masters);
        Guid cash = await LedgerOfKindAsync(client, LedgerKind.Cash);

        // 10.333 plus 5% tax is 10.84965, billed as 10.85. A counter that worked the
        // figure out for itself could be a fraction either side; in full means the bill.
        HttpResponseMessage sold = await client.PostAsJsonAsync(Invoices, new
        {
            Date = Today,
            CustomerLedgerId = masters.CustomerId,
            WarehouseId = masters.WarehouseId,
            Kind = 1,
            Lines = new[] { new { masters.ProductId, Quantity = 1m, Rate = 10.333m, TaxPercentage = 5m } },
            PaymentMode = SalesPaymentMode.Cash,
            PaidInFull = true,
            ReceivedIntoLedgerId = cash,
            Post = true,
        });
        sold.StatusCode.ShouldBe(HttpStatusCode.Created, await sold.Content.ReadAsStringAsync());
        SalesInvoiceResponse invoice = (await sold.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!;

        SalesInvoiceDetail detail = (await client.GetFromJsonAsync<SalesInvoiceDetail>(
            $"{Invoices}/{invoice.SalesInvoiceId}"))!;
        detail.AmountReceived.ShouldBe(invoice.Total);

        (await AccountAsync(client, masters.CustomerId)).Outstanding.ShouldBe(0m);
    }

    [Fact]
    public async Task A_return_refunded_in_cash_pays_the_customer_out_of_the_cash_account()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await BuyAsync(client, masters);
        Guid cash = await LedgerOfKindAsync(client, LedgerKind.Cash);

        // A return says where its refund came from, like a sale says where its money went.
        HttpResponseMessage nowhere = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            Kind = 2,
            PaymentMode = SalesPaymentMode.Cash,
            PaidInFull = true,
        }));
        nowhere.StatusCode.ShouldBe(HttpStatusCode.BadRequest, await nowhere.Content.ReadAsStringAsync());

        HttpResponseMessage returned = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            Kind = 2,
            PaymentMode = SalesPaymentMode.Cash,
            PaidInFull = true,
            ReceivedIntoLedgerId = cash,
            Post = true,
        }));
        returned.StatusCode.ShouldBe(HttpStatusCode.Created, await returned.Content.ReadAsStringAsync());
        Guid id = (await returned.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;

        SalesInvoiceDetail detail = (await client.GetFromJsonAsync<SalesInvoiceDetail>($"{Invoices}/{id}"))!;
        detail.AmountReceived.ShouldBe(15m);

        // The money leaves the cash account: a payment to the customer, not a receipt.
        VoucherDetailResponse refund = (await client.GetFromJsonAsync<VoucherDetailResponse>(
            $"{Vouchers}/{detail.ReceiptVoucherId}"))!;
        refund.Type.ShouldBe(VoucherType.CashPayment);
        refund.Status.ShouldBe(VoucherStatus.Posted);
        refund.TotalDebit.ShouldBe(15m);
        refund.Lines.ShouldContain(line => line.LedgerId == cash && line.Side == EntrySide.Credit);
        refund.Lines.ShouldContain(line =>
            line.LedgerId == masters.CustomerId && line.Side == EntrySide.Debit);

        // Credited for the goods and paid for them, the customer is owed nothing more.
        (await AccountAsync(client, masters.CustomerId)).Balance.ShouldBe(0m);

        // Cancelling the return takes its refund with it.
        HttpResponseMessage cancelled = await client.PostAsJsonAsync(
            $"{Invoices}/{id}/cancel", new { Reason = "The customer kept them" });
        cancelled.StatusCode.ShouldBe(HttpStatusCode.NoContent, await cancelled.Content.ReadAsStringAsync());

        (await client.GetFromJsonAsync<VoucherDetailResponse>($"{Vouchers}/{detail.ReceiptVoucherId}"))!
            .Status.ShouldBe(VoucherStatus.Cancelled);
        (await AccountAsync(client, masters.CustomerId)).Balance.ShouldBe(0m);
    }

    [Fact]
    public async Task Only_the_part_of_a_return_that_was_not_refunded_settles_the_bill()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await BuyAsync(client, masters);
        Guid bank = await LedgerOfKindAsync(client, LedgerKind.Bank);

        // Fifteen sold on account, then returned against that sale with ten handed back.
        HttpResponseMessage sold = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            PaymentMode = SalesPaymentMode.Credit,
            Post = true,
        }));
        sold.StatusCode.ShouldBe(HttpStatusCode.Created, await sold.Content.ReadAsStringAsync());
        Guid sale = (await sold.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;

        HttpResponseMessage returned = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            Kind = 2,
            ReturnsInvoiceId = sale,
            PaymentMode = SalesPaymentMode.Card,
            AmountReceived = 10m,
            ReceivedIntoLedgerId = bank,
            Post = true,
        }));
        returned.StatusCode.ShouldBe(HttpStatusCode.Created, await returned.Content.ReadAsStringAsync());
        Guid id = (await returned.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;

        SalesInvoiceDetail detail = (await client.GetFromJsonAsync<SalesInvoiceDetail>($"{Invoices}/{id}"))!;
        (await client.GetFromJsonAsync<VoucherDetailResponse>($"{Vouchers}/{detail.ReceiptVoucherId}"))!
            .Type.ShouldBe(VoucherType.BankPayment);

        // Five came off the bill; the ten paid back is still owed. The bills and the ledger agree.
        CustomerAccount account = await AccountAsync(client, masters.CustomerId);
        account.Outstanding.ShouldBe(10m);
        account.Balance.ShouldBe(10m);

        // More than the goods are worth cannot be handed back.
        HttpResponseMessage tooMuch = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            Kind = 2,
            PaymentMode = SalesPaymentMode.Card,
            AmountReceived = 16m,
            ReceivedIntoLedgerId = bank,
            Post = true,
        }));
        tooMuch.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity, await tooMuch.Content.ReadAsStringAsync());
    }

    private static Dictionary<string, object?> Sale(TestMasters masters, object extra)
    {
        Dictionary<string, object?> body = new(StringComparer.Ordinal)
        {
            ["Date"] = Today,
            ["CustomerLedgerId"] = masters.CustomerId,
            ["WarehouseId"] = masters.WarehouseId,
            ["Kind"] = 1,
            ["Lines"] = new[] { new { masters.ProductId, Quantity = 1m, Rate = 15m, TaxPercentage = 0m } },
        };

        foreach (System.Reflection.PropertyInfo property in extra.GetType().GetProperties())
        {
            body[property.Name] = property.GetValue(extra);
        }

        return body;
    }

    [Fact]
    public async Task Money_taken_on_account_comes_off_what_every_report_says_the_customer_owes()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client, billWise: true);
        await BuyAsync(client, masters);
        Guid cash = await LedgerOfKindAsync(client, LedgerKind.Cash);
        DashboardChartsResponse before = await ChartsAsync(client);

        // Fifteen sold on credit, then four paid without saying which bill it is for.
        HttpResponseMessage sold = await client.PostAsJsonAsync(Invoices, Sale(masters, new
        {
            PaymentMode = SalesPaymentMode.Credit,
            Post = true,
        }));
        sold.StatusCode.ShouldBe(HttpStatusCode.Created, await sold.Content.ReadAsStringAsync());

        HttpResponseMessage paid = await client.PostAsJsonAsync(Vouchers, new
        {
            Type = VoucherType.CashReceipt,
            Date = Today,
            PaymentMode = "Cash",
            PostImmediately = true,
            Lines = new object[]
            {
                new { LedgerId = cash, Side = EntrySide.Debit, Amount = 4m },
                new { LedgerId = masters.CustomerId, Side = EntrySide.Credit, Amount = 4m },
            },
        });
        paid.StatusCode.ShouldBe(HttpStatusCode.Created, await paid.Content.ReadAsStringAsync());
        (await AccountAsync(client, masters.CustomerId)).Balance.ShouldBe(11m);

        string one = $"asAt={Today:yyyy-MM-dd}&ledgerId={masters.CustomerId}";
        OutstandingBillsResponse outstanding = (await client.GetFromJsonAsync<OutstandingBillsResponse>(
            $"/api/v1/accounting/reports/debtors?{one}"))!;
        OutstandingParty party = outstanding.Parties.ShouldHaveSingleItem();
        party.Bills.ShouldHaveSingleItem().OutstandingAmount.ShouldBe(15m);
        party.OnAccount.ShouldBe(-4m);
        party.TotalOutstanding.ShouldBe(11m);
        outstanding.TotalOutstanding.ShouldBe(11m);

        AgingAnalysisResponse aging = (await client.GetFromJsonAsync<AgingAnalysisResponse>(
            $"/api/v1/accounting/reports/debtors-aging?{one}"))!;
        aging.TotalOnAccount.ShouldBe(-4m);
        aging.Total.ShouldBe(11m);

        DashboardChartsResponse after = await ChartsAsync(client);
        (after.ReceivablesOnAccount - before.ReceivablesOnAccount).ShouldBe(-4m);
        (after.Receivables!.Sum(age => age.Amount) - before.Receivables!.Sum(age => age.Amount)).ShouldBe(15m);
    }

    private static async Task<DashboardChartsResponse> ChartsAsync(HttpClient client) =>
        (await client.GetFromJsonAsync<DashboardChartsResponse>(
            $"/api/v1/dashboards/charts?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}"))!;

    private static async Task<Guid> LedgerOfKindAsync(HttpClient client, LedgerKind kind) =>
        (await client.GetFromJsonAsync<List<LedgerSummary>>("/api/v1/accounting/ledgers"))!
            .First(ledger => ledger.Kind == kind)
            .LedgerId;

    private static async Task<CustomerAccount> AccountAsync(HttpClient client, Guid customerId) =>
        (await client.GetFromJsonAsync<CustomerAccount>($"{Customers}/{customerId}/account"))!;

    private static async Task<int> CountAsync(HttpClient client, Guid customerId) =>
        (await client.GetFromJsonAsync<PagedResult<SalesInvoiceSummary>>(
            $"{Invoices}?customerLedgerId={customerId}"))!.TotalCount;

    private static async Task BuyAsync(HttpClient client, TestMasters masters)
    {
        HttpResponseMessage bought = await client.PostAsJsonAsync("/api/v1/purchase/invoices", new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            WarehouseId = masters.WarehouseId,
            Kind = 1,
            SupplierInvoiceNumber = $"S-{Guid.NewGuid():N}"[..12],
            Lines = new[] { new { masters.ProductId, Quantity = 10m, Rate = 10m, TaxPercentage = 0m } },
        });
        bought.StatusCode.ShouldBe(HttpStatusCode.Created, await bought.Content.ReadAsStringAsync());
        Guid id = (await bought.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!.PurchaseInvoiceId;
        (await client.PostAsJsonAsync($"/api/v1/purchase/invoices/{id}/post", new { }))
            .StatusCode.ShouldBe(HttpStatusCode.OK);
    }
}
