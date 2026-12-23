namespace ERP.Application.Accounting.Reports;

/// <summary>What a party's account comes to in the books, whatever it is made of.</summary>
/// <param name="LedgerId">The party.</param>
/// <param name="LedgerCode">The party's ledger code.</param>
/// <param name="LedgerName">The party's name.</param>
/// <param name="Balance">
/// Their balance in the firm's base currency, from the side the report is read from: what a
/// customer owes the firm, or the firm owes a supplier, is positive.
/// </param>
public sealed record PartyBalanceRow(Guid LedgerId, string LedgerCode, string LedgerName, decimal Balance);

/// <summary>One party's place in an outstanding report.</summary>
/// <param name="LedgerId">The party.</param>
/// <param name="LedgerCode">The party's ledger code.</param>
/// <param name="LedgerName">The party's name.</param>
/// <param name="Bills">Their open bills.</param>
/// <param name="OnAccount">
/// What stands on their account without being in an open bill: an advance, goods returned
/// after they were paid for, a balance brought forward. Negative where it is in their
/// favour, so that with the bills it comes to their balance.
/// </param>
public sealed record PartyPosition(
    Guid LedgerId,
    string LedgerCode,
    string LedgerName,
    IReadOnlyList<OutstandingBillRow> Bills,
    decimal OnAccount)
{
    /// <summary>Gets everything they owe, or are owed.</summary>
    public decimal Total => Bills.Sum(bill => bill.OutstandingAmount) + OnAccount;
}

/// <summary>Puts parties' open bills and their balances together.</summary>
/// <remarks>
/// The outstanding report, the age-wise one and the dashboard all go through here, so what a
/// customer owes is one figure wherever it is read, and the one on their statement.
/// </remarks>
public static class PartyPositions
{
    /// <summary>
    /// Lists each party who owes or is owed something, in ledger-code order.
    /// </summary>
    /// <param name="bills">The open bills.</param>
    /// <param name="balances">The parties' balances on the same date.</param>
    /// <param name="baseCurrency">The currency the balances are in.</param>
    /// <returns>The parties, those whose account is settled left out.</returns>
    /// <remarks>
    /// A party billed in another currency has nothing shown on account: their bills are what
    /// they owe in that currency, and the difference from a balance in this one would be the
    /// exchange rate and not a payment.
    /// </remarks>
    public static IReadOnlyList<PartyPosition> From(
        IReadOnlyList<OutstandingBillRow> bills,
        IReadOnlyList<PartyBalanceRow> balances,
        string baseCurrency)
    {
        ArgumentNullException.ThrowIfNull(bills);
        ArgumentNullException.ThrowIfNull(balances);

        Dictionary<Guid, PartyBalanceRow> balanceOf = balances.ToDictionary(row => row.LedgerId);
        List<PartyPosition> parties = [];

        foreach (IGrouping<Guid, OutstandingBillRow> group in bills.GroupBy(row => row.LedgerId))
        {
            OutstandingBillRow first = group.First();
            bool comparable = group.All(row => string.Equals(row.Currency, baseCurrency, StringComparison.Ordinal));

            decimal onAccount = comparable && balanceOf.TryGetValue(group.Key, out PartyBalanceRow? held)
                ? held.Balance - group.Sum(row => row.OutstandingAmount)
                : 0m;

            parties.Add(new PartyPosition(
                first.LedgerId, first.LedgerCode, first.LedgerName, [.. group], onAccount));
        }

        HashSet<Guid> billed = [.. parties.Select(party => party.LedgerId)];

        parties.AddRange(balances
            .Where(row => row.Balance != 0m && !billed.Contains(row.LedgerId))
            .Select(row => new PartyPosition(row.LedgerId, row.LedgerCode, row.LedgerName, [], row.Balance)));

        return [.. parties.OrderBy(party => party.LedgerCode, StringComparer.Ordinal)];
    }
}
