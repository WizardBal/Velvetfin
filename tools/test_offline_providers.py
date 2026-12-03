"""Offline provider configuration contracts against actual native descriptors."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import unittest
from release_evidence import ROOT,capture_inputs,write_receipt
from test_result_receipt import ReceiptResult
sys.path.insert(0,str(ROOT/'tools/rig'))
from offline_providers import plan,verify,FIXTURE_PROVIDER,LOCAL_IMAGES
FIXTURE=ROOT/'tools/fixtures/jellyfin/library-provider-options-12.2.json'


class OfflineProviders(unittest.TestCase):
    def setUp(self):
        self.available=json.loads(FIXTURE.read_text(encoding='utf-8'))
        self.configuration={'MetadataOptions':[{'ItemType':'Movie','DisabledMetadataFetchers':['existing-disabled'],'DisabledImageFetchers':[]}], 'PluginRepositories':[{'Url':'https://fixture.invalid'}]}

    def test_actual_provider_descriptors_disable_remote_lookups_and_preserve_local_and_fixture_providers(self):
        original=deepcopy(self.configuration);config,types,proof=plan(original,self.available)
        self.assertEqual(original,self.configuration);self.assertEqual(config['PluginRepositories'],[])
        self.assertIn('Artwork Repository',proof['remoteProviderNames']);self.assertIn('TheAudioDB',proof['remoteProviderNames'])
        self.assertIn('MusicBrainz',proof['remoteProviderNames']);self.assertNotIn(FIXTURE_PROVIDER,proof['remoteProviderNames'])
        for value in types:
            self.assertEqual(value['MetadataFetchers'],[])
            self.assertTrue(set(value['ImageFetchers'])<=LOCAL_IMAGES|{FIXTURE_PROVIDER})
            self.assertTrue(set(value['SimilarItemProviders'])<={'Local Genre/Tag'})
        native={value['Type']:value for value in types}
        self.assertEqual(native['Movie']['ImageFetchers'],[FIXTURE_PROVIDER,'Screen Grabber'])
        self.assertEqual(native['Audio']['ImageFetchers'],[FIXTURE_PROVIDER,'Image Extractor'])
        self.assertEqual(native['Studio']['ImageFetchers'],[FIXTURE_PROVIDER])
        self.assertTrue(any('existing-disabled' in value['DisabledMetadataFetchers'] for value in config['MetadataOptions'] if value['ItemType']=='Movie'))

    def test_missing_ambiguous_or_invalid_native_descriptors_fail_closed(self):
        for change in [lambda p:p['ByContentType'].pop('music'),
                       lambda p:p['ByContentType']['movies'].update(TypeOptions=[]),
                       lambda p:p['ByContentType']['movies']['TypeOptions'][0]['ImageFetchers'].append({'Name':'','DefaultEnabled':True}),
                       lambda p:p['ByContentType']['movies']['TypeOptions'][0]['ImageFetchers'].append(deepcopy(p['ByContentType']['movies']['TypeOptions'][0]['ImageFetchers'][0]))]:
            value=deepcopy(self.available);change(value)
            with self.assertRaises(ValueError):plan(self.configuration,value)

    def test_extra_library_kinds_require_their_native_descriptors_and_disable_new_remote_providers(self):
        available=deepcopy(self.available)
        # Additional native-shaped descriptors are explicit model data, not part
        # of the captured 12.2 fixture or its provenance.
        descriptor=lambda kind:{'Type':kind,'MetadataFetchers':[{'Name':'Remote book metadata','DefaultEnabled':True}],
            'ImageFetchers':[{'Name':'Remote book cover','DefaultEnabled':True}], 'SimilarItemProviders':[], 'DefaultImageOptions':[]}
        available['ByContentType']['books']={'TypeOptions':[descriptor('Book'),descriptor('AudioBook')]}
        available['ByContentType']['musicvideos']=deepcopy(available['ByContentType']['music'])
        required=list(available['ByContentType'])
        config,types,proof=plan(self.configuration,available,required_content_types=required)
        native={value['Type']:value for value in types}
        for kind in ['Book','AudioBook']:
            self.assertEqual(native[kind]['MetadataFetchers'],[]);self.assertEqual(native[kind]['ImageFetchers'],[])
        self.assertTrue({'Remote book metadata','Remote book cover'}<=set(proof['remoteProviderNames']))
        libraries=[{'Name':'Books','LibraryOptions':{'TypeOptions':deepcopy(types)}}]
        self.assertEqual(verify(config,libraries,types,proof['remoteProviderNames'],['Books']),[])
        for omitted in ['books','musicvideos']:
            broken=deepcopy(available);broken['ByContentType'].pop(omitted)
            with self.assertRaises(ValueError):plan(self.configuration,broken,required_content_types=required)
        for missing in ['Book','AudioBook','Photo','MusicVideo']:
            broken=deepcopy(available)
            for group in broken['ByContentType'].values():group['TypeOptions']=[item for item in group['TypeOptions'] if item['Type']!=missing]
            with self.assertRaises(ValueError):plan(self.configuration,broken,required_content_types=required)

    def test_requested_library_kinds_cannot_drop_the_standard_offline_coverage(self):
        for required in [[],['books'],['movies']*6]:
            with self.assertRaises(ValueError):plan(self.configuration,self.available,required_content_types=required)

    def test_actual_readback_must_match_every_library_provider_allow_list_and_global_disable_list(self):
        config,types,proof=plan(self.configuration,self.available)
        libraries=[{'Name':'Movies','LibraryOptions':{'TypeOptions':deepcopy(types)}}]
        self.assertEqual(verify(config,libraries,types,proof['remoteProviderNames'],['Movies']),[])
        for change in [lambda c,l:l[0]['LibraryOptions']['TypeOptions'][0].update(MetadataFetchers=['TheMovieDb']),
                       lambda c,l:l[0]['LibraryOptions']['TypeOptions'][0].update(ImageFetchers=['TheMovieDb']),
                       lambda c,l:c.update(PluginRepositories=[{'Url':'https://fixture.invalid'}]),
                       lambda c,l:c['MetadataOptions'][0].update(DisabledImageFetchers=[]),
                       lambda c,l:l.append(deepcopy(l[0]))]:
            changed_config,changed_libraries=deepcopy(config),deepcopy(libraries);change(changed_config,changed_libraries)
            self.assertTrue(verify(changed_config,changed_libraries,types,proof['remoteProviderNames'],['Movies']))


if __name__=='__main__':
    files=[Path(__file__),ROOT/'tools/rig/offline_providers.py',FIXTURE,FIXTURE.with_suffix('.provenance.json'),ROOT/'tools/release_evidence.py',ROOT/'tools/test_result_receipt.py']
    before=capture_inputs(files);result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(OfflineProviders))
    passed=result.wasSuccessful() and not result.skipped and before==capture_inputs(files)
    write_receipt(ROOT/'.test-results/offline-provider-tooling-verification.json',{'passed':passed,'tests':result.records,'consumed_inputs':before})
    raise SystemExit(0 if passed else 1)
