// Binary bind test: loads the SHIPPED Jellyfin.Plugin.Velvetfin.dll into a collectible ALC that defers to the
// default context (where the real Jellyfin assemblies live), then exercises it.
using System.Reflection;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;
using System.Runtime.CompilerServices;
using System.Runtime.Loader;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Controller.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;
using MediaBrowser.Model.Tasks;
using MediaBrowser.Controller.Entities;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

var pluginDll = Path.GetFullPath(args[0]);
var scratch = Path.GetFullPath(args[1]);
var expectedServerVersion = args.Length > 2 ? Version.Parse(args[2]) : null;
var failures = 0;
void Section(string s) => Console.WriteLine("\n===== " + s);
void Fail(string s) { failures++; Console.WriteLine("  FAIL: " + s); }

Section("Server assemblies in the default context");
foreach (var t in new[] { typeof(BasePlugin), typeof(IPluginServiceRegistrator), typeof(IScheduledTask), typeof(Jellyfin.Data.Enums.BaseItemKind), typeof(MediaBrowser.Controller.Entities.BaseItem) })
{
    var n = t.Assembly.GetName();
    Console.WriteLine($"  {t.FullName} -> {n.Name} {n.Version} ({t.Assembly.Location})");
    if (expectedServerVersion is not null &&
        (n.Version != expectedServerVersion || AssemblyLoadContext.GetLoadContext(t.Assembly) != AssemblyLoadContext.Default))
    {
        Fail($"Expected Jellyfin {expectedServerVersion} in the default context, loaded {n.Name} {n.Version}");
    }
}
if (failures != 0)
{
    return 1;
}

Section("Load shipped DLL");
Console.WriteLine("  " + pluginDll);
var alc = new PluginLoadContext(pluginDll);
var asm = alc.LoadFromAssemblyPath(pluginDll);
Console.WriteLine("  loaded: " + asm.FullName + "  ALC=" + AssemblyLoadContext.GetLoadContext(asm)?.Name);
foreach (var r in asm.GetReferencedAssemblies())
{
    string where;
    try { var ra = alc.LoadFromAssemblyName(r); where = $"{ra.GetName().Version} in {(AssemblyLoadContext.GetLoadContext(ra)?.Name ?? "?")}"; }
    catch (Exception e) { where = "UNRESOLVED " + e.GetType().Name + ": " + e.Message; failures++; }
    Console.WriteLine($"  asmref {r.Name} {r.Version} -> {where}");
}

Section("GetTypes()");
Type[] types;
try { types = asm.GetTypes(); Console.WriteLine($"  GetTypes OK: {types.Length} types"); }
catch (ReflectionTypeLoadException ex)
{
    Fail("ReflectionTypeLoadException");
    foreach (var le in ex.LoaderExceptions) Console.WriteLine("    loader: " + le);
    types = ex.Types.Where(t => t != null).ToArray()!;
    Console.WriteLine($"  partial types: {types.Length}");
}

Section("Metadata token resolution (every TypeRef / MemberRef / TypeSpec / MethodSpec in the shipped DLL)");
{
    using var fs = File.OpenRead(pluginDll);
    using var pe = new PEReader(fs);
    var md = pe.GetMetadataReader();
    var module = asm.ManifestModule;
    int typeRefs = 0, memberRefs = 0, typeSpecs = 0, methodSpecs = 0, bad = 0;
    var forwarded = new SortedSet<string>();
    foreach (var h in md.TypeReferences)
    {
        typeRefs++;
        var tr = md.GetTypeReference(h);
        var full = (md.GetString(tr.Namespace) is { Length: > 0 } ns ? ns + "." : "") + md.GetString(tr.Name);
        string scope = "";
        if (tr.ResolutionScope.Kind == HandleKind.AssemblyReference)
            scope = md.GetString(md.GetAssemblyReference((AssemblyReferenceHandle)tr.ResolutionScope).Name);
        try
        {
            var t = module.ResolveType(MetadataTokens.GetToken(h));
            var actual = t.Assembly.GetName().Name;
            if (scope != "" && !string.Equals(scope, actual, StringComparison.Ordinal))
                forwarded.Add($"{full}: referenced in '{scope}', defined in '{actual}' (type forward)");
        }
        catch (Exception e) { bad++; Fail($"TypeRef {full} [{scope}] -> {e.GetType().Name}: {e.Message}"); }
    }
    int inconclusive = 0;
    var jfMembers = new SortedSet<string>();
    foreach (var h in md.MemberReferences)
    {
        memberRefs++;
        var mr = md.GetMemberReference(h);
        try
        {
            var mem = module.ResolveMember(MetadataTokens.GetToken(h));
            if (mr.Parent.Kind == HandleKind.TypeReference && mem?.DeclaringType?.Assembly.GetName().Name is { } an && (an.StartsWith("MediaBrowser") || an.StartsWith("Jellyfin")) && an != "Jellyfin.Plugin.Velvetfin")
                jfMembers.Add($"[{an}] {mem.DeclaringType.FullName}::{mem}");
        }
        catch (ArgumentException e) when (e.Message.Contains("generic context"))
        {
            inconclusive++;   // member of a generic instantiation over a type parameter (anonymous types, EqualityComparer<T>, ...); not a Jellyfin member
        }
        catch (Exception e)
        {
            bad++;
            Fail($"MemberRef {md.GetString(mr.Name)} (parent {mr.Parent.Kind}) -> {e.GetType().Name}: {e.Message}");
        }
    }
    foreach (var h in true ? Enumerable.Range(1, md.GetTableRowCount(TableIndex.TypeSpec)).Select(i => MetadataTokens.TypeSpecificationHandle(i)) : Enumerable.Empty<TypeSpecificationHandle>())
    {
        typeSpecs++;
        try { module.ResolveType(MetadataTokens.GetToken(h)); } catch (Exception e) { if (e is not ArgumentException) { bad++; Fail($"TypeSpec {MetadataTokens.GetToken(h):X8} -> {e.GetType().Name}: {e.Message}"); } }
    }
    for (int i = 1; i <= md.GetTableRowCount(TableIndex.MethodSpec); i++)
    {
        methodSpecs++;
        var h = MetadataTokens.MethodSpecificationHandle(i);
        try { module.ResolveMethod(MetadataTokens.GetToken(h)); } catch (Exception e) { if (e is not ArgumentException) { bad++; Fail($"MethodSpec {MetadataTokens.GetToken(h):X8} -> {e.GetType().Name}: {e.Message}"); } }
    }
    Console.WriteLine($"  TypeRefs={typeRefs} MemberRefs={memberRefs} (generic-context-only, skipped={inconclusive}) TypeSpecs={typeSpecs} MethodSpecs={methodSpecs} unresolved={bad}");
    Console.WriteLine("  Members of real Jellyfin assemblies the shipped DLL calls/reads (all resolved):");
    foreach (var m in jfMembers) Console.WriteLine("    " + m);
    Console.WriteLine("  type forwards / cross-assembly resolution (TypeRef scope != defining assembly):");
    Console.WriteLine($"    {forwarded.Count} BCL facade forwards (System.Runtime etc. -> System.Private.CoreLib), expected"); foreach (var f in forwarded.Where(f => !f.Contains("defined in 'System.Private.CoreLib'"))) Console.WriteLine("    " + f);
    var other = forwarded.Where(f => !f.Contains("defined in 'System.Private.CoreLib'")).ToList(); Console.WriteLine($"    non-BCL forwards/mismatches: {other.Count}");
}

Section("RuntimeHelpers.PrepareMethod on every non-generic, non-abstract method/ctor with a body");
{
    int ok = 0, fail = 0, skippedGeneric = 0, noBody = 0;
    const BindingFlags F = BindingFlags.Instance | BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public | BindingFlags.DeclaredOnly;
    foreach (var t in types)
    {
        if (t.ContainsGenericParameters) { skippedGeneric += t.GetMethods(F).Length + t.GetConstructors(F).Length; continue; }
        IEnumerable<MethodBase> all = t.GetMethods(F).Cast<MethodBase>().Concat(t.GetConstructors(F));
        // also the static constructor
        if (t.TypeInitializer is { } cctor) all = all.Concat(new MethodBase[] { cctor });
        foreach (var m in all.Distinct())
        {
            if (m.IsAbstract) continue;
            if (m is MethodInfo mi && mi.ContainsGenericParameters) { skippedGeneric++; continue; }
            try { if (m.GetMethodBody() is null) { noBody++; continue; } }
            catch (Exception e) { fail++; Fail($"{t.FullName}::{m.Name} GetMethodBody -> {e.GetType().Name}: {e.Message}"); continue; }
            try { RuntimeHelpers.PrepareMethod(m.MethodHandle); ok++; }
            catch (Exception e) { fail++; Fail($"{t.FullName}::{m.Name} -> {e.GetType().Name}: {e.Message}"); }
        }
    }
    Console.WriteLine($"  JIT ok={ok} failed={fail} skipped(generic)={skippedGeneric} no-body={noBody}  (types={types.Length})");
}

#if !SKIP_FUNCTIONAL
Section("Functional: Plugin + registrator + scheduled task");
try { Functional(); } catch (Exception e) { Fail("Functional threw: " + e); }
#endif

Console.WriteLine($"\nTOTAL FAILURES: {failures}");
return failures == 0 ? 0 : 1;

void Functional()
{
    var tmp = Path.Combine(scratch, "run-" + typeof(BasePlugin).Assembly.GetName().Version);
    if (Directory.Exists(tmp)) Directory.Delete(tmp, true);
    Directory.CreateDirectory(tmp);

    var pluginType = types.Single(t => typeof(IPlugin).IsAssignableFrom(t) && !t.IsAbstract);
    Console.WriteLine($"  plugin type {pluginType.FullName}; base {pluginType.BaseType}; base asm ALC={AssemblyLoadContext.GetLoadContext(pluginType.BaseType!.Assembly)?.Name ?? "default"}");
    var logger = typeof(Microsoft.Extensions.Logging.Abstractions.NullLogger<>).MakeGenericType(pluginType).GetField("Instance")!.GetValue(null);
    var plugin = (IPlugin)Activator.CreateInstance(pluginType, new Fakes.Paths(tmp), new Fakes.Xml(), logger)!;
    Console.WriteLine($"  instance: Name={plugin.Name} Id={plugin.Id} Version={plugin.Version} AssemblyFilePath={plugin.AssemblyFilePath} DataFolderPath={plugin.DataFolderPath}");
    var cfg = ((IHasPluginConfiguration)plugin).Configuration;
    Console.WriteLine($"  Configuration type={cfg.GetType().FullName} ConfigVersion={cfg.GetType().GetProperty("ConfigVersion")!.GetValue(cfg)}");
    var cfgFile = Directory.GetFiles(Path.Combine(tmp, "cfg"), "*.xml");
    Console.WriteLine("  saved config files: " + string.Join(", ", cfgFile.Select(Path.GetFileName)));
    var pages = ((IHasWebPages)plugin).GetPages().ToList();
    foreach (var p in pages) Console.WriteLine($"  page: Name={p.Name} DisplayName={p.DisplayName} Resource={p.EmbeddedResourcePath} MainMenu={p.EnableInMainMenu} Icon={p.MenuIcon}");
    foreach (var p in pages)
    {
        using var s = pluginType.Assembly.GetManifestResourceStream(p.EmbeddedResourcePath);
        Console.WriteLine($"  page resource '{p.EmbeddedResourcePath}' length={(s?.Length.ToString() ?? "MISSING")}");
        if (s is null) Fail("config page resource missing");
    }
    var info = plugin.GetPluginInfo();
    Console.WriteLine($"  GetPluginInfo: {info.Name} {info.Version} CanUninstall={info.CanUninstall} ConfigFile={info.ConfigurationFileName}");

    // Registrator
    var regType = types.Single(t => typeof(IPluginServiceRegistrator).IsAssignableFrom(t) && !t.IsAbstract);
    var services = new ServiceCollection();
    ((IPluginServiceRegistrator)Activator.CreateInstance(regType)!).RegisterServices(services, null!);
    Console.WriteLine("  registered (applicationHost=null!): " + string.Join(", ", services.Select(s => $"{s.Lifetime} {s.ServiceType.Name} -> {s.ImplementationType?.Name ?? s.ImplementationInstance?.GetType().Name ?? "factory"}")));
    using var hostServices = services.BuildServiceProvider();
    var hs = hostServices.GetRequiredService(services.Single(s => s.ServiceType.Name == "HostSettings").ServiceType);
    Console.WriteLine("  HostSettings(null host): Resolved=" + hs.GetType().GetProperty("Resolved")!.GetValue(hs));

    // Exercise live network settings with this server version's configuration types.
    HostSettingsProbe(pluginType.Assembly, (IPluginServiceRegistrator)Activator.CreateInstance(regType)!);

    // Scheduled task
    var taskType = types.Single(t => typeof(IScheduledTask).IsAssignableFrom(t) && !t.IsAbstract);
    var sc = new ServiceCollection();
    sc.AddLogging(b => b.AddSimpleConsole().SetMinimumLevel(LogLevel.Information));
    sc.AddSingleton(Fakes.Proxy<MediaBrowser.Controller.Library.ILibraryManager>(Fakes.Library));
    sc.AddSingleton(Fakes.Proxy<MediaBrowser.Controller.Providers.IProviderManager>(Fakes.Provider));
    sc.AddSingleton(Fakes.Proxy<MediaBrowser.Controller.Drawing.IImageProcessor>(Fakes.Images));
    sc.AddSingleton(Fakes.Proxy<MediaBrowser.Controller.IServerApplicationPaths>((m,a)=>m.Name=="get_InternalMetadataPath"?Path.Combine(tmp,"metadata"):m.Name=="get_DataPath"?tmp:null));
    using var sp = sc.BuildServiceProvider();
    BaseItem.LibraryManager = Fakes.Proxy<MediaBrowser.Controller.Library.ILibraryManager>(Fakes.Library);
    var task = (IScheduledTask)ActivatorUtilities.CreateInstance(sp, taskType);
    Console.WriteLine($"  task: Name='{task.Name}' Key={task.Key} Category={task.Category}");
    var triggers = task.GetDefaultTriggers().ToList();
    foreach (var t in triggers)
        Console.WriteLine($"  trigger: type={t.GetType().FullName} ({t.GetType().Assembly.GetName().Name}) Type={t.Type} ({(int)t.Type}) TimeOfDayTicks={t.TimeOfDayTicks} IntervalTicks={t.IntervalTicks} DayOfWeek={t.DayOfWeek} MaxRuntimeTicks={t.MaxRuntimeTicks}");
    Console.WriteLine($"  real enum TaskTriggerInfoType values: " + string.Join(", ", Enum.GetValues<TaskTriggerInfoType>().Select(v => $"{v}={(int)v}")));

    // Drive ExecuteAsync end to end through the real interface slots.
    var pcfg = (dynamic)cfg;
    pcfg.EnglishLogos = true;
    var progress = new Progress<double>();
    task.ExecuteAsync(progress, CancellationToken.None).GetAwaiter().GetResult();
    Console.WriteLine($"  ExecuteAsync completed. fake calls: {string.Join(", ", Fakes.Calls.Select(kv => kv.Key + "=" + kv.Value))}");
}

void HostSettingsProbe(Assembly pluginAsm, IPluginServiceRegistrator registrator)
{
    Console.WriteLine("  -- HostSettings probe against real 12.x types --");
    var hostIface = typeof(MediaBrowser.Controller.IServerApplicationHost);
    Console.WriteLine("  IServerApplicationHost members named ConfigurationManager/ListenWithHttps: " +
        string.Join("; ", hostIface.GetInterfaces().Prepend(hostIface).SelectMany(i => i.GetMembers().Where(m => m.Name is "ConfigurationManager" or "ListenWithHttps").Select(m => $"{i.Name}.{m.MemberType} {m.Name}"))));
    var cmIface = typeof(MediaBrowser.Controller.Configuration.IServerConfigurationManager);
    var gc = cmIface.GetInterfaces().Prepend(cmIface).SelectMany(i => i.GetMethods().Where(m => m.Name == "GetConfiguration").Select(m => $"{i.Name}.{m.ReturnType.Name} GetConfiguration({string.Join(",", m.GetParameters().Select(p => p.ParameterType.Name))})"));
    Console.WriteLine("  GetConfiguration: " + string.Join("; ", gc));
    var net = typeof(MediaBrowser.Common.Net.NetworkConfiguration);
    foreach (var n in new[] { "BaseUrl", "RequireHttps" })
    {
        var p = net.GetProperty(n);
        Console.WriteLine($"  NetworkConfiguration.{n}: {(p is null ? "MISSING" : p.PropertyType.Name + " get=" + (p.GetMethod?.IsPublic ?? false))}");
    }
    var nc = new MediaBrowser.Common.Net.NetworkConfiguration();
    Console.WriteLine($"  new NetworkConfiguration(): BaseUrl='{nc.BaseUrl}' RequireHttps={nc.RequireHttps}");
    // Which concrete host properties exist on the server's ApplicationHost can't be checked here (Emby.Server.Implementations is not a NuGet package).

    // Run HostSettings.Read against a stand-in that exposes the real types in the shape the reflection expects.
    var hsType = pluginAsm.GetType("Jellyfin.Plugin.Velvetfin.Web.HostSettings")!;
    var read = hsType.GetMethod("Read")!;
    MediaBrowser.Common.Net.NetworkConfiguration? current = new() { BaseUrl = "jf/", RequireHttps = true };
    var manager = Fakes.Proxy<MediaBrowser.Controller.Configuration.IServerConfigurationManager>((m, a) =>
    {
        if (m.Name == "GetConfiguration" && a is [string s] && s == "network") return current;
        return null;
    });
    var fakeHost = new Fakes.Host(manager);
    var startup = read.Invoke(null, new object?[] { fakeHost, null })!;
    if (!SnapshotMatches(startup, true, "/jf", true))
    {
        Fail("HostSettings must resolve the real startup policy");
    }

    var readCurrent = hsType.GetMethod("CurrentNetworkPolicy")!;
    current = new MediaBrowser.Common.Net.NetworkConfiguration { BaseUrl = "/updated/", RequireHttps = false };
    if (!SnapshotMatches(readCurrent.Invoke(startup, null)!, true, "/updated", false))
    {
        Fail("HostSettings must reread a changed live policy");
    }

    current = null;
    if (!SnapshotMatches(readCurrent.Invoke(startup, null)!, false, string.Empty, false))
    {
        Fail("HostSettings must step aside when a live network policy is unavailable");
    }

    current = new MediaBrowser.Common.Net.NetworkConfiguration { BaseUrl = "injected/", RequireHttps = true };
    var typedHost = Fakes.Proxy<MediaBrowser.Controller.IServerApplicationHost>((method, _) =>
        method.Name == "get_ListenWithHttps" ? true : null);
    var services = new ServiceCollection();
    services.AddSingleton(manager);
    registrator.RegisterServices(services, typedHost);
    using var provider = services.BuildServiceProvider();
    var injected = provider.GetRequiredService(hsType);
    if (!SnapshotMatches(injected, true, "/injected", true))
    {
        Fail("HostSettings must resolve the injected native manager");
    }
    current = new MediaBrowser.Common.Net.NetworkConfiguration { BaseUrl = "changed/", RequireHttps = false };
    if (!SnapshotMatches(readCurrent.Invoke(injected, null)!, true, "/changed", false))
    {
        Fail("HostSettings must read live settings from the injected manager");
    }
    current = null;
    if (!SnapshotMatches(readCurrent.Invoke(injected, null)!, false, string.Empty, false))
    {
        Fail("HostSettings must step aside when the injected manager loses its policy");
    }

    bool SnapshotMatches(object value, bool resolved, string url, bool redirects) =>
        Equals(hsType.GetProperty("Resolved")!.GetValue(value), resolved) &&
        Equals(hsType.GetProperty("BaseUrl")!.GetValue(value), url) &&
        Equals(hsType.GetProperty("RedirectsToHttps")!.GetValue(value), redirects);
}


sealed class PluginLoadContext : AssemblyLoadContext
{
    private readonly AssemblyDependencyResolver _resolver;
    public PluginLoadContext(string path) : base("PluginLoadContext", true) { _resolver = new AssemblyDependencyResolver(path); }
    protected override Assembly? Load(AssemblyName assemblyName)
    {
        var p = _resolver.ResolveAssemblyToPath(assemblyName);
        return p is not null ? LoadFromAssemblyPath(p) : null;   // null => default context (the server's own assemblies)
    }
}
