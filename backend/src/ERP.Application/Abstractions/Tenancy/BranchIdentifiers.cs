using System.Collections;
using System.Collections.Concurrent;
using System.Reflection;

namespace ERP.Application.Abstractions.Tenancy;

/// <summary>An identifier in a request, and what it names.</summary>
/// <param name="Kind">What it names.</param>
/// <param name="Id">The identifier.</param>
/// <param name="IsSubject">Whether the request is about this record, rather than only mentioning it.</param>
internal sealed record NamedRecord(BranchRecord Kind, Guid Id, bool IsSubject);

/// <summary>Picks out of a request the identifiers of what belongs to a branch.</summary>
/// <remarks>
/// <para>
/// By the name each one goes by, which is the same everywhere: a <c>SalesInvoiceId</c> is a
/// sale in whatever request it turns up. So a request written tomorrow is held to branches
/// without anybody having to say so, and a name nobody has placed yet fails the test that
/// goes through every request there is.
/// </para>
/// </remarks>
public static class BranchIdentifiers
{
    /// <summary>What belongs to a branch, by the name its identifier goes by.</summary>
    private static readonly Dictionary<string, BranchRecord> Kinds = new(StringComparer.Ordinal)
    {
        ["SalesInvoiceId"] = BranchRecord.Sale,
        ["PurchaseInvoiceId"] = BranchRecord.Purchase,
        ["ReturnsInvoiceId"] = BranchRecord.ReturnedBill,
        ["SalesOrderId"] = BranchRecord.SalesOrder,
        ["PurchaseOrderId"] = BranchRecord.PurchaseOrder,
        ["VoucherId"] = BranchRecord.Voucher,
        ["ReversalVoucherId"] = BranchRecord.Voucher,
        ["ClearingVoucherId"] = BranchRecord.Voucher,
        ["ChequeId"] = BranchRecord.Cheque,
        ["BillId"] = BranchRecord.Bill,
        ["EditRequestId"] = BranchRecord.EditRequest,
        ["DocumentId"] = BranchRecord.EditedDocument,
        ["StockDocumentId"] = BranchRecord.StockDocument,
        ["DeliveryNoteId"] = BranchRecord.StockDocument,
        ["ReceiptNoteId"] = BranchRecord.StockDocument,
        ["StockTransferRequestId"] = BranchRecord.StockTransfer,
        ["JobCardId"] = BranchRecord.JobCard,
        ["RmaId"] = BranchRecord.Rma,
        ["ShiftId"] = BranchRecord.PosShift,
        ["WarehouseId"] = BranchRecord.Warehouse,
        ["StockWarehouseId"] = BranchRecord.Warehouse,
        ["FromWarehouseId"] = BranchRecord.TransferWarehouse,
        ["ToWarehouseId"] = BranchRecord.TransferWarehouse,
        ["BranchId"] = BranchRecord.Branch,

        // One of the small masters, by a request that serves them all. Only a warehouse
        // among them belongs to a branch, and nothing else is found by looking for one.
        ["Id"] = BranchRecord.Warehouse,
    };

    private static readonly ConcurrentDictionary<Type, PropertyInfo[]> Carriers = new();

    /// <summary>Gets what an identifier of this name belongs to, if it belongs to a branch at all.</summary>
    /// <param name="name">The property's name.</param>
    /// <returns>What it names, or null when it is every branch's.</returns>
    public static BranchRecord? KindOf(string name) =>
        Kinds.TryGetValue(name, out BranchRecord kind) ? kind : null;

    /// <summary>Picks out the identifiers a request carries, its lines' among them.</summary>
    /// <param name="request">The request.</param>
    /// <returns>What it names, in the order it names it.</returns>
    internal static IReadOnlyList<NamedRecord> In(object request)
    {
        List<NamedRecord> found = [];
        Collect(request, isRequest: true, found);

        return found;
    }

    private static void Collect(object holder, bool isRequest, List<NamedRecord> found)
    {
        foreach (PropertyInfo property in Carriers.GetOrAdd(holder.GetType(), CarriersOf))
        {
            switch (property.GetValue(holder))
            {
                case null:
                    break;

                case Guid id when KindOf(property.Name) is { } kind && id != Guid.Empty:
                    // What a request is about it always names, first, and by a name of its
                    // own; what may be left out is only mentioned.
                    bool subject = isRequest
                        && property.PropertyType == typeof(Guid)
                        && kind is not (BranchRecord.Warehouse or BranchRecord.TransferWarehouse or BranchRecord.Branch)
                        && !found.Exists(named => named.IsSubject);

                    if (!found.Exists(named => named.Id == id && named.Kind == kind))
                    {
                        found.Add(new NamedRecord(kind, id, subject));
                    }

                    break;

                case Guid:
                    break;

                case IEnumerable many:
                    foreach (object? item in many)
                    {
                        if (item is not null and not Guid)
                        {
                            Collect(item, isRequest: false, found);
                        }
                    }

                    break;

                case { } part:
                    Collect(part, isRequest: false, found);
                    break;
            }
        }
    }

    /// <summary>The properties of a type that are identifiers, or could hold something with one.</summary>
    private static PropertyInfo[] CarriersOf(Type type) =>
    [
        .. type.GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Where(property => property.GetIndexParameters().Length == 0 && Carries(property.PropertyType)),
    ];

    private static bool Carries(Type type)
    {
        Type held = Nullable.GetUnderlyingType(type) ?? type;

        if (held == typeof(Guid))
        {
            return true;
        }

        if (held.IsGenericType && typeof(IEnumerable).IsAssignableFrom(held))
        {
            return Array.Exists(held.GetGenericArguments(), IsPart);
        }

        return IsPart(held);
    }

    /// <summary>Whether a type is a piece of a request of ours, rather than a value.</summary>
    private static bool IsPart(Type type) =>
        type.IsClass && type.Assembly == typeof(BranchIdentifiers).Assembly;
}
