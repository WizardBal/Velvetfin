using System.Collections.Immutable;
using System.Net;
using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class NetworkLanTests
{
    private const string PolicyLabel = "VF-0017 VF-0412 LAN exclusions and default ranges match Jellyfin ";
    private const string BootLabel = "VF-0412 excluded clients cannot obtain injected boot resources ";

    private static readonly LanCase ExcludedIpv4 =
        new(["192.168.0.0/16", "!192.168.1.20/32"], "192.168.1.20", false);
    private static readonly LanCase ExcludedMappedIpv4 =
        new(["192.168.0.0/16", "!192.168.1.20/32"], "::ffff:192.168.1.20", false);
    private static readonly LanCase NeighborIpv4 =
        new(["192.168.0.0/16", "!192.168.1.20/32"], "192.168.1.21", true);
    private static readonly LanCase ExcludedIpv6 =
        new(["fd00::/8", "!fd00::20/128"], "fd00::20", false);
    private static readonly LanCase NeighborIpv6 =
        new(["fd00::/8", "!fd00::20/128"], "fd00::21", true);
    private static readonly LanCase ExclusionOnlyDefaultLocal =
        new(["!192.168.1.20/32"], "192.168.1.21", true);
    private static readonly LanCase ExclusionOnlyBlockedPeer =
        new(["!192.168.1.20/32"], "192.168.1.20", false);
    private static readonly LanCase MalformedRangesDefaultLocal =
        new(["!", "!not-a-network", "not-a-network", " ", null!], "192.168.1.21", true);
    private static readonly LanCase MalformedRangesRejectPublic =
        new(["!", "!not-a-network", "not-a-network"], "203.0.113.2", false);
    private static readonly LanCase ExcludedIpv4Loopback =
        new(["!127.0.0.0/8", "!::1/128", "10.0.0.0/8"], "127.0.0.2", true);
    private static readonly LanCase ExcludedIpv6Loopback =
        new(["!127.0.0.0/8", "!::1/128", "10.0.0.0/8"], "::1", true);
    private static readonly LanCase ExcludedMappedLoopback =
        new(["!127.0.0.0/8", "10.0.0.0/8"], "::ffff:127.0.0.2", true);
    private static readonly LanCase DeprecatedSiteLocalIpv6 =
        new([], "fec0::22", true);
    private static readonly LanCase LinkLocalIpv6 =
        new([], "fe80::22", false);
    private static readonly LanCase LinkLocalIpv4 =
        new([], "169.254.6.1", false);
    private static readonly LanCase Ipv4WildcardIpv4Peer =
        new(["0.0.0.0"], "203.0.113.2", true);
    private static readonly LanCase Ipv4WildcardIpv6Peer =
        new(["0.0.0.0"], "2001:db8::2", false);
    private static readonly LanCase Ipv6WildcardIpv6Peer =
        new(["::"], "2001:db8::2", true);
    private static readonly LanCase Ipv6WildcardIpv4Peer =
        new(["::"], "203.0.113.2", false);
    private static readonly LanCase ExcludedIpv4Wildcard =
        new(["0.0.0.0", "!0.0.0.0"], "203.0.113.2", false);
    private static readonly LanCase ExcludedIpv6Wildcard =
        new(["::", "!::"], "2001:db8::2", false);
    private static readonly LanCase MappedNetworkRejectsMappedPeer =
        new(["::ffff:192.168.1.0/120"], "::ffff:192.168.1.21", false);
    private static readonly LanCase TrimmedConfiguredIpAndExclusion =
        new(["192.168.1.21", " ! 192.168.1.20/32 ", "!bad"], "192.168.1.21", true);

    [Fact(DisplayName = PolicyLabel + "192.168.1.20 192.168.0.0/16,!192.168.1.20/32")]
    public void PolicyExcludedIpv4MatchesJellyfin() => AssertPolicy(ExcludedIpv4);

    [Fact(DisplayName = BootLabel + "192.168.1.20 192.168.0.0/16,!192.168.1.20/32")]
    public Task BootExcludedIpv4FollowsPolicy() => AssertBootRouteAsync(ExcludedIpv4);

    [Fact(DisplayName = PolicyLabel + "::ffff:192.168.1.20 192.168.0.0/16,!192.168.1.20/32")]
    public void PolicyExcludedMappedIpv4MatchesJellyfin() => AssertPolicy(ExcludedMappedIpv4);

    [Fact(DisplayName = BootLabel + "::ffff:192.168.1.20 192.168.0.0/16,!192.168.1.20/32")]
    public Task BootExcludedMappedIpv4FollowsPolicy() => AssertBootRouteAsync(ExcludedMappedIpv4);

    [Fact(DisplayName = PolicyLabel + "192.168.1.21 192.168.0.0/16,!192.168.1.20/32")]
    public void PolicyNeighborIpv4MatchesJellyfin() => AssertPolicy(NeighborIpv4);

    [Fact(DisplayName = BootLabel + "192.168.1.21 192.168.0.0/16,!192.168.1.20/32")]
    public Task BootNeighborIpv4FollowsPolicy() => AssertBootRouteAsync(NeighborIpv4);

    [Fact(DisplayName = PolicyLabel + "fd00::20 fd00::/8,!fd00::20/128")]
    public void PolicyExcludedIpv6MatchesJellyfin() => AssertPolicy(ExcludedIpv6);

    [Fact(DisplayName = BootLabel + "fd00::20 fd00::/8,!fd00::20/128")]
    public Task BootExcludedIpv6FollowsPolicy() => AssertBootRouteAsync(ExcludedIpv6);

    [Fact(DisplayName = PolicyLabel + "fd00::21 fd00::/8,!fd00::20/128")]
    public void PolicyNeighborIpv6MatchesJellyfin() => AssertPolicy(NeighborIpv6);

    [Fact(DisplayName = BootLabel + "fd00::21 fd00::/8,!fd00::20/128")]
    public Task BootNeighborIpv6FollowsPolicy() => AssertBootRouteAsync(NeighborIpv6);

    [Fact(DisplayName = PolicyLabel + "192.168.1.21 !192.168.1.20/32")]
    public void PolicyExclusionOnlyDefaultLocalMatchesJellyfin() => AssertPolicy(ExclusionOnlyDefaultLocal);

    [Fact(DisplayName = BootLabel + "192.168.1.21 !192.168.1.20/32")]
    public Task BootExclusionOnlyDefaultLocalFollowsPolicy() => AssertBootRouteAsync(ExclusionOnlyDefaultLocal);

    [Fact(DisplayName = PolicyLabel + "192.168.1.20 !192.168.1.20/32")]
    public void PolicyExclusionOnlyBlockedPeerMatchesJellyfin() => AssertPolicy(ExclusionOnlyBlockedPeer);

    [Fact(DisplayName = BootLabel + "192.168.1.20 !192.168.1.20/32")]
    public Task BootExclusionOnlyBlockedPeerFollowsPolicy() => AssertBootRouteAsync(ExclusionOnlyBlockedPeer);

    [Fact(DisplayName = PolicyLabel + "192.168.1.21 !,!not-a-network,not-a-network, ,")]
    public void PolicyMalformedRangesDefaultLocalMatchesJellyfin() => AssertPolicy(MalformedRangesDefaultLocal);

    [Fact(DisplayName = BootLabel + "192.168.1.21 !,!not-a-network,not-a-network, ,")]
    public Task BootMalformedRangesDefaultLocalFollowsPolicy() => AssertBootRouteAsync(MalformedRangesDefaultLocal);

    [Fact(DisplayName = PolicyLabel + "203.0.113.2 !,!not-a-network,not-a-network")]
    public void PolicyMalformedRangesRejectPublicMatchesJellyfin() => AssertPolicy(MalformedRangesRejectPublic);

    [Fact(DisplayName = BootLabel + "203.0.113.2 !,!not-a-network,not-a-network")]
    public Task BootMalformedRangesRejectPublicFollowsPolicy() => AssertBootRouteAsync(MalformedRangesRejectPublic);

    [Fact(DisplayName = PolicyLabel + "127.0.0.2 !127.0.0.0/8,!::1/128,10.0.0.0/8")]
    public void PolicyExcludedIpv4LoopbackMatchesJellyfin() => AssertPolicy(ExcludedIpv4Loopback);

    [Fact(DisplayName = BootLabel + "127.0.0.2 !127.0.0.0/8,!::1/128,10.0.0.0/8")]
    public Task BootExcludedIpv4LoopbackFollowsPolicy() => AssertBootRouteAsync(ExcludedIpv4Loopback);

    [Fact(DisplayName = PolicyLabel + "::1 !127.0.0.0/8,!::1/128,10.0.0.0/8")]
    public void PolicyExcludedIpv6LoopbackMatchesJellyfin() => AssertPolicy(ExcludedIpv6Loopback);

    [Fact(DisplayName = BootLabel + "::1 !127.0.0.0/8,!::1/128,10.0.0.0/8")]
    public Task BootExcludedIpv6LoopbackFollowsPolicy() => AssertBootRouteAsync(ExcludedIpv6Loopback);

    [Fact(DisplayName = PolicyLabel + "::ffff:127.0.0.2 !127.0.0.0/8,10.0.0.0/8")]
    public void PolicyExcludedMappedLoopbackMatchesJellyfin() => AssertPolicy(ExcludedMappedLoopback);

    [Fact(DisplayName = BootLabel + "::ffff:127.0.0.2 !127.0.0.0/8,10.0.0.0/8")]
    public Task BootExcludedMappedLoopbackFollowsPolicy() => AssertBootRouteAsync(ExcludedMappedLoopback);

    [Fact(DisplayName = PolicyLabel + "fec0::22 ")]
    public void PolicyDeprecatedSiteLocalIpv6MatchesJellyfin() => AssertPolicy(DeprecatedSiteLocalIpv6);

    [Fact(DisplayName = BootLabel + "fec0::22 ")]
    public Task BootDeprecatedSiteLocalIpv6FollowsPolicy() => AssertBootRouteAsync(DeprecatedSiteLocalIpv6);

    [Fact(DisplayName = PolicyLabel + "fe80::22 ")]
    public void PolicyLinkLocalIpv6MatchesJellyfin() => AssertPolicy(LinkLocalIpv6);

    [Fact(DisplayName = BootLabel + "fe80::22 ")]
    public Task BootLinkLocalIpv6FollowsPolicy() => AssertBootRouteAsync(LinkLocalIpv6);

    [Fact(DisplayName = PolicyLabel + "169.254.6.1 ")]
    public void PolicyLinkLocalIpv4MatchesJellyfin() => AssertPolicy(LinkLocalIpv4);

    [Fact(DisplayName = BootLabel + "169.254.6.1 ")]
    public Task BootLinkLocalIpv4FollowsPolicy() => AssertBootRouteAsync(LinkLocalIpv4);

    [Fact(DisplayName = PolicyLabel + "203.0.113.2 0.0.0.0")]
    public void PolicyIpv4WildcardIpv4PeerMatchesJellyfin() => AssertPolicy(Ipv4WildcardIpv4Peer);

    [Fact(DisplayName = BootLabel + "203.0.113.2 0.0.0.0")]
    public Task BootIpv4WildcardIpv4PeerFollowsPolicy() => AssertBootRouteAsync(Ipv4WildcardIpv4Peer);

    [Fact(DisplayName = PolicyLabel + "2001:db8::2 0.0.0.0")]
    public void PolicyIpv4WildcardIpv6PeerMatchesJellyfin() => AssertPolicy(Ipv4WildcardIpv6Peer);

    [Fact(DisplayName = BootLabel + "2001:db8::2 0.0.0.0")]
    public Task BootIpv4WildcardIpv6PeerFollowsPolicy() => AssertBootRouteAsync(Ipv4WildcardIpv6Peer);

    [Fact(DisplayName = PolicyLabel + "2001:db8::2 ::")]
    public void PolicyIpv6WildcardIpv6PeerMatchesJellyfin() => AssertPolicy(Ipv6WildcardIpv6Peer);

    [Fact(DisplayName = BootLabel + "2001:db8::2 ::")]
    public Task BootIpv6WildcardIpv6PeerFollowsPolicy() => AssertBootRouteAsync(Ipv6WildcardIpv6Peer);

    [Fact(DisplayName = PolicyLabel + "203.0.113.2 ::")]
    public void PolicyIpv6WildcardIpv4PeerMatchesJellyfin() => AssertPolicy(Ipv6WildcardIpv4Peer);

    [Fact(DisplayName = BootLabel + "203.0.113.2 ::")]
    public Task BootIpv6WildcardIpv4PeerFollowsPolicy() => AssertBootRouteAsync(Ipv6WildcardIpv4Peer);

    [Fact(DisplayName = PolicyLabel + "203.0.113.2 0.0.0.0,!0.0.0.0")]
    public void PolicyExcludedIpv4WildcardMatchesJellyfin() => AssertPolicy(ExcludedIpv4Wildcard);

    [Fact(DisplayName = BootLabel + "203.0.113.2 0.0.0.0,!0.0.0.0")]
    public Task BootExcludedIpv4WildcardFollowsPolicy() => AssertBootRouteAsync(ExcludedIpv4Wildcard);

    [Fact(DisplayName = PolicyLabel + "2001:db8::2 ::,!::")]
    public void PolicyExcludedIpv6WildcardMatchesJellyfin() => AssertPolicy(ExcludedIpv6Wildcard);

    [Fact(DisplayName = BootLabel + "2001:db8::2 ::,!::")]
    public Task BootExcludedIpv6WildcardFollowsPolicy() => AssertBootRouteAsync(ExcludedIpv6Wildcard);

    [Fact(DisplayName = PolicyLabel + "::ffff:192.168.1.21 ::ffff:192.168.1.0/120")]
    public void PolicyMappedNetworkRejectsMappedPeerMatchesJellyfin() => AssertPolicy(MappedNetworkRejectsMappedPeer);

    [Fact(DisplayName = BootLabel + "::ffff:192.168.1.21 ::ffff:192.168.1.0/120")]
    public Task BootMappedNetworkRejectsMappedPeerFollowsPolicy() => AssertBootRouteAsync(MappedNetworkRejectsMappedPeer);

    [Fact(DisplayName = PolicyLabel + "192.168.1.21 192.168.1.21, ! 192.168.1.20/32 ,!bad")]
    public void PolicyTrimmedConfiguredIpAndExclusionMatchesJellyfin() => AssertPolicy(TrimmedConfiguredIpAndExclusion);

    [Fact(DisplayName = BootLabel + "192.168.1.21 192.168.1.21, ! 192.168.1.20/32 ,!bad")]
    public Task BootTrimmedConfiguredIpAndExclusionFollowsPolicy() => AssertBootRouteAsync(TrimmedConfiguredIpAndExclusion);

    private static void AssertPolicy(LanCase input)
    {
        var context = PeerContext(input.Peer);

        Assert.Equal(input.Allowed, CreatePolicy(input).AllowsRequest(context));
    }

    private static Task AssertBootRouteAsync(LanCase input) =>
        NetworkBootRouteFixture.WithAsync(CreatePolicy(input),
            fixture => fixture.AssertRequestAsync(input.Peer, input.Allowed));

    private static HostSettings CreatePolicy(LanCase input) => new()
    {
        Resolved = true,
        EnableRemoteAccess = false,
        LocalNetworkSubnets = input.Networks,
    };

    private static DefaultHttpContext PeerContext(string peer)
    {
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse(peer);
        return context;
    }

    private sealed record LanCase(ImmutableArray<string> Networks, string Peer, bool Allowed);
}
