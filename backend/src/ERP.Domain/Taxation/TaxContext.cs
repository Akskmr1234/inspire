namespace ERP.Domain.Taxation;

/// <summary>
/// The tax conditions in force for a document, assembled from the firm's regime,
/// the document's mode, the relevant reverse-tax setting, and the place of supply.
/// </summary>
/// <param name="Regime">The firm's statutory tax system.</param>
/// <param name="Mode">How this particular document treats tax.</param>
/// <param name="AmountsIncludeTax">
/// Whether entered amounts are tax-inclusive. This is the specification's
/// "Reverse Tax Calculation" setting, which is configured separately for sales and
/// for purchase - so the caller passes whichever applies to the document at hand.
/// </param>
/// <param name="IsInterStateSupply">
/// Whether the supply crosses a state boundary, determining IGST versus
/// CGST + SGST. Derived by comparing the customer's state with the firm's.
/// Meaningless outside <see cref="TaxRegime.IndiaGst"/> and ignored there.
/// </param>
public readonly record struct TaxContext(
    TaxRegime Regime,
    DocumentTaxMode Mode,
    bool AmountsIncludeTax,
    bool IsInterStateSupply)
{
    /// <summary>A context in which no tax is charged.</summary>
    public static TaxContext Untaxed => new(TaxRegime.None, DocumentTaxMode.NonTax, false, false);

    /// <summary>The conditions a document was taxed under, read back from the heads it charged.</summary>
    /// <param name="heads">The heads on its lines.</param>
    /// <returns>Its conditions, or <c>null</c> where it charged no tax.</returns>
    /// <remarks>
    /// A document keeps the tax it was given when the firm's own changes. What comes back of a
    /// sale gives back the tax that sale charged, to the heads it charged it under, even after
    /// the firm has moved to another regime or stopped charging tax.
    /// </remarks>
    public static TaxContext? ChargedUnder(IEnumerable<TaxComponentType> heads)
    {
        ArgumentNullException.ThrowIfNull(heads);

        TaxContext? found = null;

        foreach (TaxComponentType head in heads)
        {
            switch (head)
            {
                case TaxComponentType.Vat:
                    return new TaxContext(TaxRegime.GccVat, DocumentTaxMode.Taxable, false, false);

                case TaxComponentType.Igst:
                    return new TaxContext(TaxRegime.IndiaGst, DocumentTaxMode.Taxable, false, true);

                case TaxComponentType.Cgst or TaxComponentType.Sgst:
                    found = new TaxContext(TaxRegime.IndiaGst, DocumentTaxMode.Taxable, false, false);
                    break;

                default:
                    break;
            }
        }

        return found;
    }
}
