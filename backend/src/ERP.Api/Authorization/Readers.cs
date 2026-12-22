namespace ERP.Api.Authorization;

/// <summary>
/// Who may read the records that other work is keyed from and filtered by, as one set of
/// rights for each.
/// </summary>
/// <remarks>
/// <para>
/// A product, a godown or a customer is kept on a screen of its own, under a right of its
/// own - and is also what a sale is keyed from, what a delivery note names and what a stock
/// report is narrowed by. Asking for the master's own right alone left a store keeper unable
/// to name the supplier on a receipt note, and an accountant with stock reports whose filters
/// were empty.
/// </para>
/// <para>
/// So whoever may work with the documents or read the reports may read what they need for it.
/// Changing any of it stays under its own right, and what a reader is not to see - what goods
/// cost, a customer's credit terms - is left out of the answer.
/// </para>
/// </remarks>
internal static class Readers
{
    /// <summary>Whoever keeps the product master.</summary>
    internal const string Products =
        "inventory:product:view|" + Documents + "|" + Reports;

    /// <summary>Whoever keeps categories and brands, or picks and reports products by them.</summary>
    internal const string Categories = "inventory:category:view|" + Products;

    /// <summary>Whoever keeps units, or enters quantities in them.</summary>
    internal const string Units = "inventory:unit:view|" + Products;

    /// <summary>Whoever keeps warehouses, or moves goods in and out of them.</summary>
    internal const string Warehouses = "inventory:warehouse:view|" + Products + "|" + Defaults;

    /// <summary>
    /// Whoever keeps the ledgers, or names one: the account a payment goes into, a bill's
    /// salesman, a statement's ledger. The list carries names and no balances.
    /// </summary>
    internal const string Ledgers =
        "accounting:ledger:view|accounting:voucher:view|accounting:cheque:edit|" + Documents + "|" + Reports + "|" + Defaults;

    /// <summary>Whoever keeps customers, or writes and reads what is sold to them.</summary>
    internal const string Customers =
        "sales:customer:view|" + Sales + "|" + Service + "|sales:report:view|accounting:report:view|" + Defaults;

    /// <summary>Whoever keeps suppliers, or writes and reads what is bought from them.</summary>
    internal const string Suppliers =
        "purchase:supplier:view|" + Purchases + "|purchase:report:view|accounting:report:view|" + Defaults;

    /// <summary>Whoever keeps bills of materials, or produces from them.</summary>
    internal const string BillsOfMaterials = "manufacturing:bom:view|manufacturing:production:view";

    /// <summary>Whoever reads any stock document.</summary>
    internal const string StockDocuments =
        "inventory:stock-adjustment:view|sales:delivery-note:view|purchase:goods-receipt:view|manufacturing:production:view";

    private const string Sales =
        "sales:quotation:view|sales:order:view|sales:delivery-note:view|sales:invoice:view|sales:return:view|sales:pos:view";

    private const string Purchases =
        "purchase:order:view|purchase:goods-receipt:view|purchase:invoice:view|purchase:return:view";

    private const string Service = "service:job-card:view|service:rma:view";

    private const string Stock =
        "inventory:stock-adjustment:view|inventory:stock-transfer:view|" + BillsOfMaterials;

    private const string Documents = Sales + "|" + Purchases + "|" + Service + "|" + Stock;

    /// <summary>Whoever chooses what a new document starts with.</summary>
    private const string Defaults = "platform:setting:edit";

    private const string Reports =
        "inventory:report:view|sales:report:view|purchase:report:view|accounting:report:view";
}
