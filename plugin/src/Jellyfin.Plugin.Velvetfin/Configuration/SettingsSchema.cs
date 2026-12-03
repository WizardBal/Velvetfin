// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Collections.Generic;

namespace Jellyfin.Plugin.Velvetfin.Configuration;

/// <summary>Shared limits and Featured wording for server, dashboard and Customize.</summary>
public static class SettingsSchema
{
    /// <summary>Gets the numeric limits published in the public configuration.</summary>
    public static IReadOnlyDictionary<string, SettingRange> Ranges { get; } = new Dictionary<string, SettingRange>(StringComparer.Ordinal)
    {
        ["cornerRadius"] = new(0, 32),
        ["glassBlur"] = new(0, 48),
        ["hoverScalePercent"] = new(100, 115),
        ["detailsHeroHeight"] = new(40, 90),
        ["glassOpacityPercent"] = new(0, 100),
        ["backdropShadePercent"] = new(0, 100),
        ["heroCount"] = new(1, 12),
        ["heroSeconds"] = new(0, 60),
    };

    /// <summary>Gets the canonical Featured choices. Availability is filtered for each person.</summary>
    public static IReadOnlyList<HeroChoice> HeroChoices { get; } = new[]
    {
        new HeroChoice("auto", "Balanced mix", false),
        new HeroChoice("latest", "Newly added", true),
        new HeroChoice("favorites", "My List", false),
        new HeroChoice("random", "Surprise me", true),
        new HeroChoice("collection", "Featured collection", false),
        new HeroChoice("tag", "Featured tag", false),
    };

    /// <summary>Clamps one numeric setting using the shared limits.</summary>
    /// <param name="key">Public camelCase setting name.</param>
    /// <param name="value">Saved number.</param>
    /// <returns>A number within the shared limits.</returns>
    public static int Clamp(string key, int value) => Math.Clamp(value, Ranges[key].Min, Ranges[key].Max);
}
