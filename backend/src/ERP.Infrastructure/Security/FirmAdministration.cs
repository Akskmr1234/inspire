using ERP.Application.Abstractions.Security;
using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Platform.Branches;
using ERP.Application.Platform.Firms;
using ERP.Domain.Identity;
using ERP.Domain.Tenancy;
using ERP.Infrastructure.Persistence;
using ERP.Infrastructure.Persistence.Seeding;
using ERP.Infrastructure.Tenancy;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using ERP.SharedKernel.ValueObjects;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ERP.Infrastructure.Security;

/// <summary>The tenant's firms.</summary>
/// <remarks>
/// A firm is a set of books of its own, so a new one is set up the way the first was at
/// installation, by the same seeding steps: without a chart of accounts and an open
/// year it could not post a single document. Its tax regime and time zone follow the
/// firm it is added from - a tenant trades under one set of rules.
/// </remarks>
public sealed partial class FirmAdministration : IFirmAdministration
{
    private static readonly Error NoFirmInSession = Error.NotFound(
        "Firm.NotFound", "Choose the firm to work in first.");

    private readonly ConfigurationDbContext _context;
    private readonly DatabaseSeeder _seeder;
    private readonly ITenantContext _tenantContext;
    private readonly ICurrentUser _currentUser;
    private readonly FirmStoreProvisioner _provisioner;
    private readonly IAdministrativeReach _reach;
    private readonly FirmMasterCopier _copier;
    private readonly ILogger<FirmAdministration> _logger;

    /// <summary>Initialises a new instance of the <see cref="FirmAdministration"/> class.</summary>
    /// <param name="context">The database context.</param>
    /// <param name="seeder">The seeder whose firm steps set a new firm up.</param>
    /// <param name="tenantContext">The ambient tenant scope.</param>
    /// <param name="currentUser">The signed-in user.</param>
    /// <param name="provisioner">Makes the schema or database a firm keeps its books in.</param>
    /// <param name="reach">
    /// Which firms the person signed in administers: a Firm Administrator sees and changes
    /// only their own, and adding a firm is for the administrators of the whole company.
    /// </param>
    /// <param name="copier">Copies masters from one firm's books into another's.</param>
    /// <param name="logger">The logger.</param>
    public FirmAdministration(
        ConfigurationDbContext context,
        DatabaseSeeder seeder,
        ITenantContext tenantContext,
        ICurrentUser currentUser,
        FirmStoreProvisioner provisioner,
        IAdministrativeReach reach,
        FirmMasterCopier copier,
        ILogger<FirmAdministration> logger)
    {
        _context = context;
        _seeder = seeder;
        _tenantContext = tenantContext;
        _currentUser = currentUser;
        _provisioner = provisioner;
        _reach = reach;
        _copier = copier;
        _logger = logger;
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<FirmSummary>> ListAsync(
        CancellationToken cancellationToken = default)
    {
        List<Firm> firms = await _context.Firms.AsNoTracking()
            .Include(firm => firm.Branches)
            .OrderBy(firm => firm.Code)
            .ToListAsync(cancellationToken);

        AdministrativeReach reach = await _reach.ReadAsync(cancellationToken);

        IReadOnlyList<FirmSummary> described = await DescribeAsync(
            [.. firms.Where(firm => reach.Reaches(firm.Id))], null, cancellationToken);

        // A Branch Manager sees their own branches of the firm, not the rest of it.
        return [.. described.Select(firm => firm with
        {
            Branches = [.. firm.Branches.Where(branch =>
                reach.ReachesBranch(FirmId.From(firm.FirmId), BranchId.From(branch.BranchId)))],
        })];
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<FirmSummary>> ListMineAsync(
        CancellationToken cancellationToken = default)
    {
        if (!_currentUser.IsAuthenticated)
        {
            return [];
        }

        UserId me = _currentUser.UserId;
        List<UserFirmAccess> mine = await _context.Users.AsNoTracking()
            .Where(user => user.Id == me)
            .SelectMany(user => user.FirmAccess)
            .ToListAsync(cancellationToken);
        HashSet<FirmId> firmIds = [.. mine.Select(access => access.FirmId)];
        HashSet<BranchId> branchIds = [.. mine
            .Where(access => access.BranchId.HasValue)
            .Select(access => access.BranchId!.Value)];

        List<Firm> firms = await _context.Firms.AsNoTracking()
            .Include(firm => firm.Branches)
            .Where(firm => firm.IsActive && firmIds.Contains(firm.Id))
            .OrderBy(firm => firm.Code)
            .ToListAsync(cancellationToken);

        return await DescribeAsync(
            firms, branch => branch.IsActive && branchIds.Contains(branch.Id), cancellationToken);
    }

    /// <inheritdoc />
    public async Task<Result<FirmSummary>> CreateAsync(
        SaveFirmRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        // A new firm is the company's decision, not one firm's administrator's.
        if (!(await _reach.ReadAsync(cancellationToken)).Unrestricted)
        {
            return Result.Failure<FirmSummary>(Error.Forbidden(
                "Firm.CompanyAdministratorsOnly",
                "Only an administrator of the whole company can add a firm."));
        }

        TenantId tenantId = _tenantContext.TenantId;

        Result<CurrencyCode> currency = CurrencyCode.Create(request.BaseCurrency);

        if (currency.IsFailure)
        {
            return Result.Failure<FirmSummary>(currency.Error);
        }

        // Fixed once the firm is made, so a slip is caught here or never.
        if (!currency.Value.IsInUse)
        {
            return Result.Failure<FirmSummary>(Error.Validation(
                "Firm.UnknownCurrency",
                $"'{currency.Value}' is not a currency. Give its three-letter code, such as QAR, AED or INR."));
        }

        string code = (request.Code ?? string.Empty).Trim().ToUpperInvariant();

        if (await _context.Firms.AnyAsync(firm => firm.Code == code, cancellationToken))
        {
            return Result.Failure<FirmSummary>(Error.Conflict(
                "Firm.DuplicateCode", $"There is already a firm with code '{code}'."));
        }

        // Its rules follow the firm it is added from: one tenant, one tax regime.
        Firm? from = await CurrentFirmAsync(cancellationToken);

        if (from is null)
        {
            return Result.Failure<FirmSummary>(Error.NotFound(
                "Firm.NotFound", "There is no firm in session to add another from."));
        }

        Result<Firm> created = Firm.Create(
            tenantId, code, request.Name, currency.Value, from.TaxRegime, from.TimeZoneId);

        if (created.IsFailure)
        {
            return Result.Failure<FirmSummary>(created.Error);
        }

        Firm firm = created.Value;

        // It starts in the state of the firm it is added from, which its own tax settings
        // can then correct: under GST every bill needs one.
        if (from.StateCode is not null)
        {
            Result placed = firm.ChangeTaxRegime(from.TaxRegime, from.StateCode);

            if (placed.IsFailure)
            {
                return Result.Failure<FirmSummary>(placed.Error);
            }
        }

        Result details = Apply(firm, request);

        if (details.IsFailure)
        {
            return Result.Failure<FirmSummary>(details.Error);
        }

        // Where its books go is settled before anything is saved, so a choice the server
        // cannot honour turns the firm away instead of leaving it half made. Not chosen, it
        // gets a schema of its own where it can, and shares the books as before where not.
        FirmStorage storage = request.Storage ?? FirmStorage.Schema;
        Result possible = await _provisioner.CheckAsync(storage, cancellationToken);

        if (possible.IsFailure)
        {
            if (request.Storage is not null)
            {
                return Result.Failure<FirmSummary>(possible.Error);
            }

            storage = FirmStorage.Shared;
        }

        Branch head = firm.AddBranch(Branch.PrimaryCode, Branch.PrimaryName, isHeadOffice: true).Value;
        _context.Firms.Add(firm);

        // Whoever adds a firm may work in it at once, in its head office.
        if (_currentUser.IsAuthenticated)
        {
            UserId me = _currentUser.UserId;
            User? maker = await _context.Users
                .Include(user => user.FirmAccess)
                .FirstOrDefaultAsync(user => user.Id == me, cancellationToken);

            maker?.GrantFirmAccess(firm.Id, head.Id);
        }

        await _context.SaveChangesAsync(cancellationToken);

        // From here the firm is finished whether or not whoever asked still waits for it: a
        // tab closed half way would leave a firm with no books, that nothing can be entered in.
        try
        {
            await OpenBooksAsync(firm, head, storage);
        }
        catch
        {
            await TakeBackAsync(firm);

            throw;
        }

        return Result.Success((await DescribeAsync([firm], null, CancellationToken.None))[0]);
    }

    /// <inheritdoc />
    public async Task<Result<FirmSummary>> UpdateAsync(
        Guid firmId,
        SaveFirmRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        Firm? firm = await _context.Firms
            .Include(candidate => candidate.Branches)
            .FirstOrDefaultAsync(candidate => candidate.Id == FirmId.From(firmId), cancellationToken);

        if (firm is null || !(await _reach.ReadAsync(cancellationToken)).Reaches(firm.Id))
        {
            return Result.Failure<FirmSummary>(Error.NotFound(
                "Firm.NotFound", "That firm does not exist."));
        }

        // The firm the session is working in cannot be put away from under it.
        if (!request.IsActive && firm.Id == _tenantContext.FirmId)
        {
            return Result.Failure<FirmSummary>(Error.BusinessRule(
                "Firm.InUse", "The firm you are working in cannot be made inactive. Switch to another first."));
        }

        Result renamed = firm.Rename(request.Name);

        if (renamed.IsFailure)
        {
            return Result.Failure<FirmSummary>(renamed.Error);
        }

        Result details = Apply(firm, request);

        if (details.IsFailure)
        {
            return Result.Failure<FirmSummary>(details.Error);
        }

        await _context.SaveChangesAsync(cancellationToken);
        await _provisioner.SyncAsync(firm.TenantId, firm.Id, cancellationToken);

        return Result.Success((await DescribeAsync([firm], null, cancellationToken))[0]);
    }

    /// <inheritdoc />
    public async Task<Result<FirmTax>> ReadTaxAsync(CancellationToken cancellationToken = default)
    {
        Firm? firm = _tenantContext.FirmId is null ? null : await CurrentFirmAsync(cancellationToken);

        return firm is null
            ? Result.Failure<FirmTax>(NoFirmInSession)
            : Result.Success(new FirmTax(firm.TaxRegime, firm.StateCode));
    }

    /// <inheritdoc />
    public async Task<Result<FirmTax>> SaveTaxAsync(
        FirmTax request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        Firm? firm = _tenantContext.FirmId is { } id
            ? await _context.Firms.FirstOrDefaultAsync(candidate => candidate.Id == id, cancellationToken)
            : null;

        if (firm is null)
        {
            return Result.Failure<FirmTax>(NoFirmInSession);
        }

        Result changed = firm.ChangeTaxRegime(request.Regime, request.StateCode);

        if (changed.IsFailure)
        {
            return Result.Failure<FirmTax>(changed.Error);
        }

        // The accounts come first. A firm put on GST without them could not post a bill,
        // while an account nothing posts to yet does no harm.
        await _seeder.EnsureTaxAccountsAsync(firm, cancellationToken);
        await _context.SaveChangesAsync(cancellationToken);
        await _provisioner.SyncAsync(firm.TenantId, firm.Id, cancellationToken);

        return Result.Success(new FirmTax(firm.TaxRegime, firm.StateCode));
    }

    private static Result Apply(Firm firm, SaveFirmRequest request)
    {
        firm.SetArabicName(request.NameArabic);

        Result tax = firm.SetTaxRegistrationNumber(request.TaxRegistrationNumber);

        if (tax.IsFailure)
        {
            return tax;
        }

        if (request.IsActive)
        {
            firm.Activate();
        }
        else
        {
            firm.Deactivate();
        }

        return Result.Success();
    }

    /// <inheritdoc />
    public async Task<Result<CopyMastersResult>> CopyMastersAsync(
        Guid firmId,
        CopyMastersRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        // Reading one firm's books and writing another's is the company's decision, as
        // adding the firm was.
        if (!(await _reach.ReadAsync(cancellationToken)).Unrestricted)
        {
            return Result.Failure<CopyMastersResult>(Error.Forbidden(
                "Firm.CompanyAdministratorsOnly",
                "Only an administrator of the whole company can copy masters between firms."));
        }

        Result<IReadOnlyList<string>> masters = CopiedMasters.WithNeeds(request.Masters);

        if (masters.IsFailure)
        {
            return Result.Failure<CopyMastersResult>(masters.Error);
        }

        if (request.FromFirmId == firmId)
        {
            return Result.Failure<CopyMastersResult>(Error.Validation(
                "Firm.CopyFromItself", "Choose another firm to copy from."));
        }

        FirmId to = new(firmId);
        FirmId from = new(request.FromFirmId);

        // Both of the company's: the filter on firms keeps another company's out of sight.
        Firm? target = await _context.Firms.AsNoTracking()
            .Include(firm => firm.Branches)
            .FirstOrDefaultAsync(firm => firm.Id == to, cancellationToken);

        if (target is null)
        {
            return Result.Failure<CopyMastersResult>(Error.NotFound(
                "Firm.NotFound", "There is no such firm."));
        }

        if (!await _context.Firms.AnyAsync(firm => firm.Id == from, cancellationToken))
        {
            return Result.Failure<CopyMastersResult>(Error.NotFound(
                "Firm.CopySourceNotFound", "There is no such firm to copy from."));
        }

        Branch? head = target.Branches.FirstOrDefault(branch => branch.IsHeadOffice)
            ?? target.Branches.FirstOrDefault();

        if (head is null)
        {
            return Result.Failure<CopyMastersResult>(Error.Conflict(
                "Firm.NoHeadOffice", "The firm has no branch for its warehouses to be in."));
        }

        MasterCopyOrder order = new(
            _tenantContext.TenantId,
            from,
            to,
            head.Id,
            _currentUser.IsAuthenticated ? _currentUser.UserId.Value : Guid.Empty,
            target.BaseCurrency.Code,
            masters.Value);

        IReadOnlyList<CopiedRecords> records;

        try
        {
            records = await _copier.CopyAsync(order, cancellationToken);
        }
        catch (Npgsql.PostgresException clash) when (clash.SqlState == Npgsql.PostgresErrorCodes.UniqueViolation)
        {
            // Another copy, or somebody adding a record, got there first: the whole copy was
            // undone, and the same request again finds what that added and keeps it.
            return Result.Failure<CopyMastersResult>(Error.Conflict(
                "Firm.CopyClashed",
                "A record with the same code was added to the firm while copying. Nothing was copied; try again."));
        }

        return Result.Success(new CopyMastersResult(request.FromFirmId, firmId, masters.Value, records));
    }

    /// <summary>Makes a new firm's store, where it has one of its own, and its first records.</summary>
    /// <param name="firm">The firm, already saved.</param>
    /// <param name="head">Its head office.</param>
    /// <param name="storage">Where its books are kept.</param>
    private async Task OpenBooksAsync(Firm firm, Branch head, FirmStorage storage)
    {
        if (storage != FirmStorage.Shared)
        {
            string tenantCode = await _context.Tenants
                .Where(tenant => tenant.Id == firm.TenantId)
                .Select(tenant => tenant.Code)
                .FirstAsync(CancellationToken.None);

            await _provisioner.ProvisionAsync(
                firm.TenantId, tenantCode, firm.Id, firm.Code, storage, CancellationToken.None);
        }

        // Seeded in the new firm's scope, not the one it was added from: the books follow
        // the firm in scope, and the firm in session may keep its books elsewhere.
        using (_tenantContext.BeginScope(firm.TenantId, firm.Id, head.Id))
        {
            await _seeder.SetUpFirmAsync(firm, CancellationToken.None);
        }
    }

    /// <summary>
    /// Takes back a firm whose books could not be opened, so that it can be added again
    /// under the same code instead of standing in the list with nothing behind it.
    /// </summary>
    /// <param name="firm">The firm.</param>
    private async Task TakeBackAsync(Firm firm)
    {
        FirmId firmId = firm.Id;
        _context.ChangeTracker.Clear();

        try
        {
            await _context.Set<UserFirmAccess>().Where(access => access.FirmId == firmId)
                .ExecuteDeleteAsync(CancellationToken.None);
            await _context.Set<Branch>().Where(branch => branch.FirmId == firmId)
                .ExecuteDeleteAsync(CancellationToken.None);
            await _context.Firms.Where(candidate => candidate.Id == firmId)
                .ExecuteDeleteAsync(CancellationToken.None);
        }
        catch (Npgsql.PostgresException refused)
        {
            // Its first records already refer to it. What went wrong with them is what the
            // caller is told; this is for whoever puts the firm right.
            LogNotTakenBack(_logger, refused, firm.Code);
        }
    }

    [LoggerMessage(EventId = 4210, Level = LogLevel.Error, Message = "Firm {Firm} could not be set up, nor taken back; it is in the list without its books.")]
    private static partial void LogNotTakenBack(ILogger logger, Exception exception, string firm);

    private async Task<Firm?> CurrentFirmAsync(CancellationToken cancellationToken) =>
        _tenantContext.FirmId is { } id
            ? await _context.Firms.AsNoTracking().FirstOrDefaultAsync(firm => firm.Id == id, cancellationToken)
            : await _context.Firms.AsNoTracking().OrderBy(firm => firm.Code).FirstOrDefaultAsync(cancellationToken);

    private async Task<IReadOnlyList<FirmSummary>> DescribeAsync(
        IReadOnlyList<Firm> firms,
        Func<Branch, bool>? branchFilter,
        CancellationToken cancellationToken)
    {
        List<FirmId> ids = [.. firms.Select(firm => firm.Id)];
        var access = await _context.Users.AsNoTracking()
            .SelectMany(user => user.FirmAccess, (user, row) => new { user.Id, row.FirmId, row.BranchId })
            .Where(row => ids.Contains(row.FirmId))
            .ToListAsync(cancellationToken);

        return
        [
            .. firms.Select(firm => new FirmSummary(
                firm.Id.Value,
                firm.Code,
                firm.Name,
                firm.NameArabic,
                firm.BaseCurrency.Code,
                firm.TaxRegistrationNumber,
                firm.IsActive,
                access.Where(row => row.FirmId == firm.Id).Select(row => row.Id).Distinct().Count(),
                [
                    .. firm.Branches
                        .Where(branch => branchFilter?.Invoke(branch) ?? true)
                        .OrderByDescending(branch => branch.IsHeadOffice)
                        .ThenBy(branch => branch.Code, StringComparer.Ordinal)
                        .Select(branch => new BranchSummary(
                            branch.Id.Value,
                            branch.Code,
                            branch.Name,
                            branch.NameArabic,
                            branch.IsHeadOffice,
                            branch.IsActive,
                            branch.AddressLine1,
                            branch.Phone,
                            branch.Email,
                            access.Where(row => row.BranchId == branch.Id).Select(row => row.Id).Distinct().Count())),
                ])),
        ];
    }
}
