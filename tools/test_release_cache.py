"""Passing long proofs survive unrelated edits, never identity changes or gaps."""
import json
import os
import shutil
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from release_cache import reusable
from release_evidence import ROOT,capture_inputs,write_receipt,sha256,UNIT_FIXED_INPUTS,validate_current_unit_inputs
from test_result_receipt import ReceiptResult
from test_soak_proof import measured_session,Proof


class Reuse(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name)
        project=self.root/'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj';project.parent.mkdir(parents=True);project.write_text('<Project><Version>1.2.0.20</Version></Project>')
        self.dll=project.parent/'bin/Release/net10.0/Jellyfin.Plugin.Velvetfin.dll';self.dll.parent.mkdir(parents=True);self.dll.write_bytes(b'actual-fixture-dll')
        self.archive=self.root/'candidate.zip';self.archive.write_bytes(b'actual-fixture-archive')
        self.runner=self.root/'frozen/runner.py';self.runner.parent.mkdir();self.runner.write_text('print("frozen actual runner")')
        self.unit_inputs=UNIT_FIXED_INPUTS|{'tools/check_details_tab_cycle.cjs','tools/test_details_tab_cycle.cjs'}
        for relative in self.unit_inputs:
            fixed=self.root/relative;fixed.parent.mkdir(parents=True,exist_ok=True);fixed.write_text('{}' if fixed.suffix=='.json' else 'fixed input fixture',encoding='utf-8')
        project.write_text('<Project><Version>1.2.0.20</Version></Project>',encoding='utf-8')
        for name in ['unit_inputs.cjs','unit-inputs.json']:
            shutil.copy2(ROOT/'tools'/name,self.root/'tools'/name)
        self.path=self.root/'receipt.json'
        self.data={'passed':True,'tests':[{'name':'actual named execution','passed':True}],'gaps':[],'consumed_inputs':capture_inputs([self.runner],self.root)};self.write()
    def tearDown(self):self.temp.cleanup()
    def write(self):write_receipt(self.path,self.data,self.root,self.archive)
    def cached(self,lane='mutation'):return reusable(self.root,self.path,lane,self.archive,3)
    def live_unit(self):
        out=self.root/'.test-results';out.mkdir(exist_ok=True)
        canonical=out/'unit-verification.json';data=json.loads(self.path.read_text(encoding='utf-8'))
        data['hashes']=capture_inputs(sorted(self.unit_inputs),self.root)
        canonical.write_text(json.dumps(data),encoding='utf-8');return canonical
    def test_passing_frozen_lane_reuses_after_unrelated_test_file_is_added(self):
        self.assertTrue(self.cached()['reused']);(self.root/'tools').mkdir(exist_ok=True);(self.root/'tools/unrelated.py').write_text('print("new unrelated test")');self.assertTrue(self.cached()['reused'])

    def test_supplemental_browser_receipts_require_identity_and_hashes(self):
        lanes = ('boundaries-chromium', 'geometry-chromium', 'environment-firefox', 'appearance-webkit')
        self.data['hashes'] = capture_inputs([self.runner], self.root)
        raw = {key: self.data[key] for key in ('passed', 'tests', 'hashes')}
        self.path.write_text(json.dumps(raw), encoding='utf-8')
        for lane in lanes:
            with self.subTest(lane=lane, report='raw'):
                self.assertIsNone(self.cached(lane))
        self.write()
        for lane in lanes:
            with self.subTest(lane=lane, report='verified'):
                self.assertTrue(self.cached(lane)['reused'])
        del self.data['hashes']
        self.write()
        for lane in lanes:
            with self.subTest(lane=lane, report='missing hashes'):
                self.assertIsNone(self.cached(lane))

    def test_unit_lock_blocks_live_receipt_but_preserves_frozen_evidence_binding(self):
        canonical=self.live_unit();out=canonical.parent
        self.assertTrue(reusable(self.root,canonical,'unit',self.archive,3)['reused'])
        lock=out/'unit-gate.lock';lock.write_text('leftover lock')
        self.assertIsNone(reusable(self.root,canonical,'unit',self.archive,3))
        self.assertTrue(self.cached('unit')['reused'],'frozen receipt is independently bound')
        self.runner.write_text('changed frozen input')
        self.assertIsNone(self.cached('unit'),'frozen receipt still requires exact input hashes')
        self.assertEqual(lock.read_text(),'leftover lock')

    def test_live_unit_cache_owns_snapshot_and_rejects_inventory_additions(self):
        canonical=self.live_unit();out=canonical.parent
        from release_cache import freshness as validate
        def inspect(*args,**kwargs):
            lock=out/'unit-gate.lock'
            with self.assertRaises(FileExistsError):os.open(lock,os.O_WRONLY|os.O_CREAT|os.O_EXCL)
            return validate(*args,**kwargs)
        with patch('release_cache.freshness',side_effect=inspect):
            self.assertTrue(reusable(self.root,canonical,'unit',self.archive,3)['reused'])
        self.assertFalse((out/'unit-gate.lock').exists())
        for relative in ['tools/check_new.cjs','tools/fixtures/jellyfin/new.html','plugin/tools/rig/e2e/new.cjs']:
            added=self.root/relative;added.parent.mkdir(parents=True,exist_ok=True);added.write_text('new source')
            self.assertIsNone(reusable(self.root,canonical,'unit',self.archive,3))
            self.assertTrue(self.cached('unit')['reused'],'frozen evidence does not adopt live inventory')
            added.unlink()

    def test_live_unit_rejects_dropped_helper_hash_without_rebinding_frozen_evidence(self):
        canonical=self.live_unit();original=canonical.read_text(encoding='utf-8')
        for relative in ['tools/native_snapshot.cjs','plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/SettingsSchema.cs','tools/test_details_tab_cycle.cjs','tools/unit_inputs.cjs','tools/unit-inputs.json']:
            with self.subTest(relative=relative):
                data=json.loads(original);del data['hashes'][relative]
                canonical.write_text(json.dumps(data),encoding='utf-8')
                self.assertIsNone(reusable(self.root,canonical,'unit',self.archive,3))
                self.assertTrue(self.cached('unit')['reused'])

    def test_live_unit_binds_dynamic_tools_sources_and_configuration(self):
        # Both the direct JS budget read and the Python CLI's transitive imports
        # have previously escaped hand-maintained conditional dependency lists.
        names=['tools/perf/budgets.json','tools/native_startup_context.py',
               'tools/native_startup_evidence.py','tools/native_close_evidence.py',
               'tools/discovery_evidence.py','tools/flat_package.py',
               'tools/j11_evidence.py','tools/release_counts.py',
               'tools/browser/new-computed-helper.cjs']
        for name in names:
            file=self.root/name;file.parent.mkdir(parents=True,exist_ok=True)
            file.write_text('{}' if file.suffix=='.json' else 'fixture source',encoding='utf-8')
        self.unit_inputs|=set(names)
        canonical=self.live_unit();original=canonical.read_text(encoding='utf-8')
        self.assertTrue(reusable(self.root,canonical,'unit',self.archive,3)['reused'])
        for name in names:
            with self.subTest(name=name):
                data=json.loads(original);del data['hashes'][name]
                canonical.write_text(json.dumps(data),encoding='utf-8')
                self.assertIsNone(reusable(self.root,canonical,'unit',self.archive,3),'Dropped dynamic helper hash must fail')
                canonical.write_text(original,encoding='utf-8')
                file=self.root/name;before=file.read_bytes();file.write_bytes(before+b'\nchanged')
                self.assertIsNone(reusable(self.root,canonical,'unit',self.archive,3),'Changed consumed helper must fail')
                file.write_bytes(before);file.unlink()
                self.assertIsNone(reusable(self.root,canonical,'unit',self.archive,3),'Removed consumed helper must fail')
                file.write_bytes(before)
                self.assertTrue(self.cached('unit')['reused'],'Frozen evidence retains its explicit consumed inputs')
        self.assertTrue(reusable(self.root,canonical,'unit',self.archive,3)['reused'])

    def test_live_unit_detects_new_tools_inputs_but_excludes_dependency_and_cache_trees(self):
        canonical=self.live_unit();data=json.loads(canonical.read_text(encoding='utf-8'))
        for name in ['tools/perf/new-budget.json','tools/browser/new-helper.cjs','tools/rig/new-verifier.py']:
            with self.subTest(name=name):
                file=self.root/name;file.parent.mkdir(parents=True,exist_ok=True);file.write_text('new input')
                self.assertEqual(validate_current_unit_inputs(data,self.root),['unit input inventory changed: '+name])
                self.assertIsNone(reusable(self.root,canonical,'unit',self.archive,3))
                self.assertTrue(self.cached('unit')['reused'])
                file.unlink()
        for name in ['tools/test-deps/node_modules/unselected/index.js','tools/test-deps/dotnet/cache.json',
                     'tools/__pycache__/generated.pyc','tools/browser/.test-results/generated.json',
                     'tools/rig/bin/generated.json','tools/rig/obj/generated.json']:
            file=self.root/name;file.parent.mkdir(parents=True,exist_ok=True);file.write_text('generated dependency/cache')
        self.assertEqual(validate_current_unit_inputs(data,self.root),[])
        self.assertTrue(reusable(self.root,canonical,'unit',self.archive,3)['reused'])

    def test_live_unit_collector_unavailable_or_malformed_fails_closed(self):
        canonical=self.live_unit()
        collector=self.root/'tools/unit_inputs.cjs';original=collector.read_bytes()
        for replacement in [None,'process.stdout.write("{}");','process.exit(2);']:
            with self.subTest(replacement=replacement):
                if replacement is None:collector.unlink()
                else:collector.write_text(replacement,encoding='utf-8')
                self.assertIsNone(reusable(self.root,canonical,'unit',self.archive,3))
                self.assertTrue(self.cached('unit')['reused'])
                collector.write_bytes(original)
        with patch('release_evidence.subprocess.run',side_effect=FileNotFoundError('Node unavailable')):
            self.assertIsNone(reusable(self.root,canonical,'unit',self.archive,3))
            self.assertTrue(self.cached('unit')['reused'])

    def test_actual_consumed_runner_changes_invalidate_the_cache(self):self.runner.write_text('changed');self.assertIsNone(self.cached())
    def test_exact_archive_and_dll_changes_invalidate_the_cache(self):
        self.archive.write_bytes(b'new zip');self.assertIsNone(self.cached());self.archive.write_bytes(b'actual-fixture-archive');self.dll.write_bytes(b'new dll');self.assertIsNone(self.cached())
    def test_empty_or_failed_named_runs_never_reuse(self):
        for tests in [[],[{'name':'failed','passed':False}],[{'name':'skipped','passed':True,'skipped':True}]]:
            self.data['tests']=tests;self.write();self.assertIsNone(self.cached())
    def test_current_settings_crash_lane_cannot_reuse_unverified_claim(self):
        self.assertIsNone(self.cached('settings-save-crash'))

    def test_settings_crash_cache_always_replays_raw_proof(self):
        with patch('settings_recovery_evidence.receipt_errors', return_value=[]) as replay:
            self.assertTrue(self.cached('settings-save-crash')['reused'])
            self.assertEqual(replay.call_args.args[0], self.root)
            self.assertEqual(replay.call_args.args[3], self.archive)
            replay.return_value = ['native settings evidence changed']
            self.assertIsNone(self.cached('settings-save-crash'))
    def test_disk_full_replay_failure_overrides_current_passing_receipt(self):
        with patch('disk_full_evidence.receipt_errors',return_value=['raw evidence changed']) as replay:
            self.assertIsNone(self.cached('disk-full'))
            replay.assert_called_once()
    def test_pending_screenshot_review_reuses_its_manifest_without_auto_approval(self):
        self.data.update(passed=False,approval_gaps=['Human review required'],tests=[{'name':'actual image','passed':False}]);self.write();self.assertIsNone(self.cached('screenshots'),'A bare approval claim is not a prepared image review')
        folder=self.root/'.test-results/screenshots/fixture';(folder/'images').mkdir(parents=True)
        image=folder/'images/fixture.png';image.write_bytes(b'\x89PNG\r\n\x1a\nfixture decoded by the isolated producer')
        gallery=folder/'index.html';gallery.write_text('actual fixture gallery')
        review=folder/'review.json';review.write_text(json.dumps({'identity':json.loads(self.path.read_text())['identity'],'entries':[{'name':'actual image','current':image.relative_to(self.root).as_posix(),'sha256':sha256(image)}]}))
        decoded=folder/'compare-results.json';decoded.write_text(json.dumps([{'name':'actual image','current':str(image),'result':{'width':100,'height':100}}]))
        self.data['gallery']=gallery.relative_to(self.root).as_posix();self.data['consumed_inputs'].update(capture_inputs([image,gallery,review,decoded],self.root));self.write()
        result=self.cached('screenshots');self.assertTrue(result['reused']);self.assertEqual(result['exit_code'],1);self.assertTrue(result['approval_pending'])
        image.write_bytes(b'changed reviewed bytes');self.assertIsNone(self.cached('screenshots'))
    def test_soak_cannot_reuse_an_unmeasured_or_short_claim(self):
        self.assertIsNone(self.cached('soak'))
        self.data['tests'][0]['measurements']=measured_session();self.data['budget_validation']=True;self.write();self.assertTrue(self.cached('soak')['reused'])
        self.data['tests'][0]['measurements']['durationSeconds']=28799;self.write();self.assertIsNone(self.cached('soak'))


if __name__=='__main__':
    result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.TestSuite([unittest.defaultTestLoader.loadTestsFromTestCase(Reuse),unittest.defaultTestLoader.loadTestsFromTestCase(Proof)]))
    inputs=[Path(__file__),ROOT/'tools/release_cache.py',ROOT/'tools/release_evidence.py',ROOT/'tools/unit_inputs.cjs',ROOT/'tools/unit-inputs.json',ROOT/'tools/release_counts.py',ROOT/'tools/test_result_receipt.py',ROOT/'tools/soak_proof.py',ROOT/'tools/test_soak_proof.py',ROOT/'tools/navigation_evidence.py',ROOT/'tools/corpus_evidence.py']
    inputs.append(ROOT/'tools/server_string_evidence.py')
    (ROOT/'.test-results/release-cache-verification.json').write_text(json.dumps({'passed':result.wasSuccessful(),'tests':result.records,'hashes':{path.relative_to(ROOT).as_posix():sha256(path) for path in inputs}},indent=2)+'\n',encoding='utf-8')
    raise SystemExit(0 if result.wasSuccessful() else 1)
