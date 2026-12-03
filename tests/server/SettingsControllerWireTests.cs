using Jellyfin.Plugin.Velvetfin.Api;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Jellyfin.Plugin.Velvetfin.Logos;
using Jellyfin.Plugin.Velvetfin.Web;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class SettingsAccessTests
{
    [Fact(DisplayName = "web mutation controller: hero metadata survives settings response")]
    public void SettingsReturnsExactHeroAndAccessPayload() => WithControllerAccess(fixture =>
    {
        fixture.Owner.UpdateConfiguration(new PluginConfiguration
        {
            HeroCollection = "Festival",
            HeroTag = "Family",
            DefaultHiddenLibraries = fixture.Owner.Configuration.DefaultHiddenLibraries,
        });

        var response = fixture.Controller.GetSettings();
        var result = Assert.IsAssignableFrom<IResult>(response);
        Assert.True(result.GetType().IsGenericType);
        Assert.Equal(typeof(JsonHttpResult<>), result.GetType().GetGenericTypeDefinition());
        var options = result.GetType().GetProperty(nameof(JsonHttpResult<object>.JsonSerializerOptions));
        Assert.NotNull(options);
        Assert.Same(PublicConfig.JsonOptions, options.GetValue(result));
        AssertSettingsPayload(SettingsPayload("Festival", "Family", fixture.ExpectedHidden),
            AuthenticatedSettingsControllerFixture.ReadSettingsResponse(response));
        fixture.AssertFilteringPasses(fixture.Reader);
    });

    [Fact(DisplayName = "web mutation controller: trimmed visible library IDs are returned without old artwork overrides")]
    public void SettingsTrimsAndFiltersLibraryIdsWithoutLegacyArtworkOverrides() => WithControllerArtwork((fixture, artwork) =>
    {
        var bytes = File.ReadAllBytes(artwork.StatePath);
        var revision = LogoState.Revision;

        artwork.AssertPayload(ReadWire(fixture.Controller));

        fixture.AssertFilteringPasses(fixture.Reader);
        artwork.AssertUnchanged(bytes, revision);
    });

    [Fact(DisplayName = "web mutation controller: unchanged user policy reuses visibility cache")]
    public void UnchangedPolicyReusesExactSettingsWithoutNewLibraryActions() => WithControllerAccess(fixture =>
    {
        var expected = SettingsPayload("", "visibility settings", fixture.ExpectedHidden);
        AssertSettingsPayload(expected, ReadWire(fixture.Controller));
        fixture.AssertFilteringPasses(fixture.Reader);

        AssertSettingsPayload(expected, ReadWire(fixture.Controller));

        fixture.AssertFilteringPasses(fixture.Reader);
        Assert.Equal(new[] { fixture.Reader.Id, fixture.Reader.Id, fixture.Reader.Id }, fixture.UserLookups);
    });

    [Fact(DisplayName = "web mutation controller: legacy logo configuration does not change cached library visibility")]
    public void InPlaceLogoSettingChangeKeepsTheSameLookupAndWireResult() => WithControllerArtwork((fixture, artwork) =>
    {
        var originalConfig = fixture.Owner.Configuration;
        Assert.True(originalConfig.EnglishLogos);
        artwork.AssertPayload(ReadWire(fixture.Controller));
        fixture.AssertFilteringPasses(fixture.Reader);
        var bytes = File.ReadAllBytes(artwork.StatePath);
        var revision = LogoState.Revision;
        originalConfig.EnglishLogos = false;

        artwork.AssertPayload(ReadWire(fixture.Controller));

        Assert.Same(originalConfig, fixture.Owner.Configuration);
        Assert.False(fixture.Owner.Configuration.EnglishLogos);
        fixture.AssertFilteringPasses(fixture.Reader);
        artwork.AssertUnchanged(bytes, revision);
    });

    [Fact(DisplayName = "web mutation controller: legacy logo records do not rebuild library visibility")]
    public void ReplacedLegacyRecordsLeaveCachedVisibilityAndPayloadIntact() => WithControllerArtwork((fixture, artwork) =>
    {
        var originalConfig = fixture.Owner.Configuration;
        artwork.AssertPayload(ReadWire(fixture.Controller));
        fixture.AssertFilteringPasses(fixture.Reader);
        var originalBytes = File.ReadAllBytes(artwork.StatePath);
        var originalRevision = LogoState.Revision;
        var visible = fixture.ExpectedHidden[0];
        LogoState.Save(new() { [Guid.ParseExact(visible, "N")] = new() { Result = LogoState.Text, Stamp = "replacement record" } });
        var replacement = File.ReadAllBytes(artwork.StatePath);
        var revision = LogoState.Revision;
        Assert.Equal(originalRevision + 1, revision);
        Assert.False(originalBytes.AsSpan().SequenceEqual(replacement));
        Assert.Equal(visible, Assert.Single(LogoState.TextTitles()));

        artwork.AssertPayload(ReadWire(fixture.Controller));

        Assert.Same(originalConfig, fixture.Owner.Configuration);
        fixture.AssertFilteringPasses(fixture.Reader);
        artwork.AssertUnchanged(replacement, revision);
    });

    [Fact(DisplayName = "web mutation controller: null settings provide empty defaults with the legacy artwork field present")]
    public void NullSettingsRetainAllFourWireFieldsWithEmptyValues() => WithControllerAccess(fixture =>
    {
        AssertInitiallyAuthorized(fixture);
        fixture.Owner.UpdateConfiguration(new PluginConfiguration
        {
            HeroCollection = null!, HeroTag = null!, EnglishLogos = false, DefaultHiddenLibraries = null!,
        });

        AssertSettingsPayload(SettingsPayload("", "", []), ReadWire(fixture.Controller));

        fixture.AssertFilteringPasses(fixture.Reader);
        Assert.Equal(Enumerable.Repeat(fixture.Reader.Id, 4), fixture.UserLookups);
    });

    [Fact(DisplayName = "web mutation controller: either missing access service leaves private settings unavailable")]
    public void EitherMissingServiceDeniesTheSameAuthenticatedActor() => WithControllerAccess(fixture =>
    {
        AssertInitiallyAuthorized(fixture);
        var context = fixture.Controller.ControllerContext;
        var withoutUsers = new VelvetfinController(null, fixture.Library) { ControllerContext = context };
        var withoutLibrary = new VelvetfinController(fixture.Users, null) { ControllerContext = context };

        AssertPrivateSettingsUnavailable(withoutUsers);
        AssertPrivateSettingsUnavailable(withoutLibrary);

        Assert.Equal(new[] { fixture.Reader.Id, fixture.Reader.Id }, fixture.UserLookups);
        fixture.AssertFilteringPasses(fixture.Reader);
    });

    [Fact(DisplayName = "web mutation controller: settings endpoint requires authorization")]
    public async Task SettingsRouteRequiresAuthorizationAndServesTheAuthenticatedActor()
    {
        Assert.Single(typeof(VelvetfinController).GetCustomAttributes(typeof(AuthorizeAttribute), inherit: true));
        using var scratch = new ServerTestDirectory("controller-settings-auth");
        using var pluginState = new PluginInstanceScope();
        var web = scratch.Folder.CreateSubdirectory("web");
        var fixture = new Fixture(scratch.Folder.FullName, webDirectory: web.FullName);
        await using var host = await ServerHarnessHost.StartAsync(web.FullName, users: fixture.Users, library: fixture.Library,
            contentRootPath: scratch.Folder.FullName);

        var response = await ReadAuthenticatedSettingsHttpAsync(host, fixture);

        AssertSettingsPayload(SettingsPayload("", "visibility settings", fixture.ExpectedHidden), response);
        fixture.AssertFilteringPasses(fixture.Reader);
    }

    private static void WithControllerAccess(Action<Fixture> test)
    {
        using var scratch = new ServerTestDirectory("controller-settings-wire");
        using var pluginState = new PluginInstanceScope();
        test(new Fixture(scratch.Folder.FullName));
    }

    private static void WithControllerArtwork(Action<Fixture, ArtworkFixture> test)
    {
        using var scratch = new ServerTestDirectory("controller-settings-artwork");
        using var pluginState = new PluginInstanceScope();
        var logoFolder = Path.Combine(scratch.Folder.FullName, "logo-state");
        using var logoState = new LogoStateFolderScope(logoFolder);
        var fixture = new Fixture(scratch.Folder.FullName);
        fixture.Owner.Configuration.DefaultHiddenLibraries = $"  {fixture.ExpectedHidden[0]} ,invalid, {fixture.OtherHidden} , {fixture.ExpectedHidden[1]}  ";
        test(fixture, new ArtworkFixture(fixture, logoFolder, "Festival", "Family"));
    }
}
