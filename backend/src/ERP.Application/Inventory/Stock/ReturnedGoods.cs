using ERP.Domain.Inventory;

namespace ERP.Application.Inventory.Stock;

/// <summary>The goods on an invoice that have been returned, and the most that still may be.</summary>
/// <remarks>
/// Both sides count the same way: a customer cannot bring back more than a sale sold them, nor
/// a supplier be sent more than a purchase brought in, however many returns name it. A product
/// the invoice never carried is let through. That is a mistake worth allowing rather than a
/// reason to refuse goods somebody is holding.
/// </remarks>
internal static class ReturnedGoods
{
    /// <summary>Finds the first product a return takes past what its invoice has left.</summary>
    /// <param name="carried">What the invoice carried.</param>
    /// <param name="before">What its other returns have already taken.</param>
    /// <param name="returning">What this return takes.</param>
    /// <returns>The product and its figures, or <see langword="null"/> where all of it is there.</returns>
    internal static Excess? FindExcess(
        IEnumerable<Goods> carried,
        IEnumerable<Goods> before,
        IEnumerable<Goods> returning)
    {
        Dictionary<ProductId, decimal> sold = Total(carried);
        Dictionary<ProductId, decimal> gone = Total(before);

        foreach ((ProductId product, decimal quantity) in Total(returning))
        {
            if (sold.TryGetValue(product, out decimal most)
                && gone.GetValueOrDefault(product) + quantity > most)
            {
                return new Excess(product, most, gone.GetValueOrDefault(product));
            }
        }

        return null;
    }

    /// <summary>Finds a unit being returned that the invoice did not carry.</summary>
    /// <param name="carried">What the invoice carried.</param>
    /// <param name="returning">What this return takes.</param>
    /// <returns>The unit, or <see langword="null"/> where every one may be the invoice's own.</returns>
    /// <remarks>
    /// An invoice need not name every unit it carries, and one it left unnamed may have been
    /// given its number since. So only units past those are certain to be from elsewhere.
    /// </remarks>
    internal static Stranger? FindStranger(
        IEnumerable<Goods> carried,
        IEnumerable<Goods> returning)
    {
        ILookup<ProductId, Goods> lines = carried.ToLookup(line => line.Product);

        foreach (IGrouping<ProductId, Goods> back in returning
            .GroupBy(line => line.Product)
            .Where(back => lines.Contains(back.Key)))
        {
            HashSet<string> named = [.. lines[back.Key].SelectMany(line => line.Units)];
            List<string> others = [.. back.SelectMany(line => line.Units).Where(unit => !named.Contains(unit))];

            if (others.Count > lines[back.Key].Sum(line => line.Quantity) - named.Count)
            {
                return new Stranger(back.Key, others[0]);
            }
        }

        return null;
    }

    /// <summary>Works out which of an invoice's lines its returns took their goods from.</summary>
    /// <param name="carried">The invoice's lines.</param>
    /// <param name="returned">The lines of its returns.</param>
    /// <returns>What came off each of the invoice's lines, in the same order.</returns>
    /// <remarks>
    /// A line of a return names no line of the invoice. The units it names say which line they
    /// were on; the rest comes off the lines of the same batch, and then off any of the product.
    /// </remarks>
    internal static IReadOnlyList<Taken> Spread(
        IReadOnlyList<Goods> carried,
        IEnumerable<Goods> returned)
    {
        decimal[] taken = new decimal[carried.Count];
        List<string>[] units = [.. carried.Select(_ => new List<string>())];

        decimal Take(int line, decimal wanted)
        {
            decimal most = Math.Min(wanted, carried[line].Quantity - taken[line]);

            taken[line] += Math.Max(0m, most);

            return Math.Max(0m, most);
        }

        foreach (Goods goods in returned)
        {
            List<int> lines =
            [
                .. Enumerable.Range(0, carried.Count)
                    .Where(line => carried[line].Product == goods.Product)
                    .OrderBy(line => carried[line].Batch == goods.Batch ? 0 : 1),
            ];

            decimal left = goods.Quantity;

            foreach (string unit in goods.Units)
            {
                foreach (int line in lines.Where(line => carried[line].Units.Contains(unit)).Take(1))
                {
                    units[line].Add(unit);
                    left -= Take(line, Math.Min(1m, left));
                }
            }

            foreach (int line in lines)
            {
                left -= Take(line, left);
            }
        }

        return [.. taken.Select((quantity, line) => new Taken(quantity, units[line]))];
    }

    private static Dictionary<ProductId, decimal> Total(IEnumerable<Goods> goods) =>
        goods
            .GroupBy(line => line.Product)
            .ToDictionary(lines => lines.Key, lines => lines.Sum(line => line.Quantity));

    /// <summary>The goods on one line.</summary>
    /// <param name="Product">What they are.</param>
    /// <param name="Batch">Which batch, however the document names one.</param>
    /// <param name="Quantity">How many, in the product's stock unit.</param>
    /// <param name="Units">The units named among them.</param>
    internal sealed record Goods(
        ProductId Product,
        string? Batch,
        decimal Quantity,
        IReadOnlyList<string> Units);

    /// <summary>What returns took off one line of an invoice.</summary>
    /// <param name="Quantity">How many, in the product's stock unit.</param>
    /// <param name="Units">The units named among them.</param>
    internal sealed record Taken(decimal Quantity, IReadOnlyList<string> Units);

    /// <summary>A unit returned against an invoice it was not on.</summary>
    /// <param name="Product">What it is one of.</param>
    /// <param name="Unit">Which one.</param>
    internal sealed record Stranger(ProductId Product, string Unit);

    /// <summary>A product returned past what its invoice has left.</summary>
    /// <param name="Product">The product.</param>
    /// <param name="Carried">How many the invoice carried.</param>
    /// <param name="Before">How many of them its other returns have taken.</param>
    internal sealed record Excess(ProductId Product, decimal Carried, decimal Before)
    {
        /// <summary>Gets how many may still be returned.</summary>
        internal decimal Left => Math.Max(0m, Carried - Before);
    }
}
