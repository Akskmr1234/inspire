using System.Net;
using System.Net.Http.Json;
using ERP.Application.Platform.Firms;
using ERP.Application.Platform.Users;

namespace ERP.Api.Tests;

/// <summary>
/// A Firm Administrator manages their own firms and the people in them, and nothing beyond:
/// not another firm, not its people, not the company's own administrators, and no right they
/// do not hold themselves.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class FirmAdministratorReachTests
{
    private const string Firms = "/api/v1/platform/firms";
    private const string Users = "/api/v1/platform/users";
    private const string Roles = "/api/v1/platform/roles";

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="FirmAdministratorReachTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public FirmAdministratorReachTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_firm_administrator_sees_and_changes_only_their_own_firm_and_its_people()
    {
        Setting setting = await ArrangeAsync();
        HttpClient firmAdmin = setting.FirmAdmin;

        // Their firm, and not the other.
        List<FirmSummary> firms = (await firmAdmin.GetFromJsonAsync<List<FirmSummary>>(Firms))!;
        firms.ShouldContain(firm => firm.FirmId == setting.Mine.FirmId);
        firms.ShouldNotContain(firm => firm.FirmId == setting.Other.FirmId);

        (await firmAdmin.PutAsJsonAsync($"{Firms}/{setting.Other.FirmId}", new SaveFirmRequest(
            setting.Other.Code, "Renamed by another firm", null, "QAR", null)))
            .StatusCode.ShouldBe(HttpStatusCode.NotFound);

        // Adding a firm, or deciding where a firm's books are kept, is the company's.
        (await firmAdmin.PostAsJsonAsync(Firms, new SaveFirmRequest(
            $"X{Guid.NewGuid():N}"[..8].ToUpperInvariant(), "A firm of their own", null, "QAR", null)))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        (await firmAdmin.GetAsync($"{Firms}/{setting.Mine.FirmId}/database"))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);

        // Nor reading another firm's masters into their own.
        (await firmAdmin.PostAsJsonAsync($"{Firms}/{setting.Mine.FirmId}/copy-masters", new CopyMastersRequest(
            setting.Other.FirmId, [CopiedMasters.Customers])))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);

        // The people of their firm; not the other firm's, and not the company's administrators.
        List<UserSummary> users = (await firmAdmin.GetFromJsonAsync<List<UserSummary>>(Users))!;
        users.ShouldContain(user => user.UserId == setting.FirmAdminId);
        users.ShouldNotContain(user => user.UserId == setting.OtherFirmsClerkId);
        users.ShouldNotContain(user => user.UserId == setting.CompanyAdminId);

        (await firmAdmin.PutAsJsonAsync($"{Users}/{setting.OtherFirmsClerkId}", Clerk(
            "moved", setting.Role.Accountant, setting.Mine.Branches[0].BranchId)))
            .StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await firmAdmin.PostAsJsonAsync($"{Users}/{setting.CompanyAdminId}/reset-password", new { Password = "Taken-Ovr1!" }))
            .StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await firmAdmin.PostAsync($"{Users}/{setting.CompanyAdminId}/reset-mfa", null))
            .StatusCode.ShouldBe(HttpStatusCode.NotFound);

        // Nobody can be put in the other firm by them.
        (await firmAdmin.PostAsJsonAsync(Users, Clerk(
            $"x{Guid.NewGuid():N}"[..10], setting.Role.Accountant, setting.Other.Branches[0].BranchId)))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);

        // And somebody in their own firm can.
        HttpResponseMessage added = await firmAdmin.PostAsJsonAsync(Users, Clerk(
            $"ok{Guid.NewGuid():N}"[..10], setting.Role.Accountant, setting.Mine.Branches[0].BranchId));
        added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_firm_administrator_gives_no_right_they_do_not_hold()
    {
        Setting setting = await ArrangeAsync();
        HttpClient firmAdmin = setting.FirmAdmin;
        Guid branch = setting.Mine.Branches[0].BranchId;

        // Not the Super Administrator's role, to somebody new or to themselves.
        (await firmAdmin.PostAsJsonAsync(Users, Clerk($"s{Guid.NewGuid():N}"[..10], setting.Role.SuperAdministrator, branch)))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);

        UserSummary me = (await firmAdmin.GetFromJsonAsync<List<UserSummary>>(Users))!
            .Single(user => user.UserId == setting.FirmAdminId);
        (await firmAdmin.PutAsJsonAsync($"{Users}/{me.UserId}", new SaveUserRequest(
            me.UserName, me.Email, me.DisplayName, null, null,
            [.. me.RoleIds, setting.Role.SuperAdministrator], true, me.BranchIds)))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);

        // Not a role with a right beyond theirs, nor a change to the company's own role.
        (await firmAdmin.PostAsJsonAsync(Roles, new SaveRoleRequest(
            $"Beyond {Guid.NewGuid():N}"[..20], null, ["platform:tenant:view"], null)))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        (await firmAdmin.PutAsJsonAsync($"{Roles}/{setting.Role.SuperAdministrator}", new SaveRoleRequest(
            "Super Administrator", null, [], null)))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);

        // A role within their own rights is theirs to make.
        HttpResponseMessage within = await firmAdmin.PostAsJsonAsync(Roles, new SaveRoleRequest(
            $"Within {Guid.NewGuid():N}"[..20], null, ["sales:invoice:view"], null));
        within.StatusCode.ShouldBe(HttpStatusCode.Created, await within.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_new_user_starts_in_the_firm_they_were_added_from_and_no_other()
    {
        Setting setting = await ArrangeAsync();

        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        admin.DefaultRequestHeaders.Add("X-Erp-Firm", setting.Mine.FirmId.ToString());

        string userName = $"d{Guid.NewGuid():N}"[..10];
        HttpResponseMessage created = await admin.PostAsJsonAsync(Users, new SaveUserRequest(
            userName, $"{userName}@example.test", "Default branches", null, "Default-Pw1!", [setting.Role.Accountant]));
        created.StatusCode.ShouldBe(HttpStatusCode.Created, await created.Content.ReadAsStringAsync());

        UserSummary user = (await created.Content.ReadFromJsonAsync<UserSummary>())!;
        user.BranchIds.ShouldBe(setting.Mine.Branches.Select(branch => branch.BranchId), ignoreOrder: true);
        user.BranchIds.ShouldNotContain(setting.Other.Branches[0].BranchId);

        // The company's administrator still sees every firm and everybody.
        (await admin.GetFromJsonAsync<List<FirmSummary>>(Firms))!
            .ShouldContain(firm => firm.FirmId == setting.Other.FirmId);
        (await admin.GetFromJsonAsync<List<UserSummary>>(Users))!
            .ShouldContain(other => other.UserId == setting.OtherFirmsClerkId);
    }

    private static SaveUserRequest Clerk(string userName, Guid role, Guid branch) =>
        new(userName, $"{userName}@example.test", userName, null, "Clerk-Pw1!", [role], true, [branch]);

    /// <summary>
    /// Two firms: the administrator's own, where a new Firm Administrator works, and another,
    /// with a clerk of its own.
    /// </summary>
    private async Task<Setting> ArrangeAsync()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        Guid companyAdminId = (await admin.GetFromJsonAsync<Me>("/api/v1/auth/me"))!.UserId;
        FirmSummary mine = (await admin.GetFromJsonAsync<List<FirmSummary>>($"{Firms}/mine"))![0];

        HttpResponseMessage added = await admin.PostAsJsonAsync(Firms, new SaveFirmRequest(
            $"R{Guid.NewGuid():N}"[..8].ToUpperInvariant(), "Another Trading", null, "QAR", null));
        added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());
        FirmSummary other = (await added.Content.ReadFromJsonAsync<FirmSummary>())!;

        List<RoleSummary> roles = (await admin.GetFromJsonAsync<List<RoleSummary>>(Roles))!;
        RoleIds roleIds = new(
            roles.Single(role => role.Name == "Super Administrator").RoleId,
            roles.Single(role => role.Name == "Firm Administrator").RoleId,
            roles.Single(role => role.Name == "Accountant").RoleId);

        string suffix = Guid.NewGuid().ToString("N")[..8];
        const string password = "FirmAdm-Pw1!";

        HttpResponseMessage firmAdmin = await admin.PostAsJsonAsync(Users, new SaveUserRequest(
            $"fa{suffix}", $"fa{suffix}@example.test", "Firm admin", null, password,
            [roleIds.FirmAdministrator], true, [mine.Branches[0].BranchId]));
        firmAdmin.StatusCode.ShouldBe(HttpStatusCode.Created, await firmAdmin.Content.ReadAsStringAsync());
        Guid firmAdminId = (await firmAdmin.Content.ReadFromJsonAsync<UserSummary>())!.UserId;

        HttpResponseMessage clerk = await admin.PostAsJsonAsync(Users, Clerk(
            $"oc{suffix}", roleIds.Accountant, other.Branches[0].BranchId));
        clerk.StatusCode.ShouldBe(HttpStatusCode.Created, await clerk.Content.ReadAsStringAsync());
        Guid clerkId = (await clerk.Content.ReadFromJsonAsync<UserSummary>())!.UserId;

        HttpClient signedIn = await _factory.CreateAuthenticatedClientAsync($"fa{suffix}", password);

        return new Setting(signedIn, firmAdminId, companyAdminId, clerkId, mine, other, roleIds);
    }

    private sealed record Me(Guid UserId);

    private sealed record RoleIds(Guid SuperAdministrator, Guid FirmAdministrator, Guid Accountant);

    private sealed record Setting(
        HttpClient FirmAdmin,
        Guid FirmAdminId,
        Guid CompanyAdminId,
        Guid OtherFirmsClerkId,
        FirmSummary Mine,
        FirmSummary Other,
        RoleIds Role);
}
