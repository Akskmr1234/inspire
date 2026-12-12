using ERP.SharedKernel.Results;

namespace ERP.Application.Platform.Firms;

/// <summary>The masters a firm can copy from another firm of the company.</summary>
/// <remarks>
/// <para>
/// Chosen one by one: a firm opened beside another often sells the same goods to some of the
/// same people, but not always to all of them, and keeps accounts of its own. What one
/// master names of another comes with it - a product's unit, category, brand and tax rate; a
/// party's account group - since a product with no unit could not be saved at all.
/// </para>
/// <para>
/// Only masters are copied, never anything that happened: no document, no stock, and no
/// opening balance, which is an amount in the other firm's books.
/// </para>
/// </remarks>
public static class CopiedMasters
{
    /// <summary>Units of measure.</summary>
    public const string Units = "units";

    /// <summary>Product categories.</summary>
    public const string Categories = "categories";

    /// <summary>Product brands.</summary>
    public const string Brands = "brands";

    /// <summary>Tax rates.</summary>
    public const string TaxRates = "taxRates";

    /// <summary>Warehouses (godowns), placed in the firm's head office.</summary>
    public const string Warehouses = "warehouses";

    /// <summary>The areas and routes parties are in.</summary>
    public const string Places = "places";

    /// <summary>Account groups.</summary>
    public const string AccountGroups = "accountGroups";

    /// <summary>
    /// The ledgers that are not parties or people - general, cash, bank, tax and charge - and
    /// which charges go on which documents.
    /// </summary>
    public const string Ledgers = "ledgers";

    /// <summary>Employees.</summary>
    public const string Employees = "employees";

    /// <summary>Customers.</summary>
    public const string Customers = "customers";

    /// <summary>Suppliers.</summary>
    public const string Suppliers = "suppliers";

    /// <summary>Agents.</summary>
    public const string Agents = "agents";

    /// <summary>Products, with their barcodes and the prices on them.</summary>
    public const string Products = "products";

    /// <summary>Bills of materials.</summary>
    public const string BillsOfMaterials = "billsOfMaterials";

    /// <summary>Gets every master that can be copied, in the order they are copied in.</summary>
    public static IReadOnlyList<string> All { get; } =
    [
        Units, Categories, Brands, TaxRates, Warehouses, Places, AccountGroups, Ledgers,
        Employees, Customers, Suppliers, Agents, Products, BillsOfMaterials,
    ];

    /// <summary>Gets what each master cannot be copied without.</summary>
    public static IReadOnlyDictionary<string, IReadOnlyList<string>> Needs { get; } =
        new Dictionary<string, IReadOnlyList<string>>(StringComparer.Ordinal)
        {
            [Products] = [Units, Categories, Brands, TaxRates],
            [BillsOfMaterials] = [Products],
            [Ledgers] = [AccountGroups],
            [Employees] = [AccountGroups],
            [Customers] = [AccountGroups],
            [Suppliers] = [AccountGroups],
            [Agents] = [AccountGroups],
        };

    /// <summary>The masters chosen, with everything they need, in the order they are copied in.</summary>
    /// <param name="chosen">The masters asked for.</param>
    /// <returns>Them and what they need, or why one cannot be copied.</returns>
    public static Result<IReadOnlyList<string>> WithNeeds(IEnumerable<string>? chosen)
    {
        HashSet<string> wanted = new(StringComparer.Ordinal);
        Stack<string> pending = new();

        foreach (string master in chosen ?? [])
        {
            if (!All.Contains(master, StringComparer.Ordinal))
            {
                return Result.Failure<IReadOnlyList<string>>(Error.Validation(
                    "Firm.UnknownMaster", $"'{master}' is not a master that can be copied."));
            }

            pending.Push(master);
        }

        while (pending.TryPop(out string? master))
        {
            if (!wanted.Add(master) || !Needs.TryGetValue(master, out IReadOnlyList<string>? needed))
            {
                continue;
            }

            foreach (string need in needed)
            {
                pending.Push(need);
            }
        }

        if (wanted.Count == 0)
        {
            return Result.Failure<IReadOnlyList<string>>(Error.Validation(
                "Firm.NoMastersChosen", "Choose at least one master to copy."));
        }

        return Result.Success<IReadOnlyList<string>>([.. All.Where(wanted.Contains)]);
    }
}

/// <summary>Masters to copy into a firm from another firm of the company.</summary>
/// <param name="FromFirmId">The firm to copy from.</param>
/// <param name="Masters">The masters, from <see cref="CopiedMasters"/>.</param>
public sealed record CopyMastersRequest(Guid FromFirmId, IReadOnlyList<string> Masters);

/// <summary>What became of one kind of record copied.</summary>
/// <param name="Records">
/// The kind: one of <see cref="CopiedMasters"/>, or <c>barcodes</c>, <c>charges</c> or
/// <c>materials</c> for the barcodes, charge settings and bill-of-materials lines copied
/// with their masters.
/// </param>
/// <param name="Copied">How many were added to the firm.</param>
/// <param name="AlreadyThere">
/// How many the firm already had - the same code, or its own Primary record - and kept as
/// it had them.
/// </param>
/// <param name="Skipped">
/// How many were left out: a barcode another product of the company already has, or a
/// record naming one that could not be copied.
/// </param>
public sealed record CopiedRecords(string Records, int Copied, int AlreadyThere, int Skipped);

/// <summary>What was copied into a firm.</summary>
/// <param name="FromFirmId">The firm copied from.</param>
/// <param name="ToFirmId">The firm copied into.</param>
/// <param name="Masters">The masters copied, with everything they needed.</param>
/// <param name="Records">What became of each kind of record.</param>
public sealed record CopyMastersResult(
    Guid FromFirmId,
    Guid ToFirmId,
    IReadOnlyList<string> Masters,
    IReadOnlyList<CopiedRecords> Records);
