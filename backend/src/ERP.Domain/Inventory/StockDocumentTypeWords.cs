using System.Text;

namespace ERP.Domain.Inventory;

/// <summary>Says a stock document's kind as somebody would: "purchase receipt", not "PurchaseReceipt".</summary>
public static class StockDocumentTypeWords
{
    /// <summary>The kind in words, for the middle of a sentence.</summary>
    /// <param name="type">The kind.</param>
    /// <returns>The words, in lower case.</returns>
    public static string InWords(this StockDocumentType type)
    {
        string name = type.ToString();
        StringBuilder words = new(name.Length + 4);

        foreach (char letter in name)
        {
            if (char.IsUpper(letter) && words.Length > 0)
            {
                words.Append(' ');
            }

            words.Append(char.ToLowerInvariant(letter));
        }

        return words.ToString();
    }

    /// <summary>The kind in words, to begin a line with.</summary>
    /// <param name="type">The kind.</param>
    /// <returns>The words, with a capital first letter.</returns>
    public static string AsHeading(this StockDocumentType type)
    {
        string words = type.InWords();

        return char.ToUpperInvariant(words[0]) + words[1..];
    }
}
