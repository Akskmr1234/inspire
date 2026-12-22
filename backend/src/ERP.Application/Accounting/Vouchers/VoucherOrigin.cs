namespace ERP.Application.Accounting.Vouchers;

/// <summary>The transaction that wrote a voucher, where one did.</summary>
/// <param name="Type">Its kind: Sales, SalesReturn, Purchase, PhysicalVerification, ChequeClearing...</param>
/// <param name="Id">The transaction.</param>
/// <param name="Number">Its number, as its own screen shows it.</param>
/// <param name="IsStockDocument">
/// Whether it is a stock document. The kind alone does not say: goods coming back are called a
/// sales return on the credit note and on the stock document that received them.
/// </param>
/// <param name="OwnsEntry">
/// Whether the entry is that transaction's alone to change. True of the journal behind an
/// invoice; false of the receipt taken with it, which can still be corrected as a receipt.
/// </param>
public sealed record VoucherOrigin(
    string Type,
    Guid Id,
    string Number,
    bool IsStockDocument,
    bool OwnsEntry);
