using ERP.Application.Abstractions.Messaging;
using ERP.Application.Abstractions.Persistence;
using ERP.Application.Abstractions.Tenancy;
using ERP.Domain.Inventory;
using ERP.SharedKernel.Results;
using FluentValidation;
using MediatR;

namespace ERP.Application.Inventory.Stock;

/// <summary>Puts one line of a posted opening stock entry right, or takes it out.</summary>
/// <param name="StockDocumentId">The opening stock entry.</param>
/// <param name="LineId">The line on it.</param>
/// <param name="Reason">Why. Required, and kept on the entry cancelled.</param>
/// <param name="Date">The date it should have; the entry's own where omitted.</param>
/// <param name="WarehouseId">The warehouse it should be in; the entry's own where omitted.</param>
/// <param name="Line">The line as it should be, or null to take it out.</param>
/// <remarks>
/// A posted document is never edited: it is cancelled and entered again, the other products
/// on it unchanged. Sent as separate requests that lost stock - the first went through, the
/// next was refused for a batch or a serial number, and what had been counted was not there
/// at all. Here the old entry goes only if everything that replaces it is accepted.
/// </remarks>
public sealed record CorrectOpeningStockCommand(
    Guid StockDocumentId,
    Guid LineId,
    string Reason,
    DateOnly? Date = null,
    Guid? WarehouseId = null,
    StockDocumentLineInput? Line = null) : ICommand, ITransactional;

/// <summary>Validates a <see cref="CorrectOpeningStockCommand"/>.</summary>
public sealed class CorrectOpeningStockCommandValidator : AbstractValidator<CorrectOpeningStockCommand>
{
    /// <summary>Initialises a new instance of the <see cref="CorrectOpeningStockCommandValidator"/> class.</summary>
    public CorrectOpeningStockCommandValidator()
    {
        RuleFor(c => c.StockDocumentId).NotEqual(Guid.Empty);
        RuleFor(c => c.LineId).NotEqual(Guid.Empty);
        RuleFor(c => c.Reason).NotEmpty().MaximumLength(StockDocument.MaximumNarrationLength);
    }
}

/// <summary>Handles <see cref="CorrectOpeningStockCommand"/>.</summary>
public sealed class CorrectOpeningStockCommandHandler : ICommandHandler<CorrectOpeningStockCommand>
{
    private readonly IStockDocumentRepository _documents;
    private readonly IBatchRepository _batches;
    private readonly ISerialNumberRepository _serials;
    private readonly ITenantContext _tenantContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ISender _sender;

    /// <summary>Initialises a new instance of the <see cref="CorrectOpeningStockCommandHandler"/> class.</summary>
    /// <param name="documents">The stock document repository.</param>
    /// <param name="batches">The batch repository.</param>
    /// <param name="serials">The serial-number repository.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    /// <param name="unitOfWork">The unit of work.</param>
    /// <param name="sender">Sends the commands the correction is made of.</param>
    public CorrectOpeningStockCommandHandler(
        IStockDocumentRepository documents,
        IBatchRepository batches,
        ISerialNumberRepository serials,
        ITenantContext tenantContext,
        IUnitOfWork unitOfWork,
        ISender sender)
    {
        _documents = documents;
        _batches = batches;
        _serials = serials;
        _tenantContext = tenantContext;
        _unitOfWork = unitOfWork;
        _sender = sender;
    }

    /// <inheritdoc />
    public async Task<Result> Handle(
        CorrectOpeningStockCommand request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        Result<StockDocument> found = await StockLoader.ResolveAsync(
            _documents, _tenantContext, request.StockDocumentId, cancellationToken);

        if (found.IsFailure)
        {
            return Result.Failure(found.Error);
        }

        StockDocument document = found.Value;

        if (document.Type != StockDocumentType.OpeningStock)
        {
            return Result.Failure(Error.Validation(
                "StockDocument.NotOpeningStock",
                "Only opening stock is put right line by line. Cancel this document and enter it again."));
        }

        StockDocumentLine? corrected = document.Lines
            .FirstOrDefault(line => line.Id == StockDocumentLineId.From(request.LineId));

        if (corrected is null)
        {
            return Result.Failure(Error.NotFound(
                "StockDocument.LineNotFound", "That opening stock entry has been changed since. Open it again."));
        }

        // Read before the cancellation, which is what the correction is measured against.
        IReadOnlyDictionary<SerialNumberId, SerialNumber> units =
            await _serials.ForDocumentAsync(document.Id, cancellationToken);

        Result<StockDocumentLineInput?> asked = await InItsOwnBatchAsync(
            corrected, request.Line, cancellationToken);

        if (asked.IsFailure)
        {
            return Result.Failure(asked.Error);
        }

        DateOnly date = request.Date ?? document.Date;
        Guid warehouse = request.WarehouseId ?? document.WarehouseId.Value;
        bool stays = date == document.Date && warehouse == document.WarehouseId.Value;

        // The date a batch runs out belongs to the batch: with nothing else changed there is
        // no stock to take out and put back, which goods already sold would refuse.
        if (stays && asked.Value is { } same && IsUnchanged(corrected, same, units))
        {
            await _unitOfWork.SaveChangesAsync(cancellationToken);

            return Result.Success();
        }

        List<StockDocumentLineInput> kept = [];

        foreach (StockDocumentLine line in document.Lines.OrderBy(line => line.LineNumber))
        {
            if (line.Id != corrected.Id)
            {
                kept.Add(AsEntered(line, units));
            }
            else if (stays && asked.Value is { } inPlace)
            {
                kept.Add(inPlace);
            }
        }

        Result cancelled = await SendAsync(
            new CancelStockDocumentCommand(request.StockDocumentId, request.Reason), cancellationToken);

        if (cancelled.IsFailure)
        {
            return cancelled;
        }

        if (kept.Count > 0)
        {
            Result entered = await SendAsync(
                new CreateStockDocumentCommand(
                    StockDocumentType.OpeningStock,
                    document.Date,
                    document.WarehouseId.Value,
                    kept,
                    ReferenceNumber: document.ReferenceNumber,
                    Narration: document.Narration,
                    // One product on the entry withdrawn since is no reason the others
                    // can't be put right.
                    AllowWithdrawn: true),
                cancellationToken);

            if (entered.IsFailure)
            {
                return Result.Failure(entered.Error);
            }
        }

        // A document has one date and one warehouse, so a line given another goes on its own.
        if (!stays && asked.Value is { } moved)
        {
            Result entered = await SendAsync(
                new CreateStockDocumentCommand(StockDocumentType.OpeningStock, date, warehouse, [moved]),
                cancellationToken);

            if (entered.IsFailure)
            {
                return Result.Failure(entered.Error);
            }
        }

        return Result.Success();
    }

    /// <summary>A line as it was entered, to be entered again unchanged.</summary>
    /// <remarks>
    /// In the unit it was entered in: a carton of twelve put back as twelve of nothing in
    /// particular would come back as one.
    /// </remarks>
    private static StockDocumentLineInput AsEntered(
        StockDocumentLine line,
        IReadOnlyDictionary<SerialNumberId, SerialNumber> units) =>
        new(
            line.ProductId.Value,
            line.Quantity,
            line.UnitId.Value,
            line.Rate,
            line.Remarks,
            line.BatchId?.Value,
            SerialNumbers: NumbersOn(line, units));

    /// <summary>The numbers of the units a line names.</summary>
    private static List<string>? NumbersOn(
        StockDocumentLine line,
        IReadOnlyDictionary<SerialNumberId, SerialNumber> units) =>
        line.Serials.Count == 0
            ? null
            : [.. line.Serials
                .Select(serial => units.TryGetValue(serial.SerialNumberId, out SerialNumber? unit) ? unit.Number : null)
                .OfType<string>()];

    /// <summary>Whether a line has been left as it was, but for its batch's dates.</summary>
    private static bool IsUnchanged(
        StockDocumentLine line,
        StockDocumentLineInput asked,
        IReadOnlyDictionary<SerialNumberId, SerialNumber> units)
    {
        HashSet<string> before = new(NumbersOn(line, units) ?? [], StringComparer.OrdinalIgnoreCase);

        // With no unit named, a quantity is in the product's own.
        bool sameQuantity = asked.UnitId is { } unit
            ? unit == line.UnitId.Value && asked.Quantity == line.Quantity
            : asked.Quantity == line.StockQuantity;

        return sameQuantity
            && asked.ProductId == line.ProductId.Value
            && asked.Rate == line.Rate
            && asked.BatchId == line.BatchId?.Value
            && string.IsNullOrWhiteSpace(asked.BatchNumber)
            && string.Equals(asked.Remarks ?? string.Empty, line.Remarks ?? string.Empty, StringComparison.Ordinal)
            && before.SetEquals((asked.SerialNumbers ?? []).Select(number => number.Trim()));
    }

    /// <summary>
    /// The line asked for, with the batch it was already in recognised by its number and
    /// given the expiry date now asked for.
    /// </summary>
    /// <remarks>
    /// A batch has one expiry date and refuses a document naming another. Coming from the
    /// entry that says when the batch runs out, another date is the correction.
    /// </remarks>
    private async Task<Result<StockDocumentLineInput?>> InItsOwnBatchAsync(
        StockDocumentLine line,
        StockDocumentLineInput? asked,
        CancellationToken cancellationToken)
    {
        if (asked is null
            || line.BatchId is not { } batchId
            || await _batches.FindAsync(batchId, cancellationToken) is not { } batch
            || !(asked.BatchId == batchId.Value || Names(asked.BatchNumber, batch)))
        {
            return Result.Success(asked);
        }

        Result dated = batch.ExpiresOn == asked.ExpiresOn
            ? Result.Success()
            : batch.SetDates(asked.ManufacturedOn ?? batch.ManufacturedOn, asked.ExpiresOn);

        return dated.IsFailure
            ? Result.Failure<StockDocumentLineInput?>(dated.Error)
            : Result.Success<StockDocumentLineInput?>(asked with { BatchId = batchId.Value, BatchNumber = null });
    }

    private static bool Names(string? number, Batch batch) =>
        string.Equals(number?.Trim(), batch.Number, StringComparison.OrdinalIgnoreCase);

    /// <summary>Sends a command that joins this transaction, and hands back its failure.</summary>
    private async Task<Result> SendAsync<TCommand>(TCommand command, CancellationToken cancellationToken)
        where TCommand : notnull
    {
        try
        {
            object? response = await _sender.Send((object)command, cancellationToken);

            return response as Result ?? Result.Success();
        }
        catch (TransactionRollbackException rollback) when (rollback.Response is Result failed)
        {
            return failed;
        }
    }
}
