// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Net.Http.Headers;

namespace Jellyfin.Plugin.Velvetfin.Web;

/// <summary>
/// Adds Velvetfin to the web client: injects a few tags into index.html and serves
/// the Velvetfin files from {BaseUrl}/web/velvetfin/. Every other request passes straight through.
/// It mirrors the checks Jellyfin applies to /web (base URL, HTTPS redirect, hosting the web client),
/// so it only ever answers requests Jellyfin would have answered with the same page.
/// </summary>
public sealed class VelvetfinMiddleware
{
    private const byte BrotliQuality = 6;
    private const string ScriptResource = "Velvetfin.velvetfin.js";

    private static readonly Dictionary<string, (string Resource, string ContentType, bool Compressible)> StaticAssets =
        new(StringComparer.OrdinalIgnoreCase)
        {
            ["dashboard.css"] = ("Velvetfin.dashboard.css", "text/css; charset=utf-8", true),
            ["details.css"] = ("Velvetfin.details.css", "text/css; charset=utf-8", true),
            ["browse.css"] = ("Velvetfin.browse.css", "text/css; charset=utf-8", true),
            ["customize.css"] = ("Velvetfin.customize.css", "text/css; charset=utf-8", true),
            ["sidebar.css"] = ("Velvetfin.sidebar.css", "text/css; charset=utf-8", true),
            ["boot.js"] = ("Velvetfin.boot.js", "text/javascript; charset=utf-8", true),
            ["customize.js"] = ("Velvetfin.customize.js", "text/javascript; charset=utf-8", true),
            ["details.js"] = ("Velvetfin.details.js", "text/javascript; charset=utf-8", true),
            ["repairs.js"] = ("Velvetfin.repairs.js", "text/javascript; charset=utf-8", true),
            ["browse.js"] = ("Velvetfin.browse.js", "text/javascript; charset=utf-8", true),
            ["services.js"] = ("Velvetfin.services.js", "text/javascript; charset=utf-8", true),
            ["preview.js"] = ("Velvetfin.preview.js", "text/javascript; charset=utf-8", true),
            ["sidebar.js"] = ("Velvetfin.sidebar.js", "text/javascript; charset=utf-8", true),
            ["velvetfin.js"] = (ScriptResource, "text/javascript; charset=utf-8", true),
            ["inter.woff2"] = ("Velvetfin.inter.woff2", "font/woff2", false),
        };

    private static readonly Action<ILogger, bool, bool, Exception?> LogInactive = LoggerMessage.Define<bool, bool>(
        LogLevel.Information,
        default,
        "[Velvetfin] Not active (web client hosted: {Hosted}, server settings read: {Resolved})");

    private static readonly Action<ILogger, Exception?> LogUnavailableNetworkPolicy = LoggerMessage.Define(
        LogLevel.Warning,
        default,
        "[Velvetfin] Couldn't read the server network policy; Velvetfin will leave the web client unchanged");

    private static readonly Action<ILogger, string, Exception?> LogServeFailure = LoggerMessage.Define<string>(
        LogLevel.Error,
        default,
        "[Velvetfin] Failed to serve {Path}; falling back to the standard web client");

    private static readonly Action<ILogger, Exception?> LogMalformedIndex = LoggerMessage.Define(
        LogLevel.Warning,
        default,
        "[Velvetfin] index.html has no </head>; not injecting");

    private readonly RequestDelegate next;
    private readonly ILogger<VelvetfinMiddleware> logger;
    private readonly bool enabled;
    private readonly bool redirectsToHttps;
    private readonly HostSettings host;
    private readonly string webRoot;
    private readonly string assetRoot;
    private readonly string indexPath;
    private readonly WebClientCompatibility webCompatibility;
    private readonly TimeProvider timeProvider;
    private readonly Lock networkGate = new();
    private readonly Dictionary<string, Payload> resourceCache = new(StringComparer.Ordinal);
    private readonly Lock sync = new();
    private HostSettings? networkPolicy;
    private long networkPolicyAt;
    private int networkWarning;

    private Built? cachedBuild;
    private IndexCache? index;

    /// <summary>
    /// Initializes a new instance of the <see cref="VelvetfinMiddleware"/> class.
    /// </summary>
    /// <param name="next">Next middleware.</param>
    /// <param name="logger">Logger.</param>
    /// <param name="host">Server settings read at startup.</param>
    /// <param name="configuration">The app configuration (for Jellyfin's "hostwebclient" switch).</param>
    /// <param name="timeProvider">Clock for bounded network and web-client compatibility caches.</param>
    public VelvetfinMiddleware(RequestDelegate next, ILogger<VelvetfinMiddleware> logger, HostSettings host, IConfiguration configuration, TimeProvider? timeProvider = null)
    {
        ArgumentNullException.ThrowIfNull(host);
        this.next = next;
        this.logger = logger;
        this.redirectsToHttps = host.RedirectsToHttps;
        this.host = host;
        this.timeProvider = timeProvider ?? TimeProvider.System;
        this.webRoot = host.BaseUrl + "/web/";
        this.assetRoot = this.webRoot + "velvetfin/";
        this.indexPath = this.webRoot + "index.html";
        this.webCompatibility = new WebClientCompatibility(logger, this.timeProvider);

        // Same switch Jellyfin's Startup.Configure uses to decide whether it serves /web at all.
        var hostsWebClient = configuration.GetValue<bool>("hostwebclient");
        this.enabled = host.Resolved && hostsWebClient;
        if (!this.enabled)
        {
            LogInactive(this.logger, hostsWebClient, host.Resolved, null);
            if (!host.Resolved)
            {
                this.networkWarning = 1;
                LogUnavailableNetworkPolicy(this.logger, null);
            }
        }
    }

    /// <summary>
    /// Handles a request.
    /// </summary>
    /// <param name="context">The HTTP context.</param>
    /// <returns>A task.</returns>
    [SuppressMessage(
        "Design",
        "CA1031:Do not catch general exception types",
        Justification = "The owned serving code may fail during web file reads, asset preparation or host response writes. Aborted requests stop quietly, and only an unstarted response can fall through to Jellyfin.")]
    public async Task InvokeAsync(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        var plugin = Plugin.Instance;
        var request = context.Request;
        if (!this.enabled
            || plugin is null
            || !plugin.ConfigurationAvailable
            || !(HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method)))
        {
            await this.next(context).ConfigureAwait(false);
            return;
        }

        var path = request.Path.Value ?? string.Empty;
        var isAsset = path.StartsWith(this.assetRoot, StringComparison.OrdinalIgnoreCase);
        var isIndex = path.Equals(this.webRoot, StringComparison.OrdinalIgnoreCase)
            || path.Equals(this.indexPath, StringComparison.OrdinalIgnoreCase);
        if (!isAsset && !isIndex)
        {
            await this.next(context).ConfigureAwait(false);
            return;
        }

        var network = this.CurrentNetworkPolicy();
        if (!network.Resolved || !network.AllowsRequest(context)
            || ((this.redirectsToHttps || network.RedirectsToHttps) && !request.IsHttps && !(network.IsKnownProxy(context.Connection.RemoteIpAddress)
                && string.Equals(request.Headers["X-Forwarded-Proto"].ToString().Split(',')[0].Trim(), "https", StringComparison.OrdinalIgnoreCase))))
        {
            await this.next(context).ConfigureAwait(false);
            return;
        }

        try
        {
            if (isAsset)
            {
                if (this.webCompatibility.Allows(plugin.Paths.WebPath)
                    && await this.TryServeAssetAsync(context, plugin, path[this.assetRoot.Length..]).ConfigureAwait(false))
                {
                    return;
                }
            }
            else if (this.webCompatibility.Allows(plugin.Paths.WebPath)
                && await this.TryServeIndexAsync(context, plugin).ConfigureAwait(false))
            {
                return;
            }
        }
        catch (Exception) when (context.RequestAborted.IsCancellationRequested)
        {
            // The browser went away mid-response; nothing to do.
            return;
        }
        catch (Exception ex)
        {
            LogServeFailure(this.logger, path, ex);
            if (context.Response.HasStarted)
            {
                return;
            }
        }

        await this.next(context).ConfigureAwait(false);
    }

    /// <summary>
    /// Picks br or gzip from an Accept-Encoding header, honouring q=0.
    /// </summary>
    /// <param name="header">The header value.</param>
    /// <returns>"br", "gzip" or null.</returns>
    internal static string? PickEncoding(string header)
    {
        bool brotli = false, gzip = false;
        foreach (var part in header.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var pieces = part.Split(';', StringSplitOptions.TrimEntries);
            var q = 1.0;
            for (var i = 1; i < pieces.Length; i++)
            {
                if (pieces[i].StartsWith("q=", StringComparison.OrdinalIgnoreCase)
                    && double.TryParse(pieces[i][2..], NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed))
                {
                    q = parsed;
                }
            }

            if (q <= 0)
            {
                continue;
            }

            if (string.Equals(pieces[0], "br", StringComparison.OrdinalIgnoreCase))
            {
                brotli = true;
            }
            else if (string.Equals(pieces[0], "gzip", StringComparison.OrdinalIgnoreCase))
            {
                gzip = true;
            }
        }

        if (brotli)
        {
            return "br";
        }

        return gzip ? "gzip" : null;
    }

    private static string BuildTags(Built built)
    {
        var v = built.Version;
        var json = built.ConfigJsonText.Replace("<", "\\u003c", StringComparison.Ordinal);
        var sb = new StringBuilder();
        sb.Append("\n<!-- Velvetfin -->\n");
        if (built.Config.ThemeEnabled)
        {
            sb.Append("<link rel=\"stylesheet\" id=\"velvetfin-theme\" href=\"velvetfin/theme.css?v=").Append(v).Append("\">\n");
            sb.Append("<link rel=\"stylesheet\" id=\"velvetfin-details\" data-href=\"velvetfin/details.css?v=").Append(v).Append("\" disabled>\n");
            sb.Append("<link rel=\"stylesheet\" id=\"velvetfin-dashboard\" data-href=\"velvetfin/dashboard.css?v=").Append(v).Append("\" disabled>\n");
        }

        // The home stylesheet and script also carry the per-user settings dialog, so they always load.
        sb.Append("<link rel=\"stylesheet\" id=\"velvetfin-home\" href=\"velvetfin/home.css?v=").Append(v).Append("\">\n");
        sb.Append("<script type=\"application/json\" id=\"velvetfin-config\">").Append(json).Append("</script>\n");
        sb.Append("<script src=\"velvetfin/boot.js?v=").Append(v).Append("\"></script>\n");
        sb.Append("<script defer src=\"velvetfin/velvetfin.js?v=").Append(v).Append("\"></script>\n");
        return sb.ToString();
    }

    private static async Task WriteAsync(HttpContext context, Payload payload, string etagBase, bool immutable)
    {
        var response = context.Response;
        var body = payload.Raw;
        string? encoding = null;
        if (payload.Compressible && payload.Raw.Length > 1024)
        {
            // These responses skip Jellyfin's compression middleware (it sits further down the pipeline).
            response.Headers.Vary = "Accept-Encoding";
            encoding = PickEncoding(context.Request.Headers.AcceptEncoding.ToString());
            if (encoding == "br")
            {
                body = payload.Brotli;
            }
            else if (encoding == "gzip")
            {
                body = payload.Gzip;
            }
        }

        var etag = "\"" + etagBase + (encoding is null ? string.Empty : "-" + encoding) + "\"";
        response.Headers.CacheControl = immutable ? "public, max-age=31536000, immutable" : "no-cache";
        response.Headers.ETag = etag;
        response.Headers["X-Content-Type-Options"] = "nosniff";

        var ifNoneMatch = context.Request.Headers.IfNoneMatch.ToString();
        if (!string.IsNullOrEmpty(ifNoneMatch)
            && EntityTagHeaderValue.TryParseStrictList(new[] { ifNoneMatch }, out var tags)
            && tags.Any(tag => tag.Equals(EntityTagHeaderValue.Any) || tag.Compare(new EntityTagHeaderValue(etag), useStrongComparison: false)))
        {
            response.StatusCode = StatusCodes.Status304NotModified;
            return;
        }

        response.StatusCode = StatusCodes.Status200OK;
        response.ContentType = payload.ContentType;
        if (encoding is not null)
        {
            response.Headers.ContentEncoding = encoding;
        }

        response.ContentLength = body.Length;
        if (!HttpMethods.IsHead(context.Request.Method))
        {
            await response.Body.WriteAsync(body, context.RequestAborted).ConfigureAwait(false);
        }
    }

    private HostSettings CurrentNetworkPolicy()
    {
        lock (this.networkGate)
        {
            var now = this.timeProvider.GetTimestamp();
            if (this.networkPolicy is not null && this.timeProvider.GetElapsedTime(this.networkPolicyAt, now) is var elapsed
                && elapsed >= TimeSpan.Zero && elapsed < TimeSpan.FromSeconds(2))
            {
                return this.networkPolicy;
            }

            var policy = this.host.CurrentNetworkPolicy();
            this.networkPolicy = policy;
            this.networkPolicyAt = now;
            if (!policy.Resolved && Interlocked.Exchange(ref this.networkWarning, 1) == 0)
            {
                LogUnavailableNetworkPolicy(this.logger, null);
            }

            return policy;
        }
    }

    private Built GetBuilt(Plugin plugin)
    {
        var config = plugin.Configuration;
        lock (this.sync)
        {
            if (this.cachedBuild is not null && ReferenceEquals(this.cachedBuild.Config, config))
            {
                return this.cachedBuild;
            }

            var themeCss = Encoding.UTF8.GetBytes(this.ReadResourceText("Velvetfin.theme-core.css"));
            var homeCss = Encoding.UTF8.GetBytes(ThemeCssBuilder.Build(config, this.ReadResourceText("Velvetfin.home.css"), includeFont: true));
            var configJson = JsonSerializer.Serialize(PublicConfig.From(config), PublicConfig.JsonOptions);

            // A compression change also changes the bytes on immutable, versioned URLs.
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            hash.AppendData(new[] { BrotliQuality });
            hash.AppendData(themeCss);
            hash.AppendData(homeCss);
            hash.AppendData(Encoding.UTF8.GetBytes(configJson));
            foreach (var asset in StaticAssets.Values)
            {
                var payload = this.ReadResource(asset.Resource, asset.ContentType, asset.Compressible);
                hash.AppendData(payload.Raw);
                if (asset.Resource == ScriptResource)
                {
                    hash.AppendData(payload.Brotli);
                }
            }

            var version = Convert.ToHexStringLower(hash.GetHashAndReset(), 0, 6);
            this.cachedBuild = new Built(
                config,
                new Payload(themeCss, "text/css; charset=utf-8", true),
                new Payload(homeCss, "text/css; charset=utf-8", true),
                configJson,
                version);
            this.index = null;
            return this.cachedBuild;
        }
    }

    private async Task<bool> TryServeIndexAsync(HttpContext context, Plugin plugin)
    {
        // Use the settings captured in Built, so the tags always match the version they point at.
        var built = this.GetBuilt(plugin);
        var config = built.Config;
        if (!config.ThemeEnabled && !config.HomeEnabled)
        {
            return false;
        }

        var file = Path.Combine(plugin.Paths.WebPath, "index.html");
        var info = new FileInfo(file);
        if (!info.Exists)
        {
            return false;
        }

        var cached = this.index;
        if (cached is null
            || cached.Stamp != info.LastWriteTimeUtc
            || cached.Length != info.Length
            || cached.Version != built.Version)
        {
            var original = await File.ReadAllTextAsync(file, Encoding.UTF8, context.RequestAborted).ConfigureAwait(false);
            var headEnd = original.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
            if (headEnd < 0)
            {
                LogMalformedIndex(this.logger, null);
                return false;
            }

            var injected = original.Insert(headEnd, BuildTags(built));
            var body = Encoding.UTF8.GetBytes(injected);
            var etag = "mq-" + built.Version + "-" + Convert.ToHexStringLower(SHA256.HashData(body));
            cached = new IndexCache(info.LastWriteTimeUtc, info.Length, built.Version, new Payload(body, "text/html; charset=utf-8", true), etag);
            this.index = cached;
        }

        await WriteAsync(context, cached.Html, cached.ETag, immutable: false).ConfigureAwait(false);
        return true;
    }

    private async Task<bool> TryServeAssetAsync(HttpContext context, Plugin plugin, string name)
    {
        var built = this.GetBuilt(plugin);
        Payload payload;
        if (string.Equals(name, "theme.css", StringComparison.OrdinalIgnoreCase))
        {
            payload = built.ThemeCss;
        }
        else if (string.Equals(name, "home.css", StringComparison.OrdinalIgnoreCase))
        {
            payload = built.HomeCss;
        }
        else if (StaticAssets.TryGetValue(name, out var asset))
        {
            payload = this.ReadResource(asset.Resource, asset.ContentType, asset.Compressible);
        }
        else
        {
            return false;
        }

        // Versioned URLs (?v=current) never change, so browsers may keep them; anything else revalidates.
        var immutable = string.Equals(context.Request.Query["v"], built.Version, StringComparison.Ordinal);
        await WriteAsync(context, payload, "mq-" + built.Version, immutable).ConfigureAwait(false);
        return true;
    }

    private Payload ReadResource(string resource, string contentType, bool compressible)
    {
        lock (this.sync)
        {
            if (this.resourceCache.TryGetValue(resource, out var cached))
            {
                return cached;
            }

            using var stream = typeof(VelvetfinMiddleware).Assembly.GetManifestResourceStream(resource)
                ?? throw new FileNotFoundException("Missing embedded resource " + resource);
            using var memory = new MemoryStream();
            stream.CopyTo(memory);
            var brotli = resource == ScriptResource ? this.ReadResource(ScriptResource + ".br", contentType, false).Raw : null;
            var payload = new Payload(memory.ToArray(), contentType, compressible, brotli);
            this.resourceCache[resource] = payload;
            return payload;
        }
    }

    private string ReadResourceText(string resource) => Encoding.UTF8.GetString(this.ReadResource(resource, "text/plain", false).Raw);

    private sealed record Built(PluginConfiguration Config, Payload ThemeCss, Payload HomeCss, string ConfigJsonText, string Version);

    private sealed record IndexCache(DateTime Stamp, long Length, string Version, Payload Html, string ETag);

    /// <summary>
    /// A response body with lazily built compressed copies (a race only builds the same bytes twice).
    /// </summary>
    private sealed class Payload
    {
        private byte[]? brotli;
        private byte[]? gzip;

        public Payload(byte[] raw, string contentType, bool compressible)
            : this(raw, contentType, compressible, null)
        {
        }

        public Payload(byte[] raw, string contentType, bool compressible, byte[]? brotli)
        {
            this.Raw = raw;
            this.ContentType = contentType;
            this.Compressible = compressible;
            this.brotli = brotli;
        }

        public byte[] Raw { get; }

        public string ContentType { get; }

        public bool Compressible { get; }

        public byte[] Brotli => this.brotli ??= this.Compress(true);

        public byte[] Gzip => this.gzip ??= this.Compress(false);

        private byte[] Compress(bool brotli)
        {
            using var output = new MemoryStream();
            using (Stream compressor = brotli
                ? new BrotliStream(output, new BrotliCompressionOptions { Quality = BrotliQuality }, leaveOpen: true)
                : new GZipStream(output, CompressionLevel.Optimal, leaveOpen: true))
            {
                compressor.Write(this.Raw);
            }

            return output.ToArray();
        }
    }
}
