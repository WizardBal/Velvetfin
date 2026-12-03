using System.Reflection;
using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;
using System.Text.Json;
using System.Xml.Linq;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Jellyfin.Plugin.Velvetfin.Web;
using Xunit;

namespace Velvetfin.Tests;

public sealed class ConfigurationDefaultsTests
{
    [Fact(DisplayName = "VF-0371 production assembly has no HttpClient or IHttpClientFactory reference")]
    public void ProductionAssemblyHasNoHttpClientTypeReferences()
    {
        using var assembly = File.OpenRead(typeof(PluginConfiguration).Assembly.Location);
        using var image = new PEReader(assembly);
        var metadata = image.GetMetadataReader();

        Assert.DoesNotContain(metadata.TypeReferences.Select(metadata.GetTypeReference), type =>
            metadata.StringComparer.Equals(type.Namespace, "System.Net.Http"));
    }

    [Fact(DisplayName = "both theme colour checks reject trailing newlines")]
    public void AccentValidationRejectsTrailingNewlinesInCssAndPublicSettings()
    {
        var invalid = new PluginConfiguration { AccentColor = "#123456\n" };
        var token = Assert.Single(ThemeCssBuilder.Tokens(invalid), token => token.Name == "--mq-accent-rgb");

        Assert.Equal("229 9 20", token.Value);
        Assert.Equal("#e50914", PublicConfig.From(invalid).Look.Accent);
    }

    [Fact(DisplayName = "M-8 Jellyfin plugin keeps its public CLR identity")]
    public void PluginEntryPointKeepsItsPublicClrIdentity()
    {
        using var assembly = File.OpenRead(typeof(PluginConfiguration).Assembly.Location);
        using var image = new PEReader(assembly);
        var metadata = image.GetMetadataReader();
        var entryPoint = Assert.Single(metadata.TypeDefinitions.Select(metadata.GetTypeDefinition), type =>
            metadata.StringComparer.Equals(type.Namespace, "Jellyfin.Plugin.Velvetfin") &&
            metadata.StringComparer.Equals(type.Name, "Plugin"));

        Assert.Equal(TypeAttributes.Public, entryPoint.Attributes & TypeAttributes.VisibilityMask);
    }

    [Fact(DisplayName = "fresh install: service tiles, every row, current settings version")]
    public void FreshInstallUsesTheCurrentDefaults()
    {
        var configuration = new PluginConfiguration();

        Assert.Equal("tiles", configuration.ServiceStyle);
        Assert.Equal(string.Join(',', PluginConfiguration.AllRows), configuration.Rows);
        Assert.Equal(PluginConfiguration.CurrentVersion, configuration.ConfigVersion);
    }

    [Fact(DisplayName = "domain: dashboard defaults remain usable on a fresh install")]
    public void DomainDashboardDefaultsAreUsable()
    {
        var defaults = new PluginConfiguration();

        Assert.True(defaults.AllowUserLook);
        Assert.Equal("#e50914", defaults.AccentColor);
        Assert.Equal("graphite", defaults.Background);
        Assert.Equal("white", defaults.PlayButton);
        Assert.True(defaults.CardTitlesAlways);
        Assert.Equal("inter", defaults.Font);
        Assert.True(defaults.HomeEnabled);
        Assert.True(defaults.AllowUserHomeOptOut);
        Assert.Equal("random", defaults.HeroSource);
        Assert.Equal(string.Empty, defaults.HeroTag);
        Assert.Equal(string.Empty, defaults.DefaultHiddenLibraries);
        Assert.Equal("tiles", defaults.ServiceStyle);
    }

    [Fact(DisplayName = "domain: fresh settings use the current schema and permit theme opt-out without excluded libraries")]
    public void DomainFreshSettingsKeepCurrentSchemaAndOptOut()
    {
        var defaults = new PluginConfiguration();

        Assert.Equal(PluginConfiguration.CurrentVersion, defaults.ConfigVersion);
        Assert.True(defaults.AllowUserThemeOptOut);
        Assert.Equal(string.Empty, defaults.EnglishLogosSkipLibraries);
        Assert.Equal(string.Empty, defaults.ExcludedLibraries);
    }

    [Fact(DisplayName = "domain: retained genre-row serialization omits only an unset count")]
    public void DomainGenreRowCountSurvivesXmlRoundTrip()
    {
        var xml = new FakeXml();
        (PluginConfiguration Settings, string? SerializedCount, int RestoredCount)[] cases =
        [
            (new PluginConfiguration(), null, -1),
            (new PluginConfiguration { GenreRowCount = 0 }, "0", 0),
            (new PluginConfiguration { GenreRowCount = 7 }, "7", 7),
        ];
        foreach (var (settings, serializedCount, restoredCount) in cases)
        {
            using var stream = new MemoryStream();
            xml.SerializeToStream(settings, stream);
            stream.Position = 0;
            var root = XDocument.Load(stream).Root;
            Assert.NotNull(root);
            Assert.Equal(serializedCount, root.Element(nameof(PluginConfiguration.GenreRowCount))?.Value);

            stream.Position = 0;
            var restored = Assert.IsType<PluginConfiguration>(xml.DeserializeFromStream(typeof(PluginConfiguration), stream));
            Assert.Equal(restoredCount, restored.GenreRowCount);
            Assert.Equal(serializedCount is not null, settings.ShouldSerializeGenreRowCount());
        }
    }

    [Fact(DisplayName = "domain: featured choices have their published labels and watched policy")]
    public void DomainFeaturedChoicesKeepOrderLabelsAndWatchPolicy()
    {
        HeroChoice[] expected =
        [
            new("auto", "Balanced mix", false),
            new("latest", "Newly added", true),
            new("favorites", "My List", false),
            new("random", "Surprise me", true),
            new("collection", "Featured collection", false),
            new("tag", "Featured tag", false),
        ];

        Assert.Equal<HeroChoice>(expected, SettingsSchema.HeroChoices);
    }

    [Fact(DisplayName = "M-8 injected public settings carry the complete shared schema")]
    public void InjectedPublicSettingsKeepTheWholeSchema()
    {
        var options = PublicConfig.JsonOptions;
        var published = JsonSerializer.SerializeToElement(PublicConfig.From(new PluginConfiguration()), options);

        Assert.True(JsonElement.DeepEquals(published.GetProperty("ranges"), JsonSerializer.SerializeToElement(SettingsSchema.Ranges, options)));
        Assert.True(JsonElement.DeepEquals(published.GetProperty("heroChoices"), JsonSerializer.SerializeToElement(SettingsSchema.HeroChoices, options)));
    }

    [Fact(DisplayName = "VF-0473 shared published Featured choices describe Balanced mix and Newly added accurately")]
    public void PublishedFeaturedChoicesDescribeWatchHistoryFiltering()
    {
        var choices = PublishWithAbsentSettings().GetProperty("heroChoices");
        var balanced = Assert.Single(choices.EnumerateArray(), choice => choice.GetProperty("key").GetString() == "auto");
        var added = Assert.Single(choices.EnumerateArray(), choice => choice.GetProperty("key").GetString() == "latest");

        Assert.Equal("Balanced mix", balanced.GetProperty("label").GetString());
        Assert.False(balanced.GetProperty("unwatchedOnly").GetBoolean());
        Assert.Equal("Newly added", added.GetProperty("label").GetString());
        Assert.True(added.GetProperty("unwatchedOnly").GetBoolean());
    }

    [Fact(DisplayName = "public configuration omits the unused plugin version and handles nullable persisted fields")]
    public void PublishedConfigurationHandlesNullSettingsWithoutRevealingVersion()
    {
        var published = PublishWithAbsentSettings();
        var look = published.GetProperty("look");

        Assert.False(published.TryGetProperty("version", out _));
        Assert.Equal("random", published.GetProperty("heroSource").GetString());
        Assert.Empty(published.GetProperty("rows").EnumerateArray());
        Assert.Equal("tiles", published.GetProperty("serviceStyle").GetString());
        Assert.Equal("graphite", look.GetProperty("background").GetString());
        Assert.Equal("#e50914", look.GetProperty("accent").GetString());
        Assert.Equal("white", look.GetProperty("play").GetString());
    }

    [Theory(DisplayName = "public configuration normalizes service/background choices without exposing the version")]
    [InlineData("bar", "graphite", "bar", "graphite")]
    [InlineData("bar", "midnight", "bar", "midnight")]
    [InlineData("bar", "oled", "bar", "oled")]
    [InlineData("bar", "bad", "bar", "graphite")]
    [InlineData("tiles", "graphite", "tiles", "graphite")]
    [InlineData("tiles", "midnight", "tiles", "midnight")]
    [InlineData("tiles", "oled", "tiles", "oled")]
    [InlineData("tiles", "bad", "tiles", "graphite")]
    [InlineData("rows", "graphite", "rows", "graphite")]
    [InlineData("rows", "midnight", "rows", "midnight")]
    [InlineData("rows", "oled", "rows", "oled")]
    [InlineData("rows", "bad", "rows", "graphite")]
    [InlineData("off", "graphite", "off", "graphite")]
    [InlineData("off", "midnight", "off", "midnight")]
    [InlineData("off", "oled", "off", "oled")]
    [InlineData("off", "bad", "off", "graphite")]
    [InlineData("bad", "graphite", "tiles", "graphite")]
    [InlineData("bad", "midnight", "tiles", "midnight")]
    [InlineData("bad", "oled", "tiles", "oled")]
    [InlineData("bad", "bad", "tiles", "graphite")]
    public void PublishedServiceAndBackgroundUseCanonicalChoices(
        string serviceStyle, string background, string expectedServiceStyle, string expectedBackground)
    {
        var published = JsonSerializer.SerializeToElement(PublicConfig.From(new PluginConfiguration
        {
            ServiceStyle = serviceStyle,
            Background = background,
            PlayButton = "accent",
            AccentColor = "#ffffff",
            HeroSource = "  ",
        }), PublicConfig.JsonOptions);
        var look = published.GetProperty("look");

        Assert.False(published.TryGetProperty("version", out _));
        Assert.Equal(expectedServiceStyle, published.GetProperty("serviceStyle").GetString());
        Assert.Equal(expectedBackground, look.GetProperty("background").GetString());
        Assert.Equal("accent", look.GetProperty("play").GetString());
        Assert.Equal("#ffffff", look.GetProperty("accent").GetString());
        Assert.Equal("random", published.GetProperty("heroSource").GetString());
    }

    [Fact(DisplayName = "M-8 injected public appearance uses the lowercase wire contract")]
    public void PublishedAppearanceUsesCanonicalLowercase()
    {
        var mixed = JsonSerializer.SerializeToElement(PublicConfig.From(new PluginConfiguration
        {
            ServiceStyle = "TiLeS",
            Background = "MiDnIgHt",
            AccentColor = "#00AaB0",
        }), PublicConfig.JsonOptions);
        var mixedLook = mixed.GetProperty("look");

        Assert.Equal("tiles", mixed.GetProperty("serviceStyle").GetString());
        Assert.Equal("midnight", mixedLook.GetProperty("background").GetString());
        Assert.Equal("#00aab0", mixedLook.GetProperty("accent").GetString());

        var padded = JsonSerializer.SerializeToElement(PublicConfig.From(new PluginConfiguration
        {
            ServiceStyle = " tiles",
            Background = "midnight ",
            AccentColor = "#00AaB0\n",
        }), PublicConfig.JsonOptions);
        var paddedLook = padded.GetProperty("look");

        Assert.Equal("tiles", padded.GetProperty("serviceStyle").GetString());
        Assert.Equal("graphite", paddedLook.GetProperty("background").GetString());
        Assert.Equal("#e50914", paddedLook.GetProperty("accent").GetString());
    }

    [Fact(DisplayName = "public settings: construction defaults")]
    public void PublicSettingsAndLookUseConstructionDefaults()
    {
        var settings = new PublicConfig();
        var look = new PublicConfig.LookDefaults();

        Assert.Equal("random", settings.HeroSource);
        Assert.Equal("tiles", settings.ServiceStyle);
        Assert.Equal("#e50914", look.Accent);
        Assert.Equal("graphite", look.Background);
        Assert.Equal("white", look.Play);
    }

    [Fact(DisplayName = "public settings: normalized choices and trimmed valid rows")]
    public void PublicSettingsNormalizeChoicesAndKeepOnlyValidRows()
    {
        var settings = PublicConfig.From(new PluginConfiguration
        {
            HeroSource = "collections",
            Rows = " continue, ,latest,invalid ",
            ServiceStyle = "OFF",
            Background = "MIDNIGHT",
            PlayButton = "ACCENT",
            AccentColor = "#AABBCC",
        });

        Assert.Equal("collections", settings.HeroSource);
        Assert.Equal("off", settings.ServiceStyle);
        Assert.Equal("midnight", settings.Look.Background);
        Assert.Equal("accent", settings.Look.Play);
        Assert.Equal("#aabbcc", settings.Look.Accent);
        Assert.Equal("continue", Assert.Single(settings.Rows));
    }

    [Fact(DisplayName = "public settings: invalid and disabled choices use safe defaults")]
    public void PublicSettingsUseDefaultsForInvalidAndDisabledChoices()
    {
        var settings = PublicConfig.From(new PluginConfiguration
        {
            HeroSource = "  ",
            ServiceStyle = "invalid",
            Background = "invalid",
            PlayButton = "white",
            AccentColor = "invalid",
        });

        Assert.Equal("random", settings.HeroSource);
        Assert.Equal("tiles", settings.ServiceStyle);
        Assert.Equal("graphite", settings.Look.Background);
        Assert.Equal("white", settings.Look.Play);
        Assert.Equal("#e50914", settings.Look.Accent);
    }

    [Fact(DisplayName = "public settings: service style tiles")]
    public void PublicSettingsKeepTilesServiceStyle() =>
        Assert.Equal("tiles", PublicConfig.From(new PluginConfiguration { ServiceStyle = "tiles" }).ServiceStyle);

    [Fact(DisplayName = "public settings: service style rows")]
    public void PublicSettingsKeepRowsServiceStyle() =>
        Assert.Equal("rows", PublicConfig.From(new PluginConfiguration { ServiceStyle = "rows" }).ServiceStyle);

    [Fact(DisplayName = "public settings: service style bar")]
    public void PublicSettingsKeepBarServiceStyle() =>
        Assert.Equal("bar", PublicConfig.From(new PluginConfiguration { ServiceStyle = "bar" }).ServiceStyle);

    [Fact(DisplayName = "public settings: service style off")]
    public void PublicSettingsKeepOffServiceStyle() =>
        Assert.Equal("off", PublicConfig.From(new PluginConfiguration { ServiceStyle = "off" }).ServiceStyle);

    [Fact(DisplayName = "public settings: absent values and empty play choice")]
    public void PublicSettingsUseDefaultsForAbsentValuesAndEmptyPlayChoice()
    {
        var settings = PublicConfig.From(new PluginConfiguration
        {
            Rows = null!,
            ServiceStyle = null!,
            Background = null!,
            AccentColor = null!,
            PlayButton = "",
        });

        Assert.Empty(settings.Rows);
        Assert.Equal("tiles", settings.ServiceStyle);
        Assert.Equal("graphite", settings.Look.Background);
        Assert.Equal("#e50914", settings.Look.Accent);
        Assert.Equal("white", settings.Look.Play);
    }

    [Fact(DisplayName = "public settings: OLED background remains selectable")]
    public void PublicSettingsKeepOledBackground() =>
        Assert.Equal("oled", PublicConfig.From(new PluginConfiguration { Background = "OLED" }).Look.Background);

    [Fact(DisplayName = "public settings: rows preserve order and duplicates while trimming")]
    public void PublicSettingsTrimRowsAndPreserveOrderAndDuplicates()
    {
        var settings = PublicConfig.From(new PluginConfiguration { Rows = " latestMovies, continue,,latestMovies " });

        Assert.Equal(new[] { "latestMovies", "continue", "latestMovies" }, settings.Rows);
    }

    [Fact(DisplayName = "M-8 generated CSS and public settings enforce the same accent format")]
    public void GeneratedCssAndPublicSettingsEnforceTheSameAccentFormat()
    {
        AssertAccent("#00AaB0", "#00aab0", "0 170 176");
        AssertAccent(null);
        AssertAccent("#00AaB");
        AssertAccent("#00AaB00");
        AssertAccent("000AaB0");
        AssertAccent("#00AaG0");
        AssertAccent("#00Aa\uFF220");
        AssertAccent("#00 A0B");
        AssertAccent("#00AaB0 ");

        static void AssertAccent(string? accent, string expectedAccent = "#e50914", string expectedRgb = "229 9 20")
        {
            var config = new PluginConfiguration { AccentColor = accent! };

            Assert.Equal(expectedAccent, PublicConfig.From(config).Look.Accent);
            var css = ThemeCssBuilder.Build(config, string.Empty, includeFont: false);
            var declaration = Assert.Single(css.Split('\n'), line => line.TrimStart().StartsWith("--mq-accent-rgb:", StringComparison.Ordinal));
            Assert.Equal($"--mq-accent-rgb: {expectedRgb};", declaration.Trim());
        }
    }

    [Fact(DisplayName = "M-8 public look keeps its nested CLR type")]
    public void PublishedLookKeepsItsPublicNestedType()
    {
        var lookProperty = typeof(PublicConfig).GetProperty("Look");

        Assert.NotNull(lookProperty);
        Assert.Equal("Jellyfin.Plugin.Velvetfin.Web.PublicConfig+LookDefaults", lookProperty.PropertyType.FullName);
        Assert.True(lookProperty.PropertyType.IsNestedPublic);
        Assert.True(lookProperty.GetMethod is { IsPublic: true });
        Assert.True(lookProperty.SetMethod is { IsPublic: true });
    }

    [Fact(DisplayName = "M-8 theme CSS building requires a configuration")]
    public void BuildRejectsNullConfiguration()
    {
        Assert.Throws<ArgumentNullException>("config", () => ThemeCssBuilder.Build(null!, string.Empty, includeFont: true));
    }

    [Fact(DisplayName = "M-8 theme tokens require a configuration when enumerated")]
    public void TokensRejectNullConfigurationOnEnumeration()
    {
        var tokens = ThemeCssBuilder.Tokens(null!);

        Assert.Throws<ArgumentNullException>("config", () => tokens.ToArray());
    }

    [Fact(DisplayName = "M-8 public settings require a configuration")]
    public void PublicConfigRejectsNullConfiguration()
    {
        Assert.Throws<ArgumentNullException>("c", () => PublicConfig.From(null!));
    }

    private static JsonElement PublishWithAbsentSettings() => JsonSerializer.SerializeToElement(PublicConfig.From(new PluginConfiguration
    {
        Rows = null!,
        ServiceStyle = null!,
        Background = null!,
        AccentColor = null!,
        PlayButton = null!,
        HeroSource = null!,
    }), PublicConfig.JsonOptions);
}
