"""External Windows/x64 CDB observer for ONE disposable native rig process.

Invoked by settings-crash-native.js, never a release gate. The debugger stops
native syscalls; no observer is installed in the plugin. Unsupported native
paths, unavailable tooling, or missed boundaries produce a blocker receipt.
No symbols are downloaded. A partial write *inside* NtWriteFile and interrupted
startup recovery are deliberately not claimed by this observer.
"""
from __future__ import annotations

import argparse
import base64
import ctypes
from ctypes import wintypes
import hashlib
import json
import os
from pathlib import Path
import queue
import re
import subprocess
import threading
import time
import uuid

BOUNDARIES = ('prepared', 'truncated', 'written-unflushed', 'flushed')
OBSERVED_EXIT_CODE = 0xDEAD
COMMAND_ERROR = re.compile(r"syntax error|could(?:n't| not) resolve|no runnable debuggees|memory access error|"
                           r"unable to (?:read|insert breakpoint|add breakpoint)|couldn't insert breakpoint|"
                           r"invalid register|invalid command|command is not valid|bad register", re.I)
CDB_PROMPT = re.compile(r'^[ \t]*(?:[0-9]+:[0-9a-fA-F]+>[ \t]*)+')


def debugger_output_line(line):
    # With piped stdin CDB does not echo the input command: its .echo/.printf
    # output can share the prompt's line ("0:024> VF_END_..."). Strip only
    # leading x64 user-mode prompts for protocol parsing. Keep the raw reader
    # transcript untouched for hashing and later evidence inspection.
    return CDB_PROMPT.sub('', line, count=1)


def native_boundary_matches(boundary, kind, length, information_class):
    return ((boundary == 'prepared' and kind == 'SET' and information_class == 20 and length == 8)
            or (boundary == 'truncated' and kind == 'WRITE')
            or (boundary in ('written-unflushed', 'flushed') and kind == 'FLUSH'))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, value):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(value, indent=2) + '\n', encoding='utf-8')
    temporary.replace(path)


class NativeProcess:
    def __init__(self, pid, summary, root):
        self.kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        self.kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        self.kernel.OpenProcess.restype = wintypes.HANDLE
        self.kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        self.kernel.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
        self.kernel.DuplicateHandle.argtypes = [wintypes.HANDLE, wintypes.HANDLE, wintypes.HANDLE,
                                               ctypes.POINTER(wintypes.HANDLE), wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        self.kernel.GetCurrentProcess.restype = wintypes.HANDLE
        self.kernel.GetFinalPathNameByHandleW.argtypes = [wintypes.HANDLE, wintypes.LPWSTR, wintypes.DWORD, wintypes.DWORD]
        self.kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        self.kernel.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
        self.kernel.DebugBreakProcess.argtypes = [wintypes.HANDLE]
        self.pid = pid
        # The handle pins identity for observation AND termination; never reopen
        # by PID when killing. Require the exact datadir in the native cmdline.
        # DebugBreakProcess is used only to interrupt a timed-out debugger so
        # it can detach cleanly; that API requires PROCESS_ALL_ACCESS.
        self.handle = self.kernel.OpenProcess(0x1fffff, False, pid)
        if not self.handle:
            raise ctypes.WinError(ctypes.get_last_error())
        self.creation = self.identity()['creationFileTime']
        ntdll = ctypes.WinDLL('ntdll')
        ntdll.NtQueryInformationProcess.argtypes = [wintypes.HANDLE, wintypes.ULONG, ctypes.c_void_p,
                                                   wintypes.ULONG, ctypes.POINTER(wintypes.ULONG)]
        needed = wintypes.ULONG()
        ntdll.NtQueryInformationProcess(self.handle, 60, None, 0, ctypes.byref(needed))
        if not 0 < needed.value < 1024 * 1024:
            raise RuntimeError('Native process command line is unavailable')
        buffer = ctypes.create_string_buffer(needed.value)
        status = ntdll.NtQueryInformationProcess(self.handle, 60, buffer, needed.value, ctypes.byref(needed))
        if status != 0:
            raise RuntimeError('Native process command line query failed')

        class UnicodeString(ctypes.Structure):
            _fields_ = [('Length', wintypes.USHORT), ('MaximumLength', wintypes.USHORT), ('Buffer', ctypes.c_void_p)]

        text = UnicodeString.from_buffer(buffer)
        command = ctypes.wstring_at(text.Buffer, text.Length // 2)
        shell = ctypes.WinDLL('shell32')
        shell.CommandLineToArgvW.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(ctypes.c_int)]
        shell.CommandLineToArgvW.restype = ctypes.POINTER(wintypes.LPWSTR)
        count = ctypes.c_int()
        argv = shell.CommandLineToArgvW(command, ctypes.byref(count))
        if not argv:
            raise RuntimeError('Cannot parse native owned process command line')
        try:
            args = [argv[i] for i in range(count.value)]
        finally:
            self.kernel.LocalFree.argtypes = [ctypes.c_void_p]
            self.kernel.LocalFree(argv)
        if ('--datadir' not in args or Path(args[args.index('--datadir') + 1]).resolve() != root
                or not Path(args[0]).resolve().is_relative_to(Path(summary['runtime']).resolve())):
            raise RuntimeError('Native PID is not the exact disposable rig runtime/datadir')
        self.command_sha256 = sha(command.encode('utf-16le'))
        self.command_bytes = command.encode('utf-16le')

    def identity(self):
        created, exited, kernel, user = (wintypes.FILETIME() for _ in range(4))
        if not self.kernel.GetProcessTimes(self.handle, ctypes.byref(created), ctypes.byref(exited),
                                           ctypes.byref(kernel), ctypes.byref(user)):
            raise ctypes.WinError(ctypes.get_last_error())
        ticks = lambda value: (value.dwHighDateTime << 32) | value.dwLowDateTime
        return {'pid': self.pid, 'creationFileTime': str(ticks(created)), 'exitFileTime': str(ticks(exited))}

    def duplicate(self, remote_handle):
        local = wintypes.HANDLE()
        if not self.kernel.DuplicateHandle(self.handle, remote_handle, self.kernel.GetCurrentProcess(),
                                            ctypes.byref(local), 0, False, 2):
            raise ctypes.WinError(ctypes.get_last_error())
        return local

    def file_path(self, remote_handle):
        local = self.duplicate(remote_handle)
        try:
            buffer = ctypes.create_unicode_buffer(32768)
            length = self.kernel.GetFinalPathNameByHandleW(local, buffer, len(buffer), 0)
            if not length or length >= len(buffer):
                return None
            return Path(buffer.value.removeprefix('\\\\?\\')).resolve()
        finally:
            self.kernel.CloseHandle(local)

    def snapshot(self, remote_handle):
        # All debuggee threads are stopped at this point. Duplicating bypasses
        # sharing denial without opening a competing writer. Restore the shared
        # file pointer before any debuggee instruction may execute again.
        import msvcrt
        local = self.duplicate(remote_handle)
        fd = msvcrt.open_osfhandle(local.value, os.O_BINARY | os.O_RDWR)
        try:
            offset = os.lseek(fd, 0, os.SEEK_CUR)
            try:
                os.lseek(fd, 0, os.SEEK_SET)
                chunks = []
                while chunk := os.read(fd, 1024 * 1024):
                    chunks.append(chunk)
                    if sum(map(len, chunks)) > 64 * 1024 * 1024:
                        raise RuntimeError('Observed file exceeds diagnostic size bound')
                return b''.join(chunks)
            finally:
                os.lseek(fd, offset, os.SEEK_SET)
        finally:
            os.close(fd)

    def kill(self):
        if self.identity()['creationFileTime'] != self.creation:
            raise RuntimeError('Pinned native process identity changed')
        if not self.kernel.TerminateProcess(self.handle, OBSERVED_EXIT_CODE):
            error = ctypes.get_last_error()
            # ERROR_ACCESS_DENIED can mean the process already exited.
            # The rig also checks the observer's distinctive exit code.
            if error == 5:
                return False
            raise ctypes.WinError(error)
        return True

    def close(self):
        self.kernel.CloseHandle(self.handle)

    def interrupt(self):
        if not self.kernel.DebugBreakProcess(self.handle):
            raise ctypes.WinError(ctypes.get_last_error())


class Debugger:
    def __init__(self, executable, native, output):
        self.output = output
        self.native = native
        self.running = False
        self.lines = queue.Queue()
        self.transcript = []
        symbols = output / 'empty-symbols'
        symbols.mkdir()
        env = dict(os.environ, _NT_SYMBOL_PATH='', _NT_ALT_SYMBOL_PATH='', _NT_SYMBOL_PROXY='')
        # -pd makes ANY debugging-session end detach rather than terminate the
        # target, including an abrupt parent/taskkill shutdown of this CDB.
        # Retain the actual Popen argv so evidence verification rejects launches
        # that omit this lifecycle safety contract.
        self.arguments = [str(executable), '-pd', '-sins', '-y', str(symbols), '-p', str(native.pid)]
        write_json(output / 'debugger-command.json', self.arguments)
        self.process = subprocess.Popen(self.arguments,
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                        text=True, encoding='utf-8', errors='replace', env=env,
                                        creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        def reader():
            for line in self.process.stdout:
                self.transcript.append(line)
                self.lines.put(line)
            self.lines.put(None)
        self.reader = threading.Thread(target=reader, daemon=True)
        self.reader.start()

    def send(self, command):
        self.process.stdin.write(command + '\n')
        self.process.stdin.flush()

    def command(self, command, timeout=20):
        marker = 'VF_END_' + uuid.uuid4().hex
        if command in ('g', 'gu'):
            self.running = True
        self.send(command)
        self.send('.echo ' + marker)
        deadline = time.monotonic() + timeout
        result = []
        while time.monotonic() < deadline:
            try:
                line = self.lines.get(timeout=max(0.01, deadline - time.monotonic()))
            except queue.Empty:
                break
            if line is None:
                raise RuntimeError('Native debugger exited before the requested observation')
            parsed_line = debugger_output_line(line)
            if parsed_line.strip() == marker:
                self.running = False
                observed = ''.join(result)
                if COMMAND_ERROR.search(observed):
                    raise RuntimeError('Native debugger reported a command error; retain transcript for diagnosis')
                return observed
            result.append(parsed_line)
        raise RuntimeError('Native debugger did not reach the requested stop before timeout')

    def registers(self):
        # NtSetInformationFile takes ULONG Length in R9 and a 32-bit
        # FILE_INFORMATION_CLASS in the fifth stack slot. Its neighboring upper
        # DWORD is unspecified stack data: poi() incorrectly treated it as part
        # of the enum (observed 0x10100000014 instead of class 0x14 in run-4).
        output = self.command('.printf "VF_REG %I64x %I64x %I64x %I64x %I64x %I64x %I64x %I64x\\n", @rcx, @r9, dwo(@rsp+0x28), @rax, @rsp, @$tid, @rip, poi(@rsp)')
        values = re.search(r'^VF_REG ' + r'([0-9a-f]+) ' * 7 + r'([0-9a-f]+)\s*$', output, re.M)
        if not values:
            raise RuntimeError('Cannot read stopped x64 syscall arguments')
        result = [int(value, 16) for value in values.groups()]
        result[1] &= 0xffffffff
        result[2] &= 0xffffffff
        return result

    def close(self, detach=True):
        if self.process.poll() is None:
            try:
                # A failed diagnostic must not kill a server as a side effect
                # of debugger exit. qd explicitly detaches; -pd also protects
                # abrupt session end. After native termination, q releases any
                # pending EXIT_PROCESS_DEBUG_EVENT before waiting on its handle.
                if detach and self.running:
                    self.native.interrupt()
                self.send('~* u; qd' if detach else 'q')
                self.process.wait(timeout=10)
            except (OSError, subprocess.TimeoutExpired):
                # Preserve a bounded cleanup blocker even with -pd protection.
                raise RuntimeError('Debugger cleanup needs attention; do not infer native crash proof')
        self.reader.join(timeout=2)
        if self.reader.is_alive():
            raise RuntimeError('Native debugger transcript did not finish after debugger exit')
        (self.output / 'debugger.txt').write_text(''.join(self.transcript), encoding='utf-8')


def run(args, output, report):
    if os.name != 'nt' or ctypes.sizeof(ctypes.c_void_p) != 8:
        raise RuntimeError('Native boundary observation requires 64-bit Windows Python and CDB')
    root = Path(args.run).resolve()
    expected = Path(__file__).resolve().parents[2] / '.test-results/settings-native-temp/velvetfin-rig'
    if not root.is_relative_to(expected.resolve()) or root == expected.resolve():
        raise RuntimeError('Only disposable settings-native-temp rig runs are accepted')
    summary = json.loads((root / 'run-summary.json').read_text(encoding='utf-8'))
    if (Path(summary['runDirectory']).resolve() != root or summary['pid'] != args.pid
            or not summary['listenerOwnership']['passed']
            or summary['listenerOwnership']['expectedPid'] != args.pid
            or set(summary['listenerOwnership']['actualPids']) != {args.pid}):
        raise RuntimeError('Disposable rig identity or initial listener ownership did not match')
    executable = Path(args.cdb).resolve()
    if not executable.is_file():
        raise RuntimeError('Windows x64 CDB is unavailable; native boundaries remain unverified')
    target = root / 'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
    journal_path = Path(str(target) + '.save-journal')
    if journal_path.exists():
        raise RuntimeError('Disposable baseline already has a pending journal')
    dll = root / 'plugins' / ('Velvetfin_' + summary['pluginVersion']) / 'Jellyfin.Plugin.Velvetfin.dll'
    if sha(dll.read_bytes()) != summary['pluginDllSha256']:
        raise RuntimeError('Installed native plugin bytes do not match the rig summary')
    report.update(runtime=summary['runtimeVersion'], dllSha256=summary['pluginDllSha256'],
                  debuggerSha256=sha(executable.read_bytes()), observerSha256=sha(Path(__file__).read_bytes()))
    process = NativeProcess(args.pid, summary, root)
    debugger = None
    killed = False
    try:
        report['processBefore'] = process.identity()
        report['commandLineSha256'] = process.command_sha256
        (output / 'process-commandline.utf16').write_bytes(process.command_bytes)
        debugger = Debugger(executable, process, output)
        report['debuggerCommandSha256'] = sha((output / 'debugger-command.json').read_bytes())
        debugger.command('.echo VF_ATTACH')
        setup = debugger.command('bp ntdll!NtSetInformationFile ".echo VF_HIT_SET"; '
                                 'bp ntdll!NtWriteFile ".echo VF_HIT_WRITE"; '
                                 'bp ntdll!NtFlushBuffersFile ".echo VF_HIT_FLUSH"; bl')
        if any(word in setup.lower() for word in ('unresolved', 'couldn\'t resolve', 'syntax error')) or len(re.findall(r'^\s*\d+\s+e\s+', setup, re.M)) != 3:
            raise RuntimeError('Native syscall breakpoints could not be installed without downloaded symbols')
        write_json(output / 'ready.json', {'pid': args.pid, 'creationFileTime': process.creation,
                                         'boundary': args.boundary, 'breakpointsInstalled': True})
        deadline = time.monotonic() + args.timeout
        while time.monotonic() < deadline:
            stopped = debugger.command('g', timeout=max(1, deadline - time.monotonic()))
            match = re.search(r'^VF_HIT_(SET|WRITE|FLUSH)\s*$', stopped, re.M)
            if not match:
                raise RuntimeError('Native server stopped outside a configured syscall breakpoint')
            kind = match[1]
            handle, length, info_class, _, _, thread_id, entry_ip, return_address = debugger.registers()
            try:
                observed_path = process.file_path(handle)
            except OSError:
                continue
            if observed_path != target.resolve():
                continue
            report.setdefault('targetCalls', []).append({'kind': kind, 'informationClass': info_class if kind == 'SET' else None,
                                                        'at': time.time_ns() // 1000000})
            selected = native_boundary_matches(args.boundary, kind, length, info_class)
            if not selected:
                continue
            debugger.command('.printf "VF_BOUNDARY_ENTRY ' + args.nonce + ' ' + args.boundary + ' ' + kind
                             + ' %I64x %I64x %I64x %I64x\\n", @$tid, @rip, poi(@rsp), @rcx')
            report['boundaryEntry'] = {'nonce': args.nonce, 'boundary': args.boundary, 'syscall': kind,
                                      'threadId': thread_id, 'instructionPointer': entry_ip,
                                      'returnAddress': return_address, 'remoteHandle': handle}
            completion = 'before-syscall'
            if args.boundary == 'flushed':
                # Freeze all other threads before gu; stop at this syscall's
                # return before managed verification/journal removal executes.
                debugger.command('~* f; ~. u; bc *')
                debugger.command('gu')
                returned = debugger.registers()
                ntstatus = returned[3] & 0xffffffff
                if ntstatus != 0 or returned[5] != thread_id or returned[6] != return_address:
                    raise RuntimeError('Native target flush did not return STATUS_SUCCESS: ' + hex(ntstatus))
                debugger.command('.printf "VF_BOUNDARY_RETURN ' + args.nonce
                                 + ' %I64x %I64x %I64x\\n", @$tid, @rip, @rax')
                report['boundaryReturn'] = {'nonce': args.nonce, 'threadId': returned[5],
                                           'instructionPointer': returned[6], 'ntstatus': returned[3]}
                report['flushNtstatus'] = ntstatus
                completion = 'successful-syscall-return'
            live = process.snapshot(handle)
            journal_bytes = journal_path.read_bytes()
            journal = json.loads(journal_bytes)
            prior = base64.b64decode(journal['Prior'], validate=True)
            intended = base64.b64decode(journal['Intended'], validate=True)
            baseline = (root / 'settings-crash-before.xml').read_bytes()
            if (journal['Version'] != 1 or Path(journal['Target']).resolve() != target.resolve()
                    or prior != baseline or sha(prior) != journal['PriorHash'] or sha(intended) != journal['IntendedHash']):
                raise RuntimeError('Stopped native transaction does not match the exact baseline/intended journal')
            expected_live = {'prepared': prior, 'truncated': b'', 'written-unflushed': intended, 'flushed': intended}[args.boundary]
            if live != expected_live:
                raise RuntimeError('Stopped target bytes do not establish the requested native boundary')
            for name, data in [('journal.json', journal_bytes), ('interrupted.xml', live), ('intended.xml', intended)]:
                (output / name).write_bytes(data)
            (output / 'observer.py').write_bytes(Path(__file__).read_bytes())
            report.update(boundaryObserved=True, completion=completion, target=str(target.resolve()),
                          remoteHandle=hex(handle), observedAt=time.time_ns() // 1000000,
                          priorSha256=sha(prior), intendedSha256=sha(intended), journalSha256=sha(journal_bytes),
                          interruptedSha256=sha(live), interruptedBytes=len(live))
            write_json(output / 'boundary.json', {'nonce': args.nonce, 'pid': process.pid,
                       'creationFileTime': process.creation, 'boundary': args.boundary,
                       'target': str(target.resolve()), 'observedAt': report['observedAt']})
            # The rig must enter its normal restart branch while this native
            # process is still alive. Its top-level exit guard otherwise aborts
            # before it can service a post-crash restart request. Never kill
            # without the exact nonce/PID/creation stop intent from that owner.
            intent_path = root / 'control-events' / (args.nonce + '-stop-intent.json')
            handshake_deadline = time.monotonic() + 20
            while not intent_path.is_file() and time.monotonic() < handshake_deadline:
                time.sleep(0.025)
            if not intent_path.is_file():
                raise RuntimeError('Rig owner did not publish the matching native restart stop intent')
            intent = json.loads(intent_path.read_text(encoding='utf-8'))
            if (intent['nonce'] != args.nonce or intent['action'] != 'restart'
                    or intent['oldProcess']['pid'] != process.pid
                    or intent['oldProcess']['creationFileTime'] != process.creation
                    or intent['stopRequestedAt'] < report['observedAt']):
                raise RuntimeError('Rig native restart intent does not match pinned process/observed boundary')
            report['stopIntent'] = intent
            # Kill the pinned HANDLE while still stopped, then let CDB process
            # the exit event. There is no resume-to-kill filesystem race.
            report['killRequestedAt'] = time.time_ns() // 1000000
            report['observerTerminateSucceeded'] = process.kill()
            killed = True
            # A debuggee's handle need not signal until its EXIT_PROCESS event
            # is continued. End this -pd session explicitly while still at the
            # captured boundary, releasing pending events before any handle
            # wait. Native termination was requested through the pinned handle.
            debugger.close(detach=False)
            report['debuggerTranscriptSha256'] = sha((output / 'debugger.txt').read_bytes())
            report['debuggerReleasedAt'] = time.time_ns() // 1000000
            report['debuggerReleasedBeforeExitWait'] = True
            debugger = None
            if process.kernel.WaitForSingleObject(process.handle, 10000) != 0:
                raise RuntimeError('Pinned native server did not exit after exact-handle termination')
            report['processAfter'] = process.identity()
            report['killConfirmedAt'] = time.time_ns() // 1000000
            report['killedWhileStopped'] = True
            report['passed'] = True
            return
        raise RuntimeError('Selected native syscall boundary was not observed before timeout')
    finally:
        try:
            if debugger:
                debugger.close(detach=not killed)
                report['debuggerTranscriptSha256'] = sha((output / 'debugger.txt').read_bytes())
        finally:
            process.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', required=True)
    parser.add_argument('--pid', type=int, required=True)
    parser.add_argument('--nonce', required=True)
    parser.add_argument('--output', required=True)
    parser.add_argument('--boundary', choices=BOUNDARIES, required=True)
    parser.add_argument('--timeout', type=float, default=45)
    parser.add_argument('--cdb', default=r'C:\Program Files (x86)\Windows Kits\10\Debuggers\x64\cdb.exe')
    args = parser.parse_args()
    if str(uuid.UUID(args.nonce)) != args.nonce:
        raise SystemExit('Observer requires an exact canonical restart UUID')
    root = Path(args.run).resolve()
    output = Path(args.output).resolve()
    # Output ownership is checked before creating any files, including blockers.
    if output.parent != root or output.name != 'settings-native-observer-' + args.nonce:
        raise SystemExit('Observer output must be a new child of the disposable run')
    expected = Path(__file__).resolve().parents[2] / '.test-results/settings-native-temp/velvetfin-rig'
    if not root.is_relative_to(expected.resolve()) or root == expected.resolve():
        raise SystemExit('Observer run is outside the dedicated disposable settings fixture')
    output.mkdir(exist_ok=False)
    report = {'schemaVersion': 1, 'diagnosticOnly': True, 'releaseEligible': False, 'passed': False,
              'boundary': args.boundary, 'boundaryObserved': False,
              'scope': 'external native Windows syscall observation; not physical TrueNAS or power-loss proof',
              'unobserved': ['mid-NtWriteFile partial bytes', 'interrupted startup recovery', 'physical TrueNAS']}
    try:
        run(args, output, report)
    except Exception as error:
        report['passed'] = False
        report['blocker'] = str(error)
    write_json(output / 'result.json', report)
    print(json.dumps(report, indent=2))
    return 0 if report['passed'] else 2


if __name__ == '__main__':
    raise SystemExit(main())
