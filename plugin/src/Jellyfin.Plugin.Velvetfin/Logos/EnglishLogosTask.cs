// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Model.Tasks;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.Velvetfin.Logos;

/// <summary>
/// Keeps Jellyfin's existing English logos task registration available for upgraded servers.
/// </summary>
public class EnglishLogosTask : IScheduledTask
{
    private static readonly Action<ILogger, Exception?> LogRetirement = LoggerMessage.Define(
        LogLevel.Information,
        default,
        "[Velvetfin] English logos is inactive to preserve existing artwork");

    private readonly ILogger<EnglishLogosTask> logger;

    /// <summary>
    /// Initializes a new instance of the <see cref="EnglishLogosTask"/> class.
    /// </summary>
    /// <param name="logger">Logger.</param>
    public EnglishLogosTask(ILogger<EnglishLogosTask> logger)
    {
        this.logger = logger;
    }

    /// <inheritdoc />
    public string Name => "English logos";

    /// <inheritdoc />
    public string Key => "VelvetfinEnglishLogos";

    /// <inheritdoc />
    public string Description => "Automatic logo replacement has been retired to preserve existing Jellyfin artwork.";

    /// <inheritdoc />
    public string Category => "Velvetfin";

    /// <inheritdoc />
    public IEnumerable<TaskTriggerInfo> GetDefaultTriggers() => Array.Empty<TaskTriggerInfo>();

    /// <inheritdoc />
    public Task ExecuteAsync(IProgress<double> progress, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        ArgumentNullException.ThrowIfNull(progress);
        LogRetirement(this.logger, null);
        progress.Report(100);
        return Task.CompletedTask;
    }
}
