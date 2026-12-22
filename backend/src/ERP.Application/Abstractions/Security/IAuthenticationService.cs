using ERP.Domain.Identity;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;

namespace ERP.Application.Abstractions.Security;

/// <summary>Credentials presented at sign-in.</summary>
/// <param name="UserName">The sign-in name or email address.</param>
/// <param name="Password">The plain-text password.</param>
/// <param name="TenantCode">
/// The tenant to sign in to - the "Company" field on the sign-in screen, or the
/// subdomain in a hosted deployment.
/// </param>
/// <param name="UserAgent">The client's user agent, recorded against the session.</param>
/// <param name="IpAddress">The client's address, recorded against the session.</param>
/// <remarks>
/// <para>
/// The tenant code is required because authentication faces a chicken-and-egg
/// problem: the tenant scope must be established before the user table can be
/// queried, but the user is what would identify the tenant. Resolving a code
/// against the unfiltered tenant registry breaks the cycle without weakening
/// isolation.
/// </para>
/// <para>
/// It may be omitted where the deployment holds exactly one tenant, which is the
/// normal on-premises case - see
/// <see cref="IAuthenticationService.SignInAsync"/>. Nobody running a single-firm
/// installation should have to type a company code.
/// </para>
/// </remarks>
public sealed record SignInRequest(
    string UserName,
    string Password,
    string? TenantCode = null,
    string? UserAgent = null,
    string? IpAddress = null);

/// <summary>What a client sends to renew an access token.</summary>
/// <param name="RefreshToken">The refresh token issued previously.</param>
/// <param name="TenantCode">The company code, used to resolve the tenant.</param>
/// <param name="UserAgent">The client's user agent.</param>
/// <param name="IpAddress">The client's IP address.</param>
/// <remarks>
/// <paramref name="TenantCode"/> is required for the same reason sign-in needs
/// it. Refresh arrives unauthenticated, so nothing has established a tenant, and
/// refresh tokens are tenant-scoped: without one the global query filter compares
/// against <c>default(TenantId)</c> and the lookup silently finds nothing.
/// Row-level security would block it in production for the same reason. The
/// client already holds the code from sign-in.
/// </remarks>
public sealed record RefreshRequest(
    string RefreshToken,
    string? TenantCode = null,
    string? UserAgent = null,
    string? IpAddress = null);

/// <summary>The result of a successful sign-in or refresh.</summary>
/// <param name="AccessToken">The signed JWT.</param>
/// <param name="ExpiresAtUtc">When the access token expires.</param>
/// <param name="RefreshToken">
/// The refresh token, returned once and never stored in readable form.
/// </param>
/// <param name="MustChangePassword">
/// Whether the client must send the user to a password-change screen before
/// anything else.
/// </param>
/// <param name="DisplayName">The user's display name.</param>
/// <param name="Mfa">
/// Set when the password was right but a second factor is still needed: the tokens are
/// then empty, and the client finishes sign-in with the ticket.
/// </param>
/// <param name="MustCompleteProfile">
/// Whether the client must ask the user for their email address, first name and last
/// name before anything else: a user an administrator added gives them at their first
/// sign-in.
/// </param>
public sealed record AuthenticationResponse(
    string AccessToken,
    DateTimeOffset ExpiresAtUtc,
    string RefreshToken,
    bool MustChangePassword,
    string DisplayName,
    MfaChallenge? Mfa = null,
    bool MustCompleteProfile = false);

/// <summary>A second factor the user can finish signing in with.</summary>
/// <param name="FactorId">The factor.</param>
/// <param name="Kind">What kind it is.</param>
/// <param name="Label">The user's name for it.</param>
public sealed record MfaFactorChoice(Guid FactorId, MfaFactorKind Kind, string Label);

/// <summary>What the client needs to finish a sign-in with a second factor.</summary>
/// <param name="Ticket">Proof the password step passed, valid for five minutes.</param>
/// <param name="ExpiresAtUtc">When the ticket stops being accepted.</param>
/// <param name="Factors">The user's factors, push first.</param>
public sealed record MfaChallenge(
    string Ticket,
    DateTimeOffset ExpiresAtUtc,
    IReadOnlyList<MfaFactorChoice> Factors);

/// <summary>A code typed to finish signing in.</summary>
/// <param name="Ticket">The ticket from the password step.</param>
/// <param name="FactorId">The factor the code is from.</param>
/// <param name="Code">The code: from the authenticator app, or a backup code.</param>
/// <param name="UserAgent">The client's user-agent string.</param>
/// <param name="IpAddress">The client's IP address.</param>
public sealed record MfaCodeRequest(
    string Ticket,
    Guid FactorId,
    string Code,
    string? UserAgent = null,
    string? IpAddress = null);

/// <summary>A push sent to the user's phone.</summary>
/// <param name="PushTicket">What to poll with.</param>
/// <param name="ExpiresAtUtc">When the push stops being answerable.</param>
public sealed record MfaPushStarted(string PushTicket, DateTimeOffset ExpiresAtUtc);

/// <summary>Asks whether the phone has approved a push.</summary>
/// <param name="Ticket">The ticket from the password step.</param>
/// <param name="PushTicket">The ticket from sending the push.</param>
/// <param name="UserAgent">The client's user-agent string.</param>
/// <param name="IpAddress">The client's IP address.</param>
public sealed record MfaPushPollRequest(
    string Ticket,
    string PushTicket,
    string? UserAgent = null,
    string? IpAddress = null);

/// <summary>Signs users in, renews their tokens, and signs them out.</summary>
/// <remarks>
/// <para>
/// Every failure path returns the same generic error. The domain distinguishes
/// "no such user" from "wrong password" from "account locked" for the security
/// log, but revealing any of that to an unauthenticated caller confirms which
/// user names exist, which is exactly what an attacker enumerating accounts is
/// trying to learn.
/// </para>
/// </remarks>
public interface IAuthenticationService
{
    /// <summary>Signs a user in.</summary>
    /// <param name="request">The credentials.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The tokens, or a generic authentication failure.</returns>
    Task<Result<AuthenticationResponse>> SignInAsync(
        SignInRequest request,
        CancellationToken cancellationToken = default);

    /// <summary>Finishes a sign-in with a code from the user's second factor.</summary>
    /// <param name="request">The ticket and the code.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The tokens, or a generic authentication failure.</returns>
    Task<Result<AuthenticationResponse>> VerifyMfaCodeAsync(
        MfaCodeRequest request,
        CancellationToken cancellationToken = default);

    /// <summary>Sends a sign-in request to the phone behind a push factor.</summary>
    /// <param name="ticket">The ticket from the password step.</param>
    /// <param name="factorId">The push factor.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>What to poll with, or why it could not be sent.</returns>
    Task<Result<MfaPushStarted>> SendMfaPushAsync(
        string ticket,
        Guid factorId,
        CancellationToken cancellationToken = default);

    /// <summary>Finishes a sign-in once the phone has approved the push.</summary>
    /// <param name="request">The two tickets.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The tokens once approved; null while still waiting.</returns>
    Task<Result<AuthenticationResponse?>> PollMfaPushAsync(
        MfaPushPollRequest request,
        CancellationToken cancellationToken = default);

    /// <summary>Exchanges a refresh token for a new pair.</summary>
    /// <param name="request">The refresh token.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The new tokens, or a generic authentication failure.</returns>
    Task<Result<AuthenticationResponse>> RefreshAsync(
        RefreshRequest request,
        CancellationToken cancellationToken = default);

    /// <summary>Signs a user out by revoking a refresh token.</summary>
    /// <param name="refreshToken">The token to revoke.</param>
    /// <param name="tenantCode">
    /// The company code, needed to resolve the tenant. Sign-out arrives
    /// unauthenticated, and refresh tokens are tenant-scoped, so without it the
    /// token cannot be found and the sign-out would silently revoke nothing while
    /// still reporting success.
    /// </param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Success, whether or not the token was found.</returns>
    /// <remarks>
    /// Signing out with an unknown token is not an error. The desired state -
    /// that token cannot be used - already holds, and reporting a failure would
    /// tell the caller whether a given token had ever existed.
    /// </remarks>
    Task<Result> SignOutAsync(
        string refreshToken,
        string? tenantCode = null,
        CancellationToken cancellationToken = default);

    /// <summary>Changes a signed-in user's password.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="currentPassword">The existing password.</param>
    /// <param name="newPassword">The replacement.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Success, or a validation failure.</returns>
    Task<Result> ChangePasswordAsync(
        UserId userId,
        string currentPassword,
        string newPassword,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// A user's first sign-in: they give their email address, first name and last name,
    /// and a password of their own where the one they were given has to be changed.
    /// </summary>
    /// <param name="userId">The user.</param>
    /// <param name="request">What they gave.</param>
    /// <param name="userAgent">The client's user agent, recorded with the new sign-in.</param>
    /// <param name="ipAddress">The client's address, recorded with the new sign-in.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>
    /// A fresh sign-in, every other one ended where the password changed; or a validation
    /// failure.
    /// </returns>
    Task<Result<AuthenticationResponse>> CompleteProfileAsync(
        UserId userId,
        CompleteProfileRequest request,
        string? userAgent,
        string? ipAddress,
        CancellationToken cancellationToken = default);
}

/// <summary>What a user gives at their first sign-in.</summary>
/// <param name="FirstName">Their first name.</param>
/// <param name="LastName">Their last name.</param>
/// <param name="Email">Their email address.</param>
/// <param name="CurrentPassword">
/// The password they signed in with, needed only where they are choosing a new one.
/// </param>
/// <param name="NewPassword">
/// A password of their own: required where the one they were given has to be changed,
/// otherwise optional.
/// </param>
public sealed record CompleteProfileRequest(
    string FirstName,
    string LastName,
    string Email,
    string? CurrentPassword = null,
    string? NewPassword = null);

/// <summary>Errors surfaced by authentication.</summary>
public static class AuthenticationErrors
{
    /// <summary>
    /// The single failure returned for every unsuccessful sign-in, whatever the
    /// underlying cause.
    /// </summary>
    /// <remarks>
    /// Wrong password, unknown user, disabled account, and locked account all
    /// produce this. Distinguishing them would let an unauthenticated caller
    /// enumerate valid user names, and the timing is equalised by verifying a
    /// dummy hash when no user is found.
    /// </remarks>
    public static readonly Error InvalidCredentials = Error.Unauthorized(
        "Auth.InvalidCredentials",
        "The user name or password is incorrect.");

    /// <summary>
    /// No tenant could be resolved for the sign-in attempt.
    /// </summary>
    /// <remarks>
    /// Distinct from <see cref="InvalidCredentials"/> on purpose. A tenant code is
    /// not a secret - it is a company's own identifier, typed on a sign-in screen -
    /// so telling the user it is wrong reveals nothing and saves them guessing at
    /// their password instead.
    /// </remarks>
    public static readonly Error TenantNotResolved = Error.Unauthorized(
        "Auth.TenantNotResolved",
        "No such company. Check the company code and try again.");

    /// <summary>The refresh token is unusable, whatever the reason.</summary>
    public static readonly Error InvalidRefreshToken = Error.Unauthorized(
        "Auth.InvalidRefreshToken",
        "The refresh token is invalid or has expired. Sign in again.");

    /// <summary>The supplied current password did not match.</summary>
    public static readonly Error CurrentPasswordIncorrect = Error.Validation(
        "Auth.CurrentPasswordIncorrect",
        "The current password is incorrect.");

    /// <summary>
    /// The password proposed is the one being replaced: a starting password somebody else
    /// chose has to go, not come back as the user's own.
    /// </summary>
    public static readonly Error PasswordUnchanged = Error.Validation(
        "Auth.PasswordUnchanged",
        "Choose a password different from the current one.");

    /// <summary>The proposed password does not meet the policy.</summary>
    /// <param name="detail">What specifically is wrong with it.</param>
    /// <returns>The error.</returns>
    public static Error PasswordPolicy(string detail) =>
        Error.Validation("Auth.PasswordPolicy", detail);
}

/// <summary>
/// Validates a proposed password against the policy.
/// </summary>
/// <remarks>
/// Deliberately light on composition rules. Mandating a symbol and a digit
/// pushes people towards <c>Password1!</c>, which is weaker than a long
/// passphrase; length is the property that actually matters. NIST's current
/// guidance says the same, and it lets Arabic passphrases work as naturally as
/// English ones.
/// </remarks>
public static class PasswordPolicy
{
    /// <summary>The minimum accepted length.</summary>
    public const int MinimumLength = 6;

    /// <summary>The maximum accepted length.</summary>
    /// <remarks>
    /// Applies when a password is set or changed, never at sign-in, so a longer
    /// password set before this limit still signs in.
    /// </remarks>
    public const int MaximumLength = 12;

    /// <summary>Checks a proposed password.</summary>
    /// <param name="password">The proposed password.</param>
    /// <returns>Success, or the reason it was rejected.</returns>
    public static Result Validate(string? password)
    {
        if (string.IsNullOrWhiteSpace(password))
        {
            return Result.Failure(AuthenticationErrors.PasswordPolicy(
                "A password is required."));
        }

        if (password.Length < MinimumLength)
        {
            return Result.Failure(AuthenticationErrors.PasswordPolicy(
                $"A password must be at least {MinimumLength} characters."));
        }

        if (password.Length > MaximumLength)
        {
            return Result.Failure(AuthenticationErrors.PasswordPolicy(
                $"A password cannot exceed {MaximumLength} characters."));
        }

        // Catches the single worst case - a "password" made of one repeated
        // character - without pretending to be a strength meter.
        if (password.Distinct().Count() < 4)
        {
            return Result.Failure(AuthenticationErrors.PasswordPolicy(
                "A password must contain at least four different characters."));
        }

        return Result.Success();
    }
}
