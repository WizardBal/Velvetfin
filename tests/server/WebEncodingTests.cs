using System.IO.Compression;
using System.Reflection;
using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace Velvetfin.Tests;

public sealed class WebEncodingTests
{
    private const string MediaType = "application/octet-stream";
    private static readonly Type PayloadType = typeof(VelvetfinMiddleware).GetNestedType("Payload", BindingFlags.NonPublic)
        ?? throw new InvalidOperationException("The middleware payload type was not found.");

    [Fact(DisplayName = "Accept-Encoding parsing")]
    public void ChoosesSupportedEncodingsWithPositiveQuality()
    {
        Assert.Null(PickEncoding("br;q=0, gzip;q=0"));
        Assert.Equal("gzip", PickEncoding("deflate, gzip"));
    }

    [Fact(DisplayName = "web mutation: only q parameters control encoding quality, case insensitively")]
    public void OnlyQualityParametersAffectNegotiation()
    {
        Assert.Equal("br", PickEncoding("br;x=0, gzip;q=0"));
        Assert.Equal("gzip", PickEncoding("br;Q=0, gzip"));
    }

    [Fact(DisplayName = "web mutation: compression begins strictly above 1024 bytes")]
    public async Task CompressesOnlyPayloadsLargerThan1024Bytes()
    {
        var exact = Bytes(1024);
        var above = Bytes(1025);

        var plain = await WriteGzipAsync(exact);
        var encoded = await WriteGzipAsync(above);

        Assert.Equal(StatusCodes.Status200OK, plain.Response.StatusCode);
        Assert.Equal(MediaType, plain.Response.ContentType);
        Assert.False(plain.Response.Headers.ContainsKey("Content-Encoding"));
        Assert.False(plain.Response.Headers.ContainsKey("Vary"));
        Assert.Equal("\"boundary\"", plain.Response.Headers.ETag.ToString());
        Assert.Equal(exact.LongLength, plain.Response.ContentLength);
        Assert.Equal(exact, plain.Body);

        Assert.Equal(StatusCodes.Status200OK, encoded.Response.StatusCode);
        Assert.Equal(MediaType, encoded.Response.ContentType);
        Assert.Equal("gzip", encoded.Response.Headers.ContentEncoding.ToString());
        Assert.Equal("Accept-Encoding", encoded.Response.Headers.Vary.ToString());
        Assert.Equal("\"boundary-gzip\"", encoded.Response.Headers.ETag.ToString());
        Assert.Equal(encoded.Body.LongLength, encoded.Response.ContentLength);
        Assert.Equal(above, DecodeRepresentation(encoded.Body, "gzip"));
    }

    [Fact(DisplayName = "web mutation: compressed copies are reused for repeated requests")]
    public void KeepsTheExactEncodedCopiesForRepeatedRequests()
    {
        var original = Bytes(2048);
        var payload = CreatePayload(original);
        var brotli = PayloadType.GetProperty("Brotli");
        var gzip = PayloadType.GetProperty("Gzip");
        Assert.NotNull(brotli);
        Assert.NotNull(gzip);

        var firstBrotli = Assert.IsType<byte[]>(brotli.GetValue(payload));
        var firstGzip = Assert.IsType<byte[]>(gzip.GetValue(payload));

        Assert.Same(firstBrotli, brotli.GetValue(payload));
        Assert.Same(firstGzip, gzip.GetValue(payload));
        Assert.NotSame(firstBrotli, firstGzip);
        Assert.Equal(original, DecodeRepresentation(firstBrotli, "br"));
        Assert.Equal(original, DecodeRepresentation(firstGzip, "gzip"));
    }

    internal static byte[] DecodeRepresentation(byte[] bytes, string encoding)
    {
        using var encoded = new MemoryStream(bytes);
        using Stream decompressor = encoding == "br"
            ? new BrotliStream(encoded, CompressionMode.Decompress)
            : new GZipStream(encoded, CompressionMode.Decompress);
        using var raw = new MemoryStream();
        decompressor.CopyTo(raw);
        return raw.ToArray();
    }

    private static object CreatePayload(byte[] bytes) => Activator.CreateInstance(PayloadType, bytes, MediaType, true)
        ?? throw new InvalidOperationException("The middleware payload could not be constructed.");

    private static byte[] Bytes(int count) => Enumerable.Range(0, count).Select(value => (byte)(value % 251)).ToArray();

    private static async Task<(HttpResponse Response, byte[] Body)> WriteGzipAsync(byte[] input)
    {
        var writer = typeof(VelvetfinMiddleware).GetMethod("WriteAsync", BindingFlags.Static | BindingFlags.NonPublic);
        Assert.NotNull(writer);
        var context = new DefaultHttpContext();
        context.Request.Method = HttpMethods.Get;
        context.Request.Headers.AcceptEncoding = "gzip";
        using var body = new MemoryStream();
        context.Response.Body = body;

        await Assert.IsAssignableFrom<Task>(writer.Invoke(null, [context, CreatePayload(input), "boundary", false]));

        return (context.Response, body.ToArray());
    }

    private static string? PickEncoding(string header)
    {
        var method = typeof(VelvetfinMiddleware).GetMethod("PickEncoding", BindingFlags.Static | BindingFlags.NonPublic);
        Assert.NotNull(method);
        return (string?)method.Invoke(null, new object[] { header });
    }
}
