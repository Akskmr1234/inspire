using ERP.Application.Platform.Menus;
using ERP.Domain.Identity;
using ERP.Domain.Platform;
using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence.Repositories;

/// <summary>Reads a firm's menu rows.</summary>
/// <remarks>
/// The whole tree comes back in one query rather than a level at a time. A menu is a
/// few dozen rows and is read on every page load, so one round trip that returns all
/// of it beats a recursive walk issuing a query per level - and the handler needs the
/// full set anyway to decide which headings survive their children being filtered.
/// <para>
/// Entries an administrator has switched off are excluded here rather than in the
/// handler. A disabled entry is not a permission decision and never becomes visible to
/// anybody, so there is no reason to carry it across the layer boundary.
/// </para>
/// </remarks>
public sealed class MenuReader : IMenuReader
{
    private readonly ErpDbContext _context;
    private readonly ConfigurationDbContext _configuration;

    /// <summary>Initialises a new instance of the <see cref="MenuReader"/> class.</summary>
    /// <param name="context">The firm's books, where its menu is.</param>
    /// <param name="configuration">The configuration database, where its roles are.</param>
    public MenuReader(ErpDbContext context, ConfigurationDbContext configuration)
    {
        _context = context;
        _configuration = configuration;
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<MenuItemRow>> ReadAsync(
        FirmId firmId,
        CancellationToken cancellationToken = default) =>
        await _context.MenuItems
            .Where(item => item.FirmId == firmId && item.IsEnabled)
            .Select(item => new MenuItemRow(
                item.Id.Value,
                item.ParentId == null ? null : item.ParentId.Value.Value,
                item.Code,
                item.Label,
                item.LabelArabic,
                item.Icon,
                item.Route,
                item.Module,
                item.SortOrder,
                item.RequiredPermission))
            .ToListAsync(cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlySet<string>?> ReadChosenMenusAsync(
        UserId userId,
        CancellationToken cancellationToken = default)
    {
        List<Role> roles = await _configuration.Roles
            .AsNoTracking()
            .Include(role => role.Menus)
            .Where(role => _configuration.Set<UserRole>()
                .Any(link => link.UserId == userId && link.RoleId == role.Id))
            .ToListAsync(cancellationToken);

        if (roles.Count == 0 || roles.Exists(role => role.GrantsAllPermissions || !role.RestrictsMenu))
        {
            return null;
        }

        return roles
            .SelectMany(role => role.Menus.Select(menu => menu.MenuCode))
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
    }
}

/// <summary>Reads every menu row of a firm, hidden entries included.</summary>
/// <remarks>
/// Separate from <see cref="MenuReader"/> because it answers a different question.
/// That one returns what a user may navigate to and leaves out anything switched off;
/// this returns what exists, because an administrator cannot switch something back on
/// that the screen never showed them.
/// </remarks>
public sealed class MenuAdministrationReader : IMenuAdministrationReader
{
    private readonly ErpDbContext _context;

    /// <summary>Initialises a new instance of the <see cref="MenuAdministrationReader"/> class.</summary>
    /// <param name="context">The database context.</param>
    public MenuAdministrationReader(ErpDbContext context) => _context = context;

    /// <inheritdoc />
    public async Task<IReadOnlyList<MenuAdministrationRow>> ReadAsync(
        FirmId firmId,
        CancellationToken cancellationToken = default) =>
        await _context.MenuItems
            .Where(item => item.FirmId == firmId)
            .Select(item => new MenuAdministrationRow(
                item.Id.Value,
                item.ParentId == null ? null : item.ParentId.Value.Value,
                item.Code,
                item.Label,
                item.LabelArabic,
                item.Icon,
                item.Route,
                item.Module,
                item.RequiredPermission,
                item.SortOrder,
                item.IsEnabled,
                item.IsSystem))
            .ToListAsync(cancellationToken);
}
