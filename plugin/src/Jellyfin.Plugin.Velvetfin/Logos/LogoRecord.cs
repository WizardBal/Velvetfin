// SPDX-License-Identifier: GPL-3.0-only

using System;

namespace Jellyfin.Plugin.Velvetfin.Logos;

/// <summary>
/// The result of checking one title's logo.
/// </summary>
public sealed class LogoRecord
{
    /// <summary>Gets or sets the saved logo's path and modified time when it was checked.</summary>
    public string Stamp { get; set; } = string.Empty;

    /// <summary>Gets or sets the result (english, replaced, text or unknown).</summary>
    public string Result { get; set; } = string.Empty;

    /// <summary>Gets or sets when it was checked (UTC).</summary>
    public DateTime Checked { get; set; }

    /// <summary>Gets or sets a value indicating whether providers previously offered logos for this title.</summary>
    public bool HadOffers { get; set; }

    /// <summary>
    /// Copies the record.
    /// </summary>
    /// <returns>A copy.</returns>
    public LogoRecord Copy() => new() { Stamp = this.Stamp, Result = this.Result, Checked = this.Checked, HadOffers = this.HadOffers };
}
