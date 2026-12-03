using System.Net;
using Jellyfin.Plugin.Velvetfin;
using MediaBrowser.Controller.Library;
using Xunit;

namespace Velvetfin.Tests;

[CollectionDefinition(PluginStateCollection.Name, DisableParallelization = true)]
public sealed class PluginStateCollection
{
    public const string Name = "Velvetfin plugin state";
}

[Collection(PluginStateCollection.Name)]
public sealed partial class WebStartupTests
{
    [Fact(DisplayName = "/web/ injected")]
    public Task InjectsVelvetfinIntoTheNativeWebIndex() => WithNativeHostAsync(async fixture =>
    {
        Assert.Same(fixture.Plugin, Plugin.Instance);
        Assert.Equal("Velvetfin", fixture.Plugin.Name);
        Assert.Equal(new Guid("7ec9b8b8-51c5-4462-bad0-63ba142c905e"), fixture.Plugin.Id);
        using var response = await fixture.Client.GetAsync("/web/");
        var html = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("velvetfin/theme.css?v=", html, StringComparison.Ordinal);
        Assert.Contains("id=\"velvetfin-config\"", html, StringComparison.Ordinal);
    });

    private static async Task WithNativeHostAsync(Func<NativeWebFixture, Task> test, string baseUrl = "", bool requireHttps = false,
        bool listenHttps = false, bool hostWebClient = true, IUserManager? users = null)
    {
        using var scratch = new ServerTestDirectory("web-startup");
        using var pluginState = new PluginInstanceScope();
        var web = scratch.Folder.CreateSubdirectory("web");
        var index = Path.Combine(web.FullName, "index.html");
        File.Copy(Path.Combine(AppContext.BaseDirectory, "index.html"), index);
        await File.WriteAllTextAsync(Path.Combine(web.FullName, "main.jellyfin.bundle.js"), WebCompatibility20Cases.Bundle("12.2.0"));
        var plugin = new Plugin(new FakePaths(scratch.Folder.FullName, web.FullName), new FakeXml());
        var nativeIndex = await File.ReadAllTextAsync(index);

        await using var host = await ServerHarnessHost.StartAsync(web.FullName, baseUrl, requireHttps, listenHttps, hostWebClient, users: users,
            contentRootPath: scratch.Folder.FullName);
        await test(new NativeWebFixture(host.Client, plugin, nativeIndex));
    }

    private sealed record NativeWebFixture(HttpClient Client, Plugin Plugin, string NativeIndex);
}
