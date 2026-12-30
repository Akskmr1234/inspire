using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using ERP.Domain.Platform;
using ERP.Domain.Purchase;
using ERP.Domain.Sales;
using ERP.Domain.Service;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace ERP.Infrastructure.Persistence;

/// <content>Holds what somebody is shown to the branches they work in.</content>
/// <remarks>
/// <para>
/// One filter per kind of record, in the one place every query passes through, so a report
/// written tomorrow is held to a branch without its author having to think of it. It applies
/// only while a question is being answered for somebody held to their branches - see
/// <see cref="ERP.Application.Abstractions.Tenancy.ITenantContext.Showing"/> - and never to
/// what the system reads to save a document.
/// </para>
/// <para>
/// A document belongs to the branch it was made in. A stock document is seen from either
/// end: by the branch that made it, and by the branches whose warehouses the goods left and
/// went to. Stock itself belongs to its warehouse. A warehouse of no branch is shared by all
/// of them, and so is a record from before its branch was kept.
/// </para>
/// </remarks>
public partial class ErpDbContext
{
    /// <summary>The filter that keeps tenants apart, and hides what has been deleted.</summary>
    public const string TenantFilter = "Tenant";

    /// <summary>The filter that shows somebody only their own branches' documents.</summary>
    public const string BranchFilter = "Branch";

    /// <summary>Gets a value indicating whether every branch's documents may be read just now.</summary>
    public bool ShowsEveryBranch => _tenantContext.Showing is null;

    /// <summary>Gets the branches whose documents may be read just now, where not all may.</summary>
    public IReadOnlyCollection<BranchId> BranchesShown => _tenantContext.Showing ?? [];

    private void ApplyBranchFilters(ModelBuilder modelBuilder)
    {
        // Documents that say their branch themselves.
        modelBuilder.Entity<Voucher>().HasQueryFilter(
            BranchFilter, voucher => ShowsEveryBranch || BranchesShown.Contains(voucher.BranchId));
        modelBuilder.Entity<SalesInvoice>().HasQueryFilter(
            BranchFilter, invoice => ShowsEveryBranch || BranchesShown.Contains(invoice.BranchId));
        modelBuilder.Entity<SalesOrder>().HasQueryFilter(
            BranchFilter, order => ShowsEveryBranch || BranchesShown.Contains(order.BranchId));
        modelBuilder.Entity<PurchaseInvoice>().HasQueryFilter(
            BranchFilter, invoice => ShowsEveryBranch || BranchesShown.Contains(invoice.BranchId));
        modelBuilder.Entity<PurchaseOrder>().HasQueryFilter(
            BranchFilter, order => ShowsEveryBranch || BranchesShown.Contains(order.BranchId));

        // What a voucher raised goes with the voucher.
        modelBuilder.Entity<Bill>().HasQueryFilter(
            BranchFilter,
            bill => ShowsEveryBranch
                || Vouchers.Any(voucher =>
                    voucher.Id == bill.OriginVoucherId && BranchesShown.Contains(voucher.BranchId)));
        modelBuilder.Entity<Cheque>().HasQueryFilter(
            BranchFilter,
            cheque => ShowsEveryBranch
                || Vouchers.Any(voucher =>
                    voucher.Id == cheque.OriginVoucherId && BranchesShown.Contains(voucher.BranchId)));

        // A change waiting for approval goes with the document it would change, which it
        // knows by a plain identifier: hence the casts.
        modelBuilder.Entity<EditRequest>().HasQueryFilter(
            BranchFilter,
            request => ShowsEveryBranch
                || SalesInvoices.Any(invoice =>
                    (Guid)(object)invoice.Id == request.DocumentId && BranchesShown.Contains(invoice.BranchId))
                || PurchaseInvoices.Any(invoice =>
                    (Guid)(object)invoice.Id == request.DocumentId && BranchesShown.Contains(invoice.BranchId))
                || Vouchers.Any(voucher =>
                    (Guid)(object)voucher.Id == request.DocumentId && BranchesShown.Contains(voucher.BranchId)));

        // Documents whose branch is stamped on them as they are saved.
        HoldToStamp(modelBuilder.Entity<JobCard>());
        HoldToStamp(modelBuilder.Entity<Rma>());
        HoldToStamp(modelBuilder.Entity<PosShift>());
        HoldToStamp(modelBuilder.Entity<PosDayClose>());

        modelBuilder.Entity<StockDocument>().HasQueryFilter(
            BranchFilter,
            document => ShowsEveryBranch
                || EF.Property<BranchId?>(document, BranchStamp.Property) == null
                || BranchesShown.Contains(EF.Property<BranchId?>(document, BranchStamp.Property)!.Value)
                || Warehouses.Any(warehouse =>
                    (warehouse.Id == document.WarehouseId || warehouse.Id == document.DestinationWarehouseId)
                    && warehouse.BranchId != null
                    && BranchesShown.Contains(warehouse.BranchId.Value)));

        // A request to move goods is the business of both ends.
        modelBuilder.Entity<StockTransferRequest>().HasQueryFilter(
            BranchFilter,
            request => ShowsEveryBranch
                || Warehouses.Any(warehouse =>
                    (warehouse.Id == request.FromWarehouseId || warehouse.Id == request.ToWarehouseId)
                    && (warehouse.BranchId == null || BranchesShown.Contains(warehouse.BranchId.Value))));

        // Stock is its warehouse's.
        modelBuilder.Entity<StockLedgerEntry>().HasQueryFilter(
            BranchFilter,
            entry => ShowsEveryBranch
                || Warehouses.Any(warehouse =>
                    warehouse.Id == entry.WarehouseId
                    && (warehouse.BranchId == null || BranchesShown.Contains(warehouse.BranchId.Value))));
        modelBuilder.Entity<StockBalance>().HasQueryFilter(
            BranchFilter,
            balance => ShowsEveryBranch
                || Warehouses.Any(warehouse =>
                    warehouse.Id == balance.WarehouseId
                    && (warehouse.BranchId == null || BranchesShown.Contains(warehouse.BranchId.Value))));
        modelBuilder.Entity<BatchBalance>().HasQueryFilter(
            BranchFilter,
            balance => ShowsEveryBranch
                || Warehouses.Any(warehouse =>
                    warehouse.Id == balance.WarehouseId
                    && (warehouse.BranchId == null || BranchesShown.Contains(warehouse.BranchId.Value))));

        // A unit in stock is where it stands; one that has gone is with the document it
        // went out on.
        modelBuilder.Entity<SerialNumber>().HasQueryFilter(
            BranchFilter,
            serial => ShowsEveryBranch
                || (serial.WarehouseId == null && serial.LastDocumentId == null)
                || (serial.WarehouseId != null
                    && Warehouses.Any(warehouse =>
                        warehouse.Id == serial.WarehouseId
                        && (warehouse.BranchId == null || BranchesShown.Contains(warehouse.BranchId.Value))))
                || (serial.WarehouseId == null
                    && StockDocuments.Any(document => document.Id == serial.LastDocumentId)));
    }

    /// <summary>Shows a kind of record to the branch stamped on it, and to everybody where there is none.</summary>
    private void HoldToStamp<TRecord>(EntityTypeBuilder<TRecord> entity)
        where TRecord : class =>
        entity.HasQueryFilter(
            BranchFilter,
            record => ShowsEveryBranch
                || EF.Property<BranchId?>(record, BranchStamp.Property) == null
                || BranchesShown.Contains(EF.Property<BranchId?>(record, BranchStamp.Property)!.Value));
}
