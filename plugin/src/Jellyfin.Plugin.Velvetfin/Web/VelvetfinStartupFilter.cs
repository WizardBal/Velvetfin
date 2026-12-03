// SPDX-License-Identifier: GPL-3.0-only

using System;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.Velvetfin.Web;

/// <summary>
/// Puts <see cref="VelvetfinMiddleware"/> at the very start of Jellyfin's request pipeline.
/// </summary>
public sealed class VelvetfinStartupFilter : IStartupFilter
{
    private static readonly Action<ILogger, Exception?> LogMiddlewareRegistration = LoggerMessage.Define(
        LogLevel.Information,
        default,
        "[Velvetfin] Adding web client middleware");

    private readonly ILogger<VelvetfinStartupFilter> logger;

    /// <summary>
    /// Initializes a new instance of the <see cref="VelvetfinStartupFilter"/> class.
    /// </summary>
    /// <param name="logger">Logger.</param>
    public VelvetfinStartupFilter(ILogger<VelvetfinStartupFilter> logger)
    {
        this.logger = logger;
    }

    /// <inheritdoc />
    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next)
    {
        return app =>
        {
            LogMiddlewareRegistration(this.logger, null);
            app.UseMiddleware<VelvetfinMiddleware>();
            next(app);
        };
    }
}
