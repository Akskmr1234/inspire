using ERP.Application.Abstractions.Messaging;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using MediatR;

namespace ERP.Application.Abstractions.Tenancy;

/// <summary>Holds what somebody asks for, and what they change, to the branches they work in.</summary>
/// <typeparam name="TRequest">The request type.</typeparam>
/// <typeparam name="TResponse">The response type.</typeparam>
/// <remarks>
/// <para>
/// A question is answered from their own branches' documents. One about a single document is
/// answered whole once the document is theirs: its returns, what settled it and what is left
/// of its goods are its own, whichever branch entered them.
/// </para>
/// <para>
/// A change is refused where what it changes, or anything it uses, is another branch's; the
/// rest of what it reads - a credit limit, the cost of goods, a number not to be used twice -
/// covers the whole firm, as the books it writes to do.
/// </para>
/// <para>
/// For everybody, whichever branch they have selected, work on a document is done in the
/// document's own: the journal of a posted bill, or the bill made from an order, belongs
/// beside it.
/// </para>
/// <para>
/// Only the request somebody sent is looked at. What a handler goes on to ask of others is
/// the system's own work, done on what has already been allowed.
/// </para>
/// </remarks>
public sealed class BranchBehaviour<TRequest, TResponse> : IPipelineBehavior<TRequest, TResponse>
    where TRequest : notnull
{
    private readonly ITenantContext _tenantContext;
    private readonly IRecordBranchReader _records;
    private readonly BranchGate _gate;

    /// <summary>Initialises a new instance of the <see cref="BranchBehaviour{TRequest, TResponse}"/> class.</summary>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    /// <param name="records">Finds which branch a record belongs to.</param>
    /// <param name="gate">Tells the request somebody sent from those it leads to.</param>
    public BranchBehaviour(ITenantContext tenantContext, IRecordBranchReader records, BranchGate gate)
    {
        _tenantContext = tenantContext;
        _records = records;
        _gate = gate;
    }

    /// <inheritdoc />
    public async Task<TResponse> Handle(
        TRequest request,
        RequestHandlerDelegate<TResponse> next,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(next);

        // Signing in and choosing a firm come before there is any branch to speak of.
        if (_gate.IsPassed || !_tenantContext.IsResolved || _tenantContext.FirmId is null)
        {
            return await next(cancellationToken);
        }

        using IDisposable passed = _gate.Pass();

        if (request is IWholeFirm)
        {
            return await next(cancellationToken);
        }

        return IsQuery
            ? await AnswerAsync(request, next, cancellationToken)
            : await ChangeAsync(request, next, cancellationToken);
    }

    /// <summary>Gets a value indicating whether the request only asks, rather than changing anything.</summary>
    private static bool IsQuery { get; } = Array.Exists(
        typeof(TRequest).GetInterfaces(),
        contract => contract.IsGenericType && contract.GetGenericTypeDefinition() == typeof(IQuery<>));

    private async Task<TResponse> AnswerAsync(
        TRequest request,
        RequestHandlerDelegate<TResponse> next,
        CancellationToken cancellationToken)
    {
        if (_tenantContext.Branches is not { } theirs)
        {
            return await next(cancellationToken);
        }

        if (await RefusalAsync(request, theirs, found => found.Viewers, cancellationToken) is { } refusal)
        {
            return ResultFactory.Failure<TResponse>(refusal);
        }

        using IDisposable? shown = SubjectOf(request) is null ? _tenantContext.Show(theirs) : null;

        return await next(cancellationToken);
    }

    private async Task<TResponse> ChangeAsync(
        TRequest request,
        RequestHandlerDelegate<TResponse> next,
        CancellationToken cancellationToken)
    {
        if (_tenantContext.Branches is { } theirs
            && await RefusalAsync(request, theirs, found => found.Owners, cancellationToken) is { } refusal)
        {
            return ResultFactory.Failure<TResponse>(refusal);
        }

        BranchId? home = await HomeAsync(request, cancellationToken);
        using IDisposable? there = home is { } branch && branch != _tenantContext.BranchId
            ? _tenantContext.InBranch(branch)
            : null;

        return await next(cancellationToken);
    }

    /// <summary>The document a request is about, or null where it is about none.</summary>
    private static NamedRecord? SubjectOf(TRequest request) =>
        request is IBranchWork work
            ? new NamedRecord(work.WorksOnKind, work.WorksOnId, IsSubject: true)
            : BranchIdentifiers.In(request).FirstOrDefault(named => named.IsSubject);

    /// <summary>The branch of the document a request is about, or null where it has none.</summary>
    private async Task<BranchId?> HomeAsync(TRequest request, CancellationToken cancellationToken) =>
        SubjectOf(request) is { } subject
            ? (await _records.FindAsync(subject.Kind, subject.Id, cancellationToken))?.Home
            : null;

    /// <summary>Why somebody may not do this, or null where everything it names is theirs to use.</summary>
    private async Task<Error?> RefusalAsync(
        TRequest request,
        IReadOnlyCollection<BranchId> theirs,
        Func<RecordBranches, IReadOnlyCollection<BranchId>> allowed,
        CancellationToken cancellationToken)
    {
        bool? hasAnEnd = null;
        IReadOnlyList<NamedRecord> named = BranchIdentifiers.In(request);

        if (request is IBranchWork work)
        {
            // It says itself which end of a transfer it works on, so the transfer is not
            // looked at a second time as anybody's.
            named =
            [
                new NamedRecord(work.WorksOnKind, work.WorksOnId, IsSubject: true),
                .. named.Where(record => record.Id != work.WorksOnId),
            ];
        }

        foreach (NamedRecord record in named)
        {
            RecordBranches? found = await _records.FindAsync(record.Kind, record.Id, cancellationToken);

            // Nothing by that identifier: whoever handles the request says so in its own words.
            bool isTheirs = found is null
                || allowed(found).Count == 0
                || allowed(found).Any(theirs.Contains);

            if (record.Kind == BranchRecord.TransferWarehouse)
            {
                hasAnEnd = hasAnEnd == true || isTheirs;
            }
            else if (!isTheirs)
            {
                return BranchErrors.NotTheirs(record.Kind);
            }
        }

        return hasAnEnd == false ? BranchErrors.NotTheirs(BranchRecord.TransferWarehouse) : null;
    }
}

/// <summary>Tells the request somebody sent from the ones handling it leads to.</summary>
public sealed class BranchGate
{
    /// <summary>Gets a value indicating whether a request is already being handled.</summary>
    public bool IsPassed { get; private set; }

    /// <summary>Marks a request as being handled until disposed.</summary>
    /// <returns>A handle that opens the gate for the next request.</returns>
    internal IDisposable Pass()
    {
        IsPassed = true;

        return new Passage(this);
    }

    private sealed class Passage : IDisposable
    {
        private readonly BranchGate _gate;

        internal Passage(BranchGate gate) => _gate = gate;

        public void Dispose() => _gate.IsPassed = false;
    }
}

/// <summary>What somebody is told about another branch's records.</summary>
public static class BranchErrors
{
    /// <summary>The code every one of these refusals carries.</summary>
    public const string Code = "Branch.NotYours";

    /// <summary>Says that what a request names belongs to a branch the person does not work in.</summary>
    /// <param name="kind">What it names.</param>
    /// <returns>The refusal.</returns>
    public static Error NotTheirs(BranchRecord kind) => Error.Forbidden(
        Code,
        kind switch
        {
            BranchRecord.Warehouse => "That warehouse belongs to a branch you do not work in.",
            BranchRecord.TransferWarehouse =>
                "One end of a transfer has to be a warehouse of a branch you work in.",
            BranchRecord.StockTransferOut => "Only the branch the goods leave can do this.",
            BranchRecord.StockTransferIn => "Only the branch the goods arrive in can do this.",
            BranchRecord.Branch => "You do not work in that branch.",
            _ => "This belongs to a branch you do not work in. "
                + "Whoever looks after your users can add that branch to yours.",
        });

    /// <summary>Says that something is done to every branch at once, so not by one of them.</summary>
    /// <param name="what">What it is, as the sentence's subject.</param>
    /// <returns>The refusal.</returns>
    public static Error AffectsEveryBranch(string what) => Error.Forbidden(
        Code,
        $"{what} affects every branch of the firm, so only people who work in all of them can do this.");

    /// <summary>Says that something covers the whole firm, which the person does not see.</summary>
    /// <param name="what">What it is, as the sentence's subject.</param>
    /// <returns>The refusal.</returns>
    public static Error WholeFirmOnly(string what) => Error.Forbidden(
        Code,
        $"{what} covers every branch of the firm, so only people who work in all of them can see it.");
}
