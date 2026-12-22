using System.Net;
using System.Net.Http.Json;
using ERP.Application.Accounting.Ledgers;
using ERP.Application.Accounting.Reports;
using ERP.Application.Accounting.Vouchers;
using ERP.Application.Purchase;
using ERP.Application.Sales;
using ERP.Domain.Accounting;
using ERP.Domain.Purchase;
using ERP.Domain.Sales;

namespace ERP.Api.Tests;

/// <summary>
/// The vouchers a sale or a purchase writes: which of them lead back to it, which can still be
/// corrected by hand, and what cancelling the sale does once one of them has been.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class VoucherOriginEndpointTests
{
    private const string Sales = "/api/v1/sales/invoices";
    private const string Purchases = "/api/v1/purchase/invoices";
    private const string Vouchers = "/api/v1/accounting/vouchers";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="VoucherOriginEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public VoucherOriginEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Vouchers_an_invoice_wrote_lead_back_to_it_and_say_whose_they_are_to_change()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await BuyAsync(client, masters, new { });
        SalesInvoiceDetail sale = await SellAsync(client, masters, new
        {
            PaymentMode = SalesPaymentMode.Cash,
            AmountReceived = 15m,
            ReceivedIntoLedgerId = await LedgerOfKindAsync(client, LedgerKind.Cash),
        });

        VoucherReportResponse report = (await client.GetFromJsonAsync<VoucherReportResponse>(
            $"/api/v1/accounting/reports/voucher-report?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}"))!;

        // The journal is the invoice's own: it says which invoice, though nothing was typed on it.
        VoucherReportLine journal = report.Vouchers.Single(line =>
            line.Type == VoucherType.Journal && line.Origin?.Id == sale.Header.SalesInvoiceId);
        journal.Origin!.Type.ShouldBe("Sales");
        journal.Origin.Number.ShouldBe(sale.Header.Number);
        journal.Origin.OwnsEntry.ShouldBeTrue();
        journal.Origin.IsStockDocument.ShouldBeFalse();
        journal.Narration.ShouldNotBeNull();
        journal.Narration.ShouldContain(sale.Header.Number);

        // The goods' journal is the stock issue's, said in words rather than by its type name.
        VoucherReportLine cost = report.Vouchers.Single(line =>
            line.Origin is { IsStockDocument: true, Type: "SalesIssue" }
            && line.Narration is not null
            && line.DocumentAmount == 10m
            && line.Origin.Id == sale.StockDocumentId);
        cost.Narration.ShouldBe($"Sales issue {cost.Origin!.Number}");
        cost.Origin.OwnsEntry.ShouldBeTrue();

        // The receipt taken with it leads back too, and can still be corrected as a receipt.
        VoucherDetailResponse receipt = await VoucherAsync(client, sale.ReceiptVoucherId!.Value);
        receipt.Origin.ShouldNotBeNull();
        receipt.Origin.Id.ShouldBe(sale.Header.SalesInvoiceId);
        receipt.Origin.OwnsEntry.ShouldBeFalse();
    }

    [Fact]
    public async Task A_credit_note_and_the_goods_it_brought_back_are_told_apart()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        await BuyAsync(client, masters, new { });
        SalesInvoiceDetail back = await SellAsync(client, masters, new { Kind = 2 });

        VoucherReportResponse report = (await client.GetFromJsonAsync<VoucherReportResponse>(
            $"/api/v1/accounting/reports/voucher-report?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}"))!;

        VoucherOrigin note = report.Vouchers
            .Single(line => line.Origin?.Id == back.Header.SalesInvoiceId).Origin!;
        note.Type.ShouldBe("SalesReturn");
        note.IsStockDocument.ShouldBeFalse();

        VoucherOrigin goods = report.Vouchers
            .Single(line => line.Origin?.Id == back.StockDocumentId).Origin!;
        goods.Type.ShouldBe("SalesReturn");
        goods.IsStockDocument.ShouldBeTrue();
    }

    [Fact]
    public async Task A_voucher_entered_by_hand_leads_back_to_nothing()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        Guid cash = await LedgerOfKindAsync(client, LedgerKind.Cash);

        HttpResponseMessage entered = await client.PostAsJsonAsync(Vouchers, new
        {
            Type = VoucherType.CashReceipt,
            Date = Today,
            Lines = new object[]
            {
                new { LedgerId = cash, Side = EntrySide.Debit, Amount = 7m },
                new { LedgerId = masters.CustomerId, Side = EntrySide.Credit, Amount = 7m },
            },
        });
        entered.StatusCode.ShouldBe(HttpStatusCode.Created, await entered.Content.ReadAsStringAsync());
        Guid id = (await entered.Content.ReadFromJsonAsync<CreateVoucherResponse>())!.VoucherId;

        (await VoucherAsync(client, id)).Origin.ShouldBeNull();
    }

    [Fact]
    public async Task A_receipt_changed_to_take_in_another_bill_is_dealt_with_before_the_sale_it_came_with()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client, billWise: true);
        await BuyAsync(client, masters, new { });
        Guid cash = await LedgerOfKindAsync(client, LedgerKind.Cash);

        SalesInvoiceDetail paid = await SellAsync(client, masters, new
        {
            PaymentMode = SalesPaymentMode.Cash,
            AmountReceived = 15m,
            ReceivedIntoLedgerId = cash,
        });
        await SellAsync(client, masters, new { });
        Guid receiptId = paid.ReceiptVoucherId!.Value;
        Guid ownBill = (await VoucherAsync(client, receiptId)).Settlements!.Single().BillId;
        Guid otherBill = (await OpenBillsAsync(client, masters.CustomerId, BillType.Receivable)).Single().BillId;

        // The customer handed over five more, for the other bill, and it went on the same receipt.
        HttpResponseMessage corrected = await client.PutAsJsonAsync($"{Vouchers}/{receiptId}", new
        {
            Date = Today,
            Reason = "Five more for the other bill",
            Lines = new object[]
            {
                new { LedgerId = cash, Side = EntrySide.Debit, Amount = 20m },
                new
                {
                    LedgerId = masters.CustomerId,
                    Side = EntrySide.Credit,
                    Amount = 20m,
                    BillReferences = new object[]
                    {
                        new { Kind = BillReferenceKind.Against, Amount = 15m, BillId = ownBill },
                        new { Kind = BillReferenceKind.Against, Amount = 5m, BillId = otherBill },
                    },
                },
            },
        });
        corrected.StatusCode.ShouldBe(HttpStatusCode.OK, await corrected.Content.ReadAsStringAsync());

        // Cancelling the sale would take the other bill's five with it, so it is refused by name.
        HttpResponseMessage refused = await CancelSaleAsync(client, paid);
        refused.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        string reason = await refused.Content.ReadAsStringAsync();
        reason.ShouldContain("Voucher.HoldsOtherMoney");
        reason.ShouldContain("5.00");
        (await OpenBillsAsync(client, masters.CustomerId, BillType.Receivable)).Single().OutstandingAmount.ShouldBe(10m);

        // With the receipt cancelled first, the sale goes and the other bill is owed in full.
        (await client.PostAsJsonAsync($"{Vouchers}/{receiptId}/cancel", new { Reason = "Entered again" }))
            .StatusCode.ShouldBe(HttpStatusCode.NoContent);
        HttpResponseMessage cancelled = await CancelSaleAsync(client, paid);
        cancelled.StatusCode.ShouldBe(HttpStatusCode.NoContent, await cancelled.Content.ReadAsStringAsync());

        OutstandingBill left = (await OpenBillsAsync(client, masters.CustomerId, BillType.Receivable)).Single();
        left.BillId.ShouldBe(otherBill);
        left.OutstandingAmount.ShouldBe(15m);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Correcting_where_a_sales_money_went_leaves_the_sale_paid(bool billWise)
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client, billWise: billWise);
        await BuyAsync(client, masters, new { });
        Guid cash = await LedgerOfKindAsync(client, LedgerKind.Cash);
        Guid bank = await LedgerOfKindAsync(client, LedgerKind.Bank);

        SalesInvoiceDetail paid = await SellAsync(client, masters, new
        {
            PaymentMode = SalesPaymentMode.Card,
            AmountReceived = 15m,
            ReceivedIntoLedgerId = bank,
        });
        Guid receiptId = paid.ReceiptVoucherId!.Value;

        // It went into the till after all. Nothing is said about bills, so nothing changes there.
        (await CorrectAsync(cash, 15m, references: null)).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await OpenBillsAsync(client, masters.CustomerId, BillType.Receivable)).ShouldBeEmpty();
        (await VoucherAsync(client, receiptId)).Settlements!.Single().Amount.ShouldBe(15m);

        // Less was handed over than was rung up: the rest is owed on the sale again.
        (await CorrectAsync(cash, 10m, references: null)).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await OpenBillsAsync(client, masters.CustomerId, BillType.Receivable))
            .Single().OutstandingAmount.ShouldBe(5m);

        // An empty list of bills is an answer: the money is on account now.
        (await CorrectAsync(cash, 10m, references: [])).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await OpenBillsAsync(client, masters.CustomerId, BillType.Receivable))
            .Single().OutstandingAmount.ShouldBe(15m);

        Task<HttpResponseMessage> CorrectAsync(Guid into, decimal amount, object[]? references) =>
            client.PutAsJsonAsync($"{Vouchers}/{receiptId}", new
            {
                Date = Today,
                Lines = new object[]
                {
                    new { LedgerId = into, Side = EntrySide.Debit, Amount = amount },
                    new
                    {
                        LedgerId = masters.CustomerId,
                        Side = EntrySide.Credit,
                        Amount = amount,
                        BillReferences = references,
                    },
                },
            });
    }

    [Fact]
    public async Task A_cheque_recorded_on_a_sales_own_receipt_goes_with_the_sale()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client, billWise: true);
        await BuyAsync(client, masters, new { });
        Guid bank = await LedgerOfKindAsync(client, LedgerKind.Bank);

        SalesInvoiceDetail paid = await SellAsync(client, masters, new
        {
            PaymentMode = SalesPaymentMode.Card,
            AmountReceived = 15m,
            ReceivedIntoLedgerId = bank,
        });
        Guid receiptId = paid.ReceiptVoucherId!.Value;
        Guid ownBill = (await VoucherAsync(client, receiptId)).Settlements!.Single().BillId;
        string number = $"C{Guid.NewGuid():N}"[..10];

        // It was a cheque after all.
        HttpResponseMessage corrected = await client.PutAsJsonAsync($"{Vouchers}/{receiptId}", new
        {
            Date = Today,
            PaymentMode = "Cheque",
            Lines = new object[]
            {
                new { LedgerId = bank, Side = EntrySide.Debit, Amount = 15m },
                new
                {
                    LedgerId = masters.CustomerId,
                    Side = EntrySide.Credit,
                    Amount = 15m,
                    BillReferences = new object[]
                    {
                        new { Kind = BillReferenceKind.Against, Amount = 15m, BillId = ownBill },
                    },
                    Cheques = new object[]
                    {
                        new { ChequeNumber = number, InstrumentDate = Today, Amount = 15m, BankLedgerId = bank },
                    },
                },
            },
        });
        corrected.StatusCode.ShouldBe(HttpStatusCode.OK, await corrected.Content.ReadAsStringAsync());
        (await ChequeAsync(client, number)).Status.ShouldBe(ChequeStatus.Pending);

        HttpResponseMessage cancelled = await CancelSaleAsync(client, paid);
        cancelled.StatusCode.ShouldBe(HttpStatusCode.NoContent, await cancelled.Content.ReadAsStringAsync());

        (await VoucherAsync(client, receiptId)).Status.ShouldBe(VoucherStatus.Cancelled);
        (await ChequeAsync(client, number)).Status.ShouldBe(ChequeStatus.Cancelled);
    }

    [Fact]
    public async Task A_payment_changed_to_take_in_another_bill_is_dealt_with_before_the_purchase_it_came_with()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client, billWise: true);
        Guid cash = await LedgerOfKindAsync(client, LedgerKind.Cash);

        PurchaseInvoiceDetail paid = await BuyAsync(client, masters, new
        {
            PaymentMode = PurchasePaymentMode.Cash,
            AmountPaid = 100m,
            PaidFromLedgerId = cash,
        });
        await BuyAsync(client, masters, new { });
        Guid paymentId = paid.PaymentVoucherId!.Value;
        Guid ownBill = (await VoucherAsync(client, paymentId)).Settlements!.Single().BillId;
        Guid otherBill = (await OpenBillsAsync(client, masters.SupplierId, BillType.Payable)).Single().BillId;

        HttpResponseMessage corrected = await client.PutAsJsonAsync($"{Vouchers}/{paymentId}", new
        {
            Date = Today,
            Lines = new object[]
            {
                new
                {
                    LedgerId = masters.SupplierId,
                    Side = EntrySide.Debit,
                    Amount = 130m,
                    BillReferences = new object[]
                    {
                        new { Kind = BillReferenceKind.Against, Amount = 100m, BillId = ownBill },
                        new { Kind = BillReferenceKind.Against, Amount = 30m, BillId = otherBill },
                    },
                },
                new { LedgerId = cash, Side = EntrySide.Credit, Amount = 130m },
            },
        });
        corrected.StatusCode.ShouldBe(HttpStatusCode.OK, await corrected.Content.ReadAsStringAsync());

        HttpResponseMessage refused = await client.PostAsJsonAsync(
            $"{Purchases}/{paid.Header.PurchaseInvoiceId}/cancel", new { Reason = "Wrong supplier" });
        refused.StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);
        (await refused.Content.ReadAsStringAsync()).ShouldContain("Voucher.HoldsOtherMoney");
        (await OpenBillsAsync(client, masters.SupplierId, BillType.Payable)).Single().OutstandingAmount.ShouldBe(70m);
    }

    private static Task<HttpResponseMessage> CancelSaleAsync(HttpClient client, SalesInvoiceDetail sale) =>
        client.PostAsJsonAsync(
            $"{Sales}/{sale.Header.SalesInvoiceId}/cancel", new { Reason = "Rung up twice" });

    private static async Task<SalesInvoiceDetail> SellAsync(
        HttpClient client,
        TestMasters masters,
        object extra)
    {
        HttpResponseMessage sold = await client.PostAsJsonAsync(Sales, With(extra, new()
        {
            ["Date"] = Today,
            ["CustomerLedgerId"] = masters.CustomerId,
            ["WarehouseId"] = masters.WarehouseId,
            ["Kind"] = 1,
            ["Post"] = true,
            ["Lines"] = new[] { new { masters.ProductId, Quantity = 1m, Rate = 15m, TaxPercentage = 0m } },
        }));
        sold.StatusCode.ShouldBe(HttpStatusCode.Created, await sold.Content.ReadAsStringAsync());
        Guid id = (await sold.Content.ReadFromJsonAsync<SalesInvoiceResponse>())!.SalesInvoiceId;

        return (await client.GetFromJsonAsync<SalesInvoiceDetail>($"{Sales}/{id}"))!;
    }

    private static async Task<PurchaseInvoiceDetail> BuyAsync(
        HttpClient client,
        TestMasters masters,
        object extra)
    {
        HttpResponseMessage bought = await client.PostAsJsonAsync(Purchases, With(extra, new()
        {
            ["Date"] = Today,
            ["SupplierLedgerId"] = masters.SupplierId,
            ["WarehouseId"] = masters.WarehouseId,
            ["Kind"] = 1,
            ["Post"] = true,
            ["SupplierInvoiceNumber"] = $"S-{Guid.NewGuid():N}"[..12],
            ["Lines"] = new[] { new { masters.ProductId, Quantity = 10m, Rate = 10m, TaxPercentage = 0m } },
        }));
        bought.StatusCode.ShouldBe(HttpStatusCode.Created, await bought.Content.ReadAsStringAsync());
        Guid id = (await bought.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!.PurchaseInvoiceId;

        return (await client.GetFromJsonAsync<PurchaseInvoiceDetail>($"{Purchases}/{id}"))!;
    }

    private static Dictionary<string, object?> With(object extra, Dictionary<string, object?> body)
    {
        foreach (System.Reflection.PropertyInfo property in extra.GetType().GetProperties())
        {
            body[property.Name] = property.GetValue(extra);
        }

        return body;
    }

    private static async Task<VoucherDetailResponse> VoucherAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<VoucherDetailResponse>($"{Vouchers}/{id}"))!;

    private static async Task<ChequeReportLine> ChequeAsync(HttpClient client, string number) =>
        (await client.GetFromJsonAsync<ChequeRegisterResponse>(
            $"/api/v1/accounting/reports/cheque-register?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}"))!
        .Cheques.Single(cheque => cheque.ChequeNumber == number);

    private static async Task<List<OutstandingBill>> OpenBillsAsync(
        HttpClient client,
        Guid ledgerId,
        BillType type) =>
        (await client.GetFromJsonAsync<List<OutstandingBill>>(
            $"{Vouchers}/open-bills?ledgerId={ledgerId}&type={(int)type}"))!;

    private static async Task<Guid> LedgerOfKindAsync(HttpClient client, LedgerKind kind) =>
        (await client.GetFromJsonAsync<List<LedgerSummary>>("/api/v1/accounting/ledgers"))!
            .First(ledger => ledger.Kind == kind)
            .LedgerId;
}
