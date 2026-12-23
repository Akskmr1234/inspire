using ERP.Application.Platform.Branches;
using ERP.Domain.Taxation;
using ERP.SharedKernel.Results;

namespace ERP.Application.Platform.Firms;

/// <summary>A firm, with its branches, as the settings screen and the firm switcher list it.</summary>
/// <param name="FirmId">The firm.</param>
/// <param name="Code">Its code, fixed once made.</param>
/// <param name="Name">Its name.</param>
/// <param name="NameArabic">Its name in Arabic, if it has one.</param>
/// <param name="BaseCurrency">The currency its books are kept in, fixed once made.</param>
/// <param name="TaxRegistrationNumber">Its tax registration number.</param>
/// <param name="IsActive">Whether it is in use.</param>
/// <param name="UserCount">How many users may work in it.</param>
/// <param name="Branches">Its branches, head office first.</param>
public sealed record FirmSummary(
    Guid FirmId,
    string Code,
    string Name,
    string? NameArabic,
    string BaseCurrency,
    string? TaxRegistrationNumber,
    bool IsActive,
    int UserCount,
    IReadOnlyList<BranchSummary> Branches);

/// <summary>A firm as somebody enters or corrects it.</summary>
/// <param name="Code">Its code. Read when it is made; a firm keeps its code.</param>
/// <param name="Name">Its name.</param>
/// <param name="NameArabic">Its name in Arabic.</param>
/// <param name="BaseCurrency">
/// The currency its books are kept in, as an ISO code. Read when it is made; a firm keeps
/// its currency, since every figure in its books is in it.
/// </param>
/// <param name="TaxRegistrationNumber">Its tax registration number.</param>
/// <param name="IsActive">Whether it is in use.</param>
/// <param name="Storage">
/// Where a new firm keeps its books. Read when it is made. Not given, it gets a schema of its
/// own in the customer's database where the server allows, and otherwise shares the
/// configuration database as before; given, it is that or the firm is not added.
/// </param>
public sealed record SaveFirmRequest(
    string Code,
    string Name,
    string? NameArabic,
    string BaseCurrency,
    string? TaxRegistrationNumber,
    bool IsActive = true,
    FirmStorage? Storage = null);

/// <summary>The tax a firm's documents are charged under.</summary>
/// <param name="Regime">The tax system, or none where the firm charges no tax.</param>
/// <param name="StateCode">
/// The state it trades from. Under Indian GST a customer in another state is charged IGST,
/// and one in the same state CGST with SGST.
/// </param>
public sealed record FirmTax(TaxRegime Regime, string? StateCode);

/// <summary>The tenant's firms: listing, adding and correcting them.</summary>
public interface IFirmAdministration
{
    /// <summary>Reads the tax the firm in session charges under.</summary>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Its tax system and state, or why they could not be read.</returns>
    Task<Result<FirmTax>> ReadTaxAsync(CancellationToken cancellationToken = default);

    /// <summary>
    /// Changes the tax the firm in session charges under, and gives it the accounts the new
    /// tax posts to. Documents already saved keep the tax they were saved with.
    /// </summary>
    /// <param name="request">The tax system and the firm's state.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The tax as it now stands, or why it could not be changed.</returns>
    Task<Result<FirmTax>> SaveTaxAsync(FirmTax request, CancellationToken cancellationToken = default);

    /// <summary>Lists every firm with every branch, the inactive ones too.</summary>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The firms, by code.</returns>
    Task<IReadOnlyList<FirmSummary>> ListAsync(CancellationToken cancellationToken = default);

    /// <summary>
    /// Lists the active firms the signed-in user may work in, each with only the active
    /// branches they may work in.
    /// </summary>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The firms, by code.</returns>
    Task<IReadOnlyList<FirmSummary>> ListMineAsync(CancellationToken cancellationToken = default);

    /// <summary>
    /// Adds a firm, with a head office, set up as the first firm was - its financial
    /// year, chart of accounts, menu, dashboards and tax slabs - and lets its maker work in it.
    /// </summary>
    /// <param name="request">The firm.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The firm, or why it could not be added.</returns>
    Task<Result<FirmSummary>> CreateAsync(
        SaveFirmRequest request,
        CancellationToken cancellationToken = default);

    /// <summary>Corrects a firm: its name, Arabic name, tax number and whether it is in use.</summary>
    /// <param name="firmId">The firm.</param>
    /// <param name="request">The firm as it should be. The code and currency are ignored.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The firm as it now stands.</returns>
    Task<Result<FirmSummary>> UpdateAsync(
        Guid firmId,
        SaveFirmRequest request,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Copies masters into a firm from another firm of the company - those chosen, with
    /// what they need. What the firm already has is kept as it is, and nothing changes in
    /// the firm copied from. For the administrators of the whole company, as adding a firm is.
    /// </summary>
    /// <param name="firmId">The firm to copy into.</param>
    /// <param name="request">The firm to copy from, and which masters.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>What was copied, or why nothing could be.</returns>
    Task<Result<CopyMastersResult>> CopyMastersAsync(
        Guid firmId,
        CopyMastersRequest request,
        CancellationToken cancellationToken = default);
}
