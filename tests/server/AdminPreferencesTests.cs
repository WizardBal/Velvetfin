// SPDX-License-Identifier: GPL-3.0-only

using System.Net;
using System.Reflection;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Api;
using Jellyfin.Plugin.Velvetfin.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class AdminPreferencesTests
{
    [Fact(DisplayName = "P-6 admin controller declares elevation policy and no-store route contract")]
    public void ControllerContractRequiresElevationAndNoStore()
    {
        var type = typeof(AdminPreferencesController);
        Assert.True(type.IsSealed);
        Assert.IsAssignableFrom<ControllerBase>(Activator.CreateInstance(type));
        Assert.NotNull(type.GetCustomAttribute<ApiControllerAttribute>());

        var authorize = Assert.Single(type.GetCustomAttributes<AuthorizeAttribute>(inherit: true));
        Assert.Equal("RequiresElevation", authorize.Policy);

        var route = Assert.Single(type.GetCustomAttributes<RouteAttribute>(inherit: true));
        Assert.Equal("Velvetfin/Admin", route.Template);

        var ctor = type.GetConstructor([typeof(IUserManager), typeof(ILibraryManager)]);
        Assert.NotNull(ctor);

        var method = type.GetMethod(nameof(AdminPreferencesController.GetUserSettings));
        Assert.NotNull(method);
        var httpGet = Assert.Single(method!.GetCustomAttributes<HttpGetAttribute>(inherit: true));
        Assert.Equal("UserSettings", httpGet.Template);
        var produces = Assert.Single(method.GetCustomAttributes<ProducesAttribute>(inherit: true));
        Assert.Contains("application/json", produces.ContentTypes);
        var cache = Assert.Single(method.GetCustomAttributes<ResponseCacheAttribute>(inherit: true));
        Assert.True(cache.NoStore);
        Assert.Equal(ResponseCacheLocation.None, cache.Location);
    }

    [Fact(DisplayName = "P-6 missing plugin returns 404 before reading configuration or users")]
    public void MissingPluginReturnsNotFound()
    {
        using var pluginState = new PluginInstanceScope();
        pluginState.Clear();

        var controller = new AdminPreferencesController();
        Assert.IsType<NotFoundResult>(controller.GetUserSettings(Guid.NewGuid()));
    }

    [Fact(DisplayName = "P-6 missing configuration or services fail closed with 503")]
    public void UnavailableServicesOrConfigurationReturnServiceUnavailable()
    {
        using var scratch = new ServerTestDirectory("admin-prefs-unavailable");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);

        var withoutUsers = new AdminPreferencesController(null, fixture.Library) { ControllerContext = ContextFor(fixture.Admin.Id) };
        var withoutLibrary = new AdminPreferencesController(fixture.Users, null) { ControllerContext = ContextFor(fixture.Admin.Id) };
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(withoutUsers.GetUserSettings(fixture.Grandma.Id)).StatusCode);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(withoutLibrary.GetUserSettings(fixture.Grandma.Id)).StatusCode);

        var unreadableXml = new FailingSettingsXml { FileReadFailure = new IOException("disk offline") };
        _ = new Plugin(new FakePaths(scratch.Folder.FullName, scratch.Folder.FullName), unreadableXml);
        Assert.False(Plugin.Instance!.ConfigurationAvailable);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(fixture.ControllerFor(fixture.Admin.Id).GetUserSettings(fixture.Grandma.Id)).StatusCode);
    }

    [Fact(DisplayName = "P-6 unauthenticated or non-admin callers receive 403 even for empty or unknown target user ids")]
    public void NonAdminOrUnknownCallersAreForbidden()
    {
        using var scratch = new ServerTestDirectory("admin-prefs-forbid");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);

        var noContext = new AdminPreferencesController(fixture.Users, fixture.Library);
        var anonymous = new AdminPreferencesController(fixture.Users, fixture.Library) { ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() } };
        var malformed = new AdminPreferencesController(fixture.Users, fixture.Library)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", "not-a-guid")], "test")),
                },
            },
        };
        var deletedCaller = fixture.ControllerFor(Guid.NewGuid());
        var viewerController = fixture.ControllerFor(fixture.Viewer.Id);
        var downloaderController = fixture.ControllerFor(fixture.Downloader.Id);

        Assert.IsType<ForbidResult>(noContext.GetUserSettings(fixture.Grandma.Id));
        Assert.IsType<ForbidResult>(anonymous.GetUserSettings(fixture.Grandma.Id));
        Assert.IsType<ForbidResult>(malformed.GetUserSettings(fixture.Grandma.Id));
        Assert.IsType<ForbidResult>(deletedCaller.GetUserSettings(fixture.Grandma.Id));
        Assert.IsType<ForbidResult>(viewerController.GetUserSettings(fixture.Grandma.Id));
        Assert.IsType<ForbidResult>(downloaderController.GetUserSettings(fixture.Grandma.Id));
        Assert.IsType<ForbidResult>(viewerController.GetUserSettings(Guid.Empty));
        Assert.IsType<ForbidResult>(viewerController.GetUserSettings(Guid.NewGuid()));
    }

    [Fact(DisplayName = "P-6 admin requests validate target userId and compute defaultHidden for target user visibility only")]
    public void AdminReceivesTargetDefaultHiddenLibrariesEvaluatedAgainstTargetUser()
    {
        using var scratch = new ServerTestDirectory("admin-prefs-target");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);

        var adminOnly = fixture.AddItem(user => user.Id == fixture.Admin.Id);
        var anime = fixture.AddItem(user => user.Id == fixture.Admin.Id || user.Id == fixture.Grandma.Id);
        var movies = fixture.AddItem(_ => true);
        _ = movies;

        fixture.Owner.UpdateConfiguration(new PluginConfiguration
        {
            DefaultHiddenLibraries = $"{adminOnly.HiddenId}, {{{anime.Id:D}}}, ({anime.Id:D}), {anime.Id.ToString("N").ToUpperInvariant()}, not-a-guid, {Guid.NewGuid():N}",
        });

        var adminController = fixture.ControllerFor(fixture.Admin.Id);
        Assert.IsType<BadRequestResult>(adminController.GetUserSettings(Guid.Empty));
        Assert.IsType<NotFoundResult>(adminController.GetUserSettings(Guid.NewGuid()));

        var response = Assert.IsType<ContentResult>(adminController.GetUserSettings(fixture.Grandma.Id));
        Assert.StartsWith("application/json", response.ContentType);
        Assert.Equal("nosniff", adminController.Response.Headers["X-Content-Type-Options"].ToString());

        using var json = JsonDocument.Parse(response.Content!);
        var hidden = json.RootElement.GetProperty("defaultHidden").EnumerateArray().Select(e => e.GetString()!).ToArray();
        Assert.Equal([anime.Id.ToString("N")], hidden);

        Assert.Equal([fixture.Grandma.Id], adminOnly.CheckedUsers);
        Assert.Equal([fixture.Grandma.Id], anime.CheckedUsers);
        Assert.DoesNotContain(fixture.Admin.Id, adminOnly.CheckedUsers);
        Assert.DoesNotContain(fixture.Admin.Id, anime.CheckedUsers);

        fixture.Owner.UpdateConfiguration(new PluginConfiguration { DefaultHiddenLibraries = string.Empty });
        var emptyResponse = Assert.IsType<ContentResult>(adminController.GetUserSettings(fixture.Grandma.Id));
        using var emptyJson = JsonDocument.Parse(emptyResponse.Content!);
        Assert.Empty(emptyJson.RootElement.GetProperty("defaultHidden").EnumerateArray());

        fixture.Owner.Configuration.DefaultHiddenLibraries = null!;
        var nullResponse = Assert.IsType<ContentResult>(adminController.GetUserSettings(fixture.Grandma.Id));
        using var nullJson = JsonDocument.Parse(nullResponse.Content!);
        Assert.Empty(nullJson.RootElement.GetProperty("defaultHidden").EnumerateArray());
    }

    [Fact(DisplayName = "P-6 HTTP endpoint enforces RequiresElevation policy, query binding, no-store header, and target JSON payload")]
    public async Task HttpEndpointEnforcesElevationPolicyAndReturnsTargetSettings()
    {
        using var scratch = new ServerTestDirectory("admin-prefs-http");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);

        var adminOnly = fixture.AddItem(user => user.Id == fixture.Admin.Id);
        var anime = fixture.AddItem(user => user.Id == fixture.Grandma.Id);
        fixture.Owner.UpdateConfiguration(new PluginConfiguration
        {
            DefaultHiddenLibraries = $"{adminOnly.HiddenId},{anime.HiddenId}",
        });

        await using var host = await ElevationHost.StartAsync(fixture.Users, fixture.Library);

        using var anonymous = await host.Client.GetAsync($"/Velvetfin/Admin/UserSettings?userId={fixture.Grandma.Id:N}");
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);

        using var nonAdmin = await host.SendAsync($"/Velvetfin/Admin/UserSettings?userId={fixture.Grandma.Id:N}", fixture.Viewer.Id);
        Assert.Equal(HttpStatusCode.Forbidden, nonAdmin.StatusCode);

        using var missingQuery = await host.SendAsync("/Velvetfin/Admin/UserSettings", fixture.Admin.Id);
        Assert.Equal(HttpStatusCode.BadRequest, missingQuery.StatusCode);

        using var emptyQuery = await host.SendAsync($"/Velvetfin/Admin/UserSettings?userId={Guid.Empty:N}", fixture.Admin.Id);
        Assert.Equal(HttpStatusCode.BadRequest, emptyQuery.StatusCode);

        using var missingTarget = await host.SendAsync($"/Velvetfin/Admin/UserSettings?userId={Guid.NewGuid():N}", fixture.Admin.Id);
        Assert.Equal(HttpStatusCode.NotFound, missingTarget.StatusCode);

        using var ok = await host.SendAsync($"/Velvetfin/Admin/UserSettings?userId={fixture.Grandma.Id:N}", fixture.Admin.Id);
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal("application/json", ok.Content.Headers.ContentType?.MediaType);
        Assert.True(ok.Headers.CacheControl?.NoStore);

        using var doc = JsonDocument.Parse(await ok.Content.ReadAsStringAsync());
        var hidden = doc.RootElement.GetProperty("defaultHidden").EnumerateArray().Select(e => e.GetString()!).ToArray();
        Assert.Equal([anime.HiddenId], hidden);
    }

    private static ControllerContext ContextFor(Guid actorId) => new()
    {
        HttpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", actorId.ToString())], "test")),
        },
    };

    private sealed class Fixture
    {
        private readonly Dictionary<Guid, VisibilityItem> items = new();
        private readonly Dictionary<Guid, User> userMap = new();

        public Fixture(string root)
        {
            this.Owner = new Plugin(new FakePaths(root, root), new FakeXml());
            this.Admin = new User("admin", "auth", "reset") { Id = Guid.NewGuid() };
            this.Admin.SetPermission(PermissionKind.IsAdministrator, true);
            this.Grandma = new User("grandma", "auth", "reset") { Id = Guid.NewGuid() };
            this.Viewer = new User("viewer", "auth", "reset") { Id = Guid.NewGuid() };
            this.Viewer.SetPermission(PermissionKind.IsAdministrator, false);
            this.Downloader = new User("downloader", "auth", "reset") { Id = Guid.NewGuid() };
            this.Downloader.SetPermission(PermissionKind.EnableContentDownloading, true);

            this.userMap[this.Admin.Id] = this.Admin;
            this.userMap[this.Grandma.Id] = this.Grandma;
            this.userMap[this.Viewer.Id] = this.Viewer;
            this.userMap[this.Downloader.Id] = this.Downloader;

            this.Users = ServiceProxy.Create<IUserManager>(this);
            this.Library = ServiceProxy.Create<ILibraryManager>(this);
        }

        public Plugin Owner { get; }
        public User Admin { get; }
        public User Grandma { get; }
        public User Viewer { get; }
        public User Downloader { get; }
        public IUserManager Users { get; }
        public ILibraryManager Library { get; }

        public AdminPreferencesController ControllerFor(Guid actorId) =>
            new(this.Users, this.Library) { ControllerContext = ContextFor(actorId) };

        public VisibilityItem AddItem(Func<User, bool> checkVisibility)
        {
            var item = new VisibilityItem(checkVisibility) { Id = Guid.NewGuid() };
            this.items.Add(item.Id, item);
            return item;
        }

        public User? GetUserById(Guid id) => this.userMap.GetValueOrDefault(id);

        public BaseItem? GetItemById(Guid id) => this.items.GetValueOrDefault(id);
    }

    private sealed class VisibilityItem(Func<User, bool> checkVisibility) : BaseItem
    {
        public List<Guid> CheckedUsers { get; } = [];
        public string HiddenId => this.Id.ToString("N");

        public override bool IsVisibleStandalone(User user)
        {
            this.CheckedUsers.Add(user.Id);
            return checkVisibility(user);
        }
    }

    private sealed class ElevationHost : IAsyncDisposable
    {
        private readonly WebApplication app;

        private ElevationHost(WebApplication app)
        {
            this.app = app;
            this.Client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false })
            {
                BaseAddress = new Uri(app.Urls.Single()),
            };
        }

        public HttpClient Client { get; }

        public Task<HttpResponseMessage> SendAsync(string path, Guid actorId)
        {
            var request = new HttpRequestMessage(HttpMethod.Get, path);
            request.Headers.Add("X-Fake-User", actorId.ToString());
            return this.Client.SendAsync(request);
        }

        public static async Task<ElevationHost> StartAsync(IUserManager users, ILibraryManager library)
        {
            var builder = WebApplication.CreateBuilder();
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            builder.Logging.SetMinimumLevel(LogLevel.Warning);
            builder.Services.AddSingleton(users);
            builder.Services.AddSingleton(library);
            builder.Services.AddControllers().AddApplicationPart(typeof(Plugin).Assembly);
            builder.Services.AddAuthentication("Fake").AddScheme<AuthenticationSchemeOptions, FakeAuth>("Fake", _ => { });
            builder.Services.AddAuthorizationBuilder().AddPolicy("RequiresElevation", policy =>
                policy.RequireAuthenticatedUser().RequireAssertion(context =>
                {
                    var claim = context.User.FindFirst("Jellyfin-UserId")?.Value;
                    if (!Guid.TryParse(claim, out var actorId))
                    {
                        return false;
                    }

                    var user = users.GetUserById(actorId);
                    return user is not null && user.Permissions.Any(p => p.Kind == PermissionKind.IsAdministrator && p.Value);
                }));

            var app = builder.Build();
            app.UseRouting();
            app.UseAuthentication();
            app.UseAuthorization();
            app.MapControllers();
            await app.StartAsync();
            return new ElevationHost(app);
        }

        public async ValueTask DisposeAsync()
        {
            this.Client.Dispose();
            await this.app.StopAsync();
            await this.app.DisposeAsync();
        }
    }

    private sealed class FakeAuth(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!this.Request.Headers.TryGetValue("X-Fake-User", out var user))
            {
                return Task.FromResult(AuthenticateResult.NoResult());
            }

            var identity = new ClaimsIdentity([new Claim(ClaimTypes.Name, "tester"), new Claim("Jellyfin-UserId", user.ToString())], "Fake");
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), "Fake")));
        }
    }
}
