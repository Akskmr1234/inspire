using Asp.Versioning;
using ERP.Application.Platform.Settings;
using ERP.SharedKernel.Results;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ERP.Api.Controllers;

/// <summary>A company's sign-in look, for the sign-in screen before anybody has signed in.</summary>
[ApiController]
[ApiVersion("1.0")]
[Route("api/v{version:apiVersion}/auth/branding")]
[Produces("application/json")]
public sealed class SignInBrandingController : ApiControllerBase
{
    private readonly ISender _sender;

    /// <summary>Initialises a new instance of the <see cref="SignInBrandingController"/> class.</summary>
    /// <param name="sender">The mediator.</param>
    public SignInBrandingController(ISender sender) => _sender = sender;

    /// <summary>Reads a company's name, logo and colours by its code.</summary>
    /// <param name="company">The company code, as typed on the sign-in form.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Its name, logo, colour and light or dark.</returns>
    /// <remarks>
    /// Anonymous, as the screen that asks is the one before signing in. It says what a
    /// company's own sign-in page would show anyway - its name, the logo and colours of
    /// its first firm - and nothing about its people or its books. Asked again each time,
    /// not kept by the browser, so a logo or colour just saved shows at once.
    /// </remarks>
    /// <response code="200">The company's look.</response>
    /// <response code="404">No active company has that code.</response>
    [HttpGet("{company}")]
    [AllowAnonymous]
    [ProducesResponseType(typeof(LoginBranding), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public Task<IActionResult> GetAsync(string company, CancellationToken cancellationToken) =>
        SendAsync(company, cancellationToken);

    /// <summary>Reads the look of the only company there is, for a sign-in with no code.</summary>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Its name, logo, colour and light or dark.</returns>
    /// <remarks>
    /// Where there is one company, signing in needs no code, so the sign-in screen can take
    /// on its look before anything is typed. Where there are several, nobody can say
    /// which is meant: not found, and the screen keeps the application's own look.
    /// </remarks>
    /// <response code="200">The only company's look.</response>
    /// <response code="404">There is no company, or more than one.</response>
    [HttpGet]
    [AllowAnonymous]
    [ProducesResponseType(typeof(LoginBranding), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public Task<IActionResult> GetOnlyAsync(CancellationToken cancellationToken) =>
        SendAsync(null, cancellationToken);

    private async Task<IActionResult> SendAsync(string? company, CancellationToken cancellationToken)
    {
        Result<LoginBranding> result = await _sender.Send(new GetLoginBrandingQuery(company), cancellationToken);

        if (result.IsFailure)
        {
            return Problem(result.Error);
        }

        Response.Headers.CacheControl = "no-cache";

        return Ok(result.Value);
    }
}
