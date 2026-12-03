using System.Net;
using System.Net.Http.Headers;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebStartupTests
{
    private const string JellyfinBaseUrl = "jellyfin/";
    private const string MountedWebRoot = "/jellyfin/web/";

    [Theory(DisplayName = "S-09 retired config falls through")]
    [InlineData("GET", "/web/velvetfin/config.json")]
    [InlineData("GET", "/web/velvetfin/config.json?v=current")]
    [InlineData("HEAD", "/web/velvetfin/config.json")]
    [InlineData("HEAD", "/web/velvetfin/config.json?v=current")]
    [InlineData("GET", "/jellyfin/web/velvetfin/config.json")]
    [InlineData("GET", "/jellyfin/web/velvetfin/config.json?v=current")]
    [InlineData("HEAD", "/jellyfin/web/velvetfin/config.json")]
    [InlineData("HEAD", "/jellyfin/web/velvetfin/config.json?v=current")]
    public Task RetiredConfigFallsThroughToNativeFiles(string method, string route)
    {
        var mounted = route.StartsWith(MountedWebRoot, StringComparison.Ordinal);
        return WithNativeHostAsync(async fixture =>
        {
            var (_, version) = await ReadVersionedIndexAsync(fixture.Client, mounted ? MountedWebRoot : "/web/");
            var path = route.Replace("?v=current", $"?v={version}", StringComparison.Ordinal);
            await AssertMissingThenNativeAsync(fixture, new HttpMethod(method), path, "velvetfin/config.json",
                "{\"nativeMarker\":\"retired config fixture\"}\n"u8.ToArray());
        }, baseUrl: mounted ? JellyfinBaseUrl : "");
    }

    [Fact(DisplayName = "unknown asset falls through (404)")]
    public Task UnknownVelvetfinAssetFallsThroughWithNotFound() => WithNativeHostAsync(async fixture =>
    {
        await ReadVersionedIndexAsync(fixture.Client);
        await AssertMissingThenNativeAsync(fixture, HttpMethod.Get, "/web/velvetfin/nope.js", "velvetfin/nope.js",
            "/* Native unowned script fixture. */\n"u8.ToArray());
    });

    [Fact(DisplayName = "other /web files untouched")]
    public Task OtherWebFilesStayWithTheNativeHost() => WithNativeHostAsync(async fixture =>
    {
        await ReadVersionedIndexAsync(fixture.Client);
        await AssertMissingThenNativeAsync(fixture, HttpMethod.Get, "/web/manifest.json", "manifest.json",
            "{\"name\":\"Native manifest fixture\"}\n"u8.ToArray());
    });

    [Fact(DisplayName = "wrong prefix not intercepted")]
    public Task WrongPrefixIsNotIntercepted() => WithNativeHostAsync(async fixture =>
    {
        var (html, _) = await ReadVersionedIndexAsync(fixture.Client);
        Assert.Contains("<!-- Velvetfin -->", html, StringComparison.Ordinal);

        await AssertRouteNotFoundAsync(fixture.Client, HttpMethod.Get, MountedWebRoot);
    });

    [Fact(DisplayName = "base URL: /jellyfin/web/ injected")]
    public Task MountPrefixInjectsNativeIndex() => WithNativeHostAsync(async fixture =>
    {
        var (html, version) = await ReadVersionedIndexAsync(fixture.Client, MountedWebRoot);
        var headEnd = fixture.NativeIndex.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
        Assert.True(headEnd > 0);
        var suffix = fixture.NativeIndex[headEnd..];

        Assert.StartsWith(fixture.NativeIndex[..headEnd], html, StringComparison.Ordinal);
        Assert.EndsWith(suffix, html, StringComparison.Ordinal);
        var inserted = html[headEnd..^suffix.Length];
        Assert.Contains("<!-- Velvetfin -->", inserted, StringComparison.Ordinal);
        Assert.Contains($"src=\"velvetfin/boot.js?v={version}\"", inserted, StringComparison.Ordinal);
    }, baseUrl: JellyfinBaseUrl);

    [Fact(DisplayName = "base URL: assets under /jellyfin/web/velvetfin/")]
    public Task MountPrefixServesExactBootAsset() => WithNativeHostAsync(async fixture =>
    {
        var (_, version) = await ReadVersionedIndexAsync(fixture.Client, MountedWebRoot);
        using var boot = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, MountedWebRoot + "velvetfin/boot.js", accept: "identity");

        AssertNativeRepresentationHeaders(boot, "text/javascript", $"\"mq-{version}\"", RevalidateCacheControl, varies: true);
        Assert.Empty(boot.Content.Headers.ContentEncoding);
        Assert.Equal(await WebCompatibilityFallbackTests.EmbeddedBytesAsync("boot.js"), await ReadNativeRepresentationAsync(boot));
    }, baseUrl: JellyfinBaseUrl);

    [Fact(DisplayName = "base URL: bare /web/ left to Jellyfin")]
    public Task MountPrefixDoesNotInterceptBareWebRoot() => WithNativeHostAsync(async fixture =>
    {
        var (html, _) = await ReadVersionedIndexAsync(fixture.Client, MountedWebRoot);
        Assert.Contains("<!-- Velvetfin -->", html, StringComparison.Ordinal);

        await AssertRouteNotFoundAsync(fixture.Client, HttpMethod.Get, "/web/");
    }, baseUrl: JellyfinBaseUrl);

    [Fact(DisplayName = "RequireHttps: plain HTTP not served by Velvetfin")]
    public Task RequiredHttpsLeavesPlainHttpToNativeIndex() => WithNativeHostAsync(AssertNativeIndexOnPlainHttpAsync,
        requireHttps: true, listenHttps: true);

    [Fact(DisplayName = "hostwebclient=false: Velvetfin stays out")]
    public Task UnhostedWebClientLeavesTheNativeIndexUnchanged() => WithNativeHostAsync(AssertNativeIndexOnPlainHttpAsync,
        hostWebClient: false);

    private static async Task AssertMissingThenNativeAsync(NativeWebFixture fixture, HttpMethod method, string path,
        string file, byte[] sentinel)
    {
        var nativeFile = Path.Combine(fixture.Plugin.Paths.WebPath, file);
        Assert.False(File.Exists(nativeFile));
        await AssertRouteNotFoundAsync(fixture.Client, method, path);
        Directory.CreateDirectory(Path.GetDirectoryName(nativeFile)!);
        await File.WriteAllBytesAsync(nativeFile, sentinel);

        using var response = await SendNativeWireRequestAsync(fixture.Client, method, path, accept: "identity");
        AssertNativeStaticFileHeaders(response, sentinel.LongLength);
        if (method == HttpMethod.Head)
        {
            Assert.Empty(await response.Content.ReadAsByteArrayAsync());
            using var get = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, path, accept: "identity");
            AssertNativeStaticFileHeaders(get, sentinel.LongLength);
            Assert.Equal(get.Headers.ETag, response.Headers.ETag);
            Assert.Equal(get.Content.Headers.ContentLength, response.Content.Headers.ContentLength);
            Assert.Equal(sentinel, await get.Content.ReadAsByteArrayAsync());
        }
        else
        {
            Assert.Equal(sentinel, await response.Content.ReadAsByteArrayAsync());
        }
    }

    private static async Task AssertRouteNotFoundAsync(HttpClient client, HttpMethod method, string path)
    {
        using var response = await SendNativeWireRequestAsync(client, method, path, accept: "identity");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Empty(await response.Content.ReadAsByteArrayAsync());
    }

    private static async Task AssertNativeIndexOnPlainHttpAsync(NativeWebFixture fixture)
    {
        Assert.Equal(Uri.UriSchemeHttp, fixture.Client.BaseAddress?.Scheme);
        Assert.True(fixture.Plugin.Configuration.ThemeEnabled);
        Assert.True(fixture.Plugin.Configuration.HomeEnabled);
        var expected = await File.ReadAllBytesAsync(Path.Combine(fixture.Plugin.Paths.WebPath, "index.html"));
        using var response = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, "/web/", accept: "identity");

        AssertNativeStaticFileHeaders(response, expected.LongLength);
        Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(expected, await response.Content.ReadAsByteArrayAsync());
    }

    private static void AssertNativeStaticFileHeaders(HttpResponseMessage response, long expectedLength)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(expectedLength, response.Content.Headers.ContentLength);
        Assert.NotNull(response.Content.Headers.LastModified);
        var etag = Assert.IsType<EntityTagHeaderValue>(response.Headers.ETag);
        Assert.DoesNotContain("mq-", etag.Tag, StringComparison.Ordinal);
        Assert.Null(response.Headers.CacheControl);
        Assert.False(response.Headers.Contains("X-Content-Type-Options"));
        Assert.Empty(response.Headers.Vary);
        Assert.Empty(response.Content.Headers.ContentEncoding);
    }
}
