using Jellyfin.Plugin.Velvetfin;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebCompatibilityFallbackTests
{
    private const string MalformedIndexWarning = "[Velvetfin] index.html has no </head>; not injecting";

    [Fact(DisplayName = "VF-0413 missing web bundle leaves native client responsible")]
    public Task FileMissingBundleLeavesNativeInControl() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        File.Move(fixture.BundlePath, fixture.BundlePath + ".preserved");
        fixture.Clock.Advance(TimeSpan.FromSeconds(10));

        await fixture.AssertFallsThroughAsync(BootPath);
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "VF-0413 unreadable changed web bundle leaves native client responsible")]
    public Task FileUnreadableChangedBundleLeavesNativeInControl() => WithFixtureAsync(
        ObserveHeldBundleFailureAsync, bundleVersion: "12.2.0");

    [Fact(DisplayName = "VF-0413 readable supported bundle recovers after a temporary read failure")]
    public Task FileReadableBundleRecoversAtExpiry() => WithFixtureAsync(async fixture =>
    {
        await ObserveHeldBundleFailureAsync(fixture);
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(9_999));
        await fixture.AssertFallsThroughAsync(BootPath);
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(1));

        await fixture.AssertOwnsBootAsync();
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "VF-0413 missing web index leaves native client responsible")]
    public Task FileMissingIndexLeavesNativeInControlAtExpiry() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        File.Move(fixture.IndexFilePath, fixture.IndexFilePath + ".preserved");
        fixture.Clock.Advance(TimeSpan.FromSeconds(10));

        await fixture.AssertFallsThroughAsync(BootPath);
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "VF-0413 a versioned web page with a missing closing head is never injected")]
    public Task FileMissingClosingHeadSkipsIndexInjection() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        var index = File.ReadAllText(fixture.IndexFilePath);
        File.WriteAllText(fixture.IndexFilePath, index.Replace("</head>", string.Empty, StringComparison.Ordinal));

        await fixture.AssertFallsThroughAsync(IndexPath);

        var warning = Assert.Single(fixture.Logger.Entries);
        Assert.Equal(LogLevel.Warning, warning.Level);
        Assert.Equal(MalformedIndexWarning, warning.Message);
        Assert.Null(warning.Error);
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "VF-0413 supported page restored before file-removal race")]
    public Task FileRestoredPageServesBootAndInjectedIndex() => WithFixtureAsync(async fixture =>
    {
        var original = fixture.IndexFilePath + ".preserved";
        File.Move(fixture.IndexFilePath, original);
        await fixture.AssertFallsThroughAsync(IndexPath);
        File.Move(original, fixture.IndexFilePath);
        fixture.Clock.Advance(TimeSpan.FromSeconds(10));

        await fixture.AssertOwnsBootAsync();
        await fixture.AssertOwnsIndexAsync();
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "VF-0413 index removed between compatibility and injection still leaves the native handler responsible")]
    public Task FileIndexRemovedUnderWarmCompatibilityLeavesNativeInControl() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        File.Move(fixture.IndexFilePath, fixture.IndexFilePath + ".preserved");

        await fixture.AssertFallsThroughAsync(IndexPath);

        // A new compatibility read would warn about the missing file. The warm
        // decision reaches the index handler, which sees the removed file.
        Assert.Empty(fixture.Logger.Entries);
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "VF-0413 invalid web path fails closed")]
    public Task FileInvalidWebPathFailsClosed() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        var plugin = Assert.IsType<Plugin>(Plugin.Instance);
        _ = new Plugin(new FakePaths(plugin.Paths.DataPath, "\0"), new FakeXml());

        await fixture.AssertFallsThroughAsync(BootPath);

        Assert.Equal(CompatibilityWarning, Assert.Single(fixture.Logger.Entries).Message);
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "VF-0413 repeated unsupported and unreadable web transitions still emit only one warning")]
    public Task FileRepeatedCompatibilityFailuresWarnOnce() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertFallsThroughAsync(BootPath);
        fixture.WriteBundle("12.2.0");
        fixture.Clock.Advance(TimeSpan.FromSeconds(10));
        await ObserveHeldBundleFailureAsync(fixture);
        fixture.WriteBundle("99.0.0");
        fixture.Clock.Advance(TimeSpan.FromSeconds(10));
        await fixture.AssertFallsThroughAsync(BootPath);

        var warning = Assert.Single(fixture.Logger.Entries);
        Assert.Equal(LogLevel.Warning, warning.Level);
        Assert.Equal(CompatibilityWarning, warning.Message);
        Assert.Null(warning.Error);
    }, bundleVersion: "99.0.0");

    private static async Task ObserveHeldBundleFailureAsync(Fixture fixture)
    {
        await fixture.AssertOwnsBootAsync();
        fixture.WriteBundle("12.3.0");
        using var locked = File.Open(fixture.BundlePath, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
        fixture.Clock.Advance(TimeSpan.FromSeconds(10));

        await fixture.AssertFallsThroughAsync(BootPath);
    }
}
