using System.Globalization;
using ERP.Application.Abstractions.Persistence;
using ERP.Application.Platform.Firms;
using ERP.Infrastructure.Persistence;
using ERP.SharedKernel.Tenancy;
using Npgsql;

namespace ERP.Infrastructure.Tenancy;

/// <summary>Masters to copy from one firm's books into another's.</summary>
/// <param name="TenantId">The company both firms are in.</param>
/// <param name="FromFirmId">The firm copied from.</param>
/// <param name="ToFirmId">The firm copied into.</param>
/// <param name="HeadOfficeId">The head office of the firm copied into, where its warehouses go.</param>
/// <param name="MadeBy">Who asked for the copy, recorded as having made what it adds.</param>
/// <param name="Currency">The currency the firm copied into keeps its books in.</param>
/// <param name="Masters">The masters, with everything they need, from <see cref="CopiedMasters"/>.</param>
public sealed record MasterCopyOrder(
    TenantId TenantId,
    FirmId FromFirmId,
    FirmId ToFirmId,
    BranchId HeadOfficeId,
    Guid MadeBy,
    string Currency,
    IReadOnlyList<string> Masters);

/// <summary>Copies masters from one firm's books into another's.</summary>
/// <remarks>
/// <para>
/// The two firms may keep their books in different places - the configuration database, a
/// schema of their own, a database of their own - so the rows are read from the one and
/// written into the other over two connections, as <see cref="FirmDataMover"/> moves a firm.
/// Each table's rows are copied whole, in binary, into a scratch table beside the firm's
/// books, and everything after that is done there, a table at a time, in one transaction:
/// a copy that fails part way leaves the firm as it was.
/// </para>
/// <para>
/// Every row copied is a new record of the new firm, so it gets an identifier of its own,
/// and every reference to another record copied is pointed at that record's new one. A
/// record the firm already has - the same code, or its own Primary record - is kept as it
/// is, and what is copied refers to it instead: a new firm already holds the chart of
/// accounts, tax rates and places it was set up with, and copying must not make two of
/// them. Column by column, as the firm's tables have them, so a column added later is
/// copied without this having to know of it.
/// </para>
/// </remarks>
public sealed class FirmMasterCopier
{
    private const string Map = "copy_map";

    /// <summary>The kinds of ledger that are not parties or people.</summary>
    private const string AccountKinds = "1, 2, 3, 7, 8";

    /// <summary>Columns every copied row takes from the copy rather than from the row copied.</summary>
    private static readonly Dictionary<string, string> Stamps = new(StringComparer.Ordinal)
    {
        ["id"] = "s.new_id",
        ["firm_id"] = "@to",
        ["created_at_utc"] = "now()",
        ["created_by"] = "@actor",
        ["modified_at_utc"] = "NULL",
        ["modified_by"] = "NULL",
        ["is_deleted"] = "false",
        ["deleted_at_utc"] = "NULL",
        ["deleted_by"] = "NULL",
    };

    /// <summary>What is copied, table by table, parents first.</summary>
    private static readonly Part[] Parts =
    [
        new(CopiedMasters.Units, CopiedMasters.Units, "units_of_measure", "firm_id = {from}", ["code"], [])
        {
            SelfParent = "base_unit_id", Sequences = [CodedMaster.Unit],
        },
        new(CopiedMasters.Categories, CopiedMasters.Categories, "categories", "firm_id = {from}", ["code"], [])
        {
            Primary = true, SelfParent = "parent_id", Sequences = [CodedMaster.Category],
        },
        new(CopiedMasters.Brands, CopiedMasters.Brands, "brands", "firm_id = {from}", ["code"], [])
        {
            Primary = true, Sequences = [CodedMaster.Brand],
        },
        new(CopiedMasters.TaxRates, CopiedMasters.TaxRates, "tax_slabs", "firm_id = {from}", ["code"], [])
        {
            Primary = true,
            Set = new(StringComparer.Ordinal) { ["is_default"] = OnlyDefault("tax_slabs") },
            Sequences = [CodedMaster.TaxSlab],
        },
        new(CopiedMasters.Warehouses, CopiedMasters.Warehouses, "warehouses", "firm_id = {from}", ["code"], [])
        {
            Primary = true,
            Set = new(StringComparer.Ordinal)
            {
                ["branch_id"] = "@head",
                ["is_default"] = OnlyDefault("warehouses"),
            },
            Sequences = [CodedMaster.Warehouse],
        },
        new(CopiedMasters.Places, CopiedMasters.Places, "territories", "firm_id = {from}", ["kind", "name"],
            [new("driver_ledger_id", "ledgers", Later: true)]),
        new(CopiedMasters.AccountGroups, CopiedMasters.AccountGroups, "account_groups", "firm_id = {from}", ["code"], [])
        {
            SelfParent = "parent_id", Sequences = [CodedMaster.AccountGroup],
        },
        Ledgers(CopiedMasters.Ledgers, AccountKinds, CodedMaster.Ledger),
        new(CopiedMasters.Ledgers, "charges", "additional_ledgers", "firm_id = {from}", ["document", "ledger_id"],
            [new("ledger_id", "ledgers", Required: true)]),
        Ledgers(CopiedMasters.Employees, "6", CodedMaster.Employee),
        Ledgers(CopiedMasters.Customers, "4", CodedMaster.Customer),
        Ledgers(CopiedMasters.Suppliers, "5", CodedMaster.Supplier),
        Ledgers(CopiedMasters.Agents, "9", CodedMaster.Agent),
        new(CopiedMasters.Products, CopiedMasters.Products, "products", "firm_id = {from}", ["code"],
        [
            new("category_id", "categories", Required: true),
            new("brand_id", "brands"),
            new("default_supplier_ledger_id", "ledgers"),
            new("stock_unit_id", "units_of_measure", Required: true),
            new("purchase_unit_id", "units_of_measure", Required: true),
            new("sales_unit_id", "units_of_measure", Required: true),
            new("tax_slab_id", "tax_slabs"),
        ])
        {
            Set = new(StringComparer.Ordinal) { ["currency"] = "@currency" },
            Sequences = [CodedMaster.Product],
        },
        new(CopiedMasters.Products, "barcodes", "product_barcodes",
            "product_id IN (SELECT id FROM products WHERE firm_id = {from} AND is_deleted = false)", ["barcode"],
            [new("product_id", "products", Required: true, NewParentOnly: true)])
        {
            // A barcode names one product across the company: one another product has
            // already is left off rather than made ambiguous.
            ClashSkips = true,
        },
        new(CopiedMasters.BillsOfMaterials, CopiedMasters.BillsOfMaterials, "bills_of_materials", "firm_id = {from}",
            ["product_id"], [new("product_id", "products", Required: true)]),
        new(CopiedMasters.BillsOfMaterials, "materials", "bill_of_materials_lines",
            "bill_of_materials_id IN (SELECT id FROM bills_of_materials WHERE firm_id = {from})", [],
            [
                new("bill_of_materials_id", "bills_of_materials", Required: true, NewParentOnly: true),
                new("product_id", "products", Required: true),
            ]),
    ];

    private readonly FirmDatabaseRegistry _registry;

    /// <summary>Initialises a new instance of the <see cref="FirmMasterCopier"/> class.</summary>
    /// <param name="registry">Where each firm keeps its books.</param>
    public FirmMasterCopier(FirmDatabaseRegistry registry) => _registry = registry;

    /// <summary>Copies the masters asked for.</summary>
    /// <param name="order">What to copy, from where and to where.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>What became of each kind of record.</returns>
    public async Task<IReadOnlyList<CopiedRecords>> CopyAsync(
        MasterCopyOrder order,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(order);

        string from = await _registry.ConnectionStringForAsync(order.TenantId, order.FromFirmId, cancellationToken)
            ?? _registry.ConfigurationConnectionString;
        string to = await _registry.ConnectionStringForAsync(order.TenantId, order.ToFirmId, cancellationToken)
            ?? _registry.ConfigurationConnectionString;

        await using NpgsqlConnection source = await OpenAsync(from, order.TenantId, cancellationToken);
        await using NpgsqlConnection destination = await OpenAsync(to, order.TenantId, cancellationToken);
        await using NpgsqlTransaction transaction = await destination.BeginTransactionAsync(cancellationToken);

        Copy copy = new(source, destination, order);

        await copy.ExecuteAsync(
            $"CREATE TEMP TABLE {Map} (tbl text NOT NULL, old_id uuid NOT NULL, new_id uuid NOT NULL, " +
            "is_new boolean NOT NULL, PRIMARY KEY (tbl, old_id)) ON COMMIT DROP",
            cancellationToken);

        HashSet<string> chosen = new(order.Masters, StringComparer.Ordinal);
        HashSet<string> named = new(
            Parts.Where(part => chosen.Contains(part.Master))
                .SelectMany(part => part.Links)
                .Select(link => link.Table),
            StringComparer.Ordinal);

        Dictionary<string, Tally> tallies = new(StringComparer.Ordinal);
        List<string> reported = [];
        int index = 0;

        foreach (Part part in Parts)
        {
            bool copied = chosen.Contains(part.Master);

            // A master not asked for, that one asked for names, is still looked up: a
            // product's usual supplier is the new firm's supplier of that code, where it
            // has one.
            bool lookedUp = !copied && part.Key.Length > 0 && part.Records == part.Master && named.Contains(part.Table);

            if (!copied && !lookedUp)
            {
                continue;
            }

            Tally tally = await copy.RunAsync(part, copied, index++, cancellationToken);

            if (!copied)
            {
                continue;
            }

            if (!tallies.TryGetValue(part.Records, out Tally? sum))
            {
                reported.Add(part.Records);
                sum = new Tally();
                tallies[part.Records] = sum;
            }

            sum.Add(tally);
        }

        await copy.FinishAsync(cancellationToken);

        await copy.SequencesAsync(
            [.. Parts.Where(part => chosen.Contains(part.Master)).SelectMany(part => part.Sequences).Distinct(StringComparer.Ordinal)],
            cancellationToken);

        await transaction.CommitAsync(cancellationToken);

        return [.. reported.Select(records => tallies[records].Describe(records))];
    }

    private static Part Ledgers(string master, string kinds, string sequence) =>
        new(master, master, "ledgers", $"firm_id = {{from}} AND kind IN ({kinds})", ["kind", "code"],
        [
            new("account_group_id", "account_groups", Required: true),
            new("area_id", "territories"),
            new("route_id", "territories"),
        ])
        {
            Primary = true,

            // An opening balance is an amount in the other firm's books.
            Set = new(StringComparer.Ordinal)
            {
                ["opening_balance"] = "0",
                ["currency"] = "@currency",
            },
            Sequences = [sequence],
        };

    /// <summary>A copied default stays the default only where the firm has none of its own.</summary>
    private static string OnlyDefault(string table) =>
        $"s.is_default AND NOT EXISTS (SELECT 1 FROM \"{table}\" d WHERE d.firm_id = @to AND d.is_default)";

    private static async Task<NpgsqlConnection> OpenAsync(
        string connectionString,
        TenantId tenantId,
        CancellationToken cancellationToken)
    {
        NpgsqlConnection connection = new(connectionString);

        try
        {
            await connection.OpenAsync(cancellationToken);
            await using NpgsqlCommand scope = connection.CreateCommand();
            scope.CommandText = $"SELECT set_config('{RowLevelSecurity.TenantSetting}', @tenant, false)";
            scope.Parameters.AddWithValue("tenant", tenantId.Value.ToString());
            await scope.ExecuteNonQueryAsync(cancellationToken);

            return connection;
        }
        catch
        {
            await connection.DisposeAsync();
            throw;
        }
    }

    /// <summary>A reference from one copied table to another.</summary>
    /// <param name="Column">The referring column.</param>
    /// <param name="Table">The table it refers to.</param>
    /// <param name="Required">Whether a row is left out when what it refers to is not in the firm.</param>
    /// <param name="NewParentOnly">
    /// Whether only the rows of parents added by this copy are copied: a parent the firm
    /// already had keeps its own.
    /// </param>
    /// <param name="Later">
    /// Whether what it names is copied after it - an area's driver is an employee, and an
    /// employee names their area - so it is filled in once everything else is.
    /// </param>
    private sealed record Link(
        string Column,
        string Table,
        bool Required = false,
        bool NewParentOnly = false,
        bool Later = false);

    /// <summary>One table's part in a master.</summary>
    /// <param name="Master">The master it is copied with.</param>
    /// <param name="Records">The kind of record it is reported as.</param>
    /// <param name="Table">The table.</param>
    /// <param name="Where">Which of the source's rows, with <c>{from}</c> for the firm copied from.</param>
    /// <param name="Key">The columns a record the firm already has is recognised by.</param>
    /// <param name="Links">Its references to other copied tables.</param>
    private sealed record Part(string Master, string Records, string Table, string Where, string[] Key, Link[] Links)
    {
        /// <summary>Gets a value indicating whether a Primary record stands for the firm's own.</summary>
        public bool Primary { get; init; }

        /// <summary>Gets the column naming a parent in the same table.</summary>
        public string? SelfParent { get; init; }

        /// <summary>Gets a value indicating whether a row clashing with the firm's is left out, rather than taken for it.</summary>
        public bool ClashSkips { get; init; }

        /// <summary>Gets what columns take, instead of the copied row's value.</summary>
        public Dictionary<string, string>? Set { get; init; }

        /// <summary>Gets the code sequences that go on from where the copied firm's are.</summary>
        public string[] Sequences { get; init; } = [];
    }

    /// <summary>How many rows a part read, added, found already there and left out.</summary>
    private sealed class Tally
    {
        public int Copied { get; set; }

        public int AlreadyThere { get; set; }

        public int Skipped { get; set; }

        public void Add(Tally other)
        {
            Copied += other.Copied;
            AlreadyThere += other.AlreadyThere;
            Skipped += other.Skipped;
        }

        public CopiedRecords Describe(string records) => new(records, Copied, AlreadyThere, Skipped);
    }

    /// <summary>One copy under way: the two connections and what was asked for.</summary>
    [System.Diagnostics.CodeAnalysis.SuppressMessage(
        "Security",
        "S2077:Formatting SQL queries is security-sensitive",
        Justification = "Table names are constants above, column names come from the database's own catalogue and are quoted, and the firm identifiers are GUIDs.")]
    private sealed class Copy(NpgsqlConnection source, NpgsqlConnection destination, MasterCopyOrder order)
    {
        /// <summary>References to fill in once everything is copied: the table, its scratch copy and the link.</summary>
        private readonly List<(string Table, string Staging, Link Link)> _later = [];

        /// <summary>Points the references left until last at what they name, now that it is copied.</summary>
        public async Task FinishAsync(CancellationToken cancellationToken)
        {
            foreach ((string table, string staging, Link link) in _later)
            {
                string column = Quote(link.Column);
                await ExecuteAsync(
                    $"UPDATE {Quote(table)} t SET {column} = m.new_id FROM {staging} s " +
                    $"JOIN {Map} m ON m.tbl = '{link.Table}' AND m.old_id = s.{column} " +
                    "WHERE s.is_new AND t.id = s.new_id",
                    cancellationToken);
            }
        }

        public async Task<Tally> RunAsync(Part part, bool copied, int index, CancellationToken cancellationToken)
        {
            List<string> columns = await ColumnsAsync(part.Table, cancellationToken);
            bool soft = columns.Contains("is_deleted");
            string staging = $"copy_{index.ToString(CultureInfo.InvariantCulture)}";
            string list = string.Join(", ", columns.Select(Quote));
            string where = part.Where.Replace("{from}", Literal(order.FromFirmId.Value), StringComparison.Ordinal)
                + (soft ? " AND is_deleted = false" : string.Empty);
            string table = Quote(part.Table);
            string live = soft ? "AND t.is_deleted = false" : string.Empty;

            await ExecuteAsync(
                $"""
                CREATE TEMP TABLE {staging} ON COMMIT DROP AS SELECT {list} FROM {table} WITH NO DATA;
                ALTER TABLE {staging} ADD COLUMN new_id uuid, ADD COLUMN is_new boolean NOT NULL DEFAULT false;
                """,
                cancellationToken);

            // Binary COPY straight from one server's output to the other's input.
            await using (Stream from = await source.BeginRawBinaryCopyAsync(
                $"COPY (SELECT {list} FROM {table} WHERE {where}) TO STDOUT (FORMAT BINARY)",
                cancellationToken))
            await using (Stream into = await destination.BeginRawBinaryCopyAsync(
                $"COPY {staging} ({list}) FROM STDIN (FORMAT BINARY)",
                cancellationToken))
            {
                await from.CopyToAsync(into, cancellationToken);
            }

            Tally tally = new();

            foreach (Link link in part.Links)
            {
                // Only looked up, nothing of it is added: what it names matters only where
                // the firm's record is recognised by it. One filled in later is left as it is.
                if (link.Later || (!copied && !part.Key.Contains(link.Column, StringComparer.Ordinal)))
                {
                    continue;
                }

                string column = Quote(link.Column);

                if (link.NewParentOnly)
                {
                    tally.AlreadyThere += await ExecuteAsync(
                        $"DELETE FROM {staging} s WHERE NOT EXISTS (SELECT 1 FROM {Map} m " +
                        $"WHERE m.tbl = '{link.Table}' AND m.old_id = s.{column} AND m.is_new)",
                        cancellationToken);
                }

                await ExecuteAsync(
                    $"UPDATE {staging} s SET {column} = (SELECT m.new_id FROM {Map} m " +
                    $"WHERE m.tbl = '{link.Table}' AND m.old_id = s.{column}) WHERE s.{column} IS NOT NULL",
                    cancellationToken);

                if (link.Required)
                {
                    tally.Skipped += await ExecuteAsync($"DELETE FROM {staging} WHERE {column} IS NULL", cancellationToken);
                }
            }

            string firm = columns.Contains("firm_id") ? "AND t.firm_id = @to" : string.Empty;

            if (part.Primary)
            {
                string kind = columns.Contains("kind") ? "AND t.kind = s.kind" : string.Empty;
                tally.AlreadyThere += await ExecuteAsync(
                    $"UPDATE {staging} s SET new_id = t.id FROM {table} t " +
                    $"WHERE s.new_id IS NULL AND s.is_primary AND t.is_primary {kind} {firm} {live}",
                    cancellationToken);
            }

            if (part.Key.Length > 0)
            {
                string same = string.Join(" AND ", part.Key.Select(key => $"t.{Quote(key)} = s.{Quote(key)}"));
                int matched = await ExecuteAsync(
                    $"UPDATE {staging} s SET new_id = t.id FROM {table} t WHERE s.new_id IS NULL AND {same} {firm} {live}",
                    cancellationToken);

                if (part.ClashSkips)
                {
                    tally.Skipped += matched;
                    await ExecuteAsync($"DELETE FROM {staging} WHERE new_id IS NOT NULL", cancellationToken);
                }
                else
                {
                    tally.AlreadyThere += matched;
                }
            }

            if (copied)
            {
                int adding = await ExecuteAsync(
                    $"UPDATE {staging} SET new_id = gen_random_uuid(), is_new = true WHERE new_id IS NULL",
                    cancellationToken);

                if (part.SelfParent is { } parent)
                {
                    string column = Quote(parent);
                    await ExecuteAsync(
                        $"UPDATE {staging} s SET {column} = (SELECT p.new_id FROM {staging} p WHERE p.id = s.{column}) " +
                        $"WHERE s.{column} IS NOT NULL",
                        cancellationToken);
                }

                string values = string.Join(", ", columns.Select(column => Value(part, column)));
                string clash = part.ClashSkips ? " ON CONFLICT DO NOTHING" : string.Empty;

                tally.Copied = await ExecuteAsync(
                    $"INSERT INTO {table} ({list}) SELECT {values} FROM {staging} s WHERE s.is_new{clash}",
                    cancellationToken);
                tally.Skipped += adding - tally.Copied;
            }

            if (copied)
            {
                _later.AddRange(part.Links.Where(link => link.Later).Select(link => (part.Table, staging, link)));
            }

            await ExecuteAsync(
                $"INSERT INTO {Map} (tbl, old_id, new_id, is_new) SELECT '{part.Table}', id, new_id, is_new " +
                $"FROM {staging} WHERE new_id IS NOT NULL ON CONFLICT DO NOTHING",
                cancellationToken);

            return tally;
        }

        /// <summary>Lets each code sequence copied go on from the higher of the two firms'.</summary>
        public async Task SequencesAsync(IReadOnlyList<string> masters, CancellationToken cancellationToken)
        {
            if (masters.Count == 0)
            {
                return;
            }

            List<(string Master, long LastIssued)> issued = [];

            await using (NpgsqlCommand read = source.CreateCommand())
            {
                read.CommandText = "SELECT master, last_issued FROM master_code_sequences WHERE firm_id = @from AND master = ANY(@masters)";
                read.Parameters.AddWithValue("from", order.FromFirmId.Value);
                read.Parameters.AddWithValue("masters", masters.ToArray());

                await using NpgsqlDataReader reader = await read.ExecuteReaderAsync(cancellationToken);

                while (await reader.ReadAsync(cancellationToken))
                {
                    issued.Add((reader.GetString(0), Convert.ToInt64(reader.GetValue(1), CultureInfo.InvariantCulture)));
                }
            }

            foreach ((string master, long lastIssued) in issued)
            {
                await using NpgsqlCommand write = Command(
                    """
                    INSERT INTO master_code_sequences (id, tenant_id, firm_id, master, last_issued, created_at_utc, created_by)
                    VALUES (gen_random_uuid(), @tenant, @to, @master, @last, now(), @actor)
                    ON CONFLICT (firm_id, master)
                    DO UPDATE SET last_issued = GREATEST(master_code_sequences.last_issued, excluded.last_issued)
                    """);
                write.Parameters.AddWithValue("tenant", order.TenantId.Value);
                write.Parameters.AddWithValue("master", master);
                write.Parameters.AddWithValue("last", lastIssued);
                await write.ExecuteNonQueryAsync(cancellationToken);
            }
        }

        public async Task<int> ExecuteAsync(string sql, CancellationToken cancellationToken)
        {
            await using NpgsqlCommand command = Command(sql);
            return await command.ExecuteNonQueryAsync(cancellationToken);
        }

        private static string Quote(string name) => $"\"{name}\"";

        private static string Literal(Guid value) => $"'{value:D}'::uuid";

        /// <summary>What a column of a copied row is given: the part's own value, the copy's, or the row's.</summary>
        private static string Value(Part part, string column)
        {
            if (part.Set is not null && part.Set.TryGetValue(column, out string? set))
            {
                return set;
            }

            // Filled in once what it names is copied.
            if (part.Links.Any(link => link.Later && link.Column == column))
            {
                return "NULL";
            }

            return Stamps.TryGetValue(column, out string? stamp) ? stamp : $"s.{Quote(column)}";
        }

        /// <summary>A command on the firm copied into, with whichever of the copy's values it names.</summary>
        private NpgsqlCommand Command(string sql)
        {
            NpgsqlCommand command = destination.CreateCommand();
            command.CommandText = sql;

            if (sql.Contains("@to", StringComparison.Ordinal))
            {
                command.Parameters.AddWithValue("to", order.ToFirmId.Value);
            }

            if (sql.Contains("@actor", StringComparison.Ordinal))
            {
                command.Parameters.AddWithValue("actor", order.MadeBy);
            }

            if (sql.Contains("@head", StringComparison.Ordinal))
            {
                command.Parameters.AddWithValue("head", order.HeadOfficeId.Value);
            }

            if (sql.Contains("@currency", StringComparison.Ordinal))
            {
                command.Parameters.AddWithValue("currency", order.Currency);
            }

            return command;
        }

        /// <summary>The table's columns in the firm's books, leaving out any the database works out itself.</summary>
        private async Task<List<string>> ColumnsAsync(string table, CancellationToken cancellationToken)
        {
            await using NpgsqlCommand read = destination.CreateCommand();
            read.CommandText = """
                SELECT column_name FROM information_schema.columns
                WHERE table_schema = current_schema() AND table_name = @table
                  AND is_generated = 'NEVER' AND is_identity = 'NO'
                ORDER BY ordinal_position
                """;
            read.Parameters.AddWithValue("table", table);

            List<string> columns = [];
            await using NpgsqlDataReader reader = await read.ExecuteReaderAsync(cancellationToken);

            while (await reader.ReadAsync(cancellationToken))
            {
                columns.Add(reader.GetString(0));
            }

            return columns;
        }
    }
}
