// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Jellyfin.Plugin.Velvetfin.Web;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.Velvetfin.Api;

/// <summary>
/// Settings for the Velvetfin home that shouldn't be in the public page. Requires a signed-in user.
/// </summary>
[ApiController]
[Route("Velvetfin")]
[Authorize]
public class VelvetfinController : ControllerBase
{
    private static readonly ConcurrentDictionary<Guid, Filtered> Cache = new();
    private static readonly ConcurrentDictionary<Guid, Lazy<Filtered>> Pending = new();
    private readonly IUserManager? users;
    private readonly ILibraryManager? library;
    private readonly TimeProvider timeProvider;

    /// <summary>
    /// Initializes a new instance of the <see cref="VelvetfinController"/> class.
    /// </summary>
    /// <param name="users">Authenticated user lookup.</param>
    /// <param name="library">Library permission checks.</param>
    public VelvetfinController(IUserManager? users = null, ILibraryManager? library = null)
        : this(users, library, TimeProvider.System)
    {
    }

    /// <summary>
    /// Initializes a new instance of the <see cref="VelvetfinController"/> class.
    /// </summary>
    /// <param name="users">Authenticated user lookup.</param>
    /// <param name="library">Library permission checks.</param>
    /// <param name="timeProvider">Clock for the cached visibility decisions.</param>
    internal VelvetfinController(IUserManager? users, ILibraryManager? library, TimeProvider timeProvider)
    {
        this.users = users;
        this.library = library;
        this.timeProvider = timeProvider ?? throw new ArgumentNullException(nameof(timeProvider));
    }

    /// <summary>
    /// Gets the hero collection and tag and the libraries hidden from feeds by default.
    /// </summary>
    /// <returns>The settings.</returns>
    [HttpGet("Settings")]
    [Produces("application/json")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public object GetSettings()
    {
        var plugin = Plugin.Instance;
        if (plugin is null)
        {
            return this.NotFound();
        }

        if (!plugin.ConfigurationAvailable)
        {
            return this.StatusCode(503);
        }

        var visible = this.GetVisible(plugin);

        // A visibility calculation invalidated repeatedly by live changes is
        // unknown, not an authoritative empty set of hidden libraries.
        if (visible is null)
        {
            return this.StatusCode(503);
        }

        var c = visible.Configuration;

        // Older clients still read textTitles. An empty list keeps their Jellyfin artwork visible.
        return TypedResults.Json(
            new SettingsResponse(
                c.HeroCollection ?? string.Empty,
                c.HeroTag ?? string.Empty,
                visible.Hidden,
                Array.Empty<string>()),
            PublicConfig.JsonOptions,
            contentType: "application/json; charset=utf-8",
            statusCode: StatusCodes.Status200OK);
    }

    /// <summary>
    /// Gets the numeric limits and Featured choices for the dashboard settings page. This never depends on
    /// the saved settings or the web client version, so the dashboard stays usable when Velvetfin steps aside.
    /// </summary>
    /// <returns>The settings schema.</returns>
    [HttpGet("Schema")]
    [Produces("application/json")]
    [SuppressMessage("Performance", "CA1822:Mark members as static", Justification = "ASP.NET Core discovers controller actions as instance methods.")]
    public ContentHttpResult GetSchema()
    {
        var schema = new SchemaResponse(SettingsSchema.Ranges, SettingsSchema.HeroChoices);
        return TypedResults.Content(
            JsonSerializer.Serialize(schema, PublicConfig.JsonOptions),
            "application/json; charset=utf-8",
            contentEncoding: null,
            statusCode: StatusCodes.Status200OK);
    }

    private static string Policy(User user) => JsonSerializer.Serialize(new
    {
        user.MaxParentalRatingScore,
        user.MaxParentalRatingSubScore,
        Permissions = user.Permissions.OrderBy(p => p.Kind).ThenBy(p => p.Value).Select(p => new { p.Kind, p.Value }).ToArray(),
        Preferences = user.Preferences.OrderBy(p => p.Kind).ThenBy(p => p.Value, StringComparer.Ordinal).Select(p => new { p.Kind, p.Value }).ToArray(),
    });

    private Filtered? GetVisible(Plugin plugin)
    {
        var claim = this.User?.FindFirst("Jellyfin-UserId")?.Value;
        if (this.users is null || this.library is null || !Guid.TryParse(claim, out var id))
        {
            return null;
        }

        var user = this.users.GetUserById(id);
        if (user is null)
        {
            return null;
        }

        // Each user has a separate single-flight computation. Never hold a
        // global lock while Jellyfin resolves items and evaluates permissions.
        for (var attempt = 0; attempt < 3; attempt++)
        {
            var now = this.timeProvider.GetUtcNow().UtcDateTime;
            var configuration = plugin.Configuration;
            var hiddenSetting = configuration.DefaultHiddenLibraries ?? string.Empty;
            var policy = Policy(user);
            bool Matches(Filtered entry)
            {
                // A waiter may have started before the request that owns the
                // computation. Validate age now, not against its earlier start.
                var validated = this.timeProvider.GetUtcNow().UtcDateTime;
                return ReferenceEquals(entry.Plugin, plugin)
                && ReferenceEquals(entry.Configuration, configuration) && entry.PolicyFingerprint == policy
                && entry.HiddenSetting == hiddenSetting
                && ReferenceEquals(entry.Library, this.library)
                && validated >= entry.Checked && validated - entry.Checked < TimeSpan.FromMinutes(5);
            }

            if (Cache.TryGetValue(id, out var cached) && Matches(cached))
            {
                return cached;
            }

            var candidate = new Lazy<Filtered>(
                () =>
                {
                    // Another request may have published and removed its Pending
                    // entry after our first cache lookup but before registration.
                    if (Cache.TryGetValue(id, out var published) && Matches(published))
                    {
                        return published;
                    }

                    var hidden = hiddenSetting
                        .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                        .Select(value => Guid.TryParse(value, out var itemId) ? itemId : (Guid?)null)
                        .Where(itemId => itemId.HasValue)
                        .Select(itemId => itemId!.Value)
                        .Distinct()
                        .Where(itemId => this.library.GetItemById(itemId)?.IsVisibleStandalone(user) == true)
                        .Select(itemId => itemId.ToString("N"))
                        .ToArray();
                    return new Filtered(plugin, now, hidden)
                    {
                        Configuration = configuration,
                        PolicyFingerprint = policy,
                        HiddenSetting = hiddenSetting,
                        Library = this.library,
                    };
                },
                LazyThreadSafetyMode.ExecutionAndPublication);
            var pending = Pending.GetOrAdd(id, candidate);
            try
            {
                var result = pending.Value;

                // A waiting request may have joined an older in-flight computation.
                // Revalidate mutable permissions and configuration before publishing the result.
                var currentUser = this.users.GetUserById(id);
                if (!Matches(result) || !ReferenceEquals(Plugin.Instance, plugin)
                    || !ReferenceEquals(plugin.Configuration, configuration)
                    || (plugin.Configuration.DefaultHiddenLibraries ?? string.Empty) != hiddenSetting
                    || currentUser is null || Policy(currentUser) != policy)
                {
                    user = currentUser;
                    if (user is null || !ReferenceEquals(Plugin.Instance, plugin))
                    {
                        break;
                    }

                    continue;
                }

                Cache[id] = result;
                foreach (var expired in Cache.Where(entry => now - entry.Value.Checked >= TimeSpan.FromMinutes(5)).ToArray())
                {
                    ((ICollection<KeyValuePair<Guid, Filtered>>)Cache).Remove(expired);
                }

                while (Cache.Count > 256)
                {
                    var oldest = Cache.OrderBy(entry => entry.Value.Checked).FirstOrDefault();
                    if (oldest.Value is null)
                    {
                        break;
                    }

                    ((ICollection<KeyValuePair<Guid, Filtered>>)Cache).Remove(oldest);
                }

                return result;
            }
            finally
            {
                // A failed computation must never poison later requests, and an
                // old completion must not remove a newer computation for this ID.
                ((ICollection<KeyValuePair<Guid, Lazy<Filtered>>>)Pending).Remove(new(id, pending));
            }
        }

        // Continuous churn or an actor replacement must not turn unknown
        // visibility into confirmed empty defaults. The client retries 503s.
        return null;
    }

    private sealed record SettingsResponse(
        [property: JsonPropertyName("heroCollection")] string HeroCollection,
        [property: JsonPropertyName("heroTag")] string HeroTag,
        [property: JsonPropertyName("defaultHidden")] string[] DefaultHidden,
        [property: JsonPropertyName("textTitles")] string[] TextTitles);

    private sealed record SchemaResponse(IReadOnlyDictionary<string, SettingRange> Ranges, IReadOnlyList<HeroChoice> HeroChoices);

    private sealed record Filtered(Plugin Plugin, DateTime Checked, string[] Hidden)
    {
        public Configuration.PluginConfiguration Configuration { get; init; } = Plugin.Configuration;
        public string PolicyFingerprint { get; init; } = string.Empty;
        public string HiddenSetting { get; init; } = string.Empty;
        public ILibraryManager? Library { get; init; }
    }
}
