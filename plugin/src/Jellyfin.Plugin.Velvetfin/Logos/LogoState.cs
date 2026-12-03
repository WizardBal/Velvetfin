// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Threading;

namespace Jellyfin.Plugin.Velvetfin.Logos;

/// <summary>
/// What the English logos task found for each title, kept in the server's data folder
/// (data/velvetfin/english-logos.json) so each title is only looked up again when its logo changes.
/// </summary>
public static class LogoState
{
    /// <summary>The logo is English (or has no language).</summary>
    public const string English = "english";

    /// <summary>The logo was swapped for an English one.</summary>
    public const string Replaced = "replaced";

    /// <summary>No English logo exists anywhere: Velvetfin shows the title as text.</summary>
    public const string Text = "text";

    /// <summary>Couldn't tell which language the logo is in; left alone.</summary>
    public const string Unknown = "unknown";

    /// <summary>Providers offered no logos; retry weekly.</summary>
    public const string NoOffers = "no-offers";

    /// <summary>A replacement failed; retry weekly.</summary>
    public const string Error = "error";

    private static readonly Lock Gate = new();
    private static Dictionary<Guid, LogoRecord>? cachedRecords;
    private static string? folderOverride;
    private static long revision;
    private static bool readFailed;
    private static (bool Exists, long Length, DateTime ModifiedUtc)? failedStamp;

    /// <summary>Gets a value indicating whether persisted state is readable and can be changed.</summary>
    public static bool IsReadable
    {
        get
        {
            lock (Gate)
            {
                Load();
                return !readFailed;
            }
        }
    }

    /// <summary>Gets a generation for invalidating filtered settings caches.</summary>
    public static long Revision
    {
        get
        {
            lock (Gate)
            {
                Load();
                return revision;
            }
        }
    }

    /// <summary>Gets or sets the folder used instead of the server's data folder (tests only).</summary>
    public static string? FolderOverride
    {
        get
        {
            return folderOverride;
        }

        set
        {
            lock (Gate)
            {
                folderOverride = value;
                cachedRecords = null;
                readFailed = false;
                failedStamp = null;
                revision++;
            }
        }
    }

    private static string FilePath
    {
        get
        {
            var folder = folderOverride
                ?? (Plugin.Instance is null ? null : Path.Combine(Plugin.Instance.Paths.DataPath, "velvetfin"));
            return folder is null ? string.Empty : Path.Combine(folder, "english-logos.json");
        }
    }

    /// <summary>
    /// Gets the titles (ids, no dashes) that have no English logo, so Velvetfin shows their name as text.
    /// </summary>
    /// <returns>The ids.</returns>
    public static IReadOnlyList<string> TextTitles()
    {
        lock (Gate)
        {
            return Load().Where(kv => kv.Value.Result == Text).Select(kv => kv.Key.ToString("N")).ToArray();
        }
    }

    /// <summary>
    /// Gets a copy of every record.
    /// </summary>
    /// <returns>Records by item id.</returns>
    public static Dictionary<Guid, LogoRecord> Snapshot()
    {
        lock (Gate)
        {
            return Load().ToDictionary(kv => kv.Key, kv => kv.Value.Copy());
        }
    }

    /// <summary>
    /// Replaces every record and saves them.
    /// </summary>
    /// <param name="records">Records by item id.</param>
    public static void Save(Dictionary<Guid, LogoRecord> records)
    {
        lock (Gate)
        {
            Load();
            if (readFailed)
            {
                throw new IOException("Velvetfin logo state could not be read; the original file is preserved: " + FilePath);
            }

            var next = records.ToDictionary(kv => kv.Key, kv => kv.Value.Copy());
            var path = FilePath;
            if (path.Length == 0)
            {
                cachedRecords = next;
                revision++;
                return;
            }

            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            var temp = path + ".tmp";
            using (var stream = new FileStream(temp, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                using (var writer = new StreamWriter(stream, new UTF8Encoding(false), leaveOpen: true))
                {
                    writer.Write(JsonSerializer.Serialize(next.ToDictionary(kv => kv.Key.ToString("N"), kv => kv.Value)));
                    writer.Flush();
                }

                stream.Flush(flushToDisk: true);
            }

            File.Move(temp, path, true);
            cachedRecords = next;
            revision++;
        }
    }

    [SuppressMessage(
        "Design",
        "CA1031:Do not catch general exception types",
        Justification = "An exception while reading or populating the legacy snapshot must discard the partial cache and mark it unreadable so Save cannot replace the original state until a successful read.")]
    private static Dictionary<Guid, LogoRecord> Load()
    {
        var path = FilePath;
        var recovering = false;
        if (cachedRecords is not null)
        {
            if (!readFailed)
            {
                return cachedRecords;
            }

            var currentStamp = ReadStamp(path);
            if (failedStamp.HasValue && currentStamp.HasValue && failedStamp.Value == currentStamp.Value)
            {
                return cachedRecords;
            }

            recovering = true;
            readFailed = false;
        }

        cachedRecords = new Dictionary<Guid, LogoRecord>();
        var readStamp = ReadStamp(path);
        if (!readStamp.HasValue)
        {
            readFailed = true;
            failedStamp = null;
            return cachedRecords;
        }

        try
        {
            if (path.Length > 0 && readStamp.Value.Exists)
            {
                var saved = JsonSerializer.Deserialize<Dictionary<string, LogoRecord>>(File.ReadAllText(path));
                if (saved is null)
                {
                    readFailed = true;
                }

                foreach (var (key, value) in saved ?? new Dictionary<string, LogoRecord>())
                {
                    if (Guid.TryParse(key, out var id) && value is not null
                        && value.Result is English or Replaced or Text or Unknown or NoOffers or Error)
                    {
                        cachedRecords[id] = value;
                    }
                    else
                    {
                        readFailed = true;
                    }
                }
            }
        }
        catch (Exception)
        {
            // Keep failed state unavailable until the file is repaired.
            cachedRecords = new Dictionary<Guid, LogoRecord>();
            readFailed = true;
        }

        failedStamp = readFailed ? readStamp : null;
        if (recovering && !readFailed)
        {
            revision++;
        }

        return cachedRecords;
    }

    private static (bool Exists, long Length, DateTime ModifiedUtc)? ReadStamp(string path)
    {
        if (path.Length == 0)
        {
            return (false, 0, DateTime.MinValue);
        }

        try
        {
            var attributes = File.GetAttributes(path);
            if ((attributes & FileAttributes.Directory) != 0)
            {
                return null;
            }

            var file = new FileInfo(path);
            return (true, file.Length, file.LastWriteTimeUtc);
        }
        catch (FileNotFoundException)
        {
            return (false, 0, DateTime.MinValue);
        }
        catch (DirectoryNotFoundException)
        {
            return (false, 0, DateTime.MinValue);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }
}
