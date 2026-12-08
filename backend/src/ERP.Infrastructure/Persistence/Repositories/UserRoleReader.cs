using ERP.Application.Platform.Settings;
using ERP.Domain.Identity;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence.Repositories;

/// <summary>Reads the roles a person holds, from the configuration database where roles are kept.</summary>
public sealed class UserRoleReader : IUserRoleReader
{
    private readonly ConfigurationDbContext _configuration;

    /// <summary>Initialises a new instance of the <see cref="UserRoleReader"/> class.</summary>
    /// <param name="configuration">The configuration database.</param>
    public UserRoleReader(ConfigurationDbContext configuration) => _configuration = configuration;

    /// <inheritdoc />
    public async Task<IReadOnlyList<UserRoleRow>> ReadAsync(
        UserId userId,
        CancellationToken cancellationToken = default) =>
        await _configuration.Roles
            .AsNoTracking()
            .Where(role => _configuration.Set<UserRole>()
                .Any(link => link.UserId == userId && link.RoleId == role.Id))
            .Select(role => new UserRoleRow(role.Id.Value, role.Name))
            .ToListAsync(cancellationToken);
}
