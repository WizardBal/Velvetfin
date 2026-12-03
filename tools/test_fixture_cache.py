"""A fixture manifest is not proof until source and copied bytes both match."""
import json,shutil,tempfile,unittest
from pathlib import Path
from release_evidence import ROOT
from rig.rig import verify_fixture_cache,verify_cloned_fixture
from rig.library_fingerprint import fingerprint

class FixtureCache(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name);self.source=self.root/'cache';self.source.mkdir();(self.source/'media.nfo').write_bytes(b'original metadata');self.manifest={'tier':'small','fixtureFormat':2,'fileFingerprint':fingerprint(self.source)};self.save()
    def save(self):(self.source/'manifest.json').write_text(json.dumps(self.manifest))
    def tearDown(self):self.temp.cleanup()
    def test_source_and_clone_require_matching_actual_bytes_before_replacements(self):
        generated,proof=verify_fixture_cache(self.source,'small');clone=self.root/'clone';shutil.copytree(self.source,clone);proof=verify_cloned_fixture(clone,proof);self.assertTrue(proof['copyVerifiedBeforeHealthyArt']);self.assertEqual(proof['sourceFingerprint'],proof['copiedFingerprint'])
    def test_changed_source_bytes_or_unverified_old_cache_reject(self):
        (self.source/'media.nfo').write_bytes(b'changed payload')
        with self.assertRaisesRegex(RuntimeError,'actual bytes'):verify_fixture_cache(self.source,'small')
        self.manifest['fixtureFormat']=1;self.save()
        with self.assertRaisesRegex(RuntimeError,'verified format2'):verify_fixture_cache(self.source,'small')
    def test_tampered_copy_or_manifest_is_not_a_valid_fixture(self):
        _,proof=verify_fixture_cache(self.source,'small');clone=self.root/'clone';shutil.copytree(self.source,clone);(clone/'media.nfo').write_bytes(b'tampered copied payload')
        with self.assertRaisesRegex(RuntimeError,'copied fixture'):verify_cloned_fixture(clone,proof)
        (clone/'media.nfo').write_bytes(b'original metadata');(clone/'manifest.json').write_text('{}')
        with self.assertRaisesRegex(RuntimeError,'manifest'):verify_cloned_fixture(clone,proof)

if __name__=='__main__':unittest.main(verbosity=2)
