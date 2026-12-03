using System.Text;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Jellyfin.Plugin.Velvetfin.Logos;
using MediaBrowser.Controller.Library;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebStartupTests
{
    private const string HomeCssRoute = "/web/velvetfin/home.css";

    [Fact(DisplayName = "settings change -> new version and tokens")]
    public Task SavedSettingsChangeTheServedVersionAndTokens() => WithNativeHostAsync(async fixture =>
    {
        var (originalIndex, originalVersion) = await ReadVersionedIndexAsync(fixture.Client);
        var original = await ReadVersionedHomeAsync(fixture.Client, originalVersion);
        Assert.Contains("@font-face", original, StringComparison.Ordinal);
        Assert.Contains("--mq-accent-rgb: 229 9 20;", original, StringComparison.Ordinal);
        Assert.Contains("--mq-bg-rgb: 11 12 15;", original, StringComparison.Ordinal);
        fixture.Plugin.UpdateConfiguration(new PluginConfiguration { AccentColor = "#0a84ff", Background = "oled", Font = "system" });

        var (updatedIndex, updatedVersion) = await ReadVersionedIndexAsync(fixture.Client);
        var updated = await ReadVersionedHomeAsync(fixture.Client, updatedVersion);

        Assert.NotEqual(originalVersion, updatedVersion);
        Assert.NotEqual(originalIndex, updatedIndex);
        Assert.NotEqual(original, updated);
        Assert.Contains("--mq-accent-rgb: 10 132 255;", updated, StringComparison.Ordinal);
        Assert.Contains("--mq-bg-rgb: 0 0 0;", updated, StringComparison.Ordinal);
        Assert.DoesNotContain("@font-face", updated, StringComparison.Ordinal);
        using var stale = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, $"{HomeCssRoute}?v={originalVersion}", accept: "identity");
        AssertNativeRepresentationHeaders(stale, "text/css", $"\"mq-{updatedVersion}\"", RevalidateCacheControl, varies: true);
        Assert.Equal(updated, Encoding.UTF8.GetString(await ReadNativeRepresentationAsync(stale)));
    });

    [Fact(DisplayName = "collection and hidden libraries stay private")]
    public Task SavedCollectionAndHiddenLibrariesStayPrivate() => WithNativeHostAsync(async fixture =>
    {
        var (originalIndex, originalVersion) = await ReadVersionedIndexAsync(fixture.Client);
        var saved = new PluginConfiguration
        {
            HeroCollection = "SavedPrivateCollectionMarker",
            DefaultHiddenLibraries = Guid.NewGuid().ToString("N") + "," + Guid.NewGuid().ToString("N"),
        };
        fixture.Plugin.UpdateConfiguration(saved);
        var resaved = ReadSavedSettings(fixture.Plugin);
        Assert.Equal(saved.HeroCollection, resaved.HeroCollection);
        Assert.Equal(saved.DefaultHiddenLibraries, resaved.DefaultHiddenLibraries);

        var (updated, version) = await ReadVersionedIndexAsync(fixture.Client);

        using var publicConfig = JsonDocument.Parse(WebCompatibilityFallbackTests.ReadInlineConfiguration(updated));
        Assert.False(publicConfig.RootElement.TryGetProperty("heroCollection", out _));
        Assert.False(publicConfig.RootElement.TryGetProperty("defaultHidden", out _));
        Assert.False(publicConfig.RootElement.TryGetProperty("defaultHiddenLibraries", out _));
        Assert.DoesNotContain(saved.HeroCollection, updated, StringComparison.Ordinal);
        foreach (var library in saved.DefaultHiddenLibraries.Split(','))
        {
            Assert.DoesNotContain(library, updated, StringComparison.OrdinalIgnoreCase);
        }

        Assert.Equal(originalVersion, version);
        Assert.Equal(originalIndex, updated);
    });

    [Fact(DisplayName = "public config follows the dashboard")]
    public Task PublishedConfigurationFollowsDashboardSettings() => WithNativeHostAsync(async fixture =>
    {
        fixture.Plugin.UpdateConfiguration(new PluginConfiguration { ServiceStyle = "tiles" });
        var (original, originalVersion) = await ReadVersionedIndexAsync(fixture.Client);
        AssertPublishedAppearance(original, "tiles", allowLook: true,
            new { accent = "#e50914", background = "graphite", play = "white", radius = 14, blur = 24 });
        fixture.Plugin.UpdateConfiguration(new PluginConfiguration
        {
            AccentColor = "#0a84ff", Background = "oled", PlayButton = "accent", ServiceStyle = "bar", AllowUserLook = false,
            CornerRadius = 20, GlassBlur = 18,
        });

        var (updated, version) = await ReadVersionedIndexAsync(fixture.Client);

        Assert.NotEqual(originalVersion, version);
        AssertPublishedAppearance(updated, "bar", allowLook: false,
            new { accent = "#0a84ff", background = "oled", play = "accent", radius = 20, blur = 18 });
    });

    [Fact(DisplayName = "Settings refuse an unresolvable library context")]
    public Task SavedConfigurationCannotBypassMissingLibraryContext()
    {
        var actor = new User("saved-settings-reader", "auth", "reset") { Id = Guid.NewGuid() };
        var users = ServiceProxy.Create<IUserManager>(new KnownSettingsActor(actor));
        Assert.Same(actor, users.GetUserById(actor.Id));
        return WithNativeHostAsync(async fixture =>
        {
            await ReadAuthenticatedSchemaAsync(fixture.Client, actor.Id);
            await ReadUnavailableSettingsAsync(fixture.Client, actor.Id);
            var saved = new PluginConfiguration { HeroCollection = "MissingLibraryCollectionMarker", DefaultHiddenLibraries = Guid.NewGuid().ToString("N") };
            fixture.Plugin.UpdateConfiguration(saved);
            Assert.True(fixture.Plugin.ConfigurationAvailable);
            Assert.Equal(saved.DefaultHiddenLibraries, ReadSavedSettings(fixture.Plugin).DefaultHiddenLibraries);

            var problem = await ReadUnavailableSettingsAsync(fixture.Client, actor.Id);

            Assert.DoesNotContain(saved.HeroCollection, problem.GetRawText(), StringComparison.Ordinal);
            Assert.DoesNotContain(saved.DefaultHiddenLibraries, problem.GetRawText(), StringComparison.Ordinal);
        }, users: users);
    }

    [Fact(DisplayName = "tiles chosen again after the 1.2 upgrade is respected")]
    public Task TilesCanBeChosenAgainAfterThe12Upgrade() => WithNativeHostAsync(async fixture =>
    {
        var xml = new FakeXml();
        xml.SerializeToFile(new PluginConfiguration { ConfigVersion = 4, ServiceStyle = "bar" }, fixture.Plugin.ConfigurationFilePath);
        var upgraded = new Plugin(fixture.Plugin.Paths, xml);
        Assert.True(upgraded.ConfigurationAvailable);
        Assert.Equal(4, upgraded.Configuration.ConfigVersion);
        Assert.Equal("bar", upgraded.Configuration.ServiceStyle);
        var (warm, initialVersion) = await ReadVersionedIndexAsync(fixture.Client);
        Assert.Equal("bar", ReadPublishedServiceStyle(warm));
        upgraded.UpdateConfiguration(new PluginConfiguration { ConfigVersion = PluginConfiguration.CurrentVersion, ServiceStyle = "tiles" });

        var (updated, version) = await ReadVersionedIndexAsync(fixture.Client);

        Assert.NotEqual(initialVersion, version);
        Assert.Equal("tiles", ReadPublishedServiceStyle(updated));
        var stored = ReadSavedSettings(upgraded);
        Assert.Equal("tiles", stored.ServiceStyle);
        Assert.Equal(PluginConfiguration.CurrentVersion, stored.ConfigVersion);
        var restarted = new Plugin(upgraded.Paths, xml);
        Assert.True(restarted.ConfigurationAvailable);
        Assert.Equal("tiles", restarted.Configuration.ServiceStyle);
        Assert.Equal((updated, version), await ReadVersionedIndexAsync(fixture.Client));
    });

    [Fact(DisplayName = "settings refuse an unresolvable user/library context")]
    public Task LogoToggleCannotBypassMissingUserOrLibraryContext() => WithNativeHostAsync(async fixture =>
    {
        var logoFolder = Path.Combine(fixture.Plugin.Paths.DataPath, "logo-state");
        using var logoState = new LogoStateFolderScope(logoFolder);
        var logoId = Guid.NewGuid();
        var replacementId = Guid.NewGuid();
        LogoState.Save(new()
        {
            [logoId] = new() { Result = LogoState.Text, Stamp = "stored text marker" },
            [replacementId] = new() { Result = LogoState.Replaced, Stamp = "stored replacement marker" },
        });
        Assert.Equal(logoId.ToString("N"), Assert.Single(LogoState.TextTitles()));
        Assert.Equal(LogoState.Replaced, LogoState.Snapshot()[replacementId].Result);
        var path = Path.Combine(logoFolder, "english-logos.json");
        var original = await File.ReadAllBytesAsync(path);
        var revision = LogoState.Revision;
        var actor = Guid.NewGuid();
        await ReadAuthenticatedSchemaAsync(fixture.Client, actor);
        Assert.False(fixture.Plugin.Configuration.EnglishLogos);
        await ReadUnavailableSettingsAsync(fixture.Client, actor);
        fixture.Plugin.UpdateConfiguration(new PluginConfiguration { EnglishLogos = true });
        Assert.True(ReadSavedSettings(fixture.Plugin).EnglishLogos);

        var problem = await ReadUnavailableSettingsAsync(fixture.Client, actor);

        Assert.DoesNotContain(logoId.ToString("N"), problem.GetRawText(), StringComparison.Ordinal);
        Assert.DoesNotContain(replacementId.ToString("N"), problem.GetRawText(), StringComparison.Ordinal);
        Assert.Equal(original, await File.ReadAllBytesAsync(path));
        Assert.Equal(revision, LogoState.Revision);
    });

    [Fact(DisplayName = "logo check results survive a restart")]
    public Task LogoRecordsSurviveRestartFromDisk() => WithNativeHostAsync(async fixture =>
    {
        var initialIndex = await ReadVersionedIndexAsync(fixture.Client);
        var logoFolder = Path.Combine(fixture.Plugin.Paths.DataPath, "logo-state");
        using var logoState = new LogoStateFolderScope(logoFolder);
        var text = Guid.NewGuid();
        var replaced = Guid.NewGuid();
        const string warmStamp = "saved original text stamp";
        const string reloadStamp = "saved updated text stamp";
        var before = LogoState.Revision;
        LogoState.Save(new()
        {
            [text] = new() { Stamp = warmStamp, Result = LogoState.Text },
            [replaced] = new() { Stamp = "saved replaced stamp", Result = LogoState.Replaced, HadOffers = true },
        });
        var savedRevision = LogoState.Revision;
        Assert.Equal(before + 1, savedRevision);
        Assert.Equal(text.ToString("N"), Assert.Single(LogoState.TextTitles()));
        var path = Path.Combine(logoFolder, "english-logos.json");
        var saved = await File.ReadAllTextAsync(path);
        using var records = JsonDocument.Parse(saved);
        Assert.Equal(LogoState.Text, records.RootElement.GetProperty(text.ToString("N")).GetProperty("Result").GetString());
        Assert.Equal(LogoState.Replaced, records.RootElement.GetProperty(replaced.ToString("N")).GetProperty("Result").GetString());
        var external = saved.Replace(warmStamp, reloadStamp, StringComparison.Ordinal);
        Assert.NotEqual(saved, external);
        await File.WriteAllTextAsync(path, external);
        Assert.Equal(warmStamp, LogoState.Snapshot()[text].Stamp);

        LogoState.FolderOverride = logoFolder;
        var restarted = new Plugin(fixture.Plugin.Paths, new FakeXml());

        Assert.Same(restarted, Plugin.Instance);
        Assert.True(LogoState.IsReadable);
        Assert.Equal(savedRevision + 1, LogoState.Revision);
        Assert.Equal(text.ToString("N"), Assert.Single(LogoState.TextTitles()));
        var restored = LogoState.Snapshot();
        Assert.Equal(new[] { text, replaced }.Order(), restored.Keys.Order());
        Assert.Equal(reloadStamp, restored[text].Stamp);
        Assert.Equal(LogoState.Text, restored[text].Result);
        Assert.Equal("saved replaced stamp", restored[replaced].Stamp);
        Assert.Equal(LogoState.Replaced, restored[replaced].Result);
        Assert.True(restored[replaced].HadOffers);
        Assert.Equal(Encoding.UTF8.GetBytes(external), await File.ReadAllBytesAsync(path));
        Assert.Equal(initialIndex, await ReadVersionedIndexAsync(fixture.Client));
    });

    [Fact(DisplayName = "both features off -> untouched index.html")]
    public Task DisablingBothFeaturesRestoresExactNativeIndex() => WithNativeHostAsync(async fixture =>
    {
        var (injected, _) = await ReadVersionedIndexAsync(fixture.Client);
        Assert.NotEqual(fixture.NativeIndex, injected);
        Assert.Contains("<!-- Velvetfin -->", injected, StringComparison.Ordinal);
        var original = await File.ReadAllBytesAsync(Path.Combine(fixture.Plugin.Paths.WebPath, "index.html"));
        fixture.Plugin.UpdateConfiguration(new PluginConfiguration { ThemeEnabled = false, HomeEnabled = false });
        var saved = ReadSavedSettings(fixture.Plugin);
        Assert.False(saved.ThemeEnabled);
        Assert.False(saved.HomeEnabled);

        using var response = await SendNativeWireRequestAsync(fixture.Client, HttpMethod.Get, "/web/", accept: "identity");

        AssertNativeStaticFileHeaders(response, original.LongLength);
        Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(original, await response.Content.ReadAsByteArrayAsync());
    });

    private static async Task<string> ReadVersionedHomeAsync(HttpClient client, string version)
    {
        using var response = await SendNativeWireRequestAsync(client, HttpMethod.Get, $"{HomeCssRoute}?v={version}", accept: "identity");
        AssertNativeRepresentationHeaders(response, "text/css", $"\"mq-{version}\"", ImmutableCacheControl, varies: true);
        Assert.Empty(response.Content.Headers.ContentEncoding);
        return Encoding.UTF8.GetString(await ReadNativeRepresentationAsync(response));
    }

    private static void AssertPublishedAppearance(string html, string serviceStyle, bool allowLook, object expectedLook)
    {
        using var config = JsonDocument.Parse(WebCompatibilityFallbackTests.ReadInlineConfiguration(html));
        Assert.Equal(serviceStyle, config.RootElement.GetProperty("serviceStyle").GetString());
        Assert.Equal(allowLook, config.RootElement.GetProperty("userLook").GetBoolean());
        Assert.True(JsonElement.DeepEquals(JsonSerializer.SerializeToElement(expectedLook), config.RootElement.GetProperty("look")));
    }

    private static string? ReadPublishedServiceStyle(string html)
    {
        using var config = JsonDocument.Parse(WebCompatibilityFallbackTests.ReadInlineConfiguration(html));
        return config.RootElement.GetProperty("serviceStyle").GetString();
    }

    private static PluginConfiguration ReadSavedSettings(Plugin plugin) => Assert.IsType<PluginConfiguration>(
        new FakeXml().DeserializeFromFile(typeof(PluginConfiguration), plugin.ConfigurationFilePath));

    private sealed class KnownSettingsActor(User actor)
    {
        public User? GetUserById(Guid id) => id == actor.Id ? actor : null;
    }
}
