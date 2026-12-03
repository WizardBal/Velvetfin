// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Diagnostics.CodeAnalysis;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.Velvetfin.Web;

/// <summary>Checks the installed web build before Velvetfin changes its pages.</summary>
internal sealed class WebClientCompatibility
{
    // This is the web client's own version banner, not the server's version.
    // The 12.4 banner and index structure were checked against the installed web client.
    private const string VersionPrefix = "console.info(\"[\".concat(\"jellyfin-web\",\"]\\nversion: \").concat(\"";

    // Match complete attributes up to the first src, which is the one HTML uses.
    private const string OtherScriptAttribute = """(?!src(?=[\s=/>]))[^\s=/'"<>`]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?""";
    private const string NativeScriptSource = """\s+src\s*=\s*(?:"main\.jellyfin\.bundle\.js(?:\?[^"]*)?"|'main\.jellyfin\.bundle\.js(?:\?[^']*)?')(?=\s|/?>)""";

    private static readonly TimeSpan IndexPatternTimeout = TimeSpan.FromSeconds(1);
    private static readonly Action<ILogger, Exception?> UnsupportedWebWarning = LoggerMessage.Define(
        LogLevel.Warning,
        default,
        "[Velvetfin] The installed jellyfin-web build is unsupported or could not be read; Velvetfin is leaving the standard web client unchanged");

    private readonly ILogger logger;
    private readonly TimeProvider timeProvider;
    private readonly Func<string, string> readFile;
    private readonly Lock gate = new();
    private string? checkedRoot;
    private long checkedAt;
    private bool supported;
    private bool warned;

    /// <summary>Initializes a new instance of the <see cref="WebClientCompatibility"/> class.</summary>
    /// <param name="logger">The logger for compatibility warnings.</param>
    /// <param name="timeProvider">The clock for the compatibility cache.</param>
    /// <param name="readFile">An optional function for reading text files. Defaults to <see cref="File.ReadAllText(string)"/>.</param>
    public WebClientCompatibility(ILogger logger, TimeProvider timeProvider, Func<string, string>? readFile = null)
    {
        this.logger = logger;
        this.timeProvider = timeProvider;
        this.readFile = readFile ?? File.ReadAllText;
    }

    /// <summary>Checks the installed Jellyfin web client before Velvetfin injects its assets.</summary>
    /// <param name="webPath">The installed Jellyfin web client's root directory.</param>
    /// <returns><c>true</c> when the active native bundle is supported. Unreadable or unsupported web files leave Jellyfin in control.</returns>
    [SuppressMessage(
        "Design",
        "CA1031:Do not catch general exception types",
        Justification = "Failed native webroot inspection must leave Jellyfin unchanged and allow a later compatibility check.")]
    public bool Allows(string webPath)
    {
        lock (this.gate)
        {
            string? root = null;
            try
            {
                root = Path.GetFullPath(webPath);
                var now = this.timeProvider.GetTimestamp();
                var elapsed = this.timeProvider.GetElapsedTime(this.checkedAt, now);
                if (this.checkedRoot == root && elapsed >= TimeSpan.Zero && elapsed < TimeSpan.FromSeconds(10))
                {
                    return this.supported;
                }

                this.checkedRoot = root;
                this.checkedAt = now;

                // Re-read on every timed check: an update can preserve file
                // size and timestamp while replacing a supported web bundle.
                var html = this.readFile(Path.Combine(root, "index.html"));
                var script = this.readFile(Path.Combine(root, "main.jellyfin.bundle.js"));
                var marker = script.IndexOf(VersionPrefix, StringComparison.Ordinal);
                var start = marker < 0 ? script.Length : marker + VersionPrefix.Length;
                var end = script.IndexOf("\",\"\\ncommit: \")", start, StringComparison.Ordinal);
                var version = marker >= 0 && end >= start ? script[start..end] : string.Empty;
                this.supported = IsSupportedVersion(version)
                    && script.IndexOf(VersionPrefix, start, StringComparison.Ordinal) < 0
                    && IndexReferencesBundle(html);
            }
            catch (Exception)
            {
                if (root is null)
                {
                    this.checkedRoot = null;
                }

                this.supported = false;
            }

            if (!this.supported && !this.warned)
            {
                this.warned = true;
                UnsupportedWebWarning(this.logger, null);
            }

            return this.supported;
        }
    }

    private static bool IsSupportedVersion(string version)
    {
        var span = version.AsSpan();
        if (span.Length < 6 || !span.StartsWith("12.", StringComparison.Ordinal))
        {
            return false;
        }

        if (span[3] is < '0' or > '4' || span[4] != '.')
        {
            return false;
        }

        var patch = span[5..];
        if (patch.Length > 1 && patch[0] == '0')
        {
            return false;
        }

        foreach (var ch in patch)
        {
            if (ch is < '0' or > '9')
            {
                return false;
            }
        }

        return true;
    }

    private static bool IndexReferencesBundle(string html)
    {
        var uncommented = Regex.Replace(html, "<!--.*?-->", string.Empty, RegexOptions.Singleline, IndexPatternTimeout);
        return Regex.IsMatch(
            uncommented,
            @"<script(?:\s+" + OtherScriptAttribute + ")*" + NativeScriptSource,
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant,
            IndexPatternTimeout);
    }
}
