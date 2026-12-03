using System.Reflection;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Drawing;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Providers;
using MediaBrowser.Model.Serialization;

public static class Fakes
{
    public static readonly Dictionary<string, int> Calls = new();

    public class GenericProxy : DispatchProxy
    {
        public Func<MethodInfo, object?[]?, object?> Handler = null!;
        protected override object? Invoke(MethodInfo? m, object?[]? args)
        {
            lock (Calls) { var k = m!.DeclaringType!.Name + "." + m.Name; Calls[k] = Calls.GetValueOrDefault(k) + 1; }
            var r = Handler(m!, args);
            if (r is null && m!.ReturnType == typeof(Task)) return Task.CompletedTask;
            if (r is null && m!.ReturnType.IsGenericType && m.ReturnType.GetGenericTypeDefinition() == typeof(IEnumerable<>)) return Array.CreateInstance(m.ReturnType.GetGenericArguments()[0], 0);
            if (r is null && m!.ReturnType.IsValueType && m.ReturnType != typeof(void)) return Activator.CreateInstance(m.ReturnType);
            return r;
        }
    }

    public static T Proxy<T>(Func<MethodInfo, object?[]?, object?> h) where T : class
    {
        var p = DispatchProxy.Create<T, GenericProxy>();
        ((GenericProxy)(object)p).Handler = h;
        return p;
    }

    public static readonly Guid FolderId = Guid.Parse("11111111-2222-3333-4444-555555555555");
    static Movie? _movie;
    static Movie TheMovie()
    {
        if (_movie != null) return _movie;
        _movie = new Movie { Id = Guid.Parse("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"), Name = "Fake Movie" };
        _movie.ImageInfos = new[] { new ItemImageInfo { Path = "/nonexistent/logo.png", Type = ImageType.Logo, DateModified = DateTime.UtcNow, Width = 0, Height = 0 } };
        _movie.LinkedAlternateVersions = Array.Empty<LinkedChild>();
        return _movie;
    }

    public static object? Library(MethodInfo m, object?[]? a)
    {
        switch (m.Name)
        {
            case "GetVirtualFolders":
                return new List<VirtualFolderInfo> { new VirtualFolderInfo { Name = "Movies", ItemId = FolderId.ToString("N"), CollectionType = CollectionTypeOptions.movies, Locations = Array.Empty<string>() } };
            case "GetItemById" when m.GetParameters().Length == 1 && m.GetParameters()[0].ParameterType == typeof(Guid):
                return new Folder { Id = FolderId, Name = "Movies" };
            case "GetItemList" when m.GetParameters().Length == 2:
                return (IReadOnlyList<BaseItem>)new List<BaseItem> { TheMovie() };
        }
        return null;
    }

    public static object? Provider(MethodInfo m, object?[]? a)
    {
        switch (m.Name)
        {
            case "GetAvailableRemoteImages":
                return Task.FromResult<IEnumerable<RemoteImageInfo>>(new List<RemoteImageInfo>
                {
                    new() { ProviderName = "Fake", Url = "http://127.0.0.1:1/en.png", Language = "en", Type = ImageType.Logo, Width = 800, Height = 310, CommunityRating = 5, VoteCount = 3 },
                    new() { ProviderName = "Fake", Url = "http://127.0.0.1:1/de.png", Language = "de", Type = ImageType.Logo, Width = 801, Height = 311, CommunityRating = 4, VoteCount = 1 },
                });
            case "SaveImage":
                return Task.CompletedTask;
        }
        return null;
    }

    public static object? Images(MethodInfo m, object?[]? a)
        => m.Name == "GetImageDimensions" && m.ReturnType == typeof(ImageDimensions) ? new ImageDimensions(801, 311) : null;

    public class Host
    {
        public Host(object cm) { ConfigurationManager = cm; }
        public object ConfigurationManager { get; }
        public bool ListenWithHttps => true;
    }

    public class Xml : IXmlSerializer
    {
        public object DeserializeFromStream(Type type, Stream stream) => new System.Xml.Serialization.XmlSerializer(type).Deserialize(stream)!;
        public void SerializeToStream(object obj, Stream stream) => new System.Xml.Serialization.XmlSerializer(obj.GetType()).Serialize(stream, obj);
        public void SerializeToFile(object obj, string file) { Directory.CreateDirectory(Path.GetDirectoryName(file)!); using var f = File.Create(file); SerializeToStream(obj, f); }
        public object DeserializeFromFile(Type type, string file) { using var f = File.OpenRead(file); return DeserializeFromStream(type, f); }
        public object DeserializeFromBytes(Type type, byte[] buffer) { using var m = new MemoryStream(buffer); return DeserializeFromStream(type, m); }
    }

    public class Paths : IApplicationPaths
    {
        public Paths(string r) { ProgramDataPath = r; }
        public string ProgramDataPath { get; }
        public string WebPath => ProgramDataPath;
        public string ProgramSystemPath => ProgramDataPath;
        public string DataPath => Path.Combine(ProgramDataPath, "data");
        public string ImageCachePath => ProgramDataPath;
        public string PluginsPath => Path.Combine(ProgramDataPath, "plugins");
        public string PluginConfigurationsPath => Path.Combine(ProgramDataPath, "cfg");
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
}
