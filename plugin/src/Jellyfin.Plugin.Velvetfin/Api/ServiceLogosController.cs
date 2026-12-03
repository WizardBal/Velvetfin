// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.IO;
using System.Linq;
using System.Text.Json;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.Velvetfin.Logos;
using Jellyfin.Plugin.Velvetfin.Web;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.Velvetfin.Api;

/// <summary>
/// Manages local streaming service logos stored on this Jellyfin server.
/// </summary>
[ApiController]
[Route("Velvetfin/ServiceLogos")]
public sealed class ServiceLogosController : ControllerBase
{
    private const int MaxBase64Chars = ((ServiceLogoStore.MaxLogoBytes * 4) / 3) + 16;
    private const int MaxEncodedPayloadChars = MaxBase64Chars + (MaxBase64Chars / 32);
    private const string LogoCsp = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    private readonly IUserManager? users;

    /// <summary>
    /// Initializes a new instance of the <see cref="ServiceLogosController"/> class for unavailable-service fallback checks.
    /// </summary>
    public ServiceLogosController()
        : this(null)
    {
    }

    /// <summary>
    /// Initializes a new instance of the <see cref="ServiceLogosController"/> class.
    /// </summary>
    /// <param name="users">Jellyfin user manager used to verify administrator writes.</param>
    [ActivatorUtilitiesConstructor]
    public ServiceLogosController(IUserManager? users)
    {
        this.users = users;
    }

    /// <summary>
    /// Returns the map of uploaded service keys to cache tags for signed-in users.
    /// </summary>
    /// <returns>JSON map keyed by service key.</returns>
    [HttpGet]
    [Authorize]
    [Produces("application/json")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public IActionResult List()
    {
        var (folder, failure) = this.ResolveFolder();
        if (failure is not null || folder is null)
        {
            return failure!;
        }

        try
        {
            var entries = ServiceLogoStore.List(folder)
                .ToDictionary(pair => pair.Key, pair => new LogoTagEntry(pair.Value), StringComparer.Ordinal);
            this.SetNoSniff();
            return this.Content(
                JsonSerializer.Serialize(entries, PublicConfig.JsonOptions),
                "application/json; charset=utf-8");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return this.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }
    }

    /// <summary>
    /// Serves a locally stored streaming service logo image.
    /// </summary>
    /// <param name="key">Service identifier.</param>
    /// <param name="tag">Optional cache tag matching the current file hash.</param>
    /// <returns>Validated image bytes with strict content-type and sandbox headers.</returns>
    [HttpGet("{key}")]
    [AllowAnonymous]
    [SuppressMessage(
        "Security",
        "S7039:Content Security Policies should be restrictive to mitigate the risk of content injection attacks",
        Justification = "Uploaded SVGs are allowlist-validated offline; default-src 'none' and sandbox block scripts and all network fetches while style-src 'unsafe-inline' preserves local SVG <style> rules on direct URL viewing.")]
    public IActionResult GetLogo(string key, [FromQuery] string? tag = null)
    {
        if (!ServiceLogoStore.IsValidKey(key))
        {
            return this.BadRequest();
        }

        var (folder, failure) = this.ResolveFolder();
        if (failure is not null || folder is null)
        {
            return failure!;
        }

        byte[] bytes;
        string contentType;
        string currentTag;
        try
        {
            if (!ServiceLogoStore.TryRead(folder, key, out bytes, out contentType, out currentTag))
            {
                return this.NotFound();
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return this.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        this.Response.Headers["X-Content-Type-Options"] = "nosniff";
        this.Response.Headers["Content-Security-Policy"] = LogoCsp;
        this.Response.Headers["ETag"] = $"\"{currentTag}\"";
        this.Response.Headers["Cache-Control"] = string.Equals(tag, currentTag, StringComparison.Ordinal)
            ? "public, max-age=31536000, immutable"
            : "no-cache";
        if (MatchesIfNoneMatch(this.Request.Headers.IfNoneMatch.ToString(), currentTag))
        {
            return this.StatusCode(StatusCodes.Status304NotModified);
        }

        return this.File(bytes, contentType);
    }

    /// <summary>
    /// Saves or replaces a local logo image for the requested service key.
    /// </summary>
    /// <param name="key">Service identifier.</param>
    /// <param name="body">JSON object containing a base64-encoded <c>data</c> property.</param>
    /// <returns>JSON containing the saved service key and cache tag.</returns>
    [HttpPut("{key}")]
    [Authorize(Policy = "RequiresElevation")]
    [Produces("application/json")]
    [RequestSizeLimit(1024 * 1024)]
    public IActionResult PutLogo(string key, [FromBody] JsonElement body)
    {
        var adminFailure = this.RequireAdministrator();
        if (adminFailure is not null)
        {
            return adminFailure;
        }

        var (folder, folderFailure) = this.ResolveFolder();
        if (folderFailure is not null || folder is null)
        {
            return folderFailure!;
        }

        if (!ServiceLogoStore.IsValidKey(key))
        {
            return this.BadRequest(new LogoErrorResponse("Invalid service identifier."));
        }

        var encoded = body.ValueKind == JsonValueKind.Object && body.TryGetProperty("data", out var dataProp) && dataProp.ValueKind == JsonValueKind.String
            ? dataProp.GetString()?.Trim()
            : null;
        if (string.IsNullOrEmpty(encoded))
        {
            return this.BadRequest(new LogoErrorResponse("Choose an image file to upload."));
        }

        if (encoded.Length > MaxEncodedPayloadChars)
        {
            return this.BadRequest(new LogoErrorResponse("Logo file must be 512 KB or smaller."));
        }

        var decoded = new byte[((encoded.Length * 3) / 4) + 3];
        if (!Convert.TryFromBase64String(encoded, decoded, out var bytesWritten))
        {
            return this.BadRequest(new LogoErrorResponse("Upload data is not a valid image payload."));
        }

        string? tag;
        string error;
        try
        {
            tag = ServiceLogoStore.Save(folder, key, decoded.AsSpan(0, bytesWritten), out error);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return this.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        if (tag is null)
        {
            return this.BadRequest(new LogoErrorResponse(error));
        }

        this.SetNoSniff();
        return this.Content(
            JsonSerializer.Serialize(new UploadLogoResponse(key, tag), PublicConfig.JsonOptions),
            "application/json; charset=utf-8");
    }

    /// <summary>
    /// Removes a locally stored logo image for the requested service key.
    /// </summary>
    /// <param name="key">Service identifier.</param>
    /// <returns>JSON indicating whether a stored logo was removed.</returns>
    [HttpDelete("{key}")]
    [Authorize(Policy = "RequiresElevation")]
    [Produces("application/json")]
    public IActionResult DeleteLogo(string key)
    {
        var adminFailure = this.RequireAdministrator();
        if (adminFailure is not null)
        {
            return adminFailure;
        }

        var (folder, folderFailure) = this.ResolveFolder();
        if (folderFailure is not null || folder is null)
        {
            return folderFailure!;
        }

        if (!ServiceLogoStore.IsValidKey(key))
        {
            return this.BadRequest();
        }

        bool removed;
        try
        {
            removed = ServiceLogoStore.Delete(folder, key);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return this.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        this.SetNoSniff();
        return this.Content(
            JsonSerializer.Serialize(new DeleteLogoResponse(key, removed), PublicConfig.JsonOptions),
            "application/json; charset=utf-8");
    }

    private static bool MatchesIfNoneMatch(string header, string currentTag)
    {
        if (string.IsNullOrWhiteSpace(header))
        {
            return false;
        }

        var quoted = $"\"{currentTag}\"";
        foreach (var rawToken in header.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var token = rawToken.StartsWith("W/", StringComparison.Ordinal) ? rawToken[2..] : rawToken;
            if (string.Equals(token, "*", StringComparison.Ordinal) || string.Equals(token, quoted, StringComparison.Ordinal))
            {
                return true;
            }
        }

        return false;
    }

    private void SetNoSniff()
    {
        if (this.Response is not null)
        {
            this.Response.Headers["X-Content-Type-Options"] = "nosniff";
        }
    }

    private IActionResult? RequireAdministrator()
    {
        if (this.users is null)
        {
            return this.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        var claim = this.User?.FindFirst("Jellyfin-UserId")?.Value;
        if (!Guid.TryParse(claim, out var callerId))
        {
            return this.Forbid();
        }

        var caller = this.users.GetUserById(callerId);
        return caller is null || !caller.Permissions.Any(p => p.Kind == PermissionKind.IsAdministrator && p.Value)
            ? this.Forbid()
            : null;
    }

    private (string? Folder, IActionResult? Failure) ResolveFolder()
    {
        var folder = ServiceLogoStore.FolderOverride;
        if (!string.IsNullOrEmpty(folder))
        {
            return (folder, null);
        }

        var plugin = Plugin.Instance;
        if (plugin is null)
        {
            return (null, this.NotFound());
        }

        var dataPath = plugin.Paths?.DataPath;
        if (string.IsNullOrEmpty(dataPath))
        {
            return (null, this.StatusCode(StatusCodes.Status503ServiceUnavailable));
        }

        return (Path.Combine(dataPath, "velvetfin", "service-logos"), null);
    }

    private sealed record LogoTagEntry(string Tag);

    private sealed record UploadLogoResponse(string Key, string Tag);

    private sealed record DeleteLogoResponse(string Key, bool Removed);

    private sealed record LogoErrorResponse(string Error);
}
