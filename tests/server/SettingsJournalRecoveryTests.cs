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
public sealed class SettingsJournalRecoveryTests
{
    private const string WarningFormat = "[Velvetfin] Settings recovery at {Path} requires repair; the original and journal are preserved";
    private const string Refusal = "Velvetfin's original settings could not be read or migrated. Repair the original settings file and restart Jellyfin before saving.";

    [Fact(DisplayName = "failed settings recovery retains its exact journal and blocks settings publication")]
    public void HeldReaderPreservesTheOriginalJournalAndBlocksUpdates()
    {
        using var scratch = new ServerTestDirectory("settings-journal-blocked-reader");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var controller = AuthenticatedSettingsControllerFixture.Create();

        BlockRecoveryWithReader(fixture, controller);
    }

    [Fact(DisplayName = "settings recovery succeeds after a failed and interrupted recovery retry")]
    public void ReleasedReaderAllowsRecoveryOfTheImmutableJournal()
    {
        using var scratch = new ServerTestDirectory("settings-journal-recovery-retry");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var controller = AuthenticatedSettingsControllerFixture.Create();
        var (journal, firstDamage, firstSnapshot) = BlockRecoveryWithReader(fixture, controller);

        // Represent another interruption during rollback with its actual partial target bytes.
        var retryDamage = fixture.Prior[..50];
        File.WriteAllBytes(fixture.Target, retryDamage);
        Assert.Equal(journal, File.ReadAllBytes(fixture.Journal));

        var recovered = new Plugin(fixture.Paths, fixture.Xml);

        Assert.Same(recovered, Plugin.Instance);
        Assert.True(recovered.ConfigurationAvailable);
        Assert.Equal("previous", recovered.Configuration.HeroTag);
        AssertPriorIsPublished(controller);
        Assert.Equal(fixture.Prior, File.ReadAllBytes(fixture.Target));
        Assert.False(File.Exists(fixture.Journal));
        var snapshots = DamagedSnapshots(fixture);
        Assert.Equal(2, snapshots.Length);
        Assert.Contains(firstSnapshot, snapshots);
        Assert.Equal(firstDamage, File.ReadAllBytes(firstSnapshot));
        var retrySnapshot = Assert.Single(snapshots, path => path != firstSnapshot);
        Assert.Equal(retryDamage, File.ReadAllBytes(retrySnapshot));
    }

    [Fact(DisplayName = "M-8 blocked journal recovery retains its exact warning and original exception")]
    public void BlockedRecoveryLogsTheExactOriginalFailure()
    {
        using var scratch = new ServerTestDirectory("settings-journal-recovery-warning");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);

        var (logger, failure) = BlockRecoveryWithReadFailure(fixture, warningsEnabled: true);

        var warning = Assert.Single(logger.Entries);
        Assert.Equal(LogLevel.Warning, warning.Level);
        Assert.Equal(0, warning.Id.Id);
        Assert.Null(warning.Id.Name);
        Assert.Same(failure, warning.Error);
        Assert.Equal(WarningFormat.Replace("{Path}", fixture.Target, StringComparison.Ordinal), warning.Message);
        Assert.Equal(new KeyValuePair<string, object?>[]
        {
            new("Path", fixture.Target),
            new("{OriginalFormat}", WarningFormat),
        }, warning.Fields);
    }

    [Fact(DisplayName = "M-8 blocked journal recovery skips a disabled warning sink")]
    public void BlockedRecoveryDoesNotCallTheDisabledWarningSink()
    {
        using var scratch = new ServerTestDirectory("settings-journal-recovery-muted");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);

        var (logger, _) = BlockRecoveryWithReadFailure(fixture, warningsEnabled: false);

        Assert.Empty(logger.Entries);
    }

    private static (byte[] Journal, byte[] Damage, string Snapshot) BlockRecoveryWithReader(JournalFixture fixture, VelvetfinController controller)
    {
        _ = new Plugin(fixture.Paths, fixture.Xml);
        AssertPriorIsPublished(controller);
        fixture.Prepare(fixture.Prior);
        var journal = File.ReadAllBytes(fixture.Journal);
        var damage = fixture.Intended[..40];
        File.WriteAllBytes(fixture.Target, damage);

        using var reader = new FileStream(fixture.Target, FileMode.Open, FileAccess.Read, FileShare.Read);
        var blocked = new Plugin(fixture.Paths, fixture.Xml);

        AssertSettingsAreBlocked(blocked, controller);
        Assert.Equal(journal, File.ReadAllBytes(fixture.Journal));
        Assert.Equal(damage, File.ReadAllBytes(fixture.Target));
        var snapshot = Assert.Single(DamagedSnapshots(fixture));
        Assert.Equal(damage, File.ReadAllBytes(snapshot));
        return (journal, damage, snapshot);
    }

    private static (SettingsLogCapture Logger, IOException Failure) BlockRecoveryWithReadFailure(JournalFixture fixture, bool warningsEnabled)
    {
        var controller = AuthenticatedSettingsControllerFixture.Create();
        _ = new Plugin(fixture.Paths, fixture.Xml);
        AssertPriorIsPublished(controller);
        fixture.Prepare(fixture.Prior);
        var journal = File.ReadAllBytes(fixture.Journal);
        var logger = new SettingsLogCapture(warningsEnabled);
        var failure = new IOException("Injected failure reading the prepared settings transaction");
        var serializer = new FailingSettingsXml { ReadFailure = failure };

        var blocked = new Plugin(fixture.Paths, serializer, logger);

        AssertSettingsAreBlocked(blocked, controller);
        Assert.Equal(0, serializer.WriteAttempts);
        Assert.Equal(fixture.Prior, File.ReadAllBytes(fixture.Target));
        Assert.Equal(journal, File.ReadAllBytes(fixture.Journal));
        Assert.Empty(DamagedSnapshots(fixture));
        return (logger, failure);
    }

    private static void AssertSettingsAreBlocked(Plugin plugin, VelvetfinController controller)
    {
        Assert.False(plugin.ConfigurationAvailable);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(controller.GetSettings()).StatusCode);
        var publications = 0;
        plugin.ConfigurationChanged += (_, _) => publications++;
        var update = new PluginConfiguration { HeroTag = "uncommitted" };
        Assert.Null(Record.Exception(() => plugin.SaveConfiguration(update)));
        var refusal = Assert.Throws<InvalidOperationException>(() => plugin.UpdateConfiguration(update));
        Assert.Equal(Refusal, refusal.Message);
        Assert.False(plugin.ConfigurationAvailable);
        Assert.Equal(0, publications);
    }

    private static void AssertPriorIsPublished(VelvetfinController controller)
    {
        var result = AuthenticatedSettingsControllerFixture.ReadSettingsResponse(controller.GetSettings());
        Assert.Equal("previous", result.GetProperty("heroTag").GetString());
    }

    private static string[] DamagedSnapshots(JournalFixture fixture) =>
        Directory.GetFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.damaged-*.xml");
}
