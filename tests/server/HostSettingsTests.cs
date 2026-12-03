using System.Net;
using System.Reflection;
using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Velvetfin.Tests;

public sealed class HostSettingsTests
{
    [Fact(DisplayName = "unreadable server settings -> not active")]
    public void UnreadableHostSettingsRemainInactive()
    {
        Assert.False(HostSettings.Read(new object()).Resolved);
        Assert.False(HostSettings.Read(null).Resolved);
    }

    [Fact(DisplayName = "S-01 remote access requires a request context")]
    public void RemoteAccessRequiresARequestContext()
    {
        var policy = new HostSettings { Resolved = true, EnableRemoteAccess = true };

        Assert.Throws<ArgumentNullException>("context", () => policy.AllowsRequest(null!));
    }

    [Fact(DisplayName = "host: default private network boundaries")]
    public void HostPolicyUsesDefaultPrivateNetworkBoundaries()
    {
        var policy = new HostSettings { Resolved = true, EnableRemoteAccess = false };

        Assert.True(Allows(policy, "172.16.0.1"));
        Assert.True(Allows(policy, "172.31.255.254"));
        Assert.False(Allows(policy, "172.32.0.1"));
        Assert.True(Allows(policy, "192.168.3.2"));
        Assert.True(Allows(policy, "fd12::1"));
    }

    [Fact(DisplayName = "S-01 default restricted networks include scoped IPv6 loopback")]
    public void DefaultRestrictedNetworksIncludeScopedIpv6Loopback()
    {
        var policy = new HostSettings { Resolved = true, EnableRemoteAccess = false };
        var context = new DefaultHttpContext();
        var scopedLoopback = new IPAddress(IPAddress.IPv6Loopback.GetAddressBytes(), 3);
        context.Connection.RemoteIpAddress = scopedLoopback;

        Assert.True(policy.AllowsRequest(context));

        context.Connection.RemoteIpAddress = IPAddress.Parse("::2%3");
        Assert.False(policy.AllowsRequest(context));
    }

    [Fact(DisplayName = "host: mapped IPv4 literal subnet")]
    public void HostPolicyMatchesTheMappedIpv4Literal()
    {
        var policy = new HostSettings
        {
            Resolved = true,
            EnableRemoteAccess = false,
            LocalNetworkSubnets = new[] { "::ffff:192.0.2.17" },
        };

        Assert.True(Allows(policy, "192.0.2.17"));
        Assert.False(Allows(policy, "192.0.2.18"));
    }

    [Fact(DisplayName = "host: IPv6 literal subnet")]
    public void HostPolicyMatchesOnlyTheExactIpv6Literal()
    {
        var policy = new HostSettings
        {
            Resolved = true,
            EnableRemoteAccess = false,
            LocalNetworkSubnets = new[] { "2001:db8::17" },
        };

        Assert.True(Allows(policy, "2001:db8::17"));
        Assert.False(Allows(policy, "2001:db8::18"));
    }

    [Fact(DisplayName = "domain: trusted proxy chain stops at the nearest untrusted local client")]
    public void DomainTrustedProxyChainStopsAtNearestLocalClient()
    {
        var policy = CreateDomainProxyPolicy();

        Assert.True(Allows(policy, "10.0.0.1", "203.0.113.7, 192.168.1.5, 10.0.0.2"));
    }

    [Fact(DisplayName = "domain: a remote client cannot hide behind an earlier local forwarded address")]
    public void DomainEarlierLocalForwardedAddressCannotAuthorizeRemoteClient()
    {
        var policy = CreateDomainProxyPolicy();

        Assert.False(Allows(policy, "10.0.0.1", "192.168.1.5, 203.0.113.7, 10.0.0.2"));
    }

    [Fact(DisplayName = "domain: malformed trusted forwarding chain is rejected")]
    public void DomainMalformedTrustedForwardingChainIsRejected()
    {
        var policy = CreateDomainProxyPolicy();

        Assert.False(Allows(policy, "10.0.0.1", "invalid, 10.0.0.2"));
        Assert.False(Allows(policy, "10.0.0.1", "192.168.1.5, invalid, 10.0.0.2"));
    }

    [Fact(DisplayName = "domain: mapped IPv4 peers are matched to the exact proxy")]
    public void DomainMappedIpv4PeersMatchOnlyTheExactProxy()
    {
        var policy = CreateDomainProxyPolicy();

        Assert.False(policy.IsKnownProxy(IPAddress.Parse("::ffff:10.0.0.3")));
        Assert.True(policy.IsKnownProxy(IPAddress.Parse("::ffff:10.0.0.1")));
    }

    [Fact(DisplayName = "host: reflect network settings and proxy list")]
    public void HostPolicyReadsNetworkSettingsAndProxyList()
    {
        var policy = ReadConfiguredNetwork(requireHttps: false, listenWithHttps: false);

        Assert.True(policy.Resolved);
        Assert.Equal("/media", policy.BaseUrl);
        Assert.False(policy.RedirectsToHttps);
        Assert.False(policy.EnableRemoteAccess);
        Assert.Equal(new[] { "192.0.2.0/24" }, policy.LocalNetworkSubnets);
        Assert.Equal(new[] { "198.51.100.5" }, policy.KnownProxies);
    }

    [Fact(DisplayName = "host: HTTPS requires listener as well as policy")]
    public void HostPolicyRequiresAnHttpsListenerToRedirect()
    {
        var policy = ReadConfiguredNetwork(requireHttps: true, listenWithHttps: false);

        Assert.False(policy.RedirectsToHttps);
    }

    [Fact(DisplayName = "host: HTTPS listener alone does not redirect")]
    public void HostPolicyRequiresAnHttpsPolicyToRedirect()
    {
        var policy = ReadConfiguredNetwork(requireHttps: false, listenWithHttps: true);

        Assert.False(policy.RedirectsToHttps);
    }

    [Fact(DisplayName = "host: HTTPS redirect enabled when both settings are true")]
    public void HostPolicyRedirectsWithAnHttpsPolicyAndListener()
    {
        var policy = ReadConfiguredNetwork(requireHttps: true, listenWithHttps: true);

        Assert.True(policy.RedirectsToHttps);
    }

    [Fact(DisplayName = "host: missing HTTPS policy fails closed")]
    public void HostPolicyRejectsMissingHttpsPolicy()
    {
        var network = new
        {
            BaseUrl = string.Empty,
            EnableRemoteAccess = true,
            LocalNetworkSubnets = Array.Empty<string>(),
            KnownProxies = Array.Empty<string>(),
        };

        Assert.False(HostSettings.Read(CreateHost(network, listenWithHttps: true)).Resolved);
    }

    [Fact(DisplayName = "host: missing HTTPS listener fails closed")]
    public void HostPolicyRejectsMissingHttpsListener()
    {
        var host = new { ConfigurationManager = new ConfigurationManager(new NetworkSettings { RequireHttps = true }) };

        Assert.False(HostSettings.Read(host).Resolved);
    }

    [Fact(DisplayName = "host: missing remote access policy fails closed")]
    public void HostPolicyRejectsMissingRemoteAccessPolicy()
    {
        var network = new
        {
            BaseUrl = string.Empty,
            RequireHttps = false,
            LocalNetworkSubnets = Array.Empty<string>(),
            KnownProxies = Array.Empty<string>(),
        };
        var policy = HostSettings.Read(CreateHost(network));

        Assert.False(policy.Resolved);
        Assert.False(Allows(policy, "203.0.113.1"));
    }

    [Fact(DisplayName = "host: missing configuration fails closed")]
    public void HostPolicyRejectsMissingConfiguration()
    {
        Assert.False(HostSettings.Read(new object()).Resolved);
        Assert.False(HostSettings.Read(CreateHost(null)).Resolved);
    }

    [Fact(DisplayName = "host: missing host fails closed with an actionable warning")]
    public void HostPolicyWarnsWhenTheHostIsMissing()
    {
        var log = new HostLogger();
        var policy = HostSettings.Read(null, log);

        Assert.False(policy.Resolved);
        Assert.NotNull(log.Warning);
        Assert.Contains("base URL", log.Warning, StringComparison.Ordinal);
        var exception = Assert.IsAssignableFrom<InvalidOperationException>(log.Exception);
        Assert.Contains("application host", exception.Message, StringComparison.Ordinal);
    }

    [Fact(DisplayName = "host: unavailable ConfigurationManager reports actionable reason and leaves web client unchanged")]
    public void HostPolicyWarnsWhenTheConfigurationManagerIsUnavailable()
    {
        Assert.Contains("ConfigurationManager", UnavailableConfigurationReason(new object()), StringComparison.OrdinalIgnoreCase);
    }

    [Fact(DisplayName = "host: unavailable GetConfiguration reports actionable reason and leaves web client unchanged")]
    public void HostPolicyWarnsWhenTheConfigurationMethodIsUnavailable()
    {
        var host = new { ConfigurationManager = new object() };

        Assert.Contains("GetConfiguration", UnavailableConfigurationReason(host), StringComparison.OrdinalIgnoreCase);
    }

    [Fact(DisplayName = "host: unavailable network reports actionable reason and leaves web client unchanged")]
    public void HostPolicyWarnsWhenTheNetworkIsUnavailable()
    {
        var host = new { ConfigurationManager = new ConfigurationManager(null) };

        Assert.Contains("network", UnavailableConfigurationReason(host), StringComparison.OrdinalIgnoreCase);
    }

    [Fact(DisplayName = "renamed/missing host API fails closed")]
    public void EdgeRenamedOrMissingHostApiFailsClosed()
    {
        var nullConfiguration = new { ConfigurationManager = (object)new ConfigurationManager(null) };
        var missingConfigurationMethod = new { ConfigurationManager = new object() };

        Assert.Equal("network configuration missing", UnavailableConfigurationReason(nullConfiguration));
        Assert.Equal("GetConfiguration(string) not found", UnavailableConfigurationReason(missingConfigurationMethod));
    }

    [Fact(DisplayName = "host missing security policy fields fails closed")]
    public void EdgeHostWithoutSecurityPolicyFieldsFailsClosed()
    {
        var host = new { ConfigurationManager = (object)new ConfigurationManager(new object()) };

        Assert.Equal("BaseUrl not found", UnavailableConfigurationReason(host));
    }

    [Fact(DisplayName = "M-8 reflective host policy respects a disabled warning sink")]
    public void HostPolicyRespectsDisabledWarningSink()
    {
        var failure = new IOException("Some network settings could not be read.");
        var host = new { ConfigurationManager = new ThrowingConfigurationManager(failure) };
        var log = new HostLogger(warningsEnabled: false);
        var policy = HostSettings.Read(host, log);

        Assert.False(policy.Resolved);
        Assert.Equal(0, log.Calls);
    }

    [Fact(DisplayName = "M-8 reflective host policy steps aside and warns once with the original reflection failure")]
    public void HostPolicyWarnsOnceWithTheOriginalReflectionFailure()
    {
        const string warning = "[Velvetfin] Couldn't read the server's base URL settings; Velvetfin will leave the web client unchanged";
        var failure = new IOException("Some network settings could not be read.");
        var host = new { ConfigurationManager = new ThrowingConfigurationManager(failure) };
        var log = new HostLogger();
        var policy = HostSettings.Read(host, log);

        Assert.False(policy.Resolved);
        Assert.False(Allows(policy, "203.0.113.1"));
        Assert.Equal(1, log.Calls);
        Assert.Equal(warning, log.Warning);
        Assert.Equal(warning, log.OriginalFormat);
        Assert.Equal(0, log.EventId.Id);
        Assert.Null(log.EventId.Name);
        var exception = Assert.IsAssignableFrom<TargetInvocationException>(log.Exception);
        Assert.Same(failure, exception.InnerException);
    }

    [Fact(DisplayName = "S-01 missing or incorrectly typed security fields fail closed: missing BaseUrl")]
    public void HostShapeRejectsMissingBaseUrl()
    {
        AssertInvalidNetworkShape(new
        {
            RequireHttps = false,
            EnableRemoteAccess = true,
            LocalNetworkSubnets = Array.Empty<string>(),
            KnownProxies = Array.Empty<string>(),
        }, "BaseUrl not found");
    }

    [Fact(DisplayName = "S-01 missing or incorrectly typed security fields fail closed: non-string BaseUrl")]
    public void HostShapeRejectsNonStringBaseUrl()
    {
        AssertInvalidNetworkShape(new
        {
            BaseUrl = 42,
            RequireHttps = false,
            EnableRemoteAccess = true,
            LocalNetworkSubnets = Array.Empty<string>(),
            KnownProxies = Array.Empty<string>(),
        }, "BaseUrl has an unexpected type");
    }

    [Fact(DisplayName = "S-01 BaseUrl must be declared as a string even when its value is a string")]
    public void HostShapeRejectsBaseUrlDeclaredAsAnObject()
    {
        AssertInvalidNetworkShape(new
        {
            BaseUrl = (object)"media",
            RequireHttps = false,
            EnableRemoteAccess = true,
            LocalNetworkSubnets = Array.Empty<string>(),
            KnownProxies = Array.Empty<string>(),
        }, "BaseUrl has an unexpected type");
    }

    [Fact(DisplayName = "S-01 missing or incorrectly typed security fields fail closed: missing RequireHttps")]
    public void HostShapeRejectsMissingRequireHttps()
    {
        AssertInvalidNetworkShape(new
        {
            BaseUrl = "",
            EnableRemoteAccess = true,
            LocalNetworkSubnets = Array.Empty<string>(),
            KnownProxies = Array.Empty<string>(),
        }, "RequireHttps missing or not boolean");
    }

    [Fact(DisplayName = "S-01 missing or incorrectly typed security fields fail closed: non-boolean RequireHttps")]
    public void HostShapeRejectsNonBooleanRequireHttps()
    {
        AssertInvalidNetworkShape(new
        {
            BaseUrl = "",
            RequireHttps = "false",
            EnableRemoteAccess = true,
            LocalNetworkSubnets = Array.Empty<string>(),
            KnownProxies = Array.Empty<string>(),
        }, "RequireHttps missing or not boolean");
    }

    [Fact(DisplayName = "S-01 missing or incorrectly typed security fields fail closed: missing EnableRemoteAccess")]
    public void HostShapeRejectsMissingEnableRemoteAccess()
    {
        AssertInvalidNetworkShape(new
        {
            BaseUrl = "",
            RequireHttps = false,
            LocalNetworkSubnets = Array.Empty<string>(),
            KnownProxies = Array.Empty<string>(),
        }, "EnableRemoteAccess missing or not boolean");
    }

    [Fact(DisplayName = "S-01 missing or incorrectly typed security fields fail closed: non-boolean EnableRemoteAccess")]
    public void HostShapeRejectsNonBooleanEnableRemoteAccess()
    {
        AssertInvalidNetworkShape(new
        {
            BaseUrl = "",
            RequireHttps = false,
            EnableRemoteAccess = "false",
            LocalNetworkSubnets = Array.Empty<string>(),
            KnownProxies = Array.Empty<string>(),
        }, "EnableRemoteAccess missing or not boolean");
    }

    [Fact(DisplayName = "S-01 missing or incorrectly typed security fields fail closed: missing LocalNetworkSubnets")]
    public void HostShapeRejectsMissingLocalNetworkSubnets()
    {
        AssertInvalidNetworkShape(new
        {
            BaseUrl = "",
            RequireHttps = false,
            EnableRemoteAccess = false,
            KnownProxies = Array.Empty<string>(),
        }, "LocalNetworkSubnets missing or not a string array");
    }

    [Fact(DisplayName = "S-01 missing or incorrectly typed security fields fail closed: non-array LocalNetworkSubnets")]
    public void HostShapeRejectsNonArrayLocalNetworkSubnets()
    {
        AssertInvalidNetworkShape(new
        {
            BaseUrl = "",
            RequireHttps = false,
            EnableRemoteAccess = false,
            LocalNetworkSubnets = "192.168.1.0/24",
            KnownProxies = Array.Empty<string>(),
        }, "LocalNetworkSubnets missing or not a string array");
    }

    [Fact(DisplayName = "S-01 missing or incorrectly typed security fields fail closed: missing KnownProxies")]
    public void HostShapeRejectsMissingKnownProxies()
    {
        AssertInvalidNetworkShape(new
        {
            BaseUrl = "",
            RequireHttps = true,
            EnableRemoteAccess = false,
            LocalNetworkSubnets = Array.Empty<string>(),
        }, "KnownProxies missing or not a string array");
    }

    [Fact(DisplayName = "S-01 missing or incorrectly typed security fields fail closed: non-array KnownProxies")]
    public void HostShapeRejectsNonArrayKnownProxies()
    {
        AssertInvalidNetworkShape(new
        {
            BaseUrl = "",
            RequireHttps = true,
            EnableRemoteAccess = false,
            LocalNetworkSubnets = Array.Empty<string>(),
            KnownProxies = "proxy",
        }, "KnownProxies missing or not a string array");
    }

    [Fact(DisplayName = "S-01 a present null BaseUrl retains Jellyfin's empty default")]
    public void HostSnapshotUsesTheEmptyBaseUrlDefault()
    {
        var network = new NetworkSettings { BaseUrl = null };
        var policy = HostSettings.Read(CreateHost(network));

        Assert.True(policy.Resolved);
        Assert.Equal(string.Empty, policy.BaseUrl);
    }

    [Fact(DisplayName = "S-01 missing or incorrectly typed HTTPS listener fails closed")]
    public void HostSnapshotRejectsAMissingOrMistypedHttpsListener()
    {
        var manager = new ConfigurationManager(new NetworkSettings());

        Assert.Equal("ListenWithHttps missing or not boolean", UnavailableConfigurationReason(new { ConfigurationManager = manager }));
        Assert.Equal("ListenWithHttps missing or not boolean", UnavailableConfigurationReason(new { ConfigurationManager = manager, ListenWithHttps = "true" }));
    }

    [Fact(DisplayName = "S-01 cached policy owns its network arrays rather than mutable configuration references")]
    public void HostSnapshotOwnsReflectedSubnets()
    {
        var subnets = new[] { "192.168.0.0/16" };
        var network = new NetworkSettings { EnableRemoteAccess = false, LocalNetworkSubnets = subnets };
        var policy = HostSettings.Read(CreateHost(network));

        subnets[0] = "0.0.0.0";

        Assert.True(policy.Resolved);
        Assert.False(Allows(policy, "203.0.113.1"));
    }

    [Fact(DisplayName = "S-01 changing an initializer subnet array does not change request admission")]
    public void HostSnapshotOwnsInitializedSubnets()
    {
        var subnets = new[] { "192.0.2.0/24" };
        var policy = new HostSettings { Resolved = true, EnableRemoteAccess = false, LocalNetworkSubnets = subnets };

        subnets[0] = "0.0.0.0";

        Assert.True(Allows(policy, "192.0.2.18"));
        Assert.False(Allows(policy, "203.0.113.18"));
    }

    [Fact(DisplayName = "S-01 changing an initializer proxy array does not change proxy trust")]
    public void HostSnapshotOwnsInitializedProxies()
    {
        var trusted = IPAddress.Parse("198.51.100.12");
        var foreign = IPAddress.Parse("198.51.100.19");
        var proxies = new[] { trusted.ToString() };
        var policy = new HostSettings { Resolved = true, EnableRemoteAccess = false, KnownProxies = proxies };

        proxies[0] = foreign.ToString();

        Assert.True(policy.IsKnownProxy(trusted));
        Assert.False(policy.IsKnownProxy(foreign));
    }

    [Fact(DisplayName = "S-01 a caller cannot rewrite cached subnets through a policy getter")]
    public void HostSnapshotProtectsTheSubnetView()
    {
        var subnets = new[] { "192.0.2.0/24" };
        var network = new NetworkSettings { EnableRemoteAccess = false, LocalNetworkSubnets = subnets };
        var policy = HostSettings.Read(CreateHost(network));

        subnets[0] = "0.0.0.0";
        AttemptOverwrite(policy.LocalNetworkSubnets, "0.0.0.0");

        Assert.True(Allows(policy, "192.0.2.18"));
        Assert.False(Allows(policy, "203.0.113.18"));
    }

    [Fact(DisplayName = "S-01 a caller cannot rewrite cached proxies through a policy getter")]
    public void HostSnapshotProtectsTheProxyView()
    {
        var trusted = IPAddress.Parse("198.51.100.12");
        var foreign = IPAddress.Parse("198.51.100.19");
        var proxies = new[] { trusted.ToString() };
        var network = new NetworkSettings { EnableRemoteAccess = false, KnownProxies = proxies };
        var policy = HostSettings.Read(CreateHost(network));

        proxies[0] = foreign.ToString();
        AttemptOverwrite(policy.KnownProxies, foreign.ToString());

        Assert.True(policy.IsKnownProxy(trusted));
        Assert.False(policy.IsKnownProxy(foreign));
    }

    private static HostSettings CreateDomainProxyPolicy() => new()
    {
        Resolved = true,
        EnableRemoteAccess = false,
        KnownProxies = new[] { "10.0.0.1", "10.0.0.2" },
        LocalNetworkSubnets = new[] { "192.168.1.0/24" },
    };

    private static bool Allows(HostSettings policy, string address, string? forwardedFor = null)
    {
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse(address);
        if (forwardedFor is not null)
        {
            context.Request.Headers["X-Forwarded-For"] = forwardedFor;
        }

        return policy.AllowsRequest(context);
    }

    private static HostSettings ReadConfiguredNetwork(bool requireHttps, bool listenWithHttps)
    {
        var network = new NetworkSettings
        {
            BaseUrl = "media/",
            RequireHttps = requireHttps,
            EnableRemoteAccess = false,
            LocalNetworkSubnets = new[] { "192.0.2.0/24" },
            KnownProxies = new[] { "198.51.100.5" },
        };
        return HostSettings.Read(CreateHost(network, listenWithHttps));
    }

    private static object CreateHost(object? network, bool listenWithHttps = false) =>
        new { ConfigurationManager = new ConfigurationManager(network), ListenWithHttps = listenWithHttps };

    private static void AssertInvalidNetworkShape(object network, string reason)
    {
        var log = new HostLogger();
        var policy = HostSettings.Read(CreateHost(network, listenWithHttps: false), log);
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Loopback;

        Assert.False(policy.Resolved);
        Assert.False(policy.AllowsRequest(context));
        Assert.False(policy.IsKnownProxy(IPAddress.Loopback));
        Assert.Equal(1, log.Calls);
        Assert.Equal(reason, Assert.IsType<InvalidOperationException>(log.Exception).Message);
    }

    private static string UnavailableConfigurationReason(object host)
    {
        var log = new HostLogger();
        var policy = HostSettings.Read(host, log);

        Assert.False(policy.Resolved);
        Assert.NotNull(log.Warning);
        Assert.Contains("web client", log.Warning, StringComparison.Ordinal);
        Assert.Contains("unchanged", log.Warning, StringComparison.Ordinal);
        return Assert.IsAssignableFrom<InvalidOperationException>(log.Exception).Message;
    }

    private static void AttemptOverwrite(IReadOnlyList<string> values, string replacement)
    {
        if (values is IList<string> list)
        {
            try
            {
                list[0] = replacement;
            }
            catch (NotSupportedException)
            {
                // An exposed read-only view may reject writes through IList.
            }
        }
    }

    private sealed class ConfigurationManager(object? network)
    {
        public object? GetConfiguration(string name) => name == "network" ? network : null;
    }

    private sealed class ThrowingConfigurationManager(Exception failure)
    {
        public object? GetConfiguration(string name) => throw failure;
    }

    private sealed class NetworkSettings
    {
        public string? BaseUrl { get; init; } = string.Empty;
        public bool RequireHttps { get; init; }
        public bool EnableRemoteAccess { get; init; } = true;
        public string[] LocalNetworkSubnets { get; init; } = Array.Empty<string>();
        public string[] KnownProxies { get; init; } = Array.Empty<string>();
    }

    private sealed class HostLogger(bool warningsEnabled = true) : ILogger
    {
        public int Calls { get; private set; }
        public string? Warning { get; private set; }
        public string? OriginalFormat { get; private set; }
        public EventId EventId { get; private set; }
        public Exception? Exception { get; private set; }

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel level) => warningsEnabled;

        public void Log<TState>(LogLevel level, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            Calls++;
            if (level == LogLevel.Warning)
            {
                Warning = formatter(state, exception);
                OriginalFormat = (state as IEnumerable<KeyValuePair<string, object?>>)
                    ?.SingleOrDefault(field => field.Key == "{OriginalFormat}").Value as string;
                EventId = eventId;
                Exception = exception;
            }
        }
    }
}
