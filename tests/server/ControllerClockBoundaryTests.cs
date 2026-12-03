using System.Reflection;
using Jellyfin.Plugin.Velvetfin.Api;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class ControllerVisibilityClockTests
{
    private const long ExactExpiryTicks = 5 * TimeSpan.TicksPerMinute;

    [Fact(DisplayName = "web mutation clock: a missing clock is rejected at construction")]
    public void MissingClockThrowsArgumentNullAtConstruction()
    {
        var failure = Assert.Throws<TargetInvocationException>(() => ControllerConstructor.Invoke([null, null, null]));
        var missing = Assert.IsType<ArgumentNullException>(failure.InnerException);
        Assert.Equal("timeProvider", missing.ParamName);
    }

    [Fact(DisplayName = "web mutation clock: other user's settings respect visibility (2999999999 ticks)")]
    public void OtherActorIsDeniedJustBeforeExpiry() => AssertOtherActorDenied(ExactExpiryTicks - 1);

    [Fact(DisplayName = "web mutation clock: other user's settings respect visibility (3000000000 ticks)")]
    public void OtherActorIsDeniedAtExactExpiry() => AssertOtherActorDenied(ExactExpiryTicks);

    [Fact(DisplayName = "web mutation clock: other user's settings respect visibility (3000000001 ticks)")]
    public void OtherActorIsDeniedJustAfterExpiry() => AssertOtherActorDenied(ExactExpiryTicks + 1);

    [Fact(DisplayName = "web mutation clock: reuse at age 2999999999 ticks")]
    public void DirectReadReusesVisibilityOneTickBeforeExpiry() => AssertDirectRead(ExactExpiryTicks - 1, preservesEntry: true);

    [Fact(DisplayName = "web mutation clock: reuse at age 3000000000 ticks")]
    public void DirectReadRebuildsVisibilityAtExactExpiry() => AssertDirectRead(ExactExpiryTicks, preservesEntry: false);

    [Fact(DisplayName = "web mutation clock: reuse at age 3000000001 ticks")]
    public void DirectReadRebuildsVisibilityOneTickAfterExpiry() => AssertDirectRead(ExactExpiryTicks + 1, preservesEntry: false);

    [Fact(DisplayName = "web mutation clock: eviction at age 2999999999 ticks")]
    public void OtherActorRebuildPreservesEntryOneTickBeforeExpiry() => AssertSweepAfterOtherRead(ExactExpiryTicks - 1, preservesEntry: true);

    [Fact(DisplayName = "web mutation clock: eviction at age 3000000000 ticks")]
    public void OtherActorRebuildEvictsEntryAtExactExpiry() => AssertSweepAfterOtherRead(ExactExpiryTicks, preservesEntry: false);

    [Fact(DisplayName = "web mutation clock: eviction at age 3000000001 ticks")]
    public void OtherActorRebuildEvictsEntryOneTickAfterExpiry() => AssertSweepAfterOtherRead(ExactExpiryTicks + 1, preservesEntry: false);

    private static void AssertOtherActorDenied(long age) => WithBoundaryFixture(boundary => boundary.AssertOtherActorDeniedAt(age));

    private static void AssertDirectRead(long age, bool preservesEntry) => WithBoundaryFixture(boundary =>
    {
        boundary.MoveClockTo(age);
        boundary.AssertOriginalActorAfterVisibilityChanges(preservesEntry, completedLookups: 1);
        Assert.Equal(boundary.OriginalActorId, Assert.Single(boundary.Cache.Entries.Keys.Cast<Guid>()));
    });

    private static void AssertSweepAfterOtherRead(long age, bool preservesEntry) => WithBoundaryFixture(boundary =>
    {
        var otherEntry = boundary.AssertOtherActorDeniedAt(age);
        if (preservesEntry)
        {
            Assert.Same(boundary.OriginalEntry, boundary.Cache.Entries[boundary.OriginalActorId]);
        }
        else
        {
            Assert.False(boundary.Cache.Entries.Contains(boundary.OriginalActorId));
        }

        // Return to the original entry's freshness window to distinguish an eviction from an expired lookup.
        boundary.MoveClockTo(1);
        boundary.AssertOriginalActorAfterVisibilityChanges(preservesEntry, completedLookups: 2);
        Assert.Same(otherEntry, boundary.Cache.Entries[boundary.OtherActorId]);
        Assert.Equal(new[] { boundary.OriginalActorId, boundary.OtherActorId }.Order(), boundary.Cache.Entries.Keys.Cast<Guid>().Order());
    });

    private static void WithBoundaryFixture(Action<ClockBoundaryFixture> test)
    {
        using var scratch = new ServerTestDirectory("controller-clock-boundary");
        using var pluginState = new PluginInstanceScope();
        using var cache = new IsolatedSettingsCache();
        test(new ClockBoundaryFixture(new VisibilityFixture(scratch.Folder.FullName), cache));
    }

    private sealed class ClockBoundaryFixture
    {
        private readonly VisibilityFixture visibility;
        private readonly VelvetfinController originalController;
        private readonly VelvetfinController otherController;
        private readonly string[] visibleIds;
        private DateTimeOffset now = Anchor;

        public ClockBoundaryFixture(VisibilityFixture visibility, IsolatedSettingsCache cache)
        {
            this.visibility = visibility;
            this.Cache = cache;
            this.OriginalActorId = visibility.AddActor();
            this.OtherActorId = visibility.AddActor();
            visibility.VisibleOnlyToActor = this.OriginalActorId;
            var clock = new ScriptedTime(_ => this.now);
            this.originalController = visibility.CreateController(clock, this.OriginalActorId);
            this.otherController = visibility.CreateController(clock, this.OtherActorId);
            this.visibleIds = [visibility.HiddenId];
            Assert.Equal(this.visibleIds, VisibilityFixture.ReadHiddenIds(this.originalController));
            this.AssertWork(1);
            var original = cache.Entries[this.OriginalActorId];
            Assert.NotNull(original);
            this.OriginalEntry = original;
            Assert.Equal(this.OriginalActorId, Assert.Single(cache.Entries.Keys.Cast<Guid>()));
        }

        public IsolatedSettingsCache Cache { get; }
        public Guid OriginalActorId { get; }
        public Guid OtherActorId { get; }
        public object OriginalEntry { get; }

        public void MoveClockTo(long ticks) => this.now = Anchor.AddTicks(ticks);

        public object AssertOtherActorDeniedAt(long age)
        {
            this.MoveClockTo(age);
            Assert.Empty(VisibilityFixture.ReadHiddenIds(this.otherController));
            this.AssertWork(2);
            var other = this.Cache.Entries[this.OtherActorId];
            Assert.NotNull(other);
            Assert.NotSame(this.OriginalEntry, other);
            Assert.Empty(VisibilityFixture.ReadHiddenIds(this.otherController));
            Assert.Same(other, this.Cache.Entries[this.OtherActorId]);
            this.AssertWork(2);
            return other;
        }

        public void AssertOriginalActorAfterVisibilityChanges(bool preservesEntry, int completedLookups)
        {
            this.visibility.ItemIsVisible = false;
            var hidden = VisibilityFixture.ReadHiddenIds(this.originalController);
            var entry = this.Cache.Entries[this.OriginalActorId];
            Assert.NotNull(entry);
            if (preservesEntry)
            {
                Assert.Equal(this.visibleIds, hidden);
                Assert.Same(this.OriginalEntry, entry);
                this.AssertWork(completedLookups);
            }
            else
            {
                Assert.Empty(hidden);
                Assert.NotSame(this.OriginalEntry, entry);
                this.AssertWork(completedLookups + 1);
            }
        }

        private void AssertWork(int expected)
        {
            Assert.Equal(expected, this.visibility.Checks);
            Assert.Equal(expected, this.visibility.ItemLookups);
        }
    }
}
