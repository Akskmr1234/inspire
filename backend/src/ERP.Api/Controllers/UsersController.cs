using System.Text.Json.Serialization;
using Asp.Versioning;
using ERP.Application.Abstractions.Security;
using ERP.Application.Platform.Users;
using ERP.Identity.Authorization;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ERP.Api.Controllers;

/// <summary>Users, and the roles they hold.</summary>
/// <remarks>
/// A user is created with a starting password that has to be changed at their first
/// sign-in, so the administrator who typed it is never left knowing a working one.
/// </remarks>
[ApiController]
[ApiVersion("1.0")]
[Authorize]
[Route("api/v{version:apiVersion}/platform/users")]
[Produces("application/json")]
public sealed class UsersController : ApiControllerBase
{
    private readonly IUserAdministration _administration;
    private readonly IMfaAdministration _mfa;
    private readonly IAdministrativeReach _reach;

    /// <summary>Initialises a new instance of the <see cref="UsersController"/> class.</summary>
    /// <param name="administration">User and role administration.</param>
    /// <param name="mfa">Users' second factors.</param>
    /// <param name="reach">Whom the person signed in may manage: the people of their own firms.</param>
    public UsersController(IUserAdministration administration, IMfaAdministration mfa, IAdministrativeReach reach)
    {
        _administration = administration;
        _mfa = mfa;
        _reach = reach;
    }

    /// <summary>Lists the users.</summary>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Every user.</returns>
    [HttpGet]
    [RequiresPermission("platform", "user", "view")]
    [ProducesResponseType(typeof(IReadOnlyList<UserSummary>), StatusCodes.Status200OK)]
    public async Task<IActionResult> ListAsync(CancellationToken cancellationToken) =>
        Ok(await _administration.ListUsersAsync(cancellationToken));

    /// <summary>Creates a user.</summary>
    /// <param name="request">The user, with a starting password and their roles.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The user.</returns>
    [HttpPost]
    [RequiresPermission("platform", "user", "create")]
    [ProducesResponseType(typeof(UserSummary), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> CreateAsync(
        [FromBody] SaveUserRequest request,
        CancellationToken cancellationToken)
    {
        Result<UserSummary> result = await _administration.CreateUserAsync(request, cancellationToken);

        return result.IsSuccess
            ? Created($"{Request.Path.Value?.TrimEnd('/')}/{result.Value.UserId}", result.Value)
            : Problem(result.Error);
    }

    /// <summary>Corrects a user: details, roles, and whether they may sign in.</summary>
    /// <param name="id">The user.</param>
    /// <param name="request">The user as they should be. The password is ignored.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The user as they now stand.</returns>
    [HttpPut("{id:guid}")]
    [RequiresPermission("platform", "user", "edit")]
    [ProducesResponseType(typeof(UserSummary), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> UpdateAsync(
        Guid id,
        [FromBody] SaveUserRequest request,
        CancellationToken cancellationToken)
    {
        Result<UserSummary> result = await _administration.UpdateUserAsync(id, request, cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Sets a new starting password, to be changed at the next sign-in.</summary>
    /// <param name="id">The user.</param>
    /// <param name="request">The new password.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Nothing, on success.</returns>
    [HttpPost("{id:guid}/reset-password")]
    [RequiresPermission("platform", "user", "edit")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> ResetPasswordAsync(
        Guid id,
        [FromBody] ResetPasswordRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        Result result = await _administration.ResetPasswordAsync(id, request.Password, cancellationToken);

        return result.IsSuccess ? NoContent() : Problem(result.Error);
    }

    /// <summary>Removes every second factor a user has, for one who lost their phone.</summary>
    /// <param name="id">The user.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>How many factors were removed.</returns>
    [HttpPost("{id:guid}/reset-mfa")]
    [RequiresPermission("platform", "user", "edit")]
    [ProducesResponseType(typeof(MfaResetResponse), StatusCodes.Status200OK)]
    public async Task<IActionResult> ResetMfaAsync(Guid id, CancellationToken cancellationToken)
    {
        // Only somebody the administrator manages: another firm's people, or an
        // administrator of the whole company, are not theirs to strip of a second factor.
        if (!await _reach.ManagesAsync(UserId.From(id), cancellationToken))
        {
            return Problem(Error.NotFound("User.NotFound", "That user does not exist."));
        }

        Result<int> result = await _mfa.ResetAsync(UserId.From(id), cancellationToken);

        return result.IsSuccess ? Ok(new MfaResetResponse(result.Value)) : Problem(result.Error);
    }
}

/// <summary>What resetting a user's second factors did.</summary>
/// <param name="Removed">How many factors were removed.</param>
public sealed record MfaResetResponse(int Removed);

/// <summary>A new starting password.</summary>
/// <param name="Password">The password, to be changed at the next sign-in.</param>
public sealed record ResetPasswordRequest([property: JsonRequired] string Password);
