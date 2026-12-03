"""Record settings syscalls for a disposable, rig-owned Linux process."""
from __future__ import annotations

import argparse
import base64
from collections import deque
import ctypes
import json
import os
from pathlib import Path
import platform
import queue
import re
import shutil
import signal
import stat
import subprocess
import sys
import threading
import time
import uuid

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rig.settings_native_journal_evidence import CANDIDATE_FIELDS, NATIVE_BOUNDARIES, require, sha
from rig.settings_posix_journal_evidence import (BOUNDARY_STOPS, extended_acl, process_birth,
                                                verify_command, verify_operations, verify_trace)

ROOT = Path(__file__).resolve().parents[2]
SYSCALLS = 'ftruncate write pwrite64 fsync fdatasync'
PR_SET_PTRACER = 0x59616d61


class Debugger:
    def __init__(self, process, transcript):
        self.process = process
        self.transcript = transcript
        self.output = queue.Queue()
        self.stops = deque()
        self.token = 0
        self.running = False
        threading.Thread(target=self._collect, daemon=True).start()

    def _collect(self):
        try:
            for line in self.process.stdout:
                self.output.put(line.rstrip('\r\n'))
        finally:
            self.output.put(None)

    def retain(self, line):
        print(line, file=self.transcript, flush=True)

    def line(self, deadline):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError('Native debugger timed out')
        try:
            line = self.output.get(timeout=remaining)
        except queue.Empty as error:
            raise TimeoutError('Native debugger timed out') from error
        if line is None:
            raise RuntimeError('Native debugger closed without a complete observation')
        self.retain(line)
        if line.startswith(('*running,', '*stopped,')):
            self.running = line.startswith('*running,')
        return line

    def command(self, command, expected=frozenset({'done'})):
        self.token += 1
        sent = f'{self.token}{command}'
        self.retain('> ' + sent)
        print(sent, file=self.process.stdin, flush=True)
        deadline = time.monotonic() + 15
        prefix = f'{self.token}^'
        while True:
            line = self.line(deadline)
            if line.startswith('*stopped,'):
                self.stops.append(line)
            if line.startswith(prefix):
                result, _, rest = line[len(prefix):].partition(',')
                require(result in expected, f'Native debugger rejected {command}: {line}')
                return rest

    def next_stop(self, deadline=None):
        if self.stops:
            return self.stops.popleft()
        deadline = deadline if deadline is not None else time.monotonic() + 30
        while True:
            line = self.line(deadline)
            if line.startswith('*stopped,'):
                return line

    def register(self, thread, name):
        require(thread.isdecimal() and name in {'rdi', 'rsi', 'rdx', 'rax'}, 'Unknown native register or thread')
        result = self.command(f'-data-evaluate-expression --thread {thread} "${name}"')
        value = re.fullmatch(r'value="(-?(?:0x[0-9a-fA-F]+|[0-9]+))"', result)
        require(value is not None, 'Native debugger returned an unrecognized register value')
        number = int(value[1], 16 if 'x' in value[1] else 10)
        return number - 2**64 if number >= 2**63 else number


def observe_stop(debugger, event, pending, descriptor, target):
    edge = re.search(r'^\*stopped,reason="syscall-(entry|return)",', event)
    syscall = re.search(r',syscall-name="([a-z0-9_]+)"(?:,|$)', event)
    thread = re.search(r',thread-id="([1-9]\d*)"(?:,|$)', event)
    require(edge and syscall and thread and re.search(r',stopped-threads="all"(?:,|$)', event),
            'Native debugger did not stop all threads at a syscall')
    edge, name, thread = edge[1], syscall[1], thread[1]
    require(name in SYSCALLS.split(), 'Unexpected syscall in the native observer')
    key = (thread, name)
    if edge == 'entry':
        fd = debugger.register(thread, 'rdi')
        if fd < 0 or descriptor(fd) != target:
            return None
        require(key not in pending, 'A native settings syscall already has an unmatched entry')
        argument_register = {'ftruncate': 'rsi', 'write': 'rdx', 'pwrite64': 'rdx'}.get(name)
        argument = debugger.register(thread, argument_register) if argument_register else 0
        pending[key] = (fd, argument)
        return thread, name, edge, fd, argument, '-'
    if key not in pending:
        return None
    fd, argument = pending.pop(key)
    require(descriptor(fd) == target, 'The settings descriptor changed during a native syscall')
    return thread, name, edge, fd, argument, str(debugger.register(thread, 'rax'))


def write_json(path, data):
    staging = path.with_suffix('.tmp')
    with staging.open('x', encoding='utf-8') as output:
        json.dump(data, output)
    staging.replace(path)


def identity(path):
    info = path.stat()
    return info.st_dev, info.st_ino


def retain_host(run, host, proc, *, boot_file=Path('/proc/sys/kernel/random/boot_id')):
    kernel = platform.system()
    boot = boot_file.read_text(encoding='ascii').strip()
    actor_boot = (proc / 'root/proc/sys/kernel/random/boot_id').read_text(encoding='ascii').strip()
    require(kernel == 'Linux' and str(uuid.UUID(boot)) == boot == actor_boot,
            'Settings capture and Jellyfin must share a native Linux kernel boot')
    require(host in ('linux', 'truenas'), 'Settings capture host must be linux or truenas')
    if host == 'truenas':
        nas_boot = json.loads(subprocess.check_output(['midclt', 'call', 'system.boot_id'], text=True, timeout=10))
        require(str(uuid.UUID(nas_boot)) == boot, 'TrueNAS host and Jellyfin did not share a kernel boot')
        nas_version = json.loads(subprocess.check_output(['midclt', 'call', 'system.version'], text=True, timeout=10))
        require(isinstance(nas_version, str) and nas_version.startswith('TrueNAS-'), 'TrueNAS middleware version is missing')
        write_json(run / 'truenas-version.json', nas_version)
        write_json(run / 'truenas-boot-id.json', nas_boot)
    for name, value in [('uname.txt', kernel), ('boot-id.txt', boot), ('actor-boot-id.txt', actor_boot)]:
        with (run / name).open('x', encoding='ascii') as retained:
            retained.write(value + '\n')


def capture_host(args, summary, target, proc, *, boot_file=Path('/proc/sys/kernel/random/boot_id')):
    retain_host(args.run, args.host, proc, boot_file=boot_file)
    sealed = summary['sealedCandidateIdentity']
    write_json(args.run / 'settings-posix-native.json', {
        'schemaVersion': 1, 'platform': args.host, 'candidateIdentity': {key: sealed.get(key) for key in CANDIDATE_FIELDS},
        'nonce': args.nonce, 'boundary': args.boundary, 'target': str(target),
    })


def truenas_acl(target, uid, gid):
    acl = json.loads(subprocess.check_output(
        ['midclt', 'call', 'filesystem.getacl', str(target), 'false', 'false'], text=True, timeout=10))
    require(acl['path'] == str(target) and (acl['uid'], acl['gid']) == (uid, gid),
            'TrueNAS ACL belongs to different settings storage')
    return acl


def capture_acl(target, host, info):
    if host == 'linux':
        raw = subprocess.check_output(['getfacl', '-acEn', '--', str(target)], text=True, timeout=10)
        return {'type': 'posix', 'entries': [line for line in raw.splitlines() if line]}

    acl = truenas_acl(target, info.st_uid, info.st_gid)
    if acl['acltype'] == 'POSIX1E':
        entries = []
        tags = {'USER_OBJ': 'user', 'USER': 'user', 'GROUP_OBJ': 'group', 'GROUP': 'group',
                'MASK': 'mask', 'OTHER': 'other'}
        for entry in acl['acl']:
            require(entry['default'] is False, 'Unexpected default ACL on the settings file')
            permissions = ''.join(letter if entry['perms'][name] else '-'
                                  for name, letter in (('READ', 'r'), ('WRITE', 'w'), ('EXECUTE', 'x')))
            identifier = entry['id'] if entry['tag'] in {'USER', 'GROUP'} else ''
            entries.append(f'{tags[entry["tag"]]}:{identifier}:{permissions}')
        return {'type': 'posix', 'entries': entries}

    require(acl['acltype'] == 'NFS4', 'TrueNAS settings storage has no supported ACL')
    entries = []
    for entry in acl['acl']:
        numeric = {key: value for key, value in entry.items() if key != 'who'}
        identifier = entry['id'] if entry['tag'] in {'USER', 'GROUP'} else ''
        entries.append(f'{entry["tag"].lower()}:{identifier}:{json.dumps(numeric, sort_keys=True)}')
    return {'type': 'nfs4', 'entries': entries, 'flags': acl.get('aclflags')}


def capture_storage(target, host):
    require(target.resolve(strict=True) == target, 'Settings storage may not traverse a symbolic link')
    info = target.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, 'Expected an unshared regular settings file')
    acl = capture_acl(target, host, info)
    latest = target.lstat()
    require(target.resolve(strict=True) == target and info == latest and info.st_ctime_ns == latest.st_ctime_ns,
            'Settings file changed during its ACL observation')
    return {'device': info.st_dev, 'inode': info.st_ino, 'uid': info.st_uid, 'gid': info.st_gid,
            'mode': info.st_mode, 'acl': acl}


def prepare_storage(target, host):
    before = capture_storage(target, host)
    if extended_acl(before['acl']):
        return before
    require(before['uid'] == os.geteuid(), 'Refusing to change ACLs on a settings fixture owned by another user')
    unrelated_uid = 65533 if before['uid'] == 65534 else 65534
    if before['acl']['type'] == 'nfs4':
        acl = truenas_acl(target, before['uid'], before['gid'])
        deny = {'tag': 'USER', 'id': unrelated_uid, 'type': 'DENY', 'perms': {'READ_DATA': True}, 'flags': {}}
        dacl = [deny, *({name: value for name, value in row.items() if name != 'who'} for row in acl['acl'])]
        request = {'path': str(target), 'acltype': 'NFS4', 'dacl': dacl, 'nfs41_flags': acl['aclflags'],
                   'options': {'recursive': False, 'canonicalize': False}}
        subprocess.run(['midclt', 'call', '--job', 'filesystem.setacl', json.dumps(request)], check=True, timeout=15)
    else:
        subprocess.run(['setfacl', '-m', f'u:{unrelated_uid}:---', '--', str(target)], check=True, timeout=10)
    after = capture_storage(target, host)
    require(all(after[field] == before[field] for field in ('device', 'inode', 'uid', 'gid')),
            'Preparing the fixture ACL changed its file identity or ownership')
    require(extended_acl(after['acl']), 'Native settings fixture ACL requires a named user or group')
    return after


def require_run_directory(run):
    require(platform.system() == 'Linux' and platform.machine() == 'x86_64',
            'Native POSIX recorder requires Linux x86-64')
    run_root = ROOT / '.test-results/settings-native-temp/velvetfin-rig'
    require(run == run.resolve(strict=True) and run.parent == run_root == run_root.resolve(strict=True)
            and re.fullmatch(r'run-[1-9]\d*', run.name) and run.stat().st_uid == os.geteuid(),
            'Native recorder must run inside its own disposable rig directory')


def grant_parent_ptrace(scope_file=Path('/proc/sys/kernel/yama/ptrace_scope')):
    try:
        scope = scope_file.read_text(encoding='ascii').strip()
    except FileNotFoundError:
        return
    require(scope in ('0', '1', '2'), 'Native kernel policy prohibits this settings debugger')
    if scope == '1':
        parent = os.getppid()
        require(parent > 1, 'The owned Linux debugger must descend from the live rig owner')
        prctl = ctypes.CDLL(None, use_errno=True).prctl
        prctl.argtypes = [ctypes.c_int, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong]
        prctl.restype = ctypes.c_int
        if prctl(PR_SET_PTRACER, parent, 0, 0, 0):
            error = ctypes.get_errno()
            raise OSError(error, os.strerror(error))


def launch_owned_server(run, runtime, command):
    require_run_directory(run)
    verify_command(b'\0'.join(os.fsencode(argument) for argument in command), run, runtime)
    # GDB is a sibling descendant under the rig owner. Only this disposable Jellyfin
    # process names that owner as the permitted debugger ancestor.
    grant_parent_ptrace()
    os.execvp(command[0], command)


def owned_run(run, pid, nonce, output):
    require_run_directory(run)
    require(str(uuid.UUID(nonce)) == nonce and type(pid) is int and pid > 1, 'Invalid owned process or restart nonce')
    require(output == run / ('settings-native-observer-' + nonce), 'Settings observer output escaped its owned run')
    summary = json.loads((run / 'run-summary.json').read_bytes())
    listener = summary['listenerOwnership']
    require(Path(summary['runDirectory']) == run and summary['pid'] == pid
            and listener['passed'] is True and listener['expectedPid'] == pid and set(listener['actualPids']) == {pid},
            'Owned rig listener differs from the debugger target')
    target = run / 'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
    require(target.resolve(strict=True) == target and stat.S_ISREG(target.lstat().st_mode),
            'Native settings target is not an owned regular file')
    return summary, target


def await_stop_intent(run, pid, started, nonce):
    intent_path = run / 'control-events' / (nonce + '-stop-intent.json')
    deadline = time.monotonic() + 30
    while not intent_path.is_file() and time.monotonic() < deadline:
        time.sleep(.05)
    require(intent_path.is_file() and intent_path.resolve() == intent_path, 'Owned rig did not authorize termination')
    intent = json.loads(intent_path.read_bytes())
    require(intent['nonce'] == nonce and intent['action'] == 'restart'
            and intent['oldProcess']['pid'] == pid and intent['oldProcess']['startTicks'] == started,
            'Native rig stop intent differs from the pinned Linux process')
    return intent


def capture_boundary(debugger, args, proc, target_inode):
    pending, calls = {}, []

    def descriptor(fd):
        try:
            return identity(proc / 'fd' / str(fd))
        except FileNotFoundError:
            return None

    deadline = time.monotonic() + 60
    while len(calls) < BOUNDARY_STOPS[args.boundary]:
        debugger.command('-exec-continue', {'running'})
        event = debugger.next_stop(deadline)
        observed = observe_stop(debugger, event, pending, descriptor, target_inode)
        if observed is not None:
            thread, name, edge, fd, argument, returned = observed
            debugger.retain(f'VF_SETTINGS_STOP {args.nonce} {args.pid} {thread} {name} {edge} '
                            f'{fd} {target_inode[0]} {target_inode[1]} {argument} {returned}')
            calls.append((thread, str(fd), name, edge, argument, returned))
    return calls


def observe(args):
    summary, target = owned_run(args.run, args.pid, args.nonce, args.output)
    gdb = shutil.which('gdb')
    require(gdb is not None, 'GDB is required for the native Linux settings recorder')
    args.output.mkdir()
    proc = Path('/proc') / str(args.pid)
    initial = (proc / 'stat').read_bytes()
    pid, started = process_birth(initial.decode('utf-8'))
    require(pid == args.pid and proc.stat().st_uid == os.geteuid(), 'Native process ownership changed before debugging')
    command = (proc / 'cmdline').read_bytes()
    verify_command(command, args.run, Path(summary['runtime']))
    capture_host(args, summary, target, proc)
    initial_storage = prepare_storage(target, args.host)
    write_json(args.run / 'filesystem-before.json', initial_storage)
    target_inode = (initial_storage['device'], initial_storage['inode'])
    pidfd = os.pidfd_open(pid)
    attached = False
    transcript = args.output / 'debugger-mi.txt'
    try:
        require(process_birth((proc / 'stat').read_text(encoding='utf-8')) == (pid, started),
                'Native process changed while pinning its handle')
        with transcript.open('x', encoding='utf-8', newline='\n') as output:
            child = subprocess.Popen([gdb, '--nx', '--quiet', '--interpreter=mi2'], stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8')
            debugger = Debugger(child, output)
            try:
                debugger.command('-gdb-set mi-async on')
                debugger.command('-gdb-set non-stop off')
                debugger.command('-gdb-set auto-load off')
                debugger.command('-gdb-set debuginfod enabled off')
                debugger.command(f'-target-attach {pid}')
                attached = True
                debugger.next_stop()
                debugger.command(f'-interpreter-exec console "catch syscall {SYSCALLS}"')
                write_json(args.output / 'ready.json', {'pid': pid, 'startTicks': started,
                                                         'boundary': args.boundary, 'breakpointsInstalled': True})
                calls = capture_boundary(debugger, args, proc, target_inode)
                retained_journal = Path(str(target) + '.save-journal').read_bytes()
                journal = json.loads(retained_journal)
                intended = base64.b64decode(journal['Intended'], validate=True)
                before = base64.b64decode(journal['Prior'], validate=True)
                verify_operations(calls, args.boundary, len(intended))
                interrupted = target.read_bytes()
                expected = {'prepared': before, 'truncated': b'', 'written-unflushed': intended, 'flushed': intended}
                require(journal['Version'] == 1 and Path(journal['Target']) == target
                        and journal['PriorHash'] == sha(before) and journal['IntendedHash'] == sha(intended)
                        and interrupted == expected[args.boundary],
                        'Native journal bytes do not establish the selected interruption')
                paused_storage = capture_storage(target, args.host)
                require(paused_storage == initial_storage, 'Settings storage changed before the observed interruption')
                write_json(args.run / 'filesystem-paused.json', paused_storage)
                for name, raw in [('journal.json', retained_journal), ('interrupted.xml', interrupted),
                                  ('intended.xml', intended), ('process-before.stat', initial),
                                  ('process-commandline.raw', command),
                                  ('process-stopped.stat', (proc / 'stat').read_bytes())]:
                    (args.output / name).write_bytes(raw)
                observed_at = time.time_ns() // 1_000_000
                marker = {'nonce': args.nonce, 'pid': pid, 'startTicks': started, 'boundary': args.boundary,
                          'target': str(target), 'observedAt': observed_at}
                write_json(args.output / 'boundary.json', marker)
                intent = await_stop_intent(args.run, pid, started, args.nonce)
                require(identity(target) == target_inode and process_birth((proc / 'stat').read_text(encoding='utf-8'))
                        == (pid, started) and (proc / 'cmdline').read_bytes() == command,
                        'Native process or settings inode changed before authorized termination')
                kill_requested = time.time_ns() // 1_000_000
                signal.pidfd_send_signal(pidfd, signal.SIGKILL)
                debugger.next_stop()
                attached = False
                exited_at = time.time_ns() // 1_000_000
                verify_trace(transcript.read_text(encoding='utf-8').splitlines(), args.boundary, args.nonce,
                             pid, target_inode, len(intended))
                write_json(args.output / 'result.json', {**marker, 'passed': True, 'boundaryObserved': True,
                           'killedWhileStopped': True, 'stopIntent': intent, 'killRequestedAt': kill_requested,
                           'exitedAt': exited_at, 'priorSha256': journal['PriorHash'],
                           'dllSha256': summary['pluginDllSha256'], 'interruptedSha256': sha(interrupted)})
            finally:
                if child.poll() is None:
                    if attached:
                        if debugger.running:
                            debugger.command('-exec-interrupt --all')
                            debugger.next_stop()
                        debugger.command('-target-detach')
                    debugger.command('-gdb-exit', {'exit'})
                    child.wait(timeout=10)
    finally:
        os.close(pidfd)


def main():
    if sys.argv[1:2] == ['--launch-owned-server']:
        require(len(sys.argv) >= 5, 'Expected an owned run, runtime and Jellyfin command')
        launch_owned_server(Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4:])
        return
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', type=Path, required=True)
    parser.add_argument('--pid', type=int, required=True)
    parser.add_argument('--nonce', required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--boundary', choices=NATIVE_BOUNDARIES, required=True)
    parser.add_argument('--host', choices=('linux', 'truenas'), default='linux')
    parser.add_argument('--snapshot', choices=('recovered', 'retry'))
    args = parser.parse_args()
    try:
        if args.snapshot:
            _, target = owned_run(args.run, args.pid, args.nonce, args.output)
            outcome = json.loads((args.output / 'result.json').read_bytes())
            require(outcome['passed'] is True and outcome['nonce'] == args.nonce,
                    'Storage snapshot does not follow a verified interruption')
            write_json(args.run / f'filesystem-{args.snapshot}.json', capture_storage(target, args.host))
        else:
            observe(args)
    except (OSError, RuntimeError, KeyError, ValueError, TypeError, subprocess.SubprocessError) as error:
        parser.exit(1, f'Native Linux settings observation failed: {error}\n')


if __name__ == '__main__':
    main()
