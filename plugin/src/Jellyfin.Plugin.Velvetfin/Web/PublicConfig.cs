// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Linq;
using System.Text.Json;
using Jellyfin.Plugin.Velvetfin.Configuration;

namespace Jellyfin.Plugin.Velvetfin.Web;

/// <summary>
/// The settings the browser needs before sign-in (they ship inside index.html).
/// The collection, tag and default hidden libraries are served to signed-in users by VelvetfinController instead.
/// </summary>
public sealed class PublicConfig
{
    /// <summary>Gets JSON options (camelCase).</summary>
    public static JsonSerializerOptions JsonOptions { get; } = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    /// <summary>Gets or sets a value indicating whether the theme is on.</summary>
    public bool Theme { get; set; }

    /// <summary>Gets or sets a value indicating whether the home is on.</summary>
    public bool Home { get; set; }

    /// <summary>Gets a value indicating whether this server supports authenticated Home reads.</summary>
    public bool HomeReads { get; } = true;

    /// <summary>Gets or sets a value indicating whether users may turn the theme off.</summary>
    public bool UserThemeOptOut { get; set; }

    /// <summary>Gets or sets a value indicating whether users may turn the home off.</summary>
    public bool UserHomeOptOut { get; set; }

    /// <summary>Gets or sets a value indicating whether users may choose their own colours and shapes.</summary>
    public bool UserLook { get; set; }

    /// <summary>Gets or sets the hero source.</summary>
    public string HeroSource { get; set; } = "random";

    /// <summary>Gets or sets the number of hero slides.</summary>
    public int HeroCount { get; set; }

    /// <summary>Gets or sets seconds per slide.</summary>
    public int HeroSeconds { get; set; }

    /// <summary>Gets or sets the rows offered, in order.</summary>
    public IReadOnlyList<string> Rows { get; set; } = Array.Empty<string>();

    /// <summary>Gets or sets the default streaming-services style.</summary>
    public string ServiceStyle { get; set; } = "tiles";

    /// <summary>Gets the shared numeric limits used by all settings controls.</summary>
    public IReadOnlyDictionary<string, SettingRange> Ranges { get; } = SettingsSchema.Ranges;

    /// <summary>Gets canonical Featured labels and unwatched-only descriptions.</summary>
    public IReadOnlyList<HeroChoice> HeroChoices { get; } = SettingsSchema.HeroChoices;

    /// <summary>Gets or sets the look defaults that each person starts from.</summary>
    public LookDefaults Look { get; set; } = new();

    /// <summary>
    /// Creates the public view of the settings.
    /// </summary>
    /// <param name="c">Settings.</param>
    /// <returns>The public settings.</returns>
    [SuppressMessage(
        "Globalization",
        "CA1308:Normalize strings to uppercase",
        Justification = "The browser settings wire format requires lowercase option identifiers and #rrggbb colors. Only known option tokens and validated ASCII hex are emitted.")]
    public static PublicConfig From(PluginConfiguration c)
    {
        ArgumentNullException.ThrowIfNull(c);
        static string[] Split(string? s) => (s ?? string.Empty)
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        var style = (c.ServiceStyle ?? string.Empty).ToLowerInvariant();
        var bg = (c.Background ?? string.Empty).ToLowerInvariant();
        var accent = c.AccentColor;
        return new PublicConfig
        {
            Theme = c.ThemeEnabled,
            Home = c.HomeEnabled,
            UserThemeOptOut = c.AllowUserThemeOptOut,
            UserHomeOptOut = c.AllowUserHomeOptOut,
            UserLook = c.AllowUserLook,
            HeroSource = string.IsNullOrWhiteSpace(c.HeroSource) ? "random" : c.HeroSource,
            HeroCount = SettingsSchema.Clamp("heroCount", c.HeroCount),
            HeroSeconds = SettingsSchema.Clamp("heroSeconds", c.HeroSeconds),
            Rows = Split(c.Rows).Where(r => PluginConfiguration.AllRows.Contains(r)).ToArray(),
            ServiceStyle = style is "tiles" or "rows" or "bar" or "off" ? style : "tiles",
            Look = new LookDefaults
            {
                Accent = ThemeCssBuilder.IsAccentColor(accent) ? accent.ToLowerInvariant() : "#e50914",
                Background = bg is "oled" or "midnight" ? bg : "graphite",
                Play = string.Equals(c.PlayButton, "accent", StringComparison.OrdinalIgnoreCase) ? "accent" : "white",
                Radius = SettingsSchema.Clamp("cornerRadius", c.CornerRadius),
                Blur = SettingsSchema.Clamp("glassBlur", c.GlassBlur),
            },
        };
    }

    /// <summary>
    /// The look values each person's Customize panel starts from.
    /// </summary>
    [SuppressMessage(
        "Design",
        "CA1034:Nested types should not be visible",
        Justification = "PublicConfig.Look exposes this nested type in its published CLR signature. Preserve its existing type identity and accessibility.")]
    public sealed class LookDefaults
    {
        /// <summary>Gets or sets the accent colour (#rrggbb).</summary>
        public string Accent { get; set; } = "#e50914";

        /// <summary>Gets or sets the background preset.</summary>
        public string Background { get; set; } = "graphite";

        /// <summary>Gets or sets the Play button style.</summary>
        public string Play { get; set; } = "white";

        /// <summary>Gets or sets the corner radius in px.</summary>
        public int Radius { get; set; } = 14;

        /// <summary>Gets or sets the glass blur in px.</summary>
        public int Blur { get; set; } = 24;
    }
}
