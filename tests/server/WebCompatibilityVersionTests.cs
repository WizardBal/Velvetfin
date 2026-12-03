using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebCompatibilityFallbackTests
{
    [Fact(DisplayName = "VF-0413 verified stable web bundle is supported 12.0.0")]
    public Task Version120IsSupported() => AssertStableVersionOwnsBootAsync("12.0.0");

    [Fact(DisplayName = "VF-0413 verified stable web bundle is supported 12.1.0")]
    public Task Version121IsSupported() => AssertStableVersionOwnsBootAsync("12.1.0");

    [Fact(DisplayName = "VF-0413 verified stable web bundle is supported 12.2.0")]
    public Task Version122IsSupported() => AssertStableVersionOwnsBootAsync("12.2.0");

    [Fact(DisplayName = "VF-0413 verified stable web bundle is supported 12.3.0")]
    public Task Version123IsSupported() => AssertStableVersionOwnsBootAsync("12.3.0");

    [Fact(DisplayName = "VF-0413 verified stable web bundle is supported 12.4.0")]
    public Task Version124IsSupported() => AssertStableVersionOwnsBootAsync("12.4.0");

    [Fact(DisplayName = "VF-0413 unchanged supported bundle uses compatibility cache 12.0.0")]
    public Task Version120UsesCachedDecision() => AssertStableVersionUsesCacheAsync("12.0.0");

    [Fact(DisplayName = "VF-0413 unchanged supported bundle uses compatibility cache 12.1.0")]
    public Task Version121UsesCachedDecision() => AssertStableVersionUsesCacheAsync("12.1.0");

    [Fact(DisplayName = "VF-0413 unchanged supported bundle uses compatibility cache 12.2.0")]
    public Task Version122UsesCachedDecision() => AssertStableVersionUsesCacheAsync("12.2.0");

    [Fact(DisplayName = "VF-0413 unchanged supported bundle uses compatibility cache 12.3.0")]
    public Task Version123UsesCachedDecision() => AssertStableVersionUsesCacheAsync("12.3.0");

    [Fact(DisplayName = "VF-0413 unchanged supported bundle uses compatibility cache 12.4.0")]
    public Task Version124UsesCachedDecision() => AssertStableVersionUsesCacheAsync("12.4.0");

    [Fact(DisplayName = "VF-0413 unverified next web version remains unsupported")]
    public Task VersionNextUnverifiedStaysNative() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        fixture.WriteBundle("12.5.0");
        fixture.Clock.Advance(TimeSpan.FromSeconds(10));

        await fixture.AssertFallsThroughAsync(BootPath);
    }, bundleVersion: "12.4.0");

    [Fact(DisplayName = "VF-0413 same-size bundle version upgrade invalidates cached support")]
    public Task VersionUpgradeWithSameMetadataInvalidatesSupport() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        var original = File.ReadAllBytes(fixture.BundlePath);
        var timestamp = File.GetLastWriteTimeUtc(fixture.BundlePath);

        fixture.WriteBundle("99.0.0");
        File.SetLastWriteTimeUtc(fixture.BundlePath, timestamp);
        var replacement = File.ReadAllBytes(fixture.BundlePath);
        Assert.Equal(original.Length, replacement.Length);
        Assert.False(original.AsSpan().SequenceEqual(replacement));
        Assert.Equal(timestamp, File.GetLastWriteTimeUtc(fixture.BundlePath));

        fixture.Clock.Advance(TimeSpan.FromMilliseconds(9_999));
        await fixture.AssertOwnsBootAsync();
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(1));

        await fixture.AssertFallsThroughAsync(BootPath);
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "VF-0413 unchanged unsupported bundle remains native")]
    public Task VersionUnknownUnchangedStaysNative() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertFallsThroughAsync(BootPath);
        fixture.Clock.Advance(TimeSpan.FromSeconds(10));

        await fixture.AssertFallsThroughAsync(BootPath);
    }, bundleVersion: "99.0.0");

    [Fact(DisplayName = "VF-0413 supported web restored after an incompatible upgrade recovers safely")]
    public Task VersionSupportedRecoveryTakesEffectAtExpiry() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        fixture.WriteBundle("99.0.0");
        fixture.Clock.Advance(TimeSpan.FromSeconds(10));
        await fixture.AssertFallsThroughAsync(BootPath);

        fixture.WriteBundle("12.2.0");
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(9_999));
        await fixture.AssertFallsThroughAsync(BootPath);
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(1));

        await fixture.AssertOwnsBootAsync();
    }, bundleVersion: "12.2.0");

    [Theory(DisplayName = "VF-0413 supported patch web bundle is supported and cached")]
    [InlineData("12.0.1")]
    [InlineData("12.1.3")]
    [InlineData("12.2.1")]
    [InlineData("12.2.15")]
    [InlineData("12.3.4")]
    [InlineData("12.4.2")]
    public Task SupportedPatchVersionsUseCachedDecision(string version) => AssertStableVersionUsesCacheAsync(version);

    [Theory(DisplayName = "VF-0413 invalid or out-of-range patch web version remains unsupported")]
    [InlineData("12.5.0")]
    [InlineData("12.2.0-rc1")]
    [InlineData("12.2.01")]
    [InlineData("12.2.00")]
    [InlineData("12.2")]
    [InlineData("12.2.")]
    [InlineData("12.2.1.0")]
    [InlineData("11.9.0")]
    [InlineData("13.0.0")]
    public Task InvalidOrOutOfRangePatchVersionsStayNative(string version) =>
        WithFixtureAsync(fixture => fixture.AssertFallsThroughAsync(BootPath), bundleVersion: version);

    private static Task AssertStableVersionOwnsBootAsync(string version) =>
        WithFixtureAsync(fixture => fixture.AssertOwnsBootAsync(), bundleVersion: version);

    private static Task AssertStableVersionUsesCacheAsync(string version) => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        using var locked = File.Open(fixture.BundlePath, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(9_999));

        await fixture.AssertOwnsBootAsync();
    }, bundleVersion: version);
}
