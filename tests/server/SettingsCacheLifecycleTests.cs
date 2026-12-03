using System.Collections;
using System.Reflection;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Api;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class ControllerVisibilityClockTests
{
    [Fact(DisplayName = "VF-0018 expired per-user settings are rebuilt after five minutes")]
    public void PerUserSettingsRecomputeAtFiveMinuteExpiry()
    {
        using var scratch = new ServerTestDirectory("settings-cache-expiry");
        using var pluginState = new PluginInstanceScope();
        using var cache = new IsolatedSettingsCache();
        var fixture = new VisibilityFixture(scratch.Folder.FullName);
        var now = Anchor;
        var controller = fixture.CreateController(new ScriptedTime(_ => now));
        Assert.Equal(new[] { fixture.HiddenId }, VisibilityFixture.ReadHiddenIds(controller));
        Assert.Equal(1, fixture.Checks);
        fixture.ItemIsVisible = false;

        now = Anchor.AddMinutes(5).AddTicks(-1);
        Assert.Equal(new[] { fixture.HiddenId }, VisibilityFixture.ReadHiddenIds(controller));
        Assert.Equal(1, fixture.Checks);

        now = Anchor.AddMinutes(5);
        Assert.Empty(VisibilityFixture.ReadHiddenIds(controller));
        Assert.Equal(2, fixture.Checks);
    }

    [Fact(DisplayName = "VF-0018 account churn cannot grow settings cache beyond its bound")]
    public void AccountChurnKeepsTheNewest256CachedActors()
    {
        using var scratch = new ServerTestDirectory("settings-cache-churn");
        using var pluginState = new PluginInstanceScope();
        using var cache = new IsolatedSettingsCache();
        var fixture = new VisibilityFixture(scratch.Folder.FullName);
        var actors = Enumerable.Range(0, 260).Select(_ => fixture.AddActor()).ToArray();
        var now = Anchor;
        var clock = new ScriptedTime(_ => now);
        var visible = new[] { fixture.HiddenId };
        for (var index = 0; index < actors.Length; index++)
        {
            now = Anchor.AddTicks(index);
            Assert.Equal(visible, VisibilityFixture.ReadHiddenIds(fixture.CreateController(clock, actors[index])));
        }

        Assert.Equal(260, fixture.Checks);
        Assert.Equal(256, cache.Entries.Count);
        Assert.Equal(actors.Skip(4).Order(), cache.Entries.Keys.Cast<Guid>().Order());
        var newest = fixture.CreateController(clock, actors[^1]);
        var newestEntry = cache.Entries[actors[^1]];
        Assert.NotNull(newestEntry);
        now = Anchor.AddTicks(actors.Length);
        Assert.Equal(visible, VisibilityFixture.ReadHiddenIds(newest));
        Assert.Equal(260, fixture.Checks);

        Assert.Equal(visible, VisibilityFixture.ReadHiddenIds(fixture.CreateController(clock, actors[0])));
        Assert.Equal(261, fixture.Checks);
        Assert.Equal(256, cache.Entries.Count);
        Assert.Equal(actors.Skip(5).Append(actors[0]).Order(), cache.Entries.Keys.Cast<Guid>().Order());
        Assert.Same(newestEntry, cache.Entries[actors[^1]]);
        Assert.Equal(visible, VisibilityFixture.ReadHiddenIds(newest));
        Assert.Equal(261, fixture.Checks);
    }

    [Fact(DisplayName = "VF-0018 a new plugin instance replaces cached settings generations")]
    public void NewPluginInstanceRecomputesTheSameActorsVisibility()
    {
        using var scratch = new ServerTestDirectory("settings-cache-generation");
        using var pluginState = new PluginInstanceScope();
        using var cache = new IsolatedSettingsCache();
        var fixture = new VisibilityFixture(scratch.Folder.FullName);
        var controller = fixture.CreateController(new ScriptedTime(_ => Anchor));
        var configuration = fixture.Owner.Configuration;
        Assert.Equal(new[] { fixture.HiddenId }, VisibilityFixture.ReadHiddenIds(controller));
        fixture.ItemIsVisible = false;
        Assert.Equal(new[] { fixture.HiddenId }, VisibilityFixture.ReadHiddenIds(controller));
        Assert.Equal(1, fixture.Checks);

        var replacement = new Plugin(fixture.Owner.Paths, new FakeXml());
        replacement.UpdateConfiguration(configuration);

        Assert.NotSame(fixture.Owner, replacement);
        Assert.Same(replacement, Plugin.Instance);
        Assert.Same(configuration, fixture.Owner.Configuration);
        Assert.Same(configuration, replacement.Configuration);
        Assert.Empty(VisibilityFixture.ReadHiddenIds(controller));
        Assert.Equal(2, fixture.Checks);
        Assert.Empty(VisibilityFixture.ReadHiddenIds(controller));
        Assert.Equal(2, fixture.Checks);
    }

    [Fact(DisplayName = "web mutation controller: rebuild removes expired users from cache")]
    public void RebuildingAnotherActorsSettingsEvictsOnlyTheExpiredEntry()
    {
        using var scratch = new ServerTestDirectory("settings-cache-expired-sweep");
        using var pluginState = new PluginInstanceScope();
        using var cache = new IsolatedSettingsCache();
        var fixture = new VisibilityFixture(scratch.Folder.FullName);
        var now = Anchor;
        var clock = new ScriptedTime(_ => now);
        var expired = fixture.AddActor();
        var retained = fixture.AddActor();
        var newcomer = fixture.AddActor();
        var visible = new[] { fixture.HiddenId };
        Assert.Equal(visible, VisibilityFixture.ReadHiddenIds(fixture.CreateController(clock, expired)));
        now = Anchor.AddTicks(1);
        var retainedController = fixture.CreateController(clock, retained);
        Assert.Equal(visible, VisibilityFixture.ReadHiddenIds(retainedController));
        var retainedEntry = cache.Entries[retained];
        Assert.NotNull(retainedEntry);
        Assert.True(cache.Entries.Contains(expired));

        now = Anchor.AddMinutes(5);
        Assert.Equal(visible, VisibilityFixture.ReadHiddenIds(fixture.CreateController(clock, newcomer)));

        Assert.Equal(new[] { retained, newcomer }.Order(), cache.Entries.Keys.Cast<Guid>().Order());
        Assert.Same(retainedEntry, cache.Entries[retained]);
        Assert.Equal(visible, VisibilityFixture.ReadHiddenIds(retainedController));
        Assert.Equal(3, fixture.ItemLookups);
        Assert.Equal(3, fixture.Checks);
    }

    [Fact(DisplayName = "web mutation controller: full cache evicts oldest active entry")]
    public void FullFreshCacheDisplacesOnlyItsOldestActor()
    {
        using var scratch = new ServerTestDirectory("settings-cache-full-active");
        using var pluginState = new PluginInstanceScope();
        using var cache = new IsolatedSettingsCache();
        var fixture = new VisibilityFixture(scratch.Folder.FullName);
        var now = Anchor;
        var clock = new ScriptedTime(_ => now);
        var visible = new[] { fixture.HiddenId };
        var actors = Enumerable.Range(0, 256).Select(_ => fixture.AddActor()).ToArray();
        for (var index = 0; index < actors.Length; index++)
        {
            now = Anchor.AddTicks(index);
            Assert.Equal(visible, VisibilityFixture.ReadHiddenIds(fixture.CreateController(clock, actors[index])));
        }

        Assert.Equal(actors.Order(), cache.Entries.Keys.Cast<Guid>().Order());
        Assert.Equal(256, fixture.ItemLookups);
        var newest = actors[^1];
        var retainedEntry = cache.Entries[newest];
        Assert.NotNull(retainedEntry);
        var newcomer = fixture.AddActor();
        now = Anchor.AddTicks(actors.Length);

        Assert.Equal(visible, VisibilityFixture.ReadHiddenIds(fixture.CreateController(clock, newcomer)));

        Assert.Equal(actors.Skip(1).Append(newcomer).Order(), cache.Entries.Keys.Cast<Guid>().Order());
        Assert.Same(retainedEntry, cache.Entries[newest]);
        Assert.Equal(visible, VisibilityFixture.ReadHiddenIds(fixture.CreateController(clock, newest)));
        Assert.Equal(257, fixture.ItemLookups);
        Assert.Equal(257, fixture.Checks);
    }

    private sealed class IsolatedSettingsCache : IDisposable
    {
        private readonly (Guid Id, object? Entry)[] original;

        public IsolatedSettingsCache()
        {
            var field = typeof(VelvetfinController).GetField("Cache", BindingFlags.NonPublic | BindingFlags.Static);
            Assert.NotNull(field);
            this.Entries = Assert.IsAssignableFrom<IDictionary>(field.GetValue(null));
            this.original = this.Entries.Keys.Cast<Guid>().Select(id => (id, this.Entries[id])).ToArray();
            this.Entries.Clear();
        }

        public IDictionary Entries { get; }

        public void Dispose()
        {
            this.Entries.Clear();
            foreach (var (id, entry) in this.original)
            {
                this.Entries.Add(id, entry);
            }
        }
    }
}
