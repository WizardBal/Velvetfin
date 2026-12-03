using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Xml;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Api;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Jellyfin.Plugin.Velvetfin.Web;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class SettingsStartupReadTests
{
    private const string BootPath = "/web/velvetfin/boot.js";
    private const string IndexPath = "/web/index.html";
    private const string Refusal = "Velvetfin's original settings could not be read or migrated. Repair the original settings file and restart Jellyfin before saving.";
    private const string UnreadableFormat = "[Velvetfin] Couldn't read the original settings at {Path}: {Reason}; the original is preserved and saving is blocked until it is repaired";

    [Fact(DisplayName = "VF-0403 base-class default loading cannot overwrite unreadable current settings")]
    public void StartupPreservesTheOriginalMalformedXml()
    {
        using var scratch = new ServerTestDirectory("settings-startup-original");
        using var pluginState = new PluginInstanceScope();
        var fixture = new StartupFixture(scratch.Folder.FullName);

        _ = fixture.Owner.Configuration;

        Assert.False(fixture.Owner.ConfigurationAvailable);
        Assert.Equal(fixture.Original, File.ReadAllBytes(fixture.SettingsPath));
    }

    [Fact(DisplayName = "unreadable settings do not create a migration backup or apply migration")]
    public void StartupDoesNotMigrateMalformedSettings()
    {
        using var scratch = new ServerTestDirectory("settings-startup-backup");
        using var pluginState = new PluginInstanceScope();
        var fixture = new StartupFixture(scratch.Folder.FullName);

        Assert.False(Directory.Exists(Path.Combine(fixture.Owner.Paths.DataPath, "velvetfin", "config-backups")));
        Assert.Equal(fixture.Original, File.ReadAllBytes(fixture.SettingsPath));
    }

    [Fact(DisplayName = "VF-0403 unreadable settings never expose manufactured defaults to clients")]
    public void UnreadableSettingsBlockAuthenticatedReads()
    {
        using var scratch = new ServerTestDirectory("settings-startup-read-gate");
        using var pluginState = new PluginInstanceScope();
        var fixture = new StartupFixture(scratch.Folder.FullName);

        AssertUnavailable(fixture.Controller);

        fixture.RepairAndRestart();
        AssertRepairedSettingsAreServed(fixture.Controller);
    }

    [Fact(DisplayName = "dashboard schema stays available with camelCase limits and Featured choices while settings are unreadable")]
    public void DashboardSchemaStaysAvailableWhileSettingsAreUnreadable()
    {
        using var scratch = new ServerTestDirectory("settings-startup-schema");
        using var pluginState = new PluginInstanceScope();
        var fixture = new StartupFixture(scratch.Folder.FullName);
        Assert.False(fixture.Owner.ConfigurationAvailable);

        var schema = Assert.IsType<ContentHttpResult>(fixture.Controller.GetSchema());

        Assert.Equal(StatusCodes.Status200OK, schema.StatusCode);
        Assert.Equal("application/json; charset=utf-8", schema.ContentType);
        Assert.NotNull(schema.ResponseContent);
        using var actual = JsonDocument.Parse(schema.ResponseContent);
        var expected = JsonSerializer.SerializeToElement(new
        {
            ranges = SettingsSchema.Ranges,
            heroChoices = SettingsSchema.HeroChoices,
        }, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
        Assert.True(JsonElement.DeepEquals(expected, actual.RootElement), $"Expected schema {expected}, observed {actual.RootElement}.");
    }

    [Fact(DisplayName = "VF-0403 unreadable settings leave the standard web client responsible")]
    public async Task UnreadableSettingsLeaveBootToTheNativeHandler()
    {
        using var scratch = new ServerTestDirectory("settings-startup-web-fallback");
        using var pluginState = new PluginInstanceScope();
        var fixture = new StartupFixture(scratch.Folder.FullName);

        await fixture.AssertFallsThroughAsync(BootPath);

        fixture.RepairAndRestart();
        var boot = await fixture.RequestWebAsync(BootPath);
        Assert.Equal(StatusCodes.Status200OK, boot.Status);
        Assert.Equal("text/javascript; charset=utf-8", boot.ContentType);
        using var resource = typeof(Plugin).Assembly.GetManifestResourceStream("Velvetfin.boot.js");
        Assert.NotNull(resource);
        using var expected = new MemoryStream();
        await resource.CopyToAsync(expected);
        Assert.Equal(expected.ToArray(), boot.Body);
        Assert.Equal(1, fixture.NativeCalls);
    }

    [Fact(DisplayName = "VF-0403 explicit updates cannot discard unreadable settings")]
    public void ExplicitUpdatePreservesMalformedSettings()
    {
        using var scratch = new ServerTestDirectory("settings-startup-update-refusal");
        using var pluginState = new PluginInstanceScope();
        var fixture = new StartupFixture(scratch.Folder.FullName);

        AssertRejectedUpdate(fixture);

        Assert.Equal(fixture.Original, File.ReadAllBytes(fixture.SettingsPath));
        Assert.False(File.Exists(fixture.SettingsPath + ".save-journal"));
    }

    [Fact(DisplayName = "VF-0403 unreadable settings warn once with the original path")]
    public void UnreadableSettingsWarnOnceWithOriginalPath()
    {
        using var scratch = new ServerTestDirectory("settings-startup-warning");
        using var pluginState = new PluginInstanceScope();
        var fixture = new StartupFixture(scratch.Folder.FullName);

        var warning = Assert.Single(fixture.Logger.Entries);
        Assert.Equal(LogLevel.Warning, warning.Level);
        Assert.Equal(0, warning.Id.Id);
        Assert.Null(warning.Id.Name);
        var error = Assert.IsType<InvalidOperationException>(warning.Error);
        Assert.IsType<XmlException>(error.InnerException);
        Assert.Equal($"[Velvetfin] Couldn't read the original settings at {fixture.SettingsPath}: {error.Message}; the original is preserved and saving is blocked until it is repaired", warning.Message);
        Assert.Equal(new KeyValuePair<string, object?>[]
        {
            new("Path", fixture.SettingsPath),
            new("Reason", error.Message),
            new("{OriginalFormat}", UnreadableFormat),
        }, warning.Fields);
        AssertRejectedUpdate(fixture);
        Assert.Same(warning, Assert.Single(fixture.Logger.Entries));
        Assert.Equal(fixture.Original, File.ReadAllBytes(fixture.SettingsPath));
    }

    [Fact(DisplayName = "VF-0403 disabled unreadable-settings warning skips the sink and preserves native fallback")]
    public async Task DisabledWarningPreservesNativeFallback()
    {
        using var scratch = new ServerTestDirectory("settings-startup-muted");
        using var pluginState = new PluginInstanceScope();
        var fixture = new StartupFixture(scratch.Folder.FullName, warningsEnabled: false);

        Assert.False(fixture.Owner.ConfigurationAvailable);
        AssertUnavailable(fixture.Controller);
        AssertRejectedUpdate(fixture);
        await fixture.AssertFallsThroughAsync(IndexPath);
        Assert.Equal(fixture.Original, File.ReadAllBytes(fixture.SettingsPath));
        Assert.Empty(fixture.Logger.Entries);

        fixture.RepairAndRestart();
        var index = await fixture.RequestWebAsync(IndexPath);
        Assert.Equal(StatusCodes.Status200OK, index.Status);
        Assert.Equal("text/html; charset=utf-8", index.ContentType);
        Assert.Contains("id=\"velvetfin-config\"", Encoding.UTF8.GetString(index.Body), StringComparison.Ordinal);
        Assert.Equal(1, fixture.NativeCalls);
    }

    [Fact(DisplayName = "VF-0403 repairing settings restores the saved values on next startup")]
    public void RepairRestoresSavedSettingsOnNextStartup()
    {
        using var scratch = new ServerTestDirectory("settings-startup-repair");
        using var pluginState = new PluginInstanceScope();
        var fixture = new StartupFixture(scratch.Folder.FullName);
        Assert.False(fixture.Owner.ConfigurationAvailable);

        var (repaired, original) = fixture.RepairAndRestart();

        Assert.NotSame(fixture.Owner, repaired);
        Assert.Same(repaired, Plugin.Instance);
        Assert.True(repaired.ConfigurationAvailable);
        Assert.Equal("#123456", repaired.Configuration.AccentColor);
        Assert.Equal(original, File.ReadAllBytes(fixture.SettingsPath));
        AssertRepairedSettingsAreServed(fixture.Controller);
    }

    private static void AssertUnavailable(VelvetfinController controller) =>
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(controller.GetSettings()).StatusCode);

    private static void AssertRepairedSettingsAreServed(VelvetfinController controller)
    {
        var result = AuthenticatedSettingsControllerFixture.ReadSettingsResponse(controller.GetSettings());
        Assert.Equal("repaired settings", result.GetProperty("heroTag").GetString());
    }

    private static void AssertRejectedUpdate(StartupFixture fixture)
    {
        var error = Assert.Throws<InvalidOperationException>(() =>
            fixture.Owner.UpdateConfiguration(new PluginConfiguration { AccentColor = "#abcdef" }));
        Assert.Equal(Refusal, error.Message);
    }

    private sealed class StartupFixture
    {
        private readonly FakePaths paths;
        private readonly FakeXml xml = new();
        private readonly VelvetfinMiddleware middleware;

        public StartupFixture(string root, bool warningsEnabled = true)
        {
            var web = Directory.CreateDirectory(Path.Combine(root, "web"));
            File.WriteAllText(Path.Combine(web.FullName, "index.html"),
                """<html><head><script src="main.jellyfin.bundle.js?fixture"></script></head><body>Native Jellyfin</body></html>""");
            File.WriteAllText(Path.Combine(web.FullName, "main.jellyfin.bundle.js"), WebCompatibility20Cases.Bundle("12.2.0"));
            this.paths = new FakePaths(root, web.FullName);
            this.SettingsPath = CurrentSettingsFixture.SettingsFile(this.paths);
            Directory.CreateDirectory(this.paths.PluginConfigurationsPath);
            File.WriteAllBytes(this.SettingsPath, this.Original);
            this.Logger = new SettingsLogCapture(warningsEnabled);
            this.Owner = new Plugin(this.paths, this.xml, this.Logger);
            this.Controller = AuthenticatedSettingsControllerFixture.Create();
            var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["hostwebclient"] = "true",
            }).Build();
            this.middleware = new VelvetfinMiddleware(context =>
            {
                this.NativeCalls++;
                context.Response.StatusCode = StatusCodes.Status418ImATeapot;
                return Task.CompletedTask;
            }, NullLogger<VelvetfinMiddleware>.Instance, new HostSettings { Resolved = true }, configuration);
        }

        public byte[] Original { get; } = "<PluginConfiguration><AccentColor>#123456"u8.ToArray();
        public string SettingsPath { get; }
        public Plugin Owner { get; }
        public VelvetfinController Controller { get; }
        public SettingsLogCapture Logger { get; }
        public int NativeCalls { get; private set; }

        public (Plugin Owner, byte[] StoredBytes) RepairAndRestart()
        {
            this.xml.SerializeToFile(new PluginConfiguration { AccentColor = "#123456", HeroTag = "repaired settings" }, this.SettingsPath);
            var bytes = File.ReadAllBytes(this.SettingsPath);
            return (new Plugin(this.paths, this.xml, this.Logger), bytes);
        }

        public async Task AssertFallsThroughAsync(string path)
        {
            var previousCalls = this.NativeCalls;
            var response = await this.RequestWebAsync(path);
            Assert.Equal(StatusCodes.Status418ImATeapot, response.Status);
            Assert.Empty(response.Body);
            Assert.Equal(previousCalls + 1, this.NativeCalls);
        }

        public async Task<(int Status, string? ContentType, byte[] Body)> RequestWebAsync(string path)
        {
            using var body = new MemoryStream();
            var context = new DefaultHttpContext();
            context.Request.Method = HttpMethods.Get;
            context.Request.Path = path;
            context.Response.Body = body;
            await this.middleware.InvokeAsync(context);

            return (context.Response.StatusCode, context.Response.ContentType, body.ToArray());
        }
    }
}

internal sealed class AuthenticatedSettingsControllerFixture
{
    private readonly User reader = new("settings-reader", "auth", "reset") { Id = Guid.NewGuid() };

    internal static JsonElement ReadSettingsResponse(object action)
    {
        var result = Assert.IsAssignableFrom<IResult>(action);
        Assert.Equal(StatusCodes.Status200OK, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);
        Assert.Equal("application/json; charset=utf-8", Assert.IsAssignableFrom<IContentTypeHttpResult>(result).ContentType);
        var payload = Assert.IsAssignableFrom<IValueHttpResult>(result).Value;
        Assert.NotNull(payload);
        return JsonSerializer.SerializeToElement(payload, PublicConfig.JsonOptions);
    }

    internal static VelvetfinController Create()
    {
        var services = new AuthenticatedSettingsControllerFixture();
        return Create(ServiceProxy.Create<IUserManager>(services), ServiceProxy.Create<ILibraryManager>(services), services.reader.Id);
    }

    internal static VelvetfinController Create(IUserManager users, ILibraryManager? library, Guid actorId) =>
        new(users, library)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", actorId.ToString())], "test")),
                },
            },
        };

    public User? GetUserById(Guid id) => id == this.reader.Id ? this.reader : null;
    public BaseItem? GetItemById(Guid id) => null;
}
