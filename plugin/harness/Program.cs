// Test-only probes used by the server gate and theme token checks.
using System.Net;
using System.Text.Json;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Jellyfin.Plugin.Velvetfin.Web;

if (args.Length == 1 && args[0] == "--focus-tokens")
{
    var configs = JsonSerializer.Deserialize<PluginConfiguration[]>(Console.In.ReadToEnd(), new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
    Console.WriteLine(JsonSerializer.Serialize(configs.Select(config => ThemeCssBuilder.Tokens(config).ToDictionary(token => token.Name, token => token.Value))));
    return 0;
}

if (args.Length == 1 && args[0] == "--focus-extreme-tokens")
{
    Console.WriteLine(JsonSerializer.Serialize(FocusContrastRobustnessCases.Probe(), PublicConfig.JsonOptions));
    return 0;
}

if (args.Length == 2 && args[0] == "--settings-schema")
    return await ExportSchemaAsync(args[1]);

Console.Error.WriteLine("Expected a server probe command (--settings-schema, --focus-tokens or --focus-extreme-tokens).");
return 2;

static async Task<int> ExportSchemaAsync(string output)
{
    using var scratch = new ServerTestDirectory("settings-schema-probe");
    var web = scratch.Folder.CreateSubdirectory("web");
    var plugin = new Plugin(new FakePaths(scratch.Folder.FullName, web.FullName), new FakeXml());
    await using var host = await ServerHarnessHost.StartAsync(web.FullName, contentRootPath: scratch.Folder.FullName);
    using var response = await ServerHarnessHost.GetAuthenticatedAsync(host.Client, "/Velvetfin/Schema", Guid.NewGuid());
    var contentType = response.Content.Headers.ContentType;
    if (response.StatusCode != HttpStatusCode.OK || contentType?.MediaType != "application/json"
        || !string.Equals(contentType.CharSet, "utf-8", StringComparison.OrdinalIgnoreCase))
    {
        Console.Error.WriteLine("The authenticated settings schema route did not return HTTP 200 with UTF-8 JSON.");
        return 1;
    }

    var bytes = await response.Content.ReadAsByteArrayAsync();
    if (bytes.Length == 0)
    {
        Console.Error.WriteLine("The authenticated settings schema route returned an empty body.");
        return 1;
    }

    await using var file = new FileStream(output, FileMode.CreateNew, FileAccess.Write);
    await file.WriteAsync(bytes);
    Console.WriteLine($"plugin: {plugin.Name} {plugin.Id} version={plugin.Version}");
    return 0;
}
