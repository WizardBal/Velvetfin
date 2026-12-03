using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebCompatibilityFallbackTests
{
    [Fact(DisplayName = "VF-0413 ambiguous web version banners are rejected")]
    public Task ParserRejectsAmbiguousVersionBanners() =>
        AssertNativeForBundleAsync(WebCompatibility20Cases.Bundle("12.2.0") + WebCompatibility20Cases.Bundle("12.3.0"));

    [Fact(DisplayName = "VF-0413 truncated version banner is rejected")]
    public Task ParserRejectsTruncatedVersionBanner() =>
        AssertNativeForBundleAsync(WebCompatibility20Cases.Bundle("12.2.0").Split(",\"\\ncommit:")[0]);

    [Fact(DisplayName = "VF-0413 missing version banner is rejected")]
    public Task ParserRejectsMissingVersionBanner() =>
        AssertNativeForBundleAsync("missing web version banner");

    [Fact(DisplayName = "VF-0413 an unused main bundle mentioned only in a comment is rejected")]
    public Task ParserRejectsBundleTagInAComment() =>
        AssertNativeForIndexAsync("""<head><!--<script src="main.jellyfin.bundle.js"></script>--></head>""");

    [Fact(DisplayName = "VF-0413 a bundle tag inside a multiline comment stays inactive")]
    public Task ParserRejectsBundleTagInAMultilineComment() =>
        AssertNativeForIndexAsync("<head><!-- installed page note\n<script src=\"main.jellyfin.bundle.js\"></script>\n--></head>");

    [Theory(DisplayName = "S-11 only the script source attribute can identify the native bundle")]
    [InlineData("""<head><script data-src="main.jellyfin.bundle.js"></script></head>""")]
    [InlineData("""<head><script data-note="documentation src='main.jellyfin.bundle.js'"></script></head>""")]
    [InlineData("""<head><script src="other.js" src="main.jellyfin.bundle.js"></script></head>""")]
    public Task ParserIgnoresBundleReferencesOutsideTheEffectiveSource(string index) => AssertNativeForIndexAsync(index);

    [Fact(DisplayName = "VF-0413 an active bundle tag after a multiline comment is recognised")]
    public Task ParserRecognisesActiveMixedCaseBundleTagAfterComment() => WithFixtureAsync(async fixture =>
    {
        var index = "<head><!-- installed page note\n<script src=\"other.js\"></script>\n-->"
            + "\n<SCRIPT\n defer data-note='1 > 0' SRC='main.jellyfin.bundle.js?v=test'></SCRIPT></head>";
        File.WriteAllText(fixture.IndexFilePath, index);

        await fixture.AssertOwnsBootAsync();
    }, bundleVersion: "12.2.0");

    private static Task AssertNativeForBundleAsync(string script) => WithFixtureAsync(async fixture =>
    {
        File.WriteAllText(fixture.BundlePath, script);

        await fixture.AssertFallsThroughAsync(BootPath);
    }, bundleVersion: null);

    private static Task AssertNativeForIndexAsync(string index) => WithFixtureAsync(async fixture =>
    {
        File.WriteAllText(fixture.IndexFilePath, index);

        await fixture.AssertFallsThroughAsync(BootPath);
    }, bundleVersion: "12.2.0");
}
