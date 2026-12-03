using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Data;
using Xunit;

namespace Velvetfin.Tests;

public sealed partial class SettingsAccessTests
{
    private const int AllowedRating = 8;
    private const int AllowedSubRating = 4;
    private const int RestrictedRating = 1;
    private const string RestrictedFolder = "restricted-folder";
    private const string RestrictedTag = "restricted-tag";

    [Fact(DisplayName = "VF-0471 settings immediately omit both title and library IDs after access is revoked")]
    public void RevokedPermissionsImmediatelyRemoveTitleAndLibraryIds() => VerifyPermissionChange(SetFolderPermission, restore: false);

    [Fact(DisplayName = "VF-0471 changing one user's access leaves another user's settings unchanged")]
    public void PermissionChangeLeavesOtherActorsSettingsUnchanged() => WithPolicyFixture(fixture =>
    {
        var otherController = fixture.CreateController(fixture.Other);
        var otherBefore = ReadWire(otherController);
        AssertPolicyPayload(otherBefore, [fixture.OtherHidden]);
        AssertPolicyPayload(ReadWire(fixture.Controller), fixture.ExpectedHidden);
        fixture.AssertFilteringPasses(fixture.Other, fixture.Reader);

        SetFolderPermission(fixture.Reader, restricted: true);
        AssertPolicyPayload(ReadWire(fixture.Controller), []);
        var otherAfter = ReadWire(otherController);

        Assert.True(JsonElement.DeepEquals(otherBefore, otherAfter));
        fixture.AssertFilteringPasses(fixture.Other, fixture.Reader, fixture.Reader);
    });

    [Fact(DisplayName = "VF-0471 restored access immediately restores visible library IDs")]
    public void RestoredPermissionsImmediatelyReturnVisibleIds() => VerifyPermissionChange(SetFolderPermission, restore: true);

    [Fact(DisplayName = "VF-0471 unchanged restored access reuses the five-minute cache")]
    public void RestoredPermissionsReuseTheFilteredCache() => VerifyPermissionChange(SetFolderPermission, restore: true, verifyReuse: true);

    [Fact(DisplayName = "VF-0471 enabled folders immediately restricts cached IDs")]
    public void RestrictedEnabledFoldersRefreshCachedIds() => VerifyPermissionChange(SetEnabledFolders, restore: false);

    [Fact(DisplayName = "VF-0471 enabled folders restoration immediately returns visible library IDs")]
    public void RestoredEnabledFoldersReturnVisibleIds() => VerifyPermissionChange(SetEnabledFolders, restore: true);

    [Fact(DisplayName = "VF-0471 blocked tags immediately restricts cached IDs")]
    public void BlockedTagsRefreshCachedIds() => VerifyPermissionChange(SetBlockedTags, restore: false);

    [Fact(DisplayName = "VF-0471 blocked tags restoration immediately returns visible library IDs")]
    public void UnblockedTagsReturnVisibleIds() => VerifyPermissionChange(SetBlockedTags, restore: true);

    [Fact(DisplayName = "VF-0471 parental score immediately restricts cached IDs")]
    public void RestrictedParentalScoreRefreshesCachedIds() => VerifyPermissionChange(SetParentalScore, restore: false);

    [Fact(DisplayName = "VF-0471 parental score restoration immediately returns visible library IDs")]
    public void RestoredParentalScoreReturnsVisibleIds() => VerifyPermissionChange(SetParentalScore, restore: true);

    [Fact(DisplayName = "VF-0471 parental subscore immediately restricts cached IDs")]
    public void RestrictedParentalSubscoreRefreshesCachedIds() => VerifyPermissionChange(SetParentalSubscore, restore: false);

    [Fact(DisplayName = "VF-0471 parental subscore restoration immediately returns visible library IDs")]
    public void RestoredParentalSubscoreReturnsVisibleIds() => VerifyPermissionChange(SetParentalSubscore, restore: true);

    private static void VerifyPermissionChange(Action<User, bool> setRestricted, bool restore, bool verifyReuse = false) =>
        WithPolicyFixture(fixture =>
        {
            var actor = fixture.Reader;
            var initial = ReadWire(fixture.Controller);
            AssertPolicyPayload(initial, fixture.ExpectedHidden);
            fixture.AssertFilteringPasses(actor);

            setRestricted(actor, true);
            AssertPolicyPayload(ReadWire(fixture.Controller), []);
            fixture.AssertFilteringPasses(actor, actor);

            if (!restore)
            {
                return;
            }

            setRestricted(actor, false);
            var restored = ReadWire(fixture.Controller);
            AssertPolicyPayload(restored, fixture.ExpectedHidden);
            Assert.True(JsonElement.DeepEquals(initial, restored));
            fixture.AssertFilteringPasses(actor, actor, actor);

            if (verifyReuse)
            {
                Assert.True(JsonElement.DeepEquals(restored, ReadWire(fixture.Controller)));
                fixture.AssertFilteringPasses(actor, actor, actor);
            }
        });

    private static void WithPolicyFixture(Action<Fixture> verify)
    {
        using var scratch = new ServerTestDirectory("settings-permission-cache");
        using var pluginState = new PluginInstanceScope();
        var fixture = new Fixture(scratch.Folder.FullName, actor =>
            actor.HasPermission(PermissionKind.EnableAllFolders)
            && !actor.GetPreference(PreferenceKind.EnabledFolders).Contains(RestrictedFolder)
            && !actor.GetPreference(PreferenceKind.BlockedTags).Contains(RestrictedTag)
            && actor.MaxParentalRatingScore != RestrictedRating
            && actor.MaxParentalRatingSubScore != RestrictedRating);
        SetFolderPermission(fixture.Reader, restricted: false);
        SetParentalScore(fixture.Reader, restricted: false);
        SetParentalSubscore(fixture.Reader, restricted: false);

        verify(fixture);
    }

    private static void AssertPolicyPayload(JsonElement wire, string[] hidden)
    {
        Assert.Equal(hidden, HiddenIds(wire));
        Assert.Empty(wire.GetProperty("textTitles").EnumerateArray());
    }

    private static void SetFolderPermission(User actor, bool restricted) =>
        actor.SetPermission(PermissionKind.EnableAllFolders, !restricted);

    private static void SetEnabledFolders(User actor, bool restricted) =>
        actor.SetPreference(PreferenceKind.EnabledFolders, restricted ? new[] { RestrictedFolder } : Array.Empty<string>());

    private static void SetBlockedTags(User actor, bool restricted) =>
        actor.SetPreference(PreferenceKind.BlockedTags, restricted ? new[] { RestrictedTag } : Array.Empty<string>());

    private static void SetParentalScore(User actor, bool restricted) =>
        actor.MaxParentalRatingScore = restricted ? RestrictedRating : AllowedRating;

    private static void SetParentalSubscore(User actor, bool restricted) =>
        actor.MaxParentalRatingSubScore = restricted ? RestrictedRating : AllowedSubRating;
}
