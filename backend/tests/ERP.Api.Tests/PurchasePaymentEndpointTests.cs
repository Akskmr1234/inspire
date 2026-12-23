using System.Net;
using System.Net.Http.Json;
using ERP.Application.Abstractions;
using ERP.Application.Accounting.Ledgers;
using ERP.Application.Accounting.Reports;
using ERP.Application.Accounting.Vouchers;
using ERP.Application.Purchase;
using ERP.Domain.Accounting;
using ERP.Domain.Purchase;

namespace ERP.Api.Tests;

/// <summary>
/// What the firm pays a supplier with a purchase, as a customer pays with a sale: in cash,
/// online or by card, in full or in part, out of the account it came from and set against
/// the purchase's own bill.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class PurchasePaymentEndpointTests
{
    private const string Purchases = "/api/v1/purchase/invoices";
    private const string Vouchers = "/api/v1/accounting/vouchers";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="PurchasePaymentEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public PurchasePaymentEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_cash_purchase_paid_in_full_is_settled_when_it_posts_and_its_payment_goes_if_it_is_cancelled()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        Guid cash = await LedgerOfKindAsync(client, LedgerKind.Cash);

        Guid id = await BuyAsync(client, masters, new
        {
            PaymentMode = PurchasePaymentMode.Cash,
            PaidInFull = true,
            PaidFromLedgerId = cash,
        });

        PurchaseInvoiceDetail detail = await DetailAsync(client, id);
        detail.PaymentMode.ShouldBe(PurchasePaymentMode.Cash);
        detail.AmountPaid.ShouldBe(100m);
        detail.PaidFromLedgerId.ShouldBe(cash);
        detail.PaymentVoucherId.ShouldNotBeNull();

        // An ordinary cash payment, in the cash book where any other would be.
        VoucherDetailResponse payment = await VoucherAsync(client, detail.PaymentVoucherId.Value);
        payment.Type.ShouldBe(VoucherType.CashPayment);
        payment.Status.ShouldBe(VoucherStatus.Posted);
        payment.TotalDebit.ShouldBe(100m);
        payment.PaymentMode.ShouldBe("Cash");
        payment.Lines.ShouldContain(line => line.LedgerId == masters.SupplierId && line.Side == EntrySide.Debit);
        payment.Lines.ShouldContain(line => line.LedgerId == cash && line.Side == EntrySide.Credit);

        // Nothing is left owing to the supplier.
        (await OutstandingAsync(client, masters.SupplierId)).ShouldBe(0m);

        // The list says how it was paid.
        PagedResult<PurchaseInvoiceSummary> page = (await client.GetFromJsonAsync<PagedResult<PurchaseInvoiceSummary>>(
            $"{Purchases}?supplierLedgerId={masters.SupplierId}"))!;
        PurchaseInvoiceSummary row = page.Items.Single(item => item.PurchaseInvoiceId == id);
        row.PaymentMode.ShouldBe(PurchasePaymentMode.Cash);
        row.AmountPaid.ShouldBe(100m);

        // Cancelling the purchase takes its payment with it rather than being refused for it.
        HttpResponseMessage cancelled = await client.PostAsJsonAsync(
            $"{Purchases}/{id}/cancel", new { Reason = "Entered twice" });
        cancelled.StatusCode.ShouldBe(HttpStatusCode.NoContent, await cancelled.Content.ReadAsStringAsync());

        (await VoucherAsync(client, detail.PaymentVoucherId.Value)).Status.ShouldBe(VoucherStatus.Cancelled);
        (await OutstandingAsync(client, masters.SupplierId)).ShouldBe(0m);
    }

    [Fact]
    public async Task An_online_part_payment_comes_out_of_the_bank_with_its_transaction_id_and_follows_an_edit()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        Guid bank = await LedgerOfKindAsync(client, LedgerKind.Bank);

        Guid id = await BuyAsync(client, masters, new
        {
            PaymentMode = PurchasePaymentMode.Online,
            AmountPaid = 60m,
            PaidFromLedgerId = bank,
            PaymentReference = "  NEFT-7781  ",
            OnlinePaymentType = "NEFT",
        });

        PurchaseInvoiceDetail detail = await DetailAsync(client, id);
        detail.PaymentMode.ShouldBe(PurchasePaymentMode.Online);
        detail.PaymentReference.ShouldBe("NEFT-7781");
        detail.OnlinePaymentType.ShouldBe("NEFT");

        // The list names the kind of online payment too, as the sales list does.
        PagedResult<PurchaseInvoiceSummary> page = (await client.GetFromJsonAsync<PagedResult<PurchaseInvoiceSummary>>(
            $"{Purchases}?supplierLedgerId={masters.SupplierId}"))!;
        page.Items.Single(item => item.PurchaseInvoiceId == id).OnlinePaymentType.ShouldBe("NEFT");

        VoucherDetailResponse payment = await VoucherAsync(client, detail.PaymentVoucherId!.Value);
        payment.Type.ShouldBe(VoucherType.BankPayment);
        payment.ReferenceNumber.ShouldBe("NEFT-7781");
        payment.PaymentMode.ShouldBe("Online");

        // Paid sixty of a hundred: forty is still owed.
        (await OutstandingAsync(client, masters.SupplierId)).ShouldBe(40m);

        // Corrected to twelve units, paid in full: the first payment is cancelled and the
        // corrected purchase raises its own.
        HttpResponseMessage edited = await client.PutAsJsonAsync($"{Purchases}/{id}", new
        {
            Date = Today,
            SupplierLedgerId = masters.SupplierId,
            WarehouseId = masters.WarehouseId,
            SupplierInvoiceNumber = detail.SupplierInvoiceNumber,
            Lines = new[] { new { masters.ProductId, Quantity = 12m, Rate = 10m, TaxPercentage = 0m } },
            PaymentMode = PurchasePaymentMode.Online,
            PaidInFull = true,
            PaidFromLedgerId = bank,
            PaymentReference = "NEFT-7782",
            Reason = "Twelve came",
        });
        edited.StatusCode.ShouldBe(HttpStatusCode.OK, await edited.Content.ReadAsStringAsync());

        PurchaseInvoiceDetail corrected = await DetailAsync(client, id);
        corrected.Header.Status.ShouldBe(PurchaseInvoiceStatus.Posted);
        corrected.AmountPaid.ShouldBe(120m);
        corrected.PaymentVoucherId.ShouldNotBeNull();
        corrected.PaymentVoucherId.ShouldNotBe(detail.PaymentVoucherId);

        (await VoucherAsync(client, detail.PaymentVoucherId.Value)).Status.ShouldBe(VoucherStatus.Cancelled);
        (await OutstandingAsync(client, masters.SupplierId)).ShouldBe(0m);
    }

    [Fact]
    public async Task A_payment_must_fit_the_bill_and_come_out_of_a_cash_or_bank_account()
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync();
        TestMasters masters = await TestMasters.ArrangeAsync(client);
        Guid cash = await LedgerOfKindAsync(client, LedgerKind.Cash);

        // More than the bill is refused when the purchase posts.
        Guid tooMuch = await DraftAsync(client, masters, new
        {
            PaymentMode = PurchasePaymentMode.Cash,
            AmountPaid = 150m,
            PaidFromLedgerId = cash,
        });
        (await client.PostAsJsonAsync($"{Purchases}/{tooMuch}/post", new { }))
            .StatusCode.ShouldBe(HttpStatusCode.UnprocessableEntity);

        // Somewhere the money came from is required.
        (await client.PostAsJsonAsync(Purchases, Purchase(masters, new
        {
            PaymentMode = PurchasePaymentMode.Cash,
            AmountPaid = 100m,
        }))).StatusCode.ShouldBe(HttpStatusCode.BadRequest);

        // And it is a cash or bank account, not the supplier's own.
        (await client.PostAsJsonAsync(Purchases, Purchase(masters, new
        {
            PaymentMode = PurchasePaymentMode.Cash,
            AmountPaid = 100m,
            PaidFromLedgerId = masters.SupplierId,
        }))).StatusCode.ShouldBe(HttpStatusCode.BadRequest);

        // A purchase on account pays nothing and raises no payment.
        Guid credit = await BuyAsync(client, masters, new { PaymentMode = PurchasePaymentMode.Credit });
        (await DetailAsync(client, credit)).PaymentVoucherId.ShouldBeNull();
        (await OutstandingAsync(client, masters.SupplierId)).ShouldBe(100m);
    }

    private static Dictionary<string, object?> Purchase(TestMasters masters, object extra)
    {
        Dictionary<string, object?> body = new(StringComparer.Ordinal)
        {
            ["Date"] = Today,
            ["SupplierLedgerId"] = masters.SupplierId,
            ["WarehouseId"] = masters.WarehouseId,
            ["Kind"] = 1,
            ["SupplierInvoiceNumber"] = $"S-{Guid.NewGuid():N}"[..12],
            ["Lines"] = new[] { new { masters.ProductId, Quantity = 10m, Rate = 10m, TaxPercentage = 0m } },
        };

        foreach (System.Reflection.PropertyInfo property in extra.GetType().GetProperties())
        {
            body[property.Name] = property.GetValue(extra);
        }

        return body;
    }

    private static async Task<Guid> DraftAsync(HttpClient client, TestMasters masters, object extra)
    {
        HttpResponseMessage created = await client.PostAsJsonAsync(Purchases, Purchase(masters, extra));
        created.StatusCode.ShouldBe(HttpStatusCode.Created, await created.Content.ReadAsStringAsync());
        return (await created.Content.ReadFromJsonAsync<PurchaseInvoiceResponse>())!.PurchaseInvoiceId;
    }

    private static async Task<Guid> BuyAsync(HttpClient client, TestMasters masters, object extra)
    {
        Guid id = await DraftAsync(client, masters, extra);
        HttpResponseMessage posted = await client.PostAsJsonAsync($"{Purchases}/{id}/post", new { });
        posted.StatusCode.ShouldBe(HttpStatusCode.OK, await posted.Content.ReadAsStringAsync());
        return id;
    }

    private static async Task<PurchaseInvoiceDetail> DetailAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<PurchaseInvoiceDetail>($"{Purchases}/{id}"))!;

    private static async Task<VoucherDetailResponse> VoucherAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<VoucherDetailResponse>($"{Vouchers}/{id}"))!;

    private static async Task<Guid> LedgerOfKindAsync(HttpClient client, LedgerKind kind) =>
        (await client.GetFromJsonAsync<List<LedgerSummary>>("/api/v1/accounting/ledgers"))!
            .First(ledger => ledger.Kind == kind)
            .LedgerId;

    private static async Task<decimal> OutstandingAsync(HttpClient client, Guid supplierId) =>
        (await client.GetFromJsonAsync<CreditStatus>(
            $"/api/v1/accounting/ledgers/{supplierId}/credit-status"))!.Outstanding;
}
