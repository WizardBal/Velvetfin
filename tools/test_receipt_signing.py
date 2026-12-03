"""Verify public release attestation rejects altered bytes and untrusted keys."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from test_result_receipt import ReceiptResult
from release_evidence import write_receipt, sha256

ROOT = Path(__file__).resolve().parents[1]


class Signing(unittest.TestCase):
    # proves: VF-0402
    def test_exact_receipt_and_pinned_key_are_required(self):
        with tempfile.TemporaryDirectory(prefix='signing-', dir=ROOT / '.test-results') as temporary:
            directory = Path(temporary)
            key = directory / 'key'
            other = directory / 'other'
            receipt = directory / 'receipt.json'

            def run(*arguments):
                return subprocess.run(['node', str(ROOT / 'tools/sign_receipts.cjs'), *map(str, arguments)],
                    capture_output=True, text=True, encoding='utf-8', cwd=ROOT)

            self.assertEqual(run('init', '--key-dir', key).returncode, 0)
            self.assertNotEqual(run('init', '--key-dir', key).returncode, 0)
            self.assertEqual(run('init', '--key-dir', other).returncode, 0)
            original = json.dumps({'passed': True, 'level': 3, 'identity': {'sourceSha256': 'fixture'}}).encode()
            receipt.write_bytes(original)
            self.assertEqual(run('sign', '--receipt', receipt, '--private-key', key / 'private-key.pem').returncode, 0)
            self.assertEqual(run('verify', '--receipt', receipt, '--public-key', key / 'public-key.pem').returncode, 0)
            self.assertNotEqual(run('verify', '--receipt', receipt, '--public-key', other / 'public-key.pem').returncode, 0)
            receipt.write_bytes(original + b'\n')
            self.assertNotEqual(run('verify', '--receipt', receipt, '--public-key', key / 'public-key.pem').returncode, 0)
            receipt.write_bytes(original)
            signature = Path(str(receipt) + '.sig')
            document = json.loads(signature.read_text(encoding='utf-8'))
            document['signature'] = 'A' * 88
            signature.write_text(json.dumps(document), encoding='utf-8')
            self.assertNotEqual(run('verify', '--receipt', receipt, '--public-key', key / 'public-key.pem').returncode, 0)
            receipt.write_text('{"passed":false}', encoding='utf-8')
            self.assertNotEqual(run('sign', '--receipt', receipt, '--private-key', key / 'private-key.pem').returncode, 0)


if __name__ == '__main__':
    result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(Signing))
    inputs=[Path(__file__),ROOT/'tools/sign_receipts.cjs',ROOT/'tools/test_result_receipt.py']
    write_receipt(ROOT/'.test-results/signing-verification.json',{'passed':result.wasSuccessful(),'tests':result.records,
        'hashes':{path.relative_to(ROOT).as_posix():sha256(path) for path in inputs}})
    raise SystemExit(0 if result.wasSuccessful() else 1)
