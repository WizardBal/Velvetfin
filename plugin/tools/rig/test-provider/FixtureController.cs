using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Velvetfin.TestProvider;

/// <summary>Seeds disposable logo fixtures through an administrator-only test API.</summary>
[ApiController]
[Authorize(Policy = "RequiresElevation")]
[Route("VelvetfinTestProvider/fixture")]
public sealed class FixtureController : ControllerBase
{
    private readonly ILibraryManager _library;
    private readonly IServerApplicationPaths _paths;
    /// <summary>Initializes the isolated fixture controller.</summary>
    public FixtureController(ILibraryManager library, IServerApplicationPaths paths) { _library = library; _paths = paths; }

    /// <summary>Creates actual PNG artwork and provider cases for existing generated titles.</summary>
    [HttpPost]
    public async Task<IActionResult> Setup([FromBody] JsonElement plan, CancellationToken cancellationToken)
    {
        var titles = new Dictionary<string, JsonElement>();
        var ids = new List<Guid>();
        foreach (var entry in plan.GetProperty("items").EnumerateArray())
        {
            var id = Guid.Parse(entry.GetProperty("id").GetString()!);
            var item = _library.GetItemById(id) ?? throw new InvalidDataException("Generated title missing");
            ids.Add(id);
            var uploaded = entry.TryGetProperty("uploaded", out var upload) && upload.GetBoolean();
            var root = uploaded ? Path.Combine(_paths.DataPath, "rig-uploaded-logos") : Path.Combine(_paths.InternalMetadataPath, "rig-test-logos");
            Directory.CreateDirectory(root);
            var file = Path.Combine(root, id.ToString("N") + ".png");
            var width = entry.GetProperty("width").GetInt32();
            var height = entry.GetProperty("height").GetInt32();
            var preserve = entry.TryGetProperty("preserveImage", out var keep) && keep.GetBoolean();
            if (!preserve)
            {
                System.IO.File.WriteAllBytes(file, Png(width, height));
                item.SetImagePath(ImageType.Logo, file);
            }
            var info = item.GetImageInfo(ImageType.Logo, 0)!;
            info.Width = width; info.Height = height;
            item.IsLocked = entry.TryGetProperty("locked", out var locked) && locked.GetBoolean();
            await item.UpdateToRepositoryAsync(ItemUpdateType.MetadataEdit, cancellationToken).ConfigureAwait(false);
            if (entry.TryGetProperty("provider", out var provider)) titles[item.Name] = provider.Clone();
        }
        var config = Environment.GetEnvironmentVariable("VELVETFIN_TEST_PROVIDER_CONFIG")!;
        var fallback = plan.TryGetProperty("default", out var value) ? value.Clone() : JsonSerializer.SerializeToElement(new { mode = "empty", images = Array.Empty<object>() });
        System.IO.File.WriteAllText(config, JsonSerializer.Serialize(new { @default = fallback, titles }));
        var stateFolder = Path.Combine(_paths.DataPath, "velvetfin");
        Directory.CreateDirectory(stateFolder);
        var state = plan.TryGetProperty("state", out var records) ? records.GetRawText() : "{}";
        System.IO.File.WriteAllText(Path.Combine(stateFolder, "english-logos.json"), state);
        // Reset only the disposable server's cache, after writing the intended stored-data fixture.
        var type = AppDomain.CurrentDomain.GetAssemblies().Select(a => a.GetType("Jellyfin.Plugin.Velvetfin.Logos.LogoState")).First(t => t is not null)!;
        type.GetProperty("FolderOverride", BindingFlags.Public | BindingFlags.Static)!.SetValue(null, stateFolder);
        return Ok(Snapshot(ids));
    }

    /// <summary>Reads actual artwork, retained backups and persisted task state.</summary>
    [HttpGet]
    public IActionResult Get([FromQuery] string ids) => Ok(Snapshot(ids.Split(',').Select(Guid.Parse)));

    /// <summary>Sets only the two disposable J-21 artwork fixtures without resetting task state.</summary>
    [HttpPost("tone")]
    public async Task<IActionResult> Tone([FromBody] JsonElement plan, CancellationToken cancellationToken)
    {
        var ids = new List<Guid>();
        foreach (var entry in plan.GetProperty("items").EnumerateArray())
        {
            var id = Guid.Parse(entry.GetProperty("id").GetString()!);
            var item = _library.GetItemById(id) ?? throw new InvalidDataException("Generated title missing");
            var tone = entry.GetProperty("tone").GetString();
            byte value = tone switch { "dark" => 8, "light" => 245, _ => throw new InvalidDataException("Unknown fixture tone") };
            var folder = Path.Combine(_paths.InternalMetadataPath, "rig-tone-logos");
            Directory.CreateDirectory(folder);
            var file = Path.Combine(folder, id.ToString("N") + ".png");
            System.IO.File.WriteAllBytes(file, Png(800, 310, value));
            item.SetImagePath(ImageType.Logo, file);
            var info = item.GetImageInfo(ImageType.Logo, 0)!;
            info.Width = 800; info.Height = 310;
            await item.UpdateToRepositoryAsync(ItemUpdateType.MetadataEdit, cancellationToken).ConfigureAwait(false);
            ids.Add(id);
        }
        return Ok(Snapshot(ids));
    }

    internal static object?[] ReadBackups(string dataPath, Guid id)
    {
        var folder = Path.Combine(dataPath, "velvetfin", "logo-backups", id.ToString("N"));
        return Directory.Exists(folder) ? Directory.GetFiles(folder).Select(Describe).ToArray() : Array.Empty<object?>();
    }

    private static object? Describe(string? file) => file is not null && System.IO.File.Exists(file)
        ? new { path = file, sha256 = Convert.ToHexString(SHA256.HashData(System.IO.File.ReadAllBytes(file))).ToLowerInvariant(), bytes = new FileInfo(file).Length }
        : null;

    private object Snapshot(IEnumerable<Guid> ids)
    {
        var items = ids.Select(id => {
            var item = _library.GetItemById(id)!;
            var info = item.GetImageInfo(ImageType.Logo, 0);
            return new { id = id.ToString("N"), item.Name, item.IsLocked, image = Describe(info?.Path), stamp = info is null ? null : info.Path + "|" + info.DateModified.Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture),
                backups = ReadBackups(_paths.DataPath, id) };
        }).ToArray();
        var statePath = Path.Combine(_paths.DataPath, "velvetfin", "english-logos.json");
        var calls = Environment.GetEnvironmentVariable("VELVETFIN_TEST_PROVIDER_CALLS");
        return new { items, state = System.IO.File.Exists(statePath) ? JsonSerializer.Deserialize<JsonElement>(System.IO.File.ReadAllText(statePath)) : JsonSerializer.SerializeToElement(new { }),
            calls = calls is not null && System.IO.File.Exists(calls) ? System.IO.File.ReadAllLines(calls).Select(line => JsonSerializer.Deserialize<JsonElement>(line)).ToArray() : Array.Empty<JsonElement>() };
    }

    private static byte[] Png(int width, int height, byte? gray = null)
    {
        if (width is < 1 or > 8000 || height is < 1 or > 8000) throw new InvalidDataException("Fixture dimensions out of range");
        using var output = new MemoryStream();
        output.Write(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 });
        void Chunk(string name, byte[] data) {
            var length = BitConverter.GetBytes(System.Net.IPAddress.HostToNetworkOrder(data.Length)); output.Write(length);
            var type = Encoding.ASCII.GetBytes(name); output.Write(type); output.Write(data);
            uint crc = uint.MaxValue;
            foreach (var b in type.Concat(data)) { crc ^= b; for (var i = 0; i < 8; i++) crc = (crc >> 1) ^ ((crc & 1) != 0 ? 0xedb88320U : 0); }
            output.Write(BitConverter.GetBytes(System.Net.IPAddress.HostToNetworkOrder(unchecked((int)~crc))));
        }
        using var header = new MemoryStream();
        header.Write(BitConverter.GetBytes(System.Net.IPAddress.HostToNetworkOrder(width))); header.Write(BitConverter.GetBytes(System.Net.IPAddress.HostToNetworkOrder(height)));
        header.Write(new byte[] { 8, 6, 0, 0, 0 }); Chunk("IHDR", header.ToArray());
        using var compressed = new MemoryStream();
        using (var z = new ZLibStream(compressed, CompressionLevel.Fastest, true)) {
            var row = new byte[1 + width * 4]; for (var x = 1; x < row.Length; x += 4) { row[x] = gray ?? 32; row[x + 1] = gray ?? 48; row[x + 2] = gray ?? 64; row[x + 3] = 255; }
            for (var y = 0; y < height; y++) z.Write(row);
        }
        Chunk("IDAT", compressed.ToArray()); Chunk("IEND", Array.Empty<byte>()); return output.ToArray();
    }
}
