using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class SettingsDiagnosticsTests
{
    private const string Refusal = "Velvetfin's original settings could not be read or migrated. Repair the original settings file and restart Jellyfin before saving.";
    private const string WarningFormat = "[Velvetfin] Couldn't read the original settings at {Path}: {Reason}; the original is preserved and saving is blocked until it is repaired";
    private const string InitializationWarningFormat = "[Velvetfin] Couldn't initialize settings at {Path}: {Reason}";
    private static ReadOnlySpan<byte> NullXml =>
        """<PluginConfiguration xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:nil="true" />"""u8;
    private static ReadOnlySpan<byte> FutureXml =>
        "<PluginConfiguration><ConfigVersion>99999</ConfigVersion><AccentColor>#123456</AccentColor><FutureOption>keep</FutureOption></PluginConfiguration>"u8;

    [Fact(DisplayName = "domain: rejected settings update tells the administrator how to recover")]
    public void RejectedSettingsUpdateExplainsRecovery()
    {
        using var scratch = new ServerTestDirectory("settings-diagnostic-malformed");
        using var pluginState = new PluginInstanceScope();
        var original = "<broken"u8.ToArray();
        var (paths, file) = SaveOriginal(scratch, original);

        var plugin = new Plugin(paths, new FakeXml());

        Assert.Equal(file, plugin.ConfigurationFilePath);
        Assert.False(plugin.ConfigurationAvailable);
        Assert.Equal(original, File.ReadAllBytes(file));
        AssertRefusedUpdate(plugin);
        Assert.Equal(original, File.ReadAllBytes(file));
    }

    [Fact(DisplayName = "domain: unsupported settings report the specific reason they cannot be loaded (null XML)")]
    public void NullSettingsXmlReportsTheMissingConfiguration() => AssertUnsupportedSettings(
        NullXml.ToArray(), "The XML does not contain Velvetfin settings");

    [Fact(DisplayName = "domain: unsupported settings report the specific reason they cannot be loaded (newer version)")]
    public void NewerSettingsXmlReportsTheUnsupportedVersion() => AssertUnsupportedSettings(
        "<PluginConfiguration><ConfigVersion>999</ConfigVersion></PluginConfiguration>"u8.ToArray(),
        "The settings were saved by a newer Velvetfin version");

    [Fact(DisplayName = "VF-0403 null and future configuration formats cannot be silently replaced (null XML)")]
    public void NullSettingsCannotBeReplaced() => AssertOriginalCannotBeReplaced(NullXml.ToArray());

    [Fact(DisplayName = "VF-0403 null and future configuration formats cannot be silently replaced (newer version)")]
    public void NewerSettingsCannotBeReplaced() => AssertOriginalCannotBeReplaced(FutureXml.ToArray());

    [Fact(DisplayName = "unsupported settings never enter the v4 backup or migration path (null XML)")]
    public void NullSettingsDoNotCreateAMigrationBackup() => AssertNoMigrationBackup(NullXml.ToArray());

    [Fact(DisplayName = "unsupported settings never enter the v4 backup or migration path (newer version)")]
    public void NewerSettingsDoNotCreateAMigrationBackup() => AssertNoMigrationBackup(FutureXml.ToArray());

    [Fact(DisplayName = "M-8 failed fresh settings initialization retains its exact warning and exception")]
    public void FailedInitializationLogsTheExactOriginalException()
    {
        var (logger, failure, file) = BlockFreshInitialization(warningsEnabled: true);

        var warning = Assert.Single(logger.Entries);
        Assert.Equal(LogLevel.Warning, warning.Level);
        Assert.Equal(0, warning.Id.Id);
        Assert.Null(warning.Id.Name);
        Assert.Same(failure, warning.Error);
        Assert.Equal($"[Velvetfin] Couldn't initialize settings at {file}: {failure.Message}", warning.Message);
        Assert.Equal(new KeyValuePair<string, object?>[]
        {
            new("Path", file),
            new("Reason", failure.Message),
            new("{OriginalFormat}", InitializationWarningFormat),
        }, warning.Fields);
    }

    [Fact(DisplayName = "M-8 failed fresh settings initialization skips a disabled warning sink")]
    public void FailedInitializationDoesNotCallTheDisabledSink()
    {
        var (logger, _, _) = BlockFreshInitialization(warningsEnabled: false);

        Assert.Empty(logger.Entries);
    }

    private static (SettingsLogCapture Logger, IOException Failure, string File) BlockFreshInitialization(bool warningsEnabled)
    {
        using var scratch = new ServerTestDirectory("settings-diagnostic-initialization");
        using var pluginState = new PluginInstanceScope();
        var paths = new FakePaths(scratch.Folder.FullName, scratch.Folder.FullName);
        var file = CurrentSettingsFixture.SettingsFile(paths);
        Assert.False(File.Exists(file));
        var logger = new SettingsLogCapture(warningsEnabled);
        var failure = new IOException("Injected serializer failure writing fresh settings");
        var serializer = new FailingSettingsXml { WriteFailure = failure };

        var owner = new Plugin(paths, serializer, logger);

        Assert.False(owner.ConfigurationAvailable);
        Assert.Equal(1, serializer.WriteAttempts);
        var settings = AuthenticatedSettingsControllerFixture.Create().GetSettings();
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(settings).StatusCode);
        var publications = 0;
        owner.ConfigurationChanged += (_, _) => publications++;
        Assert.Null(Record.Exception(() => owner.SaveConfiguration(new PluginConfiguration { HeroTag = "uncommitted" })));
        AssertRefusedUpdate(owner);
        Assert.Equal(0, publications);
        Assert.Equal(1, serializer.WriteAttempts);
        Assert.False(File.Exists(file));
        Assert.Empty(Directory.GetFiles(paths.PluginConfigurationsPath, "*.save-journal*"));
        return (logger, failure, file);
    }

    private static void AssertOriginalCannotBeReplaced(byte[] original)
    {
        using var scratch = new ServerTestDirectory("settings-diagnostic-refuse-unsupported");
        using var pluginState = new PluginInstanceScope();
        var (paths, file) = SaveOriginal(scratch, original);
        var owner = new Plugin(paths, new FakeXml());

        Assert.False(owner.ConfigurationAvailable);
        Assert.Equal(PluginConfiguration.CurrentVersion, owner.Configuration.ConfigVersion);
        Assert.Equal(new PluginConfiguration().AccentColor, owner.Configuration.AccentColor);
        AssertRefusedUpdate(owner);
        Assert.Equal(original, File.ReadAllBytes(file));
    }

    private static void AssertNoMigrationBackup(byte[] original)
    {
        using var scratch = new ServerTestDirectory("settings-diagnostic-skip-unsupported");
        using var pluginState = new PluginInstanceScope();
        var (paths, file) = SaveOriginal(scratch, original);
        var owner = new Plugin(paths, new FakeXml());

        Assert.False(owner.ConfigurationAvailable);
        Assert.False(Directory.Exists(Path.Combine(paths.DataPath, "velvetfin", "config-backups")));
        Assert.Equal(original, File.ReadAllBytes(file));
    }

    private static void AssertUnsupportedSettings(byte[] original, string expectedReason)
    {
        using var scratch = new ServerTestDirectory("settings-diagnostic-unsupported");
        using var pluginState = new PluginInstanceScope();
        var (paths, file) = SaveOriginal(scratch, original);
        var logger = new SettingsLogCapture();

        var plugin = new Plugin(paths, new FakeXml(), logger);

        Assert.False(plugin.ConfigurationAvailable);
        Assert.Equal(original, File.ReadAllBytes(file));
        var warning = Assert.Single(logger.Entries);
        Assert.Equal(LogLevel.Warning, warning.Level);
        Assert.Equal(0, warning.Id.Id);
        Assert.Null(warning.Id.Name);
        Assert.Equal(expectedReason, Assert.IsType<InvalidDataException>(warning.Error).Message);
        Assert.Equal($"[Velvetfin] Couldn't read the original settings at {file}: {expectedReason}; the original is preserved and saving is blocked until it is repaired", warning.Message);
        Assert.Equal(new KeyValuePair<string, object?>[]
        {
            new("Path", file), new("Reason", expectedReason), new("{OriginalFormat}", WarningFormat),
        }, warning.Fields);

        AssertRefusedUpdate(plugin);
        Assert.Equal(original, File.ReadAllBytes(file));
        Assert.Single(logger.Entries);
    }

    private static void AssertRefusedUpdate(Plugin plugin)
    {
        var error = Assert.Throws<InvalidOperationException>(() =>
            plugin.UpdateConfiguration(new PluginConfiguration { AccentColor = "#123456" }));
        Assert.Equal(Refusal, error.Message);
        Assert.False(plugin.ConfigurationAvailable);
    }

    private static (FakePaths Paths, string File) SaveOriginal(ServerTestDirectory scratch, byte[] original)
    {
        var root = scratch.Folder.FullName;
        var paths = new FakePaths(root, root);
        Directory.CreateDirectory(paths.PluginConfigurationsPath);
        var file = CurrentSettingsFixture.SettingsFile(paths);
        File.WriteAllBytes(file, original);
        return (paths, file);
    }
}
