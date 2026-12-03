using Jellyfin.Plugin.Velvetfin.Api;
using Jellyfin.Plugin.Velvetfin.Logos;
using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class PreStartupTests
{
    [Fact(DisplayName = "settings before plugin startup return 404")]
    public void PreStartupSettingsReturnNotFound()
    {
        using var pluginState = new PluginInstanceScope();
        pluginState.Clear();
        using var logoState = new LogoStateFolderScope(null);

        var result = new VelvetfinController().GetSettings();

        Assert.Equal(StatusCodes.Status404NotFound, Assert.IsType<NotFoundResult>(result).StatusCode);
    }

    [Fact(DisplayName = "logo state before startup has no filesystem side effects")]
    public void PreStartupLogoStateExistsOnlyInMemory()
    {
        using var scratch = new ServerTestDirectory("logo-state-before-startup");
        using var pluginState = new PluginInstanceScope();
        pluginState.Clear();
        using var logoState = new LogoStateFolderScope(null);
        var previousDirectory = Directory.GetCurrentDirectory();
        try
        {
            Directory.SetCurrentDirectory(scratch.Folder.FullName);
            var id = Guid.NewGuid();
            var priorRevision = LogoState.Revision;
            LogoState.Save(new() { [id] = new LogoRecord { Result = LogoState.Text } });
            Assert.Equal(priorRevision + 1, LogoState.Revision);
            var inMemory = Assert.Single(LogoState.Snapshot());
            Assert.Equal(id, inMemory.Key);
            Assert.Equal(LogoState.Text, inMemory.Value.Result);

            LogoState.FolderOverride = null;

            Assert.Empty(LogoState.Snapshot());
            Assert.Empty(scratch.Folder.EnumerateFileSystemInfos());
        }
        finally
        {
            Directory.SetCurrentDirectory(previousDirectory);
        }
    }

    [Fact(DisplayName = "scheduled-task metadata and pre-startup no-op")]
    public async Task PreStartupScheduledTaskRetainsItsMetadataAndCompletes()
    {
        using var pluginState = new PluginInstanceScope();
        pluginState.Clear();
        using var logoState = new LogoStateFolderScope(null);
        var progress = new List<double>();
        var task = new EnglishLogosTask(NullLogger<EnglishLogosTask>.Instance);

        await task.ExecuteAsync(new InlineProgress(progress.Add), CancellationToken.None);

        Assert.Equal(100.0, Assert.Single(progress));
        Assert.Equal("English logos", task.Name);
        Assert.Equal("VelvetfinEnglishLogos", task.Key);
        Assert.True(task.Description.Length > 20);
        Assert.Equal("Velvetfin", task.Category);
        Assert.Empty(task.GetDefaultTriggers());
    }

    [Fact(DisplayName = "middleware before plugin startup passes through")]
    public async Task PreStartupMiddlewarePassesTheRequestToTheNativeHandlerOnce()
    {
        using var pluginState = new PluginInstanceScope();
        pluginState.Clear();
        using var logoState = new LogoStateFolderScope(null);
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["hostwebclient"] = "true",
        }).Build();
        var request = new DefaultHttpContext();
        request.Request.Method = "GET";
        request.Request.Path = "/web/";
        using var body = new MemoryStream();
        request.Response.Body = body;
        var nativeCalls = 0;
        var middleware = new VelvetfinMiddleware(context =>
        {
            Assert.Same(request, context);
            nativeCalls++;
            context.Response.StatusCode = StatusCodes.Status418ImATeapot;
            return Task.CompletedTask;
        }, NullLogger<VelvetfinMiddleware>.Instance, new HostSettings { Resolved = true }, configuration);

        await middleware.InvokeAsync(request);

        Assert.Equal(1, nativeCalls);
        Assert.Equal(StatusCodes.Status418ImATeapot, request.Response.StatusCode);
        Assert.Equal(0, body.Length);
    }

    private sealed class InlineProgress(Action<double> report) : IProgress<double>
    {
        public void Report(double value) => report(value);
    }
}
