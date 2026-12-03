using Jellyfin.Plugin.Velvetfin.Logos;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class LogoStateRecoveryTests
{
    private const string StateFileName = "english-logos.json";
    private const string Refusal = "Velvetfin logo state could not be read; the original file is preserved: ";
    private static readonly DateTime OriginalTimestamp = new(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime RepairedTimestamp = new(2021, 1, 1, 0, 0, 0, DateTimeKind.Utc);

    [Fact(DisplayName = "S-02 unreadable state preserves its bytes")]
    public void CorruptStateRemainsUnreadableAndKeepsItsBytes() =>
        WithCorruptState((file, original) =>
        {
            Assert.False(LogoState.IsReadable);
            Assert.Equal(original, File.ReadAllBytes(file));
        });

    [Fact(DisplayName = "S-02 repaired state becomes readable without a restart")]
    public void SameLengthRepairReloadsWhenModificationTimeChanges() =>
        WithCorruptState((file, original) =>
        {
            var failedRevision = LogoState.Revision;
            Assert.False(LogoState.IsReadable);
            var originalLength = new FileInfo(file).Length;
            var originalStamp = File.GetLastWriteTimeUtc(file);
            Assert.Equal(OriginalTimestamp, originalStamp);
            Assert.Equal(original.Length, originalLength);

            File.WriteAllBytes(file, "{}      "u8);
            File.SetLastWriteTimeUtc(file, RepairedTimestamp);

            Assert.Equal(originalLength, new FileInfo(file).Length);
            Assert.Equal(RepairedTimestamp, File.GetLastWriteTimeUtc(file));
            Assert.True(LogoState.Revision > failedRevision);
            Assert.True(LogoState.IsReadable);
        });

    [Fact(DisplayName = "S-02 an unchanged file stamp keeps previously unreadable logo state protected")]
    public void SameStampCannotAuthorizeReplacingUnreadableState() =>
        WithCorruptState((file, original) =>
        {
            Assert.False(LogoState.IsReadable);
            var failedRevision = LogoState.Revision;
            var unobservedRepair = "{}      "u8.ToArray();
            Assert.Equal(original.Length, unobservedRepair.Length);
            File.WriteAllBytes(file, unobservedRepair);
            File.SetLastWriteTimeUtc(file, OriginalTimestamp);
            Assert.Equal(OriginalTimestamp, File.GetLastWriteTimeUtc(file));

            AssertRepeatedReadsAndSaveFailClosed(file);

            Assert.Equal(failedRevision, LogoState.Revision);
            Assert.Equal(unobservedRepair, File.ReadAllBytes(file));
        });

    [Fact(DisplayName = "S-02 a genuinely missing state file starts with an empty readable state")]
    public void MissingStateStartsReadableAndEmpty()
    {
        using var scratch = new ServerTestDirectory("logo-state-missing");
        var folder = Path.Combine(scratch.Folder.FullName, "fresh-state");
        using var logoState = new LogoStateFolderScope(folder);

        Assert.True(LogoState.IsReadable);
        Assert.Empty(LogoState.Snapshot());
        Assert.False(Directory.Exists(folder));
        Assert.False(File.Exists(Path.Combine(folder, StateFileName)));
    }

    [Fact(DisplayName = "S-02 saving a fresh state creates its missing directory and file")]
    public void SavingFreshStateCreatesItsDirectoryAndFile()
    {
        using var scratch = new ServerTestDirectory("logo-state-create");
        var folder = Path.Combine(scratch.Folder.FullName, "fresh-state");
        using var logoState = new LogoStateFolderScope(folder);
        Assert.False(Directory.Exists(folder));
        Assert.True(LogoState.IsReadable);

        LogoState.Save(new());

        Assert.True(Directory.Exists(folder));
        Assert.Equal("{}"u8.ToArray(), File.ReadAllBytes(Path.Combine(folder, StateFileName)));
    }

    [Fact(DisplayName = "S-02 a directory in place of the state file remains unavailable and untouched")]
    public void DirectoryInsteadOfStateRemainsUnavailable()
    {
        using var scratch = new ServerTestDirectory("logo-state-directory");
        var folder = Path.Combine(scratch.Folder.FullName, "directory-instead-of-state");
        var file = Path.Combine(folder, StateFileName);
        Directory.CreateDirectory(file);
        using var logoState = new LogoStateFolderScope(folder);

        AssertRepeatedReadsAndSaveFailClosed(file);
        Assert.True(Directory.Exists(file));
        Assert.False(File.Exists(file + ".tmp"));
        Assert.False(Directory.Exists(file + ".tmp"));
    }

    [Fact(DisplayName = "S-02 replacing a directory obstruction permits logo-state recovery without resetting the owner")]
    public void RemovingDirectoryObstructionAllowsRecovery()
    {
        using var scratch = new ServerTestDirectory("logo-state-obstruction-repair");
        var file = Path.Combine(scratch.Folder.FullName, StateFileName);
        Directory.CreateDirectory(file);
        using var logoState = new LogoStateFolderScope(scratch.Folder.FullName);
        Assert.False(LogoState.IsReadable);
        var failedRevision = LogoState.Revision;

        Directory.Delete(file);
        var repaired = "{}"u8.ToArray();
        File.WriteAllBytes(file, repaired);

        Assert.True(LogoState.IsReadable);
        Assert.Equal(failedRevision + 1, LogoState.Revision);
        Assert.Empty(LogoState.Snapshot());
        Assert.Equal(repaired, File.ReadAllBytes(file));
    }

    [Fact(DisplayName = "S-02 a filesystem metadata failure does not authorize replacing logo state")]
    public void MetadataFailureDoesNotAuthorizeReplacement()
    {
        using var scratch = new ServerTestDirectory("logo-state-metadata-error");
        var folder = Path.Combine(scratch.Folder.FullName, new string('x', 33000));
        using var logoState = new LogoStateFolderScope(folder);

        AssertRepeatedReadsAndSaveFailClosed(Path.Combine(folder, StateFileName));
    }

    [Fact(DisplayName = "S-07 staging failure preserves durable and in-memory logo state")]
    public void FailedStagingWritePreservesDurableAndCachedState() =>
        WithStagingFailure(fixture =>
        {
            Assert.Equal(fixture.Original, File.ReadAllBytes(fixture.File));
            Assert.True(Directory.Exists(fixture.BlockedStage));
            Assert.Equal(fixture.Revision, LogoState.Revision);
            var saved = Assert.Single(LogoState.Snapshot());
            Assert.Equal(fixture.Title, saved.Key);
            Assert.Equal("old", saved.Value.Stamp);
            Assert.Equal(LogoState.Text, saved.Value.Result);
        });

    [Fact(DisplayName = "S-07 a later successful state write remains possible")]
    public void SuccessfulSaveCanFollowAStagingFailure() =>
        WithStagingFailure(fixture =>
        {
            Directory.Delete(fixture.BlockedStage);
            Assert.Null(Record.Exception(() =>
                LogoState.Save(new() { [fixture.Title] = new LogoRecord { Stamp = "new", Result = LogoState.English } })));
            Assert.True(LogoState.Revision > fixture.Revision);
            LogoState.FolderOverride = fixture.Folder;

            Assert.True(LogoState.IsReadable);
            var saved = Assert.Single(LogoState.Snapshot());
            Assert.Equal(fixture.Title, saved.Key);
            Assert.Equal("new", saved.Value.Stamp);
            Assert.Equal(LogoState.English, saved.Value.Result);
            Assert.False(Directory.Exists(fixture.BlockedStage));
            Assert.False(File.Exists(fixture.BlockedStage));
        });

    private static void WithCorruptState(Action<string, byte[]> test)
    {
        using var scratch = new ServerTestDirectory("logo-state-repair");
        var folder = scratch.Folder.CreateSubdirectory("repair-state").FullName;
        var file = Path.Combine(folder, StateFileName);
        var original = "{corrupt"u8.ToArray();
        File.WriteAllBytes(file, original);
        File.SetLastWriteTimeUtc(file, OriginalTimestamp);
        using var logoState = new LogoStateFolderScope(folder);

        test(file, original);
    }

    private static void AssertRepeatedReadsAndSaveFailClosed(string path)
    {
        Assert.False(LogoState.IsReadable);
        Assert.False(LogoState.IsReadable);

        var error = Assert.Throws<IOException>(() => LogoState.Save(new()));

        Assert.Equal(Refusal + path, error.Message);
    }

    private static void WithStagingFailure(Action<StagingFailure> test)
    {
        using var scratch = new ServerTestDirectory("logo-state-staging");
        var folder = Path.Combine(scratch.Folder.FullName, "durable-state");
        using var logoState = new LogoStateFolderScope(folder);
        var title = Guid.NewGuid();
        LogoState.Save(new() { [title] = new LogoRecord { Stamp = "old", Result = LogoState.Text } });
        var file = Path.Combine(folder, StateFileName);
        var original = File.ReadAllBytes(file);
        var revision = LogoState.Revision;
        var blockedStage = file + ".tmp";
        Directory.CreateDirectory(blockedStage);

        var error = Record.Exception(() =>
            LogoState.Save(new() { [Guid.NewGuid()] = new LogoRecord { Stamp = "new", Result = LogoState.English } }));

        Assert.True(error is IOException or UnauthorizedAccessException,
            $"Expected a staging write error, observed {error?.GetType().Name ?? "success"}.");
        test(new StagingFailure(folder, file, blockedStage, title, original, revision));
    }

    private sealed record StagingFailure(
        string Folder, string File, string BlockedStage, Guid Title, byte[] Original, long Revision);
}
