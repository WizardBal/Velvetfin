using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Xml;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class SettingsJournalValidationTests
{
    private const string InvalidIdentity = "The Velvetfin settings journal identity or byte hashes are invalid";
    private const string UnsupportedConfiguration = "The settings transaction contains an unsupported configuration";

    [Fact(DisplayName = "a third valid settings file is preserved byte-for-byte and requires explicit reconciliation (different settings)")]
    public void DifferentSettingsRequireManualReconciliation() =>
        AssertThirdFilePreserved(fixture => fixture.Serialize("external"));

    [Fact(DisplayName = "a third valid settings file is preserved byte-for-byte and requires explicit reconciliation (prior with whitespace)")]
    public void PriorXmlWithDifferentBytesRequiresManualReconciliation() =>
        AssertThirdFilePreserved(fixture => [.. fixture.Prior, (byte)'\n', (byte)' ']);

    [Fact(DisplayName = "a third valid settings file is preserved byte-for-byte and requires explicit reconciliation (unrecognized XML)")]
    public void UnrecognizedXmlRequiresManualReconciliation() =>
        AssertThirdFilePreserved(_ => "<FutureSettings><Version>99</Version></FutureSettings>"u8.ToArray());

    [Fact(DisplayName = "invalid settings journal json cannot mutate the live file or journal")]
    public void TruncatedJsonIsRejected() => AssertInvalidJournal(
        (_, _) => "{"u8.ToArray(), error => Assert.IsAssignableFrom<JsonException>(error));

    [Fact(DisplayName = "invalid settings journal identity cannot mutate the live file or journal")]
    public void WrongTargetIdentityIsRejected() => AssertInvalidRecord(
        (fixture, record) => record["Target"] = fixture.Target + ".other");

    [Fact(DisplayName = "settings journal target casing follows the platform's path policy")]
    public void JournalTargetCasingFollowsPlatformPolicy()
    {
        using var scratch = new ServerTestDirectory("settings-journal-target-casing");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        fixture.Prepare(fixture.Prior);
        var alternateTarget = Path.Combine(fixture.Paths.PluginConfigurationsPath, Path.GetFileName(fixture.Target).ToUpperInvariant());
        Assert.NotEqual(fixture.Target, alternateTarget);
        var record = Assert.IsType<JsonObject>(JsonNode.Parse(File.ReadAllBytes(fixture.Journal)));
        record["Target"] = alternateTarget;
        var journal = Encoding.UTF8.GetBytes(record.ToJsonString());
        File.WriteAllBytes(fixture.Journal, journal);
        var partial = fixture.Intended[..(fixture.Intended.Length / 2)];
        File.WriteAllBytes(fixture.Target, partial);
        var logger = new SettingsLogCapture();

        var plugin = new Plugin(fixture.Paths, fixture.Xml, logger);

        if (OperatingSystem.IsWindows())
        {
            Assert.True(plugin.ConfigurationAvailable);
            Assert.Equal("previous", plugin.Configuration.HeroTag);
            AssertFileBytes(fixture.Target, fixture.Prior);
            Assert.False(File.Exists(fixture.Journal));
            return;
        }

        Assert.False(plugin.ConfigurationAvailable);
        AssertFileBytes(fixture.Target, partial);
        AssertFileBytes(fixture.Journal, journal);
        AssertInvalidData(InvalidIdentity, AssertRecoveryWarning(logger, fixture.Target));
    }

    [Fact(DisplayName = "invalid settings journal version cannot mutate the live file or journal")]
    public void UnknownJournalVersionIsRejected() => AssertInvalidRecord((_, record) => record["Version"] = 999);

    [Fact(DisplayName = "invalid settings journal prior-hash cannot mutate the live file or journal")]
    public void WrongPriorHashIsRejected() => AssertInvalidRecord((_, record) => record["PriorHash"] = new string('0', 64));

    [Fact(DisplayName = "invalid settings journal intended-hash cannot mutate the live file or journal")]
    public void WrongIntendedHashIsRejected() => AssertInvalidRecord((_, record) => record["IntendedHash"] = new string('0', 64));

    [Fact(DisplayName = "invalid settings journal intended-xml cannot mutate the live file or journal")]
    public void TruncatedIntendedXmlIsRejectedDespiteItsValidHash() => AssertInvalidRecord(
        (_, record) => ReplaceIntended(record, "<PluginConfiguration>"u8),
        error => Assert.IsAssignableFrom<XmlException>(Assert.IsType<InvalidOperationException>(error).InnerException));

    [Fact(DisplayName = "invalid settings journal null cannot mutate the live file or journal")]
    public void NullJournalIsRejected() => AssertInvalidJournal(
        (_, _) => "null"u8.ToArray(), error => AssertInvalidData("The Velvetfin settings journal is empty", error));

    [Fact(DisplayName = "invalid settings journal no-intended cannot mutate the live file or journal")]
    public void AbsentIntendedBytesAreRejected() => AssertInvalidRecord((_, record) => record["Intended"] = null);

    [Fact(DisplayName = "invalid settings journal future-intended cannot mutate the live file or journal")]
    public void FutureIntendedConfigurationIsRejectedDespiteItsValidHash() => AssertInvalidRecord(
        (_, record) => ReplaceIntended(record, "<PluginConfiguration><ConfigVersion>999</ConfigVersion></PluginConfiguration>"u8),
        error => AssertInvalidData(UnsupportedConfiguration, error));

    [Fact(DisplayName = "a valid journal hash cannot authorize future settings during rollback")]
    public void FuturePriorConfigurationCannotReplacePartialSettings()
    {
        using var scratch = new ServerTestDirectory("settings-journal-future-prior");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var future = fixture.Serialize(new PluginConfiguration { ConfigVersion = PluginConfiguration.CurrentVersion + 1 });
        fixture.Prepare(future);
        var journal = File.ReadAllBytes(fixture.Journal);
        var partial = "<PluginConfiguration>"u8.ToArray();
        File.WriteAllBytes(fixture.Target, partial);
        var logger = new SettingsLogCapture();

        var plugin = new Plugin(fixture.Paths, fixture.Xml, logger);

        Assert.False(plugin.ConfigurationAvailable);
        AssertFileBytes(fixture.Target, partial);
        AssertFileBytes(fixture.Journal, journal);
        Assert.Empty(Directory.GetFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.damaged-*.xml"));
        AssertInvalidData(UnsupportedConfiguration, AssertRecoveryWarning(logger, fixture.Target));
    }

    [Fact(DisplayName = "invalid settings journal nil-intended cannot mutate the live file or journal")]
    public void NilIntendedConfigurationIsRejectedDespiteItsValidHash() => AssertInvalidRecord(
        (_, record) => ReplaceIntended(record, """<PluginConfiguration xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:nil="true" />"""u8),
        error => AssertInvalidData(UnsupportedConfiguration, error));

    [Fact(DisplayName = "invalid settings journal unexpected-prior-hash cannot mutate the live file or journal")]
    public void HashWithoutPriorBytesIsRejectedBeforeReconciliation() => AssertInvalidRecord((_, record) => record["Prior"] = null);

    private static void AssertThirdFilePreserved(Func<JournalFixture, byte[]> thirdFile)
    {
        using var scratch = new ServerTestDirectory("settings-journal-third-file");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var controller = AuthenticatedSettingsControllerFixture.Create();
        _ = new Plugin(fixture.Paths, fixture.Xml);
        var healthy = AuthenticatedSettingsControllerFixture.ReadSettingsResponse(controller.GetSettings());
        Assert.Equal("previous", healthy.GetProperty("heroTag").GetString());
        fixture.Prepare(fixture.Prior);
        var journal = File.ReadAllBytes(fixture.Journal);
        var external = thirdFile(fixture);
        Assert.False(external.AsSpan().SequenceEqual(fixture.Prior));
        Assert.False(external.AsSpan().SequenceEqual(fixture.Intended));
        File.WriteAllBytes(fixture.Target, external);
        var logger = new SettingsLogCapture();

        var plugin = new Plugin(fixture.Paths, fixture.Xml, logger);

        Assert.False(plugin.ConfigurationAvailable);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(controller.GetSettings()).StatusCode);
        var refusal = Assert.Throws<InvalidOperationException>(() => plugin.UpdateConfiguration(new PluginConfiguration { ConfigVersion = 4 }));
        Assert.Equal("Velvetfin's original settings could not be read or migrated. Repair the original settings file and restart Jellyfin before saving.", refusal.Message);
        AssertFileBytes(fixture.Target, external);
        AssertFileBytes(fixture.Journal, journal);
        Assert.Empty(Directory.GetFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.damaged-*.xml"));
        AssertInvalidData("A different valid settings file exists; the pending transaction is retained for manual reconciliation",
            AssertRecoveryWarning(logger, fixture.Target));
    }

    private static void AssertInvalidRecord(Action<JournalFixture, JsonObject> edit, Action<Exception>? verify = null) =>
        AssertInvalidJournal((fixture, prepared) =>
        {
            var record = Assert.IsType<JsonObject>(JsonNode.Parse(prepared));
            edit(fixture, record);
            return Encoding.UTF8.GetBytes(record.ToJsonString());
        }, verify ?? (error => AssertInvalidData(InvalidIdentity, error)));

    private static void AssertInvalidJournal(Func<JournalFixture, byte[], byte[]> damage, Action<Exception> verify)
    {
        using var scratch = new ServerTestDirectory("settings-journal-invalid");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        fixture.Prepare(fixture.Prior);
        var prepared = File.ReadAllBytes(fixture.Journal);
        var damaged = damage(fixture, prepared);
        Assert.False(damaged.AsSpan().SequenceEqual(prepared));
        File.WriteAllBytes(fixture.Journal, damaged);
        var logger = new SettingsLogCapture();

        var plugin = new Plugin(fixture.Paths, fixture.Xml, logger);

        Assert.False(plugin.ConfigurationAvailable);
        AssertFileBytes(fixture.Target, fixture.Prior);
        AssertFileBytes(fixture.Journal, damaged);
        Assert.Empty(Directory.GetFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.damaged-*.xml"));
        verify(AssertRecoveryWarning(logger, fixture.Target));
    }

    private static void ReplaceIntended(JsonObject record, ReadOnlySpan<byte> bytes)
    {
        record["Intended"] = Convert.ToBase64String(bytes);
        record["IntendedHash"] = Convert.ToHexStringLower(SHA256.HashData(bytes));
    }

    private static Exception AssertRecoveryWarning(SettingsLogCapture logger, string target)
    {
        var warning = Assert.Single(logger.Entries);
        Assert.Equal(LogLevel.Warning, warning.Level);
        Assert.Equal($"[Velvetfin] Settings recovery at {target} requires repair; the original and journal are preserved", warning.Message);
        Assert.NotNull(warning.Error);
        return warning.Error;
    }

    private static void AssertInvalidData(string message, Exception error) =>
        Assert.Equal(message, Assert.IsType<InvalidDataException>(error).Message);

    private static void AssertFileBytes(string path, byte[] expected)
    {
        Assert.True(File.Exists(path), $"Expected the original file at {path}.");
        Assert.Equal(expected, File.ReadAllBytes(path));
    }
}
