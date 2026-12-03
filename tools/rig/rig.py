"""Disposable real-Jellyfin rig for Velvetfin.

Only child processes created by this runner are stopped. All mutable Jellyfin
state is confined to %TEMP%\\velvetfin-rig\\run-N; runtime folders are read-only.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
from http.client import IncompleteRead
import ipaddress
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.error
import zipfile
import io
import urllib.request
import uuid
from pathlib import Path

# The regular CLI starts in tools/rig; frozen workers already place their own
# tools directory on sys.path. Resolve from this script, never from the live
# workspace when running from a frozen bundle.
_tools_path = str(Path(__file__).resolve().parent.parent)
if _tools_path not in sys.path:
    sys.path.insert(0, _tools_path)
from flat_package import archive_plugin_paths, plugin_file_data, validate_meta, validate_release_archive

# When this file is imported as ``rig`` from the CLI directory, retain the
# sibling package path as well as the legacy RigApi/module exports. Frozen
# workers already supply this path in their import spec.
if __name__ == 'rig':
    __path__ = [str(Path(__file__).resolve().parent)]

if hasattr(sys.stdout, "reconfigure"): sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"): sys.stderr.reconfigure(encoding="utf-8")

ROOT = Path(os.environ.get("VELVETFIN_WORKSPACE_ROOT", str(Path(__file__).resolve().parents[2]))).resolve()
RIG_ROOT = Path(os.environ.get("TEMP", os.environ.get("TMP", "."))) / "velvetfin-rig"


def allocate_run(scratch: Path, receipts: Path) -> tuple[Path, Path]:
    scratch.mkdir(parents=True, exist_ok=True)
    receipts.mkdir(parents=True, exist_ok=True)
    run_number = max(
        (int(path.name[4:]) for root in (scratch, receipts) for path in root.glob("run-*") if path.name[4:].isdecimal()),
        default=0,
    ) + 1
    while True:
        data = scratch / f"run-{run_number}"
        receipt_dir = receipts / data.name
        # This directory is shared by all temporary roots and rig processes.
        try:
            receipt_dir.mkdir()
        except FileExistsError:
            run_number += 1
            continue
        try:
            data.mkdir()
        except FileExistsError:
            receipt_dir.rmdir()
            run_number += 1
        except OSError:
            receipt_dir.rmdir()
            raise
        else:
            return data, receipt_dir


def verify_fixture_cache(source: Path, tier: str):
    try:from library_fingerprint import fingerprint
    except ModuleNotFoundError:from .library_fingerprint import fingerprint
    source=Path(source).resolve();manifest=source/'manifest.json'
    if not source.is_dir() or not manifest.is_file():raise RuntimeError('existing fixture cache lacks its manifest')
    original=manifest.read_bytes();generated=json.loads(original)
    if generated.get('tier')!=tier:raise RuntimeError('fixture cache tier differs from --library')
    if generated.get('fixtureFormat')!=2 or not isinstance(generated.get('fileFingerprint'),dict):raise RuntimeError('fixture cache has no verified format2 actual-byte fingerprint')
    actual=fingerprint(source)
    if actual!=generated['fileFingerprint']:raise RuntimeError('fixture cache actual bytes differ from its manifest fingerprint')
    return generated,{'passed':True,'source':str(source),'manifestSha256':hashlib.sha256(original).hexdigest(),'expectedFingerprint':generated['fileFingerprint'],'sourceFingerprint':actual}


def verify_cloned_fixture(library: Path, proof: dict):
    try:from library_fingerprint import fingerprint
    except ModuleNotFoundError:from .library_fingerprint import fingerprint
    actual=fingerprint(library)
    if actual!=proof['expectedFingerprint'] or hashlib.sha256((Path(library)/'manifest.json').read_bytes()).hexdigest()!=proof['manifestSha256']:raise RuntimeError('copied fixture bytes or manifest differ before any healthy-art replacement')
    return {**proof,'copiedFingerprint':actual,'copyVerifiedBeforeHealthyArt':True}


def runtime_program(folder: Path, name: str) -> Path:
    return folder / (name + '.exe' if os.name == 'nt' else name)


def discover_runtimes(selected: Path | None = None) -> list[dict]:
    """Find installed or locally cached portable runtimes without downloading."""
    candidates: set[Path] = set()
    if selected is not None:
        candidates.add(selected)
    for name in ("VELVETFIN_JELLYFIN", "JELLYFIN_RUNTIME", "JELLYFIN_HOME"):
        value = os.environ.get(name)
        if value:
            candidates.add(Path(value).expanduser().resolve())
    candidates.add(ROOT / "deliver" / "jellyfin")
    if os.name == "nt":
        candidates.update((Path(r"C:\Program Files\Jellyfin\Server"), Path(r"C:\Program Files\Jellyfin")))
        local = os.environ.get("LOCALAPPDATA")
        if local:
            candidates.update((Path(local) / "Jellyfin" / "Server", Path(local) / "Programs" / "Jellyfin"))
    for version in ("12.0", "12.1", "12.2", "12.3"):
        candidates.add(ROOT / ".test-results" / f"rig-runtime-{version}")
        candidates.add(ROOT / ".test-results" / f"rig-runtime-{version}" / "jellyfin")
    found = []
    for folder in sorted(candidates, key=str):
        exe = runtime_program(folder, "jellyfin")
        dll = folder / "jellyfin.dll"
        if exe.is_file() or dll.is_file():
            version = "unknown"
            try:
                # Windows file product version is a reliable local bundle marker.
                if os.name == "nt":
                    import ctypes
                    from ctypes import wintypes
                    version_api = ctypes.windll.version
                    version_api.GetFileVersionInfoSizeW.restype = wintypes.DWORD
                    version_api.GetFileVersionInfoSizeW.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(wintypes.DWORD)]
                    size = version_api.GetFileVersionInfoSizeW(str(dll if dll.exists() else exe), None)
                    data = ctypes.create_string_buffer(size)
                    version_api.GetFileVersionInfoW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p]
                    version_api.GetFileVersionInfoW(str(dll if dll.exists() else exe), 0, size, data)
                    pointer = ctypes.c_void_p(); length = wintypes.UINT()
                    version_api.VerQueryValueW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR, ctypes.POINTER(ctypes.c_void_p), ctypes.POINTER(wintypes.UINT)]
                    version_api.VerQueryValueW(data, "\\StringFileInfo\\040904B0\\ProductVersion", ctypes.byref(pointer), ctypes.byref(length))
                    version = ctypes.wstring_at(pointer) if pointer.value else "unknown"
            except Exception:
                pass
            if version == "unknown" and folder.name.startswith("rig-runtime-"):
                version = folder.name.removeprefix("rig-runtime-")
            if version == "unknown" and folder.parent.name.startswith("rig-runtime-"):
                version = folder.parent.name.removeprefix("rig-runtime-")
            found.append({"path": str(folder), "version": version, "executable": str(exe if exe.is_file() else dll)})
    return found


def choose_port(start: int = 8197) -> int:
    for port in range(start, start + 100):
        with socket.socket() as sock, socket.socket() as secure_sock:
            try:
                # Jellyfin binds 0.0.0.0, so probe the same address space.
                sock.bind(("0.0.0.0", port))
                secure_sock.bind(("0.0.0.0", port + 1))
                return port
            except OSError:
                continue
    raise RuntimeError(f"no free rig port in {start}..{start + 99}")


def reserve_ports(start: int = 8197, count: int = 100):
    """Hold OS locks for both native ports until this owned server is stopped."""
    folder = ROOT / ".test-results/rig-port-locks"; folder.mkdir(parents=True, exist_ok=True)
    for port in range(start, min(start + count, 65535)):
        handles = []
        try:
            for number in (port, port + 1):
                handle = (folder / f"{number}.lock").open("a+b"); handles.append(handle)
                handle.seek(0, 2)
                if not handle.tell(): handle.write(b"0"); handle.flush()
                handle.seek(0)
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            with socket.socket() as plain, socket.socket() as secure:
                plain.bind(("0.0.0.0", port)); secure.bind(("0.0.0.0", port + 1))
            return port, handles
        except OSError:
            for handle in handles: handle.close()
    raise RuntimeError("No unreserved HTTP/HTTPS port pair available")


def linux_tcp_inventory(*options: str) -> list[dict]:
    ss = shutil.which("ss")
    if not ss:
        raise RuntimeError("ss is unavailable for native Linux socket ownership")
    output = subprocess.run([ss, "-Htnp", *options], check=True, capture_output=True, text=True, timeout=10)
    rows = []
    for line in output.stdout.splitlines():
        fields = line.split(maxsplit=5)
        if len(fields) < 5 or not fields[1].isdecimal() or not fields[2].isdecimal():
            raise ValueError("Unexpected native Linux TCP inventory row")
        state, _, _, local, peer = fields[:5]
        local_port = local.rpartition(":")[2]
        peer_address, separator, remote_port = peer.rpartition(":")
        if not separator or not local_port.isdecimal() or (remote_port != "*" and not remote_port.isdecimal()):
            raise ValueError("Native Linux TCP inventory has an invalid endpoint")
        owners = re.findall(r",pid=(\d+),fd=\d+\)", fields[5]) if len(fields) == 6 else []
        rows.append({"state": state, "localPort": int(local_port), "remoteAddress": peer_address.strip("[]"),
                     "pids": {int(pid) for pid in owners}})
    return rows


def owned_listener(port: int, process: subprocess.Popen) -> dict:
    if os.name == "nt":
        result = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; @(Get-NetTCPConnection -LocalPort " + str(port) + " -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess) | ConvertTo-Json -Compress"], capture_output=True, text=True, timeout=10)
        if result.returncode:
            raise RuntimeError("Owned-listener inventory failed: " + result.stderr[-200:])
        pids = json.loads(result.stdout or "[]")
        if not isinstance(pids, list):
            pids = [pids]
        owned = bool(pids) and set(pids) == {process.pid}
    else:
        rows = linux_tcp_inventory("-l", f"sport = :{port}")
        pids = sorted({pid for row in rows for pid in row["pids"]})
        owned = bool(rows) and all(row["state"] == "LISTEN" and row["localPort"] == port
                                   and row["pids"] == {process.pid} for row in rows)
    return {"port": port, "expectedPid": process.pid, "actualPids": pids, "passed": owned and process.poll() is None}


def stop_owned_for_restart(data, nonce, action, process, control_response, control_event):
    if str(uuid.UUID(nonce)) != nonce:
        raise RuntimeError('invalid owned control nonce')
    native_boundary = data / ('settings-native-observer-' + nonce) / 'boundary.json'
    if action == 'restart' and native_boundary.is_file():
        native = json.loads(native_boundary.read_text(encoding='utf-8'))
        allowed = ROOT / '.test-results/settings-native-temp/velvetfin-rig'
        expected_target = data / 'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
        old_process = control_response['oldProcess']
        lifetime = 'creationFileTime' if 'creationFileTime' in old_process else 'startTicks'
        stop_requested = control_response['stopRequestedAt']
        if (not data.resolve().is_relative_to(allowed.resolve()) or data.resolve() == allowed.resolve()
                or native_boundary.resolve() != native_boundary
                or native.get('nonce') != nonce or native.get('pid') != process.pid
                or native.get(lifetime) != old_process[lifetime]
                or native.get('boundary') not in ('prepared', 'truncated', 'written-unflushed', 'flushed')
                or Path(native.get('target', '')).resolve() != expected_target.resolve()
                or type(native.get('observedAt')) is not int
                or native['observedAt'] > stop_requested):
            raise RuntimeError('native settings observer restart ownership did not match')
        intent = control_event.with_name(nonce + '-stop-intent.json')
        temporary = intent.with_suffix('.tmp')
        temporary.write_text(json.dumps({'nonce': nonce, 'action': action, 'oldProcess': old_process,
                                         'stopRequestedAt': stop_requested}) + '\n', encoding='utf-8')
        temporary.replace(intent)
        if lifetime == 'startTicks':
            expected_exit, reason = -signal.SIGKILL, 'observer SIGKILL'
        else:
            from rig.settings_native_crash_observer import OBSERVED_EXIT_CODE
            expected_exit, reason = OBSERVED_EXIT_CODE, 'observer exit code'
        if process.wait(timeout=35) != expected_exit:
            raise RuntimeError(f'Owned settings process did not exit with the {reason}')
        return True
    process.terminate()
    try:
        process.wait(timeout=12)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=5)
    return False


def linux_birth(pid):
    from rig.settings_posix_journal_evidence import process_birth
    observed, started = process_birth(Path(f"/proc/{pid}/stat").read_text(encoding="utf-8"))
    if observed != pid:
        raise RuntimeError("Linux process lifetime does not match the owned child")
    return started


class OfflineSampler:
    """Fail-closed process connection sampler; supports Windows and Linux."""
    def __init__(self, processes):
        self.pids = set()
        self.roots = {}
        self.identities = {}
        self.identity_provenance = {}
        self.root_filetimes = {}
        self.quiescent_samples = []
        self.identity_queries = []
        self._lock = threading.Lock()
        for process in processes: self.add_pid(process)
        self.samples: list[dict] = []
        self.linux_samples = {}
        self.reason = ""
        self.sample_count = 0
        self._stop = threading.Event()
        self._thread = None

    def add_pid(self, process) -> None:
        # The Popen handle identifies the child even if its numeric PID is reused.
        if not hasattr(process, "pid") or not hasattr(process, "poll"):
            raise RuntimeError("offline sampler requires an owned process handle")
        if os.name == "nt":
            import ctypes
            from ctypes import wintypes
            kernel = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
            created, ended, kernel_time, user_time = (wintypes.FILETIME() for _ in range(4))
            if not kernel.GetProcessTimes(int(process._handle), ctypes.byref(created), ctypes.byref(ended), ctypes.byref(kernel_time), ctypes.byref(user_time)):
                raise ctypes.WinError(ctypes.get_last_error())
            filetime = (created.dwHighDateTime << 32) | created.dwLowDateTime
            creation = filetime // 10
        else:
            filetime = None
            creation = linux_birth(process.pid)
        with self._lock:
            self.root_filetimes[(process.pid, creation)] = filetime
            self.roots[process.pid] = (creation, process)
            self.pids.add(process.pid)

    @staticmethod
    def _creation_filetime(value):
        try: created = int(value)
        except (TypeError, ValueError): raise RuntimeError("missing or invalid process creation identity")
        if created <= 0: raise RuntimeError("missing or invalid process creation identity")
        return created // 10

    def _identity_snapshot(self):
        with self._lock:
            return (dict(self.roots), dict(self.identities), dict(self.identity_provenance), dict(self.root_filetimes))

    def _owned_windows(self, processes, snapshot=None, query=None):
        inventory = {}
        for process in processes:
            pid = int(process["ProcessId"])
            if pid in inventory: raise RuntimeError("duplicate process identity")
            inventory[pid] = (process.get("CreationFileTime"), int(process["ParentProcessId"]))
        roots, known, provenance, root_filetimes = snapshot if snapshot is not None else self._identity_snapshot()
        if not roots: raise RuntimeError("offline sampler has no registered root identity")
        owned = {}
        root_states = []
        if query is not None: query["rootStates"] = root_states
        for pid, (created, handle) in roots.items():
            if created is None or root_filetimes.get((pid, created)) is None:
                raise RuntimeError("missing registered root creation identity")
            exit_code = handle.poll()
            root_states.append({"pid": pid, "identity": f"{pid}:{created}",
                                "handleExitCode": exit_code, "handleCreationFileTime": str(root_filetimes[(pid, created)]),
                                "observedCreationFileTime": str(inventory[pid][0]) if pid in inventory and inventory[pid][0] is not None else None})
            observed = self._creation_filetime(inventory[pid][0]) if pid in inventory else None
            if observed == created:
                owned[pid] = created
                key = f"{pid}:{created}"
                provenance[key] = {"pid": pid, "creationFileTimeMicroseconds": str(created),
                                   "source": "owned-process-handle", "handleCreationFileTime": str(root_filetimes[(pid, created)]),
                                   "observedCreationFileTime": str(inventory[pid][0])}
            elif exit_code is None:
                raise RuntimeError("owned root process identity missing or changed")
        # Previously observed descendants retain their exact identity after a parent exits.
        for pid, created in known.items():
            if pid in inventory and self._creation_filetime(inventory[pid][0]) == created:
                owned[pid] = created
        changed = True
        while changed:
            changed = False
            for pid, (raw_created, parent) in inventory.items():
                if pid not in owned and parent in owned:
                    created = self._creation_filetime(raw_created)
                    if created == owned[parent]: raise RuntimeError("ambiguous parent and child creation identity")
                    if created > owned[parent]:
                        owned[pid] = created
                        key = f"{pid}:{created}"
                        provenance[key] = {"pid": pid, "creationFileTimeMicroseconds": str(created),
                                           "source": "observed-descendant", "observedCreationFileTime": str(raw_created),
                                           "parentIdentity": f"{parent}:{owned[parent]}"}
                        changed = True
        with self._lock:
            if not owned:
                if any(state["handleExitCode"] is None for state in root_states):
                    raise RuntimeError("live root lacks owned process identity")
                self.quiescent_samples.append({"reason": "all registered root handles exited and no previously proven descendants remain in the process inventory",
                                               "rootStates": root_states, "knownIdentities": [
                                                   {"identity": f"{pid}:{created}",
                                                    "observedCreationFileTime": str(inventory[pid][0]) if pid in inventory else None}
                                                   for pid, created in sorted(known.items())],
                                               "observedAtEpochMs": time.time_ns() // 1000000})
            self.identities.update(owned)
            self.identity_provenance.update(provenance)
            self.pids.update(owned)
        return owned

    def start(self, interval: float = 0.25) -> None:
        if not self.pids: raise RuntimeError("sampler requires at least one owned process ID")
        if self._thread: return
        def poll() -> None:
            while not self._stop.is_set():
                try: self.sample_once()
                except Exception as exc:
                    self.reason = str(exc)
                    self._stop.set()
                    return
                self._stop.wait(interval)
        self._thread = threading.Thread(target=poll, name="velvetfin-offline-sampler", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=15)
            if self._thread.is_alive(): self.reason = "offline sampler did not stop"

    @staticmethod
    def _live_linux_roots(roots):
        live = {}
        for pid, (started, child) in roots.items():
            if child.poll() is not None:
                continue
            try:
                observed = linux_birth(pid)
            except FileNotFoundError:
                if child.poll() is not None:
                    continue
                raise
            if observed != started:
                raise RuntimeError("Linux process lifetime changed during socket sampling")
            live[pid] = started
        return live

    def sample_once(self) -> None:
        if not self.pids:
            self.reason = "sampler has no owned process IDs"
            raise RuntimeError(self.reason)
        if os.name == "nt":
            command = ["powershell", "-NoProfile", "-NonInteractive", "-Command",
                       "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); [Console]::Error.WriteLine('VELVETFIN_SAMPLER_STARTED'); [Console]::Error.Flush(); try { "
                       "$all=@(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CreationDate,CommandLine,@{Name='CreationFileTime';Expression={if ($null -ne $_.CreationDate) {$_.CreationDate.ToFileTimeUtc()} else {$null}}}); "
                       "$connections=@(Get-NetTCPConnection | Select-Object OwningProcess,RemoteAddress,RemotePort,State); "
                       "$payload=[pscustomobject]@{Processes=$all;Connections=$connections}|ConvertTo-Json -Depth 4 -Compress; "
                       "[Console]::Out.Write($payload); [Console]::Out.Flush() } catch { "
                       "[Console]::Error.WriteLine('VELVETFIN_SAMPLER_SCRIPT_FAILED'); [Console]::Error.Flush(); exit 1 }"]
            snapshot = self._identity_snapshot()
            query = {"queryStartedEpochNs": time.time_ns(), "queryCompletedEpochNs": None,
                     "selectedRoots": [{"pid": pid, "creationFileTimeMicroseconds": str(created),
                                        "handleCreationFileTime": str(snapshot[3].get((pid, created)))}
                                       for pid, (created, _) in sorted(snapshot[0].items())]}
            self.identity_queries.append(query)
            try:
                try:
                    proc = subprocess.run(command, check=False, capture_output=True, timeout=10)
                finally:
                    query["queryCompletedEpochNs"] = time.time_ns()
                stdout_bytes = proc.stdout or b""
                stderr_bytes = getattr(proc, "stderr", b"") or b""
                markers = stderr_bytes.splitlines()
                diagnostic = {"returnCode": getattr(proc, "returncode", 0), "stderrBytes": len(stderr_bytes),
                              "stderrSha256": hashlib.sha256(stderr_bytes).hexdigest(),
                              "scriptStarted": b"VELVETFIN_SAMPLER_STARTED" in markers,
                              "scriptFailed": b"VELVETFIN_SAMPLER_SCRIPT_FAILED" in markers,
                              "stdoutBytes": len(stdout_bytes), "stdoutSha256": hashlib.sha256(stdout_bytes).hexdigest()}
                if diagnostic["returnCode"] != 0:
                    query["responseDiagnostic"] = diagnostic
                    raise RuntimeError("sampler command failed")
                try:
                    stdout = stdout_bytes.decode("utf-8", errors="strict")
                except UnicodeDecodeError as exc:
                    diagnostic.update({"decodeError": "invalid UTF-8", "decodeErrorOffset": exc.start})
                    query["responseDiagnostic"] = diagnostic
                    raise RuntimeError("invalid UTF-8 inventory") from exc
                try:
                    result = json.loads(stdout or "{}")
                except (ValueError, TypeError):
                    diagnostic.update({"jsonShape": "invalid", "missingFields": ["Processes", "Connections"]})
                    query["responseDiagnostic"] = diagnostic
                    raise RuntimeError("invalid JSON inventory")
                if not isinstance(result, dict) or not result or "Processes" not in result or "Connections" not in result:
                    diagnostic.update({
                        "jsonShape": "empty" if not stdout else ("object" if isinstance(result, dict) else type(result).__name__),
                        "missingFields": [name for name in ("Processes", "Connections") if not isinstance(result, dict) or name not in result]})
                    query["responseDiagnostic"] = diagnostic
                    raise RuntimeError("incomplete inventory")
                processes = result["Processes"]
                if isinstance(processes, dict): processes = [processes]
                if not isinstance(processes, list) or not processes: raise RuntimeError("empty process inventory")
                owned = self._owned_windows(processes, snapshot, query)
                process_by_id = {int(process["ProcessId"]): process for process in processes}
                rows = result["Connections"]
                if isinstance(rows, dict): rows = [rows]
                if not isinstance(rows, list): raise RuntimeError("invalid socket inventory")
            except Exception as exc:
                query["failure"] = str(exc)
                self.reason = f"Windows process/socket sampler unavailable: {exc}"
                raise RuntimeError(self.reason) from exc
            for row in rows:
                if int(row.get("OwningProcess", -1)) in owned:
                    address = str(row.get("RemoteAddress", ""))
                    allowed = address in ("127.0.0.1", "::1", "0.0.0.0", "::", "") or address.startswith("127.") or address.startswith("::ffff:127.")
                    observation = {"pid": int(row["OwningProcess"]), "remoteAddress": address,
                                   "remotePort": row.get("RemotePort"), "state": row.get("State"), "loopback": allowed,
                                   "processIdentity": f"{int(row['OwningProcess'])}:{owned[int(row['OwningProcess'])]}"}
                    if not allowed: observation["actualProcess"] = process_by_id.get(int(row["OwningProcess"]))
                    self.samples.append(observation)
                    if not allowed:
                        raise RuntimeError(f"offline guarantee violated: PID {row['OwningProcess']} connected to {address}")
        else:
            try:
                roots, _, _, _ = self._identity_snapshot()
                before = self._live_linux_roots(roots)
                rows = linux_tcp_inventory()
                after = self._live_linux_roots(roots)
                live = {pid: self.linux_samples.setdefault((pid, started), set())
                        for pid, started in before.items() if after.get(pid) == started}
                for row in rows:
                    owned = row["pids"] & live.keys()
                    if not owned:
                        continue
                    address = ipaddress.ip_address(row["remoteAddress"])
                    mapped = getattr(address, "ipv4_mapped", None)
                    allowed = address.is_loopback or (mapped is not None and mapped.is_loopback)
                    self.samples.append({"remoteAddress": str(address), "loopback": allowed,
                                         "pids": sorted(owned), "state": row["state"]})
                    for pid in owned:
                        live[pid].add(str(address))
                    if not allowed:
                        raise RuntimeError(f"offline guarantee violated: native Linux socket connected to {address}")
            except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
                self.reason = str(error)
                raise RuntimeError(self.reason) from error
        self.sample_count += 1

    def receipt(self, path: Path) -> None:
        data = {"passed": self.reason == "" and self.sample_count > 0, "sampler": "Get-NetTCPConnection+Win32_Process" if os.name == "nt" else "ss",
                "ownedPids": sorted(self.pids), "identityPrecision": "Windows FILETIME microseconds",
                "processIdentities": self.identity_provenance, "quiescentSamples": self.quiescent_samples,
                "identityQueries": self.identity_queries, "externalConnections": [s for s in self.samples if not s["loopback"]],
                "sampleCount": self.sample_count, "observations": self.samples, "failure": self.reason or ("no samples were collected" if self.sample_count == 0 else None)}
        if os.name != "nt":
            data["identityPrecision"] = "Linux start ticks since boot"
            data["samples"] = [{"pid": pid, "startTicks": ticks, "remoteAddresses": sorted(addresses)}
                               for (pid, ticks), addresses in sorted(self.linux_samples.items())]
        path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def _request(base: str, path: str, method: str = "GET", payload: dict | None = None, headers: dict | None = None, timeout: int = 5):
    data = None if payload is None else json.dumps(payload).encode()
    request_headers = dict(headers or {})
    if data is not None: request_headers.setdefault("Content-Type", "application/json")
    request = urllib.request.Request(base + path, data=data, method=method, headers=request_headers)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, response.read(), response.headers
    except urllib.error.HTTPError as error:
        return error.code, error.read(), error.headers


def wait_healthy(base: str, process: subprocess.Popen, timeout: int = 90) -> bool:
    until = time.time() + timeout
    while process.poll() is None and time.time() < until:
        try:
            status, body, _ = _request(base, "/health")
            if process.poll() is None and status == 200 and b"Healthy" in body and owned_listener(urllib.parse.urlsplit(base).port, process)["passed"]:
                return True
        except (OSError, TimeoutError, urllib.error.URLError, IncompleteRead):
            # Kestrel can close the response while Jellyfin is still initializing.
            pass
        time.sleep(.5)
    return False


class RigApi:
    def __init__(self, base: str, device_id: str = "velvetfin-rig"):
        self.base = base.rstrip("/")
        self.device_id = device_id
        self.token = ""
        self.user_id = ""

    def call(self, method: str, path: str, body: dict | None = None, timeout: int = 30):
        headers = {"Accept": "application/json", "Authorization": f'MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="{self.device_id}", Version="1.0"'}
        if self.token:
            headers["Authorization"] += f', Token="{self.token}"'
        return _request(self.base, path, method, body, headers, timeout)


def _require(api: RigApi, method: str, path: str, body: dict | None = None):
    status, payload, _ = api.call(method, path, body)
    if status not in (200, 201, 204):
        raise RuntimeError(f"Jellyfin setup failed: {method} {path} returned {status}: {payload[:300]!r}")
    return json.loads(payload) if payload and payload.strip().startswith((b"{", b"[")) else None


def rig_libraries(library_root: Path) -> list:
    """The libraries to create. A fixture may name its own in its manifest, under rigLibraries."""
    manifest = library_root / "manifest.json"
    named = json.loads(manifest.read_text(encoding="utf-8")).get("rigLibraries") if manifest.is_file() else None
    return [tuple(entry) for entry in named] if named else [("Movies", "movies"), ("TV Shows", "tvshows"), ("Mixed", "mixed"), ("Hidden Movies", "movies"), ("Music", "music"), ("Empty Library", "homevideos")]


def prepare_fault_shared_movie(library: Path) -> dict[str, Path]:
    """Add one physical movie to the run-owned fixture, outside both exclusive roots."""
    visible = sorted((library / "Movies").glob("*/*.mkv"))
    hidden = sorted((library / "Hidden Movies").glob("*/*.mkv"))
    if not visible or not hidden:
        raise RuntimeError("Fault shared movie requires both existing exclusive movie controls")
    shared = library / "Shared" / "Rig Shared Movie" / "Rig Shared Movie.mkv"
    if shared.parent.parent.exists() or shared.parent.parent.is_symlink():
        raise RuntimeError("Fault shared movie requires a new run-owned Shared directory")
    shared.parent.mkdir(parents=True)
    shutil.copyfile(visible[0], shared)
    return {"visibleOnlyId": visible[0], "hiddenOnlyId": hidden[0], "sharedId": shared}


def fault_shared_membership(api: RigApi, person: dict, controls: dict[str, Path]) -> dict:
    """Independently prove the same physical movie ID in both authenticated parents."""
    def inventory(client, parent=None, include_path=False):
        query = {"userId": client.user_id, "IncludeItemTypes": "Movie", "Recursive": "true",
                 "EnableImages": "false", "EnableUserData": "false", "EnableTotalRecordCount": "true", "Limit": 150}
        if parent is not None:
            query["ParentId"] = parent
        if include_path:
            query["Fields"] = "Path"
        response = _require(client, "GET", "/Items?" + urllib.parse.urlencode(query))
        rows = response.get("Items")
        count = response.get("TotalRecordCount")
        if not isinstance(rows, list) or type(count) is not int or count != len(rows):
            raise RuntimeError("Native fault movie inventory is incomplete")
        ids = [row.get("Id") for row in rows]
        if any(not isinstance(item, str) or not item for item in ids) or len(set(ids)) != len(ids):
            raise RuntimeError("Native fault movie inventory has invalid or duplicate IDs")
        return rows

    def path_key(value):
        return os.path.normcase(os.path.normpath(value))

    admin_movies = inventory(api, include_path=True)
    ids = {}
    for name, path in controls.items():
        matched = [row["Id"] for row in admin_movies if row.get("Path") and path_key(row["Path"]) == path_key(str(path))]
        if len(matched) != 1:
            raise RuntimeError(f"Native fault movie inventory lacks one exact physical control: {name}")
        ids[name] = matched[0]
    if len(set(ids.values())) != len(controls):
        raise RuntimeError("Native fault movie controls do not have distinct IDs")

    actor = RigApi(api.base, device_id="velvetfin-rig-fault-membership")
    signed = _require(actor, "POST", "/Users/AuthenticateByName", {"Username": person["Name"], "Pw": person["Password"]})
    user = signed["User"]
    if user.get("Id") != person["Id"] or user.get("Policy", {}).get("IsAdministrator") is not False:
        raise RuntimeError("Native fault movie membership did not use the intended non-admin actor")
    actor.token, actor.user_id = signed["AccessToken"], user["Id"]
    all_ids = {row["Id"] for row in inventory(actor)}
    if not set(ids.values()) <= all_ids:
        raise RuntimeError("Native fault actor cannot access every control movie")

    names = ("Movies", "Hidden Movies")
    views = _require(actor, "GET", f"/Users/{actor.user_id}/Views")["Items"]
    parents = {row["Name"]: row["Id"] for row in views if row.get("Name") in names and row.get("CollectionType") == "movies"}
    if len(parents) != 2 or len(set(parents.values())) != 2:
        raise RuntimeError("Native fault actor lacks two distinct movie parents")
    prefs = _require(actor, "GET", f"/DisplayPreferences/velvetfin?userId={actor.user_id}&client=velvetfin")["CustomPrefs"]
    if prefs.get("libsCustom") != "1" or prefs.get("libsHidden") != parents["Hidden Movies"]:
        raise RuntimeError("Native fault actor preferences did not hide exactly the hidden movie parent")
    visible_ids, hidden_ids = ({row["Id"] for row in inventory(actor, parents[name])} for name in names)
    if ids["sharedId"] not in visible_ids & hidden_ids:
        raise RuntimeError("Native movie parents do not share the same physical movie ID")
    if ids["visibleOnlyId"] not in visible_ids - hidden_ids or ids["hiddenOnlyId"] not in hidden_ids - visible_ids:
        raise RuntimeError("Native movie parent membership lost an exclusive control")
    return {"actor": actor.user_id, "parents": parents, "hiddenLibrary": prefs["libsHidden"], **ids,
            "inventories": {"Movies": sorted(visible_ids), "Hidden Movies": sorted(hidden_ids)}}


def setup_server(api: RigApi, library_root: Path, expected_files: int, output: Path, scan_timeout: float | None = None, scan_stall_seconds: float = 180,
                 fault_shared_folder: Path | None = None) -> dict:
    """Complete the first-run wizard, add offline libraries, and seed rig accounts."""
    _require(api, "POST", "/Startup/Configuration", {"UICulture": "en-US", "MetadataCountryCode": "US", "PreferredMetadataLanguage": "en"})
    _require(api, "GET", "/Startup/User")
    _require(api, "POST", "/Startup/User", {"Name": "rigadmin", "Password": "rig-pass-1"})
    _require(api, "POST", "/Startup/RemoteAccess", {"EnableRemoteAccess": False, "EnableAutomaticPortMapping": False})
    _require(api, "POST", "/Startup/Complete")
    auth = _require(api, "POST", "/Users/AuthenticateByName", {"Username": "rigadmin", "Pw": "rig-pass-1"})
    api.token, api.user_id = auth["AccessToken"], auth["User"]["Id"]
    # Native library TypeOptions are enabled-provider lists. The deprecated
    # global disable-list alone does not prevent music/studio downloads.
    server_config = _require(api, "GET", "/System/Configuration") or {}
    library_concurrency = {key: 1 for key in ("LibraryScanFanoutConcurrency", "LibraryMetadataRefreshConcurrency")
                           if key in server_config}
    from offline_providers import plan as provider_plan, verify as verify_providers, BASE_CONTENT_TYPES
    content_types = sorted(set(BASE_CONTENT_TYPES) | {kind for _, kind in rig_libraries(library_root)})
    provider_options = _require(api, "GET", "/Libraries/AvailableOptions?isNewLibrary=true")
    provider_options["ByContentType"] = {kind: _require(api, "GET", "/Libraries/AvailableOptions?" + urllib.parse.urlencode({"isNewLibrary": "true", "libraryContentType": kind}))
                                         for kind in content_types}
    (output.parent / "offline-provider-options.json").write_text(json.dumps(provider_options, indent=2) + "\n", encoding="utf-8", newline="\n")
    server_config, provider_types, provider_policy = provider_plan(server_config, provider_options, required_content_types=content_types)
    # Bound advertised native worker settings before creating fixture libraries.
    server_config.update(library_concurrency)
    server_name = "Velvetfin Test Library"
    server_config["ServerName"] = server_name
    server_config["MinResumeDurationSeconds"] = 0
    server_config["MinResumePct"] = 1
    server_config["MaxResumePct"] = 95
    status, response, _ = api.call("POST", "/System/Configuration", server_config)
    if status not in (200, 204): raise RuntimeError(f"offline provider configuration failed: HTTP {status} {response[:300]!r}")
    if library_concurrency:
        configured = _require(api, "GET", "/System/Configuration")
        if any(type(configured.get(key)) is not int or configured[key] != value for key, value in library_concurrency.items()):
            raise RuntimeError("The disposable Jellyfin server did not retain native library concurrency limits")
    base_options = {"EnableRealtimeMonitor": False, "EnableInternetProviders": False, "EnableAutomaticSeriesGrouping": False,
        "SaveLocalMetadata": False, "EnableChapterImageExtraction": False, "ExtractChapterImagesDuringLibraryScan": False,
        "EnableTrickplayImageExtraction": False, "ExtractTrickplayImagesDuringLibraryScan": False, "SaveSubtitlesWithMedia": False,
        "PathInfos": [], "TypeOptions": provider_types, "DisabledLocalMetadataReaders": [], "DisabledSubtitleFetchers": provider_policy['disabledSubtitleFetchers'],
        "SubtitleFetcherOrder": [], "MetadataSavers": [], "DisabledMediaSegmentProviders": provider_policy['disabledMediaSegmentProviders'], "MediaSegmentProviderOrder": [],
        "DisabledLyricFetchers": provider_policy['disabledLyricFetchers']}
    configured_library_names = []
    if expected_files:
        for name, kind in rig_libraries(library_root):
            if not (library_root / name).is_dir(): continue
            paths = [{"Path": str(library_root / name)}]
            if fault_shared_folder is not None and name in ("Movies", "Hidden Movies"):
                paths.append({"Path": str(fault_shared_folder)})
            options = {"LibraryOptions": dict(base_options, PathInfos=paths)}
            query = urllib.parse.urlencode({"name": name, "collectionType": kind, "refreshLibrary": "false"})
            status, body, _ = api.call("POST", "/Library/VirtualFolders?" + query, options)
            if status not in (200, 204): raise RuntimeError(f"library creation failed for {name}: HTTP {status} {body[:300]!r}")
            configured_library_names.append(name)
    actual_configuration = _require(api, "GET", "/System/Configuration")
    public_server = _require(api, "GET", "/System/Info/Public")
    if actual_configuration.get("ServerName") != server_name or public_server.get("ServerName") != server_name:
        raise RuntimeError("The disposable Jellyfin server did not retain its synthetic display name")
    actual_folders = _require(api, "GET", "/Library/VirtualFolders")
    if fault_shared_folder is not None:
        shared_key = os.path.normcase(os.path.normpath(fault_shared_folder))
        shared_parents = [folder["Name"] for folder in actual_folders for location in folder.get("Locations", [])
                          if os.path.normcase(os.path.normpath(location)) == shared_key]
        if sorted(shared_parents) != ["Hidden Movies", "Movies"]:
            raise RuntimeError("Native library paths did not retain exactly both shared movie parents")
    provider_errors = verify_providers(actual_configuration, actual_folders, provider_types, provider_policy['remoteProviderNames'], configured_library_names)
    (output.parent / "offline-provider-verification.json").write_text(json.dumps({"passed": not provider_errors, "policy": provider_policy, "expectedTypes": provider_types,
                    "actualConfiguration": actual_configuration, "actualVirtualFolders": actual_folders, "errors": provider_errors}, indent=2) + "\n", encoding="utf-8", newline="\n")
    if provider_errors: raise RuntimeError('Native offline provider readback failed: ' + '; '.join(provider_errors))
    if expected_files:
        _require(api, "POST", "/Library/Refresh")
        from scan_wait import wait_for_scan
        wait_for_scan(expected_files,
                      lambda: _require(api, "GET", f"/Items?userId={api.user_id}&IncludeItemTypes=Episode,Movie,Audio,AudioBook,MusicVideo,Video,Book,Photo&Recursive=true&EnableTotalRecordCount=true&Limit=1"),
                      lambda: _require(api, "GET", "/ScheduledTasks"),
                      output.parent / "library-scan-progress.json", timeout=scan_timeout, stall_seconds=scan_stall_seconds)
    users = {"admin": {"Id": api.user_id, "Name": "rigadmin", "Password": "rig-pass-1"}}
    people_source = ROOT / "plugin/tests/rig/seeded-people.json"
    for key, person in json.loads(people_source.read_text(encoding="utf-8")).items():
        if key == "admin": continue
        user = _require(api, "POST", "/Users/New", {"Name": person["name"], "Password": person["password"]})
        uid = user["Id"]
        full_user = _require(api, "GET", f"/Users/{uid}") or {}
        policy = full_user.get("Policy") or {}
        if key == "one-library":
            status, views, _ = api.call("GET", f"/UserViews?userId={api.user_id}")
            view_ids = [item["Id"] for item in json.loads(views).get("Items", []) if item.get("Name") == "Movies"] if status == 200 else []
            policy["EnableAllFolders"] = False; policy["EnabledFolders"] = view_ids
        elif key == "no-libraries":
            policy["EnableAllFolders"] = False; policy["EnabledFolders"] = []
        if "maxParentalRating" in person:
            status, ratings_body, _ = api.call("GET", "/Localization/ParentalRatings")
            ratings = json.loads(ratings_body) if status == 200 else []
            matches = [rating for rating in ratings if rating.get("Name") == person["maxParentalRating"]]
            if not matches: raise RuntimeError("PG parental rating could not be resolved from real Jellyfin")
            policy["MaxParentalRating"] = matches[0]["Value"]
        status, body, _ = api.call("POST", f"/Users/{uid}/Policy", policy)
        if status not in (200, 204): raise RuntimeError(f"policy setup failed for {key}: {status} {body[:200]!r}")
        if person.get("language"):
            configuration = full_user.get("Configuration") or {}
            configuration["SubtitleLanguagePreference"] = person["language"]
            status, body, _ = api.call("POST", f"/Users/{uid}/Configuration", configuration)
            if status not in (200, 204): raise RuntimeError(f"language setup failed for {key}: {status}")
        users[key] = {"Id": uid, "Name": person["name"], "Password": person["password"], "Policy": policy, "UiLanguage": person.get("language", "en")}
    if expected_files:
        views = _require(api, "GET", f"/UserViews?userId={api.user_id}")["Items"]
        hidden = [item["Id"] for item in views if item.get("Name") in ("Hidden Movies", "Mixed")]
        plugin_path = "/Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration"
        status, body, _ = api.call("GET", plugin_path)
        if status == 200:
            plugin_config = json.loads(body)
            plugin_config.update({"DefaultHiddenLibraries": ",".join(hidden), "HeroCollection": "Rig Featured", "HeroTag": "Rig Featured Tag"})
            _require(api, "POST", plugin_path, plugin_config)
        movies = _require(api, "GET", f"/Items?userId={api.user_id}&IncludeItemTypes=Movie&Recursive=true&Limit=10")["Items"]
        if movies:
            collection = _require(api, "POST", "/Collections?" + urllib.parse.urlencode({"name": "Rig Featured", "ids": ",".join(item["Id"] for item in movies[:7])}))
            users["admin"]["FixtureCollectionId"] = collection["Id"]
            tagged = _require(api, "GET", f"/Users/{api.user_id}/Items/{movies[0]['Id']}")
            tagged["Tags"] = list(set(tagged.get("Tags") or []) | {"Rig Featured Tag"})
            _require(api, "POST", "/Items/" + movies[0]["Id"], tagged)
            for item in movies[:6]:
                _require(api, "POST", f"/UserItems/{item['Id']}/UserData?userId={users['adult-history']['Id']}", {"Played": True, "PlayCount": 2, "IsFavorite": True, "LastPlayedDate": "2026-10-23T12:00:00Z"})
        episodes = _require(api, "GET", f"/Items?userId={api.user_id}&IncludeItemTypes=Episode&Recursive=true&Limit=100")["Items"]
        resumable = next((item for item in episodes if item.get("RunTimeTicks", 0) > 250000000), None)
        if resumable:
            seeded = _require(api, "POST", f"/UserItems/{resumable['Id']}/UserData?userId={users['adult-history']['Id']}", {"Played": False, "PlayCount": 1, "PlaybackPositionTicks": 100000000, "LastPlayedDate": "2026-10-23T12:00:00Z"})
            users["adult-history"]["FixtureResume"] = {"itemId": resumable["Id"], "positionTicks": seeded["PlaybackPositionTicks"]}
        for key, accent, rows_off in [("shared-device-a", "#26a269", "decades"), ("shared-device-b", "#3584e4", "gems")]:
            uid = users[key]["Id"]
            route = f"/DisplayPreferences/velvetfin?userId={uid}&client=velvetfin"
            record = _require(api, "GET", route)
            record["CustomPrefs"].update({"look": json.dumps({"accent": accent, "background": "graphite", "play": "white", "radius": 14, "blur": 24}), "rowsOff": rows_off})
            if key == "shared-device-a": record["CustomPrefs"].update({"libsCustom": "1", "libsHidden": ",".join(item["Id"] for item in views if item.get("Name") == "Hidden Movies")})
            _require(api, "POST", route, record)
            users[key]["FixturePreferences"] = record["CustomPrefs"]
    output.write_text(json.dumps({"users": users, "itemCount": expected_files}, indent=2) + "\n", encoding="utf-8")
    return users


def write_network_config(config: Path, port: int, base_url: str = "", certificate: Path | None = None) -> None:
    config.mkdir(parents=True, exist_ok=True)
    (config / "network.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<NetworkConfiguration xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">\n'
        f'<InternalHttpPort>{port}</InternalHttpPort><InternalHttpsPort>{port + 1}</InternalHttpsPort><PublicHttpPort>{port}</PublicHttpPort><PublicHttpsPort>{port + 1}</PublicHttpsPort>\n'
        f'<EnableHttps>{str(certificate is not None).lower()}</EnableHttps><RequireHttps>false</RequireHttps><CertificatePath>{certificate or ""}</CertificatePath><CertificatePassword>rig-local</CertificatePassword><BaseUrl>{base_url}</BaseUrl>'
        '<KnownProxies><string>127.0.0.1</string></KnownProxies><LocalNetworkSubnets><string>127.0.0.0/24</string></LocalNetworkSubnets><AutoDiscovery>false</AutoDiscovery><EnableUPnP>false</EnableUPnP><EnableRemoteAccess>false</EnableRemoteAccess></NetworkConfiguration>\n',
        encoding="utf-8")


def prepare_plugin(data: Path, plugin: Path) -> str:
    if plugin.is_file() and plugin.suffix.lower() == ".zip":
        archive_bytes = plugin.read_bytes()
        archive_sha = hashlib.sha256(archive_bytes).hexdigest()
        with zipfile.ZipFile(io.BytesIO(archive_bytes)) as archive:
            try:
                dll_name, meta_name = archive_plugin_paths(archive)
                info = json.loads(archive.read(meta_name))
                version = info['version']
                validate_meta(info, version)
                logo_bytes = archive.read(meta_name[:-len('meta.json')] + 'logo.png')
                if dll_name != 'Jellyfin.Plugin.Velvetfin.dll' and dll_name != f'Velvetfin_{version}/Jellyfin.Plugin.Velvetfin.dll':
                    raise ValueError('Plugin folder and metadata version differ')
            except (ValueError, KeyError, TypeError) as error:
                raise RuntimeError(f'Invalid Velvetfin plugin ZIP: {error}') from error
            extracted = data / ("plugin-source-" + archive_sha[:12]); extracted.mkdir(exist_ok=True)
            (extracted / "Jellyfin.Plugin.Velvetfin.dll").write_bytes(archive.read(dll_name))
            (extracted / "meta.json").write_bytes(archive.read(meta_name))
            (extracted / "logo.png").write_bytes(logo_bytes)
        ledger_path = data / "plugin-inputs.json"
        ledger = json.loads(ledger_path.read_text(encoding="utf-8")) if ledger_path.exists() else []
        ledger.append({"source": str(plugin), "zipSha256": archive_sha, "dllSha256": hashlib.sha256((extracted / "Jellyfin.Plugin.Velvetfin.dll").read_bytes()).hexdigest()})
        ledger_path.write_text(json.dumps(ledger, indent=2) + "\n", encoding="utf-8")
        plugin = extracted
    dll = plugin / "Jellyfin.Plugin.Velvetfin.dll"
    meta = plugin / "meta.json"
    if not dll.is_file():
        raise FileNotFoundError(f"Velvetfin plugin DLL is missing: {dll}")
    if meta.is_file():
        info = json.loads(meta.read_text(encoding="utf-8"))
        validate_meta(info, info.get("version"))
        logo = plugin / "logo.png"
    else:
        import re
        project = ROOT / "plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj"
        version_match = re.search(r"<Version>([^<]+)</Version>", project.read_text(encoding="utf-8"))
        if not version_match:
            raise RuntimeError("plugin version missing from csproj")
        info = {"name": "Velvetfin", "guid": "7ec9b8b8-51c5-4462-bad0-63ba142c905e", "version": version_match.group(1),
                "targetAbi": "12.0.0.0", "status": "Active", "autoUpdate": False, "assemblies": [],
                "description": "Disposable rig build", "owner": "Velvetfin", "imagePath": "logo.png"}
        logo = ROOT / "plugin/package/logo.png"
    if not logo.is_file():
        raise FileNotFoundError(f"Velvetfin plugin logo is missing: {logo}")
    target = data / "plugins" / f"Velvetfin_{info['version']}"
    target.mkdir(parents=True)
    shutil.copy2(dll, target / dll.name)
    shutil.copy2(logo, target / "logo.png")
    (target / "meta.json").write_text(json.dumps(info, indent=2) + "\n", encoding="utf-8")
    return str(info["version"])


def install_test_provider(data: Path) -> Path:
    project = ROOT / "plugin/tools/rig/test-provider/Velvetfin.TestProvider.csproj"
    output = project.parent / "bin/Release/net10.0"
    assembly = output / "Velvetfin.TestProvider.dll"
    frozen = os.environ.get("VELVETFIN_FROZEN_PROVIDER_DIR")
    if frozen: assembly = Path(frozen) / "Velvetfin.TestProvider.dll"
    if not frozen and (not assembly.is_file() or assembly.stat().st_mtime < max(path.stat().st_mtime for path in project.parent.glob("*.cs"))):
        result = subprocess.run(["dotnet", "build", str(project), "-c", "Release", "-p:RestoreIgnoreFailedSources=true", "-p:NuGetAudit=false"],
                                cwd=ROOT, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        if result.returncode: raise RuntimeError(f"test provider build failed:\n{result.stdout[-2000:]}")
    target = data / "plugins" / "Velvetfin.TestProvider_0.1.0.0"
    target.mkdir(parents=True)
    shutil.copy2(assembly, target / assembly.name)
    shutil.copy2((Path(frozen) if frozen else project.parent) / "meta.json", target / "meta.json")
    config = data / "provider-cases.json"
    config.write_text(json.dumps({"default": {"mode": "empty", "images": []}, "titles": {}}, indent=2) + "\n", encoding="utf-8")
    return config


def verify_soak_candidate(archive: Path) -> None:
    from release_evidence import identity

    if archive.suffix.lower() != ".zip" or not archive.is_file():
        raise ValueError("pass the candidate archive with --plugin")
    seal = json.loads(archive.with_name("candidate-verification.json").read_text(encoding="utf-8"))
    bound = seal.get("identity") if isinstance(seal, dict) else None
    if not isinstance(bound, dict) or seal.get("passed") is not True:
        raise ValueError("candidate seal has no passing identity")
    current = identity(ROOT, archive, include_tests=False)
    if any(not current[key] or bound.get(key) != current[key]
           for key in ("version", "sourceSha256", "dllSha256", "zipSha256")):
        raise ValueError("candidate seal differs from the current source, build, or ZIP")
    validate_release_archive(archive, current["version"], current["dllSha256"])


def main() -> int:
    from recovery import (GUID_FORMS, SCENARIOS, SCOPED_CONFIG_SCENARIOS, SETTINGS_LINK_SCENARIO,
                          install_catalog_upgrade, seed, verify)

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jellyfin", help="portable Jellyfin runtime directory")
    parser.add_argument("--plugin", default=str(ROOT / "plugin/src/Jellyfin.Plugin.Velvetfin/bin/Release/net10.0"))
    parser.add_argument("--library", choices=("empty", "small", "medium", "large"), default="small")
    parser.add_argument("--library-root", type=Path, help="clone an existing generated fixture into this run; mutable metadata and logos are copied")
    parser.add_argument("--fixture-profile", choices=("complete-corpus", "healthy-art"), default="complete-corpus", help="healthy-art replaces only the intentional corrupt four-byte logo for the continuous healthy-home soak")
    parser.add_argument("--port", type=int, default=0, help="defaults to first available port starting at 8197")
    parser.add_argument("--keep", action="store_true", help="retain this run directory and logs; owned processes are still stopped")
    parser.add_argument("--journeys", default="J-01,J-02,J-10,J-11,J-13", help="comma-separated real-browser journey IDs")
    parser.add_argument("--f01-soak", action="store_true", help="run the F-01 15-minute refresh regression within J-11")
    parser.add_argument("--engine", choices=("chromium", "firefox", "webkit"), default="chromium")
    parser.add_argument("--layout", choices=("desktop", "mobile", "tv", "desktop-legacy", "mobile-legacy"), default="desktop")
    parser.add_argument("--program", action="store_true", help="run the extended fault/corpus/security program against the real server")
    parser.add_argument("--seeds", type=int, default=200)
    parser.add_argument("--seed-start", type=int, default=1)
    parser.add_argument("--fault-shared-library", action="store_true", help="give the small seeded fault fixture a native movie shared by visible and hidden libraries")
    parser.add_argument("--soak-hours", type=float, default=0)
    parser.add_argument("--stock-control", action="store_true", help="run native Jellyfin without installing Velvetfin")
    parser.add_argument("--stock-general", action="store_true", help="with --stock-control, reproduce native General save/readback/reload and restore original configuration")
    parser.add_argument("--stock-iterations", type=int, default=20)
    parser.add_argument("--stock-idle-seconds", type=int, default=0, help="hold native stock UI open while checking browser background networking")
    parser.add_argument("--matrix", action="store_true", help="all three pinned browser engines and desktop/mobile/TV layouts")
    parser.add_argument("--repetitions", type=int, default=3)
    parser.add_argument("--runner-dir", type=Path, help="immutable copy of the browser runner bundle")
    parser.add_argument("--browser-entry", help="test runner filename confined to the selected runner directory")
    parser.add_argument("--lane", choices=("all", "corpus", "protocol", "fidelity", "security", "journeys", "faults", "performance", "leaks", "endpoint-faults", "scripted"), default="all")
    parser.add_argument("--base-url", default="", choices=("", "/jellyfin"))
    parser.add_argument("--proxy", action="store_true", help="exercise real Caddy TLS and Jellyfin native HTTPS")
    parser.add_argument("--server-performance", action="store_true", help="measure native process/index behavior and large-tier real provider work")
    parser.add_argument("--scan-timeout-seconds", type=float, help="bounded library setup deadline; default scales with physical media count and is capped at12hours")
    parser.add_argument("--scan-stall-seconds", type=float, default=180, help="maximum setup time without an observed count or native task-progress increase")
    parser.add_argument("--measurement-gate", type=Path, help="backend-only workspace .test-results folder for timing coordination after setup")
    parser.add_argument("--measurement-gate-timeout", type=float, default=3600, help="bounded wait for matching host timing signal; never release approval")
    parser.add_argument("--scenario", default="fresh", choices=(*SCENARIOS, *SCOPED_CONFIG_SCENARIOS))
    parser.add_argument("--chrome", default=os.environ.get("CHROME_PATH", r"C:\Program Files\Google\Chrome\Application\chrome.exe"))
    parser.add_argument("--dry-run", action="store_true", help="report selections without starting Jellyfin")
    parser.add_argument("--list-runtimes", action="store_true")
    args = parser.parse_args()
    if args.fault_shared_library and (not args.program or args.lane != "faults" or args.library != "small" or args.stock_control or args.browser_entry or args.soak_hours):
        parser.error("--fault-shared-library requires the small --program --lane faults fixture")
    if args.stock_general and not args.stock_control:
        parser.error("--stock-general requires --stock-control")
    if args.stock_general and args.browser_entry and args.browser_entry != "stock.js":
        parser.error("--stock-general requires the existing stock.js runner")
    if args.f01_soak and (args.journeys != "J-11" or args.matrix or args.program or args.stock_control or args.browser_entry or args.soak_hours or args.layout == "tv"):
        parser.error("--f01-soak requires only --journeys J-11, a non-TV layout, and the ordinary browser runner")
    if args.soak_hours and not args.dry_run and not args.list_runtimes:
        if args.stock_control:
            parser.error("the eight-hour soak requires Velvetfin to be installed")
        try:
            verify_soak_candidate(Path(args.plugin).resolve())
        except (OSError, ValueError, SyntaxError, zipfile.BadZipFile) as error:
            parser.error(f"the eight-hour soak requires the current sealed candidate ZIP: {error}")
    if (args.program and args.lane == "leaks" and not args.stock_control and not args.soak_hours
            and not args.browser_entry and not args.dry_run and not args.list_runtimes):
        archive = Path(args.plugin).resolve()
        seal = archive.with_name("candidate-verification.json")
        if archive.suffix.lower() != ".zip" or not archive.is_file() or not seal.is_file():
            parser.error("the leak lane requires a sealed candidate ZIP passed with --plugin")
    if args.measurement_gate:
        if not args.server_performance: parser.error("--measurement-gate requires --server-performance")
        from measurement_gate import gate_options
        try: args.measurement_gate = gate_options(args.measurement_gate, ROOT, args.measurement_gate_timeout)
        except ValueError as error: parser.error(str(error))
    selected_runtime = Path(args.jellyfin).resolve() if args.jellyfin else None
    runtimes = discover_runtimes(selected_runtime)
    if args.list_runtimes:
        print(json.dumps(runtimes, indent=2)); return 0 if runtimes else 2
    runtime = selected_runtime or (Path(runtimes[0]["path"]) if runtimes else None)
    runtime_version = next((entry["version"] for entry in runtimes if Path(entry["path"]) == runtime), "unknown")
    if args.dry_run:
        print(json.dumps({"runtime": str(runtime) if runtime else None, "runtimeVersion": runtime_version,
                          "plugin": str(Path(args.plugin).resolve()), "tier": args.library, "port": args.port or "available >=8197", "offlineSampler": "Get-NetTCPConnection" if os.name == "nt" else shutil.which("ss") or "MISSING"}, indent=2))
        return 0
    if not runtime or not (runtime_program(runtime, "jellyfin").is_file() or (runtime / "jellyfin.dll").is_file()):
        print("GAP: no Jellyfin runtime found; set VELVETFIN_JELLYFIN or pass --jellyfin", file=sys.stderr); return 2
    if os.name == "nt" and not shutil.which("powershell"):
        print("GAP: offline network sampler unavailable; refusing to launch", file=sys.stderr); return 2
    port, port_reservations = reserve_ports(args.port or 8197, 1 if args.port else 100)
    try:
        data, receipt_dir = allocate_run(RIG_ROOT, ROOT / ".test-results" / "rig-receipts")
    except OSError:
        for handle in port_reservations:
            handle.close()
        raise
    process = None
    journey_proc = None
    log = None
    sampler = None
    offline_failed = False
    webroot_failed = False
    server_log_failed = False
    run_failed = False
    server_performance_sampler = None
    try:
        recovery_seed = seed(data, args.scenario)
        plugin_version = "stock" if args.stock_control else prepare_plugin(data, Path(args.plugin).resolve())
        provider_config = install_test_provider(data)
        library = data / "library"
        from make_library import fingerprint, generate_library
        if args.library_root:
            source = args.library_root.resolve(); manifest_path = source / "manifest.json"
            if source.is_relative_to(library.resolve()) or library.resolve().is_relative_to(source):raise RuntimeError('fixture cache and owned clone must not overlap')
            generated,cache_proof = verify_fixture_cache(source,args.library)
            from fixture_clone import clone_fixture
            clone_counts = clone_fixture(source, library)
            cache_proof=verify_cloned_fixture(library,cache_proof)
            (data/'fixture-cache-verification.json').write_text(json.dumps(cache_proof,indent=2)+'\n',encoding='utf-8',newline='\n')
            (data/'source-fixture-manifest.json').write_bytes((library/'manifest.json').read_bytes())
            generated["fixtureCache"] = {**cache_proof, **clone_counts}
        else: generated = generate_library(library, args.library)
        shared_controls = prepare_fault_shared_movie(library) if args.fault_shared_library else None
        if shared_controls:
            generated["itemCount"] += 1
            generated["titleCount"] += 1
        generated["fixtureProfile"] = args.fixture_profile
        if args.fixture_profile == "healthy-art":
            logos = list(library.glob("Movies/*/logo.png"))
            healthy_logo = next((path for path in logos if path.read_bytes().startswith(b"\x89PNG\r\n\x1a\n")), None)
            replaced = []
            for path in logos:
                if path.read_bytes() == bytes([0, 1, 2, 3]):
                    if healthy_logo is None: raise RuntimeError("healthy-art profile lacks a valid local replacement PNG")
                    shutil.copyfile(healthy_logo, path)
                    replaced.append({"path": path.relative_to(library).as_posix(), "originalSha256": hashlib.sha256(bytes([0, 1, 2, 3])).hexdigest(), "replacementSha256": hashlib.sha256(path.read_bytes()).hexdigest()})
            generated["intentionalCorruptArtReplacements"] = replaced
        if shared_controls:
            generated["fileFingerprint"] = fingerprint(library)
        if args.fixture_profile == "healthy-art":
            (data / "fixture-profile.json").write_text(json.dumps(generated, indent=2) + "\n", encoding="utf-8", newline="\n")
        certificate = None
        if args.proxy:
            from proxy_lane import create_certificate
            certificate = create_certificate(data / "tls")
        config = data / "config"; write_network_config(config, port, args.base_url, certificate)
        from native_logging import prepare as prepare_native_logging
        native_logging_profile = prepare_native_logging(runtime, config, data)
        from offline_webroot import prepare_offline_webroot
        webroot, native_web_profile = prepare_offline_webroot(runtime / "jellyfin-web", data)
        exe = runtime_program(runtime, "jellyfin")
        command = [str(exe if exe.is_file() else shutil.which("dotnet") or "dotnet")]
        if not exe.is_file(): command.append(str(runtime / "jellyfin.dll"))
        command += ["--datadir", str(data), "--configdir", str(config), "--cachedir", str(data / "cache"), "--logdir", str(data / "log"), "--webdir", str(webroot)]
        ffmpeg = runtime_program(runtime, "ffmpeg")
        if ffmpeg.is_file():
            command += ["--ffmpeg", str(ffmpeg)]
        native_posix_settings = os.name != "nt" and args.browser_entry == "settings-crash-native.js"
        if native_posix_settings:
            recorder = Path(__file__).resolve().with_name("settings_posix_crash_observer.py")
            command = [sys.executable, str(recorder), "--launch-owned-server", str(data), str(runtime), *command]
        # proves: VF-0314
        dead_proxy = "http://127.0.0.1:9"
        env = dict(os.environ, HTTP_PROXY=dead_proxy, HTTPS_PROXY=dead_proxy, ALL_PROXY=dead_proxy,
                   http_proxy=dead_proxy, https_proxy=dead_proxy, all_proxy=dead_proxy,
                   NO_PROXY="127.0.0.1,localhost,::1", no_proxy="127.0.0.1,localhost,::1")
        env.update(PYTHONIOENCODING="utf-8", PYTHONUTF8="1")
        env["VELVETFIN_TEST_PROVIDER_CONFIG"] = str(provider_config)
        env["VELVETFIN_TEST_PROVIDER_BASE"] = f"http://127.0.0.1:{port}" + args.base_url
        env["VELVETFIN_TEST_PROVIDER_CALLS"] = str(data / "provider-calls.jsonl")
        env["VELVETFIN_TEST_PROVIDER_IMAGE"] = str(next(library.glob("Movies/*/logo.png"), ""))
        log = open(data / "stdout.log", "w", encoding="utf-8")
        process = subprocess.Popen(command, cwd=runtime, env=env, stdout=log, stderr=subprocess.STDOUT,
                                   creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
        sampler = OfflineSampler([process])
        sampler.start()
        base = f"http://127.0.0.1:{port}" + args.base_url
        healthy = wait_healthy(base, process)
        time.sleep(.25)
        if sampler.reason: healthy = False
        summary = {"runtime": str(runtime), "runtimeVersion": runtime_version,
                   "pluginVersion": plugin_version, "pluginSource": str(Path(args.plugin).resolve()),
                   "pluginZipSha256": json.loads((data / "plugin-inputs.json").read_text(encoding="utf-8"))[0]["zipSha256"] if (data / "plugin-inputs.json").is_file() else None,
                   "pluginDllSha256": None if args.stock_control else hashlib.sha256((data / "plugins" / f"Velvetfin_{plugin_version}" / "Jellyfin.Plugin.Velvetfin.dll").read_bytes()).hexdigest(),
                   "runDirectory": str(data), "port": port, "scenario": args.scenario,
                   "healthy": healthy, "tier": generated, "pid": process.pid}
        summary["listenerOwnership"] = owned_listener(port, process) if healthy else {"passed": False}
        summary["baseUrl"] = args.base_url
        summary["nativeWebProfile"] = native_web_profile
        sys.path.insert(0, str(ROOT / "tools"))
        from release_evidence import identity
        summary["identity"] = identity(ROOT, Path(args.plugin).resolve() if Path(args.plugin).is_file() else None)
        summary["workspaceIdentityAtLaunch"] = dict(summary["identity"])
        seal_path = Path(args.plugin).resolve().parent / "candidate-verification.json"
        seal = json.loads(seal_path.read_text(encoding="utf-8")) if seal_path.is_file() else {}
        sealed_identity = seal.get("identity", {}) if seal.get("passed") is True and seal.get("identity", {}).get("zipSha256") == summary["pluginZipSha256"] else {}
        summary["sealedCandidateIdentity"] = sealed_identity
        summary["releaseEligible"] = (not args.stock_control and summary["pluginDllSha256"] == summary["identity"]["dllSha256"]
                                      and summary["pluginVersion"] == summary["identity"]["version"]
                                      and summary["pluginZipSha256"] == summary["identity"].get("zipSha256")
                                      and all(sealed_identity.get(key) == summary["identity"].get(key) for key in ["version", "sourceSha256", "dllSha256", "zipSha256"]))
        summary["identity"]["dllSha256"] = summary["pluginDllSha256"]
        summary["identity"]["version"] = plugin_version
        if summary["pluginZipSha256"]: summary["identity"]["zipSha256"] = summary["pluginZipSha256"]
        summary["identity"]["sourceSha256"] = sealed_identity.get("sourceSha256")
        summary["evidenceUse"] = "current-release" if summary["releaseEligible"] else "diagnostic-only: installed ZIP/DLL/source does not match the current sealed candidate"
        if args.soak_hours and not summary["releaseEligible"]: raise RuntimeError("eight-hour soak requires the current Release DLL/version inside the exact ZIP")
        (data / "run-summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        if sampler.reason: healthy = False
        print(json.dumps(summary, indent=2, ensure_ascii=False))
        if not healthy:
            print("GAP/FAIL: Jellyfin did not reach Healthy; see run log", file=sys.stderr); return 1
        try:
            setup_api = RigApi(base)
            shared_folder = shared_controls["sharedId"].parent.parent if shared_controls else None
            users = setup_server(setup_api, library, generated["itemCount"], data / "people.json", scan_timeout=args.scan_timeout_seconds, scan_stall_seconds=args.scan_stall_seconds,
                                 fault_shared_folder=shared_folder)
            if shared_controls:
                summary["faultSharedMembership"] = fault_shared_membership(setup_api, users["shared-device-a"], shared_controls)
                (data / "run-summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            if sampler.reason:
                raise RuntimeError(f"offline sampler failed during server setup: {sampler.reason}")
            summary["seededPeople"] = len(users)
            summary["libraryScan"] = "complete"
            def restart_with_settings(target: Path, repaired: bytes) -> dict:
                nonlocal process
                previous_pid = process.pid
                process.terminate()
                try: process.wait(timeout=12)
                except subprocess.TimeoutExpired: process.kill(); process.wait(timeout=5)
                target.write_bytes(repaired)
                process = subprocess.Popen(command, cwd=runtime, env=env, stdout=log, stderr=subprocess.STDOUT,
                                           creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
                sampler.add_pid(process)
                summary.setdefault("restartedPids", []).append(process.pid)
                if not wait_healthy(base, process) or not owned_listener(port, process)["passed"]:
                    raise RuntimeError("Owned Jellyfin did not restart after the settings repair")
                return {"previousPid": previous_pid, "repairedPid": process.pid}

            if not args.stock_control:
                if args.scenario == SETTINGS_LINK_SCENARIO and os.name != "nt":
                    from rig.settings_posix_crash_observer import retain_host
                    proc = Path(f"/proc/{process.pid}")
                    retain_host(data, os.environ.get("VELVETFIN_NATIVE_SETTINGS_PLATFORM", "linux"), proc)
                    (data / "settings-link-process.stat").write_bytes((proc / "stat").read_bytes())
                summary["recovery"] = verify(data, recovery_seed, setup_api, restart_with_settings=restart_with_settings)
                if not summary["recovery"]["passed"]: raise RuntimeError("real install/recovery scenario failed: " + str(summary["recovery"]["failures"]))
            if args.proxy:
                from proxy_lane import execute
                def restart_proxy_server() -> None:
                    nonlocal process
                    process.terminate()
                    try: process.wait(timeout=12)
                    except subprocess.TimeoutExpired: process.kill(); process.wait(timeout=5)
                    process = subprocess.Popen(command, cwd=runtime, env=env, stdout=log, stderr=subprocess.STDOUT,
                                               creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
                    sampler.add_pid(process)
                    summary.setdefault("restartedPids", []).append(process.pid)
                    deadline = time.monotonic() + 60
                    import ssl
                    while process.poll() is None and time.monotonic() < deadline:
                        try:
                            with urllib.request.urlopen(f"https://127.0.0.1:{port + 1}" + args.base_url + "/health", context=ssl._create_unverified_context(), timeout=3) as response:
                                if response.status == 200 and b"Healthy" in response.read() and owned_listener(port + 1, process)["passed"]: return
                        except (OSError, urllib.error.URLError): pass
                        time.sleep(.25)
                    raise RuntimeError("TLS Jellyfin did not recover after configuration restart")
                proxy_result = execute(base, port, data, certificate, restart_proxy_server, sampler.add_pid)
                summary["proxy"] = proxy_result
                if not proxy_result["passed"]: raise RuntimeError("real Caddy/native HTTPS proxy lane failed")
            if args.server_performance:
                if args.proxy or args.stock_control: raise RuntimeError("server performance requires this run's exact installed plugin and ordinary HTTP listener")
                if args.measurement_gate:
                    from measurement_gate import wait_for_measurement
                    summary["measurementGate"] = wait_for_measurement(args.measurement_gate, ROOT, data, summary, process, timeout=args.measurement_gate_timeout)
                from server_performance import ProcessSampler
                server_performance_sampler = ProcessSampler(process, data)
                server_performance_sampler.start()
            if args.journeys or args.program or args.browser_entry or args.stock_general:
                node = shutil.which("node")
                chrome = Path(args.chrome)
                if not node:
                    raise RuntimeError("browser journey lane unavailable: Node.js missing")
                journey_out = data / "journeys"; journey_out.mkdir()
                pid_file = data / "browser.pid"
                runner_dir = args.runner_dir or ROOT / "plugin/tools/rig/e2e"
                runner_name = "stock.js" if args.stock_control else "soak-cli.js" if args.soak_hours else "program.js" if args.program else "run.js"
                if args.browser_entry:
                    requested_entry = Path(args.browser_entry)
                    if requested_entry.name != args.browser_entry or requested_entry.suffix != ".js" or not (runner_dir / requested_entry).is_file(): raise RuntimeError("browser entry must be an existing JavaScript filename inside the runner directory")
                    runner_name = args.browser_entry
                journey_command = [node, str(runner_dir / runner_name), "--base", base + "/",
                    "--user", users["adult-new"]["Name"], "--password", users["adult-new"]["Password"],
                    "--second-user", users["shared-device-b"]["Name"], "--second-password", users["shared-device-b"]["Password"],
                    "--restricted-user", users["one-library"]["Name"], "--restricted-password", users["one-library"]["Password"],
                    "--journeys", args.journeys, "--output", str(journey_out), "--chrome", str(chrome), "--pid-file", str(pid_file),
                    "--engine", args.engine, "--layout", args.layout, "--people", str(data / "people.json"), "--seeds", str(args.seeds), "--seed-start", str(args.seed_start),
                    "--soak-hours", str(args.soak_hours), "--identity-file", str(data / "run-summary.json"),
                    "--stock-iterations", str(args.stock_iterations), "--stock-idle-seconds", str(args.stock_idle_seconds), "--repetitions", str(args.repetitions), "--lane", args.lane]
                if args.stock_general: journey_command.append("--stock-general")
                if args.matrix: journey_command.append("--matrix")
                if args.f01_soak: journey_command.extend(["--f01-soak", "true"])
                journey_log = open(data / "journey-run.log", "w", encoding="utf-8")
                journey_env = {**env, "VELVETFIN_RIG_RUN": str(data), "CHROME_PATH": str(chrome), "VELVETFIN_RUNTIME_VERSION": summary["runtimeVersion"]}
                if native_posix_settings:
                    journey_env.setdefault("PYTHON", sys.executable)
                journey_env.setdefault("VELVETFIN_RIG_RUNTIME_REGISTRY", str(Path(__file__).resolve().with_name("runtime-registry.json")))
                journey_proc = subprocess.Popen(journey_command, cwd=ROOT, env=journey_env,
                                                stdout=journey_log, stderr=subprocess.STDOUT,
                                                creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
                sampler.add_pid(journey_proc)
                (data / "journey.pid").write_text(str(journey_proc.pid), encoding="ascii")
                last_control = ""
                while journey_proc.poll() is None:
                    if process.poll() is not None: raise RuntimeError("Owned Jellyfin process exited while the browser lane was active: " + str(process.returncode))
                    control_path = data / "control-request.json"
                    if control_path.is_file():
                        try:
                            control_request_bytes = control_path.read_bytes()
                            control_request = json.loads(control_request_bytes)
                        except (OSError, ValueError): control_request = {}
                        nonce = str(control_request.get("nonce", ""))
                        if nonce and nonce != last_control:
                            last_control = nonce
                            control_response = {"nonce": nonce, "action": control_request.get("action"), "passed": False, "requestObservedAt": time.time_ns() // 1000000}
                            control_event = None
                            try:
                                if str(uuid.UUID(nonce)) != nonce: raise RuntimeError("invalid owned control nonce")
                                control_event = data / "control-events" / nonce
                                control_event.parent.mkdir(parents=True, exist_ok=True)
                                control_event.with_name(nonce + "-request.json").write_bytes(control_request_bytes)
                                def owned_process_identity(child, exited=False, capture_stat=None):
                                    if os.name != "nt":
                                        if exited:
                                            if child.poll() is None:
                                                raise RuntimeError("old owned process has no native exit proof")
                                            return {**control_response["oldProcess"], "returncode": child.returncode}
                                        from rig.settings_posix_journal_evidence import process_birth
                                        raw_stat = Path(f"/proc/{child.pid}/stat").read_bytes()
                                        pid, started = process_birth(raw_stat.decode("utf-8"))
                                        if pid != child.pid:
                                            raise RuntimeError("Linux process identity does not match the owned child")
                                        if capture_stat is not None:
                                            capture_stat.write_bytes(raw_stat)
                                        return {"pid": pid, "startTicks": started}
                                    import ctypes
                                    from ctypes import wintypes
                                    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
                                    kernel.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
                                    created, ended, kernel_time, user_time = (wintypes.FILETIME() for _ in range(4))
                                    if not kernel.GetProcessTimes(int(child._handle), ctypes.byref(created), ctypes.byref(ended), ctypes.byref(kernel_time), ctypes.byref(user_time)): raise ctypes.WinError(ctypes.get_last_error())
                                    ticks = lambda value: (value.dwHighDateTime << 32) | value.dwLowDateTime
                                    creation = ticks(created)
                                    result = {"pid": child.pid, "creationFileTime": str(creation), "startEpochMs": (creation - 116444736000000000) // 10000}
                                    if exited:
                                        if child.poll() is None or not ticks(ended): raise RuntimeError("old owned process has no native exit proof")
                                        result.update(exited=True, exitCode=child.returncode, exitedAt=(ticks(ended) - 116444736000000000) // 10000, observedExitedAt=time.time_ns() // 1000000)
                                    return result
                                action = control_request["action"]
                                if action not in ("restart", "load-baseline", "upgrade"): raise RuntimeError("unknown owned-server control action")
                                candidate_folder = data / "plugins" / f"Velvetfin_{plugin_version}"
                                saved_candidate = data / "inactive-candidate"
                                if not candidate_folder.resolve().is_relative_to(data.resolve()) or not saved_candidate.resolve().is_relative_to(data.resolve()): raise RuntimeError("owned plugin path escaped run directory")
                                candidate_dll = candidate_folder / "Jellyfin.Plugin.Velvetfin.dll"
                                control_response["dll"] = {"expectedSha256": summary["pluginDllSha256"], "beforeSha256": hashlib.sha256(candidate_dll.read_bytes()).hexdigest() if candidate_dll.is_file() else None}
                                if action == "upgrade":
                                    from legacy_archive import resolve_baseline_zip
                                    baseline_zip = resolve_baseline_zip(ROOT)
                                    baseline_folder, _, _ = plugin_file_data(baseline_zip)
                                    baseline_dll = data / "plugins" / baseline_folder / "Jellyfin.Plugin.Velvetfin.dll"
                                    staged_dll = data / "inactive-candidate/Jellyfin.Plugin.Velvetfin.dll"
                                    baseline_bytes = baseline_zip.read_bytes()
                                    with zipfile.ZipFile(io.BytesIO(baseline_bytes)) as archive:
                                        names = [name for name in archive.namelist() if name.endswith('/Jellyfin.Plugin.Velvetfin.dll')]
                                        if len(names) != 1: raise RuntimeError("baseline archive must contain exactly one DLL")
                                        baseline_expected = hashlib.sha256(archive.read(names[0])).hexdigest()
                                    baseline_actual = hashlib.sha256(baseline_dll.read_bytes()).hexdigest()
                                    candidate_staged = hashlib.sha256(staged_dll.read_bytes()).hexdigest()
                                    if baseline_actual != baseline_expected or candidate_staged != summary["pluginDllSha256"]: raise RuntimeError("upgrade DLL provenance differs from exact baseline or candidate")
                                    archive_name = nonce + '-baseline.zip'
                                    (data / 'control-events' / archive_name).write_bytes(baseline_bytes)
                                    control_response['upgradeDll'] = {'baselineArchive': 'control-events/' + archive_name, 'baselineZipSha256': hashlib.sha256(baseline_bytes).hexdigest(), 'baselineDllSha256': baseline_actual, 'stagedCandidateSha256': candidate_staged}
                                    catalog_install = install_catalog_upgrade(setup_api, Path(args.plugin).resolve(), candidate_dll,
                                                                             plugin_version, summary['pluginZipSha256'], candidate_staged,
                                                                             baseline_dll=baseline_dll, server_log=data/'stdout.log')
                                    if catalog_install is not None:
                                        control_response['catalogInstall'] = catalog_install
                                control_response["oldProcess"] = owned_process_identity(process)
                                control_response["stopRequestedAt"] = time.time_ns() // 1000000
                                native_settings_restart = stop_owned_for_restart(data, nonce, action, process, control_response, control_event)
                                control_response["oldProcess"] = owned_process_identity(process, exited=True)
                                if action == "load-baseline":
                                    if saved_candidate.exists(): raise RuntimeError("baseline already loaded")
                                    shutil.move(str(candidate_folder), str(saved_candidate))
                                    from legacy_archive import resolve_baseline_zip
                                    baseline_source = resolve_baseline_zip(ROOT)
                                    baseline_folder, _, baseline_meta = plugin_file_data(baseline_source)
                                    baseline_version = prepare_plugin(data, baseline_source)
                                    if baseline_version != json.loads(baseline_meta)['version']: raise RuntimeError("baseline archive version mismatch")
                                    baseline_installed = data / 'plugins' / baseline_folder / 'Jellyfin.Plugin.Velvetfin.dll'
                                    control_response['baselineInstall'] = {'version': baseline_version, 'zipSha256': hashlib.sha256(baseline_source.read_bytes()).hexdigest(), 'installedDllSha256': hashlib.sha256(baseline_installed.read_bytes()).hexdigest()}
                                elif action == "upgrade" and 'catalogInstall' not in control_response:
                                    from legacy_archive import resolve_baseline_zip
                                    baseline_folder, _, _ = plugin_file_data(resolve_baseline_zip(ROOT))
                                    baseline = data / "plugins" / baseline_folder
                                    if not baseline.resolve().is_relative_to(data.resolve()): raise RuntimeError("baseline path escaped run directory")
                                    if not saved_candidate.is_dir() or not baseline.is_dir(): raise RuntimeError("no owned baseline is installed")
                                    shutil.rmtree(baseline)
                                    shutil.move(str(saved_candidate), str(candidate_folder))
                                process = subprocess.Popen(command, cwd=runtime, env=env, stdout=log, stderr=subprocess.STDOUT,
                                                           creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
                                sampler.add_pid(process)
                                capture_stat = control_event.with_name(nonce + "-replacement.stat") if native_settings_restart and os.name != "nt" else None
                                control_response["newProcess"] = owned_process_identity(process, capture_stat=capture_stat)
                                summary.setdefault("restartedPids", []).append(process.pid)
                                if not wait_healthy(base, process, timeout=60): raise RuntimeError("owned Jellyfin restart failed")
                                control_response["healthyAt"] = time.time_ns() // 1000000
                                control_response["listenerOwnership"] = owned_listener(port, process)
                                if not control_response["listenerOwnership"]["passed"]: raise RuntimeError("replacement listener is not owned by the replacement process")
                                control_response["dll"]["restoredSha256"] = hashlib.sha256(candidate_dll.read_bytes()).hexdigest() if candidate_dll.is_file() else None
                                if 'catalogInstall' in control_response:
                                    active = [row for row in _require(setup_api, 'GET', '/Plugins')
                                              if row.get('Id') in GUID_FORMS and row.get('Status') == 'Active']
                                    if (len(active) != 1 or active[0].get('Name') != 'Velvetfin'
                                            or active[0].get('Version') != plugin_version
                                            or control_response['dll']['restoredSha256'] != candidate_staged):
                                        raise RuntimeError('Native catalog upgrade did not start the exact active candidate')
                                    control_response['catalogInstall']['activePlugin'] = active[0]
                                    if saved_candidate.resolve() != data.resolve() / 'inactive-candidate':
                                        raise RuntimeError('Catalog upgrade staging path has changed')
                                    shutil.rmtree(saved_candidate)
                                control_response.update({"passed": True, "pid": process.pid})
                            except Exception as control_error: control_response["error"] = str(control_error)
                            control_response["completedAt"] = time.time_ns() // 1000000
                            control_response_bytes = (json.dumps(control_response, indent=2) + "\n").encode("utf-8")
                            if control_event is not None: control_event.with_name(nonce + "-response.json").write_bytes(control_response_bytes)
                            (data / "control-response.json").write_bytes(control_response_bytes)
                    # The long-lived Node root owns every browser descendant.
                    # Re-registering completed browser PIDs would risk PID reuse.
                    if sampler.reason:
                        journey_proc.terminate()
                        raise RuntimeError(f"offline sampler failed during browser journeys: {sampler.reason}")
                    time.sleep(.1)
                journey_log.close()
                summary["journeysExitCode"] = journey_proc.returncode
                if journey_proc.returncode:
                    raise RuntimeError(f"real-browser journeys failed with exit {journey_proc.returncode}: {(data / 'journey-run.log').read_text(encoding='utf-8', errors='replace')[-2000:]}")
            if args.server_performance:
                server_performance_sampler.stop()
                def restart_performance_mode(mode):
                    nonlocal process
                    if mode not in ("stock", "plugin"): raise RuntimeError("unknown owned performance mode")
                    folder = data / "plugins" / f"Velvetfin_{plugin_version}"
                    inactive = data / "inactive-server-performance-plugin"
                    if not folder.resolve().is_relative_to(data.resolve()) or not inactive.resolve().is_relative_to(data.resolve()): raise RuntimeError("performance plugin path escaped its owned run")
                    process.terminate()
                    try: process.wait(timeout=12)
                    except subprocess.TimeoutExpired: process.kill(); process.wait(timeout=5)
                    if mode == "stock":
                        if inactive.exists() or not folder.is_dir(): raise RuntimeError("performance plugin staging state is invalid")
                        if hashlib.sha256((folder / "Jellyfin.Plugin.Velvetfin.dll").read_bytes()).hexdigest() != summary["pluginDllSha256"]: raise RuntimeError("installed performance DLL bytes changed")
                        shutil.move(str(folder), str(inactive))
                    elif inactive.is_dir():
                        if folder.exists(): raise RuntimeError("plugin restore destination already exists")
                        shutil.move(str(inactive), str(folder))
                    if mode == "plugin" and (not folder.is_dir() or hashlib.sha256((folder / "Jellyfin.Plugin.Velvetfin.dll").read_bytes()).hexdigest() != summary["pluginDllSha256"]): raise RuntimeError("exact performance DLL was not restored")
                    process = subprocess.Popen(command, cwd=runtime, env=env, stdout=log, stderr=subprocess.STDOUT, creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
                    sampler.add_pid(process)
                    summary.setdefault("restartedPids", []).append(process.pid)
                    if not wait_healthy(base, process, timeout=90): raise RuntimeError("owned performance restart failed health/listener ownership")
                    return process
                from server_performance import execute
                summary["serverPerformance"] = execute(data, setup_api, summary, server_performance_sampler, restart_performance_mode)
                if not summary["serverPerformance"].get("passed"): raise RuntimeError("actual backend performance checks failed")
            (data / "run-summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        except Exception as exc:
            summary["setupFailure"] = str(exc)
            (data / "run-summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            print(f"FAIL: {exc}", file=sys.stderr)
            return 1
        print(f"Rig ready with {len(users)} seeded people, {generated['titleCount']} titles, and {generated['itemCount']} scanned items.")
        return 0
    except BaseException:
        run_failed = True
        raise
    finally:
        if server_performance_sampler:
            try: server_performance_sampler.stop()
            except Exception: pass
        if journey_proc and journey_proc.poll() is None:
            if os.name == "nt": subprocess.run(["taskkill", "/F", "/T", "/PID", str(journey_proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            else: journey_proc.terminate()
            try: journey_proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                if os.name == "nt": subprocess.run(["taskkill", "/F", "/T", "/PID", str(journey_proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                else: journey_proc.kill()
                journey_proc.wait(timeout=5)
        if sampler and data.exists():
            sampler.stop()
            if not sampler.reason and process and process.poll() is None:
                try: sampler.sample_once()
                except RuntimeError as exc: sampler.reason = str(exc)
        if process and process.poll() is None:
            process.terminate()
            try: process.wait(timeout=12)
            except subprocess.TimeoutExpired: process.kill(); process.wait(timeout=5)
        if log is not None:
            log.close()
        if sampler and data.exists():
            sampler.receipt(data / "offline-receipt.json")
            if sampler.reason or sampler.sample_count == 0:
                offline_failed = True
                shutil.copy2(data / "offline-receipt.json", receipt_dir / "offline-receipt.json")
                summary_path = data / "run-summary.json"
                if summary_path.is_file():
                    summary_data = json.loads(summary_path.read_text(encoding="utf-8"))
                    summary_data["offlineVerification"] = {"passed": False, "failure": sampler.reason or "no network samples"}
                    summary_path.write_text(json.dumps(summary_data, indent=2) + "\n", encoding="utf-8")
            else:
                summary_path = data / "run-summary.json"
                if summary_path.is_file():
                    summary_data = json.loads(summary_path.read_text(encoding="utf-8"))
                    summary_data["offlineVerification"] = {"passed": True, "sampleCount": sampler.sample_count, "externalConnections": 0}
                    summary_path.write_text(json.dumps(summary_data, indent=2) + "\n", encoding="utf-8")
        if data.exists():
            logging_proof=data/'native-logging-verification.json'
            if logging_proof.is_file():
                from native_logging import verify as verify_native_logging
                profile=json.loads(logging_proof.read_text(encoding='utf-8'));profile['finalVerification']=verify_native_logging(profile)
                logging_proof.write_text(json.dumps(profile,indent=2)+'\n',encoding='utf-8',newline='\n')
                if not profile['finalVerification']['passed']:server_log_failed=True
            web_receipt = data / "offline-webroot.json"
            if web_receipt.is_file():
                try:
                    from offline_webroot import verify_offline_webroot
                    profile = json.loads(web_receipt.read_text(encoding="utf-8"))
                    profile["finalVerification"] = verify_offline_webroot(profile)
                    webroot_failed = not profile["finalVerification"]["passed"]
                    web_receipt.write_text(json.dumps(profile, indent=2) + "\n", encoding="utf-8", newline="\n")
                except (OSError,ValueError,KeyError,TypeError) as error:
                    webroot_failed = True
                    (data / "offline-webroot-failure.json").write_text(json.dumps({"passed":False,"error":str(error)})+"\n",encoding="utf-8",newline="\n")
                summary_path = data / "run-summary.json"
                if summary_path.is_file():
                    summary_data = json.loads(summary_path.read_text(encoding="utf-8"))
                    summary_data["nativeWebProfileFinalVerification"] = {"passed":not webroot_failed,"receipt":"offline-webroot.json"}
                    if webroot_failed:summary_data["releaseEligible"] = False
                    summary_path.write_text(json.dumps(summary_data,indent=2)+"\n",encoding="utf-8",newline="\n")
            from server_log import retain as retain_server_log
            server_log_proof = retain_server_log(data, args.scenario)
            server_log_failed = server_log_failed or not server_log_proof["passed"]
            summary_path = data / "run-summary.json"
            if summary_path.is_file():
                summary_data = json.loads(summary_path.read_text(encoding="utf-8"))
                proof_path = data / "server-log-verification.json"
                summary_data["serverLogVerification"] = {"passed": not server_log_failed, "receipt": proof_path.name,
                                                         "sha256": hashlib.sha256(proof_path.read_bytes()).hexdigest()}
                if server_log_failed: summary_data["releaseEligible"] = False
                summary_path.write_text(json.dumps(summary_data, indent=2) + "\n", encoding="utf-8", newline="\n")
            for name in ("run-summary.json", "people.json", "offline-receipt.json", "offline-webroot.json", "offline-webroot-original-config.json", "offline-webroot-failure.json", "journey-run.log", "stdout.log", "proxy-receipt.json", "caddy.log", "recovery-receipt.json", "recovery-before.json", "plugin-inputs.json", "fixture-profile.json", "fixture-cache-verification.json", "source-fixture-manifest.json", "library-scan-progress.json", "library-scan-progress.jsonl", "library-scan-status.json", "measurement-gate.json", "measurement-ready.json", "measurement-host-signal.json", "server-performance-receipt.json", "server-process-samples.jsonl", "server-logo-process-samples.jsonl", "provider-calls.jsonl"):
                source = data / name
                if source.is_file(): shutil.copy2(source, receipt_dir / name)
            if (data / "server-log-verification.json").is_file(): shutil.copy2(data / "server-log-verification.json", receipt_dir / "server-log-verification.json")
            for name in ['native-logging-original.json','native-logging-config.json','native-logging-verification.json']:
                if (data/name).is_file():shutil.copy2(data/name,receipt_dir/name)
            if (data / "offline-provider-options.json").is_file(): shutil.copy2(data / "offline-provider-options.json", receipt_dir / "offline-provider-options.json")
            if (data / "offline-provider-verification.json").is_file(): shutil.copy2(data / "offline-provider-verification.json", receipt_dir / "offline-provider-verification.json")
            control_source = data / "control-events"
            if control_source.is_dir(): shutil.copytree(control_source, receipt_dir / "control-events", dirs_exist_ok=True)
            for control_name in ("control-request.json", "control-response.json"):
                if (data / control_name).is_file(): shutil.copy2(data / control_name, receipt_dir / control_name)
            artifact_source = data / "artifact-checks"
            if artifact_source.is_dir(): shutil.copytree(artifact_source, receipt_dir / "artifact-checks", dirs_exist_ok=True)
            journey_source = data / "journeys"
            if journey_source.is_dir(): shutil.copytree(journey_source, receipt_dir / "journeys", dirs_exist_ok=True)
        if not args.keep and data.exists():
            shutil.rmtree(data, ignore_errors=True)
        for handle in port_reservations: handle.close()
        # Preserve the primary run error. The retained receipts still show secondary failures.
        if not run_failed and offline_failed:
            raise SystemExit("offline sampler did not prove a loopback-only run; see offline-receipt.json")
        if not run_failed and webroot_failed:
            raise SystemExit("native offline webroot or shared runtime bytes changed; see offline-webroot.json")
        if not run_failed and server_log_failed:
            raise SystemExit("unexpected Velvetfin warning/error or unreadable native server log; see server-log-verification.json")


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    raise SystemExit(main())
