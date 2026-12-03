"""Cross-check retained native journal/syscall evidence; never release approval.

The current schema also verifies a post-restart settings write. Schema 2
receipts retain their original recovery proof.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import ipaddress
import json
from pathlib import Path
import re
import sys
import uuid
import xml.etree.ElementTree as ET
from zipfile import BadZipFile

if __package__:
    from .server_log import scan as scan_server_log
else:
    from server_log import scan as scan_server_log

ROOT = Path(__file__).resolve().parents[2]
CANDIDATE_FIELDS = ('version', 'sourceSha256', 'dllSha256', 'zipSha256')
NATIVE_BOUNDARIES = ('prepared', 'truncated', 'written-unflushed', 'flushed')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


class NativeRunInputs:
    """Record the exact bytes read by a single native replay."""

    def __init__(self, root):
        self.root = Path(root).resolve()
        self.hashes = {}

    def __call__(self, path):
        resolved = path.resolve(strict=True)
        require(path.is_relative_to(self.root) and resolved.is_relative_to(self.root),
                'Evidence file is outside the retained native run')
        require(path == resolved, 'Evidence file uses an indirect native run path')
        data = resolved.read_bytes()
        relative = resolved.relative_to(self.root).as_posix()
        digest = sha(data)
        require(self.hashes.setdefault(relative, digest) == digest, 'Evidence changed during native replay: ' + relative)
        return data


def verify_debugger_command(command, pid, output):
    require(isinstance(command, list) and len(command) == 7
            and command[1:4] == ['-pd', '-sins', '-y']
            and Path(command[4]).resolve() == Path(output).resolve() / 'empty-symbols'
            and command[5:] == ['-p', str(pid)],
            'Native debugger launch omitted detach-on-session-end, local-only symbols, or exact owned PID')


def verify_boundary_proof(observer, transcript, nonce):
    """Require native transcript observations, independently of equal XML bytes."""
    command_error = re.compile(r"syntax error|could(?:n't| not) resolve|no runnable debuggees|memory access error|"
                               r"unable to (?:read|insert breakpoint|add breakpoint)|couldn't insert breakpoint|"
                               r"invalid register|invalid command|command is not valid|bad register", re.I)
    require(not command_error.search(transcript), 'Native debugger transcript contains a command error')
    # Preserve the raw artifact/hash; normalize only the actual user-mode CDB
    # prompt that can precede .printf output when stdin is piped.
    prompt = re.compile(r'^[ \t]*(?:[0-9]+:[0-9a-fA-F]+>[ \t]*)+')
    transcript = ''.join(prompt.sub('', line, count=1) for line in transcript.splitlines(keepends=True))
    boundary = observer['boundary']
    kind = {'prepared': 'SET', 'truncated': 'WRITE', 'written-unflushed': 'FLUSH', 'flushed': 'FLUSH'}[boundary]
    entry = observer['boundaryEntry']
    entries = re.findall(r'^VF_BOUNDARY_ENTRY ([0-9a-f-]+) ([a-z-]+) ([A-Z]+) '
                         r'([0-9a-f]+) ([0-9a-f]+) ([0-9a-f]+) ([0-9a-f]+)\s*$', transcript, re.M)
    returns = re.findall(r'^VF_BOUNDARY_RETURN ([0-9a-f-]+) ([0-9a-f]+) ([0-9a-f]+) ([0-9a-f]+)\s*$', transcript, re.M)
    markers = re.findall(r'^VF_BOUNDARY_[^\r\n]*', transcript, re.M)
    require(len(entries) == 1 and entry['nonce'] == nonce and entry['boundary'] == boundary
            and entry['syscall'] == kind and entries[0][:3] == (nonce, boundary, kind)
            and tuple(int(value, 16) for value in entries[0][3:])
            == (entry['threadId'], entry['instructionPointer'], entry['returnAddress'], entry['remoteHandle'])
            and all(entry[field] > 0 for field in ('threadId', 'instructionPointer', 'returnAddress', 'remoteHandle')),
            'Native boundary entry is missing, unmatched, or relabeled')
    calls = observer.get('targetCalls', [])
    require(calls and calls[-1]['kind'] == kind and calls[-1]['at'] <= observer['observedAt']
            and (boundary != 'prepared' or calls[-1]['informationClass'] == 20),
            'Native target-call history does not establish the selected boundary')
    if boundary == 'flushed':
        returned = observer.get('boundaryReturn', {})
        require(len(returns) == 1 and len(markers) == 2 and returned.get('nonce') == nonce
                and returns[0][0] == nonce
                and tuple(int(value, 16) for value in returns[0][1:])
                == (returned.get('threadId'), returned.get('instructionPointer'), returned.get('ntstatus'))
                and returned.get('threadId') == entry['threadId']
                and returned.get('instructionPointer') == entry['returnAddress']
                and returned.get('ntstatus') == observer.get('flushNtstatus') == 0,
                'Flushed proof requires the same native thread returning to its captured caller with STATUS_SUCCESS')
    else:
        require(not returns and len(markers) == 1 and 'boundaryReturn' not in observer and 'flushNtstatus' not in observer,
                'Before-syscall proof contains an unmatched native return/status observation')


def verify_retry(root, result, target, intended, recovered, interrupted_request, *, read_bytes=Path.read_bytes):
    retry = result['retry']
    request = read_bytes(root / 'settings-crash-retry-request.json')
    readback = read_bytes(root / 'settings-crash-retry-readback.json')
    final = read_bytes(root / 'settings-crash-retry-final.xml')
    expected = json.loads(interrupted_request)
    expected_file = intended
    if result['boundary'] in ('written-unflushed', 'flushed'):
        expected.update(HeroTag='native-crash-follow-up', AccentColor='#654321')
        expected_file = intended.replace(b'<HeroTag>native-crash-intended</HeroTag>', b'<HeroTag>native-crash-follow-up</HeroTag>', 1)
        expected_file = expected_file.replace(b'<AccentColor>#abcdef</AccentColor>', b'<AccentColor>#654321</AccentColor>', 1)
    else:
        require(request == interrupted_request, 'Rollback must retry the original request bytes')
    require(result['control']['completedAt'] <= retry['sentAt'] <= retry['responseAt'] <= retry['readbackAt']
            and type(retry['postStatus']) is int and 200 <= retry['postStatus'] < 300 and retry['readbackStatus'] == 200,
            'Native retry did not send a successful write and readback after restart')
    require(retry['payloadSha256'] == sha(request) and retry['readbackSha256'] == sha(readback)
            and json.loads(request) == json.loads(readback) == expected,
            'Retry request or server readback differs from the expected configuration')
    require(final != recovered and final == expected_file and read_bytes(target) == final
            and retry['finalSha256'] == sha(final) and retry['finalBytes'] == len(final)
            and retry['journalRemoved'] is True and not Path(str(target) + '.save-journal').exists(),
            'Native retry did not persist the exact expected settings and clear its journal')
    return sha(final)


def candidate_binding(archive):
    sys.path.insert(0, str(ROOT / 'tools'))
    from discovery_evidence import archive_identity
    from release_evidence import identity

    archive = Path(archive).resolve()
    package = archive_identity(archive)
    workspace = identity(ROOT, include_tests=False)
    require(package['version'] == workspace['version'] and package['dllSha256'] == workspace['dllSha256'],
            'Candidate ZIP differs from the current Release assembly')
    exact = {**package, 'sourceSha256': workspace['sourceSha256']}
    seal = json.loads(archive.with_name('candidate-verification.json').read_text(encoding='utf-8'))
    require(seal.get('passed') is True
            and all(seal.get('identity', {}).get(key) == exact[key] for key in CANDIDATE_FIELDS),
            'Candidate ZIP and current source differ from the verified seal')
    return {'identity': exact,
            'producerSha256': sha((ROOT / 'plugin/tools/rig/e2e/settings-crash-native.js').read_bytes()),
            'observerSha256': sha((ROOT / 'tools/rig/settings_native_crash_observer.py').read_bytes())}


def verify_candidate_binding(result, summary, imports, expected):
    identity = expected['identity']
    require(result['schemaVersion'] == 3, 'Candidate diagnostic requires the native post-restart retry')
    require(result['sourceSha256'] == expected['producerSha256']
            and result['observerSourceSha256'] == expected['observerSha256'],
            'Retained candidate producer differs from the current journal tool')
    require(summary['releaseEligible'] is True
            and summary['pluginVersion'] == identity['version']
            and summary['pluginZipSha256'] == identity['zipSha256']
            and result['dll'] == summary['pluginDllSha256'] == identity['dllSha256']
            and all(summary[name].get(key) == identity[key]
                    for name in ('identity', 'workspaceIdentityAtLaunch', 'sealedCandidateIdentity')
                    for key in CANDIDATE_FIELDS),
            'Native run identity differs from the exact candidate ZIP, DLL or source')
    require(isinstance(imports, list) and len(imports) == 1
            and Path(imports[0]['source']).resolve() == Path(summary['pluginSource']).resolve()
            and all(imports[0].get(key) == identity[key] for key in ('zipSha256', 'dllSha256')),
            'Native installation inputs differ from the exact candidate')


def verify_native_guards(root, read_bytes, summary, processes):
    offline = json.loads(read_bytes(root / 'offline-receipt.json'))
    samples = offline['sampleCount']
    require(offline['passed'] is True and offline['failure'] is None and offline['externalConnections'] == []
            and type(samples) is int and samples > 0
            and summary['offlineVerification'] == {'passed': True, 'sampleCount': samples, 'externalConnections': 0},
            'Windows native offline sampling failed or differs from the run summary')
    for process in processes:
        pid, creation = process['pid'], process['creationFileTime']
        observed = offline['processIdentities'].get(f'{pid}:{int(creation) // 10}', {})
        require(observed.get('source') == 'owned-process-handle' and observed.get('pid') == pid
                and observed.get('handleCreationFileTime') == creation,
                'Windows native offline sampling missed an owned settings process')
    observations = offline['observations']
    require(isinstance(observations, list) and observations, 'Windows native offline observations are missing')
    for observation in observations:
        require(observation['loopback'] is True and local_address(observation['remoteAddress']),
                'Windows native offline observation includes an external address')

    verify_server_log(root, read_bytes, summary)


def local_address(value):
    address = ipaddress.ip_address(value)
    mapped = getattr(address, 'ipv4_mapped', None)
    return address.is_loopback or address.is_unspecified or (mapped is not None and mapped.is_loopback)


def verify_server_log(root, read_bytes, summary, *, scenario='fresh', native_data=None):
    log = root / 'stdout.log'
    raw_log = read_bytes(log)
    receipt = root / 'server-log-verification.json'
    raw_receipt = read_bytes(receipt)
    recomputed = scan_server_log(log, scenario=scenario, data=native_data or root)
    require(summary['serverLogVerification'] == {'passed': True, 'receipt': receipt.name, 'sha256': sha(raw_receipt)}
            and recomputed['passed'] is True and recomputed['log']['sha256'] == sha(raw_log)
            and not recomputed['controlledEvidence']
            and json.loads(raw_receipt) == recomputed,
            'Native server log fails independent replay or differs from the run summary')
    return raw_log


def inspect(root, *, expected_candidate=None):
    root = Path(root).resolve()
    inputs = NativeRunInputs(root) if expected_candidate is not None else None
    read_bytes = inputs if inputs is not None else Path.read_bytes

    def read(path):
        return json.loads(read_bytes(path).decode('utf-8'))

    result = read(root / 'settings-crash-diagnostic.json')
    summary = read(root / 'run-summary.json')
    require(result['schemaVersion'] in (2, 3) and result['diagnosticOnly'] is True
            and result['releaseEligible'] is False and result['passed'] is True,
            'Expected a complete diagnostic-only native run')
    if expected_candidate is not None:
        verify_candidate_binding(result, summary, read(root / 'plugin-inputs.json'), expected_candidate)
    verifies_retry = result['schemaVersion'] == 3
    name = result['observerDirectory']
    require(isinstance(name, str) and re.fullmatch(r'settings-native-observer-[0-9a-f-]{36}', name),
            'Invalid native observer evidence directory')
    output = root / name
    require(output.resolve().parent == root, 'Observer evidence escaped the retained run')
    observer = read(output / 'result.json')
    ready = read(output / 'ready.json')
    require(observer == result['observer'] and observer['schemaVersion'] == 1
            and observer['diagnosticOnly'] is True and observer['releaseEligible'] is False
            and observer['passed'] is True and observer['boundaryObserved'] is True
            and observer['killedWhileStopped'] is True
            and observer['debuggerReleasedBeforeExitWait'] is True and 'blocker' not in observer,
            'Native observer receipt is incomplete or differs from the parent receipt')
    boundary = result['boundary']
    require(boundary in NATIVE_BOUNDARIES
            and observer['boundary'] == boundary and ready['boundary'] == boundary,
            'Requested and observed native boundary differ')
    require(observer['completion'] == ('successful-syscall-return' if boundary == 'flushed' else 'before-syscall')
            and (boundary != 'flushed' or observer['flushNtstatus'] == 0),
            'Flush completion is not established by a successful native syscall return')
    require(Path(summary['runDirectory']).resolve() == root
            and summary['listenerOwnership']['passed'] is True
            and summary['listenerOwnership']['expectedPid'] == summary['pid']
            and set(summary['listenerOwnership']['actualPids']) == {summary['pid']},
            'Initial native run/listener identity differs')
    before_identity = observer['processBefore']
    after_identity = observer['processAfter']
    creation = before_identity['creationFileTime']
    require(before_identity['pid'] == after_identity['pid'] == ready['pid'] == summary['pid']
            and ready['creationFileTime'] == after_identity['creationFileTime'] == creation
            and int(creation) > 0 and int(before_identity['exitFileTime']) == 0
            and int(after_identity['exitFileTime']) > int(creation)
            and ready['breakpointsInstalled'] is True,
            'Native pinned process creation/exit identity differs')
    nonce = result['control']['nonce']
    require(str(uuid.UUID(nonce)) == nonce, 'Invalid owned restart nonce')
    require(name == 'settings-native-observer-' + nonce, 'Native observer and owned restart nonces differ')
    request = read(root / 'control-events' / (nonce + '-request.json'))
    control = read(root / 'control-events' / (nonce + '-response.json'))
    intent = read(root / 'control-events' / (nonce + '-stop-intent.json'))
    paused = read(output / 'boundary.json')
    require(intent == observer['stopIntent']
            and intent == {'nonce': nonce, 'action': 'restart',
                           'oldProcess': {'pid': summary['pid'], 'creationFileTime': creation,
                                          'startEpochMs': control['oldProcess']['startEpochMs']},
                           'stopRequestedAt': control['stopRequestedAt']}
            and paused['nonce'] == nonce and paused['pid'] == summary['pid']
            and paused['creationFileTime'] == creation and paused['boundary'] == boundary
            and paused['observedAt'] == observer['observedAt'],
            'Owned native restart stop intent or paused-boundary identity differs')
    require(control == result['control'] and request == {'nonce': nonce, 'action': 'restart'}
            and control['passed'] is True and control['oldProcess']['exited'] is True
            and control['oldProcess']['pid'] == summary['pid']
            and control['oldProcess']['creationFileTime'] == creation
            and control['oldProcess']['exitedAt'] == (int(after_identity['exitFileTime']) - 116444736000000000) // 10000
            and control['newProcess']['pid'] != summary['pid']
            and control['listenerOwnership']['passed'] is True
            and control['listenerOwnership']['expectedPid'] == control['newProcess']['pid']
            and set(control['listenerOwnership']['actualPids']) == {control['newProcess']['pid']},
            'Owned native restart or replacement listener identity differs')
    require(result['sentAt'] <= observer['observedAt'] <= result['restartRequestedAt']
            <= control['requestObservedAt'] <= intent['stopRequestedAt'] <= observer['killRequestedAt']
            <= observer['debuggerReleasedAt'] <= observer['killConfirmedAt']
            and intent['stopRequestedAt'] <= control['healthyAt'] <= control['completedAt']
            and result['save'].get('error') and intent['stopRequestedAt'] <= result['save']['at'],
            'Native observation, exact-handle termination, request failure, and recovery timing differ')
    version = summary['pluginVersion']
    require(isinstance(version, str) and re.fullmatch(r'\d+\.\d+\.\d+\.\d+', version),
            'Invalid installed native plugin version')
    dll = read_bytes(root / 'plugins' / ('Velvetfin_' + version) / 'Jellyfin.Plugin.Velvetfin.dll')
    require(result['dll'] == observer['dllSha256'] == summary['pluginDllSha256'] == sha(dll)
            and all(control['dll'][key] == sha(dll) for key in ('expectedSha256', 'beforeSha256', 'restoredSha256'))
            and result['runtime'] == observer['runtime'] == summary['runtimeVersion'],
            'Native runtime or exact installed plugin hash differs')
    transcript = read_bytes(output / 'debugger.txt')
    require(result['sourceSha256'] == sha(read_bytes(root / 'settings-crash-source.js'))
            and result['observerSourceSha256'] == observer['observerSha256'] == sha(read_bytes(output / 'observer.py'))
            and observer['commandLineSha256'] == sha(read_bytes(output / 'process-commandline.utf16'))
            and observer['debuggerTranscriptSha256'] == sha(transcript),
            'Retained diagnostic sources differ from the observed sources')
    verify_boundary_proof(observer, transcript.decode('utf-8'), nonce)
    debugger_command = read_bytes(output / 'debugger-command.json')
    require(observer['debuggerCommandSha256'] == sha(debugger_command),
            'Retained native debugger launch command hash differs')
    verify_debugger_command(json.loads(debugger_command), summary['pid'], output)
    before = read_bytes(root / 'settings-crash-before.xml')
    after = read_bytes(root / 'settings-crash-after.xml')
    interrupted = read_bytes(output / 'interrupted.xml')
    intended = read_bytes(output / 'intended.xml')
    journal_bytes = read_bytes(output / 'journal.json')
    journal = json.loads(journal_bytes)
    payload_bytes = read_bytes(root / 'settings-crash-request.json')
    payload = json.loads(payload_bytes)
    target = root / 'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
    require(Path(observer['target']).resolve() == Path(journal['Target']).resolve() == Path(paused['target']).resolve() == target.resolve()
            and journal['Version'] == 1
            and base64.b64decode(journal['Prior'], validate=True) == before
            and base64.b64decode(journal['Intended'], validate=True) == intended
            and journal['PriorHash'] == observer['priorSha256'] == result['beforeSha256'] == sha(before)
            and journal['IntendedHash'] == observer['intendedSha256'] == sha(intended)
            and observer['journalSha256'] == sha(journal_bytes)
            and observer['interruptedSha256'] == sha(interrupted)
            and observer['interruptedBytes'] == len(interrupted)
            and result['payloadSha256'] == sha(payload_bytes) and result['payloadBytes'] == len(payload_bytes)
            and result['beforeBytes'] == len(before)
            and result['afterSha256'] == sha(after) and result['afterBytes'] == len(after),
            'Exact transaction, interrupted bytes, payload, or recovery byte hashes differ')
    expected_interrupted = {'prepared': before, 'truncated': b'', 'written-unflushed': intended, 'flushed': intended}[boundary]
    expected_after = intended if boundary in ('written-unflushed', 'flushed') else before
    require(interrupted == expected_interrupted and after == expected_after and (verifies_retry or read_bytes(target) == after)
            and result['journalRemoved'] is True and not Path(str(target) + '.save-journal').exists(),
            'Native interrupted boundary/recovery bytes or journal cleanup differ')
    original_xml, intended_xml, recovered_xml = map(ET.fromstring, (before, intended, after))
    require(original_xml.findtext('HeroTag') == 'crash-baseline' and original_xml.findtext('AccentColor') == '#123456'
            and intended_xml.findtext('HeroTag') == payload['HeroTag'] == 'native-crash-intended'
            and intended_xml.findtext('AccentColor') == payload['AccentColor'] == '#abcdef'
            and result['recoveredValues'] == {'heroTag': recovered_xml.findtext('HeroTag'),
                                             'accentColor': recovered_xml.findtext('AccentColor')},
            'Known baseline/intended/recovered settings values differ')
    retry_digest = verify_retry(root, result, target, intended, after, payload_bytes, read_bytes=read_bytes) if verifies_retry else None
    if inputs is not None:
        verify_native_guards(root, read_bytes, summary, (control['oldProcess'], control['newProcess']))
    return {'diagnosticOnly': True, 'releaseEligible': False, 'passed': True,
            'boundary': boundary, 'runtime': result['runtime'], 'dllSha256': sha(dll),
            'interruptedBytes': len(interrupted), 'recoveredSha256': sha(after),
            'retrySha256': retry_digest,
            'scope': 'one externally observed native Windows save, startup recovery and retry' if verifies_retry else 'one externally observed native Windows save and startup recovery',
            'pending': result['pending'],
            **({'candidateIdentity': expected_candidate['identity'], 'inputHashes': inputs.hashes,
                'nativeRun': {'nonce': nonce, 'initialProcess': {'pid': summary['pid'],
                                                                'creationFileTime': int(creation)}}}
               if expected_candidate is not None else {})}


def inspect_boundaries(run_directories, expected_candidate):
    require(expected_candidate is not None, 'Four-boundary verification requires the exact candidate ZIP')
    roots = [Path(path).resolve() for path in run_directories]
    require(len(roots) == len(set(roots)) == len(NATIVE_BOUNDARIES), 'Expected four distinct native run directories')
    runs = [inspect(root, expected_candidate=expected_candidate) for root in roots]
    require({run['boundary'] for run in runs} == set(NATIVE_BOUNDARIES),
            'Each native settings journal boundary requires its own run')
    identities = [run['nativeRun'] for run in runs]
    processes = [(item['initialProcess']['pid'], item['initialProcess']['creationFileTime']) for item in identities]
    require(len({item['nonce'] for item in identities}) == len(set(processes)) == len(roots),
            'Native boundary runs reused a restart nonce or original process')
    return {'diagnosticOnly': True, 'releaseEligible': False, 'passed': True,
            'candidateIdentity': expected_candidate['identity'], 'runs': runs,
            'scope': 'four externally observed Windows settings-save boundaries and post-restart retries'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run_directories', nargs='+', type=Path, help='one native rig run or four candidate-bound runs')
    parser.add_argument('--candidate', type=Path, help='verified candidate ZIP used for this run')
    args = parser.parse_args()
    try:
        expected = candidate_binding(args.candidate) if args.candidate else None
        if len(args.run_directories) == 1:
            result = inspect(args.run_directories[0], expected_candidate=expected)
        else:
            result = inspect_boundaries(args.run_directories, expected)
        print(json.dumps(result, indent=2))
    except (BadZipFile, OSError, KeyError, TypeError, ValueError, ET.ParseError) as error:
        raise SystemExit('Native journal diagnostic verification failed: ' + str(error)) from error
