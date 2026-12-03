using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class WebConditionalResponseTests
{
    [Fact(DisplayName = "S-10 weak matching tags in a list revalidate GET and HEAD")]
    public Task WeakTagsRevalidateGetAndHead() => WithMiddleware(async middleware =>
    {
        var original = await ReadAsset(middleware);
        Assert.Equal(StatusCodes.Status200OK, original.Status);
        Assert.NotEmpty(original.Tag);

        var get = await ReadAsset(middleware, tag: $"\"other\", W/{original.Tag}");
        var head = await ReadAsset(middleware, HttpMethods.Head, $"W/{original.Tag}");
        Assert.Equal((StatusCodes.Status304NotModified, original.Tag, string.Empty, 0L), get);
        Assert.Equal((StatusCodes.Status304NotModified, original.Tag, string.Empty, 0L), head);
    });

    [Fact(DisplayName = "S-10 mismatched or malformed tags do not match; wildcard does")]
    public Task OnlyValidMatchingTagsRevalidate() => WithMiddleware(async middleware =>
    {
        var original = await ReadAsset(middleware);
        Assert.Equal(StatusCodes.Status200OK, original.Status);
        Assert.NotEmpty(original.Tag);
        Assert.True(original.Length > 0);

        Assert.Equal(original, await ReadAsset(middleware, tag: "\"not-this-tag\""));
        Assert.Equal(original, await ReadAsset(middleware, tag: original.Tag + "garbage"));
        Assert.Equal((StatusCodes.Status304NotModified, original.Tag, string.Empty, 0L), await ReadAsset(middleware, tag: "*"));
    });

    [Fact(DisplayName = "S-10 a gzip tag does not match the uncompressed representation")]
    public Task GzipTagDoesNotRevalidateIdentity() => WithMiddleware(async middleware =>
    {
        var original = await ReadAsset(middleware);
        var gzip = await ReadAsset(middleware, encoding: "gzip");
        Assert.Equal(StatusCodes.Status200OK, original.Status);
        Assert.Equal(StatusCodes.Status200OK, gzip.Status);
        Assert.Equal(string.Empty, original.Encoding);
        Assert.Equal("gzip", gzip.Encoding);
        Assert.NotEmpty(gzip.Tag);

        Assert.Equal(original, await ReadAsset(middleware, tag: gzip.Tag));
    });

    private static async Task WithMiddleware(Func<VelvetfinMiddleware, Task> check)
    {
        using var scratch = new ServerTestDirectory("web-conditional-response");
        using var pluginState = new PluginInstanceScope();
        var web = scratch.Folder.CreateSubdirectory("web");
        File.Copy(Path.Combine(AppContext.BaseDirectory, "index.html"), Path.Combine(web.FullName, "index.html"));
        File.WriteAllText(Path.Combine(web.FullName, "main.jellyfin.bundle.js"), WebCompatibility20Cases.Bundle("12.2.0"));
        _ = new Plugin(new FakePaths(scratch.Folder.FullName, web.FullName), new FakeXml());
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["hostwebclient"] = "true",
        }).Build();
        var middleware = new VelvetfinMiddleware(
            context => { context.Response.StatusCode = StatusCodes.Status418ImATeapot; return Task.CompletedTask; },
            NullLogger<VelvetfinMiddleware>.Instance,
            new HostSettings { Resolved = true },
            configuration);
        await check(middleware);
    }

    private static async Task<(int Status, string Tag, string Encoding, long Length)> ReadAsset(
        VelvetfinMiddleware middleware, string method = "GET", string? tag = null, string? encoding = null)
    {
        using var body = new MemoryStream();
        var context = new DefaultHttpContext();
        context.Request.Path = "/web/velvetfin/velvetfin.js";
        context.Request.Method = method;
        context.Request.Headers.IfNoneMatch = tag;
        context.Request.Headers.AcceptEncoding = encoding;
        context.Response.Body = body;
        await middleware.InvokeAsync(context);
        return (context.Response.StatusCode, context.Response.Headers.ETag.ToString(),
            context.Response.Headers.ContentEncoding.ToString(), body.Length);
    }
}
