// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Globalization;
using System.Linq;
using System.Text;
using Jellyfin.Plugin.Velvetfin.Configuration;

namespace Jellyfin.Plugin.Velvetfin.Web;

/// <summary>
/// Turns the dashboard settings into the Velvetfin theme stylesheet.
/// Mirrors the token maths in Velvetfin Studio so both produce the same CSS.
/// </summary>
public static class ThemeCssBuilder
{
    private const string InterStack = "\"Inter\", -apple-system, \"SF Pro Display\", \"Segoe UI\", Roboto, system-ui, sans-serif";
    private const string SystemStack = "-apple-system, \"SF Pro Display\", \"Segoe UI\", Roboto, Ubuntu, Cantarell, system-ui, sans-serif";

    private static readonly Dictionary<string, (int[] Bg, int[] Raised)> Backgrounds = new(StringComparer.OrdinalIgnoreCase)
    {
        ["graphite"] = (new[] { 11, 12, 15 }, new[] { 27, 28, 34 }),
        ["oled"] = (new[] { 0, 0, 0 }, new[] { 20, 20, 23 }),
        ["midnight"] = (new[] { 8, 12, 24 }, new[] { 22, 29, 48 }),
    };

    /// <summary>
    /// Builds the stylesheet.
    /// </summary>
    /// <param name="config">Settings.</param>
    /// <param name="core">The rules to append (theme-core.css or home.css).</param>
    /// <param name="includeFont">Whether to declare the bundled Inter font.</param>
    /// <returns>CSS text.</returns>
    public static string Build(PluginConfiguration config, string core, bool includeFont)
    {
        ArgumentNullException.ThrowIfNull(config);
        var sb = new StringBuilder();
        sb.Append("/* Velvetfin, generated from Dashboard > Plugins > Velvetfin. */\n");
        var useInter = includeFont && !string.Equals(config.Font, "system", StringComparison.OrdinalIgnoreCase);
        if (useInter)
        {
            sb.Append("@font-face {\n    font-family: \"Inter\";\n    font-style: normal;\n    font-weight: 100 900;\n    font-display: swap;\n");
            sb.Append("    src: url(\"inter.woff2\") format(\"woff2-variations\"), url(\"inter.woff2\") format(\"woff2\");\n}\n");
        }

        sb.Append(":root {\n");
        foreach (var (name, value) in Tokens(config))
        {
            sb.Append("    ").Append(name).Append(": ").Append(value).Append(";\n");
        }

        sb.Append("}\n\n");
        sb.Append(core);
        return sb.ToString();
    }

    /// <summary>
    /// Computes the CSS custom properties.
    /// </summary>
    /// <param name="config">Settings.</param>
    /// <returns>Name/value pairs.</returns>
    [SuppressMessage(
        "Major Code Smell",
        "S4456",
        Justification = "The public token iterator checks its argument on first enumeration. Preserve that failure timing for callers.")]
    public static IEnumerable<(string Name, string Value)> Tokens(PluginConfiguration config)
    {
        ArgumentNullException.ThrowIfNull(config);
        var accent = ParseHex(config.AccentColor) ?? new[] { 229, 9, 20 };
        var (bg, raised) = Backgrounds.TryGetValue(config.Background ?? string.Empty, out var preset) ? preset : Backgrounds["graphite"];
        var playBg = string.Equals(config.PlayButton, "accent", StringComparison.OrdinalIgnoreCase) ? accent : new[] { 245, 245, 247 };
        var playFg = ReadableOn(playBg, bg);
        var onAccent = ReadableOn(accent, bg);
        var inv = CultureInfo.InvariantCulture;

        yield return ("--mq-accent-rgb", Trip(accent));
        yield return ("--mq-accent-hover-rgb", Trip(Lighten(accent, 0.1)));
        yield return ("--mq-on-accent-rgb", Trip(onAccent));
        yield return ("--mq-focus-rgb", Trip(FocusOn(accent, bg, raised)));
        yield return ("--mq-accent-text-rgb", Trip(LiftOn(accent, bg, raised, 4.5)));
        yield return ("--mq-bg-rgb", Trip(bg));
        yield return ("--mq-raised-rgb", Trip(raised));
        yield return ("--mq-text-rgb", "245 245 247");
        yield return ("--mq-dim-rgb", "152 153 162");
        yield return ("--mq-play-bg-rgb", Trip(playBg));
        yield return ("--mq-play-fg-rgb", Trip(playFg));
        yield return ("--mq-radius", SettingsSchema.Clamp("cornerRadius", config.CornerRadius).ToString(inv) + "px");
        yield return ("--mq-blur", SettingsSchema.Clamp("glassBlur", config.GlassBlur).ToString(inv) + "px");
        yield return ("--mq-glass", (SettingsSchema.Clamp("glassOpacityPercent", config.GlassOpacityPercent) / 100.0).ToString("0.##", inv));
        yield return ("--mq-hover-scale", (SettingsSchema.Clamp("hoverScalePercent", config.HoverScalePercent) / 100.0).ToString("0.###", inv));
        yield return ("--mq-card-titles-idle", config.CardTitlesAlways ? "1" : "0");
        yield return ("--mq-hero-height", SettingsSchema.Clamp("detailsHeroHeight", config.DetailsHeroHeight).ToString(inv) + "vh");
        yield return ("--mq-backdrop-shade", (SettingsSchema.Clamp("backdropShadePercent", config.BackdropShadePercent) / 100.0).ToString("0.##", inv));
        yield return ("--mq-font", string.Equals(config.Font, "system", StringComparison.OrdinalIgnoreCase) ? SystemStack : InterStack);
    }

    /// <summary>Checks whether a value matches the saved accent color format.</summary>
    /// <param name="hex">The configured accent color.</param>
    /// <returns><c>true</c> for a leading <c>#</c> followed by exactly six ASCII hexadecimal digits.</returns>
    internal static bool IsAccentColor([NotNullWhen(true)] string? hex)
    {
        if (hex is not { Length: 7 } || hex[0] != '#')
        {
            return false;
        }

        foreach (var digit in hex.AsSpan(1))
        {
            if (!char.IsAsciiHexDigit(digit))
            {
                return false;
            }
        }

        return true;
    }

    private static int[]? ParseHex(string? hex)
    {
        if (!IsAccentColor(hex))
        {
            return null;
        }

        var n = int.Parse(hex.AsSpan(1), NumberStyles.HexNumber, CultureInfo.InvariantCulture);
        return new[] { (n >> 16) & 255, (n >> 8) & 255, n & 255 };
    }

    private static string Trip(int[] rgb) => string.Join(' ', rgb.Select(v => v.ToString(CultureInfo.InvariantCulture)));

    private static double Luminance(int[] rgb)
    {
        static double Channel(int v)
        {
            var c = v / 255.0;
            return c <= 0.03928 ? c / 12.92 : Math.Pow((c + 0.055) / 1.055, 2.4);
        }

        return (0.2126 * Channel(rgb[0])) + (0.7152 * Channel(rgb[1])) + (0.0722 * Channel(rgb[2]));
    }

    /// <summary>
    /// Picks white or the page background for text on a filled control, whichever has the higher
    /// WCAG contrast ratio against the fill (ties keep white).
    /// </summary>
    /// <param name="fill">The control's fill colour.</param>
    /// <param name="dark">The page background colour, used as the dark text colour.</param>
    /// <returns>The text colour.</returns>
    private static int[] ReadableOn(int[] fill, int[] dark)
    {
        var fillLuminance = Luminance(fill);
        return Contrast(fillLuminance, 1.0) >= Contrast(fillLuminance, Luminance(dark)) ? new[] { 255, 255, 255 } : dark;
    }

    private static double Contrast(double a, double b) => (Math.Max(a, b) + 0.05) / (Math.Min(a, b) + 0.05);

    private static int[] FocusOn(int[] accent, int[] background, int[] raised) => LiftOn(accent, background, raised, 3.0);

    // Keep a compliant accent; otherwise blend toward white in 1/255 steps.
    // Integer rounding matches liftOn in boot.js and velvetfin.js exactly, including half-channel boundaries.
    private static int[] LiftOn(int[] accent, int[] background, int[] raised, double ratio)
    {
        // Customize uses 94% raised glass. White behind it is the brightest
        // possible backing; ceiling channels also covers fractional compositing.
        var glass = raised.Select(channel => ((channel * 94) + (255 * 6) + 99) / 100).ToArray();
        var surfaces = new[] { Luminance(background), Luminance(raised), Luminance(glass) };
        for (var step = 0; step < 255; step++)
        {
            var color = accent.Select(channel => channel + ((((255 - channel) * step) + 127) / 255)).ToArray();
            var colorLuminance = Luminance(color);
            if (surfaces.All(surface => Contrast(colorLuminance, surface) >= ratio))
            {
                return color;
            }
        }

        return new[] { 255, 255, 255 };
    }

    private static int[] Lighten(int[] rgb, double amount)
    {
        var red = rgb[0];
        var green = rgb[1];
        var blue = rgb[2];
        var maxChannel = Math.Max(red, Math.Max(green, blue));
        var minChannel = Math.Min(red, Math.Min(green, blue));
        double r = red / 255.0, g = green / 255.0, b = blue / 255.0;
        double max = maxChannel / 255.0, min = minChannel / 255.0;
        double h = 0, s = 0, l = (max + min) / 2;
        if (maxChannel != minChannel)
        {
            var d = max - min;
            s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
            if (maxChannel == red)
            {
                h = ((g - b) / d) + (g < b ? 6 : 0);
            }
            else if (maxChannel == green)
            {
                h = ((b - r) / d) + 2;
            }
            else
            {
                h = ((r - g) / d) + 4;
            }

            h /= 6;
        }

        l = Math.Min(0.92, l + amount);
        if (s == 0)
        {
            var v = (int)Math.Round(l * 255);
            return new[] { v, v, v };
        }

        var q = l < 0.5 ? l * (1 + s) : l + s - (l * s);
        var p = (2 * l) - q;
        double F(double t)
        {
            if (t < 0)
            {
                t += 1;
            }

            if (t > 1)
            {
                t -= 1;
            }

            if (t < 1.0 / 6)
            {
                return p + ((q - p) * 6 * t);
            }

            if (t < 1.0 / 2)
            {
                return q;
            }

            if (t < 2.0 / 3)
            {
                return p + ((q - p) * ((2.0 / 3) - t) * 6);
            }

            return p;
        }

        return new[] { (int)Math.Round(F(h + (1.0 / 3)) * 255), (int)Math.Round(F(h) * 255), (int)Math.Round(F(h - (1.0 / 3)) * 255) };
    }
}
