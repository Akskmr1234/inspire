using Asp.Versioning;
using ERP.Application.Abstractions.Security;
using ERP.Application.Platform.Firms;
using ERP.Identity.Authorization;
using ERP.SharedKernel.Results;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ERP.Api.Controllers;

/// <summary>The tenant's firms: listing, adding and correcting them.</summary>
[ApiController]
[ApiVersion("1.0")]
[Authorize]
[Route("api/v{version:apiVersion}/platform/firms")]
[Produces("application/json")]
public sealed class FirmsController : ApiControllerBase
{
    private readonly IFirmAdministration _firms;
    private readonly IFirmDatabaseAdministration _databases;
    private readonly IFirmMoves _moves;
    private readonly IAdministrativeReach _reach;

    /// <summary>Initialises a new instance of the <see cref="FirmsController"/> class.</summary>
    /// <param name="firms">The firm administration.</param>
    /// <param name="databases">The register of firm databases.</param>
    /// <param name="moves">Moves existing firms into stores of their own.</param>
    /// <param name="reach">
    /// How far the person signed in administers: where a firm's books are kept is for the
    /// administrators of the whole company, not one firm's.
    /// </param>
    public FirmsController(
        IFirmAdministration firms,
        IFirmDatabaseAdministration databases,
        IFirmMoves moves,
        IAdministrativeReach reach)
    {
        _firms = firms;
        _databases = databases;
        _moves = moves;
        _reach = reach;
    }

    /// <summary>
    /// Starts moving a firm's books out of the configuration database into a schema or database
    /// of its own. Runs in the background; nobody should work in the firm until it is done.
    /// </summary>
    /// <param name="id">The firm.</param>
    /// <param name="request">Where to.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The move as it starts.</returns>
    [HttpPost("{id:guid}/move")]
    [RequiresPermission("platform", "firm", "edit")]
    [ProducesResponseType(typeof(FirmMoveStatus), StatusCodes.Status202Accepted)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> MoveAsync(
        Guid id,
        [FromBody] MoveFirmRequest request,
        CancellationToken cancellationToken)
    {
        if (await CompanyOnlyAsync(cancellationToken) is { } refused)
        {
            return refused;
        }

        Result<FirmMoveStatus> result = await _moves.StartAsync(id, request, cancellationToken);

        return result.IsSuccess ? Accepted($"{Request.Path.Value}", result.Value) : Problem(result.Error);
    }

    /// <summary>How a firm's move is going.</summary>
    /// <param name="id">The firm.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The move, or 404 where none was started since the application started.</returns>
    [HttpGet("{id:guid}/move")]
    [RequiresPermission("platform", "firm", "edit")]
    [ProducesResponseType(typeof(FirmMoveStatus), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetMoveAsync(Guid id, CancellationToken cancellationToken) =>
        await CompanyOnlyAsync(cancellationToken) ?? (_moves.Find(id) is { } status ? Ok(status) : NotFound());

    /// <summary>Says which database a firm keeps its books in. The password is never returned.</summary>
    /// <param name="id">The firm.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Where its books are.</returns>
    [HttpGet("{id:guid}/database")]
    [RequiresPermission("platform", "firm", "edit")]
    [ProducesResponseType(typeof(FirmDatabaseView), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetDatabaseAsync(Guid id, CancellationToken cancellationToken)
    {
        if (await CompanyOnlyAsync(cancellationToken) is { } refused)
        {
            return refused;
        }

        Result<FirmDatabaseView> result = await _databases.GetAsync(id, cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Gives a firm a database of its own. It must be reachable and already hold the firm.</summary>
    /// <param name="id">The firm.</param>
    /// <param name="request">Where the database is.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Where its books now are.</returns>
    [HttpPut("{id:guid}/database")]
    [RequiresPermission("platform", "firm", "edit")]
    [ProducesResponseType(typeof(FirmDatabaseView), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> SaveDatabaseAsync(
        Guid id,
        [FromBody] SaveFirmDatabaseRequest request,
        CancellationToken cancellationToken)
    {
        if (await CompanyOnlyAsync(cancellationToken) is { } refused)
        {
            return refused;
        }

        Result<FirmDatabaseView> result = await _databases.SaveAsync(id, request, cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Takes a firm's own database out of use; its books are read from the configuration database again.</summary>
    /// <param name="id">The firm.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Where its books now are.</returns>
    [HttpDelete("{id:guid}/database")]
    [RequiresPermission("platform", "firm", "edit")]
    [ProducesResponseType(typeof(FirmDatabaseView), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> RemoveDatabaseAsync(Guid id, CancellationToken cancellationToken)
    {
        if (await CompanyOnlyAsync(cancellationToken) is { } refused)
        {
            return refused;
        }

        Result<FirmDatabaseView> result = await _databases.RemoveAsync(id, cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Lists every firm with its branches, for the screens that manage them.</summary>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The firms.</returns>
    [HttpGet]
    [RequiresAnyPermission("platform:firm:view", "platform:user:view")]
    [ProducesResponseType(typeof(IReadOnlyList<FirmSummary>), StatusCodes.Status200OK)]
    public async Task<IActionResult> ListAsync(CancellationToken cancellationToken) =>
        Ok(await _firms.ListAsync(cancellationToken));

    /// <summary>Lists the firms and branches the caller may work in, for the firm switcher.</summary>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The caller's firms.</returns>
    [HttpGet("mine")]
    [ProducesResponseType(typeof(IReadOnlyList<FirmSummary>), StatusCodes.Status200OK)]
    public async Task<IActionResult> ListMineAsync(CancellationToken cancellationToken) =>
        Ok(await _firms.ListMineAsync(cancellationToken));

    /// <summary>Adds a firm, set up with a head office, chart of accounts and open year.</summary>
    /// <param name="request">The firm to add.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The firm as added.</returns>
    [HttpPost]
    [RequiresPermission("platform", "firm", "create")]
    [ProducesResponseType(typeof(FirmSummary), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> CreateAsync(
        [FromBody] SaveFirmRequest request,
        CancellationToken cancellationToken)
    {
        Result<FirmSummary> result = await _firms.CreateAsync(request, cancellationToken);

        return result.IsSuccess
            ? Created($"{Request.Path.Value?.TrimEnd('/')}/{result.Value.FirmId}", result.Value)
            : Problem(result.Error);
    }

    /// <summary>Corrects a firm.</summary>
    /// <param name="id">The firm.</param>
    /// <param name="request">The firm as it should be. Its code and currency stay as they were.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The firm as it now stands.</returns>
    [HttpPut("{id:guid}")]
    [RequiresPermission("platform", "firm", "edit")]
    [ProducesResponseType(typeof(FirmSummary), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> UpdateAsync(
        Guid id,
        [FromBody] SaveFirmRequest request,
        CancellationToken cancellationToken)
    {
        Result<FirmSummary> result = await _firms.UpdateAsync(id, request, cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>
    /// Copies masters into a firm from another firm of the company: those chosen, with what
    /// they need. What the firm already has is kept as it is.
    /// </summary>
    /// <param name="id">The firm to copy into.</param>
    /// <param name="request">The firm to copy from, and which masters.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>What was copied.</returns>
    [HttpPost("{id:guid}/copy-masters")]
    [RequiresPermission("platform", "firm", "create")]
    [ProducesResponseType(typeof(CopyMastersResult), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> CopyMastersAsync(
        Guid id,
        [FromBody] CopyMastersRequest request,
        CancellationToken cancellationToken)
    {
        Result<CopyMastersResult> result = await _firms.CopyMastersAsync(id, request, cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>
    /// Refuses somebody who administers only their own firms: which database a firm's books
    /// are kept in, and moving them, are the company's decisions.
    /// </summary>
    private async Task<IActionResult?> CompanyOnlyAsync(CancellationToken cancellationToken) =>
        (await _reach.ReadAsync(cancellationToken)).Unrestricted
            ? null
            : Problem(Error.Forbidden(
                "Firm.CompanyAdministratorsOnly",
                "Only an administrator of the whole company can change where a firm's books are kept."));
}
