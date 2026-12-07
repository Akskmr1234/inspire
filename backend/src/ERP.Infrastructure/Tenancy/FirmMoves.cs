using System.Collections.Concurrent;
using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Platform.Firms;
using ERP.Infrastructure.Persistence;
using ERP.SharedKernel.Abstractions;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace ERP.Infrastructure.Tenancy;

/// <summary>The moves under way, and the last one of each firm, kept for as long as the application runs.</summary>
public sealed partial class FirmMoveBoard
{
    private readonly ConcurrentDictionary<FirmId, FirmMoveStatus> _moves = new();
    private readonly FirmDataMover _mover;
    private readonly IClock _clock;
    private readonly IHostApplicationLifetime _lifetime;
    private readonly ILogger<FirmMoveBoard> _logger;

    /// <summary>Initialises a new instance of the <see cref="FirmMoveBoard"/> class.</summary>
    /// <param name="mover">Moves a firm's books.</param>
    /// <param name="clock">The clock.</param>
    /// <param name="lifetime">Stops a move when the application stops.</param>
    /// <param name="logger">The logger.</param>
    public FirmMoveBoard(FirmDataMover mover, IClock clock, IHostApplicationLifetime lifetime, ILogger<FirmMoveBoard> logger)
    {
        _mover = mover;
        _clock = clock;
        _lifetime = lifetime;
        _logger = logger;
    }

    /// <summary>The firm's latest move.</summary>
    /// <param name="firmId">The firm.</param>
    /// <returns>The move, or <see langword="null"/>.</returns>
    public FirmMoveStatus? Find(FirmId firmId) => _moves.TryGetValue(firmId, out FirmMoveStatus? status) ? status : null;

    /// <summary>Starts a move in the background, unless the firm is already moving.</summary>
    /// <param name="tenantId">The firm's tenant.</param>
    /// <param name="firmId">The firm.</param>
    /// <param name="storage">Where to.</param>
    /// <returns>The move as it starts, or <see langword="null"/> where one is already running.</returns>
    public FirmMoveStatus? Start(TenantId tenantId, FirmId firmId, FirmStorage storage)
    {
        FirmMoveStatus started = new(firmId.Value, "running", "Starting", 0, 0, _clock.UtcNow, null);

        FirmMoveStatus current = _moves.AddOrUpdate(
            firmId,
            started,
            (_, existing) => existing.State == "running" ? existing : started);

        if (!ReferenceEquals(current, started))
        {
            return null;
        }

        // Not tied to the request that started it: the move outlives the request.
        _ = Task.Run(() => RunAsync(tenantId, firmId, storage, started.StartedAtUtc), CancellationToken.None);

        return started;
    }

    [LoggerMessage(EventId = 4301, Level = LogLevel.Information, Message = "Moved firm {Firm}: {Tables} tables, {Rows} rows.")]
    private static partial void LogMoved(ILogger logger, Guid firm, int tables, long rows);

    [LoggerMessage(EventId = 4302, Level = LogLevel.Error, Message = "Moving firm {Firm} stopped.")]
    private static partial void LogFailed(ILogger logger, Exception exception, Guid firm);

    private async Task RunAsync(TenantId tenantId, FirmId firmId, FirmStorage storage, DateTimeOffset started)
    {
        Progress progress = new(this, firmId, started);

        try
        {
            FirmMoveProgress done = await _mover.MoveAsync(
                tenantId, firmId, storage, progress, _lifetime.ApplicationStopping);

            _moves[firmId] = new FirmMoveStatus(
                firmId.Value, "done", "Done", done.Tables, done.Rows, started, _clock.UtcNow);
            LogMoved(_logger, firmId.Value, done.Tables, done.Rows);
        }
#pragma warning disable CA1031 // A background move reports whatever stopped it, rather than losing it.
        catch (Exception exception)
#pragma warning restore CA1031
        {
            FirmMoveProgress last = progress.Last;
            _moves[firmId] = new FirmMoveStatus(
                firmId.Value, "failed", exception.Message, last.Tables, last.Rows, started, _clock.UtcNow);
            LogFailed(_logger, exception, firmId.Value);
        }
    }

    /// <summary>Reports progress straight onto the board, on the mover's own thread.</summary>
    private sealed class Progress(FirmMoveBoard board, FirmId firmId, DateTimeOffset started) : IProgress<FirmMoveProgress>
    {
        public FirmMoveProgress Last { get; private set; } = new(0, 0, "Starting");

        public void Report(FirmMoveProgress value)
        {
            Last = value;
            board._moves[firmId] = new FirmMoveStatus(firmId.Value, "running", value.Step, value.Tables, value.Rows, started, null);
        }
    }
}

/// <summary>Starts moves for the signed-in tenant's firms.</summary>
public sealed class FirmMoves : IFirmMoves
{
    private readonly ConfigurationDbContext _context;
    private readonly FirmMoveBoard _board;
    private readonly FirmStoreProvisioner _provisioner;
    private readonly ITenantContext _tenantContext;

    /// <summary>Initialises a new instance of the <see cref="FirmMoves"/> class.</summary>
    /// <param name="context">The configuration database.</param>
    /// <param name="board">The moves under way.</param>
    /// <param name="provisioner">Says whether a store can be made here.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    public FirmMoves(
        ConfigurationDbContext context,
        FirmMoveBoard board,
        FirmStoreProvisioner provisioner,
        ITenantContext tenantContext)
    {
        _context = context;
        _board = board;
        _provisioner = provisioner;
        _tenantContext = tenantContext;
    }

    /// <inheritdoc />
    public async Task<Result<FirmMoveStatus>> StartAsync(
        Guid firmId,
        MoveFirmRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        FirmId id = new(firmId);

        if (!await _context.Firms.AnyAsync(firm => firm.Id == id, cancellationToken))
        {
            return Result.Failure<FirmMoveStatus>(Error.NotFound("Firm.NotFound", "There is no such firm."));
        }

        if (request.Storage == FirmStorage.Shared)
        {
            return Result.Failure<FirmMoveStatus>(Error.Validation(
                "FirmMove.Shared", "Choose a schema or a database of its own to move the firm to."));
        }

        Result possible = await _provisioner.CheckAsync(request.Storage, cancellationToken);

        if (possible.IsFailure)
        {
            return Result.Failure<FirmMoveStatus>(possible.Error);
        }

        FirmMoveStatus? started = _board.Start(_tenantContext.TenantId, id, request.Storage);

        return started is null
            ? Result.Failure<FirmMoveStatus>(Error.Conflict("FirmMove.Running", "That firm is already being moved."))
            : Result.Success(started);
    }

    /// <inheritdoc />
    public FirmMoveStatus? Find(Guid firmId) => _board.Find(new FirmId(firmId));
}
