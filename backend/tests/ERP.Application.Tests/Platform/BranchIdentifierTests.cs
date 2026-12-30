using System.Reflection;
using ERP.Application.Abstractions.Tenancy;
using MediatR;

namespace ERP.Application.Tests.Platform;

/// <summary>
/// Every identifier in every request is known to be a branch's or everybody's. Without that a
/// new request could change another branch's records with nobody having decided that it may.
/// </summary>
public sealed class BranchIdentifierTests
{
    /// <summary>
    /// The names of what every branch shares: accounts, masters, people, screens, and lines of
    /// a document that is named beside them.
    /// </summary>
    private static readonly HashSet<string> EveryBranchs = new(StringComparer.Ordinal)
    {
        // Accounts and the people in them.
        "AccountGroupId", "AgentLedgerId", "BankLedgerId", "BillingManLedgerId", "CustomerId", "CustomerLedgerId",
        "DriverLedgerId", "FinancialYearId", "LedgerId", "PaidFromLedgerId", "PartyLedgerId", "ReceivedIntoLedgerId",
        "SalesmanLedgerId", "SupplierId", "SupplierLedgerId", "TechnicianLedgerId",

        // Products, and everything that describes one.
        "BarcodeId", "BaseUnitId", "BatchId", "BillOfMaterialsId", "BrandId", "CategoryId", "PhotoId", "ProductId",
        "PurchaseUnitId", "SalesUnitId", "StockUnitId", "TaxSlabId", "UnitId",

        // Places, screens, users.
        "AreaId", "CountryId", "DashboardId", "MenuItemId", "ParentId", "RoleId", "RouteId", "UserId", "WidgetId",

        // A line of what the request names beside it.
        "EntryId", "LineId", "PurchaseOrderLineId", "SalesOrderLineId",

        // The other end of a transfer, which may be any branch's.
        "DestinationWarehouseId",
    };

    [Fact]
    public void Every_identifier_in_every_request_is_known_to_be_a_branchs_or_everybodys()
    {
        List<string> undecided =
        [
            .. Requests()
                .SelectMany(request => NamesIn(request, []).Select(name => (Request: request.Name, Name: name)))
                .Where(found => BranchIdentifiers.KindOf(found.Name) is null && !EveryBranchs.Contains(found.Name))
                .Select(found => $"{found.Name} in {found.Request}")
                .Distinct(StringComparer.Ordinal)
                .Order(StringComparer.Ordinal),
        ];

        undecided.ShouldBeEmpty(
            "say in BranchIdentifiers what kind of record this names, or here that every branch shares it");
    }

    [Fact]
    public void Nothing_is_said_to_be_both()
    {
        EveryBranchs.Where(name => BranchIdentifiers.KindOf(name) is not null).ShouldBeEmpty();
    }

    [Fact]
    public void Nothing_is_listed_that_no_request_carries()
    {
        HashSet<string> carried = [.. Requests().SelectMany(request => NamesIn(request, []))];

        EveryBranchs.Where(name => !carried.Contains(name)).ShouldBeEmpty();
    }

    /// <summary>Every request a person can send, those that come before a firm is chosen included.</summary>
    private static IEnumerable<Type> Requests() =>
        typeof(BranchIdentifiers).Assembly.GetTypes()
            .Where(type => type is { IsClass: true, IsAbstract: false } && typeof(IBaseRequest).IsAssignableFrom(type));

    /// <summary>The names of the identifiers a request carries, its lines' among them.</summary>
    private static IEnumerable<string> NamesIn(Type holder, HashSet<Type> seen)
    {
        if (!seen.Add(holder))
        {
            yield break;
        }

        foreach (PropertyInfo property in holder.GetProperties(BindingFlags.Public | BindingFlags.Instance))
        {
            Type held = Nullable.GetUnderlyingType(property.PropertyType) ?? property.PropertyType;

            if (held == typeof(Guid) || typeof(IEnumerable<Guid>).IsAssignableFrom(held))
            {
                yield return property.Name;
            }

            foreach (string name in PartsOf(held).SelectMany(part => NamesIn(part, seen)))
            {
                yield return name;
            }
        }
    }

    /// <summary>The pieces of a request of ours that a type is, or is a list of.</summary>
    private static IEnumerable<Type> PartsOf(Type type) =>
        (type.IsGenericType ? type.GetGenericArguments() : [type])
            .Where(part => part.IsClass && part.Assembly == typeof(BranchIdentifiers).Assembly);
}
