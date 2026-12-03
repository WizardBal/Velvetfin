"""Regression tests for cross-checking native crash diagnostic artifacts."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import uuid

MODULE = Path(__file__).resolve().parent / 'rig/settings_native_crash_evidence.py'
spec = importlib.util.spec_from_file_location('settings_native_crash_evidence', MODULE)
evidence = importlib.util.module_from_spec(spec)
spec.loader.exec_module(evidence)


class NativeCrashEvidence(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.addCleanup(self.temp.cleanup)
        (self.root / 'control-events').mkdir()
        plugin = self.root / 'plugins/Velvetfin_1.2.0.26'
        plugin.mkdir(parents=True)
        (plugin / 'Jellyfin.Plugin.Velvetfin.dll').write_bytes(b'dll')
        self.before = b'<PluginConfiguration><HeroTag>crash-baseline</HeroTag><AccentColor>#123456</AccentColor></PluginConfiguration>'
        self.after = b''
        self.nonce = str(uuid.uuid4())
        self.control = {'nonce': self.nonce, 'passed': True, 'stopRequestedAt': 4,
                        'oldProcess': {'pid': 1, 'exited': True, 'exitedAt': 5},
                        'newProcess': {'pid': 2}, 'listenerOwnership': {'passed': True},
                        'dll': {name: evidence.sha(b'dll') for name in ('expectedSha256', 'beforeSha256', 'restoredSha256')}}
        self.record = {'control': self.control, 'dll': evidence.sha(b'dll'), 'runtime': '12.3',
                       'sentAt': 1, 'eventAt': 3, 'sizeAtEvent': 0,
                       'save': {'error': 'connection failed', 'at': 6},
                       'beforeSha256': evidence.sha(self.before), 'afterSha256': evidence.sha(self.after),
                       'beforeBytes': len(self.before), 'afterBytes': len(self.after)}
        self.summary = {'runDirectory': str(self.root), 'pid': 1, 'pluginDllSha256': evidence.sha(b'dll'),
                        'pluginVersion': '1.2.0.26', 'runtimeVersion': '12.3'}
        self.write()

    def write(self):
        for name, value in [('settings-crash-diagnostic.json', self.record), ('run-summary.json', self.summary),
                            (f'control-events/{self.nonce}-request.json', {'nonce': self.nonce, 'action': 'restart'}),
                            (f'control-events/{self.nonce}-response.json', self.control)]:
            (self.root / name).write_text(json.dumps(value), encoding='utf-8')
        (self.root / 'settings-crash-before.xml').write_bytes(self.before)
        (self.root / 'settings-crash-after.xml').write_bytes(self.after)

    def test_realistic_interruption_reports_corruption_without_calling_it_a_release_pass(self):
        result = evidence.inspect(self.root)
        self.assertTrue(result['diagnosticOnly'])
        self.assertFalse(result['afterValidXml'])
        self.assertEqual(result['afterBytes'], 0)

    def test_tampered_bytes_and_foreign_process_are_rejected(self):
        (self.root / 'settings-crash-after.xml').write_bytes(b'<changed/>')
        with self.assertRaises(ValueError): evidence.inspect(self.root)
        self.write()
        self.summary['pid'] = 99
        self.write()
        with self.assertRaises(ValueError): evidence.inspect(self.root)

    def test_save_completion_before_process_death_is_not_an_interruption(self):
        self.record['save']['at'] = 4
        self.write()
        with self.assertRaises(ValueError): evidence.inspect(self.root)

    def test_original_must_be_a_readable_known_baseline(self):
        self.before = b'<broken>'
        self.record['beforeSha256'] = evidence.sha(self.before)
        self.record['beforeBytes'] = len(self.before)
        self.write()
        with self.assertRaises(evidence.ET.ParseError): evidence.inspect(self.root)


if __name__ == '__main__':
    unittest.main()
