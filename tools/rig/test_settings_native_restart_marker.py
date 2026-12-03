"""Exercise the owning rig's stop intent and termination with mocked processes."""
import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock
from rig import rig


class NativeRestartMarker(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='native-marker-control-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.allowed = self.root / '.test-results/settings-native-temp/velvetfin-rig'
        self.data = self.allowed / 'run-1'
        self.nonce = 'bf0297ea-153b-4c76-a867-12505c1c5630'
        self.identity = {'pid': 123, 'creationFileTime': '133777000000000000', 'startEpochMs': 1733226400000}
        self.response = {'oldProcess': self.identity, 'stopRequestedAt': 1000}
        self.marker = {'nonce': self.nonce, 'pid': 123, 'creationFileTime': self.identity['creationFileTime'],
                       'boundary': 'truncated', 'target': str(self.target()), 'observedAt': 900}
        self.process = mock.Mock(pid=123)
        self.process.wait.return_value = 0xDEAD
        # These tripwires are independent of the process mock: accidental test
        # expansion into real subprocess work fails before launching anything.
        for method in ('Popen', 'run', 'call', 'check_call', 'check_output'):
            patcher = mock.patch('subprocess.' + method, side_effect=AssertionError('native marker controls cannot launch a process'))
            patcher.start()
            self.addCleanup(patcher.stop)

    def target(self):
        return self.data / 'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'

    def boundary_path(self):
        return self.data / ('settings-native-observer-' + self.nonce) / 'boundary.json'

    def intent_path(self):
        return self.data / 'control-events' / (self.nonce + '-stop-intent.json')

    def write_marker(self, marker=None):
        path = self.boundary_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(self.marker if marker is None else marker), encoding='utf-8')

    def execute(self, action='restart'):
        events = self.data / 'control-events'
        events.mkdir(parents=True, exist_ok=True)
        with mock.patch.object(rig, 'ROOT', self.root):
            return rig.stop_owned_for_restart(self.data, self.nonce, action, self.process, self.response, events / self.nonce)

    def assert_no_intent_or_termination(self):
        self.assertFalse(self.intent_path().exists())
        self.process.terminate.assert_not_called()

    def test_valid_windows_boundary_publishes_exact_intent_before_waiting_for_the_observer(self):
        self.write_marker()
        expected = {'nonce': self.nonce, 'action': 'restart', 'oldProcess': self.identity,
                    'stopRequestedAt': self.response['stopRequestedAt']}
        replace = Path.replace
        publications = []

        def publish(source, destination):
            self.assertEqual(source, self.intent_path().with_suffix('.tmp'))
            self.assertEqual(destination, self.intent_path())
            self.assertTrue(source.is_file())
            self.assertFalse(destination.exists())
            self.assertEqual(json.loads(source.read_text(encoding='utf-8')), expected)
            self.process.terminate.assert_not_called()
            publications.append(destination)
            return replace(source, destination)

        def terminated(timeout):
            self.assertLessEqual(timeout, 40)
            self.assertEqual(json.loads(self.intent_path().read_text(encoding='utf-8')), expected)
            self.assertFalse(self.intent_path().with_suffix('.tmp').exists())
            return 0xDEAD

        self.process.wait.side_effect = terminated
        with mock.patch.object(Path, 'replace', publish):
            self.execute()
        self.assertEqual(publications, [self.intent_path()])
        self.process.wait.assert_called_once()
        self.process.terminate.assert_not_called()
        self.process.kill.assert_not_called()
        self.process.wait.side_effect = None
        self.process.wait.return_value = 1
        with self.assertRaisesRegex(RuntimeError, 'observer exit code'):
            self.execute()

    def test_each_supported_boundary_is_accepted(self):
        for boundary in ('prepared', 'truncated', 'written-unflushed', 'flushed'):
            with self.subTest(boundary=boundary):
                self.process.reset_mock()
                self.intent_path().unlink(missing_ok=True)
                self.write_marker({**self.marker, 'boundary': boundary})
                self.execute()
                self.assertTrue(self.intent_path().is_file())
                self.process.wait.assert_called_once()
                self.process.terminate.assert_not_called()

    def test_foreign_nonce_pid_creation_target_and_boundary_fail_before_termination(self):
        changed = {'nonce': '9d1e2079-5b04-45e8-bba5-85f5936e06a1', 'pid': 456,
                   'creationFileTime': '133777000000000001', 'target': str(self.root / 'foreign.xml'),
                   'boundary': 'unobserved-partial', 'observedAt': 1001}
        for field, value in changed.items():
            with self.subTest(field=field):
                marker = copy.deepcopy(self.marker)
                marker[field] = value
                self.write_marker(marker)
                with self.assertRaises(RuntimeError):
                    self.execute()
                self.assert_no_intent_or_termination()

    def test_missing_identity_fields_and_invalid_timestamp_type_fail_closed(self):
        for field in ('nonce', 'pid', 'creationFileTime', 'target', 'boundary', 'observedAt'):
            with self.subTest(missing=field):
                marker = copy.deepcopy(self.marker)
                del marker[field]
                self.write_marker(marker)
                with self.assertRaises(RuntimeError):
                    self.execute()
                self.assert_no_intent_or_termination()
        self.write_marker({**self.marker, 'observedAt': '900'})
        with self.assertRaises(RuntimeError):
            self.execute()
        self.assert_no_intent_or_termination()

    def test_reused_pid_with_different_owned_creation_is_rejected(self):
        self.write_marker()
        self.response = {**self.response, 'oldProcess': {**self.identity, 'creationFileTime': '133777000000000099'}}
        with self.assertRaises(RuntimeError):
            self.execute()
        self.assert_no_intent_or_termination()

    def test_linux_restart_waits_for_the_observer_and_rejects_a_graceful_origin_exit(self):
        self.response['oldProcess'] = {'pid': 123, 'startTicks': 10000}
        native = {key: value for key, value in self.marker.items() if key != 'creationFileTime'}
        self.write_marker({**native, 'startTicks': 10000})

        def terminated(timeout):
            self.assertLessEqual(timeout, 40)
            self.assertEqual(json.loads(self.intent_path().read_bytes())['oldProcess'], self.response['oldProcess'])
            return -9

        self.process.wait.side_effect = terminated
        with mock.patch.object(rig.signal, 'SIGKILL', 9, create=True):
            self.assertTrue(self.execute())
            self.process.terminate.assert_not_called()
            self.process.kill.assert_not_called()
            self.process.wait.assert_called_once()
            self.process.wait.side_effect = None
            self.process.wait.return_value = -15
            with self.assertRaisesRegex(RuntimeError, 'SIGKILL'):
                self.execute()
        self.process.terminate.assert_not_called()
        self.process.kill.assert_not_called()

    def test_marker_in_another_run_or_outside_dedicated_root_cannot_arm_observer(self):
        for data in (self.allowed / 'run-2', self.root / 'ordinary-rig/run-1', self.allowed):
            with self.subTest(data=data):
                self.data = data
                self.write_marker()  # Retains the original run-1 target/identity.
                with self.assertRaises(RuntimeError):
                    self.execute()
                self.assert_no_intent_or_termination()

    def test_noncanonical_request_nonce_is_rejected_before_any_marker_read(self):
        for nonce in ('not-a-uuid', self.nonce.upper(), '../escape', self.nonce.replace('-', '')):
            with self.subTest(nonce=nonce):
                self.nonce = nonce
                with mock.patch.object(Path, 'read_text', side_effect=AssertionError('invalid nonce reached marker read')):
                    with self.assertRaises((ValueError, RuntimeError)):
                        self.execute()
                self.assert_no_intent_or_termination()

    def test_malformed_marker_and_publication_failures_do_not_terminate(self):
        self.write_marker()
        self.boundary_path().write_text('{', encoding='utf-8')
        with self.assertRaises(ValueError):
            self.execute()
        self.assert_no_intent_or_termination()
        self.write_marker()
        with mock.patch.object(Path, 'replace', side_effect=OSError('publication refused')):
            with self.assertRaises(OSError):
                self.execute()
        self.assert_no_intent_or_termination()
        with mock.patch.object(Path, 'write_text', side_effect=PermissionError('intent write refused')):
            with self.assertRaises(PermissionError):
                self.execute()
        self.assert_no_intent_or_termination()

    def test_ordinary_restart_without_a_marker_keeps_existing_termination(self):
        # An unrelated run/nonce marker cannot opt this ordinary request in.
        self.data = self.root / 'ordinary-rig/run-1'
        unrelated = self.data / 'settings-native-observer-unrelated' / 'boundary.json'
        unrelated.parent.mkdir(parents=True)
        unrelated.write_text('malformed unrelated content', encoding='utf-8')
        with mock.patch.object(Path, 'read_text', side_effect=AssertionError('ordinary restart read an observer marker')):
            self.assertFalse(self.execute())
        self.process.terminate.assert_called_once_with()
        self.assertFalse(self.intent_path().exists())

    def test_nonrestart_actions_ignore_observer_marker_and_preserve_lifecycle(self):
        self.data = self.root / 'ordinary-rig/run-1'
        self.write_marker({**self.marker, 'pid': 456})
        for action in ('load-baseline', 'upgrade'):
            with self.subTest(action=action):
                self.process.reset_mock()
                with mock.patch.object(Path, 'read_text', side_effect=AssertionError('nonrestart action read observer marker')):
                    self.execute(action)
                self.process.terminate.assert_called_once_with()
                self.assertFalse(self.intent_path().exists())


if __name__ == '__main__':
    unittest.main()
