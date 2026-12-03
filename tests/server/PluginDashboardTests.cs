using System.Text.RegularExpressions;
using System.Xml.Linq;
using Jellyfin.Plugin.Velvetfin;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class PluginDashboardTests
{
    private const string DashboardResource = "Velvetfin.configPage.html";

    [Fact(DisplayName = "domain: plugin advertises its dashboard page and identity")]
    public void DashboardMenuAdvertisesVelvetfin()
    {
        using var scratch = new ServerTestDirectory("plugin-dashboard-menu");
        using var pluginState = new PluginInstanceScope();
        var root = scratch.Folder.FullName;
        var plugin = new Plugin(new FakePaths(root, root), new FakeXml());

        var page = Assert.Single(plugin.GetPages());
        Assert.Equal("Velvetfin", plugin.Name);
        Assert.Equal("A cinematic home screen and personal theme for Jellyfin.", plugin.Description);
        Assert.Equal("Velvetfin", page.Name);
        Assert.Equal("Velvetfin", page.DisplayName);
        Assert.Equal(DashboardResource, page.EmbeddedResourcePath);
        Assert.True(page.EnableInMainMenu);
        Assert.Equal("auto_awesome", page.MenuIcon);
    }

    [Fact(DisplayName = "plugin exposes its real dashboard resource and description")]
    public void RegisteredDashboardResourceContainsTheNativeConfigurationRoot()
    {
        using var scratch = new ServerTestDirectory("plugin-dashboard-resource");
        using var pluginState = new PluginInstanceScope();
        var root = scratch.Folder.FullName;
        var plugin = new Plugin(new FakePaths(root, root), new FakeXml());
        var resourceName = Assert.Single(plugin.GetPages()).EmbeddedResourcePath;

        Assert.Contains("Jellyfin", plugin.Description, StringComparison.Ordinal);
        Assert.Equal(DashboardResource, resourceName);
        Assert.NotNull(resourceName);
        using var resource = typeof(Plugin).Assembly.GetManifestResourceStream(resourceName);
        Assert.NotNull(resource);
        using var reader = new StreamReader(resource);
        var html = reader.ReadToEnd();

        // Parse only the configuration root's opening tag. The rest of the page is HTML, including void elements.
        var openingTag = Regex.Match(html, """<body\b[^>]*>\s*(?<root><div\b[^>]*>)""",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
        Assert.True(openingTag.Success, "The embedded dashboard should start with its configuration root inside the body.");
        var configuration = XElement.Parse(openingTag.Groups["root"].Value + "</div>");

        Assert.Equal("velvetfinConfigPage", (string?)configuration.Attribute("id"));
        Assert.Equal("page", (string?)configuration.Attribute("data-role"));
        var classes = ((string?)configuration.Attribute("class") ?? string.Empty)
            .Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        Assert.Contains("pluginConfigurationPage", classes);
    }
}
