using System.Text.Json.Serialization;
using Asp.Versioning;
using ERP.Api.Authorization;
using ERP.Application.Abstractions.Security;
using ERP.Application.Inventory.Stock;
using ERP.Application.Purchase;
using ERP.Application.Sales;
using ERP.Domain.Inventory;
using ERP.Identity.Authorization;
using ERP.SharedKernel.Results;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ERP.Api.Controllers;

/// <summary>The stock operations of section 8.3.</summary>
/// <remarks>
/// One endpoint for every kind of document rather than one each. A receipt, an issue,
/// a transfer and an adjustment differ in what they mean and in which fields they
/// accept - which the type decides - and not at all in the shape of the request. Four
/// endpoints would be four copies of the same validation, and the fourth would drift.
/// <para>
/// Nothing here deletes. A posted document is cancelled, which reverses its movements
/// and leaves both the original and the reversal in the stock ledger, because a stock
/// ledger that can lose a movement is one nobody can reconcile against a count.
/// </para>
/// </remarks>
[ApiController]
[ApiVersion("1.0")]
[Route("api/v{version:apiVersion}/inventory/stock")]
[Authorize]
[Produces("application/json")]
public sealed class StockController : ApiControllerBase
{
    private readonly ISender _sender;
    private readonly IDocumentAccess _access;

    /// <summary>Initialises a new instance of the <see cref="StockController"/> class.</summary>
    /// <param name="sender">The request dispatcher.</param>
    /// <param name="access">What the caller may do with each kind of document.</param>
    public StockController(ISender sender, IDocumentAccess access)
    {
        _sender = sender;
        _access = access;
    }

    /// <summary>Lists stock documents over a date range.</summary>
    /// <param name="from">The earliest document date.</param>
    /// <param name="to">The latest document date.</param>
    /// <param name="type">One kind of operation. Omit for all.</param>
    /// <param name="warehouseId">One warehouse. Matches either end of a transfer.</param>
    /// <param name="status">One lifecycle state. Omit for all.</param>
    /// <param name="awaitingBill">Whether to list only posted delivery and receipt notes still to be billed.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The documents, newest first.</returns>
    /// <response code="200">The documents.</response>
    [HttpGet("documents")]
    [RequiresAnyPermission(Readers.StockDocuments)]
    [ProducesResponseType(typeof(IReadOnlyList<StockDocumentSummary>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetDocumentsAsync(
        [FromQuery] DateOnly from,
        [FromQuery] DateOnly to,
        [FromQuery] StockDocumentType? type,
        [FromQuery] Guid? warehouseId,
        [FromQuery] StockDocumentStatus? status,
        [FromQuery] bool awaitingBill,
        CancellationToken cancellationToken)
    {
        if (type is { } asked
            && await RefusalAsync(_access, DocumentRights.Of(asked), "view", cancellationToken) is { } refusal)
        {
            return refusal;
        }

        Result<IReadOnlyList<StockDocumentSummary>> result = await _sender.Send(
            new ListStockDocumentsQuery(from, to, type, warehouseId, status, awaitingBill),
            cancellationToken);

        if (result.IsFailure)
        {
            return Problem(result.Error);
        }

        if (type is not null)
        {
            return Ok(result.Value);
        }

        // Asked for every kind: the kinds the caller may see, in the order they were read.
        HashSet<string> seen = new(StringComparer.Ordinal);

        foreach (string kind in result.Value.Select(document => DocumentRights.Of(document.Type)).Distinct())
        {
            if (await _access.MayAsync(kind, "view", cancellationToken))
            {
                seen.Add(kind);
            }
        }

        return Ok(result.Value.Where(document => seen.Contains(DocumentRights.Of(document.Type))).ToList());
    }

    /// <summary>Reads one stock document, with what it said and what it did.</summary>
    /// <param name="id">The document.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The document, its lines, and the movements it produced.</returns>
    /// <response code="200">The document, its lines, and its movements.</response>
    /// <response code="404">No such document in the selected firm.</response>
    [HttpGet("documents/{id:guid}")]
    [RequiresAnyPermission(Readers.StockDocuments)]
    [ProducesResponseType(typeof(StockDocumentDetail), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetDocumentAsync(
        Guid id,
        CancellationToken cancellationToken)
    {
        if (await RefusalAsync(_access, DocumentFamily.Stock, id, "view", cancellationToken) is { } refusal)
        {
            return refusal;
        }

        Result<StockDocumentDetail> result = await _sender.Send(
            new GetStockDocumentQuery(id), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Enters a stock document and, by default, posts it.</summary>
    /// <param name="request">The document.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The document, its number, and what it moved.</returns>
    /// <remarks>
    /// The rate is only accepted on the documents that bring goods in from outside the
    /// firm's existing stock: an opening balance, a material receipt, and an adjustment
    /// upwards. Everything else is valued at what the position it leaves already says
    /// the goods cost, which is what average costing means.
    /// <para>
    /// A physical verification is entered as what was counted, not as what moved. The
    /// difference against the system's figure is what posts.
    /// </para>
    /// </remarks>
    /// <response code="201">Entered.</response>
    /// <response code="400">A unit does not convert, or a rate was given where none applies.</response>
    /// <response code="404">A product, unit, or warehouse is not in this firm.</response>
    /// <response code="422">There is not enough stock, or the year is closed.</response>
    [HttpPost("documents")]
    [RequiresAnyPermission(
        "inventory:stock-adjustment:create",
        "sales:delivery-note:create",
        "purchase:goods-receipt:create",
        "manufacturing:production:create")]
    [ProducesResponseType(typeof(CreateStockDocumentResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> CreateDocumentAsync(
        [FromBody] CreateStockDocumentRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (await RefusalAsync(_access, DocumentRights.Of(request.Type), "create", cancellationToken) is { } refusal)
        {
            return refusal;
        }

        Result<CreateStockDocumentResponse> result = await _sender.Send(
            new CreateStockDocumentCommand(
                request.Type,
                request.Date,
                request.WarehouseId,
                [.. request.Lines.Select(ToInput)],
                request.DestinationWarehouseId,
                request.ReferenceNumber,
                request.Narration,
                request.PostImmediately,
                request.PartyLedgerId),
            cancellationToken);

        return result.IsSuccess
            ? Created(
                Url.Action(nameof(GetDocumentAsync), new { id = result.Value.StockDocumentId })
                    ?? string.Empty,
                result.Value)
            : Problem(result.Error);
    }

    /// <summary>Posts a draft, moving the stock it names.</summary>
    /// <param name="id">The document.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>What it moved.</returns>
    /// <response code="200">Posted.</response>
    /// <response code="404">No such document in the selected firm.</response>
    /// <response code="422">Already posted, or there is not enough stock.</response>
    [HttpPost("documents/{id:guid}/post")]
    [RequiresAnyPermission(
        "inventory:stock-adjustment:create",
        "inventory:stock-adjustment:approve",
        "sales:delivery-note:create",
        "sales:delivery-note:approve",
        "purchase:goods-receipt:create",
        "purchase:goods-receipt:approve",
        "manufacturing:production:create",
        "manufacturing:production:approve")]
    [ProducesResponseType(typeof(CreateStockDocumentResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> PostDocumentAsync(
        Guid id,
        CancellationToken cancellationToken)
    {
        // Whoever may enter one may enter it posted, so may post it later; and somebody given
        // only that may post what others entered.
        if (await RefusalAsync(_access, DocumentFamily.Stock, id, "create", cancellationToken) is not null
            && await RefusalAsync(_access, DocumentFamily.Stock, id, "approve", cancellationToken) is { } refusal)
        {
            return refusal;
        }

        Result<CreateStockDocumentResponse> result = await _sender.Send(
            new PostStockDocumentCommand(id), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Cancels a posted document, reversing what it moved.</summary>
    /// <param name="id">The document.</param>
    /// <param name="request">Why.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>No content.</returns>
    /// <remarks>
    /// Reversed at the cost each movement was valued at rather than at today's
    /// average, so cancelling a receipt removes exactly the value it added. A receipt
    /// whose goods have since been sold cannot be reversed at all: un-receiving goods
    /// that have left is not something the books can express, and the refusal says so.
    /// </remarks>
    /// <response code="204">Cancelled and reversed.</response>
    /// <response code="404">No such document in the selected firm.</response>
    /// <response code="422">Not posted, or the goods it brought in have gone.</response>
    [HttpPost("documents/{id:guid}/cancel")]
    [RequiresAnyPermission(
        "inventory:stock-adjustment:delete",
        "sales:delivery-note:delete",
        "purchase:goods-receipt:delete",
        "manufacturing:production:delete")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> CancelDocumentAsync(
        Guid id,
        [FromBody] CancelStockDocumentRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (await RefusalAsync(_access, DocumentFamily.Stock, id, "delete", cancellationToken) is { } refusal)
        {
            return refusal;
        }

        Result result = await _sender.Send(
            new CancelStockDocumentCommand(id, request.Reason), cancellationToken);

        return result.IsSuccess ? NoContent() : Problem(result.Error);
    }

    /// <summary>Puts one line of a posted opening stock entry right, or takes it out.</summary>
    /// <param name="id">The opening stock entry.</param>
    /// <param name="lineId">The line on it.</param>
    /// <param name="request">Why, and the line as it should be; no line takes it out.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>No content.</returns>
    /// <remarks>
    /// The entry is cancelled and entered again with the line corrected and everything else
    /// on it as it was - all of it or none, so a correction that is refused leaves the entry
    /// standing.
    /// </remarks>
    /// <response code="204">Corrected.</response>
    /// <response code="404">No such entry, or no such line on it.</response>
    /// <response code="422">The stock has been used since, or the line as it should be is refused.</response>
    [HttpPost("documents/{id:guid}/lines/{lineId:guid}/correct")]
    [RequiresPermission("inventory", "stock-adjustment", "create")]
    [RequiresPermission("inventory", "stock-adjustment", "delete")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> CorrectOpeningStockAsync(
        Guid id,
        Guid lineId,
        [FromBody] CorrectOpeningStockRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        Result result = await _sender.Send(
            new CorrectOpeningStockCommand(
                id,
                lineId,
                request.Reason,
                request.Date,
                request.WarehouseId,
                request.Line is { } line ? ToInput(line) : null),
            cancellationToken);

        return result.IsSuccess ? NoContent() : Problem(result.Error);
    }

    /// <summary>Raises a draft sales invoice billing the goods of a delivery note.</summary>
    /// <param name="id">The delivery note.</param>
    /// <param name="request">The invoice date, if not today.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The draft invoice.</returns>
    [HttpPost("documents/{id:guid}/sales-invoice")]
    [RequiresPermission("sales", "invoice", "create")]
    [ProducesResponseType(typeof(SalesInvoiceResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> InvoiceDeliveryNoteAsync(
        Guid id,
        [FromBody] InvoiceNoteRequest? request,
        CancellationToken cancellationToken)
    {
        Result<SalesInvoiceResponse> result = await _sender.Send(
            new InvoiceDeliveryNoteCommand(id, request?.Date), cancellationToken);

        return result.IsSuccess
            ? Created($"/api/v1/sales/invoices/{result.Value.SalesInvoiceId}", result.Value)
            : Problem(result.Error);
    }

    /// <summary>Raises a draft purchase paying for the goods of a receipt note.</summary>
    /// <param name="id">The receipt note.</param>
    /// <param name="request">The purchase date, if not today, and the supplier's invoice number.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The draft purchase.</returns>
    [HttpPost("documents/{id:guid}/purchase-invoice")]
    [RequiresPermission("purchase", "invoice", "create")]
    [ProducesResponseType(typeof(PurchaseInvoiceResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> InvoiceReceiptNoteAsync(
        Guid id,
        [FromBody] InvoiceNoteRequest? request,
        CancellationToken cancellationToken)
    {
        Result<PurchaseInvoiceResponse> result = await _sender.Send(
            new InvoiceReceiptNoteCommand(id, request?.Date, request?.SupplierInvoiceNumber),
            cancellationToken);

        return result.IsSuccess
            ? Created($"/api/v1/purchase/invoices/{result.Value.PurchaseInvoiceId}", result.Value)
            : Problem(result.Error);
    }

    /// <summary>Lists the corrections made to stock, line by line, with the stock either side.</summary>
    /// <param name="kind">Counts and adjustments, or damaged stock.</param>
    /// <param name="from">The earliest document date.</param>
    /// <param name="to">The latest document date.</param>
    /// <param name="warehouseId">One warehouse. Omit for every one.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The lines, newest document first.</returns>
    [HttpGet("history")]
    [RequiresPermission("inventory", "stock-adjustment", "view")]
    [ProducesResponseType(typeof(IReadOnlyList<StockHistoryRow>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetHistoryAsync(
        [FromQuery] StockHistoryKind kind,
        [FromQuery] DateOnly from,
        [FromQuery] DateOnly to,
        [FromQuery] Guid? warehouseId,
        CancellationToken cancellationToken)
    {
        Result<IReadOnlyList<StockHistoryRow>> result = await _sender.Send(
            new ListStockHistoryQuery(kind, from, to, warehouseId), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Reads what is on hand and what it is worth.</summary>
    /// <param name="warehouseId">One warehouse. Omit for every one.</param>
    /// <param name="categoryId">One category. Omit for every one.</param>
    /// <param name="includeZero">Whether to include emptied positions.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The valuation, at weighted average cost.</returns>
    /// <response code="200">The valuation.</response>
    [HttpGet("valuation")]
    [RequiresAnyPermission("inventory:report:view", "inventory:stock-adjustment:view")]
    [ProducesResponseType(typeof(StockValuationReport), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetValuationAsync(
        [FromQuery] Guid? warehouseId,
        [FromQuery] Guid? categoryId,
        [FromQuery] bool includeZero,
        CancellationToken cancellationToken)
    {
        Result<StockValuationReport> result = await _sender.Send(
            new StockValuationQuery(warehouseId, categoryId, includeZero), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>How many of each product are on hand: the quantities alone, without their cost.</summary>
    /// <param name="warehouseId">One warehouse. Omit for every one.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Each product's quantity, warehouse by warehouse.</returns>
    /// <remarks>
    /// For the windows a bill or an order is entered in, which show what is in stock
    /// beside each product. Whoever may see the products may see how many there are;
    /// the valuation, which carries what they cost, stays with the inventory reports.
    /// </remarks>
    /// <response code="200">The quantities on hand.</response>
    [HttpGet("on-hand")]
    [RequiresAnyPermission(Readers.Products)]
    [ProducesResponseType(typeof(StockOnHand), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetOnHandAsync(
        [FromQuery] Guid? warehouseId,
        CancellationToken cancellationToken)
    {
        Result<StockValuationReport> result = await _sender.Send(
            new StockValuationQuery(warehouseId, null, IncludeZero: false), cancellationToken);

        return result.IsSuccess
            ? Ok(new StockOnHand([
                .. result.Value.Rows.Select(row =>
                    new StockOnHandRow(row.ProductId, row.WarehouseId, row.Quantity)),
            ]))
            : Problem(result.Error);
    }

    /// <summary>Reads one product's movements, with the position each left behind.</summary>
    /// <param name="productId">The product.</param>
    /// <param name="from">The earliest date.</param>
    /// <param name="to">The latest date.</param>
    /// <param name="warehouseId">One warehouse. Omit for every one.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The stock ledger.</returns>
    /// <remarks>
    /// One product at a time. The running balance column only means anything within
    /// one product, and a ledger that mixed several would show a column of figures
    /// that appear to jump about.
    /// </remarks>
    /// <response code="200">The ledger.</response>
    /// <response code="404">No such product in the selected firm.</response>
    [HttpGet("ledger")]
    [RequiresAnyPermission("inventory:report:view", "inventory:stock-adjustment:view")]
    [ProducesResponseType(typeof(StockLedgerReport), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetLedgerAsync(
        [FromQuery] Guid productId,
        [FromQuery] DateOnly from,
        [FromQuery] DateOnly to,
        [FromQuery] Guid? warehouseId,
        CancellationToken cancellationToken)
    {
        Result<StockLedgerReport> result = await _sender.Send(
            new StockLedgerQuery(productId, from, to, warehouseId), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Reads what moved over a period, and how much of it.</summary>
    /// <param name="from">The earliest date.</param>
    /// <param name="to">The latest date.</param>
    /// <param name="warehouseId">One warehouse. Omit for every one.</param>
    /// <param name="categoryId">One category. Omit for every one.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The movement of each product that moved.</returns>
    /// <response code="200">The movement.</response>
    [HttpGet("movement")]
    [RequiresPermission("inventory", "report", "view")]
    [ProducesResponseType(typeof(IReadOnlyList<ItemMovementRow>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetMovementAsync(
        [FromQuery] DateOnly from,
        [FromQuery] DateOnly to,
        [FromQuery] Guid? warehouseId,
        [FromQuery] Guid? categoryId,
        CancellationToken cancellationToken)
    {
        Result<IReadOnlyList<ItemMovementRow>> result = await _sender.Send(
            new ItemMovementQuery(from, to, warehouseId, categoryId), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Reads the stock summary: opening, purchases, sales, other movements and closing.</summary>
    /// <param name="from">The first date.</param>
    /// <param name="to">The last date.</param>
    /// <param name="warehouseId">One godown. Omit for every one.</param>
    /// <param name="categoryId">One category. Omit for every one.</param>
    /// <param name="brandId">One brand. Omit for every one.</param>
    /// <param name="productId">One product. Omit for every one.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>One row per product that held or moved stock.</returns>
    /// <response code="200">The summary.</response>
    [HttpGet("summary")]
    [RequiresPermission("inventory", "report", "view")]
    [ProducesResponseType(typeof(StockSummaryReport), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetSummaryAsync(
        [FromQuery] DateOnly from,
        [FromQuery] DateOnly to,
        [FromQuery] Guid? warehouseId,
        [FromQuery] Guid? categoryId,
        [FromQuery] Guid? brandId,
        [FromQuery] Guid? productId,
        CancellationToken cancellationToken)
    {
        Result<StockSummaryReport> result = await _sender.Send(
            new StockSummaryQuery(from, to, warehouseId, categoryId, brandId, productId), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Reads the stock register: what is on hand by product, godown and batch, valued.</summary>
    /// <param name="asOn">The date it is as at. Omit for today.</param>
    /// <param name="branchId">One branch. Omit for every one.</param>
    /// <param name="warehouseId">One godown. Omit for every one.</param>
    /// <param name="categoryId">One category. Omit for every one.</param>
    /// <param name="brandId">One brand. Omit for every one.</param>
    /// <param name="productId">One product. Omit for every one.</param>
    /// <param name="expiresFrom">Batches expiring on or after this date.</param>
    /// <param name="expiresTo">Batches expiring on or before this date.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>One row per product, godown and batch with stock; the screen adds them up to its columns.</returns>
    /// <response code="200">The register.</response>
    [HttpGet("register")]
    [RequiresPermission("inventory", "report", "view")]
    [ProducesResponseType(typeof(StockPositionReport), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetRegisterAsync(
        [FromQuery] DateOnly? asOn,
        [FromQuery] Guid? branchId,
        [FromQuery] Guid? warehouseId,
        [FromQuery] Guid? categoryId,
        [FromQuery] Guid? brandId,
        [FromQuery] Guid? productId,
        [FromQuery] DateOnly? expiresFrom,
        [FromQuery] DateOnly? expiresTo,
        CancellationToken cancellationToken)
    {
        Result<StockPositionReport> result = await _sender.Send(
            new StockPositionQuery(
                asOn, branchId, warehouseId, categoryId, brandId, productId, expiresFrom, expiresTo),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Reads the stock aging report: what is on hand split by the receipt it came in on, with its age.</summary>
    /// <param name="asOn">The date ages are counted to. Omit for today.</param>
    /// <param name="branchId">One branch. Omit for every one.</param>
    /// <param name="warehouseId">One godown. Omit for every one.</param>
    /// <param name="categoryId">One category. Omit for every one.</param>
    /// <param name="brandId">One brand. Omit for every one.</param>
    /// <param name="productId">One product. Omit for every one.</param>
    /// <param name="expiresFrom">Batches expiring on or after this date.</param>
    /// <param name="expiresTo">Batches expiring on or before this date.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>One row per product, godown, batch and receipt date.</returns>
    /// <response code="200">The aging.</response>
    [HttpGet("aging")]
    [RequiresPermission("inventory", "report", "view")]
    [ProducesResponseType(typeof(StockPositionReport), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetAgingAsync(
        [FromQuery] DateOnly? asOn,
        [FromQuery] Guid? branchId,
        [FromQuery] Guid? warehouseId,
        [FromQuery] Guid? categoryId,
        [FromQuery] Guid? brandId,
        [FromQuery] Guid? productId,
        [FromQuery] DateOnly? expiresFrom,
        [FromQuery] DateOnly? expiresTo,
        CancellationToken cancellationToken)
    {
        Result<StockPositionReport> result = await _sender.Send(
            new StockPositionQuery(
                asOn, branchId, warehouseId, categoryId, brandId, productId, expiresFrom, expiresTo, ByReceipt: true),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Lists the batches of one product that can be picked from.</summary>
    /// <param name="productId">The product.</param>
    /// <param name="warehouseId">One warehouse. Omit for every one.</param>
    /// <param name="includeEmpty">Whether to include batches nothing is left of.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The batches in stock, soonest to expire first.</returns>
    /// <remarks>
    /// What section 10 means by selection on sale. Each row carries the quantity
    /// available, the rate the batch was bought at and its expiry date, so an entry
    /// screen can offer a choice - or make it, when only one batch comes back.
    /// </remarks>
    /// <response code="200">The batches.</response>
    [HttpGet("batches")]
    [RequiresAnyPermission(Readers.Products)]
    [ProducesResponseType(typeof(IReadOnlyList<BatchStockRow>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetProductBatchesAsync(
        [FromQuery] Guid productId,
        [FromQuery] Guid? warehouseId,
        [FromQuery] bool includeEmpty,
        CancellationToken cancellationToken)
    {
        Result<IReadOnlyList<BatchStockRow>> result = await _sender.Send(
            new ListProductBatchesQuery(productId, warehouseId, includeEmpty),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Reads the batch-wise stock.</summary>
    /// <param name="warehouseId">One warehouse. Omit for every one.</param>
    /// <param name="productId">One product. Omit for every one.</param>
    /// <param name="categoryId">One category. Omit for every one.</param>
    /// <param name="includeZero">Whether to include emptied batches.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The batch-wise stock, valued at what each batch cost.</returns>
    /// <response code="200">The batch-wise stock.</response>
    [HttpGet("batch-stock")]
    [RequiresAnyPermission("inventory:report:view", "inventory:stock-adjustment:view")]
    [ProducesResponseType(typeof(BatchStockReport), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetBatchStockAsync(
        [FromQuery] Guid? warehouseId,
        [FromQuery] Guid? productId,
        [FromQuery] Guid? categoryId,
        [FromQuery] bool includeZero,
        CancellationToken cancellationToken)
    {
        Result<BatchStockReport> result = await _sender.Send(
            new BatchStockQuery(warehouseId, productId, categoryId, includeZero),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Reads what has expired, and what is about to.</summary>
    /// <param name="asOn">The date to judge expiry against. Defaults to today.</param>
    /// <param name="withinDays">
    /// How far ahead to look. Omit to report only what has already expired.
    /// </param>
    /// <param name="warehouseId">One warehouse. Omit for every one.</param>
    /// <param name="categoryId">One category. Omit for every one.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The batches still on a shelf, soonest to expire first.</returns>
    /// <response code="200">The expiring stock.</response>
    /// <response code="400">The horizon is negative.</response>
    [HttpGet("expiry")]
    [RequiresPermission("inventory", "report", "view")]
    [ProducesResponseType(typeof(IReadOnlyList<BatchStockRow>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> GetExpiryAsync(
        [FromQuery] DateOnly asOn,
        [FromQuery] int? withinDays,
        [FromQuery] Guid? warehouseId,
        [FromQuery] Guid? categoryId,
        CancellationToken cancellationToken)
    {
        Result<IReadOnlyList<BatchStockRow>> result = await _sender.Send(
            new ExpiryReportQuery(asOn, withinDays, warehouseId, categoryId),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Lists the serialised units of one product.</summary>
    /// <param name="productId">The product.</param>
    /// <param name="warehouseId">One warehouse. Omit for every one.</param>
    /// <param name="includeGone">Whether to include units that have left.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>The units, by number.</returns>
    /// <remarks>
    /// Section 12.7's selection on sale: the units on the shelf, each with what it cost
    /// and how long it is covered for. A unit that has gone out is not offered again,
    /// which is the promise that section makes about sold serials.
    /// </remarks>
    /// <response code="200">The units.</response>
    [HttpGet("serials")]
    [RequiresAnyPermission(Readers.Products, "inventory:serial-number:view")]
    [ProducesResponseType(typeof(IReadOnlyList<SerialNumberView>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetProductSerialsAsync(
        [FromQuery] Guid? productId = null,
        [FromQuery] Guid? warehouseId = null,
        [FromQuery] bool includeGone = false,
        CancellationToken cancellationToken = default)
    {
        // One product's units are picked from as it is sold or received; every unit there is,
        // is the register, which is under its own right.
        if (productId is null
            && await RefusalAsync(_access, "inventory:serial-number", "view", cancellationToken) is { } refusal)
        {
            return refusal;
        }

        Result<IReadOnlyList<SerialNumberView>> result = await _sender.Send(
            new ListProductSerialsQuery(productId, warehouseId, includeGone),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Finds a unit by the number on its case.</summary>
    /// <param name="number">The serial number, as read off the machine.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Every unit of any product carrying that number.</returns>
    /// <remarks>
    /// What a service desk asks with the machine in front of it and no idea which
    /// product record it belongs to. A number is unique within a product rather than
    /// within the firm, so two products may share one and both come back - telling
    /// somebody there are two is more use than picking one for them.
    /// </remarks>
    /// <response code="200">The units carrying that number, which may be none.</response>
    /// <response code="400">No number was given.</response>
    [HttpGet("serials/find")]
    [RequiresAnyPermission(Readers.Products, "inventory:serial-number:view")]
    [ProducesResponseType(typeof(IReadOnlyList<SerialNumberView>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> FindSerialAsync(
        [FromQuery] string number,
        CancellationToken cancellationToken)
    {
        Result<IReadOnlyList<SerialNumberView>> result = await _sender.Send(
            new FindSerialQuery(number), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : Problem(result.Error);
    }

    /// <summary>Corrects the dates recorded against a batch.</summary>
    /// <param name="id">The batch.</param>
    /// <param name="request">The dates as they should read.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Nothing.</returns>
    /// <remarks>
    /// The one thing about a batch that can be changed after goods have moved, and it
    /// earns the exception: an expiry date is transcribed off a carton by somebody in
    /// a hurry, and the alternative to correcting it is writing the batch off and
    /// receiving it again - stock movements invented to fix a typing mistake.
    /// </remarks>
    /// <response code="204">Corrected.</response>
    /// <response code="400">The expiry date falls before the manufacturing date.</response>
    /// <response code="404">No such batch in the selected firm.</response>
    [HttpPut("batches/{id:guid}/dates")]
    [RequiresPermission("inventory", "batch", "edit")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> CorrectBatchDatesAsync(
        Guid id,
        [FromBody] CorrectBatchDatesRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        Result result = await _sender.Send(
            new CorrectBatchDatesCommand(id, request.ManufacturedOn, request.ExpiresOn),
            cancellationToken);

        return result.IsSuccess ? NoContent() : Problem(result.Error);
    }

    /// <summary>Sets what one stock unit of a batch sells at.</summary>
    /// <param name="id">The batch.</param>
    /// <param name="request">The rate, or none for the product's own rates.</param>
    /// <param name="cancellationToken">A cancellation token.</param>
    /// <returns>Nothing.</returns>
    /// <response code="204">Set.</response>
    /// <response code="404">No such batch in the selected firm.</response>
    [HttpPut("batches/{id:guid}/selling-rate")]
    [RequiresPermission("inventory", "batch", "edit")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> SetBatchSellingRateAsync(
        Guid id,
        [FromBody] SetBatchSellingRateRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        Result result = await _sender.Send(
            new SetBatchSellingRateCommand(id, request.SellingRate), cancellationToken);

        return result.IsSuccess ? NoContent() : Problem(result.Error);
    }

    /// <summary>A line as the application takes it.</summary>
    private static StockDocumentLineInput ToInput(CreateStockDocumentLine line) =>
        new(
            line.ProductId,
            line.Quantity,
            line.UnitId,
            line.Rate,
            line.Remarks,
            line.BatchId,
            line.BatchNumber,
            line.ManufacturedOn,
            line.ExpiresOn,
            line.SerialNumbers,
            line.WarrantyUntil);
}

/// <summary>What one stock unit of a batch sells at.</summary>
/// <param name="SellingRate">The rate, or null for the product's own rates.</param>
public sealed record SetBatchSellingRateRequest(decimal? SellingRate = null);

/// <summary>One line of a stock document being entered.</summary>
/// <param name="ProductId">The product moving.</param>
/// <param name="Quantity">
/// How much, in <paramref name="UnitId"/>. Negative only on an adjustment; on a
/// physical verification this is what was counted rather than what moved.
/// </param>
/// <param name="UnitId">The unit it is entered in. Omit for the product's stock unit.</param>
/// <param name="Rate">What one stock unit cost, where the document carries a cost.</param>
/// <param name="Remarks">A line-level remark.</param>
/// <param name="BatchId">
/// The batch that moved, chosen from those in stock. Required on a product tracked in
/// batches unless <paramref name="BatchNumber"/> names it instead.
/// </param>
/// <param name="BatchNumber">
/// The batch by number rather than by identifier. On a document that brings goods in,
/// an unknown number opens that batch and no number at all generates the next one.
/// </param>
/// <param name="ManufacturedOn">When the goods in the batch were produced.</param>
/// <param name="ExpiresOn">
/// When the batch expires. Taken from the product's shelf life when omitted and the
/// manufacturing date is given.
/// </param>
/// <param name="SerialNumbers">
/// The units that moved, on a product tracked by serial number: as many numbers as the
/// line moves. On a document bringing goods in, numbers the firm does not hold are
/// written down; on any other document an unknown number is refused.
/// </param>
/// <param name="WarrantyUntil">How long the units this line writes down are covered for.</param>
public sealed record CreateStockDocumentLine(
    [property: JsonRequired] Guid ProductId,
    [property: JsonRequired] decimal Quantity,
    Guid? UnitId = null,
    decimal Rate = 0m,
    string? Remarks = null,
    Guid? BatchId = null,
    string? BatchNumber = null,
    DateOnly? ManufacturedOn = null,
    DateOnly? ExpiresOn = null,
    IReadOnlyList<string>? SerialNumbers = null,
    DateOnly? WarrantyUntil = null);

/// <summary>Entering a stock document.</summary>
/// <param name="Type">The kind of operation.</param>
/// <param name="Date">The document date.</param>
/// <param name="WarehouseId">The warehouse acted on, or moved out of.</param>
/// <param name="Lines">What moved.</param>
/// <param name="DestinationWarehouseId">The warehouse a transfer moves into.</param>
/// <param name="ReferenceNumber">A related reference.</param>
/// <param name="Narration">The document narration.</param>
/// <param name="PostImmediately">Whether to post on save, or leave an editable draft.</param>
/// <param name="PartyLedgerId">The customer a delivery note goes to, or the supplier a receipt note comes from.</param>
public sealed record CreateStockDocumentRequest(
    [property: JsonRequired] StockDocumentType Type,
    [property: JsonRequired] DateOnly Date,
    [property: JsonRequired] Guid WarehouseId,
    [property: JsonRequired] IReadOnlyList<CreateStockDocumentLine> Lines,
    Guid? DestinationWarehouseId = null,
    string? ReferenceNumber = null,
    string? Narration = null,
    bool PostImmediately = true,
    Guid? PartyLedgerId = null);

/// <summary>Raising an invoice from a delivery or receipt note.</summary>
/// <param name="Date">The invoice date; today where omitted.</param>
/// <param name="SupplierInvoiceNumber">On a receipt note, the supplier's own invoice number.</param>
public sealed record InvoiceNoteRequest(DateOnly? Date = null, string? SupplierInvoiceNumber = null);

/// <summary>Cancelling a stock document.</summary>
/// <param name="Reason">Why. Required, and kept on the document.</param>
public sealed record CancelStockDocumentRequest([property: JsonRequired] string Reason);

/// <summary>Correcting a line of opening stock.</summary>
/// <param name="Reason">Why. Required, and kept on the entry cancelled.</param>
/// <param name="Date">The date it should have; the entry's own where omitted.</param>
/// <param name="WarehouseId">The warehouse it should be in; the entry's own where omitted.</param>
/// <param name="Line">The line as it should be; omitted, it is taken out.</param>
public sealed record CorrectOpeningStockRequest(
    [property: JsonRequired] string Reason,
    DateOnly? Date = null,
    Guid? WarehouseId = null,
    CreateStockDocumentLine? Line = null);

/// <summary>Correcting the dates on a batch.</summary>
/// <param name="ManufacturedOn">When the goods were produced, or null to clear it.</param>
/// <param name="ExpiresOn">When they expire, or null to clear it.</param>
public sealed record CorrectBatchDatesRequest(
    DateOnly? ManufacturedOn = null,
    DateOnly? ExpiresOn = null);

/// <summary>How many of each product are on hand, without their cost.</summary>
/// <param name="Rows">One per product and warehouse holding any.</param>
public sealed record StockOnHand(IReadOnlyList<StockOnHandRow> Rows);

/// <summary>One product's quantity in one warehouse.</summary>
/// <param name="ProductId">The product.</param>
/// <param name="WarehouseId">The warehouse.</param>
/// <param name="Quantity">How many, in the product's stock unit.</param>
public sealed record StockOnHandRow(Guid ProductId, Guid WarehouseId, decimal Quantity);
