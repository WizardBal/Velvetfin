// SPDX-License-Identifier: GPL-3.0-only

namespace Jellyfin.Plugin.Velvetfin.Configuration;

/// <summary>One canonical Featured choice.</summary>
/// <param name="Key">Stored source key.</param>
/// <param name="Label">Visible name.</param>
/// <param name="UnwatchedOnly">Whether watched titles are omitted.</param>
public sealed record HeroChoice(string Key, string Label, bool UnwatchedOnly);
