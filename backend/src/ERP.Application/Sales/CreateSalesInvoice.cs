using ERP.Application.Abstractions.Messaging;
using ERP.Domain.Accounting;
using ERP.Domain.Sales;
using FluentValidation;

namespace ERP.Application.Sales;

/// <summary>One product on an invoice being entered.</summary>
/// <param name="ProductId">The product sold.</param>
/// <param name="Quantity">How many are charged for, in the unit named.</param>
/// <param name="Rate">What one of them goes for.</param>
/// <param name="TaxPercentage">
/// The rate tax is charged at. Supplied per line rather than read from the product master,
/// which carries no tax rate - see the note in the README.
/// </param>
/// <param name="UnitId">The unit the quantity is in. Defaults to the product's stock unit.</param>
/// <param name="Discount">What comes off the line before tax.</param>
/// <param name="BatchId">The batch sold, where the product is batched.</param>
/// <param name="BatchNumber">The same batch by its number, for a caller that has not got its id.</param>
/// <param name="SerialNumbers">The units sold, where the product is serialised.</param>
/// <param name="FreeQuantity">
/// How many go with them for nothing, in the same unit. They leave stock with the rest,
/// and a line may be free altogether.
/// </param>
public sealed record SalesInvoiceLineInput(
    Guid ProductId,
    decimal Quantity,
    decimal Rate,
    decimal TaxPercentage = 0m,
    Guid? UnitId = null,
    decimal Discount = 0m,
    Guid? BatchId = null,
    string? BatchNumber = null,
    IReadOnlyList<string>? SerialNumbers = null,
    decimal FreeQuantity = 0m);

/// <summary>One charge carried beside the goods.</summary>
/// <param name="LedgerId">The account it posts to, from the firm's charge matrix.</param>
/// <param name="Amount">What it comes to. Always positive; the matrix decides the sign.</param>
public sealed record SalesInvoiceChargeInput(Guid LedgerId, decimal Amount);

/// <summary>Enters a sales invoice as a draft.</summary>
/// <param name="Date">The invoice date.</param>
/// <param name="CustomerLedgerId">The customer billed.</param>
/// <param name="WarehouseId">The warehouse the goods will leave.</param>
/// <param name="Lines">What is being sold.</param>
/// <param name="Charges">Freight, packing, a discount - whatever the document carries.</param>
/// <param name="Mode">The tax mode. Defaults from the firm's regime.</param>
/// <param name="ReferenceNumber">The customer's own reference.</param>
/// <param name="Narration">What is printed on the invoice.</param>
/// <param name="Kind">Whether goods are going out or coming back. A sale unless stated.</param>
/// <param name="ReturnsInvoiceId">
/// The invoice a return is against. Optional, which is the business's answer of
/// 2026-08-12: goods turn up without their paperwork, and a counter that could not record
/// them would be a counter that turns customers away. Naming it is what lets the credit
/// find the debt, and what lets the goods come back at the cost they left at.
/// </param>
/// <param name="PaymentMode">Paid in cash at the counter, or on credit. Credit unless stated.</param>
/// <param name="SalesmanLedgerId">The employee who made the sale.</param>
/// <param name="BillingManLedgerId">The employee who billed it.</param>
/// <param name="Post">
/// Post it as soon as it is saved, in the same transaction, so a sale the books refuse
/// leaves no draft behind. Ignored on a correction, which says so itself.
/// </param>
/// <param name="AmountReceived">
/// What the customer paid with the sale. Posting raises the receipt for it against the
/// sale's own bill. Zero, the default, leaves the whole of it on account. On a return it is
/// what was handed back, and posting raises the payment for it.
/// </param>
/// <param name="ReceivedIntoLedgerId">
/// The cash or bank account the payment went into, or a refund came out of. Required when
/// anything was paid.
/// </param>
/// <param name="PaymentReference">The payment's own reference: an online transaction ID.</param>
/// <param name="PaidInFull">
/// The customer paid the whole bill, whatever it comes to once rounded: the amount received
/// is taken from the invoice's own total rather than from <paramref name="AmountReceived"/>.
/// A counter's figure can differ from the rounded total by a fraction, and a payment in
/// full refused for being a fils over the bill is a sale the counter cannot make.
/// </param>
/// <param name="BillingName">
/// The name the invoice is made out to: the walk-in customer's, typed at the counter, on a
/// sale to the firm's Primary customer.
/// </param>
/// <param name="OnlinePaymentType">How an online payment was made: Google Pay, PhonePe, Talabat.</param>
/// <param name="RoundTo">
/// The unit the total is rounded to - 0.25, 1, 5 - as the firm's settings say. Zero, the
/// default, rounds to the currency's own precision alone.
/// </param>
/// <param name="BillingMobile">A walk-in customer's mobile number, typed at the counter.</param>
/// <param name="BillingAddress">A walk-in customer's address, typed at the counter.</param>
/// <param name="AreaId">The area the sale was made in, for reports by area.</param>
/// <param name="RouteId">The route the sale was made on, for reports by route.</param>
/// <param name="DriverLedgerId">The employee who drove the goods out, where the firm records it.</param>
/// <param name="AgentLedgerId">The agent who brought the sale in, where the firm records it.</param>
/// <param name="SalesOrderId">
/// The order the sale was loaded from. What the sale carries comes off what the order still
/// has outstanding. Ignored on a correction, which keeps the order the sale already names.
/// </param>
/// <param name="DeliveryNoteId">
/// The delivery note the sale was loaded from. The goods went with the note, so posting bills
/// them and moves nothing. Ignored on a correction, as the order is.
/// </param>
/// <remarks>
/// A draft, and only a draft. Nothing moves until it is posted, which is a command of its
/// own - so an invoice can be corrected while it is being typed, and a mistake found at
/// the counter costs a correction rather than a cancellation and a credit note.
/// </remarks>
public sealed record CreateSalesInvoiceCommand(
    DateOnly Date,
    Guid CustomerLedgerId,
    Guid WarehouseId,
    IReadOnlyList<SalesInvoiceLineInput> Lines,
    IReadOnlyList<SalesInvoiceChargeInput>? Charges = null,
    TaxMode? Mode = null,
    string? ReferenceNumber = null,
    string? Narration = null,
    SalesDocumentKind Kind = SalesDocumentKind.Invoice,
    Guid? ReturnsInvoiceId = null,
    SalesPaymentMode PaymentMode = SalesPaymentMode.Credit,
    Guid? SalesmanLedgerId = null,
    Guid? BillingManLedgerId = null,
    bool Post = false,
    decimal AmountReceived = 0m,
    Guid? ReceivedIntoLedgerId = null,
    string? PaymentReference = null,
    bool PaidInFull = false,
    string? BillingName = null,
    string? OnlinePaymentType = null,
    decimal RoundTo = 0m,
    string? BillingMobile = null,
    string? BillingAddress = null,
    Guid? AreaId = null,
    Guid? RouteId = null,
    Guid? DriverLedgerId = null,
    Guid? AgentLedgerId = null,
    Guid? SalesOrderId = null,
    Guid? DeliveryNoteId = null) : ICommand<SalesInvoiceResponse>, ITransactional;

/// <summary>An invoice as it now stands.</summary>
/// <param name="SalesInvoiceId">The invoice.</param>
/// <param name="Number">The number its series issued.</param>
/// <param name="Status">Where it stands.</param>
/// <param name="Taxable">The goods, net of line discounts and before tax.</param>
/// <param name="Tax">The tax on them.</param>
/// <param name="ChargeTotal">What the charges add, net of what they deduct.</param>
/// <param name="RoundingDifference">What rounding the total to the currency moved it by.</param>
/// <param name="Total">What the customer owes.</param>
public sealed record SalesInvoiceResponse(
    Guid SalesInvoiceId,
    string Number,
    SalesInvoiceStatus Status,
    decimal Taxable,
    decimal Tax,
    decimal ChargeTotal,
    decimal RoundingDifference,
    decimal Total);

/// <summary>Validates <see cref="CreateSalesInvoiceCommand"/>.</summary>
/// <remarks>
/// Shape only. Whether the customer is a customer, whether the warehouse belongs to this
/// firm and whether the goods exist are all questions for the aggregates that own them -
/// this catches the ones answerable without reading anything.
/// </remarks>
public sealed class CreateSalesInvoiceCommandValidator
    : AbstractValidator<CreateSalesInvoiceCommand>
{
    /// <summary>Initialises a new instance of the <see cref="CreateSalesInvoiceCommandValidator"/> class.</summary>
    public CreateSalesInvoiceCommandValidator()
    {
        RuleFor(c => c.Date)
            .NotEqual(default(DateOnly))
            .WithMessage("An invoice date is required.");

        RuleFor(c => c.CustomerLedgerId)
            .NotEqual(Guid.Empty)
            .WithMessage("An invoice must name the customer it is billed to.");

        RuleFor(c => c.WarehouseId)
            .NotEqual(Guid.Empty)
            .WithMessage("An invoice must name the warehouse its goods leave.");

        RuleFor(c => c.Mode!.Value).IsInEnum().When(c => c.Mode is not null);
        RuleFor(c => c.PaymentMode).IsInEnum();

        RuleFor(c => c.AmountReceived)
            .GreaterThanOrEqualTo(0m)
            .WithMessage("An amount received cannot be negative.");

        RuleFor(c => c.ReceivedIntoLedgerId)
            .NotNull()
            .When(c => c.AmountReceived > 0m || c.PaidInFull)
            .WithMessage("Say which cash or bank account the payment went into.");

        RuleFor(c => c.PaymentReference)
            .MaximumLength(SalesInvoice.MaximumPaymentReferenceLength);

        RuleFor(c => c.BillingName)
            .MaximumLength(SalesInvoice.MaximumBillingNameLength);

        RuleFor(c => c.BillingMobile)
            .MaximumLength(SalesInvoice.MaximumBillingMobileLength);

        RuleFor(c => c.BillingAddress)
            .MaximumLength(SalesInvoice.MaximumBillingAddressLength);

        RuleFor(c => c.OnlinePaymentType)
            .MaximumLength(SalesInvoice.MaximumOnlinePaymentTypeLength);

        RuleFor(c => c.RoundTo)
            .InclusiveBetween(0m, SalesInvoice.MaximumRoundTo)
            .WithMessage($"A total is rounded to a unit from 0 to {SalesInvoice.MaximumRoundTo:0}.");

        RuleFor(c => c.SalesOrderId)
            .Null()
            .When(c => c.Kind == SalesDocumentKind.Return)
            .WithMessage("A return is not raised from an order.");

        RuleFor(c => c.DeliveryNoteId)
            .Null()
            .When(c => c.Kind == SalesDocumentKind.Return)
            .WithMessage("A return brings goods back; it cannot bill a delivery note.");

        RuleFor(c => c.Lines)
            .NotEmpty()
            .WithMessage("An invoice needs at least one line.");

        RuleForEach(c => c.Lines).ChildRules(line =>
        {
            line.RuleFor(l => l.ProductId)
                .NotEqual(Guid.Empty)
                .WithMessage("Each line must name a product.");

            line.RuleFor(l => l.Quantity)
                .Must((l, quantity) => quantity >= 0m && quantity + l.FreeQuantity > 0m)
                .WithMessage("A sales line must be for a positive quantity.");

            line.RuleFor(l => l.FreeQuantity)
                .GreaterThanOrEqualTo(0m)
                .WithMessage("A free quantity cannot be negative.");

            line.RuleFor(l => l.Rate)
                .GreaterThanOrEqualTo(0m)
                .WithMessage("A rate cannot be negative.");

            line.RuleFor(l => l.Discount)
                .GreaterThanOrEqualTo(0m)
                .WithMessage("A discount cannot be negative.");

            line.RuleFor(l => l.TaxPercentage)
                .InclusiveBetween(0m, 100m)
                .WithMessage("A tax rate runs from 0 to 100 per cent.");
        });

        RuleForEach(c => c.Charges).ChildRules(charge =>
        {
            charge.RuleFor(c => c.LedgerId)
                .NotEqual(Guid.Empty)
                .WithMessage("Each charge must name the account it posts to.");

            charge.RuleFor(c => c.Amount)
                .GreaterThan(0m)
                .WithMessage(
                    "A charge is entered as a positive amount; whether it adds or deducts "
                    + "is decided by the charge itself.");
        });
    }
}

/// <summary>Corrects an invoice, keeping its number.</summary>
/// <param name="SalesInvoiceId">The invoice.</param>
/// <param name="Changes">The invoice as it should be: header, lines and charges, in full.</param>
/// <param name="Post">
/// Whether to post it once corrected. An invoice that was posted is always posted again -
/// an edit does not quietly take a sale out of the books - so this matters only for a draft.
/// </param>
/// <param name="Reason">
/// Why a posted invoice was changed, written onto the issue and journal it replaces.
/// </param>
/// <remarks>
/// A draft is simply rewritten. A posted invoice is reopened first - its issue, bill and
/// journal cancelled and kept as the record that it was posted once - then rewritten and
/// posted again, all in one transaction: the customer's copy keeps its number, and the
/// books never see a moment with the sale half-undone. Refused, as cancelling is, once the
/// customer has paid against it.
/// </remarks>
public sealed record UpdateSalesInvoiceCommand(
    Guid SalesInvoiceId,
    CreateSalesInvoiceCommand Changes,
    bool Post = false,
    string? Reason = null) : ICommand<SalesInvoiceResponse>, ITransactional;

/// <summary>Validates <see cref="UpdateSalesInvoiceCommand"/>.</summary>
public sealed class UpdateSalesInvoiceCommandValidator
    : AbstractValidator<UpdateSalesInvoiceCommand>
{
    /// <summary>Initialises a new instance of the <see cref="UpdateSalesInvoiceCommandValidator"/> class.</summary>
    public UpdateSalesInvoiceCommandValidator()
    {
        RuleFor(c => c.SalesInvoiceId).NotEqual(Guid.Empty);
        RuleFor(c => c.Changes).NotNull().SetValidator(new CreateSalesInvoiceCommandValidator());
        RuleFor(c => c.Reason).MaximumLength(400);
    }
}
