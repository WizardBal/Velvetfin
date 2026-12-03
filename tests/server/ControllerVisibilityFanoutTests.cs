using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Data;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Api;
using Jellyfin.Plugin.Velvetfin.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class ControllerVisibilityFanoutTests
{
    private const int ActorCount = 4;
    private const int FullListSize = 5000;
    private const int ShortListSize = 20;
    private static readonly TimeSpan PhaseTimeout = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan DrainTimeout = TimeSpan.FromSeconds(30);

    [Fact(DisplayName = "S-05 different users enter visibility filtering concurrently")]
    public async Task DifferentUsersEnterVisibilityConcurrently()
    {
        using var scratch = new ServerTestDirectory("controller-parallel-users");
        using var pluginState = new PluginInstanceScope();
        using var fixture = new FanoutFixture(scratch.Folder.FullName, ShortListSize);

        await RunParallelUsersAsync(fixture);

        for (var actor = 0; actor < ActorCount; actor++)
        {
            Assert.Equal(ShortListSize, fixture.CheckCount(actor));
        }
    }

    [Fact(DisplayName = "S-05 parallel users receive all their own visible library IDs")]
    public async Task ParallelUsersReceiveTheirOrderedVisibleIds()
    {
        using var scratch = new ServerTestDirectory("controller-parallel-ownership");
        using var pluginState = new PluginInstanceScope();
        using var fixture = new FanoutFixture(scratch.Folder.FullName, ShortListSize);

        AssertOrderedResults(fixture, await RunParallelUsersAsync(fixture));
    }

    [Fact(DisplayName = "S-05 concurrent requests for one user share one computation")]
    public async Task ConcurrentRequestsForOneUserShareOneComputation()
    {
        using var scratch = new ServerTestDirectory("controller-parallel-coalescing");
        using var pluginState = new PluginInstanceScope();
        using var fixture = new FanoutFixture(scratch.Folder.FullName, FullListSize);
        using var publish = new ManualResetEventSlim();
        var beforePublication = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var duplicateEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var firstRequests = fixture.StartOwners(read =>
        {
            // The second user lookup is after Pending.Value and before the result enters Cache.
            if (read == 2)
            {
                beforePublication.SetResult();
                WaitForRelease(publish);
            }
        });
        var owners = Task.WhenAll(firstRequests);
        Task<string[]>? duplicate = null;
        try
        {
            await AssertPhaseAsync(fixture.AllActorsFiltering, "Each actor must enter visibility filtering while the others are held.");
            duplicate = fixture.StartRequest(0, read =>
            {
                if (read == 1)
                {
                    duplicateEntered.SetResult();
                }
            });
            await AssertPhaseAsync(duplicateEntered.Task, "The second request must enter before the first visibility checks are released.");
            fixture.ReleaseFilters();
            await AssertPhaseAsync(beforePublication.Task, "The first request must reach revalidation before publishing its cache entry.");

            var duplicateIds = await duplicate.WaitAsync(PhaseTimeout);
            Assert.False(firstRequests[0].IsCompleted);
            Assert.Equal(FullListSize, fixture.CheckCount(0));
            Assert.Equal(fixture.ExpectedIds(0), duplicateIds);
        }
        finally
        {
            fixture.ReleaseFilters();
            publish.Set();
            Task remaining = duplicate is null ? owners : Task.WhenAll(owners, duplicate);
            await remaining.WaitAsync(DrainTimeout);
        }

        AssertOrderedResults(fixture, await owners);
        for (var actor = 0; actor < ActorCount; actor++)
        {
            Assert.Equal(FullListSize, fixture.CheckCount(actor));
        }
    }

    private static async Task<string[][]> RunParallelUsersAsync(FanoutFixture fixture)
    {
        var owners = Task.WhenAll(fixture.StartOwners());
        try
        {
            await AssertPhaseAsync(fixture.AllActorsFiltering, "Each actor must enter visibility filtering while the others are held.");
        }
        finally
        {
            fixture.ReleaseFilters();
            await owners.WaitAsync(DrainTimeout);
        }

        return await owners;
    }

    private static async Task AssertPhaseAsync(Task phase, string message)
    {
        try
        {
            await phase.WaitAsync(PhaseTimeout);
        }
        catch (TimeoutException)
        {
            Assert.Fail(message);
        }
    }

    private static void AssertOrderedResults(FanoutFixture fixture, string[][] actual)
    {
        for (var actor = 0; actor < ActorCount; actor++)
        {
            Assert.Equal(fixture.ExpectedIds(actor), actual[actor]);
        }
    }

    private static void WaitForRelease(ManualResetEventSlim release)
    {
        if (!release.Wait(DrainTimeout))
        {
            throw new TimeoutException("The visibility request was not released.");
        }
    }

    private sealed class FanoutFixture : IDisposable
    {
        private readonly User[] actors = new User[ActorCount];
        private readonly int[] perActorChecks = new int[ActorCount];
        private readonly Dictionary<Guid, int> actorIndexes = new();
        private readonly Dictionary<Guid, CountedItem> items;
        private readonly ILibraryManager library;
        private readonly string[] configuredIds;
        private readonly TaskCompletionSource allActorsFiltering = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly ManualResetEventSlim release = new();
        private int enteredActors;

        public FanoutFixture(string root, int itemCount)
        {
            for (var actor = 0; actor < ActorCount; actor++)
            {
                var user = new User("parallel-" + actor, "auth", "reset") { Id = Guid.NewGuid() };
                user.SetPermission(PermissionKind.EnableAllFolders, true);
                this.actors[actor] = user;
                this.actorIndexes.Add(user.Id, actor);
            }

            var configuredItems = Enumerable.Range(0, itemCount)
                .Select(index => new CountedItem(index % (ActorCount + 1), this.CheckVisibility) { Id = Guid.NewGuid() })
                .ToArray();
            this.items = configuredItems.ToDictionary(item => item.Id);
            this.configuredIds = configuredItems.Select(item => item.Id.ToString("N")).ToArray();
            this.library = ServiceProxy.Create<ILibraryManager>(this);
            var plugin = new Plugin(new FakePaths(root, root), new FakeXml());
            plugin.UpdateConfiguration(new PluginConfiguration { DefaultHiddenLibraries = string.Join(',', this.configuredIds) });
        }

        public Task AllActorsFiltering => this.allActorsFiltering.Task;

        public BaseItem? GetItemById(Guid id) => this.items.GetValueOrDefault(id);

        public int CheckCount(int actor) => Volatile.Read(ref this.perActorChecks[actor]);

        public string[] ExpectedIds(int actor) => this.configuredIds.Where((_, index) => index % (ActorCount + 1) != actor).ToArray();

        public Task<string[]>[] StartOwners(Action<int>? firstOwnerLookup = null) => Enumerable.Range(0, ActorCount)
            .Select(actor => this.StartRequest(actor, actor == 0 ? firstOwnerLookup : null)).ToArray();

        public Task<string[]> StartRequest(int actor, Action<int>? onLookup) => Task.Factory.StartNew(
            () => this.Read(this.actors[actor], onLookup), CancellationToken.None,
            TaskCreationOptions.LongRunning, TaskScheduler.Default);

        public void ReleaseFilters() => this.release.Set();

        public void Dispose() => this.release.Dispose();

        private string[] Read(User actor, Action<int>? onLookup)
        {
            var userService = ServiceProxy.Create<IUserManager>(new UserLookup(actor, onLookup));
            var controller = new VelvetfinController(userService, this.library)
            {
                ControllerContext = new ControllerContext
                {
                    HttpContext = new DefaultHttpContext
                    {
                        User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", actor.Id.ToString())], "test")),
                    },
                },
            };
            var response = AuthenticatedSettingsControllerFixture.ReadSettingsResponse(controller.GetSettings());
            return response.GetProperty("defaultHidden")
                .EnumerateArray().Select(value => value.GetString()!).ToArray();
        }

        private bool CheckVisibility(int deniedActor, User user)
        {
            var actor = this.actorIndexes[user.Id];
            if (Interlocked.Increment(ref this.perActorChecks[actor]) == 1)
            {
                if (Interlocked.Increment(ref this.enteredActors) == ActorCount)
                {
                    this.allActorsFiltering.SetResult();
                }

                WaitForRelease(this.release);
            }

            return actor != deniedActor;
        }
    }

    private sealed class CountedItem(int deniedActor, Func<int, User, bool> check) : BaseItem
    {
        public override bool IsVisibleStandalone(User user) => check(deniedActor, user);
    }

    private sealed class UserLookup(User user, Action<int>? onLookup)
    {
        private int reads;

        public User? GetUserById(Guid id)
        {
            onLookup?.Invoke(++this.reads);
            return id == user.Id ? user : null;
        }
    }
}
