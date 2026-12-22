using ERP.Application.Abstractions.Persistence;
using ERP.Application.Platform.Approvals;
using ERP.Domain.Accounting;
using ERP.Domain.Inventory;
using ERP.Domain.Platform;
using ERP.Domain.Purchase;
using ERP.Domain.Sales;
using ERP.Domain.Service;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence.Repositories;

/// <summary>Reads and writes stock documents.</summary>
public sealed class StockDocumentRepository : IStockDocumentRepository
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="StockDocumentRepository"/> class.</summary>
    /// <param name="context">The database context.</param>
    public StockDocumentRepository(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public Task<StockDocument?> FindAsync(
        StockDocumentId id,
        CancellationToken cancellationToken = default) =>
        _context.StockDocuments
            .Include(document => document.Lines)
            .ThenInclude(line => line.Serials)
            .FirstOrDefaultAsync(document => document.Id == id, cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlyDictionary<ProductId, decimal>> AwaitingBillAsync(
        FirmId firmId,
        StockDocumentType type,
        LedgerId partyLedgerId,
        string orderNumber,
        CancellationToken cancellationToken = default) =>
        await _context.StockDocuments
            .Where(note => note.FirmId == firmId
                && note.Type == type
                && note.PartyLedgerId == partyLedgerId
                && note.ReferenceNumber == orderNumber
                && note.Status == StockDocumentStatus.Posted
                && !_context.SalesInvoices.Any(invoice => invoice.DeliveryNoteId == note.Id
                    && invoice.Status != SalesInvoiceStatus.Cancelled)
                && !_context.PurchaseInvoices.Any(invoice => invoice.ReceiptNoteId == note.Id
                    && invoice.Status != PurchaseInvoiceStatus.Cancelled))
            .SelectMany(note => note.Lines)
            .GroupBy(line => line.ProductId)
            .Select(lines => new { Product = lines.Key, Quantity = lines.Sum(line => line.Quantity) })
            .ToDictionaryAsync(moved => moved.Product, moved => moved.Quantity, cancellationToken);

    /// <inheritdoc />
    public void Add(StockDocument document) => _context.StockDocuments.Add(document);
}

/// <summary>Reads and writes bills of materials.</summary>
public sealed class BillOfMaterialsRepository : IBillOfMaterialsRepository
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="BillOfMaterialsRepository"/> class.</summary>
    /// <param name="context">The database context.</param>
    public BillOfMaterialsRepository(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public Task<BillOfMaterials?> FindAsync(
        BillOfMaterialsId id,
        CancellationToken cancellationToken = default) =>
        _context.BillsOfMaterials
            .Include(bill => bill.Lines)
            .FirstOrDefaultAsync(bill => bill.Id == id, cancellationToken);

    /// <inheritdoc />
    public Task<bool> ExistsForAsync(
        FirmId firmId,
        ProductId productId,
        CancellationToken cancellationToken = default) =>
        _context.BillsOfMaterials.AnyAsync(
            bill => bill.FirmId == firmId && bill.ProductId == productId, cancellationToken);

    /// <inheritdoc />
    public void Add(BillOfMaterials bill) => _context.BillsOfMaterials.Add(bill);
}

/// <summary>Reads and writes service job cards.</summary>
public sealed class JobCardRepository : IJobCardRepository
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="JobCardRepository"/> class.</summary>
    /// <param name="context">The database context.</param>
    public JobCardRepository(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public Task<JobCard?> FindAsync(JobCardId id, CancellationToken cancellationToken = default) =>
        _context.JobCards
            .Include(card => card.Lines)
            .Include(card => card.Charges)
            .AsSplitQuery()
            .FirstOrDefaultAsync(card => card.Id == id, cancellationToken);

    /// <inheritdoc />
    public void Add(JobCard card) => _context.JobCards.Add(card);
}

/// <summary>Reads and writes return merchandise authorisations.</summary>
public sealed class RmaRepository : IRmaRepository
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="RmaRepository"/> class.</summary>
    /// <param name="context">The database context.</param>
    public RmaRepository(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public Task<Rma?> FindAsync(RmaId id, CancellationToken cancellationToken = default) =>
        _context.Rmas
            .Include(rma => rma.Lines)
            .Include(rma => rma.Photos)
            .Include(rma => rma.Events)
            .AsSplitQuery()
            .FirstOrDefaultAsync(rma => rma.Id == id, cancellationToken);

    /// <inheritdoc />
    public void Add(Rma rma) => _context.Rmas.Add(rma);
}

/// <summary>Reads and writes changes to posted documents held for approval.</summary>
public sealed class EditRequestRepository : IEditRequestRepository
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="EditRequestRepository"/> class.</summary>
    /// <param name="context">The database context.</param>
    public EditRequestRepository(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public Task<EditRequest?> FindAsync(EditRequestId id, CancellationToken cancellationToken = default) =>
        _context.EditRequests.FirstOrDefaultAsync(request => request.Id == id, cancellationToken);

    /// <inheritdoc />
    public Task<EditRequest?> FindPendingAsync(Guid documentId, CancellationToken cancellationToken = default) =>
        _context.EditRequests.FirstOrDefaultAsync(
            request => request.DocumentId == documentId && request.Status == EditRequestStatus.Pending,
            cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlyList<EditRequest>> ListAsync(
        FirmId firmId,
        EditRequestStatus? status,
        CancellationToken cancellationToken = default) =>
        await _context.EditRequests
            .Where(request => request.FirmId == firmId && (status == null || request.Status == status))
            .OrderByDescending(request => request.RequestedAtUtc)
            .Take(500)
            .AsNoTracking()
            .ToListAsync(cancellationToken);

    /// <inheritdoc />
    public void Add(EditRequest request) => _context.EditRequests.Add(request);
}

/// <summary>Reads and writes stock transfer requests.</summary>
public sealed class StockTransferRequestRepository : IStockTransferRequestRepository
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="StockTransferRequestRepository"/> class.</summary>
    /// <param name="context">The database context.</param>
    public StockTransferRequestRepository(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public Task<StockTransferRequest?> FindAsync(
        StockTransferRequestId id,
        CancellationToken cancellationToken = default) =>
        _context.StockTransferRequests
            .Include(request => request.Lines)
            .FirstOrDefaultAsync(request => request.Id == id, cancellationToken);

    /// <inheritdoc />
    public Task<StockTransferRequest?> FindByDocumentAsync(
        StockDocumentId documentId,
        CancellationToken cancellationToken = default) =>
        _context.StockTransferRequests
            .Include(request => request.Lines)
            .FirstOrDefaultAsync(
                request => request.DispatchDocumentId == documentId
                    || request.ReceiptDocumentId == documentId,
                cancellationToken);

    /// <inheritdoc />
    public void Add(StockTransferRequest request) => _context.StockTransferRequests.Add(request);
}

/// <summary>Reads and writes stock positions.</summary>
public sealed class StockBalanceRepository : IStockBalanceRepository
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="StockBalanceRepository"/> class.</summary>
    /// <param name="context">The database context.</param>
    public StockBalanceRepository(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public async Task<IReadOnlyDictionary<ProductId, StockBalance>> GetPositionsAsync(
        FirmId firmId,
        WarehouseId warehouseId,
        IReadOnlyCollection<ProductId> productIds,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(productIds);

        if (productIds.Count == 0)
        {
            return new Dictionary<ProductId, StockBalance>();
        }

        // No row lock is taken, and none is needed. Two storekeepers issuing the same
        // product at once both read a quantity of ten and both write eight; the second
        // UPDATE carries the xmin it read, no longer matches, and EF Core raises a
        // concurrency failure that the API turns into a 409. The loser is told to
        // reload rather than quietly overwriting a colleague's issue - which is the
        // outcome pessimistic locking would buy at the cost of holding rows for the
        // length of a transaction that also writes a document and a ledger.
        //
        // Ordering by product is still worth doing: it keeps the UPDATE order stable
        // across concurrent documents, so two of them touching the same two products
        // cannot take PostgreSQL's row locks in opposite orders at write time.
        List<ProductId> ordered = [.. productIds.Distinct().OrderBy(id => id.Value)];

        List<StockBalance> balances = await _context.StockBalances
            .Where(balance =>
                balance.FirmId == firmId
                && balance.WarehouseId == warehouseId
                && ordered.Contains(balance.ProductId))
            .OrderBy(balance => balance.ProductId)
            .ToListAsync(cancellationToken);

        return balances.ToDictionary(balance => balance.ProductId);
    }

    /// <inheritdoc />
    public Task<bool> HasStockAsync(
        FirmId firmId,
        ProductId productId,
        CancellationToken cancellationToken = default) =>
        _context.StockBalances
            .AnyAsync(
                balance => balance.FirmId == firmId
                    && balance.ProductId == productId
                    && balance.Quantity != 0m,
                cancellationToken);

    /// <inheritdoc />
    public void Add(StockBalance balance) => _context.StockBalances.Add(balance);
}

/// <summary>Reads and writes batches.</summary>
public sealed class BatchRepository : IBatchRepository
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="BatchRepository"/> class.</summary>
    /// <param name="context">The database context.</param>
    public BatchRepository(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public Task<Batch?> FindAsync(BatchId id, CancellationToken cancellationToken = default) =>
        _context.Batches.FirstOrDefaultAsync(batch => batch.Id == id, cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlyDictionary<BatchId, Batch>> GetManyAsync(
        IReadOnlyCollection<BatchId> ids,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(ids);

        if (ids.Count == 0)
        {
            return new Dictionary<BatchId, Batch>();
        }

        List<BatchId> ordered = [.. ids.Distinct().OrderBy(id => id.Value)];

        List<Batch> batches = await _context.Batches
            .Where(batch => ordered.Contains(batch.Id))
            .ToListAsync(cancellationToken);

        return batches.ToDictionary(batch => batch.Id);
    }

    /// <inheritdoc />
    public async Task<IReadOnlyDictionary<(ProductId Product, string Number), Batch>>
        GetByNumbersAsync(
            FirmId firmId,
            IReadOnlyCollection<(ProductId Product, string Number)> numbers,
            CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(numbers);

        if (numbers.Count == 0)
        {
            return new Dictionary<(ProductId, string), Batch>();
        }

        // Both sides of the pair are filtered in the database and the pairing is
        // matched in memory. A document naming several products and several numbers
        // would otherwise be an OR of tuple comparisons that no provider indexes well,
        // and the two lists are short: they come from the lines of one document.
        List<ProductId> productIds = [.. numbers.Select(pair => pair.Product).Distinct()];
        List<string> batchNumbers = [.. numbers.Select(pair => pair.Number).Distinct()];

        List<Batch> found = await _context.Batches
            .Where(batch =>
                batch.FirmId == firmId
                && productIds.Contains(batch.ProductId)
                && batchNumbers.Contains(batch.Number))
            .ToListAsync(cancellationToken);

        HashSet<(ProductId, string)> wanted = [.. numbers];

        return found
            .Where(batch => wanted.Contains((batch.ProductId, batch.Number)))
            .ToDictionary(batch => (batch.ProductId, batch.Number));
    }

    /// <inheritdoc />
    public async Task<IReadOnlyDictionary<ProductId, int>> GetHighestAutoSequencesAsync(
        FirmId firmId,
        IReadOnlyCollection<ProductId> productIds,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(productIds);

        if (productIds.Count == 0)
        {
            return new Dictionary<ProductId, int>();
        }

        List<ProductId> ordered = [.. productIds.Distinct().OrderBy(id => id.Value)];

        List<KeyValuePair<ProductId, int>> highest = await _context.Batches
            .Where(batch =>
                batch.FirmId == firmId
                && ordered.Contains(batch.ProductId)
                && batch.AutoSequence != null)
            .GroupBy(batch => batch.ProductId)
            .Select(group => new KeyValuePair<ProductId, int>(
                group.Key, group.Max(batch => batch.AutoSequence!.Value)))
            .ToListAsync(cancellationToken);

        return new Dictionary<ProductId, int>(highest);
    }

    /// <inheritdoc />
    public void Add(Batch batch) => _context.Batches.Add(batch);
}

/// <summary>Reads and writes serialised units.</summary>
public sealed class SerialNumberRepository : ISerialNumberRepository
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="SerialNumberRepository"/> class.</summary>
    /// <param name="context">The database context.</param>
    public SerialNumberRepository(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public async Task<IReadOnlyDictionary<SerialNumberId, SerialNumber>> GetManyAsync(
        IReadOnlyCollection<SerialNumberId> ids,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(ids);

        if (ids.Count == 0)
        {
            return new Dictionary<SerialNumberId, SerialNumber>();
        }

        List<SerialNumberId> ordered = [.. ids.Distinct().OrderBy(id => id.Value)];

        List<SerialNumber> serials = await _context.SerialNumbers
            .Where(serial => ordered.Contains(serial.Id))
            .ToListAsync(cancellationToken);

        return serials.ToDictionary(serial => serial.Id);
    }

    /// <inheritdoc />
    public async Task<IReadOnlyDictionary<(ProductId Product, string Number), SerialNumber>>
        GetByNumbersAsync(
            FirmId firmId,
            IReadOnlyCollection<(ProductId Product, string Number)> numbers,
            CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(numbers);

        if (numbers.Count == 0)
        {
            return new Dictionary<(ProductId, string), SerialNumber>();
        }

        // Both sides filtered in the database and the pairing matched in memory, as
        // for batches: an OR of tuple comparisons indexes badly, and the two lists come
        // from the lines of one document.
        List<ProductId> productIds = [.. numbers.Select(pair => pair.Product).Distinct()];
        List<string> serialNumbers = [.. numbers.Select(pair => pair.Number).Distinct()];

        List<SerialNumber> found = await _context.SerialNumbers
            .Where(serial =>
                serial.FirmId == firmId
                && productIds.Contains(serial.ProductId)
                && serialNumbers.Contains(serial.Number))
            .ToListAsync(cancellationToken);

        HashSet<(ProductId, string)> wanted = [.. numbers];

        return found
            .Where(serial => wanted.Contains((serial.ProductId, serial.Number)))
            .ToDictionary(serial => (serial.ProductId, serial.Number));
    }

    /// <inheritdoc />
    public async Task<IReadOnlyDictionary<SerialNumberId, SerialNumber>> ForDocumentAsync(
        StockDocumentId documentId,
        CancellationToken cancellationToken = default)
    {
        List<SerialNumber> serials = await _context.StockDocumentLineSerials
            .Where(link => _context.StockDocumentLines
                .Any(line =>
                    line.Id == link.StockDocumentLineId
                    && line.StockDocumentId == documentId))
            .Join(
                _context.SerialNumbers,
                link => link.SerialNumberId,
                serial => serial.Id,
                (_, serial) => serial)
            .OrderBy(serial => serial.Id)
            .ToListAsync(cancellationToken);

        return serials.ToDictionary(serial => serial.Id);
    }

    /// <inheritdoc />
    public async Task<IReadOnlyDictionary<(ProductId Product, BatchId? Batch), int>>
        CountOnShelfAsync(
            FirmId firmId,
            WarehouseId warehouseId,
            IReadOnlyCollection<ProductId> productIds,
            CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(productIds);

        // The two states SerialNumber.IsAvailable names, spelt out for the database.
        var counted = await _context.SerialNumbers
            .Where(serial =>
                serial.FirmId == firmId
                && serial.WarehouseId == warehouseId
                && productIds.Contains(serial.ProductId)
                && (serial.Status == SerialStatus.InStock
                    || serial.Status == SerialStatus.ReturnedFromCustomer))
            .GroupBy(serial => new { serial.ProductId, serial.BatchId })
            .Select(group => new { group.Key.ProductId, group.Key.BatchId, Count = group.Count() })
            .ToListAsync(cancellationToken);

        return counted.ToDictionary(row => (row.ProductId, row.BatchId), row => row.Count);
    }

    /// <inheritdoc />
    public void Add(SerialNumber serial) => _context.SerialNumbers.Add(serial);
}

/// <summary>Reads and writes the position of a batch in a warehouse.</summary>
public sealed class BatchBalanceRepository : IBatchBalanceRepository
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="BatchBalanceRepository"/> class.</summary>
    /// <param name="context">The database context.</param>
    public BatchBalanceRepository(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public async Task<IReadOnlyDictionary<BatchId, BatchBalance>> GetPositionsAsync(
        FirmId firmId,
        WarehouseId warehouseId,
        IReadOnlyCollection<BatchId> batchIds,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(batchIds);

        if (batchIds.Count == 0)
        {
            return new Dictionary<BatchId, BatchBalance>();
        }

        // Ordered for the same reason the product positions are: a stable update order
        // across concurrent documents, so two of them touching the same two batches
        // cannot take PostgreSQL's row locks in opposite orders at write time.
        List<BatchId> ordered = [.. batchIds.Distinct().OrderBy(id => id.Value)];

        List<BatchBalance> balances = await _context.BatchBalances
            .Where(balance =>
                balance.FirmId == firmId
                && balance.WarehouseId == warehouseId
                && ordered.Contains(balance.BatchId))
            .OrderBy(balance => balance.BatchId)
            .ToListAsync(cancellationToken);

        return balances.ToDictionary(balance => balance.BatchId);
    }

    /// <inheritdoc />
    public void Add(BatchBalance balance) => _context.BatchBalances.Add(balance);
}

/// <summary>Writes and reads back the stock ledger.</summary>
public sealed class StockLedgerRepository : IStockLedgerRepository
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="StockLedgerRepository"/> class.</summary>
    /// <param name="context">The database context.</param>
    public StockLedgerRepository(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public void Add(StockLedgerEntry entry) => _context.StockLedgerEntries.Add(entry);

    /// <inheritdoc />
    public async Task<IReadOnlyList<StockLedgerEntry>> ForDocumentAsync(
        StockDocumentId documentId,
        CancellationToken cancellationToken = default) =>
        await _context.StockLedgerEntries
            .Where(entry => entry.DocumentId == documentId)
            .OrderBy(entry => entry.PostedAtUtc)
            .ThenBy(entry => entry.Id)
            .ToListAsync(cancellationToken);
}

/// <summary>Reads the accounts a firm's stock movements post to.</summary>
public sealed class InventoryAccountMapRepository : IInventoryAccountMapRepository
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="InventoryAccountMapRepository"/> class.</summary>
    /// <param name="context">The database context.</param>
    public InventoryAccountMapRepository(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public Task<InventoryAccountMap?> FindAsync(
        FirmId firmId,
        CancellationToken cancellationToken = default) =>
        _context.InventoryAccountMaps
            .Include(map => map.Accounts)
            .FirstOrDefaultAsync(map => map.FirmId == firmId, cancellationToken);

    /// <inheritdoc />
    public void Add(InventoryAccountMap map) => _context.InventoryAccountMaps.Add(map);
}
