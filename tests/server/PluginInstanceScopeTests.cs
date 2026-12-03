using Jellyfin.Plugin.Velvetfin;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class PluginInstanceScopeTests
{
    [Fact(DisplayName = "M-8 failed fixture restores the prior plugin instance")]
    public void FailedFixtureRestoresThePriorPluginInstance()
    {
        using var scratch = new ServerTestDirectory("plugin-instance-scope");
        using var testState = new PluginInstanceScope();
        var prior = scratch.Folder.CreateSubdirectory("prior");
        var priorPlugin = new Plugin(new FakePaths(prior.FullName, prior.FullName), new FakeXml());
        var failure = new InvalidOperationException("Intentional fixture failure.");

        Action failingFixture = () =>
        {
            using var fixtureState = new PluginInstanceScope();
            var temporary = scratch.Folder.CreateSubdirectory("temporary");
            var plugin = new Plugin(new FakePaths(temporary.FullName, temporary.FullName), new FakeXml());
            Assert.Same(plugin, Plugin.Instance);
            throw failure;
        };

        var observed = Assert.Throws<InvalidOperationException>(failingFixture);
        Assert.Same(failure, observed);
        Assert.Same(priorPlugin, Plugin.Instance);
    }
}
