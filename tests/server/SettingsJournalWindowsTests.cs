using System.Reflection;
using System.Runtime.Versioning;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text.Json;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Xunit;

namespace Velvetfin.Tests;

[SupportedOSPlatform("windows")]
[Collection(PluginStateCollection.Name)]
public sealed class SettingsJournalWindowsTests
{
    [Fact(DisplayName = "a committed save remains successful when a reader prevents journal cleanup")]
    public void HeldReaderCleanupKeepsCommitPublished() => AssertCommitSurvivesCleanupFailure(CleanupObstruction.Reader, restart: false);

    [Fact(DisplayName = "restart recognizes a committed journal and cleans it after the reader releases it")]
    public void RestartCleansJournalAfterReaderReleasesIt() => AssertCommitSurvivesCleanupFailure(CleanupObstruction.Reader, restart: true);

    [Fact(DisplayName = "M-8 read-only completed journal cleanup preserves and publishes the committed settings")]
    public void ReadOnlyCleanupKeepsCommitPublished() => AssertCommitSurvivesCleanupFailure(CleanupObstruction.ReadOnly, restart: false);

    [Fact(DisplayName = "M-8 restart recognizes the exact committed settings and removes the formerly read-only journal")]
    public void RestartCleansFormerlyReadOnlyJournal() => AssertCommitSurvivesCleanupFailure(CleanupObstruction.ReadOnly, restart: true);

    [Fact(DisplayName = "Windows privacy control confirms an ordinary file inherits the broad directory grant")]
    public void OrdinaryFileInheritsBroadDirectoryGrant()
    {
        using var scratch = new ServerTestDirectory("settings-journal-windows-inheritance");
        var privacy = new PrivacyFixture(new JournalFixture(scratch.Folder.FullName));
        var ordinary = new FileInfo(Path.Combine(privacy.Fixture.Paths.PluginConfigurationsPath, "broad-control"));
        File.WriteAllBytes(ordinary.FullName, "ordinary neighboring file"u8.ToArray());

        var security = ordinary.GetAccessControl(AccessControlSections.Access);

        Assert.False(security.AreAccessRulesProtected);
        Assert.Contains(Rules(security), rule => rule.IdentityReference.Equals(privacy.Everyone) && rule.IsInherited
            && rule.AccessControlType == AccessControlType.Allow
            && (rule.FileSystemRights & FileSystemRights.ReadAndExecute) == FileSystemRights.ReadAndExecute);
    }

    [Fact(DisplayName = "Windows auxiliary creation installs its protected DACL before sensitive bytes exist")]
    public void AuxiliaryFileIsPrivateBeforeWritingBytes()
    {
        using var scratch = new ServerTestDirectory("settings-journal-windows-private-create");
        var privacy = new PrivacyFixture(new JournalFixture(scratch.Folder.FullName));
        var auxiliary = Path.Combine(privacy.Fixture.Paths.PluginConfigurationsPath, "private-before-bytes");
        var method = JournalFixture.StoreType.GetMethod("CreatePrivate", BindingFlags.NonPublic | BindingFlags.Static)
            ?? throw new InvalidOperationException("The settings journal private file creator was not found.");
        var create = method.CreateDelegate<Func<string, FileStream>>();

        using var stream = create(auxiliary);

        Assert.Equal(0L, stream.Length);
        privacy.AssertPrivate(stream.GetAccessControl());
    }

    [Fact(DisplayName = "Windows settings journal does not inherit a broader directory DACL")]
    public void PreparedJournalDoesNotInheritBroadDirectoryGrant()
    {
        using var scratch = new ServerTestDirectory("settings-journal-windows-private-journal");
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var privacy = new PrivacyFixture(fixture);

        fixture.Prepare(fixture.Prior);

        privacy.AssertPrivate(new FileInfo(fixture.Journal).GetAccessControl(AccessControlSections.Access));
        AssertJournalBytes(fixture.Prior, fixture.Intended, File.ReadAllBytes(fixture.Journal));
        Assert.Equal(fixture.Prior, File.ReadAllBytes(fixture.Target));
        Assert.Empty(Directory.EnumerateFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.*.tmp"));
    }

    [Fact(DisplayName = "Windows damaged snapshot remains private and recovery retains the restrictive target DACL")]
    public void DamagedSnapshotAndRestoredTargetRetainPrivateAccess()
    {
        using var scratch = new ServerTestDirectory("settings-journal-windows-private-recovery");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var privacy = new PrivacyFixture(fixture);
        var target = new FileInfo(fixture.Target);
        var originalAccess = target.GetAccessControl(AccessControlSections.Access);
        privacy.AssertPrivate(originalAccess);
        var lockPath = fixture.Target + ".save-lock";
        var lockMarker = "existing lock contents"u8.ToArray();
        File.WriteAllBytes(lockPath, lockMarker);
        fixture.Prepare(fixture.Prior);
        var damage = fixture.Intended[..40];
        File.WriteAllBytes(fixture.Target, damage);

        var recovered = new Plugin(fixture.Paths, fixture.Xml);

        Assert.True(recovered.ConfigurationAvailable);
        Assert.Equal("previous", recovered.Configuration.HeroTag);
        Assert.Equal(fixture.Prior, File.ReadAllBytes(fixture.Target));
        Assert.Equal(originalAccess.GetSecurityDescriptorBinaryForm(),
            target.GetAccessControl(AccessControlSections.Access).GetSecurityDescriptorBinaryForm());
        Assert.Equal(lockMarker, File.ReadAllBytes(lockPath));
        Assert.False(File.Exists(fixture.Journal));
        var snapshot = Assert.Single(Directory.EnumerateFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.damaged-*.xml"));
        Assert.Equal(damage, File.ReadAllBytes(snapshot));
        privacy.AssertPrivate(new FileInfo(snapshot).GetAccessControl(AccessControlSections.Access));
    }

    private static void AssertCommitSurvivesCleanupFailure(CleanupObstruction obstruction, bool restart)
    {
        using var scratch = new ServerTestDirectory("settings-journal-windows-cleanup");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);
        var plugin = new Plugin(fixture.Paths, fixture.Xml);
        var tag = obstruction == CleanupObstruction.Reader ? "committed-before-cleanup" : "committed-with-read-only-journal";
        var update = new PluginConfiguration { HeroTag = tag, AccentColor = "#123456" };
        var expected = fixture.Serialize(update);
        var lockPath = fixture.Target + ".save-lock";
        var lockMarker = "persistent lock contents"u8.ToArray();
        Assert.True(File.Exists(lockPath));
        File.WriteAllBytes(lockPath, lockMarker);
        var publications = new List<(object? Sender, object? Configuration, PluginConfiguration Current, byte[] Bytes)>();
        plugin.ConfigurationChanged += (sender, configuration) =>
            publications.Add((sender, configuration, plugin.Configuration, File.ReadAllBytes(fixture.Target)));
        FileStream? reader = null;
        FileAttributes? originalAttributes = null;
        byte[]? prepared = null;
        var setObserver = JournalFixture.BindPluginObserver(plugin);
        setObserver(phase =>
        {
            if (phase != "prepared")
            {
                return;
            }

            prepared = File.ReadAllBytes(fixture.Journal);
            if (obstruction == CleanupObstruction.Reader)
            {
                reader = new FileStream(fixture.Journal, FileMode.Open, FileAccess.Read, FileShare.Read);
            }
            else
            {
                var attributes = File.GetAttributes(fixture.Journal);
                originalAttributes = attributes;
                File.SetAttributes(fixture.Journal, attributes | FileAttributes.ReadOnly);
            }
        });

        try
        {
            Assert.Null(Record.Exception(() => plugin.UpdateConfiguration(update)));

            Assert.NotNull(prepared);
            AssertJournalBytes(fixture.Prior, expected, prepared);
            Assert.Equal(prepared, File.ReadAllBytes(fixture.Journal));
            if (obstruction == CleanupObstruction.Reader)
            {
                Assert.NotNull(reader);
                Assert.ThrowsAny<IOException>(() => File.Delete(fixture.Journal));
            }
            else
            {
                Assert.NotNull(originalAttributes);
                Assert.True((File.GetAttributes(fixture.Journal) & FileAttributes.ReadOnly) != 0);
                Assert.Throws<UnauthorizedAccessException>(() => File.Delete(fixture.Journal));
            }

            Assert.True(plugin.ConfigurationAvailable);
            Assert.Same(update, plugin.Configuration);
            var publication = Assert.Single(publications);
            Assert.Same(plugin, publication.Sender);
            Assert.Same(update, publication.Configuration);
            Assert.Same(update, publication.Current);
            Assert.Equal(expected, publication.Bytes);
            Assert.Equal(expected, File.ReadAllBytes(fixture.Target));
            Assert.Equal(lockMarker, File.ReadAllBytes(lockPath));
        }
        finally
        {
            setObserver(null);
            reader?.Dispose();
            if (originalAttributes is { } attributes && File.Exists(fixture.Journal))
            {
                File.SetAttributes(fixture.Journal, attributes);
            }
        }

        if (restart)
        {
            var restarted = new Plugin(fixture.Paths, fixture.Xml);

            Assert.Same(restarted, Plugin.Instance);
            Assert.True(restarted.ConfigurationAvailable);
            Assert.Equal(tag, restarted.Configuration.HeroTag);
            Assert.Equal(expected, File.ReadAllBytes(fixture.Target));
            Assert.Equal(lockMarker, File.ReadAllBytes(lockPath));
            Assert.False(File.Exists(fixture.Journal));
            Assert.Single(publications);
            Assert.Empty(Directory.EnumerateFiles(fixture.Paths.PluginConfigurationsPath, "*.save-journal.damaged-*.xml"));
        }
    }

    private static void AssertJournalBytes(byte[] prior, byte[] intended, byte[] journal)
    {
        using var record = JsonDocument.Parse(journal);
        Assert.Equal(prior, record.RootElement.GetProperty("Prior").GetBytesFromBase64());
        Assert.Equal(intended, record.RootElement.GetProperty("Intended").GetBytesFromBase64());
    }

    private static IEnumerable<FileSystemAccessRule> Rules(FileSystemSecurity security) =>
        security.GetAccessRules(includeExplicit: true, includeInherited: true, typeof(SecurityIdentifier)).Cast<FileSystemAccessRule>();

    private enum CleanupObstruction
    {
        Reader,
        ReadOnly,
    }

    private sealed class PrivacyFixture
    {
        public PrivacyFixture(JournalFixture fixture)
        {
            this.Fixture = fixture;
            using var identity = WindowsIdentity.GetCurrent();
            this.Owner = Assert.IsType<SecurityIdentifier>(identity.User);
            var directory = new DirectorySecurity();
            directory.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
            var inheritance = InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;
            directory.AddAccessRule(new FileSystemAccessRule(this.Owner, FileSystemRights.FullControl,
                inheritance, PropagationFlags.None, AccessControlType.Allow));
            directory.AddAccessRule(new FileSystemAccessRule(this.Everyone, FileSystemRights.ReadAndExecute,
                inheritance, PropagationFlags.None, AccessControlType.Allow));
            new DirectoryInfo(fixture.Paths.PluginConfigurationsPath).SetAccessControl(directory);

            var target = new FileSecurity();
            target.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
            target.AddAccessRule(new FileSystemAccessRule(this.Owner, FileSystemRights.FullControl, AccessControlType.Allow));
            new FileInfo(fixture.Target).SetAccessControl(target);
        }

        public JournalFixture Fixture { get; }
        public SecurityIdentifier Everyone { get; } = new(WellKnownSidType.WorldSid, null);
        private SecurityIdentifier Owner { get; }

        public void AssertPrivate(FileSecurity security)
        {
            Assert.True(security.AreAccessRulesProtected);
            var rule = Assert.Single(Rules(security));
            Assert.Equal(this.Owner, rule.IdentityReference);
            Assert.Equal(FileSystemRights.FullControl, rule.FileSystemRights);
            Assert.Equal(AccessControlType.Allow, rule.AccessControlType);
            Assert.False(rule.IsInherited);
        }
    }
}
