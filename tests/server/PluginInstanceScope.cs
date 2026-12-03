using System.Reflection;
using Jellyfin.Plugin.Velvetfin;

namespace Velvetfin.Tests;

internal sealed class PluginInstanceScope : IDisposable
{
    private static readonly PropertyInfo InstanceProperty = typeof(Plugin).GetProperty(nameof(Plugin.Instance))
        ?? throw new InvalidOperationException("The plugin singleton property was not found.");

    private readonly Plugin? previous = Plugin.Instance;

    internal void Clear() => InstanceProperty.SetValue(null, null);

    public void Dispose() => InstanceProperty.SetValue(null, this.previous);
}
