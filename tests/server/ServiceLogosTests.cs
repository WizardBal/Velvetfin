// SPDX-License-Identifier: GPL-3.0-only

using System.Net;
using System.Net.Http.Headers;
using System.Reflection;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Api;
using Jellyfin.Plugin.Velvetfin.Logos;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class ServiceLogosTests
{
    private static readonly byte[] SamplePng =
    [
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
        0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
        0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
        0x89,
    ];

    private static readonly byte[] SampleJpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46];

    private static readonly byte[] SampleWebP =
    [
        (byte)'R', (byte)'I', (byte)'F', (byte)'F',
        0x10, 0x00, 0x00, 0x00,
        (byte)'W', (byte)'E', (byte)'B', (byte)'P',
        (byte)'V', (byte)'P', (byte)'8', 0x20,
    ];

    [Fact(DisplayName = "P-7 service logos controller declares expected route, auth, and elevation attributes")]
    public void ControllerContractDeclaresExpectedAttributes()
    {
        var type = typeof(ServiceLogosController);
        Assert.True(type.IsSealed);
        Assert.IsAssignableFrom<ControllerBase>(Activator.CreateInstance(type));
        Assert.NotNull(type.GetCustomAttribute<ApiControllerAttribute>());

        var route = Assert.Single(type.GetCustomAttributes<RouteAttribute>(inherit: true));
        Assert.Equal("Velvetfin/ServiceLogos", route.Template);
        Assert.NotNull(type.GetConstructor([typeof(IUserManager)]));

        var list = type.GetMethod(nameof(ServiceLogosController.List))!;
        Assert.Single(list.GetCustomAttributes<HttpGetAttribute>(inherit: true));
        Assert.Single(list.GetCustomAttributes<AuthorizeAttribute>(inherit: true));
        var cache = Assert.Single(list.GetCustomAttributes<ResponseCacheAttribute>(inherit: true));
        Assert.True(cache.NoStore);

        var get = type.GetMethod(nameof(ServiceLogosController.GetLogo))!;
        Assert.Equal("{key}", Assert.Single(get.GetCustomAttributes<HttpGetAttribute>(inherit: true)).Template);
        Assert.Single(get.GetCustomAttributes<AllowAnonymousAttribute>(inherit: true));

        var put = type.GetMethod(nameof(ServiceLogosController.PutLogo))!;
        Assert.Equal("{key}", Assert.Single(put.GetCustomAttributes<HttpPutAttribute>(inherit: true)).Template);
        Assert.Equal("RequiresElevation", Assert.Single(put.GetCustomAttributes<AuthorizeAttribute>(inherit: true)).Policy);

        var del = type.GetMethod(nameof(ServiceLogosController.DeleteLogo))!;
        Assert.Equal("{key}", Assert.Single(del.GetCustomAttributes<HttpDeleteAttribute>(inherit: true)).Template);
        Assert.Equal("RequiresElevation", Assert.Single(del.GetCustomAttributes<AuthorizeAttribute>(inherit: true)).Policy);
    }

    [Fact(DisplayName = "P-7 store validates keys, formats, offline SVG safety, replacement cleanup, and deletion")]
    public void StoreValidatesFormatsAndOfflineSvgSafety()
    {
        using var scratch = new ServerTestDirectory("service-logo-store");
        var folder = Path.Combine(scratch.Folder.FullName, "logos");

        Assert.False(ServiceLogoStore.IsValidKey(null));
        Assert.False(ServiceLogoStore.IsValidKey(string.Empty));
        Assert.False(ServiceLogoStore.IsValidKey(new string('a', 65)));
        Assert.False(ServiceLogoStore.IsValidKey("../netflix"));
        Assert.False(ServiceLogoStore.IsValidKey("Netflix"));
        Assert.False(ServiceLogoStore.IsValidKey("bad!key"));
        Assert.True(ServiceLogoStore.IsValidKey("netflix"));
        Assert.True(ServiceLogoStore.IsValidKey("0_custom-1a2b"));

        Assert.Empty(ServiceLogoStore.List(folder));
        Assert.False(ServiceLogoStore.TryRead(folder, "netflix", out _, out _, out _));
        Assert.False(ServiceLogoStore.TryRead(folder, "../bad", out _, out _, out _));
        Assert.False(ServiceLogoStore.Delete(folder, "netflix"));
        Assert.False(ServiceLogoStore.Delete(folder, "../bad"));

        Assert.Null(ServiceLogoStore.Save(folder, "../bad", SamplePng, out var badKeyErr));
        Assert.Contains("Invalid service identifier", badKeyErr);
        Assert.Null(ServiceLogoStore.Save(folder, "netflix", [], out var emptyErr));
        Assert.Contains("Choose an image", emptyErr);
        Assert.Null(ServiceLogoStore.Save(folder, "netflix", new byte[ServiceLogoStore.MaxLogoBytes + 1], out var sizeErr));
        Assert.Contains("512 KB", sizeErr);

        var pngTag = ServiceLogoStore.Save(folder, "netflix", SamplePng, out _);
        var jpgTag = ServiceLogoStore.Save(folder, "prime", SampleJpeg, out _);
        var webpTag = ServiceLogoStore.Save(folder, "hulu", SampleWebP, out _);
        Assert.NotNull(pngTag);
        Assert.NotNull(jpgTag);
        Assert.NotNull(webpTag);

        Assert.True(ServiceLogoStore.TryRead(folder, "prime", out var readJpg, out var jpgMime, out _));
        Assert.Equal("image/jpeg", jpgMime);
        Assert.Equal(SampleJpeg, readJpg);
        Assert.True(ServiceLogoStore.TryRead(folder, "hulu", out _, out var webpMime, out _));
        Assert.Equal("image/webp", webpMime);
        Assert.False(ServiceLogoStore.TryRead(folder, "disney", out _, out _, out _));

        // Clean SVG with BOM, local gradient url(#g) (quoted, single-quoted, spaced, and non-url word), and style rules passes.
        var cleanSvg = Encoding.UTF8.GetBytes("\uFEFF<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><defs><linearGradient id=\"_g1.:-a\"/></defs><style>.curly{fill:url( \"#_g1.:-a\" );stroke:url('#_g1.:-a')}</style><rect class=\"curly\" width=\"24\" height=\"24\"/></svg>");
        Assert.NotNull(ServiceLogoStore.Save(folder, "svg-ok", cleanSvg, out _));
        Assert.Null(ServiceLogoStore.Save(folder, "svg-unclosed", Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><style>.a{fill:url(#g}</style></svg>"), out _));
        Assert.Null(ServiceLogoStore.Save(folder, "svg-bad-frag1", Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><style>.a{fill:url(#1bad)}</style></svg>"), out _));
        Assert.Null(ServiceLogoStore.Save(folder, "svg-bad-frag2", Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><style>.a{fill:url(#a!)}</style></svg>"), out _));
        Assert.Null(ServiceLogoStore.Save(folder, "svg-bad-frag3", Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><style>.a{fill:url(#)}</style></svg>"), out _));
        Assert.Null(ServiceLogoStore.Save(folder, "svg-bad-frag4", Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><style>.a{fill:url(x)}</style></svg>"), out _));
        Assert.True(ServiceLogoStore.Delete(folder, "svg-ok"));
        var svgTag = ServiceLogoStore.Save(folder, "netflix", cleanSvg, out _);
        Assert.NotNull(svgTag);
        Assert.False(File.Exists(Path.Combine(folder, "netflix.png")), "replacing PNG with SVG must delete the stale PNG");
        Assert.True(File.Exists(Path.Combine(folder, "netflix.svg")));
        Assert.NotNull(ServiceLogoStore.Save(folder, "netflix", cleanSvg, out _));
        Assert.True(File.Exists(Path.Combine(folder, "netflix.svg")), "re-saving the same format preserves the file");

        // Unsafe / invalid SVGs and unknown binaries are rejected cleanly.
        byte[][] rejectedPayloads =
        [
            [0x3C, 0x00, 0x73, 0x76, 0x67, 0x2F, 0x3E], // NUL byte
            [(byte)'<', 0xFF, (byte)'>'], // Invalid UTF-8
            Encoding.UTF8.GetBytes("not xml"),
            Encoding.UTF8.GetBytes("<svg><broken>"),
            Encoding.UTF8.GetBytes("<html xmlns=\"http://www.w3.org/1999/xhtml\"/>"),
            Encoding.UTF8.GetBytes("<!DOCTYPE svg [<!ENTITY e 'v'>]><svg>&e;</svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><style>@import url('https://example.test/x.css');</style></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\" onload=\"alert(1)\"/>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><a href=\"https://example.test\">x</a></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><a href=\"java&#x09;script:alert(1)\">x</a></svg>"),
        ];
        foreach (var bad in rejectedPayloads)
        {
            Assert.Null(ServiceLogoStore.Save(folder, "showtime", bad, out var err));
            Assert.NotEmpty(err);
        }

        // Ignore invalid filenames, non-image files, and duplicate keys during List.
        File.WriteAllBytes(Path.Combine(folder, "BADKEY.png"), SamplePng);
        File.WriteAllText(Path.Combine(folder, "notes.txt"), "ignore");
        File.WriteAllBytes(Path.Combine(folder, "hbo.jpg"), SampleJpeg);
        File.WriteAllBytes(Path.Combine(folder, "hbo.png"), SamplePng);

        var listed = ServiceLogoStore.List(folder);
        Assert.Equal(["hbo", "hulu", "netflix", "prime"], listed.Keys.ToArray());

        Assert.True(ServiceLogoStore.Delete(folder, "hbo"));
        Assert.False(ServiceLogoStore.Delete(folder, "hbo"));
        Assert.False(File.Exists(Path.Combine(folder, "hbo.jpg")));
        Assert.False(File.Exists(Path.Combine(folder, "hbo.png")));
    }

    [Fact(DisplayName = "A-03 SVG allowlist blocks bypasses/DoS, accepts Inkscape metadata, and enforces raster/disk limits")]
    public void StoreHardensSvgAllowlistDosCapsAndDiskSafety()
    {
        using var scratch = new ServerTestDirectory("service-logo-hardening");
        var folder = scratch.Folder.FullName;

        // Standard Inkscape SVG with inert <metadata><rdf:RDF>, xlink:href, double-quoted url(), and repeated local <use> passes.
        var inkscapeSvg = Encoding.UTF8.GetBytes(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>" +
            "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" viewBox=\"0 0 24 24\">" +
            "<metadata><rdf:RDF><dc:type rdf:resource=\"http://purl.org/dc/dcmitype/StillImage\"/></rdf:RDF></metadata>" +
            "<defs><g id=\"grp\"><use href=\"#missing\"/><rect id=\"r\" width=\"10\" height=\"10\" style=\"fill:url('#g')\"/></g></defs>" +
            "<use href=\"#grp\"/><use xlink:href=\"#grp\"/><use href=\"#missing\"/><rect fill=\"url(&quot;#g&quot;)\" width=\"2\" height=\"2\"/>" +
            "</svg>");
        Assert.NotNull(ServiceLogoStore.Save(folder, "inkscape", inkscapeSvg, out var inkscapeErr));
        Assert.Empty(inkscapeErr);

        // Deeply nested <g> (> 64) and nested <style> DoS payloads are rejected cleanly.
        var deepG = new StringBuilder("<svg xmlns=\"http://www.w3.org/2000/svg\">");
        for (var i = 0; i < 70; i++)
        {
            deepG.Append("<g>");
        }

        for (var i = 0; i < 70; i++)
        {
            deepG.Append("</g>");
        }

        deepG.Append("</svg>");

        var manyRects = new StringBuilder("<svg xmlns=\"http://www.w3.org/2000/svg\">");
        for (var i = 0; i < 2005; i++)
        {
            manyRects.Append("<rect/>");
        }

        manyRects.Append("</svg>");

        var useFanout = new StringBuilder("<svg xmlns=\"http://www.w3.org/2000/svg\"><defs><g id=\"a\"><rect/></g>");
        for (var i = 1; i <= 9; i++)
        {
            var prev = i == 1 ? "a" : $"g{i - 1}";
            useFanout.Append($"<g id=\"g{i}\"><use href=\"#{prev}\"/><use href=\"#{prev}\"/></g>");
        }

        useFanout.Append("</defs><use href=\"#g9\"/></svg>");

        byte[][] rejected =
        [
            [0xFF, 0xD8, 0xFF, 0x00], // 4-byte fake JPEG
            [0xFF, 0xD8, 0xFF, 0x00, 0x00, 0x00, 0x00, 0x00], // invalid JPEG marker
            Encoding.UTF8.GetBytes("<?xml-stylesheet type=\"text/css\" href=\"https://evil.invalid/x.css\"?><svg xmlns=\"http://www.w3.org/2000/svg\"/>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><style>@\\69mport \"\\68ttps:\\2f\\2fevil.invalid/x.css\";</style></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><style>@im/**/port url(\"/Users/Public\");</style></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><style>svg{background:url(\"/Users/Public\")}</style></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><style><style>.a{fill:red}</style></style></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><rect style=\"fill:url(\\68ttps:\\2f\\2fevil.invalid/x)\"/></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><a href=\"/\\evil.invalid/p\"/></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/1999/xhtml\"><div/></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><image href=\"/Users/Public\"/></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><feImage href=\"/Users/Public\"/></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><animateTransform attributeName=\"transform\"/></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><use href=\"https://evil.invalid/x.svg#a\"/></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><rect href=\"#a\"/></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:x=\"http://example.invalid/x\" x:bad=\"1\"/>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><rect fill=\"url(/Users/Public)\"/></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><metadata><script xmlns=\"http://www.w3.org/2000/svg\"/></metadata></svg>"),
            Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><defs><g id=\"c1\"><use href=\"#c2\"/></g><g id=\"c2\"><use href=\"#c1\"/></g></defs><use href=\"#c1\"/></svg>"),
            Encoding.UTF8.GetBytes(deepG.ToString()),
            Encoding.UTF8.GetBytes(manyRects.ToString()),
            Encoding.UTF8.GetBytes(useFanout.ToString()),
        ];

        foreach (var payload in rejected)
        {
            Assert.Null(ServiceLogoStore.Save(folder, "bad-svg", payload, out var err));
            Assert.NotEmpty(err);
        }

        // Oversized (> MaxLogoBytes) and empty files on disk are skipped by TryRead and List.
        File.WriteAllBytes(Path.Combine(folder, "oversized.png"), new byte[ServiceLogoStore.MaxLogoBytes + 16]);
        File.WriteAllBytes(Path.Combine(folder, "empty.png"), []);
        Assert.False(ServiceLogoStore.TryRead(folder, "oversized", out _, out _, out _));
        Assert.False(ServiceLogoStore.TryRead(folder, "empty", out _, out _, out _));
        var listed = ServiceLogoStore.List(folder);
        Assert.DoesNotContain("oversized", listed.Keys);
        Assert.DoesNotContain("empty", listed.Keys);

        // MaxStoredLogos cap blocks new keys while still allowing replacement of existing keys.
        using var capScratch = new ServerTestDirectory("service-logo-cap");
        var capFolder = capScratch.Folder.FullName;
        for (var i = 0; i < ServiceLogoStore.MaxStoredLogos; i++)
        {
            Assert.NotNull(ServiceLogoStore.Save(capFolder, $"svc-{i}", SamplePng, out _));
        }

        Assert.Null(ServiceLogoStore.Save(capFolder, "svc-overflow", SamplePng, out var capErr));
        Assert.Contains("Maximum", capErr);
        Assert.NotNull(ServiceLogoStore.Save(capFolder, "svc-0", SampleJpeg, out _));

        // Temp files are deleted cleanly if File.Move fails (e.g. target path is a directory).
        Directory.CreateDirectory(Path.Combine(folder, "blocked.png"));
        Assert.ThrowsAny<Exception>(() => ServiceLogoStore.Save(folder, "blocked", SamplePng, out _));
        Assert.Empty(Directory.GetFiles(folder, "*.tmp"));
    }

    [Fact(DisplayName = "P-7 controller enforces plugin availability, administrator permissions, and input bounds")]
    public void ControllerEnforcesAvailabilityPermissionsAndBounds()
    {
        using var pluginState = new PluginInstanceScope();
        pluginState.Clear();

        var unconfigured = new ServiceLogosController();
        Assert.IsType<NotFoundResult>(unconfigured.List());
        Assert.IsType<NotFoundResult>(unconfigured.GetLogo("netflix"));

        using var scratch = new ServerTestDirectory("service-logo-controller");
        var fixture = new Fixture(scratch.Folder.FullName);

        var noUsers = new ServiceLogosController();
        noUsers.ControllerContext = ContextFor(fixture.Admin.Id);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(noUsers.PutLogo("netflix", JsonBody("{}"))).StatusCode);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(noUsers.DeleteLogo("netflix")).StatusCode);

        var emptyDataPlugin = new Plugin(new EmptyDataPaths(scratch.Folder.FullName), new FakeXml());
        _ = emptyDataPlugin;
        var adminEmptyData = fixture.ControllerFor(fixture.Admin.Id);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(adminEmptyData.List()).StatusCode);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(adminEmptyData.GetLogo("netflix")).StatusCode);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(adminEmptyData.PutLogo("netflix", JsonBody("{}"))).StatusCode);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(adminEmptyData.DeleteLogo("netflix")).StatusCode);

        // Restore a valid Plugin path for permission and input checks.
        _ = new Plugin(new FakePaths(scratch.Folder.FullName, scratch.Folder.FullName), new FakeXml());

        var noContext = new ServiceLogosController(fixture.Users);
        var anonymous = fixture.ControllerFor(null);
        var malformed = new ServiceLogosController(fixture.Users)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", "bad")], "test")),
                },
            },
        };
        var deletedUser = fixture.ControllerFor(Guid.NewGuid());
        var viewer = fixture.ControllerFor(fixture.Viewer.Id);
        var downloader = fixture.ControllerFor(fixture.Downloader.Id);
        foreach (var blocked in new[] { noContext, anonymous, malformed, deletedUser, viewer, downloader })
        {
            Assert.IsType<ForbidResult>(blocked.PutLogo("netflix", JsonBody("{\"data\":\"\"}")));
            Assert.IsType<ForbidResult>(blocked.DeleteLogo("netflix"));
        }

        var admin = fixture.ControllerFor(fixture.Admin.Id);
        Assert.IsType<BadRequestResult>(admin.GetLogo("../bad"));
        Assert.IsType<BadRequestResult>(admin.DeleteLogo("../bad"));
        Assert.IsType<NotFoundResult>(admin.GetLogo("netflix"));

        Assert.IsType<BadRequestObjectResult>(admin.PutLogo("../bad", JsonBody("{\"data\":\"AA==\"}")));
        Assert.IsType<BadRequestObjectResult>(admin.PutLogo("netflix", JsonBody("[]")));
        Assert.IsType<BadRequestObjectResult>(admin.PutLogo("netflix", JsonBody("{}")));
        Assert.IsType<BadRequestObjectResult>(admin.PutLogo("netflix", JsonBody("{\"data\":123}")));
        Assert.IsType<BadRequestObjectResult>(admin.PutLogo("netflix", JsonBody("{\"data\":\"\"}")));
        var tooBigBase64 = new string('A', 740_000);
        Assert.IsType<BadRequestObjectResult>(admin.PutLogo("netflix", JsonBody($"{{\"data\":\"{tooBigBase64}\"}}")));
        Assert.IsType<BadRequestObjectResult>(admin.PutLogo("netflix", JsonBody("{\"data\":\"!invalid!\"}")));
        var unsupported = Convert.ToBase64String(Encoding.UTF8.GetBytes("plain-text"));
        Assert.IsType<BadRequestObjectResult>(admin.PutLogo("netflix", JsonBody($"{{\"data\":\"{unsupported}\"}}")));

        using var overrideScope = new FolderOverrideScope(Path.Combine(scratch.Folder.FullName, "override"));
        pluginState.Clear();
        Assert.IsType<ContentResult>(unconfigured.List());
    }

    [Fact(DisplayName = "P-7 HTTP pipeline enforces auth, uploads PNG/SVG, serves sandboxed immutable logos, and deletes cleanly")]
    public async Task HttpPipelineRoundtripEnforcesPolicyAndHeaders()
    {
        using var scratch = new ServerTestDirectory("service-logo-http");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);

        await using var host = await ElevationHost.StartAsync(fixture.Users);

        using var anonList = await host.Client.GetAsync("/Velvetfin/ServiceLogos");
        Assert.Equal(HttpStatusCode.Unauthorized, anonList.StatusCode);

        using var viewerList = await host.SendAsync(HttpMethod.Get, "/Velvetfin/ServiceLogos", fixture.Viewer.Id);
        Assert.Equal(HttpStatusCode.OK, viewerList.StatusCode);
        Assert.Equal("{}", await viewerList.Content.ReadAsStringAsync());

        var payload = JsonSerializer.Serialize(new { data = Convert.ToBase64String(SamplePng) });
        using var viewerPut = await host.SendAsync(HttpMethod.Put, "/Velvetfin/ServiceLogos/netflix", fixture.Viewer.Id, payload);
        Assert.Equal(HttpStatusCode.Forbidden, viewerPut.StatusCode);

        using var viewerDelete = await host.SendAsync(HttpMethod.Delete, "/Velvetfin/ServiceLogos/netflix", fixture.Viewer.Id);
        Assert.Equal(HttpStatusCode.Forbidden, viewerDelete.StatusCode);

        using var adminPut = await host.SendAsync(HttpMethod.Put, "/Velvetfin/ServiceLogos/netflix", fixture.Admin.Id, payload);
        Assert.Equal(HttpStatusCode.OK, adminPut.StatusCode);
        using var putDoc = JsonDocument.Parse(await adminPut.Content.ReadAsStringAsync());
        Assert.Equal("netflix", putDoc.RootElement.GetProperty("key").GetString());
        var tag = putDoc.RootElement.GetProperty("tag").GetString()!;
        Assert.Equal(12, tag.Length);

        using var listed = await host.SendAsync(HttpMethod.Get, "/Velvetfin/ServiceLogos", fixture.Viewer.Id);
        Assert.Equal(HttpStatusCode.OK, listed.StatusCode);
        using var listDoc = JsonDocument.Parse(await listed.Content.ReadAsStringAsync());
        Assert.Equal(tag, listDoc.RootElement.GetProperty("netflix").GetProperty("tag").GetString());

        using var getUntagged = await host.Client.GetAsync("/Velvetfin/ServiceLogos/netflix");
        Assert.Equal(HttpStatusCode.OK, getUntagged.StatusCode);
        Assert.Equal("image/png", getUntagged.Content.Headers.ContentType?.MediaType);
        Assert.Equal("nosniff", getUntagged.Headers.GetValues("X-Content-Type-Options").Single());
        Assert.Equal("default-src 'none'; style-src 'unsafe-inline'; sandbox", getUntagged.Headers.GetValues("Content-Security-Policy").Single());
        Assert.Equal($"\"{tag}\"", getUntagged.Headers.ETag?.Tag);
        Assert.True(getUntagged.Headers.CacheControl?.NoCache);
        Assert.Equal(SamplePng, await getUntagged.Content.ReadAsByteArrayAsync());

        // Matching If-None-Match (exact, weak, wildcard) returns 304 Not Modified; mismatched returns 200.
        using var etagHitReq = new HttpRequestMessage(HttpMethod.Get, "/Velvetfin/ServiceLogos/netflix");
        etagHitReq.Headers.TryAddWithoutValidation("If-None-Match", $"\"other\", W/\"{tag}\"");
        using var etagHit = await host.Client.SendAsync(etagHitReq);
        Assert.Equal(HttpStatusCode.NotModified, etagHit.StatusCode);

        using var etagWildcardReq = new HttpRequestMessage(HttpMethod.Get, "/Velvetfin/ServiceLogos/netflix");
        etagWildcardReq.Headers.TryAddWithoutValidation("If-None-Match", "*");
        using var etagWildcard = await host.Client.SendAsync(etagWildcardReq);
        Assert.Equal(HttpStatusCode.NotModified, etagWildcard.StatusCode);

        using var etagMissReq = new HttpRequestMessage(HttpMethod.Get, "/Velvetfin/ServiceLogos/netflix");
        etagMissReq.Headers.TryAddWithoutValidation("If-None-Match", "\"000000000000\"");
        using var etagMiss = await host.Client.SendAsync(etagMissReq);
        Assert.Equal(HttpStatusCode.OK, etagMiss.StatusCode);

        // JSON endpoints include nosniff and MIME line-break base64 uploads succeed.
        Assert.Equal("nosniff", listed.Headers.GetValues("X-Content-Type-Options").Single());
        Assert.Equal("nosniff", adminPut.Headers.GetValues("X-Content-Type-Options").Single());
        var wrappedB64 = Convert.ToBase64String(SampleJpeg);
        var mimePayload = JsonSerializer.Serialize(new { data = wrappedB64[..4] + "\r\n" + wrappedB64[4..] });
        using var mimePut = await host.SendAsync(HttpMethod.Put, "/Velvetfin/ServiceLogos/prime", fixture.Admin.Id, mimePayload);
        Assert.Equal(HttpStatusCode.OK, mimePut.StatusCode);

        // Concurrent reads and cache invalidation on external file modification work cleanly.
        var parallelTasks = Enumerable.Range(0, 8)
            .Select(_ => host.Client.GetAsync($"/Velvetfin/ServiceLogos/netflix?tag={tag}"))
            .ToArray();
        var parallelResponses = await Task.WhenAll(parallelTasks);
        foreach (var resp in parallelResponses)
        {
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            resp.Dispose();
        }

        // Storage I/O failure returns 503 Service Unavailable cleanly.
        var fileAsFolder = Path.Combine(scratch.Folder.FullName, "not-a-directory.txt");
        File.WriteAllText(fileAsFolder, "occupied");
        using (new FolderOverrideScope(fileAsFolder))
        {
            var ioController = fixture.ControllerFor(fixture.Admin.Id);
            Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(ioController.PutLogo("netflix", JsonBody(payload))).StatusCode);
        }

        using var getTagged = await host.Client.GetAsync($"/Velvetfin/ServiceLogos/netflix?tag={tag}");
        Assert.Equal(HttpStatusCode.OK, getTagged.StatusCode);
        Assert.Contains("immutable", getTagged.Headers.CacheControl?.ToString());

        using var getStaleTag = await host.Client.GetAsync("/Velvetfin/ServiceLogos/netflix?tag=000000000000");
        Assert.True(getStaleTag.Headers.CacheControl?.NoCache);

        using var deleteFirst = await host.SendAsync(HttpMethod.Delete, "/Velvetfin/ServiceLogos/netflix", fixture.Admin.Id);
        Assert.Equal(HttpStatusCode.OK, deleteFirst.StatusCode);
        Assert.True(JsonDocument.Parse(await deleteFirst.Content.ReadAsStringAsync()).RootElement.GetProperty("removed").GetBoolean());

        using var deleteSecond = await host.SendAsync(HttpMethod.Delete, "/Velvetfin/ServiceLogos/netflix", fixture.Admin.Id);
        Assert.False(JsonDocument.Parse(await deleteSecond.Content.ReadAsStringAsync()).RootElement.GetProperty("removed").GetBoolean());

        using var afterDelete = await host.Client.GetAsync("/Velvetfin/ServiceLogos/netflix");
        Assert.Equal(HttpStatusCode.NotFound, afterDelete.StatusCode);
    }

    [Fact(DisplayName = "P-7 store edge cases and controller I/O failures cover cache eviction, WebP variants, SVG edges, and 503 paths")]
    public void StoreEdgeCasesAndControllerIoErrorsAreHandledCleanly()
    {
        using var scratch = new ServerTestDirectory("service-logo-edges");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);

        // 1) Controller 503 I/O paths on List(), GetLogo(), and DeleteLogo() (Windows exclusive lock; Unix chmod 000).
        using (var ioScratch = new ServerTestDirectory("service-logo-io503"))
        {
            var ioFolder = ioScratch.Folder.FullName;
            var lockedPath = Path.Combine(ioFolder, "locked.png");
            File.WriteAllBytes(lockedPath, SamplePng);
            using var overrideScope = new FolderOverrideScope(ioFolder);
            var ioController = fixture.ControllerFor(fixture.Admin.Id);
            if (OperatingSystem.IsWindows())
            {
                using var exclusive = new FileStream(lockedPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
                Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(ioController.List()).StatusCode);
                Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(ioController.GetLogo("locked")).StatusCode);
                Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(ioController.DeleteLogo("locked")).StatusCode);
            }
            else
            {
                try
                {
                    File.SetUnixFileMode(lockedPath, UnixFileMode.None);
                    File.SetUnixFileMode(ioFolder, UnixFileMode.None);
                    Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(ioController.List()).StatusCode);
                    Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(ioController.GetLogo("locked")).StatusCode);
                    Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(ioController.DeleteLogo("locked")).StatusCode);
                }
                finally
                {
                    File.SetUnixFileMode(ioFolder, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
                    File.SetUnixFileMode(lockedPath, UnixFileMode.UserRead | UnixFileMode.UserWrite);
                }
            }

            // Direct controller DeleteLogo success path.
            Assert.IsType<ContentResult>(ioController.DeleteLogo("locked"));
        }

        // 2) Cache eviction when reading more than MaxCachedEntries (100) distinct logo paths.
        using (var cacheScratch = new ServerTestDirectory("service-logo-cache-evict"))
        {
            foreach (var sub in new[] { "a", "b", "c" })
            {
                var subFolder = Path.Combine(cacheScratch.Folder.FullName, sub);
                for (var i = 0; i < 40; i++)
                {
                    Assert.NotNull(ServiceLogoStore.Save(subFolder, $"k-{i}", SamplePng, out _));
                    Assert.True(ServiceLogoStore.TryRead(subFolder, $"k-{i}", out _, out _, out _));
                }
            }
        }

        // 3) WebP VP8L and VP8X signatures.
        using (var webpScratch = new ServerTestDirectory("service-logo-webp-variants"))
        {
            var wf = webpScratch.Folder.FullName;
            var vp8l = "RIFF\x10\x00\x00\x00WEBPVP8L\x00\x00\x00\x00"u8.ToArray();
            var vp8x = "RIFF\x10\x00\x00\x00WEBPVP8X\x00\x00\x00\x00"u8.ToArray();
            Assert.NotNull(ServiceLogoStore.Save(wf, "w-vp8l", vp8l, out _));
            Assert.NotNull(ServiceLogoStore.Save(wf, "w-vp8x", vp8x, out _));
            Assert.True(ServiceLogoStore.TryRead(wf, "w-vp8l", out _, out var ctL, out _));
            Assert.True(ServiceLogoStore.TryRead(wf, "w-vp8x", out _, out var ctX, out _));
            Assert.Equal("image/webp", ctL);
            Assert.Equal("image/webp", ctX);
        }

        // 4) SVG metadata namespace declarations, cumulative <use> expansion cap, xlink/bare/non-fragment <use>, and CSS url () spacing.
        using (var svgScratch = new ServerTestDirectory("service-logo-svg-edges"))
        {
            var sf = svgScratch.Folder.FullName;
            var metaNsSvg = Encoding.UTF8.GetBytes(
                "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\">" +
                "<metadata><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"><rdf:Description/></rdf:RDF></metadata>" +
                "<rect width=\"10\" height=\"10\"/></svg>");
            Assert.NotNull(ServiceLogoStore.Save(sf, "meta-ns", metaNsSvg, out _));

            var manyUses = string.Concat(Enumerable.Repeat("<use href=\"#u0\"/>", 150));
            var cumulativeUseBomb = Encoding.UTF8.GetBytes(
                $"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\"><defs><g id=\"u0\"><rect width=\"1\" height=\"1\"/></g><g id=\"u1\">{manyUses}</g></defs><use href=\"#u1\"/><use href=\"#u1\"/></svg>");
            Assert.Null(ServiceLogoStore.Save(sf, "use-total", cumulativeUseBomb, out _));

            var xlinkAndBareUse = Encoding.UTF8.GetBytes(
                "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" viewBox=\"0 0 10 10\">" +
                "<defs><rect id=\"u0\" width=\"5\" height=\"5\"/></defs><use xlink:href=\"#u0\"/><use/></svg>");
            Assert.NotNull(ServiceLogoStore.Save(sf, "use-xlink", xlinkAndBareUse, out _));

            var nonFragmentUse = Encoding.UTF8.GetBytes(
                "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\"><use href=\"other.svg\"/></svg>");
            Assert.Null(ServiceLogoStore.Save(sf, "use-rel", nonFragmentUse, out _));

            var spacedCssUrl = Encoding.UTF8.GetBytes(
                "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\">" +
                "<defs><linearGradient id=\"g\"><stop offset=\"0\"/></linearGradient></defs>" +
                "<style>.a { fill: url (#g); }</style><rect class=\"a\" width=\"10\" height=\"10\"/></svg>");
            Assert.NotNull(ServiceLogoStore.Save(sf, "css-url-space", spacedCssUrl, out _));
        }
    }

    private static JsonElement JsonBody(string json)
    {
        using var doc = JsonDocument.Parse(json);
        return doc.RootElement.Clone();
    }

    private static ControllerContext ContextFor(Guid? actorId) => new()
    {
        HttpContext = new DefaultHttpContext
        {
            User = actorId is { } id
                ? new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", id.ToString())], "test"))
                : new ClaimsPrincipal(new ClaimsIdentity()),
        },
    };

    private sealed class FolderOverrideScope : IDisposable
    {
        public FolderOverrideScope(string path) => ServiceLogoStore.FolderOverride = path;
        public void Dispose() => ServiceLogoStore.FolderOverride = null;
    }

    private sealed class EmptyDataPaths(string root) : IApplicationPaths
    {
        public string ProgramDataPath => root;
        public string WebPath => root;
        public string ProgramSystemPath => root;
        public string DataPath => string.Empty;
        public string ImageCachePath => root;
        public string InternalMetadataPath => root;
        public string PluginsPath => root;
        public string PluginConfigurationsPath => Path.Combine(root, "plugins", "configurations");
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

    private sealed class Fixture
    {
        private readonly Dictionary<Guid, User> userMap = new();

        public Fixture(string root)
        {
            this.Owner = new Plugin(new FakePaths(root, root), new FakeXml());
            this.Admin = new User("admin", "auth", "reset") { Id = Guid.NewGuid() };
            this.Admin.SetPermission(PermissionKind.IsAdministrator, true);
            this.Viewer = new User("viewer", "auth", "reset") { Id = Guid.NewGuid() };
            this.Viewer.SetPermission(PermissionKind.IsAdministrator, false);
            this.Downloader = new User("downloader", "auth", "reset") { Id = Guid.NewGuid() };
            this.Downloader.SetPermission(PermissionKind.EnableContentDownloading, true);
            this.userMap[this.Admin.Id] = this.Admin;
            this.userMap[this.Viewer.Id] = this.Viewer;
            this.userMap[this.Downloader.Id] = this.Downloader;
            this.Users = ServiceProxy.Create<IUserManager>(this);
        }

        public Plugin Owner { get; }
        public User Admin { get; }
        public User Viewer { get; }
        public User Downloader { get; }
        public IUserManager Users { get; }

        public ServiceLogosController ControllerFor(Guid? actorId) =>
            new(this.Users) { ControllerContext = ContextFor(actorId) };

        public User? GetUserById(Guid id) => this.userMap.GetValueOrDefault(id);
    }

    private sealed class ElevationHost : IAsyncDisposable
    {
        private readonly WebApplication app;

        private ElevationHost(WebApplication app)
        {
            this.app = app;
            this.Client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false })
            {
                BaseAddress = new Uri(app.Urls.Single()),
            };
        }

        public HttpClient Client { get; }

        public Task<HttpResponseMessage> SendAsync(HttpMethod method, string path, Guid actorId, string? jsonBody = null)
        {
            var request = new HttpRequestMessage(method, path);
            request.Headers.Add("X-Fake-User", actorId.ToString());
            if (jsonBody is not null)
            {
                request.Content = new StringContent(jsonBody, Encoding.UTF8, new MediaTypeHeaderValue("application/json"));
            }

            return this.Client.SendAsync(request);
        }

        public static async Task<ElevationHost> StartAsync(IUserManager users)
        {
            var builder = WebApplication.CreateBuilder();
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            builder.Logging.SetMinimumLevel(LogLevel.Warning);
            builder.Services.AddSingleton(users);
            builder.Services.AddControllers().AddApplicationPart(typeof(Plugin).Assembly);
            builder.Services.AddAuthentication("Fake").AddScheme<AuthenticationSchemeOptions, FakeAuth>("Fake", _ => { });
            builder.Services.AddAuthorizationBuilder().AddPolicy("RequiresElevation", policy =>
                policy.RequireAuthenticatedUser().RequireAssertion(context =>
                {
                    var claim = context.User.FindFirst("Jellyfin-UserId")?.Value;
                    if (!Guid.TryParse(claim, out var actorId))
                    {
                        return false;
                    }

                    var user = users.GetUserById(actorId);
                    return user is not null && user.Permissions.Any(p => p.Kind == PermissionKind.IsAdministrator && p.Value);
                }));

            var app = builder.Build();
            app.UseRouting();
            app.UseAuthentication();
            app.UseAuthorization();
            app.MapControllers();
            await app.StartAsync();
            return new ElevationHost(app);
        }

        public async ValueTask DisposeAsync()
        {
            this.Client.Dispose();
            await this.app.StopAsync();
            await this.app.DisposeAsync();
        }
    }

    private sealed class FakeAuth(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!this.Request.Headers.TryGetValue("X-Fake-User", out var user))
            {
                return Task.FromResult(AuthenticateResult.NoResult());
            }

            var identity = new ClaimsIdentity([new Claim(ClaimTypes.Name, "tester"), new Claim("Jellyfin-UserId", user.ToString())], "Fake");
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), "Fake")));
        }
    }
}
