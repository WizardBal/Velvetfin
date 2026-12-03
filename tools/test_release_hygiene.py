"""Release-hygiene regressions for current source and delivery artifacts."""
from pathlib import Path
import hashlib, json, os, re, runpy, shutil, subprocess, sys, tempfile, time, unittest, zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import check_hygiene
from immutable_artifact import publish_immutable
from test_result_receipt import ReceiptResult
from release_evidence import source_files, validate_hashes, validate_source_archive, UNIT_FIXED_INPUTS

class Hygiene(unittest.TestCase):
    def test_scanner_exception_rejects_changes_to_the_reviewed_rig_fixture(self):
        relative = Path('plugin/tests/rig/seeded-people.json')
        fixture = self.root / relative
        fixture.parent.mkdir(parents=True)
        fixture.write_bytes((ROOT / relative).read_bytes())
        self.assertEqual(check_hygiene.check(self.root), [])
        fixture.write_bytes(b'{}\n')
        self.assertEqual(check_hygiene.check(self.root), [f'{relative.as_posix()}: reviewed synthetic account fixture changed'])

    def test_relocated_tests_are_checked_for_stale_identifiers(self):
        for relative in ('tests/unit/check_fixture.cjs', 'tests/rig/test_fixture.py'):
            with self.subTest(path=relative):
                fixture = self.root / relative
                fixture.parent.mkdir(parents=True)
                marker = check_hygiene.MARKERS[0]
                fixture.write_text(marker, encoding='utf-8')
                self.assertEqual(check_hygiene.check(self.root), [f'{relative}: stale identifier {marker}'])
                fixture.unlink()

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=ROOT / '.test-results')
        self.root = Path(self.temp.name)
    def tearDown(self):
        self.temp.cleanup()
    def test_versioned_artifact_is_never_replaced_with_different_bytes(self):
        source = self.root / 'candidate.zip'
        target = self.root / 'deliver/Velvetfin-1.2.0.26.zip'
        source.write_bytes(b'first candidate')
        publish_immutable(source, target)
        publish_immutable(source, target)
        self.assertEqual(target.read_bytes(), b'first candidate')
        source.write_bytes(b'changed candidate')
        with self.assertRaisesRegex(FileExistsError, 'new version'):
            publish_immutable(source, target)
        self.assertEqual(target.read_bytes(), b'first candidate')
        self.assertEqual(list(target.parent.glob('*.tmp')), [])
    def test_versioned_source_artifact_rejects_changed_content(self):
        source = self.root / 'candidate-source.zip'
        target = self.root / 'deliver/Velvetfin-source-1.2.0.26.zip'
        source.write_bytes(b'source A')
        publish_immutable(source, target)
        source.write_bytes(b'source B')
        with self.assertRaisesRegex(FileExistsError, 'new version'):
            publish_immutable(source, target)
        self.assertEqual(target.read_bytes(), b'source A')

    def verification_builder_fixture(self):
        tools=self.root/'tools';tools.mkdir(exist_ok=True)
        script=tools/'build_verification.py';shutil.copy2(ROOT/'tools/build_verification.py',script)
        names=UNIT_FIXED_INPUTS|{'tools/check_details_tab_cycle.cjs','tools/test_details_tab_cycle.cjs','plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'}
        for relative in names:
            fixed=self.root/relative;fixed.parent.mkdir(parents=True,exist_ok=True)
            fixed.write_text('{}' if fixed.suffix=='.json' else 'fixed input fixture',encoding='utf-8')
        for name in ['unit_inputs.cjs','unit-inputs.json']:
            shutil.copy2(ROOT/'tools'/name,tools/name)
        project=self.root/'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
        project.write_text('<Project><Version>1.3.0.0</Version></Project>',encoding='utf-8')
        out=self.root/'.test-results';out.mkdir()
        data={'passed':True,'hashes':{name:hashlib.sha256((self.root/name).read_bytes()).hexdigest() for name in names}}
        receipt=out/'unit-verification.json';receipt.write_text(json.dumps(data),encoding='utf-8')
        return script,receipt,data

    def test_verification_bundle_rejects_changed_unit_helper_or_schema(self):
        script,receipt,data=self.verification_builder_fixture()
        for relative in ['package-lock.json','tools/native_snapshot.cjs','plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/SettingsSchema.cs','plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj','tools/test_details_tab_cycle.cjs','tools/unit_inputs.cjs','tools/unit-inputs.json','tests/unit/run.cjs']:
            with self.subTest(relative=relative):
                source=self.root/relative;original=source.read_bytes()
                source.write_text('<Project><Version>1.2.0.27</Version></Project>' if source.suffix=='.csproj' else 'changed after green unit gate',encoding='utf-8')
                with self.assertRaisesRegex(ValueError,'Stale unit verification:.*(?:stale input|inventory unavailable)'):
                    runpy.run_path(str(script),run_name='__main__')
                source.write_bytes(original)
                self.assertFalse((receipt.parent/'unit-gate.lock').exists())
                self.assertFalse((self.root/'deliver').exists())

    def test_verification_bundle_rejects_dropped_unit_helper_hash(self):
        script,receipt,data=self.verification_builder_fixture()
        for relative in ['package-lock.json','tools/native_snapshot.cjs','plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/SettingsSchema.cs','plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj','tools/test_details_tab_cycle.cjs','tools/unit_inputs.cjs','tools/unit-inputs.json','tests/unit/run.cjs']:
            with self.subTest(relative=relative):
                changed={**data,'hashes':{name:digest for name,digest in data['hashes'].items() if name!=relative}}
                receipt.write_text(json.dumps(changed),encoding='utf-8')
                with self.assertRaisesRegex(ValueError,'Stale unit verification:.*unit input inventory changed'):
                    runpy.run_path(str(script),run_name='__main__')
                self.assertFalse((receipt.parent/'unit-gate.lock').exists())
                self.assertFalse((self.root/'deliver').exists())

    def test_verification_page_reports_measured_coverage_and_every_bound_jellyfin_version(self):
        script, receipt, unit = self.verification_builder_fixture()
        unit['hashes']['tools/build_verification.py'] = hashlib.sha256(script.read_bytes()).hexdigest()
        out = receipt.parent
        deliver = self.root / 'deliver'
        deliver.mkdir()
        (deliver / 'Velvetfin-1.3.0.0.zip').write_bytes(b'test package')
        def tests(amount):
            return [{'name': f'case {index}', 'passed': True} for index in range(amount)]
        unit.update(tests=tests(2), coverage={'files': {'velvetfin.js': {
            metric: {'pct': 98} for metric in ('statements', 'branches', 'functions', 'lines')
        }}})
        versions = {f'12.{minor}.0': True for minor in range(5)}
        report = {'schema_version': 1, 'passed': True, 'results': ['PASS: fixture browser'],
                  'finalization': {'protocol': 'browser-gate-finalization-v1', 'receipt': 'browser-runs/fixture/final-receipt.json'}}
        reports = {'unit': unit, 'server': {'passed': True, 'coverage': {
            'lines': {'covered': 1118, 'total': 1122}, 'branches': {'covered': 621, 'total': 628},
            'methods': {'covered': 200, 'total': 200},
        }}, 'browser': report, 'installer': {'passed': True, 'tests': tests(3)},
            'binding': {'passed': True, 'versions': versions}, 'packaging': {'passed': True, 'tests': tests(4)}}
        for name, value in reports.items():
            (out / f'{name}-verification.json').write_text(json.dumps(value), encoding='utf-8')
        browser = out / report['finalization']['receipt']
        browser.parent.mkdir(parents=True)
        browser.write_bytes((out / 'browser-verification.json').read_bytes())
        for name in ('coverage-full-summary.json', 'server-coverage-summary.json', 'server-coverage.cobertura.xml', 'server-tests.log'):
            (out / name).write_bytes(b'fixture log')
        (out / 'unit-tests.log').write_text('\u2139 tests 7\n', encoding='utf-8')
        for version in versions:
            (out / f'binding-{version}.log').write_text(f'Verified {version}\n', encoding='utf-8')

        runpy.run_path(str(script), run_name='__main__')

        page = (deliver / 'Velvetfin-1.3.0.0-verification.html').read_text(encoding='utf-8')
        self.assertIn('2 passing JavaScript tests', page)
        self.assertIn('<td>1118 / 1122</td><td>99.64%</td>', page)
        self.assertIn('<td>621 / 628</td><td>98.89%</td>', page)
        self.assertIn('<td>200 / 200</td><td>100.00%</td>', page)
        self.assertIn('3 Bash installer integration tests', page)
        self.assertIn('4 packaging checks', page)
        self.assertIn(', '.join(versions), page)
        self.assertNotIn('All automated release gates passed', page)
        self.assertNotIn('1.2.0.18', page)
        with zipfile.ZipFile(deliver / 'Velvetfin-1.3.0.0-verification.zip') as archive:
            for version in versions:
                name = f'binding-{version}.log'
                self.assertEqual(archive.read(name), (out / name).read_bytes())
            self.assertEqual(archive.read('browser-verification.json'), browser.read_bytes())
            self.assertEqual(archive.read(report['finalization']['receipt']), browser.read_bytes())

    def test_source_zip_command_does_not_overwrite_an_existing_archive(self):
        tools = self.root / 'tools'
        tools.mkdir()
        for name in ('source_zip.py', 'immutable_artifact.py', 'release_evidence.py', 'unit-inputs.json'):
            shutil.copy2(ROOT / 'tools' / name, tools / name)
        project = self.root / 'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
        project.parent.mkdir(parents=True)
        project.write_text('<Project><PropertyGroup><Version>1.2.0.26</Version></PropertyGroup></Project>', encoding='utf-8')
        readme = self.root / 'README.md'
        readme.write_text('Original source', encoding='utf-8')
        command = [sys.executable, str(tools / 'source_zip.py')]
        first = subprocess.run(command, cwd=self.root, capture_output=True, text=True)
        self.assertEqual(first.returncode, 0, first.stderr)
        target = self.root / 'deliver/Velvetfin-source-1.2.0.26.zip'
        original = target.read_bytes()
        with zipfile.ZipFile(target) as archive:
            self.assertIn('tools/immutable_artifact.py', archive.namelist())
        same = subprocess.run(command, cwd=self.root, capture_output=True, text=True)
        self.assertEqual(same.returncode, 0, same.stderr)
        readme.write_text('Changed source', encoding='utf-8')
        changed = subprocess.run(command, cwd=self.root, capture_output=True, text=True)
        self.assertNotEqual(changed.returncode, 0)
        self.assertIn('new version', changed.stderr)
        self.assertEqual(target.read_bytes(), original)
        self.assertEqual(list(target.parent.glob('.source-*')), [])
    def test_source_zip_includes_tooling_and_module_boundaries(self):
        tools = self.root / 'tools'
        tools.mkdir()
        for name in ('source_zip.py', 'immutable_artifact.py', 'release_evidence.py', 'unit-inputs.json'):
            shutil.copy2(ROOT / 'tools' / name, tools / name)
        project = self.root / 'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
        project.parent.mkdir(parents=True)
        project.write_text('<Project><PropertyGroup><Version>1.2.0.26</Version></PropertyGroup></Project>', encoding='utf-8')
        names = ('.editorconfig', '.prettierrc.json', 'package.json', 'package-lock.json', 'eslint.config.js',
                 'stylelint.config.js', 'tsconfig.json', 'tools/package.json',
                 'tools/quality-ratchet.mjs', 'tools/quality-fixtures/ok.ts',
                 'plugin/tools/rig/e2e/package.json',
                 'CONTRIBUTING.md', 'SECURITY.md', 'docs/architecture.md', 'docs/test-bootstrap.md', 'tools/bootstrap.ps1', 'tools/bootstrap.sh',
                 'tools/fixtures/performance/native-loaderless-worker-run250.json',
                 'tools/fixtures/performance/native-loaderless-worker-run251.json',
                 'tests/browser/fixtures/routes-12.x.json',
                 'tests/unit/check_wait_handle_cleanup.cjs',
                 'docs/screenshots/home-vertical.png', 'docs/screenshots/home-horizontal.png',
                 'docs/screenshots/see-all.png', 'docs/screenshots/details.png',
                 'docs/screenshots/customize.png', 'docs/screenshots/plugin-settings.png')
        for name in names:
            file = self.root / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text('fixture\n', encoding='utf-8')
        real_probes = (
            'compare-run.js', 'probe-hover.js', 'probe-lcp.js', 'probe-library.js',
            'probe-press.js', 'probe-routes.js', 'probe-rows.js', 'probe-run.js', 'run-probe.sh',
        )
        (tools / 'real').mkdir()
        for name in real_probes:
            relative = Path('tools/real') / name
            shutil.copy2(ROOT / relative, self.root / relative)
        home_suite = Path('tests/unit/check_empty_live_rows.cjs')
        former_home_suite = Path('tools') / home_suite.name
        for path in (home_suite, former_home_suite):
            if (ROOT / path).is_file():
                shutil.copy2(ROOT / path, self.root / path)
        review_suite = Path('tests/unit/check_browser_review.cjs')
        former_review_suite = Path('tools') / review_suite.name
        for path in (review_suite, former_review_suite):
            if (ROOT / path).is_file():
                shutil.copy2(ROOT / path, self.root / path)
        moved_unit_suites = (
            'check_service_catalog_fields.cjs', 'check_service_preferences.cjs', 'check_data_edges.cjs',
            'check_browse_paging.cjs', 'check_merge_paging.cjs',
            'check_browse_history.cjs', 'check_browse_restore_actor.cjs',
            'check_home_refresh_pending.cjs', 'check_home_rows_drain.cjs',
            'check_home_reads.cjs', 'check_home_startup.cjs', 'check_home_startup_overlap.cjs',
            'check_home_actor.cjs',
            'check_preference_ownership.cjs', 'check_session_maintenance.cjs',
            'check_endpoint_membership.cjs', 'check_browser_gate_lock.cjs', 'check_test_preflight.cjs',
            'check_native_hls_proof.cjs', 'check_card_sizes.cjs', 'check_card_artwork.cjs', 'check_card_image_budget.cjs',
            'check_card_artwork_lifecycle.cjs',
            'check_customize_back.cjs', 'check_customize_dismiss.cjs',
            'check_panel_actor.cjs', 'check_initial_actor_adoption.cjs', 'check_initial_pending_adoption.cjs',
            'check_touch_preview.cjs', 'check_preview_press_lifecycle.cjs', 'check_preview_cast.cjs',
            'check_sequence_settlement.cjs', 'check_library_card_clicks.cjs', 'check_library_refresh.cjs',
            'check_visibility_revision.cjs', 'check_hover_edges.cjs', 'check_hover_menu.cjs',
            'check_details_ownership.cjs', 'check_details.cjs',
            'check_a11y_classification.cjs', 'check_admin.cjs', 'check_admin_look.cjs', 'check_admin_review20.cjs',
            'check_async_ownership.cjs', 'check_boot.cjs', 'check_boot_home_readiness.cjs', 'check_boundaries.cjs',
            'check_card_image_geometry.cjs', 'check_card_size_scale.cjs', 'check_core.cjs', 'check_coverage_accounting.cjs',
            'check_custom_services.cjs', 'check_details_tab_cycle.cjs', 'check_empty_parent_budget.cjs', 'check_empty_parent_edges.cjs',
            'check_endpoint_auto_recovery.cjs', 'check_f05_details_gate.cjs', 'check_f14_search_gate.cjs', 'check_fault_bursts.cjs',
            'check_fault_proxy.cjs', 'check_featured.cjs', 'check_featured_touch_journey.cjs', 'check_feed_update.cjs',
            'check_feeds.cjs', 'check_final_edges.cjs', 'check_focus_contrast.cjs', 'check_genre_budget.cjs',
            'check_genre_hold.cjs', 'check_genre_lazy_budget.cjs', 'check_header.cjs', 'check_hero_cold_budget.cjs',
            'check_hero_dot_layout.cjs', 'check_hero_focus.cjs', 'check_hero_pointer.cjs', 'check_hero_text_geometry.cjs',
            'check_hero_timer.cjs', 'check_hidden_library_journey.cjs', 'check_home_edges.cjs', 'check_home_layout.cjs',
            'check_home_lifecycle.cjs', 'check_home_orientation.cjs', 'check_home_owner_regressions.cjs', 'check_home_prefetch.cjs',
            'check_home_preview_return.cjs', 'check_home_settings_prefetch.cjs', 'check_item_cache_ownership.cjs', 'check_j01_observer.cjs',
            'check_j08_rows.cjs', 'check_j12_account_phases.cjs', 'check_j19_account_phases.cjs', 'check_j21_active_logo.cjs',
            'check_j28_theme_scope.cjs', 'check_lazy_geometry.cjs', 'check_lazy_settlement.cjs', 'check_lazy_settlement_generations.cjs',
            'check_library_renderer_ownership.cjs', 'check_lifecycle.cjs', 'check_lifecycle_document.cjs', 'check_logo_background.cjs',
            'check_logo_tone_lru.cjs', 'check_metadata_accessibility.cjs', 'check_metrics_capture.cjs', 'check_mobile_touch_targets.cjs',
            'check_modal_lifecycle.cjs', 'check_native_admin_accessibility.cjs', 'check_native_auth_refresh.cjs', 'check_native_auth_transition.cjs',
            'check_native_auth_windows.cjs', 'check_native_hls_cdp.cjs', 'check_native_hls_classification.cjs', 'check_native_hls_observer.cjs',
            'check_native_hls_observer_browser.cjs', 'check_native_scrollers.cjs', 'check_native_startup_context.cjs', 'check_native_startup_contract.cjs',
            'check_native_theme_scope.cjs', 'check_navigation_edges.cjs', 'check_nextup_consumer_actor.cjs', 'check_nextup_transition.cjs',
            'check_owned_restart_diagnostics.cjs', 'check_performance_instrumentation_mode.cjs', 'check_performance_ownership.cjs', 'check_performance_provenance.cjs',
            'check_performance_snapshot_pending.cjs', 'check_persisted_server_cache.cjs', 'check_playback_failure_diagnostics.cjs', 'check_pointer_preview_perf.cjs',
            'check_popup_viewport.cjs', 'check_private_settings_retry.cjs', 'check_program_details_action.cjs', 'check_release_review_browser.cjs',
            'check_release_year.cjs', 'check_response_recovery.cjs', 'check_review_behaviours.cjs', 'check_review_followups.cjs',
            'check_route_accessibility.cjs', 'check_route_inventory.cjs', 'check_runner_flags.cjs', 'check_runtime.cjs',
            'check_service_boundaries.cjs', 'check_service_ownership.cjs', 'check_service_rename.cjs', 'check_service_rows_lazy.cjs',
            'check_session_diagnostics.cjs', 'check_settings_safety.cjs', 'check_skeleton_work.cjs', 'check_slow_save.cjs',
            'check_source_fixture.cjs', 'check_startup_retry_window.cjs', 'check_stored_preferences.cjs', 'check_synopsis_styles.cjs',
            'check_theme_actor_isolation.cjs', 'check_theme_gate_equivalence.cjs', 'check_touch_audit_scope.cjs', 'check_touch_coverage.cjs',
            'check_track_selects.cjs', 'check_ui_edges.cjs', 'check_upgrade_user_recovery.cjs', 'check_user_pages_look.cjs',
            'check_user_scroll_geometry.cjs', 'check_user_state_actor.cjs', 'check_user_state_failures.cjs', 'check_user_state_fields.cjs',
            'check_user_state_library.cjs', 'check_user_state_playback.cjs', 'check_user_state_pressure.cjs', 'check_user_state_revision.cjs',
            'check_user_state_ui.cjs', 'check_viewshow_popup_lifecycle.cjs', 'check_visibility_ownership.cjs', 'check_watched_check.cjs',
        )
        for name in moved_unit_suites:
            for path in (Path('tests/unit') / name, Path('tools') / name):
                if (ROOT / path).is_file():
                    shutil.copy2(ROOT / path, self.root / path)
        moved_rig_unit_suites = (
            ('card-touch-coordinator.test.js', 'check_card_touch_coordinator.cjs'),
            ('hidden-row-sole-source.test.js', 'check_hidden_row_sole_source.cjs'),
            ('home-row-wait.test.js', 'check_home_row_wait.cjs'),
            ('j07-featured.test.cjs', 'check_j07_featured.cjs'),
            ('j07-oracle.test.cjs', 'check_j07_featured_oracle.cjs'),
            ('j12-checkpoint.test.js', 'check_j12_checkpoint.cjs'),
            ('j12-retained-oracle.test.js', 'check_j12_retained_oracle.cjs'),
            ('test-native-hls-artifact-pins.cjs', 'check_native_hls_proof.cjs'),
            ('touch-continue-wait.test.js', 'check_touch_continue_wait.cjs'),
            ('touch-movie-fixture.test.js', 'check_touch_movie_fixture.cjs'),
            ('touch-native-diagnostics.test.cjs', 'check_touch_native_diagnostics.cjs'),
            ('touch-preview.test.cjs', 'check_touch_preview_methods.cjs'),
        )
        rig_unit_paths = [
            (Path('plugin/tools/rig/e2e') / former, Path('tests/unit') / canonical)
            for former, canonical in moved_rig_unit_suites
        ]
        rig_unit_paths.append((Path('tools/test_rig_storage_navigation.cjs'), Path('tests/unit/check_rig_storage_navigation.cjs')))
        rig_unit_paths.append((Path('tools/test_server_string_browser.cjs'), Path('tests/unit/check_server_string_browser.cjs')))
        rig_unit_paths.append((Path('tools/test_server_string_corpus.cjs'), Path('tests/unit/check_server_string_corpus.cjs')))
        browser_fixture = (Path('tools/mutation/test_browser_fixture.cjs'),
                           Path('tests/browser/check_mutation_fixture.cjs'))
        card_sizes = (Path('tools/browser/card-sizes.cjs'), Path('tests/browser/card-sizes.cjs'))
        card_artwork = (Path('tools/browser/card-artwork-hover.cjs'),
                        Path('tests/browser/card-artwork-hover.cjs'))
        action_accessibility = (Path('tools/browser/action-accessibility.cjs'),
                                Path('tests/browser/action-accessibility.cjs'))
        focus_contrast = (Path('tools/browser/focus-contrast.cjs'),
                          Path('tests/browser/focus-contrast.cjs'))
        glass_contrast = (Path('tools/browser/glass-contrast.cjs'),
                          Path('tests/browser/glass-contrast.cjs'))
        reduced_motion = (Path('tools/browser/reduced-motion.cjs'),
                          Path('tests/browser/reduced-motion.cjs'))
        panel_history = (Path('tools/browser/panel-history.cjs'),
                         Path('tests/browser/panel-history.cjs'))
        keyboard_panel = (Path('tools/browser/keyboard-panel.cjs'),
                          Path('tests/browser/keyboard-panel.cjs'))
        switch_contrast = (Path('tools/browser/switch-contrast.cjs'),
                           Path('tests/browser/switch-contrast.cjs'))
        portrait_preview = (Path('tools/browser/home-portrait-preview.cjs'),
                            Path('tests/browser/home-portrait-preview.cjs'))
        hero_focus = (Path('tools/browser/hero-focus.cjs'),
                       Path('tests/browser/hero-focus.cjs'))
        service_editor = (Path('tools/browser/service-editor.cjs'),
                          Path('tests/browser/service-editor.cjs'))
        service_rows = (Path('tools/browser/service-rows-lazy.cjs'),
                        Path('tests/browser/service-rows-lazy.cjs'))
        startup_geometry = (Path('tools/browser/startup-geometry.cjs'),
                            Path('tests/browser/startup-geometry.cjs'))
        preview_return = (Path('tools/browser/home-preview-return.cjs'),
                          Path('tests/browser/home-preview-return.cjs'))
        preview_click = (Path('tools/browser/f04-preview-click.cjs'),
                         Path('tests/browser/f04-preview-click.cjs'))
        details_geometry = (Path('tools/browser/details-inline-geometry.cjs'),
                            Path('tests/browser/details-inline-geometry.cjs'))
        touch_failures = (Path('tools/browser/touch-preview-failures.cjs'),
                          Path('tests/browser/touch-preview-failures.cjs'))
        forced_colors = (Path('plugin/tools/rig/e2e/forced-colors-focus-browser-test.js'),
                         Path('tests/browser/forced-colors-focus.cjs'))
        rtl_suite = (Path('tools/browser/rtl-diagnostic.cjs'),
                     Path('tests/browser/rtl-diagnostic.cjs'))
        empty_rows = (Path('tools/browser/f10-empty-rows.cjs'),
                      Path('tests/browser/f10-empty-rows.cjs'))
        library_refresh = (Path('tools/browser/library-refresh.cjs'),
                           Path('tests/browser/library-refresh.cjs'))
        preview_actions = (Path('tools/browser/preview-actions.cjs'),
                           Path('tests/browser/preview-actions.cjs'))
        home_heading = (Path('tools/browser/home-heading-layout.cjs'),
                        Path('tests/browser/home-heading-layout.cjs'))
        library_card_sizes = (Path('tools/browser/library-card-sizes.cjs'),
                              Path('tests/browser/library-card-sizes.cjs'))
        details_controls = (Path('tools/browser/f05-details-gate.cjs'),
                            Path('tests/browser/f05-details-gate.cjs'))
        details_actions = (Path('tools/browser/f15-actions-diagnostic.cjs'),
                           Path('tests/browser/f15-actions-diagnostic.cjs'))
        moved_suites = [*rig_unit_paths, browser_fixture, card_sizes, card_artwork, action_accessibility, focus_contrast, glass_contrast,
                        reduced_motion, panel_history, keyboard_panel, switch_contrast, details_geometry, home_heading, library_card_sizes,
                        details_controls, details_actions, portrait_preview, hero_focus,
                        service_editor, service_rows, startup_geometry, preview_return, preview_click, preview_actions, library_refresh,
                        empty_rows, rtl_suite, touch_failures, forced_colors]
        for former, canonical in moved_suites:
            for path in (former, canonical):
                if (ROOT / path).is_file():
                    (self.root / path).parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(ROOT / path, self.root / path)
        moved_rig_suites = ('test_j12_input_collection.py', 'test_rig_libraries.py', 'test_disk_full_install.py')
        for name in moved_rig_suites:
            for path in (Path('tests/rig') / name, Path('tools/rig') / name):
                if (ROOT / path).is_file():
                    (self.root / path).parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(ROOT / path, self.root / path)
        runners = (
            'tests/unit/run.cjs', 'tools/check_all.cjs',
            'tests/browser/run.cjs', 'tools/run_browser_matrix.cjs',
            'tests/browser/review20.cjs', 'tools/browser/review20.cjs',
            'tests/server/Velvetfin.Tests.csproj', 'tests/server/ConfigurationDefaultsTests.cs',
            'tests/server/SettingsJournalBoundaryTests.cs',
            'tools/settings_recovery_evidence.py', 'plugin/tools/rig/e2e/settings-crash-native.js',
            'tools/rig/settings_native_crash_observer.py', 'tools/rig/settings_posix_crash_observer.py',
            'tools/rig/settings_native_journal_evidence.py', 'tools/rig/settings_posix_journal_evidence.py',
            'tests/perf/test_server_performance.py', 'tools/test_server_performance.py',
            'Velvetfin.slnx', '.github/workflows/ci.yml',
            '.github/workflows/browser.yml', '.github/workflows/codeql.yml', '.github/workflows/release.yml',
            '.github/dependabot.yml', '.github/secret_scanning.yml', '.github/pull_request_template.md',
            '.github/ISSUE_TEMPLATE/bug_report.yml', '.github/ISSUE_TEMPLATE/feature_request.yml',
        )
        for path in runners:
            if (ROOT / path).is_file():
                (self.root / path).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(ROOT / path, self.root / path)
        controls = Path('tools/controls/browser')
        (self.root / controls).mkdir(parents=True)
        browser_controls = (
            'B2.customize-session-owner', 'B2.hero-nextup-consumer-owner',
            'B2.pop-nextup-consumer-owner', 'B2.preview-dispatch-owner',
            'B2.preview-metadata-owner',
            'B5.persisted-pref-unreadable-slot', 'B7.dot-activation-layout',
            'B9.home-prefetch', 'B9.home-render-coalescing',
            'B9.native-metadata-scope', 'B9.native-player-hover',
            'B9.native-theme-route', 'B9.native-video-ownership',
            'B9.popup-viewport', 'B9.touch-header', 'B9.touch-services',
        )
        patterns = ('B3.J10-discard-*', 'B2.customize-save-owner.*', 'B2.persisted-pref-cache-*')
        for pattern in patterns + tuple(identifier + '.*' for identifier in browser_controls):
            for source in (ROOT / controls).glob(pattern):
                shutil.copy2(source, self.root / controls / source.name)
        control_ids = [f'VF-{number:04}' for number in range(21, 60) if number not in {54, 55, 57}]
        active_controls = [controls / (identifier + '.json') for identifier in control_ids]
        retired_controls = [controls / (identifier + '.patch') for identifier in control_ids]
        retired_controls += [Path('tools') / name for name in (
            'run_browser_baseline.py', 'run_browser_controls.py',
            'controls_browser_generate.py', 'browser-controls-manifest.json',
        )]
        for path in active_controls:
            shutil.copy2(ROOT / path, self.root / path)
        retired_visibility_probes = [Path('tools/perf') / name for name in (
            'VISIBILITY_COMPACT.md', 'visibility-cache-budget-diagnostic.cjs',
            'visibility-compact-browser.cjs', 'visibility-compact-diagnostic.cjs',
            'visibility-compact-diagnostic.test.cjs', 'visibility-membership-diagnostic.cjs',
        )]
        active_touch_probes = [Path(path) for path in (
            'tools/browser/mobile-touch-targets.cjs',
            'plugin/tools/rig/e2e/touch-preview-native.js',
        )]
        for path in active_touch_probes:
            (self.root / path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ROOT / path, self.root / path)
        retired_touch_probes = [Path('tools/browser') / name for name in (
            'touch-preview.cjs', 'touch-preview-webkit.cjs', 'touch-transport-control.cjs',
        )]
        retired_tools = retired_controls + retired_visibility_probes + retired_touch_probes + [
            Path('tools/test_endpoint_membership.cjs'), Path('tools/browser_gate_lock.test.cjs'),
            
            Path('tools/test_preflight.test.cjs'),
            Path('tools/rig/settings_save_crash_diagnostic.py'),
            Path('plugin/harness/SettingsCrashChild.cs'),
        ]
        for path in retired_tools:
            if (ROOT / path).is_file():
                (self.root / path).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(ROOT / path, self.root / path)
        result = subprocess.run([sys.executable, str(tools / 'source_zip.py')], cwd=self.root, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        with zipfile.ZipFile(self.root / 'deliver/Velvetfin-source-1.2.0.26.zip') as archive:
            for path in active_touch_probes:
                with self.subTest(touch_probe=path.as_posix()):
                    self.assertEqual(archive.read(path.as_posix()), (ROOT / path).read_bytes())
            for name in names:
                with self.subTest(name=name):
                    self.assertEqual(archive.read(name), (self.root / name).read_bytes())
            for name in real_probes:
                relative = Path('tools/real') / name
                with self.subTest(probe=name):
                    self.assertEqual(archive.read(relative.as_posix()), (ROOT / relative).read_bytes())
            self.assertEqual(archive.getinfo('tools/real/run-probe.sh').external_attr >> 16 & 0o777, 0o755)
            self.assertIn(home_suite.as_posix(), archive.namelist())
            self.assertEqual(archive.read(home_suite.as_posix()), (ROOT / home_suite).read_bytes())
            self.assertNotIn(former_home_suite.as_posix(), archive.namelist())
            self.assertIn(review_suite.as_posix(), archive.namelist())
            self.assertEqual(archive.read(review_suite.as_posix()), (ROOT / review_suite).read_bytes())
            self.assertNotIn(former_review_suite.as_posix(), archive.namelist())
            for name in moved_unit_suites:
                canonical = Path('tests/unit') / name
                with self.subTest(suite=name):
                    self.assertIn(canonical.as_posix(), archive.namelist())
                    self.assertEqual(archive.read(canonical.as_posix()), (ROOT / canonical).read_bytes())
                    self.assertNotIn((Path('tools') / name).as_posix(), archive.namelist())
            for former, canonical in moved_suites:
                with self.subTest(suite=canonical.name):
                    self.assertIn(canonical.as_posix(), archive.namelist())
                    self.assertEqual(archive.read(canonical.as_posix()), (ROOT / canonical).read_bytes())
                    self.assertNotIn(former.as_posix(), archive.namelist())
            for path in runners:
                with self.subTest(runner=path):
                    self.assertIn(path, archive.namelist())
                    self.assertEqual(archive.read(path), (ROOT / path).read_bytes())
            self.assertFalse(any(path.startswith('plugin/tests/Velvetfin.Tests/') for path in archive.namelist()))
            for name in moved_rig_suites:
                canonical = Path('tests/rig') / name
                with self.subTest(suite=name):
                    self.assertIn(canonical.as_posix(), archive.namelist())
                    self.assertEqual(archive.read(canonical.as_posix()), (ROOT / canonical).read_bytes())
                    self.assertNotIn((Path('tools/rig') / name).as_posix(), archive.namelist())
            for dismissal in ('escape', 'outside', 'x'):
                base = (controls / ('B3.J10-discard-' + dismissal)).as_posix()
                with self.subTest(dismissal=dismissal):
                    self.assertEqual(archive.read(base + '.json'), (ROOT / (base + '.json')).read_bytes())
                    self.assertNotIn(base + '.patch', archive.namelist())
            base = (controls / 'B2.customize-save-owner').as_posix()
            self.assertEqual(archive.read(base + '.json'), (ROOT / (base + '.json')).read_bytes())
            self.assertNotIn(base + '.patch', archive.namelist())
            cache_controls = sorted((ROOT / controls).glob('B2.persisted-pref-cache-*.json'))
            self.assertEqual(len(cache_controls), 4)
            for source in cache_controls:
                base = source.relative_to(ROOT).with_suffix('').as_posix()
                with self.subTest(control=source.stem):
                    self.assertEqual(archive.read(base + '.json'), source.read_bytes())
                    self.assertNotIn(base + '.patch', archive.namelist())
            for identifier in browser_controls:
                base = (controls / identifier).as_posix()
                with self.subTest(control=identifier):
                    self.assertEqual(archive.read(base + '.json'), (ROOT / (base + '.json')).read_bytes())
                    self.assertNotIn(base + '.patch', archive.namelist())
            for path in active_controls:
                self.assertEqual(archive.read(path.as_posix()), (ROOT / path).read_bytes())
            self.assertEqual({path.as_posix() for path in retired_tools}.intersection(archive.namelist()), set())
    def test_source_archive_rejects_missing_repository_workflow(self):
        workflow = '.github/workflows/codeql.yml'
        path = self.root / workflow
        path.parent.mkdir(parents=True)
        shutil.copy2(ROOT / workflow, path)
        archive = self.root / 'deliver/Velvetfin-source-1.3.0.0.zip'
        archive.parent.mkdir(parents=True)
        with zipfile.ZipFile(archive, 'w'):
            pass
        with self.assertRaisesRegex(ValueError, r'Source ZIP omits repository configuration.*codeql\.yml'):
            validate_source_archive(self.root, '1.3.0.0')
        with zipfile.ZipFile(archive, 'a') as zipped:
            zipped.write(path, workflow)
        validate_source_archive(self.root, '1.3.0.0')

    def test_source_zip_is_reproducible_across_file_order_and_timestamps(self):
        archives = []
        for index, order in enumerate((('z_extra.py', 'a_extra.py'), ('a_extra.py', 'z_extra.py'))):
            root = self.root / str(index)
            tools = root / 'tools'
            tools.mkdir(parents=True)
            for name in ('source_zip.py', 'immutable_artifact.py', 'release_evidence.py', 'unit-inputs.json'):
                shutil.copyfile(ROOT / 'tools' / name, tools / name)
            for name in order:
                (tools / name).write_text('# fixture\n', encoding='utf-8')
            project = root / 'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
            project.parent.mkdir(parents=True)
            project.write_text('<Project><PropertyGroup><Version>1.2.0.26</Version></PropertyGroup></Project>', encoding='utf-8')
            script = root / 'plugin/package/install-velvetfin.sh'
            script.parent.mkdir(parents=True)
            script.write_text('#!/bin/sh\nexit 0\n', encoding='utf-8')
            for file in root.rglob('*'):
                if file.is_file():
                    os.utime(file, (946684800 + index * 315360000, 946684800 + index * 315360000))
            result = subprocess.run([sys.executable, str(tools / 'source_zip.py')], cwd=root, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            archives.append((root / 'deliver/Velvetfin-source-1.2.0.26.zip').read_bytes())
        self.assertEqual(archives[0], archives[1], 'identical source must produce identical archives')
        archive = self.root / 'source-check.zip'
        archive.write_bytes(archives[0])
        with zipfile.ZipFile(archive) as zipped:
            self.assertEqual(zipped.namelist(), sorted(zipped.namelist()))
            self.assertTrue(all(item.date_time == (1980, 1, 1, 0, 0, 0) for item in zipped.infolist()))
            self.assertEqual(zipped.getinfo('plugin/package/install-velvetfin.sh').external_attr >> 16, 0o100755)
            self.assertEqual(zipped.getinfo('tools/a_extra.py').external_attr >> 16, 0o100644)
    def test_generated_paths_are_rejected_from_source_archives(self):
        # proves: VF-0003, VF-0353
        tools = self.root / 'tools'
        tools.mkdir()
        for name in ('source_zip.py', 'immutable_artifact.py', 'release_evidence.py', 'unit-inputs.json'):
            shutil.copy2(ROOT / 'tools' / name, tools / name)
        project = 'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
        generated = ('plugin/harness/.test-results/result.json', 'plugin/src/.git/config',
                     'plugin/src/Node_Modules/dependency.js', 'plugin/harness/PlugInDir/staged.js')
        for member, payload in {**dict.fromkeys(generated, 'generated fixture'),
                                project: '<Project><Version>1.3.0.0</Version></Project>'}.items():
            path = self.root / member
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(payload, encoding='utf-8')
        result = subprocess.run([sys.executable, str(tools / 'source_zip.py')], cwd=self.root,
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        archive = self.root / 'deliver/Velvetfin-source-1.3.0.0.zip'
        with zipfile.ZipFile(archive) as zipped:
            self.assertIn(project, zipped.namelist())
            self.assertFalse(set(generated) & set(zipped.namelist()))
        for tests in (False, True):
            self.assertFalse({self.root / member for member in generated} & set(source_files(self.root, tests)))
        validate_source_archive(self.root, '1.3.0.0')
        original = archive.read_bytes()
        for member in generated:
            with self.subTest(member=member):
                archive.write_bytes(original)
                with zipfile.ZipFile(archive, 'a') as zipped:
                    zipped.write(self.root / member, member)
                self.assertIn('source ZIP includes generated path: ' + member,
                              check_hygiene.check(self.root, archive))
                with self.assertRaisesRegex(ValueError, 'forbidden path'):
                    validate_source_archive(self.root, '1.3.0.0')
    def test_private_review_and_brief_are_rejected_from_source_archives(self):
        archive = self.root / 'source.zip'
        with zipfile.ZipFile(archive, 'w') as zipped:
            zipped.writestr('Velvetfin-1.2.0.19-release-review.md', 'private')
            zipped.writestr('Velvetfin-project-brief.md', 'private')
            zipped.writestr('Velvetfin-1.3-public-release-checklist.md', 'private')
            zipped.writestr('docs/1.3/fix-plan.md', 'private')
            zipped.writestr('docs/deliveries.md', 'private')
        issues = check_hygiene.check(self.root, archive)
        self.assertEqual(sum('private planning document' in issue for issue in issues), 5)

    def test_ignored_local_material_cannot_enter_the_source_release(self):
        tools = self.root / 'tools'
        tools.mkdir()
        for name in ('source_zip.py', 'immutable_artifact.py', 'release_evidence.py', 'unit-inputs.json'):
            shutil.copy2(ROOT / 'tools' / name, tools / name)
        project = 'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
        private = ('tools/review.local.md', 'tools/rig/private/report.json',
                   'plugin/src/.codex-attachments/note.txt', 'AGENTS.md', 'CLAUDE.md',
                   'tools/real/make_owner_library.py')
        for relative, body in {**dict.fromkeys(private, 'local fixture content'),
                               project: '<Project><Version>1.3.0.0</Version></Project>',
                               'tools/shared.md': 'public fixture content'}.items():
            path = self.root / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(body, encoding='utf-8')
        result = subprocess.run([sys.executable, str(tools / 'source_zip.py')], cwd=self.root,
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        archive = self.root / 'deliver/Velvetfin-source-1.3.0.0.zip'
        with zipfile.ZipFile(archive) as zipped:
            self.assertIn('tools/shared.md', zipped.namelist())
            self.assertEqual(set(private).intersection(zipped.namelist()), set())
        for tests in (False, True):
            self.assertFalse(set(self.root / file for file in private) & set(source_files(self.root, tests)))
        validate_source_archive(self.root, '1.3.0.0')
        original = archive.read_bytes()
        for member in private:
            with self.subTest(member=member):
                archive.write_bytes(original)
                with zipfile.ZipFile(archive, 'a') as zipped:
                    zipped.write(self.root / member, member)
                self.assertIn('source ZIP includes private planning document: ' + member,
                              check_hygiene.check(self.root, archive))
                with self.assertRaisesRegex(ValueError, 'forbidden path'):
                    validate_source_archive(self.root, '1.3.0.0')

    def test_source_archive_rejects_linked_local_material(self):
        tools = self.root / 'tools'
        tools.mkdir()
        for name in ('source_zip.py', 'immutable_artifact.py', 'release_evidence.py', 'unit-inputs.json'):
            shutil.copy2(ROOT / 'tools' / name, tools / name)
        project = 'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
        (self.root / project).parent.mkdir(parents=True)
        (self.root / project).write_text('<Project><Version>1.3.0.0</Version></Project>', encoding='utf-8')
        private = self.root / 'private' / 'fixture.py'
        private.parent.mkdir()
        private.write_text('synthetic local material\n', encoding='utf-8')
        archive = self.root / 'deliver/Velvetfin-source-1.3.0.0.zip'

        paths = [(tools / 'perf', private.parent, 'tools/perf/fixture.py')]
        if os.name != 'nt':
            paths.append((tools / 'fixture.py', private, 'tools/fixture.py'))
        for link, source, member in paths:
            if os.name == 'nt':
                subprocess.run(['node', '-e', "require('node:fs').symlinkSync(process.argv[1],process.argv[2],'junction')",
                                str(source), str(link)], check=True, capture_output=True)
            else:
                link.symlink_to(source, target_is_directory=source.is_dir())
            try:
                with self.subTest(member=member, command='build'):
                    result = subprocess.run([sys.executable, str(tools / 'source_zip.py')], cwd=self.root,
                                            capture_output=True, text=True)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn('Linked source ZIP input', result.stderr)
                    self.assertFalse(archive.exists())
                archive.parent.mkdir(exist_ok=True)
                with zipfile.ZipFile(archive, 'w') as zipped:
                    zipped.write(self.root / project, project)
                    zipped.write(private, member)
                with self.subTest(member=member, command='verify'):
                    with self.assertRaisesRegex(ValueError, 'Linked source ZIP input'):
                        validate_source_archive(self.root, '1.3.0.0')
            finally:
                archive.unlink(missing_ok=True)
                if os.name == 'nt':
                    link.rmdir()
                else:
                    link.unlink()

    def test_episode_fixture_uses_synthetic_artwork_cache_tag(self):
        fixture = ROOT / 'tools/fixtures/jellyfin/episode-card.html'
        tags = re.findall(r'&amp;tag=([0-9a-f]{32})(?=&quot;)', fixture.read_text(encoding='utf-8'))
        self.assertTrue(tags == ['0123456789abcdef0123456789abcdef'],
                        'episode fixture must contain one synthetic artwork cache tag')

    def test_removed_migration_exemptions_reject_old_identifiers(self):
        # proves: VF-0007
        retired = ['plugin/src/Jellyfin.Plugin.Velvetfin/Plugin.cs', 'plugin/harness/MigrationCases.cs', 'plugin/README.md']
        for relative in retired:
            path = self.root / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('Jellyfin.Plugin.Marquee.xml', encoding='utf-8')
        issues = check_hygiene.check(self.root)
        for relative in retired:
            self.assertTrue(any(relative + ': stale identifier' in issue for issue in issues), relative)
    def test_installer_recovery_identifier_exceptions_are_exact_paths(self):
        allowed=['tools/installer_coverage.py','tools/controls/installer_interruptions.py','tools/controls/installer-boundaries.json','tools/test_installer_probe_evidence.py']
        for relative in allowed:
            path=self.root/relative;path.parent.mkdir(parents=True,exist_ok=True);path.write_text('Jellyfin.Plugin.Marquee',encoding='utf-8')
        self.assertEqual(check_hygiene.check(self.root),[])
        for relative in ['tools/controls/unrelated.py','tools/installer_coverage_extra.py']:
            path=self.root/relative;path.parent.mkdir(parents=True,exist_ok=True);path.write_text('Jellyfin.Plugin.Marquee',encoding='utf-8')
        issues=check_hygiene.check(self.root)
        self.assertTrue(any('tools/controls/unrelated.py: stale identifier' in issue for issue in issues))
        self.assertTrue(any('tools/installer_coverage_extra.py: stale identifier' in issue for issue in issues))
        generated=self.root/'tools/.test-results/not-shipped.py';generated.parent.mkdir(parents=True,exist_ok=True);generated.write_text('Jellyfin.Plugin.Marquee',encoding='utf-8')
        self.assertFalse(any('not-shipped.py: stale identifier' in issue for issue in check_hygiene.check(self.root)))
        archive=self.root/'source.zip'
        with zipfile.ZipFile(archive,'w') as zipped:
            for relative in allowed+['tools/controls/unrelated.py','tools/installer_coverage_extra.py']:
                zipped.writestr(relative,'Jellyfin.Plugin.Marquee')
        archive_issues=check_hygiene.check(self.root,archive)
        for relative in allowed:self.assertFalse(any(relative+': stale identifier' in issue for issue in archive_issues))
        for relative in ['tools/controls/unrelated.py','tools/installer_coverage_extra.py']:
            self.assertTrue(any(relative+': stale identifier' in issue for issue in archive_issues))

    def test_changelog_must_exist_and_avoid_internal_terms_and_other_builds(self):
        # proves: VF-0004, VF-0355
        changelog = self.root / 'plugin/CHANGELOG.md'
        changelog.parent.mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, 'no entry'):
            check_hygiene.changelog_entry(self.root, '1.2.0.20')
        for wording in ['control', '1.2.0.19']:
            changelog.write_text("## What's new in 1.2.0.20\n\n- " + wording + '\n', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'internal wording'):
                check_hygiene.changelog_entry(self.root, '1.2.0.20')
        changelog.write_text("## What's new in 1.2.0.20\n\n- Clear customer-facing note.\n", encoding='utf-8')
        self.assertEqual(check_hygiene.changelog_entry(self.root, '1.2.0.20'), '- Clear customer-facing note.')
    def test_guid_copies_must_match_and_installer_must_be_lf(self):
        # proves: VF-0002, VF-0005, VF-0354, VF-0356
        src = self.root / 'plugin/src/Jellyfin.Plugin.Velvetfin'
        config = src / 'Configuration/configPage.html'
        config.parent.mkdir(parents=True)
        guid = '7ec9b8b8-51c5-4462-bad0-63ba142c905e'
        (src / 'Plugin.cs').write_text(f'new("{guid}")', encoding='utf-8')
        config.write_text(f"var pluginId = '{guid}'", encoding='utf-8')
        check_hygiene.check_guid_sources(self.root, guid)
        config.write_text("var pluginId = '7ec9b8b8-51c5-4462-bad0-63ba142c905f'", encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'GUID copies disagree'):
            check_hygiene.check_guid_sources(self.root, guid)
        installer = self.root / 'install.sh'
        installer.write_bytes(b'#!/bin/sh\r\necho ok\r\n')
        with self.assertRaisesRegex(ValueError, 'contains CR'):
            check_hygiene.assert_installer_lf(installer)
    def test_check_all_cleans_ast_output_after_pass_and_forced_failure(self):
        # proves: VF-0001
        node = shutil.which('node')
        if not node:
            self.skipTest('Node.js unavailable')
        workspace = self.root / 'workspace'
        tools = workspace / 'tools'; tools.mkdir(parents=True)
        out = workspace / '.test-results'; out.mkdir()
        shutil.copy2(ROOT / 'tools/check_all.cjs', tools / 'check_all.cjs')
        runner = workspace / 'tests/unit/run.cjs'
        runner.parent.mkdir(parents=True)
        shutil.copy2(ROOT / 'tests/unit/run.cjs', runner)
        for name in ['unit_inputs.cjs','unit-inputs.json','test_preflight.cjs']:
            shutil.copy2(ROOT/'tools'/name,tools/name)
        # This isolated gate fixture checks orchestration, not real browser startup.
        # Provide browser executable paths for the actual preflight to inspect.
        playwright = tools/'test-deps/node_modules/playwright/index.js'
        playwright.parent.mkdir(parents=True)
        playwright.write_text("const engine={executablePath:()=>__filename};module.exports={chromium:engine,firefox:engine,webkit:engine};", encoding='utf-8')
        shutil.copy2(ROOT / 'tools/report_test_results.cjs', tools / 'report_test_results.cjs')
        (tools / 'report_coverage.cjs').write_text('', encoding='utf-8')
        test_file = tools / 'check_forced_failure.cjs'
        test_file.write_text("require('node:test')('cleanup scenario',()=>{});\n", encoding='utf-8')
        coverage_assets = ['plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/repairs.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/browse.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/services.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/preview.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/sidebar.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/boot.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/configPage.html']
        (workspace/'package.json').write_text('{"type":"module"}', encoding='utf-8')
        shutil.copy2(ROOT/'package-lock.json', workspace/'package-lock.json')
        (tools/'package.json').write_text('{"type":"commonjs"}', encoding='utf-8')
        e2e_package = workspace/'plugin/tools/rig/e2e/package.json'
        e2e_package.parent.mkdir(parents=True)
        e2e_package.write_text('{"type":"commonjs"}', encoding='utf-8')
        for relative in sorted(UNIT_FIXED_INPUTS):
            path = workspace / relative
            if not path.exists():
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('' if path.suffix == '.cjs' else 'fixture', encoding='utf-8')
        schema_relative='plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/SettingsSchema.cs'
        schema=workspace/schema_relative
        contrast_relative='plugin/harness/focus-contrast-golden.json'
        contrast=workspace/contrast_relative
        contrast.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT/contrast_relative, contrast)
        project_relative='plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
        (workspace/project_relative).write_text('<Project><PropertyGroup><Version>1.3.0.0</Version></PropertyGroup></Project>',encoding='utf-8')
        metrics={name:{'pct':100,'total':10,'covered':10} for name in ('statements','branches','functions','lines')}
        (out/'coverage-full-summary.json').write_text(json.dumps({'files':{name:metrics for name in coverage_assets}}),encoding='utf-8')
        coverage_reporter="const fs=require('node:fs'),path=require('node:path');fs.writeFileSync(path.join(process.argv[3],'coverage-full-summary.json'),JSON.stringify("+json.dumps({'files':{name:metrics for name in coverage_assets}})+"));"
        (tools/'report_coverage.cjs').write_text(coverage_reporter,encoding='utf-8')
        shutil.copy2(ROOT/'tools/coverage-baseline.json',tools/'coverage-baseline.json')
        fixture=tools/'fixtures/jellyfin/details.html'
        fixture.parent.mkdir(parents=True)
        fixture.write_text('native fixture',encoding='utf-8')
        result=subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)
        self.assertEqual(list(out.glob('ast-*')),[])
        verification=json.loads((out/'unit-verification.json').read_text(encoding='utf-8'))
        self.assertLessEqual(UNIT_FIXED_INPUTS,set(verification['hashes']))
        self.assertIn('tools/fixtures/jellyfin/details.html',verification['hashes'])
        self.assertIn(schema_relative,verification['hashes'])
        self.assertIn(contrast_relative,verification['hashes'])
        self.assertIn(project_relative,verification['hashes'])
        helper=tools/'native_snapshot.cjs'
        self.assertIn('tools/native_snapshot.cjs',verification['hashes'])
        original_helper = helper.read_bytes()
        helper.write_text('helper changed after verification',encoding='utf-8')
        self.assertIn('unit: stale input tools/native_snapshot.cjs',validate_hashes(verification,workspace,'unit'))
        helper.write_bytes(original_helper)
        schema.write_text('schema changed after verification',encoding='utf-8')
        self.assertIn('unit: stale input '+schema_relative,validate_hashes(verification,workspace,'unit'))
        schema.write_text('fixture',encoding='utf-8')
        self.assertIn('package.json', verification['hashes'])
        self.assertIn('tools/package.json', verification['hashes'])
        self.assertIn('plugin/tools/rig/e2e/package.json', verification['hashes'])
        # Independent standalone fixtures are outside this run's owned scope.
        existing=out/'startup-context-unit-existing';existing.mkdir()
        (existing/'sentinel').write_text('preserve',encoding='utf-8')
        test_file.write_text("require('node:test')('other scope',()=>{require('node:fs').mkdirSync('.test-results/startup-context-unit-other')});\n",encoding='utf-8')
        other=subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,capture_output=True,text=True)
        self.assertEqual(other.returncode,0,other.stdout+other.stderr)
        self.assertEqual((existing/'sentinel').read_text(),'preserve')
        self.assertTrue((out/'startup-context-unit-other').is_dir())
        (out/'startup-context-unit-other').rmdir()
        test_file.write_text("require('node:test')('scoped leak',()=>{require('node:fs').mkdirSync(require('node:path').join(process.env.VELVETFIN_STARTUP_FIXTURE_ROOT,'startup-context-unit-leaked'))});\n",encoding='utf-8')
        scoped=subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,capture_output=True,text=True)
        self.assertNotEqual(scoped.returncode,0,scoped.stdout+scoped.stderr)
        self.assertIn('scoped leak',(out/'unit-tests.log').read_text(encoding='utf-8'))
        self.assertTrue(any('startup-context-unit-leaked' in error for error in json.loads((out/'unit-verification.json').read_text())['errors']))
        self.assertEqual((existing/'sentinel').read_text(),'preserve')
        # Simulate a failed removal after an otherwise successful run. The
        # previous in-progress receipt must remain false and the lock retained.
        test_file.write_text("require('node:test')('cleanup scenario',()=>{});\n",encoding='utf-8')
        sabotage=workspace/'fail-scratch-cleanup.cjs'
        sabotage.write_text("const fs=require('node:fs'),path=require('node:path'),rm=fs.rmSync;fs.rmSync=function(p,...args){if(path.basename(String(p)).startsWith('unit-run-'))throw Error('forced scratch cleanup failure');return rm.call(this,p,...args)};",encoding='utf-8')
        failed_cleanup=subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,env={**os.environ,'NODE_OPTIONS':'--require="'+sabotage.as_posix()+'"'},capture_output=True,text=True)
        self.assertNotEqual(failed_cleanup.returncode,0,failed_cleanup.stdout+failed_cleanup.stderr)
        self.assertIn('forced scratch cleanup failure',failed_cleanup.stderr)
        self.assertFalse(json.loads((out/'unit-verification.json').read_text())['passed'])
        self.assertTrue((out/'unit-gate.lock').exists())
        (out/'unit-gate.lock').unlink()
        for scratch in out.glob('unit-run-*'):
            shutil.rmtree(scratch)
        sabotage.write_text("const fs=require('node:fs'),path=require('node:path'),rm=fs.rmSync;fs.rmSync=function(p,...args){if(path.basename(String(p))==='unit-gate.lock')throw Error('forced lock release failure');return rm.call(this,p,...args)};",encoding='utf-8')
        failed_lock=subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,env={**os.environ,'NODE_OPTIONS':'--require=\"'+sabotage.as_posix()+'\"'},capture_output=True,text=True)
        self.assertNotEqual(failed_lock.returncode,0,failed_lock.stdout+failed_lock.stderr)
        self.assertIn('forced lock release failure',failed_lock.stderr)
        self.assertFalse(json.loads((out/'unit-verification.json').read_text())['passed'])
        self.assertFalse(json.loads((out/'coverage-full-summary.json').read_text())['passed'])
        (out/'unit-gate.lock').unlink()
        # Scratch allocation failure must invalidate a previous green receipt.
        sabotage.write_text("const fs=require('node:fs'),path=require('node:path'),mk=fs.mkdtempSync;fs.mkdtempSync=function(p,...args){if(path.basename(String(p)).startsWith('unit-run-'))throw Error('forced scratch allocation failure');return mk.call(this,p,...args)};",encoding='utf-8')
        (out/'unit-verification.json').write_text('{"passed":true}',encoding='utf-8')
        (out/'coverage-full-summary.json').write_text('{"passed":true}',encoding='utf-8')
        failed_allocation=subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,env={**os.environ,'NODE_OPTIONS':'--require=\"'+sabotage.as_posix()+'\"'},capture_output=True,text=True)
        self.assertNotEqual(failed_allocation.returncode,0,failed_allocation.stdout+failed_allocation.stderr)
        self.assertIn('forced scratch allocation failure',failed_allocation.stderr)
        self.assertFalse(json.loads((out/'unit-verification.json').read_text())['passed'])
        self.assertFalse(json.loads((out/'coverage-full-summary.json').read_text())['passed'])
        (out/'unit-gate.lock').unlink()
        # A failed coverage reporter must never reuse an earlier green summary.
        stale_html=out/'coverage-full/old-source.html';stale_html.write_text('stale coverage',encoding='utf-8')
        (out/'coverage-missing.json').write_text('[{"stale":true}]',encoding='utf-8')
        (tools/'report_coverage.cjs').write_text('process.exit(1);', encoding='utf-8')
        failed_report=subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,capture_output=True,text=True)
        self.assertNotEqual(failed_report.returncode,0)
        failed_receipt=json.loads((out/'unit-verification.json').read_text(encoding='utf-8'))
        self.assertFalse(failed_receipt['passed'])
        self.assertEqual(failed_receipt['coverage']['files'],{})
        self.assertEqual(json.loads((out/'coverage-full-summary.json').read_text())['files'],{})
        self.assertFalse((out/'coverage-missing.json').exists())
        self.assertFalse(stale_html.exists())
        self.assertIn('No current HTML coverage report',(out/'coverage-full/index.html').read_text())
        # A successful exit without a fresh summary must not consume the old one.
        (tools/'report_coverage.cjs').write_text('', encoding='utf-8')
        missing_summary=subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,capture_output=True,text=True)
        self.assertNotEqual(missing_summary.returncode,0)
        self.assertFalse(json.loads((out/'unit-verification.json').read_text())['passed'])
        (tools/'report_coverage.cjs').write_text(coverage_reporter.replace('"covered": 10', '"covered": 9').replace('"pct": 100', '"pct": 90'), encoding='utf-8')
        threshold_failure=subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,capture_output=True,text=True)
        self.assertNotEqual(threshold_failure.returncode,0)
        measured=json.loads((out/'coverage-full-summary.json').read_text())
        self.assertFalse(measured['passed'])
        self.assertEqual(measured['files'][coverage_assets[0]]['branches']['pct'],90)
        (tools/'report_coverage.cjs').write_text(coverage_reporter, encoding='utf-8')
        # The 1.3 release gate caps each file's uncovered counts at its ceilings.
        project=workspace/project_relative
        release_project=project.read_text(encoding='utf-8')
        ceilings=json.loads(subprocess.run([node,'-e',"process.stdout.write(JSON.stringify(require(process.argv[1]).coverageCeilings()))",str(ROOT/'tools/check_all.cjs')],capture_output=True,text=True,check=True).stdout)
        private_metrics=[ceilings[name] for name in coverage_assets]
        def private_report(values):
            files={name:{metric:{'total':1000,'covered':1000-uncovered} for metric,uncovered in row.items()} for name,row in zip(coverage_assets,values)}
            return "const fs=require('node:fs'),path=require('node:path');fs.writeFileSync(path.join(process.argv[3],'coverage-full-summary.json'),JSON.stringify("+json.dumps({'files':files})+"));"
        try:
            project.write_text('<Project><Version>1.3.0.0</Version></Project>',encoding='utf-8')
            (tools/'report_coverage.cjs').write_text(private_report(private_metrics),encoding='utf-8')
            private_pass=subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,capture_output=True,text=True)
            self.assertEqual(private_pass.returncode,0,private_pass.stdout+private_pass.stderr)
            self.assertTrue(json.loads((out/'unit-verification.json').read_text())['passed'])
            worse=[dict(row) for row in private_metrics];worse[0]['branches']+=1
            (tools/'report_coverage.cjs').write_text(private_report(worse),encoding='utf-8')
            private_fail=subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,capture_output=True,text=True)
            self.assertNotEqual(private_fail.returncode,0)
            self.assertIn('branches '+str(worse[0]['branches'])+' uncovered > '+str(private_metrics[0]['branches'])+' allowed',private_fail.stderr)
            self.assertFalse(json.loads((out/'unit-verification.json').read_text())['passed'])
        finally:
            project.write_text(release_project,encoding='utf-8')
            (tools/'report_coverage.cjs').write_text(coverage_reporter,encoding='utf-8')
        e2e_package.unlink()
        missing = subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,capture_output=True,text=True)
        self.assertNotEqual(missing.returncode, 0)
        self.assertIn('package.json', missing.stderr)
        e2e_package.write_text('{"type":"commonjs"}', encoding='utf-8')
        # A passing assertion cannot certify source edited while it ran, nor a
        # newly added test that was never present in the launched test list.
        added=tools/'check_added.cjs'
        mutations=[
            (schema_relative,"writeFileSync('"+schema_relative+"','schema changed during run')"),
            ('tools/package.json', "writeFileSync('tools/package.json','{}')"),
            ('plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js',"writeFileSync('plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js','changed during run')"),
            ('tools/check_added.cjs',"writeFileSync('tools/check_added.cjs',\"require('node:test')('added test',()=>{});\")"),
            ('tools/fixtures/jellyfin/details.html',"unlinkSync('tools/fixtures/jellyfin/details.html')"),
            ('tests/unit/run.cjs',"appendFileSync('tests/unit/run.cjs','\\n// changed during run\\n')")]
        runner_source = runner.read_bytes()
        for changed,action in mutations:
            with self.subTest(changed=changed):
                runner.write_bytes(runner_source)
                (tools/'package.json').write_text('{"type":"commonjs"}', encoding='utf-8')
                (workspace/coverage_assets[0]).write_text('fixture',encoding='utf-8')
                schema.write_text('fixture',encoding='utf-8')
                fixture.write_text('native fixture',encoding='utf-8')
                added.unlink(missing_ok=True)
                test_file.write_text("require('node:test')('changing input',()=>{require('node:fs')."+action+"});\n",encoding='utf-8')
                result=subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,capture_output=True,text=True)
                self.assertNotEqual(result.returncode,0,result.stdout+result.stderr)
                verification=json.loads((out/'unit-verification.json').read_text(encoding='utf-8'))
                self.assertFalse(verification['passed'])
                self.assertEqual(verification['changedInputs'],[changed])
                self.assertEqual(list(out.glob('ast-*')),[])
        added.unlink(missing_ok=True)
        runner.write_bytes(runner_source)
        fixture.write_text('native fixture',encoding='utf-8')
        # An overlapping gate cannot start suites or overwrite the owner's
        # in-progress receipt. Its retry runs normally after the owner releases.
        test_file.write_text("""const {test}=require('node:test'),fs=require('node:fs');
const id=process.env.FIXTURE_RUN;
test(id==='long'?'long '+ 'x'.repeat(12000):'short',async()=>{
 fs.writeFileSync('.test-results/ready-'+id,'');
 const deadline=Date.now()+15000;
 while(!fs.existsSync('.test-results/release-'+id)){
  if(Date.now()>deadline)throw Error('barrier timed out');
  await new Promise(resolve=>setTimeout(resolve,10));
 }
});
""",encoding='utf-8')
        command=[node,str(tools/'check_all.cjs')]
        owner=subprocess.Popen(command,cwd=workspace,env={**os.environ,'FIXTURE_RUN':'long'},stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        try:
            deadline=time.monotonic()+15
            while not (out/'ready-long').exists():
                self.assertLess(time.monotonic(),deadline,'owner fixture did not reach barrier')
                time.sleep(.01)
            in_progress=json.loads((out/'unit-verification.json').read_text())
            self.assertFalse(in_progress['passed'])
            contender=subprocess.run(command,cwd=workspace,env={**os.environ,'FIXTURE_RUN':'short'},capture_output=True,text=True,timeout=10)
            self.assertNotEqual(contender.returncode,0)
            self.assertIn('Unit gate lock exists',contender.stderr)
            self.assertEqual(json.loads((out/'unit-verification.json').read_text()),in_progress)
            self.assertFalse((out/'ready-short').exists())
            (out/'release-long').touch()
            stdout,stderr=owner.communicate(timeout=20)
            self.assertEqual(owner.returncode,0,stdout+stderr)
            first=json.loads((out/'unit-verification.json').read_text())
            self.assertTrue(first['passed'])
            self.assertEqual(sum(test['name']=='long '+'x'*12000 for test in first['tests']),1)
            self.assertEqual(sum(test['name']=='short' for test in first['tests']),0)
            self.assertFalse((out/'unit-gate.lock').exists())
            (out/'release-short').touch()
            retry=subprocess.run(command,cwd=workspace,env={**os.environ,'FIXTURE_RUN':'short'},capture_output=True,text=True,timeout=20)
            self.assertEqual(retry.returncode,0,retry.stdout+retry.stderr)
            second=json.loads((out/'unit-verification.json').read_text())
            runtime=json.loads((out/'unit-results.json').read_text())
            self.assertTrue(second['passed'])
            self.assertEqual(sum(test['name']=='short' for test in second['tests']),1)
            self.assertEqual(sum(test['name']=='long '+'x'*12000 for test in second['tests']),0)
            self.assertNotEqual(first['runId'],second['runId'])
            self.assertEqual(runtime['runId'],second['runId'])
            self.assertEqual(list(out.glob('unit-run-*')),[])
            # Leftover/malformed locks are never silently deleted or reclaimed.
            lock=out/'unit-gate.lock';lock.write_text('leftover lock',encoding='utf-8')
            rejected=subprocess.run(command,cwd=workspace,capture_output=True,text=True)
            self.assertNotEqual(rejected.returncode,0)
            self.assertEqual(lock.read_text(),'leftover lock')
            self.assertEqual(json.loads((out/'unit-verification.json').read_text()),second)
            lock.unlink()
        finally:
            if owner.poll() is None:owner.kill()
            owner.communicate()
        test_file.write_text("require('node:test')('cleanup scenario',()=>{});\n",encoding='utf-8')
        # A malformed, missing or previous-run reporter cannot leave the green
        # canonical receipt from the overlap scenario in place.
        reporter=tools/'report_test_results.cjs'
        original_reporter=reporter.read_text(encoding='utf-8')
        for payload in ["yield '{';", "", "yield JSON.stringify({runId:'previous-run',passed:true,tests:[{passed:true}]});"]:
            with self.subTest(reporter_payload=payload):
                reporter.write_text('module.exports=async function*(events){for await(const event of events){};'+payload+'};',encoding='utf-8')
                failed=subprocess.run(command,cwd=workspace,capture_output=True,text=True)
                self.assertNotEqual(failed.returncode,0,failed.stdout+failed.stderr)
                receipt=json.loads((out/'unit-verification.json').read_text())
                self.assertFalse(receipt['passed'])
                self.assertEqual(receipt['tests'],[])
                self.assertTrue(receipt['errors'])
                runtime=json.loads((out/'unit-results.json').read_text())
                self.assertFalse(runtime['passed'])
                self.assertEqual(runtime['runId'],receipt['runId'])
                summary=json.loads((out/'coverage-full-summary.json').read_text())
                self.assertFalse(summary['passed'])
                self.assertEqual(summary['files'][coverage_assets[0]],metrics)
                self.assertEqual(summary['runId'],receipt['runId'])
                self.assertEqual(list(out.glob('unit-run-*')),[])
        reporter.write_text(original_reporter,encoding='utf-8')
        # Preflight errors also replace any prior passing canonical receipt.
        (out/'unit-verification.json').write_text('{"passed":true}',encoding='utf-8')
        (tools/'coverage-baseline.json').unlink()
        failed=subprocess.run(command,cwd=workspace,capture_output=True,text=True)
        self.assertNotEqual(failed.returncode,0)
        self.assertFalse(json.loads((out/'unit-verification.json').read_text())['passed'])
        shutil.copy2(ROOT/'tools/coverage-baseline.json',tools/'coverage-baseline.json')
        test_file.write_text("require('node:test')('cleanup scenario',()=>{throw new Error('forced failure')});\n",encoding='utf-8')
        result=subprocess.run([node,str(tools/'check_all.cjs')],cwd=workspace,capture_output=True,text=True)
        self.assertNotEqual(result.returncode,0)
        self.assertEqual(list(out.glob('ast-*')),[])

if __name__ == '__main__':
    result = unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(Hygiene))
    inputs=[Path(__file__),ROOT/'tools/check_hygiene.py',ROOT/'tools/source_zip.py',ROOT/'tools/immutable_artifact.py',ROOT/'tools/check_all.cjs',ROOT/'tests/unit/run.cjs',ROOT/'tools/unit_inputs.cjs',ROOT/'tools/unit-inputs.json',ROOT/'tools/report_test_results.cjs',ROOT/'tools/test_result_receipt.py',ROOT/'tools/release_evidence.py',ROOT/'tools/build_verification.py']
    (ROOT/'.test-results/hygiene-verification.json').write_text(json.dumps({'passed':result.wasSuccessful(),'tests':result.records,
        'hashes':{path.relative_to(ROOT).as_posix():hashlib.sha256(path.read_bytes()).hexdigest() for path in inputs}},indent=2)+'\n',encoding='utf-8')
    raise SystemExit(0 if result.wasSuccessful() else 1)
