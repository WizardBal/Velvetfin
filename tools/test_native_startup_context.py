"""Synthetic owned metadata/snapshot integration; no historical/native runs."""
from copy import deepcopy
import hashlib
import json
import tempfile
import unittest
from pathlib import Path

import native_startup_context as context
from test_native_startup_evidence import fixture, SOURCE, PINS, ROOT
import journey_evidence
import corpus_evidence


class NativeStartupContext(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=ROOT / '.test-results'); self.addCleanup(self.temp.cleanup); self.root = Path(self.temp.name)
        self.directory = self.root / '.test-results/rig-receipts/run-1'; self.directory.mkdir(parents=True)
        runtime = self.root / '.test-results/rig-runtime-12.2'; (runtime / 'jellyfin-web').mkdir(parents=True)
        files, runtime_sources = [], {}
        for kind, name in context.FILES.items():
            data = SOURCE[kind].encode(); target = runtime / 'jellyfin-web' / name; target.write_bytes(data)
            files.append({'path': name, 'sourceSha256': PINS[kind], 'configuredSha256': PINS[kind], 'bytes': len(data)})
            runtime_sources[kind] = {'path': target.relative_to(self.root).as_posix(), 'sha256': PINS[kind], 'bytes': len(data)}
        self.summary = {'runtimeVersion': '12.2', 'runtime': str(runtime), 'runDirectory': str(self.root / 'velvetfin-rig/run-1'), 'port': 8197, 'baseUrl': '', 'pluginVersion': 'synthetic', 'pluginDllSha256': 'c' * 64, 'pluginZipSha256': 'd' * 64, 'nativeWebProfile': {'sourceWebroot': str(runtime / 'jellyfin-web'), 'files': files}}
        summary_text = json.dumps(self.summary); (self.directory / 'run-summary.json').write_text(summary_text)
        people_text = json.dumps({'users': {'adult-new': {'Id': 'a' * 32, 'Name': 'Synthetic Adult'}}}); (self.directory / 'people.json').write_text(people_text)
        browser_file = self.root / 'tools/test-deps/node_modules/playwright-core/browsers.json'; browser_file.parent.mkdir(parents=True)
        browser_bytes = json.dumps({'browsers': [{'name': 'webkit', 'revision': PINS['browserRevision'], 'browserVersion': PINS['browserVersion']}]}).encode(); browser_file.write_bytes(browser_bytes)
        value = fixture(); evidence = value['evidence']; evidence['scriptCommands'][0].update(startedAt=10410, completedAt=10411); evidence['scriptCommands'][1].update(startedAt=10410, completedAt=10411)
        live = {'url': value['sockets'][0]['url'], 'createdAt': 10300, 'closedAt': None, 'receivedFrames': 2, 'errors': []}
        bootstrap = {'kind': 'real authenticated persisted native session', 'userId': 'a' * 32, 'serverId': 'b' * 32, 'tokenSha256': value['expected']['tokenSha256'], 'verified': True, 'nativeIdentity': {'uid': 'a' * 32, 'userId': 'a' * 32, 'serverId': 'b' * 32}, 'authenticationSource': {'endpoint': 'Users/AuthenticateByName', 'status': 200, 'userIdField': 'User.Id', 'serverIdField': 'ServerId'}, 'currentUserRequests': [{'url': value['expected']['base'] + 'Users/' + 'a' * 32, 'method': 'GET', 'status': 200}], 'handshakes': [{'url': live['url'], 'status': 101}], 'liveSockets': [live]}
        authority = {'schema': 'owned-native-startup-authority/v1', 'engine': 'webkit', 'browserVersion': PINS['browserVersion'], 'summary': {'name': 'run-summary.json', 'sha256': hashlib.sha256(summary_text.encode()).hexdigest(), 'bodyText': summary_text}, 'people': {'name': 'people.json', 'sha256': hashlib.sha256(people_text.encode()).hexdigest()}, 'browser': {'path': 'tools/test-deps/node_modules/playwright-core/browsers.json', 'sha256': hashlib.sha256(browser_bytes).hexdigest()}, 'runtimeSources': runtime_sources}
        raw = {'console': value['console'], 'sockets': value['sockets'] + [live], 'exceptions': [], 'badResponses': [], 'unhandledRejections': [], 'captureErrors': [], 'handshakes': [], 'requests': [{'requestGuid': 'document@synthetic', 'url': value['expected']['base'] + 'web/', 'method': 'GET', 'type': 'document', 'at': 10000, 'status': 200}, {'url': value['expected']['base'] + 'Users/' + 'a' * 32, 'method': 'GET', 'at': 10350, 'status': 200}], 'nativeStartup': {'schema': 'native-startup-snapshot/v1', 'authority': authority, 'fixtureKey': 'adult-new', 'bootstrap': deepcopy(bootstrap), 'firstDocument': {'url': value['expected']['base'] + 'web/', 'at': 10000, 'requestGuid': 'document@synthetic'}, 'evidence': evidence}}
        self.setup = {'kind': 'authenticated-native-resume', 'startedAt': 10000, 'completedAt': 15050, 'passed': True, 'unexpected': [], 'identity': {'userId': 'a' * 32, 'serverId': 'b' * 32}, 'bootstrap': bootstrap, **deepcopy(raw)}
        self.raw = raw
        self.consumed = {path.relative_to(self.root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest() for path in self.root.rglob('*') if path.is_file()}
        self.authority = context.context_for_run(self.root, self.directory, self.summary, self.consumed, 'webkit', self.setup)
        self.assertIsNotNone(self.authority)

    def test_bound_metadata_qualifies_only_the_actual_snapshot_indices(self):
        before = deepcopy(self.raw); result = context.qualified_snapshot(self.raw, self.authority)
        self.assertEqual(result['console_indices'], [0]); self.assertEqual(result['socket_error_indices'], [[0, 0]]); self.assertEqual(before, self.raw)

    def test_shared_journey_initial_and_unsliced_guards_accept_only_exact_qualified_pair(self):
        row = {'journey': 'J-02', 'setup': self.setup, 'rawDiagnostics': self.raw, 'assertions': ['visible', 'requests', 'state', 'console']}
        self.assertEqual(journey_evidence.record_errors(row, 'webkit', startup_context=self.authority), [])

    def test_common_corpus_setup_guard_accepts_only_exact_qualified_pair(self):
        self.assertEqual(corpus_evidence.setup_errors(self.setup, startup_context=self.authority), [])

    def test_without_owned_context_all_errors_stay_strict(self):
        self.assertEqual(context.qualified_snapshot(self.raw)['console_indices'], [])
        self.assertTrue(journey_evidence.setup_errors(self.setup, 'webkit'))
        self.assertTrue(corpus_evidence.setup_errors(self.setup))
        self.assertEqual(context.qualified_snapshot(self.raw, {'expected': self.authority.expected, 'token': True})['console_indices'], [])

    def test_indices_recompute_after_leading_rows_and_never_qualify_the_new_error(self):
        self.raw['console'][:0] = [{'type': 'info', 'text': 'before'}, {'type': 'error', 'text': 'new real failure'}]
        self.raw['sockets'].insert(0, {'url': 'ws://127.0.0.1:8197/unrelated', 'errors': []})
        result = context.qualified_snapshot(self.raw, self.authority)
        self.assertEqual(result['console_indices'], [2]); self.assertEqual(result['socket_error_indices'], [[1, 0]])
        row = {'journey': 'J-02', 'setup': self.setup, 'rawDiagnostics': self.raw}
        self.assertIn('Unwaived raw journey console diagnostic', journey_evidence.record_errors(row, 'webkit', startup_context=self.authority))

    def test_chromium_cannot_consume_a_webkit_context(self):
        self.assertIsNone(context.context_for_run(self.root, self.directory, self.summary, self.consumed, 'chromium', self.setup))
        self.assertTrue(journey_evidence.record_errors({'journey': 'J-02', 'setup': self.setup, 'rawDiagnostics': self.raw}, 'chromium', startup_context=self.authority))

    def test_actual_data_inputs_must_all_be_hash_bound(self):
        for path in self.consumed:
            with self.subTest(input=path):
                consumed = dict(self.consumed); consumed.pop(path)
                self.assertIsNone(context.context_for_run(self.root, self.directory, self.summary, consumed, 'webkit', self.setup))

    def test_runtime_source_flip_cannot_be_authorized_by_updated_consumed_hash(self):
        target = self.root / '.test-results/rig-runtime-12.2/jellyfin-web/main.jellyfin.bundle.js'
        data = target.read_bytes(); target.write_bytes(bytes([data[0] ^ 1]) + data[1:]); self.consumed[target.relative_to(self.root).as_posix()] = hashlib.sha256(target.read_bytes()).hexdigest()
        self.assertIsNone(context.context_for_run(self.root, self.directory, self.summary, self.consumed, 'webkit', self.setup))

    def test_original_run_and_retained_run_must_be_same_owned_identity(self):
        self.summary['runDirectory'] = str(self.root / 'velvetfin-rig/run-2'); self.write_bound('run-summary.json', self.summary)
        self.assertIsNone(context.context_for_run(self.root, self.directory, self.summary, self.consumed, 'webkit', self.setup))

    def test_actor_must_be_unique_actual_fixture(self):
        self.write_bound('people.json', {'users': {'one': {'Id': 'a' * 32}, 'two': {'Id': 'a' * 32}}})
        self.assertIsNone(context.context_for_run(self.root, self.directory, self.summary, self.consumed, 'webkit', self.setup))

    def test_browser_metadata_version_cannot_be_changed(self):
        target = self.root / 'tools/test-deps/node_modules/playwright-core/browsers.json'; target.write_text(json.dumps({'browsers': [{'name': 'webkit', 'revision': '2336', 'browserVersion': 'changed'}]})); self.consumed[target.relative_to(self.root).as_posix()] = hashlib.sha256(target.read_bytes()).hexdigest()
        self.assertIsNone(context.context_for_run(self.root, self.directory, self.summary, self.consumed, 'webkit', self.setup))

    def test_source_profile_cannot_substitute_configured_hash_for_actual_source_hash(self):
        self.summary['nativeWebProfile']['files'][0]['sourceSha256'] = '0' * 64; self.write_bound('run-summary.json', self.summary)
        self.assertIsNone(context.context_for_run(self.root, self.directory, self.summary, self.consumed, 'webkit', self.setup))

    def test_missing_base_metadata_does_not_get_default_authority(self):
        self.summary.pop('baseUrl'); self.write_bound('run-summary.json', self.summary)
        self.assertIsNone(context.context_for_run(self.root, self.directory, self.summary, self.consumed, 'webkit', self.setup))

    def test_final_coverage_cannot_extend_past_initial_setup(self):
        self.setup['completedAt'] = 10500
        self.assertIsNone(context.context_for_run(self.root, self.directory, self.summary, self.consumed, 'webkit', self.setup))

    def test_clean_slow_login_with_no_source_proof_uses_no_annotation(self):
        for raw in [self.setup, self.raw]:
            raw['console'] = []; raw['sockets'] = [raw['sockets'][1]]
            evidence = raw['nativeStartup']['evidence']; evidence['sources'] = []; evidence['scripts'] = []; evidence['scriptCommands'] = []; evidence.pop('coverage'); evidence['context'].pop('timeOrigin')
        self.setup['completedAt'] = 16001
        authority = context.context_for_run(self.root, self.directory, self.summary, self.consumed, 'webkit', self.setup)
        self.assertIsNone(authority)
        self.assertEqual(context.qualified_snapshot(self.raw, authority)['console_indices'], [])
        self.assertEqual(journey_evidence.record_errors({'journey': 'J-02', 'setup': self.setup, 'rawDiagnostics': self.raw}, 'webkit', startup_context=authority), [])
        self.assertEqual(corpus_evidence.setup_errors(self.setup, startup_context=authority), [])

    def write_bound(self, name, value):
        target = self.directory / name; target.write_text(json.dumps(value)); self.consumed[target.relative_to(self.root).as_posix()] = hashlib.sha256(target.read_bytes()).hexdigest()


def guard_case(name, mutate):
    def test(self):
        raw = deepcopy(self.raw); setup = deepcopy(self.setup); mutate(raw); mutate(setup)
        observation = {'journey': 'J-02', 'setup': setup, 'rawDiagnostics': raw}
        self.assertTrue(journey_evidence.record_errors(observation, 'webkit', startup_context=self.authority))
        self.assertTrue(corpus_evidence.setup_errors(setup, startup_context=self.authority))
    test.__name__ = 'test_strict_' + name
    setattr(NativeStartupContext, test.__name__, test)


for name, mutate in {
    'extra_console': lambda raw: raw['console'].append({'type': 'error', 'text': 'real unrelated error'}),
    'extra_socket': lambda raw: raw['sockets'][1]['errors'].append('real unrelated socket error'),
    'http_403': lambda raw: raw['badResponses'].append({'status': 403}),
    'action_sheet_rejection': lambda raw: raw['unhandledRejections'].append({'reason': 'ActionSheet closed without resolving'}),
    'capture_failure': lambda raw: raw['captureErrors'].append({'message': 'lost capture'}),
    'velvetfin_warning': lambda raw: raw['console'].append({'type': 'warning', 'text': '[Velvetfin] warning', 'url': 'http://127.0.0.1:8197/web/velvetfin/velvetfin.js'}),
    'exception': lambda raw: raw['exceptions'].append({'message': 'real exception'}),
    'duplicate_console': lambda raw: raw['console'].append(deepcopy(raw['console'][0])),
    'duplicate_socket': lambda raw: raw['sockets'].append(deepcopy(raw['sockets'][0])),
    'mixed_slice': lambda raw: raw['console'].clear(),
    'missing_first_document': lambda raw: raw['requests'].pop(0),
    'failed_first_document': lambda raw: raw['requests'][0].update(status=403),
    'missing_coverage': lambda raw: raw['nativeStartup']['evidence'].pop('coverage'),
    'different_setup_document': lambda raw: raw['nativeStartup']['firstDocument'].update(requestGuid='new-document'),
    'different_setup_clock': lambda raw: raw['nativeStartup']['evidence']['context'].update(startedAt=10001),
    'changed_bootstrap_token': lambda raw: raw['nativeStartup']['bootstrap'].update(tokenSha256='c' * 64),
    'changed_authority_people': lambda raw: raw['nativeStartup']['authority']['people'].update(sha256='c' * 64),
    'unsupported_engine': lambda raw: raw['nativeStartup']['authority'].update(engine='chromium'),
    'classification_flags_without_bytes': lambda raw: raw['nativeStartup']['evidence'].update(scriptCommands=[], passed=True, joined=[{'consoleIndex': 0}]),
}.items():
    guard_case(name, mutate)


if __name__ == '__main__':
    unittest.main()
