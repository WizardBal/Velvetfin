using System.Reflection;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Api;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Jellyfin.Plugin.Velvetfin.Logos;
using Jellyfin.Plugin.Velvetfin.Web;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed partial class WebCompatibilityFallbackTests
{
    private const string IndexPath = "/web/";
    private const string BootPath = "/web/velvetfin/boot.js";
    private const string ClientScriptPath = "/web/velvetfin/velvetfin.js";
    private const string CompatibilityWarning = "[Velvetfin] The installed jellyfin-web build is unsupported or could not be read; Velvetfin is leaving the standard web client unchanged";

    [Fact(DisplayName = "VF-0413 native API and playback requests never inspect incompatible or missing web files /Items/123/Images/Primary")]
    public Task NativeItemImageDoesNotInspectMissingWebFiles() =>
        AssertNativeRouteWithoutWebInspection("/Items/123/Images/Primary");

    [Fact(DisplayName = "VF-0413 native API and playback requests never inspect incompatible or missing web files /Videos/123/stream")]
    public Task NativePlaybackDoesNotInspectMissingWebFiles() =>
        AssertNativeRouteWithoutWebInspection("/Videos/123/stream");

    [Fact(DisplayName = "VF-0413 native API and playback requests never inspect incompatible or missing web files /Velvetfin/Settings")]
    public Task SettingsRouteDoesNotInspectMissingWebFiles() =>
        AssertNativeRouteWithoutWebInspection("/Velvetfin/Settings");

    [Fact(DisplayName = "VF-0413 unknown jellyfin-web version leaves native request responsible /web/")]
    public Task RejectsUnknownBundleForIndex() =>
        WithFixtureAsync(fixture => fixture.AssertFallsThroughAsync(IndexPath));

    [Fact(DisplayName = "VF-0413 unknown jellyfin-web version leaves native request responsible /web/velvetfin/boot.js")]
    public Task RejectsUnknownBundleForOwnedBoot() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertFallsThroughAsync(BootPath);
        fixture.WriteBundle("12.2.0");
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(9_999));
        await fixture.AssertFallsThroughAsync(BootPath);
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(1));

        await fixture.AssertOwnsBootAsync();
    });

    [Fact(DisplayName = "VF-0413 unknown jellyfin-web version leaves native request responsible /web/velvetfin/velvetfin.js")]
    public Task RejectsUnknownBundleForClientScript() =>
        WithFixtureAsync(fixture => fixture.AssertFallsThroughAsync(ClientScriptPath));

    [Fact(DisplayName = "VF-0413 unsupported web version emits one lifecycle warning")]
    public Task UnsupportedVersionWarnsOnce() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertFallsThroughAsync(IndexPath);
        await fixture.AssertFallsThroughAsync(BootPath);
        fixture.Clock.Advance(TimeSpan.FromSeconds(10));
        await fixture.AssertFallsThroughAsync(ClientScriptPath);

        var entry = Assert.Single(fixture.Logger.Entries);
        Assert.Equal(LogLevel.Warning, entry.Level);
        Assert.Equal(0, entry.Event.Id);
        Assert.Null(entry.Event.Name);
        Assert.Null(entry.Error);
        Assert.Equal(CompatibilityWarning, entry.Message);
        Assert.Equal(new KeyValuePair<string, object?>("{OriginalFormat}", CompatibilityWarning), Assert.Single(entry.Fields));
    });

    [Fact(DisplayName = "M-8 disabled compatibility warnings skip the sink and still fall through")]
    public Task DisabledCompatibilityWarningsKeepNativeFallbackSilent() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertFallsThroughAsync(IndexPath);

        Assert.Empty(fixture.Logger.Entries);
    }, warningsEnabled: false);

    [Fact(DisplayName = "VF-0413 already-open pages retain authenticated visibility-filtered read-only settings on unknown web versions")]
    public Task UnsupportedBundlePreservesAuthenticatedReadOnlySettings() => WithFixtureAsync(async fixture =>
    {
        var plugin = Assert.IsType<Plugin>(Plugin.Instance);
        var reader = new User("reader", "auth", "reset") { Id = Guid.NewGuid() };
        var visible = new AccessItem(reader.Id) { Id = Guid.NewGuid() };
        var filtered = new AccessItem(Guid.NewGuid()) { Id = Guid.NewGuid() };
        var visibleId = visible.Id.ToString("N");
        var filteredId = filtered.Id.ToString("N");
        plugin.UpdateConfiguration(new PluginConfiguration
        {
            DefaultHiddenLibraries = visibleId + "," + filteredId,
            EnglishLogos = true,
            HeroCollection = "Saved collection",
            HeroTag = "Saved tag",
        });

        var logoFolder = Path.Combine(plugin.Paths.DataPath, "logo-state");
        using var logoState = new LogoStateFolderScope(logoFolder);
        LogoState.Save(new()
        {
            [visible.Id] = new() { Stamp = "visible retained", Result = LogoState.Text },
            [filtered.Id] = new() { Stamp = "filtered retained", Result = LogoState.Text },
        });
        var logoRevision = LogoState.Revision;
        var logoFile = Path.Combine(logoFolder, "english-logos.json");
        var settingsFile = plugin.ConfigurationFilePath;
        var originalStamp = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        File.SetLastWriteTimeUtc(logoFile, originalStamp);
        File.SetLastWriteTimeUtc(settingsFile, originalStamp);
        var logoStamp = File.GetLastWriteTimeUtc(logoFile);
        var settingsStamp = File.GetLastWriteTimeUtc(settingsFile);
        var logoBytes = File.ReadAllBytes(logoFile);
        var settingsBytes = File.ReadAllBytes(settingsFile);

        await fixture.AssertFallsThroughAsync(BootPath);
        var controller = new VelvetfinController(
            ServiceProxy.Create<IUserManager>(new Users(reader)),
            ServiceProxy.Create<ILibraryManager>(new Library([visible, filtered])))
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", reader.Id.ToString())], "test")),
                },
            },
        };
        var actual = AuthenticatedSettingsControllerFixture.ReadSettingsResponse(controller.GetSettings());
        var expected = JsonSerializer.SerializeToElement(new
        {
            heroCollection = "Saved collection",
            heroTag = "Saved tag",
            defaultHidden = new[] { visibleId },
            textTitles = Array.Empty<string>(),
        });

        Assert.True(JsonElement.DeepEquals(expected, actual), $"Expected settings {expected}, observed {actual}.");
        Assert.Equal(logoBytes, File.ReadAllBytes(logoFile));
        Assert.Equal(settingsBytes, File.ReadAllBytes(settingsFile));
        Assert.Equal(logoStamp, File.GetLastWriteTimeUtc(logoFile));
        Assert.Equal(settingsStamp, File.GetLastWriteTimeUtc(settingsFile));
        Assert.Equal(logoRevision, LogoState.Revision);
    }, bundleVersion: "99.0.0");

    private static Task AssertNativeRouteWithoutWebInspection(string path) => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertFallsThroughAsync(path);

        Assert.Empty(fixture.Logger.Entries);
    }, bundleVersion: null);

    private static async Task WithFixtureAsync(Func<Fixture, Task> test, string? bundleVersion = "99.0.0", bool warningsEnabled = true,
        bool errorsEnabled = true)
    {
        using var scratch = new ServerTestDirectory("web-compatibility-fallback");
        using var pluginState = new PluginInstanceScope();
        var web = scratch.Folder.CreateSubdirectory("web");
        File.WriteAllText(Path.Combine(web.FullName, "index.html"),
            """<html><head><script defer src="main.jellyfin.bundle.js?fixture"></script></head><body></body></html>""");
        var fixture = new Fixture(web.FullName, warningsEnabled, errorsEnabled);
        if (bundleVersion is not null)
        {
            fixture.WriteBundle(bundleVersion);
        }

        _ = new Plugin(new FakePaths(scratch.Folder.FullName, web.FullName), new FakeXml());
        await test(fixture);
    }

    private sealed partial class Fixture
    {
        private readonly VelvetfinMiddleware middleware;
        private int nativeCalls;

        public Fixture(string web, bool warningsEnabled, bool errorsEnabled)
        {
            this.IndexFilePath = Path.Combine(web, "index.html");
            this.BundlePath = Path.Combine(web, "main.jellyfin.bundle.js");
            this.Logger = new CaptureLogger(warningsEnabled, errorsEnabled);
            this.middleware = this.CreateMiddleware(hostsWebClient: true, context =>
            {
                this.nativeCalls++;
                context.Response.StatusCode = StatusCodes.Status418ImATeapot;
                return Task.CompletedTask;
            });
        }

        private VelvetfinMiddleware CreateMiddleware(bool hostsWebClient, RequestDelegate next)
        {
            var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["hostwebclient"] = hostsWebClient ? "true" : "false",
            }).Build();
            return new VelvetfinMiddleware(next, this.Logger, new HostSettings { Resolved = true }, configuration, this.Clock);
        }

        public ManualWebTime Clock { get; } = new();

        public string IndexFilePath { get; }

        public string BundlePath { get; }

        public CaptureLogger Logger { get; }

        public void WriteBundle(string version) =>
            File.WriteAllText(this.BundlePath, WebCompatibility20Cases.Bundle(version));

        public async Task AssertFallsThroughAsync(string? path)
        {
            var previousCalls = this.nativeCalls;
            var response = await this.RequestAsync(path);

            Assert.Equal(StatusCodes.Status418ImATeapot, response.Status);
            Assert.Empty(response.Body);
            Assert.Equal(previousCalls + 1, this.nativeCalls);
        }

        public async Task AssertOwnsBootAsync()
        {
            var previousCalls = this.nativeCalls;
            var response = await this.RequestAsync(BootPath);
            using var asset = typeof(Plugin).Assembly.GetManifestResourceStream("Velvetfin.boot.js")
                ?? throw new InvalidOperationException("The embedded boot script is missing.");
            using var expected = new MemoryStream();
            await asset.CopyToAsync(expected);

            Assert.Equal(StatusCodes.Status200OK, response.Status);
            Assert.Equal("text/javascript; charset=utf-8", response.ContentType);
            Assert.NotEmpty(response.Body);
            Assert.Equal(expected.ToArray(), response.Body);
            Assert.Equal(previousCalls, this.nativeCalls);
        }

        public async Task AssertOwnsIndexAsync()
        {
            var previousCalls = this.nativeCalls;
            var response = await this.RequestAsync(IndexPath);
            var html = Encoding.UTF8.GetString(response.Body);

            Assert.Equal(StatusCodes.Status200OK, response.Status);
            Assert.Equal("text/html; charset=utf-8", response.ContentType);
            Assert.Contains("main.jellyfin.bundle.js?fixture", html, StringComparison.Ordinal);
            Assert.Contains("id=\"velvetfin-config\"", html, StringComparison.Ordinal);
            Assert.Equal(previousCalls, this.nativeCalls);
        }

        public void AssertMissingResourceFails(string resource)
        {
            var method = typeof(VelvetfinMiddleware).GetMethod("ReadResource", BindingFlags.Instance | BindingFlags.NonPublic);
            Assert.NotNull(method);

            var invocation = Assert.Throws<TargetInvocationException>(() =>
                method.Invoke(this.middleware, [resource, "text/plain", true]));
            var missing = Assert.IsType<FileNotFoundException>(invocation.InnerException);
            Assert.Equal("Missing embedded resource " + resource, missing.Message);
        }

        private async Task<(int Status, string? ContentType, byte[] Body)> RequestAsync(string? path)
        {
            var wire = await this.ReadWireAsync(path);
            return (wire.Response.StatusCode, wire.Response.ContentType, wire.Body);
        }

        public async Task<WireResponse> ReadOwnedWireAsync(string path, string? accept = null, string? ifNoneMatch = null,
            string method = "GET", string? version = null)
        {
            var before = this.nativeCalls;
            var wire = await this.ReadWireAsync(path, accept, ifNoneMatch, method, version);
            Assert.Equal(before, this.nativeCalls);
            return wire;
        }

        private async Task<WireResponse> ReadWireAsync(string? path, string? accept = null, string? ifNoneMatch = null,
            string method = "GET", string? version = null)
        {
            using var body = new WireBody();
            var context = new DefaultHttpContext();
            context.Request.Method = method;
            context.Request.Headers.AcceptEncoding = accept;
            context.Request.Headers.IfNoneMatch = ifNoneMatch;
            if (version is not null)
            {
                context.Request.QueryString = QueryString.Create("v", version);
            }

            if (path is null)
            {
                context.Features.Get<IHttpRequestFeature>()!.Path = null!;
            }
            else
            {
                context.Request.Path = path;
            }

            context.Response.Body = body;
            await this.middleware.InvokeAsync(context);

            return new WireResponse(context.Response, body.ToArray(), body.Writes);
        }
    }

    private sealed record LogEntry(
        LogLevel Level, EventId Event, Exception? Error, string Message, KeyValuePair<string, object?>[] Fields);

    private sealed class CaptureLogger(bool warningsEnabled, bool errorsEnabled) : ILogger<VelvetfinMiddleware>
    {
        public List<LogEntry> Entries { get; } = new();

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel level) => (warningsEnabled || level != LogLevel.Warning) && (errorsEnabled || level != LogLevel.Error);

        public void Log<TState>(LogLevel level, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            this.Entries.Add(new LogEntry(level, eventId, exception, formatter(state, exception),
                state is IEnumerable<KeyValuePair<string, object?>> fields ? fields.ToArray() : []));
        }
    }

    private sealed class Users(User reader)
    {
        public User? GetUserById(Guid id) => id == reader.Id ? reader : null;
    }

    private sealed class Library(AccessItem[] items)
    {
        public BaseItem? GetItemById(Guid id) => items.SingleOrDefault(item => item.Id == id);
    }

    private sealed class AccessItem(Guid allowedActor) : BaseItem
    {
        public override bool IsVisibleStandalone(User user) => user.Id == allowedActor;
    }
}
