using Jellyfin.Plugin.Velvetfin;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Jellyfin.Plugin.Velvetfin.Logos;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Velvetfin.Tests;

[Collection(PluginStateCollection.Name)]
public sealed class RetiredLogoTaskTests
{
    private const string RetirementMessage = "[Velvetfin] English logos is inactive to preserve existing artwork";

    [Fact(DisplayName = "VF-0012 even an enabled legacy English Logos task leaves stored artwork untouched")]
    public Task EnabledLegacyTaskPreservesUploadedArtwork() =>
        WithEnabledLegacyTask(async artwork =>
        {
            var task = new EnglishLogosTask(NullLogger<EnglishLogosTask>.Instance);

            await task.ExecuteAsync(new InlineProgress(_ => { }), CancellationToken.None);

            Assert.Equal(artwork.ImageBytes, File.ReadAllBytes(artwork.Image));
        });

    [Fact(DisplayName = "VF-0012 a retired task leaves legacy state and historical backups byte-identical")]
    public Task RetiredTaskPreservesLegacyStateAndHistoricalBackups() =>
        WithEnabledLegacyTask(async artwork =>
        {
            var task = new EnglishLogosTask(NullLogger<EnglishLogosTask>.Instance);

            await task.ExecuteAsync(new InlineProgress(_ => { }), CancellationToken.None);

            Assert.Equal(artwork.StateBytes, File.ReadAllBytes(artwork.State));
            Assert.Equal(artwork.Backup, Assert.Single(Directory.EnumerateFiles(artwork.BackupDirectory)));
            Assert.Equal(artwork.BackupBytes, File.ReadAllBytes(artwork.Backup));
        });

    [Fact(DisplayName = "VF-0012 the historical task key remains available without a default schedule")]
    public Task RetiredTaskRetainsTheHistoricalScheduleAndReportsOnce() =>
        WithEnabledLegacyTask(async _ =>
        {
            var logger = new CaptureLogger();
            var progress = new List<double>();
            var task = new EnglishLogosTask(logger);

            await task.ExecuteAsync(new InlineProgress(progress.Add), CancellationToken.None);

            Assert.Equal("VelvetfinEnglishLogos", task.Key);
            Assert.Equal("English logos", task.Name);
            Assert.Equal("Velvetfin", task.Category);
            Assert.Equal("Automatic logo replacement has been retired to preserve existing Jellyfin artwork.", task.Description);
            Assert.Empty(task.GetDefaultTriggers());
            Assert.Equal(100.0, Assert.Single(progress));
            var entry = Assert.Single(logger.Entries);
            Assert.Equal(LogLevel.Information, entry.Level);
            Assert.Equal(default(EventId), entry.Event);
            Assert.Equal(RetirementMessage, entry.Message);
            Assert.Null(entry.Error);
            Assert.Equal(new KeyValuePair<string, object?>("{OriginalFormat}", RetirementMessage), Assert.Single(entry.Fields));
        });

    [Fact(DisplayName = "a cancelled historical task preserves the cancellation token and reports no completion")]
    public Task CancelledTaskPreservesCancellationAndReportsNoCompletion() =>
        WithEnabledLegacyTask(async _ =>
        {
            var logger = new CaptureLogger();
            var progress = new List<double>();
            var reporter = new InlineProgress(progress.Add);
            var task = new EnglishLogosTask(logger);
            await task.ExecuteAsync(reporter, CancellationToken.None);
            using var cancellation = new CancellationTokenSource();
            cancellation.Cancel();

            var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
                task.ExecuteAsync(reporter, cancellation.Token));

            Assert.Equal(cancellation.Token, error.CancellationToken);
            Assert.Equal(100.0, Assert.Single(progress));
            Assert.Single(logger.Entries);
        });

    [Fact(DisplayName = "M-8 a historical task requires progress")]
    public Task RetiredTaskRequiresProgress() =>
        WithEnabledLegacyTask(async _ =>
        {
            var task = new EnglishLogosTask(NullLogger<EnglishLogosTask>.Instance);

            var error = await Assert.ThrowsAsync<ArgumentNullException>(() =>
                task.ExecuteAsync(null!, CancellationToken.None));

            Assert.Equal("progress", error.ParamName);
        });

    [Fact(DisplayName = "M-8 a historical task without progress leaves diagnostics and stored artwork untouched")]
    public Task RetiredTaskWithoutProgressPreservesDiagnosticsAndArtwork() =>
        WithEnabledLegacyTask(async artwork =>
        {
            var logger = new CaptureLogger();
            var task = new EnglishLogosTask(logger);

            await Assert.ThrowsAsync<ArgumentNullException>(() => task.ExecuteAsync(null!, CancellationToken.None));

            Assert.Empty(logger.Entries);
            Assert.Equal(artwork.ImageBytes, File.ReadAllBytes(artwork.Image));
            Assert.Equal(artwork.StateBytes, File.ReadAllBytes(artwork.State));
            Assert.Equal(artwork.BackupBytes, File.ReadAllBytes(artwork.Backup));
        });

    [Fact(DisplayName = "M-8 a cancelled historical task rejects missing progress with the original cancellation token and emits no log")]
    public Task CancelledTaskChecksCancellationBeforeMissingProgress() =>
        WithEnabledLegacyTask(artwork =>
        {
            var logger = new CaptureLogger();
            var task = new EnglishLogosTask(logger);
            using var cancellation = new CancellationTokenSource();
            cancellation.Cancel();

            var error = Assert.ThrowsAny<OperationCanceledException>(() =>
            {
                _ = task.ExecuteAsync(null!, cancellation.Token);
            });

            Assert.Equal(cancellation.Token, error.CancellationToken);
            Assert.Empty(logger.Entries);
            return Task.CompletedTask;
        });

    [Fact(DisplayName = "the historical task completes without sending disabled information to the logging sink")]
    public Task RetiredTaskCompletesWithDisabledInformationLogging() =>
        WithEnabledLegacyTask(async _ =>
        {
            var logger = new CaptureLogger(informationEnabled: false);
            var progress = new List<double>();
            var task = new EnglishLogosTask(logger);

            await task.ExecuteAsync(new InlineProgress(progress.Add), CancellationToken.None);

            Assert.Equal(100.0, Assert.Single(progress));
            Assert.Empty(logger.Entries);
        });

    private static async Task WithEnabledLegacyTask(Func<ArtworkFixture, Task> test)
    {
        using var scratch = new ServerTestDirectory("retired-logo-task");
        using var pluginState = new PluginInstanceScope();
        var paths = new FakePaths(scratch.Folder.FullName, scratch.Folder.FullName);
        var plugin = new Plugin(paths, new FakeXml());
        plugin.UpdateConfiguration(new PluginConfiguration { EnglishLogos = true });
        var title = Guid.NewGuid();
        var titleKey = title.ToString("N");
        var artworkDirectory = Directory.CreateDirectory(Path.Combine(paths.InternalMetadataPath, titleKey));
        var image = Path.Combine(artworkDirectory.FullName, "logo.png");
        var imageBytes = "uploaded original artwork"u8.ToArray();
        File.WriteAllBytes(image, imageBytes);

        var stateFolder = Path.Combine(paths.DataPath, "velvetfin");
        using var logoState = new LogoStateFolderScope(stateFolder);
        LogoState.Save(new() { [title] = new LogoRecord { Stamp = "previous-logo", Result = LogoState.Text } });
        var state = Path.Combine(stateFolder, "english-logos.json");
        var stateBytes = File.ReadAllBytes(state);
        var backups = Directory.CreateDirectory(Path.Combine(stateFolder, "logo-backups", titleKey));
        var backup = Path.Combine(backups.FullName, "20260101T0101010000000-00000000000000000000000000000001.png");
        var backupBytes = "earlier artwork backup"u8.ToArray();
        File.WriteAllBytes(backup, backupBytes);

        await test(new ArtworkFixture(image, imageBytes, state, stateBytes, backups.FullName, backup, backupBytes));
    }

    private sealed record ArtworkFixture(
        string Image, byte[] ImageBytes, string State, byte[] StateBytes,
        string BackupDirectory, string Backup, byte[] BackupBytes);

    private sealed class InlineProgress(Action<double> report) : IProgress<double>
    {
        public void Report(double value) => report(value);
    }

    private sealed record LogEntry(
        LogLevel Level, EventId Event, string Message, Exception? Error,
        IReadOnlyList<KeyValuePair<string, object?>> Fields);

    private sealed class CaptureLogger(bool informationEnabled = true) : ILogger<EnglishLogosTask>
    {
        public List<LogEntry> Entries { get; } = new();

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel level) => level != LogLevel.Information || informationEnabled;

        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? error, Func<TState, Exception?, string> format)
        {
            var fields = (state as IEnumerable<KeyValuePair<string, object?>>)?.ToArray() ?? [];
            this.Entries.Add(new LogEntry(level, id, format(state, error), error, fields));
        }
    }
}
