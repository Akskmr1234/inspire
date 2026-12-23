using System.Security.Claims;
using ERP.Application.Abstractions.Security;
using ERP.SharedKernel.Tenancy;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Options;

namespace ERP.Identity.Authorization;

/// <summary>
/// Requires the caller to hold a named permission, or any one of several.
/// </summary>
/// <param name="PermissionCodes">
/// The canonical <c>module:resource:verb</c> codes, any one of which is enough.
/// </param>
public sealed record PermissionRequirement(IReadOnlyList<string> PermissionCodes) : IAuthorizationRequirement;

/// <summary>
/// Declares that an endpoint requires a permission.
/// </summary>
/// <remarks>
/// <para>
/// Reads at the call site as <c>[RequiresPermission("accounting", "voucher",
/// PermissionVerb.Approve)]</c>, which is checked against the database at request
/// time. The attribute names the permission; it does not decide who holds it, so
/// changing who may approve a voucher remains a configuration change rather than
/// a deployment.
/// </para>
/// <para>
/// Policies are produced on demand by <see cref="PermissionPolicyProvider"/>,
/// so no list of policy names has to be registered at startup and kept in step
/// with the permission catalogue.
/// </para>
/// </remarks>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method, AllowMultiple = true)]
public sealed class RequiresPermissionAttribute : AuthorizeAttribute
{
    /// <summary>The prefix marking a policy name as a permission requirement.</summary>
    public const string PolicyPrefix = "perm:";

    /// <summary>
    /// Initialises a new instance of the <see cref="RequiresPermissionAttribute"/> class.
    /// </summary>
    /// <param name="module">The owning module, for example <c>accounting</c>.</param>
    /// <param name="resource">The resource acted upon, for example <c>voucher</c>.</param>
    /// <param name="verb">The action required.</param>
    public RequiresPermissionAttribute(string module, string resource, string verb)
        : base($"{PolicyPrefix}{module.ToLowerInvariant()}:{resource.ToLowerInvariant()}:{verb.ToLowerInvariant()}")
    {
        Module = module;
        Resource = resource;
        Verb = verb;
    }

    /// <summary>Gets the owning module.</summary>
    public string Module { get; }

    /// <summary>Gets the resource acted upon.</summary>
    public string Resource { get; }

    /// <summary>Gets the action required.</summary>
    public string Verb { get; }
}

/// <summary>
/// Declares that an endpoint is open to a caller holding any one of several permissions.
/// </summary>
/// <remarks>
/// <para>
/// For what more than one job reads. The product list is the product master's, and it is
/// also what a sale is keyed from and what a stock report is filtered by; asking for the
/// product master's own permission alone would leave an accountant with reports whose filters
/// are empty. And for an endpoint serving two kinds of document, a bill and a return, which
/// each have a permission of their own: this lets either through, and the action then asks
/// for the one the document at hand is under.
/// </para>
/// <para>
/// Several <see cref="RequiresPermissionAttribute"/>s on one endpoint mean all of them; this
/// means any.
/// </para>
/// </remarks>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method, AllowMultiple = true)]
public sealed class RequiresAnyPermissionAttribute : AuthorizeAttribute
{
    /// <summary>What separates one permission from the next in a policy's name.</summary>
    public const char Separator = '|';

    /// <summary>
    /// Initialises a new instance of the <see cref="RequiresAnyPermissionAttribute"/> class.
    /// </summary>
    /// <param name="permissions">
    /// The canonical <c>module:resource:verb</c> codes; one entry may itself be several, joined
    /// by <see cref="Separator"/>, so that a set used by many endpoints is named once.
    /// </param>
    public RequiresAnyPermissionAttribute(params string[] permissions)
        : base(RequiresPermissionAttribute.PolicyPrefix + string.Join(Separator, permissions))
    {
        Permissions = [.. permissions.SelectMany(entry => entry.Split(Separator))];
    }

    /// <summary>Gets the permissions, any one of which is enough.</summary>
    public IReadOnlyList<string> Permissions { get; }
}

/// <summary>
/// Manufactures an authorization policy for any permission code encountered.
/// </summary>
/// <remarks>
/// Registering one named policy per permission at startup would mean a startup
/// list that must be kept in step with a catalogue the customer can extend at
/// run time - and a missing entry throws rather than denying, so the failure
/// would be a 500 on a working endpoint. Generating policies on demand removes
/// that class of mistake entirely.
/// </remarks>
public sealed class PermissionPolicyProvider : IAuthorizationPolicyProvider
{
    private readonly DefaultAuthorizationPolicyProvider _fallback;

    /// <summary>
    /// Initialises a new instance of the <see cref="PermissionPolicyProvider"/> class.
    /// </summary>
    /// <param name="options">The authorization options.</param>
    public PermissionPolicyProvider(IOptions<AuthorizationOptions> options) =>
        _fallback = new DefaultAuthorizationPolicyProvider(options);

    /// <inheritdoc />
    public Task<AuthorizationPolicy> GetDefaultPolicyAsync() => _fallback.GetDefaultPolicyAsync();

    /// <inheritdoc />
    public Task<AuthorizationPolicy?> GetFallbackPolicyAsync() => _fallback.GetFallbackPolicyAsync();

    /// <inheritdoc />
    public Task<AuthorizationPolicy?> GetPolicyAsync(string policyName)
    {
        if (policyName is null
            || !policyName.StartsWith(RequiresPermissionAttribute.PolicyPrefix, StringComparison.Ordinal))
        {
            return _fallback.GetPolicyAsync(policyName!);
        }

        string[] codes = policyName[RequiresPermissionAttribute.PolicyPrefix.Length..]
            .Split(RequiresAnyPermissionAttribute.Separator);

        AuthorizationPolicy policy = new AuthorizationPolicyBuilder()
            .RequireAuthenticatedUser()
            .AddRequirements(new PermissionRequirement(codes))
            .Build();

        return Task.FromResult<AuthorizationPolicy?>(policy);
    }
}

/// <summary>Checks a <see cref="PermissionRequirement"/> against the database.</summary>
public sealed class PermissionAuthorizationHandler
    : AuthorizationHandler<PermissionRequirement>
{
    private readonly IPermissionChecker _permissionChecker;

    /// <summary>
    /// Initialises a new instance of the <see cref="PermissionAuthorizationHandler"/> class.
    /// </summary>
    /// <param name="permissionChecker">The permission checker.</param>
    public PermissionAuthorizationHandler(IPermissionChecker permissionChecker) =>
        _permissionChecker = permissionChecker;

    /// <inheritdoc />
    protected override async Task HandleRequirementAsync(
        AuthorizationHandlerContext context,
        PermissionRequirement requirement)
    {
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(requirement);

        string? subject = context.User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? context.User.FindFirstValue("sub");

        if (!Guid.TryParse(subject, out Guid userId))
        {
            // No usable subject means no decision can be made. Leaving the context
            // unsucceeded denies by default, which is the only safe outcome.
            return;
        }

        foreach (string code in requirement.PermissionCodes)
        {
            if (await _permissionChecker.HasPermissionAsync(UserId.From(userId), code))
            {
                context.Succeed(requirement);

                return;
            }
        }
    }
}
