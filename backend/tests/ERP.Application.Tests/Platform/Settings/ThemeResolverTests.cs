using ERP.Application.Platform.Settings;

namespace ERP.Application.Tests.Platform.Settings;

/// <summary>Which level's theme a person sees: their role's, else their branch's, else the firm's.</summary>
public sealed class ThemeResolverTests
{
    private static readonly Guid Doha = Guid.NewGuid();
    private static readonly Guid Wakra = Guid.NewGuid();
    private static readonly UserRoleRow Cashier = new(Guid.NewGuid(), "Cashier");
    private static readonly UserRoleRow Accountant = new(Guid.NewGuid(), "Accountant");

    [Fact]
    public void Each_part_comes_from_the_nearest_level_that_chose_it()
    {
        FirmThemes themes = new(
            new ThemeChoice("dark", "teal", "normal"),
            [new BranchTheme(Doha, new ThemeChoice(Accent: "orange"))],
            [new RoleTheme(Cashier.RoleId, new ThemeChoice(TextSize: "large"))]);

        EffectiveTheme theme = ThemeResolver.Resolve(themes, Doha, [Cashier]);

        theme.Mode.ShouldBe("dark");
        theme.ModeFrom.ShouldBe(new ThemeSource("firm"));
        theme.Accent.ShouldBe("orange");
        theme.AccentFrom.ShouldBe(new ThemeSource("branch", Doha));
        theme.TextSize.ShouldBe("large");
        theme.TextSizeFrom.ShouldBe(new ThemeSource("role", Cashier.RoleId, "Cashier"));
    }

    [Fact]
    public void A_role_wins_over_the_branch_and_the_branch_over_the_firm()
    {
        FirmThemes themes = new(
            new ThemeChoice(Accent: "teal"),
            [new BranchTheme(Doha, new ThemeChoice(Accent: "orange"))],
            [new RoleTheme(Cashier.RoleId, new ThemeChoice(Accent: "#12ab34"))]);

        ThemeResolver.Resolve(themes, Doha, [Cashier]).Accent.ShouldBe("#12ab34");
        ThemeResolver.Resolve(themes, Doha, []).Accent.ShouldBe("orange");
        ThemeResolver.Resolve(themes, Wakra, []).Accent.ShouldBe("teal");
        ThemeResolver.Resolve(themes, null, [Accountant]).Accent.ShouldBe("teal");
    }

    [Fact]
    public void Of_two_roles_that_both_choose_the_one_first_by_name_wins()
    {
        FirmThemes themes = new(
            null,
            [],
            [
                new RoleTheme(Cashier.RoleId, new ThemeChoice(Accent: "rose")),
                new RoleTheme(Accountant.RoleId, new ThemeChoice(Accent: "green")),
            ]);

        EffectiveTheme theme = ThemeResolver.Resolve(themes, null, [Cashier, Accountant]);

        theme.Accent.ShouldBe("green");
        theme.AccentFrom!.Name.ShouldBe("Accountant");
    }

    [Fact]
    public void The_side_menu_and_extra_small_text_come_through_like_every_other_part()
    {
        FirmThemes themes = new(
            new ThemeChoice(Sidebar: "tinted", TextSize: "xsmall"),
            [new BranchTheme(Doha, new ThemeChoice(Sidebar: "solid"))],
            []);

        EffectiveTheme inDoha = ThemeResolver.Resolve(themes, Doha, []);
        inDoha.Sidebar.ShouldBe("solid");
        inDoha.SidebarFrom.ShouldBe(new ThemeSource("branch", Doha));
        inDoha.TextSize.ShouldBe("xsmall");

        EffectiveTheme elsewhere = ThemeResolver.Resolve(themes, Wakra, []);
        elsewhere.Sidebar.ShouldBe("tinted");
        elsewhere.SidebarFrom.ShouldBe(new ThemeSource("firm"));
    }

    [Fact]
    public void Nothing_chosen_anywhere_leaves_every_part_to_the_screens()
    {
        EffectiveTheme theme = ThemeResolver.Resolve(FirmThemes.Empty, Doha, [Cashier]);

        theme.ShouldBe(new EffectiveTheme());
    }

    [Fact]
    public void A_stored_value_the_screens_cannot_show_is_passed_over()
    {
        FirmThemes themes = new(
            new ThemeChoice("Light", "BLUE", "normal"),
            [new BranchTheme(Doha, new ThemeChoice("sepia", "chartreuse", "huge", "striped"))],
            []);

        EffectiveTheme theme = ThemeResolver.Resolve(themes, Doha, []);

        theme.Mode.ShouldBe("light");
        theme.Accent.ShouldBe("blue");
        theme.TextSize.ShouldBe("normal");
        theme.AccentFrom.ShouldBe(new ThemeSource("firm"));
        theme.Sidebar.ShouldBeNull();
    }

    [Theory]
    [InlineData("indigo", true)]
    [InlineData("slate", true)]
    [InlineData("#0f766e", true)]
    [InlineData("#0F766E", false)]
    [InlineData("#0f766", false)]
    [InlineData("0f766e", false)]
    [InlineData("chartreuse", false)]
    [InlineData("red;background:url(x)", false)]
    public void An_accent_is_a_named_colour_or_one_written_rrggbb(string accent, bool shown)
    {
        ThemeValues.IsAccent(accent).ShouldBe(shown);
    }
}
