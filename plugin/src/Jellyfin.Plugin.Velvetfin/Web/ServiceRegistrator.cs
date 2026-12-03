// SPDX-License-Identifier: GPL-3.0-only

using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.Velvetfin.Web;

/// <summary>
/// Called by Jellyfin at startup, before the web host is built.
/// </summary>
public class ServiceRegistrator : IPluginServiceRegistrator
{
    /// <inheritdoc />
    public void RegisterServices(IServiceCollection serviceCollection, IServerApplicationHost applicationHost)
    {
        serviceCollection.AddSingleton(services => HostSettings.ReadFromServices(services, applicationHost));
        serviceCollection.AddTransient<IStartupFilter, VelvetfinStartupFilter>();
    }
}
