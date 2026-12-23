using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using ERP.Application.Abstractions.Security;
using ERP.Application.Platform.Users;

namespace ERP.Api.Tests;

/// <summary>
/// An administrator adds a user with no more than a sign-in name, a starting password and a
/// role; the user gives their email address and name, and a password of their own, at their
/// first sign-in.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class FirstSignInEndpointTests
{
    private const string Users = "/api/v1/platform/users";
    private const string Roles = "/api/v1/platform/roles";

    private static readonly string[] SalesView = ["sales:invoice:view"];

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="FirstSignInEndpointTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public FirstSignInEndpointTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_user_added_with_minimal_details_completes_them_at_their_first_sign_in()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        string tag = Guid.NewGuid().ToString("N")[..6];
        Guid role = await RoleAsync(admin, tag);
        string given = $"G-{tag}!";

        // Only a user name, a starting password and a role.
        HttpResponseMessage created = await admin.PostAsJsonAsync(Users, new
        {
            UserName = $"first{tag}",
            Password = given,
            RoleIds = new[] { role },
        });
        created.StatusCode.ShouldBe(HttpStatusCode.Created, await created.Content.ReadAsStringAsync());
        UserSummary user = (await created.Content.ReadFromJsonAsync<UserSummary>())!;
        user.Email.ShouldBeNull();
        user.DisplayName.ShouldBe($"first{tag}");
        user.MustCompleteProfile.ShouldBeTrue();
        user.MustChangePassword.ShouldBeTrue();

        // A second user with no email address is no clash.
        (await admin.PostAsJsonAsync(Users, new
        {
            UserName = $"second{tag}",
            Password = given,
            RoleIds = new[] { role },
        })).StatusCode.ShouldBe(HttpStatusCode.Created);

        // Signing in says what is still owed.
        HttpClient client = _factory.CreateClient();
        HttpResponseMessage signedIn = await client.PostAsJsonAsync(
            "/api/v1/auth/login",
            new { userName = $"first{tag}", password = given, tenantCode = ApiFactory.TenantCode });
        signedIn.StatusCode.ShouldBe(HttpStatusCode.OK);
        AuthenticationResponse first = (await signedIn.Content.ReadFromJsonAsync<AuthenticationResponse>())!;
        first.MustCompleteProfile.ShouldBeTrue();
        first.MustChangePassword.ShouldBeTrue();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", first.AccessToken);

        // The password given is needed to choose a new one, and the email has to be one.
        (await client.PostAsJsonAsync("/api/v1/auth/complete-profile", new CompleteProfileRequest(
            "Aisha", "Rahman", $"aisha{tag}@example.com", "wrong", $"M-{tag}!")))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await client.PostAsJsonAsync("/api/v1/auth/complete-profile", new CompleteProfileRequest(
            "Aisha", "Rahman", "not an address", given, $"M-{tag}!")))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);

        HttpResponseMessage completed = await client.PostAsJsonAsync(
            "/api/v1/auth/complete-profile",
            new CompleteProfileRequest("Aisha", "Rahman", $"Aisha{tag}@Example.com", given, $"M-{tag}!"));
        completed.StatusCode.ShouldBe(HttpStatusCode.OK, await completed.Content.ReadAsStringAsync());
        AuthenticationResponse after = (await completed.Content.ReadFromJsonAsync<AuthenticationResponse>())!;
        after.MustCompleteProfile.ShouldBeFalse();
        after.MustChangePassword.ShouldBeFalse();
        after.DisplayName.ShouldBe("Aisha Rahman");

        // The fresh sign-in works; the old password no longer does, the new one does.
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", after.AccessToken);
        (await client.GetAsync("/api/v1/auth/me")).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await _factory.CreateClient().PostAsJsonAsync(
            "/api/v1/auth/login",
            new { userName = $"first{tag}", password = given, tenantCode = ApiFactory.TenantCode }))
            .StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
        await ApiFactory.SignInAsync(_factory.CreateClient(), $"first{tag}", $"M-{tag}!");

        UserSummary listed = (await admin.GetFromJsonAsync<List<UserSummary>>(Users))!
            .Single(row => row.UserId == user.UserId);
        listed.Email.ShouldBe($"aisha{tag}@example.com");
        listed.FirstName.ShouldBe("Aisha");
        listed.LastName.ShouldBe("Rahman");
        listed.DisplayName.ShouldBe("Aisha Rahman");
        listed.MustCompleteProfile.ShouldBeFalse();
    }

    [Fact]
    public async Task The_password_given_cannot_come_back_as_the_users_own()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        string tag = Guid.NewGuid().ToString("N")[..6];
        string given = $"G-{tag}!";

        (await admin.PostAsJsonAsync(Users, new
        {
            UserName = $"same{tag}",
            Password = given,
            RoleIds = new[] { await RoleAsync(admin, tag) },
        })).StatusCode.ShouldBe(HttpStatusCode.Created);

        HttpClient user = await _factory.CreateAuthenticatedClientAsync($"same{tag}", given);

        // At the first sign-in, whoever set the starting password still knows it.
        HttpResponseMessage kept = await user.PostAsJsonAsync(
            "/api/v1/auth/complete-profile",
            new CompleteProfileRequest("Same", "Again", $"same{tag}@example.com", given, given));
        kept.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await kept.Content.ReadAsStringAsync()).ShouldContain("different from the current one");

        // And when changing it later.
        HttpResponseMessage changed = await user.PostAsJsonAsync(
            "/api/v1/auth/change-password",
            new { currentPassword = given, newPassword = given });
        changed.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await changed.Content.ReadAsStringAsync()).ShouldContain("different from the current one");

        // Another one is taken.
        (await user.PostAsJsonAsync("/api/v1/auth/change-password", new { currentPassword = given, newPassword = $"M-{tag}!" }))
            .StatusCode.ShouldBe(HttpStatusCode.NoContent);
        await ApiFactory.SignInAsync(_factory.CreateClient(), $"same{tag}", $"M-{tag}!");
    }

    [Fact]
    public async Task An_email_address_another_user_has_is_refused()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        string tag = Guid.NewGuid().ToString("N")[..6];
        Guid role = await RoleAsync(admin, tag);

        (await admin.PostAsJsonAsync(Users, new
        {
            UserName = $"taken{tag}",
            Email = $"taken{tag}@example.com",
            Password = $"G-{tag}!",
            RoleIds = new[] { role },
        })).StatusCode.ShouldBe(HttpStatusCode.Created);
        (await admin.PostAsJsonAsync(Users, new
        {
            UserName = $"late{tag}",
            Password = $"G-{tag}!",
            RoleIds = new[] { role },
        })).StatusCode.ShouldBe(HttpStatusCode.Created);

        HttpClient late = await _factory.CreateAuthenticatedClientAsync($"late{tag}", $"G-{tag}!");
        (await late.PostAsJsonAsync("/api/v1/auth/complete-profile", new CompleteProfileRequest(
            "Late", "Comer", $"taken{tag}@example.com", $"G-{tag}!", $"N-{tag}!")))
            .StatusCode.ShouldBe(HttpStatusCode.Conflict);
    }

    private static async Task<Guid> RoleAsync(HttpClient admin, string tag)
    {
        HttpResponseMessage created = await admin.PostAsJsonAsync(Roles, new
        {
            Name = $"First sign-in {tag}",
            Description = "Sells",
            PermissionCodes = SalesView,
            MenuCodes = Array.Empty<string>(),
        });
        created.StatusCode.ShouldBe(HttpStatusCode.Created, await created.Content.ReadAsStringAsync());
        return (await created.Content.ReadFromJsonAsync<RoleSummary>())!.RoleId;
    }
}
