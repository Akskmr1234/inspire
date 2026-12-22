using ERP.Application.Abstractions.Security;
using ERP.Identity.Authorization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authorization.Policy;

namespace ERP.Api.Authorization;

/// <summary>Says why a request was refused for want of a right.</summary>
/// <remarks>
/// The framework answers a refused policy with a bare status, which reached the screen as the
/// one word "Forbidden". Somebody meeting that cannot tell a role that stops short from a
/// fault, or whom to ask. The answer is the one an endpoint gives when it checks a right
/// itself, so the two read alike.
/// </remarks>
public sealed class ReadableRefusals : IAuthorizationMiddlewareResultHandler
{
    private readonly AuthorizationMiddlewareResultHandler _default = new();
    private readonly IProblemDetailsService _problems;

    /// <summary>Initialises a new instance of the <see cref="ReadableRefusals"/> class.</summary>
    /// <param name="problems">Writes the answer.</param>
    public ReadableRefusals(IProblemDetailsService problems) => _problems = problems;

    /// <inheritdoc />
    public async Task HandleAsync(
        RequestDelegate next,
        HttpContext context,
        AuthorizationPolicy policy,
        PolicyAuthorizationResult authorizeResult)
    {
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(authorizeResult);

        await _default.HandleAsync(next, context, policy, authorizeResult);

        if (!authorizeResult.Forbidden
            || context.Response.HasStarted
            || authorizeResult.AuthorizationFailure?.FailedRequirements.OfType<PermissionRequirement>().Any() != true)
        {
            return;
        }

        await _problems.TryWriteAsync(new ProblemDetailsContext
        {
            HttpContext = context,
            ProblemDetails =
            {
                Status = StatusCodes.Status403Forbidden,
                Title = DocumentAccess.Refused.Code,
                Detail = DocumentAccess.Refused.Description,
            },
        });
    }
}
