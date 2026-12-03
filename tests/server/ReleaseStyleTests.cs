using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Jellyfin.Plugin.Velvetfin.Web;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Model.Serialization;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Velvetfin.Tests;

public sealed class ReleaseStyleTests
{
    [Fact(DisplayName = "VF-0057 explicit font-free styles omit the font declaration")]
    public void ExplicitFontFreeStylesOmitTheFontDeclaration()
    {
        var css = ThemeCssBuilder.Build(new PluginConfiguration(), string.Empty, includeFont: false);

        Assert.DoesNotContain("@font-face", css, StringComparison.Ordinal);
    }

    [Fact(DisplayName = "plugin accepts its logger from Jellyfin")]
    public void PluginHasTheNativeLoggerConstructor()
    {
        Type[] parameterTypes =
        {
            typeof(IApplicationPaths),
            typeof(IXmlSerializer),
            typeof(ILogger<Plugin>),
        };

        Assert.Contains(typeof(Plugin).GetConstructors(),
            constructor => constructor.GetParameters().Select(parameter => parameter.ParameterType).SequenceEqual(parameterTypes));
    }
}
