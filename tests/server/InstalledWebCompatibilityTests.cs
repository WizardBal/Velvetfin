using System.Security.Cryptography;
using System.Text;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;
using Xunit.Abstractions;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class InstalledWebCompatibilityTests(ITestOutputHelper output)
{
    private const string FixtureRootVariable = "VELVETFIN_WEB_FIXTURE_ROOT";
    private const string IndexName = "index.html";
    private const string BundleName = "main.jellyfin.bundle.js";

    public static TheoryData<string> InstalledVersions()
    {
        var versions = new TheoryData<string> { "12.0", "12.1", "12.2", "12.3" };
        var fixtureRoot = Environment.GetEnvironmentVariable(FixtureRootVariable);
        if (!string.IsNullOrEmpty(fixtureRoot) && HasWebPair(Distribution(fixtureRoot, "12.4")))
        {
            versions.Add("12.4");
        }

        return versions;
    }

    [InstalledWebFixturesTheory(DisplayName = "VF-0413 actual installed official web distribution passes compatibility guard")]
    [MemberData(nameof(InstalledVersions))]
    public async Task InstalledDistributionServesBootAndIndex(string version)
    {
        var fixtureRoot = Environment.GetEnvironmentVariable(FixtureRootVariable)
            ?? throw new InvalidOperationException($"The {FixtureRootVariable} fixture directory is required.");
        var distribution = Distribution(fixtureRoot, version);
        using var scratch = new ServerTestDirectory("installed-web-compatibility");
        using var pluginState = new PluginInstanceScope();
        var web = scratch.Folder.CreateSubdirectory("web");
        var fixtureLines = new List<string>();
        foreach (var fileName in new[] { IndexName, BundleName })
        {
            var source = Path.Combine(distribution, fileName);
            var relative = Path.GetRelativePath(fixtureRoot, source).Replace('\\', '/');
            Assert.True(File.Exists(source), $"Missing installed web fixture {relative}.");
            var bytes = File.ReadAllBytes(source);
            Assert.NotEmpty(bytes);
            if (fileName == BundleName)
            {
                var marker = Encoding.UTF8.GetBytes($"version: \").concat(\"{version}.0\",\"\\ncommit: ");
                Assert.True(bytes.AsSpan().IndexOf(marker) >= 0, $"Expected the Jellyfin {version}.0 banner in {relative}.");
            }

            File.WriteAllBytes(Path.Combine(web.FullName, fileName), bytes);
            var prefix = version == "12.4" ? "WEB_124_FIXTURE" : "WEB_FIXTURE";
            fixtureLines.Add($"{prefix} {relative}\t{Convert.ToHexStringLower(SHA256.HashData(bytes))}");
        }

        _ = new Plugin(new FakePaths(scratch.Folder.FullName, web.FullName), new FakeXml());
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["hostwebclient"] = "true",
        }).Build();
        var fallbackCount = 0;
        var middleware = new VelvetfinMiddleware(context =>
        {
            fallbackCount++;
            context.Response.StatusCode = StatusCodes.Status418ImATeapot;
            return Task.CompletedTask;
        }, NullLogger<VelvetfinMiddleware>.Instance, new HostSettings { Resolved = true }, configuration);

        var boot = await RequestOwnedAsync(middleware, "/web/velvetfin/boot.js", "text/javascript; charset=utf-8");
        using var asset = typeof(Plugin).Assembly.GetManifestResourceStream("Velvetfin.boot.js")
            ?? throw new InvalidOperationException("The embedded boot script is missing.");
        using var expectedBoot = new MemoryStream();
        await asset.CopyToAsync(expectedBoot);
        Assert.Equal(expectedBoot.ToArray(), boot);

        var original = File.ReadAllText(Path.Combine(web.FullName, IndexName));
        var response = await RequestOwnedAsync(middleware, "/web/", "text/html; charset=utf-8");
        var injected = Encoding.UTF8.GetString(response);
        var injectionStart = injected.IndexOf("\n<!-- Velvetfin -->\n", StringComparison.Ordinal);
        var headEnd = injected.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
        Assert.True(injectionStart >= 0 && headEnd > injectionStart);
        var tags = injected[injectionStart..headEnd];
        Assert.Contains("id=\"velvetfin-config\"", tags, StringComparison.Ordinal);
        Assert.Contains("<script src=\"velvetfin/boot.js?v=", tags, StringComparison.Ordinal);
        Assert.Equal(original, injected.Remove(injectionStart, headEnd - injectionStart));
        Assert.Equal(0, fallbackCount);

        foreach (var line in fixtureLines)
        {
            output.WriteLine(line);
        }
    }

    private static string Distribution(string root, string version) => version switch
    {
        "12.2" => Path.Combine(root, ".test-results", "rig-runtime-12.2", "jellyfin-web"),
        "12.4" => OptionalDistribution(root),
        _ => Path.Combine(root, ".test-results", "rig-runtime-" + version, "jellyfin", "jellyfin-web"),
    };

    private static string OptionalDistribution(string root)
    {
        var installed = Path.Combine(root, ".test-results", "rig-runtime-12.4-full", "rig-runtime-12.4", "jellyfin", "jellyfin-web");
        return HasWebPair(installed)
            ? installed
            : Path.Combine(root, ".test-results", "jellyfin-12.4-download", "extracted", "jellyfin", "jellyfin-web");
    }

    private static bool HasWebPair(string directory) =>
        File.Exists(Path.Combine(directory, IndexName)) && File.Exists(Path.Combine(directory, BundleName));

    private static async Task<byte[]> RequestOwnedAsync(VelvetfinMiddleware middleware, string path, string contentType)
    {
        using var body = new MemoryStream();
        var context = new DefaultHttpContext();
        context.Request.Method = HttpMethods.Get;
        context.Request.Path = path;
        context.Response.Body = body;

        await middleware.InvokeAsync(context);

        Assert.Equal(StatusCodes.Status200OK, context.Response.StatusCode);
        Assert.Equal(contentType, context.Response.ContentType);
        Assert.True(body.Length > 0);
        Assert.Equal<long?>(body.Length, context.Response.ContentLength);
        return body.ToArray();
    }

    [AttributeUsage(AttributeTargets.Method)]
    public sealed class InstalledWebFixturesTheoryAttribute : TheoryAttribute
    {
        public InstalledWebFixturesTheoryAttribute()
        {
            if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable(FixtureRootVariable)))
            {
                this.Skip = $"Set {FixtureRootVariable} to run the installed Jellyfin web fixture check.";
            }
        }
    }
}
