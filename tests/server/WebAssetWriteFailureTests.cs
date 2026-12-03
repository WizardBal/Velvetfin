using Jellyfin.Plugin.Velvetfin;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Primitives;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class WebCompatibilityFallbackTests
{
    [Theory(DisplayName = "asset write failure/cancellation respects started response")]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public Task AssetWriteFailureRespectsStartedResponse(bool aborted, bool started) =>
        AssertAssetWriteFailureAsync(
            aborted ? new OperationCanceledException() : new IOException("write failed"), aborted, started);

    [Fact(DisplayName = "M-8 aborted asset write stays silent even when it throws IOException")]
    public Task AssetWriteIoFailureWithAbortedRequestStaysSilent() =>
        AssertAssetWriteFailureAsync(new IOException("client disconnected"), aborted: true, started: false);

    [Fact(DisplayName = "M-8 cancellation without an aborted request logs the error and falls back")]
    public Task AssetWriteCancellationWithConnectedRequestFallsThrough() =>
        AssertAssetWriteFailureAsync(new OperationCanceledException(), aborted: false, started: false);

    [Fact(DisplayName = "web mutation: write failure before response starts logs the path and falls back")]
    public Task UnstartedWriteFailureLogsOnlyTheOwnedPath() => AssertUnstartedWriteFailureAsync(errorsEnabled: true);

    [Fact(DisplayName = "M-8 write failure falls back without invoking a disabled error sink")]
    public Task UnstartedWriteFailureSkipsDisabledErrorSink() => AssertUnstartedWriteFailureAsync(errorsEnabled: false);

    private static Task AssertAssetWriteFailureAsync(Exception exception, bool aborted, bool started) =>
        WithFixtureAsync(fixture => fixture.AssertFailedAssetWriteAsync(exception, aborted, started), bundleVersion: "12.2.0");

    private static Task AssertUnstartedWriteFailureAsync(bool errorsEnabled) => WithFixtureAsync(async fixture =>
    {
        await fixture.AssertOwnsBootAsync();
        await fixture.AssertFailedAssetWriteAsync(new IOException("simulated response failure"), aborted: false, started: false,
            pathBase: "/fixture", query: new QueryString("?v=fixture"), expectError: errorsEnabled);
    }, bundleVersion: "12.2.0", errorsEnabled: errorsEnabled);

    private sealed partial class Fixture
    {
        private const string ServeErrorFormat = "[Velvetfin] Failed to serve {Path}; falling back to the standard web client";

        public async Task AssertFailedAssetWriteAsync(Exception error, bool aborted, bool started,
            PathString pathBase = default, QueryString query = default, bool expectError = true)
        {
            var context = new DefaultHttpContext();
            context.Request.Method = HttpMethods.Get;
            context.Request.Path = BootPath;
            context.Request.PathBase = pathBase;
            context.Request.QueryString = query;
            context.RequestAborted = new CancellationToken(aborted);
            var response = new StartedResponse();
            context.Features.Set<IHttpResponseFeature>(response);
            var writes = 0;
            WrittenResponse? written = null;
            using var body = new ThrowingStream(error, (stream, bytes) =>
            {
                writes++;
                if (started)
                {
                    stream.WriteByte(bytes.Span[0]);
                    response.HasStarted = true;
                    var headers = context.Response.Headers.Select(header =>
                        KeyValuePair.Create(header.Key, new StringValues(header.Value.ToArray()))).ToArray();
                    written = new WrittenResponse(context.Response.StatusCode, headers, stream.ToArray());
                }
            });
            context.Response.Body = body;
            var previousNativeCalls = this.nativeCalls;

            await this.middleware.InvokeAsync(context);

            Assert.Equal(1, writes);
            Assert.Equal(previousNativeCalls + (aborted || started ? 0 : 1), this.nativeCalls);
            if (aborted || !expectError)
            {
                Assert.Empty(this.Logger.Entries);
            }
            else
            {
                var logged = Assert.Single(this.Logger.Entries);
                Assert.Equal(LogLevel.Error, logged.Level);
                Assert.Same(error, logged.Error);
                Assert.Equal(0, logged.Event.Id);
                Assert.Null(logged.Event.Name);
                Assert.Equal(ServeErrorFormat.Replace("{Path}", BootPath, StringComparison.Ordinal), logged.Message);
                Assert.Equal(new KeyValuePair<string, object?>[]
                {
                    new("Path", BootPath), new("{OriginalFormat}", ServeErrorFormat),
                }, logged.Fields);
            }

            if (started)
            {
                Assert.NotNull(written);
                Assert.True(context.Response.HasStarted);
                Assert.Same(response, context.Features.Get<IHttpResponseFeature>());
                Assert.Same(response.Headers, context.Response.Headers);
                Assert.Same(body, context.Response.Body);
                Assert.Equal(StatusCodes.Status200OK, written.Status);
                Assert.Equal(written.Status, context.Response.StatusCode);
                Assert.Equal(written.Headers, context.Response.Headers.ToArray());
                Assert.Equal(written.PartialBody, body.ToArray());
                using var boot = typeof(Plugin).Assembly.GetManifestResourceStream("Velvetfin.boot.js")
                    ?? throw new InvalidOperationException("The embedded boot script is missing.");
                Assert.Equal(boot.ReadByte(), Assert.Single(written.PartialBody));
            }
            else
            {
                Assert.False(context.Response.HasStarted);
                Assert.Empty(body.ToArray());
                if (!aborted)
                {
                    Assert.Equal(StatusCodes.Status418ImATeapot, context.Response.StatusCode);
                }
            }
        }

        private sealed record WrittenResponse(int Status, KeyValuePair<string, StringValues>[] Headers, byte[] PartialBody);

        private sealed class StartedResponse : IHttpResponseFeature
        {
            public int StatusCode { get; set; } = StatusCodes.Status200OK;
            public string? ReasonPhrase { get; set; }
            public IHeaderDictionary Headers { get; set; } = new HeaderDictionary();
            public Stream Body { get; set; } = Stream.Null;
            public bool HasStarted { get; set; }

            public void OnStarting(Func<object, Task> callback, object state)
            {
            }

            public void OnCompleted(Func<object, Task> callback, object state)
            {
            }
        }

        private sealed class ThrowingStream(Exception failure, Action<MemoryStream, ReadOnlyMemory<byte>> beforeFailure) : MemoryStream
        {
            public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
            {
                beforeFailure(this, buffer);
                return ValueTask.FromException(failure);
            }
        }
    }
}
