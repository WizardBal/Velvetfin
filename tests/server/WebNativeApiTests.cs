using System.Net;
using System.Text.Json;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebStartupTests
{
    private const string TopTenEndpoint = "/Velvetfin/Top";
    private const string SettingsEndpoint = "/Velvetfin/Settings";
    private const string SchemaEndpoint = "/Velvetfin/Schema";
    private const string UnavailableProblemType = "https://tools.ietf.org/html/rfc9110#section-15.6.4";

    [Fact(DisplayName = "Top 10 endpoint is gone")]
    public Task AnonymousTopTenRouteIsNotRegistered() => WithNativeHostAsync(async fixture =>
    {
        await AssertAnonymousRequestDeniedAsync(fixture.Client, SchemaEndpoint);

        await AssertRouteNotFoundAsync(fixture.Client, HttpMethod.Get, TopTenEndpoint);
    });

    [Fact(DisplayName = "Settings requires sign-in")]
    public Task AnonymousSettingsRequiresSignIn() => WithNativeHostAsync(fixture =>
        AssertAnonymousRequestDeniedAsync(fixture.Client, SettingsEndpoint));

    [Fact(DisplayName = "Settings stay unavailable without a resolvable user and library")]
    public Task AuthenticatedSettingsWithoutAccessServicesReturnsUnavailable() => WithNativeHostAsync(async fixture =>
    {
        var privateSettings = new PluginConfiguration
        {
            HeroCollection = "PrivateApiCollectionMarker",
            HeroTag = "PrivateApiTagMarker",
            DefaultHiddenLibraries = Guid.NewGuid().ToString("N"),
        };
        fixture.Plugin.UpdateConfiguration(privateSettings);
        Assert.True(fixture.Plugin.ConfigurationAvailable);
        Assert.Same(privateSettings, fixture.Plugin.Configuration);
        var actor = Guid.NewGuid();
        await ReadAuthenticatedSchemaAsync(fixture.Client, actor);

        var problem = await ReadUnavailableSettingsAsync(fixture.Client, actor);

        Assert.DoesNotContain(privateSettings.HeroCollection, problem.GetRawText(), StringComparison.Ordinal);
        Assert.DoesNotContain(privateSettings.HeroTag, problem.GetRawText(), StringComparison.Ordinal);
        Assert.DoesNotContain(privateSettings.DefaultHiddenLibraries, problem.GetRawText(), StringComparison.Ordinal);
    });

    [Fact(DisplayName = "Top 10 gone for signed-in users too")]
    public Task AuthenticatedTopTenRouteIsNotRegistered() => WithNativeHostAsync(async fixture =>
    {
        var actor = Guid.NewGuid();
        await ReadAuthenticatedSchemaAsync(fixture.Client, actor);

        using var response = await ServerHarnessHost.GetAuthenticatedAsync(fixture.Client, TopTenEndpoint, actor);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Empty(await response.Content.ReadAsByteArrayAsync());
    });

    [Fact(DisplayName = "settings schema requires sign-in")]
    public Task AnonymousSchemaRequiresSignIn() => WithNativeHostAsync(fixture =>
        AssertAnonymousRequestDeniedAsync(fixture.Client, SchemaEndpoint));

    [Fact(DisplayName = "authenticated settings schema is served as UTF-8 JSON by the plugin HTTP route")]
    public Task AuthenticatedSchemaReturnsExactUtf8Json() => WithNativeHostAsync(async fixture =>
    {
        using var expected = JsonDocument.Parse("""
            {
              "ranges": {
                "cornerRadius": {"min": 0, "max": 32},
                "glassBlur": {"min": 0, "max": 48},
                "hoverScalePercent": {"min": 100, "max": 115},
                "detailsHeroHeight": {"min": 40, "max": 90},
                "glassOpacityPercent": {"min": 0, "max": 100},
                "backdropShadePercent": {"min": 0, "max": 100},
                "heroCount": {"min": 1, "max": 12},
                "heroSeconds": {"min": 0, "max": 60}
              },
              "heroChoices": [
                {"key": "auto", "label": "Balanced mix", "unwatchedOnly": false},
                {"key": "latest", "label": "Newly added", "unwatchedOnly": true},
                {"key": "favorites", "label": "My List", "unwatchedOnly": false},
                {"key": "random", "label": "Surprise me", "unwatchedOnly": true},
                {"key": "collection", "label": "Featured collection", "unwatchedOnly": false},
                {"key": "tag", "label": "Featured tag", "unwatchedOnly": false}
              ]
            }
            """);
        var actor = Guid.NewGuid();
        Assert.True(fixture.Plugin.ConfigurationAvailable);
        AssertSchema(expected.RootElement, await ReadAuthenticatedSchemaAsync(fixture.Client, actor));

        var original = await File.ReadAllBytesAsync(fixture.Plugin.ConfigurationFilePath);
        var malformed = "<PluginConfiguration><HeroTag>unfinished"u8.ToArray();
        await File.WriteAllBytesAsync(fixture.Plugin.ConfigurationFilePath, malformed);
        var blocked = new Plugin(fixture.Plugin.Paths, new FakeXml());
        Assert.False(blocked.ConfigurationAvailable);
        await ReadUnavailableSettingsAsync(fixture.Client, actor);
        await AssertAnonymousRequestDeniedAsync(fixture.Client, SchemaEndpoint);

        AssertSchema(expected.RootElement, await ReadAuthenticatedSchemaAsync(fixture.Client, actor));
        Assert.Equal(malformed, await File.ReadAllBytesAsync(blocked.ConfigurationFilePath));

        // Private API requests have left the web compatibility check cold.
        await File.WriteAllBytesAsync(blocked.ConfigurationFilePath, original);
        var recovered = new Plugin(blocked.Paths, new FakeXml());
        Assert.True(recovered.ConfigurationAvailable);
        await File.WriteAllTextAsync(Path.Combine(recovered.Paths.WebPath, "main.jellyfin.bundle.js"), WebCompatibility20Cases.Bundle("99.0.0"));
        await AssertNativeIndexOnPlainHttpAsync(fixture);

        AssertSchema(expected.RootElement, await ReadAuthenticatedSchemaAsync(fixture.Client, actor));
    });

    private static async Task AssertAnonymousRequestDeniedAsync(HttpClient client, string endpoint)
    {
        using var response = await client.GetAsync(endpoint);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Empty(await response.Content.ReadAsByteArrayAsync());
    }

    private static async Task<JsonElement> ReadAuthenticatedSchemaAsync(HttpClient client, Guid actor)
    {
        using var response = await ServerHarnessHost.GetAuthenticatedAsync(client, SchemaEndpoint, actor);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("application/json", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal("utf-8", response.Content.Headers.ContentType?.CharSet);
        using var schema = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync());
        Assert.Equal(JsonValueKind.Object, schema.RootElement.GetProperty("ranges").ValueKind);
        Assert.Equal(JsonValueKind.Array, schema.RootElement.GetProperty("heroChoices").ValueKind);
        return schema.RootElement.Clone();
    }

    private static async Task<JsonElement> ReadUnavailableSettingsAsync(HttpClient client, Guid actor)
    {
        using var response = await ServerHarnessHost.GetAuthenticatedAsync(client, SettingsEndpoint, actor);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        using var payload = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync());
        var problem = payload.RootElement;
        Assert.Equal(new[] { "status", "title", "traceId", "type" }, problem.EnumerateObject().Select(field => field.Name).Order(StringComparer.Ordinal));
        Assert.Equal((int)HttpStatusCode.ServiceUnavailable, problem.GetProperty("status").GetInt32());
        Assert.Equal("Service Unavailable", problem.GetProperty("title").GetString());
        Assert.Equal(UnavailableProblemType, problem.GetProperty("type").GetString());
        Assert.False(string.IsNullOrWhiteSpace(problem.GetProperty("traceId").GetString()));
        return problem.Clone();
    }

    private static void AssertSchema(JsonElement expected, JsonElement actual) => Assert.True(JsonElement.DeepEquals(expected, actual),
        $"Expected schema {expected}, received {actual}.");
}
