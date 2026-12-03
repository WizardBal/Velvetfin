"""Fixture manifests cannot stand in for the media and metadata actually read."""
import os,tempfile,unittest
from pathlib import Path
from rig.library_fingerprint import fingerprint
from release_evidence import capture_inputs,write_receipt
from test_result_receipt import ReceiptResult
ROOT=Path(__file__).resolve().parents[1]

class Fingerprints(unittest.TestCase):
    def test_changed_metadata_or_bytes_change_the_root_without_changing_the_manifest(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary);(root/'manifest.json').write_text('{}');(root/'movie.nfo').write_text('original');before=fingerprint(root)
            (root/'movie.nfo').write_text('different');self.assertNotEqual(before,fingerprint(root));(root/'movie.nfo').write_text('original');self.assertEqual(before,fingerprint(root));(root/'manifest.json').write_text('{"claim":"anything"}');self.assertEqual(before,fingerprint(root))
    def test_names_and_hard_links_are_part_of_the_actual_input(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            root=Path(temporary);first=root/'clip.mkv';first.write_bytes(b'actual media');os.link(first,root/'second.mkv');before=fingerprint(root);self.assertEqual(before['files'],2);(root/'second.mkv').rename(root/'renamed.mkv');self.assertNotEqual(before,fingerprint(root))
    def test_missing_root_is_rejected(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temporary:
            with self.assertRaises(ValueError):fingerprint(Path(temporary)/'absent')

if __name__=='__main__':
    inputs=[Path(__file__),ROOT/'tools/rig/library_fingerprint.py',ROOT/'tools/test_result_receipt.py',ROOT/'tools/release_evidence.py'];consumed=capture_inputs(inputs)
    result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(Fingerprints))
    passed=result.wasSuccessful() and capture_inputs(inputs)==consumed
    write_receipt(ROOT/'.test-results/library-fingerprint-verification.json',{'passed':passed,'tests':result.records,'consumed_inputs':consumed})
    raise SystemExit(0 if passed else 1)
