using System.Reflection;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Api;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed partial class ControllerVisibilityClockTests
{
    private static readonly DateTimeOffset Anchor = new(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);
    private static readonly ConstructorInfo ControllerConstructor = typeof(VelvetfinController).GetConstructor(
        BindingFlags.Instance | BindingFlags.NonPublic, null, [typeof(IUserManager), typeof(ILibraryManager), typeof(TimeProvider)], null)
        ?? throw new InvalidOperationException("The controller clock constructor was not found.");

    [Fact(DisplayName = "S-05 an earlier request reuses a later request's published computation")]
    public Task EarlierRequestReusesLaterPublication() => AssertSinglePublicationAsync(startWithExpiredEntry: false);

    [Fact(DisplayName = "S-05 cache publication between lookup and Pending registration avoids duplicate filtering")]
    public Task PublicationBeforePendingRegistrationAvoidsDuplicateFiltering() => AssertSinglePublicationAsync(startWithExpiredEntry: true);

    [Fact(DisplayName = "S-05 freshness rejects a future Checked value after clock rollback")]
    public void ClockRollbackRecomputesVisibility() => AssertFreshness(TimeSpan.FromTicks(-1), expectedChecks: 2);

    [Fact(DisplayName = "S-05 freshness reuses visibility just before five-minute expiry")]
    public void VisibilityRemainsCachedJustBeforeExpiry() => AssertFreshness(TimeSpan.FromMinutes(5) - TimeSpan.FromTicks(1), expectedChecks: 1);

    [Fact(DisplayName = "S-05 freshness recomputes visibility at exact five-minute expiry")]
    public void VisibilityRecomputesAtExpiry() => AssertFreshness(TimeSpan.FromMinutes(5), expectedChecks: 2);

    private static async Task AssertSinglePublicationAsync(bool startWithExpiredEntry)
    {
        using var scratch = new ServerTestDirectory("controller-publication");
        using var pluginState = new PluginInstanceScope();
        var fixture = new VisibilityFixture(scratch.Folder.FullName);
        var expected = new[] { fixture.HiddenId };
        if (startWithExpiredEntry)
        {
            Assert.Equal(expected, fixture.Read(new ScriptedTime(_ => Anchor)));
            Assert.Equal(1, fixture.Checks);
        }

        var before = fixture.Checks;
        var paused = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var resume = new ManualResetEventSlim();
        var publicationTime = startWithExpiredEntry ? Anchor.AddMinutes(6).AddSeconds(1) : Anchor.AddSeconds(1);
        var earlierClock = new ScriptedTime(call =>
        {
            // In the cold case the earlier request has not looked up Cache yet.
            // In the warm case it already holds the entry that is about to be replaced.
            if (call == (startWithExpiredEntry ? 2 : 1))
            {
                paused.SetResult();
                if (!resume.Wait(TimeSpan.FromSeconds(15)))
                {
                    throw new TimeoutException("The paused visibility request was not released.");
                }
            }

            return call == 1 && !startWithExpiredEntry ? Anchor : publicationTime;
        });

        var earlier = fixture.ReadOnWorker(earlierClock);
        Task<string[]>? later = null;
        string[] laterIds;
        try
        {
            var first = await Task.WhenAny(paused.Task, earlier).WaitAsync(TimeSpan.FromSeconds(10));
            Assert.Same(paused.Task, first);
            later = fixture.ReadOnWorker(new ScriptedTime(_ => publicationTime));
            laterIds = await later.WaitAsync(TimeSpan.FromSeconds(10));
        }
        finally
        {
            resume.Set();
            Task remaining = later is null ? earlier : Task.WhenAll(earlier, later);
            await remaining.WaitAsync(TimeSpan.FromSeconds(15));
        }

        Assert.Equal(expected, await earlier);
        Assert.Equal(expected, laterIds);
        Assert.Equal(before + 1, fixture.Checks);
    }

    private static void AssertFreshness(TimeSpan age, int expectedChecks)
    {
        using var scratch = new ServerTestDirectory("controller-freshness");
        using var pluginState = new PluginInstanceScope();
        var fixture = new VisibilityFixture(scratch.Folder.FullName);
        var expected = new[] { fixture.HiddenId };
        var later = Anchor.Add(age);

        Assert.Equal(expected, fixture.Read(new ScriptedTime(_ => Anchor)));
        Assert.Equal(1, fixture.Checks);
        Assert.Equal(expected, fixture.Read(new ScriptedTime(_ => later)));
        Assert.Equal(expectedChecks, fixture.Checks);
    }

    private sealed class VisibilityFixture
    {
        private readonly Dictionary<Guid, User> actors = [];
        private readonly CountedItem item = new() { Id = Guid.NewGuid() };
        private readonly IUserManager users;
        private readonly ILibraryManager library;
        private readonly Guid reader;
        private int itemLookups;

        public VisibilityFixture(string root)
        {
            this.Owner = new Plugin(new FakePaths(root, root), new FakeXml());
            this.Owner.Configuration.DefaultHiddenLibraries = this.HiddenId;
            this.users = ServiceProxy.Create<IUserManager>(this);
            this.library = ServiceProxy.Create<ILibraryManager>(this);
            this.reader = this.AddActor();
        }

        public Plugin Owner { get; }

        public string HiddenId => this.item.Id.ToString("N");

        public int Checks => this.item.Checks;

        public int ItemLookups => Volatile.Read(ref this.itemLookups);

        public bool ItemIsVisible { set => this.item.Visible = value; }

        public Guid? VisibleOnlyToActor { set => this.item.VisibleOnlyToActor = value; }

        public User? GetUserById(Guid id) => this.actors.GetValueOrDefault(id);

        public BaseItem? GetItemById(Guid id)
        {
            Interlocked.Increment(ref this.itemLookups);
            return id == this.item.Id ? this.item : null;
        }

        public Guid AddActor()
        {
            var actor = new User("cache-actor", "auth", "reset") { Id = Guid.NewGuid() };
            this.actors.Add(actor.Id, actor);
            return actor.Id;
        }

        public VelvetfinController CreateController(TimeProvider clock, Guid? actor = null)
        {
            var controller = (VelvetfinController)ControllerConstructor.Invoke([this.users, this.library, clock]);
            controller.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", (actor ?? this.reader).ToString())], "test")),
                },
            };
            return controller;
        }

        public string[] Read(TimeProvider clock) => ReadHiddenIds(this.CreateController(clock));

        public static string[] ReadHiddenIds(VelvetfinController controller)
        {
            var response = AuthenticatedSettingsControllerFixture.ReadSettingsResponse(controller.GetSettings());
            return response.GetProperty("defaultHidden")
                .EnumerateArray().Select(value => value.GetString()!).ToArray();
        }

        public Task<string[]> ReadOnWorker(TimeProvider clock) => Task.Factory.StartNew(
            () => this.Read(clock), CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
    }

    private sealed class CountedItem : BaseItem
    {
        private int checks;

        public int Checks => Volatile.Read(ref this.checks);

        public bool Visible { get; set; } = true;

        public Guid? VisibleOnlyToActor { get; set; }

        public override bool IsVisibleStandalone(User user)
        {
            Interlocked.Increment(ref this.checks);
            return this.Visible && (this.VisibleOnlyToActor is null || user.Id == this.VisibleOnlyToActor);
        }
    }

    private sealed class ScriptedTime(Func<int, DateTimeOffset> read) : TimeProvider
    {
        private int calls;

        public override DateTimeOffset GetUtcNow() => read(Interlocked.Increment(ref this.calls));
    }
}
