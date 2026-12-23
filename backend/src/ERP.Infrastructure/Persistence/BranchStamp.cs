using ERP.SharedKernel.Tenancy;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace ERP.Infrastructure.Persistence;

/// <summary>The branch kept on records that do not say it themselves.</summary>
/// <remarks>
/// A stock document, a job card, a return and a cashier's shift are made in a branch as a
/// bill is, but nothing they do depends on which: it decides only who may see them. So it is
/// kept beside them rather than in them, and stamped as they are saved - see
/// <see cref="Interceptors.BranchStampInterceptor"/>. Records from before it was kept, where
/// it could not be told, have none and are seen by every branch.
/// </remarks>
public static class BranchStamp
{
    /// <summary>The property's name.</summary>
    public const string Property = "BranchId";

    /// <summary>Keeps the branch a record was made in beside it.</summary>
    /// <typeparam name="TRecord">The record.</typeparam>
    /// <param name="builder">Its mapping.</param>
    public static void Keep<TRecord>(EntityTypeBuilder<TRecord> builder)
        where TRecord : class
    {
        ArgumentNullException.ThrowIfNull(builder);

        builder.Property<BranchId?>(Property);
    }
}
