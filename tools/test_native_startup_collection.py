"""Synthetic collector integration with real pinned runtime bytes; no run history."""
from copy import deepcopy
from contextlib import ExitStack
import json
from pathlib import Path
import shutil
import unittest
from unittest.mock import patch

import release_evidence
from legacy_archive import write_legacy_nested_zip
from rig import run_matrix as matrix
import test_native_startup_context as fixtures


class NativeStartupCollection(unittest.TestCase):
    def setUp(self):
        fixture = fixtures.NativeStartupContext('test_bound_metadata_qualifies_only_the_actual_snapshot_indices')
        fixture.setUp(); self.addCleanup(fixture.doCleanups)
        self.root, self.directory, self.summary = fixture.root, fixture.directory, fixture.summary
        self.setup, self.raw = fixture.setup, fixture.raw
        # The collector reads its ordinary source dependencies from its root.
        # Copy the actual bytes rather than inventing source-cache evidence.
        names = ['release_evidence', 'corpus_evidence', 'image_evidence', 'conflict_evidence', 'server_string_evidence', 'release_counts', 'journey_evidence', 'j01_evidence', 'j11_evidence', 'availability_evidence', 'websocket_evidence', 'server_log_evidence', 'provider_evidence', 'native_startup_context', 'native_startup_evidence', 'backend_evidence']
        loaded_sources = [(path.relative_to(fixtures.ROOT).as_posix(), digest) for path, digest in matrix.LOADED_STARTUP_SOURCES]
        loaded_relatives = [relative for relative, _ in loaded_sources]
        relatives = set(['tools/' + name + '.py' for name in names] + ['tools/rig/' + name + '.py' for name in ['run_matrix', 'server_log', 'offline_providers', 'native_logging']] + ['tools/perf/ownership_evidence.py', 'tools/replay_preference_row_oracle.cjs', 'tools/replay_endpoint_auto_recovery.cjs', 'plugin/tools/rig/e2e/j08-rows.js', 'plugin/tools/rig/e2e/native-warning-allowlist.json'] + loaded_relatives)
        for relative in relatives:
            target = self.root / relative; target.parent.mkdir(parents=True, exist_ok=True); shutil.copy2(fixtures.ROOT / relative, target)
        shutil.copy2(fixtures.ROOT / 'tools/unit-inputs.json', self.root / 'tools/unit-inputs.json')
        self.summary['releaseEligible'] = True
        (self.directory / 'run-summary.json').write_text(json.dumps(self.summary))
        self.observation = {'journey': 'J-02', 'environment': {'engine': 'webkit', 'layout': 'desktop', 'repetition': 1}, 'assertions': ['visible', 'requests', 'state', 'console'], 'setup': self.setup, 'rawDiagnostics': self.raw}
        self.before = {'version': 'synthetic', 'sourceSha256': 'e' * 64, 'dllSha256': self.summary['pluginDllSha256'], 'zipSha256': self.summary['pluginZipSha256']}
        self.receipts = {}; self.stack = ExitStack(); self.addCleanup(self.stack.close)
        self.stack.enter_context(patch.object(matrix, 'ROOT', self.root))
        self.stack.enter_context(patch.object(matrix, 'LOADED_MATRIX_SOURCE', (self.root / 'tools/rig/run_matrix.py', release_evidence.sha256(self.root / 'tools/rig/run_matrix.py'))))
        if hasattr(matrix, 'LOADED_STARTUP_SOURCES'):
            self.stack.enter_context(patch.object(matrix, 'LOADED_STARTUP_SOURCES', tuple((self.root / relative, digest) for relative, digest in loaded_sources)))
        self.stack.enter_context(patch.object(matrix, 'capture_inputs', lambda paths: release_evidence.capture_inputs(paths, root=self.root)))
        self.stack.enter_context(patch.object(matrix, 'identity', lambda *args, **kwargs: deepcopy(self.before)))
        self.stack.enter_context(patch.object(matrix, 'write_receipt', lambda path, data, **kwargs: self.receipts.update({Path(path).name: deepcopy(data)})))

    def collect(self, preflight=False, consumed=None):
        path = self.directory / 'journeys/program-receipt.json'; path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps({'records': [{'name': 'webkit/desktop/J-02/1', 'status': 'pass', 'observations': self.observation}]}))
        execution = {'name': '12.2-preflight' if preflight else '12.2-journeys', 'passed': True, 'receiptDirectory': str(self.directory), 'consumed_inputs': consumed or {}}
        if preflight:
            matrix.write_preflight(self.root / 'synthetic.zip', [execution], {})
            return self.receipts['rig-preflight-verification.json']
        matrix.aggregate(1, self.root / 'synthetic.zip', self.before, {}, [execution])
        return self.receipts['rig-verification.json']

    def test_server_string_collection_does_not_require_dialog_identity_imports(self):
        journeys = self.directory / 'journeys'; journeys.mkdir(exist_ok=True)
        case = 'synthetic'; record = journeys / ('server-string-' + case + '.json')
        record.write_text(json.dumps({'id': case}))
        (journeys / 'server-string-receipt.json').write_text(json.dumps({'passed': True, 'results': [{'id': case, 'passed': True, 'assertions': ['visible']}]}))
        (self.directory / 'offline-receipt.json').write_text(json.dumps({'passed': True, 'sampleCount': 1}))
        job = self.root / '.test-results/rig-matrix/synthetic'; job.mkdir(parents=True)
        (job / 'execution.json').write_text('{}')
        execution = {'name': '12.2-server-strings', 'passed': True, 'receiptDirectory': str(self.directory), 'consumed_inputs': {}, 'log': (job / 'runner.log').relative_to(self.root).as_posix()}
        self.assertFalse((journeys / 'native-dialog-identity-imports.json').exists())
        matrix.aggregate(1, self.root / 'synthetic.zip', self.before, {}, [execution])
        receipt = self.receipts['server-string-verification.json']
        self.assertEqual(len(receipt['tests']), 1, receipt['gaps'])
        refs = receipt['tests'][0]['server_string_evidence']
        self.assertEqual(set(refs), {'summary', 'offline', 'receipt', 'record', 'execution'})
        self.assertEqual(refs['record']['sha256'], release_evidence.sha256(record))
        self.assertFalse(receipt['gaps'])

    def test_preflight_accepts_exact_v4_record_and_binds_actual_authority(self):
        receipt = self.collect(preflight=True)
        self.assertTrue(receipt['tests'][0]['passed'], receipt['tests'][0]['errors'])
        self.assertFalse(receipt['passed'], 'One synthetic journey cannot qualify all 28 preflight journeys')
        self.check_authority_inputs(receipt)
        relative = 'tools/backend_evidence.py'
        self.assertEqual(receipt['consumed_inputs'][relative], release_evidence.sha256(fixtures.ROOT / relative))
        (self.root / relative).unlink()
        with self.assertRaisesRegex(ValueError, 'Consumed test input missing: tools/backend_evidence.py'):
            self.collect(preflight=True)

    def test_required_collector_validators_cannot_be_omitted(self):
        for relative in ['tools/j01_evidence.py', 'tools/j11_evidence.py', 'tools/perf/ownership_evidence.py', 'tools/unit-inputs.json']:
            path = self.root / relative; data = path.read_bytes(); path.unlink()
            try:
                for preflight in [False, True]:
                    with self.subTest(relative=relative, preflight=preflight), self.assertRaisesRegex(ValueError, 'Consumed test input missing'):
                        self.collect(preflight=preflight)
            finally:
                path.write_bytes(data)

    def test_collector_unit_manifest_change_after_load_fails_closed(self):
        path = self.root / 'tools/unit-inputs.json'
        path.write_bytes(path.read_bytes() + b'\n')
        for preflight in [False, True]:
            with self.subTest(preflight=preflight), self.assertRaisesRegex(ValueError, 'collector source changed'):
                self.collect(preflight=preflight)

    def test_retained_collector_manifest_is_bound_without_live_fallback(self):
        sources = []
        for name in ['release_evidence.py', 'unit-inputs.json']:
            path = self.root / '.test-results/rig-inputs/synthetic/tools' / name
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(self.root / 'tools' / name, path)
            sources.append((path, release_evidence.sha256(path)))
        manifest = sources[-1][0]; original = manifest.read_bytes()
        with patch.object(matrix, 'LOADED_STARTUP_SOURCES', tuple(sources)):
            for preflight in [False, True]:
                with self.subTest(preflight=preflight):
                    receipt = self.collect(preflight=preflight)
                    self.assertEqual(receipt['consumed_inputs'][manifest.relative_to(self.root).as_posix()], release_evidence.sha256(manifest))
                    manifest.unlink()
                    try:
                        with self.assertRaisesRegex(ValueError, 'Consumed test input missing: .*rig-inputs/synthetic/tools/unit-inputs.json'):
                            self.collect(preflight=preflight)
                    finally:
                        manifest.write_bytes(original)
                    manifest.write_bytes(original + b'\n')
                    try:
                        with self.assertRaisesRegex(ValueError, 'collector source changed'):
                            self.collect(preflight=preflight)
                    finally:
                        manifest.write_bytes(original)

    def test_aggregate_accepts_exact_v4_record_and_binds_actual_authority(self):
        receipt = self.collect()
        self.assertTrue(receipt['tests'][0]['passed'], receipt['tests'][0]['errors'])
        self.check_authority_inputs(receipt)

    def test_both_collectors_bind_only_owned_nonce_baseline_archive(self):
        directory = self.directory / 'control-events'; directory.mkdir(exist_ok=True)
        nonce = '12345678-1234-4234-8234-123456789abc'; archive = directory / (nonce + '-baseline.zip')
        write_legacy_nested_zip(archive)
        request = {'nonce': nonce, 'action': 'upgrade'}
        response = {'nonce': nonce, 'action': 'upgrade', 'passed': True, 'upgradeDll': {'baselineArchive': 'control-events/' + archive.name, 'baselineZipSha256': release_evidence.sha256(archive)}}
        (directory / (nonce + '-request.json')).write_text(json.dumps(request))
        (directory / (nonce + '-response.json')).write_text(json.dumps(response))
        malformed = directory / 'not-a-nonce-baseline.zip'; shutil.copy2(archive, malformed)
        unowned = directory / '87654321-4321-4321-8321-cba987654321-baseline.zip'; shutil.copy2(archive, unowned)
        for preflight in [False, True]:
            with self.subTest(preflight=preflight):
                receipt = self.collect(preflight=preflight); inputs = receipt['consumed_inputs']
                self.assertEqual(inputs.get(archive.relative_to(self.root).as_posix()), release_evidence.sha256(archive))
                self.assertNotIn(malformed.relative_to(self.root).as_posix(), inputs)
                self.assertNotIn(unowned.relative_to(self.root).as_posix(), inputs)
        response['upgradeDll']['baselineZipSha256'] = '0' * 64
        (directory / (nonce + '-response.json')).write_text(json.dumps(response))
        for preflight in [False, True]:
            with self.subTest(preflight=preflight, changed=True):
                self.assertNotIn(archive.relative_to(self.root).as_posix(), self.collect(preflight=preflight)['consumed_inputs'])

    def check_authority_inputs(self, receipt):
        for relative in ['tools/native_startup_context.py', 'tools/native_startup_evidence.py', 'tools/j01_evidence.py', 'tools/j11_evidence.py', 'tools/perf/ownership_evidence.py', 'tools/replay_preference_row_oracle.cjs', 'tools/replay_endpoint_auto_recovery.cjs', 'plugin/tools/rig/e2e/j08-rows.js', 'tools/test-deps/node_modules/playwright-core/browsers.json', '.test-results/rig-runtime-12.2/jellyfin-web/node_modules.@jellyfin.sdk.bundle.js', '.test-results/rig-runtime-12.2/jellyfin-web/main.jellyfin.bundle.js', str((self.directory / 'people.json').relative_to(self.root)).replace('\\', '/'), str((self.directory / 'run-summary.json').relative_to(self.root)).replace('\\', '/')]:
            self.assertEqual(receipt['consumed_inputs'].get(relative), release_evidence.sha256(self.root / relative), relative)

    def assert_rejected_both(self):
        for preflight in [False, True]:
            with self.subTest(preflight=preflight):
                receipt = self.collect(preflight=preflight)
                self.assertFalse(receipt['tests'][0]['passed'])
                self.assertTrue(receipt['tests'][0]['errors'])

    def test_each_missing_actual_authority_file_keeps_native_error_blocking(self):
        paths = [self.directory / 'people.json', self.root / 'tools/test-deps/node_modules/playwright-core/browsers.json', *[self.root / '.test-results/rig-runtime-12.2/jellyfin-web' / name for name in fixtures.context.FILES.values()]]
        for path in paths:
            with self.subTest(path=path.name):
                data = path.read_bytes(); path.unlink()
                try:
                    self.assert_rejected_both()
                finally:
                    path.write_bytes(data)

    def test_unbound_envelope_metadata_never_supplies_authority(self):
        for snapshot in [self.setup, self.raw]:
            snapshot['nativeStartup']['authority']['people']['sha256'] = 'f' * 64
        self.assert_rejected_both()

    def test_actual_runtime_byte_change_cannot_become_new_pinned_source(self):
        path = self.root / '.test-results/rig-runtime-12.2/jellyfin-web/main.jellyfin.bundle.js'
        data = path.read_bytes(); path.write_bytes(bytes([data[0] ^ 1]) + data[1:])
        self.assert_rejected_both()

    def test_changed_actual_browser_metadata_stays_unqualified(self):
        path = self.root / 'tools/test-deps/node_modules/playwright-core/browsers.json'
        path.write_text(json.dumps({'browsers': [{'name': 'webkit', 'revision': '2336', 'browserVersion': 'changed'}]}))
        self.assert_rejected_both()

    def test_expected_actor_never_comes_from_evidence_context(self):
        for snapshot in [self.setup, self.raw]:
            snapshot['nativeStartup']['evidence']['context']['expectedUserId'] = 'c' * 32
            snapshot['nativeStartup']['evidence']['joined'] = [{'consoleIndex': 0, 'socketIndex': 0}]
            snapshot['nativeStartup']['evidence']['passed'] = True
        self.assert_rejected_both()

    def test_missing_raw_capture_proof_stays_strict_even_with_claimed_pass(self):
        for snapshot in [self.setup, self.raw]:
            snapshot['nativeStartup']['evidence'].update(scriptCommands=[], passed=True)
        self.assert_rejected_both()

    def test_declared_chromium_cannot_consume_claimed_webkit_evidence(self):
        self.observation['environment']['engine'] = 'chromium'
        self.assert_rejected_both()
        for relative in ['tools/test-deps/node_modules/playwright-core/browsers.json', '.test-results/rig-runtime-12.2/jellyfin-web/main.jellyfin.bundle.js']:
            self.assertNotIn(relative, self.receipts['rig-preflight-verification.json']['consumed_inputs'])

    def test_changed_previously_bound_authority_is_never_silently_rehashed(self):
        relatives = ['tools/native_startup_context.py', 'tools/test-deps/node_modules/playwright-core/browsers.json', (self.directory / 'people.json').relative_to(self.root).as_posix(), (self.directory / 'run-summary.json').relative_to(self.root).as_posix()]
        for relative in relatives:
            for preflight in [False, True]:
                with self.subTest(relative=relative, preflight=preflight), self.assertRaisesRegex(ValueError, 'consumed|source versions'):
                    self.collect(preflight=preflight, consumed={relative: '0' * 64})

    def test_module_edit_after_load_fails_closed(self):
        path = self.root / 'tools/native_startup_evidence.py'; path.write_bytes(path.read_bytes() + b'\n')
        for preflight in [False, True]:
            with self.subTest(preflight=preflight), self.assertRaisesRegex(ValueError, 'collector source changed'):
                self.collect(preflight=preflight)

    def test_loaded_frozen_module_paths_are_bound_as_actual_collector_sources(self):
        sources = []
        for name in ['native_startup_context.py', 'native_startup_evidence.py']:
            path = self.root / '.test-results/rig-inputs/synthetic/tools' / name; path.parent.mkdir(parents=True, exist_ok=True); shutil.copy2(self.root / 'tools' / name, path)
            sources.append((path, release_evidence.sha256(path)))
        with patch.object(matrix, 'LOADED_STARTUP_SOURCES', tuple(sources)):
            for preflight in [False, True]:
                receipt = self.collect(preflight=preflight)
                self.assertTrue(receipt['tests'][0]['passed'], receipt['tests'][0]['errors'])
                for path, digest in sources:
                    self.assertEqual(receipt['consumed_inputs'][path.relative_to(self.root).as_posix()], digest)

    def make_clean_without_optional_data(self):
        for snapshot in [self.setup, self.raw]:
            snapshot['console'] = []; snapshot['sockets'] = [snapshot['sockets'][1]]
        for path in [self.directory / 'people.json', self.root / 'tools/test-deps/node_modules/playwright-core/browsers.json', *[self.root / '.test-results/rig-runtime-12.2/jellyfin-web' / name for name in fixtures.context.FILES.values()]]:
            path.unlink()

    def test_clean_webkit_record_needs_no_optional_native_authority_data(self):
        self.make_clean_without_optional_data()
        for preflight in [False, True]:
            receipt = self.collect(preflight=preflight)
            self.assertTrue(receipt['tests'][0]['passed'], receipt['tests'][0]['errors'])
            self.assertNotIn((self.directory / 'people.json').relative_to(self.root).as_posix(), receipt['consumed_inputs'])

    def test_clean_unsupported_engine_needs_no_optional_native_authority_data(self):
        self.make_clean_without_optional_data(); self.observation['environment']['engine'] = 'firefox'
        for preflight in [False, True]:
            receipt = self.collect(preflight=preflight)
            self.assertTrue(receipt['tests'][0]['passed'], receipt['tests'][0]['errors'])

    def test_clean_unsupported_runtime_needs_no_optional_native_authority_data(self):
        self.make_clean_without_optional_data(); self.summary['runtimeVersion'] = '12.1'
        (self.directory / 'run-summary.json').write_text(json.dumps(self.summary))
        for preflight in [False, True]:
            receipt = self.collect(preflight=preflight)
            self.assertTrue(receipt['tests'][0]['passed'], receipt['tests'][0]['errors'])

    def test_late_raw_error_after_clean_setup_stays_blocking_without_metadata(self):
        self.make_clean_without_optional_data(); self.raw['console'].append({'type': 'error', 'text': 'real late failure', 'at': 20000})
        self.assert_rejected_both()

    def test_qualified_startup_does_not_hide_other_global_errors(self):
        self.raw['unhandledRejections'].append({'reason': 'ActionSheet closed without resolving'})
        self.raw['badResponses'].append({'status': 403})
        self.raw['console'].append({'type': 'error', 'text': 'real Velvetfin failure'})
        self.assert_rejected_both()


if __name__ == '__main__':
    unittest.main()
