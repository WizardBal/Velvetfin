# Plugin artwork

`logo.png` is the Velvetfin catalog image installed beside `Jellyfin.Plugin.Velvetfin.dll`
and referenced by `meta.json`. Keep it local to the Jellyfin server.

- **Format:** 16:9 PNG (`1672 × 941` pixels).
- **Safe area:** Jellyfin's plugin list applies a centered cover crop that varies
  by viewport width (up to ~3.2:1 on wide desktop screens), so the horizontal
  Velvetfin emblem + wordmark lockup keeps at least 20% horizontal and 34%
  vertical quiet margins on all sides.
- **Display behavior:** Native Jellyfin hides the detail-page image below its
  large-screen breakpoint while keeping the plugin-list card image visible.
