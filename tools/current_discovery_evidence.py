"""Validate current-candidate native lifecycle stress without historical ZIPs.

Every seed, action, server response and causal witness is re-read from its
hash-bound native run. The independent release controls lane remains required
for negative-control sensitivity; this campaign does not claim it.
"""
from pathlib import Path
import re

from discovery_evidence import (
    ACTIONS, CLASSES, Reader, archive_identity, baseline_errors, causal_witness,
    finite, generated, native_run, record_errors,
)
from release_evidence import confined, freshness

REQUIRED_CONTROLS = {'M4.single-home-root', 'M4.settings-recovery', 'M4.account-ownership'}


def control_sensitivity_errors(root, proof, archive):
    """Require real, named assertion kills against the same candidate source."""
    from release_counts import control_counts
    if not isinstance(proof, dict):
        return ['Current lifecycle negative-control receipt is malformed']
    errors = freshness(proof, Path(root), Path(archive), require_zip=True)
    if proof.get('passed') is not True or proof.get('gaps') != [] or proof.get('baseline', {}).get('unit') is not True:
        errors.append('Current lifecycle negative controls lack a passing fixed-suite baseline')
    _, issues = control_counts(Path(root), proof)
    errors.extend(issues)
    rows = proof.get('tests') or []
    caught = {row.get('control') for row in rows if isinstance(row, dict) and row.get('passed') is True
              and type(row.get('exit_code')) is int and row['exit_code'] != 0 and row.get('caught_by') and not row.get('error')}
    missing = REQUIRED_CONTROLS - caught
    if missing:
        errors.append('Missing lifecycle negative-control assertion kills: ' + ', '.join(sorted(missing)))
    return errors


def audit_current_campaign(root, campaign_path, archive, expected):
    """Reconstruct a 200-seed current-build result from the retained evidence."""
    reader = Reader(root)
    root = reader.root
    errors, seen = [], []
    witnesses = {identifier: {} for identifier in CLASSES}
    campaign_path = Path(campaign_path).resolve()
    archive = Path(archive).resolve()
    if not campaign_path.is_relative_to(root / '.test-results') or not archive.is_relative_to(root):
        raise ValueError('Current campaign and archive must be owned workspace paths')
    actual = archive_identity(archive)
    if any(actual.get(key) != expected.get(key) for key in ('version', 'zipSha256', 'dllSha256')):
        errors.append('Current archive does not match the exact candidate identity')
    campaign = reader.read(campaign_path.relative_to(root))
    if campaign.get('schema') != 'velvetfin-current-discovery/v1' or campaign.get('role') != 'current-candidate-200-seed':
        errors.append('Current campaign schema or role differs')
    if campaign.get('requestedSeeds') != 200 or campaign.get('expectedReleaseSeeds') != 200:
        errors.append('Current campaign requires exactly 200 seeds')
    if campaign.get('complete') is not True or campaign.get('candidateUnchanged') is not True or not campaign.get('finishedAt'):
        errors.append('Current campaign is incomplete or the candidate changed')
    if campaign.get('errors') != [] or campaign.get('setupFailures') != []:
        errors.append('Current campaign reported a setup or execution failure')
    if any((campaign.get('candidate') or {}).get(key) != expected.get(key) for key in ('version', 'sourceSha256', 'zipSha256', 'dllSha256')):
        errors.append('Current campaign candidate and source identity differ')
    closure = campaign.get('consumed_inputs')
    required = ('faults.js', 'program.js', 'lifecycle.js', 'fuzz-state.js', 'session-diagnostics.js')
    if not isinstance(closure, dict) or not closure or not all(any(path.endswith('/' + name) for path in closure) for name in required):
        errors.append('Current immutable runner input closure is incomplete')
        closure = closure if isinstance(closure, dict) else {}
    for relative, digest in closure.items():
        try:
            if not isinstance(digest, str) or not re.fullmatch('[a-f0-9]{64}', digest):
                raise ValueError('Current consumed runner hash is invalid')
            reader.read(relative, digest, json_value=None, artifact=False)
        except (ValueError, OSError, UnicodeError) as error:
            errors.append(str(error))
    for job in campaign.get('jobs', []):
        try:
            if job.get('passed') is not True or type(job.get('exitCode')) is not int or job['exitCode'] != 0:
                raise ValueError('A current native batch did not pass')
            directory = Path(job['receiptDirectory']).resolve()
            if not directory.is_relative_to(root / '.test-results'):
                raise ValueError('Current native batch escaped owned test results')
            receipt = reader.reference(job['receipt'])
            if confined(root, job['receipt']['path']) != directory / 'journeys/lifecycle-search-receipt.json':
                raise ValueError('Current lifecycle receipt belongs to another run')
            summary, issues = native_run(reader, directory, expected, True)
            errors.extend(issues)
            first, count = job['firstSeed'], job['seeds']
            if type(first) is not int or type(count) is not int or not 1 <= count <= 12:
                raise ValueError('Current batch scope is invalid')
            if (receipt.get('passed') is not True or receipt.get('vocabulary') != ACTIONS or
                    receipt.get('setupFailures') != [] or not receipt.get('finishedAt') or
                    receipt.get('firstSeed') != first or receipt.get('seeds') != count or receipt.get('discoveries')):
                raise ValueError('Current lifecycle receipt is incomplete or contains a discovery')
            records = receipt['records']
            if [row.get('seed') for row in records] != list(range(first, first + count)):
                raise ValueError('Current batch seeds are incomplete or duplicated')
            journeys = directory / 'journeys'
            baseline = reader.read((journeys / 'lifecycle-server-baseline.json').relative_to(root))
            people = reader.read((directory / 'people.json').relative_to(root))
            for reference in records:
                seed = reference['seed']
                record = reader.reference(reference, journeys)
                seen.append(seed)
                steps = generated(seed)
                raw = record.get('rawDiagnostics') or {}
                if raw.get('nativeAuthTrace') is not None:
                    context = (reader, directory, summary, campaign.get('bundle'))
                    errors.extend(record_errors(record, steps, seed, True, auth_context=context))
                else:
                    if any(step['action'] == 'switch' for step in steps):
                        errors.append('Current account switch lacks native authentication capture')
                    errors.extend(record_errors(record, steps, seed, True))
                errors.extend(baseline_errors(record, baseline, people))
                for identifier in CLASSES:
                    if causal_witness(record, identifier, True):
                        documents = (record.get('lifecycle') or {}).get('documents') or []
                        starts = [doc.get('documentStartedAt') for doc in documents if isinstance(doc, dict)]
                        if starts and finite(starts[0]):
                            witnesses[identifier][seed] = starts[0]
        except (KeyError, ValueError, TypeError, OSError, AttributeError, UnicodeError, OverflowError) as error:
            errors.append(str(error))
    if sorted(seen) != list(range(1, 201)):
        errors.append('Missing or duplicate actual current normal-generator seeds 1..200')
    for identifier, seeds in witnesses.items():
        if len(seeds) < 2 or len(set(seeds.values())) < 2:
            errors.append('Fewer than two independent causal-success seeds/documents: ' + identifier)
    relative = campaign_path.relative_to(root).as_posix()
    return {
        'schema': 'velvetfin-current-discovery-audit/v1',
        'currentPassed': not errors, 'passed': not errors,
        'attemptedSeeds': len(seen),
        'causalSeeds': {key: sorted(value) for key, value in witnesses.items()},
        'candidate': expected, 'campaign': {'path': relative, 'sha256': reader.consumed[relative]},
        'errors': errors, 'consumed_inputs': reader.consumed,
    }
