"""Fail-closed replay of retained Windows disk-full case evidence."""
from __future__ import annotations
import argparse, hashlib, ipaddress, json, sys, zipfile
from copy import deepcopy
from pathlib import Path
from flat_package import plugin_file_data
from legacy_archive import resolve_baseline_zip
from disk_full_native_evidence import errors as native_errors
from release_evidence import capture_inputs, write_receipt, identity
from rig.offline_providers import verify as verify_providers

ROOT=Path(__file__).resolve().parents[1]
RUNTIMES=('12.0','12.1','12.2','12.3')
def read(path): return json.loads(Path(path).read_text(encoding='utf-8-sig'))
def sha(path): return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def receipt_output(root, suite, requested):
 root=Path(root).resolve();suite=Path(suite).resolve()
 output=(Path(requested) if requested else suite/'disk-full-verification.json').resolve()
 if not output.is_relative_to(root/'.test-results'):raise ValueError('receipt must be inside .test-results')
 if requested and output.is_relative_to(suite):raise ValueError('custom receipt output must be outside its evidence suite')
 return output
def runtime_hashes(runtime):
 runtime=Path(runtime).resolve(strict=True);result={}
 for path in sorted(runtime.rglob('*')):
  if path.is_symlink() or getattr(path,'is_junction',lambda:False)() or not path.resolve().is_relative_to(runtime):raise ValueError('Runtime contains a link or escaping path: '+str(path))
  if path.is_file():result[path.relative_to(runtime).as_posix()]=sha(path)
 if not {'jellyfin.exe','ffmpeg.exe'} <= result.keys():raise ValueError('Runtime executable or ffmpeg missing')
 return result

def logging_errors(directory, runtime, data):
 directory=Path(directory);runtime=Path(runtime);data=Path(data);issues=[]
 try:
  profile=read(directory/'native-logging-verification.json')
  source=runtime/'Resources/Configuration/logging.json';configured=data/'config/logging.json'
  if Path(profile['source']).resolve()!=source.resolve() or Path(profile['configured']).resolve()!=configured.resolve():issues.append('native logging path mismatch')
  original=(directory/'native-logging-original.json').read_bytes();actual=(directory/'native-logging-config.json').read_bytes()
  if original!=source.read_bytes() or actual!=configured.read_bytes() or sha(source)!=profile['sourceSha256'] or sha(configured)!=profile['configuredSha256']:issues.append('native logging bytes changed')
  from rig.native_logging import SHORT,FULL
  before=json.loads(original);wanted=deepcopy(before);sinks=wanted['Serilog']['WriteTo'];consoles=[sink for sink in sinks if sink.get('Name')=='Console']
  if len(consoles)!=1 or consoles[0]['Args']['outputTemplate'].count(SHORT)!=1:raise ValueError('native logging console template invalid')
  consoles[0]['Args']['outputTemplate']=consoles[0]['Args']['outputTemplate'].replace(SHORT,FULL)
  if json.loads(actual)!=wanted:issues.append('native logging semantic change mismatch')
 except (OSError,ValueError,KeyError,TypeError) as error:issues.append('native logging evidence missing or invalid: '+str(error))
 return issues

def local_observation(observation):
 try:
  address=observation['remoteAddress']
  if not isinstance(address,str) or observation.get('loopback') is not True:return False
  if address in ('','0.0.0.0','::'):return True
  ip=ipaddress.ip_address(address);return ip.is_loopback or bool(getattr(ip,'ipv4_mapped',None) and ip.ipv4_mapped.is_loopback)
 except (KeyError,ValueError,TypeError):return False

def case_errors(case, minor, archive, old_hash, candidate_hash, candidate_version, script_hash, checker_hash, old_version='1.2.0.0'):
 case=Path(case); issues=[]
 def require(condition,message):
  if not condition: issues.append(message)
 try:
  proof=read(case/'vhd-proof.json'); detached=read(case/'detach-proof.json')
  require(proof.get('runtime')==minor and proof.get('attached') is True and proof.get('fileSystem')=='NTFS' and 0<proof.get('sizeBytes',0)<=70*1024*1024 and bool(proof.get('volumeSerial')), 'VHD initial identity mismatch')
  binding=proof.get('binding')
  require(isinstance(binding,dict),'VHD binding missing')
  if not isinstance(binding,dict):binding={}
  require(binding.get('imagePath')==proof.get('imagePath') and binding.get('driveLetter')==proof.get('driveLetter') and binding.get('fileSystem')==proof.get('fileSystem') and binding.get('volumeSizeBytes')==proof.get('sizeBytes') and binding.get('volumeUniqueId')==proof.get('volumeSerial') and binding.get('diskSizeBytes')==64*1024*1024 and binding.get('diskBusType') in ('File Backed Virtual','FileBackedVirtual') and bool(binding.get('diskUniqueId')) and isinstance(binding.get('diskNumber'),int) and isinstance(binding.get('partitionNumber'),int) and binding.get('partitionNumber',0)>0 and isinstance(binding.get('partitionOffset'),int) and binding.get('partitionOffset',0)>0 and isinstance(binding.get('partitionSize'),int) and 0<binding.get('partitionSize',0)<=64*1024*1024 and binding.get('volumeLabel')=='VelvetfinRigOnly','VHD binding invalid')
  require(detached.get('attached') is False and detached.get('imagePath')==proof.get('imagePath'),'VHD detach missing or mismatched')
  require(proof.get('candidateSha256','').lower()==sha(archive),'candidate ZIP mismatch')
  failed=read(case/'failed-write.json');require(failed.get('win32Code') in (39,112) and (failed.get('hresult',0)&65535)==failed.get('win32Code'),'real disk-full error missing')
  for label,expected_success in [('full',False),('retry',True)]:
   process=read(case/(label+'-installer-process.json'));code=process.get('returncode')
   require(isinstance(code,int) and (code==0)==expected_success,label+' installer exit mismatch')
   require(process.get('scriptSha256')==script_hash and process.get('zipSha256')==sha(archive) and process.get('logSha256')==sha(case/(label+'-install.log')),label+' installer identity mismatch')
  before=read(case/'before.json');require(before.get('oldDll')==old_hash,'old DLL mismatch')
  for phase,expected,version in [('baseline',old_hash,old_version),('exhausted',old_hash,old_version),('recovered',candidate_hash,candidate_version)]:
   issues.extend(phase+': '+item for item in native_errors(case/(phase+'-native'),minor,expected,version))
   identity=read(case/('vhd-identity-'+phase+'.json'));live=json.loads(identity.get('stdout','{}'))
   require(identity.get('returncode')==0 and identity.get('sourceSha256')==checker_hash and all(live.get(k)==proof.get(k) for k in ('attached','driveLetter','fileSystem','sizeBytes','volumeSerial','imagePath')),phase+' live VHD identity mismatch')
   require(all(live.get(k)==binding.get(k) for k in ('imagePath','diskNumber','diskUniqueId','diskSizeBytes','diskBusType','partitionNumber','partitionOffset','partitionSize','driveLetter','volumeUniqueId','fileSystem','volumeSizeBytes','volumeLabel')),phase+' live VHD binding mismatch')
   process=read(case/(phase+'-native/process.json'));offline=read(case/(phase+'-native/offline-receipt.json'))
   registry=read(ROOT/'tools/rig/runtime-registry.json'); rows=[r for r in registry['servers'] if r['minor']==minor and r['required'] and r['channel']=='stable']
   require(len(rows)==1,'runtime registry mismatch')
   if len(rows)==1:
    command=process.get('command',[]);runtime=(ROOT/rows[0]['runtime']).resolve();data=(case/'native-data').resolve()
    require(len(command)>2 and Path(command[0]).resolve()==runtime/'jellyfin.exe' and command[1:3]==['--datadir',str(data)] and '--configdir' in command and command[command.index('--configdir')+1]==str(data/'config') and command[-2:]==['--ffmpeg',str(runtime/'ffmpeg.exe')],phase+' runtime/datadir command mismatch')
    issues.extend(phase+': '+item for item in logging_errors(case/(phase+'-native'),runtime,data))
    start=read(case/(phase+'-native/runtime-start.json'));end=read(case/(phase+'-native/runtime-end.json'))
    require(start==end==runtime_hashes(runtime),phase+' runtime inputs changed')
    profile=read(case/(phase+'-native/offline-webroot.json'))
    require(Path(profile['sourceWebroot']).resolve()==runtime/'jellyfin-web' and '--webdir' in command and command[command.index('--webdir')+1]==str((case/(phase+'-native/offline-native-web')).resolve()),phase+' webroot binding mismatch')
   require(sha(case/(phase+'-native/installed.dll'))==expected,phase+' installed DLL mismatch')
   require(offline.get('passed') is True and offline.get('failure') is None and offline.get('sampleCount',0)>0 and not offline.get('externalConnections'),phase+' offline evidence failed')
   observations=offline.get('observations')
   require(isinstance(observations,list) and all(local_observation(item) for item in observations),phase+' nonlocal or invalid socket observation')
   roots=[r for q in offline.get('identityQueries',[]) for r in q.get('selectedRoots',[]) if r.get('pid')==process.get('pid')]
   identities=offline.get('processIdentities',{})
   require(bool(roots) and all(r.get('creationFileTimeMicroseconds') and r.get('handleCreationFileTime') and str(int(r['handleCreationFileTime'])//10)==str(r['creationFileTimeMicroseconds']) and identities.get(str(r['pid'])+':'+str(r['creationFileTimeMicroseconds']),{}).get('source')=='owned-process-handle' for r in roots),phase+' PID birth evidence missing or inconsistent')
   require(isinstance(process.get('returncode'),int),phase+' native process exit missing')
   exits=[state for sample in offline.get('quiescentSamples',[]) for state in sample.get('rootStates',[]) if state.get('pid')==process.get('pid')]
   require(bool(exits) and any(state.get('handleExitCode')==process.get('returncode') and any(state.get('handleCreationFileTime')==r.get('handleCreationFileTime') for r in roots) for state in exits),phase+' process exit handle mismatch')
   baseline=read(case/'baseline-native/offline-provider-verification.json')
   provider_config=read(case/(phase+'-native/provider-config.body'));provider_folders=read(case/(phase+'-native/provider-folders.body'))
   require(not verify_providers(provider_config,provider_folders,baseline['expectedTypes'],baseline['policy']['remoteProviderNames'],[]),phase+' provider readback mismatch')
   snapshot=case/(phase+'-copy');require((snapshot/'media/protected.nfo').is_file() and (snapshot/'config/protected.xml').is_file() and (snapshot/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml').is_file() and (case/(phase+'-native-config')).is_dir(),phase+' protected originals missing')
   if (snapshot/'media/protected.nfo').is_file():require(sha(snapshot/'media/protected.nfo')==sha(case/'baseline-copy/media/protected.nfo'),phase+' media changed')
   if (snapshot/'config/protected.xml').is_file():require(sha(snapshot/'config/protected.xml')==sha(case/'baseline-copy/config/protected.xml'),phase+' config changed')
   for folder in ('config','media','plugins/configurations'):
    original=case/'baseline-copy'/folder;current=snapshot/folder
    for path in original.rglob('*'):
     if path.is_file():
      other=current/path.relative_to(original);require(other.is_file() and sha(other)==sha(path),phase+' original '+folder+' file changed: '+str(path.relative_to(original)))
   original=case/'baseline-native-config';current=case/(phase+'-native-config')
   for path in original.rglob('*'):
    if path.is_file():
     other=current/path.relative_to(original);require(other.is_file() and sha(other)==sha(path),phase+' original native config changed: '+str(path.relative_to(original)))
 except (OSError,ValueError,TypeError,KeyError) as error:issues.append('missing or invalid raw evidence: '+str(error))
 return issues

def receipt_errors(workspace, proof, expected, archive):
 """Independently replay the retained suite and its complete input closure."""
 from installer_coverage import candidate_archive_ok
 from check_installer import SCRIPT
 workspace=Path(workspace).resolve(); issues=[]
 try:
  if workspace!=ROOT.resolve():raise ValueError('workspace differs from verifier root')
  suite=Path(proof['suite']).resolve(); base=(workspace/'.test-results').resolve()
  if suite==base or not suite.is_relative_to(base):raise ValueError('suite escapes owned test results')
  archive=Path(archive).resolve()
  if not archive.is_relative_to(workspace) or identity(workspace,archive,include_tests=False)!=expected or not candidate_archive_ok(archive,expected):raise ValueError('candidate identity differs')
  old=resolve_baseline_zip(workspace)
  _,old_dll_bytes,old_meta_bytes=plugin_file_data(old)
  old_hash=hashlib.sha256(old_dll_bytes).hexdigest()
  old_version=json.loads(old_meta_bytes)['version']
  if old_hash==expected['dllSha256'] or old_version==expected['version']:issues.append('baseline archive must precede candidate')
  required={p.relative_to(workspace).as_posix() for p in (workspace/'tools').rglob('*.py')} | {'plugin/package/install-velvetfin.sh','tools/rig/disk_full.ps1','tools/rig/disk_full_owned.ps1','tools/rig/disk_full_identity.ps1','tools/rig/runtime-registry.json'}
  manifest=read(suite/'source-hashes.json')
  if not isinstance(manifest,dict) or set(manifest)!=required:issues.append('source manifest incomplete')
  else:
   for name in required:
    if sha(workspace/name)!=manifest[name]:issues.append('source changed: '+name)
  rows=[r for r in read(workspace/'tools/rig/runtime-registry.json')['servers'] if r['channel']=='stable' and r['required']]
  if len(rows)!=4 or {r['minor'] for r in rows}!=set(RUNTIMES):raise ValueError('runtime registry differs')
  paths=[archive,old,*[workspace/p for p in required],*[p for row in rows for p in (workspace/row['runtime']).rglob('*') if p.is_file()],*[p for p in suite.rglob('*') if p.is_file() and p.name!='disk-full-verification.json']]
  consumed=proof['consumed_inputs']
  for path in paths:
   if consumed.get(path.relative_to(workspace).as_posix())!=sha(path):issues.append('disk-full input missing, changed or unbound: '+str(path))
  cases={}
  for path in suite.rglob('vhd-proof.json'):
   minor=read(path).get('runtime');cases.setdefault(minor,[]).append(path.parent)
  if set(cases)!=set(RUNTIMES):issues.append('disk-full runtime cases missing or foreign')
  tests=[]
  for minor in RUNTIMES:
   case_issues=(['expected exactly one case'] if len(cases.get(minor,[]))!=1 else
    case_errors(cases[minor][0],minor,archive,old_hash,expected['dllSha256'],expected['version'],sha(SCRIPT),sha(workspace/'tools/rig/disk_full_identity.ps1'),old_version=old_version))
   issues.extend(minor+': '+e for e in case_issues)
   tests.append({'name':'disk-full recovery on Jellyfin '+minor,'passed':not case_issues})
  if proof.get('tests')!=tests:issues.append('disk-full named results differ from independently replayed cases')
 except (OSError,ValueError,TypeError,KeyError,zipfile.BadZipFile) as error:issues.append('disk-full receipt invalid: '+str(error))
 return issues

def main():
 p=argparse.ArgumentParser();p.add_argument('--suite',type=Path,required=True);p.add_argument('--zip',type=Path,required=True);p.add_argument('--output',type=Path);a=p.parse_args();issues=[];tests=[]
 try:
  from check_installer import SCRIPT
  from installer_coverage import candidate_archive_ok
  archive=a.zip.resolve();old=resolve_baseline_zip(ROOT)
  def dll(z):
   folder,raw,meta=plugin_file_data(z)
   return hashlib.sha256(raw).hexdigest(),json.loads(meta)['version']
  old_hash,old_version=dll(old);candidate_hash,version=dll(archive);cases={}
  if old_hash==candidate_hash or old_version==version:issues.append('baseline archive must precede candidate')
  if not candidate_archive_ok(archive,identity(ROOT,archive,include_tests=False)):issues.append('candidate ZIP does not match release identity')
  source_hashes=read(a.suite/'source-hashes.json')
  required={p.relative_to(ROOT).as_posix() for p in (ROOT/'tools').rglob('*.py')} | {'plugin/package/install-velvetfin.sh','tools/rig/disk_full.ps1','tools/rig/disk_full_owned.ps1','tools/rig/disk_full_identity.ps1','tools/rig/runtime-registry.json'}
  if not isinstance(source_hashes,dict) or set(source_hashes)!=required:issues.append('source manifest incomplete')
  else:
   for path,expected in source_hashes.items():
    if sha(ROOT/path)!=expected:issues.append('source changed after capture: '+path)
  for proof in a.suite.rglob('vhd-proof.json'):
   minor=read(proof).get('runtime');cases.setdefault(minor,[]).append(proof.parent)
  for minor in RUNTIMES:
   case_issues=(['expected exactly one case'] if len(cases.get(minor,[]))!=1 else
    case_errors(cases[minor][0],minor,archive,old_hash,candidate_hash,version,sha(SCRIPT),sha(ROOT/'tools/rig/disk_full_identity.ps1'),old_version=old_version))
   issues.extend(minor+': '+e for e in case_issues)
   tests.append({'name':'disk-full recovery on Jellyfin '+minor,'passed':not case_issues})
 except Exception as error:issues.append('qualification failed: '+str(error))
 receipt={'passed':not issues,'gaps':issues,'tests':tests,'suite':str(a.suite),'candidateZip':str(a.zip)}
 try:
  runtime_paths=[p for row in read(ROOT/'tools/rig/runtime-registry.json')['servers'] if row['minor'] in RUNTIMES and row['required'] and row['channel']=='stable' for p in (ROOT/row['runtime']).rglob('*') if p.is_file()]
  paths=[archive,old,SCRIPT,*runtime_paths,*[ROOT/path for path in required],*[path for path in a.suite.rglob('*') if path.is_file() and path.name!='disk-full-verification.json']]
  receipt['consumed_inputs']=capture_inputs(paths,ROOT)
  output=receipt_output(ROOT,a.suite,a.output)
  write_receipt(output,receipt,root=ROOT,archive=archive)
 except Exception as error:
  receipt['passed']=False;receipt['gaps'].append('canonical receipt failed: '+str(error))
  try:
   fallback=receipt_output(ROOT,a.suite,a.output)
   fallback.write_text(json.dumps(receipt,indent=2)+'\n',encoding='utf-8')
  except (OSError,ValueError):pass
 return 0 if not issues else 1
if __name__=='__main__':sys.exit(main())
