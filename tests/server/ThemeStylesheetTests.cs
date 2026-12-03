using System.Globalization;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Jellyfin.Plugin.Velvetfin.Web;
using Xunit;

namespace Velvetfin.Tests;

public sealed class ThemeStylesheetTests
{
    [Fact(DisplayName = "theme: red accent, hover and higher-contrast foreground")]
    public void RedAccentKeepsHueAndUsesHigherContrastForeground()
    {
        var tokens = ReadTokens(ConfiguredTheme());

        Assert.Equal("255 0 0", tokens["--mq-accent-rgb"]);
        Assert.Equal("255 51 51", tokens["--mq-accent-hover-rgb"]);
        Assert.Equal("8 12 24", tokens["--mq-on-accent-rgb"]);
    }

    [Fact(DisplayName = "theme: midnight palette and accent play button")]
    public void MidnightPaletteAndAccentPlayButtonUseConfiguredColors()
    {
        var tokens = ReadTokens(ConfiguredTheme());

        Assert.Equal("8 12 24", tokens["--mq-bg-rgb"]);
        Assert.Equal("22 29 48", tokens["--mq-raised-rgb"]);
        Assert.Equal("255 0 0", tokens["--mq-play-bg-rgb"]);
        Assert.Equal("8 12 24", tokens["--mq-play-fg-rgb"]);
    }

    [Theory(DisplayName = "C-02 OLED contrast uses the linear light range for dark channels")]
    [InlineData("#0065E7", "--mq-focus-rgb", "1 102 231")]
    [InlineData("#0089FF", "--mq-accent-text-rgb", "2 138 255")]
    public void OledColorsNearTheContrastBoundaryUseTheLinearLightRange(string accent, string token, string expected)
    {
        var configuration = new PluginConfiguration { AccentColor = accent, Background = "oled" };

        Assert.Equal(expected, ReadTokens(configuration)[token]);
    }

    [Fact(DisplayName = "theme: configured CSS properties and units")]
    public void ConfiguredTokensIncludeValuesAndUnits()
    {
        var tokens = ReadTokens(ConfiguredTheme());

        Assert.Equal("245 245 247", tokens["--mq-text-rgb"]);
        Assert.Equal("152 153 162", tokens["--mq-dim-rgb"]);
        Assert.Equal("19px", tokens["--mq-radius"]);
        Assert.Equal("17px", tokens["--mq-blur"]);
        Assert.Equal("0.37", tokens["--mq-glass"]);
        Assert.Equal("1.07", tokens["--mq-hover-scale"]);
        Assert.Equal("1", tokens["--mq-card-titles-idle"]);
        Assert.Equal("73vh", tokens["--mq-hero-height"]);
        Assert.Equal("0.61", tokens["--mq-backdrop-shade"]);
    }

    [Fact(DisplayName = "theme: root property, bundled font sources and appended core rule")]
    public void BuiltStylesheetContainsRootFontAndTrailingCoreRules()
    {
        var css = ThemeCssBuilder.Build(ConfiguredTheme(), ".fixture { color: red; }", includeFont: true);
        var rootRule = Regex.Match(css, @":root\s*\{([^{}]*)\}");
        var fontRule = Regex.Match(css, @"@font-face\s*\{([^{}]*)\}");
        var coreRule = Regex.Match(css, @"\.fixture\s*\{([^{}]*)\}");

        Assert.True(rootRule.Success, "The built stylesheet must contain a root rule.");
        Assert.Matches(@"^255\s+0\s+0$", Declaration(rootRule.Groups[1].Value, "--mq-accent-rgb"));

        Assert.True(fontRule.Success, "The built stylesheet must declare its bundled font.");
        Assert.Equal("Inter", Declaration(fontRule.Groups[1].Value, "font-family").Trim('"', '\''));
        var fontSource = Declaration(fontRule.Groups[1].Value, "src");
        Assert.Matches("""url\(\s*["']?inter\.woff2["']?\s*\)\s*format\(\s*["']woff2-variations["']\s*\)""", fontSource);
        Assert.Matches("""url\(\s*["']?inter\.woff2["']?\s*\)\s*format\(\s*["']woff2["']\s*\)""", fontSource);

        Assert.True(coreRule.Success, "The built stylesheet must include the supplied core rule.");
        Assert.Equal("red", Declaration(coreRule.Groups[1].Value, "color"));
        Assert.True(rootRule.Index < coreRule.Index, "The supplied core rule must follow the root rule.");
    }

    [Fact(DisplayName = "theme: Inter font stack retains quoted family names")]
    public void InterStackQuotesItsNamedFontFamilies()
    {
        var tokens = ReadTokens(ConfiguredTheme());

        Assert.Equal("\"Inter\", -apple-system, \"SF Pro Display\", \"Segoe UI\", Roboto, system-ui, sans-serif",
            tokens["--mq-font"]);
    }

    [Fact(DisplayName = "theme: system and disabled bundled font options")]
    public void SystemFontAndDisabledFontOmitBundledFontRules()
    {
        var configuration = ConfiguredTheme();
        configuration.Font = "SYSTEM";
        var tokens = ReadTokens(configuration);

        Assert.Equal("-apple-system, \"SF Pro Display\", \"Segoe UI\", Roboto, Ubuntu, Cantarell, system-ui, sans-serif",
            tokens["--mq-font"]);
        Assert.DoesNotContain("@font-face", ThemeCssBuilder.Build(configuration, "", includeFont: true), StringComparison.Ordinal);
        Assert.DoesNotContain("@font-face", ThemeCssBuilder.Build(new PluginConfiguration(), "", includeFont: false), StringComparison.Ordinal);
    }

    [Fact(DisplayName = "theme: bright accent uses dark contrast and capped hover")]
    public void BrightAccentUsesDarkForegroundAndLimitsHoverBrightness()
    {
        var configuration = ConfiguredTheme();
        configuration.Font = "SYSTEM";
        configuration.AccentColor = "#FFFFFF";
        configuration.Background = "oled";
        configuration.PlayButton = "ACCENT";
        var tokens = ReadTokens(configuration);

        Assert.Equal("0 0 0", tokens["--mq-on-accent-rgb"]);
        Assert.Equal("0 0 0", tokens["--mq-play-fg-rgb"]);
        Assert.Equal("235 235 235", tokens["--mq-accent-hover-rgb"]);
        Assert.Equal("20 20 23", tokens["--mq-raised-rgb"]);
    }

    [Fact(DisplayName = "theme: blue hover, fallback background and white play button")]
    public void BlueAccentUsesBlueHoverWithFallbackBackgroundAndWhitePlay()
    {
        var tokens = ReadTokens(FallbackTheme("#0000FF"));

        Assert.Equal("51 51 255", tokens["--mq-accent-hover-rgb"]);
        Assert.Equal("11 12 15", tokens["--mq-bg-rgb"]);
        Assert.Equal("245 245 247", tokens["--mq-play-bg-rgb"]);
        Assert.Equal("11 12 15", tokens["--mq-play-fg-rgb"]);
    }

    [Fact(DisplayName = "theme: green hover retains hue")]
    public void GreenAccentKeepsGreenHover() =>
        Assert.Equal("51 255 51", ReadTokens(FallbackTheme("#00FF00"))["--mq-accent-hover-rgb"]);

    [Fact(DisplayName = "theme: neutral hover stays neutral")]
    public void BlackAccentKeepsNeutralHover() =>
        Assert.Equal("26 26 26", ReadTokens(FallbackTheme("#000000"))["--mq-accent-hover-rgb"]);

    [Fact(DisplayName = "theme: invalid accent falls back to default")]
    public void InvalidAccentUsesTheDefaultColor() =>
        Assert.Equal("229 9 20", ReadTokens(FallbackTheme("#12zz34"))["--mq-accent-rgb"]);

    [Fact(DisplayName = "theme: lower settings bounds and disabled titles")]
    public void BelowRangeSettingsClampAndRespectDisabledTitles()
    {
        var configuration = FallbackTheme("#12zz34");
        configuration.CornerRadius = -1;
        configuration.GlassBlur = -1;
        configuration.GlassOpacityPercent = -1;
        configuration.HoverScalePercent = -1;
        configuration.DetailsHeroHeight = -1;
        configuration.BackdropShadePercent = -1;
        configuration.CardTitlesAlways = false;
        var tokens = ReadTokens(configuration);

        Assert.Equal("0px", tokens["--mq-radius"]);
        Assert.Equal("0px", tokens["--mq-blur"]);
        Assert.Equal("0", tokens["--mq-glass"]);
        Assert.Equal("1", tokens["--mq-hover-scale"]);
        Assert.Equal("40vh", tokens["--mq-hero-height"]);
        Assert.Equal("0", tokens["--mq-backdrop-shade"]);
        Assert.Equal("0", tokens["--mq-card-titles-idle"]);
    }

    [Fact(DisplayName = "theme: upper settings bounds")]
    public void AboveRangeSettingsClamp()
    {
        var configuration = FallbackTheme("#12zz34");
        configuration.CornerRadius = 999;
        configuration.GlassBlur = 999;
        configuration.GlassOpacityPercent = 999;
        configuration.HoverScalePercent = 999;
        configuration.DetailsHeroHeight = 999;
        configuration.BackdropShadePercent = 999;
        configuration.CardTitlesAlways = false;
        var tokens = ReadTokens(configuration);

        Assert.Equal("32px", tokens["--mq-radius"]);
        Assert.Equal("48px", tokens["--mq-blur"]);
        Assert.Equal("1", tokens["--mq-glass"]);
        Assert.Equal("1.15", tokens["--mq-hover-scale"]);
        Assert.Equal("90vh", tokens["--mq-hero-height"]);
        Assert.Equal("1", tokens["--mq-backdrop-shade"]);
    }

    [Fact(DisplayName = "theme: numeric CSS property --mq-glass")]
    public void GlassOpacityUsesAnInvariantNumericToken() => AssertNumericToken("--mq-glass", 0.37);

    [Fact(DisplayName = "theme: numeric CSS property --mq-hover-scale")]
    public void HoverScaleUsesAnInvariantNumericToken() => AssertNumericToken("--mq-hover-scale", 1.07);

    [Fact(DisplayName = "theme: numeric CSS property --mq-backdrop-shade")]
    public void BackdropShadeUsesAnInvariantNumericToken() => AssertNumericToken("--mq-backdrop-shade", 0.61);

    private static PluginConfiguration ConfiguredTheme() => new()
    {
        AccentColor = "#FF0000",
        Background = "MIDNIGHT",
        PlayButton = "accent",
        Font = "Inter",
        CardTitlesAlways = true,
        CornerRadius = 19,
        GlassBlur = 17,
        GlassOpacityPercent = 37,
        HoverScalePercent = 107,
        DetailsHeroHeight = 73,
        BackdropShadePercent = 61,
    };

    private static PluginConfiguration FallbackTheme(string accent)
    {
        var configuration = ConfiguredTheme();
        configuration.Font = "SYSTEM";
        configuration.AccentColor = accent;
        configuration.Background = "unknown";
        configuration.PlayButton = "white";
        return configuration;
    }

    private static Dictionary<string, string> ReadTokens(PluginConfiguration configuration) =>
        ThemeCssBuilder.Tokens(configuration).ToDictionary(token => token.Name, token => token.Value);

    private static string Declaration(string body, string name)
    {
        var match = Regex.Match(body, @"(?:^|;)\s*" + Regex.Escape(name) + @"\s*:\s*([^;{}]+)\s*(?:;|$)");
        return match.Success ? match.Groups[1].Value.Trim() : "";
    }

    private static void AssertNumericToken(string name, double expected)
    {
        var tokens = ReadTokens(new PluginConfiguration
        {
            GlassOpacityPercent = 37,
            HoverScalePercent = 107,
            BackdropShadePercent = 61,
        });
        var value = tokens[name];

        Assert.True(double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed),
            $"{name} must contain an invariant number. Actual value was '{value}'.");
        Assert.True(Math.Abs(parsed - expected) < 0.000001,
            $"{name} must be within 0.000001 of {expected}. Actual value was {parsed}.");
    }
}
