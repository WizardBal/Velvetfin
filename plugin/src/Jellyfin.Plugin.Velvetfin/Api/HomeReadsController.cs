// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Primitives;

namespace Jellyfin.Plugin.Velvetfin.Api;

/// <summary>
/// Runs a small batch of initial Home reads through Jellyfin's native user-scoped GET actions.
/// </summary>
[ApiController]
[Authorize]
[Route("Velvetfin/HomeReads")]
public sealed class HomeReadsController : ControllerBase
{
    private const int MaxReads = 8;
    private const int MaxItemsPerRead = 500;
    private const int MaxGenresPerRead = 100_000;
    private static readonly HashSet<string> GenreFields = new(StringComparer.OrdinalIgnoreCase) { "ItemCounts" };
    private static readonly HashSet<string> ItemFields = new(StringComparer.OrdinalIgnoreCase)
    {
        "Overview", "Genres", "ProductionYear", "OfficialRating", "CommunityRating", "RunTimeTicks", "ChildCount",
        "SortName", "DateCreated", "DateLastMediaAdded", "PremiereDate", "PrimaryImageAspectRatio", "Status", "EndDate", "ProviderIds",
        "SeriesId", "SeriesName", "Studios", "Tags",
    };

    private static readonly Dictionary<string, NativeRead> Reads = new(StringComparer.Ordinal)
    {
        ["UserViews"] = new("UserViews", "GetUserViews", new(StringComparer.OrdinalIgnoreCase), 0, ItemFields),
        ["Items"] = new("Items", "GetItems", Options("IsPlayed", "EnableImages", "Recursive", "MinCommunityRating", "ParentId", "EnableUserData", "MaxPremiereDate", "IsFavorite", "IncludeItemTypes", "SortOrder", "SortBy", "GenreIds", "MinPremiereDate", "ImageTypes", "Years", "Filters", "Tags"), MaxItemsPerRead, ItemFields),
        ["UserItems/Resume"] = new("Items", "GetResumeItems", Options("MediaTypes"), MaxItemsPerRead, ItemFields),
        ["Shows/NextUp"] = new("TvShows", "GetNextUp", Options("NextUpDateCutoff", "EnableResumable", "EnableRewatching"), MaxItemsPerRead, ItemFields),
        ["Genres"] = new("Genres", "GetGenres", Options("ParentId", "IncludeItemTypes", "Recursive", "SortBy", "EnableImages"), MaxGenresPerRead, GenreFields),
    };

    private readonly EndpointDataSource endpoints;

    /// <summary>
    /// Initializes a new instance of the <see cref="HomeReadsController"/> class.
    /// </summary>
    /// <param name="endpoints">The host's registered native endpoints.</param>
    public HomeReadsController(EndpointDataSource endpoints) => this.endpoints = endpoints;

    /// <summary>
    /// Reads a bounded group of Home data for the authenticated native user.
    /// </summary>
    /// <param name="queries">The requested reads in result order, with native query parameters.</param>
    /// <returns>One result per query, preserving native envelope and error status.</returns>
    [HttpPost]
    [RequestSizeLimit(16 * 1024)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<object> Read([FromBody] HomeReadQuery?[]? queries)
    {
        var actor = this.User.Identities.Where(identity => identity.IsAuthenticated)
            .Select(identity => identity.FindFirst("Jellyfin-UserId")).FirstOrDefault(claim => claim is not null);
        if (!Guid.TryParse(actor?.Value, out var actorId) || actorId == Guid.Empty)
        {
            return this.Unauthorized();
        }

        if (queries is null || queries.Length is 0 or > MaxReads || queries.Any(query => !Valid(query)))
        {
            return this.BadRequest();
        }

        var selections = queries.Select(query => this.NativeEndpoint(query!.Operation)).ToArray();
        if (Array.Exists(selections, endpoint => endpoint is null))
        {
            return this.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        var results = new HomeReadResult[queries.Length];
        for (var index = 0; index < results.Length; index++)
        {
            this.HttpContext.RequestAborted.ThrowIfCancellationRequested();
            results[index] = await Dispatch(this.HttpContext, selections[index]!, actorId.ToString("N"), queries[index]!).ConfigureAwait(false);
        }

        return TypedResults.Json(results, PublicConfig.JsonOptions);
    }

    /// <summary>Executes one selected native action in its own response buffer.</summary>
    /// <param name="outer">The authenticated Home request.</param>
    /// <param name="endpoint">The registered native GET endpoint.</param>
    /// <param name="actor">The authenticated Jellyfin user ID.</param>
    /// <param name="query">The validated native query.</param>
    /// <returns>The native item envelope or an error status.</returns>
    internal static async Task<HomeReadResult> Dispatch(HttpContext outer, RouteEndpoint endpoint, string actor, HomeReadQuery query)
    {
        using var buffer = new MemoryStream();
        var child = new DefaultHttpContext
        {
            User = outer.User,
            RequestServices = outer.RequestServices,
            RequestAborted = outer.RequestAborted,
        };
        child.SetEndpoint(endpoint);
        child.Request.Method = HttpMethods.Get;
        child.Request.PathBase = outer.Request.PathBase;
        child.Request.Path = new PathString($"/{query.Operation}");
        child.Request.Headers.Accept = "application/json";
        if (endpoint.Metadata.GetMetadata<ControllerActionDescriptor>() is { } action)
        {
            child.Request.RouteValues = new RouteValueDictionary(action.RouteValues);
        }

        var parameters = query.Parameters.ToDictionary(row => row.Key, row => new StringValues(row.Value), StringComparer.OrdinalIgnoreCase);
        parameters.Add("userId", actor);
        child.Request.Query = new QueryCollection(parameters);
        child.Response.Body = buffer;

        // Run native binding, action filters, item visibility and JSON formatting in the caller's scope.
        await endpoint.RequestDelegate!(child).ConfigureAwait(false);
        if (child.Response.StatusCode != StatusCodes.Status200OK)
        {
            return new(child.Response.StatusCode, null);
        }

        buffer.Position = 0;
        try
        {
            using var json = await JsonDocument.ParseAsync(buffer, cancellationToken: outer.RequestAborted).ConfigureAwait(false);
            var root = json.RootElement;
            if (root.ValueKind == JsonValueKind.Object && root.TryGetProperty("Items", out var items) && items.ValueKind == JsonValueKind.Array)
            {
                return new(StatusCodes.Status200OK, root.Clone());
            }
        }
        catch (JsonException)
        {
            // An unusable response must never be interpreted as an empty library.
        }

        return new(StatusCodes.Status502BadGateway, null);
    }

    private static HashSet<string> Options(params string[] extra) => new(
        extra.Concat(["Fields", "Limit", "StartIndex", "EnableTotalRecordCount", "EnableImageTypes", "ImageTypeLimit"]),
        StringComparer.OrdinalIgnoreCase);

    private static bool Valid(HomeReadQuery? query)
    {
        if (query is null || query.Operation is null || query.Parameters is null || !Reads.TryGetValue(query.Operation, out var read))
        {
            return false;
        }

        var unique = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (key, value) in query.Parameters)
        {
            if (!read.Parameters.Contains(key) || value is null || value.Length > 512 || !unique.TryAdd(key, value))
            {
                return false;
            }
        }

        return (query.Operation == "UserViews" || (unique.TryGetValue("Limit", out var limit)
                && int.TryParse(limit, NumberStyles.None, CultureInfo.InvariantCulture, out var count) && count is > 0 && count <= read.MaxLimit))
            && (!unique.TryGetValue("Fields", out var fields) || fields.Split(',').All(read.AllowedFields.Contains));
    }

    private static bool UsesDefaultAuthorization(Endpoint endpoint)
    {
        // The outer action enforces this same policy. Do not dispatch actions that add authorization requirements.
        return endpoint.Metadata.GetMetadata<IAllowAnonymous>() is null
            && endpoint.Metadata.GetMetadata<AuthorizationPolicy>() is null
            && endpoint.Metadata.GetMetadata<IAuthorizationRequirementData>() is null
            && endpoint.Metadata.GetOrderedMetadata<IAuthorizeData>() is [{ Policy: null, Roles: null, AuthenticationSchemes: null }];
    }

    private RouteEndpoint? NativeEndpoint(string operation)
    {
        var read = Reads[operation];
        var candidates = this.endpoints.Endpoints.OfType<RouteEndpoint>().Where(endpoint =>
        {
            var action = endpoint.Metadata.GetMetadata<ControllerActionDescriptor>();
            return endpoint.RoutePattern.RawText == operation
                && endpoint.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods is ["GET"]
                && action?.ControllerName == read.Controller && action.ActionName == read.Action
                && action.ControllerTypeInfo.Assembly.GetName().Name == "Jellyfin.Api" && UsesDefaultAuthorization(endpoint);
        }).Take(2).ToArray();
        return candidates is [var endpoint] ? endpoint : null;
    }

    /// <summary>The result of one native Home read.</summary>
    /// <param name="Status">The native HTTP status.</param>
    /// <param name="Body">The native JSON item envelope when successful.</param>
    internal sealed record HomeReadResult(int Status, JsonElement? Body);

    private sealed record NativeRead(string Controller, string Action, HashSet<string> Parameters, int MaxLimit, HashSet<string> AllowedFields);
}
