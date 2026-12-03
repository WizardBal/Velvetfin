using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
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
public sealed partial class SettingsAccessTests
{
    [Fact(DisplayName = "VF-0018 settings can query the authenticated user's access")]
    public void ExposesTheTypedAccessConstructor()
    {
        Assert.NotNull(typeof(VelvetfinController).GetConstructor([typeof(IUserManager), typeof(ILibraryManager)]));
    }

    [Fact(DisplayName = "VF-0018 inaccessible default-hidden library IDs are omitted")]
    public void OmitsInaccessibleDefaultHiddenLibraries()
    {
        using var scratch = new ServerTestDirectory("settings-access-filtering");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);

        var wire = ReadWire(fixture.Controller);

        Assert.Equal(fixture.ExpectedHidden, HiddenIds(wire));
        fixture.AssertFilteringPasses(fixture.Reader);
    }

    [Fact(DisplayName = "VF-0018 VF-0350 repeated settings reads reuse the filtered five-minute cache")]
    public void RepeatedReadsReuseTheFilteredCache()
    {
        using var scratch = new ServerTestDirectory("settings-access-cache");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);

        var first = ReadWire(fixture.Controller);
        Assert.Equal(fixture.ExpectedHidden, HiddenIds(first));
        fixture.AssertFilteringPasses(fixture.Reader);

        var second = ReadWire(fixture.Controller);

        Assert.True(JsonElement.DeepEquals(first, second));
        Assert.Equal(new[] { fixture.Reader.Id, fixture.Reader.Id, fixture.Reader.Id }, fixture.UserLookups);
        fixture.AssertFilteringPasses(fixture.Reader);
    }

    private static JsonElement ReadWire(VelvetfinController controller) =>
        AuthenticatedSettingsControllerFixture.ReadSettingsResponse(controller.GetSettings());

    private static string?[] HiddenIds(JsonElement wire) =>
        wire.GetProperty("defaultHidden").EnumerateArray().Select(value => value.GetString()).ToArray();

    private sealed class Fixture
    {
        private readonly Dictionary<Guid, AccessItem> items;
        private readonly List<(Guid Item, User Actor)> visibilityChecks = [];

        public Fixture(string root, Func<User, bool>? readerPolicy = null, string? webDirectory = null)
        {
            var first = MakeItem("f0000000000000000000000000000001", this.Reader, readerPolicy);
            var inaccessible = MakeItem("60000000000000000000000000000002", this.Other);
            var last = MakeItem("10000000000000000000000000000003", this.Reader, readerPolicy);
            this.ConfiguredIds = [first.Id, inaccessible.Id, last.Id];
            this.ExpectedHidden = [first.Id.ToString("N"), last.Id.ToString("N")];
            this.OtherHidden = inaccessible.Id.ToString("N");
            this.items = new[] { first, inaccessible, last }.ToDictionary(item => item.Id);
            this.Owner = new Plugin(new FakePaths(root, webDirectory ?? root), new FakeXml());
            this.Owner.UpdateConfiguration(new PluginConfiguration
            {
                HeroTag = "visibility settings",
                DefaultHiddenLibraries = string.Join(',', this.ConfiguredIds.Select(id => id.ToString("N"))),
            });
            this.Users = ServiceProxy.Create<IUserManager>(this);
            this.Library = ServiceProxy.Create<ILibraryManager>(this);
            this.Controller = this.CreateController(this.Reader);
        }

        public User Reader { get; } = new("settings-reader", "auth", "reset") { Id = Guid.NewGuid() };
        public User Other { get; } = new("other-reader", "auth", "reset") { Id = Guid.NewGuid() };
        public IUserManager Users { get; }
        public ILibraryManager Library { get; }
        public Plugin Owner { get; }
        public VelvetfinController Controller { get; }
        public string[] ExpectedHidden { get; }
        public string OtherHidden { get; }
        public List<Guid> UserLookups { get; } = [];
        public List<Guid> ItemLookups { get; } = [];
        public bool ReaderExists { get; set; } = true;
        private Guid[] ConfiguredIds { get; }

        public VelvetfinController CreateController(User user, bool includeLibrary = true) =>
            AuthenticatedSettingsControllerFixture.Create(this.Users, includeLibrary ? this.Library : null, user.Id);

        public User? GetUserById(Guid id)
        {
            this.UserLookups.Add(id);
            return id == this.Reader.Id && this.ReaderExists ? this.Reader : id == this.Other.Id ? this.Other : null;
        }

        public BaseItem? GetItemById(Guid id)
        {
            this.ItemLookups.Add(id);
            return this.items.GetValueOrDefault(id);
        }

        public void AssertFilteringPasses(params User[] actors)
        {
            var expected = actors.SelectMany(actor => this.ConfiguredIds.Select(id => (Item: id, Actor: actor))).ToArray();
            Assert.Equal(expected.Select(check => check.Item), this.ItemLookups);
            Assert.Equal(this.ItemLookups, this.visibilityChecks.Select(check => check.Item));
            foreach (var (actual, planned) in this.visibilityChecks.Zip(expected))
            {
                Assert.Same(planned.Actor, actual.Actor);
            }
        }

        private AccessItem MakeItem(string id, User allowed, Func<User, bool>? policy = null) =>
            new(allowed, policy, (item, actor) => this.visibilityChecks.Add((item, actor))) { Id = Guid.ParseExact(id, "N") };
    }

    private sealed class AccessItem(User allowed, Func<User, bool>? policy, Action<Guid, User> record) : BaseItem
    {
        public override bool IsVisibleStandalone(User user)
        {
            record(this.Id, user);
            return user.Id == allowed.Id && (policy?.Invoke(user) ?? true);
        }
    }
}
