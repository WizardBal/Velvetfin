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
public sealed class ControllerVisibilityOwnershipTests
{
    [Fact(DisplayName = "private settings fail closed without user and library context")]
    public void PrivateSettingsWithoutServicesAreUnavailable()
    {
        using var scratch = new ServerTestDirectory("private-settings-no-services");
        using var pluginState = new PluginInstanceScope();
        var root = scratch.Folder.FullName;
        var plugin = new Plugin(new FakePaths(root, root), new FakeXml());
        plugin.UpdateConfiguration(new PluginConfiguration
        {
            HeroTag = null!,
            HeroCollection = null!,
            DefaultHiddenLibraries = null!,
            EnglishLogos = false,
        });

        Assert.True(plugin.ConfigurationAvailable);
        AssertUnavailable(new VelvetfinController().GetSettings());
    }

    [Fact(DisplayName = "S-05 failed visibility computation is retried instead of poisoning the cache")]
    public void FailedComputationIsRetried()
    {
        using var scratch = new ServerTestDirectory("controller-visibility-retry");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);
        var item = fixture.AddItem(_ => true);
        fixture.Owner.Configuration.DefaultHiddenLibraries = item.HiddenId;
        var failure = new InvalidOperationException("Injected library failure");
        fixture.NextLookupFailure = failure;

        Assert.Same(failure, Assert.Throws<InvalidOperationException>(() => fixture.Controller.GetSettings()));
        Assert.Equal(1, fixture.ItemLookups);
        Assert.Equal(0, item.Checks);

        object? recovered = null;
        Assert.Null(Record.Exception(() => { recovered = fixture.Controller.GetSettings(); }));
        Assert.NotNull(recovered);
        Assert.Equal(new[] { item.HiddenId }, HiddenIds(ReadWire(recovered)));
        Assert.Equal(2, fixture.ItemLookups);
        Assert.Equal(1, item.Checks);
    }

    [Fact(DisplayName = "S-05 policy change during filtering discards old visibility and recomputes")]
    public async Task PolicyRevocationDiscardsInFlightVisibility()
    {
        using var scratch = new ServerTestDirectory("controller-visibility-revocation");
        using var pluginState = new PluginInstanceScope();
        using var resume = new ManualResetEventSlim();
        var fixture = new Fixture(scratch.Folder.FullName);
        fixture.Actor.SetPermission(PermissionKind.EnableAllFolders, true);
        var entered = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var item = fixture.AddItem(actor =>
        {
            var allowed = actor.HasPermission(PermissionKind.EnableAllFolders);
            if (entered.TrySetResult(allowed) && !resume.Wait(TimeSpan.FromSeconds(15)))
            {
                throw new TimeoutException("The paused permission check was not released.");
            }

            return allowed;
        });
        fixture.Owner.Configuration.DefaultHiddenLibraries = item.HiddenId;

        var request = Task.Factory.StartNew(fixture.Controller.GetSettings, CancellationToken.None,
            TaskCreationOptions.LongRunning, TaskScheduler.Default);
        object response;
        try
        {
            var phase = await Task.WhenAny(entered.Task, request).WaitAsync(TimeSpan.FromSeconds(10));
            Assert.Same(entered.Task, phase);
            Assert.True(await entered.Task);
            fixture.Actor.SetPermission(PermissionKind.EnableAllFolders, false);
        }
        finally
        {
            resume.Set();
            response = await request.WaitAsync(TimeSpan.FromSeconds(15));
        }

        Assert.Empty(HiddenIds(ReadWire(response)));
        Assert.Equal(2, item.Checks);
        Assert.Equal(2, fixture.ItemLookups);
    }

    [Fact(DisplayName = "S-05 repeated policy changes return unavailable instead of empty hidden defaults, then recover")]
    public void RepeatedPolicyChangesReturnUnavailableAndRecover()
    {
        using var scratch = new ServerTestDirectory("controller-visibility-churn");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);
        fixture.Actor.SetPermission(PermissionKind.EnableAllFolders, true);
        var changing = true;
        var item = fixture.AddItem(actor =>
        {
            if (changing)
            {
                actor.SetPermission(PermissionKind.EnableAllFolders, !actor.HasPermission(PermissionKind.EnableAllFolders));
            }

            return true;
        });
        fixture.Owner.Configuration.DefaultHiddenLibraries = item.HiddenId;

        AssertUnavailable(fixture.Controller.GetSettings());
        Assert.Equal(3, item.Checks);
        Assert.Equal(3, fixture.ItemLookups);

        changing = false;
        Assert.Equal(new[] { item.HiddenId }, HiddenIds(ReadWire(fixture.Controller.GetSettings())));
        Assert.Equal(4, item.Checks);
        Assert.Equal(4, fixture.ItemLookups);
    }

    [Fact(DisplayName = "S-05 an in-place configuration change cannot publish the earlier library list")]
    public void InPlaceConfigurationChangesDiscardTheOldList()
    {
        using var scratch = new ServerTestDirectory("controller-visibility-in-place");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);
        var configuration = fixture.Owner.Configuration;
        var replacement = fixture.AddItem(_ => true);
        var old = fixture.AddItem(_ =>
        {
            configuration.DefaultHiddenLibraries = replacement.HiddenId;
            return true;
        });
        configuration.DefaultHiddenLibraries = old.HiddenId;

        var wire = ReadWire(fixture.Controller.GetSettings());

        Assert.Same(configuration, fixture.Owner.Configuration);
        Assert.Equal(new[] { replacement.HiddenId }, HiddenIds(wire));
        Assert.Equal(1, old.Checks);
        Assert.Equal(1, replacement.Checks);
        Assert.Equal(2, fixture.ItemLookups);
    }

    [Fact(DisplayName = "S-05 configuration replacement returns fields from the same validated snapshot")]
    public void ConfigurationReplacementReturnsOneValidatedSnapshot()
    {
        using var scratch = new ServerTestDirectory("controller-visibility-config-owner");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);
        var replacement = fixture.AddItem(_ => true);
        var latest = new PluginConfiguration
        {
            HeroCollection = "new collection",
            HeroTag = "new tag",
            DefaultHiddenLibraries = replacement.HiddenId,
        };
        var old = fixture.AddItem(_ =>
        {
            fixture.Owner.UpdateConfiguration(latest);
            return true;
        });
        var previous = new PluginConfiguration
        {
            HeroCollection = "old collection",
            HeroTag = "old tag",
            DefaultHiddenLibraries = old.HiddenId,
        };
        fixture.Owner.UpdateConfiguration(previous);

        var wire = ReadWire(fixture.Controller.GetSettings());

        Assert.Same(latest, fixture.Owner.Configuration);
        Assert.Equal("new collection", wire.GetProperty("heroCollection").GetString());
        Assert.Equal("new tag", wire.GetProperty("heroTag").GetString());
        Assert.Equal(new[] { replacement.HiddenId }, HiddenIds(wire));
        Assert.Equal(1, old.Checks);
        Assert.Equal(1, replacement.Checks);
        Assert.Equal(2, fixture.ItemLookups);
    }

    [Fact(DisplayName = "S-05 a user deleted during filtering receives unavailable, not empty hidden defaults")]
    public void DeletedUserCannotReceiveTheOldResult()
    {
        using var scratch = new ServerTestDirectory("controller-visibility-deleted-user");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);
        var item = fixture.AddItem(_ =>
        {
            fixture.ActorRemoved = true;
            return true;
        });
        fixture.Owner.Configuration.DefaultHiddenLibraries = item.HiddenId;

        AssertUnavailable(fixture.Controller.GetSettings());

        Assert.True(fixture.ActorRemoved);
        Assert.Equal(new[] { fixture.Actor.Id, fixture.Actor.Id }, fixture.ActorLookups);
        Assert.Equal(1, item.Checks);
        Assert.Equal(1, fixture.ItemLookups);
    }

    [Fact(DisplayName = "S-05 a replacement plugin instance cannot receive a previous instance's result")]
    public void ReplacementPluginCannotReceiveTheOldResult()
    {
        using var scratch = new ServerTestDirectory("controller-visibility-replaced-owner");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);
        Plugin? replacement = null;
        var item = fixture.AddItem(_ =>
        {
            var directory = scratch.Folder.CreateSubdirectory("replacement");
            replacement = new Plugin(new FakePaths(directory.FullName, directory.FullName), new FakeXml());
            return true;
        });
        fixture.Owner.Configuration.DefaultHiddenLibraries = item.HiddenId;

        AssertUnavailable(fixture.Controller.GetSettings());

        Assert.NotNull(replacement);
        Assert.NotSame(fixture.Owner, replacement);
        Assert.Same(replacement, Plugin.Instance);
        Assert.Equal(1, item.Checks);
        Assert.Equal(1, fixture.ItemLookups);
    }

    private static void AssertUnavailable(object response) =>
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(response).StatusCode);

    private static JsonElement ReadWire(object response) =>
        AuthenticatedSettingsControllerFixture.ReadSettingsResponse(response);

    private static string[] HiddenIds(JsonElement wire) => wire.GetProperty("defaultHidden")
        .EnumerateArray().Select(value => value.GetString()!).ToArray();

    private sealed class Fixture
    {
        private readonly Dictionary<Guid, VisibilityItem> items = new();

        public Fixture(string root)
        {
            this.Owner = new Plugin(new FakePaths(root, root), new FakeXml());
            this.Controller = new VelvetfinController(ServiceProxy.Create<IUserManager>(this), ServiceProxy.Create<ILibraryManager>(this))
            {
                ControllerContext = new ControllerContext
                {
                    HttpContext = new DefaultHttpContext
                    {
                        User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", this.Actor.Id.ToString())], "test")),
                    },
                },
            };
        }

        public Plugin Owner { get; }

        public User Actor { get; } = new("visibility-actor", "auth", "reset") { Id = Guid.NewGuid() };

        public VelvetfinController Controller { get; }

        public bool ActorRemoved { get; set; }

        public List<Guid> ActorLookups { get; } = [];

        public int ItemLookups { get; private set; }

        public InvalidOperationException? NextLookupFailure { get; set; }

        public VisibilityItem AddItem(Func<User, bool> checkVisibility)
        {
            var item = new VisibilityItem(checkVisibility) { Id = Guid.NewGuid() };
            this.items.Add(item.Id, item);
            return item;
        }

        public User? GetUserById(Guid id)
        {
            this.ActorLookups.Add(id);
            return !this.ActorRemoved && id == this.Actor.Id ? this.Actor : null;
        }

        public BaseItem? GetItemById(Guid id)
        {
            this.ItemLookups++;
            if (this.NextLookupFailure is { } failure)
            {
                this.NextLookupFailure = null;
                throw failure;
            }

            return this.items.GetValueOrDefault(id);
        }
    }

    private sealed class VisibilityItem(Func<User, bool> checkVisibility) : BaseItem
    {
        public int Checks { get; private set; }

        public string HiddenId => this.Id.ToString("N");

        public override bool IsVisibleStandalone(User user)
        {
            this.Checks++;
            return checkVisibility(user);
        }
    }
}
