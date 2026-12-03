"""Controls for replay of Linux debugger and kernel file observations."""
from copy import deepcopy
import base64
import io
import json
from pathlib import Path
import stat
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

from release_evidence import ROOT
from rig import recovery
from rig import settings_posix_crash_observer as recorder
from rig import settings_posix_journal_evidence as proof
from rig.settings_native_journal_evidence import sha
from rig.server_log import scan
from rig.server_log import scan


NONCE = 'bf0297ea-153b-4c76-a867-12505c1c5630'


def lines(boundary, length=1350):
    stops = [('ftruncate', 'entry', 0, '-'), ('ftruncate', 'return', 0, '0'),
             ('pwrite64', 'entry', length, '-'), ('pwrite64', 'return', length, str(length)),
             ('fsync', 'entry', 0, '-'), ('fsync', 'return', 0, '0')]
    count = {'prepared': 1, 'truncated': 3, 'written-unflushed': 5, 'flushed': 6}[boundary]
    trace = ['=thread-group-started,id="i1",pid="41"', '=thread-created,id="3",group-id="i1"']
    for syscall, edge, argument, returned in stops[:count]:
        trace.extend(['*running,thread-id="all"',
                      f'*stopped,reason="syscall-{edge}",syscall-name="{syscall}",thread-id="3",stopped-threads="all"',
                      f'VF_SETTINGS_STOP {NONCE} 41 3 {syscall} {edge} 17 2049 710 {argument} {returned}'])
    trace.append('*stopped,reason="exited-signalled",signal-name="SIGKILL",signal-meaning="Killed"')
    return trace


def storage():
    target = {'device': 2049, 'inode': 710, 'uid': 1000, 'gid': 1000, 'mode': stat.S_IFREG | 0o640,
              'acl': {'type': 'posix', 'entries': ['user::rw-', 'user:1001:r--', 'group::r--',
                                                  'mask::r--', 'other::---']}}
    protected = {'device': 2049, 'inode': 712, 'uid': 1000, 'gid': 1000, 'mode': stat.S_IFLNK | 0o777,
                 'destination': 'protected-settings.xml'}
    return {key: deepcopy(target) for key in ('before', 'paused', 'recovered', 'retry')}, protected


class PosixNativeJournalProof(unittest.TestCase):
    def test_restricted_debugger_launch_declares_only_the_owning_parent(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as directory:
            scope = Path(directory) / 'ptrace_scope'
            scope.write_text('1\n', encoding='ascii')
            with (patch.object(recorder.os, 'getppid', return_value=4321),
                  patch('ctypes.CDLL') as library):
                library.return_value.prctl.return_value = 0
                recorder.grant_parent_ptrace(scope)
                prctl = library.return_value.prctl
                prctl.assert_called_once_with(0x59616d61, 4321, 0, 0, 0)
                self.assertEqual(scope.read_text(encoding='ascii'), '1\n')
                scope.write_text('3\n', encoding='ascii')
                with self.assertRaisesRegex(ValueError, 'prohibits'):
                    recorder.grant_parent_ptrace(scope)
                prctl.assert_called_once()

    def test_link_control_must_share_boot_and_device_with_each_settings_run(self):
        control = {'bootId': 'boot-a', 'device': 7, 'process': (41, 1000)}
        valid = {'nativeRun': {**control, 'process': (42, 1200)}}
        proof.verify_link_location(control, [valid])
        for changed in ({'bootId': 'boot-b'}, {'device': 8}, {'process': control['process']}):
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                proof.verify_link_location(control, [{'nativeRun': {**valid['nativeRun'], **changed}}])

    def test_link_replay_requires_the_native_refusal_and_the_preserved_target(self):
        from pathlib import PurePosixPath

        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as directory:
            root = Path(directory).resolve()
            native = PurePosixPath('/owned/posix/run-3')
            installed = root / 'plugins/Velvetfin_1.3.0.0/Jellyfin.Plugin.Velvetfin.dll'
            installed.parent.mkdir(parents=True)
            installed.write_bytes(b'candidate bytes')
            exact = {'version': '1.3.0.0', 'dllSha256': sha(installed.read_bytes()),
                     'zipSha256': '1' * 64, 'sourceSha256': '2' * 64}
            scenario = 'current-config-symlink'
            boot = '97b0b249-f216-4e7f-8657-ac14e5b7d466'
            for name, value in [('uname.txt', 'Linux'), ('boot-id.txt', boot), ('actor-boot-id.txt', boot),
                                ('settings-link-process.stat', f'41 (jellyfin) S 1 {"0 " * 17}4200')]:
                (root / name).write_text(value, encoding='ascii')
            reason = f'A Velvetfin settings transaction path is a link or directory: {native / recovery.SETTINGS_PATH.as_posix()}'
            warning = f"[2026-11-23 23:00:00.000 +00:00] [WRN] [10] Jellyfin.Plugin.Velvetfin.Plugin: Couldn't initialize settings"
            path = native / recovery.SETTINGS_PATH.as_posix()
            warning = warning.replace("Couldn't initialize settings", f"[Velvetfin] Couldn't initialize settings at {path}: {reason}")
            log = root / 'stdout.log'
            log.write_text(warning + f'\nSystem.IO.IOException: {reason}\n', encoding='utf-8')
            server_scan = scan(log, scenario=scenario, data=native)
            server_bytes = json.dumps(server_scan).encode()
            (root / 'server-log-verification.json').write_bytes(server_bytes)
            summary = {'scenario': scenario, 'pluginVersion': exact['version'], 'pluginDllSha256': exact['dllSha256'],
                       'pluginZipSha256': exact['zipSha256'], 'releaseEligible': True, 'runDirectory': str(native),
                       'pid': 41, 'listenerOwnership': {'passed': True, 'expectedPid': 41, 'actualPids': [41]},
                       'serverLogVerification': {'passed': True, 'receipt': 'server-log-verification.json', 'sha256': sha(server_bytes)},
                       **{key: exact for key in ('identity', 'workspaceIdentityAtLaunch', 'sealedCandidateIdentity')}}
            _, link = storage()
            protected = (root / recovery.SETTINGS_PATH).with_name('protected-settings.xml')
            protected.parent.mkdir(parents=True)
            protected.write_bytes(b'original settings')
            protected_hash = sha(protected.read_bytes())
            seeded = {'scenario': scenario, 'settingsLink': link,
                      'protected': {protected.relative_to(root).as_posix(): protected_hash}}
            outcome = {'scenario': scenario, 'passed': True, 'failures': [], 'observations': [
                {'settingsLink': {'readStatus': 503, 'writeStatus': 500, 'after': link, 'targetSha256': protected_hash,
                                  'journalPresent': False}}]}
            def save(name, value):
                (root / name).write_text(json.dumps(value), encoding='utf-8')
            save('run-summary.json', summary)
            save('recovery-before.json', seeded)
            save('recovery-receipt.json', outcome)
            save('offline-receipt.json', {'passed': True, 'sampler': 'ss', 'failure': None, 'externalConnections': [],
                                          'sampleCount': 1, 'samples': [{'pid': 41, 'startTicks': 4200, 'remoteAddresses': []}]})
            captured = proof.inspect_link_control(root, {'identity': exact}, 'linux')
            self.assertEqual((captured['bootId'], captured['device']), (boot, 2049))
            self.assertIn('stdout.log', captured['inputHashes'])
            for name, value in (('writeStatus', 204), ('journalPresent', True), ('targetSha256', 'wrong')):
                invalid = deepcopy(outcome)
                invalid['observations'][0]['settingsLink'][name] = value
                save('recovery-receipt.json', invalid)
                with self.subTest(name=name), self.assertRaises(ValueError):
                    proof.inspect_link_control(root, {'identity': exact}, 'linux')

    def test_symbolic_link_control_checks_both_routes_and_preserves_the_original(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as directory:
            root = Path(directory)
            link = {'device': 7, 'inode': 127, 'uid': 2, 'gid': 2, 'mode': stat.S_IFLNK | 0o777,
                    'destination': 'protected-settings.xml'}
            with (patch.object(Path, 'symlink_to', autospec=True) as symlink,
                  patch.object(recovery, 'settings_link', return_value=link, create=True)):
                seeded = recovery.seed(root, 'current-config-symlink')
            symlink.assert_called_once_with(root / 'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml',
                                            'protected-settings.xml')
            (root / 'stdout.log').write_text('Loaded plugin: Velvetfin 1.3.0.0', encoding='utf-8')
            requests = []

            def api_call(method, route, body=None):
                requests.append((method, route))
                status = {'POST': 500}.get(method, 503 if route == '/Velvetfin/Settings' else 200)
                return status, b'', {}

            api = SimpleNamespace(call=api_call, base='http://127.0.0.1')
            with (patch('rig._request', return_value=(200, b'<html></html>', {}), create=True),
                  patch.object(recovery, 'settings_link', return_value=link, create=True) as snapshot):
                report = recovery.verify(root, seeded, api, restart_with_settings=None)
                self.assertTrue(report['passed'])
                self.assertIn(('GET', '/Velvetfin/Settings'), requests)
                self.assertIn(('POST', f'/Plugins/{recovery.GUID}/Configuration'), requests)
                snapshot.return_value = {**link, 'inode': 128}
                changed = recovery.verify(root, seeded, api, restart_with_settings=None)
                self.assertFalse(changed['passed'])
                self.assertTrue(any('link' in failure for failure in changed['failures']))

    def test_seed_requires_a_real_extended_acl_readback_on_the_disposable_file(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as directory:
            target = Path(directory).resolve() / 'settings.xml'
            target.write_bytes(b'settings')
            uid = target.stat().st_uid
            before = 'user::rw-\ngroup::---\nother::---\n'
            after = 'user::rw-\nuser:65534:---\ngroup::---\nmask::---\nother::---\n'
            with (patch.object(recorder.os, 'geteuid', return_value=uid, create=True),
                  patch.object(recorder.subprocess, 'check_output', side_effect=[before, after]),
                  patch.object(recorder.subprocess, 'run') as setting):
                self.assertTrue(proof.extended_acl(recorder.prepare_storage(target, 'linux')['acl']))
            self.assertEqual(setting.call_args.args[0], ['setfacl', '-m', 'u:65534:---', '--', str(target)])
            with (patch.object(recorder.os, 'geteuid', return_value=uid, create=True),
                  patch.object(recorder.subprocess, 'check_output', return_value=before),
                  patch.object(recorder.subprocess, 'run')):
                with self.assertRaisesRegex(ValueError, 'named user'):
                    recorder.prepare_storage(target, 'linux')

    def test_nfs4_seed_is_nonrecursive_and_preserves_existing_entries(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as directory:
            target = Path(directory).resolve() / 'settings.xml'
            target.write_bytes(b'settings')
            info = target.stat()
            owner = {'tag': 'owner@', 'id': None, 'type': 'ALLOW', 'perms': {'READ_DATA': True},
                     'flags': {}, 'who': None}
            deny = {'tag': 'USER', 'id': 65534, 'type': 'DENY', 'perms': {'READ_DATA': True}, 'flags': {}}
            original = {'path': str(target), 'uid': info.st_uid, 'gid': info.st_gid,
                        'acltype': 'NFS4', 'acl': [owner], 'aclflags': {'protected': True}}
            updated = {**original, 'acl': [deny, owner]}
            with (patch.object(recorder.os, 'geteuid', return_value=info.st_uid, create=True),
                  patch.object(recorder.subprocess, 'check_output', side_effect=[
                      json.dumps(original), json.dumps(original), json.dumps(updated)]),
                  patch.object(recorder.subprocess, 'run') as setting):
                prepared = recorder.prepare_storage(target, 'truenas')
            command = setting.call_args.args[0]
            self.assertEqual(command[:4], ['midclt', 'call', '--job', 'filesystem.setacl'])
            request = json.loads(command[4])
            self.assertEqual(request['path'], str(target))
            self.assertIs(request['options']['recursive'], False)
            self.assertEqual(request['dacl'], [deny, {k: v for k, v in owner.items() if k != 'who'}])
            self.assertEqual(prepared['acl']['flags'], original['aclflags'])

    def test_host_capture_rejects_a_mismatched_truenas_boot(self):
        boot = '97b0b249-f216-4e7f-8657-ac14e5b7d466'
        other = '67af97c4-eadc-4d5d-b53f-ec6a1008474f'
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as directory:
            run = Path(directory).resolve()
            local = run / 'local-boot'
            local.write_text(boot, encoding='ascii')
            proc = run / 'process-41'
            process_boot = proc / 'root/proc/sys/kernel/random/boot_id'
            process_boot.parent.mkdir(parents=True)
            process_boot.write_text(boot, encoding='ascii')
            args = SimpleNamespace(run=run, host='truenas', nonce=NONCE, boundary='prepared')
            summary = {'sealedCandidateIdentity': {'version': '1.3.0.0', 'zipSha256': 'a' * 64, 'unused': True}}
            target = run / 'owned-settings.xml'
            with patch.object(recorder.platform, 'system', return_value='Linux'):
                with patch.object(recorder.subprocess, 'check_output', side_effect=[json.dumps(other)]):
                    with self.assertRaisesRegex(ValueError, 'kernel boot'):
                        recorder.capture_host(args, summary, target, proc, boot_file=local)
                self.assertFalse((run / 'settings-posix-native.json').exists())
                with patch.object(recorder.subprocess, 'check_output',
                                  side_effect=[json.dumps(boot), '"TrueNAS-SCALE-25.10.0"']) as midclt:
                    recorder.capture_host(args, summary, target, proc, boot_file=local)
            self.assertEqual([call.args[0][-1] for call in midclt.call_args_list], ['system.boot_id', 'system.version'])
            read = lambda name: (run / name).read_bytes()
            self.assertEqual(proof.verify_host(read, 'truenas'), boot)
            manifest = json.loads(read('settings-posix-native.json'))
            self.assertEqual(manifest['candidateIdentity']['zipSha256'], 'a' * 64)
            self.assertNotIn('unused', manifest['candidateIdentity'])

    def test_storage_capture_binds_the_acl_to_the_owned_inode(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as directory:
            target = Path(directory).resolve() / 'settings.xml'
            target.write_bytes(b'settings')
            inode = target.stat()
            acl = 'user::rw-\nuser:65534:---\ngroup::---\nmask::---\nother::---\n'
            with patch.object(recorder.subprocess, 'check_output', return_value=acl) as binary:
                captured = recorder.capture_storage(target, 'linux')
            self.assertEqual(binary.call_args.args[0], ['getfacl', '-acEn', '--', str(target)])
            self.assertEqual(captured, {'device': inode.st_dev, 'inode': inode.st_ino, 'uid': inode.st_uid,
                                        'gid': inode.st_gid, 'mode': inode.st_mode,
                                        'acl': {'type': 'posix', 'entries': acl.splitlines()}})
            other = target.with_name('next.xml')
            other.write_bytes(b'outside transaction')

            def replaces_file(*args, **kwargs):
                other.replace(target)
                return acl

            with patch.object(recorder.subprocess, 'check_output', side_effect=replaces_file):
                with self.assertRaisesRegex(ValueError, 'changed during'):
                    recorder.capture_storage(target, 'linux')

    def test_truenas_storage_capture_keeps_acl_order_permissions_and_flags(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as directory:
            target = Path(directory).resolve() / 'settings.xml'
            target.write_bytes(b'settings')
            inode = target.stat()
            named = {'tag': 'USER', 'id': 65534, 'type': 'DENY', 'perms': {'READ_DATA': True},
                     'flags': {'INHERITED': False}, 'who': None}
            group = {'tag': 'group@', 'id': None, 'type': 'ALLOW', 'perms': {'READ_DATA': True},
                     'flags': {'INHERITED': True}}
            acl = {'path': str(target), 'uid': inode.st_uid, 'gid': inode.st_gid, 'acltype': 'NFS4',
                   'acl': [named, group], 'aclflags': {'protected': True}}
            with patch.object(recorder.subprocess, 'check_output', return_value=json.dumps(acl)) as binary:
                captured = recorder.capture_storage(target, 'truenas')['acl']
            self.assertEqual(binary.call_args.args[0], ['midclt', 'call', 'filesystem.getacl', str(target), 'false', 'false'])
            self.assertEqual(captured['type'], 'nfs4')
            tag, uid, details = captured['entries'][0].split(':', 2)
            self.assertEqual((tag, uid), ('user', '65534'))
            self.assertEqual(json.loads(details), {key: value for key, value in named.items() if key != 'who'})
            self.assertEqual(captured['flags'], acl['aclflags'])

    def test_offline_replay_requires_a_passing_native_receipt_and_both_lifetimes(self):
        before = {'pid': 41, 'startTicks': 1000, 'remoteAddresses': ['127.0.0.1']}
        after = {'pid': 42, 'startTicks': 2000, 'remoteAddresses': []}
        other = {'pid': 43, 'startTicks': 2100, 'remoteAddresses': ['::1']}
        receipt = {'passed': True, 'sampler': 'ss', 'sampleCount': 3, 'failure': None,
                   'externalConnections': [], 'samples': [before, after, other]}
        proof.verify_offline(receipt, (41, 1000), (42, 2000))
        for invalid in ({**receipt, 'passed': False}, {**receipt, 'samples': [before, other]},
                        {**receipt, 'samples': [before, after, {**other, 'remoteAddresses': ['192.0.2.1']}]},
                        {**receipt, 'samples': [before, {**after, 'startTicks': 2001}]}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                proof.verify_offline(invalid, (41, 1000), (42, 2000))

    def test_the_existing_settings_journey_chooses_native_observers_and_checks_restart_identity(self):
        producer = ROOT / 'plugin/tools/rig/e2e/settings-crash-native.js'
        program = """
const assert = require('node:assert/strict');
const {observerScript, checkRestart} = require(process.argv[1]);
assert.equal(observerScript('win32'), 'settings_native_crash_observer.py');
assert.equal(observerScript('linux'), 'settings_posix_crash_observer.py');
assert.throws(() => observerScript('darwin'), /native Windows or Linux/);
const oldProcess = {pid: 41, startTicks: 1000, returncode: -9};
const observer = {startTicks: 1000};
const control = {passed: true, oldProcess, newProcess: {pid: 42, startTicks: 2000}};
checkRestart(control, observer, 41, 'linux');
assert.throws(() => checkRestart(control, {startTicks: 1001}, 41, 'linux'));
assert.throws(() => checkRestart({...control, oldProcess: {...oldProcess, returncode: -15}}, observer, 41, 'linux'));
assert.throws(() => checkRestart({...control, newProcess: {...control.newProcess, pid: 41}}, observer, 41, 'linux'));
checkRestart({passed: true, oldProcess: {pid: 41, creationFileTime: '10', exited: true}},
             {processBefore: {creationFileTime: '10'}}, 41, 'win32');
"""
        child = subprocess.run(['node', '-e', program, str(producer)], capture_output=True, text=True, timeout=10)
        self.assertEqual(child.returncode, 0, child.stderr)

    def test_gdb_transport_keeps_a_syscall_stop_that_arrived_before_the_command_result(self):
        stopped = '*stopped,reason="syscall-entry",syscall-name="ftruncate",thread-id="3",stopped-threads="all"'
        stdout = io.StringIO(f'{stopped}\n1^running\n2^done,value="17"\n')
        process = SimpleNamespace(stdout=stdout, stdin=io.StringIO())
        retained = io.StringIO()
        driver = recorder.Debugger(process, retained)
        driver.command('-exec-continue', {'running'})
        self.assertEqual(driver.next_stop(), stopped)
        self.assertEqual(driver.register('3', 'rdi'), 17)
        self.assertIn('2-data-evaluate-expression --thread 3 "$rdi"', process.stdin.getvalue())
        self.assertIn(stopped, retained.getvalue())
        self.assertIn('2^done,value="17"', retained.getvalue())

    def test_unrelated_descriptor_does_not_count_and_target_return_matches_the_saved_entry(self):
        event = '*stopped,reason="syscall-entry",syscall-name="pwrite64",thread-id="3",stopped-threads="all"'
        registers = {'rdi': 17, 'rdx': 1350, 'rax': 1350}
        debugger = SimpleNamespace(register=lambda thread, register: registers[register])
        calls = {}
        self.assertIsNone(recorder.observe_stop(debugger, event, calls, lambda fd: (2049, 711), (2049, 710)))
        self.assertFalse(calls)
        self.assertEqual(recorder.observe_stop(debugger, event, calls, lambda fd: (2049, 710), (2049, 710)),
                         ('3', 'pwrite64', 'entry', 17, 1350, '-'))
        returned = event.replace('syscall-entry', 'syscall-return')
        self.assertEqual(recorder.observe_stop(debugger, returned, calls, lambda fd: (2049, 710), (2049, 710)),
                         ('3', 'pwrite64', 'return', 17, 1350, '1350'))
        self.assertFalse(calls)
        self.assertIsNone(recorder.observe_stop(debugger, returned, calls, lambda fd: (2049, 710), (2049, 710)))

    def test_recorder_refuses_outside_or_ambiguous_native_process_command(self):
        from pathlib import PurePosixPath

        run = PurePosixPath('/owned/rig/run-1')
        runtime = PurePosixPath('/owned/runtime')
        arguments = [b'/owned/runtime/jellyfin', b'--datadir', b'/owned/rig/run-1',
                     b'--configdir', b'/owned/rig/run-1/config']
        recorder.verify_command(b'\0'.join(arguments) + b'\0', run, runtime)
        for edited in (arguments + [b'--datadir', b'/different'], arguments[1:],
                       [arguments[0], *[b'/other' if arg == arguments[2] else arg for arg in arguments[1:]]]):
            with self.subTest(command=edited), self.assertRaises(ValueError):
                recorder.verify_command(b'\0'.join(edited) + b'\0', run, runtime)

    def test_all_four_real_syscall_shapes_are_required(self):
        for boundary in ('prepared', 'truncated', 'written-unflushed', 'flushed'):
            with self.subTest(boundary=boundary):
                proof.verify_trace(lines(boundary), boundary, NONCE, 41, (2049, 710), 1350)

    def test_changed_status_inode_thread_or_stop_point_cannot_be_relabelled(self):
        original = lines('flushed')
        for change in [lambda raw: raw.replace('fsync return 17 2049 710 0 0', 'fsync return 17 2049 710 0 -5'),
                       lambda raw: raw.replace('syscall-name="pwrite64"', 'syscall-name="read"'),
                       lambda raw: raw.replace('2049 710 1350 1350', '2049 710 1350 1349'),
                       lambda raw: raw.replace('return 17 2049 710', 'return 17 2049 711'),
                       lambda raw: raw.replace('thread-id="3"', 'thread-id="4"'),
                       lambda raw: raw.replace('stopped-threads="all"', 'stopped-threads=["3"]'),
                       lambda raw: raw.replace('reason="syscall-entry"', 'reason="breakpoint-hit"'),
                       lambda raw: raw.replace('signal-name="SIGKILL"', 'signal-name="SIGTERM"'),
                       lambda raw: raw.replace('fsync return 17', 'fsync return 18'),
                       lambda raw: raw.replace('pid="41"', 'pid="42"')]:
            raw = '\n'.join(original)
            changed = change(raw)
            with self.subTest(trace=changed), self.assertRaises(ValueError):
                proof.verify_trace(changed.splitlines(), 'flushed', NONCE, 41, (2049, 710), 1350)
        for trace in (original[:-1] + ['*running,thread-id="all"'] + original[-1:], original[:-2] + original[-1:],
                      original[:-1] + original[4:5] + original[-1:]):
            with self.subTest(trace=trace), self.assertRaises(ValueError):
                proof.verify_trace(trace, 'flushed', NONCE, 41, (2049, 710), 1350)

    def test_process_stat_uses_kernel_start_ticks_and_unambiguous_command_boundary(self):
        tail = ' '.join(['R', '1', *['0'] * 17, '4200', '20'])
        self.assertEqual(proof.process_birth(f'41 (a jellyfin ) daemon) {tail}'), (41, 4200))
        for raw in ('41 (jellyfin) R 1', f'41 (jellyfin) {tail.replace("4200", "0")}',
                    f'0 (jellyfin) {tail}'):
            with self.subTest(stat=raw), self.assertRaises(ValueError):
                proof.process_birth(raw)

    def test_storage_requires_same_inode_owner_mode_and_extended_acl(self):
        observations, _ = storage()
        self.assertEqual(proof.verify_storage(observations), (2049, 710))
        for field, value in [('inode', 711), ('uid', 0), ('gid', 0), ('mode', stat.S_IFREG | 0o600),
                             ('acl', {'type': 'posix', 'entries': ['user::rw-']})]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                altered = deepcopy(observations)
                altered['recovered'][field] = value
                proof.verify_storage(altered)

    def test_storage_rejects_consistent_but_incomplete_or_conflicting_posix_acls(self):
        observations, _ = storage()
        complete = observations['before']['acl']['entries']
        invalid = {
            'missing owning group': [value for value in complete if not value.startswith('group::')],
            'duplicate named user': [*complete, 'user:1001:rw-'],
            'qualifier on other': [*complete[:-1], 'other:42:---'],
            'mask conflicts with file mode': [*complete[:3], 'mask::rw-', complete[-1]],
        }
        for defect, entries in invalid.items():
            altered = deepcopy(observations)
            for stage in altered.values():
                stage['acl']['entries'] = entries
            with self.subTest(defect=defect), self.assertRaisesRegex(ValueError, 'POSIX ACL'):
                proof.verify_storage(altered)

    def test_native_case_replays_exact_zip_transaction_and_retry_on_each_posix_host(self):
        dll = b'exact candidate DLL fixture'
        expected = {'version': '1.3.0.0', 'dllSha256': sha(dll), 'zipSha256': 'a' * 64, 'sourceSha256': 'b' * 64}
        original = b'<PluginConfiguration><HeroTag>crash-baseline</HeroTag><AccentColor>#123456</AccentColor></PluginConfiguration>'
        intended = original.replace(b'crash-baseline', b'native-crash-intended').replace(b'#123456', b'#abcdef')
        payload = b'{"HeroTag":"native-crash-intended","AccentColor":"#abcdef"}'
        target = '/owned/run/plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
        stats, _ = storage()
        boot = b'97b0b249-f216-4e7f-8657-ac14e5b7d466\n'
        observer_dir = 'settings-native-observer-' + NONCE
        intent = {'nonce': NONCE, 'action': 'restart', 'oldProcess': {'pid': 41, 'startTicks': 4200},
                  'stopRequestedAt': 3}
        observation = {'nonce': NONCE, 'pid': 41, 'startTicks': 4200, 'boundary': 'truncated', 'target': target,
                       'observedAt': 2, 'killRequestedAt': 4, 'exitedAt': 5, 'stopIntent': intent,
                       'passed': True, 'boundaryObserved': True, 'killedWhileStopped': True}
        control = {'nonce': NONCE, 'stopRequestedAt': 3, 'completedAt': 6, 'passed': True,
                   'dll': {field: expected['dllSha256'] for field in ('expectedSha256', 'beforeSha256', 'restoredSha256')},
                   'oldProcess': {'pid': 41, 'startTicks': 4200, 'returncode': -9},
                   'newProcess': {'pid': 42, 'startTicks': 4400}}
        status = {'boundary': 'truncated', 'sentAt': 1, 'save': {'error': 'connection reset', 'at': 4},
                  'observerDirectory': observer_dir, 'observer': observation,
                  'journalRemoved': True, 'control': control,
                  'retry': {'sentAt': 7, 'responseAt': 8, 'readbackAt': 9, 'postStatus': 204, 'readbackStatus': 200,
                            'journalRemoved': True, 'payloadSha256': sha(payload), 'readbackSha256': sha(payload),
                            'finalSha256': sha(intended), 'finalBytes': len(intended)}}
        journal = {'Version': 1, 'Target': target, 'Prior': base64.b64encode(original).decode(),
                   'Intended': base64.b64encode(intended).decode(), 'PriorHash': sha(original), 'IntendedHash': sha(intended)}
        summary = {key: expected for key in ('identity', 'workspaceIdentityAtLaunch', 'sealedCandidateIdentity')}
        summary.update(pluginVersion=expected['version'], pluginDllSha256=expected['dllSha256'],
                       pluginZipSha256=expected['zipSha256'], pid=41, releaseEligible=True,
                       runtime='/owned/runtime', runDirectory='/owned/run')
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as directory:
            root = Path(directory).resolve()
            log = root / 'stdout.log'
            log.write_bytes(b'[2026-11-23 01:00:00.000 +00:00] [INF] [1] Emby.Plugins: '
                            b'Loaded assembly Jellyfin.Plugin.Velvetfin, Version=1.3.0.0, Culture=neutral\n' * 2)
            log_receipt = json.dumps(scan(log, scenario='fresh', data=root)).encode()
            summary['serverLogVerification'] = {'passed': True, 'receipt': 'server-log-verification.json',
                                                'sha256': sha(log_receipt)}
            observer = b'verification fixture for the retained observer bytes'
            producer = b'verification fixture for the retained journey bytes'
            candidate = {'identity': expected, 'posixObserverSha256': sha(observer), 'producerSha256': sha(producer)}
            status.update(sourceSha256=sha(producer), observerSourceSha256=sha(observer))
            installed = 'plugins/Velvetfin_1.3.0.0/Jellyfin.Plugin.Velvetfin.dll'
            raw = {'uname.txt': b'Linux\n', 'boot-id.txt': boot, 'actor-boot-id.txt': boot, 'posix-observer.py': observer,
                   'settings-crash-source.js': producer,
                   f'{observer_dir}/process-commandline.raw': b'/owned/runtime/jellyfin\0--datadir\0/owned/run\0--configdir\0/owned/run/config\0',
                   installed: dll, 'server-log-verification.json': log_receipt,
                   'settings-crash-before.xml': original, f'{observer_dir}/interrupted.xml': b'',
                   'settings-crash-after.xml': original, 'settings-crash-request.json': payload,
                   'settings-crash-retry-request.json': payload, 'settings-crash-retry-readback.json': payload,
                   'settings-crash-retry-final.xml': intended, 'plugins/configurations/' + Path(target).name: intended,
                   f'{observer_dir}/debugger-mi.txt': '\n'.join(lines('truncated', len(intended))).encode()}
            for file, (pid, state, start) in {f'{observer_dir}/process-before.stat': (41, 'S', 4200),
                                              f'{observer_dir}/process-stopped.stat': (41, 't', 4200),
                                              f'control-events/{NONCE}-replacement.stat': (42, 'S', 4400)}.items():
                raw[file] = f'{pid} (jellyfin) {state} 1 {"0 " * 17}{start}'.encode()
            for name, data in raw.items():
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_bytes(data)
            records = {'run-summary.json': summary, f'{observer_dir}/journal.json': journal,
                       f'{observer_dir}/result.json': observation, f'control-events/{NONCE}-stop-intent.json': intent,
                       f'control-events/{NONCE}-response.json': control, 'settings-crash-diagnostic.json': status,
                       **{f'filesystem-{phase}.json': value for phase, value in stats.items()},
                       'truenas-version.json': 'TrueNAS-SCALE-25.10.0',
                       'truenas-boot-id.json': boot.decode('ascii').strip(),
                       'offline-receipt.json': {'passed': True, 'sampler': 'ss', 'sampleCount': 2, 'failure': None,
                                                'externalConnections': [],
                                                'samples': [{'pid': pid, 'startTicks': ticks, 'remoteAddresses': ['::1']}
                                                           for pid, ticks in [(41, 4200), (42, 4400)]]}}
            for name, record in records.items():
                (root / name).write_text(json.dumps(record), encoding='utf-8')
            manifest = {'schemaVersion': 1, 'boundary': 'truncated', 'nonce': NONCE, 'target': target,
                        'candidateIdentity': expected}
            manifest_path = root / 'settings-posix-native.json'
            for platform in ('linux', 'truenas'):
                with self.subTest(platform=platform):
                    manifest_path.write_text(json.dumps({**manifest, 'platform': platform}), encoding='utf-8')
                    result = proof.inspect(root, candidate, platform)
                    self.assertEqual(result['retrySha256'], sha(intended))
                    self.assertEqual(result['inputHashes'][installed], sha(dll))
                    self.assertIn(f'{observer_dir}/debugger-mi.txt', result['inputHashes'])
            for name, data in [('truenas-boot-id.json', b'"another-host"'), (installed, b'old DLL'),
                               (f'{observer_dir}/interrupted.xml', b'wrong journal state'),
                               (f'control-events/{NONCE}-stop-intent.json', b'{"action":"other"}'),
                               ('posix-observer.py', b'different observer'),
                               ('settings-crash-source.js', b'different journey'),
                               ('settings-crash-retry-readback.json', b'{"wrong":true}')]:
                with self.subTest(file=name), self.assertRaises(ValueError):
                    (root / name).write_bytes(data)
                    try:
                        proof.inspect(root, candidate, 'truenas')
                    finally:
                        (root / name).write_bytes(raw[name] if name in raw else json.dumps(records[name]).encode())
