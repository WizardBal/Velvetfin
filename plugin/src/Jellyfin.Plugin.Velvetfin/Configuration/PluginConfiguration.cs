// SPDX-License-Identifier: GPL-3.0-only

using MediaBrowser.Model.Plugins;

namespace Jellyfin.Plugin.Velvetfin.Configuration;

/// <summary>
/// Settings edited on Dashboard &gt; Plugins &gt; Velvetfin. Saved by Jellyfin as XML.
/// These are the server-wide defaults; each person can change their own home and look in the Customize panel.
/// </summary>
public class PluginConfiguration : BasePluginConfiguration
{
    /// <summary>The current serialized settings layout.</summary>
    public const int CurrentVersion = 4;

    /// <summary>The rows Velvetfin knows about, in their default order.</summary>
    public static readonly string[] AllRows =
    {
        "continue", "services", "latestMovies", "latestShows", "recent", "because", "mylist", "rewatch", "gems", "decades", "genres", "libraries",
    };

    // ── Theme defaults ───────────────────────────────────────────────

    /// <summary>Gets or sets a value indicating whether the Velvetfin theme is applied.</summary>
    public bool ThemeEnabled { get; set; } = true;

    /// <summary>Gets or sets a value indicating whether each user may switch the theme off for themselves.</summary>
    public bool AllowUserThemeOptOut { get; set; } = true;

    /// <summary>Gets or sets a value indicating whether each user may pick their own colours and shapes.</summary>
    public bool AllowUserLook { get; set; } = true;

    /// <summary>Gets or sets the accent color as #rrggbb.</summary>
    public string AccentColor { get; set; } = "#e50914";

    /// <summary>Gets or sets the background preset: graphite, oled or midnight.</summary>
    public string Background { get; set; } = "graphite";

    /// <summary>Gets or sets the Play button style: white or accent.</summary>
    public string PlayButton { get; set; } = "white";

    /// <summary>Gets or sets the card corner radius in px.</summary>
    public int CornerRadius { get; set; } = 14;

    /// <summary>Gets or sets the hover growth in percent (100 = none).</summary>
    public int HoverScalePercent { get; set; } = 106;

    /// <summary>Gets or sets a value indicating whether card titles are always visible on desktop library pages.</summary>
    public bool CardTitlesAlways { get; set; } = true;

    /// <summary>Gets or sets the details page artwork height in vh.</summary>
    public int DetailsHeroHeight { get; set; } = 72;

    /// <summary>Gets or sets the frosted glass blur in px.</summary>
    public int GlassBlur { get; set; } = 24;

    /// <summary>Gets or sets the glass opacity in percent.</summary>
    public int GlassOpacityPercent { get; set; } = 62;

    /// <summary>Gets or sets how dark the details artwork fades, in percent.</summary>
    public int BackdropShadePercent { get; set; } = 90;

    /// <summary>Gets or sets the font: inter (bundled) or system.</summary>
    public string Font { get; set; } = "inter";

    // ── Home screen defaults ─────────────────────────────────────────

    /// <summary>Gets or sets a value indicating whether the Velvetfin home replaces the standard home.</summary>
    public bool HomeEnabled { get; set; } = true;

    /// <summary>Gets or sets a value indicating whether each user may switch back to the standard home.</summary>
    public bool AllowUserHomeOptOut { get; set; } = true;

    /// <summary>Gets or sets where hero items come from: auto, latest, random, favorites, collection or tag.</summary>
    public string HeroSource { get; set; } = "random";

    /// <summary>Gets or sets the collection name used when <see cref="HeroSource"/> is collection.</summary>
    public string HeroCollection { get; set; } = string.Empty;

    /// <summary>Gets or sets the tag used when <see cref="HeroSource"/> is tag.</summary>
    public string HeroTag { get; set; } = string.Empty;

    /// <summary>Gets or sets the number of hero slides.</summary>
    public int HeroCount { get; set; } = 7;

    /// <summary>Gets or sets seconds per hero slide (0 = no auto advance).</summary>
    public int HeroSeconds { get; set; } = 9;

    /// <summary>Gets or sets the rows offered, in order, comma separated. Each person can switch any of them off.</summary>
    public string Rows { get; set; } = string.Join(',', AllRows);

    /// <summary>Gets or sets how streaming services are shown by default: tiles, bar, rows or off.</summary>
    public string ServiceStyle { get; set; } = "tiles";

    /// <summary>Gets or sets library ids (comma separated) hidden from feeds for people who haven't chosen their own.</summary>
    public string DefaultHiddenLibraries { get; set; } = string.Empty;

    // ── English logos ────────────────────────────────────────────────

    /// <summary>Gets or sets a value indicating whether the English logos task swaps logos from non-English sources.</summary>
    public bool EnglishLogos { get; set; }

    /// <summary>Gets or sets library ids (comma separated) whose logos the English logos task leaves alone.</summary>
    public string EnglishLogosSkipLibraries { get; set; } = string.Empty;

    /// <summary>Gets or sets the serialized settings layout version.</summary>
    public int ConfigVersion { get; set; } = CurrentVersion;

    // ── Settings from version 1, read only to upgrade them ───────────

    /// <summary>Gets or sets the retained excluded-library field.</summary>
    public string ExcludedLibraries { get; set; } = string.Empty;

    /// <summary>Gets or sets the retained genre-row count; -1 omits it from serialized settings.</summary>
    public int GenreRowCount { get; set; } = -1;

    /// <summary>Keeps the unset genre-row count out of saved settings.</summary>
    /// <returns>True while a genre-row count is set.</returns>
    public bool ShouldSerializeGenreRowCount() => this.GenreRowCount >= 0;
}
