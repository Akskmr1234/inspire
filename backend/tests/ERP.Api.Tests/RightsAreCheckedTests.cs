using System.Net.Http.Json;
using System.Reflection;
using System.Text.Json;
using ERP.Api.Controllers;
using ERP.Application.Abstractions.Security;
using ERP.Application.Platform.Users;
using ERP.Identity.Authorization;

namespace ERP.Api.Tests;

/// <summary>
/// Every tick in the role editor means something, and everything the system checks has a tick.
/// </summary>
/// <remarks>
/// The two are kept in different places: the list of rights is seeded, and each is checked by
/// an endpoint, a menu entry or a line of code. A right that is listed and never checked is a
/// tick an administrator trusts for nothing, and one that is checked and not listed can be
/// given to nobody short of a Super Administrator. Neither shows until somebody is refused, or
/// is not.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class RightsAreCheckedTests
{
    /// <summary>
    /// The rights checked inside an endpoint because they turn on the document at hand, or in
    /// what a list leaves out. The kinds of document are held to them one by one in
    /// <see cref="RightsPerDocumentEndpointTests"/>.
    /// </summary>
    private static readonly string[] CheckedInCode =
    [
        // A held correction is let through by whoever may approve that kind of document.
        "sales:invoice:approve",
        "purchase:invoice:approve",
        "accounting:voucher:approve",

        // Whose sales a user sees.
        "sales:all-documents:view",
    ];

    private readonly ApiFactory _factory;

    /// <summary>Initialises a new instance of the <see cref="RightsAreCheckedTests"/> class.</summary>
    /// <param name="factory">The shared host.</param>
    public RightsAreCheckedTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Every_right_a_role_can_be_given_is_checked_by_something()
    {
        HashSet<string> held = [.. await CheckedAsync()];

        string[] idle =
        [
            .. (await OfferedAsync())
                .Where(right => !held.Contains(right.Code))

                // Printing and exporting take nothing the reader does not already have on the
                // screen, so it is the screen that asks: see rights.ts and its test.
                .Where(right => right.Verb is not ("print" or "export"))
                .Select(right => right.Code),
        ];

        idle.ShouldBeEmpty();
    }

    [Fact]
    public async Task Everything_the_system_checks_can_be_given_to_a_role()
    {
        HashSet<string> offered = [.. (await OfferedAsync()).Select(right => right.Code)];

        (await CheckedAsync()).Where(code => !offered.Contains(code)).ShouldBeEmpty();
        CostVisibility.Rights.Where(code => !offered.Contains(code)).ShouldBeEmpty();
    }

    [Fact]
    public async Task What_can_be_printed_or_exported_can_also_be_seen()
    {
        IReadOnlyList<PermissionDefinition> offered = await OfferedAsync();

        offered.ShouldContain(right => right.Verb == "print");

        // Print without View would be a tick for a button on a screen that never opens.
        offered.Where(right => right.Verb is "print" or "export")
            .Where(right => !offered.Any(other =>
                other.Verb == "view" && other.Module == right.Module && other.Resource == right.Resource))
            .ShouldBeEmpty();
    }

    private async Task<IReadOnlyList<PermissionDefinition>> OfferedAsync()
    {
        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();

        return (await admin.GetFromJsonAsync<List<PermissionDefinition>>("/api/v1/platform/roles/permissions"))!;
    }

    /// <summary>Every right an endpoint, a menu entry or the code asks for.</summary>
    private async Task<IReadOnlyList<string>> CheckedAsync()
    {
        IEnumerable<MemberInfo> endpoints = typeof(ApiControllerBase).Assembly.GetTypes()
            .Where(type => typeof(ApiControllerBase).IsAssignableFrom(type))
            .SelectMany(type => type.GetMethods().Cast<MemberInfo>().Append(type));

        List<string> codes = [.. CheckedInCode];

        foreach (MemberInfo endpoint in endpoints)
        {
            codes.AddRange(endpoint.GetCustomAttributes<RequiresPermissionAttribute>()
                .Select(right => $"{right.Module}:{right.Resource}:{right.Verb}"));
            codes.AddRange(endpoint.GetCustomAttributes<RequiresAnyPermissionAttribute>()
                .SelectMany(right => right.Permissions));
        }

        HttpClient admin = await _factory.CreateAuthenticatedClientAsync();
        using JsonDocument menu = JsonDocument.Parse(await admin.GetStringAsync("/api/v1/admin/menu"));
        Collect(menu.RootElement, codes);

        return [.. codes.Distinct(StringComparer.Ordinal)];
    }

    private static void Collect(JsonElement element, List<string> codes)
    {
        if (element.ValueKind == JsonValueKind.Array)
        {
            foreach (JsonElement child in element.EnumerateArray())
            {
                Collect(child, codes);
            }

            return;
        }

        if (element.ValueKind != JsonValueKind.Object)
        {
            return;
        }

        foreach (JsonProperty property in element.EnumerateObject())
        {
            if (property.NameEquals("requiredPermission") && property.Value.ValueKind == JsonValueKind.String)
            {
                codes.Add(property.Value.GetString()!);
            }
            else
            {
                Collect(property.Value, codes);
            }
        }
    }
}
