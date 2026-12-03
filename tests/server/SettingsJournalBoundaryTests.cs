using System.Security.AccessControl;
using System.Security.Principal;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class SettingsJournalBoundaryTests
{
    [Fact(DisplayName = "settings journal reconciles the prepared boundary before lazy loading")]
    public void PreparedRecoveryRestoresPriorSettings() => AssertReconciles(Boundary.Prepared);

    [Fact(DisplayName = "settings journal reconciles the truncated boundary before lazy loading")]
    public void TruncatedRecoveryRestoresPriorSettings() => AssertReconciles(Boundary.Truncated);

    [Fact(DisplayName = "settings journal reconciles the partial boundary before lazy loading")]
    public void PartialRecoveryRestoresPriorSettings() => AssertReconciles(Boundary.Partial);

    [Fact(DisplayName = "settings journal reconciles the complete boundary before lazy loading")]
    public void CompleteRecoveryRetainsIntendedSettings() => AssertReconciles(Boundary.Complete);

    [Fact(DisplayName = "an interrupted follow-up save retains the previous committed settings")]
    public void FollowUpSaveRetainsThePreviousCommitOnInterruption()
    {
        using var scratch = new ServerTestDirectory("settings-journal-follow-up");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        Stage(fixture, Boundary.Complete);

        // Leave the first save's cleanup pending, then stop the next save before it writes.
        var interruption = new IOException("Interrupted the follow-up save after preparation");
        var next = new PluginConfiguration { ConfigVersion = 4, HeroTag = "follow-up" };
        var error = Assert.Throws<IOException>(() => fixture.SaveWithObserver(next, phase =>
        {
            if (phase == "prepared")
            {
                throw interruption;
            }
        }));

        Assert.Same(interruption, error);
        AssertRestored(fixture, Boundary.Complete);
        Assert.False(File.Exists(fixture.Journal));
    }

    [Fact(DisplayName = "settings journal reconciles the repeat-recovery boundary before lazy loading")]
    public void RepeatedRecoveryRestoresPriorSettings() => AssertReconciles(Boundary.RepeatRecovery);

    [Fact(DisplayName = "settings prepared clears only the reconciled journal")]
    public void PreparedRecoveryClearsOnlyItsJournal() => AssertClearsJournal(Boundary.Prepared);

    [Fact(DisplayName = "settings truncated clears only the reconciled journal")]
    public void TruncatedRecoveryClearsOnlyItsJournal() => AssertClearsJournal(Boundary.Truncated);

    [Fact(DisplayName = "settings partial clears only the reconciled journal")]
    public void PartialRecoveryClearsOnlyItsJournal() => AssertClearsJournal(Boundary.Partial);

    [Fact(DisplayName = "settings complete clears only the reconciled journal")]
    public void CompleteRecoveryClearsOnlyItsJournal() => AssertClearsJournal(Boundary.Complete);

    [Fact(DisplayName = "settings repeat-recovery clears only the reconciled journal")]
    public void RepeatedRecoveryClearsOnlyItsJournal() => AssertClearsJournal(Boundary.RepeatRecovery);

    [Fact(DisplayName = "settings truncated preserves the damaged bytes before restoring")]
    public void TruncatedRecoveryPreservesExactDamagedBytes() => AssertPreservesDamage(Boundary.Truncated);

    [Fact(DisplayName = "settings partial preserves the damaged bytes before restoring")]
    public void PartialRecoveryPreservesExactDamagedBytes() => AssertPreservesDamage(Boundary.Partial);

    [Fact(DisplayName = "settings repeat-recovery preserves the damaged bytes before restoring")]
    public void RepeatedRecoveryPreservesBothDamagedVersions() => AssertPreservesDamage(Boundary.RepeatRecovery);

    [JournalPermissionsFact("prepared")]
    public void PreparedRecoveryRetainsPermissions() => AssertRetainsPermissions(Boundary.Prepared);

    [JournalPermissionsFact("truncated")]
    public void TruncatedRecoveryRetainsPermissions() => AssertRetainsPermissions(Boundary.Truncated);

    [JournalPermissionsFact("partial")]
    public void PartialRecoveryRetainsPermissions() => AssertRetainsPermissions(Boundary.Partial);

    [JournalPermissionsFact("complete")]
    public void CompleteRecoveryRetainsPermissions() => AssertRetainsPermissions(Boundary.Complete);

    [JournalPermissionsFact("repeat-recovery")]
    public void RepeatedRecoveryRetainsPermissions() => AssertRetainsPermissions(Boundary.RepeatRecovery);

    [Fact(DisplayName = "settings repeat recovery retains the original immutable journal")]
    public void InterruptedRollbackRetainsTheOriginalImmutableJournal()
    {
        using var scratch = new ServerTestDirectory("settings-journal-interrupted-rollback");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);

        Stage(fixture, Boundary.RepeatRecovery);

        AssertRestored(fixture, Boundary.RepeatRecovery);
        Assert.False(File.Exists(fixture.Journal));
    }

    private static void AssertReconciles(Boundary boundary)
    {
        using var scratch = new ServerTestDirectory("settings-journal-reconcile");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);

        Stage(fixture, boundary);

        AssertRestored(fixture, boundary);
    }

    private static void AssertClearsJournal(Boundary boundary)
    {
        using var scratch = new ServerTestDirectory("settings-journal-cleanup");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var unrelated = fixture.Journal + ".unrelated.tmp";
        var unrelatedBytes = "unrelated staging file"u8.ToArray();
        File.WriteAllBytes(unrelated, unrelatedBytes);
        Stage(fixture, boundary);

        AssertRestored(fixture, boundary);

        Assert.False(File.Exists(fixture.Journal));
        Assert.True(File.Exists(unrelated));
        Assert.Equal(unrelatedBytes, File.ReadAllBytes(unrelated));
    }

    private static void AssertPreservesDamage(Boundary boundary)
    {
        using var scratch = new ServerTestDirectory("settings-journal-damage");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var staged = Stage(fixture, boundary);
        Assert.NotNull(staged.Damage);

        AssertRestored(fixture, boundary);

        var snapshots = DamagedSnapshots(fixture);
        if (staged.EarlierSnapshot is { } earlier)
        {
            Assert.Equal(2, snapshots.Length);
            Assert.Contains(earlier, snapshots);
            Assert.Equal(InitialRollbackDamage(fixture), File.ReadAllBytes(earlier));
            snapshots = snapshots.Where(path => path != earlier).ToArray();
        }

        Assert.Equal(staged.Damage, File.ReadAllBytes(Assert.Single(snapshots)));
    }

    private static void AssertRetainsPermissions(Boundary boundary)
    {
        using var scratch = new ServerTestDirectory("settings-journal-permissions");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        if (OperatingSystem.IsWindows())
        {
            using var identity = WindowsIdentity.GetCurrent();
            var owner = Assert.IsType<SecurityIdentifier>(identity.User);
            var target = new FileInfo(fixture.Target);
            var security = new FileSecurity();
            security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
            security.AddAccessRule(new FileSystemAccessRule(owner, FileSystemRights.FullControl, AccessControlType.Allow));
            target.SetAccessControl(security);
            var original = target.GetAccessControl(AccessControlSections.Access);
            Assert.True(original.AreAccessRulesProtected);
            var expected = original.GetSecurityDescriptorBinaryForm();

            Stage(fixture, boundary);
            AssertRestored(fixture, boundary);

            Assert.Equal(expected, target.GetAccessControl(AccessControlSections.Access).GetSecurityDescriptorBinaryForm());
        }
        else
        {
            const UnixFileMode mode = UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.GroupRead;
            File.SetUnixFileMode(fixture.Target, mode);
            Assert.Equal(mode, File.GetUnixFileMode(fixture.Target));

            Stage(fixture, boundary);
            AssertRestored(fixture, boundary);

            Assert.Equal(mode, File.GetUnixFileMode(fixture.Target));
        }
    }

    private static StagedBoundary Stage(JournalFixture fixture, Boundary boundary)
    {
        fixture.Prepare(fixture.Prior);
        Assert.True(File.Exists(fixture.Journal));
        if (boundary == Boundary.RepeatRecovery)
        {
            return InterruptRollback(fixture);
        }

        byte[]? target = boundary switch
        {
            Boundary.Truncated => [],
            Boundary.Partial => fixture.Intended[..(fixture.Intended.Length / 2)],
            Boundary.Complete => fixture.Intended,
            _ => null,
        };
        if (target is not null)
        {
            File.WriteAllBytes(fixture.Target, target);
        }

        return new StagedBoundary(target, null);
    }

    private static StagedBoundary InterruptRollback(JournalFixture fixture)
    {
        var prepared = File.ReadAllBytes(fixture.Journal);
        var initialDamage = InitialRollbackDamage(fixture);
        File.WriteAllBytes(fixture.Target, initialDamage);
        var error = new IOException("Interrupted rollback at the partial restore");
        byte[]? observedJournal = null;
        var phases = new List<string>();

        var actual = Assert.Throws<IOException>(() => fixture.RecoverWithObserver(phase =>
        {
            phases.Add(phase);
            if (phase == "recovery-partial")
            {
                observedJournal = File.ReadAllBytes(fixture.Journal);
                throw error;
            }
        }));

        Assert.Same(error, actual);
        Assert.Equal(new[] { "recovery-truncated", "recovery-partial" }, phases);
        Assert.Equal(prepared, observedJournal);
        Assert.Equal(prepared, File.ReadAllBytes(fixture.Journal));
        var partial = fixture.Prior[..(fixture.Prior.Length / 2)];
        Assert.Equal(partial, File.ReadAllBytes(fixture.Target));
        var snapshot = Assert.Single(DamagedSnapshots(fixture));
        Assert.Equal(initialDamage, File.ReadAllBytes(snapshot));
        return new StagedBoundary(partial, snapshot);
    }

    private static void AssertRestored(JournalFixture fixture, Boundary boundary)
    {
        var plugin = new Plugin(fixture.Paths, fixture.Xml);
        var committed = boundary == Boundary.Complete;
        Assert.True(plugin.ConfigurationAvailable);
        Assert.Equal(committed ? "intended" : "previous", plugin.Configuration.HeroTag);
        Assert.Equal(committed ? fixture.Intended : fixture.Prior, File.ReadAllBytes(fixture.Target));
    }

    private static byte[] InitialRollbackDamage(JournalFixture fixture) => fixture.Intended[..40];

    private static string[] DamagedSnapshots(JournalFixture fixture) =>
        Directory.GetFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.damaged-*.xml");

    private sealed record StagedBoundary(byte[]? Damage, string? EarlierSnapshot);

    private enum Boundary
    {
        Prepared,
        Truncated,
        Partial,
        Complete,
        RepeatRecovery,
    }

    [AttributeUsage(AttributeTargets.Method)]
    public sealed class JournalPermissionsFactAttribute : FactAttribute
    {
        public JournalPermissionsFactAttribute(string boundary)
        {
            this.DisplayName = OperatingSystem.IsWindows()
                ? $"settings {boundary} retains the existing Windows DACL"
                : $"settings {boundary} retains existing Unix mode bits";
        }
    }
}
