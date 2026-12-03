// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.IO;
using System.Threading;
using Jellyfin.Plugin.Velvetfin.Configuration;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;

namespace Jellyfin.Plugin.Velvetfin;

/// <summary>
/// Velvetfin: a cinematic home screen and personal theme for Jellyfin's web client.
/// </summary>
[SuppressMessage(
    "Naming",
    "CA1724:Type names should not match namespaces",
    Justification = "Preserve the public plugin's CLR name and its ILogger<Plugin> category used by Jellyfin diagnostics.")]
public class Plugin : BasePlugin<PluginConfiguration>, IHasWebPages
{
    /// <summary>The plugin id. Must match "guid" in meta.json.</summary>
    public static readonly Guid PluginId = new("7ec9b8b8-51c5-4462-bad0-63ba142c905e");

    private static readonly Action<ILogger, string, Exception?> LogRecoveryBlocked = LoggerMessage.Define<string>(
        LogLevel.Warning,
        default,
        "[Velvetfin] Settings recovery at {Path} requires repair; the original and journal are preserved");

    private static readonly Action<ILogger, string, string, Exception?> LogInitializationFailed = LoggerMessage.Define<string, string>(
        LogLevel.Warning,
        default,
        "[Velvetfin] Couldn't initialize settings at {Path}: {Reason}");

    private static readonly Action<ILogger, string, string, Exception?> LogUnreadableConfiguration = LoggerMessage.Define<string, string>(
        LogLevel.Warning,
        default,
        "[Velvetfin] Couldn't read the original settings at {Path}: {Reason}; the original is preserved and saving is blocked until it is repaired");

    private readonly ILogger<Plugin> logger;
    private readonly Lock configurationSaveGate = new();
    private readonly ConfigurationJournal configurationJournal;
    private bool configurationUnreadable;
    private bool configurationRecoveryBlocked;

    /// <summary>
    /// Initializes a new instance of the <see cref="Plugin"/> class.
    /// </summary>
    /// <param name="applicationPaths">Server paths.</param>
    /// <param name="xmlSerializer">Serializer for the plugin configuration file.</param>
    /// <param name="logger">Logger supplied by Jellyfin.</param>
    [SuppressMessage(
        "Design",
        "CA1031:Do not catch general exception types",
        Justification = "Startup must preserve failed settings transactions and keep native Jellyfin available if recovery or the host serializer fails.")]
    public Plugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer, ILogger<Plugin>? logger = null)
        : base(applicationPaths, xmlSerializer)
    {
        this.Paths = applicationPaths;
        Instance = this;

        var log = logger ?? NullLogger<Plugin>.Instance;
        this.logger = log;
        this.configurationJournal = new ConfigurationJournal(this.ConfigurationFilePath, xmlSerializer);
        try
        {
            // Jellyfin's base constructors have not loaded Configuration yet.
            // Recover before lazy loading can manufacture fallback defaults.
            this.configurationJournal.Recover();
        }
        catch (Exception ex)
        {
            this.configurationRecoveryBlocked = true;
            this.configurationUnreadable = true;
            this.Configuration = new PluginConfiguration();
            LogRecoveryBlocked(log, this.ConfigurationFilePath, ex);
            return;
        }

        // Current settings are loaded without rewriting their XML. Fresh
        // configurations already carry the current schema and defaults.
        if (File.Exists(this.ConfigurationFilePath) && !this.CanPersistConfiguration())
        {
            this.Configuration = new PluginConfiguration();
        }

        try
        {
            _ = this.Configuration;
        }
        catch (Exception ex)
        {
            LogInitializationFailed(log, this.ConfigurationFilePath, ex.Message, ex);
        }
    }

    /// <summary>Gets the running plugin instance.</summary>
    public static Plugin? Instance { get; private set; }

    /// <summary>Gets the server paths (WebPath points at the jellyfin-web files).</summary>
    public IApplicationPaths Paths { get; }

    /// <summary>Gets a value indicating whether saved settings were read without replacing an unreadable original.</summary>
    public bool ConfigurationAvailable => !this.configurationUnreadable;

    /// <inheritdoc />
    public override string Name => "Velvetfin";

    /// <inheritdoc />
    public override Guid Id => PluginId;

    /// <inheritdoc />
    public override string Description => "A cinematic home screen and personal theme for Jellyfin.";

    /// <inheritdoc />
    public override void SaveConfiguration(PluginConfiguration config)
    {
        // BasePlugin.LoadConfiguration catches deserialization errors and calls
        // this method with defaults. Preserve unreadable files instead of letting
        // that fallback erase the only current settings copy (Jellyfin 12.x).
        lock (this.configurationSaveGate)
        {
            if (this.CanPersistConfiguration())
            {
                this.PersistConfiguration(config);
            }
        }
    }

    /// <inheritdoc />
    public override void UpdateConfiguration(BasePluginConfiguration configuration)
    {
        lock (this.configurationSaveGate)
        {
            if (!this.CanPersistConfiguration())
            {
                throw new InvalidOperationException("Velvetfin's original settings could not be read or migrated. Repair the original settings file and restart Jellyfin before saving.");
            }

            ArgumentNullException.ThrowIfNull(configuration);
            var updated = (PluginConfiguration)configuration;
            this.PersistConfiguration(updated);
            this.Configuration = updated;
            this.ConfigurationChanged?.Invoke(this, configuration);
        }
    }

    /// <inheritdoc />
    public IEnumerable<PluginPageInfo> GetPages()
    {
        return new[]
        {
            new PluginPageInfo
            {
                Name = "Velvetfin",
                DisplayName = "Velvetfin",
                EmbeddedResourcePath = "Velvetfin.configPage.html",
                EnableInMainMenu = true,
                MenuIcon = "auto_awesome",
            },
        };
    }

    [SuppressMessage(
        "Design",
        "CA1031:Do not catch general exception types",
        Justification = "Preserve the original save exception and keep settings unavailable when rollback or the host serializer reread also fails.")]
    private void PersistConfiguration(PluginConfiguration configuration)
    {
        try
        {
            this.configurationJournal.Save(configuration);
            this.Configuration = configuration;
        }
        catch
        {
            // Save rolls back before reporting failure. Re-read the actual
            // result so a failed direct SaveConfiguration after an in-memory
            // edit cannot continue serving the uncommitted edited object.
            try
            {
                this.configurationJournal.Recover();
                var stored = this.XmlSerializer.DeserializeFromFile(typeof(PluginConfiguration), this.ConfigurationFilePath) as PluginConfiguration
                    ?? throw new InvalidDataException("The saved settings are empty");
                if (stored.ConfigVersion > PluginConfiguration.CurrentVersion)
                {
                    throw new InvalidDataException("The saved settings require a newer Velvetfin version");
                }

                this.Configuration = stored;
            }
            catch
            {
                this.configurationRecoveryBlocked = true;
                this.configurationUnreadable = true;
            }

            throw;
        }
    }

    [SuppressMessage(
        "Design",
        "CA1031:Do not catch general exception types",
        Justification = "A failed read through Jellyfin's serializer must preserve the original settings and block writes until the file can be read again.")]
    private bool CanPersistConfiguration()
    {
        if (this.configurationRecoveryBlocked)
        {
            return false;
        }

        if (!File.Exists(this.ConfigurationFilePath))
        {
            return !this.configurationUnreadable;
        }

        try
        {
            var stored = this.XmlSerializer.DeserializeFromFile(typeof(PluginConfiguration), this.ConfigurationFilePath) as PluginConfiguration
                ?? throw new InvalidDataException("The XML does not contain Velvetfin settings");
            if (stored.ConfigVersion > PluginConfiguration.CurrentVersion)
            {
                throw new InvalidDataException("The settings were saved by a newer Velvetfin version");
            }

            this.configurationUnreadable = false;
            return true;
        }
        catch (Exception ex)
        {
            if (!this.configurationUnreadable)
            {
                LogUnreadableConfiguration(this.logger, this.ConfigurationFilePath, ex.Message, ex);
            }

            this.configurationUnreadable = true;
            return false;
        }
    }
}
