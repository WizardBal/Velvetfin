"""Replay the exact candidate's native settings recovery campaign."""
from __future__ import annotations

import argparse
from functools import partial
import json
from pathlib import Path
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from release_evidence import ROOT, capture_inputs, identity, write_receipt
from rig import settings_native_journal_evidence as windows
from rig import settings_posix_journal_evidence as posix

PLATFORMS = ('windows', 'linux', 'truenas')
RECEIPT = 'settings-save-crash-verification.json'
INPUT_ERRORS = (OSError, KeyError, TypeError, ValueError, AttributeError, ParseError, BadZipFile)
SOURCES = (
    'tools/settings_recovery_evidence.py',
    'tools/rig/settings_native_journal_evidence.py',
    'tools/rig/settings_native_crash_observer.py',
    'tools/rig/settings_posix_journal_evidence.py',
    'tools/rig/rig.py',
    'tools/rig/recovery.py',
    'tools/rig/server_log.py',
    'tools/discovery_evidence.py',
    'tools/flat_package.py',
    'tools/verify_release.py',
    'plugin/tools/rig/e2e/settings-crash-native.js',
)


def replay_windows(paths, candidate):
    return windows.inspect_boundaries(paths, candidate)['runs']


REPLAYERS = {'windows': replay_windows,
             **{host: partial(posix.replay_boundaries, platform=host) for host in ('linux', 'truenas')}}
POSIX_OBSERVER = 'tools/rig/settings_posix_crash_observer.py'


def owned_path(workspace, name):
    if not isinstance(name, str):
        raise ValueError('Expected a canonical path under the workspace test results')
    path = workspace / name
    if ((workspace / '.test-results') not in path.parents or path.resolve() != path
            or name != path.relative_to(workspace).as_posix()):
        raise ValueError('Expected a canonical path under the workspace test results')
    return path


def bind_run_inputs(workspace, consumed, path, hashes):
    if not isinstance(hashes, dict) or not hashes:
        raise ValueError('Native replay did not bind inputs')
    for relative, digest in hashes.items():
        file = owned_path(workspace, (path / relative).relative_to(workspace).as_posix())
        if not file.is_relative_to(path):
            raise ValueError('Native evidence escaped its run directory')
        consumed[file.relative_to(workspace).as_posix()] = digest


def replay(workspace, archive, archive_identity, selected):
    """Rebuild the named results and consumed input set from native files."""
    if not isinstance(selected, dict) or set(selected) - {*PLATFORMS, 'linkControls'}:
        raise ValueError('Select native settings runs by platform in campaignRuns')
    links = selected.get('linkControls', {})
    if not isinstance(links, dict) or set(links) - {'linux', 'truenas'}:
        raise ValueError('Select Linux and TrueNAS symbolic link controls by platform')
    workspace = Path(workspace).resolve()
    archive = Path(archive).resolve(strict=True)
    if not archive.is_relative_to(workspace):
        raise ValueError('Candidate ZIP must be in the workspace')
    candidate = windows.candidate_binding(archive)
    if any(candidate['identity'][name] != archive_identity.get(name) for name in windows.CANDIDATE_FIELDS):
        raise ValueError('Settings recovery requires the current sealed candidate ZIP')
    seal = archive.with_name('candidate-verification.json')
    consumed = capture_inputs([archive, seal, *SOURCES], workspace)
    if consumed[archive.relative_to(workspace).as_posix()] != candidate['identity']['zipSha256']:
        raise ValueError('Candidate archive changed during replay')

    gaps, tests = [], []
    seen_paths = set()
    seen_boots = set()
    for platform in PLATFORMS:
        names = selected.get(platform)
        if not isinstance(names, list) or len(names) != len(windows.NATIVE_BOUNDARIES):
            gaps.append(f'{platform}: four distinct native settings recovery runs are required')
            continue
        try:
            paths = [owned_path(workspace, name) for name in names]
            if len(set(paths)) != len(paths) or set(paths) & seen_paths:
                raise ValueError('A retained native run cannot be reused')
            seen_paths.update(paths)
            if platform != 'windows':
                if not (workspace / POSIX_OBSERVER).is_file():
                    raise ValueError('Native POSIX settings capture tool is missing from this checkout')
                if POSIX_OBSERVER not in consumed:
                    consumed.update(capture_inputs([POSIX_OBSERVER], workspace))
                candidate['posixObserverSha256'] = consumed[POSIX_OBSERVER]
            runs = REPLAYERS[platform](paths, candidate)
            by_boundary = {}
            for path, run in zip(paths, runs, strict=True):
                if run['boundary'] in by_boundary or run['candidateIdentity'] != candidate['identity']:
                    raise ValueError('Native boundary is repeated or differs from the exact candidate')
                bind_run_inputs(workspace, consumed, path, run['inputHashes'])
                by_boundary[run['boundary']] = run
            if set(by_boundary) != set(windows.NATIVE_BOUNDARIES):
                raise ValueError('Expected every settings interruption boundary')
            if platform != 'windows':
                if not links.get(platform):
                    raise ValueError('Native settings symbolic link control is missing')
                link_path = owned_path(workspace, links[platform])
                if link_path in seen_paths:
                    raise ValueError('The settings symbolic link control must use a separate run')
                seen_paths.add(link_path)
                control = posix.inspect_link_control(link_path, candidate, platform)
                posix.verify_link_location(control, runs)
                bind_run_inputs(workspace, consumed, link_path, control['inputHashes'])
                boots = {run['nativeRun']['bootId'] for run in runs}
                if boots & seen_boots:
                    raise ValueError('Linux and TrueNAS must have distinct native kernel boots')
                seen_boots.update(boots)
        except INPUT_ERRORS as error:
            gaps.append(f'{platform}: {error}')
            continue
        for boundary in windows.NATIVE_BOUNDARIES:
            run = by_boundary[boundary]
            tests.append({'name': f'{platform} settings recovery at {boundary}', 'passed': True,
                          'recoveredSha256': run['recoveredSha256'], 'retrySha256': run['retrySha256']})
    return {'passed': not gaps, 'gaps': gaps, 'tests': tests,
            'campaignRuns': selected, 'consumed_inputs': consumed}


def receipt_errors(workspace, proof, expected, archive):
    if archive is None:
        return ['settings-save-crash: exact candidate ZIP required']
    try:
        if proof.get('schema_version') != 2:
            raise ValueError('Expected an exact ZIP settings recovery receipt')
        report = replay(workspace, archive, expected, proof['campaignRuns'])
        errors = [f'settings-save-crash: {gap}' for gap in report['gaps']]
        if proof.get('tests') != report['tests'] or proof.get('consumed_inputs') != report['consumed_inputs']:
            errors.append('settings-save-crash: named results or consumed inputs differ from the native replay')
        return errors
    except INPUT_ERRORS as error:
        return [f'settings-save-crash: invalid recovery evidence: {error}']


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--zip', type=Path, required=True)
    parser.add_argument('--runs', type=Path, required=True, help='JSON map of platform run directories and POSIX linkControls')
    args = parser.parse_args()
    try:
        archive = args.zip.resolve(strict=True)
        selected = json.loads(args.runs.read_bytes())
        report = replay(ROOT, archive, identity(ROOT, archive, include_tests=False), selected)
        write_receipt(owned_path(ROOT, f'.test-results/{RECEIPT}'), report, ROOT, archive)
    except INPUT_ERRORS as error:
        parser.exit(1, f'Settings recovery verification failed: {error}\n')
    for issue in report['gaps']:
        print(issue)
    print(f"{len(report['tests'])} of {len(PLATFORMS) * len(windows.NATIVE_BOUNDARIES)} native runs verified")
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
