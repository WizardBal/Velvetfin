# RTL browser diagnostic

Run `node --test tests/browser/rtl-diagnostic.cjs` after installing the
documented Playwright browsers and `tools/test-deps` dependencies. The test
uses Chromium, Firefox and WebKit with the production Home script and styles
in an isolated browser fixture. It records the source bytes before the run and
fails if the script, either stylesheet, test or its bound Playwright and
offline-policy inputs change during it. The 48 cases are also required by the
source-hashed `node tools/browser/preview-regressions.cjs` supplement.

The fixture checks LTR controls as well as RTL track paging, logical arrow
labels and positions, progress fill, switch movement, hero and details styles,
the See all chevron, and an explicit LTR subtree nested inside RTL. It does not
exercise a real Jellyfin server, the physical Android app or the Linux desktop
app, and it is not an approved screenshot baseline.

Direction-dependent CSS variables follow the nearest explicit `dir="rtl"` or
`dir="ltr"` attribute. This avoids relying on `:dir()`, which is unavailable
in Chromium 108. A direction set only through the CSS `direction` property,
or one determined by `dir="auto"`, is not covered by this fallback. Actual
client engine versions and those cases need verification before claiming
complete RTL compatibility.
