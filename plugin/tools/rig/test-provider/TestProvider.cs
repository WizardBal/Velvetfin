using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Plugins;
using MediaBrowser.Controller.Providers;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Providers;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Velvetfin.TestProvider;

/// <summary>Explicit test-only plugin instance so the host discovers its API controller.</summary>
public sealed class Plugin : BasePlugin<BasePluginConfiguration>
{
    /// <summary>Initializes the isolated test plugin.</summary>
    public Plugin(IApplicationPaths paths, IXmlSerializer serializer) : base(paths, serializer) { }
    /// <inheritdoc />
    public override string Name => "Velvetfin.TestProvider";
    /// <inheritdoc />
    public override Guid Id => new("d2b05c37-9b02-4b65-9576-bd427cfd2c19");
}

/// <summary>Registers a test-only offline image source in disposable rig servers.</summary>
public sealed class ServiceRegistrator : IPluginServiceRegistrator
{
    /// <inheritdoc />
    public void RegisterServices(IServiceCollection serviceCollection, IServerApplicationHost applicationHost)
        => serviceCollection.AddSingleton<IRemoteImageProvider, RigImageProvider>();
}

/// <summary>Reads per-title fake provider responses from the run's JSON file.</summary>
public sealed class RigImageProvider : IRemoteImageProvider
{
    internal static readonly byte[] ValidPng = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6i0AAAAASUVORK5CYII=");
    private static readonly string ConfigPath = Environment.GetEnvironmentVariable("VELVETFIN_TEST_PROVIDER_CONFIG") ?? string.Empty;

    /// <inheritdoc />
    public string Name => "Velvetfin Test Provider";

    /// <inheritdoc />
    public bool Supports(BaseItem item) => item is not null;

    /// <inheritdoc />
    public IEnumerable<ImageType> GetSupportedImages(BaseItem item) => new[] { ImageType.Logo };

    /// <inheritdoc />
    public async Task<IEnumerable<RemoteImageInfo>> GetImages(BaseItem item, CancellationToken cancellationToken)
    {
        var entry = ReadCase(item.Name);
        Record("offers", item.Name, emptyOffersItemId: entry.Mode == "empty" && entry.ObserveEmptyOffers ? item.Id : null);
        if (entry.Mode == "throw") throw new HttpRequestException("Configured fake provider error");
        if (entry.Mode == "timeout") await Task.Delay(TimeSpan.FromSeconds(30), cancellationToken).ConfigureAwait(false);
        if (entry.Mode == "paced") await Task.Delay(TimeSpan.FromMilliseconds(20), cancellationToken).ConfigureAwait(false);
        if (entry.Mode == "empty") return Array.Empty<RemoteImageInfo>();
        return entry.Images.Select((image, index) => new RemoteImageInfo
        {
            ProviderName = Name,
            Url = (Environment.GetEnvironmentVariable("VELVETFIN_TEST_PROVIDER_BASE") ?? "http://127.0.0.1:9").TrimEnd('/') + $"/VelvetfinTestProvider/images/{Uri.EscapeDataString(item.Name)}/{index}/{image.Mode}"
                + (image.Mode == "corrupt" ? $"?backupItemId={item.Id:N}" : string.Empty),
            Language = image.Language,
            Width = image.Width,
            Height = image.Height,
            VoteCount = image.Votes,
            Type = ImageType.Logo
        }).ToArray();
    }

    internal static void Record(string action, string title, object? backupObservation = null, Guid? emptyOffersItemId = null)
    {
        var file = Environment.GetEnvironmentVariable("VELVETFIN_TEST_PROVIDER_CALLS");
        if (!string.IsNullOrWhiteSpace(file))
        {
            lock (typeof(RigImageProvider))
            {
                var entry = new Dictionary<string, object> { ["action"] = action, ["title"] = title, ["at"] = DateTime.UtcNow };
                if (backupObservation is not null) entry.Add("backupObservation", backupObservation);
                if (emptyOffersItemId is Guid id) entry.Add("emptyOffersItemId", id.ToString("N"));
                File.AppendAllText(file, JsonSerializer.Serialize(entry) + "\n");
            }
        }
    }

    /// <inheritdoc />
    public async Task<HttpResponseMessage> GetImageResponse(string url, CancellationToken cancellationToken)
    {
        var parts = new Uri(url).AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries);
        var mode = parts.LastOrDefault() ?? "valid";
        if (mode == "throw") throw new HttpRequestException("Configured fake image download failure");
        if (mode == "timeout") await Task.Delay(TimeSpan.FromSeconds(30), cancellationToken).ConfigureAwait(false);
        var status = mode == "404" ? HttpStatusCode.NotFound : HttpStatusCode.OK;
        var content = mode == "corrupt" ? new ByteArrayContent(new byte[] { 0, 1, 2, 3 }) : new ByteArrayContent(ValidPng);
        content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/png");
        return new HttpResponseMessage(status) { Content = content };
    }

    private static ProviderCase ReadCase(string title)
    {
        if (string.IsNullOrWhiteSpace(ConfigPath) || !File.Exists(ConfigPath)) return new ProviderCase("empty", Array.Empty<ImageCase>());
        using var document = JsonDocument.Parse(File.ReadAllText(ConfigPath));
        if (!document.RootElement.TryGetProperty("titles", out var titles) || !titles.TryGetProperty(title, out var value))
        {
            if (document.RootElement.TryGetProperty("default", out var fallback)) value = fallback;
            else return new ProviderCase("empty", Array.Empty<ImageCase>());
        }
        var mode = value.TryGetProperty("mode", out var modeValue) ? modeValue.GetString() ?? "offers" : "offers";
        var images = new List<ImageCase>();
        if (value.TryGetProperty("images", out var imageList))
        {
            foreach (var image in imageList.EnumerateArray())
                images.Add(new ImageCase(image.TryGetProperty("language", out var lang) ? lang.GetString() ?? "en" : "en",
                    image.TryGetProperty("width", out var width) ? width.GetInt32() : 1000,
                    image.TryGetProperty("height", out var height) ? height.GetInt32() : 300,
                    image.TryGetProperty("votes", out var votes) ? votes.GetInt32() : 1,
                    image.TryGetProperty("mode", out var imageMode) ? imageMode.GetString() ?? "valid" : "valid"));
        }
        var observe = value.TryGetProperty("observeEmptyOffers", out var observation) && observation.ValueKind == JsonValueKind.True;
        return new ProviderCase(mode, images, observe);
    }

    private sealed record ProviderCase(string Mode, IReadOnlyList<ImageCase> Images, bool ObserveEmptyOffers = false);
    private sealed record ImageCase(string Language, int Width, int Height, int Votes, string Mode);
}

/// <summary>Serves controlled images over the real local HTTP path used by ProviderManager.SaveImage.</summary>
[ApiController]
[AllowAnonymous]
[Route("VelvetfinTestProvider")]
public sealed class ImagesController(IServerApplicationPaths paths) : ControllerBase
{
    /// <summary>Returns one deterministic fixture image or download failure.</summary>
    [HttpGet("images/{title}/{index}/{mode}")]
    public async Task<IActionResult> Get(string title, int index, string mode, [FromQuery] Guid? backupItemId, CancellationToken cancellationToken)
    {
        // Observe this failure's exact backup before returning an unreadable image.
        var backup = mode == "corrupt" && backupItemId is Guid id
            ? new { itemId = id.ToString("N"), files = FixtureController.ReadBackups(paths.DataPath, id) }
            : null;
        RigImageProvider.Record("download:" + mode, title, backup);
        if (mode == "timeout") await Task.Delay(TimeSpan.FromSeconds(30), cancellationToken).ConfigureAwait(false);
        if (mode == "404") return NotFound();
        if (mode == "throw") return StatusCode(503);
        if (mode == "corrupt") return File(new byte[] { 0, 1, 2, 3 }, "image/png");
        var image = Environment.GetEnvironmentVariable("VELVETFIN_TEST_PROVIDER_IMAGE");
        return File(!string.IsNullOrWhiteSpace(image) && System.IO.File.Exists(image) ? System.IO.File.ReadAllBytes(image) : RigImageProvider.ValidPng, "image/png");
    }
}
