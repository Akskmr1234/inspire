using ERP.Application.Platform.Firms;
using ERP.SharedKernel.Results;

namespace ERP.Application.Tests.Platform.Firms;

/// <summary>Which masters come with the ones chosen, and which choices are refused.</summary>
public sealed class CopiedMastersTests
{
    [Fact]
    public void Products_bring_what_they_name_and_come_in_the_order_they_are_copied_in()
    {
        Result<IReadOnlyList<string>> masters = CopiedMasters.WithNeeds([CopiedMasters.Products]);

        masters.IsSuccess.ShouldBeTrue();
        masters.Value.ShouldBe(
        [
            CopiedMasters.Units, CopiedMasters.Categories, CopiedMasters.Brands, CopiedMasters.TaxRates,
            CopiedMasters.Products,
        ]);
    }

    [Fact]
    public void A_bill_of_materials_brings_its_products_and_what_they_need_in_turn()
    {
        Result<IReadOnlyList<string>> masters = CopiedMasters.WithNeeds([CopiedMasters.BillsOfMaterials]);

        masters.Value.ShouldContain(CopiedMasters.Products);
        masters.Value.ShouldContain(CopiedMasters.Units);
        masters.Value[^1].ShouldBe(CopiedMasters.BillsOfMaterials);
    }

    [Fact]
    public void Parties_bring_their_account_groups_once()
    {
        Result<IReadOnlyList<string>> masters = CopiedMasters.WithNeeds(
            [CopiedMasters.Customers, CopiedMasters.Suppliers, CopiedMasters.Customers]);

        masters.Value.ShouldBe([CopiedMasters.AccountGroups, CopiedMasters.Customers, CopiedMasters.Suppliers]);
    }

    [Fact]
    public void Nothing_chosen_or_something_that_is_not_a_master_is_refused()
    {
        CopiedMasters.WithNeeds([]).Error.Code.ShouldBe("Firm.NoMastersChosen");
        CopiedMasters.WithNeeds(null).Error.Code.ShouldBe("Firm.NoMastersChosen");
        CopiedMasters.WithNeeds(["invoices"]).Error.Code.ShouldBe("Firm.UnknownMaster");
    }
}
