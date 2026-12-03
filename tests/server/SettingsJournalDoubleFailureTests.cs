using System.Text.Json;
using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Api;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class SettingsJournalDoubleFailureTests
{
    private const string Truncated = "recovery-truncated";
    private const string Partial = "recovery-partial";
    private const string Flushed = "recovery-flushed";
    private const string Refusal = "Velvetfin's original settings could not be read or migrated. Repair the original settings file and restart Jellyfin before saving.";

    [Fact(DisplayName = "settings recovery-truncated exception retains both failure causes and suppresses in-memory/event publication")]
    public void TruncatedRollbackPreservesBothFailureCauses() => ExerciseRollback(Truncated, AssertOriginalFailures);

    [Fact(DisplayName = "settings recovery-partial exception retains both failure causes and suppresses in-memory/event publication")]
    public void PartialRollbackPreservesBothFailureCauses() => ExerciseRollback(Partial, AssertOriginalFailures);

    [Fact(DisplayName = "settings recovery-flushed exception retains both failure causes and suppresses in-memory/event publication")]
    public void FlushedRollbackPreservesBothFailureCauses() => ExerciseRollback(Flushed, AssertOriginalFailures);

    [Fact(DisplayName = "an incomplete recovery-truncated rollback and reconciliation retry retain the immutable journal and block settings")]
    public void TruncatedRollbackRetryRetainsTheImmutableJournal() => ExerciseRollback(Truncated, AssertIncompleteRollback);

    [Fact(DisplayName = "an incomplete recovery-partial rollback and reconciliation retry retain the immutable journal and block settings")]
    public void PartialRollbackRetryRetainsTheImmutableJournal() => ExerciseRollback(Partial, AssertIncompleteRollback);

    [Fact(DisplayName = "a fully flushed rollback is reconciled after an exception without leaving settings unavailable")]
    public void FlushedRollbackReconcilesAndKeepsSettingsAvailable() => ExerciseRollback(Flushed, AssertFlushedRollback);

    [Fact(DisplayName = "settings cannot bypass an unresolved rollback transaction through another update (recovery-truncated)")]
    public void TruncatedRollbackBlocksFurtherWritesEvenAfterOutsideRepair() => ExerciseRollback(Truncated, AssertNewWritesStayBlocked);

    [Fact(DisplayName = "settings cannot bypass an unresolved rollback transaction through another update (recovery-partial)")]
    public void PartialRollbackBlocksFurtherWritesEvenAfterOutsideRepair() => ExerciseRollback(Partial, AssertNewWritesStayBlocked);

    [Fact(DisplayName = "settings restart reconciles the recovery-truncated transaction to exact prior settings without a false change event")]
    public void RestartRecoversTheExactPriorSettingsAfterTruncatedRollback() => ExerciseRollback(Truncated, AssertRestartRestoresPrior);

    [Fact(DisplayName = "settings restart reconciles the recovery-partial transaction to exact prior settings without a false change event")]
    public void RestartRecoversTheExactPriorSettingsAfterPartialRollback() => ExerciseRollback(Partial, AssertRestartRestoresPrior);

    [Fact(DisplayName = "settings restart reconciles the recovery-flushed transaction to exact prior settings without a false change event")]
    public void RestartRetainsTheExactPriorSettingsAfterFlushedRollback() => ExerciseRollback(Flushed, AssertRestartRestoresPrior);

    private static void ExerciseRollback(string boundary, Action<RollbackAttempt> verify)
    {
        using var scratch = new ServerTestDirectory("settings-journal-double-failure");
        using var pluginState = new PluginInstanceScope();
        var fixture = new JournalFixture(scratch.Folder.FullName);

        verify(new RollbackAttempt(fixture, boundary));
    }

    private static void AssertOriginalFailures(RollbackAttempt attempt)
    {
        Assert.StartsWith("Settings save and rollback failed; the recovery journal is retained (", attempt.Error.Message, StringComparison.Ordinal);
        Assert.Collection(attempt.Error.InnerExceptions,
            error => Assert.Same(attempt.WriteFailure, error),
            error => Assert.Same(attempt.RollbackFailure, error));
        Assert.Same(attempt.Owner, Plugin.Instance);
        Assert.Equal("previous", attempt.Owner.Configuration.HeroTag);
        Assert.Equal(0, attempt.Publications);
        Assert.Equal(1, attempt.Serializer.WriteAttempts);
        Assert.Equal(attempt.Boundary == Flushed ? 1 : 2, attempt.RollbackJournals.Count);
        Assert.All(attempt.RollbackJournals, journal => Assert.Equal(attempt.OriginalJournal, journal));
    }

    private static void AssertIncompleteRollback(RollbackAttempt attempt)
    {
        AssertOriginalFailures(attempt);
        Assert.False(attempt.Owner.ConfigurationAvailable);
        Assert.Same(attempt.OriginalSettings, attempt.Owner.Configuration);
        AssertUnavailable(attempt.Controller);
        Assert.Equal(ExpectedDamage(attempt), File.ReadAllBytes(attempt.Fixture.Target));
        Assert.Equal(attempt.OriginalJournal, File.ReadAllBytes(attempt.Fixture.Journal));
    }

    private static void AssertFlushedRollback(RollbackAttempt attempt)
    {
        AssertOriginalFailures(attempt);
        Assert.True(attempt.Owner.ConfigurationAvailable);
        AssertPriorIsPublished(attempt.Controller);
        Assert.Equal(attempt.Fixture.Prior, File.ReadAllBytes(attempt.Fixture.Target));
        Assert.False(File.Exists(attempt.Fixture.Journal));
    }

    private static void AssertNewWritesStayBlocked(RollbackAttempt attempt)
    {
        AssertIncompleteRollback(attempt);
        AssertRefusesFurtherWrites(attempt, ExpectedDamage(attempt));

        // Repairing the bytes from outside the blocked process does not let it change the pending transaction.
        File.WriteAllBytes(attempt.Fixture.Target, attempt.Fixture.Prior);
        AssertRefusesFurtherWrites(attempt, attempt.Fixture.Prior);
    }

    private static void AssertRefusesFurtherWrites(RollbackAttempt attempt, byte[] expectedTarget)
    {
        var update = new PluginConfiguration { ConfigVersion = 4, HeroTag = "must-stay-blocked" };
        var refusal = Assert.Throws<InvalidOperationException>(() => attempt.Owner.UpdateConfiguration(update));
        Assert.Equal(Refusal, refusal.Message);
        Assert.Null(Record.Exception(() => attempt.Owner.SaveConfiguration(update)));
        Assert.False(attempt.Owner.ConfigurationAvailable);
        AssertUnavailable(attempt.Controller);
        Assert.Equal(0, attempt.Publications);
        Assert.Equal(1, attempt.Serializer.WriteAttempts);
        Assert.Equal(expectedTarget, File.ReadAllBytes(attempt.Fixture.Target));
        Assert.Equal(attempt.OriginalJournal, File.ReadAllBytes(attempt.Fixture.Journal));
    }

    private static void AssertRestartRestoresPrior(RollbackAttempt attempt)
    {
        if (attempt.Boundary == Flushed)
        {
            AssertFlushedRollback(attempt);
        }
        else
        {
            AssertIncompleteRollback(attempt);
        }

        var restarted = new Plugin(attempt.Fixture.Paths, attempt.Fixture.Xml);

        Assert.NotSame(attempt.Owner, restarted);
        Assert.Same(restarted, Plugin.Instance);
        Assert.True(restarted.ConfigurationAvailable);
        Assert.Equal("previous", restarted.Configuration.HeroTag);
        AssertPriorIsPublished(attempt.Controller);
        Assert.Equal(attempt.Fixture.Prior, File.ReadAllBytes(attempt.Fixture.Target));
        Assert.False(File.Exists(attempt.Fixture.Journal));
        Assert.Equal(0, attempt.Publications);
    }

    private static byte[] ExpectedDamage(RollbackAttempt attempt) => attempt.Boundary == Truncated
        ? [] : attempt.Fixture.Prior[..(attempt.Fixture.Prior.Length / 2)];

    private static void AssertUnavailable(VelvetfinController controller) =>
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(controller.GetSettings()).StatusCode);

    private static void AssertPriorIsPublished(VelvetfinController controller)
    {
        var result = AuthenticatedSettingsControllerFixture.ReadSettingsResponse(controller.GetSettings());
        Assert.Equal("previous", result.GetProperty("heroTag").GetString());
    }

    private sealed class RollbackAttempt
    {
        public RollbackAttempt(JournalFixture fixture, string boundary)
        {
            this.Fixture = fixture;
            this.Boundary = boundary;
            this.Owner = new Plugin(fixture.Paths, this.Serializer);
            this.OriginalSettings = this.Owner.Configuration;
            AssertPriorIsPublished(this.Controller);
            this.Owner.ConfigurationChanged += (_, _) => this.Publications++;
            byte[]? prepared = null;
            byte[]? atFailure = null;
            var update = new PluginConfiguration { ConfigVersion = 4, HeroTag = "uncommitted" };
            var setObserver = JournalFixture.BindPluginObserver(this.Owner);
            setObserver(phase =>
            {
                if (phase == "prepared")
                {
                    prepared = File.ReadAllBytes(fixture.Journal);
                }

                if (phase == "partial")
                {
                    atFailure = File.ReadAllBytes(fixture.Journal);
                    throw this.WriteFailure;
                }

                if (phase == boundary)
                {
                    this.RollbackJournals.Add(File.ReadAllBytes(fixture.Journal));
                    throw this.RollbackFailure;
                }
            });

            try
            {
                this.Error = Assert.Throws<AggregateException>(() => this.Owner.UpdateConfiguration(update));
            }
            finally
            {
                setObserver(null);
            }

            Assert.NotNull(prepared);
            Assert.Equal(prepared, atFailure);
            this.OriginalJournal = prepared;
            using var record = JsonDocument.Parse(prepared);
            Assert.Equal(fixture.Prior, record.RootElement.GetProperty("Prior").GetBytesFromBase64());
            Assert.Equal(fixture.Serialize(update), record.RootElement.GetProperty("Intended").GetBytesFromBase64());
        }

        public JournalFixture Fixture { get; }
        public string Boundary { get; }
        public Plugin Owner { get; }
        public PluginConfiguration OriginalSettings { get; }
        public FailingSettingsXml Serializer { get; } = new();
        public VelvetfinController Controller { get; } = AuthenticatedSettingsControllerFixture.Create();
        public IOException WriteFailure { get; } = new("Injected original save failure");
        public IOException RollbackFailure { get; } = new("Injected rollback failure");
        public AggregateException Error { get; }
        public byte[] OriginalJournal { get; }
        public List<byte[]> RollbackJournals { get; } = [];
        public int Publications { get; private set; }
    }
}
