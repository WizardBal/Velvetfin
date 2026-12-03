using System.Text.Json;
using Jellyfin.Plugin.Velvetfin.Logos;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class LogoStatePersistenceTests
{
    private const string StateFileName = "english-logos.json";

    [Fact(DisplayName = "domain: saving copies records, advances revision and exposes text titles")]
    public void SavingKeepsIndependentRecordsAndAdvancesRevision()
    {
        using var scratch = new ServerTestDirectory("logo-state-record-copy");
        using var folder = new LogoStateFolderScope(scratch.Folder.FullName);
        var title = Guid.NewGuid();
        var checkedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        var record = new LogoRecord { Stamp = "original", Result = LogoState.Text, Checked = checkedAt, HadOffers = true };
        var originalRevision = LogoState.Revision;
        LogoState.Save(new() { [title] = record });
        record.Stamp = "edited caller value";
        var copy = LogoState.Snapshot();
        Assert.Single(copy).Value.Result = LogoState.English;

        Assert.True(LogoState.Revision > originalRevision);
        Assert.Equal(new[] { title.ToString("N") }, LogoState.TextTitles());
        var saved = Assert.Single(LogoState.Snapshot());
        Assert.Equal(title, saved.Key);
        Assert.Equal("original", saved.Value.Stamp);
        Assert.Equal(LogoState.Text, saved.Value.Result);
        Assert.Equal(checkedAt, saved.Value.Checked);
        Assert.True(saved.Value.HadOffers);
    }

    [Fact(DisplayName = "domain: saved state uses canonical undashed title IDs")]
    public void SavedStateUsesCanonicalUndashedTitleIds()
    {
        using var scratch = new ServerTestDirectory("logo-state-title-key");
        using var folder = new LogoStateFolderScope(scratch.Folder.FullName);
        var title = Guid.Parse("abcdef12-3456-7890-1234-56789abcdef0");
        LogoState.Save(new() { [title] = new LogoRecord { Stamp = "saved", Result = LogoState.Text } });

        using var state = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(scratch.Folder.FullName, StateFileName)));
        var entry = Assert.Single(state.RootElement.EnumerateObject());
        Assert.Equal("abcdef1234567890123456789abcdef0", entry.Name);
        Assert.Equal("saved", entry.Value.GetProperty(nameof(LogoRecord.Stamp)).GetString());
        Assert.Equal(LogoState.Text, entry.Value.GetProperty(nameof(LogoRecord.Result)).GetString());
    }

    [Fact(DisplayName = "domain: cached logo state stays stable until its folder is reset")]
    public void HealthyCacheStaysStableWhenTheDiskFileChanges()
    {
        using var scratch = new ServerTestDirectory("logo-state-cached");
        using var folder = new LogoStateFolderScope(scratch.Folder.FullName);
        var title = Guid.NewGuid();
        LogoState.Save(new() { [title] = new LogoRecord { Stamp = "original", Result = LogoState.Text } });
        var cachedRevision = LogoState.Revision;
        var path = Path.Combine(scratch.Folder.FullName, StateFileName);
        var broken = "{broken"u8.ToArray();
        File.WriteAllBytes(path, broken);

        Assert.True(LogoState.IsReadable);
        var cached = Assert.Single(LogoState.Snapshot());
        Assert.Equal(title, cached.Key);
        Assert.Equal("original", cached.Value.Stamp);
        Assert.Equal(LogoState.Text, cached.Value.Result);
        Assert.Equal(cachedRevision, LogoState.Revision);
        Assert.Equal(broken, File.ReadAllBytes(path));
    }

    [Fact(DisplayName = "domain: changing state folder invalidates caches and reloads persisted titles")]
    public void ResettingTheSameFolderReloadsChangedState()
    {
        using var scratch = new ServerTestDirectory("logo-state-reload");
        using var folder = new LogoStateFolderScope(scratch.Folder.FullName);
        var oldTitle = Guid.NewGuid();
        var newTitle = Guid.NewGuid();
        LogoState.Save(new() { [oldTitle] = new LogoRecord { Stamp = "old", Result = LogoState.Text } });
        var cachedRevision = LogoState.Revision;
        var replacement = new Dictionary<string, LogoRecord>
        {
            [newTitle.ToString("N")] = new() { Stamp = "replacement", Result = LogoState.Text },
        };
        File.WriteAllBytes(Path.Combine(scratch.Folder.FullName, StateFileName), JsonSerializer.SerializeToUtf8Bytes(replacement));
        Assert.Equal(oldTitle, Assert.Single(LogoState.Snapshot()).Key);

        LogoState.FolderOverride = scratch.Folder.FullName;

        Assert.True(LogoState.IsReadable);
        Assert.True(LogoState.Revision > cachedRevision);
        Assert.Equal(new[] { newTitle.ToString("N") }, LogoState.TextTitles());
        var reloaded = Assert.Single(LogoState.Snapshot());
        Assert.Equal(newTitle, reloaded.Key);
        Assert.Equal("replacement", reloaded.Value.Stamp);
    }

    [Fact(DisplayName = "domain: nested logo-state overrides restore the outer saved records")]
    public void NestedFolderOverrideRestoresOuterRecords()
    {
        using var scratch = new ServerTestDirectory("logo-state-nested-folder");
        var original = LogoState.FolderOverride;
        var outerFolder = scratch.Folder.CreateSubdirectory("outer").FullName;
        var innerFolder = scratch.Folder.CreateSubdirectory("inner").FullName;
        var outerTitle = Guid.NewGuid();
        var innerTitle = Guid.NewGuid();

        using (new LogoStateFolderScope(outerFolder))
        {
            LogoState.Save(new() { [outerTitle] = new LogoRecord { Result = LogoState.Text } });
            using (new LogoStateFolderScope(innerFolder))
            {
                Assert.Empty(LogoState.Snapshot());
                LogoState.Save(new() { [innerTitle] = new LogoRecord { Result = LogoState.English } });
                Assert.Equal(innerTitle, Assert.Single(LogoState.Snapshot()).Key);
            }

            Assert.Equal(outerFolder, LogoState.FolderOverride);
            Assert.Equal(outerTitle, Assert.Single(LogoState.Snapshot()).Key);
        }

        Assert.Equal(original, LogoState.FolderOverride);
    }

    [Fact(DisplayName = "domain: new logo records have empty stamp and result")]
    public void NewLogoRecordHasEmptyStampAndResult()
    {
        var record = new LogoRecord();

        Assert.Equal(string.Empty, record.Stamp);
        Assert.Equal(string.Empty, record.Result);
    }
}
