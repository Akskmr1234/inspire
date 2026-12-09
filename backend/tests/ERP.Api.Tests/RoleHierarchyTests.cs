using System.Net;
using System.Net.Http.Json;
using ERP.Application.Platform.Branches;
using ERP.Application.Platform.Firms;
using ERP.Application.Platform.Users;

namespace ERP.Api.Tests;

/// <summary>
/// The chain of administration: the company's administrators over everything, a Firm
/// Administrator over their firms' managers and staff, a Branch Manager over their branches'
/// staff - each giving only the roles below their own.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class RoleHierarchyTests
{
    private const string Users = "/api/v1/platform/users";
    private const string Roles = "/api/v1/platform/roles";
    private const string Password = "Chain-Pw1!";

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="RoleHierarchyTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public RoleHierarchyTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task A_branch_manager_adds_only_staff_and_only_in_their_own_branch()
    {
        Setting setting = await ArrangeAsync();
        HttpClient manager = await SignInAsync(setting.ManagerName, setting.FirstBranch);

        // The staff's roles, in their own branch.
        foreach (Guid staff in new[] { setting.Role.SalesExecutive, setting.Role.StoreKeeper, setting.Role.Accountant })
        {
            HttpResponseMessage added = await manager.PostAsJsonAsync(Users, Person(staff, setting.FirstBranch));
            added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());
        }

        // Not a manager's or an administrator's role, and not in a branch that is not theirs.
        (await manager.PostAsJsonAsync(Users, Person(setting.Role.BranchManager, setting.FirstBranch)))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        (await manager.PostAsJsonAsync(Users, Person(setting.Role.FirmAdministrator, setting.FirstBranch)))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        (await manager.PostAsJsonAsync(Users, Person(setting.Role.SalesExecutive, setting.SecondBranch)))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);

        // Themselves and their branch's staff; not the other branch's, nor anybody above them.
        List<UserSummary> users = (await manager.GetFromJsonAsync<List<UserSummary>>(Users))!;
        users.ShouldContain(user => user.UserId == setting.ManagerId);
        users.ShouldContain(user => user.UserId == setting.FirstBranchClerkId);
        users.ShouldNotContain(user => user.UserId == setting.SecondBranchClerkId);
        users.ShouldNotContain(user => user.UserId == setting.FirmAdministratorId);

        (await manager.PutAsJsonAsync($"{Users}/{setting.SecondBranchClerkId}", Person(setting.Role.SalesExecutive, setting.FirstBranch)))
            .StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await manager.PostAsJsonAsync($"{Users}/{setting.FirmAdministratorId}/reset-password", new { Password = "Taken-Ovr1!" }))
            .StatusCode.ShouldBe(HttpStatusCode.NotFound);

        // Nor do they change their own roles.
        UserSummary me = users.Single(user => user.UserId == setting.ManagerId);
        (await manager.PutAsJsonAsync($"{Users}/{me.UserId}", new SaveUserRequest(
            me.UserName, me.Email, me.DisplayName, null, null,
            [.. me.RoleIds, setting.Role.Accountant], true, me.BranchIds)))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);

        // The roles list says which are theirs to give.
        List<RoleSummary> roles = (await manager.GetFromJsonAsync<List<RoleSummary>>(Roles))!;
        HashSet<Guid> assignable = [.. roles.Where(role => role.IsAssignable).Select(role => role.RoleId)];
        assignable.ShouldContain(setting.Role.SalesExecutive);
        assignable.ShouldContain(setting.Role.StoreKeeper);
        assignable.ShouldContain(setting.Role.Accountant);
        assignable.ShouldNotContain(setting.Role.BranchManager);
        assignable.ShouldNotContain(setting.Role.FirmAdministrator);
        assignable.ShouldNotContain(setting.Role.SuperAdministrator);
        roles.Single(role => role.RoleId == setting.Role.BranchManager).Level.ShouldBe("branch");
        roles.Single(role => role.RoleId == setting.Role.FirmAdministrator).Level.ShouldBe("firm");
        roles.Single(role => role.RoleId == setting.Role.SuperAdministrator).Level.ShouldBe("company");
    }

    [Fact]
    public async Task A_firm_administrator_gives_a_branch_managers_role_but_not_their_own_and_works_in_every_branch()
    {
        Setting setting = await ArrangeAsync();
        HttpClient administrator = await SignInAsync(setting.AdministratorName, setting.FirstBranch);

        HttpResponseMessage manager = await administrator.PostAsJsonAsync(
            Users, Person(setting.Role.BranchManager, setting.SecondBranch));
        manager.StatusCode.ShouldBe(HttpStatusCode.Created, await manager.Content.ReadAsStringAsync());

        (await administrator.PostAsJsonAsync(Users, Person(setting.Role.FirmAdministrator, setting.FirstBranch)))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        (await administrator.PostAsJsonAsync(Users, Person(setting.Role.SuperAdministrator, setting.FirstBranch)))
            .StatusCode.ShouldBe(HttpStatusCode.Forbidden);

        // Every manager and clerk of the firm, in any of its branches.
        List<UserSummary> users = (await administrator.GetFromJsonAsync<List<UserSummary>>(Users))!;
        users.ShouldContain(user => user.UserId == setting.ManagerId);
        users.ShouldContain(user => user.UserId == setting.FirstBranchClerkId);
        users.ShouldContain(user => user.UserId == setting.SecondBranchClerkId);

        // Made with one branch, they work in every branch of the firm, and can switch to them.
        UserSummary me = users.Single(user => user.UserId == setting.FirmAdministratorId);
        me.BranchIds.ShouldContain(setting.SecondBranch);

        List<BranchSummary> mine = (await administrator.GetFromJsonAsync<List<BranchSummary>>(
            "/api/v1/platform/branches/mine"))!;
        mine.Select(branch => branch.BranchId).ShouldContain(setting.SecondBranch);
    }

    private static SaveUserRequest Person(Guid role, Guid branch)
    {
        string name = $"h{Guid.NewGuid():N}"[..10];
        return new SaveUserRequest(name, $"{name}@example.test", name, null, "Staff-Pw1!", [role], true, [branch]);
    }

    private async Task<HttpClient> SignInAsync(string userName, Guid branch)
    {
        HttpClient client = await _factory.CreateAuthenticatedClientAsync(userName, Password);
        client.DefaultRequestHeaders.Add("X-Erp-Branch", branch.ToString());
        return client;
    }

    /// <summary>
    /// A firm with two branches: a Firm Administrator made with the first only, a Branch Manager
    /// of the first, and a clerk in each.
    /// </summary>
    private async Task<Setting> ArrangeAsync()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();

        HttpResponseMessage added = await admin.PostAsJsonAsync("/api/v1/platform/firms", new SaveFirmRequest(
            $"H{Guid.NewGuid():N}"[..8].ToUpperInvariant(), "Chain Trading", null, "QAR", null));
        added.StatusCode.ShouldBe(HttpStatusCode.Created, await added.Content.ReadAsStringAsync());
        FirmSummary firm = (await added.Content.ReadFromJsonAsync<FirmSummary>())!;
        Guid first = firm.Branches[0].BranchId;

        HttpResponseMessage branch = await admin.PostAsJsonAsync("/api/v1/platform/branches", new SaveBranchRequest(
            $"B{Guid.NewGuid():N}"[..6].ToUpperInvariant(), "Second branch", null, null, null, null, true, firm.FirmId));
        branch.StatusCode.ShouldBe(HttpStatusCode.Created, await branch.Content.ReadAsStringAsync());
        Guid second = (await branch.Content.ReadFromJsonAsync<BranchSummary>())!.BranchId;

        List<RoleSummary> roles = (await admin.GetFromJsonAsync<List<RoleSummary>>(Roles))!;
        Guid Named(string name) => roles.Single(role => role.Name == name).RoleId;
        RoleIds roleIds = new(
            Named("Super Administrator"),
            Named("Firm Administrator"),
            Named("Branch Manager"),
            Named("Accountant"),
            Named("Sales Executive"),
            Named("Store Keeper"));

        string suffix = Guid.NewGuid().ToString("N")[..8];

        async Task<Guid> MakeAsync(string userName, Guid role, Guid where)
        {
            HttpResponseMessage made = await admin.PostAsJsonAsync(Users, new SaveUserRequest(
                userName, $"{userName}@example.test", userName, null, Password, [role], true, [where]));
            made.StatusCode.ShouldBe(HttpStatusCode.Created, await made.Content.ReadAsStringAsync());
            return (await made.Content.ReadFromJsonAsync<UserSummary>())!.UserId;
        }

        Guid administrator = await MakeAsync($"fa{suffix}", roleIds.FirmAdministrator, first);
        Guid manager = await MakeAsync($"bm{suffix}", roleIds.BranchManager, first);
        Guid firstClerk = await MakeAsync($"c1{suffix}", roleIds.SalesExecutive, first);
        Guid secondClerk = await MakeAsync($"c2{suffix}", roleIds.StoreKeeper, second);

        return new Setting(
            $"fa{suffix}", administrator, $"bm{suffix}", manager, firstClerk, secondClerk, first, second, roleIds);
    }

    private sealed record RoleIds(
        Guid SuperAdministrator,
        Guid FirmAdministrator,
        Guid BranchManager,
        Guid Accountant,
        Guid SalesExecutive,
        Guid StoreKeeper);

    private sealed record Setting(
        string AdministratorName,
        Guid FirmAdministratorId,
        string ManagerName,
        Guid ManagerId,
        Guid FirstBranchClerkId,
        Guid SecondBranchClerkId,
        Guid FirstBranch,
        Guid SecondBranch,
        RoleIds Role);
}
