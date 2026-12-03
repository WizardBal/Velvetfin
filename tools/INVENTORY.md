# Test and release tool inventory

This inventory covers tracked files in `tools/`, `plugin/tools/` and
`plugin/harness/`. Last change comes from Git history.
The first three identifiable references
are shown where available. A reference can be an import, input binding, or
documented invocation. Review files with an unverified caller before deleting
them. Runtime downloads, caches and generated reports are outside the snapshot.

The source ZIP column follows the archive allowlist. Packaging use identifies
direct archive commands, prerequisite gate entry points, and source members.
The installer ZIP embeds the plugin binary and its release metadata. Test
fixtures and tools stay in the source checkout or source archive.

All 194 unit suites (`check_*.cjs`) now live under `tests/unit/`.
The unit implementation is `tests/unit/run.cjs`; `tools/check_all.cjs` remains
its CLI and exports compatibility entry.
The browser matrix lives in `tests/browser/run.cjs`; `tools/run_browser_matrix.cjs`
remains its CLI compatibility entry. The Home first-paint, Home row heading,
card-size and library sizing suites, and the Details control, action and inline geometry
checks also live in `tests/browser`.
The old first-paint command in `tools/browser` forwards to the new location.
`tests/browser/check_mutation_fixture.cjs`
runs through release tooling and verifies the browser mutation fixture.
Rig runtime, catalogue, J-12 input and disk-full phase dispatch tests live under `tests/rig/`.
Named xUnit tests in `tests/server/` own the server assertions. The harness project
provides shared fixtures and the schema and focus-token probes. The rig runs
settings crash recovery on real Jellyfin.

## tools

464 tracked files.

| File | Gate or use | Last change | Source ZIP | Packaging use | References |
|---|---|---|---|---|---|
| `tools/INVENTORY.md` | Tooling inventory | 2026-11-16 | Yes | Source member | — |
| `tools/QUALITY.md` | Documentation | 2026-11-18 | Yes | Source member | — |
| `tools/ROUTE_INVENTORY.md` | Documentation | 2026-11-02 | Yes | Source member | — |
| `tools/RTL-DIAGNOSTIC.md` | Documentation | 2026-11-02 | Yes | Source member | — |
| `tools/TESTING.md` | Test commands and fixture reference | 2026-11-18 | Yes | Source member | `plugin/tests/behaviours.yaml`, `tools/check_hygiene.py`, `tools/source_zip.py` |
| `tools/admin_source.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_hygiene.py`, `tests/unit/check_admin.cjs`, `tests/unit/check_admin_review20.cjs` |
| `tools/availability_evidence.py` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_counts.py`, `tools/test_release_program.py` |
| `tools/backend_evidence.py` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/check_packaging.py`, `tools/test_backend_evidence.py`, `tools/test_installer_probe_evidence.py` |
| `tools/bootstrap-check.cjs` | Test preflight | 2026-11-02 | Yes | Source member | `tools/bootstrap.ps1`, `tools/bootstrap.sh`, `tools/test_bootstrap_runtime.py` |
| `tools/bootstrap.ps1` | Windows test setup | 2026-11-13 | Yes | Source member | `tools/test_release_hygiene.py`, `tools/source_zip.py`, `tools/test_bootstrap_runtime.py` |
| `tools/bootstrap.sh` | Linux test setup | 2026-11-13 | Yes | Source member | `tools/test_release_hygiene.py`, `tools/source_zip.py`, `tools/test_bootstrap_runtime.py` |
| `tools/bootstrap_runtime.py` | Preparation of pinned local test fixtures and tools | 2026-11-14 | Yes | Source member | `tools/bootstrap.ps1`, `tools/bootstrap.sh`, `tools/test_bootstrap_runtime.py` |
| `tools/boundary_corpus.py` | Referenced by the files shown | 2026-11-05 | Yes | Source member | `tools/browser/boundaries.cjs` |
| `tools/browser/appearance.cjs` | Browser appearance receipt producer | 2026-10-31 | Yes | Source member | — |
| `tools/browser/backdrop.svg` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tests/browser/reduced-motion.cjs`, `tools/browser/geometry.cjs`, `tools/browser/image-setup.js`, `tools/browser/season-setup.js` |
| `tools/browser/boot-home-first-paint.cjs` | Standalone CLI compatibility entry | 2026-11-22 | Yes | Source member | `tests/browser/boot-home-first-paint.cjs` |
| `tools/browser/boundaries.cjs` | Browser route-boundary receipt producer | 2026-11-15 | Yes | Source member | — |
| `tools/browser/boundaries_receipt.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/browser/boundaries.cjs` |
| `tools/browser/card-artwork-lifecycle.cjs` | Referenced by the files shown | 2026-11-14 | Yes | Source member | `tests/unit/check_card_artwork_lifecycle.cjs` |
| `tools/browser/customize-setup.js` | Referenced by the files shown | 2026-11-13 | Yes | Source member | `tools/browser/appearance.cjs`, `tools/browser/environments.cjs`, `tools/browser/geometry.cjs` |
| `tools/browser/customize.html` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/browser/appearance.cjs`, `tools/browser/environments.cjs`, `tools/browser/geometry.cjs` |
| `tools/browser/environments.cjs` | Browser environment receipt producer | 2026-10-31 | Yes | Source member | — |
| `tools/browser/episode-setup.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/browser/appearance.cjs`, `tools/browser/environments.cjs`, `tests/browser/f05-details-gate.cjs` |
| `tools/browser/f14-search-fixture.cjs` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/browser/f14-search-inputs.cjs`, `tools/browser/f14-search-production.cjs` |
| `tools/browser/f14-search-gate.cjs` | Browser matrix or Search supplement | 2026-11-04 | Yes | Source member | `tools/browser/preview-regressions.cjs` |
| `tools/browser/f14-search-inputs.cjs` | Referenced by the files shown | 2026-11-13 | Yes | Source member | `tools/browser/f14-search-gate.cjs`, `tools/browser/f14-search-production.cjs`, `tests/browser/hero-focus.cjs` |
| `tools/browser/f14-search-production.cjs` | Referenced by the files shown | 2026-11-11 | Yes | Source member | `tools/browser/f14-search-gate.cjs`, `tools/browser/f14-search-inputs.cjs` |
| `tools/browser/geometry.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/browser/environments.cjs` |
| `tools/browser/hero-text-geometry.cjs` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tests/unit/check_hero_text_geometry.cjs`, `tools/unit_inputs.cjs` |
| `tools/browser/home-startup-setup.js` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/browser/appearance.cjs`, `tools/browser/environments.cjs`, `tools/browser/geometry.cjs` |
| `tools/browser/home-startup.html` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/browser/appearance.cjs`, `tools/browser/environments.cjs`, `tools/browser/geometry.cjs` |
| `tools/browser/image-setup.js` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tests/browser/reduced-motion.cjs`, `tools/build_browser_tests.py` |
| `tools/browser/matrix.html` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/build_browser_tests.py`, `tests/browser/run.cjs` |
| `tools/browser/mobile-touch-targets.cjs` | Referenced by the files shown | 2026-11-14 | Yes | Source member | `tests/unit/check_mobile_touch_targets.cjs`, `tools/unit_inputs.cjs` |
| `tools/browser/mutation-fixture.cjs` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/browser/hero-text-geometry.cjs`, `tools/browser/mobile-touch-targets.cjs`, `tests/unit/check_card_image_geometry.cjs` |
| `tools/browser/native-scrollers.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/browser/geometry.cjs`, `tools/build_browser_tests.py` |
| `tools/browser/offline_launch.cjs` | Browser matrix or Search supplement | 2026-10-31 | Yes | Source member | `tools/test_corpus_payload.py`, `tests/browser/action-accessibility.cjs`, `tools/browser/appearance.cjs` |
| `tools/browser/preview-inventory.cjs` | Browser matrix or Search supplement | 2026-11-05 | Yes | Source member | `tools/browser/preview-regressions.cjs` |
| `tools/browser/preview-regressions.cjs` | Browser matrix or Search supplement | 2026-11-14 | Yes | Source member | `tests/browser/run.cjs`, `AGENTS.md`, `tools/RTL-DIAGNOSTIC.md` |
| `tools/browser/review20.cjs` | Compatibility command documented in AGENTS.md | 2026-11-23 | Yes | Source member | `AGENTS.md`, `tests/browser/review20.cjs` |
| `tools/browser/review_followups.cjs` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/browser/boundaries.cjs` |
| `tools/browser/season-setup.js` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/browser/geometry.cjs`, `tools/build_browser_tests.py` |
| `tools/browser/startup-baseline.cjs` | Referenced by the files shown | 2026-11-13 | Yes | Source member | `tools/test_release_hygiene.py`, `tools/build_browser_tests.py`, `tests/unit/check_source_fixture.cjs` |
| `tools/browser_gate_lock.cjs` | Browser verification and JavaScript unit gate | 2026-11-02 | Yes | Source member | `tests/unit/check_browser_gate_lock.cjs`, `tests/browser/run.cjs`, `tools/test_browser_receipt.py` |
| `tools/build-web.mjs` | Runtime build and generated asset freshness | 2026-11-15 | Yes | Source member | `package.json`, `tools/quality-ratchet.mjs`, `tools/quality-ratchet.test.mjs` |
| `tools/build_browser_tests.py` | Referenced by the files shown | 2026-11-03 | Yes | Source member | `tests/browser/details-inline-geometry.cjs`, `tests/browser/f05-details-gate.cjs`, `tests/browser/f15-actions-diagnostic.cjs` |
| `tools/build_cfg_dev.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/source_zip.py` |
| `tools/build_dev.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/source_zip.py` |
| `tools/build_verification.py` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/test_release_hygiene.py`, `tools/source_zip.py` |
| `tools/check_all.cjs` | Unit gate compatibility entry | 2026-11-14 | Yes | Required verification | `tools/test_release_hygiene.py`, `package.json`, `tests/unit/check_runner_flags.cjs` |
| `tools/check_bindings.py` | Base release gate | 2026-11-14 | Yes | Builds or verifies an archive | `tools/package.py`, `tools/run_release.py`, `tools/source_zip.py` |
| `tools/check_hygiene.py` | Source and archive hygiene check | 2026-11-14 | Yes | Builds or verifies an archive | `tools/check_packaging.py`, `tools/test_release_hygiene.py`, `.github/workflows/ci.yml` |
| `tools/check_installer.py` | Base release gate | 2026-11-15 | Yes | Required verification | `tools/check_hygiene.py`, `tools/controls/installer_interruptions.py`, `tools/controls/run_controls.py` |
| `tools/check_inventory.py` | Base release gate | 2026-11-15 | Yes | Required verification | `tools/test_inventory.py`, `tools/run_release.py` |
| `tools/check_packaging.py` | Base release gate | 2026-11-16 | Yes | Required verification | `tools/controls/run_controls.py`, `tools/run_release.py`, `tools/source_zip.py` |
| `tools/check_server.py` | Base release gate | 2026-11-16 | Yes | Required verification | `tools/check_packaging.py`, `package.json`, `tools/run_release.py` |
| `tools/conflict_evidence.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_program.py`, `tools/rig/artifact_checks.py` |
| `tools/controls/browser/B2.async-owner.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.customize-save-owner.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.customize-session-owner.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.details-dispatch-owner.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.hero-nextup-consumer-owner.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.home-cache-owner.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.home-monitor-owner.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.hulu-near-miss.json` | Known-broken controls (unit) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/browser/B2.item-cache-owner.json` | Known-broken controls (unit) | 2026-11-13 | Yes | Source member | — |
| `tools/controls/browser/B2.metadata-only-user-state.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.native-render-owner.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.overlay-client-owner.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.paged-hidden-freshness.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.peacock-near-miss.json` | Known-broken controls (unit) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/browser/B2.persisted-pref-cache-hidden-contract.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.persisted-pref-cache-key.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.persisted-pref-cache-owner.json` | Known-broken controls (unit) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/browser/B2.persisted-pref-cache-version.json` | Known-broken controls (unit) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/browser/B2.pop-nextup-consumer-owner.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.preview-dispatch-owner.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.preview-metadata-owner.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B2.service-owner.json` | Known-broken controls (unit) | 2026-11-02 | Yes | Source member | — |
| `tools/controls/browser/B2.stale-button-owner.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B3.J10-discard-escape.json` | Known-broken controls (unit) | 2026-11-13 | Yes | Source member | — |
| `tools/controls/browser/B3.J10-discard-outside.json` | Known-broken controls (unit) | 2026-11-13 | Yes | Source member | — |
| `tools/controls/browser/B3.J10-discard-x.json` | Known-broken controls (unit) | 2026-11-13 | Yes | Source member | — |
| `tools/controls/browser/B3.stale-home-hover.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B5.featured-balanced-wording.json` | Known-broken controls (unit) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/browser/B5.persisted-pref-unreadable-slot.json` | Known-broken controls (unit) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/browser/B5.synopsis-styles.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B7.dot-activation-layout.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B7.early-home-handoff.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B7.early-home-pending-identity.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B7.filtered-visible-offset.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B7.initial-row-coalescing.json` | Known-broken controls (unit) | 2026-11-13 | Yes | Source member | — |
| `tools/controls/browser/B7.placeholder-scrolling.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B9.home-prefetch.json` | Known-broken controls (unit) | 2026-11-13 | Yes | Source member | — |
| `tools/controls/browser/B9.home-render-coalescing.json` | Known-broken controls (unit) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/browser/B9.native-metadata-scope.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B9.native-player-hover.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B9.native-theme-route.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B9.native-video-ownership.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B9.popup-viewport.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/B9.touch-favorite.json` | Known-broken controls (unit) | 2026-11-05 | Yes | Source member | — |
| `tools/controls/browser/B9.touch-header.json` | Known-broken controls (unit) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/browser/B9.touch-services.json` | Known-broken controls (unit) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/browser/M4.account-ownership.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/M4.settings-recovery.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/M4.single-home-root.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0021.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0022.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0023.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0024.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0025.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0026.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0027.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0028.json` | Known-broken controls (unit) | 2026-11-05 | Yes | Source member | — |
| `tools/controls/browser/VF-0029.json` | Known-broken controls (unit) | 2026-11-02 | Yes | Source member | — |
| `tools/controls/browser/VF-0030.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0031.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0032.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0033.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0034.json` | Known-broken controls (unit) | 2026-11-13 | Yes | Source member | — |
| `tools/controls/browser/VF-0035.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0036.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0037.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0038.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0039.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0040.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0041.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0042.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0043.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0044.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0045.json` | Known-broken controls (unit) | 2026-11-16 | Yes | Source member | — |
| `tools/controls/browser/VF-0046.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0047.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0048.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0049.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0050.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0051.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0052.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0053.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0056.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0058.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/browser/VF-0059.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/installer-boundaries.json` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/test_installer_probe_evidence.py`, `tools/test_release_hygiene.py`, `tools/check_hygiene.py` |
| `tools/controls/installer_interruptions.py` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/check_inventory.py`, `tools/test_installer_probe_evidence.py`, `tools/test_inventory.py` |
| `tools/controls/release/0.1.json` | Known-broken controls (hygiene) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/release/0.2.json` | Known-broken controls (hygiene) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/release/0.3.json` | Known-broken controls (hygiene) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/release/0.4.json` | Known-broken controls (hygiene) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/release/0.5.json` | Known-broken controls (hygiene) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/release/0.6.json` | Known-broken controls (packaging) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/release/0.7.json` | Known-broken controls (hygiene) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/release/0.8.json` | Known-broken controls (packaging) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/release/1.11.json` | Known-broken controls (server) | 2026-11-16 | Yes | Source member | — |
| `tools/controls/release/5.1.json` | Known-broken controls (unit) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/release/5.2.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/release/5.4.json` | Known-broken controls (server) | 2026-11-16 | Yes | Source member | — |
| `tools/controls/run_controls.py` | Known-broken control campaign entry point | 2026-11-16 | Yes | Required verification | `tools/test_release_program.py`, `tools/bootstrap_runtime.py`, `tools/mutation/run_mutation.py` |
| `tools/controls/server/1.1.json` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_counts.py`, `tools/release_counts.py`, `tools/test_control_provision.py` |
| `tools/controls/server/1.10.json` | Known-broken controls (server) | 2026-11-16 | Yes | Source member | — |
| `tools/controls/server/1.12.json` | Known-broken controls (installer) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/server/1.2.json` | Known-broken controls (server) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/server/1.3.json` | Known-broken controls (server) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/server/1.4.json` | Known-broken controls (server) | 2026-11-16 | Yes | Source member | — |
| `tools/controls/server/1.5.json` | Known-broken controls (server) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/server/1.6.json` | Known-broken controls (server) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/server/1.7.json` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_counts.py`, `tools/release_counts.py`, `tools/test_control_provision.py` |
| `tools/controls/server/1.8.json` | Known-broken controls (server) | 2026-11-16 | Yes | Source member | — |
| `tools/controls/server/1.9.json` | Known-broken controls (server) | 2026-11-16 | Yes | Source member | — |
| `tools/controls/server/B5.downloaded-image.json` | Known-broken controls (server) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/server/B8.LAN-exclusions.json` | Known-broken controls (server) | 2026-11-16 | Yes | Source member | — |
| `tools/controls/server/B8.unknown-web-version.json` | Known-broken controls (server) | 2026-11-16 | Yes | Source member | — |
| `tools/controls/server/VF-0471.json` | Known-broken controls (server) | 2026-11-16 | Yes | Source member | — |
| `tools/controls/stored-data/B5.current-XML.json` | Known-broken controls (server) | 2026-11-16 | Yes | Source member | `tools/test_control_provision.py` |
| `tools/controls/stored-data/B5.hero-text-containment.json` | Known-broken controls (unit) | 2026-10-31 | Yes | Source member | — |
| `tools/controls/stored-data/B5.logo-state.json` | Known-broken controls (server) | 2026-11-16 | Yes | Source member | — |
| `tools/controls/stored-data/B5.preferences-current.json` | Known-broken controls (unit) | 2026-11-14 | Yes | Source member | — |
| `tools/controls/stored-data/B6.segmented-control-contrast.json` | Known-broken controls (unit) | 2026-10-31 | Yes | Source member | — |
| `tools/corpus_evidence.py` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/check_inventory.py`, `tools/check_packaging.py`, `tools/test_inventory.py` |
| `tools/coverage-baseline.json` | Referenced by the files shown | 2026-11-16 | Yes | Source member | `tests/unit/run.cjs`, `tools/check_packaging.py`, `tools/check_server.py` |
| `tools/coverage_accounting.cjs` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/test_release_hygiene.py`, `tests/unit/check_coverage_accounting.cjs`, `tools/report_coverage.cjs` |
| `tools/current_discovery_evidence.py` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/test_release_program.py`, `tools/discovery_evidence.py`, `tools/test_current_discovery_evidence.py` |
| `tools/discovery_evidence.py` | Referenced by the files shown | 2026-11-13 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_cache.py`, `tools/test_release_program.py` |
| `tools/disk_full_evidence.py` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/rig/disk_full.ps1`, `tools/rig/disk_full_install.py`, `tools/TESTING.md` |
| `tools/disk_full_native_evidence.py` | Native disk-full evidence validator | 2026-10-31 | Yes | Source member | — |
| `tools/dom_runtime.cjs` | Referenced by the files shown | 2026-11-14 | Yes | Source member | `tools/test_release_hygiene.py`, `tests/browser/hero-focus.cjs`, `tools/browser/mobile-touch-targets.cjs` |
| `tools/fixtures/jellyfin/LICENSE` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/check_installer.py`, `tools/check_packaging.py`, `plugin/package/install-velvetfin.sh` |
| `tools/fixtures/jellyfin/README.md` | Documentation | 2026-11-05 | Yes | Source member | — |
| `tools/fixtures/jellyfin/card.css` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tests/browser/card-artwork-hover.cjs`, `tests/browser/card-sizes.cjs`, `tests/browser/f04-preview-click.cjs` |
| `tools/fixtures/jellyfin/customize-placement-1.2.0.16.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/build_browser_tests.py`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/details-controller.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `plugin/tests/rig/fixture-assumptions-1.2.0.19.json`, `plugin/tests/rig/fixture-assumptions.json`, `tools/native_dispatch.cjs` |
| `tools/fixtures/jellyfin/details.html` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_hygiene.py`, `plugin/tests/rig/fixture-assumptions-1.2.0.19.json`, `plugin/tests/rig/fixture-assumptions.json` |
| `tools/fixtures/jellyfin/details.scss` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tests/browser/glass-contrast.cjs`, `tools/build_browser_tests.py`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/dom.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/native_dispatch.cjs`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/emby-scrollbuttons.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/native_dispatch.cjs`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/emby-scroller.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/native_dispatch.cjs`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/episode-card.html` | Referenced by the files shown | 2026-11-13 | Yes | Source member | `tools/test_release_hygiene.py`, `tests/browser/focus-contrast.cjs`, `tools/build_browser_tests.py` |
| `tools/fixtures/jellyfin/header-legacy.html` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `plugin/tests/rig/fixture-assumptions-1.2.0.19.json`, `plugin/tests/rig/fixture-assumptions.json`, `tools/build_browser_tests.py` |
| `tools/fixtures/jellyfin/header-modern.html` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `plugin/tests/rig/fixture-assumptions-1.2.0.19.json`, `plugin/tests/rig/fixture-assumptions.json`, `tests/browser/glass-contrast.cjs` |
| `tools/fixtures/jellyfin/image-loader.css` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/build_browser_tests.py`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/image-loader.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/native_dispatch.cjs`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/itemContextMenu.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/native_dispatch.cjs`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/itemHelper.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/native_dispatch.cjs`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/items-container.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tests/unit/check_library_renderer_ownership.cjs`, `tests/unit/check_modal_lifecycle.cjs`, `tools/native_dispatch.cjs` |
| `tools/fixtures/jellyfin/lazy-loader.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/native_dispatch.cjs`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/library-card.cjs` | Referenced by the files shown | 2026-11-12 | Yes | Source member | `tests/browser/forced-colors-focus.cjs`, `tests/browser/card-artwork-hover.cjs`, `tests/browser/f04-preview-click.cjs` |
| `tools/fixtures/jellyfin/library-provider-options-12.2.json` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/check_packaging.py`, `tools/test_backend_evidence.py`, `tools/test_installer_probe_evidence.py` |
| `tools/fixtures/jellyfin/library-provider-options-12.2.provenance.json` | Provenance for the associated native fixture | 2026-10-31 | Yes | Source member | — |
| `tools/fixtures/jellyfin/listview.css` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/build_browser_tests.py`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/listview.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/native_dispatch.cjs`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/multiSelect-12.2.chunk.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tests/unit/check_modal_lifecycle.cjs`, `tools/mutation/test_runtime_provision.cjs`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/multiSelect-12.2.provenance.json` | Provenance for the associated native fixture | 2026-10-31 | Yes | Source member | — |
| `tools/fixtures/jellyfin/native-logging-12.2.json` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_installer_probe_evidence.py` |
| `tools/fixtures/jellyfin/native-logging-12.2.provenance.json` | Provenance for the associated native fixture | 2026-10-31 | Yes | Source member | — |
| `tools/fixtures/jellyfin/shortcuts.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/native_dispatch.cjs`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/jellyfin/velvetfin-season-regression-1.2.0.11.css` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/build_browser_tests.py`, `tools/fixtures/jellyfin/README.md` |
| `tools/fixtures/performance/native-loaderless-worker-run250.json` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_hygiene.py`, `tools/test_release_program.py`, `tools/source_zip.py` |
| `tools/fixtures/performance/native-loaderless-worker-run251.json` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_hygiene.py`, `tools/test_release_program.py`, `tools/source_zip.py` |
| `tools/flat_package.py` | Referenced by the files shown | 2026-11-02 | Yes | Builds or verifies an archive | `tools/check_bindings.py`, `tools/check_packaging.py`, `tools/test_installer_probe_evidence.py` |
| `tools/focus_contrast_cases.cjs` | Referenced by the files shown | 2026-11-13 | Yes | Source member | `tools/check_server.py`, `tests/browser/focus-contrast.cjs`, `tools/browser/preview-regressions.cjs` |
| `tools/focus_contrast_parity.cjs` | Referenced by the files shown | 2026-11-12 | Yes | Source member | `tools/check_server.py` |
| `tools/image_evidence.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_program.py`, `tools/rig/artifact_checks.py` |
| `tools/immutable_artifact.py` | Referenced by the files shown | 2026-11-02 | Yes | Builds or verifies an archive | `tools/test_release_hygiene.py` |
| `tools/installer_coverage.py` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/check_packaging.py`, `tools/test_installer_probe_evidence.py`, `tools/test_release_hygiene.py` |
| `tools/instrument.cjs` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/check_server.py`, `tools/test_release_hygiene.py`, `tests/unit/check_admin.cjs` |
| `tools/j01_evidence.py` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/check_packaging.py`, `tools/mutation/test_input_capture_python.cjs`, `tools/rig/artifact_checks.py` |
| `tools/j11_evidence.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_cache.py`, `tools/rig/artifact_checks.py`, `tools/rig/run_matrix.py` |
| `tools/journey_evidence.py` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_counts.py`, `tools/test_release_program.py` |
| `tools/loading_diagnostics.js` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_hygiene.py`, `tools/mutation/test_runtime_provision.cjs`, `tools/source_zip.py` |
| `tools/mutation/assertion_reporter.cjs` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | `tools/controls/run_controls.py`, `tools/mutation/input_capture.cjs`, `tools/mutation/run_mutation.py` |
| `tools/mutation/boot-equivalents.json` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | — |
| `tools/mutation/dotnet-controller-equivalents.json` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | — |
| `tools/mutation/dotnet-hostsettings-equivalents.json` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | — |
| `tools/mutation/dotnet-logostate-equivalents.json` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | — |
| `tools/mutation/dotnet-middleware-equivalents.json` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | — |
| `tools/mutation/dotnet-theme-equivalents.json` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | — |
| `tools/mutation/dotnet-webcompat-equivalents.json` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | — |
| `tools/mutation/dotnet/HarnessMutationTest.cs` | Mutation runner, fixture, or regression | 2026-11-16 | Yes | Source member | `tools/test_release_program.py`, `tools/mutation/run_mutation.py` |
| `tools/mutation/dotnet/MutationHarness.csproj` | Mutation runner, fixture, or regression | 2026-11-16 | Yes | Source member | `tools/mutation/dotnet/stryker-config.json`, `tools/mutation/run_mutation.py` |
| `tools/mutation/dotnet/stryker-config.json` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | `tools/mutation/run_mutation.py` |
| `tools/mutation/fail_fast.cjs` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | `tools/mutation/input_capture.cjs`, `tools/mutation/run_mutation.py`, `tools/mutation/test_fail_fast.cjs` |
| `tools/mutation/input_capture.cjs` | Mutation runner, fixture, or regression | 2026-11-02 | Yes | Source member | `tools/test_release_program.py`, `tools/mutation/run_mutation.py`, `tools/mutation/test_input_capture_python.cjs` |
| `tools/mutation/package-lock.json` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | — |
| `tools/mutation/package.json` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | — |
| `tools/mutation/run_mutation.py` | Mutation campaign entry point | 2026-11-16 | Yes | Source member | `tools/test_release_program.py`, `tools/mutation/test_collector_freshness.py`, `tools/mutation/test_production_path.py` |
| `tools/mutation/runtime_provision.cjs` | Mutation runner, fixture, or regression | 2026-11-02 | Yes | Source member | `tools/test_release_program.py`, `tools/mutation/input_capture.cjs`, `tools/mutation/run_mutation.py` |
| `tools/mutation/selection.cjs` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | `tools/mutation/input_capture.cjs`, `tools/mutation/run_mutation.py`, `tools/mutation/test_input_capture_python.cjs` |
| `tools/mutation/stryker.config.json` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | `tools/mutation/run_mutation.py` |
| `tools/mutation/test_collector_freshness.py` | Release-tooling mutation regression suite | 2026-11-16 | Yes | Source member | `tools/test_release_program.py` |
| `tools/mutation/test_coverage_bridge.cjs` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | `tools/mutation/run_mutation.py` |
| `tools/mutation/test_fail_fast.cjs` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | `tools/mutation/run_mutation.py` |
| `tools/mutation/test_input_capture_python.cjs` | Mutation runner, fixture, or regression | 2026-11-02 | Yes | Source member | `tools/mutation/run_mutation.py` |
| `tools/mutation/test_js.cjs` | Mutation runner, fixture, or regression | 2026-11-14 | Yes | Source member | `tools/test_release_program.py`, `tools/controls/run_controls.py`, `tools/mutation/input_capture.cjs` |
| `tools/mutation/test_production_path.py` | Release-tooling mutation regression suite | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/mutation/test_review_scope.py` | Release-tooling mutation regression suite | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/mutation/test_runtime_provision.cjs` | Mutation runner, fixture, or regression | 2026-11-14 | Yes | Source member | `tools/test_release_program.py`, `tools/test_control_provision.py` |
| `tools/mutation/test_selection.cjs` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | `tools/mutation/run_mutation.py` |
| `tools/mutation/vm_bootstrap.cjs` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | `tools/mutation/input_capture.cjs`, `tools/mutation/run_mutation.py`, `tools/mutation/test_coverage_bridge.cjs` |
| `tools/mutation/web_fixtures.py` | Mutation runner, fixture, or regression | 2026-10-31 | Yes | Source member | `tools/test_release_program.py`, `tools/mutation/run_mutation.py` |
| `tools/native_auth_evidence.py` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/mutation/test_input_capture_python.cjs`, `tools/unit_inputs.cjs` |
| `tools/native_close_evidence.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_cache.py`, `tools/mutation/test_input_capture_python.cjs` |
| `tools/native_dialog_evidence.py` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_program.py`, `tools/rig/run_matrix.py` |
| `tools/native_dispatch.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_hygiene.py`, `tools/build_browser_tests.py`, `tests/unit/check_browser_review.cjs` |
| `tools/native_hls_proof_contract.cjs` | Referenced by the files shown | 2026-11-11 | Yes | Source member | `tests/unit/check_native_hls_proof.cjs`, `tools/unit_inputs.cjs` |
| `tools/native_hls_synthetic_fixture.cjs` | Referenced by the files shown | 2026-11-11 | Yes | Source member | `tools/test_release_program.py`, `tests/unit/check_native_hls_proof.cjs`, `tests/unit/check_native_hls_classification.cjs` |
| `tools/native_scrollers.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_hygiene.py`, `tests/unit/check_native_scrollers.cjs`, `tools/source_zip.py` |
| `tools/native_snapshot.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_cache.py`, `tools/test_release_hygiene.py` |
| `tools/native_startup_context.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_cache.py`, `tools/test_release_program.py` |
| `tools/native_startup_evidence.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_cache.py`, `tools/test_release_program.py` |
| `tools/native_startup_fixture.cjs` | Referenced by the files shown | 2026-11-05 | Yes | Source member | `tests/unit/check_native_startup_context.cjs`, `tools/unit_inputs.cjs` |
| `tools/navigation_evidence.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_cache.py`, `tools/test_release_program.py` |
| `tools/package.json` | CommonJS boundary for tests and tools | 2026-11-02 | Yes | Source member | — |
| `tools/package.py` | Plugin ZIP builder and promotion | 2026-11-18 | Yes | Builds or verifies an archive | `tools/check_packaging.py`, `tools/source_zip.py`, `tools/test_flat_package.py` |
| `tools/pairwise.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/rig/run_pairwise.py` |
| `tools/perf/assembly-inspect/AssemblyInspect.csproj` | Performance probe or evidence validation | 2026-10-31 | Yes | Source member | `tools/rig/artifact_checks.py` |
| `tools/perf/assembly-inspect/NuGet.Config` | Performance probe or evidence validation | 2026-10-31 | Yes | Source member | `tools/rig/artifact_checks.py` |
| `tools/perf/assembly-inspect/Program.cs` | Performance probe or evidence validation | 2026-10-31 | Yes | Source member | — |
| `tools/perf/budgets.json` | Performance probe or evidence validation | 2026-11-11 | Yes | Source member | `tools/test_release_cache.py`, `tools/test_release_program.py`, `plugin/tools/rig/e2e/leaks.js` |
| `tools/perf/check_performance.py` | Performance probe or evidence validation | 2026-10-31 | Yes | Source member | `tools/test_release_program.py`, `tools/rig/validate_preflight.py`, `tools/run_release.py` |
| `tools/perf/instrumentation_ownership.py` | Performance probe or evidence validation | 2026-10-31 | Yes | Source member | `tools/check_packaging.py`, `tools/test_native_dialog_evidence.py`, `plugin/tools/rig/e2e/native-dialog-cli.js` |
| `tools/perf/middleware-benchmark/MiddlewareBenchmark.csproj` | Performance probe or evidence validation | 2026-11-02 | Yes | Source member | `tools/perf/middleware-benchmark/README.md` |
| `tools/perf/middleware-benchmark/MiddlewareBenchmark.slnx` | BenchmarkDotNet solution discovery | 2026-11-21 | Yes | Source member | `tools/perf/middleware-benchmark/README.md` |
| `tools/perf/middleware-benchmark/Program.cs` | Performance probe or evidence validation | 2026-11-02 | Yes | Source member | — |
| `tools/perf/middleware-benchmark/README.md` | Performance probe or evidence validation | 2026-11-15 | Yes | Source member | — |
| `tools/perf/middleware-benchmark/packages.lock.json` | Performance probe or evidence validation | 2026-11-02 | Yes | Source member | — |
| `tools/perf/nas_probe.js` | Performance probe or evidence validation | 2026-10-31 | Yes | Source member | `tools/TESTING.md` |
| `tools/perf/ownership_evidence.py` | Performance probe or evidence validation | 2026-10-31 | Yes | Source member | `tools/test_release_program.py`, `tools/mutation/test_input_capture_python.cjs`, `tools/perf/check_performance.py` |
| `tools/perf/service-catalog-memory.cjs` | Performance probe or evidence validation | 2026-11-02 | Yes | Source member | — |
| `tools/provider_evidence.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/check_packaging.py`, `tools/test_backend_evidence.py`, `tools/test_installer_probe_evidence.py` |
| `tools/quality-fixtures/floating.ts` | Lint and quality test inputs | 2026-11-02 | Yes | Source member | `tools/quality-ratchet.test.mjs` |
| `tools/quality-fixtures/ok.css` | Lint and quality test inputs | 2026-11-02 | Yes | Source member | `package.json` |
| `tools/quality-fixtures/ok.ts` | Lint and quality test inputs | 2026-11-02 | Yes | Source member | `tools/test_release_hygiene.py`, `package.json` |
| `tools/quality-fixtures/violations.css` | Lint and quality test inputs | 2026-11-02 | Yes | Source member | `tools/quality-ratchet.test.mjs` |
| `tools/quality-fixtures/violations.js` | Lint and quality test inputs | 2026-11-02 | Yes | Source member | `tools/quality-ratchet.test.mjs` |
| `tools/quality-ratchet.mjs` | ESLint and Stylelint gate | 2026-11-18 | Yes | Source member | `tools/test_release_hygiene.py`, `package.json`, `tools/quality-ratchet.test.mjs` |
| `tools/quality-ratchet.test.mjs` | Lint and browser asset quality tests | 2026-11-18 | Yes | Source member | `package.json` |
| `tools/real/compare-run.js` | Manual real-server comparison | 2026-11-03 | Yes | Source member | `tools/TESTING.md` |
| `tools/real/probe-banner.js` | Manual real-server comparison | 2026-11-04 | No | — | — |
| `tools/real/probe-cast.js` | Manual real-server comparison | 2026-11-14 | No | — | — |
| `tools/real/probe-click.js` | Manual real-server comparison | 2026-11-03 | No | — | — |
| `tools/real/probe-feeds.js` | Manual real-server comparison | 2026-11-04 | No | — | — |
| `tools/real/probe-hover.js` | Manual real-server comparison | 2026-11-03 | Yes | Source member | `tools/TESTING.md` |
| `tools/real/probe-lcp.js` | Manual real-server comparison | 2026-11-12 | Yes | Source member | `tests/unit/check_visibility_revision.cjs`, `AGENTS.md`, `tools/TESTING.md` |
| `tools/real/probe-library.js` | Manual real-server comparison | 2026-11-14 | Yes | Source member | `tests/unit/check_library_card_clicks.cjs` |
| `tools/real/probe-press.js` | Manual real-server comparison | 2026-11-22 | Yes | Source member | `tests/unit/check_library_card_clicks.cjs`, `tools/TESTING.md` |
| `tools/real/probe-routes.js` | Manual real-server comparison | 2026-11-15 | Yes | Source member | `tools/test_release_hygiene.py`, `tests/unit/check_admin_look.cjs`, `tests/unit/check_route_accessibility.cjs` |
| `tools/real/probe-rows.js` | Manual real-server comparison | 2026-11-12 | No | — | — |
| `tools/real/probe-run.js` | Manual real-server comparison | 2026-11-21 | Yes | Source member | `tools/test_release_program.py`, `tools/real/run-probe.sh` |
| `tools/real/probe-sizes.js` | Manual real-server comparison | 2026-11-15 | No | — | — |
| `tools/real/probe-stay.js` | Manual real-server comparison | 2026-11-12 | No | — | — |
| `tools/real/run-probe.sh` | Manual real-server comparison | 2026-11-21 | Yes | Source member | `tools/test_release_program.py`, `AGENTS.md`, `tools/TESTING.md` |
| `tools/release-policy.json` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py`, `tools/release_evidence.py`, `tools/rig/artifact_checks.py` |
| `tools/release_cache.py` | Referenced by the files shown | 2026-11-03 | Yes | Source member | `tools/test_release_cache.py` |
| `tools/release_counts.py` | Referenced by the files shown | 2026-11-16 | Yes | Source member | `tools/check_bindings.py`, `tools/check_packaging.py`, `tools/test_release_cache.py` |
| `tools/release_evidence.py` | Referenced by the files shown | 2026-11-14 | Yes | Builds or verifies an archive | `tools/check_packaging.py`, `tools/check_server.py`, `tools/test_backend_evidence.py` |
| `tools/replay_endpoint_auto_recovery.cjs` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/corpus_evidence.py`, `tools/rig/run_matrix.py`, `tools/test_frozen_python.py` |
| `tools/replay_preference_row_oracle.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/corpus_evidence.py`, `tools/rig/run_matrix.py`, `tools/test_frozen_python.py` |
| `tools/report_coverage.cjs` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tests/unit/run.cjs`, `tools/test_release_hygiene.py`, `tools/source_zip.py` |
| `tools/report_test_results.cjs` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tests/unit/run.cjs`, `tools/test_corpus_payload.py`, `tools/test_release_hygiene.py` |
| `tools/rig/artifact_checks.py` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/test_release_program.py` |
| `tools/rig/check_docker_installer.py` | Real Docker installer guards (`VF-0320`, `VF-0366`) | 2026-11-27 | Yes | Source member | `tools/check_inventory.py` |
| `tools/rig/check_items_membership.py` | Native rig runner, journey, or fixture | 2026-11-02 | Yes | Source member | — |
| `tools/rig/check_port_reservations.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `tools/rig/disk_full.ps1` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/disk_full_evidence.py`, `tools/rig/disk_full_install.py`, `tools/rig/disk_full_owned.Tests.ps1` |
| `tools/rig/disk_full_identity.ps1` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/disk_full_evidence.py`, `tools/rig/disk_full.ps1`, `tools/rig/disk_full_install.py` |
| `tools/rig/disk_full_install.py` | Native rig runner, journey, or fixture | 2026-11-02 | Yes | Source member | `tools/test_release_program.py`, `tools/rig/disk_full.ps1` |
| `tools/rig/disk_full_native.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `tools/rig/disk_full_owned.Tests.ps1` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `tools/rig/disk_full_owned.ps1` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/disk_full_evidence.py`, `tools/rig/disk_full.ps1`, `tools/rig/disk_full_owned.Tests.ps1` |
| `tools/rig/execute_worker.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_server_string_evidence.py`, `tools/rig/run_matrix.py`, `tools/server_string_evidence.py` |
| `tools/rig/fixture_clone.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/rig/frozen_python.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_release_program.py`, `tools/test_server_string_evidence.py`, `plugin/tools/rig/e2e/native-dialog-cli.js` |
| `tools/rig/library_fingerprint.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_library_fingerprint.py`, `tools/test_release_program.py` |
| `tools/rig/make_library.py` | Native rig runner, journey, or fixture | 2026-11-12 | Yes | Source member | `tools/test_corpus_payload.py`, `tools/real/run-probe.sh`, `tools/test_server_string_corpus.py` |
| `tools/rig/measurement_gate.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/rig/native_hls_proof.py` | Native rig runner, journey, or fixture | 2026-11-11 | Yes | Source member | `tools/test_release_program.py`, `tools/journey_evidence.py`, `tools/unit_inputs.cjs` |
| `tools/rig/native_logging.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_installer_probe_evidence.py`, `tools/test_release_program.py`, `tools/controls/installer_interruptions.py` |
| `tools/rig/offline_providers.py` | Native rig runner, journey, or fixture | 2026-11-12 | Yes | Source member | `tools/check_packaging.py`, `tools/test_backend_evidence.py`, `tools/test_installer_probe_evidence.py` |
| `tools/rig/offline_webroot.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_release_program.py`, `tools/controls/installer_interruptions.py`, `tools/server_string_evidence.py` |
| `tools/rig/proxy_lane.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/rig/recovery.py` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/test_server_performance.py`, `tools/check_hygiene.py` |
| `tools/rig/rig.py` | Native Jellyfin rig entry point | 2026-11-16 | Yes | Source member | `tools/test_release_program.py`, `tools/test_server_string_evidence.py`, `package.json` |
| `tools/rig/run_browser_diagnostic.py` | Native rig runner, journey, or fixture | 2026-11-03 | Yes | Source member | — |
| `tools/rig/run_current_discovery.py` | Native rig runner, journey, or fixture | 2026-11-02 | Yes | Source member | `tools/test_release_program.py` |
| `tools/rig/run_discovery.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/rig/run_matrix.py` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/test_release_program.py`, `tools/test_server_string_evidence.py`, `tools/rig/run_current_discovery.py` |
| `tools/rig/run_navigation.py` | Native rig runner, journey, or fixture | 2026-11-02 | Yes | Source member | `tools/run_release.py` |
| `tools/rig/run_pairwise.py` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/test_release_program.py`, `tools/run_release.py` |
| `tools/rig/run_server_strings.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `tools/rig/runtime-registry.json` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/check_bindings.py`, `tools/test_release_counts.py`, `tools/test_release_program.py` |
| `tools/rig/scan_wait.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/rig/server_log.py` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/check_packaging.py`, `tools/test_backend_evidence.py`, `tools/test_installer_probe_evidence.py` |
| `tools/rig/server_performance.py` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/test_backend_evidence.py`, `tools/test_server_performance.py` |
| `tools/rig/settings_native_crash_evidence.py` | Native rig runner, journey, or fixture | 2026-11-02 | Yes | Source member | `tools/rig/settings_native_journal_evidence.py`, `tools/test_settings_native_crash_evidence.py`, `tools/TESTING.md` |
| `tools/rig/settings_native_crash_observer.py` | Native rig runner, journey, or fixture | 2026-11-02 | Yes | Source member | `plugin/tools/rig/e2e/settings-crash-native.js`, `tools/rig/test_settings_native_debugger_protocol.py` |
| `tools/rig/settings_native_journal_evidence.py` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/rig/test_settings_native_journal_evidence.py` |
| `tools/rig/settings_posix_crash_observer.py` | Owned native Linux settings debugger | 2026-11-23 | Yes | Source member | `tools/settings_recovery_evidence.py`, `tools/rig/test_settings_posix_journal_evidence.py` |
| `tools/rig/settings_posix_journal_evidence.py` | Linux and TrueNAS settings recovery replay | 2026-11-23 | Yes | Source member | `tools/settings_recovery_evidence.py`, `tools/rig/test_settings_posix_journal_evidence.py` |
| `tools/rig/start_soak.py` | Native rig runner, journey, or fixture | 2026-11-02 | Yes | Source member | `tools/test_release_program.py`, `tools/run_release.py` |
| `tools/rig/test_settings_native_debugger_protocol.py` | Release tooling checks | 2026-11-02 | Yes | Release-tooling prerequisite | `tools/test_release_program.py` |
| `tools/rig/test_settings_native_journal_evidence.py` | Base release gate | 2026-11-15 | Yes | Required verification | `tools/test_release_program.py` |
| `tools/rig/test_settings_posix_journal_evidence.py` | Base release gate | 2026-11-23 | Yes | Required verification | `tools/test_release_program.py` |
| `tools/rig/test_settings_native_restart_marker.py` | Release tooling checks | 2026-11-02 | Yes | Release-tooling prerequisite | `tools/test_release_program.py` |
| `tools/rig/validate_preflight.py` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_release_program.py`, `tools/run_release.py`, `tools/TESTING.md` |
| `tools/route-inventory.mjs` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/route-inventory.test.mjs`, `tools/ROUTE_INVENTORY.md` |
| `tools/route-inventory.test.mjs` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/ROUTE_INVENTORY.md` |
| `tools/run_browser_matrix.cjs` | Browser matrix compatibility entry | 2026-11-18 | Yes | Required verification | `tools/run_release.py`, `tools/check_inventory.py`, `tests/browser/run.cjs` |
| `tools/run_release.py` | Release gate coordinator | 2026-11-15 | Yes | Required verification | `tools/test_release_program.py`, `tools/TESTING.md` |
| `tools/screenshot_pixels.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_screenshots.py`, `tools/screenshots.py` |
| `tools/screenshots.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py`, `tools/test_screenshots.py`, `tools/run_release.py` |
| `tools/server_coverage.py` | Normalize and measure native server coverage locations | 2026-11-18 | Yes | Required verification | `tools/check_server.py`, `tools/check_packaging.py` |
| `tools/server_log_evidence.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/check_packaging.py`, `tools/test_backend_evidence.py`, `tools/test_installer_probe_evidence.py` |
| `tools/server_string_evidence.py` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_cache.py`, `tools/test_release_program.py` |
| `tools/settings_fixture.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_hygiene.py`, `tests/unit/check_admin.cjs`, `tests/unit/check_admin_review20.cjs` |
| `tools/settings_recovery_evidence.py` | Exact ZIP settings-save crash replay | 2026-11-23 | Yes | Required verification | `tools/run_release.py`, `tools/release_evidence.py`, `tools/release_cache.py` |
| `tools/settings_schema_parity.cjs` | Referenced by the files shown | 2026-11-13 | Yes | Source member | `tools/check_server.py` |
| `tools/sign_receipts.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_receipt_signing.py`, `tools/verify_release.py`, `tools/TESTING.md` |
| `tools/soak_proof.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_cache.py`, `tools/test_release_program.py`, `tools/perf/check_performance.py` |
| `tools/source-fixture.cjs` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/check_server.py`, `plugin/tools/rig/e2e/home-row-wait.test.js`, `plugin/tools/rig/e2e/j01-observer-browser-test.js` |
| `tools/source_zip.py` | Source ZIP builder | 2026-11-14 | Yes | Builds or verifies an archive | `tools/check_packaging.py`, `tools/test_release_hygiene.py`, `docs/versioning.md` |
| `tools/stylelint-important.mjs` | Referenced by the files shown | 2026-11-12 | Yes | Source member | `stylelint.config.js`, `tools/quality-ratchet.mjs` |
| `tools/test-deps/package-lock.json` | Locked test dependencies | 2026-10-31 | Yes | Source member | — |
| `tools/test-deps/package.json` | Locked test dependencies | 2026-10-31 | Yes | Source member | — |
| `tools/test-deps/tools.json` | C# coverage tool pin | 2026-10-31 | Yes | Source member | `tools/check_server.py`, `tools/bootstrap_runtime.py`, `tools/source_zip.py` |
| `tools/test_access_oracle.cjs` | Referenced by the files shown | 2026-11-13 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `tools/test_assets.cjs` | Referenced by the files shown | 2026-11-04 | Yes | Source member | `tools/check_server.py`, `tests/unit/check_touch_preview_methods.cjs`, `tests/browser/action-accessibility.cjs` |
| `tools/test_availability_evidence.py` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/test_release_counts.py` |
| `tools/test_availability_faults.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py`, `tests/unit/check_owned_restart_diagnostics.cjs`, `tools/test_availability_websocket.cjs` |
| `tools/test_availability_websocket.cjs` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `tools/test_backend_evidence.py` | Base release gate | 2026-11-15 | Yes | Required verification | `tools/run_release.py` |
| `tools/test_bootstrap_runtime.py` | Release-tooling bootstrap regression suite | 2026-11-14 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_browser_receipt.py` | Base release gate | 2026-11-02 | Yes | Required verification | `tools/test_release_program.py` |
| `tools/test_conflict_evidence.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_control_provision.py` | Referenced by the files shown | 2026-11-16 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_corpus_evidence.py` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_corpus_payload.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_corpus_payload.py` |
| `tools/test_corpus_payload.py` | Base release gate | 2026-10-31 | Yes | Required verification | `tools/run_release.py` |
| `tools/test_current_discovery_evidence.py` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_details_tab_cycle.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_cache.py`, `tools/test_release_hygiene.py` |
| `tools/test_discovery_baseline_identity.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_discovery_evidence.py` | Referenced by the files shown | 2026-11-13 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_discovery_shortest.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_disk_full_evidence.py` | Base release gate | 2026-11-02 | Yes | Required verification | `tools/test_release_program.py` |
| `tools/test_disk_full_native_evidence.py` | Base release gate | 2026-10-31 | Yes | Required verification | `tools/test_release_program.py` |
| `tools/test_fault_body_observer.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `tools/test_fixture_cache.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_fixture_clone.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_flat_package.py` | Protected publication, flat packaging and installer tests | 2026-11-18 | Yes | Release-tooling prerequisite for publication cases | `tools/test_release_program.py`, `tools/TESTING.md` |
| `tools/test_frozen_python.py` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_image_evidence.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_image_fault.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `tools/test_initial_details_customize.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tests/unit/check_initial_actor_adoption.cjs`, `tools/unit_inputs.cjs` |
| `tools/test_initial_details_modal.cjs` | Referenced by the files shown | 2026-11-02 | Yes | Source member | `tests/unit/check_initial_actor_adoption.cjs`, `tools/unit_inputs.cjs` |
| `tools/test_installer_probe_evidence.py` | Base release gate | 2026-11-02 | Yes | Required verification | `tools/test_release_hygiene.py`, `tools/check_hygiene.py`, `tools/run_release.py` |
| `tools/test_inventory.py` | Base release gate | 2026-11-15 | Yes | Required verification | `tools/run_release.py`, `tools/TESTING.md` |
| `tools/test_j01_evidence.py` | Packaging checks and startup fixtures | 2026-11-15 | Yes | Packaging prerequisite | `tools/check_packaging.py`, `tools/mutation/test_input_capture_python.cjs`, `tools/unit_inputs.cjs` |
| `tools/test_j11_evidence.py` | Base release gate | 2026-10-31 | Yes | Required verification | `tools/test_release_program.py` |
| `tools/test_journey_evidence.py` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_counts.py`, `tools/test_release_program.py` |
| `tools/test_library_fingerprint.py` | Base release gate | 2026-10-31 | Yes | Required verification | `tools/test_release_program.py`, `tools/run_release.py` |
| `tools/test_lifecycle_findings.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `tools/test_mutation_web_fixtures.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_native_auth_evidence.py` | Release tooling checks | 2026-11-15 | Yes | Release-tooling prerequisite | `tools/test_release_program.py`, `tools/test_native_auth_refresh_integration.py`, `tools/TESTING.md` |
| `tools/test_native_auth_refresh_integration.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `plugin/tools/rig/e2e/native-auth-refresh-integration.test.js`, `tests/unit/check_native_auth_refresh.cjs`, `tools/mutation/test_input_capture_python.cjs` |
| `tools/test_native_close_evidence.py` | Base release gate | 2026-10-31 | Yes | Required verification | `tools/test_release_program.py` |
| `tools/test_native_dialog_evidence.py` | Base release gate | 2026-11-02 | Yes | Required verification | `tools/check_packaging.py`, `tools/test_release_program.py`, `tools/run_release.py` |
| `tools/test_native_hls_classification.py` | Referenced by the files shown | 2026-11-11 | Yes | Source member | `tools/test_release_program.py`, `tools/TESTING.md` |
| `tools/test_native_startup_collection.py` | Startup collector input and replay checks | 2026-11-18 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_native_startup_context.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_native_startup_evidence.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_navigation_evidence.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_node_reporter.py` | Base release gate | 2026-10-31 | Yes | Required verification | `tools/test_release_program.py` |
| `tools/test_offline_accounting.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `tools/test_offline_process_identity.py` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_offline_providers.py` | Base release gate | 2026-11-12 | Yes | Required verification | `tools/run_release.py` |
| `tools/test_offline_webroot.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_performance_ownership.py` | Referenced by the files shown | 2026-11-05 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_preference_ack.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `tools/test_preflight.cjs` | Referenced by the files shown | 2026-11-13 | Yes | Source member | `tests/unit/check_test_preflight.cjs`, `tests/unit/run.cjs`, `tools/test_release_hygiene.py`, `tools/bootstrap-check.cjs` |
| `tools/test_preflight.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_provider_evidence.py` | Base release gate | 2026-10-31 | Yes | Required verification | `tools/run_release.py` |
| `tools/test_receipt_signing.py` | Base release gate | 2026-10-31 | Yes | Required verification | `tools/run_release.py`, `tools/TESTING.md` |
| `tools/test_release_cache.py` | Base release gate | 2026-11-05 | Yes | Required verification | `tools/run_release.py` |
| `tools/test_release_counts.py` | Base release gate | 2026-11-16 | Yes | Required verification | `tools/run_release.py` |
| `tools/test_release_hygiene.py` | Base release gate | 2026-11-14 | Yes | Required verification | `tools/check_hygiene.py`, `tools/controls/run_controls.py`, `tools/run_release.py` |
| `tools/test_release_program.py` | Base release gate | 2026-11-14 | Yes | Required verification | `tools/run_release.py`, `tools/TESTING.md` |
| `tools/test_result_receipt.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/check_installer.py`, `tools/check_packaging.py`, `tools/test_backend_evidence.py` |
| `tools/test_scan_wait.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_program.py` |
| `tools/test_screenshots.py` | Base release gate | 2026-10-31 | Yes | Required verification | `tools/run_release.py` |
| `tools/test_sequence_shrinking.cjs` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `tools/test_sequence_shrinking.py` | Base release gate | 2026-11-13 | Yes | Required verification | `tools/run_release.py` |
| `tools/test_server_log.py` | Base release gate | 2026-11-15 | Yes | Required verification | `tools/run_release.py`, `tools/TESTING.md` |
| `tools/test_server_log_evidence.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/check_packaging.py`, `tools/test_backend_evidence.py`, `tools/test_installer_probe_evidence.py` |
| `tools/test_server_performance.py` | Compatibility entry for the native counter tests | 2026-11-18 | Yes | Source member | `tests/perf/test_server_performance.py` |
| `tools/test_server_string_corpus.py` | Base release gate | 2026-10-31 | Yes | Required verification | `tools/test_release_program.py` |
| `tools/test_server_string_evidence.py` | Base release gate | 2026-11-02 | Yes | Required verification | `tools/run_release.py` |
| `tools/test_settings_native_crash_evidence.py` | Base release gate | 2026-11-02 | Yes | Required verification | `tools/test_release_program.py` |
| `tools/test_soak_proof.py` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_release_cache.py`, `tools/test_release_program.py` |
| `tools/test_support.cjs` | Referenced by the files shown | 2026-11-13 | Yes | Source member | `tools/check_server.py`, `tools/test_release_hygiene.py`, `tests/unit/check_admin_look.cjs` |
| `tools/test_websocket_evidence.py` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/test_release_counts.py` |
| `tools/test_websocket_wire.cjs` | Referenced by the files shown | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `tools/unit-inputs.json` | Referenced by the files shown | 2026-11-13 | Yes | Source member | `tools/check_packaging.py`, `tools/test_native_dialog_evidence.py`, `tools/test_release_cache.py` |
| `tools/unit_inputs.cjs` | Referenced by the files shown | 2026-11-14 | Yes | Source member | `tests/unit/run.cjs`, `tools/check_packaging.py`, `tools/test_release_cache.py` |
| `tools/verify_release.py` | Release result and package prerequisite verifier | 2026-11-14 | Yes | Builds or verifies an archive | `tools/check_packaging.py`, `tools/test_release_program.py`, `tools/controls/release/0.6.json` |
| `tools/websocket_evidence.py` | Referenced by the files shown | 2026-11-15 | Yes | Source member | `tools/check_packaging.py`, `tools/test_release_counts.py`, `tools/test_release_program.py` |

## plugin/tools

135 tracked files.

| File | Gate or use | Last change | Source ZIP | Packaging use | References |
|---|---|---|---|---|---|
| `plugin/tools/rig/e2e/admin-checkbox.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/allowed-items.js` | Native rig runner, journey, or fixture | 2026-11-13 | Yes | Source member | `tools/test_sequence_shrinking.py`, `plugin/tools/rig/e2e/j07-featured.js` |
| `plugin/tools/rig/e2e/audit.js` | Native rig runner, journey, or fixture | 2026-11-05 | Yes | Source member | `tests/unit/check_touch_audit_scope.cjs`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/availability-faults.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/availability-websocket.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/test_sequence_shrinking.py`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/card-size-artwork-native.js` | Native rig runner, journey, or fixture | 2026-11-12 | Yes | Source member | `plugin/tools/rig/e2e/card-touch-coordinator.js`, `tests/unit/check_home_row_wait.cjs` |
| `plugin/tools/rig/e2e/card-touch-coordinator.js` | Native rig runner, journey, or fixture | 2026-11-01 | Yes | Source member | `tests/unit/check_card_touch_coordinator.cjs` |
| `plugin/tools/rig/e2e/cdp.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py`, `tools/journey_evidence.py`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/conflict-clock-cli.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/rig/run_matrix.py` |
| `plugin/tools/rig/e2e/conflict-clock.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/control.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/corpus.js` | Native rig runner, journey, or fixture | 2026-11-05 | Yes | Source member | — |
| `plugin/tools/rig/e2e/customize.js` | Native rig runner, journey, or fixture | 2026-11-13 | Yes | Source member | — |
| `plugin/tools/rig/e2e/details-action.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/discovery-replay-cli.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/discovery_evidence.py` |
| `plugin/tools/rig/e2e/endpoint-auto-recovery.js` | Native rig runner, journey, or fixture | 2026-11-13 | Yes | Source member | `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/endpoint-auto-recovery.test.js` | Native rig runner, journey, or fixture | 2026-11-13 | Yes | Source member | `tests/unit/check_endpoint_auto_recovery.cjs`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/endpoint-corpus.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/check_inventory.py`, `tools/test_inventory.py`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/failure-screenshot.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `plugin/tools/rig/e2e/failure-screenshot.test.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `plugin/tools/rig/e2e/fault-body-observer.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/fault-proxy.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/faults.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/test_sequence_shrinking.py`, `tools/current_discovery_evidence.py`, `tools/discovery_evidence.py` |
| `plugin/tools/rig/e2e/featured-services-native.js` | Native rig runner, journey, or fixture | 2026-11-12 | Yes | Source member | — |
| `plugin/tools/rig/e2e/featured-wording.js` | Native rig runner, journey, or fixture | 2026-11-14 | Yes | Source member | — |
| `plugin/tools/rig/e2e/fidelity.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/firefox-offline-policies.json` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_corpus_payload.py`, `tools/test_sequence_shrinking.py`, `plugin/tools/rig/e2e/playwright.js` |
| `plugin/tools/rig/e2e/firefox-offline-prefs.json` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py`, `plugin/tools/rig/e2e/playwright.js`, `tests/unit/check_card_image_geometry.cjs` |
| `plugin/tools/rig/e2e/fuzz-state.js` | Native rig runner, journey, or fixture | 2026-11-14 | Yes | Source member | `tools/current_discovery_evidence.py`, `tools/discovery_evidence.py`, `tools/test_current_discovery_evidence.py` |
| `plugin/tools/rig/e2e/hidden-library-journey.js` | Native rig runner, journey, or fixture | 2026-11-14 | Yes | Source member | `tools/journey_evidence.py`, `tools/unit_inputs.cjs`, `tests/unit/check_j12_retained_oracle.cjs` |
| `plugin/tools/rig/e2e/hidden-row-sole-source.js` | Native rig runner, journey, or fixture | 2026-11-03 | Yes | Source member | `tests/unit/check_hidden_row_sole_source.cjs`, `plugin/tools/rig/e2e/run.js` |
| `plugin/tools/rig/e2e/home-row-wait.js` | Native rig runner, journey, or fixture | 2026-11-01 | Yes | Source member | `tests/unit/check_home_row_wait.cjs`, `plugin/tools/rig/e2e/card-size-artwork-native.js` |
| `plugin/tools/rig/e2e/hover-actions-native.js` | Native rig runner, journey, or fixture | 2026-11-02 | Yes | Source member | — |
| `plugin/tools/rig/e2e/j01-observer-browser-test.js` | Native rig runner, journey, or fixture | 2026-11-13 | Yes | Source member | `tests/unit/check_j01_observer.cjs`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/j01-observer.js` | Native rig runner, journey, or fixture | 2026-11-14 | Yes | Source member | `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/j01-settled.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/j03-popup-diagnostic.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/j07-featured.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tests/unit/check_j07_featured.cjs` |
| `plugin/tools/rig/e2e/j07-oracle.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `plugin/tools/rig/e2e/j07-featured.js`, `tests/unit/check_j07_featured_oracle.cjs` |
| `plugin/tools/rig/e2e/j08-rows.js` | Native rig runner, journey, or fixture | 2026-11-13 | Yes | Source member | `tools/corpus_evidence.py`, `tools/rig/run_matrix.py`, `tools/test_corpus_evidence.py` |
| `plugin/tools/rig/e2e/j12-account-phases.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/j19-account-phases.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/j28-theme-scope.js` | Native rig runner, journey, or fixture | 2026-11-13 | Yes | Source member | `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/journeys-extra.js` | Native rig runner, journey, or fixture | 2026-11-16 | Yes | Source member | `plugin/tools/rig/e2e/hidden-library-journey.js`, `plugin/tools/rig/e2e/j07-featured.js`, `tools/journey_evidence.py` |
| `plugin/tools/rig/e2e/journeys.json` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py`, `plugin/tools/rig/e2e/run.js`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/keyboard-boundaries.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | — |
| `plugin/tools/rig/e2e/keyboard-cli.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/lazy-settlement.js` | Native rig runner, journey, or fixture | 2026-11-03 | Yes | Source member | `plugin/tools/rig/e2e/hidden-library-journey.js`, `tools/journey_evidence.py`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/leaks.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/lifecycle-cli.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py`, `plugin/tools/rig/e2e/failure-screenshot.test.js`, `tools/rig/run_current_discovery.py` |
| `plugin/tools/rig/e2e/lifecycle-findings.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `plugin/tools/rig/e2e/lifecycle.js` | Native rig runner, journey, or fixture | 2026-11-13 | Yes | Source member | `tools/test_sequence_shrinking.py`, `tools/current_discovery_evidence.py`, `tools/discovery_evidence.py` |
| `plugin/tools/rig/e2e/logo-diagnostic.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/logos.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | — |
| `plugin/tools/rig/e2e/metrics-preflight.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/rig/run_browser_diagnostic.py` |
| `plugin/tools/rig/e2e/metrics.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/check_packaging.py`, `tools/test_native_dialog_evidence.py`, `tools/test_release_program.py` |
| `plugin/tools/rig/e2e/native-auth-audit.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py`, `tools/journey_evidence.py`, `tools/test_journey_evidence.py` |
| `plugin/tools/rig/e2e/native-auth-observer-header.test.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/native-auth-observer.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/native_auth_evidence.py`, `tools/test_native_auth_evidence.py`, `tools/test_native_auth_refresh_integration.py` |
| `plugin/tools/rig/e2e/native-auth-refresh-integration.test.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/native-auth-transition.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/test_sequence_shrinking.py`, `tools/journey_evidence.py`, `tools/test_journey_evidence.py` |
| `plugin/tools/rig/e2e/native-body.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/test_sequence_shrinking.py`, `plugin/tools/rig/e2e/j07-featured.js`, `tools/discovery_evidence.py` |
| `plugin/tools/rig/e2e/native-dialog-boundaries.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/check_packaging.py`, `tools/test_native_dialog_evidence.py`, `tools/native_dialog_evidence.py` |
| `plugin/tools/rig/e2e/native-dialog-cli.js` | Native rig runner, journey, or fixture | 2026-11-16 | Yes | Source member | `tools/check_packaging.py`, `tools/test_native_dialog_evidence.py`, `tools/native_dialog_evidence.py` |
| `plugin/tools/rig/e2e/native-hls-assemble.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_release_program.py`, `tools/journey_evidence.py` |
| `plugin/tools/rig/e2e/native-hls-cdp.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/journey_evidence.py` |
| `plugin/tools/rig/e2e/native-hls-observer.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/journey_evidence.py` |
| `plugin/tools/rig/e2e/native-hls-proof.js` | Native rig runner, journey, or fixture | 2026-11-11 | Yes | Source member | `tools/test_release_program.py`, `tools/journey_evidence.py` |
| `plugin/tools/rig/e2e/native-hls-qualification.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py`, `tools/journey_evidence.py` |
| `plugin/tools/rig/e2e/native-home-preview.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/native-library-nohover.js` | Native rig runner, journey, or fixture | 2026-11-01 | Yes | Source member | — |
| `plugin/tools/rig/e2e/native-login.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/native-no-content-observer.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/native-probe-auth.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py`, `plugin/tools/rig/e2e/hidden-library-journey.js`, `tools/journey_evidence.py` |
| `plugin/tools/rig/e2e/native-session.js` | Native rig runner, journey, or fixture | 2026-11-16 | Yes | Source member | `tools/check_packaging.py`, `tools/test_native_dialog_evidence.py`, `tools/test_sequence_shrinking.py` |
| `plugin/tools/rig/e2e/native-socket-close-browser.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `plugin/tools/rig/e2e/native-socket-close-observer.js`, `tools/native_close_evidence.py`, `tools/rig/run_matrix.py` |
| `plugin/tools/rig/e2e/native-socket-close-observer.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/native_close_evidence.py`, `tools/rig/run_matrix.py`, `tools/test_native_close_evidence.py` |
| `plugin/tools/rig/e2e/native-startup-context.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/unit_inputs.cjs`, `tools/TESTING.md` |
| `plugin/tools/rig/e2e/native-startup-replacement.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/unit_inputs.cjs`, `tools/TESTING.md` |
| `plugin/tools/rig/e2e/native-warning-allowlist.json` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/check_packaging.py`, `tools/test_native_dialog_evidence.py`, `tools/test_release_counts.py` |
| `plugin/tools/rig/e2e/navigation-cli.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/rig/run_navigation.py` |
| `plugin/tools/rig/e2e/navigation-native-baseline.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/navigation-stock-cli.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/navigation-trace.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/navigation.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/nextup-transition.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/offline-proof.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `plugin/tools/rig/e2e/package.json` | Native rig runner, journey, or fixture | 2026-11-02 | Yes | Source member | — |
| `plugin/tools/rig/e2e/pairwise-case.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/rig/run_pairwise.py` |
| `plugin/tools/rig/e2e/panel-history-native.js` | Native rig runner, journey, or fixture | 2026-11-02 | Yes | Source member | — |
| `plugin/tools/rig/e2e/performance-capture.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_release_program.py`, `tools/test_performance_ownership.py`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/performance-completion.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_release_program.py`, `tools/test_performance_ownership.py`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/performance-cpu-diagnostic-cli.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/TESTING.md` |
| `plugin/tools/rig/e2e/performance-ownership.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_release_program.py`, `tools/test_performance_ownership.py`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/performance-stock-cli.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/rig/run_browser_diagnostic.py` |
| `plugin/tools/rig/e2e/performance-timeline-diagnostic-cli.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/rig/run_browser_diagnostic.py` |
| `plugin/tools/rig/e2e/performance-timeline-trace.js` | Native rig runner, journey, or fixture | 2026-11-14 | Yes | Source member | — |
| `plugin/tools/rig/e2e/performance-warmup.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_release_program.py`, `tools/test_performance_ownership.py` |
| `plugin/tools/rig/e2e/performance.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/playback-stock-cli.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/playback.js` | Native rig runner, journey, or fixture | 2026-11-12 | Yes | Source member | `tests/unit/check_playback_failure_diagnostics.cjs`, `tools/journey_evidence.py` |
| `plugin/tools/rig/e2e/playwright.js` | Browser matrix or Search supplement | 2026-11-15 | Yes | Source member | `tools/check_packaging.py`, `tools/test_native_dialog_evidence.py`, `tools/test_release_program.py` |
| `plugin/tools/rig/e2e/program.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/test_sequence_shrinking.py`, `plugin/tools/rig/e2e/failure-screenshot.test.js`, `tests/unit/check_fault_bursts.cjs` |
| `plugin/tools/rig/e2e/protocol-corpus.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/run.js` | Native rig runner, journey, or fixture | 2026-11-13 | Yes | Source member | `tools/check_packaging.py`, `tools/test_inventory.py`, `tools/test_native_dialog_evidence.py` |
| `plugin/tools/rig/e2e/scripted-recovery.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | — |
| `plugin/tools/rig/e2e/sequence-failures.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `plugin/tools/rig/e2e/sequence-settlement.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/test_sequence_shrinking.py`, `tools/discovery_evidence.py`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/server-home.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/rig/run_matrix.py` |
| `plugin/tools/rig/e2e/server-string-browser.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/server-string-cli.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_server_string_evidence.py`, `tools/rig/run_matrix.py`, `tools/rig/run_server_strings.py` |
| `plugin/tools/rig/e2e/server-string-corpus.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_server_string_corpus.py` |
| `plugin/tools/rig/e2e/server-string-customize-observer.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/server-string-geometry.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/server-string-proof.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/session-diagnostics.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/current_discovery_evidence.py`, `tools/discovery_evidence.py`, `tools/journey_evidence.py` |
| `plugin/tools/rig/e2e/settings-crash-native.js` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | `tools/rig/settings_native_crash_observer.py`, `tools/TESTING.md` |
| `plugin/tools/rig/e2e/shortest-subsequence.test.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py` |
| `plugin/tools/rig/e2e/soak-cli.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/rig/rig.py` |
| `plugin/tools/rig/e2e/soak.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/stock.js` | Native rig runner, journey, or fixture | 2026-11-03 | Yes | Source member | `tools/rig/rig.py` |
| `plugin/tools/rig/e2e/test-native-auth-windows.cjs` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tests/unit/check_native_auth_windows.cjs` |
| `plugin/tools/rig/e2e/test-native-startup-replacement.cjs` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tests/unit/check_native_startup_contract.cjs`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/touch-continue-wait.js` | Native rig runner, journey, or fixture | 2026-11-01 | Yes | Source member | `tools/unit_inputs.cjs`, `tests/unit/check_touch_continue_wait.cjs` |
| `plugin/tools/rig/e2e/touch-movie-fixture.js` | Native rig runner, journey, or fixture | 2026-11-01 | Yes | Source member | `tests/unit/check_touch_movie_fixture.cjs` |
| `plugin/tools/rig/e2e/touch-native-diagnostics.js` | Native rig runner, journey, or fixture | 2026-11-13 | Yes | Source member | `plugin/tools/rig/e2e/touch-preview-native.js`, `tests/unit/check_touch_native_diagnostics.cjs` |
| `plugin/tools/rig/e2e/touch-preview-native.js` | Native rig runner, journey, or fixture | 2026-11-13 | Yes | Source member | `plugin/tools/rig/e2e/card-touch-coordinator.js` |
| `plugin/tools/rig/e2e/tv.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | — |
| `plugin/tools/rig/e2e/upgrade-user-recovery.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/unit_inputs.cjs` |
| `plugin/tools/rig/e2e/visibility-preflight.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/rig/run_browser_diagnostic.py` |
| `plugin/tools/rig/e2e/websocket-wire.js` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/test_sequence_shrinking.py`, `tools/unit_inputs.cjs` |
| `plugin/tools/rig/test-provider/FixtureController.cs` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | — |
| `plugin/tools/rig/test-provider/TestProvider.cs` | Native rig runner, journey, or fixture | 2026-11-15 | Yes | Source member | — |
| `plugin/tools/rig/test-provider/Velvetfin.TestProvider.csproj` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/rig/rig.py` |
| `plugin/tools/rig/test-provider/meta.json` | Native rig runner, journey, or fixture | 2026-10-31 | Yes | Source member | `tools/check_installer.py`, `tools/check_packaging.py`, `plugin/package/install-velvetfin.sh` |

## plugin/harness

9 tracked files.

| File | Gate or use | Last change | Source ZIP | Packaging use | References |
|---|---|---|---|---|---|
| `plugin/harness/FocusContrastRobustnessCases.cs` | Production token parity probe and xUnit fixture | 2026-11-16 | Yes | Source member | `tests/server/ThemeTokenTests.cs`, `plugin/harness/Program.cs`, `tools/focus_contrast_parity.cjs` |
| `plugin/harness/Harness.csproj` | Schema, focus and crash probe build | 2026-11-16 | Yes | Source member | `tools/check_server.py`, `tools/focus_contrast_parity.cjs`, `tools/mutation/dotnet/MutationHarness.csproj` |
| `plugin/harness/NuGet.config` | Probe package sources | 2026-10-31 | Yes | Source member | `plugin/harness/Harness.csproj`, `tools/mutation/run_mutation.py`, `tools/source_zip.py` |
| `plugin/harness/Program.cs` | Authenticated schema and focus token commands | 2026-11-23 | Yes | Source member | `tools/check_server.py`, `tools/focus_contrast_parity.cjs` |
| `plugin/harness/ServerHarnessHost.cs` | Loopback HTTP fixture using the actual middleware and MVC pipeline | 2026-11-16 | Yes | Source member | `tests/server/WebStartupTests.cs`, `tests/server/SettingsArtworkTests.cs`, `plugin/harness/Program.cs` |
| `plugin/harness/ServerStartupFixtures.cs` | Shared server services, logging and owned test directories | 2026-11-16 | Yes | Source member | `tests/server/Velvetfin.Tests.csproj`, `plugin/harness/ServerHarnessHost.cs`, `tools/mutation/dotnet/MutationHarness.csproj` |
| `plugin/harness/ServiceProxy.cs` | Adapter for test instances of Jellyfin interfaces | 2026-10-31 | Yes | Source member | `tests/server/SettingsAccessTests.cs`, `tests/server/WebServiceRegistrationTests.cs`, `plugin/harness/ServerStartupFixtures.cs` |
| `plugin/harness/focus-contrast-golden.json` | Canonical focus and accent token examples | 2026-11-13 | Yes | Source member | `tests/server/ThemeTokenTests.cs`, `tests/server/Velvetfin.Tests.csproj`, `tests/unit/check_focus_contrast.cjs` |
| `plugin/harness/index.html` | Native index HTML fixture for the xUnit web pipeline | 2026-10-31 | Yes | Source member | `tests/server/WebStartupTests.cs`, `tests/server/Velvetfin.Tests.csproj`, `tools/mutation/dotnet/MutationHarness.csproj` |

## Follow-up

Review standalone and historical entries against the owning gates before
removing them. Move active suites into the planned test directories with
compatible entry points. Record the new file counts with those moves.
