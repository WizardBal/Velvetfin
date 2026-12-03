"""Raw-format disk-full case replay tests (no native process required)."""
import hashlib,json,tempfile,unittest
from pathlib import Path
import subprocess
import sys
from unittest.mock import patch
import disk_full_evidence as evidence


class NativeDispatchTest(unittest.TestCase):
    def test_disk_full_phase_uses_the_owned_prepared_installation(self):
        # Run in the same import layout as the standalone native rig command.
        cases = ('test_prepared_file_identity_mismatch_is_rejected',
                 'test_all_required_runtime_paths_are_distinct',
                 'test_baseline_and_exhausted_dispatch_old_dll')
        root = Path(__file__).resolve().parents[1]
        result = subprocess.run([sys.executable, '-B', 'tests/rig/test_disk_full_install.py',
                                 *(f'NativePhaseTest.{name}' for name in cases)],
                                cwd=root, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


class CaseEvidenceTest(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.case=Path(self.tmp.name)
  self.zip=self.case/'candidate.zip';self.zip.write_bytes(b'candidate');self.zhash=hashlib.sha256(b'candidate').hexdigest()
  self.proof={'runtime':'12.2','attached':True,'fileSystem':'NTFS','sizeBytes':64000000,'volumeSerial':'serial','driveLetter':'Z','imagePath':'Z-test.vhd','candidateSha256':self.zhash}
  self.proof['binding']={'imagePath':'Z-test.vhd','diskNumber':17,'diskUniqueId':'disk-id','diskSizeBytes':64*1024*1024,'diskBusType':'FileBackedVirtual','partitionNumber':1,'partitionOffset':1048576,'partitionSize':65011712,'driveLetter':'Z','volumeUniqueId':'serial','fileSystem':'NTFS','volumeSizeBytes':64000000,'volumeLabel':'VelvetfinRigOnly'}
  self.save('vhd-proof.json',self.proof);self.save('detach-proof.json',{'attached':False,'imagePath':'Z-test.vhd'})
  self.save('failed-write.json',{'hresult':-2147024784,'win32Code':112});self.save('before.json',{'oldDll':'old'})
  for label,code in [('full',1),('retry',0)]:
   log=self.case/(label+'-install.log');log.write_bytes(b'log')
   self.save(label+'-installer-process.json',{'returncode':code,'scriptSha256':'script','zipSha256':self.zhash,'logSha256':hashlib.sha256(b'log').hexdigest()})
  for phase in ('baseline','exhausted','recovered'):
   self.save('vhd-identity-'+phase+'.json',{'returncode':0,'sourceSha256':'checker','stdout':json.dumps({**self.proof,**self.proof['binding']})})
   registry=evidence.read(evidence.ROOT/'tools/rig/runtime-registry.json');runtime=next(r['runtime'] for r in registry['servers'] if r['minor']=='12.2')
   self.save(phase+'-native/process.json',{'pid':42,'returncode':0,'command':[str((evidence.ROOT/runtime/'jellyfin.exe').resolve()),'--datadir',str((self.case/'native-data').resolve()),'--configdir',str((self.case/'native-data/config').resolve()),'--webdir',str((self.case/(phase+'-native/offline-native-web')).resolve()),'--ffmpeg',str((evidence.ROOT/runtime/'ffmpeg.exe').resolve())]})
   self.save(phase+'-native/runtime-start.json',{'fixture':'hash'});self.save(phase+'-native/runtime-end.json',{'fixture':'hash'})
   self.save(phase+'-native/offline-webroot.json',{'sourceWebroot':str((evidence.ROOT/runtime/'jellyfin-web').resolve())})
   self.save(phase+'-native/offline-receipt.json',{'passed':True,'failure':None,'sampleCount':1,'externalConnections':[],'observations':[],'processIdentities':{'42:123':{'source':'owned-process-handle'}},'quiescentSamples':[{'rootStates':[{'pid':42,'handleExitCode':0,'handleCreationFileTime':'1230'}]}],'identityQueries':[{'selectedRoots':[{'pid':42,'creationFileTimeMicroseconds':'123','handleCreationFileTime':'1230'}]}]})
   (self.case/(phase+'-native/installed.dll')).write_bytes(b'old' if phase!='recovered' else b'new')
   (self.case/(phase+'-native/stdout.log')).write_text('',encoding='utf-8')
   self.save(phase+'-native/provider-config.body',{});self.save(phase+'-native/provider-folders.body',[])
   for name in ('media/protected.nfo','config/protected.xml','plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'):
    path=self.case/(phase+'-copy')/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(b'protected')
   (self.case/(phase+'-native-config')).mkdir()
  self.save('baseline-native/offline-provider-verification.json',{'expectedTypes':[],'policy':{'remoteProviderNames':[]}})
  self.oldhash=hashlib.sha256(b'old').hexdigest();self.newhash=hashlib.sha256(b'new').hexdigest();self.save('before.json',{'oldDll':self.oldhash})
 def save(self,path,value):
  target=self.case/path;target.parent.mkdir(parents=True,exist_ok=True);target.write_text(json.dumps(value),encoding='utf-8')
 def test_custom_receipt_cannot_be_written_inside_its_evidence_suite(self):
  root=self.case; suite=root/'.test-results/campaign';suite.mkdir(parents=True)
  self.assertEqual(evidence.receipt_output(root,suite,None),suite/'disk-full-verification.json')
  self.assertEqual(evidence.receipt_output(root,suite,root/'.test-results/disk-full-verification.json'),root/'.test-results/disk-full-verification.json')
  with self.assertRaisesRegex(ValueError,'outside its evidence suite'):
   evidence.receipt_output(root,suite,suite/'custom.json')
  with self.assertRaisesRegex(ValueError,'inside .test-results'):
   evidence.receipt_output(root,suite,root/'outside.json')
 def check(self):
  with patch.object(evidence,'native_errors',return_value=[]),patch.object(evidence,'verify_providers',return_value=[]),patch.object(evidence,'runtime_hashes',return_value={'fixture':'hash'}),patch.object(evidence,'logging_errors',return_value=[]):return evidence.case_errors(self.case,'12.2',self.zip,self.oldhash,self.newhash,'1.2.0.20','script','checker')
 def test_complete_case(self):self.assertEqual([],self.check())
 def test_tampered_installer(self):
  self.save('retry-installer-process.json',{'returncode':1});self.assertTrue(self.check())
 def test_missing_birth(self):
  self.save('exhausted-native/offline-receipt.json',{'identityQueries':[]});self.assertTrue(self.check())
 def test_wrong_vhd_identity(self):
  self.save('vhd-identity-baseline.json',{'returncode':0,'sourceSha256':'checker','stdout':'{}'});self.assertTrue(self.check())
 def test_changed_partition_binding(self):
  path=self.case/'vhd-identity-exhausted.json';data=json.loads(path.read_text(encoding='utf-8'));live=json.loads(data['stdout']);live['partitionOffset']+=4096;data['stdout']=json.dumps(live);self.save('vhd-identity-exhausted.json',data)
  self.assertTrue(any('live VHD binding mismatch' in item for item in self.check()))
 def test_missing_binding(self):
  del self.proof['binding'];self.save('vhd-proof.json',self.proof)
  self.assertTrue(any('VHD binding missing' in item for item in self.check()))
 def test_missing_original(self):
  (self.case/'exhausted-copy/media/protected.nfo').unlink();self.assertTrue(self.check())
 def test_changed_unrelated_files(self):
  for name in ('media/protected.nfo','config/protected.xml'):
   path=self.case/('exhausted-copy/'+name);original=path.read_bytes();path.write_bytes(b'changed')
   self.assertTrue(self.check(),name);path.write_bytes(original)
 def test_attached_at_end(self):
  self.save('detach-proof.json',{'attached':True,'imagePath':'Z-test.vhd'});self.assertTrue(self.check())
 def test_malformed_process_evidence(self):
  (self.case/'baseline-native/process.json').write_text('{broken',encoding='utf-8');self.assertTrue(self.check())
 def test_wrong_birth_identity(self):
  path=self.case/'baseline-native/offline-receipt.json';data=json.loads(path.read_text(encoding='utf-8'));data['identityQueries'][0]['selectedRoots'][0]['handleCreationFileTime']='9990';self.save('baseline-native/offline-receipt.json',data);self.assertTrue(self.check())
 def test_wrong_installed_bytes(self):
  (self.case/'recovered-native/installed.dll').write_bytes(b'wrong');self.assertTrue(self.check())
 def test_native_failure_is_propagated(self):
  with patch.object(evidence,'native_errors',return_value=['offline failure']):
   self.assertTrue(any('offline failure' in e for e in evidence.case_errors(self.case,'12.2',self.zip,self.oldhash,self.newhash,'1.2.0.20','script','checker')))

 def test_changed_runtime_fails(self):
  self.save('baseline-native/runtime-end.json',{'fixture':'changed'})
  self.assertTrue(any('runtime inputs changed' in item for item in self.check()))

 def test_nonlocal_address_cannot_be_hidden_by_loopback_flag(self):
  path=self.case/'baseline-native/offline-receipt.json';data=json.loads(path.read_text(encoding='utf-8'))
  data['observations']=[{'remoteAddress':'203.0.113.7','loopback':True}];self.save('baseline-native/offline-receipt.json',data)
  self.assertTrue(any('socket observation' in item for item in self.check()))

 def test_logging_source_change_and_missing_evidence(self):
  runtime=self.case/'runtime';data=self.case/'data';directory=self.case/'logging-phase'
  source=runtime/'Resources/Configuration/logging.json';target=data/'config/logging.json'
  source.parent.mkdir(parents=True);target.parent.mkdir(parents=True);directory.mkdir()
  original={'Serilog':{'WriteTo':[{'Name':'Console','Args':{'outputTemplate':'{Timestamp:HH:mm:ss.fff}'}}]}}
  configured={'Serilog':{'WriteTo':[{'Name':'Console','Args':{'outputTemplate':'{Timestamp:yyyy-MM-dd HH:mm:ss.fff zzz}'}}]}}
  source.write_text(json.dumps(original),encoding='utf-8');target.write_text(json.dumps(configured),encoding='utf-8')
  (directory/'native-logging-original.json').write_bytes(source.read_bytes());(directory/'native-logging-config.json').write_bytes(target.read_bytes())
  (directory/'native-logging-verification.json').write_text(json.dumps({'source':str(source),'configured':str(target),'sourceSha256':evidence.sha(source),'configuredSha256':evidence.sha(target)}),encoding='utf-8')
  self.assertEqual([],evidence.logging_errors(directory,runtime,data))
  source.write_text('{}',encoding='utf-8');self.assertTrue(evidence.logging_errors(directory,runtime,data))
  (directory/'native-logging-verification.json').unlink();self.assertTrue(evidence.logging_errors(directory,runtime,data))
