using System.Text;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebCompatibilityFallbackTests
{
    [Fact(DisplayName = "web mutation: fallback continuation fixture has readable settings")]
    public Task FallbackContinuationFixtureLoadsSavedSettings() => WithFixtureAsync(async fixture =>
    {
        var owner = Assert.IsType<Plugin>(Plugin.Instance);
        var configured = new PluginConfiguration { HeroTag = "continuation fixture" };
        owner.UpdateConfiguration(configured);

        Assert.True(owner.ConfigurationAvailable);
        Assert.Same(configured, owner.Configuration);
        var stored = Assert.IsType<PluginConfiguration>(new FakeXml().DeserializeFromFile(typeof(PluginConfiguration), owner.ConfigurationFilePath));
        Assert.Equal("continuation fixture", stored.HeroTag);
        await fixture.AssertOwnsBootAsync();
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "web mutation: disabled fallback completes independently of the caller synchronization context")]
    public Task DisabledFallbackDoesNotCaptureCallerContext() => WithFixtureAsync(
        fixture => fixture.AssertNativeContinuationAsync(hostsWebClient: false, path: BootPath), bundleVersion: "12.2.0");

    [Fact(DisplayName = "web mutation: unhandled fallback completes independently of the caller synchronization context")]
    public Task UnhandledFallbackDoesNotCaptureCallerContext() => WithFixtureAsync(
        fixture => fixture.AssertNativeContinuationAsync(hostsWebClient: true, path: "/unhandled"), bundleVersion: "12.2.0");

    [Fact(DisplayName = "web mutation: asynchronous response fixture warms a compatible native index")]
    public Task AsyncResponseFixtureWarmsCompatibleIndex() => WithFixtureAsync(async fixture =>
    {
        var bytes = await fixture.WarmContinuationIndexAsync();
        await fixture.AssertWarmIndexIsReusedAsync(bytes);
    }, bundleVersion: "12.2.0");

    [Fact(DisplayName = "web mutation: pending /web/ response completes with its contents without caller-context posts")]
    public Task PendingIndexWriteDoesNotCaptureCallerContext() => WithFixtureAsync(
        fixture => fixture.AssertOwnedContinuationAsync(IndexPath), bundleVersion: "12.2.0");

    [Fact(DisplayName = "web mutation: pending /web/velvetfin/boot.js response completes with its contents without caller-context posts")]
    public Task PendingBootWriteDoesNotCaptureCallerContext() => WithFixtureAsync(
        fixture => fixture.AssertOwnedContinuationAsync(BootPath), bundleVersion: "12.2.0");

    private static async Task AssertPendingWithoutCallerPostsAsync(Func<Task> invoke, TaskCompletionSource release, Action assertPending)
    {
        var caller = new RecordingCallerContext();
        var timeout = TimeSpan.FromSeconds(10);
        var invocation = Task.Factory.StartNew(() =>
        {
            var previous = SynchronizationContext.Current;
            try
            {
                SynchronizationContext.SetSynchronizationContext(caller);
                return invoke();
            }
            finally
            {
                SynchronizationContext.SetSynchronizationContext(previous);
            }
        }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);

        Task? execution = null;
        try
        {
            execution = await invocation.WaitAsync(timeout);
            Assert.False(execution.IsCompleted);
            assertPending();
        }
        finally
        {
            release.TrySetResult();
            execution ??= await invocation.WaitAsync(timeout);
            await execution.WaitAsync(timeout);
        }

        Assert.Equal(0, caller.Posts);
    }

    private sealed partial class Fixture
    {
        public async Task AssertNativeContinuationAsync(bool hostsWebClient, string path)
        {
            Assert.True(Assert.IsType<Plugin>(Plugin.Instance).ConfigurationAvailable);
            await this.AssertOwnsBootAsync();
            var request = CreateContinuationRequest(path);
            using var body = new MemoryStream();
            request.Response.Body = body;
            var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var calls = 0;
            HttpContext? forwardedContext = null;
            var middleware = this.CreateMiddleware(hostsWebClient, context =>
            {
                calls++;
                forwardedContext = context;
                context.Response.StatusCode = StatusCodes.Status418ImATeapot;
                return release.Task;
            });

            await AssertPendingWithoutCallerPostsAsync(() => middleware.InvokeAsync(request), release, () =>
            {
                Assert.Equal(1, calls);
                Assert.Same(request, forwardedContext);
            });

            Assert.Equal(1, calls);
            Assert.Equal(StatusCodes.Status418ImATeapot, request.Response.StatusCode);
            Assert.Empty(body.ToArray());
        }

        public async Task<byte[]> WarmContinuationIndexAsync()
        {
            Assert.True(Assert.IsType<Plugin>(Plugin.Instance).ConfigurationAvailable);
            var response = await this.RequestAsync(IndexPath);

            Assert.Equal(StatusCodes.Status200OK, response.Status);
            Assert.Equal("text/html; charset=utf-8", response.ContentType);
            var html = Encoding.UTF8.GetString(response.Body);
            Assert.Contains("main.jellyfin.bundle.js?fixture", html, StringComparison.Ordinal);
            Assert.Contains("id=\"velvetfin-theme\"", html, StringComparison.Ordinal);
            Assert.Equal(0, this.nativeCalls);
            Assert.Empty(this.Logger.Entries);
            return response.Body;
        }

        public async Task AssertWarmIndexIsReusedAsync(byte[] expected)
        {
            using var held = new FileStream(this.IndexFilePath, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
            var warm = await this.RequestAsync(IndexPath);

            Assert.Equal(StatusCodes.Status200OK, warm.Status);
            Assert.Equal(expected, warm.Body);
            Assert.Equal(0, this.nativeCalls);
            Assert.Empty(this.Logger.Entries);
        }

        public async Task AssertOwnedContinuationAsync(string path)
        {
            var expected = await this.WarmContinuationIndexAsync();
            var expectedType = "text/html; charset=utf-8";
            if (path == BootPath)
            {
                using var asset = typeof(Plugin).Assembly.GetManifestResourceStream("Velvetfin.boot.js")
                    ?? throw new InvalidOperationException("The embedded boot script is missing.");
                using var bytes = new MemoryStream();
                await asset.CopyToAsync(bytes);
                expected = bytes.ToArray();
                expectedType = "text/javascript; charset=utf-8";
            }

            var request = CreateContinuationRequest(path);
            var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            using var body = new PendingResponseStream(release.Task);
            request.Response.Body = body;

            await AssertPendingWithoutCallerPostsAsync(() => this.middleware.InvokeAsync(request), release, () =>
            {
                Assert.Equal(1, body.Writes);
                Assert.Equal(expected, body.ToArray());
                Assert.Equal(0, this.nativeCalls);
            });

            Assert.Equal(1, body.Writes);
            Assert.Equal(StatusCodes.Status200OK, request.Response.StatusCode);
            Assert.Equal(expectedType, request.Response.ContentType);
            Assert.Equal(expected.LongLength, request.Response.ContentLength);
            Assert.Equal(expected, body.ToArray());
            Assert.Equal(0, this.nativeCalls);
            Assert.Empty(this.Logger.Entries);
        }

        private static DefaultHttpContext CreateContinuationRequest(string path) => new()
        {
            Request = { Method = HttpMethods.Get, Path = path },
        };
    }

    private sealed class RecordingCallerContext : SynchronizationContext
    {
        private int posts;

        public int Posts => Volatile.Read(ref this.posts);

        public override void Post(SendOrPostCallback callback, object? state)
        {
            Interlocked.Increment(ref this.posts);
            ThreadPool.QueueUserWorkItem(_ => callback(state));
        }
    }

    private sealed class PendingResponseStream(Task release) : MemoryStream
    {
        public int Writes { get; private set; }

        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            this.Writes++;
            this.Write(buffer.Span);
            return new ValueTask(release);
        }
    }
}
