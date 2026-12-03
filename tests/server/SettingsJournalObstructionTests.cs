using System.Text.Json;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using MediaBrowser.Model.Serialization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class SettingsJournalObstructionTests
{
    [Fact(DisplayName = "settings recovery refuses a directory at the target path without modifying it")]
    public void TargetDirectoryIsPreserved() => AssertDirectoryIsPreserved(TransactionPath.Target);

    [Fact(DisplayName = "settings recovery refuses a directory at the journal path without modifying it")]
    public void JournalDirectoryIsPreserved() => AssertDirectoryIsPreserved(TransactionPath.Journal);

    [Fact(DisplayName = "settings recovery refuses a directory at the lock path without modifying it")]
    public void LockDirectoryIsPreserved() => AssertDirectoryIsPreserved(TransactionPath.Lock);

    [Fact(DisplayName = "S-02 a prepared settings save refuses a directory at the live target")]
    public void PreparedSaveRefusesAReplacedTargetDirectory()
    {
        using var scratch = new ServerTestDirectory("settings-journal-prepared-target-obstruction");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var plugin = new Plugin(fixture.Paths, fixture.Xml);
        var original = plugin.Configuration;
        var update = new PluginConfiguration { HeroTag = "uncommitted" };
        var backup = fixture.Target + ".original";
        var sentinel = Path.Combine(fixture.Target, "sentinel");
        var sentinelBytes = "directory content to preserve"u8.ToArray();
        byte[]? prepared = null;
        var publications = 0;
        plugin.ConfigurationChanged += (_, _) => publications++;

        var setObserver = JournalFixture.BindPluginObserver(plugin);
        setObserver(phase =>
        {
            if (phase == "prepared")
            {
                prepared = File.ReadAllBytes(fixture.Journal);
                File.Move(fixture.Target, backup);
                Directory.CreateDirectory(fixture.Target);
                File.WriteAllBytes(sentinel, sentinelBytes);
            }
        });
        AggregateException failure;
        try
        {
            failure = Assert.Throws<AggregateException>(() => plugin.UpdateConfiguration(update));
        }
        finally
        {
            setObserver(null);
        }

        var reason = $"A Velvetfin settings transaction path is a link or directory: {fixture.Target}";
        Assert.Collection(failure.InnerExceptions,
            saveError => Assert.Equal(reason, Assert.IsType<IOException>(saveError).Message),
            rollbackError => Assert.Equal(reason, Assert.IsType<IOException>(rollbackError).Message));
        Assert.Equal(sentinel, Assert.Single(Directory.EnumerateFileSystemEntries(fixture.Target)));
        Assert.Equal(sentinelBytes, File.ReadAllBytes(sentinel));
        Assert.Equal(fixture.Prior, File.ReadAllBytes(backup));
        Assert.NotNull(prepared);
        Assert.Equal(prepared, File.ReadAllBytes(fixture.Journal));
        Assert.False(plugin.ConfigurationAvailable);
        Assert.Same(original, plugin.Configuration);
        Assert.Equal(0, publications);
    }

    [Fact(DisplayName = "failed-save reconciliation preserves an externally replaced unsupported settings file and blocks publication (newer version)")]
    public void FailedSavePreservesExternalNewerVersion()
        => AssertExternalReplacementIsPreserved(
            "<PluginConfiguration><ConfigVersion>999</ConfigVersion></PluginConfiguration>"u8.ToArray(), 999);

    [Fact(DisplayName = "failed-save reconciliation preserves an externally replaced unsupported settings file and blocks publication (null XML)")]
    public void FailedSavePreservesExternalNullXml()
        => AssertExternalReplacementIsPreserved(
            """<PluginConfiguration xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:nil="true" />"""u8.ToArray(), null);

    private static void AssertDirectoryIsPreserved(TransactionPath path)
    {
        using var scratch = new ServerTestDirectory("settings-journal-directory-obstruction");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var obstruction = path switch
        {
            TransactionPath.Target => fixture.Target,
            TransactionPath.Journal => fixture.Journal,
            TransactionPath.Lock => fixture.Target + ".save-lock",
            _ => throw new ArgumentOutOfRangeException(nameof(path)),
        };
        var neighboringFile = Path.Combine(fixture.Paths.PluginConfigurationsPath, "neighboring-settings.xml");
        var neighboringBytes = fixture.Serialize("neighboring settings");
        File.WriteAllBytes(neighboringFile, neighboringBytes);
        if (path == TransactionPath.Target)
        {
            File.Delete(fixture.Target);
        }

        Directory.CreateDirectory(obstruction);
        var sentinel = Path.Combine(obstruction, "sentinel");
        var sentinelBytes = "directory content to preserve"u8.ToArray();
        File.WriteAllBytes(sentinel, sentinelBytes);
        var logger = new SettingsLogCapture();

        var plugin = new Plugin(fixture.Paths, fixture.Xml, logger);

        var warning = Assert.Single(logger.Entries);
        Assert.Equal(LogLevel.Warning, warning.Level);
        var reason = $"A Velvetfin settings transaction path is a link or directory: {obstruction}";
        Assert.Equal(reason, Assert.IsType<IOException>(warning.Error).Message);
        var fields = warning.Fields.ToDictionary(field => field.Key, field => field.Value);
        Assert.Equal(fixture.Target, Assert.IsType<string>(fields["Path"]));
        if (path == TransactionPath.Target)
        {
            Assert.Equal(3, fields.Count);
            Assert.Equal(reason, Assert.IsType<string>(fields["Reason"]));
            Assert.Equal("[Velvetfin] Couldn't initialize settings at {Path}: {Reason}", Assert.IsType<string>(fields["{OriginalFormat}"]));
        }
        else
        {
            Assert.Equal(2, fields.Count);
            Assert.Equal("[Velvetfin] Settings recovery at {Path} requires repair; the original and journal are preserved", Assert.IsType<string>(fields["{OriginalFormat}"]));
            Assert.Equal(fixture.Prior, File.ReadAllBytes(fixture.Target));
        }

        Assert.False(plugin.ConfigurationAvailable);
        Assert.True(Directory.Exists(obstruction));
        Assert.Equal(sentinel, Assert.Single(Directory.EnumerateFileSystemEntries(obstruction)));
        Assert.Equal(sentinelBytes, File.ReadAllBytes(sentinel));
        Assert.Equal(neighboringBytes, File.ReadAllBytes(neighboringFile));
        Assert.False(File.Exists(fixture.Journal));
        Assert.Empty(Directory.EnumerateFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.damaged-*.xml"));
    }

    private static void AssertExternalReplacementIsPreserved(byte[] replacement, int? expectedVersion)
    {
        using var scratch = new ServerTestDirectory("settings-journal-external-replacement");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var serializer = new ReplacingFailureXml(fixture.Target, replacement);
        var plugin = new Plugin(fixture.Paths, serializer);
        var original = plugin.Configuration;
        var controller = AuthenticatedSettingsControllerFixture.Create();
        var healthy = AuthenticatedSettingsControllerFixture.ReadSettingsResponse(controller.GetSettings());
        Assert.Equal("previous", healthy.GetProperty("heroTag").GetString());
        Assert.Equal(fixture.Prior, File.ReadAllBytes(fixture.Target));
        var publications = 0;
        plugin.ConfigurationChanged += (_, _) => publications++;
        var failure = new IOException("Serializer failed after an external replacement");
        serializer.Failure = failure;

        var error = Assert.Throws<IOException>(() => plugin.UpdateConfiguration(new PluginConfiguration { HeroTag = "uncommitted" }));

        Assert.Same(failure, error);
        Assert.False(plugin.ConfigurationAvailable);
        var blocked = Assert.IsType<StatusCodeResult>(controller.GetSettings());
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, blocked.StatusCode);
        Assert.Same(original, plugin.Configuration);
        Assert.Equal("previous", plugin.Configuration.HeroTag);
        Assert.Equal(0, publications);
        Assert.Equal(replacement, File.ReadAllBytes(fixture.Target));
        var stored = fixture.Xml.DeserializeFromFile(typeof(PluginConfiguration), fixture.Target) as PluginConfiguration;
        Assert.Equal(expectedVersion, stored?.ConfigVersion);
        Assert.False(File.Exists(fixture.Journal));
        Assert.Empty(Directory.EnumerateFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.damaged-*.xml"));
    }

    private enum TransactionPath
    {
        Target,
        Journal,
        Lock,
    }

    private sealed class ReplacingFailureXml(string target, byte[] replacement) : IXmlSerializer
    {
        private readonly FakeXml inner = new();

        public IOException? Failure { get; set; }

        public void SerializeToStream(object obj, Stream stream)
        {
            if (this.Failure is { } failure)
            {
                File.WriteAllBytes(target, replacement);
                throw failure;
            }

            this.inner.SerializeToStream(obj, stream);
        }

        public void SerializeToFile(object obj, string path) => this.inner.SerializeToFile(obj, path);
        public object DeserializeFromStream(Type type, Stream stream) => this.inner.DeserializeFromStream(type, stream);
        public object DeserializeFromFile(Type type, string path) => this.inner.DeserializeFromFile(type, path);
        public object DeserializeFromBytes(Type type, byte[] bytes) => this.inner.DeserializeFromBytes(type, bytes);
    }
}
