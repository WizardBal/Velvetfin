// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Linq;
using System.Text.Json;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.Velvetfin.Web;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.Velvetfin.Api;

/// <summary>
/// Admin-only endpoint returning server-configured library defaults evaluated for a requested user.
/// </summary>
[ApiController]
[Authorize(Policy = "RequiresElevation")]
[Route("Velvetfin/Admin")]
public sealed class AdminPreferencesController : ControllerBase
{
    private readonly ILibraryManager? library;
    private readonly IUserManager? users;

    /// <summary>
    /// Initializes a new instance of the <see cref="AdminPreferencesController"/> class for unavailable-service fallback checks.
    /// </summary>
    public AdminPreferencesController()
        : this(null, null)
    {
    }

    /// <summary>
    /// Initializes a new instance of the <see cref="AdminPreferencesController"/> class.
    /// </summary>
    /// <param name="users">Jellyfin user manager.</param>
    /// <param name="library">Jellyfin library manager.</param>
    [ActivatorUtilitiesConstructor]
    public AdminPreferencesController(IUserManager? users, ILibraryManager? library)
    {
        this.users = users;
        this.library = library;
    }

    /// <summary>
    /// Returns Velvetfin's default hidden library IDs filtered by the target user's library visibility.
    /// </summary>
    /// <param name="userId">Target Jellyfin user ID.</param>
    /// <returns>JSON containing the visible subset of default-hidden library IDs for <paramref name="userId"/>.</returns>
    [HttpGet("UserSettings")]
    [Produces("application/json")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public IActionResult GetUserSettings([FromQuery] Guid userId)
    {
        var plugin = Plugin.Instance;
        if (plugin is null)
        {
            return this.NotFound();
        }

        if (!plugin.ConfigurationAvailable || this.users is null || this.library is null)
        {
            return this.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        var claim = this.User?.FindFirst("Jellyfin-UserId")?.Value;
        if (!Guid.TryParse(claim, out var callerId))
        {
            return this.Forbid();
        }

        var caller = this.users.GetUserById(callerId);
        if (caller is null || !caller.Permissions.Any(p => p.Kind == PermissionKind.IsAdministrator && p.Value))
        {
            return this.Forbid();
        }

        if (userId == Guid.Empty)
        {
            return this.BadRequest();
        }

        var target = this.users.GetUserById(userId);
        if (target is null)
        {
            return this.NotFound();
        }

        var hiddenSetting = plugin.Configuration.DefaultHiddenLibraries ?? string.Empty;
        var defaultHidden = hiddenSetting
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(value => Guid.TryParse(value, out var itemId) ? itemId : (Guid?)null)
            .Where(itemId => itemId.HasValue)
            .Select(itemId => itemId!.Value)
            .Distinct()
            .Where(itemId => this.library.GetItemById(itemId)?.IsVisibleStandalone(target) == true)
            .Select(itemId => itemId.ToString("N"))
            .ToArray();

        if (this.Response is not null)
        {
            this.Response.Headers["X-Content-Type-Options"] = "nosniff";
        }

        return this.Content(
            JsonSerializer.Serialize(new UserSettingsResponse(defaultHidden), PublicConfig.JsonOptions),
            "application/json; charset=utf-8");
    }

    private sealed record UserSettingsResponse(string[] DefaultHidden);
}
