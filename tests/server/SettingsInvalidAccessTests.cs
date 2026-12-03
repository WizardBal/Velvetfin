using System.Security.Claims;
using Jellyfin.Plugin.Velvetfin.Api;
using Jellyfin.Plugin.Velvetfin.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class SettingsAccessTests
{
    [Fact(DisplayName = "VF-0018 invalid and deleted library IDs never appear in settings")]
    public void InvalidAndDeletedLibraryIdsAreOmitted()
    {
        var deletedLibrary = Guid.ParseExact("40000000000000000000000000000004", "N");
        AssertHiddenDefaultsAreOmitted($"invalid,{deletedLibrary:N}", deletedLibrary);
    }

    [Fact(DisplayName = "VF-0018 absent hidden defaults remain empty")]
    public void AbsentHiddenDefaultsRemainEmpty() => AssertHiddenDefaultsAreOmitted(null);

    [Fact(DisplayName = "VF-0018 missing invalid or deleted users leave private settings unavailable (missing claim)")]
    public void MissingActorClaimDoesNotResolvePrivateSettings() => AssertActorRequestIsUnavailable(
        fixture => fixture.Controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity("test")));

    [Fact(DisplayName = "VF-0018 missing invalid or deleted users leave private settings unavailable (invalid claim)")]
    public void InvalidActorClaimDoesNotResolvePrivateSettings() => AssertActorRequestIsUnavailable(
        fixture => fixture.Controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", "invalid")], "test")));

    [Fact(DisplayName = "VF-0018 missing invalid or deleted users leave private settings unavailable (deleted user)")]
    public void DeletedActorCannotReadTheirCachedPrivateSettings() => AssertActorRequestIsUnavailable(
        fixture => fixture.ReaderExists = false, resolvesActor: true);

    [Fact(DisplayName = "VF-0018 missing access services leave private settings unavailable")]
    public void MissingLibraryServiceDeniesAValidActor()
    {
        using var scratch = new ServerTestDirectory("settings-missing-library-service");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);
        AssertInitiallyAuthorized(fixture);
        var withoutLibrary = fixture.CreateController(fixture.Reader, includeLibrary: false);

        AssertPrivateSettingsUnavailable(withoutLibrary);

        Assert.Equal(new[] { fixture.Reader.Id, fixture.Reader.Id }, fixture.UserLookups);
        fixture.AssertFilteringPasses(fixture.Reader);
    }

    private static void AssertHiddenDefaultsAreOmitted(string? hiddenDefaults, params Guid[] lookups)
    {
        using var scratch = new ServerTestDirectory("settings-invalid-hidden-defaults");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);
        AssertInitiallyAuthorized(fixture);
        var priorItemLookups = fixture.ItemLookups.Count;
        var priorUserLookups = fixture.UserLookups.Count;
        fixture.Owner.UpdateConfiguration(new PluginConfiguration { DefaultHiddenLibraries = hiddenDefaults! });

        var response = ReadWire(fixture.Controller);

        Assert.Empty(HiddenIds(response));
        Assert.Equal(lookups, fixture.ItemLookups.Skip(priorItemLookups));
        Assert.Equal(new[] { fixture.Reader.Id, fixture.Reader.Id }, fixture.UserLookups.Skip(priorUserLookups));
    }

    private static void AssertActorRequestIsUnavailable(Action<Fixture> invalidate, bool resolvesActor = false)
    {
        using var scratch = new ServerTestDirectory("settings-invalid-actor");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName);
        AssertInitiallyAuthorized(fixture);
        var priorUserLookups = fixture.UserLookups.Count;
        invalidate(fixture);

        AssertPrivateSettingsUnavailable(fixture.Controller);

        Guid[] deniedLookups = resolvesActor ? [fixture.Reader.Id] : [];
        Assert.Equal(deniedLookups, fixture.UserLookups.Skip(priorUserLookups));
        fixture.AssertFilteringPasses(fixture.Reader);
    }

    private static void AssertInitiallyAuthorized(Fixture fixture)
    {
        Assert.Equal(fixture.ExpectedHidden, HiddenIds(ReadWire(fixture.Controller)));
        Assert.Equal(new[] { fixture.Reader.Id, fixture.Reader.Id }, fixture.UserLookups);
        fixture.AssertFilteringPasses(fixture.Reader);
    }

    private static void AssertPrivateSettingsUnavailable(VelvetfinController controller) =>
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<StatusCodeResult>(controller.GetSettings()).StatusCode);
}
