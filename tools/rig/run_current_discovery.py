"""Capture up to 200 generated lifecycle seeds against an exact candidate ZIP.

Fewer than 200 seeds are diagnostic only. Passing this command does not by
itself qualify a release; the independent auditor and controls lane must pass.
"""
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import argparse
import hashlib
import json
from pathlib import Path

from run_matrix import ROOT, execute, freeze, LOADED_MATRIX_SOURCE, bind_startup_collector_sources, collect_auth_inputs
from discovery_evidence import Reader, archive_identity
from release_evidence import identity

LOADED_SOURCE = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()


def bind_seed_auth_inputs(directory, references, consumed):
    reader = Reader(ROOT)
    summary = None
    for reference in references:
        record = reader.reference(reference, directory / 'journeys')
        if type(record.get('seed')) is not int or record['seed'] != reference.get('seed'):
            raise ValueError('Raw seed identity differs from its lifecycle receipt')
        if not (record.get('rawDiagnostics') or {}).get('nativeAuthTrace'):
            continue
        if summary is None:
            summary = reader.read((directory / 'run-summary.json').relative_to(ROOT))
            bind_startup_collector_sources(consumed)
        collect_auth_inputs(directory, summary, consumed, 'chromium', record)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--zip', type=Path, required=True)
    parser.add_argument('--seeds', type=int, default=200)
    parser.add_argument('--workers', type=int, default=1)
    args = parser.parse_args()
    if not 1 <= args.seeds <= 200 or not 1 <= args.workers <= 3:
        parser.error('Use 1–200 seeds and 1–3 owned workers')
    archive = args.zip.resolve()
    if not archive.is_file() or not archive.is_relative_to(ROOT):
        parser.error('Candidate archive must be an existing workspace file')
    before = identity(ROOT, archive, include_tests=False)
    actual = archive_identity(archive)
    if not before.get('sourceSha256') or any(actual.get(key) != before.get(key) for key in ('version', 'zipSha256', 'dllSha256')):
        raise ValueError('Candidate archive, DLL and current project identity differ')
    # A failed new full campaign must not leave an older successful selection
    # available to the release gate. Partial diagnostics do not replace it.
    if args.seeds == 200:
        (ROOT / '.test-results/current-discovery-inputs.json').unlink(missing_ok=True)
    bundle, consumed = freeze()
    if (hashlib.sha256((bundle / 'tools/rig/run_current_discovery.py').read_bytes()).hexdigest() != LOADED_SOURCE or
            hashlib.sha256((bundle / 'tools/rig/run_matrix.py').read_bytes()).hexdigest() != LOADED_MATRIX_SOURCE[1]):
        raise RuntimeError('Loaded current discovery driver differs from its frozen copy')
    registry = json.loads((bundle / 'tools/rig/runtime-registry.json').read_text(encoding='utf-8'))
    runtime = ROOT / next(row['runtime'] for row in registry['servers'] if row['minor'] == '12.2')
    output = ROOT / '.test-results/current-discovery' / datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    output.mkdir(parents=True)
    auth_inputs = {}
    report = {
        'schema': 'velvetfin-current-discovery/v1', 'role': 'current-candidate-200-seed',
        'candidate': before, 'startedAt': datetime.now(timezone.utc).isoformat(),
        'requestedSeeds': args.seeds, 'expectedReleaseSeeds': 200, 'bundle': bundle.relative_to(ROOT).as_posix(),
        'consumed_inputs': consumed, 'jobs': [], 'setupFailures': [], 'errors': [],
        'complete': False, 'passed': False,
        'excludedClaims': ['negative-control sensitivity', 'independent release qualification'],
    }

    def save():
        temporary = output / 'campaign.tmp'
        temporary.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8', newline='\n')
        temporary.replace(output / 'campaign.json')

    jobs = []
    for first in range(1, args.seeds + 1, 12):
        count = min(12, args.seeds - first + 1)
        extra = ['--browser-entry', 'lifecycle-cli.js', '--journeys=', '--seeds', str(count),
                 '--seed-start', str(first), '--fixture-profile', 'healthy-art', '--library', 'small']
        fixture = ROOT / '.test-results/rig-library-corpus-v2'
        if (fixture / 'manifest.json').is_file():
            extra += ['--library-root', str(fixture)]
        jobs.append((first, count, ['current-seeds-' + str(first) + '-' + str(first + count - 1), runtime, extra]))
    save()
    print(json.dumps({'output': str(output), 'jobs': len(jobs), 'seeds': args.seeds}), flush=True)
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        pending = {pool.submit(execute, job, bundle, archive, output, consumed): (first, count)
                   for first, count, job in jobs}
        for future in as_completed(pending):
            first, count = pending[future]
            try:
                result = future.result()
                entry = {key: result.get(key) for key in ('name', 'passed', 'exitCode', 'durationSeconds', 'receiptDirectory', 'log')}
                entry.update(firstSeed=first, seeds=count)
                directory = Path(result['receiptDirectory'])
                receipt = directory / 'journeys/lifecycle-search-receipt.json'
                raw = receipt.read_bytes()
                data = json.loads(raw)
                entry['receipt'] = {'path': receipt.relative_to(ROOT).as_posix(), 'sha256': hashlib.sha256(raw).hexdigest()}
                if [row.get('seed') for row in data['records']] != list(range(first, first + count)):
                    raise ValueError('Current batch did not complete every exact scheduled seed')
                if not data.get('finishedAt') or data.get('firstSeed') != first or data.get('seeds') != count:
                    raise ValueError('Current batch has no complete matching execution scope')
                bind_seed_auth_inputs(directory, data['records'], auth_inputs)
                if any(consumed.get(path, digest) != digest for path, digest in auth_inputs.items()):
                    raise ValueError('Native auth inputs differ from the frozen runner closure')
                report['consumed_inputs'] = consumed | auth_inputs
                report['setupFailures'] += data.get('setupFailures', [])
                report['jobs'].append(entry)
                print(json.dumps({'completedBatches': len(report['jobs']), 'firstSeed': first,
                                  'passed': entry['passed']}), flush=True)
            except Exception as error:
                report['errors'].append({'firstSeed': first, 'seeds': count, 'error': str(error)})
            save()
    report['finishedAt'] = datetime.now(timezone.utc).isoformat()
    report['candidateUnchanged'] = before == identity(ROOT, archive, include_tests=False)
    report['complete'] = (not report['errors'] and len(report['jobs']) == len(jobs) and
                          all(job['passed'] is True and job['exitCode'] == 0 for job in report['jobs']))
    report['passed'] = report['complete'] and report['candidateUnchanged'] and not report['setupFailures'] and args.seeds == 200
    save()
    if report['passed']:
        campaign = output / 'campaign.json'
        selection = {
            'schema': 'velvetfin-current-discovery-inputs/v1',
            'campaign': {'path': campaign.relative_to(ROOT).as_posix(), 'sha256': hashlib.sha256(campaign.read_bytes()).hexdigest()},
            'candidateZip': {'path': archive.relative_to(ROOT).as_posix(), 'sha256': hashlib.sha256(archive.read_bytes()).hexdigest()},
        }
        temporary = ROOT / '.test-results/current-discovery-inputs.tmp'
        temporary.write_text(json.dumps(selection, indent=2) + '\n', encoding='utf-8', newline='\n')
        temporary.replace(ROOT / '.test-results/current-discovery-inputs.json')
    print(json.dumps({'output': str(output), 'complete': report['complete'], 'passed': report['passed'],
                      'errors': report['errors']}), flush=True)
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
