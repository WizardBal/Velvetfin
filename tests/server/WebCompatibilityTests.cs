using System.Collections.Concurrent;
using System.Reflection;
using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Velvetfin.Tests;

public sealed class WebCompatibilityTests
{
    [Fact(DisplayName = "S-11 first web build check reads the native index and bundle")]
    public void CompatibilityReadsBothFilesOnTheFirstCheck()
    {
        using var fixture = new Fixture();

        Assert.True(fixture.Allows());
        Assert.Equal(new[] { fixture.Index, fixture.Bundle }, fixture.ReadPaths());
    }

    [Fact(DisplayName = "S-11 a request burst does not re-read the native files")]
    public async Task CompatibilityReusesTheWarmDecisionDuringARequestBurst()
    {
        using var fixture = new Fixture();
        Assert.True(fixture.Allows());

        var decisions = await Task.WhenAll(Enumerable.Range(0, 24).Select(_ => Task.Run(fixture.Allows)));

        Assert.All(decisions, allowed => Assert.True(allowed));
        Assert.Equal(2, fixture.ReadCount);
    }

    [Fact(DisplayName = "S-11 unsupported replacement preserves bundle metadata")]
    public void CompatibilityUnsupportedReplacementPreservesBundleMetadata()
    {
        using var fixture = new Fixture();

        fixture.ReplaceBundle("99.0.0");

        Assert.Equal(fixture.OriginalLength, new FileInfo(fixture.Bundle).Length);
        Assert.Equal(fixture.OriginalStamp, File.GetLastWriteTimeUtc(fixture.Bundle));
    }

    [Fact(DisplayName = "S-11 cached compatibility remains stable before ten seconds")]
    public void CompatibilityKeepsTheCachedDecisionBeforeExpiry()
    {
        using var fixture = new Fixture();
        fixture.WarmThenReplaceWithUnsupportedBundle();
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(9999));

        Assert.True(fixture.Allows());
        Assert.Equal(2, fixture.ReadCount);
    }

    [Fact(DisplayName = "S-11 an unsupported build with unchanged metadata is detected at ten seconds")]
    public void CompatibilityDetectsTheUnsupportedReplacementAtExpiry()
    {
        using var fixture = new Fixture();
        fixture.WarmThenReplaceWithUnsupportedBundle();
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(9999));
        Assert.True(fixture.Allows());
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(1));

        Assert.False(fixture.Allows());
        Assert.Equal(4, fixture.ReadCount);
    }

    [Fact(DisplayName = "S-11 supported replacement preserves bundle metadata")]
    public void CompatibilitySupportedReplacementPreservesBundleMetadata()
    {
        using var fixture = new Fixture();
        fixture.ReplaceBundle("99.0.0");

        fixture.ReplaceBundle("12.2.0");

        Assert.Equal(fixture.OriginalLength, new FileInfo(fixture.Bundle).Length);
        Assert.Equal(fixture.OriginalStamp, File.GetLastWriteTimeUtc(fixture.Bundle));
    }

    [Fact(DisplayName = "S-11 compatibility recovers after the supported build returns")]
    public void CompatibilityRecoversAfterRestoringTheSupportedBuild()
    {
        using var fixture = new Fixture();
        fixture.AdvanceToSupportedReplacement();

        Assert.True(fixture.Allows());
        Assert.Equal(6, fixture.ReadCount);
    }

    [Fact(DisplayName = "S-11 an unreadable bundle clears cached compatibility at ten seconds")]
    public void CompatibilityClearsCachedSupportWhenTheBundleBecomesUnreadable()
    {
        using var fixture = new Fixture();
        fixture.AdvanceToSupportedReplacement();
        Assert.True(fixture.Allows());
        using var locked = fixture.LockBundle();
        fixture.Clock.Advance(TimeSpan.FromSeconds(10));

        Assert.False(fixture.Allows());
        Assert.Equal(8, fixture.ReadCount);
    }

    [Fact(DisplayName = "S-11 compatibility stays disabled before the next check even after the bundle is readable")]
    public void CompatibilityStaysDisabledBeforeTheReadableBundleIsRechecked()
    {
        using var fixture = new Fixture();
        fixture.CheckWhileBundleIsUnreadable();
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(9999));

        Assert.False(fixture.Allows());
        Assert.Equal(8, fixture.ReadCount);
    }

    [Fact(DisplayName = "S-11 compatibility recovers at ten seconds once the bundle is readable")]
    public void CompatibilityRecoversAtExpiryWhenTheBundleIsReadableAgain()
    {
        using var fixture = new Fixture();
        fixture.CheckWhileBundleIsUnreadable();
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(9999));
        Assert.False(fixture.Allows());
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(1));

        Assert.True(fixture.Allows());
        Assert.Equal(10, fixture.ReadCount);
    }

    [Fact(DisplayName = "S-11 an invalid path cannot poison the cached decision for a valid web root")]
    public void InvalidWebRootDoesNotPoisonTheCachedDecision()
    {
        using var fixture = new Fixture();
        Assert.True(fixture.Allows());

        Assert.False(fixture.Allows("\0"));
        Assert.Equal(new[] { fixture.Index, fixture.Bundle }, fixture.ReadPaths());
        Assert.True(fixture.Allows());
        Assert.True(fixture.Allows());
        Assert.Equal(new[] { fixture.Index, fixture.Bundle, fixture.Index, fixture.Bundle }, fixture.ReadPaths());
    }

    private sealed class Fixture : IDisposable
    {
        private readonly ServerTestDirectory scratch;
        private readonly string web;
        private readonly Func<string, bool> allows;
        private readonly ConcurrentQueue<string> reads = new();

        public Fixture()
        {
            this.scratch = new ServerTestDirectory("web-compatibility");
            try
            {
                this.web = this.scratch.Folder.CreateSubdirectory("web").FullName;
                this.Index = Path.Combine(this.web, "index.html");
                this.Bundle = Path.Combine(this.web, "main.jellyfin.bundle.js");
                File.WriteAllText(this.Index, "<html><head><script src='main.jellyfin.bundle.js'></script></head></html>");
                File.WriteAllText(this.Bundle, WebCompatibility20Cases.Bundle("12.2.0"));
                this.OriginalStamp = File.GetLastWriteTimeUtc(this.Bundle);
                this.OriginalLength = new FileInfo(this.Bundle).Length;

                var type = typeof(VelvetfinMiddleware).Assembly.GetType(
                    "Jellyfin.Plugin.Velvetfin.Web.WebClientCompatibility", throwOnError: true)!;
                Func<string, string> readFile = path =>
                {
                    this.reads.Enqueue(path);
                    return File.ReadAllText(path);
                };
                var checker = Activator.CreateInstance(type, NullLogger.Instance, this.Clock, readFile);
                this.allows = type.GetMethod("Allows", BindingFlags.Instance | BindingFlags.Public)!
                    .CreateDelegate<Func<string, bool>>(checker);
            }
            catch
            {
                this.scratch.Dispose();
                throw;
            }
        }

        public ManualWebTime Clock { get; } = new();

        public int ReadCount => this.reads.Count;

        public string Index { get; }

        public string Bundle { get; }

        public DateTime OriginalStamp { get; }

        public long OriginalLength { get; }

        public bool Allows() => this.allows(this.web);

        public bool Allows(string path) => this.allows(path);

        public string[] ReadPaths() => this.reads.ToArray();

        public void ReplaceBundle(string version)
        {
            File.WriteAllText(this.Bundle, WebCompatibility20Cases.Bundle(version));
            File.SetLastWriteTimeUtc(this.Bundle, this.OriginalStamp);
        }

        public FileStream LockBundle() => File.Open(this.Bundle, FileMode.Open, FileAccess.ReadWrite, FileShare.None);

        public void WarmThenReplaceWithUnsupportedBundle()
        {
            Assert.True(this.Allows());
            this.ReplaceBundle("99.0.0");
        }

        public void AdvanceToSupportedReplacement()
        {
            this.WarmThenReplaceWithUnsupportedBundle();
            this.Clock.Advance(TimeSpan.FromMilliseconds(9999));
            Assert.True(this.Allows());
            this.Clock.Advance(TimeSpan.FromMilliseconds(1));
            Assert.False(this.Allows());
            this.ReplaceBundle("12.2.0");
            this.Clock.Advance(TimeSpan.FromSeconds(10));
        }

        public void CheckWhileBundleIsUnreadable()
        {
            this.AdvanceToSupportedReplacement();
            Assert.True(this.Allows());
            using var locked = this.LockBundle();
            this.Clock.Advance(TimeSpan.FromSeconds(10));
            Assert.False(this.Allows());
        }

        public void Dispose() => this.scratch.Dispose();
    }
}
