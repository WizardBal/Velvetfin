using System.Net;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Velvetfin.Tests;

internal sealed class NetworkBootRouteFixture
{
    private readonly VelvetfinMiddleware middleware;
    private int nativeCalls;

    private NetworkBootRouteFixture(HostSettings policy, TimeProvider? clock)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["hostwebclient"] = "true",
        }).Build();
        this.middleware = new VelvetfinMiddleware(
            context =>
            {
                this.nativeCalls++;
                context.Response.StatusCode = StatusCodes.Status418ImATeapot;
                return Task.CompletedTask;
            },
            NullLogger<VelvetfinMiddleware>.Instance,
            policy,
            configuration,
            clock);
    }

    internal static async Task WithAsync(
        HostSettings policy, Func<NetworkBootRouteFixture, Task> test, TimeProvider? clock = null)
    {
        using var scratch = new ServerTestDirectory("network-boot-route");
        using var pluginState = new PluginInstanceScope();
        var web = scratch.Folder.CreateSubdirectory("web");
        File.Copy(Path.Combine(AppContext.BaseDirectory, "index.html"), Path.Combine(web.FullName, "index.html"));
        File.WriteAllText(Path.Combine(web.FullName, "main.jellyfin.bundle.js"), WebCompatibility20Cases.Bundle("12.2.0"));
        _ = new Plugin(new FakePaths(scratch.Folder.FullName, web.FullName), new FakeXml());
        await test(new NetworkBootRouteFixture(policy, clock));
    }

    internal async Task AssertRequestAsync(string peer, bool allowed, string? forwardedFor = null, string? forwardedProto = null)
    {
        var previousNativeCalls = this.nativeCalls;
        var request = new DefaultHttpContext();
        request.Connection.RemoteIpAddress = IPAddress.Parse(peer);
        request.Request.Method = "GET";
        request.Request.Path = "/web/velvetfin/boot.js";
        if (forwardedFor is not null)
        {
            request.Request.Headers["X-Forwarded-For"] = forwardedFor;
        }

        if (forwardedProto is not null)
        {
            request.Request.Headers["X-Forwarded-Proto"] = forwardedProto;
        }

        using var body = new MemoryStream();
        request.Response.Body = body;

        await this.middleware.InvokeAsync(request);

        if (allowed)
        {
            Assert.Equal(previousNativeCalls, this.nativeCalls);
            Assert.Equal(StatusCodes.Status200OK, request.Response.StatusCode);
            Assert.Equal("text/javascript; charset=utf-8", request.Response.ContentType);
            using var boot = typeof(Plugin).Assembly.GetManifestResourceStream("Velvetfin.boot.js")
                ?? throw new InvalidOperationException("The embedded boot script is missing.");
            using var expected = new MemoryStream();
            await boot.CopyToAsync(expected);
            Assert.True(expected.Length > 0);
            Assert.Equal(expected.ToArray(), body.ToArray());
        }
        else
        {
            Assert.Equal(previousNativeCalls + 1, this.nativeCalls);
            Assert.Equal(StatusCodes.Status418ImATeapot, request.Response.StatusCode);
            Assert.Equal(0, body.Length);
        }
    }
}
