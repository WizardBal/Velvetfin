using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebStartupTests
{
    [Fact(DisplayName = "tags inside <head>")]
    public Task VelvetfinTagsAreInsideTheNativeHead() => WithNativeHostAsync(async fixture =>
    {
        var (html, version) = await ReadVersionedIndexAsync(fixture.Client);
        var originalClose = fixture.NativeIndex.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
        var originalOpen = fixture.NativeIndex.IndexOf("<head>", StringComparison.OrdinalIgnoreCase);
        Assert.True(originalOpen >= 0 && originalClose > originalOpen);
        var suffix = fixture.NativeIndex[originalClose..];
        Assert.StartsWith(fixture.NativeIndex[..originalClose], html, StringComparison.Ordinal);
        Assert.EndsWith(suffix, html, StringComparison.Ordinal);
        var inserted = html[originalClose..^suffix.Length];

        Assert.StartsWith("\n<!-- Velvetfin -->\n", inserted, StringComparison.Ordinal);
        Assert.Contains($"href=\"velvetfin/theme.css?v={version}\"", inserted, StringComparison.Ordinal);
        Assert.Contains($"data-href=\"velvetfin/dashboard.css?v={version}\"", inserted, StringComparison.Ordinal);
        Assert.Contains($"href=\"velvetfin/home.css?v={version}\"", inserted, StringComparison.Ordinal);
        Assert.Contains("id=\"velvetfin-config\"", inserted, StringComparison.Ordinal);
        Assert.Contains($"src=\"velvetfin/boot.js?v={version}\"", inserted, StringComparison.Ordinal);
        Assert.Contains($"src=\"velvetfin/velvetfin.js?v={version}\"", inserted, StringComparison.Ordinal);
        Assert.DoesNotContain("</head>", inserted, StringComparison.OrdinalIgnoreCase);
    });

    [Fact(DisplayName = "index no-cache")]
    public Task InjectedIndexRequiresRevalidation() => WithNativeHostAsync(async fixture =>
    {
        using var response = await fixture.Client.GetAsync("/web/");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
        Assert.Contains("<!-- Velvetfin -->", await response.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        Assert.Equal("no-cache", Assert.Single(response.Headers.NonValidated["Cache-Control"]));
        Assert.True(response.Headers.CacheControl?.NoCache);
    });

    [Fact(DisplayName = "private settings not in the public page")]
    public Task PrivateSettingsStayOutOfThePublicIndex() => WithNativeHostAsync(async fixture =>
    {
        var configuration = new PluginConfiguration
        {
            HeroCollection = "PrivateCollectionMarker",
            HeroTag = "PrivateHeroTagMarker",
            DefaultHiddenLibraries = "04aa0000000000000000000000000001",
            ExcludedLibraries = "05bb0000000000000000000000000002",
            EnglishLogosSkipLibraries = "06cc0000000000000000000000000003",
        };
        fixture.Plugin.UpdateConfiguration(configuration);
        Assert.Same(configuration, fixture.Plugin.Configuration);

        var (html, _) = await ReadVersionedIndexAsync(fixture.Client);

        using var json = JsonDocument.Parse(WebCompatibilityFallbackTests.ReadInlineConfiguration(html));
        foreach (var field in new[] { "heroCollection", "heroTag", "defaultHidden", "defaultHiddenLibraries", "excludedLibraries", "englishLogosSkipLibraries" })
        {
            Assert.False(json.RootElement.TryGetProperty(field, out _));
            Assert.DoesNotContain($"\"{field}\"", html, StringComparison.OrdinalIgnoreCase);
        }

        foreach (var value in new[] { configuration.HeroCollection, configuration.HeroTag, configuration.DefaultHiddenLibraries,
            configuration.ExcludedLibraries, configuration.EnglishLogosSkipLibraries })
        {
            Assert.DoesNotContain(value, html, StringComparison.Ordinal);
        }
    });

    [Fact(DisplayName = "public config: every row, no Top 10")]
    public Task DefaultPublicConfigIncludesEverySupportedRowWithoutTopTen() => WithNativeHostAsync(async fixture =>
    {
        var (html, _) = await ReadVersionedIndexAsync(fixture.Client);
        using var config = JsonDocument.Parse(WebCompatibilityFallbackTests.ReadInlineConfiguration(html));

        var rows = config.RootElement.GetProperty("rows").EnumerateArray().Select(row => row.GetString()).ToArray();

        Assert.Equal(new[] { "continue", "services", "latestMovies", "latestShows", "recent", "because", "mylist", "rewatch", "gems",
            "decades", "genres", "libraries" }, rows);
        Assert.Equal(PluginConfiguration.AllRows, rows);
        Assert.DoesNotContain("top10", rows);
    });

    [Fact(DisplayName = "public config: service style, look defaults, per-person look allowed")]
    public Task PublicConfigPublishesKnownDefaultLookAndServiceValues() => WithNativeHostAsync(async fixture =>
    {
        var (html, _) = await ReadVersionedIndexAsync(fixture.Client);
        using var inline = JsonDocument.Parse(WebCompatibilityFallbackTests.ReadInlineConfiguration(html));
        var config = inline.RootElement;
        string[] fields = ["theme", "home", "homeReads", "userThemeOptOut", "userHomeOptOut", "userLook", "heroSource", "heroCount", "heroSeconds",
            "rows", "serviceStyle", "ranges", "heroChoices", "look"];

        Assert.Equal(fields.Order(StringComparer.Ordinal), config.EnumerateObject().Select(property => property.Name).Order(StringComparer.Ordinal));
        Assert.True(config.GetProperty("theme").GetBoolean());
        Assert.True(config.GetProperty("home").GetBoolean());
        Assert.True(config.GetProperty("homeReads").GetBoolean());
        Assert.True(config.GetProperty("userThemeOptOut").GetBoolean());
        Assert.True(config.GetProperty("userHomeOptOut").GetBoolean());
        Assert.True(config.GetProperty("userLook").GetBoolean());
        Assert.Equal("tiles", config.GetProperty("serviceStyle").GetString());
        Assert.Equal("random", config.GetProperty("heroSource").GetString());
        Assert.Equal(7, config.GetProperty("heroCount").GetInt32());
        Assert.Equal(9, config.GetProperty("heroSeconds").GetInt32());
        Assert.Equal(JsonValueKind.Object, config.GetProperty("ranges").ValueKind);
        Assert.Equal(JsonValueKind.Array, config.GetProperty("heroChoices").ValueKind);
        var expectedLook = JsonSerializer.SerializeToElement(new { accent = "#e50914", background = "graphite", play = "white", radius = 14, blur = 24 });
        Assert.True(JsonElement.DeepEquals(expectedLook, config.GetProperty("look")));
    });

    [Theory(DisplayName = "route CSS starts without a fetchable href and shares the shipped asset version")]
    [InlineData("dashboard")]
    [InlineData("details")]
    public Task RouteLinkDefersItsVersionedUrl(string route) => WithNativeHostAsync(async fixture =>
    {
        var (html, version) = await ReadVersionedIndexAsync(fixture.Client);

        var link = Assert.Single(Regex.Matches(html, $"<link\\b[^>]*\\bid=\"velvetfin-{route}\"[^>]*>").Cast<Match>());
        Assert.Equal($"<link rel=\"stylesheet\" id=\"velvetfin-{route}\" data-href=\"velvetfin/{route}.css?v={version}\" disabled>", link.Value);
    });

    [Fact(DisplayName = "F14 dashboard serves the single embedded production stylesheet")]
    public Task DashboardStylesheetMatchesItsEmbeddedProductionBytes() => WithNativeHostAsync(async fixture =>
    {
        using var response = await fixture.Client.GetAsync("/web/velvetfin/dashboard.css");
        var body = await response.Content.ReadAsByteArrayAsync();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/css", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(await WebCompatibilityFallbackTests.EmbeddedBytesAsync("dashboard.css"), body);
        Assert.Contains("html.mq-admin", Encoding.UTF8.GetString(body), StringComparison.Ordinal);
    });

    [Fact(DisplayName = "VF-0057 stylesheet bytes place font and tokens only in home.css")]
    public Task OnlyNativeHomeStylesheetOwnsFontAndTokens() => WithNativeHostAsync(async fixture =>
    {
        var home = await fixture.Client.GetStringAsync("/web/velvetfin/home.css");
        var theme = await fixture.Client.GetStringAsync("/web/velvetfin/theme.css");

        Assert.Contains("@font-face", home, StringComparison.Ordinal);
        Assert.Contains("--mq-accent-rgb: 229 9 20;", home, StringComparison.Ordinal);
        Assert.DoesNotContain("@font-face", theme, StringComparison.Ordinal);
        Assert.DoesNotContain("--mq-accent-rgb:", theme, StringComparison.Ordinal);
    });

    [Theory(DisplayName = "native versioned asset")]
    [InlineData("theme.css", "text/css")]
    [InlineData("home.css", "text/css")]
    [InlineData("dashboard.css", "text/css")]
    [InlineData("details.css", "text/css")]
    [InlineData("sidebar.css", "text/css")]
    [InlineData("boot.js", "text/javascript")]
    [InlineData("customize.js", "text/javascript")]
    [InlineData("details.js", "text/javascript")]
    [InlineData("repairs.js", "text/javascript")]
    [InlineData("browse.js", "text/javascript")]
    [InlineData("services.js", "text/javascript")]
    [InlineData("preview.js", "text/javascript")]
    [InlineData("sidebar.js", "text/javascript")]
    [InlineData("velvetfin.js", "text/javascript")]
    [InlineData("inter.woff2", "font/woff2")]
    public Task NativeVersionedAssetResponse(string asset, string mediaType) => WithNativeHostAsync(async fixture =>
    {
        var (_, version) = await ReadVersionedIndexAsync(fixture.Client);
        using var response = await fixture.Client.GetAsync($"/web/velvetfin/{asset}?v={version}");
        var bytes = await response.Content.ReadAsByteArrayAsync();

        AssertNativeRepresentationHeaders(response, mediaType, $"\"mq-{version}\"", ImmutableCacheControl, varies: mediaType != "font/woff2");
        Assert.True(bytes.Length > 100);
        Assert.Equal(bytes.LongLength, response.Content.Headers.ContentLength);
        Assert.Empty(response.Content.Headers.ContentEncoding);

        if (asset == "home.css")
        {
            var home = Encoding.UTF8.GetString(bytes);
            var core = Encoding.UTF8.GetString(await WebCompatibilityFallbackTests.EmbeddedBytesAsync("home.css"));
            Assert.EndsWith(core, home, StringComparison.Ordinal);
            Assert.Contains("--mq-accent-rgb: 229 9 20;", home, StringComparison.Ordinal);
        }
        else
        {
            var resource = asset == "theme.css" ? "theme-core.css" : asset;
            Assert.Equal(await WebCompatibilityFallbackTests.EmbeddedBytesAsync(resource), bytes);
        }
    });

    private static async Task<(string Html, string Version)> ReadVersionedIndexAsync(HttpClient client, string path = "/web/")
    {
        using var response = await client.GetAsync(path);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
        var html = await response.Content.ReadAsStringAsync();
        return (html, WebCompatibilityFallbackTests.ReadInjectedVersion(html));
    }
}
