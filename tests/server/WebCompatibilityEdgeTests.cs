using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebCompatibilityFallbackTests
{
    [Fact(DisplayName = "unset request path passes through safely")]
    public Task EdgeUnsetRequestPathPassesThrough() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();

        await fixture.AssertFallsThroughAsync(path: null);

        Assert.Empty(fixture.Logger.Entries);
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "invalid index leaves native handler responsible (headless text)")]
    public Task EdgeHeadlessIndexLeavesNativeInControl() => AssertInvalidIndexFallsThroughAsync("no head");

    [Fact(DisplayName = "invalid index leaves native handler responsible (empty file)")]
    public Task EdgeEmptyIndexLeavesNativeInControl() => AssertInvalidIndexFallsThroughAsync(string.Empty);

    [Fact(DisplayName = "missing web index passes through")]
    public Task EdgeMissingWebIndexPassesThrough() => WithFixtureAsync(async fixture =>
    {
        File.Move(fixture.IndexFilePath, fixture.IndexFilePath + ".preserved");

        await fixture.AssertFallsThroughAsync(IndexPath);

        Assert.Equal(CompatibilityWarning, Assert.Single(fixture.Logger.Entries).Message);
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "missing embedded asset fails clearly")]
    public Task EdgeMissingEmbeddedAssetFailsClearly() => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();

        fixture.AssertMissingResourceFails("missing");
    }, bundleVersion: "12.2.0");

    private static Task AssertInvalidIndexFallsThroughAsync(string index) => WithFixtureAsync(async fixture =>
    {
        File.WriteAllText(fixture.IndexFilePath, index);

        await fixture.AssertFallsThroughAsync(IndexPath);

        Assert.Equal(CompatibilityWarning, Assert.Single(fixture.Logger.Entries).Message);
    }, bundleVersion: "12.2.0");
}
