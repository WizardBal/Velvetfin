using System.Net;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Web;
using MediaBrowser.Common.Net;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Configuration;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class WebServiceRegistrationTests
{
    private const string RegistrationLog = "[Velvetfin] Adding web client middleware";
    private const string LocalNetwork = "198.51.100.0/24";
    private const string TrustedProxy = "::1";

    [Fact(DisplayName = "web mutation registration: resolved host settings and startup filter have expected lifetimes")]
    public void RegistersSingletonHostSettingsAndTransientStartupFilter()
    {
        using var fixture = new RegistrationFixture(registerTypedPolicy: false);
        var host = Assert.Single(fixture.Registrations, service => service.ServiceType == typeof(HostSettings));
        var filter = Assert.Single(fixture.Registrations, service => service.ServiceType == typeof(IStartupFilter));

        Assert.Equal(ServiceLifetime.Singleton, host.Lifetime);
        Assert.Equal(ServiceLifetime.Transient, filter.Lifetime);
        Assert.Equal(typeof(VelvetfinStartupFilter), filter.ImplementationType);
        var resolved = fixture.Settings;
        Assert.True(resolved.Resolved);
        Assert.Equal("/mutation", resolved.BaseUrl);
        Assert.False(resolved.RedirectsToHttps);
        Assert.True(resolved.EnableRemoteAccess);
        Assert.Empty(resolved.LocalNetworkSubnets);
        Assert.Empty(resolved.KnownProxies);
        Assert.Same(resolved, fixture.Settings);
        var first = Assert.IsType<VelvetfinStartupFilter>(fixture.Provider.GetRequiredService<IStartupFilter>());
        var second = Assert.IsType<VelvetfinStartupFilter>(fixture.Provider.GetRequiredService<IStartupFilter>());
        Assert.NotSame(first, second);
        Assert.Equal("network", Assert.Single(fixture.Reflective.Keys));
        Assert.Empty(fixture.Source.Keys);
    }

    [Fact(DisplayName = "registered native policy wins over the host fallback and copies the LAN settings")]
    public void RegisteredPolicyUsesNativeNetworkAndCopiesItsLists()
    {
        using var fixture = new RegistrationFixture();
        var settings = fixture.Settings;
        AssertTypedSettings(settings, "/typed", redirects: true);
        Assert.NotSame(fixture.Network.LocalNetworkSubnets, settings.LocalNetworkSubnets);
        Assert.NotSame(fixture.Network.KnownProxies, settings.KnownProxies);

        fixture.Network.LocalNetworkSubnets[0] = "192.0.2.0/24";
        fixture.Network.KnownProxies[0] = "203.0.113.3";

        AssertTypedSettings(settings, "/typed", redirects: true);
        Assert.True(settings.AllowsRequest(FromPeer("198.51.100.10")));
        Assert.False(settings.AllowsRequest(FromPeer("203.0.113.3")));
        Assert.True(settings.IsKnownProxy(IPAddress.IPv6Loopback));
        Assert.False(settings.IsKnownProxy(IPAddress.Parse("203.0.113.3")));
        fixture.AssertTypedReads(1);
    }

    [Fact(DisplayName = "registered native policy refreshes without reusing the initial HTTPS setting")]
    public void RegisteredPolicyRefreshesLiveHttpsSetting()
    {
        using var fixture = new RegistrationFixture();
        var initial = fixture.Settings;
        AssertTypedSettings(initial, "/typed", redirects: true);
        fixture.Network.RequireHttps = false;

        var refreshed = initial.CurrentNetworkPolicy();

        Assert.NotSame(initial, refreshed);
        AssertTypedSettings(refreshed, "/typed", redirects: false);
        Assert.True(initial.RedirectsToHttps);
        fixture.AssertTypedReads(2);
    }

    [Fact(DisplayName = "M-8 a registered policy I/O failure steps aside without reusing reflective settings")]
    public void RegisteredPolicyIoFailureLeavesNativeInControl()
    {
        using var fixture = new RegistrationFixture();
        var initial = fixture.Settings;
        AssertTypedSettings(initial, "/typed", redirects: true);
        var failure = new IOException("registered network configuration unavailable");
        fixture.Source.Failure = failure;

        var unavailable = initial.CurrentNetworkPolicy();

        AssertUnresolved(unavailable);
        fixture.AssertTypedReads(2);
        var manager = fixture.Provider.GetRequiredService<IServerConfigurationManager>();
        Assert.Same(failure, Assert.Throws<IOException>(() => manager.GetNetworkConfiguration()));
        fixture.AssertTypedReads(3);
    }

    [Fact(DisplayName = "M-8 registered policy rereads the current settings after I/O recovery")]
    public void RegisteredPolicyReadsLatestConfigurationAfterIoRecovery()
    {
        using var fixture = new RegistrationFixture();
        var initial = fixture.Settings;
        AssertTypedSettings(initial, "/typed", redirects: true);
        fixture.Source.Failure = new IOException("registered network configuration unavailable");
        AssertUnresolved(initial.CurrentNetworkPolicy());
        fixture.Source.Failure = null;
        fixture.Network.BaseUrl = "/typed-recovered";
        fixture.Network.RequireHttps = false;

        var recovered = initial.CurrentNetworkPolicy();

        AssertTypedSettings(recovered, "/typed-recovered", redirects: false);
        AssertTypedSettings(initial, "/typed", redirects: true);
        fixture.AssertTypedReads(3);
    }

    [Fact(DisplayName = "registered policy with missing subnets steps aside")]
    public void RegisteredPolicyWithMissingSubnetsIsUnresolved() => AssertMissingTypedPolicy(fixture => fixture.Network.LocalNetworkSubnets = null!);

    [Fact(DisplayName = "registered policy with missing proxy settings steps aside")]
    public void RegisteredPolicyWithMissingProxiesIsUnresolved() => AssertMissingTypedPolicy(fixture => fixture.Network.KnownProxies = null!);

    [Fact(DisplayName = "missing registered policy never uses stale host settings")]
    public void MissingRegisteredPolicyDoesNotReuseAnyHostSnapshot() => AssertMissingTypedPolicy(fixture => fixture.Source.Current = null);

    [Fact(DisplayName = "registered manager without an application host steps aside")]
    public void RegisteredManagerWithoutHostIsUnresolvedBeforeReadingPolicy()
    {
        using var fixture = new RegistrationFixture(includeHost: false);
        Assert.Same(fixture.Network, fixture.Source.Current);

        var unavailable = fixture.Settings;

        AssertUnresolved(unavailable);
        fixture.AssertTypedReads(0);
    }

    [Fact(DisplayName = "web mutation registration: startup announces middleware and continues pipeline configuration")]
    public Task StartupFilterLogsAndWiresTheRealPipeline() => AssertStartupPipelineAsync(informationEnabled: true);

    [Fact(DisplayName = "M-8 disabled middleware startup logging skips the sink and continues pipeline configuration")]
    public Task StartupWithMutedLoggerStillWiresTheRealPipeline() => AssertStartupPipelineAsync(informationEnabled: false);

    private static void AssertMissingTypedPolicy(Action<RegistrationFixture> invalidate)
    {
        using var fixture = new RegistrationFixture();
        var initial = fixture.Settings;
        AssertTypedSettings(initial, "/typed", redirects: true);
        invalidate(fixture);

        var unavailable = initial.CurrentNetworkPolicy();

        AssertUnresolved(unavailable);
        fixture.AssertTypedReads(2);
    }

    private static void AssertTypedSettings(HostSettings settings, string baseUrl, bool redirects)
    {
        Assert.True(settings.Resolved);
        Assert.Equal(baseUrl, settings.BaseUrl);
        Assert.Equal(redirects, settings.RedirectsToHttps);
        Assert.False(settings.EnableRemoteAccess);
        Assert.Equal(LocalNetwork, Assert.Single(settings.LocalNetworkSubnets));
        Assert.Equal(TrustedProxy, Assert.Single(settings.KnownProxies));
    }

    private static void AssertUnresolved(HostSettings settings)
    {
        Assert.False(settings.Resolved);
        Assert.Equal(string.Empty, settings.BaseUrl);
        Assert.False(settings.RedirectsToHttps);
        Assert.True(settings.EnableRemoteAccess);
        Assert.Empty(settings.LocalNetworkSubnets);
        Assert.Empty(settings.KnownProxies);
        Assert.False(settings.AllowsRequest(FromPeer("127.0.0.1")));
        Assert.False(settings.IsKnownProxy(IPAddress.IPv6Loopback));
    }

    private static DefaultHttpContext FromPeer(string address)
    {
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse(address);
        return context;
    }

    private static async Task AssertStartupPipelineAsync(bool informationEnabled)
    {
        using var scratch = new ServerTestDirectory("web-service-registration");
        using var pluginState = new PluginInstanceScope();
        var web = scratch.Folder.CreateSubdirectory("web");
        File.Copy(Path.Combine(AppContext.BaseDirectory, "index.html"), Path.Combine(web.FullName, "index.html"));
        await File.WriteAllTextAsync(Path.Combine(web.FullName, "main.jellyfin.bundle.js"), WebCompatibility20Cases.Bundle("12.2.0"));
        _ = new Plugin(new FakePaths(scratch.Folder.FullName, web.FullName), new FakeXml());
        using var fixture = new RegistrationFixture(registerTypedPolicy: false, informationEnabled: informationEnabled);
        var filter = Assert.IsType<VelvetfinStartupFilter>(fixture.Provider.GetRequiredService<IStartupFilter>());
        var app = new ApplicationBuilder(fixture.Provider);
        var configured = new List<IApplicationBuilder>();
        var native = new List<HttpContext>();
        filter.Configure(builder =>
        {
            configured.Add(builder);
            builder.Run(context =>
            {
                native.Add(context);
                context.Response.StatusCode = StatusCodes.Status418ImATeapot;
                return Task.CompletedTask;
            });
        })(app);

        Assert.Same(app, Assert.Single(configured));
        if (informationEnabled)
        {
            var entry = Assert.Single(fixture.Log.Entries);
            Assert.Equal(LogLevel.Information, entry.Level);
            Assert.Equal(0, entry.Event.Id);
            Assert.Null(entry.Event.Name);
            Assert.Null(entry.Error);
            Assert.Equal(RegistrationLog, entry.Message);
            Assert.Equal(new KeyValuePair<string, object?>("{OriginalFormat}", RegistrationLog), Assert.Single(entry.Fields));
        }
        else
        {
            Assert.Empty(fixture.Log.Entries);
        }

        var pipeline = app.Build();
        var owned = StartupRequest(fixture.Provider, "/mutation/web/velvetfin/boot.js");
        using var actual = new MemoryStream();
        owned.Response.Body = actual;
        await pipeline(owned);
        Assert.Equal(StatusCodes.Status200OK, owned.Response.StatusCode);
        Assert.Equal("text/javascript; charset=utf-8", owned.Response.ContentType);
        Assert.Empty(native);
        using var asset = typeof(Plugin).Assembly.GetManifestResourceStream("Velvetfin.boot.js")
            ?? throw new InvalidOperationException("Missing shipped boot script.");
        using var expected = new MemoryStream();
        await asset.CopyToAsync(expected);
        Assert.Equal(expected.ToArray(), actual.ToArray());

        var unhandled = StartupRequest(fixture.Provider, "/Items/123");
        await pipeline(unhandled);
        Assert.Equal(StatusCodes.Status418ImATeapot, unhandled.Response.StatusCode);
        Assert.Same(unhandled, Assert.Single(native));
    }

    private static DefaultHttpContext StartupRequest(IServiceProvider services, string path) => new()
    {
        RequestServices = services,
        Request = { Method = HttpMethods.Get, Path = path },
    };

    private sealed class RegistrationFixture : IDisposable
    {
        public RegistrationFixture(bool registerTypedPolicy = true, bool includeHost = true, bool informationEnabled = true)
        {
            this.Network = new NetworkConfiguration
            {
                BaseUrl = "typed/",
                RequireHttps = true,
                EnableRemoteAccess = false,
                LocalNetworkSubnets = [LocalNetwork],
                KnownProxies = [TrustedProxy],
            };
            this.Source = new RegisteredPolicy(this.Network);
            this.Log = new StartupLogger(informationEnabled);
            var services = new ServiceCollection();
            services.AddLogging();
            services.AddSingleton<ILogger<VelvetfinStartupFilter>>(this.Log);
            services.AddSingleton<IConfiguration>(new ConfigurationBuilder().AddInMemoryCollection(
                new Dictionary<string, string?> { ["hostwebclient"] = "true" }).Build());
            if (registerTypedPolicy)
            {
                services.AddSingleton(ServiceProxy.Create<IServerConfigurationManager>(this.Source));
            }

            var host = includeHost ? ServiceProxy.Create<IServerApplicationHost>(new ReflectiveHost(this.Reflective)) : null;
            new ServiceRegistrator().RegisterServices(services, host!);
            this.Registrations = services;
            this.Provider = services.BuildServiceProvider();
        }

        public ServiceProvider Provider { get; }
        public IServiceCollection Registrations { get; }
        public NetworkConfiguration Network { get; }
        public RegisteredPolicy Source { get; }
        public ReflectivePolicy Reflective { get; } = new();
        public StartupLogger Log { get; }
        public HostSettings Settings => this.Provider.GetRequiredService<HostSettings>();

        public void AssertTypedReads(int count)
        {
            Assert.Equal(Enumerable.Repeat("network", count), this.Source.Keys);
            Assert.Empty(this.Reflective.Keys);
        }

        public void Dispose() => this.Provider.Dispose();
    }

    private sealed class RegisteredPolicy(NetworkConfiguration network)
    {
        public NetworkConfiguration? Current { get; set; } = network;
        public IOException? Failure { get; set; }
        public List<string> Keys { get; } = [];

        public object? GetConfiguration(string key)
        {
            this.Keys.Add(key);
            Assert.Equal("network", key);
            if (this.Failure is { } failure)
            {
                throw failure;
            }

            return this.Current;
        }
    }

    private sealed class ReflectiveHost(ReflectivePolicy policy)
    {
        public ReflectivePolicy ConfigurationManager => policy;
        public bool ListenWithHttps => true;
    }

    private sealed class ReflectivePolicy
    {
        public List<string> Keys { get; } = [];

        public object GetConfiguration(string key)
        {
            this.Keys.Add(key);
            Assert.Equal("network", key);
            return new FakeNetworkConfig { BaseUrl = "/mutation" };
        }
    }

    private sealed record LogEntry(LogLevel Level, EventId Event, Exception? Error, string Message, KeyValuePair<string, object?>[] Fields);

    private sealed class StartupLogger(bool informationEnabled) : ILogger<VelvetfinStartupFilter>
    {
        public List<LogEntry> Entries { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel level) => level != LogLevel.Information || informationEnabled;

        public void Log<TState>(LogLevel level, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            this.Entries.Add(new(level, eventId, exception, formatter(state, exception),
                state is IEnumerable<KeyValuePair<string, object?>> fields ? fields.ToArray() : []));
    }
}
