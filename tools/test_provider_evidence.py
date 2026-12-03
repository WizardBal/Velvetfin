"""Synthetic fixture readbacks cannot replace real native descriptor/policy evidence."""
import copy,json,tempfile,unittest
from pathlib import Path
from release_evidence import ROOT,sha256,write_receipt
from test_result_receipt import ReceiptResult
from rig.offline_providers import plan
from provider_evidence import errors,FILES

class ProviderEvidence(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name);self.options=json.loads((ROOT/'tools/fixtures/jellyfin/library-provider-options-12.2.json').read_text(encoding='utf-8'));config,types,policy=plan({'MetadataOptions':[]},self.options);self.summary={'tier':{'libraries':['Movies']}};self.proof={'passed':True,'errors':[],'actualConfiguration':config,'actualVirtualFolders':[{'Name':'Movies','LibraryOptions':{'EnableInternetProviders':False,'TypeOptions':copy.deepcopy(types)}}],'expectedTypes':types,'policy':policy};self.write()
 def tearDown(self):self.temp.cleanup()
 def write(self):
  for folder in self.proof['actualVirtualFolders']:
   for field,key in [('DisabledSubtitleFetchers','disabledSubtitleFetchers'),('DisabledLyricFetchers','disabledLyricFetchers'),('DisabledMediaSegmentProviders','disabledMediaSegmentProviders')]:folder['LibraryOptions'].setdefault(field,copy.deepcopy(self.proof['policy'][key]))
  for name,value in zip(FILES,[self.options,self.proof]):(self.root/name).write_text(json.dumps(value),encoding='utf-8',newline='\n')
  self.inputs={name:sha256(self.root/name) for name in FILES}
 def test_descriptor_derived_exact_policy_and_every_actual_library_are_required(self):self.assertEqual(errors(self.summary,self.root,self.root,self.inputs),[])
 def test_positive_flags_cannot_hide_remote_metadata_or_an_unconfigured_library(self):
  original=copy.deepcopy(self.proof)
  for edit in [lambda p:p['actualVirtualFolders'][0]['LibraryOptions']['TypeOptions'][0].update(MetadataFetchers=['TheMovieDb']),lambda p:p['actualConfiguration'].update(PluginRepositories=[{'Url':'https://example.invalid'}]),lambda p:p['actualVirtualFolders'][0]['LibraryOptions'].update(EnableInternetProviders=True),lambda p:p['actualVirtualFolders'].clear(),lambda p:p.update(expectedTypes=[]),lambda p:p['policy'].update(remoteProviderNames=[])]:
   self.proof=copy.deepcopy(original);edit(self.proof);self.write();self.assertTrue(errors(self.summary,self.root,self.root,self.inputs))
 def test_changed_or_unbound_readback_and_missing_descriptor_family_reject(self):
  self.inputs[FILES[0]]='a'*64;self.assertTrue(errors(self.summary,self.root,self.root,self.inputs));self.options['ByContentType'].pop('music');self.write();self.assertTrue(errors(self.summary,self.root,self.root,self.inputs))
 def test_empty_runtime_proves_global_descriptor_policy_without_inventing_library_checks(self):
  self.summary['tier']['libraries']=[];self.proof['actualVirtualFolders']=[];self.write();self.assertEqual(errors(self.summary,self.root,self.root,self.inputs),[])
 def test_disabled_auxiliary_provider_and_duplicate_type_cannot_hide_in_positive_readback(self):
  for descriptor in ['SubtitleFetchers','LyricFetchers','MediaSegmentProviders']:self.options[descriptor]=[{'Name':'unit-only remote '+descriptor}]
  config,types,policy=plan({'MetadataOptions':[]},self.options);self.proof.update(actualConfiguration=config,expectedTypes=types,policy=policy)
  for field,key in [('DisabledSubtitleFetchers','disabledSubtitleFetchers'),('DisabledLyricFetchers','disabledLyricFetchers'),('DisabledMediaSegmentProviders','disabledMediaSegmentProviders')]:self.proof['actualVirtualFolders'][0]['LibraryOptions'][field]=copy.deepcopy(policy[key])
  self.write();original=copy.deepcopy(self.proof)
  self.assertEqual(errors(self.summary,self.root,self.root,self.inputs),[])
  for field in ['DisabledSubtitleFetchers','DisabledLyricFetchers','DisabledMediaSegmentProviders']:
   self.proof=copy.deepcopy(original);self.proof['actualVirtualFolders'][0]['LibraryOptions'][field]=[];self.write();self.assertTrue(errors(self.summary,self.root,self.root,self.inputs))
  self.proof=original;values=self.proof['actualVirtualFolders'][0]['LibraryOptions']['TypeOptions'];values.append(copy.deepcopy(values[0]));self.write();self.assertTrue(errors(self.summary,self.root,self.root,self.inputs))
  self.proof=copy.deepcopy(original);metadata=self.proof['actualConfiguration']['MetadataOptions'];metadata.insert(0,{**copy.deepcopy(metadata[0]),'DisabledMetadataFetchers':[]});self.write();self.assertTrue(errors(self.summary,self.root,self.root,self.inputs))
 def test_missing_actual_readback_is_rejected_even_with_runtime_positive_flags(self):
  (self.root/FILES[1]).unlink();self.summary.update(passed=True,releaseEligible=True);self.assertTrue(errors(self.summary,self.root,self.root,self.inputs))

if __name__=='__main__':
 inputs=[Path(__file__),ROOT/'tools/provider_evidence.py',ROOT/'tools/rig/offline_providers.py',ROOT/'tools/fixtures/jellyfin/library-provider-options-12.2.json',ROOT/'tools/test_result_receipt.py'];before={path.relative_to(ROOT).as_posix():sha256(path) for path in inputs};result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(ProviderEvidence));changed=[key for key,value in before.items() if sha256(ROOT/key)!=value];write_receipt(ROOT/'.test-results/provider-evidence-tooling-verification.json',{'passed':result.wasSuccessful() and not changed,'tests':result.records,'hashes':before,'changedInputs':changed});raise SystemExit(0 if result.wasSuccessful() and not changed else 1)
