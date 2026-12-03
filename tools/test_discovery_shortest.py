import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import discovery_evidence as evidence


class Reader:
    def reference(self, reference, _directory):
        return reference


class ShortestAuditTest(unittest.TestCase):
    def audit(self, proof):
        finding = {'minimized': ['b'], 'shortestProof': proof}
        with patch.object(evidence, 'record_errors', return_value=[]), patch.object(evidence, 'diagnostic_errors', return_value=[]), patch.object(evidence, 'baseline_errors', return_value=[]), patch.object(evidence, 'causal_witness', side_effect=lambda record, _: record['reproduced']):
            evidence.audit_shortest(Reader(), finding, {'steps': ['a', 'b']}, 'class', 1, Path('.'), {}, {})

    def test_missing_shorter_native_record_is_rejected(self):
        proof = {'complete': True, 'indices': [1], 'steps': ['b'], 'trials': [{'indices': [1], 'steps': ['b'], 'outcome': 'reproduced', 'reference': {'reproduced': True}}]}
        with self.assertRaises(ValueError):
            self.audit(proof)

    def test_complete_enumeration_is_accepted(self):
        proof = {'complete': True, 'indices': [1], 'steps': ['b'], 'trials': [
            {'indices': [], 'steps': [], 'outcome': 'not-reproduced', 'reference': {'reproduced': False}},
            {'indices': [0], 'steps': ['a'], 'outcome': 'not-reproduced', 'reference': {'reproduced': False}},
            {'indices': [1], 'steps': ['b'], 'outcome': 'reproduced', 'reference': {'reproduced': True}},
        ]}
        self.audit(proof)

if __name__ == '__main__':
    unittest.main()
