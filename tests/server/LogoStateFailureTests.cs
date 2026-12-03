using System.Text;
using Jellyfin.Plugin.Velvetfin.Logos;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class LogoStateFailureTests
{
    private const string TitleKey = "00000000000000000000000000000001";
    private const string NullRecord = "{\"" + TitleKey + "\":null}";
    private const string UnknownResult = "{\"" + TitleKey + "\":{\"Result\":\"unexpected\"}}";
    private const string Refusal = "Velvetfin logo state could not be read; the original file is preserved: ";

    public enum InvalidStateKind
    {
        NullDocument,
        TruncatedDocument,
        NullRecord,
        UnknownResult,
    }

    [Fact(DisplayName = "domain: malformed persisted IDs prevent overwriting the original state")]
    public void MalformedPersistedIdsPreventOverwrite()
    {
        using var scratch = new ServerTestDirectory("logo-state-malformed-id");
        using var folder = new LogoStateFolderScope(scratch.Folder.FullName);
        var original = """{"bad-id":{"Result":"text"}}"""u8.ToArray();
        var path = StatePath(scratch);
        File.WriteAllBytes(path, original);

        AssertSaveRefusesToReplaceState(path, original);
    }

    [Theory(DisplayName = "domain: the first readability check loads and rejects invalid persisted state")]
    [InlineData(InvalidStateKind.NullDocument)]
    [InlineData(InvalidStateKind.TruncatedDocument)]
    [InlineData(InvalidStateKind.NullRecord)]
    [InlineData(InvalidStateKind.UnknownResult)]
    public void FirstReadRejectsInvalidState(InvalidStateKind kind)
    {
        using var scratch = new ServerTestDirectory("logo-state-first-read");
        using var folder = new LogoStateFolderScope(scratch.Folder.FullName);
        var original = InvalidBytes(kind);
        var path = StatePath(scratch);
        File.WriteAllBytes(path, original);

        Assert.False(LogoState.IsReadable);
        Assert.Empty(LogoState.Snapshot());
        Assert.Equal(original, File.ReadAllBytes(path));
    }

    [Theory(DisplayName = "domain: invalid state is preserved and its path is reported")]
    [InlineData(InvalidStateKind.NullDocument)]
    [InlineData(InvalidStateKind.TruncatedDocument)]
    [InlineData(InvalidStateKind.NullRecord)]
    [InlineData(InvalidStateKind.UnknownResult)]
    public void InvalidStateIsPreservedAndReportsItsPath(InvalidStateKind kind)
    {
        using var scratch = new ServerTestDirectory("logo-state-invalid-save");
        using var folder = new LogoStateFolderScope(scratch.Folder.FullName);
        var original = InvalidBytes(kind);
        var path = StatePath(scratch);
        File.WriteAllBytes(path, original);
        Assert.False(LogoState.IsReadable);

        AssertSaveRefusesToReplaceState(path, original);
    }

    [Fact(DisplayName = "domain: resetting the state folder permits recovery after repair")]
    public void ResettingStateFolderPermitsRecoveryAfterRepair()
    {
        using var scratch = new ServerTestDirectory("logo-state-reset-recovery");
        using var folder = new LogoStateFolderScope(scratch.Folder.FullName);
        var path = StatePath(scratch);
        File.WriteAllBytes(path, InvalidBytes(InvalidStateKind.UnknownResult));
        Assert.False(LogoState.IsReadable);

        File.Delete(path);
        LogoState.FolderOverride = scratch.Folder.FullName;

        Assert.True(LogoState.IsReadable);
        Assert.Empty(LogoState.Snapshot());
        Assert.False(File.Exists(path));
    }

    [Fact(DisplayName = "domain: failure to write the staging file preserves the original durable logo state")]
    public void StagingWriteFailurePreservesOriginalDurableState()
    {
        using var scratch = new ServerTestDirectory("logo-state-staging-failure");
        using var folder = new LogoStateFolderScope(scratch.Folder.FullName);
        var originalId = Guid.NewGuid();
        LogoState.Save(new() { [originalId] = new LogoRecord { Stamp = "original", Result = LogoState.Text } });
        var path = StatePath(scratch);
        var original = File.ReadAllBytes(path);
        var originalRevision = LogoState.Revision;
        var obstruction = Directory.CreateDirectory(path + ".tmp");
        var replacementId = Guid.NewGuid();

        var error = Record.Exception(() => LogoState.Save(new()
        {
            [replacementId] = new LogoRecord { Stamp = "replacement", Result = LogoState.English },
        }));

        Assert.True(error is IOException or UnauthorizedAccessException,
            $"Expected a staging write error, observed {error?.GetType().Name ?? "success"}.");
        Assert.Equal(original, File.ReadAllBytes(path));
        Assert.True(Directory.Exists(obstruction.FullName));
        Assert.Equal(originalRevision, LogoState.Revision);
        var saved = Assert.Single(LogoState.Snapshot());
        Assert.Equal(originalId, saved.Key);
        Assert.Equal("original", saved.Value.Stamp);
        Assert.Equal(LogoState.Text, saved.Value.Result);
    }

    private static string StatePath(ServerTestDirectory scratch) =>
        Path.Combine(scratch.Folder.FullName, "english-logos.json");

    private static void AssertSaveRefusesToReplaceState(string path, byte[] original)
    {
        var error = Assert.Throws<IOException>(() => LogoState.Save(new()));

        Assert.Equal(Refusal + path, error.Message);
        Assert.False(LogoState.IsReadable);
        Assert.Equal(original, File.ReadAllBytes(path));
    }

    private static byte[] InvalidBytes(InvalidStateKind kind) => Encoding.UTF8.GetBytes(kind switch
    {
        InvalidStateKind.NullDocument => "null",
        InvalidStateKind.TruncatedDocument => "{truncated",
        InvalidStateKind.NullRecord => NullRecord,
        InvalidStateKind.UnknownResult => UnknownResult,
        _ => throw new ArgumentOutOfRangeException(nameof(kind)),
    });
}
