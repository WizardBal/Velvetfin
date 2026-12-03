using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebCompatibilityFallbackTests
{
    private const string OriginalNativeIndex = "<html><head><script src='main.jellyfin.bundle.js'></script></head><body>native-one</body></html>";
    private const string RepairedNativeIndex = "<html><head><script src='main.jellyfin.bundle.js'></script></head><body>native-repaired</body></html>";

    [Fact(DisplayName = "web mutation: unchanged index is served from cache even when the native file is temporarily locked")]
    public Task UnchangedIndexIsServedFromCacheUnderExclusiveHold() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var (warm, _) = await ReadVersionedIndexAsync(fixture);
        using var held = new FileStream(fixture.IndexFilePath, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
        await Assert.ThrowsAnyAsync<IOException>(() => File.ReadAllTextAsync(fixture.IndexFilePath));

        var locked = await fixture.ReadOwnedWireAsync(IndexPath);

        AssertGet(locked, HtmlType);
        Assert.Equal(warm.Body, locked.Body);
        Assert.Equal(warm.Response.Headers.ETag.ToString(), locked.Response.Headers.ETag.ToString());
    });

    [Fact(DisplayName = "web mutation: native index changes invalidate cached page and tag")]
    public Task SameLengthIndexContentAtNewTimestampRebuildsPageAndTag() => WithSupportedWireFixtureAsync(async fixture =>
    {
        await File.WriteAllTextAsync(fixture.IndexFilePath, OriginalNativeIndex);
        var beforeStamp = File.GetLastWriteTimeUtc(fixture.IndexFilePath);
        var beforeLength = new FileInfo(fixture.IndexFilePath).Length;
        var (original, version) = await ReadVersionedIndexAsync(fixture);
        AssertNativeIndexPreserved(OriginalNativeIndex, Encoding.UTF8.GetString(original.Body));
        AssertIndexTag(original, version);

        var changed = OriginalNativeIndex.Replace("native-one", "native-two", StringComparison.Ordinal);
        await File.WriteAllTextAsync(fixture.IndexFilePath, changed);
        File.SetLastWriteTimeUtc(fixture.IndexFilePath, beforeStamp.AddSeconds(5));
        var changedStamp = File.GetLastWriteTimeUtc(fixture.IndexFilePath);
        Assert.True(changedStamp > beforeStamp);
        Assert.Equal(beforeLength, new FileInfo(fixture.IndexFilePath).Length);
        await fixture.AssertOwnsBootAsync();
        var (rebuilt, unchangedVersion) = await ReadVersionedIndexAsync(fixture);

        AssertNativeIndexPreserved(changed, Encoding.UTF8.GetString(rebuilt.Body));
        Assert.Equal(version, unchangedVersion);
        AssertIndexTag(rebuilt, version);
        Assert.NotEqual(original.Response.Headers.ETag.ToString(), rebuilt.Response.Headers.ETag.ToString());
    });

    [Fact(DisplayName = "web mutation: index length change invalidates cache even with unchanged timestamp")]
    public Task SameTimestampIndexLengthChangeRebuildsNativePage() => WithSupportedWireFixtureAsync(async fixture =>
    {
        await File.WriteAllTextAsync(fixture.IndexFilePath, OriginalNativeIndex);
        var stamp = File.GetLastWriteTimeUtc(fixture.IndexFilePath);
        var beforeLength = new FileInfo(fixture.IndexFilePath).Length;
        var (original, version) = await ReadVersionedIndexAsync(fixture);
        AssertNativeIndexPreserved(OriginalNativeIndex, Encoding.UTF8.GetString(original.Body));

        var previousTag = original.Response.Headers.ETag.ToString();
        Assert.NotEmpty(previousTag);
        var differentLength = OriginalNativeIndex.Replace("native-one", "native-index-length-change", StringComparison.Ordinal);
        await File.WriteAllTextAsync(fixture.IndexFilePath, differentLength);
        File.SetLastWriteTimeUtc(fixture.IndexFilePath, stamp);
        Assert.Equal(stamp, File.GetLastWriteTimeUtc(fixture.IndexFilePath));
        Assert.NotEqual(beforeLength, new FileInfo(fixture.IndexFilePath).Length);
        await fixture.AssertOwnsBootAsync();
        var (rebuilt, unchangedVersion) = await ReadVersionedIndexAsync(fixture, ifNoneMatch: previousTag);

        AssertNativeIndexPreserved(differentLength, Encoding.UTF8.GetString(rebuilt.Body));
        Assert.Equal(version, unchangedVersion);
        var currentTag = rebuilt.Response.Headers.ETag.ToString();
        Assert.NotEqual(previousTag, currentTag);
        AssertIndexTag(rebuilt, version);

        File.SetLastWriteTimeUtc(fixture.IndexFilePath, stamp.AddSeconds(5));
        Assert.True(File.GetLastWriteTimeUtc(fixture.IndexFilePath) > stamp);
        var unchanged = await fixture.ReadOwnedWireAsync(IndexPath, ifNoneMatch: currentTag);
        Assert.Equal(StatusCodes.Status304NotModified, unchanged.Response.StatusCode);
        Assert.Equal(currentTag, unchanged.Response.Headers.ETag.ToString());
        Assert.Empty(unchanged.Body);
        Assert.Equal(0, unchanged.Writes);
    });

    [Fact(DisplayName = "web mutation: a closing head at offset zero receives styles and scripts ahead of the preserved native content")]
    public Task ClosingHeadAtZeroStillReceivesInjectionBeforeNativeBytes() => WithSupportedWireFixtureAsync(async fixture =>
    {
        const string native = "</head><script src='main.jellyfin.bundle.js'></script>";
        var nativeBytes = Encoding.UTF8.GetBytes(native);
        await File.WriteAllBytesAsync(fixture.IndexFilePath, nativeBytes);
        await fixture.AssertOwnsBootAsync();

        var (served, version) = await ReadVersionedIndexAsync(fixture);

        Assert.True(served.Body.Length > nativeBytes.Length);
        Assert.Equal(nativeBytes, served.Body[^nativeBytes.Length..]);
        var injected = Encoding.UTF8.GetString(served.Body[..^nativeBytes.Length]);
        Assert.Contains($"id=\"velvetfin-theme\" href=\"velvetfin/theme.css?v={version}\"", injected, StringComparison.Ordinal);
        Assert.Contains("id=\"velvetfin-config\"", injected, StringComparison.Ordinal);
        Assert.Contains($"src=\"velvetfin/boot.js?v={version}\"", injected, StringComparison.Ordinal);
        Assert.DoesNotContain("</head>", injected, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(nativeBytes, await File.ReadAllBytesAsync(fixture.IndexFilePath));
    });

    [Fact(DisplayName = "web mutation: malformed native index logs warning and falls back")]
    public Task MissingClosingHeadFallsBackWithExactStructuredWarning() => WithFixtureAsync(async fixture =>
    {
        await ObserveMalformedNativeIndexAsync(fixture);
        AssertMalformedIndexWarning(Assert.Single(fixture.Logger.Entries));
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "M-8 malformed native index falls back without invoking a disabled warning sink")]
    public Task MissingClosingHeadFallsBackWithoutInvokingMutedSink() => WithFixtureAsync(async fixture =>
    {
        await ObserveMalformedNativeIndexAsync(fixture);
        Assert.Empty(fixture.Logger.Entries);
    }, bundleVersion: "12.2.0", warningsEnabled: false);

    [Fact(DisplayName = "M-8 repaired native index serves injection even when its length and timestamp are unchanged")]
    public Task RepairAfterMalformedFallbackServesWithIdenticalFileMetadata() => WithFixtureAsync(async fixture =>
    {
        var (malformedStamp, malformedLength) = await ObserveMalformedNativeIndexAsync(fixture);
        AssertMalformedIndexWarning(Assert.Single(fixture.Logger.Entries));
        await File.WriteAllTextAsync(fixture.IndexFilePath, RepairedNativeIndex);
        File.SetLastWriteTimeUtc(fixture.IndexFilePath, malformedStamp);
        Assert.Equal(malformedStamp, File.GetLastWriteTimeUtc(fixture.IndexFilePath));
        Assert.Equal(malformedLength, new FileInfo(fixture.IndexFilePath).Length);
        await fixture.AssertOwnsBootAsync();

        var (repaired, version) = await ReadVersionedIndexAsync(fixture);

        var html = Encoding.UTF8.GetString(repaired.Body);
        AssertNativeIndexPreserved(RepairedNativeIndex, html);
        Assert.Contains($"src=\"velvetfin/boot.js?v={version}\"", html, StringComparison.Ordinal);
        AssertIndexTag(repaired, version);
        AssertMalformedIndexWarning(Assert.Single(fixture.Logger.Entries));
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "web mutation: a settings change rebuilds the index with the new configuration and entity tag")]
    public Task NewSettingsRebuildIndexConfigurationAndEntityTag() => WithSupportedWireFixtureAsync(async fixture =>
    {
        var native = await File.ReadAllTextAsync(fixture.IndexFilePath);
        var stamp = File.GetLastWriteTimeUtc(fixture.IndexFilePath);
        var owner = Assert.IsType<Plugin>(Plugin.Instance);
        owner.UpdateConfiguration(new PluginConfiguration { ThemeEnabled = true, HeroSource = "previous source" });
        var (original, previousVersion) = await ReadVersionedIndexAsync(fixture);
        AssertInlineHeroSource(original, "previous source");
        AssertIndexTag(original, previousVersion);
        var newSource = new string('x', 2048);
        owner.UpdateConfiguration(new PluginConfiguration { ThemeEnabled = true, HeroSource = newSource });

        var (rebuilt, currentVersion) = await ReadVersionedIndexAsync(fixture);

        Assert.NotEqual(previousVersion, currentVersion);
        AssertInlineHeroSource(rebuilt, newSource);
        AssertNativeIndexPreserved(native, Encoding.UTF8.GetString(rebuilt.Body));
        AssertIndexTag(rebuilt, currentVersion);
        Assert.Equal(native, await File.ReadAllTextAsync(fixture.IndexFilePath));
        Assert.Equal(stamp, File.GetLastWriteTimeUtc(fixture.IndexFilePath));
    });

    private static async Task<(DateTime Stamp, long Length)> ObserveMalformedNativeIndexAsync(Fixture fixture)
    {
        var bytes = Encoding.UTF8.GetBytes(RepairedNativeIndex.Replace("</head>", "       ", StringComparison.Ordinal));
        await File.WriteAllBytesAsync(fixture.IndexFilePath, bytes);
        var stamp = File.GetLastWriteTimeUtc(fixture.IndexFilePath);
        await fixture.AssertOwnsBootAsync();
        Assert.Empty(fixture.Logger.Entries);

        await fixture.AssertUnclaimedResponseAsync(IndexPath);

        Assert.Equal(bytes, await File.ReadAllBytesAsync(fixture.IndexFilePath));
        Assert.Equal(stamp, File.GetLastWriteTimeUtc(fixture.IndexFilePath));
        return (stamp, bytes.LongLength);
    }

    private static void AssertMalformedIndexWarning(LogEntry warning)
    {
        Assert.Equal(LogLevel.Warning, warning.Level);
        Assert.Equal(0, warning.Event.Id);
        Assert.Null(warning.Event.Name);
        Assert.Null(warning.Error);
        Assert.Equal(MalformedIndexWarning, warning.Message);
        Assert.Equal(new KeyValuePair<string, object?>("{OriginalFormat}", MalformedIndexWarning), Assert.Single(warning.Fields));
    }

    private static void AssertInlineHeroSource(WireResponse page, string expected)
    {
        using var inline = JsonDocument.Parse(ReadInlineConfiguration(Encoding.UTF8.GetString(page.Body)));
        Assert.Equal(expected, inline.RootElement.GetProperty("heroSource").GetString());
    }

    private static void AssertIndexTag(WireResponse index, string version) =>
        Assert.Equal($"\"mq-{version}-{Convert.ToHexStringLower(SHA256.HashData(index.Body))}\"", index.Response.Headers.ETag.ToString());
}
