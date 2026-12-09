using ERP.Application.Abstractions.Messaging;
using ERP.SharedKernel.Results;

namespace ERP.Application.Platform.Settings;

/// <summary>How a company's or a firm's sign-in screen looks: its name, logo and colours.</summary>
/// <param name="Company">The company code, as the sign-in form takes it.</param>
/// <param name="Name">The company's name.</param>
/// <param name="Firm">
/// The name of the firm whose look it is: the one asked for by its code, or the company's
/// only firm. Null for a company of several firms, which shows its name alone.
/// </param>
/// <param name="Logo">That firm's logo, as an image data URL; null for none.</param>
/// <param name="Accent">That firm's colour; null for the application's own.</param>
/// <param name="Mode">That firm's light or dark; null for the device's own.</param>
/// <param name="FirmCode">
/// The firm's code, where the code asked about was the firm's rather than the company's:
/// signing in with it signs in to the company and opens that firm.
/// </param>
/// <remarks>
/// Shown before anybody has signed in, so it says nothing a visitor should not see:
/// what a company's sign-in page would show on its own wall. No people, no figures.
/// </remarks>
public sealed record LoginBranding(
    string Company,
    string Name,
    string? Firm,
    string? Logo,
    string? Accent,
    string? Mode,
    string? FirmCode = null);

/// <summary>
/// Reads a company's sign-in look by its code; with no code, the look of the only company
/// there is, as signing in with no code signs in to it.
/// </summary>
/// <param name="Company">The company code; null or blank for the only company.</param>
public sealed record GetLoginBrandingQuery(string? Company) : IQuery<LoginBranding>;

/// <summary>Reads a company's sign-in look.</summary>
public interface ILoginBrandingReader
{
    /// <summary>Reads the look of the company with this code.</summary>
    /// <param name="company">The company code, in any case.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>Its look; null where no active company has the code.</returns>
    Task<LoginBranding?> ReadAsync(string company, CancellationToken cancellationToken = default);

    /// <summary>
    /// Reads the look of the only active company: the one a sign-in that gives no code
    /// signs in to.
    /// </summary>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>Its look; null where there is no active company, or more than one.</returns>
    Task<LoginBranding?> ReadOnlyCompanyAsync(CancellationToken cancellationToken = default);
}

/// <summary>Handles <see cref="GetLoginBrandingQuery"/>.</summary>
public sealed class GetLoginBrandingQueryHandler : IQueryHandler<GetLoginBrandingQuery, LoginBranding>
{
    /// <summary>The longest a company code may be.</summary>
    private const int MaximumCodeLength = 64;

    private readonly ILoginBrandingReader _reader;

    /// <summary>Initialises a new instance of the <see cref="GetLoginBrandingQueryHandler"/> class.</summary>
    /// <param name="reader">The branding reader.</param>
    public GetLoginBrandingQueryHandler(ILoginBrandingReader reader) => _reader = reader;

    /// <inheritdoc />
    public async Task<Result<LoginBranding>> Handle(GetLoginBrandingQuery request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        string code = (request.Company ?? string.Empty).Trim();

        // Not worth a database read: no company has a code that long.
        if (code.Length > MaximumCodeLength)
        {
            return Result.Failure<LoginBranding>(NotFound);
        }

        LoginBranding? branding = code.Length == 0
            ? await _reader.ReadOnlyCompanyAsync(cancellationToken)
            : await _reader.ReadAsync(code, cancellationToken);

        return branding is null ? Result.Failure<LoginBranding>(NotFound) : Result.Success(branding);
    }

    private static Error NotFound { get; } =
        Error.NotFound("Branding.NotFound", "No company has that code.");
}
