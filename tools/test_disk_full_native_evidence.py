"""Contract tests for raw disk-full native evidence qualification."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import disk_full_native_evidence as evidence


class NativeEvidenceTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        bodies = {'public': b'{"Version":"12.2.1"}', 'health': b'Healthy',
                  'settings': b'{}', 'index': b'injected'}
        http = {}
        for name, body in bodies.items():
            path = self.root / (name + '.body'); path.write_bytes(body)
            http[name] = {'body': path.name, 'status': 200,
                          'sha256': hashlib.sha256(body).hexdigest()}
        process = {'healthy': True, 'listener': {'passed': True},
                   'actualVersion': '12.2.1', 'expectedDllSha256': 'abc',
                   'webrootFinal': {'passed': True}, 'http': http}
        (self.root / 'offline-webroot.json').write_text(json.dumps({'configuredWebroot': str(self.root / 'offline-native-web')}), encoding='utf-8')
        (self.root / 'process.json').write_text(json.dumps(process), encoding='utf-8')
        (self.root / 'offline-receipt.json').write_text(json.dumps({'passed': True, 'externalConnections': []}), encoding='utf-8')
        (self.root / 'stdout.log').write_text('Loaded assembly Jellyfin.Plugin.Velvetfin, Version=1.2.0.19', encoding='utf-8')

    def test_complete_raw_evidence(self):
        with patch('rig.recovery.has_injection', return_value=True), patch('rig.offline_webroot.verify_offline_webroot', return_value={'passed': True}), patch('rig.server_log.scan', return_value={'passed': True}):
            self.assertEqual([], evidence.errors(self.root, '12.2', 'abc', '1.2.0.19'))

    def test_changed_body_and_wrong_runtime_fail(self):
        (self.root / 'health.body').write_bytes(b'changed')
        with patch('rig.recovery.has_injection', return_value=True), patch('rig.offline_webroot.verify_offline_webroot', return_value={'passed': True}), patch('rig.server_log.scan', return_value={'passed': True}):
            issues = evidence.errors(self.root, '12.1', 'abc', '1.2.0.19')
        self.assertTrue(any('runtime version' in issue for issue in issues))
        self.assertTrue(any('digest mismatch' in issue for issue in issues))

    def test_missing_evidence_fails(self):
        (self.root / 'stdout.log').unlink()
        self.assertTrue(evidence.errors(self.root, '12.2', 'abc', '1.2.0.19'))

    def test_raw_webroot_failure_overrides_pass_flag(self):
        with patch('rig.offline_webroot.verify_offline_webroot', return_value={'passed': False}), patch('rig.server_log.scan', return_value={'passed': True}), patch('rig.recovery.has_injection', return_value=True):
            self.assertTrue(any('webroot' in item for item in evidence.errors(self.root, '12.2', 'abc', '1.2.0.19')))

    def test_bad_server_log_overrides_pass_flag(self):
        with patch('rig.offline_webroot.verify_offline_webroot', return_value={'passed': True}), patch('rig.server_log.scan', return_value={'passed': False}), patch('rig.recovery.has_injection', return_value=True):
            self.assertTrue(any('server log' in item for item in evidence.errors(self.root, '12.2', 'abc', '1.2.0.19')))
