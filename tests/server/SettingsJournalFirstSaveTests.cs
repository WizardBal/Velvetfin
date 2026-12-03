using System.Security.Cryptography;
using System.Text.Json;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class SettingsJournalFirstSaveTests
{
    [Fact(DisplayName = "interrupted first settings save at truncated removes only its new target and reconciles the journal")]
    public void FirstTruncatedSaveRemovesOnlyItsOwnTarget() => AssertInterruptedFirstSave("truncated");

    [Fact(DisplayName = "fresh startup after first-save truncated rollback persists usable current defaults")]
    public void RestartAfterTruncatedFirstSavePersistsCurrentDefaults() => AssertInterruptedFirstSave("truncated", verifyFreshStartup: true);

    [Fact(DisplayName = "interrupted first settings save at partial removes only its new target and reconciles the journal")]
    public void FirstPartialSaveRemovesOnlyItsOwnTarget() => AssertInterruptedFirstSave("partial");

    [Fact(DisplayName = "fresh startup after first-save partial rollback persists usable current defaults")]
    public void RestartAfterPartialFirstSavePersistsCurrentDefaults() => AssertInterruptedFirstSave("partial", verifyFreshStartup: true);

    [Fact(DisplayName = "interrupted first settings save at flushed removes only its new target and reconciles the journal")]
    public void FirstFlushedSaveRemovesOnlyItsOwnTarget() => AssertInterruptedFirstSave("flushed");

    [Fact(DisplayName = "fresh startup after first-save flushed rollback persists usable current defaults")]
    public void RestartAfterFlushedFirstSavePersistsCurrentDefaults() => AssertInterruptedFirstSave("flushed", verifyFreshStartup: true);

    private static void AssertInterruptedFirstSave(string boundary, bool verifyFreshStartup = false)
    {
        using var scratch = new ServerTestDirectory("settings-journal-interrupted-first-save");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        File.Delete(fixture.Target);
        Assert.False(File.Exists(fixture.Target));
        var neighbor = Path.Combine(fixture.Paths.PluginConfigurationsPath, "unrelated-settings.xml");
        var neighborBytes = "<Unrelated>keep these bytes</Unrelated>"u8.ToArray();
        File.WriteAllBytes(neighbor, neighborBytes);
        var lockFile = fixture.Target + ".save-lock";
        var lockBytes = "existing transaction lock"u8.ToArray();
        File.WriteAllBytes(lockFile, lockBytes);
        var first = new PluginConfiguration { HeroTag = "first" };
        var intended = fixture.Serialize(first);

        InterruptSave(fixture, boundary, first, intended);

        Assert.False(File.Exists(fixture.Target));
        Assert.False(File.Exists(fixture.Journal));
        Assert.Equal(neighborBytes, File.ReadAllBytes(neighbor));
        Assert.Equal(lockBytes, File.ReadAllBytes(lockFile));
        var snapshots = AssertDamagedSnapshot(fixture, boundary, intended);
        var expectedFiles = snapshots.Append(neighbor).Append(lockFile).Order(StringComparer.Ordinal);
        Assert.Equal(expectedFiles, Directory.GetFileSystemEntries(fixture.Paths.PluginConfigurationsPath).Order(StringComparer.Ordinal));

        if (!verifyFreshStartup)
        {
            return;
        }

        var restarted = new Plugin(fixture.Paths, fixture.Xml);
        var defaults = new PluginConfiguration();
        var expected = fixture.Serialize(defaults);
        Assert.Same(restarted, Plugin.Instance);
        Assert.True(restarted.ConfigurationAvailable);
        Assert.Equal(PluginConfiguration.CurrentVersion, restarted.Configuration.ConfigVersion);
        Assert.Equal(expected, fixture.Serialize(restarted.Configuration));
        Assert.Equal(expected, File.ReadAllBytes(fixture.Target));
        var reread = Assert.IsType<PluginConfiguration>(fixture.Xml.DeserializeFromFile(typeof(PluginConfiguration), fixture.Target));
        Assert.Equal(expected, fixture.Serialize(reread));
        var wire = AuthenticatedSettingsControllerFixture.ReadSettingsResponse(AuthenticatedSettingsControllerFixture.Create().GetSettings());
        Assert.Equal(defaults.HeroCollection, wire.GetProperty("heroCollection").GetString());
        Assert.Equal(defaults.HeroTag, wire.GetProperty("heroTag").GetString());
        Assert.Empty(wire.GetProperty("defaultHidden").EnumerateArray());
        Assert.False(File.Exists(fixture.Journal));
        Assert.Equal(neighborBytes, File.ReadAllBytes(neighbor));
        Assert.Equal(lockBytes, File.ReadAllBytes(lockFile));
    }

    private static void InterruptSave(JournalFixture fixture, string boundary, PluginConfiguration first, byte[] intended)
    {
        var interruption = new IOException("Interrupted first save");
        var phases = new List<string>();
        byte[]? prepared = null;
        byte[]? atFailure = null;

        var failure = Assert.Throws<IOException>(() => fixture.SaveWithObserver(first, phase =>
        {
            phases.Add(phase);
            if (phase == "prepared")
            {
                prepared = File.ReadAllBytes(fixture.Journal);
            }

            if (phase == boundary)
            {
                atFailure = File.ReadAllBytes(fixture.Journal);
                throw interruption;
            }
        }));

        Assert.Same(interruption, failure);
        var beforeFault = new[] { "prepared", "truncated", "partial", "flushed" }.TakeWhile(phase => phase != boundary).Append(boundary);
        Assert.Equal(beforeFault, phases);
        Assert.NotNull(prepared);
        Assert.Equal(prepared, atFailure);
        using var record = JsonDocument.Parse(prepared);
        var transaction = record.RootElement;
        Assert.Equal(fixture.Target, transaction.GetProperty("Target").GetString());
        Assert.Equal(JsonValueKind.Null, transaction.GetProperty("Prior").ValueKind);
        Assert.Equal(JsonValueKind.Null, transaction.GetProperty("PriorHash").ValueKind);
        Assert.Equal(intended, transaction.GetProperty("Intended").GetBytesFromBase64());
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(intended)), transaction.GetProperty("IntendedHash").GetString());
    }

    private static string[] AssertDamagedSnapshot(JournalFixture fixture, string boundary, byte[] intended)
    {
        var snapshots = Directory.GetFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.damaged-*.xml");
        if (boundary == "flushed")
        {
            Assert.Empty(snapshots);
        }
        else
        {
            var expected = boundary == "truncated" ? Array.Empty<byte>() : intended[..(intended.Length / 2)];
            Assert.Equal(expected, File.ReadAllBytes(Assert.Single(snapshots)));
        }

        return snapshots;
    }
}
