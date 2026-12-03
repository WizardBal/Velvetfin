using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Velvetfin.Tests;

public sealed class WebMiddlewareArgumentTests
{
    [Fact(DisplayName = "M-8 middleware construction requires host settings")]
    public void ConstructionRequiresHostSettings()
    {
        Assert.Throws<ArgumentNullException>("host", () => new VelvetfinMiddleware(
            _ => Task.CompletedTask,
            NullLogger<VelvetfinMiddleware>.Instance,
            null!,
            new ConfigurationBuilder().Build()));
    }

    [Fact(DisplayName = "M-8 middleware invocation requires a request context")]
    public async Task InvocationRequiresARequestContext()
    {
        var nativeCalls = 0;
        var middleware = new VelvetfinMiddleware(
            _ => { nativeCalls++; return Task.CompletedTask; },
            NullLogger<VelvetfinMiddleware>.Instance,
            new HostSettings { Resolved = true },
            new ConfigurationBuilder().Build());

        await Assert.ThrowsAsync<ArgumentNullException>("context", () => middleware.InvokeAsync(null!));
        Assert.Equal(0, nativeCalls);
    }
}
