"""Frozen diagnostic ownership replay; never a performance budget qualifier."""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import sys

from perf.ownership_evidence import derive, verify_warmup, strict_equal, measurement_proof
from release_evidence import ROOT, identity, capture_inputs


def frozen_roots():
    """Require actual data roots and retained code; no live namespace fallback."""
    actual = Path(os.environ['VELVETFIN_WORKSPACE_ROOT']).resolve()
    bundle = Path(__file__).resolve().parents[2]
    if ROOT != actual or bundle.parent != actual / '.test-results/rig-inputs':
        raise ValueError('Diagnostic helper must execute retained code against its actual data root')
    if not any(type(finder).__name__ == 'FrozenTools' and getattr(finder, 'bundle', None) == bundle and getattr(finder, 'workspace', None) == actual for finder in sys.meta_path):
        raise ValueError('Diagnostic helper requires the installed frozen Python import guard')
    for module in tuple(sys.modules.values()):
        locations = list(getattr(module, '__path__', ()))
        if getattr(module, '__file__', None):
            locations.append(module.__file__)
        if any(Path(location).resolve().is_relative_to(actual / 'tools') for location in locations):
            raise ValueError('Live workspace tool module or namespace is forbidden')
    return actual, bundle


def audit(provenance, raw, *, root, bundle):
    """Recompute warmup, denominator, classes, bytes and duplicates independently."""
    options = provenance['ownershipInputs']
    record = {'raw': raw, 'network': provenance['network'], 'ownershipInputs': options, 'warmup': provenance['network']['preReloadWarmup']}
    root, bundle = Path(root).resolve(), Path(bundle).resolve()
    if bundle.parent != root / '.test-results/rig-inputs':
        raise ValueError('Measurement creator requires the actual retained helper bundle')
    creator = bundle / 'plugin/tools/rig/e2e/metrics.js'
    consumed = capture_inputs([creator], root=root)
    measurement_proof(record, root, consumed)
    bounds = verify_warmup(record)
    ledger, totals, duplicates = derive(record, options['base'], options['nativeWebProfile'], options['trustedInstrumentationSources'])
    declared = provenance['ownership']
    if len(ledger) != len(declared['ledger']) or not all(all(strict_equal(row.get(key), value) for key, value in expected.items()) for expected, row in zip(ledger, declared['ledger'])):
        raise ValueError('Independent native ownership ledger differs')
    if not strict_equal(totals, declared['totals']) or not strict_equal(duplicates, declared['globalDuplicates']) or not strict_equal(bounds, declared['initialWorkerCompletionBounds']):
        raise ValueError('Independent ownership totals, duplicate or completion bounds differ')
    if duplicates or any(row['charged'] != (0 if row['class'] == 'native-proven' else 1) for row in ledger):
        raise ValueError('Actual duplicates remain or unproven ownership was not charged')
    return {'diagnosticOnly': True, 'complete': True, 'measurementCreator': {'path': str(creator), 'sha256': consumed[creator.relative_to(root).as_posix()]}, 'ledger': ledger, 'totals': totals, 'globalDuplicates': duplicates, 'initialWorkerCompletionBounds': bounds}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument('--identity', action='store_true')
    modes.add_argument('--audit', action='store_true')
    parser.add_argument('--archive', type=Path)
    parser.add_argument('--provenance', type=Path)
    parser.add_argument('--raw', type=Path)
    args = parser.parse_args()
    actual, bundle = frozen_roots()
    if args.identity:
        if args.archive is None:
            parser.error('--identity requires --archive')
        result = {'diagnosticOnly': True, 'identity': identity(actual, args.archive.resolve(), include_tests=False)}
    else:
        if args.provenance is None or args.raw is None:
            parser.error('--audit requires --provenance and --raw')
        result = audit(json.loads(args.provenance.read_bytes()), json.loads(args.raw.read_bytes()), root=actual, bundle=bundle)
    result.update(dataRoot=str(actual), codeBundle=str(bundle))
    print(json.dumps(result))


if __name__ == '__main__':
    main()
