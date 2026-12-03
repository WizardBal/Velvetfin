using System.Net;
using System.Security.Claims;
using System.Text.Encodings.Web;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Web;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

public sealed class ServerHarnessHost : IAsyncDisposable
{
    private readonly WebApplication application;
    private readonly PhysicalFileProvider files;

    private ServerHarnessHost(WebApplication application, PhysicalFileProvider files)
    {
        this.application = application;
        this.files = files;
        var baseAddress = new Uri(application.Urls.Single());
        this.Client = new HttpClient(new HttpClientHandler
        {
            AutomaticDecompression = DecompressionMethods.None,
            AllowAutoRedirect = false,
            UseProxy = false,
        }) { BaseAddress = baseAddress };
    }

    public HttpClient Client { get; }

    public static async Task<HttpResponseMessage> GetAuthenticatedAsync(HttpClient client, string path, Guid actor)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, path);
        request.Headers.Add("X-Fake-User", actor.ToString());
        return await client.SendAsync(request);
    }

    public static async Task<ServerHarnessHost> StartAsync(string webDirectory, string baseUrl = "",
        bool requireHttps = false, bool listenHttps = false, bool hostWebClient = true,
        IUserManager? users = null, ILibraryManager? library = null, string? contentRootPath = null)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { ContentRootPath = contentRootPath });
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.SetMinimumLevel(LogLevel.Warning);
        builder.Configuration["hostwebclient"] = hostWebClient ? "True" : "False";
        var network = new FakeNetworkConfig { BaseUrl = baseUrl, RequireHttps = requireHttps };
        var host = new FakeAppHost(new FakeConfigManager(network), listenHttps);
        new ServiceRegistrator().RegisterServices(builder.Services, new FakeServerHostAdapter(host).AsInterface());
        if (users is not null)
        {
            builder.Services.AddSingleton(users);
        }

        if (library is not null)
        {
            builder.Services.AddSingleton(library);
        }

        builder.Services.AddControllers().AddApplicationPart(typeof(Plugin).Assembly);
        builder.Services.AddAuthentication("Fake").AddScheme<AuthenticationSchemeOptions, FakeAuth>("Fake", _ => { });
        builder.Services.AddAuthorization();

        var files = new PhysicalFileProvider(webDirectory);
        WebApplication? application = null;
        try
        {
            application = builder.Build();
            application.Map(HostSettings.Normalize(baseUrl), main =>
            {
                main.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files, RequestPath = "/web" });
                main.UseStaticFiles(new StaticFileOptions { FileProvider = files, RequestPath = "/web" });
                main.UseRouting();
                main.UseAuthentication();
                main.UseAuthorization();
                main.UseEndpoints(endpoints => endpoints.MapControllers());
            });
            await application.StartAsync();
            return new ServerHarnessHost(application, files);
        }
        catch
        {
            try
            {
                if (application is not null)
                {
                    await application.DisposeAsync();
                }
            }
            finally
            {
                files.Dispose();
            }

            throw;
        }
    }

    public async ValueTask DisposeAsync()
    {
        this.Client.Dispose();
        try
        {
            await this.application.StopAsync();
        }
        finally
        {
            try
            {
                await this.application.DisposeAsync();
            }
            finally
            {
                this.files.Dispose();
            }
        }
    }

    private sealed class FakeAuth : AuthenticationHandler<AuthenticationSchemeOptions>
    {
        public FakeAuth(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
            : base(options, logger, encoder)
        {
        }

        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!this.Request.Headers.TryGetValue("X-Fake-User", out var user))
            {
                return Task.FromResult(AuthenticateResult.NoResult());
            }

            var identity = new ClaimsIdentity([new Claim(ClaimTypes.Name, "tester"), new Claim("Jellyfin-UserId", user.ToString())], "Fake");
            var ticket = new AuthenticationTicket(new ClaimsPrincipal(identity), "Fake");
            return Task.FromResult(AuthenticateResult.Success(ticket));
        }
    }
}
