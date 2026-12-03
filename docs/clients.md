# Client compatibility

Velvetfin 1.0 targets Jellyfin server and web client 12.0 through 12.4. The
table below describes the supported client engines and verification scope.

| Client | Engine baseline | Verification notes |
|---|---|---|
| Jellyfin Desktop 2.0 (Linux / Windows / macOS) | Built on Qt 6 / QtWebEngine (`jellyfin/jellyfin-desktop`, minimum Qt 6.5 -> Chromium 108; Flathub KDE Platform 6.8–6.10 runtimes ship Chromium 122–134+). | Verify physical-client layout, Customize, hover previews, drag scrolling, and keyboard navigation on release candidates. |
| Jellyfin Android 2.7+ | Official Android app WebView (Android System WebView / Chromium >= 108). | Verify Back navigation, touch previews, row-edge taps, and safe areas on release candidates. |
| Desktop web browsers | Chromium >= 108, Firefox >= 115 ESR, Safari >= 15.4. | Verified through the automated 3-engine Playwright matrix on Ubuntu Linux and physical browser checks. |

Both `package.json` (`browserslist`: `chrome >= 108`, `and_chr >= 108`,
`firefox >= 115`, `safari >= 15.4`, `ios_saf >= 15.4`) and `tools/build-web.mjs`
(`target: ['chrome108', 'firefox115', 'safari15.4']`) pin the verified minimum
client floor instead of `esnext`.

For debugging desktop or Android WebView environments, see `flatpak info
org.jellyfin.JellyfinDesktop`, Jellyfin Desktop's web debugger instructions, or
Android WebView DevTools.

Sources: [Jellyfin's Desktop 2.0 announcement](https://jellyfin.org/posts/state-of-the-fin-2026-01-06/),
[Qt WebEngine version mapping](https://wiki.qt.io/QtWebEngine/ChromiumVersions),
[Jellyfin Desktop debugger instructions](https://github.com/jellyfin/jellyfin-desktop/blob/v2.0.0/README.md#web-debugger),
[Jellyfin Android 2.7.3 build versions](https://github.com/jellyfin/jellyfin-android/blob/v2.7.3/gradle/libs.versions.toml),
and [Android WebView DevTools](https://developer.android.com/develop/ui/views/layout/webapps/debug-webview-devtools-app).
