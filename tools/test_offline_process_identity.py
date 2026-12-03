"""Regression contracts for native rig listener and offline process identity."""
import ast
import hashlib
from http.client import IncompleteRead
import json
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from rig import rig

# RFC 5737 TEST-NET-1 address for the simulated non-loopback destination.
EXTERNAL_FIXTURE_ADDRESS = "192.0.2.10"

class Handle:
    def __init__(self, alive=True): self.alive = alive
    def poll(self): return None if self.alive else 0

def process(pid, parent, created):
    return {"ProcessId": pid, "ParentProcessId": parent,
            "CreationFileTime": None if created is None else created * 10}

def sampler():
    result = rig.OfflineSampler.__new__(rig.OfflineSampler)
    result.pids = {24320}
    result.roots = {24320: (2000, Handle())}
    result.identities = {}
    result.identity_provenance = {}
    result.root_filetimes = {(24320, 2000): 20000}
    result.quiescent_samples = []
    result.identity_queries = []
    result._lock = threading.Lock()
    result.samples = []
    result.linux_samples = {}
    result.reason = ""
    result.sample_count = 0
    return result

class OfflineProcessIdentityTests(unittest.TestCase):
    def test_linux_discovery_uses_the_native_executable_and_matching_ffmpeg(self):
        with tempfile.TemporaryDirectory(dir=rig.ROOT / '.test-results') as folder:
            runtime = Path(folder).resolve() / 'rig-runtime-12.2'
            runtime.mkdir()
            (runtime / 'jellyfin').write_bytes(b'fixture runtime')
            (runtime / 'ffmpeg').write_bytes(b'fixture ffmpeg')
            with patch.object(rig, 'os', SimpleNamespace(name='posix', environ={})):
                discovered = rig.discover_runtimes(runtime)
                found = next(entry for entry in discovered if entry['path'] == str(runtime))
                self.assertEqual(found['version'], '12.2')
                self.assertEqual(found['executable'], str(runtime / 'jellyfin'))
                self.assertEqual(rig.runtime_program(runtime, 'ffmpeg'), runtime / 'ffmpeg')

    def test_linux_listener_requires_an_owned_pid_on_every_listener_row(self):
        child = Handle()
        child.pid = 24320
        owned = 'LISTEN 0 512 127.0.0.1:8197 0.0.0.0:* users:(("jellyfin",pid=24320,fd=142))'
        unowned = 'LISTEN 0 512 [::1]:8197 [::]:*'
        with (patch.object(rig.os, 'name', 'posix'),
              patch.object(rig.shutil, 'which', return_value='/usr/bin/ss'),
              patch.object(rig.subprocess, 'run', return_value=SimpleNamespace(stdout=owned + '\n')) as native):
            self.assertTrue(rig.owned_listener(8197, child)['passed'])
            self.assertIn('sport = :8197', native.call_args.args[0])
            native.return_value.stdout += unowned + '\n'
            self.assertFalse(rig.owned_listener(8197, child)['passed'])
            native.return_value.stdout = owned.replace('pid=24320', 'pid=24321') + '\n'
            self.assertFalse(rig.owned_listener(8197, child)['passed'])

    def test_linux_sampling_uses_the_peer_column_and_only_owned_socket_pids(self):
        monitor = sampler()
        own = 'ESTAB 0 0 [::1]:8197 [::1]:51429 users:(("jellyfin",pid=24320,fd=146))'
        foreign = f'ESTAB 0 0 127.0.0.1:4000 {EXTERNAL_FIXTURE_ADDRESS}:443 users:(("other",pid=243201,fd=2))'
        native_result = SimpleNamespace(stdout=f'{own}\n{foreign}\n')
        with (patch.object(rig.os, 'name', 'posix'),
              patch.object(rig, 'linux_birth', return_value=2000),
              patch.object(rig.shutil, 'which', return_value='/usr/bin/ss'),
              patch.object(rig.subprocess, 'run', return_value=native_result)):
            monitor.sample_once()
            self.assertEqual([row['remoteAddress'] for row in monitor.samples], ['::1'])
            native_result.stdout = own.replace('[::1]:51429', f'{EXTERNAL_FIXTURE_ADDRESS}:51429') + '\n'
            with self.assertRaisesRegex(RuntimeError, 'offline guarantee violated'):
                monitor.sample_once()

    def test_linux_receipt_binds_samples_to_process_lifetimes(self):
        monitor = sampler()
        child = Handle()
        child.pid = 24321
        with (patch.object(rig.os, 'name', 'posix'),
              patch.object(rig, 'linux_birth', side_effect=[2000, 2000, 3000, 3000, 3000, 3001]),
              patch.object(rig, 'linux_tcp_inventory', return_value=[])):
            monitor.sample_once()
            monitor.roots[24320][1].alive = False
            monitor.add_pid(child)
            monitor.sample_once()
            with self.assertRaisesRegex(RuntimeError, 'lifetime'):
                monitor.sample_once()
        self.assertEqual(monitor.linux_samples, {(24320, 2000): set(), (24321, 3000): set()})

    def test_health_requires_a_complete_response_before_the_startup_deadline(self):
        base = 'http://127.0.0.1:8197'
        child = Handle()
        healthy = (200, b'Healthy', {})
        with (patch.object(rig, '_request', side_effect=[IncompleteRead(b'Healthy'), healthy]) as request,
              patch.object(rig, 'owned_listener', return_value={'passed': True}) as listener,
              patch.object(rig.time, 'time', side_effect=[0, 0, .5]),
              patch.object(rig.time, 'sleep')):
            self.assertTrue(rig.wait_healthy(base, child, timeout=1))
            self.assertEqual(request.call_count, 2)
            listener.assert_called_once_with(8197, child)

        with (patch.object(rig, '_request', side_effect=IncompleteRead(b'Healthy')) as request,
              patch.object(rig, 'owned_listener') as listener,
              patch.object(rig.time, 'time', side_effect=[0, 0, .5, 1]),
              patch.object(rig.time, 'sleep')):
            self.assertFalse(rig.wait_healthy(base, child, timeout=1))
            self.assertEqual(request.call_count, 2)
            listener.assert_not_called()

    def test_fresh_temporary_roots_preserve_existing_receipts(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            receipts = root / "receipts"
            old = receipts / "run-1"
            old.mkdir(parents=True)
            marker = old / "run-summary.json"
            marker.write_text("original", encoding="utf-8")

            first_scratch = root / "first"
            (first_scratch / "run-3").mkdir(parents=True)
            first_data, first_receipt = rig.allocate_run(first_scratch, receipts)
            second_data, second_receipt = rig.allocate_run(root / "second", receipts)

            self.assertEqual((first_data.name, first_receipt.name), ("run-4", "run-4"))
            self.assertEqual((second_data.name, second_receipt.name), ("run-5", "run-5"))
            self.assertTrue(all(path.is_dir() for path in (first_data, first_receipt, second_data, second_receipt)))
            self.assertEqual(marker.read_text(encoding="utf-8"), "original")

    def test_allocation_releases_only_its_own_empty_reservation(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            scratch, receipts = root / "scratch", root / "receipts"
            scratch.mkdir()
            receipts.mkdir()
            original_mkdir = Path.mkdir

            def racing_mkdir(target, *args, **kwargs):
                if target == receipts / "run-1":
                    original_mkdir(target)
                    (target / "other.txt").write_text("retained", encoding="utf-8")
                elif target == scratch / "run-2":
                    original_mkdir(target)
                return original_mkdir(target, *args, **kwargs)

            with patch.object(Path, "mkdir", racing_mkdir):
                data, receipt = rig.allocate_run(scratch, receipts)

            self.assertEqual((data.name, receipt.name), ("run-3", "run-3"))
            self.assertEqual((receipts / "run-1" / "other.txt").read_text(encoding="utf-8"), "retained")
            self.assertFalse((receipts / "run-2").exists())
            self.assertTrue((scratch / "run-2").is_dir())

    def test_utf8_inventory_and_malformed_bytes_fail_closed(self):
        monitor = sampler()
        payload = {"Processes": [dict(process(24320, 1, 2000), Name="🎏")], "Connections": []}
        class Result:
            returncode = 0
            stderr = b'VELVETFIN_SAMPLER_STARTED\n'
            stdout = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        self.assertIn(b'\x8f', Result.stdout)  # Undefined in Windows cp1252, as in run 293.
        with patch.object(rig.os, 'name', 'nt'), patch.object(rig.subprocess, 'run', return_value=Result()) as run:
            monitor.sample_once()
        self.assertEqual(monitor.sample_count, 1)
        self.assertNotIn('text', run.call_args.kwargs)
        self.assertIn('UTF8Encoding', run.call_args.args[0][-1])
        bad = Result()
        bad.stdout = b'{"Processes":\x8f}'
        monitor = sampler()
        with patch.object(rig.os, 'name', 'nt'), patch.object(rig.subprocess, 'run', return_value=bad):
            with self.assertRaisesRegex(RuntimeError, 'invalid UTF-8 inventory'):
                monitor.sample_once()
        diagnostic = monitor.identity_queries[-1]['responseDiagnostic']
        self.assertEqual(diagnostic['decodeErrorOffset'], 13)
        self.assertEqual(monitor.sample_count, 0)

    def test_sampler_failure_records_bounded_safe_process_diagnostics(self):
        cases = [('', 0, 'VELVETFIN_SAMPLER_STARTED\nsecret token', 'incomplete inventory', True, False),
                 ('{}', 0, '', 'incomplete inventory', False, False),
                 ('not-json', 0, 'VELVETFIN_SAMPLER_SCRIPT_FAILED\nsecret token', 'JSON', False, True),
                 ('', 7, 'VELVETFIN_SAMPLER_STARTED\nVELVETFIN_SAMPLER_SCRIPT_FAILED\nsecret token', 'sampler command failed', True, True)]
        for stdout, returncode, stderr, expected, started, script_failed in cases:
            with self.subTest(stdout=stdout, returncode=returncode):
                monitor = sampler()
                class Result: pass
                result = Result()
                result.stdout, result.stderr, result.returncode = stdout.encode('utf-8'), stderr.encode('utf-8'), returncode
                with patch.object(rig.os, 'name', 'nt'), patch.object(rig.subprocess, 'run', return_value=result):
                    with self.assertRaisesRegex(RuntimeError, expected):
                        monitor.sample_once()
                diagnostic = monitor.identity_queries[-1]['responseDiagnostic']
                self.assertEqual(diagnostic['returnCode'], returncode)
                self.assertEqual(diagnostic['stderrBytes'], len(stderr.encode('utf-8')))
                self.assertEqual(diagnostic['stderrSha256'], hashlib.sha256(stderr.encode('utf-8')).hexdigest())
                self.assertEqual(diagnostic['scriptStarted'], started)
                self.assertEqual(diagnostic['scriptFailed'], script_failed)
                self.assertNotIn('secret token', json.dumps(diagnostic))
                self.assertNotIn(stdout, json.dumps(diagnostic)) if stdout else None
                self.assertEqual(monitor.sample_count, 0)

    def test_incomplete_inventory_records_response_shape_without_process_data(self):
        for stdout, shape, missing in [('', 'empty', ['Processes', 'Connections']),
                                       ('{}', 'object', ['Processes', 'Connections']),
                                       ('{"Processes":[]}', 'object', ['Connections'])]:
            with self.subTest(stdout=stdout):
                monitor = sampler()
                class Result:
                    returncode = 0
                    stderr = b''
                result = Result()
                result.stdout = stdout.encode('utf-8')
                with patch.object(rig.os, 'name', 'nt'), patch.object(rig.subprocess, 'run', return_value=result):
                    with self.assertRaisesRegex(RuntimeError, 'incomplete inventory'):
                        monitor.sample_once()
                query = monitor.identity_queries[-1]
                self.assertEqual(query['responseDiagnostic']['jsonShape'], shape)
                self.assertEqual(query['responseDiagnostic']['missingFields'], missing)
                self.assertEqual(query['responseDiagnostic']['stdoutBytes'], len(stdout.encode('utf-8')))
                self.assertEqual(monitor.sample_count, 0)
                self.assertNotIn('stdout', query['responseDiagnostic'])

    def test_installer_probe_passes_owned_process_handle(self):
        path = Path(__file__).resolve().parent / "controls" / "installer_interruptions.py"
        tree = ast.parse(path.read_text(encoding="utf-8"))
        calls = [node for node in ast.walk(tree) if isinstance(node, ast.Call)
                 and isinstance(node.func, ast.Name) and node.func.id == "OfflineSampler"]
        self.assertEqual(len(calls), 1)
        self.assertIsInstance(calls[0].args[0], ast.List)
        self.assertEqual([item.id for item in calls[0].args[0].elts if isinstance(item, ast.Name)], ["process"])
        with self.assertRaisesRegex(RuntimeError, "owned process handle"):
            rig.OfflineSampler([123])

    def test_reused_parent_does_not_own_old_chrome_child(self):
        monitor = sampler()
        owned = monitor._owned_windows([process(24320, 1, 2000), process(61496, 24320, 1000),
                                         process(9896, 24320, 2100), process(30, 9896, 2200)])
        self.assertEqual(owned, {24320: 2000, 9896: 2100, 30: 2200})
        self.assertEqual(monitor.identity_provenance["9896:2100"]["parentIdentity"], "24320:2000")
        self.assertEqual(monitor.identity_provenance["30:2200"]["parentIdentity"], "9896:2100")
        self.assertEqual(monitor.identity_provenance["24320:2000"]["handleCreationFileTime"], "20000")

    def test_current_descendant_external_connection_is_blocked(self):
        monitor = sampler()
        payload = {"Processes": [process(24320, 1, 2000), process(9896, 24320, 2100)],
                   "Connections": [{"OwningProcess": 9896, "RemoteAddress": EXTERNAL_FIXTURE_ADDRESS, "RemotePort": 8096, "State": 5}]}
        class Result: stdout = json.dumps(payload).encode('utf-8')
        with patch.object(rig.os, "name", "nt"), patch.object(rig.subprocess, "run", return_value=Result()):
            with self.assertRaisesRegex(RuntimeError, "offline guarantee violated"):
                monitor.sample_once()
        self.assertFalse(monitor.samples[0]["loopback"])
        self.assertEqual(monitor.samples[0]["remoteAddress"], EXTERNAL_FIXTURE_ADDRESS)
        self.assertEqual(monitor.samples[0]["remotePort"], 8096)
        self.assertEqual(monitor.samples[0]["processIdentity"], "9896:2100")

    def test_registration_during_inventory_applies_to_next_query(self):
        monitor = sampler()
        old_inventory = {"Processes": [process(24320, 1, 2000)], "Connections": []}
        new_inventory = {"Processes": [process(24320, 1, 2000), process(55, 1, 4000), process(56, 55, 4100)],
                         "Connections": [{"OwningProcess": 56, "RemoteAddress": EXTERNAL_FIXTURE_ADDRESS, "RemotePort": 8096, "State": 5}]}
        class Result:
            def __init__(self, payload): self.stdout = json.dumps(payload).encode('utf-8')
        def register_during_query(*args, **kwargs):
            with monitor._lock:
                monitor.roots[55] = (4000, Handle())
                monitor.root_filetimes[(55, 4000)] = 40000
                monitor.pids.add(55)
            return Result(old_inventory)
        with patch.object(rig.os, "name", "nt"):
            with patch.object(rig.subprocess, "run", side_effect=register_during_query):
                monitor.sample_once()
            self.assertEqual([row["pid"] for row in monitor.identity_queries[0]["selectedRoots"]], [24320])
            self.assertEqual(monitor.sample_count, 1)
            with patch.object(rig.subprocess, "run", return_value=Result(new_inventory)):
                with self.assertRaisesRegex(RuntimeError, "offline guarantee violated"):
                    monitor.sample_once()
        self.assertEqual([row["pid"] for row in monitor.identity_queries[1]["selectedRoots"]], [55, 24320])
        self.assertEqual(monitor.samples[-1]["processIdentity"], "56:4100")

    def test_missing_preexisting_root_records_failed_query(self):
        monitor = sampler()
        class Result: stdout = json.dumps({"Processes": [process(1, 0, 1000)], "Connections": []}).encode('utf-8')
        with patch.object(rig.os, "name", "nt"), patch.object(rig.subprocess, "run", return_value=Result()):
            with self.assertRaisesRegex(RuntimeError, "root process identity missing or changed"):
                monitor.sample_once()
        query = monitor.identity_queries[-1]
        self.assertLessEqual(query["queryStartedEpochNs"], query["queryCompletedEpochNs"])
        self.assertEqual(query["rootStates"][0]["identity"], "24320:2000")
        self.assertIsNone(query["rootStates"][0]["observedCreationFileTime"])
        self.assertIn("root process identity missing", query["failure"])

    def test_root_reuse_and_missing_identity_fail_closed(self):
        for processes in ([process(24320, 1, 3000)], [process(24320, 1, None)], [process(1, 0, 1000)]):
            with self.subTest(processes=processes), self.assertRaises(RuntimeError):
                sampler()._owned_windows(processes)
        with self.assertRaises(RuntimeError):
            sampler()._owned_windows([process(24320, 1, 2000), process(99, 24320, None)])

    def test_observed_child_survives_parent_exit_but_reused_pid_does_not(self):
        monitor = sampler()
        monitor._owned_windows([process(24320, 1, 2000), process(99, 24320, 2100)])
        monitor.roots[24320][1].alive = False
        self.assertEqual(monitor._owned_windows([process(99, 24320, 2100)]), {99: 2100})
        self.assertEqual(monitor._owned_windows([process(99, 1, 4000)]), {})
        self.assertEqual(monitor.quiescent_samples[-1]["rootStates"][0]["handleExitCode"], 0)

    def test_exited_root_pid_reuse_is_quiescent_then_restart_is_monitored(self):
        monitor = sampler()
        monitor._owned_windows([process(24320, 1, 2000)])
        monitor.roots[24320][1].alive = False
        self.assertEqual(monitor._owned_windows([process(24320, 1, 3000), process(61496, 24320, 3100)]), {})
        self.assertEqual(monitor.quiescent_samples[-1]["rootStates"][0]["observedCreationFileTime"], "30000")
        monitor.roots[55] = (4000, Handle())
        monitor.root_filetimes[(55, 4000)] = 40000
        payload = {"Processes": [process(24320, 1, 3000), process(55, 1, 4000), process(56, 55, 4100)],
                   "Connections": [{"OwningProcess": 56, "RemoteAddress": EXTERNAL_FIXTURE_ADDRESS, "RemotePort": 8096, "State": 5}]}
        class Result: stdout = json.dumps(payload).encode('utf-8')
        with patch.object(rig.os, "name", "nt"), patch.object(rig.subprocess, "run", return_value=Result()):
            with self.assertRaisesRegex(RuntimeError, "offline guarantee violated"):
                monitor.sample_once()
        self.assertEqual(monitor.samples[-1]["processIdentity"], "56:4100")

    def test_empty_root_registry_fails_closed(self):
        monitor = sampler()
        monitor.roots.clear()
        with self.assertRaisesRegex(RuntimeError, "no registered root"):
            monitor._owned_windows([process(1, 0, 1000)])

if __name__ == "__main__": unittest.main()
