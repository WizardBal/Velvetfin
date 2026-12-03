# Development quality tools

Install Node.js 24.15.0 or later, then run `npm ci --ignore-scripts`. The
versions in `package-lock.json` are exact development dependencies and do not
ship in the plugin. ESLint 10 replaces the originally planned ESLint 9 because
the latter is unsupported; TypeScript 6.0.3 is within the supported range of
the pinned typescript-eslint release. Node 25.9.0 was used for the initial
checks. Root JavaScript uses ES modules; `tools/` and `plugin/tools/rig/e2e/`
have explicit CommonJS boundaries for the existing runners.

`npm run lint` and `npm run lint:css` require zero findings in authored JavaScript,
TypeScript and CSS. Errors, warnings and invalid lint configuration all fail
the commands. They hash inputs before and after lint to detect changes during
the run. The coverage gate still uses the uncovered-count limits in
`tools/coverage-baseline.json`.

The generated bundles and stylesheets are verified by `npm run build:check`.

F-05 moved the enhanced Details rules from `theme-core.css` to `home.css` so
native metadata/player theme gating cannot disable JS-owned layout styles.
The former lint baseline received a one-time transfer for that reviewed move.
The original `theme-core.css` from Git HEAD reproduced every
pre-move baseline count. Lint diagnostics inside its removed rules supported
all transfers below (media-range diagnostics belonged to the three removed
media conditions). Both destination and remaining-source counts were then
captured, reducing every unused allowance.

| Rule | Home before → after | Theme before → after | Original removed-rule diagnostics |
| --- | ---: | ---: | ---: |
| declaration-block-single-line-max-declarations | 49 → 66 | 17 → 0 | 17 |
| declaration-no-important | 23 → 64 | 75 → 34 | 45 |
| logical-css/require-logical-properties | 266 → 313 | 88 → 14 | 69 |
| media-feature-range-notation | 12 → 15 | 3 → 0 | 3 |
| no-descending-specificity | 33 → 67 | 43 → 3 | 35 |
| order/properties-alphabetical-order | 454 → 568 | 168 → 49 | 121 |
| property-no-vendor-prefix | 9 → 10 | 7 → 6 | 1 |
| selector-class-pattern | 78 → 177 | 286 → 187 | 136 |
| selector-id-pattern | 8 → 92 | 117 → 31 | 84 |
| selector-max-specificity | 20 → 103 | 115 → 27 | 87 |

Each Home increase is no larger than the corresponding original removed-rule
count, and each combined per-rule budget is unchanged or smaller. Actual new
debt was cleaned before transfer: added owner restrictions use zero-specificity
`:where()` gates for originally standalone selectors, retaining their exact
element matching and original specificity; moved rules received whitespace
and alpha-notation fixes. `:where()` was already used by the shipping CSS.
The new forced-colors outlines retain their necessary `!important`, while
unnecessary importance was removed from three outline offsets and the
JS-owned hidden synopsis. Native `outline: none !important` does not reset
`outline-offset`; the hidden synopsis has no competing display declaration.
The hidden storage overlay retains its important display rule. Combined
important warnings remain 98. These changes affect the shipping assets.

`eslint-plugin-compat` currently uses Browserslist defaults, not a verified
Velvetfin support matrix. Jellyfin Desktop 2.0 and Android 2.7.3 are known user
clients, but their actual engine versions and supported targets remain to be
established in M-2. Browser timeout and interval calls belong in
`core/scheduler.ts` and `core/deferred-job.ts`. New modular CSS can use
`!important` only immediately after a `/* velvetfin-allow-important: reason */`
comment explaining the need. The CSS lint gate ignores Stylelint suppression
directives. The quality tests count priority declarations in authored and
shipped CSS and enforce the cap of 20.

`npm run build` generates the assets that ship in the plugin.
`npm run build:check` checks that the committed copies match. The smoke command
`npm run check:smoke` exercises lint fixtures, TypeScript and the quality tests.

Use `npm run test:unit` for the JavaScript gate and `npm run test:browser`
for the browser matrix. `npm run test:server` invokes `python tools/check_server.py`,
which measures production coverage with xUnit and reruns the same named tests
against the packaging Release DLL. See [Testing](TESTING.md) for the pinned browser,
web fixture and .NET prerequisites.
