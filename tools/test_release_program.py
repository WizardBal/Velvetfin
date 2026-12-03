"""Adversarial checks for release performance and completion validators."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import unittest
import tempfile
import sys
from threading import Event
import time
from unittest.mock import patch
import native_auth_evidence
import run_release
import test_native_auth_evidence
from run_release import run as run_lane
from test_soak_proof import measured_session
from test_preflight import ShortPreflight
from test_bootstrap_runtime import CoverletBootstrapTests, RuntimeSetBootstrapTests
from test_browser_receipt import BrowserReceipt
from test_j11_evidence import J11EvidenceTests
from test_native_close_evidence import NativeCloseEvidence
from test_settings_native_crash_evidence import NativeCrashEvidence
from rig.test_settings_native_debugger_protocol import NativeDebuggerProtocol
from rig.test_settings_native_journal_evidence import NativeBoundaryProof, NativeJournalCandidateBinding
from rig.test_settings_posix_journal_evidence import PosixNativeJournalProof
from rig.test_settings_native_restart_marker import NativeRestartMarker
from test_server_string_corpus import ServerStringCorpusTests
from test_disk_full_evidence import CaseEvidenceTest as DiskFullCaseEvidence
from test_disk_full_evidence import NativeDispatchTest as NativeDiskFullDispatch
from test_disk_full_native_evidence import NativeEvidenceTest as NativeDiskFullEvidence
from test_node_reporter import RuntimeEvidence as NodeRuntimeEvidence
from test_navigation_evidence import NavigationEvidence
from test_scan_wait import SetupCoordination
from test_corpus_evidence import CorpusEvidence
from test_image_evidence import ImageEvidence
from test_offline_webroot import OfflineWebroot
from test_offline_process_identity import OfflineProcessIdentityTests
from test_conflict_evidence import ConflictEvidence
from test_fixture_cache import FixtureCache
from test_library_fingerprint import Fingerprints
from test_fixture_clone import FixtureClone
from test_discovery_evidence import DiscoveryTests
from test_current_discovery_evidence import CurrentCampaign
from test_discovery_shortest import ShortestAuditTest
from test_discovery_baseline_identity import TrustedBaselineTest
from test_performance_ownership import Ownership
from test_frozen_python import FrozenPythonTests
from test_native_startup_evidence import Startup as NativeStartup
from test_native_startup_context import NativeStartupContext
from test_native_startup_collection import NativeStartupCollection
from test_control_provision import RuntimeProvision
from mutation.test_collector_freshness import CollectorFreshnessTests
from mutation.test_production_path import MutationSourceTests
from mutation.test_review_scope import ReviewScopeTests
from test_mutation_web_fixtures import MutationBrowserFixture, MutationWebFixtures
from test_native_hls_classification import NativeHlsClassification
from test_result_receipt import ReceiptResult
from release_evidence import ROOT, sha256, capture_inputs, write_receipt, freshness

spec=importlib.util.spec_from_file_location('performance_gate',ROOT/'tools/perf/check_performance.py')
perf=importlib.util.module_from_spec(spec);spec.loader.exec_module(perf)
BUDGETS=json.loads((ROOT/'tools/perf/budgets.json').read_text())


class CurrentSeedAuthInputs(unittest.TestCase):
    def test_current_runner_replays_exact_raw_seed_references_before_binding(self):
        from rig import run_matrix
        with patch.dict(sys.modules, {'run_matrix': run_matrix}):
            from rig import run_current_discovery as runner
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as temporary:
            directory = Path(temporary)
            journeys = directory / 'journeys'
            journeys.mkdir()
            refs = []
            for seed, trace in [(4, {'schema': 'native-auth-cdp/v2'}), (5, None)]:
                record = {'seed': seed, 'rawDiagnostics': {'nativeAuthTrace': trace}}
                path = journeys / f'seed-{seed}.json'
                path.write_text(json.dumps(record), encoding='utf-8')
                refs.append({'seed': seed, 'path': path.name, 'sha256': sha256(path)})
            (directory / 'run-summary.json').write_text('{}', encoding='utf-8')
            with patch.object(runner, 'collect_auth_inputs') as collect:
                runner.bind_seed_auth_inputs(directory, refs, {})
                collect.assert_called_once()
                self.assertEqual(collect.call_args.args[4]['seed'], 4)
                for bad in [{**refs[0], 'sha256': '0' * 64}, {**refs[0], 'path': '../run-summary.json'},
                            {**refs[0], 'seed': 6}]:
                    with self.subTest(reference=bad), self.assertRaises(ValueError):
                        runner.bind_seed_auth_inputs(directory, [bad], {})


class ReleaseProgram(unittest.TestCase):
    def test_posix_settings_campaign_binds_a_separate_native_link_run(self):
        import settings_recovery_evidence as recovery

        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as temporary:
            root = Path(temporary).resolve()
            archive = root / 'candidate.zip'
            archive.write_bytes(b'candidate')
            archive.with_name('candidate-verification.json').touch()
            observer = root / recovery.POSIX_OBSERVER
            observer.parent.mkdir(parents=True)
            observer.touch()
            expected = {'version': '1.3.0.0', 'zipSha256': sha256(archive),
                        'dllSha256': 'a' * 64, 'sourceSha256': 'b' * 64}
            paths = [f'.test-results/run-{index}' for index in range(5)]
            digest = 'c' * 64
            run = {'candidateIdentity': expected, 'inputHashes': {'t.txt': digest},
                   'recoveredSha256': 'd' * 64, 'retrySha256': 'e' * 64}
            native = [{**run, 'boundary': boundary, 'nativeRun': {'device': 5, 'bootId': 'boot', 'process': (index, 1)}}
                      for index, boundary in enumerate(recovery.windows.NATIVE_BOUNDARIES)]
            control = {'bootId': 'boot', 'device': 5, 'process': (6, 3), 'inputHashes': {'link.txt': digest}}
            selection = {'linux': paths[:4], 'linkControls': {'linux': paths[4]}}
            with (patch.object(recovery, 'SOURCES', ()),
                  patch.object(recovery.windows, 'candidate_binding', return_value={'identity': expected}),
                  patch.dict(recovery.REPLAYERS, {'linux': lambda paths, candidate: native}),
                  patch.object(recovery.posix, 'inspect_link_control', return_value=control) as link):
                report = recovery.replay(root, archive, expected, selection)
                self.assertEqual(len(report['tests']), 4)
                self.assertEqual(report['consumed_inputs'][paths[4] + '/link.txt'], digest)
                link.assert_called_once()
                link.return_value = {**control, 'device': 6}
                report = recovery.replay(root, archive, expected, selection)
                self.assertFalse(report['tests'])
                self.assertTrue(any('same native boot and filesystem' in gap for gap in report['gaps']))

    def test_settings_campaign_credits_replayed_boundaries_and_requires_every_platform(self):
        import settings_recovery_evidence as recovery

        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as temporary:
            root = Path(temporary).resolve()
            archive = root / 'candidate.zip'
            archive.write_bytes(b'candidate fixture')
            archive.with_name('candidate-verification.json').write_text('{}', encoding='utf-8')
            names = [f'.test-results/windows-{index}' for index in range(4)]
            for name in names:
                run = root / name
                run.mkdir(parents=True)
                (run / 'native.txt').write_bytes(b'original')
            expected = {'version': '1.3.0.0', 'zipSha256': sha256(archive),
                        'dllSha256': 'a' * 64, 'sourceSha256': 'b' * 64}

            def inspect(paths, candidate):
                return [{'boundary': boundary, 'candidateIdentity': candidate['identity'],
                         'recoveredSha256': 'c' * 64, 'retrySha256': 'd' * 64,
                         'inputHashes': {'native.txt': sha256(path / 'native.txt')}}
                        for path, boundary in zip(paths, recovery.windows.NATIVE_BOUNDARIES, strict=True)]

            with (patch.object(recovery, 'SOURCES', ()),
                  patch.object(recovery.windows, 'candidate_binding', return_value={'identity': expected}),
                  patch.dict(recovery.REPLAYERS, {'windows': inspect}, clear=True)):
                selected = {'windows': names}
                report = recovery.replay(root, archive, expected, selected)
                self.assertFalse(report['passed'])
                self.assertEqual(len(report['tests']), 4)
                self.assertEqual([issue.split(':')[0] for issue in report['gaps']], ['linux', 'truenas'])
                self.assertEqual(len(report['consumed_inputs']), 6)
                linux = [f'.test-results/linux-{index}' for index in range(4)]
                missing_observer = recovery.replay(root, archive, expected, {**selected, 'linux': linux})
                self.assertIn('linux: Native POSIX settings capture tool is missing from this checkout',
                              missing_observer['gaps'])
                proof = {'schema_version': 2, **report, 'passed': True, 'gaps': []}
                self.assertEqual(len(recovery.receipt_errors(root, proof, expected, archive)), 2)
                (root / names[0] / 'native.txt').write_bytes(b'changed')
                errors = recovery.receipt_errors(root, proof, expected, archive)
                self.assertTrue(any('consumed inputs differ' in issue for issue in errors))
                for invalid in [names[:3], [names[0]] * 4,
                                ['.test-results/../other', *names[1:]],
                                [str(root / names[0]), *names[1:]]]:
                    with self.subTest(invalid=invalid):
                        report = recovery.replay(root, archive, expected, {'windows': invalid})
                        self.assertFalse(report['tests'])
                        self.assertEqual(len(report['gaps']), 3)

    def test_real_probe_wrapper_preserves_rig_and_timeout_status(self):
        from check_installer import BASH

        script = ROOT / 'tools/real/run-probe.sh'
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as temporary:
            directory = Path(temporary)
            timeout = directory / 'timeout'
            timeout.write_text('#!/usr/bin/env bash\necho "fixture rig result $VF_PROBE_TEST_EXIT"\nexit "$VF_PROBE_TEST_EXIT"\n',
                               encoding='utf-8', newline='\n')
            timeout.chmod(0o755)
            bin_path = directory.as_posix()
            if os.name == 'nt':
                bin_path = '/' + bin_path[0].lower() + bin_path[2:]
            for status in (0, 1, 124):
                with self.subTest(status=status):
                    output = directory / str(status)
                    result = subprocess.run(
                        [BASH, '-c', 'export PATH="$1:$PATH"; shift; exec bash "$@"', 'velvetfin-probe-test',
                         bin_path, script.as_posix(), 'stock', 'fixture-probe.js', output.as_posix()],
                        cwd=ROOT, env={**os.environ, 'VF_PROBE_TEST_EXIT': str(status)},
                        capture_output=True, text=True, timeout=10,
                    )
                    self.assertIn(f'fixture rig result {status}', (output / 'rig.log').read_text(encoding='utf-8'))
                    self.assertIn(f'rig exit {status}', result.stdout)
                    self.assertEqual(result.returncode, status)

    def test_browser_probe_process_reports_failure_and_retains_measurements(self):
        script = ROOT / 'tools/real/probe-run.js'
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as temporary:
            directory = Path(temporary)
            (directory / 'package.json').write_text('{"type":"commonjs"}', encoding='utf-8')
            (directory / 'playwright.js').write_text('''
exports.sleep = async () => {};
exports.launch = async () => ({
    newPage: async () => ({
        navigate: async () => {},
        raw: {
            setViewportSize: async () => {},
            evaluate: async (fn, args) => !args ? { home: true } : {
                Items: args[0].startsWith('/UserViews') ? [{ Name: 'Movies', Id: 'movies' }] : []
            }
        }
    }),
    close: async () => require('node:fs').writeFileSync(require('node:path').join(process.env.VF_PROBE_OUT, 'closed'), '')
});
''', encoding='utf-8')
            probe = directory / 'probe.js'
            probe.write_text('''
module.exports = async () => {
    const mode = process.env.VF_PROBE_TEST_MODE;
    if (mode === 'throw') throw Error('fixture probe failure');
    if (mode === 'data') return [{ name: 'measurement' }];
    return { passed: mode === 'pass', samples: [23] };
};
''', encoding='utf-8')
            for mode, status in (('pass', 0), ('data', 0), ('fail', 1), ('throw', 1)):
                with self.subTest(mode=mode):
                    output = directory / mode
                    result = subprocess.run(['node', str(script), '--base', 'http://localhost/'], cwd=ROOT,
                                            env={**os.environ, 'VF_E2E': str(directory), 'VF_PROBE_OUT': str(output),
                                                 'VF_PROBE': str(probe), 'VF_PROBE_TEST_MODE': mode,
                                                 'VF_ACCOUNT': '', 'VF_FEATURED_RESUME': '0', 'VF_HIDDEN': '', 'VF_SMALL': '0'},
                                            capture_output=True, text=True, timeout=10)
                    self.assertTrue((output / 'closed').is_file(), result.stderr)
                    report = json.loads((output / 'probe.json').read_text(encoding='utf-8'))
                    if mode == 'throw':
                        self.assertIn('fixture probe failure', report['errors'][0])
                    elif mode == 'data':
                        self.assertEqual(report['result'], [{'name': 'measurement'}])
                    else:
                        self.assertEqual(report['result'], {'passed': mode == 'pass', 'samples': [23]})
                    self.assertEqual(result.returncode, status)

    def test_release_runs_the_canonical_native_counter_suite(self):
        entry = 'tests/perf/test_server_performance.py'
        self.assertEqual(run_release.BASE['server-performance-tooling'], (
            [sys.executable, entry], 'server-performance-tooling-verification.json',
        ))
        self.assertTrue((ROOT / entry).is_file())

    def test_level_three_requires_recovery_and_retires_old_name_campaigns(self):
        expected={'disk-full':'disk-full-verification.json','settings-save-crash':'settings-save-crash-verification.json'}
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary); inventory=root/'plugin/tests/behaviours.yaml'
            inventory.parent.mkdir(parents=True); inventory.write_text('{"behaviours":[]}',encoding='utf-8'); (root/'.test-results').mkdir()
            with patch.object(run_release,'ROOT',root),patch.object(run_release,'BASE',{}),patch.object(run_release,'identity',return_value={}),patch.object(run_release,'derive_counts',return_value=({},[])):
                for lane,filename in expected.items():
                    self.assertEqual(run_release.EXTRA.get(lane),filename)
                    self.assertNotIn(lane,run_release.collect(2,None,{})['lanes'])
                    result=run_release.collect(3,None,{})
                    self.assertFalse(result['lanes'][lane]['passed'])
                    self.assertIn('receipt missing: '+filename,result['lanes'][lane]['errors'])
                self.assertNotIn('legacy-upgrade',result['lanes'])

    def test_recovery_receipt_claims_without_raw_campaign_never_qualify(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary); inventory=root/'plugin/tests/behaviours.yaml'
            inventory.parent.mkdir(parents=True); inventory.write_text('{"behaviours":[]}',encoding='utf-8'); out=root/'.test-results';out.mkdir()
            for lane in ['disk-full','settings-save-crash']:
                (out/(lane+'-verification.json')).write_text(json.dumps({'passed':True,'tests':[{'name':'claimed campaign','passed':True}]}),encoding='utf-8')
            with patch.object(run_release,'ROOT',root),patch.object(run_release,'BASE',{}),patch.object(run_release,'identity',return_value={}),patch.object(run_release,'derive_counts',return_value=({},[])),patch.object(run_release,'freshness',return_value=[]):
                result=run_release.collect(3,None,{})
            for lane in ['disk-full','settings-save-crash']:
                self.assertFalse(result['lanes'][lane]['passed'],lane)
                self.assertTrue(result['lanes'][lane]['errors'],lane)

    def test_collection_replays_even_current_passing_recovery_receipts(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary); inventory=root/'plugin/tests/behaviours.yaml'
            inventory.parent.mkdir(parents=True);inventory.write_text('{"behaviours":[]}',encoding='utf-8');out=root/'.test-results';out.mkdir()
            for lane in ['disk-full','settings-save-crash']:
                (out/(lane+'-verification.json')).write_text(json.dumps({'passed':True,'tests':[{'name':'claimed campaign','passed':True}]}),encoding='utf-8')
            with patch.object(run_release,'ROOT',root),patch.object(run_release,'BASE',{}),patch.object(run_release,'identity',return_value={}),patch.object(run_release,'derive_counts',return_value=({},[])),patch.object(run_release,'freshness',return_value=[]),patch('disk_full_evidence.receipt_errors',return_value=['raw evidence changed']) as replay, patch('settings_recovery_evidence.receipt_errors', return_value=['native settings evidence changed']) as settings:
                result=run_release.collect(3,None,{})
            self.assertEqual(replay.call_count,1)
            self.assertEqual(settings.call_count,1)
            self.assertIn('raw evidence changed',result['lanes']['disk-full']['errors'])
            self.assertIn('native settings evidence changed',result['lanes']['settings-save-crash']['errors'])

    def test_missing_recovery_campaign_blocks_long_release_work_without_starting_capture(self):
        for level in (2, 3):
            commands = []

            def retained(root, path, lane, archive, level, require_zip=None):
                if lane in {'disk-full', 'settings-save-crash', 'rig', 'preflight-validation'}:
                    return None
                return {'reused': True, 'exit_code': 0}

            def fake_run(command, log, timeout):
                commands.append(command)
                return {'command': command, 'exit_code': 1 if log.stem == 'rig' else 0}

            with self.subTest(level=level), tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as temporary:
                root = Path(temporary)
                with (patch.object(run_release, 'ROOT', root), patch.object(run_release, 'BASE', {}),
                      patch.object(run_release, 'reusable', side_effect=retained),
                      patch.object(run_release, 'run', side_effect=fake_run),
                      patch.object(run_release, 'lint', return_value={'exit_code': 0})):
                    result = run_release.orchestrate(level, root / 'candidate.zip', root, 10, 30_000, set())
                if level == 2:
                    self.assertEqual(result['preflight']['exit_code'], 0)
                    self.assertEqual(result['rig']['exit_code'], 1)
                    self.assertNotIn('disk-full', result)
                    self.assertNotIn('settings-save-crash', result)
                    continue
                self.assertEqual(commands, [])
                self.assertEqual(result['disk-full']['exit_code'], 1)
                self.assertEqual(result['settings-save-crash']['exit_code'], 1)
                self.assertNotIn('preflight', result)
                self.assertNotIn('rig', result)
                self.assertNotIn('mutation', result)
                self.assertNotIn('soak', result)

    def test_level_three_rechecks_recovery_proof_before_mutation_and_soak(self):
        disk_full_current = True

        def retained(root, path, lane, archive, level, require_zip=None):
            if lane == 'pairwise' or (lane == 'disk-full' and not disk_full_current):
                return None
            return {'reused': True, 'exit_code': 0}

        def run_pairwise(command, log, timeout):
            nonlocal disk_full_current
            self.assertIn('tools/rig/run_pairwise.py', command)
            disk_full_current = False
            return {'command': command, 'exit_code': 0}

        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as temporary:
            root = Path(temporary)
            with (patch.object(run_release, 'ROOT', root), patch.object(run_release, 'BASE', {}),
                  patch.object(run_release, 'reusable', side_effect=retained),
                  patch.object(run_release, 'run', side_effect=run_pairwise),
                  patch.object(run_release, 'lint', return_value={'exit_code': 0})):
                result = run_release.orchestrate(3, root / 'candidate.zip', root, 10, 30_000, set())
            self.assertEqual(result['pairwise']['exit_code'], 0)
            self.assertEqual(result['disk-full']['exit_code'], 1)
            self.assertNotIn('mutation', result)
            self.assertNotIn('soak', result)

    def test_collector_binds_loaded_discovery_and_transitive_release_helper(self):
        from rig import run_matrix as matrix
        import discovery_evidence, release_evidence
        loaded=dict(matrix.LOADED_STARTUP_SOURCES)
        for module in [discovery_evidence, release_evidence]:
            path=Path(module.__file__).resolve()
            self.assertEqual(loaded.get(path),sha256(path),str(path))

    def test_fault_seed_step_count_is_collected_without_treating_it_as_a_journey(self):
        from rig import run_matrix as matrix
        from test_release_counts import seed_observation
        before={'version':'1.2.0.42','sourceSha256':'1'*64,'dllSha256':'2'*64,'zipSha256':'3'*64}
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary);journeys=root/'journeys';journeys.mkdir()
            (root/'run-summary.json').write_text(json.dumps({'runtimeVersion':'12.2','releaseEligible':True,
                'pluginDllSha256':before['dllSha256'],'pluginZipSha256':before['zipSha256']}),encoding='utf-8')
            (journeys/'program-receipt.json').write_text(json.dumps({'records':[{'name':'fault-seed-28','status':'pass',
                'observations':{'steps':1,'faults':1}}]}),encoding='utf-8')
            trace=journeys/'seed-28.json';raw=seed_observation(28);trace.write_text(json.dumps(raw),encoding='utf-8')
            execution={'name':'12.2-faults','passed':True,'receiptDirectory':str(root)}
            def collect():
                with patch.object(matrix,'identity',return_value=before),patch.object(matrix,'write_receipt') as write:
                    matrix.aggregate(1,root/'candidate.zip',before,{},[execution])
                return {call.args[0].name:call.args[1] for call in write.call_args_list}
            receipts=collect()
            fault=receipts['fault-verification.json']
            self.assertEqual(fault['fault_conditions'],1)
            self.assertEqual(receipts['a11y-verification.json']['tests'],[])
            self.assertEqual(receipts['screenshot-verification.json']['tests'],[])
            self.assertTrue(fault['passed'])
            relative=trace.relative_to(ROOT).as_posix();digest=sha256(trace)
            self.assertEqual(fault['tests'][0]['trace'],{'path':relative,'sha256':digest})
            raw.pop('resourceObservations');trace.write_text(json.dumps(raw),encoding='utf-8')
            rejected=collect()['fault-verification.json']
            self.assertFalse(rejected['passed'])
            self.assertEqual(rejected['fault_conditions'],0)
            self.assertTrue(any('resource' in reason for reason in rejected['gaps']))
            self.assertEqual(fault['consumed_inputs'][relative],digest)

    def test_release_fault_jobs_use_the_owned_shared_library_fixture(self):
        from rig import run_matrix as matrix
        from rig import recovery
        runtime=Path('jellyfin-runtime')
        for level,count in [(2,'200'),(3,'1000')]:
            with patch.dict(sys.modules,{'recovery':recovery}):
                job=[row for row in matrix.required_jobs(level,{'12.2':runtime}) if row[0]=='12.2-faults']
            self.assertEqual(job,[('12.2-faults',runtime,[
                '--program','--lane','faults','--library','small','--fault-shared-library','--journeys=','--seeds',count,
            ])])

    def test_discovery_is_a_mandatory_full_release_lane(self):
        self.assertEqual(run_release.EXTRA.get('discovery'),'discovery-verification.json')
    def test_label_only_discovery_cannot_be_reused_as_a_passing_native_floor(self):
        from release_cache import reusable
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary);path=root/'receipt.json';path.write_text(json.dumps({'passed':True,'hashes':{'input.py':'0'*64},'tests':[{'name':'M4 all three labels','passed':True}],'historicalPassed':True,'currentPassed':True}))
            with patch('release_cache.validate_hashes',return_value=[]),patch('release_evidence.identity',return_value={}):self.assertIsNone(reusable(root,path,'discovery',None,3))
    def test_full_collect_requires_discovery_even_when_its_input_selection_is_missing(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary);inventory=root/'plugin/tests/behaviours.yaml';inventory.parent.mkdir(parents=True);inventory.write_text('{"behaviours":[]}',encoding='utf-8');(root/'.test-results').mkdir()
            with patch.object(run_release,'ROOT',root),patch.object(run_release,'BASE',{}),patch.object(run_release,'identity',return_value={}),patch.object(run_release,'derive_counts',return_value=({},[])):
                self.assertNotIn('discovery',run_release.collect(1,None,{})['lanes'])
                for level in [2,3]:
                    result=run_release.collect(level,None,{});self.assertFalse(result['lanes']['discovery']['passed']);self.assertIn('receipt missing: discovery-verification.json',result['lanes']['discovery']['errors'])
    def test_missing_discovery_selection_blocks_long_release_campaigns(self):
        commands=[]
        def retained(root,path,lane,archive,level,require_zip=None):return None if lane=='discovery' else {'reused':True,'exit_code':0}
        def fake_run(command,log,timeout):commands.append(command);return {'command':command,'exit_code':0,'log':str(log)}
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary)
            with patch.object(run_release,'ROOT',root),patch.object(run_release,'BASE',{}),patch.object(run_release,'reusable',side_effect=retained),patch.object(run_release,'run',side_effect=fake_run),patch.object(run_release,'lint',return_value={'exit_code':0}):result=run_release.orchestrate(3,root/'candidate.zip',root,10,30000,set())
            self.assertEqual(result['discovery']['exit_code'],1);self.assertNotIn('soak',result);self.assertNotIn('mutation',result)
            command=next(command for command in commands if 'tools/discovery_evidence.py' in command);self.assertIn('--release-inputs',command);self.assertIn(str(root/'current-discovery-inputs.json'),command)
    def test_release_verifier_requires_every_scheduled_base_gate(self):
        from release_evidence import BASE_LANES
        self.assertEqual(set(run_release.BASE)|{'lint'},BASE_LANES)

    def test_failed_browser_checks_stop_before_the_native_matrix(self):
        for lane, exit_code in [('native-browser', 1), ('geometry-chromium', None),
                                ('native-browser', 0), ('geometry-chromium', 0)]:
            commands = []
            completed = set()

            def retained(root, path, name, archive, level, require_zip=None):
                if name in {lane, 'rig', 'preflight-validation'} or (name == 'appearance-webkit' and name not in completed):
                    return None
                return {'reused': True, 'exit_code': 0}

            def fake_run(command, log, timeout):
                commands.append(command)
                if log.stem == 'appearance-webkit':
                    completed.add(log.stem)
                return {'command': command, 'exit_code': exit_code if log.stem == lane else 0}

            with self.subTest(lane=lane, exit_code=exit_code), tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as temporary:
                root = Path(temporary)
                with (patch.object(run_release, 'ROOT', root), patch.object(run_release, 'BASE', {}),
                      patch.object(run_release, 'reusable', side_effect=retained),
                      patch.object(run_release, 'run', side_effect=fake_run),
                      patch.object(run_release, 'lint', return_value={'exit_code': 0})):
                    result = run_release.orchestrate(2, root / 'exact.zip', root, 10, 30_000, {lane})
                self.assertEqual(result[lane]['exit_code'], 1 if exit_code == 0 else exit_code)
                if exit_code == 0:
                    self.assertIn('Missing, stale or failed browser evidence', result[lane]['error'])
                self.assertEqual(result['appearance-webkit']['exit_code'], 0)
                self.assertNotIn('preflight', result)
                self.assertNotIn('rig', result)
                self.assertFalse(any('tools/rig/run_matrix.py' in command for command in commands))

    def test_failed_short_preflight_or_its_budget_validator_never_starts_full_matrix(self):
        for failing in ['preflight','preflight-validation']:
            commands=[]
            def retained(root,path,lane,archive,level,require_zip=None):return None if lane in {'rig','preflight-validation'} else {'reused':True,'exit_code':0}
            def fake_run(command,log,timeout):commands.append(command);return {'command':command,'exit_code':1 if log.stem==failing else 0,'log':str(log)}
            with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
                folder=Path(temporary)
                with patch.object(run_release,'ROOT',folder),patch.object(run_release,'BASE',{}),patch.object(run_release,'reusable',side_effect=retained),patch.object(run_release,'run',side_effect=fake_run),patch.object(run_release,'lint',return_value={'exit_code':0}):results=run_release.orchestrate(3,folder/'exact.zip',folder,10,30000,set())
            self.assertEqual(results[failing]['exit_code'],1);self.assertNotIn('rig',results);self.assertNotIn('mutation',results);self.assertNotIn('soak',results)
            self.assertEqual(len(commands),1 if failing=='preflight' else 2);self.assertIn('--preflight',commands[0])
    def test_successful_matrix_process_cannot_hide_failed_independent_corpus_receipt(self):
        commands=[]
        def retained(root,path,lane,archive,level,require_zip=None):return None if lane=='endpoint-faults' else {'reused':True,'exit_code':0}
        def fake_run(command,log,timeout):commands.append(command);return {'command':command,'exit_code':0,'log':str(log)}
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            folder=Path(temporary)
            with patch.object(run_release,'ROOT',folder),patch.object(run_release,'BASE',{}),patch.object(run_release,'reusable',side_effect=retained),patch.object(run_release,'run',side_effect=fake_run),patch.object(run_release,'lint',return_value={'exit_code':0}):results=run_release.orchestrate(3,folder/'exact.zip',folder,10,30000,set())
        self.assertEqual(results['endpoint-faults']['exit_code'],1);self.assertNotIn('mutation',results);self.assertNotIn('soak',results)
        self.assertEqual(sum('tools/rig/run_matrix.py' in command for command in commands),1)
    def test_known_failed_automated_lane_blocks_mutation_and_soak(self):
        for failing in ['controls','performance','screenshots']:
            commands=[]
            def retained(root,path,lane,archive,level,require_zip=None):return {'reused':True,'exit_code':0} if lane!=failing else None
            def fake_run(command,log,timeout):commands.append(command);return {'command':command,'exit_code':1 if log.stem==failing else 0,'log':str(log)}
            with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
                folder=Path(temporary)
                with patch.object(run_release,'ROOT',folder),patch.object(run_release,'BASE',{}),patch.object(run_release,'reusable',side_effect=retained),patch.object(run_release,'run',side_effect=fake_run),patch.object(run_release,'lint',return_value={'exit_code':0}):
                    results=run_release.orchestrate(3,folder/'exact.zip',folder,10,30000,set())
                self.assertNotIn('mutation',results,failing);self.assertNotIn('soak',results,failing)
                self.assertFalse(any('tools/rig/start_soak.py' in command for command in commands))
    def test_only_pending_human_screenshot_approval_does_not_restart_or_block_valid_long_proofs(self):
        def retained(root,path,lane,archive,level,require_zip=None):return {'reused':True,'exit_code':1 if lane=='screenshots' else 0,'approval_pending':lane=='screenshots'}
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            folder=Path(temporary)
            with patch.object(run_release,'ROOT',folder),patch.object(run_release,'BASE',{}),patch.object(run_release,'reusable',side_effect=retained),patch.object(run_release,'lint',return_value={'exit_code':0}):
                results=run_release.orchestrate(3,folder/'exact.zip',folder,10,30000,set())
            self.assertTrue(results['screenshots']['approval_pending']);self.assertTrue(results['soak']['reused']);self.assertTrue(results['mutation']['reused'])
    def test_orchestrator_invokes_real_cli_contracts_and_reuses_long_proofs(self):
        commands=[]
        def retained(root,path,lane,archive,level,require_zip=None):return {'reused':True,'exit_code':0,'command':['retained'],'receipt':str(path)}
        def fake_run(command,log,timeout):commands.append(command);return {'command':command,'exit_code':0,'log':str(log)}
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            folder=Path(temporary)
            with patch.object(run_release,'ROOT',folder),patch.object(run_release,'BASE',{}),patch.object(run_release,'reusable',side_effect=retained),patch.object(run_release,'run',side_effect=fake_run),patch.object(run_release,'lint',return_value={'exit_code':0}):
                results=run_release.orchestrate(3,folder/'exact.zip',folder,10,30000,{'pairwise','installer-interruptions','screenshots'})
            self.assertTrue(results['soak']['reused']);self.assertTrue(results['mutation']['reused'])
            pairwise=next(command for command in commands if 'tools/rig/run_pairwise.py' in command);self.assertIn('--level',pairwise);self.assertIn('--zip',pairwise)
            interruptions=next(command for command in commands if 'tools/controls/installer_interruptions.py' in command);self.assertIn('--zip',interruptions);self.assertNotIn('--level',interruptions)
            screenshots=next(command for command in commands if 'tools/screenshots.py' in command);self.assertNotIn('--approve-manifest',screenshots)
            self.assertFalse(any('tools/rig/start_soak.py' in command for command in commands),'A valid retained soak must not restart')
    def test_soak_paths_follow_the_exact_supervisor_bundle_not_newest_run(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary);bundle=root/'.test-results/rig-soak-inputs/owned';bundle.mkdir(parents=True)
            supervisor=bundle/'soak-supervisor-receipt.json';supervisor.write_text('{}')
            (bundle/'supervisor.log').write_text('startup log\n'+json.dumps({'runDirectory':'C:/Temp/velvetfin-rig/run-12'},indent=2)+'\n')
            raw=root/'.test-results/rig-receipts/run-12/journeys/soak-receipt.json';raw.parent.mkdir(parents=True);raw.write_text('{}')
            unrelated=root/'.test-results/rig-receipts/run-999/journeys/soak-receipt.json';unrelated.parent.mkdir(parents=True);unrelated.write_text('{"passed":true}')
            launch=root/'launch.log';launch.write_text(json.dumps({'status':'running','bundle':str(bundle)})+'\n')
            with patch.object(run_release,'ROOT',root):self.assertEqual(run_release.retained_soak_paths(launch),(supervisor,raw))
            (bundle/'supervisor.log').write_text('No actual runDirectory record')
            with patch.object(run_release,'ROOT',root):
                with self.assertRaises(ValueError):run_release.retained_soak_paths(launch)

    def test_soak_starts_after_mutation_finishes(self):
        mutation_finished = Event()
        soak_started = Event()
        mutation_finished_at_soak = []

        def retained(root, path, lane, archive, level, require_zip=None):
            if lane not in {'mutation', 'soak'}:
                return {'reused': True, 'exit_code': 0}
            return None

        def fake_run(command, log, timeout):
            if log.stem == 'mutation':
                soak_started.wait(1)
                mutation_finished.set()
            if log.stem == 'soak-supervisor':
                mutation_finished_at_soak.append(mutation_finished.is_set())
                soak_started.set()
                return {'exit_code': 1, 'log': str(log)}
            return {'exit_code': 0, 'log': str(log)}

        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as temporary:
            root = Path(temporary)
            with (patch.object(run_release, 'ROOT', root), patch.object(run_release, 'BASE', {}),
                  patch.object(run_release, 'reusable', side_effect=retained),
                  patch.object(run_release, 'run', side_effect=fake_run),
                  patch.object(run_release, 'lint', return_value={'exit_code': 0})):
                results = run_release.orchestrate(3, root / 'exact.zip', root, 10, 30_000, set(), public=True)
        self.assertEqual(results['mutation']['exit_code'], 0)
        self.assertEqual(results['soak']['exit_code'], 1)
        self.assertEqual(mutation_finished_at_soak, [True])

    def test_timed_out_lane_stops_its_actual_child_process(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results',prefix='lane-timeout-') as temporary:
            folder=Path(temporary);heartbeat=folder/'heartbeat.txt'
            child='import time;from pathlib import Path\np=Path('+repr(str(heartbeat))+')\nwhile True:\n p.write_text(str(time.monotonic()));time.sleep(0.03)'
            parent='import subprocess,sys,time\nsubprocess.Popen([sys.executable,"-c",'+repr(child)+'])\ntime.sleep(30)'
            result=run_lane([sys.executable,'-c',parent],folder/'lane.log',3)
            self.assertIsNone(result['exit_code']);self.assertTrue(heartbeat.is_file())
            retained=heartbeat.read_bytes();time.sleep(0.15)
            self.assertEqual(retained,heartbeat.read_bytes(),'An orphaned child continued to run after its lane timed out')
    def samples(self):
        return [{'name':profile,'profile':profile,'cpuThrottle':1,**{metric:limit/2 for metric,limit in BUDGETS[profile].items()}} for profile in ['small-lan','large-lan','large-slow-nas']]
    def test_cpu_profile_metadata_cannot_be_boolean_fractional_or_unrecorded(self):
        for throttle in [True,False,None,1.0,2]:
            samples=self.samples();samples[0]['cpuThrottle']=throttle;self.assertTrue(perf.assess(samples,BUDGETS)[1],throttle)
    def test_missing_profiles_are_gaps(self):
        tests,gaps=perf.assess([],BUDGETS)
        self.assertEqual(len(gaps),3);self.assertFalse(tests)
    def test_every_actual_budget_is_checked(self):
        samples=self.samples();self.assertFalse(perf.assess(samples,BUDGETS)[1])
        samples[0]['firstHeroMs']=1501
        self.assertTrue(any('firstHeroMs' in gap for gap in perf.assess(samples,BUDGETS)[1]))
    def test_nonfinite_or_boolean_metrics_cannot_pass(self):
        for value in [float('nan'),float('inf'),True,None,-1]:
            samples=self.samples();samples[0]['requests']=value
            self.assertTrue(perf.assess(samples,BUDGETS)[1],value)
    def test_cpu_allowance_doubles_every_listed_budget_with_zero_duplicates_and_strict_task_ceiling(self):
        for throttle in [1,4,6]:
            factor=1 if throttle==1 else 2
            samples=[{'name':profile,'profile':profile,'cpuThrottle':throttle,'maxLongTaskMs':199,**{metric:limit*factor for metric,limit in BUDGETS[profile].items()}} for profile in ['small-lan','large-lan','large-slow-nas']]
            self.assertFalse(perf.assess(samples,BUDGETS)[1])
            for sample in samples:
                for metric,limit in BUDGETS[sample['profile']].items():
                    original=sample[metric];sample[metric]=limit*factor+0.0001
                    self.assertTrue(perf.assess(samples,BUDGETS)[1],(throttle,metric));sample[metric]=original
                if throttle!=1:
                    sample['maxLongTaskMs']=200;self.assertTrue(perf.assess(samples,BUDGETS)[1]);sample['maxLongTaskMs']=199
    def test_beta_reports_throttled_budget_overruns_without_waiving_missing_measurements(self):
        for throttle in [4,6]:
            samples=self.samples();samples[0].update(cpuThrottle=throttle,maxLongTaskMs=250,firstHeroMs=9000)
            tests,gaps=perf.assess(samples,BUDGETS,report_only_throttled=True)
            self.assertFalse(gaps);self.assertTrue(tests[0]['passed']);self.assertTrue(tests[0]['report_only']);self.assertTrue(tests[0]['failures'])
            self.assertTrue(perf.assess(samples,BUDGETS)[1], 'Public validation still blocks overruns')
            samples[0]['requests']=None
            self.assertTrue(perf.assess(samples,BUDGETS,report_only_throttled=True)[1])
        samples=self.samples();samples[0]['firstHeroMs']=9000
        self.assertTrue(perf.assess(samples,BUDGETS,report_only_throttled=True)[1], 'Normal-speed budgets still block')
    def test_beta_performance_cannot_be_reused_as_public_validation(self):
        import release_cache,release_evidence
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary);out=root/'.test-results';out.mkdir()
            inventory=root/'plugin/tests/behaviours.yaml';inventory.parent.mkdir(parents=True);inventory.write_text('{"behaviours":[]}')
            proof={'passed':True,'budget_validation':True,'tests':[{'name':'4x','passed':True,'report_only':True,'failures':['firstHeroMs over budget']}]}
            path=out/'performance.json';path.write_text(json.dumps(proof))
            with patch.object(release_cache,'validate_hashes',return_value=[]):
                self.assertIsNotNone(release_cache.reusable(root,path,'performance',None,2))
                self.assertIsNone(release_cache.reusable(root,path,'performance',None,3))
            artifact={'path':path.relative_to(root).as_posix(),'sha256':release_evidence.sha256(path)}
            data={'level':3,'passed':True,'lanes':{'performance':{'passed':True,'evidence':[artifact['path']]}},'evidence':[artifact],
                  **{key:[] for key in ['gaps','manual_gaps','approval_gaps','failures','environments','executed_behaviours']}}
            with patch.object(release_evidence,'freshness',return_value=[]),patch.object(release_evidence,'validate_hashes',return_value=[]):
                gaps=release_evidence.validate_level(data,root,3)
                self.assertIn('report-only performance does not qualify for Level 3',gaps)
                self.assertIn('Exact-ZIP mobile scroll evidence is missing',gaps)
    def session(self):
        return {'forcedGC':True,'before':{'heapBytes':1000000,'domNodes':20,'listeners':5,'timers':2,'observers':1},'after':{'heapBytes':6000000,'domNodes':20,'listeners':5,'timers':2,'observers':1},'baselineCycle':10,'finalCycle':200,'homeDetailsBackCycles':200,'customizeDismissCycles':200,'accountSwitchCycles':50,'consoleErrors':[]}
    def test_real_cycle_counts_and_gc_are_required(self):
        session=self.session();self.assertFalse(perf.assess_long_sessions({'leaks':[session]},BUDGETS)[1])
        session['forcedGC']=False;self.assertTrue(perf.assess_long_sessions({'leaks':[session]},BUDGETS)[1])
        session['forcedGC']=True;session['accountSwitchCycles']=49;self.assertTrue(perf.assess_long_sessions({'leaks':[session]},BUDGETS)[1])
    def test_listener_and_heap_growth_are_not_hidden_by_other_equal_counts(self):
        session=self.session();session['after']['listeners']=6
        self.assertTrue(perf.assess_long_sessions({'leaks':[session]},BUDGETS)[1])
        session=self.session();session['after']['heapBytes']=6000001
        self.assertTrue(perf.assess_long_sessions({'leaks':[session]},BUDGETS)[1])
    def test_soak_is_eight_hours_and_hero_must_still_advance(self):
        session=measured_session();session.update(durationSeconds=28799)
        self.assertTrue(perf.assess_long_sessions({'soak':[session]},BUDGETS,True)[1])
        session['durationSeconds']=28802;self.assertFalse(perf.assess_long_sessions({'soak':[session]},BUDGETS,True)[1])
        session['heroAdvancingAtEnd']=False;self.assertTrue(perf.assess_long_sessions({'soak':[session]},BUDGETS,True)[1])
    def test_independent_leak_phases_preserve_actual_200_200_50_denominators(self):
        phases=[]
        for name,baseline,total in [('home-details-back',10,200),('customize-open-close',10,200),('account-switch',10,50),('mixed-navigation',5,50)]:
            counters={'heapBytes':1000,'domNodes':20,'listeners':5,'timers':2,'observers':1,'forcedGC':True,'listenerCensus':[],'detachedRoots':0}
            phase={'name':name,'total':total,'forcedGC':True,'before':{**counters,'iteration':baseline},'after':{**counters,'iteration':total}}
            if name=='mixed-navigation':phase['visits']=['details','home','see-all','search','home']*10
            phases.append(phase)
        self.assertFalse(perf.assess_phases(phases,BUDGETS)[1])
        self.assertIn('Missing actual leak phase: mixed-navigation',perf.assess_phases(phases[:3],BUDGETS)[1])
        phases[2]['total']=49;self.assertTrue(perf.assess_phases(phases,BUDGETS)[1])
        phases[2]['total']=50;phases[2]['after']['timers']=1
        self.assertTrue(perf.assess_phases(phases,BUDGETS)[1],'Timer counts must return exactly, including after account switches')
        self.assertTrue(perf.assess_phases(phases[:2],BUDGETS)[1],'The two 200-cycle phases cannot substitute for50 actual account switches')
    def test_native_listener_proof_rejects_unexplained_growth_at_either_gate(self):
        import subprocess

        backdrop = ['document', 'animationend', 1, 12364,
                    '/web/main.jellyfin.bundle.js?26148176bec435074cdd',
                    '5ddd1a9db7171efe85d499687015c9c9b3fe9cda5822b9e1ea83b3907a22477e']
        touch = ['detached', 'touchcancel', 0, 6865,
                 '/web/35308.0b1567d9abe0bdae4331.chunk.js',
                 '63604d28cc8b7e4654edb28bcbde4e6aba107548bb77d737f244e8cadb89dea7']
        plugin = ['document', 'animationend', 1, 12364, '/web/velvetfin/velvetfin.js', 'a'*64]
        expired = ['window', 'load', 0, 0, '', '']
        before = {'iteration':10, 'listeners':17, 'listenerCensus':[[*backdrop,10],[*touch,1],[*expired,1]]}
        after = {'iteration':200, 'listeners':208, 'listenerCensus':[[*backdrop,200],[*touch,2],[*expired,1]]}
        cases = [
            ('verified native callbacks', 'home-details-back', after, True),
            ('verified callbacks with an expired listener', 'home-details-back', {**after,'listeners':207,'listenerCensus':[[*backdrop,200],[*touch,2]]}, True),
            ('same callback in another phase', 'customize-open-close', after, False),
            ('raw growth without a census', 'home-details-back', {'iteration':200,'listeners':208}, False),
            ('wrong code hash', 'home-details-back', {**after,'listenerCensus':[[*backdrop[:-1],'f'*64,200],[*touch,2],[*expired,1]]}, False),
            ('lookalike origin', 'home-details-back', {**after,'listenerCensus':[[*backdrop[:4],'https://example.invalid'+backdrop[4],backdrop[5],200],[*touch,2],[*expired,1]]}, False),
            ('too many backdrop callbacks', 'home-details-back', {**after,'listeners':209,'listenerCensus':[[*backdrop,201],[*touch,2],[*expired,1]]}, False),
            ('too many detached handlers', 'home-details-back', {**after,'listeners':209,'listenerCensus':[[*backdrop,200],[*touch,3],[*expired,1]]}, False),
            ('Velvetfin growth offset by an expiry', 'home-details-back', {**after,'listenerCensus':[[*backdrop,200],[*touch,2],[*plugin,1]]}, False),
            ('growth outside inspected roots offset by an expiry', 'home-details-back', {**after,'listenerCensus':[[*backdrop,200],[*touch,2]]}, False),
            ('duplicate callback census row', 'home-details-back', {**after,'listenerCensus':[[*backdrop,199],[*backdrop,1],[*touch,2],[*expired,1]]}, False),
        ]
        for label,name,final,passes in cases:
            with self.subTest(replayer='independent', case=label):
                phase = {'name':name,'total':200,'forcedGC':True}
                counters = {'heapBytes':1000,'domNodes':20,'timers':2,'observers':1,'forcedGC':True}
                phase.update(before={**counters,**before},after={**counters,**final})
                self.assertIs(perf.assess_phases([phase], BUDGETS)[0][0]['passed'], passes)
        node = subprocess.run(['node','-e', '''
            const fs = require('node:fs');
            const {listenerGrowth} = require('./plugin/tools/rig/e2e/leaks');
            const {cases, before, budget} = JSON.parse(fs.readFileSync(0, 'utf8'));
            console.log(JSON.stringify(cases.map(([, phase, after]) => listenerGrowth(phase, before, after, budget).passed)));
        '''], cwd=ROOT, input=json.dumps(dict(cases=cases,before=before,budget=BUDGETS['leaks'])),
            capture_output=True, text=True)
        self.assertEqual(node.returncode, 0, node.stderr)
        self.assertEqual(json.loads(node.stdout), [case[-1] for case in cases])

    def test_mixed_navigation_leak_gate_checks_all_visits_and_independent_detached_count(self):
        import subprocess

        counters = {'heapBytes':1000,'domNodes':20,'listeners':5,'timers':2,'observers':1,
                    'forcedGC':True,'listenerCensus':[],'detachedRoots':0}
        visits = ['details','home','see-all','search','home']*10
        phase = {'name':'mixed-navigation','total':50,'forcedGC':True,'visits':visits,
                 'before':{**counters,'iteration':5},'after':{**counters,'iteration':50,'heapBytes':1100}}
        backdrop = ['document', 'animationend', 1, 12364,
                    '/web/main.jellyfin.bundle.js?26148176bec435074cdd',
                    '5ddd1a9db7171efe85d499687015c9c9b3fe9cda5822b9e1ea83b3907a22477e']
        native = {**phase, 'after':{**phase['after'], 'listeners':14, 'listenerCensus':[[*backdrop,9]]}}
        plugin = ['document', 'animationend', 1, 12364, '/web/velvetfin/velvetfin.js', 'a'*64, 1]

        def measured(record):
            return perf.assess_phases([record], BUDGETS)[0][0]['passed']

        invalid_samples = [{**phase, 'after':{**phase['after'],**invalid}} for invalid in (
            {'heapBytes':1101}, {'heapBytes':899}, {'detachedRoots':1}, {'detachedRoots':False},
            {'detachedRoots':None}, {'timers':3})]
        invalid_native = [{**native, 'after':{**native['after'],**invalid}} for invalid in (
            {'listeners':15, 'listenerCensus':[[*backdrop,10]]},
            {'listenerCensus':[[*backdrop[:-1],'f'*64,9]]},
            {'listeners':15, 'listenerCensus':[[*backdrop,9],plugin]},
            {'listeners':15}, {'detachedRoots':1})]
        invalid_visits = [{**phase,'visits':visits[:-1]}, {**phase,'visits':['home']*50}]
        cases = [phase,native,*invalid_samples,*invalid_native,*invalid_visits]
        expected = [True,True]+[False]*(len(cases)-2)

        jquery = '/web/node_modules.jquery.bundle.js'
        jquery_hash = 'af171954fd539e35a4c2c78d642b8c125388c4116bf1f2bf8aa3bcf13620fc74'
        witnesses = [[17,'jQuerySupport','l','DIV',1,50985,jquery,jquery_hash],
                     [20,'jQuerySupport','c','DIV',1,50985,jquery,jquery_hash],
                     [23,'jQuery','Gt','A',1,1211,jquery,jquery_hash]]
        roots = {'detachedRoots':3, 'detachedRootIds':[17,20,23], 'detachedRootWitnesses':witnesses}
        stock = {**phase, 'before':{**phase['before'],**roots}, 'after':{**phase['after'],**roots}}
        wrong_witnesses = [
            [*witnesses[:2], [*witnesses[2][:-1], 'f'*64]],
            [*witnesses[:2], [*witnesses[2][:5], 1212, jquery, jquery_hash]],
            [*witnesses[:2], [24, *witnesses[2][1:]]],
            [*witnesses[:2], [23, *witnesses[0][1:]]],
            [*witnesses, witnesses[2]],
            witnesses[:2]
        ]
        cases.extend([stock, {**stock, 'before':phase['before']},
            {**stock, 'after':{**stock['after'], 'detachedRoots':4, 'detachedRootIds':[17,20,23,25]}},
            {**stock, 'after':{**stock['after'], 'detachedRootIds':[17,20,20]}},
            *[{**stock, 'after':{**stock['after'], 'detachedRootWitnesses':rows}} for rows in wrong_witnesses]])
        expected.extend([True]+[False]*(3+len(wrong_witnesses)))
        main = '/web/main.jellyfin.bundle.js'
        main_hash = backdrop[5]
        links = [['p',1,328445,main,main_hash],['o',1,314196,main,main_hash]]
        anchor = [25,'DashboardAnchor','o','A',1,466823,main,main_hash,links]
        owned = {'detachedRoots':4, 'detachedRootIds':[17,20,23,25], 'detachedRootWitnesses':[*witnesses,anchor]}
        native_dashboard = {**phase,'before':{**phase['before'],**owned},'after':{**phase['after'],**owned}}
        wrong_links = [anchor[:-1], [*anchor[:-1], links[::-1]],
                       [*anchor[:-1], [links[0], [*links[1][:-1], 'f'*64]]]]
        cases.extend([native_dashboard, {**native_dashboard, 'before':stock['before']},
            *[{**native_dashboard, 'after':{**native_dashboard['after'], 'detachedRootWitnesses':[*witnesses,row]}}
              for row in wrong_links]])
        expected.extend([True,False,*([False]*len(wrong_links))])
        selection = ['gr',1,114360,'/web/node_modules.react-dom.bundle.js',
                     'd40ac0dd2fca0fa59eba45b1205c416950173bcd493af3ae237be2c7961da78c']
        search_before = {**native_dashboard['before'], 'detachedRoots':5, 'detachedRootIds':[17,20,23,25,27],
                         'nativeSearchRoot':{'source':selection, 'page':27, 'input':28, 'attributes':[]}}
        search_after = {**native_dashboard['after'], 'detachedRoots':7, 'detachedRootIds':[17,20,23,25,30,32,33],
                        'nativeSearchRoot':{'source':selection, 'page':30, 'input':31, 'attributes':[[32,'id'],[33,'class']]}}
        search = {**native_dashboard,'before':search_before,'after':search_after}
        search_failures = [
            {**search,'before':native_dashboard['before']},
            {**search,'after':{**search_after,'detachedRootIds':[17,20,23,25,30,32,34]}},
        ]
        for bad_root in (
            {'source':[*selection[:-1],'e'*64]}, {'source':selection[:-2]+['/web/velvetfin.js',selection[-1]]},
            {'source':[selection[0],True,*selection[2:]]},
            {'page':31}, {'input':30}, {'input':True}, {'input':17},
            {'attributes':[[32,'id'],[33,'id']]}, {'attributes':[[32,'id'],[32,'class']]},
            {'attributes':[[32,'id'],[33,'data-unproven']]},
        ):
            search_failures.append({**search,'after':{**search_after,'nativeSearchRoot':{**search_after['nativeSearchRoot'],**bad_root}}})
        cases.extend([search,*search_failures])
        expected.extend([True]+[False]*len(search_failures))
        self.assertEqual([measured(case) for case in cases], expected)
        self.assertFalse(measured({**phase,'after':{**phase['after'],'iteration':49}}))
        self.assertFalse(measured({**phase,'before':{**phase['before'],'iteration':10}}))

        result = subprocess.run(['node','-e', '''
            const {measurePhases} = require('./plugin/tools/rig/e2e/leaks');
            const {cases,limits} = JSON.parse(require('node:fs').readFileSync(0,'utf8'));
            (async () => {
                const reports = [];
                for (const item of cases) {
                    const phases = [], checkpoints = [];
                    const actions = [['mixed-navigation',50,i => item.visits[i-1]]];
                    const measure = (_name,iteration) => {
                        checkpoints.push(iteration);
                        return iteration===5 ? item.before : item.after;
                    };
                    const passed = await measurePhases(actions,{measure,limits,phases,drain:()=>{}});
                    reports.push({passed,checkpoints});
                }
                console.log(JSON.stringify(reports));
            })().catch(error => { console.error(error);process.exitCode=1; });
        '''],cwd=ROOT,input=json.dumps(dict(cases=cases,limits=BUDGETS['leaks'])),capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual(json.loads(result.stdout),[{'passed':passed,'checkpoints':[5,50]} for passed in expected])
    def test_leak_runner_rejects_missing_archive_or_seal_before_runtime_setup(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as temporary:
            directory = Path(temporary)
            source = directory / 'source'
            source.mkdir()
            archive = directory / 'candidate.zip'
            archive.touch()
            command = [sys.executable, '-B', str(ROOT / 'tools/rig/rig.py'), '--jellyfin',
                       str(directory / 'missing-runtime'), '--program', '--lane', 'leaks']
            for plugin in (source, archive):
                with self.subTest(plugin=plugin.name):
                    result = subprocess.run([*command, '--plugin', str(plugin)], cwd=ROOT,
                                            capture_output=True, text=True)
                    self.assertEqual(result.returncode, 2, result.stderr)
                    self.assertIn('leak lane requires a sealed candidate ZIP', result.stderr)
                    self.assertNotIn('no Jellyfin runtime found', result.stderr)
            (directory / 'candidate-verification.json').touch()
            for args in ([*command, '--plugin', str(archive)],
                         [*command[:-1], 'journeys', '--plugin', str(source)]):
                result = subprocess.run(args, cwd=ROOT, capture_output=True, text=True)
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertIn('no Jellyfin runtime found', result.stderr)

    def test_leak_runner_starts_with_the_native_sign_in_action(self):
        import subprocess

        program = '''
            const assert = require('node:assert/strict');
            const fs = require('node:fs');
            const {mock} = require('node:test');
            const native = require('./plugin/tools/rig/e2e/native-session');
            const run = require('./plugin/tools/rig/e2e/run');
            const metrics = require('./plugin/tools/rig/e2e/metrics');
            const extra = require('./plugin/tools/rig/e2e/journeys-extra');
            const base = 'http://127.0.0.1:8197/', actor = {Name:'viewer',Password:'fixture',Id:'example-id'};
            const signedIn = new Error('stop after the native sign-in action');
            const page = {context:{close:async () => {}, newCDPSession:async () => ({on(){},async send(){}})}};
            const browser = {async newPage(options) { assert.deepEqual(options,{longRunTelemetry:true,captureSeededTimeouts:true}); return page; }};
            const movies=Array.from({length:6},(_,index)=>({Id:'movie'+index,BackdropImageTags:['art']}));
            const series={Id:'series',BackdropImageTags:['series-art']};
            const configured=[];
            mock.method(extra,'admin',async () => ({UserId:actor.Id}));
            mock.method(run,'apiGet',async (_base,_actor,route) => {
                const url=new URL(route,base);
                if(url.pathname==='/UserViews')return {Items:[
                    {Id:'films',Name:'Movies',CollectionType:'movies'},
                    {Id:'shows',Name:'TV Shows',CollectionType:'tvshows'}
                ]};
                return {Items:url.searchParams.get('ParentId')==='films'?movies:[series]};
            });
            mock.method(extra,'call',async (_base,_actor,method,route)=>{
                const url=new URL(route,base);
                assert.equal(method,'POST');
                assert.equal(url.pathname,'/Collections');
                assert.equal(url.searchParams.get('name'),'Rig Leak Featured');
                assert.deepEqual(url.searchParams.get('ids').split(','),[...movies,series].map(item=>item.Id));
                return {Id:'fixture-collection'};
            });
            mock.method(extra,'config',async (_base,patch)=>configured.push(patch));
            mock.method(native,'createPage',async () => { throw Error('leak setup used a persisted credential seed'); });
            mock.method(run,'signIn',async (...args) => {
                assert.deepEqual(args,[page,base,actor.Name,actor.Password,actor.Id]);
                assert.deepEqual(configured,[{HeroSource:'collection',HeroCollection:'Rig Leak Featured',HeroCount:7}],
                    'both authenticated accounts must use the same mixed Featured catalog');
                throw signedIn;
            });
            mock.method(metrics,'createTelemetryDrain',() => async () => {});
            const {run: leaks} = require('./plugin/tools/rig/e2e/leaks');
            const readFile = fs.readFileSync;
            const writeFile = fs.writeFileSync;
            process.env.VELVETFIN_RIG_RUN = 'owned-fixture';
            mock.method(fs,'readFileSync',(name,...args) => String(name).endsWith('run-summary.json')
                ? JSON.stringify({identity:{}}) : readFile(name,...args));
            mock.method(fs,'writeFileSync',(name,...args) => {if (!String(name).endsWith('leak-receipt.json')) writeFile(name,...args);});
            assert.rejects(leaks(browser,{base,user:actor.Name,password:actor.Password,people:{viewer:actor},output:'owned-fixture'}),
                error => error === signedIn).catch(error => { console.error(error); process.exitCode=1; });
        '''
        result = subprocess.run(['node','-e',program],cwd=ROOT,capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)

    def test_leak_runner_records_later_phases_after_a_failed_budget(self):
        import subprocess

        program = '''
            const fs = require('node:fs');
            const {measurePhases} = require('./plugin/tools/rig/e2e/leaks');
            const limits = JSON.parse(fs.readFileSync(0, 'utf8'));
            const names = ['home-details-back', 'customize-open-close', 'account-switch'];
            const phases = [], measured = [], executed = [];
            const actions = names.map(name => [name, 11, iteration => {if (iteration === 11) executed.push(name);}]);
            const measure = (name, iteration) => {
                measured.push([name, iteration]);
                return {heapBytes:0, domNodes:0, listeners:0, timers:name === names[0] && iteration === 11 ? 1 : 0,
                    observers:0, listenerCensus:[]};
            };
            measurePhases(actions, {measure, drain:() => {}, limits, phases}).then(passed => {
                process.stdout.write(JSON.stringify({passed, measured, executed, results:phases.map(phase => phase.passed)}));
            }).catch(error => {console.error(error);process.exitCode=1;});
        '''
        result = subprocess.run(['node','-e',program],cwd=ROOT,input=json.dumps(BUDGETS['leaks']),
                                capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)
        names = ['home-details-back','customize-open-close','account-switch']
        self.assertEqual(json.loads(result.stdout),{
            'passed':False,'measured':[[name,iteration] for name in names for iteration in [10,11]],
            'executed':names,'results':[False,True,True],
        })
    def test_account_switch_compares_same_driver_callbacks_across_numbered_frames(self):
        import subprocess

        cursor = ['window','mousemove',7894,21,'']
        first = 'c024ebcf89d72626d388bde16a978067b3194497045425f06dccb7eb9e646a76'
        last = '22aeeb81a99bc9f5a9412d51f1900f71ace8b45d85a4508c389db533693e593d'
        before = {'listeners':10,'listenerCensus':[[*cursor,first,1]]}
        cases = [
            ('account-switch',{'listeners':10,'listenerCensus':[[*cursor,last,1]]},True),
            ('account-switch',{'listeners':11,'listenerCensus':[[*cursor,last,2]]},False),
            ('account-switch',{'listeners':11,'listenerCensus':[[*cursor,last,1],[*cursor,first,1]]},False),
            ('account-switch',{'listeners':10,'listenerCensus':[[*cursor[:-1],'/web/velvetfin/velvetfin.js',last,1]]},False),
            ('account-switch',{'listeners':10,'listenerCensus':[[*cursor,last[:-1]+'0',1]]},False),
            ('home-details-back',{'listeners':10,'listenerCensus':[[*cursor,last,1]]},False),
        ]
        for phase,after,passes in cases:
            self.assertEqual(not perf.listener_errors(phase,before,after,BUDGETS['leaks']),passes)
        program = '''
            const input=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
            const {listenerGrowth}=require('./plugin/tools/rig/e2e/leaks');
            console.log(JSON.stringify(input.cases.map(([phase,after])=>listenerGrowth(phase,input.before,after,input.limits).passed)));
        '''
        result=subprocess.run(['node','-e',program],cwd=ROOT,input=json.dumps(dict(cases=cases,before=before,limits=BUDGETS['leaks'])),
                              capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual(json.loads(result.stdout),[case[-1] for case in cases])
    def test_immutable_consumed_bundle_survives_unrelated_tool_edits_but_rejects_tampering(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results',prefix='consumed-inputs-') as temporary:
            root=Path(temporary);project=root/'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
            project.parent.mkdir(parents=True);project.write_text('<Project><Version>1.2.0.20</Version></Project>')
            dll=project.parent/'bin/Release/net10.0/Jellyfin.Plugin.Velvetfin.dll';dll.parent.mkdir(parents=True);dll.write_bytes(b'frozen dll')
            runner=root/'tools/snapshot/runner.py';runner.parent.mkdir(parents=True);runner.write_text('print("frozen runner")')
            inputs=capture_inputs([runner],root);receipt=root/'receipt.json'
            write_receipt(receipt,{'passed':True,'consumed_inputs':inputs},root)
            data=json.loads(receipt.read_text());self.assertFalse(freshness(data,root))
            (root/'tools/unrelated.py').write_text('print("new unrelated test")')
            self.assertFalse(freshness(data,root),'An unrelated test must not invalidate eight hours of a frozen runner')
            runner.write_text('print("changed runner")')
            self.assertTrue(any('consumed test bundle' in error for error in freshness(data,root)))
            runner.write_text('print("frozen runner")');project.write_text(project.read_text()+'<!-- production changed -->')
            self.assertTrue(any('sourceSha256' in error for error in freshness(data,root)))


class PrivateBetaSoakWaiver(unittest.TestCase):
    def test_private_waiver_skips_only_soak_and_keeps_mutation(self):
        commands=[]
        def retained(root,path,lane,archive,level,require_zip=None):
            return None if lane=='mutation' else {'reused':True,'exit_code':0}
        def fake_run(command,log,timeout):
            commands.append(command);return {'command':command,'exit_code':0,'log':str(log)}
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            folder=Path(temporary)
            with patch.object(run_release,'ROOT',folder),patch.object(run_release,'BASE',{}),patch.object(run_release,'private_beta_soak_waiver',return_value=True),patch.object(run_release,'reusable',side_effect=retained),patch.object(run_release,'run',side_effect=fake_run),patch.object(run_release,'lint',return_value={'exit_code':0}):
                result=run_release.orchestrate(3,folder/'exact.zip',folder,10,30000,set())
            self.assertIn('mutation',result)
            self.assertTrue(any('tools/mutation/run_mutation.py' in command for command in commands))
            self.assertFalse(any('tools/rig/start_soak.py' in command for command in commands))
            self.assertNotIn('soak',result)

    def test_waiver_is_explicit_private_version_scoped_and_public_rejects_it(self):
        from release_evidence import private_beta_soak_waiver, validate_level
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary); policy=root/'tools/release-policy.json';policy.parent.mkdir(parents=True)
            project=root/'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj';project.parent.mkdir(parents=True);project.write_text('<Project><Version>1.2.0.20</Version></Project>')
            policy.write_text(json.dumps({'private_beta_soak_waiver':{'version':'1.2.0.20','status':'not_performed','authorization':'user explicitly waived eight-hour soak for private beta'}}))
            self.assertTrue(private_beta_soak_waiver(root))
            self.assertFalse(private_beta_soak_waiver(root,public=True))
            project.write_text('<Project><Version>1.2.0.21</Version></Project>')
            self.assertFalse(private_beta_soak_waiver(root))

    def test_public_runner_schedules_actual_soak_even_if_waiver_helper_returns_true(self):
        commands=[]
        def retained(root,path,lane,archive,level,require_zip=None):
            return None if lane=='soak' else {'reused':True,'exit_code':0}
        def fake_run(command,log,timeout):
            commands.append(command);return {'command':command,'exit_code':1 if 'tools/rig/start_soak.py' in command else 0,'log':str(log)}
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary)
            with patch.object(run_release,'ROOT',root),patch.object(run_release,'BASE',{}),patch.object(run_release,'private_beta_soak_waiver',return_value=True),patch.object(run_release,'reusable',side_effect=retained),patch.object(run_release,'run',side_effect=fake_run),patch.object(run_release,'lint',return_value={'exit_code':0}):
                result=run_release.orchestrate(3,root/'candidate.zip',root,10,30000,set(),public=True)
            self.assertTrue(any('tools/rig/start_soak.py' in command for command in commands))
            self.assertNotEqual(result['soak']['exit_code'],0)

    def test_waived_collection_reports_not_performed_without_passing_lane(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary);inventory=root/'plugin/tests/behaviours.yaml';inventory.parent.mkdir(parents=True);inventory.write_text('{"behaviours":[]}');(root/'.test-results').mkdir()
            with patch.object(run_release,'ROOT',root),patch.object(run_release,'BASE',{}),patch.object(run_release,'identity',return_value={}),patch.object(run_release,'derive_counts',return_value=({},[])),patch.object(run_release,'private_beta_soak_waiver',return_value=True):
                result=run_release.collect(3,None,{})
            self.assertEqual(result['soak_status']['status'],'not_performed')
            self.assertNotIn('soak',result['lanes'])
            for lane in ['mutation','proxy','performance','leaks']:
                self.assertFalse(result['lanes'][lane]['passed'])

    def test_public_validation_rejects_waiver_and_fake_soak(self):
        from release_evidence import validate_level
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary);inventory=root/'plugin/tests/behaviours.yaml';inventory.parent.mkdir(parents=True);inventory.write_text('{"behaviours":[]}')
            receipt={'level':3,'passed':True,'gaps':[],'manual_gaps':[],'approval_gaps':[],'failures':[],'environments':[{}],'executed_behaviours':[],'evidence':[],'verified_behaviours':0,'total_behaviours':0,'lanes':{},'soak_status':{'status':'not_performed','waived':True,'scope':'private beta 1.2.0.20','authorization':'user explicitly waived eight-hour soak for private beta'}}
            with patch('release_evidence.freshness',return_value=[]),patch('release_evidence.private_beta_soak_waiver',return_value=True):
                errors=validate_level(receipt,root,3,public=True)
            self.assertTrue(any('soak' in error.lower() for error in errors))
            self.assertTrue(any('mutation' in error for error in errors))
            self.assertTrue(any('disk-full' in error for error in errors))
            self.assertTrue(any('settings-save-crash' in error for error in errors))

    def test_private_waiver_rejects_a_fabricated_passing_soak_lane(self):
        from release_evidence import validate_level
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary);inventory=root/'plugin/tests/behaviours.yaml';inventory.parent.mkdir(parents=True);inventory.write_text('{"behaviours":[]}')
            receipt={'level':3,'passed':True,'gaps':[],'manual_gaps':[],'approval_gaps':[],'failures':[],'environments':[{}],'executed_behaviours':[],'evidence':[],'verified_behaviours':0,'total_behaviours':0,'lanes':{'soak':{'passed':True,'evidence':['fake.json']}},'soak_status':{'status':'not_performed','waived':True,'scope':'private beta 1.2.0.20','authorization':'user explicitly waived eight-hour soak for private beta'}}
            with patch('release_evidence.freshness',return_value=[]),patch('release_evidence.private_beta_soak_waiver',return_value=True):
                errors=validate_level(receipt,root,3)
            self.assertTrue(any('soak' in error.lower() for error in errors))
    def test_report_displays_waiver(self):
        from verify_release import release_report
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary);out=root/'.test-results';out.mkdir();(out/'release-level-3.json').write_text(json.dumps({'soak_status':{'status':'not_performed','waived':True,'scope':'private beta 1.2.0.20','authorization':'user explicitly waived eight-hour soak for private beta'}}))
            with patch('verify_release.validate_level',return_value=[]),patch('verify_release.validate_level_counts',return_value=[]),patch('verify_release.validate_backend_references',return_value=[]),patch('verify_release.identity',return_value={}),patch('verify_release.signature_errors',return_value=[]):
                report=release_report(root,required_level=3)
            self.assertEqual(report['soak_status']['status'],'not_performed')
            self.assertIn('not performed', (out/'release-report.html').read_text(encoding='utf-8').lower())


if __name__=='__main__':
    inputs=[Path(__file__),ROOT/'tools/release_evidence.py',ROOT/'tools/release_counts.py',ROOT/'tools/run_release.py',ROOT/'tools/test_result_receipt.py',ROOT/'tools/perf/check_performance.py',ROOT/'tools/perf/budgets.json',ROOT/'tools/soak_proof.py',ROOT/'tools/test_soak_proof.py',ROOT/'tools/test_preflight.py',ROOT/'tools/rig/validate_preflight.py',ROOT/'tools/navigation_evidence.py',ROOT/'tools/test_navigation_evidence.py',ROOT/'tools/test_scan_wait.py',ROOT/'tools/rig/scan_wait.py',ROOT/'tools/rig/measurement_gate.py',ROOT/'tools/corpus_evidence.py',ROOT/'tools/discovery_evidence.py',ROOT/'tools/image_evidence.py',ROOT/'tools/journey_evidence.py',ROOT/'tools/availability_evidence.py',ROOT/'tools/websocket_evidence.py',ROOT/'tools/server_log_evidence.py',ROOT/'tools/rig/server_log.py',ROOT/'tools/provider_evidence.py',ROOT/'tools/rig/offline_providers.py',ROOT/'tools/fixtures/jellyfin/library-provider-options-12.2.json',ROOT/'tools/test_server_log_evidence.py',ROOT/'tools/test_corpus_evidence.py',ROOT/'tools/test_image_evidence.py',ROOT/'tools/rig/run_matrix.py',ROOT/'tools/test_offline_webroot.py',ROOT/'tools/rig/offline_webroot.py',ROOT/'tools/conflict_evidence.py',ROOT/'tools/test_conflict_evidence.py',ROOT/'tools/rig/rig.py',ROOT/'tools/rig/library_fingerprint.py',ROOT/'tools/test_fixture_cache.py',ROOT/'tools/test_library_fingerprint.py',ROOT/'tools/rig/fixture_clone.py',ROOT/'tools/test_fixture_clone.py']
    inputs.extend([ROOT/'tools/test_offline_process_identity.py',ROOT/'tools/rig/proxy_lane.py',ROOT/'tools/rig/disk_full_install.py',ROOT/'tools/controls/installer_interruptions.py',ROOT/'tools/flat_package.py'])
    inputs.extend([ROOT/'tools/check_installer.py',ROOT/'tools/real/run-probe.sh',ROOT/'tools/real/probe-run.js'])
    inputs.append(ROOT/'tools/server_string_evidence.py')
    inputs.extend([ROOT/'tools/test_server_string_corpus.py',ROOT/'tools/rig/make_library.py',ROOT/'plugin/tools/rig/e2e/server-string-corpus.js'])
    inputs.extend(ROOT / 'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src' / path for path in (
        'visibility/library-views.ts', 'data/item-fields.ts', 'data/services-catalog.ts',
    ))
    inputs.extend([ROOT/'tools/native_dialog_evidence.py',ROOT/'tools/test_native_dialog_evidence.py'])
    inputs.extend([ROOT/'tools/discovery_evidence.py',ROOT/'tools/test_discovery_evidence.py'])
    inputs.extend([ROOT/'tools/current_discovery_evidence.py',ROOT/'tools/test_current_discovery_evidence.py',ROOT/'tools/rig/run_current_discovery.py'])
    inputs.extend([ROOT/'tools/test_discovery_shortest.py',ROOT/'tools/test_discovery_baseline_identity.py',ROOT/'tools/rig/run_discovery.py'])
    inputs.extend([ROOT/'tools/test_frozen_python.py',ROOT/'tools/rig/frozen_python.py',ROOT/'tools/rig/artifact_checks.py'])
    inputs.extend([ROOT/'tools/native_startup_evidence.py',ROOT/'tools/test_native_startup_evidence.py'])
    inputs.extend([ROOT/'tools/native_startup_context.py',ROOT/'tools/test_native_startup_context.py',ROOT/'tools/test_journey_evidence.py',ROOT/'tools/test-deps/node_modules/playwright-core/browsers.json'])
    inputs.extend([ROOT/'tools/test_native_startup_collection.py',ROOT/'tools/rig/native_logging.py',ROOT/'tools/backend_evidence.py'])
    inputs.extend([ROOT/'tools/test_control_provision.py',ROOT/'tools/controls/run_controls.py',ROOT/'tools/mutation/run_mutation.py',ROOT/'tools/mutation/test_js.cjs',ROOT/'tools/mutation/input_capture.cjs',ROOT/'tools/mutation/runtime_provision.cjs',ROOT/'tools/mutation/test_runtime_provision.cjs'])
    inputs.extend([ROOT/'tools/test_mutation_web_fixtures.py',ROOT/'tools/mutation/web_fixtures.py',ROOT/'tools/mutation/dotnet/HarnessMutationTest.cs'])
    inputs.extend(ROOT / 'tools/mutation' / name for name in (
        'test_collector_freshness.py', 'test_production_path.py', 'test_review_scope.py',
        'stryker.config.json', 'dotnet/MutationHarness.csproj',
    ))
    inputs.extend(ROOT / path for path in (
        'tests/browser/check_mutation_fixture.cjs', 'tools/browser/mutation-fixture.cjs',
        'tools/source-fixture.cjs', 'tools/test-deps/package-lock.json',
        'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js',
    ))
    inputs.append(ROOT/'plugin/tools/rig/e2e/native-warning-allowlist.json')
    inputs.extend([ROOT/'tools/verify_release.py',ROOT/'tools/release-policy.json'])
    inputs.extend([ROOT/'tools/test_browser_receipt.py',ROOT/'tools/browser_gate_lock.cjs'])
    inputs.extend(ROOT / 'tools' / name for name in (
        'test_bootstrap_runtime.py', 'bootstrap_runtime.py', 'bootstrap.ps1', 'bootstrap.sh',
    ))
    inputs.extend([ROOT/'tools/test_j11_evidence.py',ROOT/'tools/j11_evidence.py'])
    inputs.extend([ROOT/'tools/test_native_close_evidence.py',ROOT/'tools/native_close_evidence.py',ROOT/'tools/native_auth_evidence.py'])
    inputs.append(ROOT/'tools/test_native_auth_evidence.py')
    for version in ('12.0', '12.1', '12.2', '12.3'):
        runtime, _, _ = native_auth_evidence.runtime_logout_sources(version)
        inputs.extend(ROOT/runtime/'jellyfin-web'/name for name in native_auth_evidence.FILES.values())
    inputs.extend([ROOT/'tools/test_settings_native_crash_evidence.py',ROOT/'tools/rig/settings_native_crash_evidence.py'])
    inputs.extend(ROOT/'tools/rig'/name for name in (
        'test_settings_native_debugger_protocol.py', 'settings_native_crash_observer.py',
        'test_settings_native_restart_marker.py', 'rig.py',
    ))
    inputs.extend([ROOT/'tools/rig/test_settings_native_journal_evidence.py',ROOT/'tools/rig/settings_native_journal_evidence.py'])
    inputs.extend([ROOT/'tools/rig/test_settings_posix_journal_evidence.py',ROOT/'tools/rig/settings_posix_journal_evidence.py'])
    inputs.append(ROOT/'tools/rig/settings_posix_crash_observer.py')
    inputs.append(ROOT/'plugin/tools/rig/e2e/settings-crash-native.js')
    inputs.append(ROOT/'tools/settings_recovery_evidence.py')
    inputs.extend([ROOT/'tools/test_node_reporter.py',ROOT/'tools/report_test_results.cjs'])
    inputs.extend(ROOT / 'tools' / path for path in (
        'test_disk_full_evidence.py', 'test_disk_full_native_evidence.py',
        'disk_full_evidence.py', 'disk_full_native_evidence.py',
        'rig/disk_full_native.py', 'rig/recovery.py',
    ))
    inputs.append(ROOT/'tests/rig/test_disk_full_install.py')
    inputs.extend([ROOT/'tools/test_performance_ownership.py',ROOT/'tools/perf/ownership_evidence.py',ROOT/'plugin/tools/rig/e2e/performance-ownership.js',ROOT/'tests/unit/check_performance_ownership.cjs',ROOT/'tools/rig/runtime-registry.json'])
    inputs.extend([ROOT/'plugin/tools/rig/e2e/performance-completion.js',ROOT/'plugin/tools/rig/e2e/performance-warmup.js',ROOT/'plugin/tools/rig/e2e/performance-capture.js'])
    inputs.extend([ROOT/'plugin/tools/rig/e2e/metrics.js',ROOT/'plugin/tools/rig/e2e/playwright.js',ROOT/'plugin/tools/rig/e2e/leaks.js',ROOT/'tests/unit/check_performance_instrumentation_mode.cjs'])
    inputs.append(ROOT/'tools/fixtures/performance/native-loaderless-worker-run250.json')
    inputs.append(ROOT/'tools/fixtures/performance/native-loaderless-worker-run251.json')
    inputs.extend([ROOT/'tools/test_native_hls_classification.py',ROOT/'tools/native_hls_synthetic_fixture.cjs',ROOT/'tools/rig/native_hls_proof.py',ROOT/'plugin/tools/rig/e2e/native-hls-proof.js',ROOT/'plugin/tools/rig/e2e/native-hls-assemble.js',ROOT/'.test-results/rig-runtime-12.2/jellyfin-web/node_modules.hls.js.6591d78d7f6228aaadc1.chunk.js'])
    inputs.extend(ROOT/path for path in (
        'tools/test_flat_package.py', 'tools/package.py', 'tools/flat_package.py',
        'tools/immutable_artifact.py', 'tools/check_installer.py', 'tools/check_hygiene.py',
        '.github/workflows/ci.yml', '.github/workflows/release.yml',
    ))
    before={p.relative_to(ROOT).as_posix():sha256(p) for p in inputs}
    cases = (
        ReleaseProgram, PrivateBetaSoakWaiver, ShortPreflight, CoverletBootstrapTests,
        RuntimeSetBootstrapTests, NavigationEvidence,
        SetupCoordination, CorpusEvidence, ImageEvidence, OfflineWebroot,
        OfflineProcessIdentityTests, ConflictEvidence, FixtureCache, Fingerprints,
        FixtureClone, DiscoveryTests, CurrentCampaign, ShortestAuditTest,
        TrustedBaselineTest, Ownership, FrozenPythonTests, NativeStartup,
        NativeStartupContext, NativeStartupCollection, RuntimeProvision,
        MutationWebFixtures, MutationBrowserFixture, CollectorFreshnessTests, MutationSourceTests,
        ReviewScopeTests, NativeHlsClassification, BrowserReceipt, J11EvidenceTests,
        NativeCloseEvidence, NativeCrashEvidence, NativeDebuggerProtocol, NativeRestartMarker,
        NativeBoundaryProof, NativeJournalCandidateBinding, PosixNativeJournalProof,
        ServerStringCorpusTests,
        DiskFullCaseEvidence, NativeDiskFullEvidence, NativeDiskFullDispatch, CurrentSeedAuthInputs, NodeRuntimeEvidence,
    )
    suite = unittest.TestSuite(unittest.defaultTestLoader.loadTestsFromTestCase(case) for case in cases)
    suite.addTests(unittest.defaultTestLoader.loadTestsFromModule(test_native_auth_evidence))
    # Check the native directory redirect on the current release host. The
    # standalone suite can also test Windows symlinks on privileged systems.
    bootstrap_link = ('test_junction_destination_cannot_redirect_writes' if os.name == 'nt'
                      else 'test_symlink_destination_cannot_redirect_writes')
    bootstrap_cases = ('test_copies_verified_bytes_and_is_idempotent',
                       'test_wrong_bytes_are_rejected_before_writing',
                       'test_conflicting_destination_is_not_replaced', bootstrap_link)
    suite.addTests(unittest.defaultTestLoader.loadTestsFromNames(
        f'test_bootstrap_runtime.RuntimeBootstrapTests.{name}' for name in bootstrap_cases
    ))
    # The publication cases use checkout files and disposable archives.
    publication_cases = (
        'test_release_command_records_catalog_and_checksums_from_the_verified_flat_zip',
        'test_release_command_needs_current_flat_candidate_evidence',
        'test_release_layout_rejects_non_regular_payload_files_in_both_formats',
        'test_tag_verifier_checks_only_the_prepared_public_files_and_catalog',
        'test_release_workflow_runs_only_the_approved_tag_publication',
        'test_release_command_preserves_release_outputs_when_public_check_or_exact_inputs_change',
    )
    suite.addTests(unittest.defaultTestLoader.loadTestsFromNames(
        f'test_flat_package.FlatPackage.{name}' for name in publication_cases
    ))
    result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(suite)
    changed=[relative for relative,wanted in before.items() if not (ROOT/relative).is_file() or sha256(ROOT/relative)!=wanted]
    passed=result.wasSuccessful() and not changed
    (ROOT/'.test-results/release-tooling-verification.json').write_text(json.dumps({'passed':passed,'changedInputs':changed,'tests':result.records,'hashes':before},indent=2)+'\n',encoding='utf-8')
    raise SystemExit(0 if passed else 1)



