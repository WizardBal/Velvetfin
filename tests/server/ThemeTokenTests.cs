using System.Text.Json;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Jellyfin.Plugin.Velvetfin.Web;
using Xunit;

namespace Velvetfin.Tests;

public sealed class ThemeTokenTests
{
    private static readonly (string? Accent, string Rgb, string HoverRgb, bool WhiteForeground)[] PaletteAccents =
    [
        (null, "229 9 20", "247 42 53", true),
        ("#xyzxyz", "229 9 20", "247 42 53", true),
        ("red", "229 9 20", "247 42 53", true),
        ("#000000", "0 0 0", "26 26 26", true),
        ("#ffffff", "255 255 255", "235 235 235", false),
        ("#808080", "128 128 128", "154 154 154", false),
        ("#ff0000", "255 0 0", "255 51 51", false),
        ("#00ff00", "0 255 0", "51 255 51", false),
        ("#0000ff", "0 0 255", "51 51 255", true),
        ("#ff00ff", "255 0 255", "255 51 255", false),
        ("#110011", "17 0 17", "68 0 68", true),
        ("#eeee00", "238 238 0", "255 255 34", false),
    ];

    private static readonly (string? Background, string BaseRgb, string RaisedRgb)[] PaletteBackgrounds =
    [
        (null, "11 12 15", "27 28 34"),
        ("missing", "11 12 15", "27 28 34"),
        ("graphite", "11 12 15", "27 28 34"),
        ("midnight", "8 12 24", "22 29 48"),
        ("oled", "0 0 0", "20 20 23"),
    ];

    public static TheoryData<string?, string?, bool> PaletteCases()
    {
        var cases = new TheoryData<string?, string?, bool>();
        foreach (var (accent, _, _, _) in PaletteAccents)
        {
            foreach (var (background, _, _) in PaletteBackgrounds)
            {
                cases.Add(accent, background, false);
                cases.Add(accent, background, true);
            }
        }

        return cases;
    }

    [Theory(DisplayName = "theme colors, contrast, HSL sectors and clamped geometry")]
    [MemberData(nameof(PaletteCases))]
    public void PaletteTokensKeepTheirConfiguredValues(string? accent, string? background, bool accentPlay)
    {
        var (_, accentRgb, hoverRgb, whiteForeground) = PaletteAccents.Single(item => item.Accent == accent);
        var (_, backgroundRgb, raisedRgb) = PaletteBackgrounds.Single(item => item.Background == background);
        var tokens = ThemeCssBuilder.Tokens(new PluginConfiguration
        {
            AccentColor = accent!,
            Background = background!,
            PlayButton = accentPlay ? "accent" : "white",
            CardTitlesAlways = false,
            CornerRadius = -1,
            GlassBlur = 100,
            Font = "system",
        }).ToDictionary(token => token.Name, token => token.Value);

        Assert.Equal("0px", tokens["--mq-radius"]);
        Assert.Equal("48px", tokens["--mq-blur"]);
        Assert.Equal("0", tokens["--mq-card-titles-idle"]);
        Assert.Equal(accentRgb, tokens["--mq-accent-rgb"]);
        Assert.Equal(hoverRgb, tokens["--mq-accent-hover-rgb"]);
        Assert.Equal(backgroundRgb, tokens["--mq-bg-rgb"]);
        Assert.Equal(raisedRgb, tokens["--mq-raised-rgb"]);
        Assert.Equal(whiteForeground ? "255 255 255" : backgroundRgb, tokens["--mq-on-accent-rgb"]);
        Assert.Equal(accentPlay ? accentRgb : "245 245 247", tokens["--mq-play-bg-rgb"]);
        Assert.Equal(accentPlay && whiteForeground ? "255 255 255" : backgroundRgb, tokens["--mq-play-fg-rgb"]);
    }

    // Independently calculated HSL references exercise both saturation branches,
    // hue wrapping, and all three output channels.
    [Fact(DisplayName = "theme: mixed hue hover #803020")]
    public void HoverMixedHue803020() => AssertHoverColor("#803020", "169 63 42");

    [Fact(DisplayName = "theme: mixed hue hover #803070")]
    public void HoverMixedHue803070() => AssertHoverColor("#803070", "165 62 144");

    [Fact(DisplayName = "theme: mixed hue hover #308020")]
    public void HoverMixedHue308020() => AssertHoverColor("#308020", "63 169 42");

    [Fact(DisplayName = "theme: mixed hue hover #307080")]
    public void HoverMixedHue307080() => AssertHoverColor("#307080", "62 144 165");

    [Fact(DisplayName = "theme: mixed hue hover #203080")]
    public void HoverMixedHue203080() => AssertHoverColor("#203080", "42 63 169");

    [Fact(DisplayName = "theme: mixed hue hover #998066")]
    public void HoverMixedHue998066() => AssertHoverColor("#998066", "173 153 133");

    [Fact(DisplayName = "theme: mixed hue hover #191a0a")]
    public void HoverMixedHue191A0A() => AssertHoverColor("#191a0a", "60 63 24");

    [Fact(DisplayName = "theme: mixed hue hover #708090")]
    public void HoverMixedHue708090() => AssertHoverColor("#708090", "141 154 166");

    // These public token values cover low channels, hue wrapping, and rounding boundaries.
    [Fact(DisplayName = "theme: hover precision #0101ff")]
    public void HoverPrecision0101FF() => AssertHoverColor("#0101ff", "52 52 255");

    [Fact(DisplayName = "theme: hover precision #020001")]
    public void HoverPrecision020001() => AssertHoverColor("#020001", "53 0 27");

    [Fact(DisplayName = "theme: hover precision #030201")]
    public void HoverPrecision030201() => AssertHoverColor("#030201", "41 28 14");

    [Fact(DisplayName = "theme: hover precision #050501")]
    public void HoverPrecision050501() => AssertHoverColor("#050501", "47 48 10");

    [Fact(DisplayName = "theme: hover precision #010505")]
    public void HoverPrecision010505() => AssertHoverColor("#010505", "10 47 48");

    [Fact(DisplayName = "theme: hover precision #4f527d")]
    public void HoverPrecision4F527D() => AssertHoverColor("#4f527d", "99 102 156");

    // Text on an accent fill uses white or the page background, whichever has
    // the higher WCAG contrast. These cases cover the presets, crossover, and low channels.
    [Fact(DisplayName = "theme: higher-contrast foreground #e50914 on graphite")]
    public void ContrastForegroundE50914Graphite() =>
        AssertAccentForeground("#e50914", "graphite", "255 255 255");

    [Fact(DisplayName = "theme: higher-contrast foreground #d6d8de on graphite")]
    public void ContrastForegroundD6D8DEGraphite() =>
        AssertAccentForeground("#d6d8de", "graphite", "11 12 15");

    [Fact(DisplayName = "theme: higher-contrast foreground #0a84ff on graphite")]
    public void ContrastForeground0A84FFGraphite() =>
        AssertAccentForeground("#0a84ff", "graphite", "11 12 15");

    [Fact(DisplayName = "theme: higher-contrast foreground #2ec4b6 on graphite")]
    public void ContrastForeground2EC4B6Graphite() =>
        AssertAccentForeground("#2ec4b6", "graphite", "11 12 15");

    [Fact(DisplayName = "theme: higher-contrast foreground #bf5af2 on graphite")]
    public void ContrastForegroundBF5AF2Graphite() =>
        AssertAccentForeground("#bf5af2", "graphite", "11 12 15");

    [Fact(DisplayName = "theme: higher-contrast foreground #ff8a00 on graphite")]
    public void ContrastForegroundFF8A00Graphite() =>
        AssertAccentForeground("#ff8a00", "graphite", "11 12 15");

    [Fact(DisplayName = "theme: higher-contrast foreground #767676 on graphite")]
    public void ContrastForeground767676Graphite() =>
        AssertAccentForeground("#767676", "graphite", "255 255 255");

    [Fact(DisplayName = "theme: higher-contrast foreground #7a7a7a on graphite")]
    public void ContrastForeground7A7A7AGraphite() =>
        AssertAccentForeground("#7a7a7a", "graphite", "11 12 15");

    [Fact(DisplayName = "theme: higher-contrast foreground #767676 on oled")]
    public void ContrastForeground767676Oled() =>
        AssertAccentForeground("#767676", "oled", "0 0 0");

    [Fact(DisplayName = "theme: higher-contrast foreground #767676 on midnight")]
    public void ContrastForeground767676Midnight() =>
        AssertAccentForeground("#767676", "midnight", "255 255 255");

    [Fact(DisplayName = "theme: higher-contrast foreground #3b71ed on graphite")]
    public void ContrastForeground3B71EDGraphite() =>
        AssertAccentForeground("#3b71ed", "graphite", "11 12 15");

    [Fact(DisplayName = "theme: higher-contrast foreground #000aff on graphite")]
    public void ContrastForeground000AFFGraphite() =>
        AssertAccentForeground("#000aff", "graphite", "255 255 255");

    [Fact(DisplayName = "theme: higher-contrast foreground #ff0a00 on graphite")]
    public void ContrastForegroundFF0A00Graphite() =>
        AssertAccentForeground("#ff0a00", "graphite", "11 12 15");

    [Fact(DisplayName = "theme: higher-contrast foreground #58cb30 on graphite")]
    public void ContrastForeground58CB30Graphite() =>
        AssertAccentForeground("#58cb30", "graphite", "11 12 15");

    [Fact(DisplayName = "theme: higher-contrast foreground #0aff00 on graphite")]
    public void ContrastForeground0AFF00Graphite() =>
        AssertAccentForeground("#0aff00", "graphite", "11 12 15");

    [Fact(DisplayName = "theme: higher-contrast foreground #a4bed3 on graphite")]
    public void ContrastForegroundA4BED3Graphite() =>
        AssertAccentForeground("#a4bed3", "graphite", "11 12 15");

    [Fact(DisplayName = "theme: accent text #e50914 on graphite")]
    public void ContrastAccentTextE50914Graphite() =>
        AssertAccentText("#e50914", "graphite", "238 99 106");

    [Fact(DisplayName = "theme: accent text #e50914 on oled")]
    public void ContrastAccentTextE50914Oled() =>
        AssertAccentText("#e50914", "oled", "237 85 93");

    [Fact(DisplayName = "theme: accent text #e50914 on midnight")]
    public void ContrastAccentTextE50914Midnight() =>
        AssertAccentText("#e50914", "midnight", "239 100 107");

    [Fact(DisplayName = "theme: accent text #d6d8de on graphite")]
    public void ContrastAccentTextD6D8DEGraphite() =>
        AssertAccentText("#d6d8de", "graphite", "214 216 222");

    [Fact(DisplayName = "theme: accent text #0a84ff on graphite")]
    public void ContrastAccentText0A84FFGraphite() =>
        AssertAccentText("#0a84ff", "graphite", "37 146 255");

    [Fact(DisplayName = "theme: accent text #2ec4b6 on graphite")]
    public void ContrastAccentText2EC4B6Graphite() =>
        AssertAccentText("#2ec4b6", "graphite", "46 196 182");

    [Fact(DisplayName = "theme: accent text #bf5af2 on graphite")]
    public void ContrastAccentTextBF5AF2Graphite() =>
        AssertAccentText("#bf5af2", "graphite", "196 104 243");

    [Fact(DisplayName = "theme: accent text #ff8a00 on graphite")]
    public void ContrastAccentTextFF8A00Graphite() =>
        AssertAccentText("#ff8a00", "graphite", "255 138 0");

    [Fact(DisplayName = "theme: accent text #000000 on graphite")]
    public void ContrastAccentText000000Graphite() =>
        AssertAccentText("#000000", "graphite", "145 145 145");

    [Fact(DisplayName = "M-5 golden focus colour #e50914 on graphite")]
    public void GoldenFocusE50914Graphite() =>
        AssertGoldenContrast("#e50914", "graphite", focus: true);

    [Fact(DisplayName = "M-5 golden accent text #e50914 on graphite")]
    public void GoldenAccentTextE50914Graphite() =>
        AssertGoldenContrast("#e50914", "graphite", focus: false);

    [Fact(DisplayName = "M-5 golden focus colour #e50914 on oled")]
    public void GoldenFocusE50914Oled() =>
        AssertGoldenContrast("#e50914", "oled", focus: true);

    [Fact(DisplayName = "M-5 golden accent text #e50914 on oled")]
    public void GoldenAccentTextE50914Oled() =>
        AssertGoldenContrast("#e50914", "oled", focus: false);

    [Fact(DisplayName = "M-5 golden focus colour #0a84ff on graphite")]
    public void GoldenFocus0A84FFGraphite() =>
        AssertGoldenContrast("#0a84ff", "graphite", focus: true);

    [Fact(DisplayName = "M-5 golden accent text #0a84ff on graphite")]
    public void GoldenAccentText0A84FFGraphite() =>
        AssertGoldenContrast("#0a84ff", "graphite", focus: false);

    [Fact(DisplayName = "M-5 golden focus colour #d6d8de on oled")]
    public void GoldenFocusD6D8DEOled() =>
        AssertGoldenContrast("#d6d8de", "oled", focus: true);

    [Fact(DisplayName = "M-5 golden accent text #d6d8de on oled")]
    public void GoldenAccentTextD6D8DEOled() =>
        AssertGoldenContrast("#d6d8de", "oled", focus: false);

    [Fact(DisplayName = "M-5 golden focus colour #010203 on midnight")]
    public void GoldenFocus010203Midnight() =>
        AssertGoldenContrast("#010203", "midnight", focus: true);

    [Fact(DisplayName = "M-5 golden accent text #010203 on midnight")]
    public void GoldenAccentText010203Midnight() =>
        AssertGoldenContrast("#010203", "midnight", focus: false);

    [Fact(DisplayName = "C-02: unsupported light surfaces terminate with white fallback and preserve input arrays: 255 255 255")]
    public void ExtremeFocusFallsBackForWhite() => AssertExtremeFocus(255, 255, 255);

    [Fact(DisplayName = "C-02: unsupported light surfaces terminate with white fallback and preserve input arrays: 254 253 252")]
    public void ExtremeFocusFallsBackForNearWhite() => AssertExtremeFocus(254, 253, 252);

    [Fact(DisplayName = "C-02: unsupported light surfaces terminate with white fallback and preserve input arrays: 250 245 240")]
    public void ExtremeFocusFallsBackForLightAccent() => AssertExtremeFocus(250, 245, 240);

    private static void AssertHoverColor(string accent, string expectedRgb)
    {
        var tokens = ThemeCssBuilder.Tokens(new PluginConfiguration { AccentColor = accent });
        var hover = Assert.Single(tokens, token => token.Name == "--mq-accent-hover-rgb");

        Assert.Equal(expectedRgb, hover.Value);
    }

    private static void AssertAccentForeground(string accent, string background, string expectedRgb)
    {
        var tokens = ThemeCssBuilder.Tokens(new PluginConfiguration
        {
            AccentColor = accent,
            Background = background,
            PlayButton = "accent",
        }).ToDictionary(token => token.Name, token => token.Value);

        Assert.Equal(expectedRgb, tokens["--mq-on-accent-rgb"]);
        Assert.Equal(expectedRgb, tokens["--mq-play-fg-rgb"]);
    }

    private static void AssertAccentText(string accent, string background, string expectedRgb)
    {
        var tokens = ThemeCssBuilder.Tokens(new PluginConfiguration { AccentColor = accent, Background = background });
        var text = Assert.Single(tokens, token => token.Name == "--mq-accent-text-rgb");

        Assert.Equal(expectedRgb, text.Value);
    }

    private static void AssertGoldenContrast(string accent, string background, bool focus)
    {
        using var golden = File.OpenRead(Path.Combine(AppContext.BaseDirectory, "focus-contrast-golden.json"));
        var vectors = JsonSerializer.Deserialize<GoldenContrastVector[]>(golden, PublicConfig.JsonOptions);
        if (vectors is not { Length: 5 })
        {
            throw new InvalidDataException("Expected the five shared contrast vectors covered by these tests.");
        }

        var vector = Assert.Single(vectors, item => item.Accent == accent && item.Background == background);
        var tokens = ThemeCssBuilder.Tokens(new PluginConfiguration { AccentColor = vector.Accent, Background = vector.Background });
        var tokenName = focus ? "--mq-focus-rgb" : "--mq-accent-text-rgb";
        var token = Assert.Single(tokens, item => item.Name == tokenName);

        Assert.Equal(focus ? vector.FocusRgb : vector.AccentTextRgb, token.Value);
    }

    private static void AssertExtremeFocus(int red, int green, int blue)
    {
        var accent = new[] { red, green, blue };
        var sample = Assert.Single(FocusContrastRobustnessCases.Probe(), item => item.Accent.SequenceEqual(accent));

        Assert.Equal(new[] { 255, 255, 255 }, sample.Focus);
        Assert.True(sample.InputsUnchanged);
    }

    private sealed record GoldenContrastVector(string Accent, string Background, string FocusRgb, string AccentTextRgb);
}
