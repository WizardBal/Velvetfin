using System.Net;
using System.Text.Json;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Jellyfin.Plugin.Velvetfin.Logos;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class SettingsAccessTests
{
    [Fact(DisplayName = "VF-0012 authenticated settings preserve the JSON shape and never hide legacy artwork")]
    public async Task AuthenticatedSettingsPreserveJsonShapeAndNativeArtwork()
    {
        using var scratch = new ServerTestDirectory("settings-artwork-http");
        using var pluginState = new PluginInstanceScope();
        var logoFolder = Path.Combine(scratch.Folder.FullName, "logo-state");
        using var logoState = new LogoStateFolderScope(logoFolder);
        var web = scratch.Folder.CreateSubdirectory("web");
        var access = new Fixture(scratch.Folder.FullName, webDirectory: web.FullName);
        var artwork = new ArtworkFixture(access, logoFolder);
        var originalBytes = File.ReadAllBytes(artwork.StatePath);
        var revision = LogoState.Revision;
        await using var host = await ServerHarnessHost.StartAsync(web.FullName, users: access.Users,
            library: access.Library, contentRootPath: scratch.Folder.FullName);
        artwork.AssertPayload(await ReadAuthenticatedSettingsHttpAsync(host, access));
        access.AssertFilteringPasses(access.Reader);
        artwork.AssertUnchanged(originalBytes, revision);
    }

    [Fact(DisplayName = "VF-0012 stored artwork overrides stay retired after settings cache reuse")]
    public void WarmSettingsNeverReturnLegacyArtworkOverrides()
    {
        using var scratch = new ServerTestDirectory("settings-artwork-cache");
        using var pluginState = new PluginInstanceScope();
        var logoFolder = Path.Combine(scratch.Folder.FullName, "logo-state");
        using var logoState = new LogoStateFolderScope(logoFolder);
        var access = new Fixture(scratch.Folder.FullName);
        var artwork = new ArtworkFixture(access, logoFolder);
        var originalBytes = File.ReadAllBytes(artwork.StatePath);
        var revision = LogoState.Revision;

        artwork.AssertPayload(ReadWire(access.Controller));
        access.AssertFilteringPasses(access.Reader);
        artwork.AssertPayload(ReadWire(access.Controller));
        access.AssertFilteringPasses(access.Reader);
        artwork.AssertUnchanged(originalBytes, revision);
    }

    [Fact(DisplayName = "VF-0012 retired artwork records remain on disk and cannot invalidate hidden library settings")]
    public void LegacyArtworkWritesPreserveWarmSettingsAndRemainOnDisk()
    {
        using var scratch = new ServerTestDirectory("settings-artwork-legacy-write");
        using var pluginState = new PluginInstanceScope();
        var logoFolder = Path.Combine(scratch.Folder.FullName, "logo-state");
        using var logoState = new LogoStateFolderScope(logoFolder);
        var access = new Fixture(scratch.Folder.FullName);
        var artwork = new ArtworkFixture(access, logoFolder);
        artwork.AssertPayload(ReadWire(access.Controller));
        access.AssertFilteringPasses(access.Reader);
        var originalBytes = File.ReadAllBytes(artwork.StatePath);
        var originalRevision = LogoState.Revision;

        LogoState.Save(new() { [Guid.ParseExact(access.OtherHidden, "N")] = new() { Stamp = "updated record", Result = LogoState.Text } });
        var replacementBytes = File.ReadAllBytes(artwork.StatePath);
        var replacementRevision = LogoState.Revision;
        Assert.False(originalBytes.AsSpan().SequenceEqual(replacementBytes));
        Assert.Equal(originalRevision + 1, replacementRevision);
        Assert.Equal(access.OtherHidden, Assert.Single(LogoState.TextTitles()));

        artwork.AssertPayload(ReadWire(access.Controller));
        access.AssertFilteringPasses(access.Reader);
        artwork.AssertUnchanged(replacementBytes, replacementRevision);
    }

    private static async Task<JsonElement> ReadAuthenticatedSettingsHttpAsync(ServerHarnessHost host, Fixture access)
    {
        using var anonymous = await host.Client.GetAsync("/Velvetfin/Settings");
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        Assert.Empty(access.UserLookups);
        Assert.Empty(access.ItemLookups);

        using var response = await ServerHarnessHost.GetAuthenticatedAsync(host.Client, "/Velvetfin/Settings", access.Reader.Id);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore, "Authenticated settings must never be stored by HTTP caches.");
        Assert.Equal("application/json", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal("utf-8", response.Content.Headers.ContentType?.CharSet);
        using var payload = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync());
        return payload.RootElement.Clone();
    }

    private static JsonElement SettingsPayload(string collection, string tag, string[] hidden) => JsonSerializer.SerializeToElement(new
    {
        heroCollection = collection,
        heroTag = tag,
        defaultHidden = hidden,
        textTitles = Array.Empty<string>(),
    });

    private static void AssertSettingsPayload(JsonElement expected, JsonElement actual) => Assert.True(JsonElement.DeepEquals(expected, actual),
        $"Expected {expected.GetRawText()}, received {actual.GetRawText()}.");

    private sealed class ArtworkFixture
    {
        private const string Tag = "fixture-tag";
        private readonly JsonElement expected;
        private int publications;

        public ArtworkFixture(Fixture access, string logoFolder, string collection = "", string tag = Tag)
        {
            this.StatePath = Path.Combine(logoFolder, "english-logos.json");
            access.Owner.UpdateConfiguration(new PluginConfiguration
            {
                EnglishLogos = true,
                HeroCollection = collection,
                HeroTag = tag,
                DefaultHiddenLibraries = access.Owner.Configuration.DefaultHiddenLibraries,
            });
            access.Owner.ConfigurationChanged += (_, _) => this.publications++;
            var visible = access.ExpectedHidden[0];
            LogoState.Save(new()
            {
                [Guid.ParseExact(visible, "N")] = new() { Stamp = "visible legacy record", Result = LogoState.Text },
                [Guid.ParseExact(access.OtherHidden, "N")] = new() { Stamp = "denied legacy record", Result = LogoState.Text },
            });
            Assert.Equal(new[] { visible, access.OtherHidden }.Order(), LogoState.TextTitles().Order());
            this.expected = SettingsPayload(collection, tag, access.ExpectedHidden);
        }

        public string StatePath { get; }

        public void AssertPayload(JsonElement actual) => AssertSettingsPayload(this.expected, actual);

        public void AssertUnchanged(byte[] bytes, long revision)
        {
            Assert.Equal(bytes, File.ReadAllBytes(this.StatePath));
            Assert.Equal(revision, LogoState.Revision);
            Assert.Equal(0, this.publications);
        }
    }
}
