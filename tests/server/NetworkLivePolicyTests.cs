using Jellyfin.Plugin.Velvetfin.Web;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class NetworkLivePolicyTests
{
    private const string RemotePeer = "203.0.113.20";
    private const string LocalPeer = "192.168.1.3";
    private static readonly TimeSpan PolicyLifetime = TimeSpan.FromSeconds(2);

    [Fact(DisplayName = "live network: remote client initially allowed")]
    public Task LivePolicyInitiallyAllowsRemoteClients() =>
        WithLivePolicy((fixture, _, _) => fixture.AssertRequestAsync(RemotePeer, allowed: true));

    [Fact(DisplayName = "live network: disabling remote access takes effect within two seconds")]
    public Task LivePolicyAppliesRemoteAccessChangeAtExpiry() =>
        WithLivePolicy(async (fixture, network, clock) =>
        {
            await DisableRemoteAccess(fixture, network, clock);

            await fixture.AssertRequestAsync(RemotePeer, allowed: false);
        });

    [Fact(DisplayName = "live network: changed local subnets take effect within two seconds")]
    public Task LivePolicyAppliesAnAddedSubnetAtExpiry() =>
        WithLivePolicy(async (fixture, network, clock) =>
        {
            await AddRemoteSubnet(fixture, network, clock);

            await fixture.AssertRequestAsync(RemotePeer, allowed: true);
        });

    [Fact(DisplayName = "live network: removing a local subnet takes effect within two seconds")]
    public Task LivePolicyAppliesARemovedSubnetAtExpiry() =>
        WithLivePolicy(async (fixture, network, clock) =>
        {
            await RestoreLocalSubnet(fixture, network, clock);

            await fixture.AssertRequestAsync(RemotePeer, allowed: false);
        });

    [Fact(DisplayName = "live network: unknown peer initially uses its own local address")]
    public Task LivePolicyUsesTheImmediateAddressForAnUntrustedPeer() =>
        WithLivePolicy(async (fixture, network, clock) =>
        {
            await RestoreLocalSubnet(fixture, network, clock);
            await fixture.AssertRequestAsync(RemotePeer, allowed: false);

            await fixture.AssertRequestAsync(LocalPeer, allowed: true, forwardedFor: RemotePeer);
        });

    [Fact(DisplayName = "live network: changed trusted proxies take effect within two seconds")]
    public Task LivePolicyAppliesAChangedTrustedProxyAtExpiry() =>
        WithLivePolicy(async (fixture, network, clock) =>
        {
            await RestoreLocalSubnet(fixture, network, clock);
            await fixture.AssertRequestAsync(RemotePeer, allowed: false);
            await fixture.AssertRequestAsync(LocalPeer, allowed: true, forwardedFor: RemotePeer);
            network.KnownProxies = [LocalPeer];
            clock.Advance(PolicyLifetime);

            await fixture.AssertRequestAsync(LocalPeer, allowed: false, forwardedFor: RemotePeer);
        });

    private static Task WithLivePolicy(Func<NetworkBootRouteFixture, FakeNetworkConfig, ManualWebTime, Task> test)
    {
        var network = new FakeNetworkConfig
        {
            LocalNetworkSubnets = ["192.168.0.0/16", "127.0.0.0/8", "::1/128"],
        };
        var owner = new FakeAppHost(new FakeConfigManager(network), https: true);
        var policy = HostSettings.Read(owner);
        var clock = new ManualWebTime();
        return NetworkBootRouteFixture.WithAsync(policy, fixture => test(fixture, network, clock), clock);
    }

    private static async Task DisableRemoteAccess(
        NetworkBootRouteFixture fixture, FakeNetworkConfig network, ManualWebTime clock)
    {
        await fixture.AssertRequestAsync(RemotePeer, allowed: true);
        network.EnableRemoteAccess = false;
        clock.Advance(PolicyLifetime);
    }

    private static async Task AddRemoteSubnet(
        NetworkBootRouteFixture fixture, FakeNetworkConfig network, ManualWebTime clock)
    {
        await DisableRemoteAccess(fixture, network, clock);
        await fixture.AssertRequestAsync(RemotePeer, allowed: false);
        network.LocalNetworkSubnets = ["203.0.113.0/24"];
        clock.Advance(PolicyLifetime);
    }

    private static async Task RestoreLocalSubnet(
        NetworkBootRouteFixture fixture, FakeNetworkConfig network, ManualWebTime clock)
    {
        await AddRemoteSubnet(fixture, network, clock);
        await fixture.AssertRequestAsync(RemotePeer, allowed: true);
        network.LocalNetworkSubnets = ["192.168.0.0/16"];
        clock.Advance(PolicyLifetime);
    }
}
