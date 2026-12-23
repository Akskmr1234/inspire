using System.Text.Json.Serialization;
using Asp.Versioning;
using ERP.Application.Abstractions.Security;
using ERP.Application.Platform.Firms;
using ERP.Application.Platform.Settings;
using ERP.Domain.Taxation;
using ERP.Identity.Authorization;
using ERP.SharedKernel.Results;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ERP.Api.Controllers;

/// <summary>The firm's named blocks of configuration, shared by every workstation.</summary>
/// <remarks>
/// Reading needs only a signed-in user of the firm: the entry screens consult these
/// settings to decide what to offer, and a cashier who could not read them would get a
/// screen configured for nobody. Changing them is an administrator's decision.
/// </remarks>
[ApiController]
[ApiVersion("1.0")]
[Route("api/v{version:apiVersion}/settings")]
[Authorize]
[Produces("application/json")]
public sealed class SettingsController : ApiControllerBase
{
    private const string PrintingBlock = "printing";

    private readonly ISender _sender;
    private readonly IDocumentAccess _access;
    private readonly IFirmAdministration _firms;

    /// <summary>Initialises a new instance of the <see cref="SettingsController"/> class.</summary>
    /// <param name="sender">The mediator.</param>
    /// <param name="access">What the caller may do with each kind of document.</param>
    /// <param name="firms">The tenant's firms, whose tax is set here.</param>
    public SettingsController(ISender sender, IDocumentAccess access, IFirmAdministration firms)
    {
        _sender = sender;
        _access = access;
        _firms = firms;
    }

    /// <summary>Reads the rules the firm chose that the server enforces.</summary>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The policies, or the defaults where none were chosen.</returns>
    /// <remarks>
    /// Readable by anybody signed in: the sales screen needs to know whether a credit
    /// limit warns or blocks, and the stock screens whether stock may go below zero,
    /// before they say anything about it.
    /// </remarks>
    [HttpGet("policies")]
    [ProducesResponseType(typeof(FirmPolicies), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetPoliciesAsync(CancellationToken cancellationToken)
    {
        Result<FirmPolicies> result = await _sender.Send(
            new GetFirmPoliciesQuery(), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Replaces the rules the firm chose that the server enforces.</summary>
    /// <param name="request">The policies, whole.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>No content on success.</returns>
    [HttpPut("policies")]
    [RequiresPermission("platform", "setting", "edit")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> SavePoliciesAsync(
        [FromBody] FirmPolicies request,
        CancellationToken cancellationToken)
    {
        Result result = await _sender.Send(
            new SaveFirmPoliciesCommand(request), cancellationToken);

        return result.IsSuccess ? NoContent() : Problem(result.Error);
    }

    /// <summary>Reads the tax the firm's documents are charged under.</summary>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The tax system and the state the firm trades from.</returns>
    /// <remarks>Readable by anybody signed in: every entry screen shows or hides tax by it.</remarks>
    [HttpGet("tax")]
    [ProducesResponseType(typeof(FirmTax), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetTaxAsync(CancellationToken cancellationToken)
    {
        Result<FirmTax> result = await _firms.ReadTaxAsync(cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>
    /// Changes the tax the firm's documents are charged under. Those already saved keep the
    /// tax they were saved with.
    /// </summary>
    /// <param name="request">The tax system, and the state the firm trades from.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The tax as it now stands.</returns>
    [HttpPut("tax")]
    [RequiresPermission("platform", "setting", "edit")]
    [ProducesResponseType(typeof(FirmTax), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> SaveTaxAsync(
        [FromBody] SaveFirmTaxRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        Result<FirmTax> result = await _firms.SaveTaxAsync(
            new FirmTax(request.Regime, request.StateCode), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Reads the firm's themes: its own, and its branches' and roles'.</summary>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The themes, or none where none were chosen.</returns>
    [HttpGet("themes")]
    [ProducesResponseType(typeof(FirmThemes), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetThemesAsync(CancellationToken cancellationToken)
    {
        Result<FirmThemes> result = await _sender.Send(new GetFirmThemesQuery(), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Reads the theme of the person signed in, in the firm and branch they are working in.</summary>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>Each part of the theme, with the role, branch or firm it came from.</returns>
    /// <remarks>
    /// Readable by anybody signed in: every screen asks for it as the application opens.
    /// A part no level chose is null, and the screens keep their own.
    /// </remarks>
    [HttpGet("themes/mine")]
    [ProducesResponseType(typeof(EffectiveTheme), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetMyThemeAsync(CancellationToken cancellationToken)
    {
        Result<EffectiveTheme> result = await _sender.Send(new GetMyThemeQuery(), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Replaces the firm's themes.</summary>
    /// <param name="request">The themes, whole.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>No content on success.</returns>
    [HttpPut("themes")]
    [RequiresPermission("platform", "setting", "edit")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> SaveThemesAsync(
        [FromBody] FirmThemes request,
        CancellationToken cancellationToken)
    {
        Result result = await _sender.Send(new SaveFirmThemesCommand(request), cancellationToken);

        return result.IsSuccess ? NoContent() : Problem(result.Error);
    }

    /// <summary>Reads one block of the firm's configuration.</summary>
    /// <param name="key">The block's name.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The block, with a null value where none has been saved.</returns>
    [HttpGet("{key}")]
    [ProducesResponseType(typeof(FirmSettingResponse), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetAsync(string key, CancellationToken cancellationToken)
    {
        Result<FirmSettingResponse> result = await _sender.Send(
            new GetFirmSettingQuery(key), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Replaces one block of the firm's configuration.</summary>
    /// <param name="key">The block's name.</param>
    /// <param name="request">The document.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>No content on success.</returns>
    [HttpPut("{key}")]
    [RequiresAnyPermission("platform:setting:edit", "printing:template:edit")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> SaveAsync(
        string key,
        [FromBody] SaveFirmSettingRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        // How documents print is one block, designed under a right of its own.
        string right = string.Equals(key, PrintingBlock, StringComparison.OrdinalIgnoreCase)
            ? "printing:template"
            : "platform:setting";

        if (await RefusalAsync(_access, right, "edit", cancellationToken) is { } refusal)
        {
            return refusal;
        }

        Result result = await _sender.Send(
            new SaveFirmSettingCommand(key, request.Value), cancellationToken);

        return result.IsSuccess ? NoContent() : Problem(result.Error);
    }
}

/// <summary>The tax a firm is to charge.</summary>
/// <param name="Regime">The tax system, or none.</param>
/// <param name="StateCode">The state the firm trades from; needed under Indian GST.</param>
public sealed record SaveFirmTaxRequest([property: JsonRequired] TaxRegime Regime, string? StateCode);

/// <summary>A block of configuration to save.</summary>
/// <param name="Value">The document, as the client serialises it.</param>
public sealed record SaveFirmSettingRequest([property: JsonRequired] string Value);
