using System.Net;
using System.Net.Http.Json;
using ERP.Application.Platform.Firms;
using ERP.Application.Platform.Settings;
using ERP.Application.Platform.Users;

namespace ERP.Api.Tests;

/// <summary>Themes for the firm, a branch and a role, and the one each person sees.</summary>
[Collection(ApiCollection.Name)]
public sealed class ThemeEndpointTests
{
    private const string Themes = "/api/v1/settings/themes";

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="ThemeEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public ThemeEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_person_sees_their_roles_theme_over_their_branchs_and_their_branchs_over_the_firms()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        FirmSummary firm = (await admin.GetFromJsonAsync<List<FirmSummary>>("/api/v1/platform/firms/mine"))![0];
        Guid branch = firm.Branches[0].BranchId;
        (Guid role, string roleName, HttpClient clerk) = await ClerkAsync(admin, firm.FirmId, branch);

        HttpResponseMessage saved = await admin.PutAsJsonAsync(Themes, new FirmThemes(
            new ThemeChoice("dark", "teal"),
            [new BranchTheme(branch, new ThemeChoice(Accent: "orange", TextSize: "large", Sidebar: "Solid"))],
            [new RoleTheme(role, new ThemeChoice(Accent: "#12AB34"))]));
        saved.StatusCode.ShouldBe(HttpStatusCode.NoContent, await saved.Content.ReadAsStringAsync());

        // Kept as the screens use it: the colour in lower case.
        FirmThemes stored = (await admin.GetFromJsonAsync<FirmThemes>(Themes))!;
        stored.Firm.ShouldBe(new ThemeChoice("dark", "teal"));
        stored.Roles.ShouldHaveSingleItem().Theme.Accent.ShouldBe("#12ab34");

        // Somebody in the branch without the role: the branch's colour and size, the firm's dark.
        admin.DefaultRequestHeaders.Add("X-Erp-Firm", firm.FirmId.ToString());
        admin.DefaultRequestHeaders.Add("X-Erp-Branch", branch.ToString());
        EffectiveTheme inBranch = (await admin.GetFromJsonAsync<EffectiveTheme>($"{Themes}/mine"))!;
        inBranch.Mode.ShouldBe("dark");
        inBranch.ModeFrom!.Level.ShouldBe("firm");
        inBranch.Accent.ShouldBe("orange");
        inBranch.AccentFrom.ShouldBe(new ThemeSource("branch", branch));
        inBranch.TextSize.ShouldBe("large");
        inBranch.Sidebar.ShouldBe("solid");

        // Somebody holding the role, in the same branch: the role's colour wins.
        EffectiveTheme withRole = (await clerk.GetFromJsonAsync<EffectiveTheme>($"{Themes}/mine"))!;
        withRole.Accent.ShouldBe("#12ab34");
        withRole.AccentFrom.ShouldBe(new ThemeSource("role", role, roleName));
        withRole.TextSize.ShouldBe("large");
        withRole.Mode.ShouldBe("dark");

        // And they may read their own theme but not change anybody's.
        (await clerk.PutAsJsonAsync(Themes, FirmThemes.Empty)).StatusCode.ShouldBe(HttpStatusCode.Forbidden);

        // Cleared, everybody sees the application's own again.
        (await admin.PutAsJsonAsync(Themes, FirmThemes.Empty)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await clerk.GetFromJsonAsync<EffectiveTheme>($"{Themes}/mine")).ShouldBe(new EffectiveTheme());
    }

    [Fact]
    public async Task A_theme_the_screens_could_not_show_is_refused()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        Guid branch = Guid.NewGuid();

        (await admin.PutAsJsonAsync(Themes, new FirmThemes(new ThemeChoice(Accent: "chartreuse"))))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await admin.PutAsJsonAsync(Themes, new FirmThemes(new ThemeChoice(Accent: "red;background:url(x)"))))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await admin.PutAsJsonAsync(Themes, new FirmThemes(new ThemeChoice(Mode: "sepia"))))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await admin.PutAsJsonAsync(Themes, new FirmThemes(new ThemeChoice(TextSize: "huge"))))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await admin.PutAsJsonAsync(Themes, new FirmThemes(new ThemeChoice(Sidebar: "striped"))))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await admin.PutAsJsonAsync(Themes, new FirmThemes(new ThemeChoice(TextSize: "xsmall"))))
            .StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await admin.PutAsJsonAsync(Themes, FirmThemes.Empty)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await admin.PutAsJsonAsync(Themes, new FirmThemes(
            null,
            [new BranchTheme(branch, new ThemeChoice(Accent: "blue")), new BranchTheme(branch, new ThemeChoice(Accent: "red"))])))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
    }

    private async Task<(Guid Role, string RoleName, HttpClient Clerk)> ClerkAsync(
        HttpClient admin,
        Guid firm,
        Guid branch)
    {
        string suffix = Guid.NewGuid().ToString("N")[..8];
        string roleName = $"Themed {suffix}";

        HttpResponseMessage role = await admin.PostAsJsonAsync(
            "/api/v1/platform/roles",
            new SaveRoleRequest(roleName, null, ["sales:invoice:view"], null));
        role.StatusCode.ShouldBe(HttpStatusCode.Created, await role.Content.ReadAsStringAsync());
        RoleSummary created = (await role.Content.ReadFromJsonAsync<RoleSummary>())!;

        const string password = "Themed-Pw1!";
        string userName = $"themed{suffix}";

        HttpResponseMessage user = await admin.PostAsJsonAsync(
            "/api/v1/platform/users",
            new SaveUserRequest(
                userName, $"{userName}@example.test", "Themed clerk", null, password, [created.RoleId], BranchIds: [branch]));
        user.StatusCode.ShouldBe(HttpStatusCode.Created, await user.Content.ReadAsStringAsync());

        HttpClient clerk = await _factory.CreateAuthenticatedClientAsync(userName, password);
        clerk.DefaultRequestHeaders.Add("X-Erp-Firm", firm.ToString());
        clerk.DefaultRequestHeaders.Add("X-Erp-Branch", branch.ToString());

        return (created.RoleId, roleName, clerk);
    }
}
