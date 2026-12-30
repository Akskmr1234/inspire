using ERP.SharedKernel.Tenancy;

namespace ERP.Application.Abstractions.Tenancy;

/// <summary>What an identifier in a request names, where that belongs to a branch.</summary>
public enum BranchRecord
{
    /// <summary>A sale or a sales return.</summary>
    Sale = 1,

    /// <summary>A purchase or a purchase return.</summary>
    Purchase,

    /// <summary>The bill a return is against: a sale's or a purchase's.</summary>
    ReturnedBill,

    /// <summary>A quotation or a sales order.</summary>
    SalesOrder,

    /// <summary>A purchase order.</summary>
    PurchaseOrder,

    /// <summary>A voucher.</summary>
    Voucher,

    /// <summary>A cheque, which is with the voucher it came in or went out on.</summary>
    Cheque,

    /// <summary>A bill, which is with the voucher that raised it.</summary>
    Bill,

    /// <summary>A change waiting for approval, which is with the document it would change.</summary>
    EditRequest,

    /// <summary>The document such a change is for: a sale, a purchase or a voucher.</summary>
    EditedDocument,

    /// <summary>A stock document, which its own branch and its warehouses' may see.</summary>
    StockDocument,

    /// <summary>A request to move goods, which is both ends' business.</summary>
    StockTransfer,

    /// <summary>The same request, for what only the branch the goods leave may do.</summary>
    StockTransferOut,

    /// <summary>The same request, for what only the branch the goods arrive in may do.</summary>
    StockTransferIn,

    /// <summary>A service job card.</summary>
    JobCard,

    /// <summary>A customer's or supplier's return under warranty.</summary>
    Rma,

    /// <summary>A cashier's shift.</summary>
    PosShift,

    /// <summary>A warehouse the request takes from, puts into or changes.</summary>
    Warehouse,

    /// <summary>
    /// A warehouse at one end of a transfer: somebody asks for goods to come to them or to
    /// go from them, so one of the two has to be theirs and not both.
    /// </summary>
    TransferWarehouse,

    /// <summary>A branch itself.</summary>
    Branch,
}

/// <summary>The branches a record belongs to.</summary>
/// <param name="Home">
/// The branch it was made in, which is where what is made from it goes, or null where it has
/// none of its own.
/// </param>
/// <param name="Owners">The branches that may change it; empty where every branch may.</param>
/// <param name="Viewers">The branches that may see it; empty where every branch may.</param>
public sealed record RecordBranches(
    BranchId? Home,
    IReadOnlyCollection<BranchId> Owners,
    IReadOnlyCollection<BranchId> Viewers)
{
    /// <summary>Describes a record that is one branch's alone, or everybody's where it has none.</summary>
    /// <param name="branch">The branch.</param>
    /// <returns>Its branches.</returns>
    public static RecordBranches Of(BranchId? branch) =>
        branch is { } one ? new(one, [one], [one]) : new(null, [], []);
}

/// <summary>Finds which branch a record belongs to.</summary>
public interface IRecordBranchReader
{
    /// <summary>Finds a record's branches.</summary>
    /// <param name="kind">What the identifier names.</param>
    /// <param name="id">The identifier.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Its branches, or null when there is no such record.</returns>
    Task<RecordBranches?> FindAsync(BranchRecord kind, Guid id, CancellationToken cancellationToken = default);
}

/// <summary>
/// A request that says itself which record it works on, where the first identifier it carries
/// does not tell: a stock document made for a warehouse, or a step of a transfer that is one
/// end's to take.
/// </summary>
public interface IBranchWork
{
    /// <summary>Gets what the record is.</summary>
    BranchRecord WorksOnKind { get; }

    /// <summary>Gets the record's identifier.</summary>
    Guid WorksOnId { get; }
}

/// <summary>
/// A request that is about the whole firm, whoever makes it: a customer's credit is one limit
/// however many branches sell to them, and the firm's themes are saved together.
/// </summary>
public interface IWholeFirm;
