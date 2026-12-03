using System.Reflection;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class SettingsJournalPathTests
{
    [Fact(DisplayName = "settings journal treats a missing parent as an absent path without creating it")]
    public void MissingParentIsAbsentWithoutCreatingFiles()
    {
        using var scratch = new ServerTestDirectory("settings-journal-missing-parent");
        var parent = Path.Combine(scratch.Folder.FullName, "missing");
        var target = Path.Combine(parent, "Jellyfin.Plugin.Velvetfin.xml");
        var method = JournalFixture.StoreType.GetMethod("EnsureRegularPath", BindingFlags.NonPublic | BindingFlags.Static)
            ?? throw new InvalidOperationException("The settings journal path check was not found.");
        var exists = method.CreateDelegate<Func<string, bool>>();

        var found = true;
        Assert.Null(Record.Exception(() => { found = exists(target); }));

        Assert.False(found);
        Assert.False(Directory.Exists(parent));
        Assert.False(File.Exists(target));
        Assert.Empty(scratch.Folder.EnumerateFileSystemInfos());
    }

    [Fact(DisplayName = "recovery refuses to invent metadata after an existing target was removed")]
    public void MissingExistingTargetKeepsTheJournalAndRefusesRecovery()
    {
        using var scratch = new ServerTestDirectory("settings-journal-missing-target");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        fixture.Prepare(fixture.Prior);
        var prepared = File.ReadAllBytes(fixture.Journal);
        File.Delete(fixture.Target);
        var logger = new SettingsLogCapture();

        var plugin = new Plugin(fixture.Paths, fixture.Xml, logger);

        Assert.False(plugin.ConfigurationAvailable);
        Assert.False(File.Exists(fixture.Target));
        Assert.Equal(prepared, File.ReadAllBytes(fixture.Journal));
        var warning = Assert.Single(logger.Entries);
        Assert.Equal(LogLevel.Warning, warning.Level);
        var error = Assert.IsType<InvalidDataException>(warning.Error);
        Assert.Equal("The settings file is missing; its original inode metadata cannot be safely restored automatically", error.Message);
        Assert.Empty(Directory.GetFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.damaged-*.xml"));
    }

    [Fact(DisplayName = "unpublished settings staging files never authorize recovery")]
    public void UnpublishedStageIsIgnoredAndRetained()
    {
        using var scratch = new ServerTestDirectory("settings-journal-abandoned-stage");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var abandoned = fixture.Journal + ".abandoned.tmp";
        var untrustedBytes = "partial untrusted transaction"u8.ToArray();
        File.WriteAllBytes(abandoned, untrustedBytes);

        var plugin = new Plugin(fixture.Paths, fixture.Xml);

        Assert.True(plugin.ConfigurationAvailable);
        Assert.Equal("previous", plugin.Configuration.HeroTag);
        Assert.Equal(fixture.Prior, File.ReadAllBytes(fixture.Target));
        Assert.Equal(untrustedBytes, File.ReadAllBytes(abandoned));
        Assert.False(File.Exists(fixture.Journal));
        Assert.Empty(Directory.GetFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.damaged-*.xml"));
    }

    [Fact(DisplayName = "settings journal removes only the failed duplicate prepare staging file and preserves published bytes")]
    public void DuplicatePrepareRemovesOnlyItsOwnStage()
    {
        using var scratch = new ServerTestDirectory("settings-journal-duplicate-prepare");
        var fixture = new JournalFixture(scratch.Folder.FullName);
        fixture.Prepare(fixture.Prior);
        var prepared = File.ReadAllBytes(fixture.Journal);
        var unrelated = fixture.Journal + "." + Guid.Empty.ToString("N") + ".tmp";
        var unrelatedBytes = "unrelated staging file"u8.ToArray();
        File.WriteAllBytes(unrelated, unrelatedBytes);
        var duplicatePrior = fixture.Serialize("second prepare");

        Assert.ThrowsAny<IOException>(() => fixture.Prepare(duplicatePrior));

        Assert.Equal(fixture.Prior, File.ReadAllBytes(fixture.Target));
        Assert.Equal(prepared, File.ReadAllBytes(fixture.Journal));
        Assert.Equal(unrelatedBytes, File.ReadAllBytes(unrelated));
        var remaining = Directory.GetFileSystemEntries(fixture.Paths.PluginConfigurationsPath);
        Assert.Equal(new[] { fixture.Target, fixture.Journal, unrelated }.Order(StringComparer.Ordinal), remaining.Order(StringComparer.Ordinal));
    }
}

internal sealed class JournalFixture
{
    internal static Type StoreType { get; } = typeof(Plugin).Assembly.GetType(
        "Jellyfin.Plugin.Velvetfin.Configuration.ConfigurationJournal", throwOnError: true)!;

    private readonly Action<byte[]?, byte[]> prepare;
    private readonly object store;

    internal JournalFixture(string root)
    {
        this.Paths = new FakePaths(root, root);
        this.Target = CurrentSettingsFixture.SettingsFile(this.Paths);
        this.Journal = this.Target + ".save-journal";
        this.Prior = this.Serialize("previous");
        this.Intended = this.Serialize("intended");
        Directory.CreateDirectory(this.Paths.PluginConfigurationsPath);
        File.WriteAllBytes(this.Target, this.Prior);

        this.store = Activator.CreateInstance(StoreType, BindingFlags.NonPublic | BindingFlags.Instance,
            null, [this.Target, this.Xml], null) ?? throw new InvalidOperationException("The settings journal could not be constructed.");
        var method = StoreType.GetMethod("Prepare", BindingFlags.NonPublic | BindingFlags.Instance)
            ?? throw new InvalidOperationException("The settings journal prepare operation was not found.");
        this.prepare = method.CreateDelegate<Action<byte[]?, byte[]>>(this.store);
    }

    internal FakeXml Xml { get; } = new();
    internal FakePaths Paths { get; }
    internal string Target { get; }
    internal string Journal { get; }
    internal byte[] Prior { get; }
    internal byte[] Intended { get; }

    internal void Prepare(byte[]? prior) => this.prepare(prior, this.Intended);

    internal void RecoverWithObserver(Action<string> observer)
    {
        var method = StoreType.GetMethod("Recover", BindingFlags.NonPublic | BindingFlags.Instance)
            ?? throw new InvalidOperationException("The settings journal recovery operation was not found.");
        var recover = method.CreateDelegate<Action>(this.store);
        this.RunWithObserver(observer, recover);
    }

    internal void SaveWithObserver(PluginConfiguration configuration, Action<string> observer)
    {
        var method = StoreType.GetMethod("Save", BindingFlags.NonPublic | BindingFlags.Instance)
            ?? throw new InvalidOperationException("The settings journal save operation was not found.");
        var save = method.CreateDelegate<Action<PluginConfiguration>>(this.store);
        this.RunWithObserver(observer, () => save(configuration));
    }

    private void RunWithObserver(Action<string> observer, Action operation)
    {
        var setObserver = BindObserver(this.store);
        setObserver(observer);
        try
        {
            operation();
        }
        finally
        {
            setObserver(null);
        }
    }

    internal static Action<Action<string>?> BindPluginObserver(Plugin plugin)
    {
        var field = typeof(Plugin).GetField("configurationJournal", BindingFlags.Instance | BindingFlags.NonPublic)
            ?? throw new InvalidOperationException("The plugin settings journal was not found.");
        var journal = field.GetValue(plugin) ?? throw new InvalidOperationException("The plugin settings journal was missing.");
        return BindObserver(journal);
    }

    private static Action<Action<string>?> BindObserver(object journal)
    {
        var setter = StoreType.GetProperty("BoundaryObserver", BindingFlags.Instance | BindingFlags.NonPublic)?.GetSetMethod(nonPublic: true)
            ?? throw new InvalidOperationException("The settings journal observer was not found.");
        return setter.CreateDelegate<Action<Action<string>?>>(journal);
    }

    internal byte[] Serialize(string tag) => this.Serialize(new PluginConfiguration { ConfigVersion = 4, HeroTag = tag, AccentColor = "#123456" });

    internal byte[] Serialize(PluginConfiguration settings)
    {
        using var stream = new MemoryStream();
        this.Xml.SerializeToStream(settings, stream);
        return stream.ToArray();
    }
}
