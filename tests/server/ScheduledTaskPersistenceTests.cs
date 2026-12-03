using Jellyfin.Plugin.Velvetfin;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Extensions;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class ScheduledTaskPersistenceTests
{
    [Fact(DisplayName = "current Velvetfin scheduled task triggers survive plugin startup")]
    public void ScheduledTaskTriggersSurvivePluginStartup() =>
        AssertTaskFileSurvivesStartup(isTriggerFile: true);

    [Fact(DisplayName = "current Velvetfin scheduled task history survives plugin startup")]
    public void ScheduledTaskHistorySurvivesPluginStartup() =>
        AssertTaskFileSurvivesStartup(isTriggerFile: false);

    private static void AssertTaskFileSurvivesStartup(bool isTriggerFile)
    {
        using var scratch = new ServerTestDirectory("current-task-preservation");
        using var pluginState = new PluginInstanceScope();
        var paths = new SplitPaths(scratch.Folder.FullName);
        var fileName = "Jellyfin.Plugin.Velvetfin.Logos.EnglishLogosTask".GetMD5() + ".js";
        var triggerDirectory = Directory.CreateDirectory(Path.Combine(paths.ConfigurationDirectoryPath, "ScheduledTasks"));
        var historyDirectory = Directory.CreateDirectory(Path.Combine(paths.DataPath, "ScheduledTasks"));
        var triggers = Path.Combine(triggerDirectory.FullName, fileName);
        var history = Path.Combine(historyDirectory.FullName, fileName);
        var triggerBytes = """[{"Type":"DailyTrigger","TimeOfDayTicks":12345}]"""u8.ToArray();
        var historyBytes = """{"Name":"English logos","Status":"Completed"}"""u8.ToArray();
        File.WriteAllBytes(triggers, triggerBytes);
        File.WriteAllBytes(history, historyBytes);

        _ = new Plugin(paths, new FakeXml());

        var expected = isTriggerFile ? triggerBytes : historyBytes;
        var file = isTriggerFile ? triggers : history;
        Assert.Equal(expected, File.ReadAllBytes(file));
    }

    private sealed class SplitPaths(string root) : IApplicationPaths
    {
        public string ProgramDataPath => root;
        public string WebPath => root;
        public string ProgramSystemPath => root;
        public string DataPath => root;
        public string ImageCachePath => root;
        public string InternalMetadataPath => Path.Combine(root, "metadata");
        public string PluginsPath => Path.Combine(root, "plugins");
        public string PluginConfigurationsPath => Path.Combine(root, "plugins", "configurations");
        public string LogDirectoryPath => root;
        public string ConfigurationDirectoryPath => Path.Combine(root, "config");
        public string SystemConfigurationFilePath => root;
        public string CachePath => root;
        public string TempDirectory => root;
        public string VirtualDataPath => root;
        public string TrickplayPath => root;
        public string BackupPath => root;
        public void MakeSanityCheckOrThrow() { }
        public void CreateAndCheckMarker(string path, string markerName, bool recursive = false) { }
    }
}
