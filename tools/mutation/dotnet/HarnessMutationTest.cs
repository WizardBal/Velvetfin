using System.Security.Cryptography;
using System.Text.Json;
using Xunit;

/// <summary>Checks the official web distributions used by the linked xUnit suite.</summary>
public sealed class HarnessMutationTest
{
    [Fact(DisplayName = "server mutation uses sealed official web fixtures")]
    public void RequiresSealedOfficialWebFixtures()
    {
        var fixtureRoot = Environment.GetEnvironmentVariable("VELVETFIN_WEB_FIXTURE_ROOT");
        Assert.False(string.IsNullOrWhiteSpace(fixtureRoot), "Mutation web fixture root is required");
        var manifestPath = Path.Combine(fixtureRoot!, ".test-results", "mutation-web-fixtures.json");
        Assert.True(File.Exists(manifestPath), "Sealed mutation web fixture manifest is required");
        using var manifest = JsonDocument.Parse(File.ReadAllText(manifestPath));
        Assert.Equal("mutation-web-fixtures/v1", manifest.RootElement.GetProperty("schema").GetString());
        var fixtures = manifest.RootElement.GetProperty("fixtures");
        Assert.Equal(8, fixtures.EnumerateObject().Count());
        foreach (var version in new[] { "12.0", "12.1", "12.2", "12.3" })
        foreach (var name in new[] { "index.html", "main.jellyfin.bundle.js" })
        {
            var relative = $".test-results/rig-runtime-{version}/{(version == "12.2" ? "" : "jellyfin/")}jellyfin-web/{name}";
            Assert.True(fixtures.TryGetProperty(relative, out var expected), "Missing sealed fixture " + relative);
            var file = Path.Combine(fixtureRoot!, relative.Replace('/', Path.DirectorySeparatorChar));
            Assert.True(File.Exists(file), "Missing mutation web fixture " + relative);
            var bytes = File.ReadAllBytes(file);
            Assert.NotEmpty(bytes);
            Assert.Equal(expected.GetString(), Convert.ToHexStringLower(SHA256.HashData(bytes)));
        }
    }
}
