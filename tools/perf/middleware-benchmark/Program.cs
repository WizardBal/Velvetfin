using System.Security.Cryptography;
using System.Xml.Serialization;
using BenchmarkDotNet.Attributes;
using BenchmarkDotNet.Running;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Web;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Model.Serialization;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;

const double NonWebBudgetNanoseconds = 1_000;
var summaries = BenchmarkSwitcher.FromAssembly(typeof(Program).Assembly).Run(args).ToArray();
if (summaries.Any(summary => summary.HasCriticalValidationErrors))
    return 1;

var reports = summaries.SelectMany(summary => summary.Reports).ToArray();
if (reports.Length == 0)
{
    if (args.Any(argument => argument is "--help" or "-h" or "--list" or "--info"))
        return 0;

    Console.Error.WriteLine("The middleware benchmark produced no measurements.");
    return 1;
}

foreach (var report in reports)
{
    var method = report.BenchmarkCase.Descriptor.WorkloadMethod.Name;
    if (!report.Success || report.ResultStatistics is not { } statistics)
    {
        Console.Error.WriteLine($"{method} did not complete with a valid measurement.");
        return 1;
    }

    if (method == nameof(MiddlewareBenchmarks.DirectNext))
        continue;

    var allocatedBytes = report.GcStats.GetBytesAllocatedPerOperation(report.BenchmarkCase);
    if (statistics.Mean is not (> 0 and < NonWebBudgetNanoseconds) ||
        report.GcStats.TotalOperations <= 0 || allocatedBytes != 0)
    {
        Console.Error.WriteLine($"{method} must average under {NonWebBudgetNanoseconds} ns with zero allocated bytes per operation.");
        return 1;
    }
}
return 0;

// This measures the real middleware early-exit path, using a real initialized
// Plugin and HostSettings. It does not measure Jellyfin, the NAS, or a network.
[MemoryDiagnoser]
[SimpleJob(warmupCount: 5, iterationCount: 12)]
public class MiddlewareBenchmarks
{
    private readonly RequestDelegate _next = _ => Task.CompletedTask;
    private VelvetfinMiddleware _middleware = null!;
    private DefaultHttpContext _get = null!;
    private DefaultHttpContext _head = null!;

    [GlobalSetup]
    public void Setup()
    {
        var root = Path.Combine(Path.GetTempPath(), "velvetfin-middleware-benchmark", Guid.NewGuid().ToString("N"));
        var plugin = new Plugin(new BenchmarkPaths(root), new BenchmarkXml());
        var manager = new BenchmarkManager();
        var settings = HostSettings.Read(new BenchmarkHost(manager));
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["hostwebclient"] = "true"
        }).Build();
        _middleware = new VelvetfinMiddleware(_next, NullLogger<VelvetfinMiddleware>.Instance, settings, configuration);
        _get = Context("GET");
        _head = Context("HEAD");
        if (!plugin.ConfigurationAvailable || !settings.Resolved || manager.Reads != 1)
            throw new InvalidOperationException("Benchmark did not initialize the enabled plugin and host policy");
        for (var i = 0; i < 1000; i++) _middleware.InvokeAsync(i % 2 == 0 ? _get : _head).GetAwaiter().GetResult();
        if (manager.Reads != 1) throw new InvalidOperationException("The non-web path read network policy");
        var assembly = typeof(VelvetfinMiddleware).Assembly.Location;
        var actualHash = Convert.ToHexStringLower(SHA256.HashData(File.ReadAllBytes(assembly)));
        var expectedHash = Environment.GetEnvironmentVariable("VELVETFIN_BENCH_EXPECTED_DLL_SHA256");
        if (expectedHash is null || !string.Equals(expectedHash, actualHash, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Set VELVETFIN_BENCH_EXPECTED_DLL_SHA256 to the exact DLL hash being measured");
        Console.WriteLine("BENCH_PLUGIN_SHA256 " + actualHash);
        Console.WriteLine("BENCH_PLUGIN_VERSION " + plugin.Version);
    }

    private static DefaultHttpContext Context(string method)
    {
        var context = new DefaultHttpContext();
        context.Request.Method = method;
        context.Request.Path = "/Items/123/Images/Primary";
        return context;
    }

    [Benchmark(Baseline = true)] public Task DirectNext() => _next(_get);
    [Benchmark] public Task NonWebGet() => _middleware.InvokeAsync(_get);
    [Benchmark] public Task NonWebHead() => _middleware.InvokeAsync(_head);
}

public sealed class BenchmarkNetwork
{
    public string BaseUrl => string.Empty;
    public bool RequireHttps => false;
    public bool EnableRemoteAccess => true;
    public string[] LocalNetworkSubnets => Array.Empty<string>();
    public string[] KnownProxies => Array.Empty<string>();
}

public sealed class BenchmarkManager
{
    public int Reads { get; private set; }
    public object GetConfiguration(string _) { Reads++; return new BenchmarkNetwork(); }
}

public sealed class BenchmarkHost(BenchmarkManager manager)
{
    public BenchmarkManager ConfigurationManager => manager;
    public bool ListenWithHttps => false;
}

public sealed class BenchmarkPaths(string root) : IApplicationPaths
{
    public string ProgramDataPath => root;
    public string WebPath => root;
    public string ProgramSystemPath => root;
    public string DataPath => root;
    public string ImageCachePath => root;
    public string InternalMetadataPath => root;
    public string PluginsPath => root;
    public string PluginConfigurationsPath => root;
    public string LogDirectoryPath => root;
    public string ConfigurationDirectoryPath => root;
    public string SystemConfigurationFilePath => root;
    public string CachePath => root;
    public string TempDirectory => root;
    public string VirtualDataPath => root;
    public string TrickplayPath => root;
    public string BackupPath => root;
    public void MakeSanityCheckOrThrow() { }
    public void CreateAndCheckMarker(string path, string markerName, bool recursive = false) { }
}

public sealed class BenchmarkXml : IXmlSerializer
{
    public object DeserializeFromStream(Type type, Stream stream) => new XmlSerializer(type).Deserialize(stream)!;
    public void SerializeToStream(object obj, Stream stream) => new XmlSerializer(obj.GetType()).Serialize(stream, obj);
    public void SerializeToFile(object obj, string file) { using var stream = File.Create(file); SerializeToStream(obj, stream); }
    public object DeserializeFromFile(Type type, string file) { using var stream = File.OpenRead(file); return DeserializeFromStream(type, stream); }
    public object DeserializeFromBytes(Type type, byte[] buffer) { using var stream = new MemoryStream(buffer); return DeserializeFromStream(type, stream); }
}
