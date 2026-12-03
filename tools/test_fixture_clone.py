"""Actual clone-local hardlinks must not consume shared cache link capacity."""
import os,tempfile,unittest
from pathlib import Path
from release_evidence import ROOT
from rig.fixture_clone import clone_fixture
from rig.library_fingerprint import fingerprint

class FixtureClone(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name);self.source=self.root/'cache';self.source.mkdir()
        self.first=self.source/'clip-0.mkv';self.first.write_bytes(b'actual fixture media'*100)
        for index in range(1,12):os.link(self.first,self.source/f'clip-{index}.mkv')
        (self.source/'movie.nfo').write_bytes(b'original metadata');os.link(self.source/'movie.nfo',self.source/'other.nfo');(self.source/'logo.png').write_bytes(b'original logo')
    def tearDown(self):self.temp.cleanup()
    def test_real_link_counts_use_bounded_local_shards_and_leave_source_unchanged(self):
        original=fingerprint(self.source);before=self.first.stat().st_nlink;target=self.root/'clone';proof=clone_fixture(self.source,target,link_cap=3)
        self.assertEqual(before,self.first.stat().st_nlink);self.assertEqual(original,fingerprint(self.source));self.assertEqual(original,fingerprint(target));self.assertTrue(proof['sourceLinksUnchanged']);self.assertEqual(proof['localShards'],4);self.assertEqual(proof['hardlinked'],8)
        self.assertTrue(all(row['actualLinks']==3 for row in proof['cloneLinkCounts']));self.assertFalse(os.path.samefile(self.first,target/'clip-0.mkv'))
    def test_mutable_metadata_and_logos_are_independent_even_when_cache_names_alias(self):
        target=self.root/'clone';clone_fixture(self.source,target);self.assertFalse(os.path.samefile(target/'movie.nfo',target/'other.nfo'));self.assertFalse(os.path.samefile(self.source/'logo.png',target/'logo.png'))
        (target/'movie.nfo').write_bytes(b'owned edit');self.assertEqual((self.source/'movie.nfo').read_bytes(),b'original metadata');self.assertEqual((target/'other.nfo').read_bytes(),b'original metadata')
    def test_real_nine_hundred_link_source_retains_its_capacity(self):
        for index in range(12,900):os.link(self.first,self.source/f'clip-{index}.mkv')
        self.assertEqual(self.first.stat().st_nlink,900);target=self.root/'clone';proof=clone_fixture(self.source,target)
        self.assertEqual(self.first.stat().st_nlink,900);self.assertEqual(proof['localShards'],1);self.assertEqual(proof['hardlinked'],899);self.assertEqual(proof['cloneLinkCounts'][0]['actualLinks'],900);self.assertFalse(os.path.samefile(self.first,target/'clip-0.mkv'))
    def test_overlapping_existing_or_invalid_link_cap_rejects(self):
        for target in [self.source,self.source/'inside',self.root]:
            with self.assertRaises(ValueError):clone_fixture(self.source,target)
        for limit in [True,0,1,901]:
            with self.assertRaises(ValueError):clone_fixture(self.source,self.root/'clone',limit)

if __name__=='__main__':unittest.main(verbosity=2)
