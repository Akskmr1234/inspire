using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using ERP.Application.Abstractions.Messaging;
using ERP.Application.Abstractions.Persistence;
using ERP.Application.Abstractions.Storage;
using ERP.Application.Abstractions.Tenancy;
using ERP.Domain.Platform;
using ERP.SharedKernel.Files;
using ERP.SharedKernel.Results;
using ERP.SharedKernel.Tenancy;
using FluentValidation;

namespace ERP.Application.Platform.Settings;

/// <summary>How the screens look, as one level - the firm, a branch or a role - chose it.</summary>
/// <param name="Mode">Light, dark, or <c>system</c> to follow the device; null leaves it to the level below.</param>
/// <param name="Accent">
/// The colour of buttons, links and the current menu entry: one of <see cref="ThemeValues.Accents"/>,
/// or a colour of its own as <c>#rrggbb</c>; null leaves it to the level below.
/// </param>
/// <param name="TextSize">Extra small, small, normal or large; null leaves it to the level below.</param>
/// <param name="Sidebar">
/// How the menu down the side is coloured: <c>dark</c>, the application's own, a dark menu
/// beside the page; <c>plain</c>, as light as the page; a light <c>tinted</c> wash of the
/// accent; or <c>solid</c> in a deep shade of it. Null leaves it to the level below.
/// </param>
/// <remarks>
/// Every part is optional, so a level changes only what it means to: a branch that picks a
/// colour keeps the firm's light or dark, and a role that picks large text keeps the
/// branch's colour.
/// </remarks>
public sealed record ThemeChoice(
    string? Mode = null,
    string? Accent = null,
    string? TextSize = null,
    string? Sidebar = null)
{
    /// <summary>Gets whether the level chose nothing at all.</summary>
    [JsonIgnore]
    public bool IsEmpty => Mode is null && Accent is null && TextSize is null && Sidebar is null;
}

/// <summary>A branch's theme.</summary>
/// <param name="BranchId">The branch.</param>
/// <param name="Theme">What it chose.</param>
public sealed record BranchTheme(Guid BranchId, ThemeChoice Theme);

/// <summary>A role's theme.</summary>
/// <param name="RoleId">The role.</param>
/// <param name="Theme">What it chose.</param>
public sealed record RoleTheme(Guid RoleId, ThemeChoice Theme);

/// <summary>A firm's themes: its own, and any of its branches' and roles'.</summary>
/// <param name="Firm">The firm's own, under everybody's.</param>
/// <param name="Branches">The branches that chose one.</param>
/// <param name="Roles">The roles that chose one, in this firm.</param>
/// <param name="Logo">
/// The firm's logo, as an image data URL: shown in the menu and on the sign-in screen with
/// the firm's colours. Kept in file storage where that is switched on, and read back as a
/// data URL, so the screen sees what it saved. Null for none.
/// </param>
/// <remarks>
/// <para>
/// Where two levels choose the same thing, the role's wins over the branch's and the
/// branch's over the firm's: the nearer a level is to the person, the more it says about
/// them. A person holding two roles that both choose has the one first by name.
/// </para>
/// <para>
/// A role's theme belongs to the firm it was chosen in, as the rest of these settings do:
/// the same role can look one way in one firm and another way in the next.
/// </para>
/// </remarks>
public sealed record FirmThemes(
    ThemeChoice? Firm = null,
    IReadOnlyList<BranchTheme>? Branches = null,
    IReadOnlyList<RoleTheme>? Roles = null,
    string? Logo = null)
{
    /// <summary>The key the themes are stored under.</summary>
    public const string Key = "themes";

    /// <summary>The most branches or roles one document holds a theme for.</summary>
    public const int MaximumEntries = 1000;

    /// <summary>
    /// The longest a logo's data URL may be: about 375 KB of picture. The screen shrinks a
    /// logo to a small square before sending it, so this is room to spare, not a target.
    /// </summary>
    public const int MaximumLogoLength = 500_000;

    /// <summary>The kinds of picture a logo may be.</summary>
    public static IReadOnlyList<string> LogoTypes { get; } =
        ["data:image/png;base64,", "data:image/jpeg;base64,", "data:image/webp;base64,"];

    /// <summary>A firm with no themes: everybody sees the application's own.</summary>
    public static FirmThemes Empty { get; } = new(new ThemeChoice(), [], []);

    /// <summary>The form the themes are stored in.</summary>
    internal static JsonSerializerOptions Json { get; } = new(JsonSerializerDefaults.Web);
}

/// <summary>Which level a part of somebody's theme came from.</summary>
/// <param name="Level"><c>role</c>, <c>branch</c> or <c>firm</c>.</param>
/// <param name="Id">The role or branch; null for the firm.</param>
/// <param name="Name">The role's name, for saying where it came from; null otherwise.</param>
public sealed record ThemeSource(string Level, Guid? Id = null, string? Name = null);

/// <summary>The theme a session has, each part with where it came from.</summary>
/// <param name="Mode">Light, dark or system; null where no level chose.</param>
/// <param name="ModeFrom">Where the mode came from.</param>
/// <param name="Accent">The accent; null where no level chose.</param>
/// <param name="AccentFrom">Where the accent came from.</param>
/// <param name="TextSize">The text size; null where no level chose.</param>
/// <param name="TextSizeFrom">Where the text size came from.</param>
/// <param name="Sidebar">How the side menu is coloured; null where no level chose.</param>
/// <param name="SidebarFrom">Where the side menu's colouring came from.</param>
/// <param name="Logo">The firm's logo, as an image data URL; null for none.</param>
public sealed record EffectiveTheme(
    string? Mode = null,
    ThemeSource? ModeFrom = null,
    string? Accent = null,
    ThemeSource? AccentFrom = null,
    string? TextSize = null,
    ThemeSource? TextSizeFrom = null,
    string? Sidebar = null,
    ThemeSource? SidebarFrom = null,
    string? Logo = null);

/// <summary>What a theme may say.</summary>
public static partial class ThemeValues
{
    /// <summary>The modes: light, dark, and following the device.</summary>
    public static IReadOnlyList<string> Modes { get; } = ["light", "dark", "system"];

    /// <summary>The text sizes.</summary>
    public static IReadOnlyList<string> TextSizes { get; } = ["xsmall", "small", "normal", "large"];

    /// <summary>How the side menu may be coloured.</summary>
    public static IReadOnlyList<string> Sidebars { get; } = ["dark", "plain", "tinted", "solid"];

    /// <summary>The named accents the screens offer; indigo is the application's own.</summary>
    public static IReadOnlyList<string> Accents { get; } =
    [
        "indigo", "blue", "sky", "teal", "green", "lime", "amber", "orange", "red", "rose", "purple", "slate",
    ];

    /// <summary>Whether a mode is one there is.</summary>
    /// <param name="mode">The mode.</param>
    /// <returns>True for light, dark or system.</returns>
    public static bool IsMode(string? mode) => mode is not null && Modes.Contains(mode);

    /// <summary>Whether a text size is one there is.</summary>
    /// <param name="size">The size.</param>
    /// <returns>True for small, normal or large.</returns>
    public static bool IsTextSize(string? size) => size is not null && TextSizes.Contains(size);

    /// <summary>Whether a side menu colouring is one there is.</summary>
    /// <param name="sidebar">The colouring.</param>
    /// <returns>True for dark, plain, tinted or solid.</returns>
    public static bool IsSidebar(string? sidebar) => sidebar is not null && Sidebars.Contains(sidebar);

    /// <summary>Whether an accent is a named one or a colour written <c>#rrggbb</c>.</summary>
    /// <param name="accent">The accent.</param>
    /// <returns>True where the screens can show it.</returns>
    public static bool IsAccent(string? accent) =>
        accent is not null && (Accents.Contains(accent) || HexColour().IsMatch(accent));

    /// <summary>A theme as it is kept: lower case, and anything unrecognised left to the level below.</summary>
    /// <param name="choice">The theme as given.</param>
    /// <returns>The theme as kept.</returns>
    public static ThemeChoice Normalise(ThemeChoice? choice)
    {
        if (choice is null)
        {
            return new ThemeChoice();
        }

        string? mode = Clean(choice.Mode);
        string? accent = Clean(choice.Accent);
        string? size = Clean(choice.TextSize);
        string? sidebar = Clean(choice.Sidebar);

        return new ThemeChoice(
            IsMode(mode) ? mode : null,
            IsAccent(accent) ? accent : null,
            IsTextSize(size) ? size : null,
            IsSidebar(sidebar) ? sidebar : null);
    }

    private static string? Clean(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim().ToLower(CultureInfo.InvariantCulture);

    [GeneratedRegex("^#[0-9a-f]{6}$", RegexOptions.CultureInvariant)]
    private static partial Regex HexColour();
}

/// <summary>Works out a session's theme from the firm's themes.</summary>
public static class ThemeResolver
{
    /// <summary>
    /// The theme of somebody holding <paramref name="roles"/> and working in
    /// <paramref name="branchId"/>: each part from their role, else their branch, else the firm.
    /// </summary>
    /// <param name="themes">The firm's themes.</param>
    /// <param name="branchId">The branch the session works in, if any.</param>
    /// <param name="roles">The roles the person holds.</param>
    /// <returns>The theme, with where each part came from.</returns>
    public static EffectiveTheme Resolve(
        FirmThemes themes,
        Guid? branchId,
        IReadOnlyList<UserRoleRow> roles)
    {
        ArgumentNullException.ThrowIfNull(themes);
        ArgumentNullException.ThrowIfNull(roles);

        List<(ThemeChoice Choice, ThemeSource Source)> levels = [];

        // Roles first, by name, so a person holding two that both choose always gets the same.
        foreach (UserRoleRow role in roles
            .OrderBy(role => role.Name, StringComparer.OrdinalIgnoreCase)
            .ThenBy(role => role.RoleId))
        {
            RoleTheme? chosen = themes.Roles?.FirstOrDefault(entry => entry.RoleId == role.RoleId);

            if (chosen is not null)
            {
                levels.Add((ThemeValues.Normalise(chosen.Theme), new ThemeSource("role", role.RoleId, role.Name)));
            }
        }

        if (branchId is { } branch
            && themes.Branches?.FirstOrDefault(entry => entry.BranchId == branch) is { } branchTheme)
        {
            levels.Add((ThemeValues.Normalise(branchTheme.Theme), new ThemeSource("branch", branch)));
        }

        levels.Add((ThemeValues.Normalise(themes.Firm), new ThemeSource("firm")));

        (string? mode, ThemeSource? modeFrom) = First(levels, choice => choice.Mode);
        (string? accent, ThemeSource? accentFrom) = First(levels, choice => choice.Accent);
        (string? size, ThemeSource? sizeFrom) = First(levels, choice => choice.TextSize);
        (string? sidebar, ThemeSource? sidebarFrom) = First(levels, choice => choice.Sidebar);

        return new EffectiveTheme(mode, modeFrom, accent, accentFrom, size, sizeFrom, sidebar, sidebarFrom);
    }

    private static (string? Value, ThemeSource? Source) First(
        List<(ThemeChoice Choice, ThemeSource Source)> levels,
        Func<ThemeChoice, string?> part)
    {
        foreach ((ThemeChoice choice, ThemeSource source) in levels)
        {
            if (part(choice) is { } value)
            {
                return (value, source);
            }
        }

        return (null, null);
    }
}

/// <summary>A role a person holds.</summary>
/// <param name="RoleId">The role.</param>
/// <param name="Name">Its name.</param>
public sealed record UserRoleRow(Guid RoleId, string Name);

/// <summary>Reads the roles a person holds.</summary>
public interface IUserRoleReader
{
    /// <summary>Reads a person's roles.</summary>
    /// <param name="userId">The person.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>Their roles; none for somebody holding none.</returns>
    Task<IReadOnlyList<UserRoleRow>> ReadAsync(UserId userId, CancellationToken cancellationToken = default);
}

/// <summary>Reads a firm's themes.</summary>
public interface IFirmThemeReader
{
    /// <summary>Reads a firm's themes, or none where it has chosen none.</summary>
    /// <param name="firmId">The firm.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>The themes.</returns>
    Task<FirmThemes> GetAsync(FirmId firmId, CancellationToken cancellationToken = default);
}

/// <summary>Reads the themes from the firm's settings.</summary>
/// <remarks>
/// A block that cannot be read gives no themes rather than an error: the screens then look
/// as they always have, which is a better failure than a screen that will not open.
/// </remarks>
public sealed class FirmThemeReader : IFirmThemeReader
{
    private readonly IFirmSettingRepository _settings;
    private readonly IFileStore _files;

    /// <summary>Initialises a new instance of the <see cref="FirmThemeReader"/> class.</summary>
    /// <param name="settings">The settings repository.</param>
    /// <param name="files">Where the logo is kept.</param>
    public FirmThemeReader(IFirmSettingRepository settings, IFileStore files)
    {
        _settings = settings;
        _files = files;
    }

    /// <inheritdoc />
    public async Task<FirmThemes> GetAsync(FirmId firmId, CancellationToken cancellationToken = default)
    {
        FirmSetting? stored = await _settings.FindAsync(firmId, FirmThemes.Key, cancellationToken);

        if (stored is null)
        {
            return FirmThemes.Empty;
        }

        try
        {
            FirmThemes? read = JsonSerializer.Deserialize<FirmThemes>(stored.Value, FirmThemes.Json);

            if (read is null)
            {
                return FirmThemes.Empty;
            }

            return new FirmThemes(
                ThemeValues.Normalise(read.Firm),
                [.. (read.Branches ?? []).Select(entry => entry with { Theme = ThemeValues.Normalise(entry.Theme) })],
                [.. (read.Roles ?? []).Select(entry => entry with { Theme = ThemeValues.Normalise(entry.Theme) })],
                await PictureAsync(read.Logo, cancellationToken));
        }
        catch (JsonException)
        {
            return FirmThemes.Empty;
        }
    }

    /// <summary>
    /// The logo as a picture: read back from file storage where it was put there, as it
    /// is where it was kept in the setting itself. A file that can no longer be read is no
    /// logo, not an error.
    /// </summary>
    private async Task<string?> PictureAsync(string? logo, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(logo))
        {
            return null;
        }

        string? picture = StoredFile.IsReference(logo)
            ? await _files.ReadAsDataUrlAsync(logo, cancellationToken)
            : logo;

        return string.IsNullOrEmpty(picture) ? null : picture;
    }
}

/// <summary>Reads the current firm's themes, for the screen that sets them.</summary>
public sealed record GetFirmThemesQuery : IQuery<FirmThemes>;

/// <summary>Reads the theme of the person signed in, where they are working now.</summary>
public sealed record GetMyThemeQuery : IQuery<EffectiveTheme>;

/// <summary>Replaces the current firm's themes.</summary>
/// <param name="Themes">The themes, whole.</param>
public sealed record SaveFirmThemesCommand(FirmThemes Themes) : ICommand, IWholeFirm;

/// <summary>Validates <see cref="SaveFirmThemesCommand"/>.</summary>
public sealed class SaveFirmThemesCommandValidator : AbstractValidator<SaveFirmThemesCommand>
{
    /// <summary>Initialises a new instance of the <see cref="SaveFirmThemesCommandValidator"/> class.</summary>
    public SaveFirmThemesCommandValidator()
    {
        RuleFor(c => c.Themes).NotNull();

        When(c => c.Themes is not null, () =>
        {
            RuleFor(c => c.Themes.Firm!).SetValidator(new ThemeChoiceValidator()).When(c => c.Themes.Firm is not null);

            // A picture of a kind every browser shows and none can run anything in - not
            // an SVG - and no bigger than a logo needs to be.
            RuleFor(c => c.Themes.Logo)
                .Must(logo => FirmThemes.LogoTypes.Any(type => logo!.StartsWith(type, StringComparison.Ordinal)))
                .When(c => !string.IsNullOrWhiteSpace(c.Themes.Logo))
                .WithMessage("The logo must be a PNG, JPEG or WebP picture.")
                .MaximumLength(FirmThemes.MaximumLogoLength)
                .WithMessage("The logo is too large; choose a smaller picture.");

            RuleFor(c => c.Themes.Branches)
                .Must(entries => entries is null || entries.Count <= FirmThemes.MaximumEntries)
                .WithMessage($"At most {FirmThemes.MaximumEntries} branches can have a theme.")
                .Must(entries => entries is null || entries.Select(entry => entry.BranchId).Distinct().Count() == entries.Count)
                .WithMessage("A branch can have only one theme.");
            RuleForEach(c => c.Themes.Branches).ChildRules(entry =>
            {
                entry.RuleFor(e => e.BranchId).NotEmpty().WithMessage("A branch theme must name its branch.");
                entry.RuleFor(e => e.Theme).NotNull().SetValidator(new ThemeChoiceValidator());
            });

            RuleFor(c => c.Themes.Roles)
                .Must(entries => entries is null || entries.Count <= FirmThemes.MaximumEntries)
                .WithMessage($"At most {FirmThemes.MaximumEntries} roles can have a theme.")
                .Must(entries => entries is null || entries.Select(entry => entry.RoleId).Distinct().Count() == entries.Count)
                .WithMessage("A role can have only one theme.");
            RuleForEach(c => c.Themes.Roles).ChildRules(entry =>
            {
                entry.RuleFor(e => e.RoleId).NotEmpty().WithMessage("A role theme must name its role.");
                entry.RuleFor(e => e.Theme).NotNull().SetValidator(new ThemeChoiceValidator());
            });
        });
    }
}

/// <summary>Refuses a mode, accent or text size the screens could not show.</summary>
internal sealed class ThemeChoiceValidator : AbstractValidator<ThemeChoice>
{
    /// <summary>Initialises a new instance of the <see cref="ThemeChoiceValidator"/> class.</summary>
    public ThemeChoiceValidator()
    {
        RuleFor(t => t.Mode)
            .Must(mode => ThemeValues.IsMode(mode!.Trim().ToLowerInvariant()))
            .When(t => !string.IsNullOrWhiteSpace(t.Mode))
            .WithMessage("The mode must be light, dark or system.");
        RuleFor(t => t.Accent)
            .Must(accent => ThemeValues.IsAccent(accent!.Trim().ToLowerInvariant()))
            .When(t => !string.IsNullOrWhiteSpace(t.Accent))
            .WithMessage($"The colour must be one of {string.Join(", ", ThemeValues.Accents)}, or written #rrggbb.");
        RuleFor(t => t.TextSize)
            .Must(size => ThemeValues.IsTextSize(size!.Trim().ToLowerInvariant()))
            .When(t => !string.IsNullOrWhiteSpace(t.TextSize))
            .WithMessage("The text size must be xsmall, small, normal or large.");
        RuleFor(t => t.Sidebar)
            .Must(sidebar => ThemeValues.IsSidebar(sidebar!.Trim().ToLowerInvariant()))
            .When(t => !string.IsNullOrWhiteSpace(t.Sidebar))
            .WithMessage("The side menu must be dark, plain, tinted or solid.");
    }
}

/// <summary>Handles the firm's themes and the signed-in person's.</summary>
public sealed class FirmThemeHandlers
    : IQueryHandler<GetFirmThemesQuery, FirmThemes>,
      IQueryHandler<GetMyThemeQuery, EffectiveTheme>,
      ICommandHandler<SaveFirmThemesCommand>
{
    private readonly IFirmSettingRepository _settings;
    private readonly IFirmThemeReader _reader;
    private readonly IUserRoleReader _roles;
    private readonly ITenantContext _tenantContext;
    private readonly ICurrentUser _currentUser;
    private readonly IFileStore _files;
    private readonly IUnitOfWork _unitOfWork;

    /// <summary>Initialises a new instance of the <see cref="FirmThemeHandlers"/> class.</summary>
    /// <param name="settings">The settings repository.</param>
    /// <param name="reader">The theme reader.</param>
    /// <param name="roles">The roles people hold.</param>
    /// <param name="tenantContext">The ambient tenant, firm and branch.</param>
    /// <param name="currentUser">The person signed in.</param>
    /// <param name="files">Where the logo is kept.</param>
    /// <param name="unitOfWork">The unit of work.</param>
    public FirmThemeHandlers(
        IFirmSettingRepository settings,
        IFirmThemeReader reader,
        IUserRoleReader roles,
        ITenantContext tenantContext,
        ICurrentUser currentUser,
        IFileStore files,
        IUnitOfWork unitOfWork)
    {
        _settings = settings;
        _reader = reader;
        _roles = roles;
        _tenantContext = tenantContext;
        _currentUser = currentUser;
        _files = files;
        _unitOfWork = unitOfWork;
    }

    /// <inheritdoc />
    public async Task<Result<FirmThemes>> Handle(GetFirmThemesQuery request, CancellationToken cancellationToken)
    {
        if (_tenantContext.FirmId is not { } firmId)
        {
            return Result.Failure<FirmThemes>(Error.Forbidden(
                "FirmSetting.NoFirmSelected", "A firm must be selected to read its themes."));
        }

        return Result.Success(await _reader.GetAsync(firmId, cancellationToken));
    }

    /// <inheritdoc />
    public async Task<Result<EffectiveTheme>> Handle(GetMyThemeQuery request, CancellationToken cancellationToken)
    {
        // Somebody with no firm yet sees the application's own look, not an error: every
        // screen asks for this as it opens.
        if (_tenantContext.FirmId is not { } firmId)
        {
            return Result.Success(new EffectiveTheme());
        }

        FirmThemes themes = await _reader.GetAsync(firmId, cancellationToken);
        IReadOnlyList<UserRoleRow> roles = themes.Roles is { Count: > 0 }
            ? await _roles.ReadAsync(_currentUser.UserId, cancellationToken)
            : [];

        return Result.Success(
            ThemeResolver.Resolve(themes, _tenantContext.BranchId?.Value, roles) with { Logo = themes.Logo });
    }

    /// <inheritdoc />
    public async Task<Result> Handle(SaveFirmThemesCommand request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (_tenantContext.FirmId is not { } firmId)
        {
            return Result.Failure(Error.Forbidden(
                "FirmSetting.NoFirmSelected", "A firm must be selected to change its themes."));
        }

        // Kept tidy: a branch or role that chose nothing is the same as one not listed.
        FirmThemes kept = new(
            ThemeValues.Normalise(request.Themes.Firm),
            [
                .. (request.Themes.Branches ?? [])
                    .Select(entry => entry with { Theme = ThemeValues.Normalise(entry.Theme) })
                    .Where(entry => !entry.Theme.IsEmpty),
            ],
            [
                .. (request.Themes.Roles ?? [])
                    .Select(entry => entry with { Theme = ThemeValues.Normalise(entry.Theme) })
                    .Where(entry => !entry.Theme.IsEmpty),
            ],
            string.IsNullOrWhiteSpace(request.Themes.Logo) ? null : request.Themes.Logo);

        FirmSetting? existing = await _settings.FindAsync(firmId, FirmThemes.Key, cancellationToken);

        // The logo goes to file storage, where that is switched on, as a printed
        // document's does; the setting keeps a reference to it. The same picture saved
        // again keeps the file it already has.
        Result<StoredSetting> stored = await SettingFiles.StoreAsync(
            _files, firmId, FirmThemes.Key, JsonSerializer.Serialize(kept, FirmThemes.Json), existing?.Value, cancellationToken);

        if (stored.IsFailure)
        {
            return stored;
        }

        bool succeeded = false;

        try
        {
            Result saved = await SaveAsync(existing, firmId, stored.Value.Value, cancellationToken);
            succeeded = saved.IsSuccess;
            return saved;
        }
        finally
        {
            // Saved, a logo it no longer uses goes; not saved, the one just stored does.
            foreach (string file in succeeded ? stored.Value.Dropped : stored.Value.Added)
            {
                await _files.DeleteAsync(file, CancellationToken.None);
            }
        }
    }

    private async Task<Result> SaveAsync(
        FirmSetting? existing,
        FirmId firmId,
        string value,
        CancellationToken cancellationToken)
    {
        if (existing is not null)
        {
            Result replaced = existing.Replace(value);

            if (replaced.IsFailure)
            {
                return replaced;
            }
        }
        else
        {
            Result<FirmSetting> created = FirmSetting.Create(_tenantContext.TenantId, firmId, FirmThemes.Key, value);

            if (created.IsFailure)
            {
                return Result.Failure(created.Error);
            }

            _settings.Add(created.Value);
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return Result.Success();
    }
}
