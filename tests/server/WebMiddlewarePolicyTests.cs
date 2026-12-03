using System.Net;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class WebMiddlewarePolicyTests
{
    private const string ScriptPath = "/web/velvetfin/velvetfin.js";
    private const string InactiveLogFormat = "[Velvetfin] Not active (web client hosted: {Hosted}, server settings read: {Resolved})";
    private const string NetworkWarning = "[Velvetfin] Couldn't read the server network policy; Velvetfin will leave the web client unchanged";
    private static readonly TimeSpan PolicyLifetime = TimeSpan.FromSeconds(2);

    [Fact(DisplayName = "web mutation: active middleware does not log disabled state")]
    public Task ActiveMiddlewareOmitsInactiveStartupLog() => WithFixture(async fixture =>
    {
        Assert.Empty(fixture.Log.Entries);
        AssertOwned(await fixture.RequestAsync());
        Assert.Equal(0, fixture.NativeCalls);
        Assert.Empty(fixture.Log.Entries);
    });

    [Fact(DisplayName = "web mutation: disabled middleware logs its startup state")]
    public Task DisabledMiddlewareLogsActualStartupState() => WithFixture(async fixture =>
    {
        Assert.Collection(fixture.Log.Entries, inactive => AssertInactive(inactive, hosted: false, resolved: false), AssertWarning);
        Assert.Equal(StatusCodes.Status418ImATeapot, (await fixture.RequestAsync("/web/")).Status);
        Assert.Equal(1, fixture.NativeCalls);
        Assert.Equal(2, fixture.Log.Entries.Count);
    }, unresolvedAtStartup: true, hostsWebClient: false);

    [Fact(DisplayName = "M-8 unreadable startup policy keeps exact activation logs and leaves the native handler in control")]
    public Task UnreadableStartupLeavesTheNativeHandlerInControl() => WithFixture(async fixture =>
    {
        Assert.Equal(StatusCodes.Status418ImATeapot, (await fixture.RequestAsync("/web/")).Status);
        Assert.Equal(1, fixture.NativeCalls);
        Assert.Collection(fixture.Log.Entries, inactive => AssertInactive(inactive, hosted: true, resolved: false), AssertWarning);
    }, unresolvedAtStartup: true);

    [Fact(DisplayName = "M-8 disabled startup activation and policy logs skip the sink and leave the native handler in control")]
    public Task DisabledStartupLogsSkipTheSink() => WithFixture(async fixture =>
    {
        Assert.Equal(StatusCodes.Status418ImATeapot, (await fixture.RequestAsync("/web/")).Status);
        Assert.Equal(1, fixture.NativeCalls);
        Assert.Empty(fixture.Log.Entries);
    }, logsEnabled: false, unresolvedAtStartup: true);

    [Fact(DisplayName = "S-01 non-web GET/HEAD requests perform zero network-policy reads")]
    public Task NonWebRequestsSkipPolicyReads() => WithFixture(async fixture =>
    {
        var initialReads = fixture.Manager.Reads;
        for (var i = 0; i < 1000; i++)
        {
            var response = await fixture.RequestAsync("/Items/1/Images/Primary", i % 2 == 0 ? HttpMethods.Get : HttpMethods.Head);
            Assert.Equal(StatusCodes.Status418ImATeapot, response.Status);
        }

        Assert.Equal(1000, fixture.NativeCalls);
        Assert.Equal(initialReads, fixture.Manager.Reads);
    });

    [Fact(DisplayName = "S-01 first owned request reads policy once")]
    public Task FirstOwnedRequestReadsPolicyOnce() => WithFixture(async fixture =>
    {
        var initialReads = fixture.Manager.Reads;

        AssertOwned(await fixture.RequestAsync(ScriptPath));

        Assert.Equal(0, fixture.NativeCalls);
        Assert.Equal(initialReads + 1, fixture.Manager.Reads);
    });

    [Fact(DisplayName = "S-01 concurrent owned requests share the cached policy")]
    public Task ConcurrentOwnedRequestsReuseTheWarmPolicy() => WithFixture(async fixture =>
    {
        var initialReads = fixture.Manager.Reads;
        AssertOwned(await fixture.RequestAsync(ScriptPath));

        var start = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var requests = Enumerable.Range(0, 24).Select(_ => Task.Run(async () =>
        {
            await start.Task;
            return await fixture.RequestAsync();
        })).ToArray();
        start.SetResult();

        Assert.All(await Task.WhenAll(requests), AssertOwned);
        Assert.Equal(0, fixture.NativeCalls);
        Assert.Equal(initialReads + 1, fixture.Manager.Reads);
    });

    [Fact(DisplayName = "S-01 policy snapshot is reused before its two-second deadline")]
    public Task RestrictedPolicyWaitsForItsDeadline() => WithFixture(async fixture =>
    {
        var initialReads = fixture.Manager.Reads;
        AssertOwned(await fixture.RequestAsync());
        fixture.Network.EnableRemoteAccess = false;
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(1999));

        AssertOwned(await fixture.RequestAsync());

        Assert.Equal(0, fixture.NativeCalls);
        Assert.Equal(initialReads + 1, fixture.Manager.Reads);
    });

    [Fact(DisplayName = "S-01 restrictive policy takes effect at the deadline")]
    public Task RestrictedPolicyTakesEffectAtItsDeadline() => WithFixture(async fixture =>
    {
        var initialReads = fixture.Manager.Reads;
        AssertOwned(await fixture.RequestAsync());
        fixture.Network.EnableRemoteAccess = false;
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(1999));
        AssertOwned(await fixture.RequestAsync());
        fixture.Clock.Advance(TimeSpan.FromMilliseconds(1));

        Assert.Equal(StatusCodes.Status418ImATeapot, (await fixture.RequestAsync()).Status);

        Assert.Equal(1, fixture.NativeCalls);
        Assert.Equal(initialReads + 2, fixture.Manager.Reads);
    });

    [Theory(DisplayName = "S-01 HTTPS ownership respects either the startup or refreshed policy")]
    [InlineData(false)]
    [InlineData(true)]
    public Task HttpsRequiredAtStartupOrAfterRefreshForwardsHttp(bool requiredAtStartup) => WithFixture(async fixture =>
    {
        AssertOwned(await fixture.RequestAsync(scheme: "https"));
        Assert.Equal(0, fixture.NativeCalls);
        fixture.Network.RequireHttps = !requiredAtStartup;
        fixture.Clock.Advance(PolicyLifetime);

        Assert.Equal(StatusCodes.Status418ImATeapot, (await fixture.RequestAsync()).Status);
        Assert.Equal(1, fixture.NativeCalls);
        AssertOwned(await fixture.RequestAsync(scheme: "https"));
    }, requiredHttpsAtStartup: requiredAtStartup, listensWithHttps: true);

    [Fact(DisplayName = "S-01 failed policy reads leave the native handler in control and log once")]
    public Task FailedLivePolicyLogsAndFallsThrough() => WithFixture(async fixture =>
    {
        await WarmThenFailPolicy(fixture);

        Assert.Equal(StatusCodes.Status418ImATeapot, (await fixture.RequestAsync()).Status);

        Assert.Equal(1, fixture.NativeCalls);
        AssertWarning(Assert.Single(fixture.Log.Entries));
    });

    [Fact(DisplayName = "M-8 disabled live policy warning skips the sink and leaves the native handler in control")]
    public Task DisabledLivePolicyWarningSkipsTheSink() => WithFixture(async fixture =>
    {
        await WarmThenFailPolicy(fixture);

        Assert.Equal(StatusCodes.Status418ImATeapot, (await fixture.RequestAsync()).Status);

        Assert.Equal(1, fixture.NativeCalls);
        Assert.Empty(fixture.Log.Entries);
    }, logsEnabled: false);

    [Fact(DisplayName = "S-01 repeated failed reads do not repeat the warning")]
    public Task RepeatedFailuresDoNotRepeatTheWarning() => WithFixture(async fixture =>
    {
        var initialReads = fixture.Manager.Reads;
        await WarmThenFailPolicy(fixture);
        Assert.Equal(StatusCodes.Status418ImATeapot, (await fixture.RequestAsync()).Status);
        AssertWarning(Assert.Single(fixture.Log.Entries));
        fixture.Clock.Advance(PolicyLifetime);

        Assert.Equal(StatusCodes.Status418ImATeapot, (await fixture.RequestAsync()).Status);

        Assert.Equal(2, fixture.NativeCalls);
        Assert.Equal(initialReads + 3, fixture.Manager.Reads);
        AssertWarning(Assert.Single(fixture.Log.Entries));
    });

    [Fact(DisplayName = "S-01 policy reads recover without restart")]
    public Task ReadablePolicyRecoversWithoutRestart() => WithFixture(async fixture =>
    {
        var initialReads = fixture.Manager.Reads;
        await WarmThenFailPolicy(fixture);
        Assert.Equal(StatusCodes.Status418ImATeapot, (await fixture.RequestAsync()).Status);
        fixture.Clock.Advance(PolicyLifetime);
        Assert.Equal(StatusCodes.Status418ImATeapot, (await fixture.RequestAsync()).Status);
        fixture.Manager.Fail = false;
        fixture.Clock.Advance(PolicyLifetime);

        AssertOwned(await fixture.RequestAsync());

        Assert.Equal(2, fixture.NativeCalls);
        Assert.Equal(initialReads + 4, fixture.Manager.Reads);
    });

    private static async Task WarmThenFailPolicy(Fixture fixture)
    {
        AssertOwned(await fixture.RequestAsync());
        fixture.Manager.Fail = true;
        fixture.Clock.Advance(PolicyLifetime);
    }

    private static void AssertOwned((int Status, long? ContentLength, long BodyLength) response)
    {
        Assert.Equal(StatusCodes.Status200OK, response.Status);
        Assert.True(response.BodyLength > 0);
        Assert.Equal(response.BodyLength, response.ContentLength);
    }

    private static void AssertWarning(LogEntry warning)
    {
        Assert.Equal(LogLevel.Warning, warning.Level);
        Assert.Equal(0, warning.Event.Id);
        Assert.Null(warning.Event.Name);
        Assert.Null(warning.Exception);
        Assert.Equal(NetworkWarning, warning.Message);
        Assert.Equal(new KeyValuePair<string, object?>("{OriginalFormat}", NetworkWarning), Assert.Single(warning.Fields));
    }

    private static void AssertInactive(LogEntry inactive, bool hosted, bool resolved)
    {
        Assert.Equal(LogLevel.Information, inactive.Level);
        Assert.Equal(0, inactive.Event.Id);
        Assert.Null(inactive.Event.Name);
        Assert.Null(inactive.Exception);
        Assert.Equal($"[Velvetfin] Not active (web client hosted: {hosted}, server settings read: {resolved})", inactive.Message);
        Assert.Equal(new KeyValuePair<string, object?>[]
        {
            new("Hosted", hosted), new("Resolved", resolved), new("{OriginalFormat}", InactiveLogFormat),
        }, inactive.Fields);
    }

    private static async Task WithFixture(Func<Fixture, Task> test, bool logsEnabled = true, bool unresolvedAtStartup = false,
        bool hostsWebClient = true, bool requiredHttpsAtStartup = false, bool listensWithHttps = false)
    {
        using var scratch = new ServerTestDirectory("web-middleware-policy");
        using var pluginState = new PluginInstanceScope();
        var web = scratch.Folder.CreateSubdirectory("web");
        File.Copy(Path.Combine(AppContext.BaseDirectory, "index.html"), Path.Combine(web.FullName, "index.html"));
        File.WriteAllText(Path.Combine(web.FullName, "main.jellyfin.bundle.js"), WebCompatibility20Cases.Bundle("12.2.0"));
        _ = new Plugin(new FakePaths(scratch.Folder.FullName, web.FullName), new FakeXml());
        await test(new Fixture(logsEnabled, unresolvedAtStartup, hostsWebClient, requiredHttpsAtStartup, listensWithHttps));
    }

    private sealed class Fixture
    {
        private static readonly IPAddress RemoteAddress = IPAddress.Parse("203.0.113.1");
        private readonly VelvetfinMiddleware middleware;
        private int nativeCalls;

        public Fixture(bool logsEnabled, bool unresolvedAtStartup, bool hostsWebClient, bool requiredHttpsAtStartup, bool listensWithHttps)
        {
            this.Network.RequireHttps = requiredHttpsAtStartup;
            this.Manager = new Manager(this.Network);
            this.Log = new Logger(logsEnabled);
            var host = HostSettings.Read(unresolvedAtStartup ? null : new Host(this.Manager, listensWithHttps));
            var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["hostwebclient"] = hostsWebClient ? "true" : "false",
            }).Build();
            this.middleware = new VelvetfinMiddleware(this.Forward, this.Log, host, configuration, this.Clock);
        }

        public Network Network { get; } = new();

        public Manager Manager { get; }

        public Logger Log { get; }

        public ManualWebTime Clock { get; } = new();

        public int NativeCalls => Volatile.Read(ref this.nativeCalls);

        public async Task<(int Status, long? ContentLength, long BodyLength)> RequestAsync(
            string path = "/web/velvetfin/boot.js", string method = "GET", string scheme = "http")
        {
            using var body = new MemoryStream();
            var context = new DefaultHttpContext();
            context.Connection.RemoteIpAddress = RemoteAddress;
            context.Request.Path = path;
            context.Request.Method = method;
            context.Request.Scheme = scheme;
            context.Response.Body = body;
            await this.middleware.InvokeAsync(context);
            return (context.Response.StatusCode, context.Response.ContentLength, body.Length);
        }

        private Task Forward(HttpContext context)
        {
            Interlocked.Increment(ref this.nativeCalls);
            context.Response.StatusCode = StatusCodes.Status418ImATeapot;
            return Task.CompletedTask;
        }
    }

    private sealed class Network
    {
        public string BaseUrl => string.Empty;

        public bool RequireHttps { get; set; }

        public bool EnableRemoteAccess { get; set; } = true;

        public string[] LocalNetworkSubnets => [];

        public string[] KnownProxies => [];
    }

    private sealed class Manager(Network network)
    {
        private int reads;

        public int Reads => Volatile.Read(ref this.reads);

        public bool Fail { get; set; }

        public object GetConfiguration(string name)
        {
            Interlocked.Increment(ref this.reads);
            if (name != "network" || this.Fail)
            {
                throw new InvalidOperationException("Network configuration is unavailable.");
            }

            return network;
        }
    }

    private sealed class Host(Manager manager, bool listensWithHttps)
    {
        public Manager ConfigurationManager => manager;

        public bool ListenWithHttps => listensWithHttps;
    }

    private sealed record LogEntry(
        LogLevel Level, EventId Event, string Message, Exception? Exception, KeyValuePair<string, object?>[] Fields);

    private sealed class Logger(bool enabled) : ILogger<VelvetfinMiddleware>
    {
        public List<LogEntry> Entries { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel level) => enabled;

        public void Log<TState>(LogLevel level, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            => this.Entries.Add(new(level, eventId, formatter(state, exception), exception,
                state is IEnumerable<KeyValuePair<string, object?>> fields ? fields.ToArray() : []));
    }
}
