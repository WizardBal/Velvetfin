"""Independent gate checks using an entirely synthetic native observation."""
import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from journey_evidence import record_errors
from rig.native_hls_proof import from_receipt

ROOT = Path(__file__).resolve().parents[1]


class NativeHlsClassification(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        data = json.loads(subprocess.check_output(['node', str(ROOT / 'tools/native_hls_synthetic_fixture.cjs')], cwd=ROOT, text=True))
        cls.row = data['row']
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.synthetic_run = Path(cls.tmp.name)
        summary = data['summary']
        (cls.synthetic_run / 'run-summary.json').write_text(json.dumps(summary), encoding='utf-8')
        cls.dll = summary['pluginDllSha256']

    def copy_record(self, name='J-18'):
        row = copy.deepcopy(self.row)
        row['journey'] = name
        independent = from_receipt({'observations': row}, '12.2')
        row['nativeHlsQualificationDiagnostic']['proof'] = independent['proof']
        row['knownNativeHls'] = {'kind': 'known-native-nonfatal-hls', 'consoleIndex': row['nativeHlsQualificationDiagnostic']['sourceReferences']['consoleIndex']}
        return row

    def issues(self, row):
        return record_errors(row, 'chromium', self.synthetic_run, self.dll)

    def test_exact_native_joins_qualify_the_single_console_row(self):
        for journey in ('J-18', 'J-27'):
            self.assertNotIn('Unwaived raw journey console diagnostic', self.issues(self.copy_record(journey)))

    def test_only_a_recovered_startup_stall_on_the_same_video_can_qualify(self):
        fixture = ROOT / 'tools/native_hls_synthetic_fixture.cjs'
        row = json.loads(subprocess.check_output(
            ['node', str(fixture), 'J-18', 'base', 'startup-stall'], cwd=ROOT, text=True))['row']
        checked = from_receipt({'observations': row}, '12.2')
        witness = checked.get('startupStall')
        self.assertIsNotNone(witness)
        self.assertEqual(witness, {'consoleIndex': 1, 'mediaId': 2, 'instanceId': 1,
                                   'stallAt': 10130, 'resolvedAt': 10180})
        self.assertEqual(witness, row['nativeHlsQualificationDiagnostic']['startupStall'])
        self.assertEqual(witness, row['knownNativeHls']['startupStall'])
        self.assertNotIn('Unwaived raw journey console diagnostic', self.issues(row))

        def observed(value):
            return value['server']['nativeHlsObservation']

        def stalled(value):
            return next(event for event in observed(value)['events']
                        if event.get('details') == 'bufferStalledError')

        def resolved(value):
            return next(event for event in observed(value)['events']
                        if event['kind'] == 'stall-resolved')

        def playing(value):
            return next(event for event in observed(value)['mediaEvents'] if event['type'] == 'playing')

        instrumented = copy.deepcopy(row)
        recovery = resolved(instrumented)
        lines = recovery['stack'].splitlines()
        lines[1:2] = ['    at e.wrapped (<anonymous>:53:24)',
                      '    at Hls.trigger (eval at <anonymous> (eval at evaluate (:311:30)), <anonymous>:1:518)']
        recovery['stack'] = '\n'.join(lines)
        self.assertEqual(from_receipt({'observations': instrumented}, '12.2')['startupStall'], witness)
        self.assertNotIn('Unwaived raw journey console diagnostic', self.issues(instrumented))
        for original, changed in (('53:24', '54:24'), ('1:518', '1:519'), ('462612', '462646')):
            mismatched = copy.deepcopy(instrumented)
            resolved(mismatched)['stack'] = recovery['stack'].replace(original, changed)
            self.assertIsNone(from_receipt({'observations': mismatched}, '12.2')['startupStall'])
            self.assertIn('Unwaived raw journey console diagnostic', self.issues(mismatched))

        for label, change in (
            ('other journey', lambda x: x.update(journey='J-27')),
            ('nonzero stall', lambda x: stalled(x)['media'].update(time=0.01)),
            ('different native frames', lambda x: stalled(x).update(stack=stalled(x)['stack'].replace('465963', '465964'))),
            ('missing exact native JSON', lambda x: stalled(x).update(message='Playback stalling at @0 due to low buffer ({})')),
            ('stated buffer disagrees', lambda x: stalled(x).update(buffer=0)),
            ('multiple stalls', lambda x: observed(x)['events'].append(copy.deepcopy(stalled(x)))),
            ('multiple recovery events', lambda x: observed(x)['events'].append(copy.deepcopy(resolved(x)))),
            ('other HLS instance', lambda x: resolved(x).update(instanceId=witness['instanceId'] + 1)),
            ('other recovered video', lambda x: resolved(x)['media'].update(mediaId=witness['mediaId'] + 1)),
            ('untrusted playing', lambda x: playing(x).update(trusted=False)),
            ('playback rate changed', lambda x: playing(x)['media'].update(playbackRate=1.5)),
            ('intervening seek', lambda x: observed(x)['mediaEvents'].insert(-1, dict(playing(x), type='seeking'))),
            ('simultaneous playing and resolution', lambda x: resolved(x).update(at=playing(x)['at'])),
            ('later stall resolution', lambda x: resolved(x).update(at=stalled(x)['at']+1001)),
            ('unrelated sustained playback', lambda x: x['server']['nativeHlsPlayback']['after'][0].update(mediaId=witness['mediaId']+1)),
            ('unrelated console position', lambda x: x['rawDiagnostics']['console'][witness['consoleIndex']].update(at=witness['stallAt']+26)),
            ('duplicate console diagnostic', lambda x: x['rawDiagnostics']['console'].append(copy.deepcopy(x['rawDiagnostics']['console'][witness['consoleIndex']]))),
        ):
            with self.subTest(label=label):
                changed = copy.deepcopy(row)
                change(changed)
                self.assertIsNone(from_receipt({'observations': changed}, '12.2').get('startupStall'))
                self.assertIn('Unwaived raw journey console diagnostic', self.issues(changed))

        for key in ('knownNativeHls', 'nativeHlsQualificationDiagnostic'):
            changed = copy.deepcopy(row)
            changed[key]['startupStall']['instanceId'] = True
            self.assertIsNotNone(from_receipt({'observations': changed}, '12.2').get('startupStall'))
            self.assertIn('Unwaived raw journey console diagnostic', self.issues(changed))
        changed = copy.deepcopy(row)
        changed['rawDiagnostics']['console'].append({'type': 'error', 'text': 'unrelated error'})
        self.assertIn('Unwaived raw journey console diagnostic', self.issues(changed))

    def test_wrong_journey_source_actor_or_missing_recovery_remains_blocking(self):
        changes = [lambda r: r.update(journey='J-23'), lambda r: r['nativeHlsEvidence']['productionIdentity'].update(sourceSha256='0'*64), lambda r: r['setup']['identity'].update(userId='other'), lambda r: r.update(dom=[]), lambda r: r['server']['nativeHlsPlayback'].update(elapsedMonotonicMs=1), lambda r: r['knownNativeHls'].update(consoleIndex=-1)]
        for change in changes:
            row = self.copy_record(); change(row)
            self.assertIn('Unwaived raw journey console diagnostic', self.issues(row))

    def test_native_behaviour_across_revisions_and_mixed_identity_rejected(self):
        changed = json.loads(subprocess.check_output(['node', str(ROOT / 'tools/native_hls_synthetic_fixture.cjs'), 'J-18', 'changed-build'], cwd=ROOT, text=True))['row']
        for row in (self.copy_record(), changed):
            result = from_receipt({'observations': row}, '12.2')
            self.assertTrue(result['validation']['eligible'])
            self.assertFalse(result['gateEnabled'])
        for key in ('sourceSha256', 'dllSha256', 'zipSha256', 'identityFileSha256'):
            row = self.copy_record()
            row['nativeHlsEvidence']['productionIdentity'][key] = changed['nativeHlsEvidence']['productionIdentity'][key]
            self.assertFalse(from_receipt({'observations': row}, '12.2')['validation']['eligible'], key)

    def test_proof_must_match_the_current_run_summary(self):
        path = self.synthetic_run / 'run-summary.json'
        original = path.read_text(encoding='utf-8')
        try:
            for key in ('source', 'dll', 'zip', 'sealed'):
                summary = json.loads(original)
                if key == 'source':
                    summary['identity']['sourceSha256'] = '0' * 64
                elif key == 'sealed':
                    summary['releaseEligible'] = False
                else:
                    summary['pluginDllSha256' if key == 'dll' else 'pluginZipSha256'] = '0' * 64
                path.write_text(json.dumps(summary), encoding='utf-8')
                self.assertIn('Unwaived raw journey console diagnostic', self.issues(self.copy_record()), key)
        finally:
            path.write_text(original, encoding='utf-8')

    def test_unrelated_diagnostic_is_not_classified(self):
        row = self.copy_record(); row['rawDiagnostics']['console'].append({'type': 'error', 'text': 'other error', 'url': 'http://127.0.0.1:8197/jellyfin/web/main.jellyfin.bundle.js', 'at': 1})
        self.assertIn('Unwaived raw journey console diagnostic', self.issues(row))

    def test_run_matrix_top_level_rig_module_positive_and_negative(self):
        # run_matrix loads the real top-level rig.py and its owned sibling package path.
        code = '''import copy,json,sys
from pathlib import Path
root=Path(sys.argv[1]); sys.path.insert(0,str(root/'tools')); sys.path.insert(0,str(root/'tools/rig'))
import rig
assert Path(rig.__file__).resolve()==(root/'tools/rig/rig.py').resolve()
assert [Path(p).resolve() for p in rig.__path__]==[(root/'tools/rig').resolve()]
from journey_evidence import record_errors
x=json.load(sys.stdin); row=x['row']; run=Path(x['run']); dll=x['dll']
assert 'Unwaived raw journey console diagnostic' not in record_errors(row,'chromium',run,dll)
bad=copy.deepcopy(row); bad['server']['nativeHlsPlayback']['elapsedMonotonicMs']=1
assert 'Unwaived raw journey console diagnostic' in record_errors(bad,'chromium',run,dll)
'''
        run = subprocess.run([sys.executable, '-c', code, str(ROOT)], input=json.dumps({'row': self.copy_record(), 'run': str(self.synthetic_run), 'dll': self.dll}), text=True, capture_output=True, cwd=ROOT)
        self.assertEqual(run.returncode, 0, run.stderr)


if __name__ == '__main__':
    unittest.main()
