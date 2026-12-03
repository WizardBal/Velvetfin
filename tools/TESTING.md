# Velvetfin verification

## Current scope

Velvetfin supports Jellyfin server and web client versions 12.0 through 12.4
(starting with public release `1.0.0.0`).

Packaging requires passing JavaScript, C#, browser, and installer checks. Source
hashes invalidate stale receipts after edits, and the DLL packaged inside the
release ZIP must match the Release DLL exercised by `tools/check_server.py` and
all five Jellyfin ABIs (`12.0.0` through `12.4.0`). Public releases require
Level 3 verification, screenshot approval, an 8-hour soak, and recorded device
checks.

## Dependencies and commands

Run the commands from the workspace root with Node.js, Python 3, the .NET 10
SDK and Bash installed. Use the project version from
`plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj` when
substituting archive and receipt paths. Historical runs keep their recorded
versions.

```powershell
npm ci
npm ci --prefix tools/test-deps --ignore-scripts
dotnet tool install coverlet.console --tool-path tools/test-deps/dotnet --version 6.0.4 --add-source https://api.nuget.org/v3/index.json
node tools/check_all.cjs
python tools/check_server.py --collect-platform
python tools/check_installer.py
python tools/check_packaging.py
python tools/test_release_hygiene.py
python tools/test_inventory.py
python tools/test_receipt_signing.py
python tools/test_release_program.py
python tools/test_server_log.py
python tools/check_hygiene.py
python tools/check_bindings.py
npm run test:browser
```

The contributor command `npm run check` collects server coverage for the local
operating system. Release qualification uses the combined Windows and Linux
report described under [Coverage gates](#coverage-gates).

`node tools/check_all.cjs` takes about 2 minutes. For one change, `node tools/check_all.cjs --quick hero preview` runs the test files whose names hold one of the words; with no words it runs them all in about a minute. Quick runs skip coverage and leave the gate's result files alone, so they count for nothing at release.

Use a Release build and a complete portable Jellyfin runtime for a native journey. The browser fixture bootstrap also prepares the browser dependencies.

```powershell
dotnet build -c Release plugin/src/Jellyfin.Plugin.Velvetfin
npm run test:rig -- --jellyfin .test-results/rig-runtime-12.2 --program --lane journeys --journeys J-02 --repetitions 1
```

The rig saves results in `.test-results/rig-receipts/`. Arguments after `--` go to the rig. Use `npm run test:rig -- --help` for other journeys, runtimes and archive options.

While a test run is active, if it produces no output for three minutes, inspect
the owned runner and its logs before continuing. Treat a stalled run as
incomplete; stop only the process started for that run if it is stuck, record
the evidence, and fix the cause before rerunning. Do not infer a pass from
silence. The unit runner enforces a 120-second per-test timeout and a 30-minute
run limit. It runs up to 12 test files at once (fewer on smaller machines);
more starves the browser tests without finishing sooner. Set
`VELVETFIN_TEST_CONCURRENCY` to a positive integer to override it.

For crash diagnosis on the full JavaScript runner, `VELVETFIN_TRACE_TEST_ACTIVITY=1`
records execution starts and completions with their source locations in
`.test-results/unit-tests.log` and flushes the log during the run. This
mode adds file writes and is for diagnosis. An unmatched start shows the
test was still active in the last saved trace. Attribution requires additional
evidence, especially with concurrent workers.

The bootstrap scripts install Coverlet at the version pinned in `test-deps/tools.json`. The explicit install command above is for manual setup. Git for Windows Bash is supported by the installer suite. On Linux/macOS use python3 if needed. Test dependencies and generated files are not shipped in the plugin.

The server gate also requires the official web distributions for all four stable versions in the runtime directories listed in `tools/rig/runtime-registry.json`. It exercises their actual `index.html` and `main.jellyfin.bundle.js` bytes and records their hashes. The compatibility guard uses the installed web build's own version banner; an unsupported or unreadable web build receives the standard client. Existing open pages retain authenticated, visibility-filtered read-only settings access.

The startup unit contracts in `check_all.cjs` and `test_release_program.py` also require the pinned official 12.2 SDK and Main bytes in `.test-results/rig-runtime-12.2/jellyfin-web/`. Their identities, network events and observed stack formats are synthetic/reconstructed; they read no historical run receipts and claim no native positive. Recorded-native reaudits are separate optional evidence audits, with their retained raw inputs and scripts; the source ZIP excludes those generated records. A fresh source checkout with the documented runtime/dependency prerequisites can run the mandatory unit contracts.

`npm run test:browser` builds the native fixture matrix, runs it in Chromium, Firefox and WebKit, and records actual outcomes in `.test-results/browser-verification.json`. The compatibility command `node tools/run_browser_matrix.cjs` runs the same implementation. After the preview regressions it runs each script in the `scripts` list of `tools/browser/preview-regressions.cjs` one at a time. Any nonzero exit fails the receipt. Scripts that take an engine argument run there in Chromium. The gate records expected negative-control diagnostics and fails on unexpected errors or external requests. The gate writes its own receipt. It covers geometry and native animation behavior in a browser. The rig journeys exercise a real Jellyfin server. Then build and inspect the source archive and create an isolated candidate.

The rig geometry audit records the document width, root/body overflow and containment, and effective viewport overflow. In standards-mode HTML, only when the root has `visible` overflow on both axes, the body is displayed, and neither has containment, the body's overflow propagates to the viewport. A propagated `hidden` or `clip` horizontal overflow does not by itself imply user page scrolling; nonzero root scroll position, ambiguous propagation, and out-of-viewport visible Velvetfin containers and controls remain faults. This follows [CSS Overflow 3 viewport propagation](https://www.w3.org/TR/css-overflow-3/#overflow-propagation). The three-engine wheel fixture exercises both propagated clipping and a user-scrollable root; the native stock control is diagnostic, not a release waiver.

From a clean checkout of the release source, use the project version and the
commit timestamp for the public catalog candidate. Keep the same `$candidateZip`
and `SOURCE_DATE_EPOCH` for the rest of qualification.

```powershell
$project = [xml](Get-Content -Raw plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj)
$version = $project.Project.PropertyGroup.Version
$candidateZip = ".test-results/candidate-flat/Velvetfin-$version.zip"
$env:SOURCE_DATE_EPOCH = git log -1 --format=%ct
python tools/source_zip.py
python tools/check_hygiene.py "deliver/Velvetfin-source-$version.zip"
python tools/package.py --candidate-only --flat
python tools/run_release.py --level 1 --zip $candidateZip
python tools/run_release.py --level 2 --zip $candidateZip
python tools/run_release.py --level 3 --zip $candidateZip --public
```

The candidate command checks the base gates and binds the exact flat ZIP against
the supported Jellyfin assemblies. Staging and candidate bytes stay under
`.test-results/candidate-flat/`. Identical inputs and timestamp produce the same
ZIP, and a different build needs a new version. The binder records the ZIP and
DLL hashes. Final verification checks those hashes, licences, evidence freshness
and coverage denominators, archive paths, the matching source archive and the
Level 1/2 receipts. The M-10 report is `.test-results/release-report.html` with a
JSON copy beside it. Run `python tools/test_flat_package.py` for layout,
tampering, frozen-rig and disposable-installer checks. The installer interruption
boundary manifest pins the current installer and the separate flat and nested
success paths.
The verifier selects the matching path from the exact ZIP bytes, with 1,832
required native phases for that layout. Run the required native interruption
and disk-full campaigns. Also verify catalog installation in Jellyfin and the
owner's TrueNAS shell workflow on the candidate. When the installer script
changes, capture and review both traces against archives containing the same
test DLL and version:

```powershell
python tools/controls/installer_interruptions.py --zip $candidateZip --trace-only
```

Trace-only results are diagnostic and cannot qualify a release or substitute
for review and native interruption runs.

Level receipts live at `.test-results/release-level-1.json`, `release-level-2.json` and `release-level-3.json`. Each records source, test, DLL and archive hashes; named execution artifacts; behavior IDs; environments; fault seeds; controls; and gaps. Level 1 runs the every-change subset and lists behavior executions outside that scope. Level 2 requires the complete automated inventory and matrix. The required stable versions, three browser engines and five offered layouts produce 60 environments and 5,040 named journey executions at three repetitions. Completion counts come from unique named executions, hashed raw fault traces and actual named assertion failures for controls. `--collect-only` audits existing results without rerunning them and fails for missing or stale evidence. An annotation declares traceability but proves no passing execution; the stubbed C# harness is unit evidence. A deliberately broken control's detection establishes test sensitivity and never counts as a positive behavior pass.

The runner invokes the actual pairwise configurations, each executed installer-line interruption, independent performance and leak validators, and screenshot preparation. Public Level 3 runs the full mutation campaign and requires the actual eight-hour soak. The historical private-beta waiver records the soak as waived and leaves its evidence absent. Passing retained lanes are reused only while their exact production source, DLL, ZIP and consumed runner inputs still match. `--force-lane NAME` explicitly reruns a lane. Logs and previous receipts are retained per launch under `.test-results/release-logs/` and `release-receipt-history/`. Raw performance, leak and soak inputs remain independent, so validating one cannot overwrite another's evidence.

The runner verifies the passing reports from every browser check before launching the native preflight or matrix. Level 3 checks the retained disk-full and Settings-save crash campaigns before starting native matrix work and rechecks them before mutation and soak. Use Level 2 for browser and matrix work while those recovery captures are pending.

The large-library Jellyfin 12.2 performance job also runs the five-second
mobile Home scroll in fresh Chromium phone contexts at 1×, 4× and 6×.
Preflight and release validation replay the retained frame traces from the
exact installed ZIP. Normal-speed dropped frames must stay at or below 5%.
The throttled captures must complete and their frame counts are reported.

For a shorter viability check before long campaigns, run `python tools/rig/run_matrix.py --level 3 --zip $candidateZip --preflight`, then `python tools/rig/validate_preflight.py --zip $candidateZip`. The separate validated preflight requires all 28 journeys once, nine unique profile/CPU measurements and four measured leak phases. The mixed-navigation phase checks the same document and user across Home, Details, See all and Search, and compares the fifth and fiftieth navigations after forced garbage collection. Each detached root remaining after navigation 50 requires individually verified stock Jellyfin ownership at both checkpoints, as specified in T-PERF-6. Any Velvetfin-owned or unexplained remaining root fails the phase. The preflight preserves full matrix and soak receipts. The required 60-environment matrix still runs separately. A failed measurement remains a blocker. The normal release runner validates this short preflight before starting a new complete matrix, and requires the complete matrix before the mutation and soak campaigns. Current complete matrix proofs can be reused without restarting the short preflight.

The complete matrix also schedules the 60 endpoint fault cases and the 12 scripted recovery scenarios separately on every required stable server version. Their independent receipts require every distinct runtime/case pair, the actual browser consumer, fault and recovery observations, server-state checks, offline monitoring and hash-bound raw records. A generated definition or claimed case count does not qualify an execution.

The independent conflict/clock lane adds three conflict cases and seven browser-clock profiles per stable runtime. It checks both save orders and fresh-context convergence, native/Velvetfin favorite agreement, real server-record restoration, actual local-date queries, preserved native scheduler/performance identities and real thirty-second DST/New Year crossings. It does not shift the server clock or substitute for server recheck or soak proof.

The delegated B.7 budget decision applies request and non-image transfer limits to Velvetfin's additional work. Each current-document request receives an ownership record; only complete native provenance permits exclusion, and every unknown owner is charged to Velvetfin. The entire network graph and complete-page totals remain in the report. No stock total is subtracted and numerical ceilings are unchanged. Duplicates are checked across the whole current document, including overlap with older requests. Hero/row visibility and layout shift remain absolute, while long-task counts retain the stricter whole-document limit until native-exclusive task attribution can be proved. The throttled single-task ceiling remains strictly below 200 ms. The bounded native stack observer is configured before navigation with actual CDP acknowledgments; its overhead remains included in the measured budgets. Missing setup, unresolved parents or stacks at the capture limit keep the request unproven and charged. Original response bodies are read after the timed snapshot through CDP, never a second HTTP request. Old whole-page measurements cannot be relabelled as scoped passes.

The v3 pre-reload warmup uses Node's monotonic clock for its 30-second deadline and the current browser document's monotonic clock for the 500 ms quiet interval. A browser anchor is sampled after the HTTP snapshot and followed by a frame and event-sequence recheck. Wall-clock readings are retained for audit, not used to equate the two clocks; their origins need not agree, as documented by [Node performance.timeOrigin](https://nodejs.org/api/perf_hooks.html#performancetimeorigin) and [High Resolution Time](https://www.w3.org/TR/hr-time-2/#time-origin). The independent verifier replays the captured barriers and request events. A proven initial worker completion can rule out overlap with a later authenticated reload without manufacturing a CDP terminal timestamp. Existing receipts retain their original schemas.

Offline native fixtures use Jellyfin's [documented Chromecast configuration](https://jellyfin.org/docs/general/clients/web-config/#google-chromecast): only the Chromecast entry is removed from the owned webroot's `config.json` plugins array. The shared runtime is never edited. The runner retains the original/configured hashes and semantic diff, verifies every other native file unchanged, and uses the same configuration for stock and candidate runs, all required versions, proxy and recovery starts. This neither patches native JavaScript nor waives an unexpected native error; real Chromecast device testing remains a separate after-install check.

Every rig scans the actual native server output after stopping its owned server. Unexpected Velvetfin warnings, errors, unknown severity or unreadable output fail the run and make it ineligible for release evidence. `server-log-verification.json` retains the exact log digest and complete matching records. Deliberately corrupt settings or logo-state recovery fixtures permit only their exact warning, owned path, category and reason, once. J20's intentional 404 and corrupt-image warnings additionally require a passing actual journey, matching independent provider-log events within the completed native task, error retry records, unchanged original image/backups, and the exact exception line; each proven download permits one warning. All controlling artifacts are hashed. Native Jellyfin warnings do not excuse a Velvetfin warning.

Library setup waits for both the expected physical media count and the actual native RefreshLibrary task to become Idle. Its fixed overall deadline scales with fixture size; a separate stall window resets only when the observed count or native progress increases. `--scan-timeout-seconds` and `--scan-stall-seconds` permit explicit bounded setup limits. These limits do not change performance budgets. The retained scan JSON and JSONL observations distinguish unfinished setup from a completed measured run.

For the complete user-route walk, generate a separate medium or large fixture with
`python tools/rig/make_library.py .test-results/<run>/route-library --tier medium --route-media --ffmpeg <ffmpeg-path>`.
Pass that directory with the rig's `--library medium --library-root` options.
The medium fixture retains 1,700 movies and 1,200 episodes and adds nine local
media files: two music tracks with lyrics, a home video, two photos, an EPUB,
an audiobook, a music video and a mixed-library movie. Its manifest declares
seven distinct library kinds; an empty duplicate cannot replace the populated
view during route selection. Default performance fixtures are unchanged.
`python tests/rig/test_rig_libraries.py` tests the generated catalogue, formats
and manifest contract; real ffmpeg generation and a native scan must still pass
before using the fixture for a route walk. Empty subviews and unplayed media
do not qualify book-reader, photo-viewer, queue or lyric interactions.

The `modern-list-photo-viewer` and `legacy-list-photo-viewer` cases use the
generated photo album in both look settings. They open the native card action,
require the selected photo to decode, reveal the native controls through pointer
movement, use Next and Previous, and exit back to the album. The recorded item
IDs must change and return correctly; a visible viewer alone is insufficient.
Full default axe audits and screenshots run with the viewer open.

The `modern/legacy-queue-audio-playing` and `modern/legacy-lyrics-audio-playing`
cases start the generated music album through native Details. They require real
media time to advance, pause and seek, then require both title and media source
to change on Next. Lyrics must contain the generated local text. Native mobile
context menus provide Lyrics and Stop where the desktop controls are hidden.
Stop must unload the audio source before the next journey starts. Media URLs
are compared in memory only; authenticated source URLs are never recorded.
The original `nothing-playing` cases remain part of the route walk.

The `modern/legacy-details-book-reader` and `modern/legacy-details-book-contents`
cases open the generated EPUB through native Details. They require the chapter
inside the reader frame, increase and restore its rendered font size, follow the
contents chapter, reopen and close contents, and return to Details. Reader and
contents have separate screenshots and full audits. A visible empty frame or a
font control that does nothing cannot pass these journeys.

Run `tools/real/probe-routes.js` separately with `VF_DIRECTION=ltr` and
`VF_DIRECTION=rtl`, using a different output directory for each direction.
The existing native browser launcher selects English or Arabic before Jellyfin
boots. Every capture checks the native language, both document direction
attributes and the computed body direction; changing `dir` after boot is not
RTL qualification. The translated native sign-out selector is tested against
the actual English, Arabic, Japanese and German bundle labels.
`VF_DASHBOARD_GRID=1` checks native dashboard card bounds, opens Settings through
both native Server and Paths headings, returns with Back, and requires unchanged
grid/card widths. It changes no Settings field.
`VF_BUTTON_ICONS=1` measures the real rendered gap between native MUI icons and
their labels, retaining button widths for the approved-build comparison. It
requires both icon positions on the dashboard and checks each button's computed
direction; native loading placeholders are left alone.

Reusable library caches must have a verified format2 byte fingerprint. The runner validates the source before cloning and the copied bytes/manifest before healthy-art replacements, retaining both proofs. Media hardlinks use independent run-local pools capped at900 links; NFO, JSON and logo files are independent writable copies. Actual source/local link counts and byte fingerprints are checked, so cloning cannot exhaust the shared cache's link capacity or silently use edited fixtures.

For backend timing coordination, an explicit `--server-performance --measurement-gate .test-results/<folder>` waits after real setup and before starting measurement. The runner prints its unique ready file and release file paths. The host writes the release JSON with the exact ready nonce, serverPid and `action: "start-measurement"` only after other CPU work has stopped. The default coordination wait is bounded to one hour and can be set with `--measurement-gate-timeout`. This local timing signal never approves release delivery or screenshots.

Pending NAS and device checks appear in `manual_gaps` and may be completed after a private beta is installed. Automated gaps and pending screenshot approvals always block delivery. Screenshot baselines require a person's deliberate approval; no runner approves a changed image automatically. Public release requires all three levels, no remaining manual gaps, and a trusted Ed25519 signature over the exact Level 3 receipt.

Prepare the actual retained journey images with `python tools/screenshots.py --level 3 --zip $candidateZip`. This writes `.test-results/screenshots/<stamp>/index.html`, `review.json` and its review digest, and leaves approval pending. The release report links to that exact gallery. Only after the person has reviewed and approved those images, use `--review-existing <prepared-folder> --approve-manifest <exact-review-SHA256> --approved-by <reviewer-name>` with the same `--zip`. Recollect the release levels after approval, then sign the final passing Level 3 bytes. Reusing a pending gallery never approves it or changes its digest.

For the full mutation campaign, install the pinned tools once, then run the driver. It mutates all three production browser scripts and the complete C# project, and runs the existing assertions. Compiler errors, unfinished campaigns and surviving mutants remain visible in the report. The initial targets are 80% browser and 85% C#; survivors require a new test or individually reviewed equivalence evidence. A dry run or partial campaign is never a release pass.

```powershell
npm ci --prefix tools/mutation --ignore-scripts
dotnet tool install dotnet-stryker --version 5.0.0 --tool-path tools/mutation/dotnet-tools --add-source https://api.nuget.org/v3/index.json
python tools/mutation/run_mutation.py --level 3 --zip $candidateZip
python tools/controls/run_controls.py --zip $candidateZip
python tools/perf/check_performance.py --level 2 --zip $candidateZip
```

The known-broken control runner checks the selected source anchors and test files before it copies fixtures or runs a baseline. Its errors name the affected control manifest.

The read-only `tools/perf/nas_probe.js` is pasted into a signed-in NAS browser after installation. Navigate through home, a feed, details and a library; provide `velvetfinNasProbe.identify(...)` with the installed candidate's version and DLL/ZIP hashes, then call `.download()` and `.stop()`. It sends no requests and changes no settings. Its receipt contains timing/count data, no URLs or item/account IDs. Missing browser metrics remain explicit limitations. Real rig performance, leak-cycle and eight-hour soak receipts are validated separately; the NAS probe cannot substitute for them.

Public releases require signed Level 3 evidence. Initialize a signing key in the private test-output folder once, retain the public key independently as the trusted verifier configuration, then sign only a passing Level 3 receipt after screenshot approval. The initializer refuses to replace existing keys. Never ship private keys.

```powershell
node tools/sign_receipts.cjs init --key-dir .test-results/signing
node tools/sign_receipts.cjs sign --receipt .test-results/release-level-3.json --private-key .test-results/signing/private-key.pem
$env:VELVETFIN_RELEASE_PUBLIC_KEY = (Resolve-Path .test-results/signing/public-key.pem).Path
python tools/verify_release.py --zip $candidateZip --public
```

Verify after every manual item is complete. With passing public verification and
the owner's approval, promote the flat ZIP and installer and generate the catalog
and checksums. Promotion copies the exact tested bytes into `deliver/`.

```powershell
python tools/package.py --public
python tools/package.py --release
```

Long lanes record the exact runner, imports, lock files and budgets they consumed.
Their receipts check every consumed input hash, production source, DLL and exact
ZIP.

The source ZIP excludes `.test-results`, `.artifacts`, `__pycache__`, build output, dependencies and private planning documents. `check_hygiene.py` checks those archive paths and scans shipped text for stale identifiers; only the listed migration code and its tests may mention the old plugin type.

## Real-server comparison

Use `VF_DETAILS_STYLESHEET=1` with `VF_ROUTES=^legacy-details-movie$` and the
current build. The native probe requires cold Home to leave the versioned
Details stylesheet unfetched. The probe holds its first response while opening
a real Home movie and verifies the controls keep their native layout until the
sheet arrives. Returning to the title reuses the sheet and reloading starts a
new styled Details document. Desktop, tablet and phone route checks also verify
that the saved look opt-out disables the sheet.

The route fixture records all 54 modern library tabs, including native label keys
in index order. `node tools/check_all.cjs --quick route_inventory` compares both
the router and library tables against installed Jellyfin 12.0–12.4 bundles,
requires the pinned 12.2 runtime, and checks that the real probe emits every tab's
address. These native inputs invalidate saved gate results when changed. Select
individual views with names such as `modern-movies-tab-5` (Studios) or
`modern-tv-tab-7` (Playlists). Missing libraries remain explicit unvisited cases;
the inventory check does not substitute for real-page audits.

The same fixture records all 26 legacy panels on Home, Movies, TV, Music and
Live TV, checked against the native HTML in every installed runtime. The probe
retains every legacy variant, including Favorites, search results and all
Details/list cases. Newly covered tabs must select their expected panel inside
the active page; cached legacy pages can share IDs and must not satisfy that
check. Use names such as `legacy-movies-tab-4` or `legacy-home-favorites` to
select these views. Missing content still requires suitable library fixtures.

The route probe runs axe's complete default rule set, including applicable newer WCAG and best-practice rules, and reports serious/critical findings. It does not filter to WCAG 2 A/AA tags. `node tools/check_all.cjs --quick route_accessibility` verifies this against real axe results: unnamed dialogs and buttons fail, and repaired names clear their findings. Earlier filtered audits do not establish acceptance under this broader check.

Use `VF_STORAGE_NAMES=1` with `VF_ROUTES=^dashboard-dashboard$` and `VF_ACCOUNT=admin` to check the seven native storage bars. The probe compares accessible names with their visible Typography headings and verifies determinate ranges stay within 0–100, without inventing values for indeterminate bars. Run desktop/tablet/phone with both look settings against the approved build. The result records headings and progress values, not server filesystem paths.

Use `VF_SESSION_MESSAGES=1` on the same route to check each native Send message button's accessible name, open its dialog and dismiss it with Escape. The native prompt has no Cancel button. The check audits each settled dialog, verifies its textbox and Send control remain, and requires zero message POSTs. Compare desktop/tablet/phone and both look settings with the approved build; no message is sent.

Use `VF_SESSION_CARDS=1` on that dashboard route to measure native fallback-card fills and text contrast with both look settings. On the disposable loopback rig it creates temporary authenticated clients, retaining one native session for each light-blue colour and logging out the others. It requires classes 2 and 3 in every measured state and logs out the retained clients afterward; it never replaces server responses or page markup. Cards with artwork are recorded separately. The focused `admin_look` test checks all five fills, artwork preservation, six native themes and both stylesheet orders.

Use `VF_SESSION_PLAYBACK=1` with the same dashboard route and a library containing `Rig Long Clip` to keep a real native player open during the comparison. At each size and look state, it checks playback-control names and the playback bar's accessible name and native 0–100 range, opens/dismisses playback information, resumes the video and pauses it again. The last state stops the video through the dashboard; player state must confirm each action. The artwork check requires the playing title in the accessibility snapshot, the native background image and light text to remain, and no redundant unnamed image role. These are native actions on the disposable video, not simulated session reports.

Use `VF_AVATARS=1` with `VF_ROUTES=^dashboard-dashboard$` to measure native dashboard avatar contrast. It inserts one warning into the exact disposable rig database, preserving its native GUID representation and reading it back through Jellyfin's API. The warning is a server alert so later device sign-ins cannot displace it. Every size must render it; every measured avatar glyph must reach 3:1 with either look setting. The fixture is removed in `finally` and its removal is verified through the native API. This option refuses non-rig database paths.

Use `VF_HELP_FONT=1` with `VF_ROUTES=^modern-mypreferencesdisplay$` to compare the native Display page's visible helper fonts with its page font. Every measured state must contain helper text and use the page's leading font, including personal opt-out. Full stacks are recorded to compare opt-out before/after; native body text includes CJK fallbacks that MUI's helpers omit.

Use `VF_BUTTON_GROUP=1` with `VF_ROUTES=^modern-movies-tab-0$` to measure the native Play All/Shuffle group. Every state must retain enabled buttons, round outer ends, square joined corners, its divider and adjacent geometry. Unit appearance checks cover both text directions, native opt-out and standalone-button preservation.

Use `VF_LIBRARY_A11Y=1` with `VF_ROUTES=^modern-movies-tab-0$` to require native thumbnail alternatives and named resume-progress bars with intact numeric ranges. The medium fixture supplies three resumable titles. The probe records the native image attributes and the full default axe audit; all applicable serious/critical findings remain part of F-14 acceptance.

Use `VF_LIBRARY_CREATE=1` with `VF_ROUTES=^modern-(movies-tab-6|tv-tab-6)$` to check native New playlist/New collection names at desktop, tablet and phone widths, with both look settings. It opens each original editor, verifies its name field, cancels through the native Back button and checks the collection/playlist count is unchanged. It never submits the form. Compare with the approved build; ordinary full axe findings remain independently recorded.

Use `VF_LIBRARY_FALLBACK=1` with `VF_ROUTES=^modern-movies-tab-5$` to check the two native light-blue Studio fallback colors. It requires at least 4.5:1 text contrast and 3:1 for unshaded mobile actions, accounting for translucent ink. Native fills and geometry are recorded for the approved-build comparison. Appearance tests cover all five colors, both stylesheet orders, artwork, centered/desktop overlays and six native themes.

The same flag on `^legacy-tv-tab-4$` checks legacy Studio links. This fixture's legacy name hash produces colour 3 without colour 2; the probe requires its actual populated colour, retains the two-colour modern requirement and rejects empty samples or poor contrast. Compare native tile fills, dimensions and action styling as well as label contrast.

Use `VF_TV_FOCUS=1` with `VF_DEVICES=tv`, `VF_ACCOUNT=admin` and `VF_ROUTES=^dashboard-users$` to check the native Users-card keyboard link. It waits for native focus animations, verifies the actual link and its corners, and detects ancestor paint/overflow clipping. The outer card must remain outside the Tab order. Compare with the approved build; native opt-out clipping is recorded without changing that behavior. The appearance regression also uses browser hit-testing, checks unchanged card widths, and verifies that unfocused cards regain paint containment.

Use `VF_USER_NAMES=1` on `^dashboard-users$` as admin at desktop/tablet/phone and optional TV layout. It checks every profile/menu name, opens a profile through both native actions, returns through browser Back, and requires all four native menu choices to remain. Account names, policies and configuration must be unchanged. No profile edits or delete actions are submitted. Compare with the approved build; ordinary full axe findings remain independently recorded.

Use `VF_PAGING_NAMES=1` on `^legacy-tv-tab-5$` with the medium fixture at desktop/tablet/phone. It checks all four native pager names, requires Previous to start disabled, advances to a different item/range with Next, and restores both through Previous. Run against the approved build and the current build; full axe results remain independent of action checks.

Use `VF_NATIVE_ROWS=1` on `^legacy-(movies-tab-4|search-results|details-series)$` with the medium fixture. The normal capture checks document width with both look settings. On native opt-out pages the action check uses desktop arrows, explicit touch-start/move/end input for horizontal rows, and a genre link/open/Back journey for the desktop wrapped grid. It requires movement and return to the first item without resizing cards or moving the document sideways. Synthetic scroll gestures do not exercise this Chromium touch path; the focused capture regression reproduces that difference.

Use `VF_TABLE_TEXT=1` on `^dashboard-activity$` as admin to compare native text widths and column geometry with both look settings. Matching cells must not become wider and headers must keep their native widths. The probe brings the Type column into the native horizontal scroller's viewport for screenshot review. The appearance regression loads the actual bundled Inter and native Noto Sans fonts, checks LTR/RTL and both stylesheet orders, and binds these font/style inputs into gate results. Native table data keeps its font; headings and controls keep the Velvetfin font.

Use `VF_PLUGIN_LOGO=1` with `VF_ROUTES=^dashboard-plugins(-pluginId)?$` to check the native plugin list and Velvetfin detail page. The probe verifies that Jellyfin serves the repository logo bytes, measures the image's safe margins and checks at least eight CSS pixels remain around the bright artwork after native cropping. The list image is visible at all three sizes; the native detail image is intentionally hidden on tablet/phone and must remain so. The rig preserves the image from archived/folder builds and uses `plugin/package/logo.png` for raw source builds.

Use `VF_PLUGIN_NAMES=1` on `^dashboard-plugins$` to check every native plugin-card link name. The rig's actual installed provider supplies a card without artwork. At each size and look setting, the probe opens that card, verifies its native detail heading, goes Back and verifies the same link remains usable. Existing artwork names must remain accessible.

Each route capture now records `viewportScroll.before/after` and returns the document to the top before measuring or taking the page image. It must settle at zero. This does not reset nested scrollers or move focus. Direct artwork captures can still scroll their native card into view; the following page capture resets the document again.

For the native admin drawer, use `VF_DRAWER=1` with `VF_ROUTES=^dashboard-libraries$`. At desktop/tablet/phone and with the look on/off, it checks the decorative logo alternative and native link text, opens/closes/reopens the mobile drawer, runs axe with the drawer open, and follows the brand link Home before returning to Libraries. Compare against the approved build.

For native library card names, use `VF_LIBRARY_NAMES=1` with `VF_ROUTES=^dashboard-libraries$`. It checks accessible primary/overflow button names, opens and cancels each editor through both the card and its native Manage library menu action, audits those dialogs after their opening and menu-closing animations finish, checks information-banner contrast, and verifies that saved library locations/options remain unchanged. Run all three sizes with the look on/off against the approved build.

Use `VF_LIBRARY_PATHS=1` for the same library journeys plus folder-removal names and native confirmation/cancel. It checks the displayed path's accessible name without writing that path into its result, opens the removal confirmation, cancels it, and verifies the folder rows and saved library settings remain unchanged.

Use `VF_LIBRARY_PROVIDERS=1` to check every visible provider checkbox's accessible section/name and toggle then restore one checkbox of each native provider-control type in each editor. It retains the card/edit/menu checks and verifies saved library settings remain unchanged. The original approved-build editor audit supplies the missing-label comparison.

Add `VF_DRAWER_GROUPS=1` to check the five accessible section names, retained links, keyboard collapse/expansion of Libraries, and native Display navigation with Enter. The mobile drawer also traverses 28 Tab and 28 Shift+Tab stops, requiring focus to remain inside the open drawer and visit at least ten distinct controls. Each case establishes the native section's starting expansion state. Section semantics are recorded before keyboard actions so an unrelated native keyboard failure cannot hide the section results; the action failure still fails the probe.

For native metadata contrast, use `VF_TREE_CONTRAST=1` with `VF_ROUTES=^dashboard-metadata-item$`. At each size it measures selected, selected-and-hovered, and hovered rows with the look off, requires 4.5:1 text contrast and 3:1 item-type icon contrast, and verifies that Jellyfin's original blue backgrounds are unchanged. The normal route axe scans still cover both look settings.

For metadata removal controls, use `VF_METADATA_NAMES=1` with `VF_ROUTES=^dashboard-metadata-(item|dialog)$`. It checks each button name in the page and dialog at all three sizes and with the look on/off. The dialog check also removes one genre and credit through their native buttons, saves, verifies stored metadata, then restores the title, genres and credits.

For F-14 metadata tree accessibility, add `VF_TREE=1` with `VF_ROUTES=^dashboard-metadata-(no-item|item)$`. The route probe checks the initial expanded state, closes/opens the native tree with arrow keys and its pointer toggle, and verifies that the tree item announces each state while decorative icons carry no expanded state. Run desktop, tablet and phone with the look on and off against the approved build.

For F-14 mobile zoom, add `VF_ZOOM=1` to the route probe with `VF_ROUTES=^modern-search-empty$` and `VF_DEVICES=tablet,phone`. It sends a touch pinch, checks that the visual viewport reaches 200% (with gesture tolerance), and restores the scale after measuring. Both look-on and personal opt-out states must pass; the axe scan must also lose its `meta-viewport` finding. Compare with the currently approved build.

Start here for anything a person sees or waits for. `tools/real/run-probe.sh` installs a build on a real Jellyfin 12.4 server with 2,900 items and runs one probe: `probe-lcp.js` for Largest Contentful Paint and API calls, `probe-hover.js` for reaching a card's buttons, `probe-routes.js` for every route in `tests/browser/fixtures/routes-12.x.json` at desktop, tablet and phone with the look off, on and forced (screenshots, axe, sideways overflow, a contact sheet), and `compare-run.js` (through `rig.py --browser-entry`) for Home, libraries, arrows and details. Compare with build 24 first. This library is smaller than a real one, so always confirm speed on the owner's server.


The F-14 player route probe needs a `Rig Long Clip` movie in the disposable library: a 120-second, 640x360, 12fps H.264/AAC clip with the solid colour `0x18b45a`, plus English default and Japanese external SRT tracks with cues spanning the clip. Generate the video with the rig's ffmpeg (`-f lavfi -i color=c=0x18b45a:s=640x360:r=12:d=120 -f lavfi -i sine=frequency=440:duration=120 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest`); name the subtitle files `<video>.eng.default.srt` and `<video>.jpn.srt`. Keep this in the run's temporary library copy, update its manifest count/fingerprint, and pass that folder through `VF_LIBRARY`. The probe requires visible green pixels and exercises native pause/resume, seek, subtitle selection and exit; a black fixture cannot detect a covered picture. Compare against the previous approved release build.


For F-02 and T-PERF-2, run `probe-lcp.js` with `VF_MEMBERSHIP=1` and `VF_HIDDEN="TV Shows"`, using the same real library for the approved and current builds. This mode measures cold Home and five rendered row visits spread from 31 to 120 seconds after Home settles. The membership budget allows one complete visible-title inventory with at most `max(1, ceil(titleCount / 5000))` pages per visible library, followed by zero additional inventory requests or bytes for ordinary row visits within the five-minute cache period. Only a verified native library change can justify a new inventory during the observation. The result records actual decoded JSON bytes and transferred body bytes separately. It rejects incomplete observations, missing or repeated inventories and any `Limit >= 100000` call. The whole-Home budgets in `tools/perf/budgets.json` apply separately. `tests/unit/check_visibility_revision.cjs` also covers cache expiry, notifications, ownership changes and incomplete reads.

For the See all Back check, set `VF_BROWSE_BACK=1` with `probe-feeds.js`. The probe opens Latest Movies through See all, holds the browser's Back traversal while activating the feed's Back button twice, then lets native history return to Home. It requires one request and visible Home cards. Set `VF_BROWSE_BACK=header` to activate the native Home link after the first Back press and verify that it closes the feed immediately.

For Home teardown, use `VF_HOME_OFF_HEAP=1` with `probe-rows.js`. Toggle Home off through Customize and let the same document return to Jellyfin's Home. The probe checks for row-loader reads on loaded cards, verifies that an intentionally held row makes the heap check fail, releases the control and requires zero old rows. Enabling Home again must mount fresh rows on the same document.

For T-PERF-4, use `VF_MODES=touch-scroll` with `probe-rows.js`. Run the approved and current build separately on the same fixture with the host idle. Set `VF_SCROLL_CPU` to `1`, `4` or `6` and run one rate at a time. The mobile Chromium profile requires the page to start at the top, then sends trusted touch swipes through real Home rows for five seconds. The probe reports distance, elapsed time and compositor frame counts. At 1× it returns failure above 5% dropped frames. At 4× and 6× it reports the result. The Android app and physical-device checks remain separate requirements.

For L-23's single-library catalog scan, also set `VF_CATALOG_PAGING=1` with exactly one visible movie/series library containing more than 1,000 titles. It requires consecutive 1,000-item source windows, every native title returned once, and no duplicate records; the result includes catalog response body bytes for comparison with the approved build.

For two populated visible title libraries, set `VF_CATALOG_PAGING=two` instead. It checks the native Movie/Series total separately from the membership inventory, then verifies consecutive 1,000-item windows and exact returned counts for each parent. Run each build alone on the same fixture.

T-01's HLS classification contracts run with `node tools/check_all.cjs --quick native_hls_classification native_hls_proof` and `python tools/test_native_hls_classification.py`. They use synthetic observations and the pinned native Jellyfin bytes. Velvetfin source, DLL and ZIP hashes are recorded and matched within the current sealed run, never compared with a fixed historical build. The native error, creation caller, actor/session/tracks and playback recovery requirements still apply; a missing or mixed artifact identity cannot qualify a console error. These checks do not qualify an actual release's playback.

For F-04/T-PERF-5, use `probe-press.js` with `VF_LATENCY=1`, `VF_CPU=1,4`, `VF_REPEATS=10`, `VF_OFFSETS=120,420`, `VF_SURFACES=library,poster`, `VF_PLACES=top` and `VF_SPOTS=centre`. Run it alone against the approved and current builds on the same real library. Each surface and CPU rate needs twenty preview and navigation samples. Preview latency runs from the end of the 480 ms dwell to the first frame with a visible preview. The press offset starts on that frame, and click latency runs from trusted pointer release to the actual hash or History API route change. Normal-speed p95 limits in `tools/perf/budgets.json` are 120 ms and 150 ms. The testing plan reports throttled timings. Missing measurements, incomplete samples and failed navigation fail at every rate. `tests/unit/check_library_card_clicks.cjs` tests the monitor with deliberately delayed browser actions and rejects false zero timings. A failed probe makes the runner exit nonzero and retains the sample details in `probe.json`.

## Coverage gates

`coverage-baseline.json` holds the maximum uncovered counts shared by unit, server and release verification for every version, including 1.0.0.0+. Caps use counts, not percentages, so deleting tested code does not fail the gate. Lower caps after a valid complete run reports fewer; never raise them. Module moves carry existing gaps without resetting the baseline. There is no blanket 100% gate; meaningful changed-behavior and thorough critical-path tests remain required.

- `check_all.cjs` uses pinned Istanbul AST instrumentation on the complete production velvetfin.js, boot.js and dashboard script in configPage.html. Instrumentation runs before unit fragment selection, so isolated tests cannot reduce the denominator. Each instrumented process records a start receipt and a uniquely named completion; missing, orphaned or malformed completions fail the coverage report rather than silently omitting that process. Test exports are added after instrumentation. Startup, DOM events, account isolation, permissions, caches, failures, retries, modal keyboard behavior and deterministic delayed responses run across the suite. No production ignore directives or excluded production files are used.
- Reports: `.test-results/coverage-full/index.html`, `coverage-full-summary.json` and `coverage-full.json`. The dashboard script retains its original HTML line numbers. Older V8 source-range reports are superseded by these standard statement/branch/function/line measurements.
- `check_server.py` runs the named tests in `tests/server` with Coverlet and again against the normal Release assembly. Both runs must report the same complete passing test inventory. It also compares browser contracts against the authenticated schema and focus-token probes. Use `--collect-platform` on Windows and Linux with the same source, test inputs and official web fixtures. Place `server-platform-windows.json` and `server-platform-linux.json` in `.test-results/` and run `--combine-platforms` to replay the combined result. The default command collects the current platform and then verifies the pair. The gate matches production source locations before combining coverage, applies the existing uncovered-count caps, and records the selected Release assembly hash for packaging. The reports include both native inventories and `server-coverage.json`, `server-coverage.cobertura.xml`, `server-coverage-summary.json`, `server-tests.log` and `server-xunit-tests.log`.
- Run one named xUnit test with `dotnet test tests/server --filter FullyQualifiedName~ConfigurationDefaultsTests.FreshInstallUsesTheCurrentDefaults`. Journal mode-bit checks require native Linux.
- Unit/integration tests cover middleware, caching/compression, malformed inputs, authentication, migrations, host reflection, legacy settings copies, the retired artwork task's compatibility and legacy logo-state preservation, and startup failures. Current exact totals are recorded in server-coverage-summary.json.

Code coverage records executed paths. It does not prove every server/client integration is correct.

## Browser integration

The cold-home startup cases begin with no signed-in user and verify that the runtime reads the unavailable account before sign-in. The fixture records account-scoped requests and media insertions through the first completed Home. It requires real Featured and feed media owned by the signed-in account, with no early requests or foreign cards. The cases wait past the five-second account monitor and check that the carousel and feed cards remain visible, native home sections stay hidden, account switches replace all cards, and signing out/back in restores one home. Desktop, mobile, later sign-in and delayed preference reads are included. A negative control restores the 1.2.0.18 monitor's missing remount and must reproduce the disappearing home. These cases run in a visible iframe viewport so the production IntersectionObserver loads rows normally. Unit tests exercise both ready-poll/account-monitor orderings and stale sign-out/hidden-page continuations.

The stale-account case starts with the fixture's ApiClient already signed in. It plants a second viewer's ID in the first viewer's Velvetfin cache slot, observes the cache read, then checks the preference and media requests and rendered cards through the first completed Home. Jellyfin credentials are outside this fixture's changes.

`tests/unit/check_home_refresh_pending.cjs` covers initial and live Home row coalescing, the dirty refresh after a pending response, and stale actor, cache and page guards (VF-0466). Its live case checks request counts, non-overlap and published card IDs across both responses. Native run 260 established the duplicate NativeResume request; the source change coalesces that work.

`check_boot_home_readiness.cjs` instruments the production boot script and checks confirmed server/person caches, pending native identity, concrete mismatches and errors, preference decisions, bounded fallback, cleanup and fail-open conditions (VF-0467). A native Alpha7 diagnostic observed the cached mask retire while the user ID was temporarily null; the updated boot retains it until identity resolves or another retirement condition occurs. Its DOM selector assertions do not establish native geometry, and the updated production candidate still requires a fresh performance capture.

Home overlaps the authenticated private settings read with the pending personal preferences read for a current visible Home. This can make one speculative settings request for a user whose preferences subsequently opt out; the opt-out decision does not wait for that request. Disabled Home, TV layout, hidden, detached or non-current pages do not start an extra read, and overlapping starts for the current actor coalesce. `check_home_prefetch.cjs` checks that these pages start no read, and `check_home_settings_prefetch.cjs` checks a second visible Home, the overlap and stale actor/page continuations (VF-0465).

The separate `performance-cpu-diagnostic-cli.js` is a diagnostic browser entry for a frozen rig capsule and the sealed 12.2 small fixture. Set `VELVETFIN_CPU_DIAGNOSTIC_RATE` to `4` or `6` (default `6`) before launching the rig with `--browser-entry performance-cpu-diagnostic-cli.js` and its frozen `--runner-dir`. The rig passes its existing `journeys` directory; the CLI creates `cpu-4` or `cpu-6` beneath it and refuses to overwrite a prior diagnostic. Its launch manifest and console output identify the absolute receipt path. It retains the raw `.cpuprofile`, absolute native long-task observations and input identities, and bounds profiling to 60 seconds. Profiler overhead changes timing: this evidence is diagnostic only and never qualifies performance budgets or scores. A native diagnostic has not yet been qualified by these source changes.

Featured warms artwork and per-series NextUp metadata for the active and following slides, then warms each later choice once when selected or upcoming. After the first row and the hero image, Home starts its remaining rows top to bottom, three at a time (two on a phone, none with Save-Data on); rows near the screen go first through a 240px lookahead; startup still forces the first nonempty row to load. `check_hero_cold_budget.cjs` covers carousel loading and actor ownership, and `check_lazy_geometry.cjs` executes the exact production Lazy initializer in Chromium, Firefox and WebKit at desktop, mobile and TV viewports. The geometry control requires metadata at 120px below the viewport, defers it at 600px, and checks scrolling and duplicate requests. These local contracts do not prove the native cold-home request, byte or timing budgets; exact candidate performance captures remain required.

Card and library artwork keeps its source deferred until it is within 128 pixels vertically of the clipped viewport. Horizontally clipped cards stay deferred. One observer releases loaded or abandoned targets, and account, hidden-library and component changes retire queued sources. Browsers without IntersectionObserver retain immediate source assignment. `tests/unit/check_card_image_budget.cjs` covers ownership and component cleanup. `check_card_image_geometry.cjs` runs the extracted production image code with real images and native intersection in all three engines at phone and desktop sizes. Native Jellyfin runs qualify layout and performance separately.

The first account-monitor tick preserves an already pending preference read only when its retained caches and work belong to the same user, client and server. Remembered Browse pages also require that full actor before restoring cached titles. Empty mixed or untyped feed parents may share one small recursive membership probe across typed queries: pruning requires exact empty Items and numeric total zero. Missing or invalid counts, nonempty results and failed reads retain normal queries. Proof expires within five minutes and is invalidated by actor, hidden-library, view-generation, library-change and explicit-refresh boundaries; library names and Browse pagination remain unchanged.

Measured performance contexts disable duplicate JavaScript Error-stack allocation for fetch/XHR while retaining complete native Runtime/CDP ancestry, raw traffic and absolute timing observers. Unproven ownership remains charged, and previous measurements retain the instrumentation they actually executed.

Guide 2.1 settings-recovery unit cases fail the first two settings reads and require the same home to recover within ten seconds without navigation or cached empty rows. Failed settings reads share a one-second throttle. Automatic startup retries use delays of 1, 2, 4, 30, 120 and 600 seconds, capped at 600 seconds; library-list and index recovery retains 30, 120 and 600 seconds. Phase changes reset attempts and replace pending timers. Successful recovery cancels obsolete retries and rebuilds once, with actor, client and server ownership checked across asynchronous work. Native fault executions and the independent M4 discovery/current-replay floor remain required.

The matrix runs production Velvetfin code/styles with upstream Jellyfin action dispatch, season/list renderers and native card/list/image CSS. The episode page uses the real renderMoreFromSeason controller and a sanitized native rendered card snapshot at the card-renderer boundary. API responses, translation, media-info and routing are explicit service boundaries.

The matrix scenarios cover widths 320/375/768/1440/3840, RTL, missing artwork, long/non-Latin titles, specials, empty/single/100-episode lists, 600ms delayed responses, native action identity, TV layout and theme opt-out. The prior 1.2.0.11 stylesheet must reproduce the vertical-slice bug as a negative control. Episode and movie tests require audio/subtitle/video controls to stay inline with visible labels and current values, including subtitle Off, long track names, disabled video information and native change events. Dropdown checks require content-sized rows, centered chevrons, equal trigger/menu widths, rounded corners, wrapping options and viewport bounds in desktop/mobile/RTL layouts. Unit tests cover keyboard navigation, disabled/hidden/grouped options, asynchronous option/label replacement, outside/scroll/navigation dismissal and exact native-node restoration. They reject a playback-settings modal. Episode tests also cover missing season metadata, wrapping sibling cards, native delayed autoscroll and the complete inline synopsis. The actual upstream scroller and scroll-button attachment/detachment callbacks run as DOM custom elements, with the scroll engine and module transport as service boundaries. Delayed imports across opt-out/restoration must leave exactly one valid control pair; disabling the guard is a negative control that must reproduce duplicate native controls.

Customize browser scenarios first exercise visible-header placement against recorded native React/legacy DOM. The old 1.2.0.16 placement function is a required negative control: it must reproduce the hidden-header handoff failure. Current checks cover retained listeners, attribute-only visibility changes, replacement, uniqueness, a missing adjacent action box and avatar overlap. Header attributes are observed only on headers/ancestors, not all cards. These scenarios then exercise the production panel and preference code with explicit storage/library service boundaries. They check collapsed descriptions, non-overlapping titles/toggles, secondary text limited to two lines at narrow widths, native button actions, visibility summaries, service-layout consistency and reset persistence. Unit scenarios additionally check account isolation, fresh sessions, reset scope, existing Off states, administrator-disabled feeds, all-off recovery and stale-account edits.

The global Velvetfin overlay scale is authored in `Web/src/styles/tokens.css` and emitted in `home.css`. Customize uses 1350, the library preview and detail page use 2000, the detail overlay uses 2001, and the Cast dialog uses 3000. The detail rules include fallback values because the theme can be loaded without Home. Customize sits above the fixture's app bar (1000) and below the MUI snackbar reference layer (1400); Jellyfin's native dialog layer has been observed at 999998/999999. Local card and component z-indices are relative to their own stacking contexts and are not part of this global scale. Ancestor stacking contexts can also constrain the library preview and detail layers. The Customize browser fixture uses a synthetic fixed snackbar at 1400 and checks hit testing with the snackbar both before and after the scrim in DOM order. It does not establish the layer used by every Jellyfin version or client; verify that on the supported native clients separately.

The actual native image loader runs with real browser image loads and animationend events. Tests require the Velvetfin 1ms fade, fully opaque loaded artwork, blurhash/fallback-icon cleanup, no home-card fade, and unchanged 500ms native behavior outside the Velvetfin scope.

Native modal startup has one source-bound qualification in `plugin/tools/rig/e2e/native-startup-replacement.js`: Jellyfin 12.2 with the exact served native main/SDK hashes and pinned WebKit 26.5 revision 2336. A non-pausing Inspector probe must observe native `updateUrl` replacing its current CONNECTING socket, within the first document's five-second startup interval. Qualification also requires successful authentication and a real matching current-user GET, the same user/server/token and ApiClient/SDK/wrapper lifetime, and a uniquely joined replacement socket with HTTP 101 and a real KeepAlive frame. Raw console and socket records remain intact. Changed sources or versions, debugger pauses, incomplete or ambiguous joins, authentication failures, Velvetfin caller frames, later failures and additional unjoined errors remain blocking. This does not qualify native ActionSheet rejection or other native errors, and changes no production or Jellyfin code. The independent release qualifier must verify the raw contract rather than trust the browser runner's classification flag.

Startup evidence version 2 additionally hashes `Debugger.getScriptSource` for the exact resolved session/script ID. Native handshake timestamps and wall-clock anchors must establish event order independently of receipt arrival. The old socket must be CONNECTING at the native close probe; a later HTTP 101 is acceptable only after that probe, with no application frame and only a known normal opcode-8 close payload. Unknown frames, missing native clocks, duplicate joins and malformed close payloads remain blocking. Older receipts without these fields cannot be retroqualified.

Version 3 retains the actual SDK and Main `Debugger.getScriptSource` replies (method, params, session/script ID, URL, times and `response.scriptSource`) and the current-user HTTP response body. Both validators rehash/reparse those bytes and reject inconsistent aliases. The independent `tools/native_startup_evidence.py` API requires trusted row identity and returns only eligible console/socket-error indices; it ignores runner classification/pass flags. Raw244 and its earlier derived replay remain unchanged and cannot satisfy this stronger raw-reply contract.

Version 4 additionally requires full observation from the first owned document through its original five-second deadline. Only a captured native CONNECTING replacement probe plus the corresponding native early-close error incurs this wait. Clean startup and events outside that original window perform no large source reads and receive no annotation. Native listeners remain installed, source reads stay after bootstrap and within the original deadline, and raw same-session `Runtime.evaluate` replies must show the same actor, ApiClient/SDK/wrapper, document clock and observed replacement OPEN at or after five seconds. The raw reply also retains intermediate native state rows, so a restored actor change cannot disappear. Final command delivery must finish within one further second. Missing/short coverage, changed actors, an early replacement close, failed commands and old v3 records cannot qualify. Stock248 remains historical causal evidence; it does not establish v4 observation coverage.

Central capture is owned once per native page by `native-startup-context.js`, armed before its first owned document by NativeSession or SessionDiagnostics and finalized before action control returns. A reload or actor change cannot renew the scope. The exact-snapshot adapter preserves all raw arrays and recomputes console/socket-error indices separately for setup and unsliced diagnostics. `tools/native_startup_context.py` independently derives authority from hash-bound owned run-summary/fixture/browser metadata and actual pinned runtime bytes, then checks the initial document, bootstrap and raw v4 proof. Common journey/setup guards accept only those indices. Missing authority, unsupported engines and unmapped bespoke consumers remain strict; current endpoint/scripted corpus producers remain Chromium and receive no WebKit allowance. No global warning/error rule changes. Source copies use frozen imports while runtime/fixture data resolve from the actual workspace root.

The startup observer retains native source response objects and parsed/resolved script references during bootstrap, then reads both original response bodies and exact script sources only inside `completeInitial`, after the caller verifies the actual native identity/socket. The probe and native network recorder remain installed before navigation and never pause execution. The same five-second proof deadline and all raw-byte/error guards still apply; unavailable or late source proof fails closed.

Every nonempty probe stack frame must fully parse as an executed, byte-pinned SDK or Main URL in the same native protocol session. Queryless stack URLs require those actual raw script proofs. Only one exact top `eval code@` frame from the non-pausing Inspector probe is permitted. Unknown callers, other native libraries, missing URLs, truncated/unparseable frames and additional eval frames remain blocking even when SDK/Main frames are also present. Immutable stock248 supplies historical evidence for this stack derivation only; it lacks v4 observation coverage and cannot qualify a startup allowance. Older executed receipts and their classifications are not rewritten.

For the 12.2 Chromium native-auth transition only, the runtime and independent verifier must agree on each exact diagnostic index and its owned native source, frame, action, actor and authenticated replacement. Tokenless SDK socket failures before a completed sign-in can qualify only with the actual browser authentication response, same-user current-user response, and live 101/KeepAlive replacement. The three native anonymous GETs (`System/Info`, `UserViews`, and `SyncPlay/List`) and old-token or tokenless SDK socket retries during a completed logout additionally require the same native Authorization, token and device to return 200 for the actual user before logout and 401 after revocation, all observed logout POSTs to succeed, and a subsequent authenticated replacement with a new token. A captured literal `null` token sentinel is accepted only for those routes with the exact pinned SDK header source, resolved native Main logout ancestor, same-account restoration and those same controls; this establishes the literal header, not the runtime value of a JavaScript variable. Closely spaced failed sockets require unique nearest token-bound event joins; ties and event reuse fail. Unknown callers, authenticated later failures, other routes and HTTP 500 remain blocking. Raw diagnostics and control bodies are retained; earlier receipts without the pre-logout positive are not qualified retroactively. Mandatory synthetic contracts live in `tests/unit/check_native_auth_transition.cjs` and `tools/test_native_auth_evidence.py`.

J23 also records test-only Native `WebSocket.close` calls before the first document. The observer preserves the native call and stores only token hashes; its executed bytes, context, document and candidate connecting socket are independently checked. This is evidence collection only: it does not qualify a warning, and a missing or ambiguous target, caller or context remains a failure.

## Installer integration

`check_installer.py` executes the actual Bash script in disposable workspace directories. Docker, root identity and ownership operations are service shims; the tests cannot access or restart the NAS. Tests cover explicit updates, replacing only the matching version, staged replacement/rollback, old-name backups, downgrade rejection, ownership on directory creation, archive discovery excluding source ZIPs, missing/invalid archives, non-root execution, missing containers/config mounts, multiple containers and explicit selection. Bash syntax is checked too.

## Loading diagnosis on the NAS

The library renderer budget covers 1,000 cards, zero added metadata requests, synchronous rendering while hover metadata is pending, bounded per-account caches, deduplication and retry. Promise-controlled delays ensure a fast NVMe cannot hide the tested latency paths. These tests measure plugin work, not storage throughput or GPU painting.

The optional loading_diagnostics.js can be pasted into Jellyfin DevTools. Navigate to a slow page, then run:

```javascript
velvetfinLoadingDiagnostics.report()
velvetfinLoadingDiagnostics.stop()
```

It sends no data and removes observers/listeners on stop. Reports group resource duration/TTFB and browser long tasks without URLs, item/server IDs or credentials. DOM timing is a best-effort indicator, not an image decode/paint metric.

Compare the same library in the same browser/device with Velvetfin on/off, with cold and warm image caches, and capture a browser Performance trace. Keep layout, zoom and DevTools settings constant. Server TTFB includes network, database, disk and server work; it does not identify which drive caused a delay. Do not attribute a delay to SATA/ZFS or to Velvetfin from fast Windows fixture results alone.

## Release-year semantics

Unit regressions require both movie and episode queries to use MinPremiereDate at January 1 of the current local calendar year and MaxPremiereDate at the end of the current local release day (23:59:59 UTC for that calendar date). Defensive filtering excludes old, future, missing and invalid release metadata and unrelated series returned by a provider. An older show with an episode released this year qualifies. Tests cover the shared home/See all loader, empty years, local New Year rollover and leap-day releases. Added-to-server feeds retain DateCreated/DateLastContentAdded ordering and no release-year filter.

100% coverage counts executed paths. The header regression demonstrated a gap in the earlier simplified DOM fixtures, which did not model a retained hidden legacy header. Header visibility assertions and the failing previous-version control are separate evidence from coverage percentages.

## Velvetfin 1.2.0.18 release-review additions

The current installation uses Velvetfin configuration and preferences; migration from Marquee installations is not supported. Every version comes from the csproj; release gates compare it to the exercised DLL and staged metadata.

The real bind runner loads the release DLL in a collectible AssemblyLoadContext against official Jellyfin 12.0.0 through 12.4.0 assemblies. It checks the loaded Jellyfin version, resolves metadata references, JITs methods and constructs the plugin. Run `python tools/check_bindings.py $candidateZip` with the finished candidate ZIP. Packaging requires current hashes and the same tested DLL. The production assembly must contain no System.Net.Http type references.

Additional regressions cover failed/unconfirmed preference reads, per-field cross-device merges, hidden-library failure/backoff, account-switch removal, stale results, bounded metadata caches, shared watched/My List state, lightweight service metadata, details rollback, carousel listener/timer disposal, local-day and seven-fractional-digit dates, release episode pagination, genre IDs containing separators, RTL rows, native playlist/collection dialogs, immediate Home navigation, backdrop drags, header title slots, text-node option updates and multi-server boot preferences. The browser matrix includes scrolled modals under native page containment and an intentionally broken placement control.

Featured tests cover collection IDs, fallback name stems, one franchise per lineup, recent-history expiry/caps, unavailable storage, per-user choices, empty My List fallback and stale-account responses. History remains device-local and is never sent to any server.

## Current Velvetfin recovery evidence

Level 3 requires separate native installer-interruption, disk-full and
settings-save crash results. The installer-interruption suite covers each
recorded command boundary on a fresh install, an exact-candidate reinstall,
and an update from the legacy-nested fixture package. A `--trace-only` capture or
`--fixture-only` run is diagnostic and cannot qualify the release.

The disk-full suite uses an owned bounded virtual disk and checks each required
server runtime before, during and after recovery. Capture it separately with
the VHD tools, then validate the exact suite and candidate:

```powershell
python tools/disk_full_evidence.py --suite <retained-suite> --zip $candidateZip --output .test-results/disk-full-verification.json
```

The collector and independent verifier replay the retained raw evidence. They
do not launch privileged VHD captures automatically.

The native settings-save diagnostic updates settings on a disposable Jellyfin
server and restarts the rig-owned process. It accepts the dedicated
`.test-results/settings-native-temp/velvetfin-rig` run root, a loopback address
and the rig's owned listener. Run each boundary serially with a local Jellyfin
runtime and pass its reported run directory to the inspector.

```powershell
New-Item -ItemType Directory -Force .test-results/settings-native-temp | Out-Null
$env:TEMP = (Resolve-Path .test-results/settings-native-temp).Path
$env:TMP = $env:TEMP
foreach ($boundary in 'prepared', 'truncated', 'written-unflushed', 'flushed') {
    $env:VELVETFIN_NATIVE_SETTINGS_BOUNDARY = $boundary
    python tools/rig/rig.py --jellyfin <runtime-directory> --runner-dir plugin/tools/rig/e2e --browser-entry settings-crash-native.js --keep --library empty
    if ($LASTEXITCODE) { throw "Native settings diagnostic failed at $boundary" }
}
python tools/rig/settings_native_journal_evidence.py <retained-run-directory>
```

The debugger stops the real save after journal preparation, after truncation,
before flushing the full write, or after a successful flush. After restart,
the inspector compares the exact recovered XML and verifies a new successful
write, its authenticated readback, and journal cleanup. Rolled-back writes
retry the original request. Fully written settings receive a distinct follow-up
edit. This Windows diagnostic covers four externally observed interruption
points. The release campaign also requires native Linux and TrueNAS checks
for file ownership, ACLs, symbolic links and crash recovery.

For exact ZIP evidence, add `--plugin $candidateZip` to each of the four
rig commands. Keep all four original run directories until release
verification is complete. Create a JSON file in `.test-results` with a
`windows` array of the four reported run directories, using workspace-relative
paths with `/` separators. Replay them with the same sealed ZIP:

```powershell
python tools/settings_recovery_evidence.py --zip $candidateZip --runs .test-results/settings-recovery-runs.json
```

The command records each independently verified boundary and its input hashes
in `.test-results/settings-save-crash-verification.json`. Windows alone can
verify four of the twelve required runs. It leaves Level 3 blocked pending
Linux and TrueNAS. The POSIX run arrays use the keys `linux` and `truenas`
and must come from separate native kernel boots. Add `linkControls` to
the runs JSON, with a separate retained symlink run directory for each
of those platform keys. Each control must use the same filesystem and
kernel boot as that platform's four settings runs.

The POSIX recorder attaches only to the selected Jellyfin executable using
the disposable run's data and configuration directories. It records GDB
all-thread stops and the settings descriptor's inode. It checks the previously
prepared journal before requesting a restart and requires a matching stop
intent from the owning rig before sending SIGKILL. The release replay also
needs the two native process lifetimes and the filesystem and retry
observations. For the separate native control, use the same local
runtime, exact ZIP and `TEMP` directory with
`--scenario current-config-symlink --journeys "" --keep --library empty`
in place of the browser entry. Set
`VELVETFIN_NATIVE_SETTINGS_PLATFORM=truenas` for every native TrueNAS
run. Keep the records and their raw inputs together for release review.

Run the POSIX campaign on an x86-64 checkout on the filesystem being
tested. Use an existing local Jellyfin runtime, GDB, Node.js and
`getfacl`/`setfacl` for POSIX ACLs. The TrueNAS NFSv4 path uses local
middleware commands. Under Linux's restricted ptrace policy, the
disposable Jellyfin process authorizes only its owning rig and that
rig's debugger descendant. This requires no system-wide policy change.

```sh
mkdir -p .test-results/settings-native-temp
export TEMP="$PWD/.test-results/settings-native-temp"
export VELVETFIN_NATIVE_SETTINGS_PLATFORM=linux  # use truenas on TrueNAS SCALE
for boundary in prepared truncated written-unflushed flushed; do
    VELVETFIN_NATIVE_SETTINGS_BOUNDARY="$boundary" python3 tools/rig/rig.py \
        --jellyfin "$jellyfin_runtime" --plugin "$candidate_zip" \
        --browser-entry settings-crash-native.js --keep --library empty || exit 1
done
python3 tools/rig/rig.py --jellyfin "$jellyfin_runtime" --plugin "$candidate_zip" \
    --scenario current-config-symlink --journeys "" --keep --library empty
```
