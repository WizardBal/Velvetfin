using System.Reflection;
using Jellyfin.Plugin.Velvetfin.Web;

// The public settings offer dark palettes only. Exercise the helper's defensive
// terminal path against unsupported light surfaces without exposing a new API.
public static class FocusContrastRobustnessCases
{
    public sealed record ProbeResult(int[] Accent, int[] Background, int[] Raised, int[] Focus, bool InputsUnchanged);

    public static IReadOnlyList<ProbeResult> Probe()
    {
        var method = typeof(ThemeCssBuilder).GetMethod("FocusOn", BindingFlags.Static | BindingFlags.NonPublic)
            ?? throw new InvalidOperationException("The actual server focus helper was not found.");
        var cases = new[]
        {
            (Accent: new[] { 255, 255, 255 }, Background: new[] { 255, 255, 255 }, Raised: new[] { 255, 255, 255 }),
            (Accent: new[] { 254, 253, 252 }, Background: new[] { 255, 255, 255 }, Raised: new[] { 255, 255, 255 }),
            (Accent: new[] { 250, 245, 240 }, Background: new[] { 250, 250, 250 }, Raised: new[] { 245, 245, 245 }),
        };
        return cases.Select(sample =>
        {
            var accentBefore = sample.Accent.ToArray();
            var backgroundBefore = sample.Background.ToArray();
            var raisedBefore = sample.Raised.ToArray();
            var result = method.Invoke(null, new object[] { sample.Accent, sample.Background, sample.Raised }) as int[]
                ?? throw new InvalidOperationException("The actual server focus helper did not return RGB channels.");
            return new ProbeResult(sample.Accent, sample.Background, sample.Raised, result,
                sample.Accent.SequenceEqual(accentBefore) && sample.Background.SequenceEqual(backgroundBefore) && sample.Raised.SequenceEqual(raisedBefore));
        }).ToArray();
    }
}
