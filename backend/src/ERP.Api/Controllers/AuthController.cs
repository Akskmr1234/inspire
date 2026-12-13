using System.Security.Claims;
using System.Text.Json.Serialization;
using Asp.Versioning;
using ERP.Application.Abstractions.Security;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ERP.Api.Controllers;

/// <summary>Sign-in, token renewal, sign-out, and password change.</summary>
[ApiController]
[ApiVersion("1.0")]
[Route("api/v{version:apiVersion}/auth")]
[Produces("application/json")]
public sealed class AuthController : ApiControllerBase
{
    private readonly IAuthenticationService _authentication;

    /// <summary>Initialises a new instance of the <see cref="AuthController"/> class.</summary>
    /// <param name="authentication">The authentication service.</param>
    public AuthController(IAuthenticationService authentication) =>
        _authentication = authentication;

    /// <summary>Signs in with a user name or email address and a password.</summary>
    /// <param name="request">The credentials.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>An access token, a refresh token, and when the access token expires.</returns>
    /// <response code="200">Signed in.</response>
    /// <response code="401">
    /// The credentials were rejected. Deliberately the same response for an unknown
    /// user, a wrong password, a disabled account, and a locked one.
    /// </response>
    [HttpPost("login")]
    [AllowAnonymous]
    [ProducesResponseType(typeof(AuthenticationResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> LoginAsync(
        [FromBody] LoginRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        // Named arguments deliberately: every parameter after Password is a
        // nullable string, so a positional call silently puts the user agent in
        // the tenant-code slot the moment the signature changes.
        Result<AuthenticationResponse> result = await _authentication.SignInAsync(
            new SignInRequest(
                UserName: request.UserName,
                Password: request.Password,
                TenantCode: request.TenantCode,
                UserAgent: Request.Headers.UserAgent.ToString(),
                IpAddress: HttpContext.Connection.RemoteIpAddress?.ToString()),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Finishes a sign-in with a code from the user's second factor.</summary>
    /// <param name="request">The ticket from the password step, the factor, and its code.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The tokens.</returns>
    /// <response code="200">Signed in.</response>
    /// <response code="401">The ticket expired or the code was wrong.</response>
    [HttpPost("mfa/verify")]
    [AllowAnonymous]
    [ProducesResponseType(typeof(AuthenticationResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> VerifyMfaAsync(
        [FromBody] MfaVerifyRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        Result<AuthenticationResponse> result = await _authentication.VerifyMfaCodeAsync(
            new MfaCodeRequest(
                Ticket: request.Ticket,
                FactorId: request.FactorId,
                Code: request.Code,
                UserAgent: Request.Headers.UserAgent.ToString(),
                IpAddress: HttpContext.Connection.RemoteIpAddress?.ToString()),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Sends a sign-in request to the user's phone.</summary>
    /// <param name="request">The ticket from the password step and the push factor.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>What to poll with.</returns>
    /// <response code="200">Sent.</response>
    /// <response code="401">The ticket expired.</response>
    [HttpPost("mfa/push")]
    [AllowAnonymous]
    [ProducesResponseType(typeof(MfaPushStarted), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> SendMfaPushAsync(
        [FromBody] MfaPushRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        Result<MfaPushStarted> result = await _authentication.SendMfaPushAsync(
            request.Ticket, request.FactorId, cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Asks whether the phone approved the sign-in.</summary>
    /// <param name="request">The two tickets.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The tokens once approved.</returns>
    /// <response code="200">Approved: signed in.</response>
    /// <response code="202">Not answered yet: ask again in a moment.</response>
    /// <response code="401">A ticket expired.</response>
    [HttpPost("mfa/push/poll")]
    [AllowAnonymous]
    [ProducesResponseType(typeof(AuthenticationResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status202Accepted)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> PollMfaPushAsync(
        [FromBody] MfaPollRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        Result<AuthenticationResponse?> result = await _authentication.PollMfaPushAsync(
            new MfaPushPollRequest(
                Ticket: request.Ticket,
                PushTicket: request.PushTicket,
                UserAgent: Request.Headers.UserAgent.ToString(),
                IpAddress: HttpContext.Connection.RemoteIpAddress?.ToString()),
            cancellationToken);

        if (result.IsFailure)
        {
            return Problem(result.Error);
        }

        return result.Value is { } signedIn ? Ok(signedIn) : Accepted();
    }

    /// <summary>Exchanges a refresh token for a new token pair.</summary>
    /// <param name="request">The refresh token.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>A new access token and refresh token.</returns>
    /// <response code="200">Renewed.</response>
    /// <response code="401">
    /// The refresh token was unusable. Note that presenting an already-used token
    /// revokes the entire session family, because reuse cannot be distinguished
    /// from theft.
    /// </response>
    [HttpPost("refresh")]
    [AllowAnonymous]
    [ProducesResponseType(typeof(AuthenticationResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> RefreshAsync(
        [FromBody] RefreshTokenRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        Result<AuthenticationResponse> result = await _authentication.RefreshAsync(
            new RefreshRequest(
                RefreshToken: request.RefreshToken,
                TenantCode: request.TenantCode,
                UserAgent: Request.Headers.UserAgent.ToString(),
                IpAddress: HttpContext.Connection.RemoteIpAddress?.ToString()),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Signs out, ending the session.</summary>
    /// <param name="request">The refresh token to revoke.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>No content.</returns>
    /// <response code="204">
    /// Signed out. Returned even for an unrecognised token: the desired state
    /// already holds, and distinguishing the cases would reveal whether a given
    /// token ever existed.
    /// </response>
    [HttpPost("logout")]
    [AllowAnonymous]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> LogoutAsync(
        [FromBody] RefreshTokenRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        await _authentication.SignOutAsync(
            request.RefreshToken, request.TenantCode, cancellationToken);

        return NoContent();
    }

    /// <summary>Changes the signed-in user's password.</summary>
    /// <param name="request">The current and replacement passwords.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>No content.</returns>
    /// <response code="204">Changed. Every other session for this user is ended.</response>
    /// <response code="400">The current password was wrong, or the new one fails policy.</response>
    /// <response code="401">Not signed in.</response>
    [HttpPost("change-password")]
    [Authorize]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> ChangePasswordAsync(
        [FromBody] ChangePasswordRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        string? subject = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub");

        if (!Guid.TryParse(subject, out Guid userId))
        {
            return Unauthorized();
        }

        Result result = await _authentication.ChangePasswordAsync(
            UserId.From(userId), request.CurrentPassword, request.NewPassword, cancellationToken);

        return result.IsSuccess ? NoContent() : Problem(result.Error);
    }

    /// <summary>A user's first sign-in: their email address, name and, where due, their own password.</summary>
    /// <param name="request">What they give.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>A fresh sign-in carrying the completed profile.</returns>
    /// <remarks>
    /// An administrator adds a user with no more than a sign-in name, a starting password
    /// and roles; the user gives the rest here before anything else. Where the password is
    /// changed, every other sign-in ends, as a password change does.
    /// </remarks>
    /// <response code="200">Completed; the new tokens.</response>
    /// <response code="400">A name or address is missing or invalid, or the new password fails policy.</response>
    /// <response code="401">Not signed in.</response>
    /// <response code="409">Another user already has that email address.</response>
    [HttpPost("complete-profile")]
    [Authorize]
    [ProducesResponseType(typeof(AuthenticationResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> CompleteProfileAsync(
        [FromBody] CompleteProfileRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        string? subject = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub");

        if (!Guid.TryParse(subject, out Guid userId))
        {
            return Unauthorized();
        }

        Result<AuthenticationResponse> result = await _authentication.CompleteProfileAsync(
            UserId.From(userId),
            request,
            Request.Headers.UserAgent.ToString(),
            HttpContext.Connection.RemoteIpAddress?.ToString(),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Returns the signed-in user's effective permissions.</summary>
    /// <param name="permissionChecker">The permission checker.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Every permission code the caller holds.</returns>
    /// <remarks>
    /// The client uses this to build the menu and to enable or disable actions, so
    /// a user is not offered buttons that will refuse them. It is not a security
    /// boundary - every endpoint still checks for itself.
    /// </remarks>
    /// <response code="200">The permission codes.</response>
    [HttpGet("permissions")]
    [Authorize]
    [ProducesResponseType(typeof(IReadOnlyCollection<string>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetPermissionsAsync(
        [FromServices] IPermissionChecker permissionChecker,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(permissionChecker);

        string? subject = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub");

        if (!Guid.TryParse(subject, out Guid userId))
        {
            return Unauthorized();
        }

        IReadOnlySet<string> permissions = await permissionChecker.GetPermissionsAsync(
            UserId.From(userId), cancellationToken);

        return Ok(permissions.OrderBy(p => p, StringComparer.Ordinal).ToArray());
    }

    /// <summary>Returns the current signed-in user's profile and tenancy context.</summary>
    /// <returns>The user profile.</returns>
    /// <response code="200">The profile.</response>
    /// <response code="401">Not signed in.</response>
    [HttpGet("me")]
    [Authorize]
    [ProducesResponseType(typeof(UserProfileResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    public IActionResult GetCurrentUserProfile()
    {
        string? subject = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub");

        if (!Guid.TryParse(subject, out Guid userId))
        {
            return Unauthorized();
        }

        string userName = User.FindFirstValue("unique_name")
            ?? User.FindFirstValue(ClaimTypes.Name)
            ?? string.Empty;

        string displayName = User.FindFirstValue(ClaimTypes.Name)
            ?? (string.IsNullOrWhiteSpace(userName) ? "User" : userName);

        string email = User.FindFirstValue(ClaimTypes.Email)
            ?? User.FindFirstValue("email")
            ?? string.Empty;

        string? tenantIdStr = User.FindFirstValue("tenant_id");
        _ = Guid.TryParse(tenantIdStr, out Guid tenantId);

        string? firmIdStr = User.FindFirstValue("firm_id");
        Guid? firmId = Guid.TryParse(firmIdStr, out Guid fId) ? fId : null;

        string? branchIdStr = User.FindFirstValue("branch_id");
        Guid? branchId = Guid.TryParse(branchIdStr, out Guid bId) ? bId : null;

        string[] roles = User.FindAll(ClaimTypes.Role)
            .Select(c => c.Value)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();

        bool mustChangePassword = User.FindFirstValue("must_change_password") == "true";
        bool mustCompleteProfile = User.FindFirstValue("must_complete_profile") == "true";

        return Ok(new UserProfileResponse(
            UserId: userId,
            UserName: userName,
            DisplayName: displayName,
            Email: email,
            TenantId: tenantId,
            FirmId: firmId,
            BranchId: branchId,
            Roles: roles,
            MustChangePassword: mustChangePassword,
            MustCompleteProfile: mustCompleteProfile));
    }
}

/// <summary>Credentials for signing in.</summary>
/// <param name="UserName">The sign-in name or email address.</param>
/// <param name="Password">The password.</param>
/// <param name="TenantCode">
/// The company code to sign in to. Optional where the installation holds exactly
/// one tenant, which is the usual on-premises case.
/// </param>
public sealed record LoginRequest(
    string UserName,
    string Password,
    string? TenantCode = null);

/// <summary>A refresh token.</summary>
/// <param name="RefreshToken">The token issued previously.</param>
/// <param name="TenantCode">
/// The company code. Required because refresh and sign-out arrive
/// unauthenticated and refresh tokens are tenant-scoped; without it the token
/// cannot be found. The client already holds it from sign-in.
/// </param>
public sealed record RefreshTokenRequest(string RefreshToken, string? TenantCode = null);

/// <summary>A password change.</summary>
/// <param name="CurrentPassword">The existing password.</param>
/// <param name="NewPassword">The replacement.</param>
public sealed record ChangePasswordRequest(string CurrentPassword, string NewPassword);

/// <summary>Profile details for the currently signed-in user.</summary>
/// <param name="UserId">The user identifier.</param>
/// <param name="UserName">The sign-in name.</param>
/// <param name="DisplayName">The user's display name.</param>
/// <param name="Email">The user's email address.</param>
/// <param name="TenantId">The tenant identifier.</param>
/// <param name="FirmId">The active firm identifier, if any.</param>
/// <param name="BranchId">The active branch identifier, if any.</param>
/// <param name="Roles">The assigned roles.</param>
/// <param name="MustChangePassword">Whether a password reset is required.</param>
/// <param name="MustCompleteProfile">Whether the user has still to give their email address and name.</param>
public sealed record UserProfileResponse(
    Guid UserId,
    string UserName,
    string DisplayName,
    string Email,
    Guid TenantId,
    Guid? FirmId,
    Guid? BranchId,
    IReadOnlyCollection<string> Roles,
    bool MustChangePassword,
    bool MustCompleteProfile = false);

/// <summary>A code to finish signing in with.</summary>
/// <param name="Ticket">The ticket from the password step.</param>
/// <param name="FactorId">The factor the code comes from.</param>
/// <param name="Code">The code.</param>
public sealed record MfaVerifyRequest(string Ticket, [property: JsonRequired] Guid FactorId, string Code);

/// <summary>A push to send.</summary>
/// <param name="Ticket">The ticket from the password step.</param>
/// <param name="FactorId">The push factor.</param>
public sealed record MfaPushRequest(string Ticket, [property: JsonRequired] Guid FactorId);

/// <summary>A push to ask about.</summary>
/// <param name="Ticket">The ticket from the password step.</param>
/// <param name="PushTicket">The ticket from sending the push.</param>
public sealed record MfaPollRequest(string Ticket, string PushTicket);
