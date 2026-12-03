using System.Text;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using MediaBrowser.Model.Serialization;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class SettingsLifecycleTests
{
    private const string Version3Element = "<ConfigVersion>3</ConfigVersion>";
    private static ReadOnlySpan<byte> UnrelatedContents => "unrelated settings"u8;
    private static ReadOnlySpan<byte> LogoContents => "preserved"u8;

    [Fact(DisplayName = "current Velvetfin settings are unchanged on startup")]
    public void StartupPreservesExactCurrentSettingsXml()
    {
        using var scratch = new ServerTestDirectory("current-settings-preservation");
        using var pluginState = new PluginInstanceScope();
        var fixture = SeedCurrentSettings(scratch);
        var original = File.ReadAllBytes(fixture.SettingsFile);

        _ = new Plugin(fixture.Paths, fixture.Xml);

        Assert.Equal(original, File.ReadAllBytes(fixture.SettingsFile));
    }

    [Fact(DisplayName = "startup leaves unrelated plugin settings untouched")]
    public void StartupPreservesUnrelatedPluginSettings()
    {
        using var scratch = new ServerTestDirectory("current-settings-preservation");
        using var pluginState = new PluginInstanceScope();
        var fixture = SeedCurrentSettings(scratch);

        _ = new Plugin(fixture.Paths, fixture.Xml);

        Assert.Equal(UnrelatedContents.ToArray(), File.ReadAllBytes(fixture.UnrelatedFile));
    }

    [Fact(DisplayName = "existing logo state is unchanged on startup")]
    public void StartupPreservesExistingLogoState()
    {
        using var scratch = new ServerTestDirectory("current-settings-preservation");
        using var pluginState = new PluginInstanceScope();
        var fixture = SeedCurrentSettings(scratch);

        _ = new Plugin(fixture.Paths, fixture.Xml);

        Assert.Equal(LogoContents.ToArray(), File.ReadAllBytes(fixture.LogoRecord));
    }

    [Fact(DisplayName = "saved Velvetfin configuration and logo state survive a restart")]
    public void SavingAndRestartingKeepsTheEditedSettingsAndLogoState()
    {
        using var scratch = new ServerTestDirectory("current-settings-preservation");
        using var pluginState = new PluginInstanceScope();
        var fixture = SeedCurrentSettings(scratch);
        var plugin = new Plugin(fixture.Paths, fixture.Xml);
        plugin.Configuration.AccentColor = "#abcdef";
        plugin.SaveConfiguration();

        var restarted = new Plugin(fixture.Paths, fixture.Xml);

        Assert.Equal("#abcdef", restarted.Configuration.AccentColor);
        Assert.Equal(LogoContents.ToArray(), File.ReadAllBytes(fixture.LogoRecord));
    }

    [Fact(DisplayName = "current settings startup and saves create no obsolete migration backups")]
    public void CurrentSettingsLifecycleSkipsObsoleteBackups()
    {
        using var scratch = new ServerTestDirectory("current-settings-preservation");
        using var pluginState = new PluginInstanceScope();
        var fixture = SeedCurrentSettings(scratch);
        var plugin = new Plugin(fixture.Paths, fixture.Xml);
        plugin.Configuration.AccentColor = "#abcdef";
        plugin.SaveConfiguration();
        var restarted = new Plugin(fixture.Paths, fixture.Xml);
        restarted.UpdateConfiguration(restarted.Configuration);

        _ = new Plugin(fixture.Paths, fixture.Xml).Configuration;

        Assert.False(Directory.Exists(BackupDirectory(fixture.Paths)));
    }

    [Fact(DisplayName = "fresh startup persists current settings without a migration")]
    public void FreshStartupCreatesTheCurrentSettingsFile()
    {
        using var scratch = new ServerTestDirectory("fresh-current-settings");
        using var pluginState = new PluginInstanceScope();

        var plugin = new Plugin(CreatePaths(scratch), new FakeXml());

        Assert.True(File.Exists(plugin.ConfigurationFilePath));
    }

    [Fact(DisplayName = "a fresh installation uses the new default without inventing an old-configuration backup")]
    public void FirstStartupCreatesCurrentSettingsWithoutABackup()
    {
        using var scratch = new ServerTestDirectory("settings-fresh-without-backup");
        using var pluginState = new PluginInstanceScope();
        var paths = CreatePaths(scratch);
        var xml = new FakeXml();
        var file = CurrentSettingsFixture.SettingsFile(paths);
        Assert.False(File.Exists(file));

        var plugin = new Plugin(paths, xml);

        Assert.True(plugin.ConfigurationAvailable);
        Assert.Equal(PluginConfiguration.CurrentVersion, plugin.Configuration.ConfigVersion);
        var stored = Assert.IsType<PluginConfiguration>(xml.DeserializeFromFile(typeof(PluginConfiguration), file));
        Assert.Equal(PluginConfiguration.CurrentVersion, stored.ConfigVersion);
        Assert.False(Directory.Exists(BackupDirectory(paths)));
    }

    [Fact(DisplayName = "fresh startup persists current schema and defaults")]
    public void FreshStartupPersistsCurrentSchemaAndDefaults()
    {
        using var scratch = new ServerTestDirectory("fresh-current-settings");
        using var pluginState = new PluginInstanceScope();
        var xml = new FakeXml();

        var plugin = new Plugin(CreatePaths(scratch), xml);
        var stored = Assert.IsType<PluginConfiguration>(
            xml.DeserializeFromFile(typeof(PluginConfiguration), plugin.ConfigurationFilePath));

        Assert.Equal(PluginConfiguration.CurrentVersion, stored.ConfigVersion);
        Assert.Equal("random", stored.HeroSource);
        Assert.Equal("tiles", stored.ServiceStyle);
        Assert.Equal(string.Join(',', PluginConfiguration.AllRows), stored.Rows);
    }

    [Fact(DisplayName = "fresh settings write failure permits startup without publishing a saved configuration")]
    public void FreshStartupWithAWriteFailureKeepsConfigurationUnavailable()
    {
        using var scratch = new ServerTestDirectory("fresh-settings-write-failure");
        using var pluginState = new PluginInstanceScope();

        var plugin = new Plugin(CreatePaths(scratch), new RejectSaveXml());

        Assert.False(plugin.ConfigurationAvailable);
        Assert.False(File.Exists(plugin.ConfigurationFilePath));
    }

    [Fact(DisplayName = "startup leaves prior or unversioned settings bytes and choices untouched without migration (unversioned)")]
    public void UnversionedSettingsKeepExactXmlAndChoices() =>
        AssertHistoricalChoicesArePreserved(string.Empty);

    [Fact(DisplayName = "startup leaves prior or unversioned settings bytes and choices untouched without migration (v3)")]
    public void Version3SettingsKeepExactXmlAndChoices() =>
        AssertHistoricalChoicesArePreserved(Version3Element);

    [Fact(DisplayName = "startup does not rewrite a saved schema version or create an obsolete backup (unversioned)")]
    public void UnversionedSettingsUseTheCurrentVersionWithoutBackups() =>
        AssertHistoricalVersionAndBackups(string.Empty, PluginConfiguration.CurrentVersion);

    [Fact(DisplayName = "startup does not rewrite a saved schema version or create an obsolete backup (v3)")]
    public void Version3SettingsKeepTheirSavedVersionWithoutBackups() =>
        AssertHistoricalVersionAndBackups(Version3Element, 3);

    private static FakePaths CreatePaths(ServerTestDirectory scratch) =>
        new(scratch.Folder.FullName, scratch.Folder.FullName);

    private static string BackupDirectory(FakePaths paths) =>
        Path.Combine(paths.DataPath, "velvetfin", "config-backups");

    private static (FakePaths Paths, FakeXml Xml, string SettingsFile, string UnrelatedFile, string LogoRecord)
        SeedCurrentSettings(ServerTestDirectory scratch)
    {
        var paths = CreatePaths(scratch);
        var xml = new FakeXml();
        var settingsFile = CurrentSettingsFixture.SettingsFile(paths);
        xml.SerializeToFile(CurrentSettingsFixture.CreateSavedConfiguration(), settingsFile);
        var unrelatedFile = Path.Combine(paths.PluginConfigurationsPath, "Jellyfin.Plugin.Unrelated.xml");
        File.WriteAllBytes(unrelatedFile, UnrelatedContents);
        var state = Directory.CreateDirectory(Path.Combine(paths.DataPath, "velvetfin", "nested"));
        var logoRecord = Path.Combine(state.FullName, "record");
        File.WriteAllBytes(logoRecord, LogoContents);
        return (paths, xml, settingsFile, unrelatedFile, logoRecord);
    }

    private static (FakePaths Paths, string File, byte[] Bytes) SeedHistoricalSettings(
        ServerTestDirectory scratch, string versionElement)
    {
        var paths = CreatePaths(scratch);
        var file = CurrentSettingsFixture.SettingsFile(paths);
        Directory.CreateDirectory(paths.PluginConfigurationsPath);
        var xml = "<PluginConfiguration>" + versionElement
            + "<HeroSource>auto</HeroSource><ServiceStyle>tiles</ServiceStyle><Rows>libraries,continue</Rows>"
            + "<DefaultHiddenLibraries>hidden</DefaultHiddenLibraries><ExcludedLibraries>retained</ExcludedLibraries>"
            + "<GenreRowCount>0</GenreRowCount></PluginConfiguration>";
        var bytes = Encoding.UTF8.GetBytes(xml);
        File.WriteAllBytes(file, bytes);
        return (paths, file, bytes);
    }

    private static void AssertHistoricalChoicesArePreserved(string versionElement)
    {
        using var scratch = new ServerTestDirectory("retained-settings");
        using var pluginState = new PluginInstanceScope();
        var (paths, file, bytes) = SeedHistoricalSettings(scratch, versionElement);

        var settings = new Plugin(paths, new FakeXml()).Configuration;

        Assert.Equal(bytes, File.ReadAllBytes(file));
        Assert.Equal("auto", settings.HeroSource);
        Assert.Equal("tiles", settings.ServiceStyle);
        Assert.Equal("libraries,continue", settings.Rows);
        Assert.Equal("hidden", settings.DefaultHiddenLibraries);
        Assert.Equal("retained", settings.ExcludedLibraries);
        Assert.Equal(0, settings.GenreRowCount);
    }

    private static void AssertHistoricalVersionAndBackups(string versionElement, int expected)
    {
        using var scratch = new ServerTestDirectory("retained-settings");
        using var pluginState = new PluginInstanceScope();
        var (paths, _, _) = SeedHistoricalSettings(scratch, versionElement);

        var settings = new Plugin(paths, new FakeXml()).Configuration;

        Assert.Equal(expected, settings.ConfigVersion);
        Assert.False(Directory.Exists(BackupDirectory(paths)));
    }

    private sealed class RejectSaveXml : IXmlSerializer
    {
        private readonly FakeXml inner = new();
        public void SerializeToStream(object obj, Stream stream) => throw new IOException("read-only config");
        public void SerializeToFile(object obj, string file) => throw new IOException("read-only config");
        public object DeserializeFromStream(Type type, Stream stream) => this.inner.DeserializeFromStream(type, stream);
        public object DeserializeFromFile(Type type, string file) => this.inner.DeserializeFromFile(type, file);
        public object DeserializeFromBytes(Type type, byte[] buffer) => this.inner.DeserializeFromBytes(type, buffer);
    }
}
