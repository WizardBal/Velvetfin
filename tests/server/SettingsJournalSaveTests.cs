using System.Text.Json;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Api;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class SettingsJournalSaveTests
{
    [Fact(DisplayName = "serializer failure retains saved state and publishes no configuration event")]
    public void SerializerFailurePreservesPriorStateWithoutPublication()
    {
        using var scratch = new ServerTestDirectory("settings-journal-serializer-failure");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var serializer = new FailingSettingsXml();
        var plugin = new Plugin(fixture.Paths, serializer);
        var events = 0;
        plugin.ConfigurationChanged += (_, _) => events++;
        serializer.Fail = true;

        var failure = Assert.Throws<IOException>(() => plugin.UpdateConfiguration(Update("not-committed")));

        Assert.Equal("Injected serializer failure before live mutation", failure.Message);
        Assert.Equal(1, serializer.WriteAttempts);
        AssertPriorRetained(fixture, plugin);
        Assert.Equal(0, events);
    }

    [Fact(DisplayName = "unsupported settings updates retain the prior file without a journal or publication")]
    public void UnsupportedUpdateIsRejectedBeforePreparingJournal()
    {
        using var scratch = new ServerTestDirectory("settings-journal-unsupported-intended");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var plugin = new Plugin(fixture.Paths, fixture.Xml);
        var controller = AuthenticatedSettingsControllerFixture.Create();
        var events = 0;
        plugin.ConfigurationChanged += (_, _) => events++;
        var update = Update("unsupported");
        update.ConfigVersion = PluginConfiguration.CurrentVersion + 1;

        var failure = Assert.Throws<InvalidDataException>(() => plugin.UpdateConfiguration(update));

        Assert.Equal("The settings transaction contains an unsupported configuration", failure.Message);
        AssertPriorRetained(fixture, plugin);
        Assert.Equal("previous", ReadPublishedTag(controller));
        Assert.Equal(0, events);
    }

    [Fact(DisplayName = "a null settings update is rejected before serializer or publication work")]
    public void NullUpdateCannotWriteOrPublishSettings()
    {
        using var scratch = new ServerTestDirectory("settings-journal-null-update");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var serializer = new FailingSettingsXml();
        var plugin = new Plugin(fixture.Paths, serializer);
        var original = plugin.Configuration;
        var events = 0;
        plugin.ConfigurationChanged += (_, _) => events++;

        Assert.Throws<ArgumentNullException>("configuration", () => plugin.UpdateConfiguration(null!));

        Assert.Same(original, plugin.Configuration);
        AssertPriorRetained(fixture, plugin);
        Assert.Equal(0, events);
        Assert.Equal(0, serializer.WriteAttempts);
    }

    [Fact(DisplayName = "a direct settings save preserves unsupported bytes already on disk")]
    public void DirectSaveDoesNotOverwriteFutureSettings()
    {
        using var scratch = new ServerTestDirectory("settings-journal-unsupported-prior");
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var future = Update("future settings");
        future.ConfigVersion = PluginConfiguration.CurrentVersion + 1;
        var original = fixture.Serialize(future);
        File.WriteAllBytes(fixture.Target, original);
        var phases = new List<string>();

        var failure = Assert.Throws<InvalidDataException>(() => fixture.SaveWithObserver(Update("new settings"), phases.Add));

        Assert.Equal("The settings transaction contains an unsupported configuration", failure.Message);
        Assert.Equal(original, File.ReadAllBytes(fixture.Target));
        Assert.False(File.Exists(fixture.Journal));
        Assert.Empty(phases);
    }

    [Fact(DisplayName = "failed direct save reloads prior settings instead of serving an edited uncommitted object")]
    public void FailedDirectSaveRestoresThePriorPublishedObject()
    {
        using var scratch = new ServerTestDirectory("settings-journal-direct-failure");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var serializer = new FailingSettingsXml();
        var plugin = new Plugin(fixture.Paths, serializer);
        var controller = AuthenticatedSettingsControllerFixture.Create();
        Assert.Equal("previous", ReadPublishedTag(controller));
        var events = 0;
        plugin.ConfigurationChanged += (_, _) => events++;
        var edited = plugin.Configuration;
        edited.HeroTag = "unsaved-edit";
        serializer.Fail = true;

        var failure = Assert.Throws<IOException>(() => plugin.SaveConfiguration());

        Assert.Equal("Injected serializer failure before live mutation", failure.Message);
        Assert.Equal(1, serializer.WriteAttempts);
        Assert.NotSame(edited, plugin.Configuration);
        AssertPriorRetained(fixture, plugin);
        Assert.Equal("previous", ReadPublishedTag(controller));
        Assert.Equal(0, events);
    }

    [Fact(DisplayName = "failed live write reconciles the journal and retains prior in-memory settings")]
    public void HeldReaderWriteFailureReconcilesThePreparedJournal()
    {
        using var scratch = new ServerTestDirectory("settings-journal-live-write-failure");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var serializer = new FailingSettingsXml();
        var plugin = new Plugin(fixture.Paths, serializer);
        var events = 0;
        plugin.ConfigurationChanged += (_, _) => events++;
        var update = Update("write-denied");
        byte[]? prepared = null;
        var setObserver = JournalFixture.BindPluginObserver(plugin);
        setObserver(phase =>
        {
            if (phase == "prepared")
            {
                prepared = File.ReadAllBytes(fixture.Journal);
            }
        });

        using var reader = new FileStream(fixture.Target, FileMode.Open, FileAccess.Read, FileShare.Read);
        try
        {
            Assert.ThrowsAny<IOException>(() => plugin.UpdateConfiguration(update));
        }
        finally
        {
            setObserver(null);
        }

        Assert.NotNull(prepared);
        using var record = JsonDocument.Parse(prepared);
        Assert.Equal(fixture.Prior, record.RootElement.GetProperty("Prior").GetBytesFromBase64());
        Assert.Equal(fixture.Serialize(update), record.RootElement.GetProperty("Intended").GetBytesFromBase64());
        Assert.Equal(1, serializer.WriteAttempts);
        AssertPriorRetained(fixture, plugin);
        Assert.Equal(0, events);
    }

    [Fact(DisplayName = "the next settings save retains the last completed transaction if preparation is interrupted")]
    public void PendingCompletedJournalRemainsThePriorValueForTheNextSave()
    {
        using var scratch = new ServerTestDirectory("settings-journal-prior-completed-save");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var plugin = new Plugin(fixture.Paths, fixture.Xml);
        var controller = AuthenticatedSettingsControllerFixture.Create();
        Assert.Equal("previous", ReadPublishedTag(controller));

        fixture.Prepare(fixture.Prior);
        File.WriteAllBytes(fixture.Target, fixture.Intended);
        var update = Update("next uncommitted change");
        var interruption = new IOException("Interrupted after preparing the next settings save");
        var events = 0;
        plugin.ConfigurationChanged += (_, _) => events++;
        byte[]? prepared = null;
        var setObserver = JournalFixture.BindPluginObserver(plugin);
        setObserver(phase =>
        {
            if (phase == "prepared")
            {
                prepared = File.ReadAllBytes(fixture.Journal);
                throw interruption;
            }
        });
        try
        {
            Assert.Same(interruption, Assert.Throws<IOException>(() => plugin.UpdateConfiguration(update)));
        }
        finally
        {
            setObserver(null);
        }

        Assert.NotNull(prepared);
        using var record = JsonDocument.Parse(prepared);
        Assert.Equal(fixture.Intended, record.RootElement.GetProperty("Prior").GetBytesFromBase64());
        Assert.Equal(fixture.Serialize(update), record.RootElement.GetProperty("Intended").GetBytesFromBase64());
        Assert.Equal(fixture.Intended, File.ReadAllBytes(fixture.Target));
        Assert.False(File.Exists(fixture.Journal));
        Assert.True(plugin.ConfigurationAvailable);
        Assert.Equal("intended", ReadPublishedTag(controller));
        Assert.Equal(0, events);
    }

    [Fact(DisplayName = "a successful settings save publishes once and survives restart")]
    public void SuccessfulSavePublishesExactCommitOnceAndSurvivesRestart()
    {
        using var scratch = new ServerTestDirectory("settings-journal-successful-save");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var serializer = new FailingSettingsXml();
        var plugin = new Plugin(fixture.Paths, serializer);
        var update = Update("committed");
        var expected = fixture.Serialize(update);
        var publications = new List<(object? Sender, object? Configuration, PluginConfiguration Current, byte[] Bytes)>();
        plugin.ConfigurationChanged += (sender, configuration) =>
            publications.Add((sender, configuration, plugin.Configuration, File.ReadAllBytes(fixture.Target)));

        plugin.UpdateConfiguration(update);

        var published = Assert.Single(publications);
        Assert.Same(plugin, published.Sender);
        Assert.Same(update, published.Configuration);
        Assert.Same(update, published.Current);
        Assert.Equal(expected, published.Bytes);
        Assert.Same(update, plugin.Configuration);
        Assert.Equal(1, serializer.WriteAttempts);
        var restarted = new Plugin(fixture.Paths, fixture.Xml);
        Assert.True(restarted.ConfigurationAvailable);
        Assert.Equal("committed", restarted.Configuration.HeroTag);
        Assert.Equal(expected, File.ReadAllBytes(fixture.Target));
        Assert.False(File.Exists(fixture.Journal));
        Assert.Single(publications);
    }

    [Fact(DisplayName = "settings serialization retains the persistent lock inode between transactions")]
    public void SuccessiveSavesRetainTheExactPersistentLockMarker()
    {
        using var scratch = new ServerTestDirectory("settings-journal-persistent-lock");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var plugin = new Plugin(fixture.Paths, fixture.Xml);
        plugin.UpdateConfiguration(Update("first commit"));
        var file = fixture.Target + ".save-lock";
        Assert.True(File.Exists(file));
        var marker = "existing settings transaction lock"u8.ToArray();
        File.WriteAllBytes(file, marker);
        var update = Update("second commit");

        plugin.UpdateConfiguration(update);

        Assert.True(File.Exists(file));
        Assert.Equal(marker, File.ReadAllBytes(file));
        Assert.Same(update, plugin.Configuration);
        Assert.Equal(fixture.Serialize(update), File.ReadAllBytes(fixture.Target));
        Assert.False(File.Exists(fixture.Journal));
    }

    [Fact(DisplayName = "M-8 settings publication allows a synchronous direct save of a second configuration")]
    public void SynchronousPublicationSubscriberCanCommitADirectSave()
    {
        using var scratch = new ServerTestDirectory("settings-journal-synchronous-subscriber");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var serializer = new FailingSettingsXml();
        var plugin = new Plugin(fixture.Paths, serializer);
        var outer = Update("published update");
        var inner = Update("direct save from subscriber");
        var expectedOuter = fixture.Serialize(outer);
        var expectedInner = fixture.Serialize(inner);
        var writesBefore = serializer.WriteAttempts;
        var callerThread = Environment.CurrentManagedThreadId;
        var publications = new List<(int Thread, object? Sender, object? Configuration, PluginConfiguration Current, byte[] Bytes)>();
        plugin.ConfigurationChanged += (sender, configuration) =>
        {
            publications.Add((Environment.CurrentManagedThreadId, sender, configuration, plugin.Configuration, File.ReadAllBytes(fixture.Target)));
            if (publications.Count == 1)
            {
                plugin.SaveConfiguration(inner);
            }
        };

        plugin.UpdateConfiguration(outer);

        var published = Assert.Single(publications);
        Assert.Equal(callerThread, published.Thread);
        Assert.Same(plugin, published.Sender);
        Assert.Same(outer, published.Configuration);
        Assert.Same(outer, published.Current);
        Assert.Equal(expectedOuter, published.Bytes);
        Assert.Equal(writesBefore + 2, serializer.WriteAttempts);
        Assert.True(plugin.ConfigurationAvailable);
        Assert.Same(inner, plugin.Configuration);
        Assert.Equal(expectedInner, File.ReadAllBytes(fixture.Target));
        Assert.False(File.Exists(fixture.Journal));
    }

    private static void AssertPriorRetained(JournalFixture fixture, Plugin plugin)
    {
        Assert.True(plugin.ConfigurationAvailable);
        Assert.Equal("previous", plugin.Configuration.HeroTag);
        Assert.Equal(fixture.Prior, File.ReadAllBytes(fixture.Target));
        Assert.False(File.Exists(fixture.Journal));
    }

    private static string? ReadPublishedTag(VelvetfinController controller)
    {
        var result = AuthenticatedSettingsControllerFixture.ReadSettingsResponse(controller.GetSettings());
        return result.GetProperty("heroTag").GetString();
    }

    private static PluginConfiguration Update(string tag) => new() { ConfigVersion = 4, HeroTag = tag };

}
