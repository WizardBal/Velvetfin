using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebCompatibilityFallbackTests
{
    private const string ThemeStylePath = "/web/velvetfin/theme.css";
    private const string HomeStylePath = "/web/velvetfin/home.css";

    [Fact(DisplayName = "web mutation: unchanged settings reuse built assets")]
    public Task UnchangedSettingsReuseTheSameBuiltAssets() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var owner = Assert.IsType<Plugin>(Plugin.Instance);
        var first = await fixture.ReadOwnedWireAsync(HomeStylePath);
        AssertGet(first, StyleSheetType);
        var built = fixture.ReadCacheEntry("GetBuilt", owner);

        var second = await fixture.ReadOwnedWireAsync(HomeStylePath);

        AssertGet(second, StyleSheetType);
        Assert.Equal(first.Body, second.Body);
        Assert.Equal(first.Response.Headers.ETag.ToString(), second.Response.Headers.ETag.ToString());
        Assert.Same(built, fixture.ReadCacheEntry("GetBuilt", owner));
    });

    [Fact(DisplayName = "web mutation: embedded resources are reused from cache")]
    public Task EmbeddedBootResourceReusesTheSameCachedPayload() => WithSupportedWireFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        var boot = fixture.ReadCacheEntry("ReadResource", "Velvetfin.boot.js", JavaScriptType, true);

        await fixture.AssertOwnsBootAsync();

        Assert.Same(boot, fixture.ReadCacheEntry("ReadResource", "Velvetfin.boot.js", JavaScriptType, true));
    });

    [Fact(DisplayName = "web mutation: injected index is HTML and terminates the pipeline")]
    public Task InjectedHtmlCompletesWithoutNativeFallback() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var original = await File.ReadAllTextAsync(fixture.IndexFilePath);
        var index = await fixture.ReadOwnedWireAsync(IndexPath);

        AssertGet(index, HtmlType);
        var html = Encoding.UTF8.GetString(index.Body);
        AssertNativeIndexPreserved(original, html);
        Assert.Contains("id=\"velvetfin-config\"", html, StringComparison.Ordinal);
    });

    [Fact(DisplayName = "web mutation: theme-only configuration injects both required styles into native index")]
    public Task ThemeOnlyIndexIncludesBothRequiredStylesheets() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var original = await File.ReadAllTextAsync(fixture.IndexFilePath);
        var config = Assert.IsType<Plugin>(Plugin.Instance).Configuration;
        Assert.True(config.ThemeEnabled);
        Assert.False(config.HomeEnabled);

        var (index, version) = await ReadVersionedIndexAsync(fixture);

        var html = Encoding.UTF8.GetString(index.Body);
        AssertNativeIndexPreserved(original, html);
        Assert.Contains($"id=\"velvetfin-theme\" href=\"velvetfin/theme.css?v={version}\"", html, StringComparison.Ordinal);
        Assert.Contains($"id=\"velvetfin-home\" href=\"velvetfin/home.css?v={version}\"", html, StringComparison.Ordinal);
    });

    [Fact(DisplayName = "web mutation: index references versioned home stylesheet and both scripts")]
    public Task StylesheetAndBothScriptsShareTheInjectedVersion() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var (index, version) = await ReadVersionedIndexAsync(fixture);
        var html = Encoding.UTF8.GetString(index.Body);

        Assert.Contains($"href=\"velvetfin/home.css?v={version}\"", html, StringComparison.Ordinal);
        Assert.Contains($"src=\"velvetfin/boot.js?v={version}\"", html, StringComparison.Ordinal);
        Assert.Contains($"src=\"velvetfin/velvetfin.js?v={version}\"", html, StringComparison.Ordinal);
        foreach (var path in new[] { HomeStylePath, BootPath, ClientScriptPath })
        {
            var asset = await fixture.ReadOwnedWireAsync(path, version: version);
            AssertGet(asset, path == HomeStylePath ? StyleSheetType : JavaScriptType);
            Assert.Equal(ImmutableCache, asset.Response.Headers.CacheControl.ToString());
            Assert.Equal($"\"mq-{version}\"", asset.Response.Headers.ETag.ToString());
        }
    });

    [Fact(DisplayName = "web mutation: font and generated tokens are emitted only in the always-loaded home stylesheet")]
    public Task FontAndGeneratedTokensAppearOnlyInHomeStylesheet() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var theme = await fixture.ReadOwnedWireAsync(ThemeStylePath);
        var home = await fixture.ReadOwnedWireAsync(HomeStylePath);

        AssertGet(theme, StyleSheetType);
        AssertGet(home, StyleSheetType);
        var themeCss = Encoding.UTF8.GetString(theme.Body);
        var homeCss = Encoding.UTF8.GetString(home.Body);
        Assert.DoesNotContain("@font-face", themeCss, StringComparison.Ordinal);
        Assert.DoesNotContain("--mq-accent-rgb:", themeCss, StringComparison.Ordinal);
        Assert.Contains("@font-face", homeCss, StringComparison.Ordinal);
        Assert.Contains("--mq-accent-rgb: 229 9 20;", homeCss, StringComparison.Ordinal);
    });

    [Fact(DisplayName = "web mutation: asset version covers the Brotli profile, stylesheets, configuration and bundled assets")]
    public Task AssetVersionIsDigestOfAllActualDeliveredBytes() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var (index, version) = await ReadVersionedIndexAsync(fixture);
        var theme = await fixture.ReadOwnedWireAsync(ThemeStylePath);
        var home = await fixture.ReadOwnedWireAsync(HomeStylePath);
        AssertGet(theme, StyleSheetType);
        AssertGet(home, StyleSheetType);
        var inline = ReadInlineConfiguration(Encoding.UTF8.GetString(index.Body));
        using var digest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        digest.AppendData(new byte[] { 6 });
        digest.AppendData(theme.Body);
        digest.AppendData(home.Body);
        digest.AppendData(Encoding.UTF8.GetBytes(inline));
        foreach (var (file, contentType) in new[]
        {
            ("dashboard.css", StyleSheetType), ("details.css", StyleSheetType), ("browse.css", StyleSheetType), ("customize.css", StyleSheetType), ("sidebar.css", StyleSheetType), ("boot.js", JavaScriptType),
            ("customize.js", JavaScriptType), ("details.js", JavaScriptType), ("repairs.js", JavaScriptType), ("browse.js", JavaScriptType), ("services.js", JavaScriptType), ("preview.js", JavaScriptType), ("sidebar.js", JavaScriptType),
            ("velvetfin.js", JavaScriptType), ("inter.woff2", "font/woff2"),
        })
        {
            var asset = await fixture.ReadOwnedWireAsync("/web/velvetfin/" + file);
            AssertGet(asset, contentType);
            Assert.Equal(await EmbeddedBytesAsync(file), asset.Body);
            digest.AppendData(asset.Body);
            if (file == "velvetfin.js")
            {
                var compressed = await fixture.ReadOwnedWireAsync("/web/velvetfin/" + file, "br");
                AssertGet(compressed, JavaScriptType, "br");
                digest.AppendData(compressed.Body);
            }
        }

        Assert.Equal(Convert.ToHexStringLower(digest.GetHashAndReset(), 0, 6), version);
    });

    [Fact(DisplayName = "web mutation: unsupported method and unknown asset pass to the host")]
    public Task UnsupportedMethodAndUnknownAssetEachInvokeNativeHandler() => WithSupportedWireFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();

        await fixture.AssertUnclaimedResponseAsync(BootPath, HttpMethods.Post);
        await fixture.AssertUnclaimedResponseAsync("/web/velvetfin/missing.js");
        await fixture.AssertUnclaimedResponseAsync("/web/velvetfin/velvetfin.js.br");
    });

    [Fact(DisplayName = "web mutation: home-only configuration omits theme stylesheet")]
    public Task HomeOnlyIndexIncludesHomeStylesheetAndOmitsThemeStyling() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var original = await File.ReadAllTextAsync(fixture.IndexFilePath);
        Assert.IsType<Plugin>(Plugin.Instance).UpdateConfiguration(new PluginConfiguration { ThemeEnabled = false, HomeEnabled = true });

        var index = await fixture.ReadOwnedWireAsync(IndexPath);

        AssertGet(index, HtmlType);
        var html = Encoding.UTF8.GetString(index.Body);
        AssertNativeIndexPreserved(original, html);
        Assert.Matches("id=\"velvetfin-home\" href=\"velvetfin/home\\.css\\?v=[0-9a-f]{12}\"", html);
        Assert.DoesNotContain("id=\"velvetfin-theme\"", html, StringComparison.Ordinal);
        Assert.DoesNotContain("id=\"velvetfin-dashboard\"", html, StringComparison.Ordinal);
        Assert.DoesNotContain("id=\"velvetfin-details\"", html, StringComparison.Ordinal);
    });

    [Fact(DisplayName = "web mutation: disabling both features leaves index to host")]
    public Task BothDisabledFeaturesLeaveTheIndexToTheNativeHandler() => WithSupportedWireFixtureAsync(async fixture =>
    {
        await ReadVersionedIndexAsync(fixture);
        var original = await File.ReadAllBytesAsync(fixture.IndexFilePath);
        Assert.IsType<Plugin>(Plugin.Instance).UpdateConfiguration(new PluginConfiguration { ThemeEnabled = false, HomeEnabled = false });

        await fixture.AssertUnclaimedResponseAsync(IndexPath);

        Assert.Equal(original, await File.ReadAllBytesAsync(fixture.IndexFilePath));
    });

    private static void AssertNativeIndexPreserved(string original, string injected)
    {
        var close = original.IndexOf("</head>", StringComparison.Ordinal);
        Assert.True(close > 0);
        Assert.StartsWith(original[..close], injected, StringComparison.Ordinal);
        Assert.EndsWith(original[close..], injected, StringComparison.Ordinal);
    }

    internal static string ReadInlineConfiguration(string index) => Assert.Single(Regex.Matches(index,
        "<script type=\"application/json\" id=\"velvetfin-config\">(.*?)</script>", RegexOptions.Singleline).Cast<Match>()).Groups[1].Value;

    private sealed partial class Fixture
    {
        public object ReadCacheEntry(string methodName, params object[] args)
        {
            var method = typeof(VelvetfinMiddleware).GetMethod(methodName, BindingFlags.Instance | BindingFlags.NonPublic);
            Assert.NotNull(method);
            var result = method.Invoke(this.middleware, args);
            Assert.NotNull(result);
            return result;
        }

        public async Task AssertUnclaimedResponseAsync(string path, string method = "GET")
        {
            var before = this.nativeCalls;
            var wire = await this.ReadWireAsync(path, method: method);

            Assert.Equal(before + 1, this.nativeCalls);
            Assert.Equal(StatusCodes.Status418ImATeapot, wire.Response.StatusCode);
            Assert.Empty(wire.Response.Headers);
            Assert.Empty(wire.Body);
            Assert.Equal(0, wire.Writes);
        }
    }
}
