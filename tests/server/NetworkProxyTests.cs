using System.Net;
using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class NetworkProxyTests
{
    private const string WildcardLabel = "VF-0016 LAN wildcard syntax does not broaden trusted proxy literals ";
    private const string ChainLabel = "VF-0017 network policy handles trusted chains and malformed peers ";
    private const string RemoteLabel = "VF-0017 remote-access policy respected ";
    private const string HttpsLabel = "VF-0016 only known proxy may supply HTTPS ";

    [Fact(DisplayName = WildcardLabel + "0.0.0.0")]
    public void ProxyRejectsIpv4Wildcard() => AssertWildcardIsNotTrusted("0.0.0.0");

    [Fact(DisplayName = WildcardLabel + "::")]
    public void ProxyRejectsIpv6Wildcard() => AssertWildcardIsNotTrusted("::");

    [Fact(DisplayName = ChainLabel + " ")]
    public void ForwardedChainRejectsMissingPeer() =>
        AssertForwardedChain(null, null, allowed: false);

    [Fact(DisplayName = ChainLabel + "192.168.1.12 ")]
    public void ForwardedChainUsesLocalPeerWithoutHeader() =>
        AssertForwardedChain("192.168.1.12", null, allowed: true);

    [Fact(DisplayName = ChainLabel + "203.0.113.2 ")]
    public void ForwardedChainRejectsPublicPeerWithoutHeader() =>
        AssertForwardedChain("203.0.113.2", null, allowed: false);

    [Fact(DisplayName = ChainLabel + "10.1.2.3 (header absent)")]
    public void ForwardedChainUsesTrustedPeerWithoutHeader() =>
        AssertForwardedChain("10.1.2.3", null, allowed: true);

    [Fact(DisplayName = ChainLabel + "10.1.2.3 (empty header)")]
    public void ForwardedChainRejectsEmptyHeader() =>
        AssertForwardedChain("10.1.2.3", "", allowed: false);

    [Fact(DisplayName = ChainLabel + "10.1.2.3 malformed")]
    public void ForwardedChainRejectsMalformedHeader() =>
        AssertForwardedChain("10.1.2.3", "malformed", allowed: false);

    [Fact(DisplayName = ChainLabel + "10.1.2.3 203.0.113.2")]
    public void ForwardedChainRejectsPublicFirstUntrustedHop() =>
        AssertForwardedChain("10.1.2.3", "203.0.113.2", allowed: false);

    [Fact(DisplayName = ChainLabel + "10.1.2.3 192.168.1.12")]
    public void ForwardedChainAcceptsLocalFirstUntrustedHop() =>
        AssertForwardedChain("10.1.2.3", "192.168.1.12", allowed: true);

    [Fact(DisplayName = ChainLabel + "10.1.2.3 192.168.1.12,10.1.2.4")]
    public void ForwardedChainWalksBackToLocalAddress() =>
        AssertForwardedChain("10.1.2.3", "192.168.1.12,10.1.2.4", allowed: true);

    [Fact(DisplayName = ChainLabel + "10.1.2.3 10.1.2.4,10.1.2.5")]
    public void ForwardedChainUsesLeftmostPeerWhenAllAreTrusted() =>
        AssertForwardedChain("10.1.2.3", "10.1.2.4,10.1.2.5", allowed: true);

    [Fact(DisplayName = ChainLabel + "::ffff:192.168.1.2 192.168.1.12")]
    public void ForwardedChainAcceptsMappedTrustedPeer() =>
        AssertForwardedChain("::ffff:192.168.1.2", "192.168.1.12", allowed: true);

    [Fact(DisplayName = "VF-0016 absent and unknown peers never gain forwarding trust")]
    public void ProxyRejectsAbsentAndUnknownPeers()
    {
        var policy = RestrictiveProxyPolicy();

        Assert.False(policy.IsKnownProxy(null));
        Assert.False(policy.IsKnownProxy(IPAddress.Parse("203.0.113.1")));
    }

    [Fact(DisplayName = RemoteLabel + "192.168.1.12 allowed=False")]
    public Task RemoteAccessDisabledAllowsLocalIpv4() =>
        AssertRemoteRoute("192.168.1.12", remoteAccess: false, allowed: true);

    [Fact(DisplayName = RemoteLabel + "203.0.113.20 allowed=False")]
    public Task RemoteAccessDisabledRejectsPublicIpv4() =>
        AssertRemoteRoute("203.0.113.20", remoteAccess: false, allowed: false);

    [Fact(DisplayName = RemoteLabel + "::ffff:192.168.1.12 allowed=False")]
    public Task RemoteAccessDisabledAllowsMappedLocalIpv4() =>
        AssertRemoteRoute("::ffff:192.168.1.12", remoteAccess: false, allowed: true);

    [Fact(DisplayName = RemoteLabel + "192.168.1.12 allowed=True")]
    public Task RemoteAccessEnabledAllowsLocalIpv4() =>
        AssertRemoteRoute("192.168.1.12", remoteAccess: true, allowed: true);

    [Fact(DisplayName = RemoteLabel + "203.0.113.20 allowed=True")]
    public Task RemoteAccessEnabledAllowsPublicIpv4() =>
        AssertRemoteRoute("203.0.113.20", remoteAccess: true, allowed: true);

    [Fact(DisplayName = RemoteLabel + "::ffff:192.168.1.12 allowed=True")]
    public Task RemoteAccessEnabledAllowsMappedLocalIpv4() =>
        AssertRemoteRoute("::ffff:192.168.1.12", remoteAccess: true, allowed: true);

    [Fact(DisplayName = HttpsLabel + "False http")]
    public Task HttpsRejectsUntrustedHttp() =>
        AssertHttpsRoute(trustedProxy: false, "http", allowed: false);

    [Fact(DisplayName = HttpsLabel + "False https")]
    public Task HttpsRejectsUntrustedHttps() =>
        AssertHttpsRoute(trustedProxy: false, "https", allowed: false);

    [Fact(DisplayName = HttpsLabel + "False https,http")]
    public Task HttpsRejectsUntrustedHttpsFirst() =>
        AssertHttpsRoute(trustedProxy: false, "https,http", allowed: false);

    [Fact(DisplayName = HttpsLabel + "False  https , http ")]
    public Task HttpsRejectsUntrustedSpacedHttpsFirst() =>
        AssertHttpsRoute(trustedProxy: false, " https , http ", allowed: false);

    [Fact(DisplayName = HttpsLabel + "False http,https")]
    public Task HttpsRejectsUntrustedHttpFirst() =>
        AssertHttpsRoute(trustedProxy: false, "http,https", allowed: false);

    [Fact(DisplayName = HttpsLabel + "True http")]
    public Task HttpsRejectsTrustedHttp() =>
        AssertHttpsRoute(trustedProxy: true, "http", allowed: false);

    [Fact(DisplayName = HttpsLabel + "True https")]
    public Task HttpsAcceptsTrustedHttps() =>
        AssertHttpsRoute(trustedProxy: true, "https", allowed: true);

    [Fact(DisplayName = HttpsLabel + "True https,http")]
    public Task HttpsAcceptsTrustedHttpsFirst() =>
        AssertHttpsRoute(trustedProxy: true, "https,http", allowed: true);

    [Fact(DisplayName = HttpsLabel + "True  https , http ")]
    public Task HttpsAcceptsTrustedSpacedHttpsFirst() =>
        AssertHttpsRoute(trustedProxy: true, " https , http ", allowed: true);

    [Fact(DisplayName = HttpsLabel + "True http,https")]
    public Task HttpsRejectsTrustedHttpFirst() =>
        AssertHttpsRoute(trustedProxy: true, "http,https", allowed: false);

    private static void AssertWildcardIsNotTrusted(string wildcard)
    {
        var policy = new HostSettings { Resolved = true, KnownProxies = [wildcard] };

        Assert.False(policy.IsKnownProxy(IPAddress.Parse("203.0.113.2")));
        Assert.False(policy.IsKnownProxy(IPAddress.Parse("2001:db8::2")));
    }

    private static void AssertForwardedChain(string? peer, string? forwardedFor, bool allowed)
    {
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = peer is null ? null : IPAddress.Parse(peer);
        if (forwardedFor is not null)
        {
            context.Request.Headers["X-Forwarded-For"] = forwardedFor;
        }

        Assert.Equal(allowed, RestrictiveProxyPolicy().AllowsRequest(context));
    }

    private static HostSettings RestrictiveProxyPolicy() => new()
    {
        Resolved = true,
        EnableRemoteAccess = false,
        KnownProxies = ["10.1.2.3", "10.1.2.0/24", "::ffff:192.168.1.2", "not-an-address"],
    };

    private static Task AssertRemoteRoute(string peer, bool remoteAccess, bool allowed) =>
        NetworkBootRouteFixture.WithAsync(ReadPolicy(remoteAccess: remoteAccess),
            fixture => fixture.AssertRequestAsync(peer, allowed));

    private static Task AssertHttpsRoute(bool trustedProxy, string forwardedProto, bool allowed) =>
        NetworkBootRouteFixture.WithAsync(ReadPolicy(requireHttps: true, knownProxies: ["10.1.2.3"]),
            fixture => fixture.AssertRequestAsync(trustedProxy ? "10.1.2.3" : "10.1.2.4", allowed,
                forwardedProto: forwardedProto));

    private static HostSettings ReadPolicy(bool remoteAccess = true, bool requireHttps = false, string[]? knownProxies = null)
    {
        var network = new FakeNetworkConfig
        {
            EnableRemoteAccess = remoteAccess,
            RequireHttps = requireHttps,
            LocalNetworkSubnets = ["192.168.0.0/16", "127.0.0.0/8", "::1/128"],
            KnownProxies = knownProxies ?? [],
        };
        return HostSettings.Read(new FakeAppHost(new FakeConfigManager(network), https: true));
    }
}
