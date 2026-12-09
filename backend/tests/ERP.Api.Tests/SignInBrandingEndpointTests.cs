using System.Net;
using System.Net.Http.Json;
using ERP.Application.Platform.Firms;
using ERP.Application.Platform.Settings;

namespace ERP.Api.Tests;

/// <summary>A company's look on the sign-in screen, read before anybody signs in.</summary>
[Collection(ApiCollection.Name)]
public sealed class SignInBrandingEndpointTests
{
    private const string Branding = "/api/v1/auth/branding";
    private const string Themes = "/api/v1/settings/themes";

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="SignInBrandingEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public SignInBrandingEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Anybody_can_read_a_companys_name_logo_and_colours_by_its_code()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();

        // The firm that stands for the company: its first active one by code.
        FirmSummary firm = (await admin.GetFromJsonAsync<List<FirmSummary>>("/api/v1/platform/firms"))!
            .Where(row => row.IsActive)
            .OrderBy(row => row.Code, StringComparer.Ordinal)
            .First();
        admin.DefaultRequestHeaders.Add("X-Erp-Firm", firm.FirmId.ToString());

        HttpClient visitor = _factory.CreateAnonymousClient();

        try
        {
            HttpResponseMessage saved = await admin.PutAsJsonAsync(
                Themes, new FirmThemes(new ThemeChoice("dark", "teal"), Logo: ThemeEndpointTests.Logo));
            saved.StatusCode.ShouldBe(HttpStatusCode.NoContent, await saved.Content.ReadAsStringAsync());

            // In any case, as the sign-in form takes it.
            HttpResponseMessage response = await visitor.GetAsync($"{Branding}/{ApiFactory.TenantCode.ToUpperInvariant()}");
            response.StatusCode.ShouldBe(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
            // Asked again each time, so a logo just saved shows at once.
            response.Headers.CacheControl!.NoCache.ShouldBeTrue();

            LoginBranding branding = (await response.Content.ReadFromJsonAsync<LoginBranding>())!;
            branding.Company.ShouldBe(ApiFactory.TenantCode);
            branding.Name.ShouldNotBeNullOrWhiteSpace();
            branding.Firm.ShouldBe(firm.Name);
            branding.Logo.ShouldBe(ThemeEndpointTests.Logo);
            branding.Accent.ShouldBe("teal");
            branding.Mode.ShouldBe("dark");
        }
        finally
        {
            (await admin.PutAsJsonAsync(Themes, FirmThemes.Empty)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        }

        // With no theme, the application's own colours and no logo.
        LoginBranding plain = (await visitor.GetFromJsonAsync<LoginBranding>($"{Branding}/{ApiFactory.TenantCode}"))!;
        plain.Firm.ShouldBe(firm.Name);
        plain.Logo.ShouldBeNull();
        plain.Accent.ShouldBeNull();
        plain.Mode.ShouldBeNull();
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
    public async Task A_code_no_company_has_is_not_found()
    {
        HttpClient visitor = _factory.CreateAnonymousClient();

        (await visitor.GetAsync($"{Branding}/no-such-company")).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await visitor.GetAsync($"{Branding}/{new string('a', 65)}")).StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }
}
