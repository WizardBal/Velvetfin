// SPDX-License-Identifier: GPL-3.0-only

namespace Jellyfin.Plugin.Velvetfin.Configuration;

/// <summary>A setting's inclusive numeric limits.</summary>
/// <param name="Min">Minimum.</param>
/// <param name="Max">Maximum.</param>
public sealed record SettingRange(int Min, int Max);
