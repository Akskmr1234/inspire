using System.Net;
using System.Net.Http.Json;
using ERP.Application.Platform.Users;

namespace ERP.Api.Tests;

/// <summary>Signs users in with exactly the rights a test is about.</summary>
internal static class RoleClients
{
    /// <summary>Signs in somebody whose one role holds the rights given and nothing else.</summary>
    /// <param name="factory">The host.</param>
    /// <param name="admin">A client that may add roles and users.</param>
    /// <param name="permissions">The rights, as <c>module:resource:verb</c>.</param>
    /// <returns>A client signed in as them.</returns>
    internal static async Task<HttpClient> HoldingAsync(
        this ApiFactory factory, HttpClient admin, params string[] permissions)
    {
        HttpResponseMessage role = await admin.PostAsJsonAsync("/api/v1/platform/roles", new
        {
            Name = $"Only these {Guid.NewGuid():N}"[..24],
            Description = "Exactly the rights a test is about",
            PermissionCodes = permissions,
            MenuCodes = Array.Empty<string>(),
        });
        role.StatusCode.ShouldBe(HttpStatusCode.Created, await role.Content.ReadAsStringAsync());

        return await factory.InRoleAsync(admin, (await role.Content.ReadFromJsonAsync<RoleSummary>())!.RoleId);
    }

    /// <summary>Signs in somebody in one of the roles every company is given.</summary>
    /// <param name="factory">The host.</param>
    /// <param name="admin">A client that may add users.</param>
    /// <param name="role">The role's name.</param>
    /// <returns>A client signed in as them.</returns>
    internal static async Task<HttpClient> InSeededRoleAsync(this ApiFactory factory, HttpClient admin, string role)
    {
        RoleSummary seeded = (await admin.GetFromJsonAsync<List<RoleSummary>>("/api/v1/platform/roles"))!
            .Single(candidate => candidate.Name == role);

        return await factory.InRoleAsync(admin, seeded.RoleId);
    }

    private static async Task<HttpClient> InRoleAsync(this ApiFactory factory, HttpClient admin, Guid roleId)
    {
        string tag = Guid.NewGuid().ToString("N")[..8];
        string userName = $"role{tag}";
        string password = $"R-{tag}!";

        HttpResponseMessage user = await admin.PostAsJsonAsync("/api/v1/platform/users", new
        {
            UserName = userName,
            Email = $"{userName}@example.com",
            DisplayName = "Somebody in a role",
            Password = password,
            RoleIds = new[] { roleId },
        });
        user.StatusCode.ShouldBe(HttpStatusCode.Created, await user.Content.ReadAsStringAsync());

        return await factory.CreateAuthenticatedClientAsync(userName, password);
    }
}
