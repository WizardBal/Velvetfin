using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebCompatibilityFallbackTests
{
    private const string JavaScriptType = "text/javascript; charset=utf-8";
    private const string StyleSheetType = "text/css; charset=utf-8";
    private const string HtmlType = "text/html; charset=utf-8";
    private const string ImmutableCache = "public, max-age=31536000, immutable";
    private const string Revalidate = "no-cache";

    [Fact(DisplayName = "web mutation: both generated stylesheets support compression")]
    public Task BothGeneratedStylesheetsRoundTripThroughGzip() => WithSupportedWireFixtureAsync(async fixture =>
    {
        foreach (var file in new[] { "theme.css", "home.css" })
        {
            var path = "/web/velvetfin/" + file;
            var plain = await fixture.ReadOwnedWireAsync(path);
            var gzip = await fixture.ReadOwnedWireAsync(path, accept: "gzip");

            AssertGet(plain, StyleSheetType);
            AssertGet(gzip, StyleSheetType, "gzip");
            Assert.True(plain.Body.Length > 1024);
            AssertVaryAcceptEncoding(gzip);
            Assert.Equal(plain.Body, WebEncodingTests.DecodeRepresentation(gzip.Body, "gzip"));
        }
    });

    [Fact(DisplayName = "web mutation: boot script supports gzip compression")]
    public Task GzipBootDecodesToTheEmbeddedScript() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var gzip = await fixture.ReadOwnedWireAsync(BootPath, accept: "gzip");

        AssertGet(gzip, JavaScriptType, "gzip");
        AssertVaryAcceptEncoding(gzip);
        Assert.Equal(await EmbeddedBytesAsync("boot.js"), WebEncodingTests.DecodeRepresentation(gzip.Body, "gzip"));
    });

    [Fact(DisplayName = "web mutation: versioned script has immutable cache, nosniff and encoding variation")]
    public Task VersionedScriptHasExactImmutableHeaders() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var (_, version) = await ReadVersionedIndexAsync(fixture);
        var script = await fixture.ReadOwnedWireAsync(ClientScriptPath, version: version);

        AssertGet(script, JavaScriptType);
        Assert.Equal(ImmutableCache, script.Response.Headers.CacheControl.ToString());
        AssertVaryAcceptEncoding(script);
        Assert.Equal(await EmbeddedBytesAsync("velvetfin.js"), script.Body);
    });

    [Fact(DisplayName = "web mutation: entity tags identify the current index and asset version")]
    public Task IndexAndAssetEntityTagsIdentifyCurrentVersion() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var (index, version) = await ReadVersionedIndexAsync(fixture);
        var script = await fixture.ReadOwnedWireAsync(ClientScriptPath, version: version);

        AssertGet(script, JavaScriptType);
        AssertIndexTag(index, version);
        Assert.Equal($"\"mq-{version}\"", script.Response.Headers.ETag.ToString());
    });

    [Fact(DisplayName = "web mutation: injected index and stale asset versions must revalidate")]
    public Task InjectedIndexAndStaleAssetRequireRevalidation() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var (index, version) = await ReadVersionedIndexAsync(fixture);
        var current = await fixture.ReadOwnedWireAsync(ClientScriptPath, version: version);
        var stale = await fixture.ReadOwnedWireAsync(ClientScriptPath, version: "old");

        AssertGet(current, JavaScriptType);
        AssertGet(stale, JavaScriptType);
        Assert.Equal(ImmutableCache, current.Response.Headers.CacheControl.ToString());
        Assert.Equal(Revalidate, index.Response.Headers.CacheControl.ToString());
        Assert.Equal(Revalidate, stale.Response.Headers.CacheControl.ToString());
        Assert.Equal(current.Response.Headers.ETag.ToString(), stale.Response.Headers.ETag.ToString());
        Assert.Equal(current.Body, stale.Body);
    });

    [Fact(DisplayName = "web mutation: negotiated gzip and brotli decode to the original script")]
    public Task NegotiatedGzipAndBrotliDecodeToTheEmbeddedScript() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var raw = await EmbeddedBytesAsync("velvetfin.js");
        var gzip = await fixture.ReadOwnedWireAsync(ClientScriptPath, accept: "gzip, br;q=0");
        var brotli = await fixture.ReadOwnedWireAsync(ClientScriptPath, accept: "GZIP, BR");

        AssertGet(gzip, JavaScriptType, "gzip");
        AssertGet(brotli, JavaScriptType, "br");
        AssertVaryAcceptEncoding(gzip);
        AssertVaryAcceptEncoding(brotli);
        Assert.Equal(raw, WebEncodingTests.DecodeRepresentation(gzip.Body, "gzip"));
        Assert.Equal(raw, WebEncodingTests.DecodeRepresentation(brotli.Body, "br"));
    });

    [Fact(DisplayName = "web mutation: zero quality disables both supported encodings")]
    public Task ZeroQualityForBothEncodingsServesIdentityBytes() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var plain = await fixture.ReadOwnedWireAsync(ClientScriptPath, accept: "br;q=0, gzip;q=0");

        AssertGet(plain, JavaScriptType);
        AssertVaryAcceptEncoding(plain);
        Assert.Equal(await EmbeddedBytesAsync("velvetfin.js"), plain.Body);
    });

    [Fact(DisplayName = "web mutation: content encodings have distinct entity tags")]
    public Task IdentityGzipAndBrotliHaveExactDistinctEntityTags() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var (_, version) = await ReadVersionedIndexAsync(fixture);
        var identity = await fixture.ReadOwnedWireAsync(ClientScriptPath);
        var gzip = await fixture.ReadOwnedWireAsync(ClientScriptPath, accept: "gzip");
        var brotli = await fixture.ReadOwnedWireAsync(ClientScriptPath, accept: "br");

        AssertGet(identity, JavaScriptType);
        AssertGet(gzip, JavaScriptType, "gzip");
        AssertGet(brotli, JavaScriptType, "br");
        Assert.Equal($"\"mq-{version}\"", identity.Response.Headers.ETag.ToString());
        Assert.Equal($"\"mq-{version}-gzip\"", gzip.Response.Headers.ETag.ToString());
        Assert.Equal($"\"mq-{version}-br\"", brotli.Response.Headers.ETag.ToString());
    });

    [Fact(DisplayName = "web mutation: conditional request matches only its representation")]
    public Task ConditionalGetOnlyMatchesItsEncodingRepresentation() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var gzip = await fixture.ReadOwnedWireAsync(ClientScriptPath, accept: "gzip");
        var brotli = await fixture.ReadOwnedWireAsync(ClientScriptPath, accept: "br");
        AssertGet(gzip, JavaScriptType, "gzip");
        AssertGet(brotli, JavaScriptType, "br");
        var gzipTag = gzip.Response.Headers.ETag.ToString();
        var brotliTag = brotli.Response.Headers.ETag.ToString();
        Assert.NotEqual(gzipTag, brotliTag);

        var match = await fixture.ReadOwnedWireAsync(ClientScriptPath, accept: "gzip", ifNoneMatch: gzipTag);
        var mismatch = await fixture.ReadOwnedWireAsync(ClientScriptPath, accept: "gzip", ifNoneMatch: brotliTag);

        Assert.Equal(StatusCodes.Status304NotModified, match.Response.StatusCode);
        Assert.Equal(gzipTag, match.Response.Headers.ETag.ToString());
        Assert.Equal(Revalidate, match.Response.Headers.CacheControl.ToString());
        Assert.Equal("nosniff", match.Response.Headers["X-Content-Type-Options"].ToString());
        AssertVaryAcceptEncoding(match);
        Assert.False(match.Response.Headers.ContainsKey("Content-Encoding"));
        Assert.Null(match.Response.ContentLength);
        Assert.Empty(match.Body);
        Assert.Equal(0, match.Writes);
        AssertGet(mismatch, JavaScriptType, "gzip");
        Assert.Equal(gzipTag, mismatch.Response.Headers.ETag.ToString());
        Assert.Equal(gzip.Body, mismatch.Body);
        Assert.Equal(await EmbeddedBytesAsync("velvetfin.js"), WebEncodingTests.DecodeRepresentation(mismatch.Body, "gzip"));
    });

    [Fact(DisplayName = "web mutation: HEAD retains representation headers without a body")]
    public Task HeadRetainsGzipHeadersWithoutWriting() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var get = await fixture.ReadOwnedWireAsync(ClientScriptPath, accept: "gzip");
        AssertGet(get, JavaScriptType, "gzip");

        var head = await fixture.ReadOwnedWireAsync(ClientScriptPath, accept: "gzip", method: HttpMethods.Head);

        AssertHeaders(head, JavaScriptType, "gzip");
        Assert.Equal(get.Response.Headers.ETag.ToString(), head.Response.Headers.ETag.ToString());
        Assert.Equal(get.Response.Headers.CacheControl.ToString(), head.Response.Headers.CacheControl.ToString());
        AssertVaryAcceptEncoding(head);
        Assert.Equal(get.Body.LongLength, head.Response.ContentLength);
        Assert.Empty(head.Body);
        Assert.Equal(0, head.Writes);
    });

    [Fact(DisplayName = "web mutation: font is served without recompression")]
    public Task FontUsesItsRawEmbeddedBytesWithoutEncodingVariation() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var raw = await EmbeddedBytesAsync("inter.woff2");
        var font = await fixture.ReadOwnedWireAsync("/web/velvetfin/inter.woff2", accept: "br, gzip");

        Assert.True(raw.Length > 1024);
        AssertGet(font, "font/woff2");
        Assert.False(font.Response.Headers.ContainsKey("Vary"));
        Assert.Equal(raw, font.Body);
    });

    [Fact(DisplayName = "web mutation: compressed index retains its full inline configuration")]
    public Task GzipIndexPreservesFullInlineConfigurationBytes() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var longSource = new string('x', 2048);
        Assert.IsType<Plugin>(Plugin.Instance).UpdateConfiguration(new PluginConfiguration { ThemeEnabled = true, HeroSource = longSource });
        var (index, _) = await ReadVersionedIndexAsync(fixture);
        var gzip = await fixture.ReadOwnedWireAsync(IndexPath, accept: "gzip");

        AssertGet(gzip, HtmlType, "gzip");
        AssertVaryAcceptEncoding(gzip);
        var decoded = WebEncodingTests.DecodeRepresentation(gzip.Body, "gzip");
        Assert.Equal(index.Body, decoded);
        var matches = Regex.Matches(Encoding.UTF8.GetString(decoded),
            "<script type=\"application/json\" id=\"velvetfin-config\">(.*?)</script>", RegexOptions.Singleline);
        using var inline = JsonDocument.Parse(Assert.Single(matches.Cast<Match>()).Groups[1].Value);
        Assert.Equal(longSource, inline.RootElement.GetProperty("heroSource").GetString());
    });

    private static Task WithSupportedWireFixtureAsync(Func<Fixture, Task> check) => WithFixtureAsync(async fixture =>
    {
        Assert.IsType<Plugin>(Plugin.Instance).UpdateConfiguration(new PluginConfiguration { ThemeEnabled = true, HomeEnabled = false });
        await check(fixture);
        Assert.Empty(fixture.Logger.Entries);
    }, bundleVersion: "12.2.0");

    private static async Task<(WireResponse Index, string Version)> ReadVersionedIndexAsync(Fixture fixture, string? ifNoneMatch = null)
    {
        var index = await fixture.ReadOwnedWireAsync(IndexPath, ifNoneMatch: ifNoneMatch);
        AssertGet(index, HtmlType);
        return (index, ReadInjectedVersion(Encoding.UTF8.GetString(index.Body)));
    }

    internal static string ReadInjectedVersion(string html) => Assert.Single(Regex.Matches(html,
        "href=\"velvetfin/theme\\.css\\?v=([0-9a-f]{12})\"").Cast<Match>()).Groups[1].Value;

    private static void AssertGet(WireResponse wire, string contentType, string? encoding = null)
    {
        AssertHeaders(wire, contentType, encoding);
        Assert.Equal(wire.Body.LongLength, wire.Response.ContentLength);
        Assert.NotEmpty(wire.Body);
        Assert.Equal(1, wire.Writes);
    }

    private static void AssertHeaders(WireResponse wire, string contentType, string? encoding)
    {
        Assert.Equal(StatusCodes.Status200OK, wire.Response.StatusCode);
        Assert.Equal(contentType, wire.Response.ContentType);
        Assert.Equal("nosniff", wire.Response.Headers["X-Content-Type-Options"].ToString());
        if (encoding is null)
        {
            Assert.False(wire.Response.Headers.ContainsKey("Content-Encoding"));
        }
        else
        {
            Assert.Equal(encoding, wire.Response.Headers.ContentEncoding.ToString());
        }
    }

    private static void AssertVaryAcceptEncoding(WireResponse wire) =>
        Assert.Equal("Accept-Encoding", wire.Response.Headers.Vary.ToString());

    internal static async Task<byte[]> EmbeddedBytesAsync(string name)
    {
        using var resource = typeof(Plugin).Assembly.GetManifestResourceStream("Velvetfin." + name)
            ?? throw new InvalidOperationException("Missing shipped resource " + name);
        using var bytes = new MemoryStream();
        await resource.CopyToAsync(bytes);
        return bytes.ToArray();
    }

    private sealed record WireResponse(HttpResponse Response, byte[] Body, int Writes);

    private sealed class WireBody : MemoryStream
    {
        public int Writes { get; private set; }

        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            this.Writes++;
            return base.WriteAsync(buffer, cancellationToken);
        }
    }
}
