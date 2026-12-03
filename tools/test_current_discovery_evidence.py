"""Current discovery aggregation tests; native ledgers are tested separately."""
import copy
import hashlib
import json
import shutil
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import current_discovery_evidence as current
import discovery_evidence as discovery

ROOT = Path(__file__).resolve().parents[1]


class CurrentCampaign(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=ROOT / '.test-results')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.output = self.root / '.test-results'
        self.output.mkdir()
        self.expected = {'version': '1.2.0.26', 'sourceSha256': 'a' * 64,
                         'zipSha256': 'b' * 64, 'dllSha256': 'c' * 64}
        self.archive = self.root / 'candidate.zip'
        self.archive.write_bytes(b'fixture archive; identity mocked')
        closure = {}
        for name in ['faults.js', 'program.js', 'lifecycle.js', 'fuzz-state.js', 'session-diagnostics.js']:
            path = self.output / 'bundle' / name
            path.parent.mkdir(exist_ok=True)
            path.write_text(name, encoding='utf-8')
            closure[path.relative_to(self.root).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
        jobs = []
        for first in range(1, 201, 12):
            count = min(12, 201 - first)
            directory = self.output / 'rig-receipts' / ('job-' + str(first))
            journeys = directory / 'journeys'
            journeys.mkdir(parents=True)
            (directory / 'people.json').write_text('{}', encoding='utf-8')
            (journeys / 'lifecycle-server-baseline.json').write_text('{}', encoding='utf-8')
            records = []
            for seed in range(first, first + count):
                path = journeys / (str(seed) + '.json')
                record = {'seed': seed, 'lifecycle': {'documents': [{'documentStartedAt': seed}]}}
                if any(step['action'] == 'switch' for step in discovery.generated(seed)):
                    record['rawDiagnostics'] = {'nativeAuthTrace': {'schema': 'native-auth-cdp/v2'}}
                path.write_text(json.dumps(record), encoding='utf-8')
                records.append({'seed': seed, 'path': path.name, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()})
            receipt = journeys / 'lifecycle-search-receipt.json'
            receipt.write_text(json.dumps({'passed': True, 'vocabulary': discovery.ACTIONS, 'setupFailures': [],
                                           'finishedAt': 'done', 'firstSeed': first, 'seeds': count,
                                           'discoveries': [], 'records': records}), encoding='utf-8')
            jobs.append({'passed': True, 'exitCode': 0, 'firstSeed': first, 'seeds': count,
                         'receiptDirectory': str(directory),
                         'receipt': {'path': receipt.relative_to(self.root).as_posix(),
                                     'sha256': hashlib.sha256(receipt.read_bytes()).hexdigest()}})
        self.campaign = self.output / 'campaign.json'
        self.data = {'schema': 'velvetfin-current-discovery/v1', 'role': 'current-candidate-200-seed',
                     'candidate': self.expected, 'requestedSeeds': 200, 'expectedReleaseSeeds': 200,
                     'complete': True, 'candidateUnchanged': True, 'finishedAt': 'done',
                     'errors': [], 'setupFailures': [], 'consumed_inputs': closure, 'jobs': jobs}

    def audit(self, data=None, witness=True):
        self.campaign.write_text(json.dumps(data or self.data), encoding='utf-8')
        with patch.object(current, 'archive_identity', return_value=self.expected), \
             patch.object(current, 'native_run', return_value=({}, [])), \
             patch.object(current, 'record_errors', return_value=[]), \
             patch.object(current, 'baseline_errors', return_value=[]), \
             patch.object(current, 'causal_witness', return_value={'native': True} if witness else None):
            return current.audit_current_campaign(self.root, self.campaign, self.archive, self.expected)

    def test_exact_200_batches_and_two_witnesses_are_required(self):
        result = self.audit()
        self.assertTrue(result['passed'], result['errors'])
        self.assertEqual(result['attemptedSeeds'], 200)
        for change in [lambda d: d.update(jobs=d['jobs'][:-1]),
                       lambda d: d['jobs'].append(copy.deepcopy(d['jobs'][0])),
                       lambda d: d.update(candidateUnchanged=False),
                       lambda d: d['candidate'].update(version='1.2.0.25'),
                       lambda d: d['jobs'][0].update(exitCode=1),
                       lambda d: d['consumed_inputs'].clear()]:
            altered = copy.deepcopy(self.data)
            change(altered)
            self.assertFalse(self.audit(altered)['passed'])
        self.assertFalse(self.audit(witness=False)['passed'])

    def test_current_campaign_rejects_switched_seed_without_native_auth_capture(self):
        job = self.data['jobs'][0]
        directory = Path(job['receiptDirectory']) / 'journeys'
        receipt = directory / 'lifecycle-search-receipt.json'
        batch = json.loads(receipt.read_bytes())
        reference = next(row for row in batch['records']
                         if any(step['action'] == 'switch' for step in discovery.generated(row['seed'])))
        path = directory / reference['path']
        record = json.loads(path.read_bytes())
        record.pop('rawDiagnostics')
        path.write_text(json.dumps(record), encoding='utf-8')
        reference['sha256'] = hashlib.sha256(path.read_bytes()).hexdigest()
        receipt.write_text(json.dumps(batch), encoding='utf-8')
        job['receipt']['sha256'] = hashlib.sha256(receipt.read_bytes()).hexdigest()
        result = self.audit()
        self.assertFalse(result['passed'])
        self.assertIn('Current account switch lacks native authentication capture', result['errors'])

    def test_fake_positive_current_receipt_without_raw_selection_is_rejected(self):
        proof = {'schema_version': 2, 'role': 'velvetfin-current-discovery', 'passed': True,
                 'currentPassed': True, 'tests': [{'name': name, 'passed': True} for name in discovery.CURRENT_QUALIFICATION_NAMES],
                 'discovery_evidence': {'selection': {'path': '.test-results/missing.json', 'sha256': '0' * 64}},
                 'consumed_inputs': {}}
        self.assertTrue(discovery.gaps(self.root, proof, self.expected))

    def test_current_selection_and_qualifiers_are_bound_and_reaudited(self):
        for relative in (*discovery.QUALIFIER_INPUTS, 'tools/current_discovery_evidence.py'):
            path = self.root / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('unit-only source', encoding='utf-8')
        shutil.copy2(ROOT / 'tools/unit-inputs.json', self.root / 'tools/unit-inputs.json')
        self.campaign.write_text('{}', encoding='utf-8')
        (self.output / 'controls-verification.json').write_text('{}', encoding='utf-8')
        selection = self.output / 'current-discovery-inputs.json'
        reference = lambda path: {'path': path.relative_to(self.root).as_posix(),
                                  'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
        selection.write_text(json.dumps({'schema': 'velvetfin-current-discovery-inputs/v1',
                                         'campaign': reference(self.campaign),
                                         'candidateZip': reference(self.archive)}), encoding='utf-8')
        audited = {'passed': True, 'currentPassed': True, 'errors': [], 'consumed_inputs': {}}
        with patch.object(discovery, 'identity', return_value=self.expected), \
             patch.object(current, 'audit_current_campaign', return_value=audited) as replay, \
             patch.object(current, 'control_sensitivity_errors', return_value=[]):
            proof = discovery.release_receipt(self.root, selection, self.archive)
            self.assertEqual(discovery.gaps(self.root, proof, self.expected), [])
            self.assertEqual(replay.call_count, 2)
            self.archive.write_bytes(b'tampered')
            self.assertTrue(discovery.gaps(self.root, proof, self.expected))
            self.archive.write_bytes(b'fixture archive; identity mocked')
            helper = self.root / 'tools/flat_package.py'
            helper.write_text('tampered identity validator', encoding='utf-8')
            self.assertTrue(discovery.gaps(self.root, proof, self.expected), 'the archive validator is bound to the receipt')
            helper.write_text('unit-only source', encoding='utf-8')
            (self.root / 'tools/current_discovery_evidence.py').write_text('tampered', encoding='utf-8')
            self.assertTrue(discovery.gaps(self.root, proof, self.expected))

    def test_missing_unbound_or_uncaught_negative_controls_fail(self):
        rows = [{'control': name, 'passed': True, 'exit_code': 1, 'caught_by': ['actual assertion'], 'error': ''}
                for name in current.REQUIRED_CONTROLS]
        proof = {'passed': True, 'gaps': [], 'baseline': {'unit': True}, 'tests': rows}
        with patch.object(current, 'freshness', return_value=[]), \
             patch('release_counts.control_counts', return_value=({}, [])):
            self.assertEqual(current.control_sensitivity_errors(self.root, proof, self.archive), [])
            for mutate in [lambda p: p['tests'].pop(), lambda p: p['baseline'].update(unit=False),
                           lambda p: p['tests'][0].update(exit_code=0), lambda p: p['tests'][0].update(caught_by=[])]:
                bad = copy.deepcopy(proof)
                mutate(bad)
                self.assertTrue(current.control_sensitivity_errors(self.root, bad, self.archive))
        with patch.object(current, 'freshness', return_value=['stale source']), \
             patch('release_counts.control_counts', return_value=({}, [])):
            self.assertIn('stale source', current.control_sensitivity_errors(self.root, proof, self.archive))


if __name__ == '__main__':
    unittest.main(verbosity=2)
