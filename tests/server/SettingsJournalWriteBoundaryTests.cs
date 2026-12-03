using System.Text.Json;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Api;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class SettingsJournalWriteBoundaryTests
{
    [Fact(DisplayName = "same-process update exception after truncated restores exact prior bytes and memory without a change event")]
    public void UpdateTruncatedFailureRestoresPrior() => AssertSaveBoundary(SaveEntry.Update, "truncated");

    [Fact(DisplayName = "a settings transaction after update truncated failure commits and publishes exactly once")]
    public void UpdateTruncatedRetryPublishesOnce() => AssertSaveBoundary(SaveEntry.Update, "truncated", verifySubsequentSave: true);

    [Fact(DisplayName = "same-process direct exception after truncated restores exact prior bytes and memory without a change event")]
    public void DirectTruncatedFailureRestoresPrior() => AssertSaveBoundary(SaveEntry.Direct, "truncated");

    [Fact(DisplayName = "a settings transaction after direct truncated failure commits and publishes exactly once")]
    public void DirectTruncatedRetryPublishesOnce() => AssertSaveBoundary(SaveEntry.Direct, "truncated", verifySubsequentSave: true);

    [Fact(DisplayName = "same-process update exception after partial restores exact prior bytes and memory without a change event")]
    public void UpdatePartialFailureRestoresPrior() => AssertSaveBoundary(SaveEntry.Update, "partial");

    [Fact(DisplayName = "a settings transaction after update partial failure commits and publishes exactly once")]
    public void UpdatePartialRetryPublishesOnce() => AssertSaveBoundary(SaveEntry.Update, "partial", verifySubsequentSave: true);

    [Fact(DisplayName = "same-process direct exception after partial restores exact prior bytes and memory without a change event")]
    public void DirectPartialFailureRestoresPrior() => AssertSaveBoundary(SaveEntry.Direct, "partial");

    [Fact(DisplayName = "a settings transaction after direct partial failure commits and publishes exactly once")]
    public void DirectPartialRetryPublishesOnce() => AssertSaveBoundary(SaveEntry.Direct, "partial", verifySubsequentSave: true);

    [Fact(DisplayName = "same-process update exception after flushed restores exact prior bytes and memory without a change event")]
    public void UpdateFlushedFailureRestoresPrior() => AssertSaveBoundary(SaveEntry.Update, "flushed");

    [Fact(DisplayName = "a settings transaction after update flushed failure commits and publishes exactly once")]
    public void UpdateFlushedRetryPublishesOnce() => AssertSaveBoundary(SaveEntry.Update, "flushed", verifySubsequentSave: true);

    [Fact(DisplayName = "same-process direct exception after flushed restores exact prior bytes and memory without a change event")]
    public void DirectFlushedFailureRestoresPrior() => AssertSaveBoundary(SaveEntry.Direct, "flushed");

    [Fact(DisplayName = "a settings transaction after direct flushed failure commits and publishes exactly once")]
    public void DirectFlushedRetryPublishesOnce() => AssertSaveBoundary(SaveEntry.Direct, "flushed", verifySubsequentSave: true);

    private static void AssertSaveBoundary(SaveEntry entry, string boundary, bool verifySubsequentSave = false)
    {
        using var scratch = new ServerTestDirectory("settings-journal-write-boundary");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var plugin = new Plugin(fixture.Paths, fixture.Xml);
        var controller = AuthenticatedSettingsControllerFixture.Create();
        Assert.Equal("previous", ReadPublishedTag(controller));
        var publication = new List<(object? Sender, object? Configuration, PluginConfiguration Current, byte[] Bytes)>();
        plugin.ConfigurationChanged += (sender, configuration) =>
            publication.Add((sender, configuration, plugin.Configuration, File.ReadAllBytes(fixture.Target)));

        var attempted = entry == SaveEntry.Direct ? plugin.Configuration : new PluginConfiguration { ConfigVersion = 4 };
        attempted.HeroTag = "uncommitted";
        var intended = fixture.Serialize(attempted);
        InterruptSave(fixture, plugin, entry, boundary, attempted, intended);

        Assert.Empty(publication);
        Assert.Same(plugin, Plugin.Instance);
        Assert.True(plugin.ConfigurationAvailable);
        Assert.NotSame(attempted, plugin.Configuration);
        Assert.Equal("previous", plugin.Configuration.HeroTag);
        Assert.Equal("previous", ReadPublishedTag(controller));
        Assert.Equal(fixture.Prior, File.ReadAllBytes(fixture.Target));
        Assert.False(File.Exists(fixture.Journal));
        AssertExactDamagedSnapshot(fixture, boundary, intended);

        if (!verifySubsequentSave)
        {
            return;
        }

        var update = new PluginConfiguration { ConfigVersion = 4, HeroTag = "after-failure" };
        var expected = fixture.Serialize(update);
        plugin.UpdateConfiguration(update);
        var published = Assert.Single(publication);
        Assert.Same(plugin, published.Sender);
        Assert.Same(update, published.Configuration);
        Assert.Same(update, published.Current);
        Assert.Equal(expected, published.Bytes);
        Assert.True(plugin.ConfigurationAvailable);
        Assert.Same(update, plugin.Configuration);
        Assert.Equal("after-failure", ReadPublishedTag(controller));

        var restarted = new Plugin(fixture.Paths, fixture.Xml);
        Assert.True(restarted.ConfigurationAvailable);
        Assert.Equal("after-failure", restarted.Configuration.HeroTag);
        Assert.Equal(expected, File.ReadAllBytes(fixture.Target));
        Assert.False(File.Exists(fixture.Journal));
        Assert.Single(publication);
    }

    private static void InterruptSave(JournalFixture fixture, Plugin plugin, SaveEntry entry, string boundary,
        PluginConfiguration attempted, byte[] intended)
    {
        var failure = new IOException("Injected live mutation failure at " + boundary);
        var phases = new List<string>();
        byte[]? prepared = null;
        byte[]? atFailure = null;
        byte[]? duringRollback = null;
        var setObserver = JournalFixture.BindPluginObserver(plugin);
        setObserver(phase =>
        {
            phases.Add(phase);
            if (phase == "prepared")
            {
                prepared = File.ReadAllBytes(fixture.Journal);
            }

            if (phase == boundary)
            {
                atFailure = File.ReadAllBytes(fixture.Journal);
                throw failure;
            }

            if (phase == "recovery-truncated")
            {
                duringRollback = File.ReadAllBytes(fixture.Journal);
            }
        });

        try
        {
            var actual = Assert.Throws<IOException>(() =>
            {
                if (entry == SaveEntry.Direct)
                {
                    plugin.SaveConfiguration();
                }
                else
                {
                    plugin.UpdateConfiguration(attempted);
                }
            });
            Assert.Same(failure, actual);
        }
        finally
        {
            setObserver(null);
        }

        var expectedPhases = new[] { "prepared", "truncated", "partial", "flushed" }
            .TakeWhile(phase => phase != boundary).Concat([boundary, "recovery-truncated", "recovery-partial", "recovery-flushed"]);
        Assert.Equal(expectedPhases, phases);
        Assert.NotNull(prepared);
        Assert.Equal(prepared, atFailure);
        Assert.Equal(prepared, duringRollback);
        using var journal = JsonDocument.Parse(prepared);
        Assert.Equal(fixture.Prior, journal.RootElement.GetProperty("Prior").GetBytesFromBase64());
        Assert.Equal(intended, journal.RootElement.GetProperty("Intended").GetBytesFromBase64());
    }

    private static void AssertExactDamagedSnapshot(JournalFixture fixture, string boundary, byte[] intended)
    {
        var snapshots = Directory.GetFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.damaged-*.xml");
        if (boundary == "flushed")
        {
            Assert.Empty(snapshots);
            return;
        }

        var damage = boundary == "truncated" ? Array.Empty<byte>() : intended[..(intended.Length / 2)];
        Assert.Equal(damage, File.ReadAllBytes(Assert.Single(snapshots)));
    }

    private static string? ReadPublishedTag(VelvetfinController controller)
    {
        var result = AuthenticatedSettingsControllerFixture.ReadSettingsResponse(controller.GetSettings());
        return result.GetProperty("heroTag").GetString();
    }

    private enum SaveEntry
    {
        Update,
        Direct,
    }
}
