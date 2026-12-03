"""Owned offline configuration must never change a shared native runtime."""
import json,os,subprocess,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from rig.offline_webroot import prepare_offline_webroot,verify_offline_webroot,digest
from release_evidence import ROOT

class OfflineWebroot(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name);self.source=self.root/'runtime/web';self.source.mkdir(parents=True);self.owned=self.root/'owned';self.owned.mkdir()
        self.config={'plugins':['htmlVideoPlayer/plugin','chromecastPlayer/plugin','youtubePlayer/plugin'],'themes':[{'id':'dark'}],'servers':['unchanged']}
        (self.source/'config.json').write_text(json.dumps(self.config));(self.source/'main.js').write_bytes(b'official native javascript');(self.source/'nested').mkdir();(self.source/'nested/style.css').write_bytes(b'official native css')
    def tearDown(self):self.temp.cleanup()
    def test_only_documented_plugin_is_removed_and_original_bytes_unchanged(self):
        original=(self.source/'config.json').read_bytes();target,receipt=prepare_offline_webroot(self.source,self.owned)
        self.assertEqual((self.source/'config.json').read_bytes(),original);self.assertEqual((self.owned/'offline-webroot-original-config.json').read_bytes(),original)
        expected={**self.config,'plugins':['htmlVideoPlayer/plugin','youtubePlayer/plugin']};self.assertEqual(json.loads((target/'config.json').read_bytes()),expected)
        self.assertFalse(os.path.samefile(self.source/'config.json',target/'config.json'));self.assertEqual((target/'main.js').read_bytes(),(self.source/'main.js').read_bytes());self.assertEqual([row['path'] for row in receipt['semanticDiff']],['/plugins']);self.assertTrue(verify_offline_webroot(receipt)['passed'])
    def test_cross_volume_copy_fallback_retains_all_other_native_bytes(self):
        with patch('rig.offline_webroot.os.link',side_effect=OSError('different filesystem')):target,receipt=prepare_offline_webroot(self.source,self.owned)
        self.assertTrue(all(row['mode']=='copy' for row in receipt['files'] if row['path']!='config.json'));self.assertTrue(verify_offline_webroot(receipt)['passed'])
    def test_destination_cannot_overlap_runtime_or_overwrite_previous_run(self):
        for target in [self.source,self.source.parent,self.source/'nested']:
            with self.assertRaises(ValueError):prepare_offline_webroot(self.source,target)
        prepare_offline_webroot(self.source,self.owned)
        with self.assertRaises(ValueError):prepare_offline_webroot(self.source,self.owned)
    def test_escaping_native_directory_link_is_rejected_before_copy(self):
        outside=self.root/'outside';outside.mkdir();(outside/'kept').write_bytes(b'private unrelated fixture')
        if os.name=='nt':subprocess.run(['node','-e','require("node:fs").symlinkSync(process.argv[1],process.argv[2],"junction")',str(outside),str(self.source/'escape')],check=True)
        else:(self.source/'escape').symlink_to(outside,target_is_directory=True)
        with self.assertRaises(ValueError):prepare_offline_webroot(self.source,self.owned)
        self.assertFalse((self.owned/'offline-native-web').exists());self.assertEqual((outside/'kept').read_bytes(),b'private unrelated fixture')
    def test_missing_or_ambiguous_plugin_schema_rejects_before_copy(self):
        for plugins in [None,{},['chromecastPlayer/plugin','plugins/chromecastPlayer/plugin'],[True]]:
            (self.source/'config.json').write_text(json.dumps({'plugins':plugins}))
            with self.assertRaises(ValueError):prepare_offline_webroot(self.source,self.owned)
            self.assertFalse((self.owned/'offline-native-web').exists())
    def test_preconfigured_offline_runtime_keeps_exact_config_bytes(self):
        self.config['plugins'].remove('chromecastPlayer/plugin');original=json.dumps(self.config).encode();(self.source/'config.json').write_bytes(original)
        target,receipt=prepare_offline_webroot(self.source,self.owned);self.assertEqual((target/'config.json').read_bytes(),original);self.assertEqual(receipt['semanticDiff'],[])
    def test_later_native_or_config_tampering_is_detected(self):
        target,receipt=prepare_offline_webroot(self.source,self.owned);(target/'config.json').write_text(json.dumps({**self.config,'plugins':[]}));self.assertFalse(verify_offline_webroot(receipt)['passed'])
        (self.source/'main.js').write_bytes(b'changed shared native bytes');self.assertFalse(verify_offline_webroot(receipt)['sourceUnchanged'])

if __name__=='__main__':unittest.main(verbosity=2)
