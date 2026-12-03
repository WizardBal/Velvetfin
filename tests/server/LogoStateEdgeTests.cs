using System.Text;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Logos;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class LogoStateEdgeTests
{
    public enum DamagedLogoStateKind
    {
        BrokenJson,
        NullDocument,
        InvalidKeyAndNullRecord,
    }

    [Fact(DisplayName = "retired logo classifier is absent from the installed plugin assembly")]
    public void RetiredLogoClassifierIsAbsentFromInstalledAssembly()
    {
        var classifier = typeof(Plugin).Assembly.GetType("Jellyfin.Plugin.Velvetfin.Logos.LogoDecision");

        Assert.Null(classifier);
    }

    [Fact(DisplayName = "default logo-state folder uses the plugin data path")]
    public void DefaultLogoStateFileUsesPluginDataPath()
    {
        using var scratch = new ServerTestDirectory("logo-state-default-folder");
        using var pluginState = new PluginInstanceScope();
        using var folder = new LogoStateFolderScope(null);
        var plugin = new Plugin(new FakePaths(scratch.Folder.FullName, scratch.Folder.FullName), new FakeXml());
        var stateFile = Path.Combine(plugin.Paths.DataPath, "velvetfin", "english-logos.json");

        LogoState.Save(new());

        Assert.True(File.Exists(stateFile), "The default logo state file must be saved in the plugin data folder.");
        Assert.Equal("{}"u8.ToArray(), File.ReadAllBytes(stateFile));
        Assert.True(LogoState.IsReadable);
        Assert.Empty(LogoState.Snapshot());
    }

    [Theory(DisplayName = "damaged/null/invalid logo records are ignored")]
    [InlineData(DamagedLogoStateKind.BrokenJson)]
    [InlineData(DamagedLogoStateKind.NullDocument)]
    [InlineData(DamagedLogoStateKind.InvalidKeyAndNullRecord)]
    public void DamagedNullOrInvalidLogoRecordsAreIgnored(DamagedLogoStateKind kind)
    {
        using var scratch = new ServerTestDirectory("logo-state-ignored-records");
        using var folder = new LogoStateFolderScope(scratch.Folder.FullName);
        var json = kind switch
        {
            DamagedLogoStateKind.BrokenJson => "{broken",
            DamagedLogoStateKind.NullDocument => "null",
            DamagedLogoStateKind.InvalidKeyAndNullRecord => """{"not-a-guid":{},"00000000000000000000000000000001":null}""",
            _ => throw new ArgumentOutOfRangeException(nameof(kind)),
        };
        var original = Encoding.UTF8.GetBytes(json);
        var stateFile = Path.Combine(scratch.Folder.FullName, "english-logos.json");
        File.WriteAllBytes(stateFile, original);

        Assert.Empty(LogoState.Snapshot());
        Assert.False(LogoState.IsReadable);
        Assert.Equal(original, File.ReadAllBytes(stateFile));
    }
}
