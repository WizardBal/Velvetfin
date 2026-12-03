using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebStartupTests
{
    private const string RevalidateCacheControl = "no-cache";
    private const string ImmutableCacheControl = "public, max-age=31536000, immutable";

    [Fact(DisplayName = "index.html 304 on matching ETag")]
    public Task IndexAliasRevalidatesTheMatchingVersionWithAnEmpty304() => WithNativeHostAsync(async fixture =>
    {
        using var canonical = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, "/web/", accept: "identity");
        var original = await ReadNativeRepresentationAsync(canonical);
        var version = WebCompatibilityFallbackTests.ReadInjectedVersion(Encoding.UTF8.GetString(original));
        var expectedTag = IndexRepresentationTag(version, original);
        AssertNativeRepresentationHeaders(canonical, "text/html", expectedTag, RevalidateCacheControl, varies: true);
        Assert.Empty(canonical.Content.Headers.ContentEncoding);

        using var alias = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, "/web/index.html", accept: "identity");
        AssertNativeRepresentationHeaders(alias, "text/html", expectedTag, RevalidateCacheControl, varies: true);
        Assert.Empty(alias.Content.Headers.ContentEncoding);
        Assert.Equal(original, await ReadNativeRepresentationAsync(alias));

        using var match = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, "/web/index.html", accept: "identity",
            ifNoneMatch: canonical.Headers.ETag);
        Assert.Equal(HttpStatusCode.NotModified, match.StatusCode);
        AssertNativeEntityTag(match, expectedTag);
        Assert.Equal(RevalidateCacheControl, Assert.Single(match.Headers.NonValidated["Cache-Control"]));
        Assert.Equal("Accept-Encoding", Assert.Single(match.Headers.Vary));
        Assert.Empty(await match.Content.ReadAsByteArrayAsync());

        var wrongBody = new EntityTagHeaderValue($"\"mq-{version}-{new string('0', 64)}\"");
        using var mismatch = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, "/web/index.html", accept: "identity", ifNoneMatch: wrongBody);
        AssertNativeRepresentationHeaders(mismatch, "text/html", expectedTag, RevalidateCacheControl, varies: true);
        Assert.Equal(original, await ReadNativeRepresentationAsync(mismatch));
    });

    [Fact(DisplayName = "velvetfin.js brotli decodes to the same file")]
    public Task BrotliClientScriptDecodesToExactIdentityAndEmbeddedBytes() => WithNativeHostAsync(async fixture =>
    {
        var (_, version) = await ReadVersionedIndexAsync(fixture.Client);
        var path = $"/web/velvetfin/velvetfin.js?v={version}";
        using var identity = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, path, accept: "identity");
        using var brotli = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, path, accept: "gzip, deflate, br");

        AssertNativeRepresentationHeaders(identity, "text/javascript", $"\"mq-{version}\"", ImmutableCacheControl, varies: true);
        AssertNativeRepresentationHeaders(brotli, "text/javascript", $"\"mq-{version}-br\"", ImmutableCacheControl, varies: true);
        Assert.Empty(identity.Content.Headers.ContentEncoding);
        Assert.Equal("br", Assert.Single(brotli.Content.Headers.ContentEncoding));
        var plain = await ReadNativeRepresentationAsync(identity);
        var encoded = await ReadNativeRepresentationAsync(brotli);
        Assert.Equal(await WebCompatibilityFallbackTests.EmbeddedBytesAsync("velvetfin.js"), plain);
        Assert.Equal(plain, WebEncodingTests.DecodeRepresentation(encoded, "br"));
        using var defaultEncoding = new MemoryStream();
        using (var stream = new BrotliStream(defaultEncoding, CompressionLevel.Optimal, leaveOpen: true))
        {
            await stream.WriteAsync(plain);
        }

        Assert.True(encoded.Length <= defaultEncoding.Length * 0.85,
            $"Brotli transferred {encoded.Length} bytes against the {defaultEncoding.Length}-byte default.");
        Assert.True(encoded.Length <= 76_000,
            $"Brotli transferred {encoded.Length} bytes against the 76000-byte budget.");
        Assert.Equal(await WebCompatibilityFallbackTests.EmbeddedBytesAsync("velvetfin.js.br"), encoded);
    });

    [Theory(DisplayName = "cold Home stylesheets keep a compact Brotli transfer")]
    [InlineData("home.css", 18_000)]
    [InlineData("theme.css", 6_500)]
    public Task HomeStylesheetsMeetTransferBudget(string file, int budget) => WithNativeHostAsync(async fixture =>
    {
        var (_, version) = await ReadVersionedIndexAsync(fixture.Client);
        var path = $"/web/velvetfin/{file}?v={version}";
        using var plain = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, path, accept: "identity");
        using var brotli = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, path, accept: "br");
        var encoded = await ReadNativeRepresentationAsync(brotli);

        AssertNativeRepresentationHeaders(brotli, "text/css", $"\"mq-{version}-br\"", ImmutableCacheControl, varies: true);
        Assert.Equal(await ReadNativeRepresentationAsync(plain), WebEncodingTests.DecodeRepresentation(encoded, "br"));
        Assert.True(encoded.Length <= budget, $"{file} transferred {encoded.Length} Brotli bytes against {budget} allowed.");
    });

    [Fact(DisplayName = "index gzip when br;q=0")]
    public Task IndexGzipNegotiationHonorsZeroBrotliQuality() => WithNativeHostAsync(async fixture =>
    {
        using var identity = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, "/web/", accept: "identity");
        using var gzip = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, "/web/", accept: "gzip, br;q=0");
        var plain = await ReadNativeRepresentationAsync(identity);
        var version = WebCompatibilityFallbackTests.ReadInjectedVersion(Encoding.UTF8.GetString(plain));

        AssertNativeRepresentationHeaders(identity, "text/html", IndexRepresentationTag(version, plain), RevalidateCacheControl, varies: true);
        AssertNativeRepresentationHeaders(gzip, "text/html", IndexRepresentationTag(version, plain, suffix: "-gzip"), RevalidateCacheControl, varies: true);
        Assert.Empty(identity.Content.Headers.ContentEncoding);
        Assert.Equal("gzip", Assert.Single(gzip.Content.Headers.ContentEncoding));
        Assert.Equal(plain, WebEncodingTests.DecodeRepresentation(await ReadNativeRepresentationAsync(gzip), "gzip"));
    });

    [Fact(DisplayName = "fonts are not re-compressed")]
    public Task FontIgnoresRequestedBrotliAndServesIdentityBytes() => WithNativeHostAsync(async fixture =>
    {
        var (_, version) = await ReadVersionedIndexAsync(fixture.Client);
        const string font = "/web/velvetfin/inter.woff2";
        using var identity = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, font, accept: "identity");
        using var brotliRequested = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, font, accept: "br");
        var tag = $"\"mq-{version}\"";

        AssertNativeRepresentationHeaders(identity, "font/woff2", tag, RevalidateCacheControl, varies: false);
        AssertNativeRepresentationHeaders(brotliRequested, "font/woff2", tag, RevalidateCacheControl, varies: false);
        Assert.Empty(identity.Content.Headers.ContentEncoding);
        Assert.Empty(brotliRequested.Content.Headers.ContentEncoding);
        var expected = await WebCompatibilityFallbackTests.EmbeddedBytesAsync("inter.woff2");
        Assert.True(expected.Length > 1024);
        Assert.Equal(expected, await ReadNativeRepresentationAsync(identity));
        Assert.Equal(expected, await ReadNativeRepresentationAsync(brotliRequested));
    });

    [Fact(DisplayName = "HEAD theme.css without version revalidates")]
    public Task UnversionedThemeHeadRevalidatesWithoutABody() => WithNativeHostAsync(async fixture =>
    {
        var (_, version) = await ReadVersionedIndexAsync(fixture.Client);
        const string theme = "/web/velvetfin/theme.css";
        using var get = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, theme, accept: "identity");
        using var head = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Head, theme, accept: "identity");
        var tag = $"\"mq-{version}\"";

        AssertNativeRepresentationHeaders(get, "text/css", tag, RevalidateCacheControl, varies: true);
        AssertNativeRepresentationHeaders(head, "text/css", tag, RevalidateCacheControl, varies: true);
        Assert.Empty(get.Content.Headers.ContentEncoding);
        Assert.Empty(head.Content.Headers.ContentEncoding);
        var expected = await WebCompatibilityFallbackTests.EmbeddedBytesAsync("theme-core.css");
        Assert.Equal(expected, await ReadNativeRepresentationAsync(get));
        Assert.Equal(expected.LongLength, head.Content.Headers.ContentLength);
        Assert.Empty(await head.Content.ReadAsByteArrayAsync());
    });

    private static async Task<HttpResponseMessage> SendNativeWireRequestAsync(HttpClient client, HttpMethod method, string path,
        string accept, EntityTagHeaderValue? ifNoneMatch = null)
    {
        using var request = new HttpRequestMessage(method, path);
        request.Headers.AcceptEncoding.ParseAdd(accept);
        if (ifNoneMatch is not null)
        {
            request.Headers.IfNoneMatch.Add(ifNoneMatch);
        }

        return await client.SendAsync(request);
    }

    private static async Task<byte[]> ReadNativeRepresentationAsync(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsByteArrayAsync();
        Assert.NotEmpty(body);
        Assert.Equal(body.LongLength, response.Content.Headers.ContentLength);
        return body;
    }

    private static void AssertNativeRepresentationHeaders(HttpResponseMessage response, string mediaType, string tag, string cacheControl, bool varies)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(mediaType, response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(mediaType == "font/woff2" ? null : "utf-8", response.Content.Headers.ContentType?.CharSet);
        AssertNativeEntityTag(response, tag);
        Assert.Equal(cacheControl, Assert.Single(response.Headers.NonValidated["Cache-Control"]));
        Assert.Equal("nosniff", Assert.Single(response.Headers.GetValues("X-Content-Type-Options")));
        if (varies)
        {
            Assert.Equal("Accept-Encoding", Assert.Single(response.Headers.Vary));
        }
        else
        {
            Assert.Empty(response.Headers.Vary);
        }
    }

    private static void AssertNativeEntityTag(HttpResponseMessage response, string expected)
    {
        var tag = Assert.IsType<EntityTagHeaderValue>(response.Headers.ETag);
        Assert.Equal(expected, tag.Tag);
        Assert.False(tag.IsWeak);
    }

    private static string IndexRepresentationTag(string version, byte[] identity, string suffix = "") =>
        $"\"mq-{version}-{Convert.ToHexStringLower(SHA256.HashData(identity))}{suffix}\"";
}
