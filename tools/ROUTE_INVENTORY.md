# Jellyfin Web route declaration diagnostic

The F-14/T-VIS route matrix does not exist yet. `route-inventory.mjs` is an
early diagnostic, not that matrix and not release evidence. It parses one
supplied `main.jellyfin.bundle.js`, locates the webpack module that registers
both application and dashboard route providers, follows the named route
provider references and reports their statically readable `path` properties.
The output includes the SHA-256 of the exact bundle bytes. It rejects missing
providers and route paths whose value it cannot statically resolve.

```powershell
node tools/route-inventory.mjs <path-to-main.jellyfin.bundle.js>
node --test tools/route-inventory.test.mjs
```

The report preserves source module identities and path declarations. It does
not resolve nested route composition to canonical URLs, inspect dynamically
loaded route definitions, establish the provenance or completeness of the
supplied webroot, or verify that a route can render. It therefore cannot be
used as an allowlist, a complete route fixture, or a passing visual test.
The local 12.0–12.3 main bundles can exercise the diagnostic; those files are
not included in the source ZIP. The current 12.4 webroot is partial and does
not establish a complete 12.4 runtime.

Before T-VIS can qualify F-14, establish trusted runtime inputs, resolve the
registered route tree and all dynamic providers into a reviewed URL and
primary-control fixture, and fail on newly unaccounted routes. Exercise that
fixture in both look states across required layouts and directions, including
playback, metadata editing and another plugin's settings. Screenshot approval,
accessibility, overflow and interaction checks remain required by the plan.
