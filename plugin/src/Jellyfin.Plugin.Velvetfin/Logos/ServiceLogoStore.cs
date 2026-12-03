// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Xml;
using System.Xml.Linq;

namespace Jellyfin.Plugin.Velvetfin.Logos;

/// <summary>
/// Stores admin-uploaded streaming service logos locally under Velvetfin's server data directory
/// with zero external network access.
/// </summary>
public static class ServiceLogoStore
{
    /// <summary>Maximum allowed logo size in bytes (512 KB).</summary>
    public const int MaxLogoBytes = 512 * 1024;

    /// <summary>Maximum number of distinct custom service logo keys stored in one folder.</summary>
    public const int MaxStoredLogos = 100;

    private const int MaxSvgDepth = 64;
    private const int MaxSvgElements = 2000;
    private const int MaxUseExpansions = 256;
    private const int MaxCachedEntries = 100;
    private const string SvgNamespace = "http://www.w3.org/2000/svg";
    private const string XlinkNamespace = "http://www.w3.org/1999/xlink";
    private const string XmlNamespace = "http://www.w3.org/XML/1998/namespace";
    private const string XhtmlNamespace = "http://www.w3.org/1999/xhtml";

    private static readonly ReaderWriterLockSlim Gate = new();
    private static readonly ConcurrentDictionary<string, CachedLogo> Cache = new(StringComparer.Ordinal);
    private static readonly UTF8Encoding Utf8Strict = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);
    private static readonly XmlReaderSettings SafeSvgReaderSettings = new()
    {
        DtdProcessing = DtdProcessing.Prohibit,
        XmlResolver = null,
        MaxCharactersFromEntities = 0,
    };

    private static readonly (string Extension, string ContentType)[] SupportedFormats =
    [
        (".png", "image/png"),
        (".webp", "image/webp"),
        (".jpg", "image/jpeg"),
        (".svg", "image/svg+xml"),
    ];

    private static readonly Dictionary<string, string> ExtensionToContentType = new(StringComparer.OrdinalIgnoreCase)
    {
        [".png"] = "image/png",
        [".webp"] = "image/webp",
        [".jpg"] = "image/jpeg",
        [".svg"] = "image/svg+xml",
    };

    private static readonly HashSet<string> AllowedSvgElements = new(StringComparer.OrdinalIgnoreCase)
    {
        "svg",
        "g",
        "defs",
        "symbol",
        "use",
        "title",
        "desc",
        "metadata",
        "path",
        "circle",
        "ellipse",
        "rect",
        "line",
        "polyline",
        "polygon",
        "text",
        "tspan",
        "textPath",
        "linearGradient",
        "radialGradient",
        "stop",
        "clipPath",
        "mask",
        "pattern",
        "filter",
        "feGaussianBlur",
        "feOffset",
        "feBlend",
        "feColorMatrix",
        "feComponentTransfer",
        "feFuncR",
        "feFuncG",
        "feFuncB",
        "feFuncA",
        "feComposite",
        "feFlood",
        "feMerge",
        "feMergeNode",
        "feDropShadow",
        "style",
    };

    private static readonly HashSet<string> LocalHrefElements = new(StringComparer.OrdinalIgnoreCase)
    {
        "use",
        "linearGradient",
        "radialGradient",
        "pattern",
        "textPath",
    };

    private static readonly string[] UnsafeSvgTokens =
    [
        "javascript:",
        "vbscript:",
        "data:",
        "http:",
        "https:",
        "//",
        "/\\",
        "expression(",
        "-moz-binding",
        "behavior:",
        "\\",
        "/*",
        "*/",
    ];

    private static string? folderOverride;

    /// <summary>Gets or sets the folder override used in isolated tests.</summary>
    internal static string? FolderOverride
    {
        get => Volatile.Read(ref folderOverride);
        set => Volatile.Write(ref folderOverride, value);
    }

    private static ReadOnlySpan<byte> PngSignature => [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

    /// <summary>
    /// Validates whether a service key may safely identify a local logo file.
    /// </summary>
    /// <param name="key">Candidate service identifier.</param>
    /// <returns><c>true</c> when <paramref name="key"/> is lowercase alphanumeric with safe separators.</returns>
    public static bool IsValidKey(string? key)
    {
        if (string.IsNullOrEmpty(key) || key.Length > 64 || !IsAsciiLowerOrDigit(key[0]))
        {
            return false;
        }

        for (var i = 1; i < key.Length; i++)
        {
            var ch = key[i];
            if (!IsAsciiLowerOrDigit(ch) && ch != '_' && ch != '-')
            {
                return false;
            }
        }

        return true;
    }

    /// <summary>
    /// Lists all valid local service logos currently stored in <paramref name="folder"/>.
    /// </summary>
    /// <param name="folder">Directory holding uploaded service logo files.</param>
    /// <returns>Map of service key to cache tag.</returns>
    public static SortedDictionary<string, string> List(string folder)
    {
        ArgumentException.ThrowIfNullOrEmpty(folder);
        var entries = new SortedDictionary<string, string>(StringComparer.Ordinal);
        Gate.EnterReadLock();
        try
        {
            if (!Directory.Exists(folder))
            {
                return entries;
            }

            foreach (var path in EnumerateValidLogoFiles(folder))
            {
                var key = Path.GetFileNameWithoutExtension(path);
                if (entries.ContainsKey(key))
                {
                    continue;
                }

                entries[key] = ReadCached(path).Tag;
            }
        }
        finally
        {
            Gate.ExitReadLock();
        }

        return entries;
    }

    /// <summary>
    /// Reads the stored logo asset for <paramref name="key"/> if present.
    /// </summary>
    /// <param name="folder">Directory holding uploaded service logo files.</param>
    /// <param name="key">Validated service key.</param>
    /// <param name="bytes">Logo bytes when found.</param>
    /// <param name="contentType">MIME content type when found.</param>
    /// <param name="tag">Content hash tag when found.</param>
    /// <returns><c>true</c> when a logo exists for <paramref name="key"/>; otherwise <c>false</c>.</returns>
    public static bool TryRead(string folder, string key, out byte[] bytes, out string contentType, out string tag)
    {
        ArgumentException.ThrowIfNullOrEmpty(folder);
        if (IsValidKey(key))
        {
            Gate.EnterReadLock();
            try
            {
                if (Directory.Exists(folder))
                {
                    var path = EnumerateMatchingLogoFiles(folder, key).FirstOrDefault();
                    if (path is not null)
                    {
                        var entry = ReadCached(path);
                        bytes = entry.Bytes;
                        contentType = entry.ContentType;
                        tag = entry.Tag;
                        return true;
                    }
                }
            }
            finally
            {
                Gate.ExitReadLock();
            }
        }

        bytes = Array.Empty<byte>();
        contentType = string.Empty;
        tag = string.Empty;
        return false;
    }

    /// <summary>
    /// Validates and atomically stores an uploaded logo file for <paramref name="key"/>.
    /// </summary>
    /// <param name="folder">Directory holding uploaded service logo files.</param>
    /// <param name="key">Validated service key.</param>
    /// <param name="bytes">Uploaded file bytes.</param>
    /// <param name="error">Plain-language rejection reason when the upload is invalid.</param>
    /// <returns>The short content hash tag when stored, or <c>null</c> if validation failed.</returns>
    public static string? Save(string folder, string key, byte[] bytes, out string error)
    {
        ArgumentNullException.ThrowIfNull(bytes);
        return Save(folder, key, bytes.AsSpan(), out error);
    }

    /// <summary>
    /// Validates and atomically stores an uploaded logo span for <paramref name="key"/>.
    /// </summary>
    /// <param name="folder">Directory holding uploaded service logo files.</param>
    /// <param name="key">Validated service key.</param>
    /// <param name="bytes">Uploaded file bytes.</param>
    /// <param name="error">Plain-language rejection reason when the upload is invalid.</param>
    /// <returns>The short content hash tag when stored, or <c>null</c> if validation failed.</returns>
    [SuppressMessage(
        "Security",
        "CA3003:Review code for file path injection vulnerabilities",
        Justification = "key is validated against ^[a-z0-9][a-z0-9_-]{0,63}$ before constructing the filename within folder.")]
    public static string? Save(string folder, string key, ReadOnlySpan<byte> bytes, out string error)
    {
        ArgumentException.ThrowIfNullOrEmpty(folder);
        if (!IsValidKey(key))
        {
            error = "Invalid service identifier.";
            return null;
        }

        if (!DetectFormat(bytes, out var extension, out _, out error))
        {
            return null;
        }

        var tag = ComputeTag(bytes);
        Gate.EnterWriteLock();
        try
        {
            Directory.CreateDirectory(folder);
            var existingKeys = EnumerateValidLogoFiles(folder)
                .Select(Path.GetFileNameWithoutExtension)
                .ToHashSet(StringComparer.Ordinal);
            if (!existingKeys.Contains(key) && existingKeys.Count >= MaxStoredLogos)
            {
                error = "Maximum number of custom service logos reached.";
                return null;
            }

            var target = Path.Combine(folder, key + extension);
            var temp = Path.Combine(folder, $"{key}{extension}.{Guid.NewGuid():N}.tmp");
            try
            {
                File.WriteAllBytes(temp, bytes);
                File.Move(temp, target, overwrite: true);
            }
            finally
            {
                if (File.Exists(temp))
                {
                    File.Delete(temp);
                }
            }

            Cache.TryRemove(Path.GetFullPath(target), out _);

            var nameComparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
            var targetName = Path.GetFileName(target);
            var staleFiles = EnumerateMatchingLogoFiles(folder, key)
                .Where(existing => !string.Equals(Path.GetFileName(existing), targetName, nameComparison))
                .ToArray();
            foreach (var existing in staleFiles)
            {
                File.Delete(existing);
                Cache.TryRemove(Path.GetFullPath(existing), out _);
            }
        }
        finally
        {
            Gate.ExitWriteLock();
        }

        return tag;
    }

    /// <summary>
    /// Removes any locally saved logo file for <paramref name="key"/>.
    /// </summary>
    /// <param name="folder">Directory holding uploaded service logo files.</param>
    /// <param name="key">Validated service key.</param>
    /// <returns><c>true</c> when at least one logo file was removed.</returns>
    public static bool Delete(string folder, string key)
    {
        ArgumentException.ThrowIfNullOrEmpty(folder);
        if (!IsValidKey(key))
        {
            return false;
        }

        var removed = false;
        Gate.EnterWriteLock();
        try
        {
            if (!Directory.Exists(folder))
            {
                return false;
            }

            foreach (var path in EnumerateMatchingLogoFiles(folder, key).ToArray())
            {
                File.Delete(path);
                Cache.TryRemove(Path.GetFullPath(path), out _);
                removed = true;
            }
        }
        finally
        {
            Gate.ExitWriteLock();
        }

        return removed;
    }

    private static CachedLogo ReadCached(string path)
    {
        var fullPath = Path.GetFullPath(path);
        var info = new FileInfo(fullPath);
        var length = info.Length;
        var lastWriteTicks = info.LastWriteTimeUtc.Ticks;
        if (Cache.TryGetValue(fullPath, out var cached)
            && cached.Length == length
            && cached.LastWriteTicksUtc == lastWriteTicks)
        {
            return cached;
        }

        var bytes = File.ReadAllBytes(fullPath);
        var entry = new CachedLogo(
            length,
            lastWriteTicks,
            ExtensionToContentType[Path.GetExtension(fullPath)],
            ComputeTag(bytes),
            bytes);
        if (Cache.Count >= MaxCachedEntries && !Cache.ContainsKey(fullPath))
        {
            Cache.Clear();
        }

        Cache[fullPath] = entry;
        return entry;
    }

    private static bool IsSafeStoredFile(string path)
    {
        var info = new FileInfo(path);
        return info.Exists
            && (info.Attributes & FileAttributes.ReparsePoint) == 0
            && info.Length > 0
            && info.Length <= MaxLogoBytes;
    }

    private static IEnumerable<string> EnumerateValidLogoFiles(string folder) =>
        Directory.EnumerateFiles(folder)
            .Where(path => ExtensionToContentType.ContainsKey(Path.GetExtension(path))
                && IsValidKey(Path.GetFileNameWithoutExtension(path))
                && IsSafeStoredFile(path))
            .OrderByDescending(File.GetLastWriteTimeUtc)
            .ThenBy(path => path, StringComparer.OrdinalIgnoreCase);

    private static IEnumerable<string> EnumerateMatchingLogoFiles(string folder, string key) =>
        EnumerateValidLogoFiles(folder)
            .Where(path => string.Equals(Path.GetFileNameWithoutExtension(path), key, StringComparison.Ordinal));

    private static string ComputeTag(ReadOnlySpan<byte> bytes) =>
        Convert.ToHexStringLower(SHA256.HashData(bytes).AsSpan(0, 6));

    private static bool DetectFormat(ReadOnlySpan<byte> bytes, out string extension, out string contentType, out string error)
    {
        if (bytes.IsEmpty)
        {
            extension = string.Empty;
            contentType = string.Empty;
            error = "Choose an image file to upload.";
            return false;
        }

        if (bytes.Length > MaxLogoBytes)
        {
            extension = string.Empty;
            contentType = string.Empty;
            error = "Logo file must be 512 KB or smaller.";
            return false;
        }

        if (bytes.Length >= 24 && bytes[..8].SequenceEqual(PngSignature) && bytes.Slice(12, 4).SequenceEqual("IHDR"u8))
        {
            extension = SupportedFormats[0].Extension;
            contentType = SupportedFormats[0].ContentType;
            error = string.Empty;
            return true;
        }

        if (bytes.Length >= 8 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF && bytes[3] >= 0xC0 && bytes[3] != 0xFF)
        {
            extension = SupportedFormats[2].Extension;
            contentType = SupportedFormats[2].ContentType;
            error = string.Empty;
            return true;
        }

        if (bytes.Length >= 16
            && bytes[..4].SequenceEqual("RIFF"u8)
            && bytes.Slice(8, 4).SequenceEqual("WEBP"u8)
            && (bytes.Slice(12, 4).SequenceEqual("VP8 "u8)
                || bytes.Slice(12, 4).SequenceEqual("VP8L"u8)
                || bytes.Slice(12, 4).SequenceEqual("VP8X"u8)))
        {
            extension = SupportedFormats[1].Extension;
            contentType = SupportedFormats[1].ContentType;
            error = string.Empty;
            return true;
        }

        return ValidateSvg(bytes, out extension, out contentType, out error);
    }

    private static bool ValidateSvg(ReadOnlySpan<byte> bytes, out string extension, out string contentType, out string error)
    {
        extension = string.Empty;
        contentType = string.Empty;
        if (bytes.Contains((byte)0))
        {
            error = "Unsupported image format. Upload a PNG, WebP, JPEG, or SVG file.";
            return false;
        }

        string text;
        try
        {
            text = Utf8Strict.GetString(bytes).TrimStart('\uFEFF').Trim();
        }
        catch (DecoderFallbackException)
        {
            error = "Unsupported image format. Upload a PNG, WebP, JPEG, or SVG file.";
            return false;
        }

        if (!text.StartsWith('<'))
        {
            error = "Unsupported image format. Upload a PNG, WebP, JPEG, or SVG file.";
            return false;
        }

        try
        {
            if (!PassesSvgReaderLimits(text))
            {
                error = "SVG files cannot contain scripts, event handlers, or external links.";
                return false;
            }

            using var reader = XmlReader.Create(new StringReader(text), SafeSvgReaderSettings);
            var doc = XDocument.Load(reader);
            if (doc.Root is not { } root
                || !string.Equals(root.Name.LocalName, "svg", StringComparison.OrdinalIgnoreCase)
                || !string.Equals(root.Name.NamespaceName, SvgNamespace, StringComparison.Ordinal))
            {
                error = "Unsupported image format. Upload a PNG, WebP, JPEG, or SVG file.";
                return false;
            }

            if (!HasOnlySafeSvgNodes(root))
            {
                error = "SVG files cannot contain scripts, event handlers, or external links.";
                return false;
            }
        }
        catch (XmlException)
        {
            error = "Unsupported image format. Upload a PNG, WebP, JPEG, or SVG file.";
            return false;
        }

        extension = SupportedFormats[3].Extension;
        contentType = SupportedFormats[3].ContentType;
        error = string.Empty;
        return true;
    }

    private static bool PassesSvgReaderLimits(string text)
    {
        using var reader = XmlReader.Create(new StringReader(text), SafeSvgReaderSettings);
        var elementCount = 0;
        while (reader.Read())
        {
            if (reader.Depth > MaxSvgDepth)
            {
                return false;
            }

            if (reader.NodeType == XmlNodeType.ProcessingInstruction)
            {
                return false;
            }

            if (reader.NodeType == XmlNodeType.Element && ++elementCount > MaxSvgElements)
            {
                return false;
            }
        }

        return true;
    }

    private static bool HasOnlySafeSvgNodes(XElement root)
    {
        var ids = new Dictionary<string, XElement>(StringComparer.Ordinal);
        var useElements = new List<XElement>();
        var stack = new Stack<XElement>();
        stack.Push(root);

        while (stack.Count > 0)
        {
            var element = stack.Pop();
            if (!string.Equals(element.Name.NamespaceName, SvgNamespace, StringComparison.Ordinal)
                || !AllowedSvgElements.Contains(element.Name.LocalName))
            {
                return false;
            }

            if (string.Equals(element.Name.LocalName, "metadata", StringComparison.OrdinalIgnoreCase))
            {
                if (!IsSafeMetadataSubtree(element))
                {
                    return false;
                }

                continue;
            }

            if (string.Equals(element.Name.LocalName, "style", StringComparison.OrdinalIgnoreCase)
                && (element.HasElements || !IsSafeCssText(element.Value)))
            {
                return false;
            }

            if (!HasOnlySafeAttributes(element))
            {
                return false;
            }

            var id = element.Attribute("id")?.Value;
            if (!string.IsNullOrEmpty(id))
            {
                ids.TryAdd(id, element);
            }

            if (string.Equals(element.Name.LocalName, "use", StringComparison.OrdinalIgnoreCase))
            {
                useElements.Add(element);
            }

            foreach (var child in element.Elements())
            {
                stack.Push(child);
            }
        }

        return HasSafeUseGraph(useElements, ids);
    }

    private static bool IsSafeMetadataSubtree(XElement metadata)
    {
        foreach (var node in metadata.Descendants())
        {
            var ns = node.Name.NamespaceName;
            if (string.Equals(ns, SvgNamespace, StringComparison.Ordinal)
                || string.Equals(ns, XhtmlNamespace, StringComparison.Ordinal)
                || string.Equals(node.Name.LocalName, "script", StringComparison.OrdinalIgnoreCase)
                || node.Attributes().Any(attr => !attr.IsNamespaceDeclaration
                    && attr.Name.LocalName.StartsWith("on", StringComparison.OrdinalIgnoreCase)))
            {
                return false;
            }
        }

        return true;
    }

    private static bool HasOnlySafeAttributes(XElement element)
    {
        foreach (var attr in element.Attributes())
        {
            if (attr.IsNamespaceDeclaration)
            {
                continue;
            }

            var local = attr.Name.LocalName;
            var ns = attr.Name.NamespaceName;
            if (local.StartsWith("on", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            if (!string.IsNullOrEmpty(ns)
                && !string.Equals(ns, XmlNamespace, StringComparison.Ordinal)
                && !(string.Equals(ns, XlinkNamespace, StringComparison.Ordinal)
                    && string.Equals(local, "href", StringComparison.OrdinalIgnoreCase)))
            {
                return false;
            }

            if (string.Equals(local, "href", StringComparison.OrdinalIgnoreCase))
            {
                if (!LocalHrefElements.Contains(element.Name.LocalName)
                    || !IsLocalFragment(attr.Value.Trim()))
                {
                    return false;
                }

                continue;
            }

            if (string.Equals(local, "style", StringComparison.OrdinalIgnoreCase))
            {
                if (!IsSafeCssText(attr.Value))
                {
                    return false;
                }

                continue;
            }

            if (HasUnsafeToken(attr.Value) || !HasOnlyLocalCssUrls(attr.Value))
            {
                return false;
            }
        }

        return true;
    }

    private static bool HasSafeUseGraph(List<XElement> useElements, Dictionary<string, XElement> ids)
    {
        var memo = new Dictionary<string, int>(StringComparer.Ordinal);
        var active = new HashSet<string>(StringComparer.Ordinal);
        var total = 0;

        foreach (var use in useElements)
        {
            var targetId = GetLocalUseTargetId(use);
            if (targetId is null || !ids.TryGetValue(targetId, out var target))
            {
                continue;
            }

            var expanded = CountExpandedNodes(targetId, target, ids, memo, active);
            if (expanded < 0)
            {
                return false;
            }

            total += expanded;
            if (total > MaxUseExpansions)
            {
                return false;
            }
        }

        return true;
    }

    private static int CountExpandedNodes(
        string id,
        XElement element,
        Dictionary<string, XElement> ids,
        Dictionary<string, int> memo,
        HashSet<string> active)
    {
        if (memo.TryGetValue(id, out var cached))
        {
            return cached;
        }

        if (!active.Add(id))
        {
            return -1;
        }

        var count = 1;
        foreach (var childUse in element.DescendantsAndSelf().Where(n => string.Equals(n.Name.LocalName, "use", StringComparison.OrdinalIgnoreCase)))
        {
            var targetId = GetLocalUseTargetId(childUse);
            if (targetId is null || !ids.TryGetValue(targetId, out var target))
            {
                continue;
            }

            var nested = CountExpandedNodes(targetId, target, ids, memo, active);
            if (nested < 0)
            {
                active.Remove(id);
                return -1;
            }

            count += nested;
            if (count > MaxUseExpansions)
            {
                active.Remove(id);
                return -1;
            }
        }

        active.Remove(id);
        memo[id] = count;
        return count;
    }

    private static string? GetLocalUseTargetId(XElement use)
    {
        var href = use.Attribute("href")?.Value ?? use.Attribute(XName.Get("href", XlinkNamespace))?.Value;
        var trimmed = href?.Trim();
        return trimmed is not null && trimmed.StartsWith('#') ? trimmed[1..] : null;
    }

    private static bool IsSafeCssText(string css) =>
        !css.Contains('@', StringComparison.Ordinal)
        && !HasUnsafeToken(css)
        && HasOnlyLocalCssUrls(css);

    private static bool HasOnlyLocalCssUrls(string value)
    {
        var index = 0;
        while ((index = value.IndexOf("url", index, StringComparison.OrdinalIgnoreCase)) >= 0)
        {
            var cursor = index + 3;
            while (cursor < value.Length && char.IsWhiteSpace(value[cursor]))
            {
                cursor++;
            }

            if (cursor >= value.Length || value[cursor] != '(')
            {
                index += 3;
                continue;
            }

            var close = value.IndexOf(')', cursor + 1);
            if (close < 0)
            {
                return false;
            }

            var inner = value[(cursor + 1)..close].Trim();
            if (inner.Length >= 2 && ((inner[0] == '"' && inner[^1] == '"') || (inner[0] == '\'' && inner[^1] == '\'')))
            {
                inner = inner[1..^1].Trim();
            }

            if (!IsLocalFragment(inner))
            {
                return false;
            }

            index = close + 1;
        }

        return true;
    }

    private static bool IsAsciiLowerOrDigit(char ch) =>
        (ch >= 'a' && ch <= 'z') || char.IsAsciiDigit(ch);

    private static bool IsLocalFragment(string value)
    {
        if (value.Length < 2 || value[0] != '#' || (!char.IsAsciiLetter(value[1]) && value[1] != '_'))
        {
            return false;
        }

        for (var i = 2; i < value.Length; i++)
        {
            var ch = value[i];
            if (!char.IsAsciiLetterOrDigit(ch) && ch != '_' && ch != '.' && ch != ':' && ch != '-')
            {
                return false;
            }
        }

        return true;
    }

    private static bool HasUnsafeToken(string value)
    {
        var compact = string.Concat(value.Where(ch => !char.IsWhiteSpace(ch) && !char.IsControl(ch)));
        return UnsafeSvgTokens.Any(token => compact.Contains(token, StringComparison.OrdinalIgnoreCase));
    }

    private sealed record CachedLogo(long Length, long LastWriteTicksUtc, string ContentType, string Tag, byte[] Bytes);
}
