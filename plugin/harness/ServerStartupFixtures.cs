using System.Xml.Serialization;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Model.Serialization;
using Microsoft.Extensions.Logging;

// ── Fakes shaped like Jellyfin's real types, found by the plugin through reflection ──
public sealed class FakeNetworkConfig { public string BaseUrl { get; set; } = ""; public bool RequireHttps { get; set; } public bool EnableRemoteAccess { get; set; } = true; public string[] LocalNetworkSubnets { get; set; } = Array.Empty<string>(); public string[] KnownProxies { get; set; } = Array.Empty<string>(); }
public sealed class FakeConfigManager { private readonly FakeNetworkConfig _n; public FakeConfigManager(FakeNetworkConfig n) { _n = n; } public object GetConfiguration(string key) => key == "network" ? _n : throw new ArgumentException(key); }
public class FakeAppHost { public FakeAppHost(FakeConfigManager c, bool https) { ConfigurationManager = c; ListenWithHttps = https; } public FakeConfigManager ConfigurationManager { get; } public bool ListenWithHttps { get; } }
public sealed class FakeServerHostAdapter : FakeAppHost
{
    public FakeServerHostAdapter(FakeAppHost h) : base(h.ConfigurationManager, h.ListenWithHttps) { }
    public MediaBrowser.Controller.IServerApplicationHost AsInterface() => ServiceProxy.Create<MediaBrowser.Controller.IServerApplicationHost>(this);
}

public sealed class FakePaths : IApplicationPaths
{
    public FakePaths(string root, string web) { ProgramDataPath = root; WebPath = web; }
    public string ProgramDataPath { get; }
    public string WebPath { get; }
    public string ProgramSystemPath => ProgramDataPath;
    public string DataPath => ProgramDataPath;
    public string ImageCachePath => ProgramDataPath;
    public string InternalMetadataPath => Path.Combine(ProgramDataPath, "metadata");
    public string PluginsPath => Path.Combine(ProgramDataPath, "plugins");
    public string PluginConfigurationsPath => Path.Combine(ProgramDataPath, "plugins", "configurations");
    public string LogDirectoryPath => ProgramDataPath;
    public string ConfigurationDirectoryPath => ProgramDataPath;
    public string SystemConfigurationFilePath => ProgramDataPath;
    public string CachePath => ProgramDataPath;
    public string TempDirectory => ProgramDataPath;
    public string VirtualDataPath => ProgramDataPath;
    public string TrickplayPath => ProgramDataPath;
    public string BackupPath => ProgramDataPath;
    public void MakeSanityCheckOrThrow() { }
    public void CreateAndCheckMarker(string path, string markerName, bool recursive = false) { }
}

public sealed class FakeXml : IXmlSerializer
{
    public object DeserializeFromStream(Type type, Stream stream) => new XmlSerializer(type).Deserialize(stream)!;
    public void SerializeToStream(object obj, Stream stream) => new XmlSerializer(obj.GetType()).Serialize(stream, obj);
    public void SerializeToFile(object obj, string file) { Directory.CreateDirectory(Path.GetDirectoryName(file)!); using var f = File.Create(file); SerializeToStream(obj, f); }
    public object DeserializeFromFile(Type type, string file) { using var f = File.OpenRead(file); return DeserializeFromStream(type, f); }
    public object DeserializeFromBytes(Type type, byte[] buffer) { using var m = new MemoryStream(buffer); return DeserializeFromStream(type, m); }
}

public sealed class FailingSettingsXml : IXmlSerializer
{
    private readonly FakeXml inner = new();

    public bool Fail { get; set; }
    public IOException? ReadFailure { get; init; }
    public IOException? WriteFailure { get; init; }
    public IOException? FileReadFailure { get; set; }
    public int WriteAttempts { get; private set; }

    public void SerializeToStream(object obj, Stream stream)
    {
        this.WriteAttempts++;
        if (this.WriteFailure is { } failure)
        {
            throw failure;
        }

        if (this.Fail)
        {
            throw new IOException("Injected serializer failure before live mutation");
        }

        this.inner.SerializeToStream(obj, stream);
    }

    public void SerializeToFile(object obj, string file) => throw new InvalidOperationException("Live-path serializer must not be used by journaled saves");
    public object DeserializeFromStream(Type type, Stream stream) => this.inner.DeserializeFromStream(type, stream);
    public object DeserializeFromBytes(Type type, byte[] bytes) =>
        this.ReadFailure is { } failure ? throw failure : this.inner.DeserializeFromBytes(type, bytes);
    public object DeserializeFromFile(Type type, string file) =>
        this.FileReadFailure is { } failure ? throw failure : this.inner.DeserializeFromFile(type, file);
}

public sealed class SettingsLogCapture(bool warningsEnabled = true) : ILogger<Plugin>
{
    public sealed record LogEntry(LogLevel Level, EventId Id, string Message, Exception? Error, KeyValuePair<string, object?>[] Fields);

    public List<LogEntry> Entries { get; } = new();

    public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
    public bool IsEnabled(LogLevel level) => level != LogLevel.Warning || warningsEnabled;
    public void Log<TState>(LogLevel level, EventId id, TState state, Exception? error, Func<TState, Exception?, string> format) =>
        this.Entries.Add(new(level, id, format(state, error), error,
            state is IEnumerable<KeyValuePair<string, object?>> fields ? fields.ToArray() : []));
}

public static class CurrentSettingsFixture
{
    public static string SettingsFile(FakePaths paths) =>
        Path.Combine(paths.PluginConfigurationsPath, "Jellyfin.Plugin.Velvetfin.xml");

    public static PluginConfiguration CreateSavedConfiguration() => new()
    {
        ConfigVersion = 4,
        AccentColor = "#123456",
        HeroSource = "auto",
        ServiceStyle = "tiles",
        Rows = "libraries,genres,continue",
        ExcludedLibraries = "retained",
        GenreRowCount = 0,
        HeroTag = "Chosen",
        HeroCollection = "Collection",
        DefaultHiddenLibraries = "library",
        EnglishLogos = true,
        CornerRadius = 19,
        HeroCount = 9,
        HeroSeconds = 23,
    };
}

public static partial class WebCompatibility20Cases
{
    public static string Bundle(string version)=>"console.info(\"[\".concat(\"jellyfin-web\",\"]\\nversion: \").concat(\""+version+"\",\"\\ncommit: \"));";
}

// Shared fake clock: advances cache deadlines without relying on wall-clock sleeps.
public sealed class ManualWebTime : TimeProvider
{
    private long _timestamp;
    public override long TimestampFrequency => TimeSpan.TicksPerSecond;
    public override long GetTimestamp() => _timestamp;
    public void Advance(TimeSpan amount) => _timestamp += amount.Ticks;
}

public sealed class ServerTestDirectory : IDisposable
{
    private readonly DirectoryInfo results;

    public ServerTestDirectory(string label)
    {
        results = Directory.CreateDirectory(Path.Combine(WorkspaceRoot(), ".test-results"));
        if ((results.Attributes & FileAttributes.ReparsePoint) != 0)
        {
            throw new IOException("The server test results directory must be inside the workspace.");
        }

        Folder = results.CreateSubdirectory(label + "-" + Guid.NewGuid().ToString("N"));
    }

    public DirectoryInfo Folder { get; }

    public void Dispose()
    {
        Folder.Refresh();
        if (Folder.Parent?.FullName != results.FullName || (Folder.Attributes & FileAttributes.ReparsePoint) != 0)
        {
            throw new IOException("The server test could not verify its disposable directory.");
        }

        Folder.Delete(recursive: true);
    }

    private static string WorkspaceRoot()
    {
        var configured = Environment.GetEnvironmentVariable("VELVETFIN_WEB_FIXTURE_ROOT");
        if (!string.IsNullOrWhiteSpace(configured))
        {
            var root = Path.GetFullPath(configured);
            if (File.Exists(Path.Combine(root, "plugin", "harness", "Harness.csproj")))
            {
                return root;
            }

            throw new DirectoryNotFoundException("The configured server test workspace is missing.");
        }

        for (DirectoryInfo? directory = new(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            if (File.Exists(Path.Combine(directory.FullName, "plugin", "harness", "Harness.csproj")))
            {
                return directory.FullName;
            }
        }

        throw new DirectoryNotFoundException("The server test workspace could not be located.");
    }
}
