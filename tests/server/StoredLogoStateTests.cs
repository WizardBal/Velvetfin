using System.Text;
using Jellyfin.Plugin.Velvetfin.Logos;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class StoredLogoStateTests
{
    private const string ReadLabel = "VF-0401 unreadable or future logo state keeps its original bytes";
    private const string SaveLabel = "VF-0401 direct state saves cannot overwrite an unreadable original";
    private const string ReadRefusal = "Velvetfin logo state could not be read; the original file is preserved: ";
    private const string TruncatedJson = "{truncated";
    private const string NullDocument = "null";
    private const string FutureSchema = """{"SchemaVersion":99999}""";
    private const string FutureRecordKey = """{"future-record":{"Result":"future"}}""";

    [Fact(DisplayName = ReadLabel + " (truncated JSON)")]
    public void TruncatedJsonRemainsUnreadable() => AssertUnreadable(TruncatedJson);

    [Fact(DisplayName = SaveLabel + " (truncated JSON)")]
    public void TruncatedJsonRejectsAnOverwrite() => AssertRefusesSave(TruncatedJson);

    [Fact(DisplayName = ReadLabel + " (null document)")]
    public void NullDocumentRemainsUnreadable() => AssertUnreadable(NullDocument);

    [Fact(DisplayName = SaveLabel + " (null document)")]
    public void NullDocumentRejectsAnOverwrite() => AssertRefusesSave(NullDocument);

    [Fact(DisplayName = ReadLabel + " (future schema)")]
    public void FutureSchemaRemainsUnreadable() => AssertUnreadable(FutureSchema);

    [Fact(DisplayName = SaveLabel + " (future schema)")]
    public void FutureSchemaRejectsAnOverwrite() => AssertRefusesSave(FutureSchema);

    [Fact(DisplayName = ReadLabel + " (future record key)")]
    public void FutureRecordKeyRemainsUnreadable() => AssertUnreadable(FutureRecordKey);

    [Fact(DisplayName = SaveLabel + " (future record key)")]
    public void FutureRecordKeyRejectsAnOverwrite() => AssertRefusesSave(FutureRecordKey);

    [Fact(DisplayName = ReadLabel + " (future verdict)")]
    public void FutureVerdictRemainsUnreadable() => AssertUnreadable(FutureVerdictDocument());

    [Fact(DisplayName = SaveLabel + " (future verdict)")]
    public void FutureVerdictRejectsAnOverwrite() => AssertRefusesSave(FutureVerdictDocument());

    [Fact(DisplayName = "VF-0401 repaired logo state loads successfully")]
    public void RepairedLogoStateBecomesReadable()
    {
        WithStoredState(FutureVerdictDocument(), (folder, file, _) =>
        {
            Assert.False(LogoState.IsReadable);
            File.WriteAllText(file, "{}");
            LogoState.FolderOverride = folder;

            Assert.True(LogoState.IsReadable);
            Assert.Empty(LogoState.Snapshot());
        });
    }

    [Fact(DisplayName = "VF-0401 all supported verdicts survive persisted-state reload")]
    public void AllSupportedVerdictsSurvivePersistedReload()
    {
        WithStoredState("{}", (folder, _, _) =>
        {
            var supported = new Dictionary<Guid, LogoRecord>();
            foreach (var result in new[] { LogoState.English, LogoState.Replaced, LogoState.Text, LogoState.Unknown, LogoState.NoOffers, LogoState.Error })
            {
                supported.Add(Guid.NewGuid(), new LogoRecord { Result = result });
            }

            LogoState.Save(supported);
            LogoState.FolderOverride = folder;

            Assert.True(LogoState.IsReadable);
            var persisted = LogoState.Snapshot();
            Assert.Equal(supported.Keys.Order().ToArray(), persisted.Keys.Order().ToArray());
            foreach (var (id, record) in supported)
            {
                Assert.Equal(record.Result, persisted[id].Result);
            }
        });
    }

    private static string FutureVerdictDocument() =>
        "{\"" + Guid.NewGuid().ToString("N") + "\":{\"Result\":\"future\"}}";

    private static void AssertUnreadable(string payload) =>
        WithStoredState(payload, (_, file, original) =>
        {
            Assert.False(LogoState.IsReadable);
            Assert.Equal(original, File.ReadAllBytes(file));
        });

    private static void AssertRefusesSave(string payload) =>
        WithStoredState(payload, (_, file, original) =>
        {
            Assert.False(LogoState.IsReadable);

            var failure = Record.Exception(() => LogoState.Save(new()));

            Assert.Equal(original, File.ReadAllBytes(file));
            Assert.Equal(ReadRefusal + file, Assert.IsType<IOException>(failure).Message);
        });

    private static void WithStoredState(string payload, Action<string, string, byte[]> test)
    {
        using var scratch = new ServerTestDirectory("stored-logo-state");
        var folder = scratch.Folder.CreateSubdirectory("unreadable").FullName;
        var file = Path.Combine(folder, "english-logos.json");
        var original = Encoding.UTF8.GetBytes(payload);
        File.WriteAllBytes(file, original);
        using var logoState = new LogoStateFolderScope(folder);

        test(folder, file, original);
    }
}
