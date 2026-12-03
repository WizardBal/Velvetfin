using System.Reflection;
using System.Reflection.Emit;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Plugin.Velvetfin.Api;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Routing.Patterns;
using Xunit;

namespace Velvetfin.Tests;

public sealed class HomeReadsTests
{
    private static readonly TypeInfo NativeControllerType = AssemblyBuilder
        .DefineDynamicAssembly(new AssemblyName("Jellyfin.Api"), AssemblyBuilderAccess.Run)
        .DefineDynamicModule("test")
        .DefineType("Jellyfin.Api.Controllers.UserViewsController", TypeAttributes.Public)
        .CreateTypeInfo();

    [Theory]
    [InlineData("Items", "userId", "other")]
    [InlineData("Items", "USERID", "other")]
    [InlineData("Items", "Fields", "Overview,Path")]
    [InlineData("Items", "Fields", "ItemCounts")]
    [InlineData("Items", "Limit", "501")]
    [InlineData("Items", "Limit", "-1")]
    [InlineData("Items", "SortBy", "SortName")]
    [InlineData("UserViews", "includeHidden", "true")]
    [InlineData("Items/Other", "Limit", "1")]
    [InlineData("Genres", "Limit", "100001")]
    [InlineData("Genres", "Limit", "0")]
    [InlineData("Genres", "Fields", "Overview")]
    [InlineData("Genres", "Fields", "Path")]
    [InlineData("Genres", "userId", "other")]
    public async Task EntireBatchIsRejectedBeforeDispatchForUnsupportedReads(string operation, string key, string value)
    {
        var controller = Controller();
        var result = await controller.Read([new("UserViews", []), new(operation, new() { [key] = value })]);

        Assert.IsType<BadRequestResult>(result);
    }

    [Theory]
    [InlineData(null, true)]
    [InlineData("not-a-guid", true)]
    [InlineData("00000000-0000-0000-0000-000000000000", true)]
    [InlineData("11111111-1111-1111-1111-111111111111", false)]
    public async Task RequiresAnAuthenticatedJellyfinUser(string? claim, bool authenticated)
    {
        var result = await Controller(claim, authenticated).Read([new("UserViews", [])]);

        Assert.IsType<UnauthorizedResult>(result);
    }

    [Fact]
    public async Task RejectsMissingEmptyAndOversizedBatches()
    {
        var controller = Controller();

        Assert.IsType<BadRequestResult>(await controller.Read(null));
        Assert.IsType<BadRequestResult>(await controller.Read([]));
        Assert.IsType<BadRequestResult>(await controller.Read(Enumerable.Repeat(new HomeReadQuery("UserViews", []), 9).ToArray()));
    }

    [Fact]
    public async Task AHostWithoutThePinnedNativeActionCannotServeAPartialBatch()
    {
        var result = await Controller().Read([new("UserViews", []), new("Items", new() { ["Limit"] = "24", ["Fields"] = "Overview,OfficialRating,SortName" })]);

        Assert.Equal(503, Assert.IsType<StatusCodeResult>(result).StatusCode);
    }

    [Theory]
    [InlineData("Items", "GET", "UserViews", "GetUserViews", true, false, false)]
    [InlineData("UserViews", "POST", "UserViews", "GetUserViews", true, false, false)]
    [InlineData("UserViews", "GET", "Other", "GetUserViews", true, false, false)]
    [InlineData("UserViews", "GET", "UserViews", "Other", true, false, false)]
    [InlineData("UserViews", "GET", "UserViews", "GetUserViews", false, false, false)]
    [InlineData("UserViews", "GET", "UserViews", "GetUserViews", true, true, false)]
    [InlineData("UserViews", "GET", "UserViews", "GetUserViews", true, false, true)]
    public async Task RefusesChangedNativeRoutingOrAuthorization(string route, string method, string name, string actionName,
        bool nativeAssembly, bool distinctPolicy, bool ambiguous)
    {
        var endpoint = ViewEndpoint(_ => throw new InvalidOperationException("An unpinned endpoint was called"), route, method,
            name, actionName, nativeAssembly, distinctPolicy);
        var controller = Controller(endpoints: ambiguous ? [endpoint, endpoint] : [endpoint]);

        var result = await controller.Read([new("UserViews", [])]);

        Assert.Equal(503, Assert.IsType<StatusCodeResult>(result).StatusCode);
    }

    [Fact]
    public async Task AuthenticatedBatchKeepsOrderAndScopeWithoutAnHttpRoundTrip()
    {
        var calls = 0;
        var endpoint = ViewEndpoint(child =>
        {
            Assert.Equal(Actor, child.Request.Query["userId"].ToString());
            Assert.Equal("UserViews", child.Request.RouteValues["controller"]);
            return child.Response.WriteAsync("{\"Items\":[" + ++calls + "]}");
        });
        var controller = Controller(endpoints: [endpoint]);

        var result = Assert.IsAssignableFrom<IValueHttpResult>(await controller.Read([new("UserViews", []), new("UserViews", [])]));
        var bodies = JsonSerializer.SerializeToElement(result.Value).EnumerateArray().ToArray();
        Assert.Equal(new[] { 1, 2 }, bodies.Select(row => row.GetProperty("Body").GetProperty("Items")[0].GetInt32()));

        controller.HttpContext.RequestAborted = new CancellationToken(canceled: true);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => controller.Read([new("UserViews", [])]));
        Assert.Equal(2, calls);
    }

    [Fact]
    public async Task RefusesAnActionWithAdditionalSecurityMetadataOrIncompleteRouting()
    {
        var native = ViewEndpoint(_ => throw new InvalidOperationException("An unpinned endpoint was called"));
        var policy = new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build();
        var rejected = new[]
        {
            new RouteEndpoint(native.RequestDelegate!, native.RoutePattern, 0, new EndpointMetadataCollection(native.Metadata.Append(new AllowAnonymousAttribute())), "anonymous"),
            new RouteEndpoint(native.RequestDelegate!, native.RoutePattern, 0, new EndpointMetadataCollection(native.Metadata.Append(policy)), "explicit policy"),
            new RouteEndpoint(native.RequestDelegate!, native.RoutePattern, 0, new EndpointMetadataCollection(native.Metadata.Append(new ExtraRequirement())), "extra requirement"),
            new RouteEndpoint(native.RequestDelegate!, native.RoutePattern, 0, new EndpointMetadataCollection(new HttpMethodMetadata(["GET"])), "no action"),
            new RouteEndpoint(native.RequestDelegate!, native.RoutePattern, 0, new EndpointMetadataCollection(native.Metadata.Where(value => value is not IHttpMethodMetadata)), "no HTTP method"),
        };

        foreach (var endpoint in rejected)
        {
            var result = await Controller(endpoints: [endpoint]).Read([new("UserViews", [])]);
            Assert.Equal(503, Assert.IsType<StatusCodeResult>(result).StatusCode);
        }
    }

    [Theory]
    [InlineData(200, "{\"Items\":[{\"Name\":\"Visible\"}]}", 200)]
    [InlineData(200, "{\"Items\":null}", 502)]
    [InlineData(200, "{\"Items\":", 502)]
    [InlineData(404, "{\"secret\":\"private error\"}", 404)]
    public async Task IsolatesNativeFailuresAndPreservesTheActorAndEnvelope(int status, string json, int expected)
    {
        using var cancelled = new CancellationTokenSource();
        var outer = Controller().HttpContext;
        outer.RequestAborted = cancelled.Token;
        outer.Request.PathBase = "/jellyfin";
        outer.Request.Headers.Authorization = "outer credential";
        var match = new RouteEndpoint(async child =>
        {
            Assert.Same(outer.User, child.User);
            Assert.Equal("GET", child.Request.Method);
            Assert.Equal("/jellyfin", child.Request.PathBase.Value);
            Assert.Equal("/Items", child.Request.Path.Value);
            Assert.Equal(cancelled.Token, child.RequestAborted);
            Assert.False(child.Request.Headers.ContainsKey("Authorization"));
            Assert.Equal(Actor, child.Request.Query["userId"].ToString());
            Assert.Equal("1", child.Request.Query["Limit"].ToString());
            Assert.Equal("test native read", child.GetEndpoint()!.DisplayName);
            child.Response.StatusCode = status;
            await child.Response.WriteAsync(json);
        }, RoutePatternFactory.Parse("Items"), 0, new EndpointMetadataCollection(new AuthorizeAttribute()), "test native read");

        var dispatch = typeof(HomeReadsController).GetMethod("Dispatch", BindingFlags.Static | BindingFlags.NonPublic)!;
        var task = Assert.IsAssignableFrom<Task>(dispatch.Invoke(null, [outer, match, Actor, new HomeReadQuery("Items", new() { ["Limit"] = "1" })]));
        await task;
        var result = JsonSerializer.SerializeToElement(task.GetType().GetProperty("Result")!.GetValue(task));

        Assert.Equal(expected, result.GetProperty("Status").GetInt32());
        var body = result.GetProperty("Body");
        if (expected == 200)
        {
            Assert.Equal("Visible", Assert.Single(body.GetProperty("Items").EnumerateArray()).GetProperty("Name").GetString());
        }
        else
        {
            Assert.Equal(JsonValueKind.Null, body.ValueKind);
        }
    }

    [Fact]
    public async Task GenresBatchRoutesThroughPinnedNativeEndpoint()
    {
        var calls = 0;
        var endpoint = ViewEndpoint(child =>
        {
            calls++;
            Assert.Equal(Actor, child.Request.Query["userId"].ToString());
            Assert.Equal("Genres", child.Request.RouteValues["controller"]);
            Assert.Equal("ItemCounts", child.Request.Query["Fields"].ToString());
            Assert.Equal("100000", child.Request.Query["Limit"].ToString());
            return child.Response.WriteAsync("{\"Items\":[{\"Id\":\"g1\",\"Name\":\"Drama\",\"ChildCount\":9}],\"TotalRecordCount\":1}");
        }, route: "Genres", method: "GET", controller: "Genres", actionName: "GetGenres");
        var controller = Controller(endpoints: [endpoint]);

        var result = Assert.IsAssignableFrom<IValueHttpResult>(await controller.Read([
            new("Genres", new()
            {
                ["ParentId"] = "movies",
                ["IncludeItemTypes"] = "Movie,Series",
                ["Recursive"] = "true",
                ["SortBy"] = "SortName",
                ["Fields"] = "ItemCounts",
                ["StartIndex"] = "0",
                ["Limit"] = "100000",
                ["EnableImages"] = "false",
                ["EnableTotalRecordCount"] = "true",
            })
        ]));
        var body = Assert.Single(JsonSerializer.SerializeToElement(result.Value).EnumerateArray());
        Assert.Equal(200, body.GetProperty("Status").GetInt32());
        Assert.Equal("Drama", body.GetProperty("Body").GetProperty("Items")[0].GetProperty("Name").GetString());
        Assert.Equal(1, calls);
    }

    private const string Actor = "11111111111111111111111111111111";

    private sealed class ExtraRequirement : IAuthorizationRequirementData
    {
        public IEnumerable<IAuthorizationRequirement> GetRequirements() => [];
    }

    private static RouteEndpoint ViewEndpoint(RequestDelegate read, string route = "UserViews", string method = "GET", string controller = "UserViews",
        string actionName = "GetUserViews", bool nativeAssembly = true, bool distinctPolicy = false) => new(read, RoutePatternFactory.Parse(route), 0,
            new EndpointMetadataCollection(new HttpMethodMetadata([method]), new AuthorizeAttribute { Policy = distinctPolicy ? "elevated" : null },
                new ControllerActionDescriptor
                {
                    ControllerName = controller,
                    ActionName = actionName,
                    ControllerTypeInfo = nativeAssembly ? NativeControllerType : typeof(HomeReadsTests).GetTypeInfo(),
                    RouteValues = new Dictionary<string, string?> { ["controller"] = controller },
                }),
            "test native view");

    private static HomeReadsController Controller(string? claim = Actor, bool authenticated = true, Endpoint[]? endpoints = null) => new(new DefaultEndpointDataSource(endpoints ?? []))
    {
        ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claim is null ? [] : [new Claim("Jellyfin-UserId", claim)], authenticated ? "test" : null)),
            },
        },
    };
}
