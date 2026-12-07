using ERP.SharedKernel.Results;

namespace ERP.Application.Platform.Firms;

/// <summary>Where a new firm keeps its books, chosen when it is added.</summary>
public enum FirmStorage
{
    /// <summary>In the configuration database, with every other firm's - as before.</summary>
    Shared = 0,

    /// <summary>In a schema of its own, in the customer's database shared by the customer's firms.</summary>
    Schema = 1,

    /// <summary>In a database of its own.</summary>
    Database = 2,
}

/// <summary>Where a firm's books are to be kept.</summary>
/// <param name="Host">The PostgreSQL server.</param>
/// <param name="Port">Its port; 5432 where not given.</param>
/// <param name="Database">The database.</param>
/// <param name="Username">The login Inspire uses for it.</param>
/// <param name="Password">The login's password. Stored encrypted, and never returned.</param>
public sealed record SaveFirmDatabaseRequest(
    string Host,
    int? Port,
    string Database,
    string Username,
    string Password);

/// <summary>Where a firm's books are kept.</summary>
/// <param name="FirmId">The firm.</param>
/// <param name="HasOwnDatabase">Whether it has a database of its own; otherwise its books are in the configuration database.</param>
/// <param name="Host">The server, where it has its own.</param>
/// <param name="Port">The port, where it has its own.</param>
/// <param name="Database">The database, where it has its own.</param>
/// <param name="Username">The login, where it has its own.</param>
public sealed record FirmDatabaseView(
    Guid FirmId,
    bool HasOwnDatabase,
    string? Host,
    int? Port,
    string? Database,
    string? Username);

/// <summary>The register of which database each firm keeps its books in.</summary>
/// <remarks>
/// Kept in the configuration database with users and firms. A firm with no entry keeps its
/// books in the configuration database; one with an entry has every request for it
/// connected to its own.
/// </remarks>
public interface IFirmDatabaseAdministration
{
    /// <summary>Says where a firm's books are kept.</summary>
    /// <param name="firmId">The firm.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>Where, or a not-found failure for a firm the tenant does not have.</returns>
    Task<Result<FirmDatabaseView>> GetAsync(Guid firmId, CancellationToken cancellationToken = default);

    /// <summary>Gives a firm a database of its own, once it is reachable and holds that firm.</summary>
    /// <param name="firmId">The firm.</param>
    /// <param name="request">Where the database is.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>Where its books now are, or why not.</returns>
    Task<Result<FirmDatabaseView>> SaveAsync(
        Guid firmId,
        SaveFirmDatabaseRequest request,
        CancellationToken cancellationToken = default);

    /// <summary>Takes a firm's own database out of use, so its books are read from the configuration database again.</summary>
    /// <param name="firmId">The firm.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>Where its books now are.</returns>
    Task<Result<FirmDatabaseView>> RemoveAsync(Guid firmId, CancellationToken cancellationToken = default);
}
