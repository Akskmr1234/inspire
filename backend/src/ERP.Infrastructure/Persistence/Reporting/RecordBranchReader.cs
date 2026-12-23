using ERP.Application.Abstractions.Tenancy;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using ERP.Domain.Platform;
using ERP.Domain.Purchase;
using ERP.Domain.Sales;
using ERP.Domain.Service;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence.Reporting;

/// <summary>Reads which branch a record belongs to.</summary>
/// <remarks>
/// The same rules as the filters in <see cref="ErpDbContext"/> show records by, asked of one
/// record: what the filter hides from a list is what is refused here when it is named.
/// </remarks>
public sealed class RecordBranchReader : IRecordBranchReader
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="RecordBranchReader"/> class.</summary>
    /// <param name="context">The database context.</param>
    public RecordBranchReader(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public async Task<RecordBranches?> FindAsync(
        BranchRecord kind,
        Guid id,
        CancellationToken cancellationToken = default) => kind switch
        {
            BranchRecord.Sale => Named(await SaleAsync(id, cancellationToken)),
            BranchRecord.Purchase => Named(await PurchaseAsync(id, cancellationToken)),
            BranchRecord.ReturnedBill => Named(
                await SaleAsync(id, cancellationToken) ?? await PurchaseAsync(id, cancellationToken)),
            BranchRecord.SalesOrder => Named(await _context.SalesOrders
                .Where(order => order.Id == SalesOrderId.From(id))
                .Select(order => (BranchId?)order.BranchId)
                .FirstOrDefaultAsync(cancellationToken)),
            BranchRecord.PurchaseOrder => Named(await _context.PurchaseOrders
                .Where(order => order.Id == PurchaseOrderId.From(id))
                .Select(order => (BranchId?)order.BranchId)
                .FirstOrDefaultAsync(cancellationToken)),
            BranchRecord.Voucher => Named(await VoucherAsync(VoucherId.From(id), cancellationToken)),
            BranchRecord.Cheque => Named(await RaisedByAsync(
                _context.Cheques
                    .Where(cheque => cheque.Id == ChequeId.From(id))
                    .Select(cheque => cheque.OriginVoucherId),
                cancellationToken)),
            BranchRecord.Bill => Named(await RaisedByAsync(
                _context.Bills
                    .Where(bill => bill.Id == BillId.From(id))
                    .Select(bill => bill.OriginVoucherId),
                cancellationToken)),
            BranchRecord.EditRequest => await EditRequestAsync(id, cancellationToken),
            BranchRecord.EditedDocument => Named(await EditedAsync(id, cancellationToken)),
            BranchRecord.StockDocument => await StockDocumentAsync(id, cancellationToken),
            BranchRecord.StockTransfer or BranchRecord.StockTransferOut or BranchRecord.StockTransferIn =>
                await TransferAsync(kind, id, cancellationToken),
            BranchRecord.JobCard => await StampedAsync(
                _context.JobCards.Where(card => card.Id == JobCardId.From(id)), cancellationToken),
            BranchRecord.Rma => await StampedAsync(
                _context.Rmas.Where(rma => rma.Id == RmaId.From(id)), cancellationToken),
            BranchRecord.PosShift => await StampedAsync(
                _context.PosShifts.Where(shift => shift.Id == PosShiftId.From(id)), cancellationToken),
            BranchRecord.Warehouse or BranchRecord.TransferWarehouse => await _context.Warehouses
                .Where(warehouse => warehouse.Id == WarehouseId.From(id))
                .Select(warehouse => new { warehouse.BranchId })
                .FirstOrDefaultAsync(cancellationToken) is { } warehouse
                    ? RecordBranches.Of(warehouse.BranchId)
                    : null,
            BranchRecord.Branch => RecordBranches.Of(BranchId.From(id)),
            _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, "No such kind of record."),
        };

    /// <summary>The branch of a record that always has one, or null where there is no such record.</summary>
    private static RecordBranches? Named(BranchId? branch) => branch is null ? null : RecordBranches.Of(branch);

    /// <summary>The branch stamped on a record, or everybody's where it has none.</summary>
    private static async Task<RecordBranches?> StampedAsync<TRecord>(
        IQueryable<TRecord> records,
        CancellationToken cancellationToken)
        where TRecord : class =>
        await records
            .Select(record => new { Branch = EF.Property<BranchId?>(record, BranchStamp.Property) })
            .FirstOrDefaultAsync(cancellationToken) is { } found
                ? RecordBranches.Of(found.Branch)
                : null;

    private Task<BranchId?> SaleAsync(Guid id, CancellationToken cancellationToken) =>
        _context.SalesInvoices
            .Where(invoice => invoice.Id == SalesInvoiceId.From(id))
            .Select(invoice => (BranchId?)invoice.BranchId)
            .FirstOrDefaultAsync(cancellationToken);

    private Task<BranchId?> PurchaseAsync(Guid id, CancellationToken cancellationToken) =>
        _context.PurchaseInvoices
            .Where(invoice => invoice.Id == PurchaseInvoiceId.From(id))
            .Select(invoice => (BranchId?)invoice.BranchId)
            .FirstOrDefaultAsync(cancellationToken);

    private Task<BranchId?> VoucherAsync(VoucherId id, CancellationToken cancellationToken) =>
        _context.Vouchers
            .Where(voucher => voucher.Id == id)
            .Select(voucher => (BranchId?)voucher.BranchId)
            .FirstOrDefaultAsync(cancellationToken);

    /// <summary>The branch of the voucher that raised something.</summary>
    private Task<BranchId?> RaisedByAsync(IQueryable<VoucherId> origins, CancellationToken cancellationToken) =>
        _context.Vouchers
            .Where(voucher => origins.Contains(voucher.Id))
            .Select(voucher => (BranchId?)voucher.BranchId)
            .FirstOrDefaultAsync(cancellationToken);

    private async Task<BranchId?> EditedAsync(Guid id, CancellationToken cancellationToken) =>
        await SaleAsync(id, cancellationToken)
            ?? await PurchaseAsync(id, cancellationToken)
            ?? await VoucherAsync(VoucherId.From(id), cancellationToken);

    private async Task<RecordBranches?> EditRequestAsync(Guid id, CancellationToken cancellationToken)
    {
        Guid? document = await _context.EditRequests
            .Where(request => request.Id == EditRequestId.From(id))
            .Select(request => (Guid?)request.DocumentId)
            .FirstOrDefaultAsync(cancellationToken);

        return document is { } edited ? Named(await EditedAsync(edited, cancellationToken)) : null;
    }

    private async Task<RecordBranches?> StockDocumentAsync(Guid id, CancellationToken cancellationToken)
    {
        var found = await _context.StockDocuments
            .Where(document => document.Id == StockDocumentId.From(id))
            .Select(document => new
            {
                Made = EF.Property<BranchId?>(document, BranchStamp.Property),
                From = _context.Warehouses
                    .Where(warehouse => warehouse.Id == document.WarehouseId)
                    .Select(warehouse => warehouse.BranchId)
                    .FirstOrDefault(),
                To = _context.Warehouses
                    .Where(warehouse => warehouse.Id == document.DestinationWarehouseId)
                    .Select(warehouse => warehouse.BranchId)
                    .FirstOrDefault(),
            })
            .FirstOrDefaultAsync(cancellationToken);

        if (found is null)
        {
            return null;
        }

        // One that does not say where it was made is in every branch's sight, as it was
        // before branches were kept.
        BranchId[] viewers = found.Made is null ? [] : Known(found.Made, found.From, found.To);

        return new RecordBranches(found.Made ?? found.From, Known(found.Made, found.From), viewers);
    }

    private async Task<RecordBranches?> TransferAsync(
        BranchRecord kind,
        Guid id,
        CancellationToken cancellationToken)
    {
        var found = await _context.StockTransferRequests
            .Where(request => request.Id == StockTransferRequestId.From(id))
            .Select(request => new
            {
                From = _context.Warehouses
                    .Where(warehouse => warehouse.Id == request.FromWarehouseId)
                    .Select(warehouse => warehouse.BranchId)
                    .FirstOrDefault(),
                To = _context.Warehouses
                    .Where(warehouse => warehouse.Id == request.ToWarehouseId)
                    .Select(warehouse => warehouse.BranchId)
                    .FirstOrDefault(),
            })
            .FirstOrDefaultAsync(cancellationToken);

        if (found is null)
        {
            return null;
        }

        // A warehouse every branch shares makes its end of the transfer everybody's.
        IReadOnlyCollection<BranchId> either = found.From is null || found.To is null
            ? []
            : Known(found.From, found.To);

        return kind switch
        {
            BranchRecord.StockTransferOut => new RecordBranches(found.From, Known(found.From), either),
            BranchRecord.StockTransferIn => new RecordBranches(found.To, Known(found.To), either),
            _ => new RecordBranches(null, either, either),
        };
    }

    private static BranchId[] Known(params BranchId?[] branches) => [.. branches.OfType<BranchId>().Distinct()];
}
