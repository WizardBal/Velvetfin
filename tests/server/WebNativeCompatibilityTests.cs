using Jellyfin.Plugin.Velvetfin;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebCompatibilityFallbackTests
{
    private const string SupportedBundleVersion = "12.2.0";
    private const string UnsupportedBundleVersion = "99.0.0";
    private const string UnreferencedBundleIndex = "<head><!-- <script src='main.jellyfin.bundle.js'></script> --></head>";
    private static readonly TimeSpan JustBeforeCompatibilityExpiry = TimeSpan.FromMilliseconds(9_999);
    private static readonly TimeSpan CompatibilityExpiryStep = TimeSpan.FromMilliseconds(1);
    private static readonly DateTime FixtureFileStamp = new(2024, 6, 15, 12, 0, 0, DateTimeKind.Utc);

    [Fact(DisplayName = "web mutation compatibility: unchanged supported files reuse cached decision")]
    public Task SupportedDecisionSurvivesUnreadableBundleUntilExpiry() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        var before = ReadNativeMetadata(fixture.BundlePath);
        using (var held = new FileStream(fixture.BundlePath, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            await Assert.ThrowsAnyAsync<IOException>(() => File.ReadAllTextAsync(fixture.BundlePath));
            await AssertRemainsOwnedUntilCompatibilityExpiryAsync(fixture);
        }

        Assert.Equal(before, ReadNativeMetadata(fixture.BundlePath));
        await AssertRemainsNativeUntilCompatibilityExpiryAsync(fixture);
    }, bundleVersion: SupportedBundleVersion);

    [Fact(DisplayName = "web mutation compatibility: equal-length unsupported version change invalidates support")]
    public Task ChangedTimeButEqualBundleLengthRechecksUnsupportedVersion() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        var original = await File.ReadAllBytesAsync(fixture.BundlePath);
        var before = ReadNativeMetadata(fixture.BundlePath);
        fixture.WriteBundle(UnsupportedBundleVersion);
        File.SetLastWriteTimeUtc(fixture.BundlePath, before.Stamp.AddSeconds(10));
        var replaced = ReadNativeMetadata(fixture.BundlePath);
        Assert.Equal(before.Length, replaced.Length);
        Assert.True(replaced.Stamp > before.Stamp);
        var replacement = await File.ReadAllBytesAsync(fixture.BundlePath);
        Assert.False(original.AsSpan().SequenceEqual(replacement));

        await AssertRemainsOwnedUntilCompatibilityExpiryAsync(fixture);
        await File.WriteAllBytesAsync(fixture.BundlePath, original);
        await AssertRemainsNativeUntilCompatibilityExpiryAsync(fixture);
    }, bundleVersion: SupportedBundleVersion);

    [Fact(DisplayName = "web mutation compatibility: uppercase script tag and query string identify supported native bundle")]
    public Task UppercaseScriptWithQueryIdentifiesSupportedBundleAtExpiry() => WithFixtureAsync(async fixture =>
    {
        const string uppercase = "<HTML><HEAD><SCRIPT SRC='main.jellyfin.bundle.js?x=1'></SCRIPT></HEAD><BODY>native</BODY></HTML>";
        await File.WriteAllTextAsync(fixture.IndexFilePath, UnreferencedBundleIndex);
        await fixture.AssertUnclaimedResponseAsync(BootPath);
        await File.WriteAllTextAsync(fixture.IndexFilePath, uppercase);

        await AssertRemainsNativeUntilCompatibilityExpiryAsync(fixture);
    }, bundleVersion: SupportedBundleVersion);

    [Fact(DisplayName = "web mutation compatibility: commented script cannot establish native bundle use")]
    public Task CommentedBundleScriptRejectsUntilUncommentedAndRechecked() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        var original = await File.ReadAllBytesAsync(fixture.IndexFilePath);
        await File.WriteAllTextAsync(fixture.IndexFilePath, UnreferencedBundleIndex);
        await AssertRemainsOwnedUntilCompatibilityExpiryAsync(fixture);
        await File.WriteAllBytesAsync(fixture.IndexFilePath, original);

        await AssertRemainsNativeUntilCompatibilityExpiryAsync(fixture);
    }, bundleVersion: SupportedBundleVersion);

    [Fact(DisplayName = "web mutation compatibility: multiple version banners fail closed")]
    public Task MultipleSupportedVersionBannersRequireNativeFallback() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        var original = await File.ReadAllTextAsync(fixture.BundlePath);
        await File.WriteAllTextAsync(fixture.BundlePath, original + WebCompatibility20Cases.Bundle("12.3.0"));
        await AssertRemainsOwnedUntilCompatibilityExpiryAsync(fixture);
        await File.WriteAllTextAsync(fixture.BundlePath, original);

        await AssertRemainsNativeUntilCompatibilityExpiryAsync(fixture);
    }, bundleVersion: SupportedBundleVersion);

    [Fact(DisplayName = "web mutation compatibility: malformed bundle rejection expires and serves the repaired source (length 0)")]
    public Task EmptyBundleRecoversAtCompatibilityExpiry() => AssertMalformedBundleRepairAsync(string.Empty, 0);

    [Fact(DisplayName = "web mutation compatibility: malformed bundle rejection expires and serves the repaired source (length 12)")]
    public Task BundleWithoutVersionBannerRecoversAtCompatibilityExpiry() => AssertMalformedBundleRepairAsync("console.info", 12);

    [Fact(DisplayName = "web mutation compatibility: malformed bundle rejection expires and serves the repaired source (length 70)")]
    public Task TruncatedVersionBannerRecoversAtCompatibilityExpiry() => AssertMalformedBundleRepairAsync(
        WebCompatibility20Cases.Bundle(SupportedBundleVersion).Split(",\"\\ncommit:", StringSplitOptions.None)[0], 70);

    [Fact(DisplayName = "web mutation compatibility: switching roots inside the cache window refreshes the support decision")]
    public Task SwitchingRealWebRootsDoesNotReusePriorCompatibilityDecision() => WithFixtureAsync(async fixture =>
    {
        var initial = Assert.IsType<Plugin>(Plugin.Instance);
        var originalWeb = initial.Paths.WebPath;
        var otherWeb = Directory.CreateDirectory(originalWeb + "1").FullName;
        var otherIndex = Path.Combine(otherWeb, "index.html");
        var otherBundle = Path.Combine(otherWeb, "main.jellyfin.bundle.js");
        var originalIndex = await File.ReadAllBytesAsync(fixture.IndexFilePath);
        var originalBundle = await File.ReadAllBytesAsync(fixture.BundlePath);
        await File.WriteAllBytesAsync(otherIndex, originalIndex);
        await File.WriteAllTextAsync(otherBundle, WebCompatibility20Cases.Bundle(UnsupportedBundleVersion));
        File.SetLastWriteTimeUtc(fixture.IndexFilePath, FixtureFileStamp);
        File.SetLastWriteTimeUtc(fixture.BundlePath, FixtureFileStamp);
        File.SetLastWriteTimeUtc(otherIndex, FixtureFileStamp);
        File.SetLastWriteTimeUtc(otherBundle, FixtureFileStamp);
        Assert.Equal(ReadNativeMetadata(fixture.IndexFilePath), ReadNativeMetadata(otherIndex));
        Assert.Equal(ReadNativeMetadata(fixture.BundlePath), ReadNativeMetadata(otherBundle));
        var otherBundleBytes = await File.ReadAllBytesAsync(otherBundle);
        Assert.False(originalBundle.AsSpan().SequenceEqual(otherBundleBytes));
        var initialTick = fixture.Clock.GetTimestamp();
        await fixture.AssertOwnsBootAsync();

        var atOtherRoot = new Plugin(new FakePaths(initial.Paths.DataPath, otherWeb), new FakeXml());
        Assert.Same(atOtherRoot, Plugin.Instance);
        Assert.Equal(otherWeb, atOtherRoot.Paths.WebPath);
        await fixture.AssertUnclaimedResponseAsync(BootPath);
        var atOriginalRoot = new Plugin(initial.Paths, new FakeXml());
        Assert.Same(atOriginalRoot, Plugin.Instance);
        Assert.Equal(originalWeb, atOriginalRoot.Paths.WebPath);

        await fixture.AssertOwnsBootAsync();
        Assert.Equal(initialTick, fixture.Clock.GetTimestamp());
    }, bundleVersion: SupportedBundleVersion);

    [Fact(DisplayName = "web mutation compatibility: same-root replacements with colliding file metadata are re-read on expiry")]
    public Task DistinctSameRootFilesWithIdenticalMetadataAreRecheckedAtExpiry() => WithFixtureAsync(async fixture =>
    {
        await File.WriteAllTextAsync(fixture.IndexFilePath, OriginalNativeIndex);
        File.SetLastWriteTimeUtc(fixture.IndexFilePath, FixtureFileStamp);
        File.SetLastWriteTimeUtc(fixture.BundlePath, FixtureFileStamp);
        var indexMetadata = ReadNativeMetadata(fixture.IndexFilePath);
        var bundleMetadata = ReadNativeMetadata(fixture.BundlePath);
        var originalBundle = await File.ReadAllBytesAsync(fixture.BundlePath);
        await fixture.AssertOwnsBootAsync();

        var changedIndex = OriginalNativeIndex.Replace("main.jellyfin.bundle.js", "fake.jellyfin.bundle.js", StringComparison.Ordinal);
        await File.WriteAllTextAsync(fixture.IndexFilePath, changedIndex);
        fixture.WriteBundle(UnsupportedBundleVersion);
        File.SetLastWriteTimeUtc(fixture.IndexFilePath, indexMetadata.Stamp);
        File.SetLastWriteTimeUtc(fixture.BundlePath, bundleMetadata.Stamp);
        Assert.Equal(indexMetadata, ReadNativeMetadata(fixture.IndexFilePath));
        Assert.Equal(bundleMetadata, ReadNativeMetadata(fixture.BundlePath));
        Assert.Equal(changedIndex, await File.ReadAllTextAsync(fixture.IndexFilePath));
        var replacement = await File.ReadAllBytesAsync(fixture.BundlePath);
        Assert.False(originalBundle.AsSpan().SequenceEqual(replacement));

        await AssertRemainsOwnedUntilCompatibilityExpiryAsync(fixture);
        await File.WriteAllBytesAsync(fixture.BundlePath, originalBundle);
        File.SetLastWriteTimeUtc(fixture.BundlePath, bundleMetadata.Stamp);
        Assert.Equal(bundleMetadata, ReadNativeMetadata(fixture.BundlePath));
        fixture.Clock.Advance(JustBeforeCompatibilityExpiry);
        await fixture.AssertUnclaimedResponseAsync(BootPath);
        fixture.Clock.Advance(CompatibilityExpiryStep);
        await fixture.AssertUnclaimedResponseAsync(BootPath);

        await File.WriteAllTextAsync(fixture.IndexFilePath, OriginalNativeIndex);
        File.SetLastWriteTimeUtc(fixture.IndexFilePath, indexMetadata.Stamp);
        Assert.Equal(indexMetadata, ReadNativeMetadata(fixture.IndexFilePath));
        await AssertRemainsNativeUntilCompatibilityExpiryAsync(fixture);
    }, bundleVersion: SupportedBundleVersion);

    private static Task AssertMalformedBundleRepairAsync(string malformed, long expectedLength) => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        var valid = await File.ReadAllTextAsync(fixture.BundlePath);
        await File.WriteAllTextAsync(fixture.BundlePath, malformed);
        Assert.Equal(expectedLength, new FileInfo(fixture.BundlePath).Length);
        await AssertRemainsOwnedUntilCompatibilityExpiryAsync(fixture);
        await File.WriteAllTextAsync(fixture.BundlePath, valid);

        await AssertRemainsNativeUntilCompatibilityExpiryAsync(fixture);
    }, bundleVersion: SupportedBundleVersion);

    private static async Task AssertRemainsOwnedUntilCompatibilityExpiryAsync(Fixture fixture)
    {
        fixture.Clock.Advance(JustBeforeCompatibilityExpiry);
        await fixture.AssertOwnsBootAsync();
        fixture.Clock.Advance(CompatibilityExpiryStep);
        await fixture.AssertUnclaimedResponseAsync(BootPath);
    }

    private static async Task AssertRemainsNativeUntilCompatibilityExpiryAsync(Fixture fixture)
    {
        await fixture.AssertUnclaimedResponseAsync(BootPath);
        fixture.Clock.Advance(JustBeforeCompatibilityExpiry);
        await fixture.AssertUnclaimedResponseAsync(BootPath);
        fixture.Clock.Advance(CompatibilityExpiryStep);
        await fixture.AssertOwnsBootAsync();
    }

    private static (long Length, DateTime Stamp) ReadNativeMetadata(string path) =>
        (new FileInfo(path).Length, File.GetLastWriteTimeUtc(path));
}
