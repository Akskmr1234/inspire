using Microsoft.EntityFrameworkCore;

namespace ERP.Infrastructure.Persistence;

/// <summary>Reads past the branches somebody is held to, where that is the point.</summary>
internal static class BranchQueries
{
    /// <summary>
    /// Reads rows of every branch, whatever the person is held to: the number of a document
    /// that one of theirs already names, or what the goods on it cost.
    /// </summary>
    /// <typeparam name="TRow">What is read.</typeparam>
    /// <param name="rows">The query, which must stand by itself: the whole of it is opened up.</param>
    /// <returns>The same query without the branch filter. The tenant's stays on.</returns>
    internal static IQueryable<TRow> AcrossBranches<TRow>(this IQueryable<TRow> rows)
        where TRow : class =>
        rows.IgnoreQueryFilters([ErpDbContext.BranchFilter]);
}
