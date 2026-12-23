using ERP.Domain.Identity;

namespace ERP.Infrastructure.Persistence.Seeding;

/// <summary>
/// The permissions the shipped screens check, and the roles that hold them.
/// </summary>
/// <remarks>
/// <para>
/// This is a <em>starting</em> catalogue, not a closed set. The specification
/// requires permissions to be configurable from the database, so administrators
/// may add more for anything they configure themselves. Seeding is idempotent:
/// a permission already present is left alone, and one added here later appears
/// on the next start without disturbing existing grants.
/// </para>
/// <para>
/// Codes are <c>module:resource:verb</c>. Grouping by module matters because the
/// dynamic menu system assigns menus per module, and the permission a menu item
/// requires is resolved from the same taxonomy.
/// </para>
/// </remarks>
internal static class PermissionCatalogue
{
    private const PermissionVerb View = PermissionVerb.View;
    private const PermissionVerb Create = PermissionVerb.Create;
    private const PermissionVerb Edit = PermissionVerb.Edit;
    private const PermissionVerb Delete = PermissionVerb.Delete;
    private const PermissionVerb Approve = PermissionVerb.Approve;
    private const PermissionVerb Print = PermissionVerb.Print;
    private const PermissionVerb Export = PermissionVerb.Export;

    /// <summary>Every verb: what a role that works a module in full is granted.</summary>
    private static readonly PermissionVerb[] AllVerbs = [View, Create, Edit, Delete, Approve, Print, Export];

    private static readonly PermissionVerb[] ReadOnly = [View, Print, Export];

    /// <summary>A master is withdrawn rather than deleted, which is an edit.</summary>
    private static readonly PermissionVerb[] MasterData = [View, Create, Edit, Print, Export];

    /// <summary>A document that is raised, corrected and cancelled: cancelling is its delete.</summary>
    private static readonly PermissionVerb[] Document = [View, Create, Edit, Delete, Print, Export];

    /// <summary>
    /// A stock document: raised and cancelled, never corrected. Approve posts a draft
    /// somebody else entered; whoever may raise one may post it.
    /// </summary>
    private static readonly PermissionVerb[] StockDocument = [View, Create, Delete, Approve, Print, Export];

    /// <summary>
    /// The resources the platform knows about, with the verbs each supports.
    /// </summary>
    /// <remarks>
    /// <para>
    /// Every verb here is checked somewhere: by an endpoint, by a menu entry, or - for
    /// Print and Export, which take away nothing the reader cannot already see - by the
    /// screen that offers them. One that nothing checks is a tick in the role editor that
    /// does nothing, which an administrator can only find out by trusting it. A test holds
    /// the two together.
    /// </para>
    /// <para>
    /// Verb sets differ by resource on purpose. A report cannot be approved, and a
    /// stock document is cancelled rather than corrected.
    /// </para>
    /// </remarks>
    internal static IReadOnlyList<ResourceDefinition> Resources { get; } =
    [
        // ---------------------------------------------------------- platform
        new("platform", "firm", [View, Create, Edit, Delete], "Firms, importing into them (edit) and erasing their data (delete)"),
        new("platform", "branch", [View, Create, Edit], "Branches"),
        new("platform", "financial-year", [Create, Edit], "Financial years"),
        new("platform", "user", [View, Create, Edit], "Users"),
        new("platform", "role", [View, Create, Edit, Delete], "Roles and what they may do"),
        new("platform", "menu", [View, Create, Edit, Delete], "The menu"),
        new("platform", "setting", [Edit], "Settings, which everybody may read"),
        new("platform", "audit-log", ReadOnly, "The audit trail"),
        new("platform", "numbering-series", [Edit], "Document numbering"),

        // ---------------------------------------------------------- accounting
        new("accounting", "account-group", [Create, Edit], "Account groups"),
        new("accounting", "ledger", MasterData, "Ledgers, employees, agents and the chart of accounts"),
        new("accounting", "additional-ledger", [Create], "Additional charges on documents: adding, changing and removing them"),
        new("accounting", "voucher", AllVerbs, "Receipts, payments, journals, and contras"),
        new("accounting", "cheque", [Edit], "Cheques: depositing, clearing, bouncing and stopping them"),
        new("accounting", "report", ReadOnly, "Accounting reports, with cost and profit"),

        // ---------------------------------------------------------- inventory
        new("inventory", "product", MasterData, "Products and tax rates"),
        new("inventory", "category", MasterData, "Categories, sub-classes, and brands"),
        new("inventory", "unit", MasterData, "Units of measurement"),
        new("inventory", "warehouse", MasterData, "Warehouses"),
        new("inventory", "batch", [Edit], "Batches: correcting their dates and selling rates"),
        new("inventory", "serial-number", ReadOnly, "The register of serial numbers"),
        new("inventory", "stock-adjustment", StockDocument, "Opening stock, receipts, issues, adjustments, counts and damaged stock"),
        new("inventory", "stock-transfer", AllVerbs, "Stock transfer requests between locations"),
        new("inventory", "report", ReadOnly, "Inventory reports, with cost"),

        // ---------------------------------------------------------- sales
        new("sales", "quotation", Document, "Sales quotations"),
        new("sales", "order", Document, "Sales orders"),
        new("sales", "delivery-note", StockDocument, "Delivery notes"),
        new("sales", "invoice", AllVerbs, "Sales invoices"),
        new("sales", "return", Document, "Sales returns"),
        new("sales", "customer", MasterData, "Customers, countries, areas and routes"),
        new("sales", "report", ReadOnly, "The sales report"),
        new(
            "sales",
            "all-documents",
            [View],
            "Sales documents other users entered; without it a user sees only their own"),
        new(
            "sales",
            "pos",
            [View, Create, Approve],
            "Point of sale: open the counter (view), open and close one's own shift (create), close the day (approve)"),

        // ---------------------------------------------------------- purchase
        new("purchase", "order", Document, "Purchase orders"),
        new("purchase", "goods-receipt", StockDocument, "Receipt notes"),
        new("purchase", "invoice", AllVerbs, "Purchase invoices"),
        new("purchase", "return", Document, "Purchase returns"),
        new("purchase", "supplier", MasterData, "Suppliers"),
        new("purchase", "report", ReadOnly, "The purchase report"),

        // ---------------------------------------------------------- manufacturing
        new("manufacturing", "bom", MasterData, "Bills of materials"),
        new("manufacturing", "production", StockDocument, "Production entries"),

        // ---------------------------------------------------------- service
        new("service", "job-card", Document, "Service job cards"),
        new("service", "rma", AllVerbs, "Return merchandise authorisations"),

        // ---------------------------------------------------------- cross-cutting
        new("reporting", "dashboard", [Create, Delete], "Dashboards everybody sees: arranging and removing them"),
        new("printing", "template", [View, Edit], "Print layouts"),
    ];

    /// <summary>
    /// Resources earlier versions listed for work the system does not have, or that is done
    /// under another right. A database that seeded them keeps the rows, and the role editor
    /// leaves them out.
    /// </summary>
    internal static IReadOnlySet<string> RetiredResources { get; } = new HashSet<string>(StringComparer.Ordinal)
    {
        "platform:tenant",
        "platform:permission",
        "accounting:sub-ledger",
        "accounting:opening-balance",
        "accounting:bill-allocation",
        "accounting:currency",
        "inventory:physical-stock",
        "sales:loyalty",
        "sales:discount",
        "purchase:requisition",
        "manufacturing:report",
        "service:estimate",
        "service:invoice",
        "service:technician",
        "service:report",
        "reporting:report-definition",
        "workflow:definition",
    };

    /// <summary>Whether a permission in the database is one to offer in the role editor.</summary>
    /// <param name="module">Its module.</param>
    /// <param name="resource">Its resource.</param>
    /// <param name="verb">Its verb.</param>
    /// <returns>
    /// True for one something checks, and for one an administrator added for something of
    /// their own; false for one an earlier version seeded that nothing ever checked.
    /// </returns>
    internal static bool Offers(string module, string resource, PermissionVerb verb)
    {
        ResourceDefinition? known = Resources.FirstOrDefault(
            definition => definition.Module == module && definition.Resource == resource);

        return known is null
            ? !RetiredResources.Contains($"{module}:{resource}")
            : known.Verbs.Contains(verb);
    }

    /// <summary>
    /// The seeded roles from the specification, and what each may do.
    /// </summary>
    /// <remarks>
    /// Grants are expressed as module and verb patterns rather than an explicit
    /// list of several hundred codes. Adding a resource to a module therefore
    /// extends the roles that already work in that module, which is almost always
    /// what is wanted and avoids a role silently losing coverage as the system
    /// grows.
    /// <para>
    /// Super Administrator is the exception: it holds
    /// <see cref="Role.GrantsAllPermissions"/> instead of an enumerated set, so a
    /// newly-added permission never needs granting to it.
    /// </para>
    /// </remarks>
    internal static IReadOnlyList<RoleDefinition> Roles { get; } =
    [
        new(
            "Super Administrator",
            "Unrestricted access across every firm and branch, including platform configuration.",
            GrantsEverything: true,
            Grants: []),

        new(
            "Firm Administrator",
            "Full access within the assigned firm, excluding platform-level configuration.",
            GrantsEverything: false,
            Grants:
            [
                new("platform", ["firm", "branch", "financial-year", "user", "role", "menu", "setting", "numbering-series", "audit-log"], AllVerbs),
                new("accounting", null, AllVerbs),
                new("inventory", null, AllVerbs),
                new("sales", null, AllVerbs),
                new("purchase", null, AllVerbs),
                new("manufacturing", null, AllVerbs),
                new("service", null, AllVerbs),
                new("reporting", null, AllVerbs),
                new("printing", null, AllVerbs),
            ]),

        new(
            "Branch Manager",
            "Operational control of one branch: approves documents but cannot alter firm-level configuration.",
            GrantsEverything: false,
            Grants:
            [
                new("platform", ["branch", "role"], ReadOnly),

                // The people of their branches: added and changed, and given the staff's
                // roles - Sales Executive, Store Keeper, Accountant - but never deleted.
                new("platform", ["user"], [View, Create, Edit]),
                new("accounting", ["voucher", "cheque", "report"], AllVerbs),
                new("accounting", ["ledger"], ReadOnly),
                new("inventory", null, AllVerbs),
                new("sales", null, AllVerbs),
                new("purchase", null, AllVerbs),
                new("manufacturing", null, AllVerbs),
                new("service", null, AllVerbs),
            ]),

        new(
            "Accountant",
            "The accounting module in full, with read access to the documents that post into it.",
            GrantsEverything: false,
            Grants:
            [
                new("accounting", null, AllVerbs),
                new("sales", ["invoice", "return", "customer", "report", "all-documents"], ReadOnly),
                new("purchase", ["invoice", "return", "supplier", "report"], ReadOnly),
                new("inventory", ["report", "serial-number"], ReadOnly),
            ]),

        new(
            "Sales Executive",
            "Raises sales documents. Cannot approve them, delete them, or see cost and margin.",
            GrantsEverything: false,
            Grants:
            [
                // No Approve and no Delete: a salesperson who can approve their own
                // invoice defeats the point of an approval step, and one who can
                // delete a document can erase the evidence of a mistake.
                new("sales", ["quotation", "order", "delivery-note", "invoice", "return", "customer"],
                    [View, Create, Edit, Print]),

                // Their own sales, and nothing of what the goods cost.
                new("sales", ["report"], [View, Print]),

                // A cashier opens and closes their own shift; closing the day is a manager's.
                new("sales", ["pos"], [View, Create]),
                new("inventory", ["product", "serial-number"], [View]),
                new("service", ["job-card"], [View, Create]),

                // What a bill is raised against: the godown it leaves from, and the cash
                // and bank accounts a payment is received into. Read only - and no
                // stock valuation, which would show the cost.
                new("inventory", ["warehouse"], [View]),
                new("accounting", ["ledger"], [View]),
            ]),

        new(
            "POS Cashier",
            "The point of sale and nothing else: sells at the counter and opens and closes their own shift. Closing the day is a manager's.",
            GrantsEverything: false,
            Grants:
            [
                // The counter itself, and their own shift; no Approve, which closes the day.
                new("sales", ["pos"], [View, Create]),

                // The bill the counter raises and the refund it gives, and reprinting them.
                // Only their own: no all-documents, no edit and no delete.
                new("sales", ["invoice", "return"], [View, Create, Print]),
                new("sales", ["customer"], [View]),

                // What is sold, from where, and the cash and bank accounts it is paid into.
                new("inventory", ["product", "serial-number", "warehouse"], [View]),
                new("accounting", ["ledger"], [View]),
            ],
            Menus: [PosMenuCode]),

        new(
            "Store Keeper",
            "Physical stock movement. No pricing, no customer accounts, no financial postings.",
            GrantsEverything: false,
            Grants:
            [
                new("inventory", ["stock-adjustment", "stock-transfer"], [View, Create, Edit, Print]),
                new("inventory", ["product", "category", "unit", "warehouse", "serial-number"], [View]),
                new("inventory", ["batch"], [Edit]),
                new("inventory", ["report"], ReadOnly),

                // What comes in from suppliers, goes out to customers and is made in between.
                new("purchase", ["goods-receipt"], [View, Create, Print]),
                new("sales", ["delivery-note"], [View, Create, Print]),
                new("sales", ["all-documents"], [View]),
                new("manufacturing", ["production"], [View, Create, Print]),
                new("manufacturing", ["bom"], [View]),
            ]),
    ];

    /// <summary>One resource and the verbs it supports.</summary>
    /// <param name="Module">The owning module.</param>
    /// <param name="Resource">The resource name.</param>
    /// <param name="Verbs">The verbs that are meaningful for it.</param>
    /// <param name="Description">A human-readable description.</param>
    internal sealed record ResourceDefinition(
        string Module,
        string Resource,
        IReadOnlyList<PermissionVerb> Verbs,
        string Description);

    /// <summary>A seeded role and the permissions it holds.</summary>
    /// <param name="Name">The role name.</param>
    /// <param name="Description">What the role is for.</param>
    /// <param name="GrantsEverything">
    /// Whether the role implicitly holds every permission, present and future.
    /// </param>
    /// <param name="Grants">The permission patterns granted.</param>
    /// <param name="Menus">
    /// The menu entries the role shows, by code; <see langword="null"/> for every entry its
    /// permissions reach.
    /// </param>
    internal sealed record RoleDefinition(
        string Name,
        string Description,
        bool GrantsEverything,
        IReadOnlyList<GrantPattern> Grants,
        IReadOnlyList<string>? Menus = null);

    /// <summary>The point of sale's entry in the menu: all a POS Cashier's menu shows.</summary>
    internal const string PosMenuCode = "transactions.pos";

    /// <summary>A pattern selecting permissions to grant.</summary>
    /// <param name="Module">The module to grant within.</param>
    /// <param name="ResourceNames">
    /// The resources to include, or <see langword="null"/> for every resource in
    /// the module.
    /// </param>
    /// <param name="Verbs">The verbs to grant, where the resource supports them.</param>
    internal sealed record GrantPattern(
        string Module,
        IReadOnlyList<string>? ResourceNames,
        IReadOnlyList<PermissionVerb> Verbs);
}
