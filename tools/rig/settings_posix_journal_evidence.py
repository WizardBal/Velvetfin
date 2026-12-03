"""Replay native Linux process, filesystem and GDB settings-save evidence."""
from __future__ import annotations

import base64
import json
from pathlib import Path, PurePosixPath
import re
import stat
import uuid
from xml.etree import ElementTree as ET

from .recovery import LINK_TARGET, SETTINGS_LINK_SCENARIO, SETTINGS_PATH
from .settings_native_journal_evidence import (CANDIDATE_FIELDS, NATIVE_BOUNDARIES, NativeRunInputs,
                                               local_address, require, sha, verify_retry, verify_server_log)

BOUNDARY_STOPS = dict(zip(NATIVE_BOUNDARIES, (1, 3, 5, 6), strict=True))


def process_birth(raw):
    # The command field can contain spaces and ')'. Fields 3 to 22 start
    # after its final delimiter. Field 22 is start time in ticks since boot.
    pid, _, started = process_stat(raw)
    return pid, started


def process_stat(raw):
    pid, left, rest = raw.partition(' (')
    _, right, tail = rest.rpartition(') ')
    fields = tail.split()
    require(left and right and pid.isdecimal() and int(pid) > 0 and len(fields) >= 20
            and fields[19].isdecimal() and int(fields[19]) > 0,
            'Invalid native /proc process lifetime record')
    return int(pid), fields[0], int(fields[19])


def verify_command(raw, run, runtime):
    argv = raw.rstrip(b'\0').decode('utf-8', errors='surrogateescape').split('\0')
    executable = argv[0]
    native = executable == str(runtime / 'jellyfin')
    managed = (executable.rsplit('/', 1)[-1] == 'dotnet' and len(argv) > 1
               and argv[1] == str(runtime / 'jellyfin.dll'))
    require(native or managed, 'Debugger target is not the rig-selected Jellyfin runtime')
    for option, folder in (('--datadir', run), ('--configdir', run / 'config')):
        require(argv.count(option) == 1 and not any(argument.startswith(option + '=') for argument in argv)
                and argv[argv.index(option) + 1:argv.index(option) + 2] == [str(folder)],
                'Debugger target does not exclusively use the disposable rig data and configuration')


def verify_trace(transcript, boundary, nonce, pid, target, intended_bytes):
    """Correlate annotated target descriptors with the original GDB/MI stops."""
    groups = set()
    threads = {}
    calls = []
    stop = None
    left_boundary = False
    terminated = False
    for line in transcript:
        group = re.fullmatch(r'=thread-group-started,id="(i\d+)",pid="(\d+)"', line)
        if group and int(group[2]) == pid:
            require(not groups, 'Debugger reported multiple starts for the owned inferior')
            groups.add(group[1])
        thread = re.fullmatch(r'=thread-created,id="([1-9]\d*)",group-id="(i\d+)"', line)
        if thread:
            require(thread[1] not in threads, 'Debugger reused a global thread identity')
            threads[thread[1]] = thread[2]
        if line.startswith('*running,'):
            stop = None
            left_boundary = True
        if line.startswith('*stopped,'):
            stop = line
            if re.match(r'^\*stopped,reason="exited-signalled",signal-name="SIGKILL"(?:,|$)', line):
                require(not terminated and not left_boundary and calls, 'Inferior exit did not follow the retained syscall stop')
                terminated = True
            elif calls:
                require(left_boundary, 'Another debugger stop appeared after the selected native boundary')
        if not line.startswith('VF_SETTINGS_STOP '):
            continue
        parts = line.split()
        require(not terminated and len(parts) == 11 and parts[1:3] == [nonce, str(pid)],
                'Native syscall observation belongs to another settings capture')
        _, _, _, thread_id, syscall, edge, fd, device, inode, argument, returned = parts
        require(stop and threads.get(thread_id) in groups and edge in {'entry', 'return'}
                and stop.startswith(f'*stopped,reason="syscall-{edge}",')
                and re.search(r'(?:^|,)thread-id="' + re.escape(thread_id) + r'"(?:,|$)', stop)
                and re.search(r'(?:^|,)syscall-name="' + re.escape(syscall) + r'"(?:,|$)', stop)
                and re.search(r'(?:^|,)stopped-threads="all"(?:,|$)', stop),
                'Native syscall lacks a matching all-stop debugger event')
        require(fd.isdecimal() and (int(device), int(inode)) == target,
                'Native syscall descriptor points to a different inode')
        calls.append((thread_id, fd, syscall, edge, int(argument), returned))
        stop = None
        left_boundary = False

    require(terminated and len(groups) == 1, 'No unique owned inferior SIGKILL at the selected syscall')
    verify_operations(calls, boundary, intended_bytes)


def verify_operations(calls, boundary, intended_bytes):
    require(boundary in BOUNDARY_STOPS, 'Unknown settings interruption boundary')
    # A small settings document fits in one write. Every completed syscall
    # must return success on the same thread and descriptor as its entry.
    kinds = (('ftruncate',), ('write', 'pwrite64'), ('fsync', 'fdatasync'))
    expected = [(kinds[0], 'entry', 0, '-'), (kinds[0], 'return', 0, '0'),
                (kinds[1], 'entry', intended_bytes, '-'),
                (kinds[1], 'return', intended_bytes, str(intended_bytes)),
                (kinds[2], 'entry', 0, '-'), (kinds[2], 'return', 0, '0')]
    count = BOUNDARY_STOPS[boundary]
    require(len(calls) == count, 'Native trace does not end at the requested write boundary')
    require(len({call[:2] for call in calls}) == 1, 'Native write crossed an unverified thread or descriptor')
    for call, (names, edge, argument, returned) in zip(calls, expected[:count], strict=True):
        require(call[2] in names and call[3:] == (edge, argument, returned),
                'Native syscall operation, length or return value differs')
    for entry, completed in zip(calls[::2], calls[1::2]):
        require(entry[2] == completed[2], 'Native syscall return belongs to a different operation')


def extended_acl(acl):
    entries = acl['entries']
    require(isinstance(entries, list) and all(isinstance(item, str) for item in entries)
            and len(set(entries)) == len(entries), 'Native file ACL entries are invalid')
    if acl['type'] == 'posix':
        named = any(re.fullmatch(r'(?:user|group):[0-9]+:[r-][w-][x-]', item) for item in entries)
        return named and any(item.startswith('mask::') for item in entries)
    return acl['type'] == 'nfs4' and any(re.match(r'^(?:user|group):[0-9]+:', item) for item in entries)


def verify_posix_acl(entries, mode):
    grants = {}
    for entry in entries:
        require(re.fullmatch(r'(?:(?:user|group):(?:0|[1-9][0-9]*)?|(?:mask|other):):[r-][w-][x-]', entry),
                'Malformed POSIX ACL entry')
        principal, permissions = entry.rsplit(':', 1)
        require(principal not in grants, 'Duplicate POSIX ACL principal')
        grants[principal] = permissions
    require({'user:', 'group:', 'mask:', 'other:'} <= grants.keys(), 'Incomplete POSIX ACL')
    # An extended ACL exposes its mask in the group bits of st_mode.
    mode_permissions = stat.filemode(mode & ~0o7000)[1:]
    acl_permissions = grants['user:'] + grants['mask:'] + grants['other:']
    require(acl_permissions == mode_permissions, 'POSIX ACL permissions do not match the recorded mode')


def verify_storage(observations):
    phases = ('before', 'paused', 'recovered', 'retry')
    baseline = observations['before']
    require(set(observations) == set(phases) and all(observations[phase] == baseline for phase in phases),
            'Native file identity, ownership, mode or ACL changed during settings recovery')
    fields = ('device', 'inode', 'uid', 'gid', 'mode')
    require(all(type(baseline[field]) is int and baseline[field] >= 0 for field in fields)
            and baseline['inode'] > 0 and stat.S_ISREG(baseline['mode']),
            'Native settings metadata does not describe a regular file')
    require(extended_acl(baseline['acl']), 'Native ACL exercise requires a named user or group')
    if baseline['acl']['type'] == 'posix':
        verify_posix_acl(baseline['acl']['entries'], baseline['mode'])
    return baseline['device'], baseline['inode']


def verify_host(read, platform):
    kernel = read('uname.txt').decode('ascii').strip()
    boot_id = read('boot-id.txt').decode('ascii').strip()
    require(kernel == 'Linux' and str(uuid.UUID(boot_id)) == boot_id, 'Native Linux kernel boot identity is missing')
    require(read('actor-boot-id.txt').decode('ascii').strip() == boot_id,
            'POSIX capture and Jellyfin did not share a kernel boot')
    if platform == 'truenas':
        version = json.loads(read('truenas-version.json'))
        require(isinstance(version, str) and re.fullmatch(r'TrueNAS-(?:SCALE-)?[0-9][0-9A-Za-z.+-]*', version),
                'Native TrueNAS middleware version is missing')
        native_boot = json.loads(read('truenas-boot-id.json'))
        require(isinstance(native_boot, str) and str(uuid.UUID(native_boot)) == boot_id,
                'TrueNAS host and Jellyfin did not share a kernel boot')
    return boot_id


def verify_offline(offline, *expected_lifetimes):
    require(offline.get('passed') is True and offline.get('sampler') == 'ss' and offline.get('failure') is None
            and type(offline.get('sampleCount')) is int and offline['sampleCount'] > 0
            and offline.get('externalConnections') == [], 'Native POSIX offline sampling did not pass')
    samples = offline['samples']
    require(isinstance(samples, list) and len(samples) >= len(expected_lifetimes), 'Native POSIX offline samples are missing')
    identities = set()
    for sample in samples:
        identity = (sample['pid'], sample['startTicks'])
        require(all(type(value) is int and value > 0 for value in identity) and identity not in identities
                and isinstance(sample['remoteAddresses'], list)
                and all(local_address(address) for address in sample['remoteAddresses']),
                'Native POSIX offline sample repeats a process lifetime or shows an external socket')
        identities.add(identity)
    require(set(expected_lifetimes) <= identities, 'Native POSIX offline sampling missed a Jellyfin process')


def verify_candidate_summary(summary, expected):
    require(summary['pluginVersion'] == expected['version']
            and summary['pluginDllSha256'] == expected['dllSha256']
            and summary['pluginZipSha256'] == expected['zipSha256']
            and all(summary[key].get(field) == expected[field]
                    for key in ('identity', 'workspaceIdentityAtLaunch', 'sealedCandidateIdentity')
                    for field in CANDIDATE_FIELDS)
            and summary['releaseEligible'] is True,
            'Native POSIX run was not launched with the exact sealed candidate ZIP')


def inspect_link_control(root, candidate, platform):
    inputs = NativeRunInputs(root)

    def read(name):
        return inputs(root / name)

    boot = verify_host(read, platform)
    summary = json.loads(read('run-summary.json'))
    exact = candidate['identity']
    verify_candidate_summary(summary, exact)
    lifetime = process_birth(read('settings-link-process.stat').decode('utf-8'))
    listener = summary['listenerOwnership']
    require(summary['scenario'] == SETTINGS_LINK_SCENARIO
            and summary['pid'] == listener['expectedPid'] == lifetime[0]
            and listener['passed'] is True and set(listener['actualPids']) == {lifetime[0]},
            'Native symlink startup does not identify the owned Jellyfin listener')
    native = PurePosixPath(summary['runDirectory'])
    require(native.is_absolute() and '..' not in native.parts, 'Invalid native symlink control directory')
    installed = f'plugins/Velvetfin_{exact["version"]}/Jellyfin.Plugin.Velvetfin.dll'
    require(sha(read(installed)) == exact['dllSha256'], 'Native symlink run installed a different DLL')
    verify_offline(json.loads(read('offline-receipt.json')), lifetime)
    verify_server_log(root, inputs, summary, scenario=SETTINGS_LINK_SCENARIO, native_data=native)
    seeded = json.loads(read('recovery-before.json'))
    result = json.loads(read('recovery-receipt.json'))
    outcomes = [item['settingsLink'] for item in result['observations'] if 'settingsLink' in item]
    require(seeded['scenario'] == result['scenario'] == SETTINGS_LINK_SCENARIO
            and result['passed'] is True and result['failures'] == [] and len(outcomes) == 1,
            'Native symlink control did not complete exactly once')
    outcome, = outcomes
    link = seeded['settingsLink']
    protected = SETTINGS_PATH.with_name(LINK_TARGET).as_posix()
    digest = sha(read(protected))
    require(type(link['device']) is int and link['device'] >= 0 and type(link['inode']) is int and link['inode'] > 0
            and stat.S_ISLNK(link['mode']) and link['destination'] == LINK_TARGET
            and outcome == {'readStatus': 503, 'writeStatus': 500, 'after': link, 'targetSha256': digest,
                            'journalPresent': False}
            and seeded['protected'] == {protected: digest},
            'Native symlink control accepted a settings write or changed the protected link or target')
    return {'bootId': boot, 'device': link['device'], 'process': lifetime, 'inputHashes': inputs.hashes}


def verify_link_location(control, runs):
    for run in runs:
        native = run['nativeRun']
        require(native['bootId'] == control['bootId'] and native['device'] == control['device']
                and native['process'] != control['process'],
                'POSIX symlink control must use a separate process on the same native boot and filesystem')


def inspect(root, candidate, platform):
    """Recompute one native POSIX settings-save interruption and retry."""
    read_bytes = NativeRunInputs(root)

    def read(name):
        return read_bytes(root / name)

    def record(name):
        return json.loads(read(name))

    expected = candidate['identity']
    boot_id = verify_host(read, platform)
    manifest = record('settings-posix-native.json')
    require(manifest['schemaVersion'] == 1 and manifest['platform'] == platform
            and manifest['candidateIdentity'] == expected, 'Wrong POSIX settings run or candidate ZIP')
    require(sha(read('posix-observer.py')) == candidate['posixObserverSha256']
            and sha(read('settings-crash-source.js')) == candidate['producerSha256'],
            'Native POSIX observer or settings journey differs from the reviewed capture source')
    summary = record('run-summary.json')
    verify_candidate_summary(summary, expected)
    nonce, boundary = manifest['nonce'], manifest['boundary']
    require(str(uuid.UUID(nonce)) == nonce and boundary in NATIVE_BOUNDARIES, 'Invalid POSIX restart nonce or boundary')
    observer_dir = 'settings-native-observer-' + nonce
    event = 'control-events/' + nonce
    result = record('settings-crash-diagnostic.json')
    observer = record(f'{observer_dir}/result.json')
    control = record(event + '-response.json')
    intent = record(event + '-stop-intent.json')
    require(result['observerDirectory'] == observer_dir and result['observer'] == observer
            and result['control'] == control and observer['stopIntent'] == intent
            and observer['passed'] is True and observer['boundaryObserved'] is True
            and observer['killedWhileStopped'] is True and control['passed'] is True,
            'Native POSIX settings, debugger and restart receipts differ')
    installed = f'plugins/Velvetfin_{expected["version"]}/Jellyfin.Plugin.Velvetfin.dll'
    require(sha(read(installed)) == expected['dllSha256']
            and all(control['dll'][field] == expected['dllSha256']
                    for field in ('expectedSha256', 'beforeSha256', 'restoredSha256')),
            'Native POSIX installation changed or differs from the candidate')
    native_target = PurePosixPath(manifest['target'])
    require(native_target.is_absolute() and '..' not in native_target.parts
            and native_target.parts[-3:] == ('plugins', 'configurations', 'Jellyfin.Plugin.Velvetfin.xml')
            and str(native_target.parents[2]) == summary['runDirectory']
            and str(native_target) == observer['target'],
            'Native POSIX target is outside the owned settings path')
    verify_command(read(f'{observer_dir}/process-commandline.raw'), native_target.parents[2], PurePosixPath(summary['runtime']))
    birth = process_birth(read(f'{observer_dir}/process-before.stat').decode('utf-8'))
    stopped_pid, stopped_state, stopped_ticks = process_stat(read(f'{observer_dir}/process-stopped.stat').decode('utf-8'))
    replacement = process_birth(read(event + '-replacement.stat').decode('utf-8'))
    require(birth == (stopped_pid, stopped_ticks) and stopped_state == 't'
            and birth[0] == summary['pid'] != replacement[0] and birth[1] < replacement[1],
            'Native POSIX restart and original process lifetimes differ')
    require(result['boundary'] == observer['boundary'] == boundary
            and control['nonce'] == observer['nonce'] == nonce
            and (observer['pid'], observer['startTicks']) == birth
            and result['sourceSha256'] == candidate['producerSha256']
            and result['observerSourceSha256'] == candidate['posixObserverSha256']
            and control['oldProcess'] == {'pid': birth[0], 'startTicks': birth[1], 'returncode': -9}
            and control['newProcess'] == {'pid': replacement[0], 'startTicks': replacement[1]}
            and intent == {'nonce': nonce, 'action': 'restart', 'oldProcess': {'pid': birth[0], 'startTicks': birth[1]},
                           'stopRequestedAt': control['stopRequestedAt']}
            and result['save'].get('error')
            and result['sentAt'] <= observer['observedAt'] <= control['stopRequestedAt']
            <= observer['killRequestedAt'] <= observer['exitedAt'] <= control['completedAt']
            and observer['killRequestedAt'] <= result['save']['at'] <= control['completedAt'],
            'Native POSIX proof lacks ordered save interruption, SIGKILL and recovery')
    filesystem = {phase: record(f'filesystem-{phase}.json') for phase in ('before', 'paused', 'recovered', 'retry')}
    target = verify_storage(filesystem)
    verify_offline(record('offline-receipt.json'), birth, replacement)
    log = verify_server_log(root, read_bytes, summary)
    installed_line = f'Loaded assembly Jellyfin.Plugin.Velvetfin, Version={expected["version"]},'.encode()
    require(log.count(installed_line) == 2, 'Native POSIX server log must show both Jellyfin plugin loads')
    before = read('settings-crash-before.xml')
    after = read('settings-crash-after.xml')
    interrupted = read(f'{observer_dir}/interrupted.xml')
    journal = record(f'{observer_dir}/journal.json')
    intended = base64.b64decode(journal['Intended'], validate=True)
    require(journal['Version'] == 1 and PurePosixPath(journal['Target']) == native_target
            and base64.b64decode(journal['Prior'], validate=True) == before
            and journal['PriorHash'] == sha(before) and journal['IntendedHash'] == sha(intended),
            'Native POSIX journal does not contain the exact old and intended bytes')
    trace = read(f'{observer_dir}/debugger-mi.txt').decode('utf-8').splitlines()
    verify_trace(trace, boundary, nonce, birth[0], target, len(intended))
    expected_interrupted = {'prepared': before, 'truncated': b'', 'written-unflushed': intended, 'flushed': intended}
    committed = boundary in ('written-unflushed', 'flushed')
    require(interrupted == expected_interrupted[boundary] and after == (intended if committed else before)
            and result['journalRemoved'] is True, 'Native POSIX recovered bytes or journal cleanup differ')
    payload = read('settings-crash-request.json')
    wanted = json.loads(payload)
    require(ET.fromstring(before).findtext('HeroTag') == 'crash-baseline'
            and ET.fromstring(before).findtext('AccentColor') == '#123456'
            and ET.fromstring(intended).findtext('HeroTag') == wanted['HeroTag'] == 'native-crash-intended'
            and ET.fromstring(intended).findtext('AccentColor') == wanted['AccentColor'] == '#abcdef',
            'Native POSIX proof is missing the known baseline and intended settings')
    retry = verify_retry(root, result, root.joinpath(*native_target.parts[-3:]), intended, after, payload, read_bytes=read_bytes)
    return {'boundary': boundary, 'candidateIdentity': expected, 'inputHashes': read_bytes.hashes,
            'nativeRun': {'nonce': nonce, 'bootId': boot_id, 'process': birth, 'device': target[0]},
            'recoveredSha256': sha(after), 'retrySha256': retry}


def replay_boundaries(paths, candidate, platform):
    runs = [inspect(Path(path).resolve(), candidate, platform) for path in paths]
    lifetimes = [run['nativeRun'] for run in runs]
    require(len({run['nonce'] for run in lifetimes}) == len(paths)
            and len({(run['bootId'], run['process']) for run in lifetimes}) == len(paths),
            'Native POSIX cases reused a process lifetime or restart nonce')
    return runs
