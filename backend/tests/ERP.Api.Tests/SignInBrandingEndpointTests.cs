using System.Net;
using System.Net.Http.Json;
using ERP.Application.Platform.Firms;
using ERP.Application.Platform.Settings;

namespace ERP.Api.Tests;

/// <summary>A company's or a firm's look on the sign-in screen, read before anybody signs in.</summary>
[Collection(ApiCollection.Name)]
public sealed class SignInBrandingEndpointTests
{
    private const string Branding = "/api/v1/auth/branding";
    private const string Themes = "/api/v1/settings/themes";

    /// <summary>The firm the test host is set up with.</summary>
    private const string SeedFirmCode = "MAIN";

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="SignInBrandingEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public SignInBrandingEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_firms_code_shows_that_firms_look_and_the_companys_code_its_name_alone()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        HttpClient visitor = _factory.CreateAnonymousClient();

        // A company of more than one firm, whatever other tests have added.
        string extra = $"Z{Guid.NewGuid():N}"[..8].ToUpperInvariant();
        (await admin.PostAsJsonAsync("/api/v1/platform/firms", new SaveFirmRequest(extra, "Second Business", null, "QAR", null)))
            .StatusCode.ShouldBe(HttpStatusCode.Created);

        FirmSummary firm = (await admin.GetFromJsonAsync<List<FirmSummary>>("/api/v1/platform/firms/mine"))!
            .Single(row => row.Code == SeedFirmCode);
        admin.DefaultRequestHeaders.Add("X-Erp-Firm", firm.FirmId.ToString());

        try
        {
            HttpResponseMessage saved = await admin.PutAsJsonAsync(
                Themes, new FirmThemes(new ThemeChoice("dark", "teal"), Logo: ThemeEndpointTests.Logo));
            saved.StatusCode.ShouldBe(HttpStatusCode.NoContent, await saved.Content.ReadAsStringAsync());

            // The firm's code, in any case: that firm's logo and colours, in its company.
            HttpResponseMessage response = await visitor.GetAsync($"{Branding}/{SeedFirmCode.ToLowerInvariant()}");
            response.StatusCode.ShouldBe(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
            // Asked again each time, so a logo just saved shows at once.
            response.Headers.CacheControl!.NoCache.ShouldBeTrue();

            LoginBranding byFirm = (await response.Content.ReadFromJsonAsync<LoginBranding>())!;
            byFirm.Company.ShouldBe(ApiFactory.TenantCode);
            byFirm.Name.ShouldNotBeNullOrWhiteSpace();
            byFirm.Firm.ShouldBe(firm.Name);
            byFirm.FirmCode.ShouldBe(SeedFirmCode);
            byFirm.Logo.ShouldBe(ThemeEndpointTests.Logo);
            byFirm.Accent.ShouldBe("teal");
            byFirm.Mode.ShouldBe("dark");

            // The company's code: several firms, several businesses - its name, no one logo.
            LoginBranding byCompany =
                (await visitor.GetFromJsonAsync<LoginBranding>($"{Branding}/{ApiFactory.TenantCode.ToUpperInvariant()}"))!;
            byCompany.Company.ShouldBe(ApiFactory.TenantCode);
            byCompany.Name.ShouldBe(byFirm.Name);
            byCompany.Firm.ShouldBeNull();
            byCompany.FirmCode.ShouldBeNull();
            byCompany.Logo.ShouldBeNull();
            byCompany.Accent.ShouldBeNull();
        }
        finally
        {
            (await admin.PutAsJsonAsync(Themes, FirmThemes.Empty)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        }

        // With no theme, the firm still has its name, in the application's own colours.
        LoginBranding plain = (await visitor.GetFromJsonAsync<LoginBranding>($"{Branding}/{SeedFirmCode}"))!;
        plain.Firm.ShouldBe(firm.Name);
        plain.Logo.ShouldBeNull();
        plain.Accent.ShouldBeNull();
        plain.Mode.ShouldBeNull();
    }

    [Fact]
    public async Task A_firms_code_signs_in_to_its_company()
    {
        HttpClient visitor = _factory.CreateAnonymousClient();

        HttpResponseMessage response = await visitor.PostAsJsonAsync(
            "/api/v1/auth/login",
            new { userName = ApiFactory.AdminUserName, password = ApiFactory.AdminPassword, tenantCode = "main" });

        response.StatusCode.ShouldBe(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());

        // And a code that is neither a company's nor a firm's still signs in to nothing.
        (await visitor.PostAsJsonAsync(
            "/api/v1/auth/login",
            new { userName = ApiFactory.AdminUserName, password = ApiFactory.AdminPassword, tenantCode = "nobody" }))
            .StatusCode.ShouldNotBe(HttpStatusCode.OK);
    }

    [Fact]
    public async Task With_no_code_the_only_company_is_read_as_signing_in_with_no_code_would()
    {
        HttpClient visitor = _factory.CreateAnonymousClient();

        // The test host has the one company, so a sign-in with no code reaches it.
        HttpResponseMessage response = await visitor.GetAsync(Branding);
        response.StatusCode.ShouldBe(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        (await response.Content.ReadFromJsonAsync<LoginBranding>())!.Company.ShouldBe(ApiFactory.TenantCode);
    }

    [Fact]
    public async Task A_code_no_company_or_firm_has_is_not_found()
    {
        HttpClient visitor = _factory.CreateAnonymousClient();

        (await visitor.GetAsync($"{Branding}/no-such-company")).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await visitor.GetAsync($"{Branding}/{new string('a', 65)}")).StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }
}
