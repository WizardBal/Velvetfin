using Jellyfin.Plugin.Velvetfin.Logos;

namespace Velvetfin.Tests;

internal sealed class LogoStateFolderScope : IDisposable
{
    private readonly string? previous = LogoState.FolderOverride;

    public LogoStateFolderScope(string? folder)
    {
        LogoState.FolderOverride = folder;
    }

    public void Dispose() => LogoState.FolderOverride = this.previous;
}
