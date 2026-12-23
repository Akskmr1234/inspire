using ERP.Application.Abstractions.Persistence;
using ERP.Application.Abstractions.Security;
using ERP.Application.Abstractions.Storage;
using ERP.Application.Abstractions.Tenancy;
using ERP.Application.Accounting.Reports;
using ERP.Application.Inventory.Masters;
using ERP.Application.Inventory.Production;
using ERP.Application.Inventory.Products;
using ERP.Application.Inventory.Stock;
using ERP.Application.Parties;
using ERP.Application.Platform.Approvals;
using ERP.Application.Platform.Audit;
using ERP.Application.Platform.Branches;
using ERP.Application.Platform.Dashboards;
using ERP.Application.Platform.Data;
using ERP.Application.Platform.Firms;
using ERP.Application.Platform.Grids;
using ERP.Application.Platform.Import;
using ERP.Application.Platform.Menus;
using ERP.Application.Platform.Settings;
using ERP.Application.Platform.Users;
using ERP.Application.Sales;
using ERP.Application.Service;
using ERP.Infrastructure.Auditing;
using ERP.Infrastructure.Import;
using ERP.Infrastructure.Persistence;
using ERP.Infrastructure.Persistence.Interceptors;
using ERP.Infrastructure.Persistence.Reporting;
using ERP.Infrastructure.Persistence.Repositories;
using ERP.Infrastructure.Persistence.Seeding;
using ERP.Infrastructure.Security;
using ERP.Infrastructure.Storage;
using ERP.Infrastructure.Tenancy;
using ERP.Infrastructure.Time;
using ERP.SharedKernel.Abstractions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace ERP.Infrastructure;

/// <summary>Registers the infrastructure layer.</summary>
public static class DependencyInjection
{
    /// <summary>Adds persistence, tenancy, and time services.</summary>
    /// <param name="services">The service collection.</param>
    /// <param name="configuration">The application configuration.</param>
    /// <returns>The service collection, for chaining.</returns>
    /// <exception cref="InvalidOperationException">
    /// Thrown when the <c>Postgres</c> connection string is missing. Failing at
    /// startup is far better than failing on the first query, when the cause is no
    /// longer obvious.
    /// </exception>
    public static IServiceCollection AddInfrastructure(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(configuration);

        string connectionString = configuration.GetConnectionString("Postgres")
            ?? throw new InvalidOperationException(
                "The 'Postgres' connection string is not configured.");

        // Both ambient contexts keep their state in a static AsyncLocal, so the
        // instance itself carries nothing. Singleton registration reflects that
        // honestly; a scoped registration would imply per-request state that does
        // not exist.
        services.AddSingleton<AmbientTenantContext>();
        services.AddSingleton<ITenantContext>(sp => sp.GetRequiredService<AmbientTenantContext>());

        services.AddSingleton<AmbientCurrentUser>();
        services.AddSingleton<ICurrentUser>(sp => sp.GetRequiredService<AmbientCurrentUser>());

        services.AddSingleton<IClock, SystemClock>();

        services.AddMemoryCache(options => options.SizeLimit = 50_000);
        services.AddScoped<IPermissionChecker, CachedPermissionChecker>();
        services.AddScoped<IAuthenticationService, AuthenticationService>();
        services.AddScoped<IUserAdministration, UserAdministration>();
        services.AddScoped<IBranchAdministration, BranchAdministration>();
        services.AddScoped<IFirmAdministration, FirmAdministration>();
        services.AddScoped<IMyAccount, MyAccount>();

        // Second factors through privacyIDEA. Off unless configured, in which case
        // sign-in stays password only, exactly as before.
        services.AddOptions<PrivacyIdeaOptions>()
            .Bind(configuration.GetSection(PrivacyIdeaOptions.SectionName));
        services.AddSingleton<PrivacyIdeaSession>();
        services.AddHttpClient<IMfaProvider, PrivacyIdeaMfaProvider>(client =>
            client.Timeout = TimeSpan.FromSeconds(15));
        services.AddScoped<IMfaAdministration, MfaAdministration>();

        // Uploaded files - photographs and print logos - in Cloudflare R2 or any
        // S3-compatible bucket. Off unless configured, in which case they stay in the
        // database exactly as before. Switched on, the files already in the database
        // are moved across in the background.
        services.AddOptions<FileStorageOptions>()
            .Bind(configuration.GetSection(FileStorageOptions.SectionName));
        services.AddSingleton<IFileStore, S3FileStore>();
        services.AddSingleton<StoredFileMigration>();
        services.AddHostedService(sp => sp.GetRequiredService<StoredFileMigration>());
        services.AddScoped<IEasyRetailSource, EasyRetailSource>();
        services.AddScoped<IEasyRetailImporter, EasyRetailImporter>();
        services.AddScoped<IDataReset, DataReset>();

        services.AddOptions<SeedOptions>()
            .Bind(configuration.GetSection(SeedOptions.SectionName))
            .ValidateOnStart();

        services.AddScoped<DatabaseSeeder>();

        services.AddScoped<IUnitOfWork, UnitOfWork>();
        services.AddScoped<IVoucherRepository, VoucherRepository>();
        services.AddScoped<ILedgerRepository, LedgerRepository>();
        services.AddScoped<IBillRepository, BillRepository>();
        services.AddScoped<IChequeRepository, ChequeRepository>();
        services.AddScoped<IFirmRepository, FirmRepository>();
        services.AddScoped<IFinancialYearRepository, FinancialYearRepository>();
        services.AddScoped<INumberingSeriesRepository, NumberingSeriesRepository>();
        services.AddScoped<IMasterCodeSequenceRepository, MasterCodeSequenceRepository>();
        services.AddScoped<ITrialBalanceReader, TrialBalanceReader>();
        services.AddScoped<ILedgerBalanceReader, LedgerBalanceReader>();
        services.AddScoped<ILedgerStatementReader, LedgerStatementReader>();
        services.AddScoped<IDayBookReader, DayBookReader>();
        services.AddScoped<IVoucherReportReader, VoucherReportReader>();
        services.AddScoped<ITransactionSummaryReader, TransactionSummaryReader>();
        services.AddScoped<ICashFlowReader, CashFlowReader>();
        services.AddScoped<ITaxReturnReader, TaxReturnReader>();
        services.AddScoped<IMenuReader, MenuReader>();
        services.AddScoped<IUserRoleReader, UserRoleReader>();
        services.AddScoped<ILoginBrandingReader, LoginBrandingReader>();
        services.AddScoped<IAdministrativeReach, AdministrativeReachReader>();
        services.AddScoped<IMenuAdministrationReader, MenuAdministrationReader>();
        services.AddScoped<IMenuItemRepository, MenuItemRepository>();
        services.AddScoped<IGridLayoutRepository, GridLayoutRepository>();
        services.AddScoped<IFirmSettingRepository, FirmSettingRepository>();
        services.AddScoped<IDashboardReader, DashboardReader>();
        services.AddScoped<IDashboardMetricReader, DashboardMetricReader>();
        services.AddScoped<IDashboardChartReader, DashboardChartReader>();
        services.AddScoped<ICustomWidgetExecutor, CustomWidgetExecutor>();
        services.AddScoped<IDashboardRepository, DashboardRepository>();
        services.AddScoped<IRoleDashboardRepository, RoleDashboardRepository>();
        services.AddScoped<IPrimaryParties, PrimaryParties>();
        services.AddScoped<IInventoryMasterRepository, InventoryMasterRepository>();
        services.AddScoped<ITaxSlabRepository, TaxSlabRepository>();
        services.AddScoped<IPlaceRepository, PlaceRepository>();
        services.AddScoped<IInventoryMasterReader, InventoryMasterReader>();
        services.AddScoped<IProductRepository, ProductRepository>();
        services.AddScoped<IMasterNames, MasterNames>();
        services.AddScoped<IProductPhotoRepository, ProductPhotoRepository>();
        services.AddScoped<IPosStore, PosStore>();
        services.AddScoped<IProductReader, ProductReader>();
        services.AddScoped<IStockDocumentRepository, StockDocumentRepository>();
        services.AddScoped<IStockTransferRequestRepository, StockTransferRequestRepository>();
        services.AddScoped<IBillOfMaterialsRepository, BillOfMaterialsRepository>();
        services.AddScoped<IJobCardRepository, JobCardRepository>();
        services.AddScoped<IRmaRepository, RmaRepository>();
        services.AddScoped<IEditRequestRepository, EditRequestRepository>();
        services.AddScoped<IStockBalanceRepository, StockBalanceRepository>();
        services.AddScoped<IStockLedgerRepository, StockLedgerRepository>();
        services.AddScoped<IBatchRepository, BatchRepository>();
        services.AddScoped<IBatchBalanceRepository, BatchBalanceRepository>();
        services.AddScoped<ISerialNumberRepository, SerialNumberRepository>();
        services.AddScoped<IInventoryAccountMapRepository, InventoryAccountMapRepository>();
        services.AddScoped<ITaxAccountMapRepository, TaxAccountMapRepository>();
        services.AddScoped<ISalesInvoiceRepository, SalesInvoiceRepository>();
        services.AddScoped<ISalesOrderRepository, SalesOrderRepository>();
        services.AddScoped<IPurchaseInvoiceRepository, PurchaseInvoiceRepository>();
        services.AddScoped<IPurchaseOrderRepository, PurchaseOrderRepository>();
        services.AddScoped<IAdditionalLedgerRepository, AdditionalLedgerRepository>();
        services.AddScoped<ISalesInvoiceReader, SalesInvoiceReader>();
        services.AddScoped<ISalesOrderReader, SalesOrderReader>();
        services.AddScoped<IPurchaseInvoiceReader, PurchaseInvoiceReader>();
        services.AddScoped<IPurchaseOrderReader, PurchaseOrderReader>();
        services.AddScoped<IStockDocumentReader, StockDocumentReader>();
        services.AddScoped<IDocumentKindReader, DocumentKindReader>();
        services.AddScoped<IRecordBranchReader, RecordBranchReader>();
        services.AddScoped<IStockTransferReader, StockTransferReader>();
        services.AddScoped<IStockHistoryReader, StockHistoryReader>();
        services.AddScoped<IBillOfMaterialsReader, BillOfMaterialsReader>();
        services.AddScoped<IJobCardReader, JobCardReader>();
        services.AddScoped<ISalesRateReader, SalesRateReader>();
        services.AddScoped<ISalesProfitReader, SalesProfitReader>();
        services.AddScoped<ITransactionReportReader, TransactionReportReader>();
        services.AddScoped<IStockSummaryReader, StockSummaryReader>();
        services.AddScoped<IStockPositionReader, StockPositionReader>();
        services.AddScoped<IRmaReader, RmaReader>();
        services.AddScoped<IStockReportReader, StockReportReader>();
        services.AddScoped<IBatchReader, BatchReader>();
        services.AddScoped<ISerialReader, SerialReader>();
        services.AddScoped<IOutstandingBillsReader, OutstandingBillsReader>();
        services.AddScoped<IChequeReportReader, ChequeReportReader>();

        services.AddSingleton<StoredTotalsInterceptor>();

        // Transactions saved before their totals were kept on the master get them filled
        // in, once, in the background.
        services.AddSingleton<StoredTotalsBackfill>();
        services.AddHostedService(sp => sp.GetRequiredService<StoredTotalsBackfill>());
        services.AddScoped<VoucherSourceInterceptor>();
        services.AddSingleton<BranchStampInterceptor>();
        services.AddScoped<AuditingInterceptor>();
        services.AddScoped<TenantConnectionInterceptor>();

        // The audit trail, in a database of its own. Which database is settled at startup,
        // so the options are built per scope from wherever that turned out to be.
        services.AddSingleton(new AuditStore(connectionString, configuration.GetConnectionString("Audit")));
        services.AddDbContextFactory<AuditDbContext>(
            (serviceProvider, options) =>
            {
                options.UseNpgsql(
                    serviceProvider.GetRequiredService<AuditStore>().ConnectionString,
                    npgsql => npgsql
                        .MigrationsAssembly(typeof(AuditDbContext).Assembly.FullName)
                        .MigrationsHistoryTable("__ef_migrations_history", AuditDbContext.Schema));

                options.AddInterceptors(serviceProvider.GetRequiredService<TenantConnectionInterceptor>());
            },
            ServiceLifetime.Scoped);
        services.AddScoped<AuditTrail>();
        services.AddScoped<AuditTrailInterceptor>();
        services.AddScoped<IAuditLogReader, AuditLogReader>();

        // The register of firm databases. A firm listed there keeps its books in a database
        // of its own; users, roles, tenants and firms stay in the configuration database.
        services.AddSingleton<FirmDatabaseSecrets>();
        services.AddSingleton(sp => new FirmDatabaseRegistry(
            connectionString,
            sp.GetRequiredService<FirmDatabaseSecrets>(),
            sp.GetRequiredService<IClock>()));
        services.AddSingleton<FirmRoutingInterceptor>();
        services.AddScoped<IFirmDatabaseAdministration, FirmDatabaseAdministration>();
        services.AddSingleton<FirmStoreProvisioner>();
        services.AddSingleton<FirmDataMover>();
        services.AddSingleton<FirmMasterCopier>();
        services.AddSingleton<FirmMoveBoard>();
        services.AddScoped<IFirmMoves, FirmMoves>();

        // The books: the firm's own database where it has one, else the configuration database.
        services.AddDbContext<ErpDbContext>((serviceProvider, options) =>
        {
            Configure(serviceProvider, options);
            options.AddInterceptors(serviceProvider.GetRequiredService<FirmRoutingInterceptor>());
        });

        // Sign-in, users, roles, tenants and firms: always the configuration database.
        services.AddDbContext<ConfigurationDbContext>((serviceProvider, options) =>
            Configure(serviceProvider, options));

        return services;

        void Configure(IServiceProvider serviceProvider, DbContextOptionsBuilder options)
        {
            options.UseNpgsql(connectionString, npgsql =>
            {
                npgsql.MigrationsAssembly(typeof(ErpDbContext).Assembly.FullName);

                // Transient network faults are a fact of cloud database hosting;
                // retrying them is cheaper than surfacing them to a user
                // mid-invoice.
                npgsql.EnableRetryOnFailure(
                    maxRetryCount: 3,
                    maxRetryDelay: TimeSpan.FromSeconds(5),
                    errorCodesToAdd: null);
            });

            // The totals first, so a master changed only through its lines is stamped as
            // modified by the auditing that follows.
            options.AddInterceptors(
                serviceProvider.GetRequiredService<StoredTotalsInterceptor>(),
                serviceProvider.GetRequiredService<VoucherSourceInterceptor>(),
                serviceProvider.GetRequiredService<BranchStampInterceptor>(),
                serviceProvider.GetRequiredService<AuditingInterceptor>(),
                serviceProvider.GetRequiredService<AuditTrailInterceptor>(),
                serviceProvider.GetRequiredService<TenantConnectionInterceptor>());
        }
    }
}
