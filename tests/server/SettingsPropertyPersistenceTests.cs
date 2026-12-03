using System.Reflection;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class SettingsPropertyPersistenceTests
{
    private const BindingFlags SettingsProperties = BindingFlags.Instance | BindingFlags.Public;

    public static TheoryData<string> SettingNames()
    {
        var names = new TheoryData<string>();
        foreach (var property in typeof(PluginConfiguration).GetProperties(SettingsProperties))
        {
            names.Add(property.Name);
        }

        return names;
    }

    [Theory(DisplayName = "existing Velvetfin configuration retains")]
    [MemberData(nameof(SettingNames))]
    public void StartupLoadsPersistedSetting(string propertyName)
    {
        using var scratch = new ServerTestDirectory("settings-property-startup");
        using var pluginState = new PluginInstanceScope();
        var paths = new FakePaths(scratch.Folder.FullName, scratch.Folder.FullName);
        var xml = new FakeXml();
        var property = FindSetting(propertyName);
        var saved = CurrentSettingsFixture.CreateSavedConfiguration();
        var expected = property.GetValue(saved);
        xml.SerializeToFile(saved, CurrentSettingsFixture.SettingsFile(paths));

        var plugin = new Plugin(paths, xml);

        Assert.Equal(expected, property.GetValue(plugin.Configuration));
    }

    [Theory(DisplayName = "current API update and restart retain")]
    [MemberData(nameof(SettingNames))]
    public void ApiUpdatePersistsSettingAcrossRestart(string propertyName)
    {
        using var scratch = new ServerTestDirectory("settings-property-update");
        using var pluginState = new PluginInstanceScope();
        var paths = new FakePaths(scratch.Folder.FullName, scratch.Folder.FullName);
        var xml = new FakeXml();
        var property = FindSetting(propertyName);
        var update = CurrentSettingsFixture.CreateSavedConfiguration();
        update.AccentColor = "#abcdef";
        var expected = property.GetValue(update);
        xml.SerializeToFile(CreateSettingsBeforeUpdate(), CurrentSettingsFixture.SettingsFile(paths));
        var plugin = new Plugin(paths, xml);
        Assert.NotEqual(expected, property.GetValue(plugin.Configuration));

        plugin.UpdateConfiguration(update);
        var restarted = new Plugin(paths, new FakeXml());

        Assert.Equal(expected, property.GetValue(restarted.Configuration));
    }

    private static PropertyInfo FindSetting(string propertyName) =>
        typeof(PluginConfiguration).GetProperty(propertyName, SettingsProperties)
        ?? throw new InvalidOperationException($"Missing configuration property {propertyName}.");

    // Fields not listed here already differ from the updated fixture by default.
    private static PluginConfiguration CreateSettingsBeforeUpdate() => new()
    {
        ThemeEnabled = false,
        AllowUserThemeOptOut = false,
        AllowUserLook = false,
        Background = "oled",
        PlayButton = "accent",
        HoverScalePercent = 100,
        CardTitlesAlways = false,
        DetailsHeroHeight = 65,
        GlassBlur = 17,
        GlassOpacityPercent = 40,
        BackdropShadePercent = 68,
        Font = "system",
        HomeEnabled = false,
        AllowUserHomeOptOut = false,
        ServiceStyle = "bar",
        EnglishLogosSkipLibraries = "00000000000000000000000000000001",
        ConfigVersion = 3,
    };
}
