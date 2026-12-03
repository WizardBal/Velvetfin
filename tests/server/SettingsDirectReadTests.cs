using System.Text.Json;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Api;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class SettingsDirectReadTests
{
    private const string OriginalTag = "original";
    private const string Refusal = "Velvetfin's original settings could not be read or migrated. Repair the original settings file and restart Jellyfin before saving.";
    private const string WarningFormat = "[Velvetfin] Couldn't read the original settings at {Path}: {Reason}; the original is preserved and saving is blocked until it is repaired";

    [Fact(DisplayName = "M-8 a direct settings file read failure warns once and blocks publication and saves")]
    public void DirectSettingsReadFailureBlocksUpdatesAndSaves()
    {
        using var scratch = new ServerTestDirectory("settings-direct-read-blocked");
        using var pluginState = new PluginInstanceScope();
        var fixture = new ReadFixture(scratch.Folder.FullName);

        AssertWritesBlocked(fixture);

        var warning = Assert.Single(fixture.Logger.Entries);
        Assert.Equal(LogLevel.Warning, warning.Level);
        Assert.Equal(0, warning.Id.Id);
        Assert.Null(warning.Id.Name);
        Assert.Same(fixture.ReadFailure, warning.Error);
        Assert.Equal($"[Velvetfin] Couldn't read the original settings at {fixture.SettingsPath}: {fixture.ReadFailure.Message}; the original is preserved and saving is blocked until it is repaired", warning.Message);
        Assert.Equal(new KeyValuePair<string, object?>[]
        {
            new("Path", fixture.SettingsPath),
            new("Reason", fixture.ReadFailure.Message),
            new("{OriginalFormat}", WarningFormat),
        }, warning.Fields);
    }

    [Fact(DisplayName = "M-8 a readable settings file restores saves on the same plugin instance and publishes one event")]
    public void ReadableSettingsRestoreSavesAndPublishOnceOnTheSameInstance()
    {
        using var scratch = new ServerTestDirectory("settings-direct-read-restored");
        using var pluginState = new PluginInstanceScope();
        var fixture = new ReadFixture(scratch.Folder.FullName);
        AssertWritesBlocked(fixture);
        var warning = Assert.Single(fixture.Logger.Entries);

        fixture.Serializer.FileReadFailure = null;
        fixture.Owner.UpdateConfiguration(fixture.Update);

        Assert.Same(fixture.Owner, Plugin.Instance);
        Assert.True(fixture.Owner.ConfigurationAvailable);
        Assert.Same(fixture.Update, fixture.Owner.Configuration);
        var publication = Assert.Single(fixture.Publications);
        Assert.Same(fixture.Owner, publication.Sender);
        Assert.Same(fixture.Update, publication.Configuration);
        Assert.Equal(1, fixture.Serializer.WriteAttempts);
        Assert.Equal(fixture.Update.HeroTag, ReadPublishedTag(fixture));
        using var expected = new MemoryStream();
        new FakeXml().SerializeToStream(fixture.Update, expected);
        Assert.Equal(expected.ToArray(), File.ReadAllBytes(fixture.SettingsPath));
        var persisted = Assert.IsType<PluginConfiguration>(
            fixture.Serializer.DeserializeFromFile(typeof(PluginConfiguration), fixture.SettingsPath));
        Assert.Equal(fixture.Update.HeroTag, persisted.HeroTag);
        Assert.False(File.Exists(fixture.SettingsPath + ".save-journal"));
        Assert.Same(warning, Assert.Single(fixture.Logger.Entries));
    }

    private static void AssertWritesBlocked(ReadFixture fixture)
    {
        Assert.True(fixture.Owner.ConfigurationAvailable);
        Assert.Equal(OriginalTag, fixture.Owner.Configuration.HeroTag);
        Assert.Equal(OriginalTag, ReadPublishedTag(fixture));
        Assert.Empty(fixture.Logger.Entries);
        fixture.Serializer.FileReadFailure = fixture.ReadFailure;

        var refusal = Assert.Throws<InvalidOperationException>(() => fixture.Owner.UpdateConfiguration(fixture.Update));
        Assert.Equal(Refusal, refusal.Message);
        Assert.False(fixture.Owner.ConfigurationAvailable);
        var response = Assert.IsType<StatusCodeResult>(fixture.Controller.GetSettings());
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, response.StatusCode);

        Assert.Null(Record.Exception(() => fixture.Owner.SaveConfiguration(fixture.Update)));
        Assert.Equal(OriginalTag, fixture.Owner.Configuration.HeroTag);
        Assert.False(fixture.Owner.ConfigurationAvailable);
        Assert.Empty(fixture.Publications);
        Assert.Equal(0, fixture.Serializer.WriteAttempts);
        Assert.Equal(fixture.OriginalBytes, File.ReadAllBytes(fixture.SettingsPath));
        Assert.False(File.Exists(fixture.SettingsPath + ".save-journal"));
    }

    private static string? ReadPublishedTag(ReadFixture fixture)
    {
        var response = AuthenticatedSettingsControllerFixture.ReadSettingsResponse(fixture.Controller.GetSettings());
        return response.GetProperty("heroTag").GetString();
    }

    private sealed class ReadFixture
    {
        public ReadFixture(string root)
        {
            var paths = new FakePaths(root, root);
            this.SettingsPath = CurrentSettingsFixture.SettingsFile(paths);
            new FakeXml().SerializeToFile(new PluginConfiguration { HeroTag = OriginalTag }, this.SettingsPath);
            this.OriginalBytes = File.ReadAllBytes(this.SettingsPath);
            this.Owner = new Plugin(paths, this.Serializer, this.Logger);
            this.Owner.ConfigurationChanged += (sender, configuration) => this.Publications.Add((sender, configuration));
            this.Controller = AuthenticatedSettingsControllerFixture.Create();
        }

        public string SettingsPath { get; }
        public byte[] OriginalBytes { get; }
        public Plugin Owner { get; }
        public FailingSettingsXml Serializer { get; } = new();
        public SettingsLogCapture Logger { get; } = new();
        public PluginConfiguration Update { get; } = new() { HeroTag = "confirmed update" };
        public IOException ReadFailure { get; } = new("Injected direct settings file read failure");
        public List<(object? Sender, object? Configuration)> Publications { get; } = [];
        public VelvetfinController Controller { get; }
    }
}
