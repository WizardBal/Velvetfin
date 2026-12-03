// SPDX-License-Identifier: GPL-3.0-only

using System;
using System.IO;
using System.Linq;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text.Json;
using System.Xml;
using System.Xml.Linq;
using MediaBrowser.Model.Serialization;

namespace Jellyfin.Plugin.Velvetfin.Configuration;

/// <summary>
/// Recovers interrupted in-place settings writes without replacing an existing
/// file's inode, ownership, or ACL. Assumes a trusted directory and writers
/// cooperating through the persistent lock. This is not power-loss protection.
/// </summary>
internal sealed class ConfigurationJournal
{
    private readonly string target;
    private readonly string journal;
    private readonly string lockPath;
    private readonly IXmlSerializer serializer;

    /// <summary>
    /// Initializes a new instance of the <see cref="ConfigurationJournal"/> class.
    /// </summary>
    /// <param name="target">Path to the live settings XML file.</param>
    /// <param name="serializer">Jellyfin's settings serializer.</param>
    internal ConfigurationJournal(string target, IXmlSerializer serializer)
    {
        this.target = Path.GetFullPath(target);
        this.journal = this.target + ".save-journal";
        this.lockPath = this.target + ".save-lock";
        this.serializer = serializer;
    }

    /// <summary>
    /// Sets a test-only observer that can pause an owned harness process at actual journal boundaries.
    /// </summary>
    /// <remarks>
    /// No UI, configuration, or server request can install an observer.
    /// The labels contain no settings values, and normal production saves leave the observer null.
    /// </remarks>
    internal Action<string>? BoundaryObserver { private get; set; }

    /// <summary>Reconciles any pending transaction under the journal lock.</summary>
    internal void Recover()
    {
        using var gate = this.Lock();
        this.RecoverLocked(rollback: false);
    }

    /// <summary>Commits the settings with a journal so an interrupted write can be recovered.</summary>
    /// <param name="configuration">Settings to write.</param>
    internal void Save(PluginConfiguration configuration)
    {
        // A serializer failure must happen before either the journal or live
        // file is changed. Read back the exact bytes that will be committed.
        using var serialized = new MemoryStream();
        this.serializer.SerializeToStream(configuration, serialized);
        var intended = serialized.ToArray();
        this.Validate(intended);

        using var gate = this.Lock();
        this.RecoverLocked(rollback: false);
        var prior = this.ReadTarget();
        if (prior is not null)
        {
            this.Validate(prior);
        }

        this.Prepare(prior, intended);
        this.BoundaryObserver?.Invoke("prepared");
        try
        {
            this.WriteTarget(intended, prior is null);
            if (!this.ReadTarget()!.SequenceEqual(intended))
            {
                throw new IOException("Saved Velvetfin settings did not match the prepared transaction");
            }
        }
        catch (Exception saveError)
        {
            // Keep the immutable journal throughout rollback, including across
            // a second interruption. Never turn a rollback failure into success.
            try
            {
                this.RecoverLocked(rollback: true);
            }
            catch (Exception recoveryError)
            {
                throw new AggregateException("Settings save and rollback failed; the recovery journal is retained", saveError, recoveryError);
            }

            throw;
        }

        // The flushed, verified intended file is the commit. Cleanup is not a
        // second commit: if deletion fails, the next recovery recognizes its
        // exact hash. Never report failure after a successful commit solely
        // because a harmless completed journal could not be removed.
        try
        {
            File.Delete(this.journal);
        }
        catch (IOException)
        {
            return;
        }
        catch (UnauthorizedAccessException)
        {
            return;
        }
    }

    private static void WritePrivate(string path, byte[] bytes)
    {
        using var output = CreatePrivate(path);
        output.Write(bytes);
        output.Flush(flushToDisk: true);
    }

    private static FileStream CreatePrivate(string path)
    {
        if (OperatingSystem.IsWindows())
        {
            // Supply the protected DACL to CreateFile itself. Applying an
            // unmodified descriptor read from another file can persist nothing,
            // and inheriting the directory DACL even briefly can expose data.
            using var identity = WindowsIdentity.GetCurrent();
            var owner = identity.User ?? throw new IOException("The settings writer has no Windows security identifier");
            var security = new FileSecurity();
            security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
            security.AddAccessRule(new FileSystemAccessRule(owner, FileSystemRights.FullControl, AccessControlType.Allow));
            return new FileInfo(path).Create(FileMode.CreateNew, FileSystemRights.FullControl, FileShare.None, 4096, FileOptions.None, security);
        }

        // POSIX creation permissions apply before any settings bytes exist.
        return new FileStream(path, Options(FileMode.CreateNew));
    }

    private static FileStreamOptions Options(FileMode mode)
    {
        var options = new FileStreamOptions { Mode = mode, Access = FileAccess.ReadWrite, Share = FileShare.None };
        if (!OperatingSystem.IsWindows() && mode != FileMode.Open)
        {
            options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        }

        return options;
    }

    private static bool EnsureRegularPath(string path)
    {
        try
        {
            var attributes = File.GetAttributes(path);
            if ((attributes & (FileAttributes.ReparsePoint | FileAttributes.Directory)) != 0)
            {
                throw new IOException("A Velvetfin settings transaction path is a link or directory: " + path);
            }

            return true;
        }
        catch (FileNotFoundException)
        {
            return false;
        }
        catch (DirectoryNotFoundException)
        {
            return false;
        }
    }

    private static bool IsValid(byte[] bytes)
    {
        // A future or otherwise unfamiliar but well-formed XML configuration
        // is also an external change, never permission to overwrite it.
        try
        {
            using var input = new MemoryStream(bytes, writable: false);
            using var reader = XmlReader.Create(input, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null });
            return XDocument.Load(reader).Root is not null;
        }
        catch (XmlException)
        {
            return false;
        }
    }

    private static string Hash(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    private FileStream Lock()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(this.target)!);
        EnsureRegularPath(this.lockPath);

        // Do not unlink this file: replacing/unlinking a lock file can let two
        // processes hold locks on different inodes at the same path.
        return new FileStream(this.lockPath, Options(FileMode.OpenOrCreate));
    }

    private void Prepare(byte[]? prior, byte[] intended)
    {
        var record = new Journal
        {
            Version = 1,
            Target = this.target,
            Prior = prior,
            PriorHash = prior is null ? null : Hash(prior),
            Intended = intended,
            IntendedHash = Hash(intended),
        };
        var temporary = this.journal + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            WritePrivate(temporary, JsonSerializer.SerializeToUtf8Bytes(record));

            // Only publication of a complete flushed journal permits mutation.
            // A process crash before this move leaves the live file untouched;
            // abandoned .tmp files are never treated as recovery records.
            File.Move(temporary, this.journal, overwrite: false);
        }
        finally
        {
            if (File.Exists(temporary))
            {
                File.Delete(temporary);
            }
        }
    }

    private void RecoverLocked(bool rollback)
    {
        if (!EnsureRegularPath(this.journal))
        {
            return;
        }

        var record = JsonSerializer.Deserialize<Journal>(File.ReadAllBytes(this.journal))
            ?? throw new InvalidDataException("The Velvetfin settings journal is empty");
        var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        if (record.Version != 1 || !string.Equals(record.Target, this.target, comparison)
            || record.Intended is null || record.IntendedHash != Hash(record.Intended)
            || (record.Prior is null ? record.PriorHash is not null : record.PriorHash != Hash(record.Prior)))
        {
            throw new InvalidDataException("The Velvetfin settings journal identity or byte hashes are invalid");
        }

        this.Validate(record.Intended);
        if (record.Prior is not null)
        {
            this.Validate(record.Prior);
        }

        var current = this.ReadTarget();
        var isIntended = current is not null && Hash(current) == record.IntendedHash;
        var isPrior = current is null ? record.Prior is null : record.Prior is not null && Hash(current) == record.PriorHash;
        if (isPrior || (isIntended && !rollback))
        {
            File.Delete(this.journal);
            return;
        }

        if (!isIntended && current is not null && IsValid(current))
        {
            throw new InvalidDataException("A different valid settings file exists; the pending transaction is retained for manual reconciliation");
        }

        if (current is null && record.Prior is not null)
        {
            throw new InvalidDataException("The settings file is missing; its original inode metadata cannot be safely restored automatically");
        }

        // Keep damaged bytes for diagnosis before modifying them. Each snapshot
        // is exclusive and never used as an authority for later recovery.
        if (current is not null && !isIntended)
        {
            WritePrivate(this.journal + ".damaged-" + Guid.NewGuid().ToString("N") + ".xml", current);
        }

        if (record.Prior is null)
        {
            // The interrupted transaction created a new file; there was no
            // earlier inode or configuration to restore. No third valid file
            // reaches this branch.
            if (current is not null)
            {
                File.Delete(this.target);
            }
        }
        else
        {
            this.WriteTarget(record.Prior, create: false, recovering: true);
            if (!this.ReadTarget()!.SequenceEqual(record.Prior))
            {
                throw new IOException("Restored settings do not match the verified previous bytes");
            }
        }

        File.Delete(this.journal);
    }

    private byte[]? ReadTarget()
    {
        if (!EnsureRegularPath(this.target))
        {
            return null;
        }

        return File.ReadAllBytes(this.target);
    }

    private void WriteTarget(byte[] bytes, bool create, bool recovering = false)
    {
        EnsureRegularPath(this.target);

        // Open, rather than Create, retains an existing file's inode and ACL.
        // The persistent lock covers the read/prepare/write/recovery sequence.
        using var output = new FileStream(this.target, Options(create ? FileMode.CreateNew : FileMode.Open));
        output.SetLength(0);
        var prefix = recovering ? "recovery-" : string.Empty;
        this.BoundaryObserver?.Invoke(prefix + "truncated");
        if (this.BoundaryObserver is not null)
        {
            // Only an explicitly installed test observer requests the partial
            // write boundary; production retains the single write/flush path.
            var half = bytes.Length / 2;
            output.Write(bytes.AsSpan(0, half));
            output.Flush(flushToDisk: true);
            this.BoundaryObserver.Invoke(prefix + "partial");
            output.Write(bytes.AsSpan(half));
        }
        else
        {
            output.Write(bytes);
        }

        output.Flush(flushToDisk: true);
        this.BoundaryObserver?.Invoke(prefix + "flushed");
    }

    private void Validate(byte[] bytes)
    {
        if (this.serializer.DeserializeFromBytes(typeof(PluginConfiguration), bytes) is not PluginConfiguration config
            || config.ConfigVersion > PluginConfiguration.CurrentVersion)
        {
            throw new InvalidDataException("The settings transaction contains an unsupported configuration");
        }
    }

    private sealed class Journal
    {
        public Journal()
        {
        }

        public int Version { get; set; }
        public string? Target { get; set; }
        public byte[]? Prior { get; set; }
        public string? PriorHash { get; set; }
        public byte[]? Intended { get; set; }
        public string? IntendedHash { get; set; }
    }
}
