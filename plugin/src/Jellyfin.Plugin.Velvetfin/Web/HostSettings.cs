// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Linq;
using System.Net;
using System.Runtime.CompilerServices;
using MediaBrowser.Common.Net;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.Velvetfin.Web;

/// <summary>
/// The server settings Jellyfin uses for /web, including the live network access policy.
/// If the server's policy cannot be read, Velvetfin leaves the web client alone.
/// </summary>
public sealed class HostSettings
{
    private static readonly Action<ILogger, Exception?> LogUnreadableHost = LoggerMessage.Define(
        LogLevel.Warning,
        default,
        "[Velvetfin] Couldn't read the server's base URL settings; Velvetfin will leave the web client unchanged");

    private readonly (string[] Values, IReadOnlyList<string> View) localNetworkSubnets = (Array.Empty<string>(), Array.Empty<string>());
    private readonly (string[] Values, IReadOnlyList<string> View) knownProxies = (Array.Empty<string>(), Array.Empty<string>());
    private Func<HostSettings>? readCurrentPolicy;

    /// <summary>Gets Jellyfin's mount path, empty at the server root or with a leading slash and no trailing slash.</summary>
    [SuppressMessage(
        "Design",
        "CA1056:URI-like properties should not be strings",
        Justification = "The Jellyfin setting supplies an optional mount path. An empty string denotes the server root, and middleware appends route suffixes to the path.")]
    public string BaseUrl { get; init; } = string.Empty;

    /// <summary>Gets a value indicating whether Jellyfin redirects plain HTTP to HTTPS.</summary>
    public bool RedirectsToHttps { get; init; }

    /// <summary>Gets a value indicating whether the settings could be read. If not, Velvetfin leaves the web client alone.</summary>
    public bool Resolved { get; init; }

    /// <summary>Gets a value indicating whether clients outside local networks may access Jellyfin.</summary>
    public bool EnableRemoteAccess { get; init; } = true;

    /// <summary>Gets a read-only snapshot of Jellyfin's configured local subnets.</summary>
    public IReadOnlyList<string> LocalNetworkSubnets
    {
        get => this.localNetworkSubnets.View;
        init => this.localNetworkSubnets = CopyNetworkList(value);
    }

    /// <summary>Gets a read-only snapshot of the proxy addresses trusted by Jellyfin.</summary>
    public IReadOnlyList<string> KnownProxies
    {
        get => this.knownProxies.View;
        init => this.knownProxies = CopyNetworkList(value);
    }

    /// <summary>
    /// Reads the settings from Jellyfin's application host.
    /// </summary>
    /// <param name="applicationHost">The IServerApplicationHost passed to the plugin.</param>
    /// <param name="logger">Optional logger.</param>
    /// <returns>The settings.</returns>
    [SuppressMessage(
        "Design",
        "CA1031:Do not catch general exception types",
        Justification = "Late-bound Jellyfin configuration access can fail during cross-version member lookup or invocation. An unresolved policy leaves the native web client in control.")]
    public static HostSettings Read(object? applicationHost, ILogger? logger = null)
    {
        try
        {
            if (applicationHost is null)
            {
                throw new InvalidOperationException("no application host");
            }

            var hostType = applicationHost.GetType();
            var configManager = hostType.GetProperty("ConfigurationManager")?.GetValue(applicationHost)
                ?? throw new InvalidOperationException("ConfigurationManager not found");
            var getConfiguration = configManager.GetType().GetMethod("GetConfiguration", new[] { typeof(string) })
                ?? throw new InvalidOperationException("GetConfiguration(string) not found");
            var network = getConfiguration.Invoke(configManager, new object[] { "network" })
                ?? throw new InvalidOperationException("network configuration missing");
            var networkType = network.GetType();
            var baseProperty = networkType.GetProperty("BaseUrl")
                ?? throw new InvalidOperationException("BaseUrl not found");
            var baseValue = baseProperty.GetValue(network);
            if (baseProperty.PropertyType != typeof(string) || (baseValue is not null && baseValue is not string))
            {
                throw new InvalidOperationException("BaseUrl has an unexpected type");
            }

            var baseUrl = (string?)baseValue ?? string.Empty;
            var requireHttps = networkType.GetProperty("RequireHttps")?.GetValue(network) is bool required
                ? required
                : throw new InvalidOperationException("RequireHttps missing or not boolean");
            var listenWithHttps = hostType.GetProperty("ListenWithHttps")?.GetValue(applicationHost) is bool listening
                ? listening
                : throw new InvalidOperationException("ListenWithHttps missing or not boolean");
            var remoteAccess = networkType.GetProperty("EnableRemoteAccess")?.GetValue(network) is bool remote
                ? remote
                : throw new InvalidOperationException("EnableRemoteAccess missing or not boolean");
            var localNetworks = networkType.GetProperty("LocalNetworkSubnets")?.GetValue(network) as string[]
                ?? throw new InvalidOperationException("LocalNetworkSubnets missing or not a string array");
            var proxies = networkType.GetProperty("KnownProxies")?.GetValue(network) as string[]
                ?? throw new InvalidOperationException("KnownProxies missing or not a string array");

            return Snapshot(
                baseUrl,
                requireHttps && listenWithHttps,
                remoteAccess,
                localNetworks,
                proxies,
                () => Read(applicationHost));
        }
        catch (Exception ex)
        {
            if (logger is not null)
            {
                LogUnreadableHost(logger, ex);
            }

            return new HostSettings { Resolved = false };
        }
    }

    /// <summary>
    /// Normalizes a base URL the same way Jellyfin's NetworkConfiguration does.
    /// </summary>
    /// <param name="value">Raw value.</param>
    /// <returns>"" or "/prefix".</returns>
    public static string Normalize(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return string.Empty;
        }

        if (value[0] != '/')
        {
            value = "/" + value;
        }

        return value.TrimEnd('/');
    }

    /// <summary>Gets a fresh network-policy snapshot when backed by an application host.</summary>
    /// <returns>The current settings, or an unresolved snapshot if the read fails.</returns>
    public HostSettings CurrentNetworkPolicy() => this.readCurrentPolicy?.Invoke() ?? this;

    /// <summary>Checks a transport peer against the explicit trusted proxy list.</summary>
    /// <param name="address">Transport peer.</param>
    /// <returns>Whether forwarding headers may be trusted.</returns>
    public bool IsKnownProxy(IPAddress? address) => this.Resolved && address is not null && this.knownProxies.Values.Any(value => Contains(value, address));

    /// <summary>Applies remote access before serving any Velvetfin resource.</summary>
    /// <param name="context">Request with its original peer and forwarding headers.</param>
    /// <returns>Whether Jellyfin's local-network policy permits the request.</returns>
    public bool AllowsRequest(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        if (!this.Resolved)
        {
            return false;
        }

        if (this.EnableRemoteAccess)
        {
            return true;
        }

        var address = context.Connection.RemoteIpAddress;
        if (this.IsKnownProxy(address) && context.Request.Headers.TryGetValue("X-Forwarded-For", out var forwardedFor))
        {
            foreach (var value in forwardedFor.ToString().Split(',').Reverse())
            {
                if (!IPAddress.TryParse(value.Trim(), out var forwarded))
                {
                    return false;
                }

                address = forwarded;
                if (!this.IsKnownProxy(address))
                {
                    break;
                }
            }
        }

        if (address is null)
        {
            return false;
        }

        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        // Jellyfin always treats loopback as local, then applies configured LAN
        // exclusions before the positive subnets (NetworkManager.IsInLocalNetwork).
        if (IPAddress.IsLoopback(address))
        {
            return true;
        }

        var configured = this.localNetworkSubnets.Values.Select(value => value?.Trim() ?? string.Empty).ToArray();
        if (configured.Any(value => value.StartsWith('!') && Contains(value[1..].Trim(), address, true)))
        {
            return false;
        }

        var networks = configured.Where(value => !value.StartsWith('!') &&
            (IPAddress.TryParse(value, out _) || IPNetwork.TryParse(value, out _))).ToArray();

        // Exclusions alone (and invalid entries) do not disable Jellyfin's
        // default private/loopback ranges. Link-local ranges are not included.
        if (networks.Length == 0)
        {
            networks = new[] { "127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "::1/128", "fec0::/10", "fc00::/7" };
        }

        return networks.Any(value => Contains(value, address, true));
    }

    /// <summary>Reads the network policy from Jellyfin's registered configuration manager, with an application host fallback when the manager is absent.</summary>
    /// <param name="services">Services registered by Jellyfin.</param>
    /// <param name="applicationHost">Jellyfin's application host, when available.</param>
    /// <returns>The current network policy, or an unresolved snapshot that leaves the native web client in control.</returns>
    [SuppressMessage(
        "Design",
        "CA1031:Do not catch general exception types",
        Justification = "Resolving and calling Jellyfin's registered configuration service can fail with direct I/O or cross-version binding errors. An unresolved policy leaves the native web client in control.")]
    internal static HostSettings ReadFromServices(IServiceProvider services, IServerApplicationHost? applicationHost)
    {
        try
        {
            return ReadRegisteredPolicy(services, applicationHost) ?? Read(applicationHost);
        }
        catch (Exception)
        {
            // The middleware reports an unavailable policy once before stepping aside.
            return new HostSettings { Resolved = false };
        }
    }

    private static (string[] Values, IReadOnlyList<string> View) CopyNetworkList(IReadOnlyList<string> source)
    {
        var values = source.ToArray();
        return (values, Array.AsReadOnly(values));
    }

    private static bool Contains(string value, IPAddress address, bool localSubnet = false)
    {
        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        if (IPAddress.TryParse(value, out var single))
        {
            // Only LAN configuration gives these literals their documented /0
            // meaning. Never turn a trusted-proxy literal into wildcard trust.
            if (localSubnet && (single.Equals(IPAddress.Any) || single.Equals(IPAddress.IPv6Any)))
            {
                return single.AddressFamily == address.AddressFamily;
            }

            return address.Equals(single.IsIPv4MappedToIPv6 ? single.MapToIPv4() : single);
        }

        return IPNetwork.TryParse(value, out var network) && network.Contains(address);
    }

    // Keep the version-sensitive call outside the guarded method's JIT boundary.
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static HostSettings? ReadRegisteredPolicy(IServiceProvider services, IServerApplicationHost? applicationHost)
    {
        var manager = services.GetService<IServerConfigurationManager>();
        if (manager is null || applicationHost is null)
        {
            return null;
        }

        var network = manager.GetNetworkConfiguration()
            ?? throw new InvalidOperationException("network configuration missing");
        var localNetworks = network.LocalNetworkSubnets
            ?? throw new InvalidOperationException("LocalNetworkSubnets missing");
        var proxies = network.KnownProxies
            ?? throw new InvalidOperationException("KnownProxies missing");
        return Snapshot(
            network.BaseUrl,
            network.RequireHttps && applicationHost.ListenWithHttps,
            network.EnableRemoteAccess,
            localNetworks,
            proxies,
            () => ReadFromServices(services, applicationHost));
    }

    private static HostSettings Snapshot(
        string? baseUrl,
        bool redirects,
        bool remoteAccess,
        string[] localNetworks,
        string[] proxies,
        Func<HostSettings> readCurrent) => new()
    {
        BaseUrl = Normalize(baseUrl),
        RedirectsToHttps = redirects,
        EnableRemoteAccess = remoteAccess,
        LocalNetworkSubnets = localNetworks,
        KnownProxies = proxies,
        Resolved = true,
        readCurrentPolicy = readCurrent,
    };
}
