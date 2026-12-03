"""Actual installer and real Jellyfin recovery on the caller's bounded VHD."""
# proves: VF-0365
# The disk_full.ps1 orchestration and disk_full_evidence.py replay establish
# execution and preserved non-plugin sentinels; this declaration does not.
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile
ROOT=Path(__file__).resolve().parents[2]
sys.path[:0]=[str(ROOT/'tools'),str(ROOT/'tools/rig')]
from check_installer import Installer, SCRIPT
from rig import OfflineSampler,choose_port,wait_healthy,write_network_config,_request
from recovery import has_injection
from offline_webroot import prepare_offline_webroot,verify_offline_webroot
from installer_coverage import file_inventory
from disk_full_native import observe
from flat_package import plugin_file_data
from legacy_archive import resolve_baseline_zip

RUNTIMES=('12.0','12.1','12.2','12.3')

def _handle_identity(path, *, directory=False, digest=False):
 """Open an existing object read-only and identify the same handle used to hash."""
 import ctypes
 from ctypes import wintypes
 class Info(ctypes.Structure):
  _fields_=[(n,wintypes.DWORD) for n in ('attrs','c1','c2','a1','a2','w1','w2','serial','size_hi','size_lo','links','index_hi','index_lo')]
 k=ctypes.WinDLL('kernel32',use_last_error=True)
 k.CreateFileW.argtypes=[wintypes.LPCWSTR,wintypes.DWORD,wintypes.DWORD,ctypes.c_void_p,wintypes.DWORD,wintypes.DWORD,wintypes.HANDLE];k.CreateFileW.restype=wintypes.HANDLE
 k.GetFileInformationByHandle.argtypes=[wintypes.HANDLE,ctypes.POINTER(Info)];k.GetFileInformationByHandle.restype=wintypes.BOOL
 k.GetFinalPathNameByHandleW.argtypes=[wintypes.HANDLE,wintypes.LPWSTR,wintypes.DWORD,wintypes.DWORD];k.GetFinalPathNameByHandleW.restype=wintypes.DWORD
 k.CloseHandle.argtypes=[wintypes.HANDLE]
 h=k.CreateFileW(str(path),0x80000000 if digest else 0x80,7,None,3,0x02000000 if directory else 0,None)
 if h==wintypes.HANDLE(-1).value:raise ctypes.WinError(ctypes.get_last_error())
 try:
  info=Info()
  if not k.GetFileInformationByHandle(h,ctypes.byref(info)):raise ctypes.WinError(ctypes.get_last_error())
  buf=ctypes.create_unicode_buffer(32768);n=k.GetFinalPathNameByHandleW(h,buf,len(buf),1)
  if not n or n>=len(buf):raise ctypes.WinError(ctypes.get_last_error())
  result={'finalGuidPath':buf.value,'volumeSerial':f'{info.serial:08x}','fileId':f'{info.index_hi:08x}{info.index_lo:08x}'}
  if digest:
   k.ReadFile.argtypes=[wintypes.HANDLE,ctypes.c_void_p,wintypes.DWORD,ctypes.POINTER(wintypes.DWORD),ctypes.c_void_p];k.ReadFile.restype=wintypes.BOOL
   sha256=hashlib.sha256();chunk=ctypes.create_string_buffer(1048576);count=wintypes.DWORD()
   while True:
    if not k.ReadFile(h,chunk,len(chunk),ctypes.byref(count),None):raise ctypes.WinError(ctypes.get_last_error())
    if not count.value:break
    sha256.update(chunk.raw[:count.value])
   result['sha256']=sha256.hexdigest()
  return result
 finally:k.CloseHandle(h)

def _process_context():
 import ctypes
 from ctypes import wintypes
 class FileTime(ctypes.Structure):_fields_=[('low',wintypes.DWORD),('high',wintypes.DWORD)]
 k=ctypes.WinDLL('kernel32',use_last_error=True);adv=ctypes.WinDLL('advapi32',use_last_error=True)
 k.GetCurrentProcess.restype=wintypes.HANDLE;k.GetProcessTimes.argtypes=[wintypes.HANDLE,ctypes.POINTER(FileTime),ctypes.POINTER(FileTime),ctypes.POINTER(FileTime),ctypes.POINTER(FileTime)]
 creation=FileTime();exit_time=FileTime();kernel=FileTime();user=FileTime()
 if not k.GetProcessTimes(k.GetCurrentProcess(),ctypes.byref(creation),ctypes.byref(exit_time),ctypes.byref(kernel),ctypes.byref(user)):raise ctypes.WinError(ctypes.get_last_error())
 token=wintypes.HANDLE();adv.OpenProcessToken.argtypes=[wintypes.HANDLE,wintypes.DWORD,ctypes.POINTER(wintypes.HANDLE)]
 if not adv.OpenProcessToken(k.GetCurrentProcess(),8,ctypes.byref(token)):raise ctypes.WinError(ctypes.get_last_error())
 try:
  elevation=wintypes.DWORD();returned=wintypes.DWORD();adv.GetTokenInformation.argtypes=[wintypes.HANDLE,ctypes.c_int,ctypes.c_void_p,wintypes.DWORD,ctypes.POINTER(wintypes.DWORD)]
  if not adv.GetTokenInformation(token,20,ctypes.byref(elevation),ctypes.sizeof(elevation),ctypes.byref(returned)):raise ctypes.WinError(ctypes.get_last_error())
 finally:
  k.CloseHandle.argtypes=[wintypes.HANDLE];k.CloseHandle(token)
 return {'pid':os.getpid(),'creationFileTime':str((creation.high<<32)|creation.low),'tokenElevated':bool(elevation.value)}

def observe_phase_boundary(config,out,phase,candidate_path=None):
 proof=json.loads((out/'vhd-proof.json').read_text(encoding='utf-8-sig'));binding=proof['binding'];guid=binding['volumeUniqueId'];letter=binding['driveLetter']+':\\'
 roots={'letter':_handle_identity(letter,directory=True),'guid':_handle_identity(guid,directory=True)}
 left,right=roots['letter'],roots['guid']
 if any(not row.get(key) for row in roots.values() for key in ('finalGuidPath','volumeSerial','fileId')) or any(left[k]!=right[k] for k in ('volumeSerial','fileId')) or any(row['finalGuidPath'].rstrip('\\').casefold()!=guid.rstrip('\\').casefold() for row in roots.values()):raise ValueError('root mismatch: '+json.dumps(roots))
 files={}
 old_folder,_,_=plugin_files(resolve_baseline_zip(ROOT))
 paths=[('config',config,True),('plugins',config/'plugins',True),('oldDll',config/'plugins'/old_folder/'Jellyfin.Plugin.Velvetfin.dll',False),('settings',config/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml',False)]
 if candidate_path is not None:paths.append(('candidateDll',candidate_path,False))
 for name,path,directory in paths:
  try:
   item=_handle_identity(path,directory=directory,digest=not directory)
   if item['volumeSerial']!=right['volumeSerial'] or not item['finalGuidPath'].casefold().startswith(guid.casefold()):raise ValueError('prepared path points outside owned volume: '+str(path))
   files[name]=item
  except FileNotFoundError as error:
   if phase=='recovered-after' and name=='oldDll':continue
   files[name]={'error':str(error),'winerror':getattr(error,'winerror',None)}
   if phase!='prepare':raise
 result={'context':_process_context(),'roots':roots,'files':files}
 if phase=='recovered-after' and candidate_path is not None:
  matches=[]
  for dll in (config/'plugins').glob('Velvetfin_*/Jellyfin.Plugin.Velvetfin.dll'):
   observed=_handle_identity(dll,digest=True)
   if observed['volumeSerial']!=right['volumeSerial'] or not observed['finalGuidPath'].casefold().startswith(guid.casefold()):raise ValueError('plugin DLL points outside owned volume: '+str(dll))
   if observed['sha256']==files['candidateDll']['sha256']:matches.append(observed)
  result['candidateMatches']=matches
 return result

def write_phase_observation(out,phase,record):
 (out/('path-observation-'+phase+'.json')).write_text(json.dumps(record,indent=2)+'\n',encoding='utf-8')

def _require_prepared_identity(out,current):
 prepared=json.loads((out/'path-observation-prepare.json').read_text(encoding='utf-8'))['after']['files']
 for name in ('config','plugins','oldDll','settings'):
  for key in ('volumeSerial','fileId'):
   if not prepared[name].get(key) or prepared[name].get(key)!=current['files'][name].get(key):raise ValueError(name+' differs from prepared identity: '+key)
  if name in ('oldDll','settings') and prepared[name].get('sha256')!=current['files'][name].get('sha256'):raise ValueError(name+' differs from prepared content')

def run_observed(config,out,phase,action,candidate_path=None,candidate_hash=None):
 record={'phase':phase,'before':None,'after':None,'primaryError':None,'observationError':None};primary=None
 try:
  record['before']=observe_phase_boundary(config,out,phase,candidate_path)
  if phase!='prepare':_require_prepared_identity(out,record['before'])
  if phase=='recovered' and record['before']['files']['candidateDll'].get('sha256')!=candidate_hash:raise ValueError('candidate DLL differs from archive before recovered startup')
  return action()
 except BaseException as error:
  primary=error;record['primaryError']=repr(error);raise
 finally:
  try:record['after']=observe_phase_boundary(config,out,phase+'-after',candidate_path)
  except Exception as error:record['observationError']=repr(error)
  if primary is None and not record['observationError'] and phase!='prepare':
   try:
    names=['config','plugins','settings']
    if phase!='recovered' or 'oldDll' in record['after']['files']:names.append('oldDll')
    if phase=='recovered':names.append('candidateDll')
    for name in names:
     before=record['before']['files'][name];after=record['after']['files'][name]
     for key in ('volumeSerial','fileId'):
      if before.get(key)!=after.get(key):raise ValueError(name+' identity changed: '+key)
     if name in ('oldDll','settings') and before.get('sha256')!=after.get('sha256'):raise ValueError(name+' content changed')
     if name=='candidateDll' and (before.get('sha256')!=candidate_hash or after.get('sha256')!=candidate_hash):raise ValueError('candidate DLL differs from archive after recovered startup')
    if phase=='recovered':
     matches=record['after'].get('candidateMatches',[])
     if len(matches)!=1 or matches[0].get('fileId')!=record['after']['files']['candidateDll'].get('fileId'):raise ValueError('candidate DLL is not unique after recovered startup')
   except Exception as error:record['observationError']=repr(error)
  try:write_phase_observation(out,phase,record)
  except Exception as error:
   if primary is None:raise
   print('Phase journal also failed: '+repr(error),file=sys.stderr)
  if primary is None and record['observationError']:raise RuntimeError('Post-phase identity observation failed: '+record['observationError'])

def runtime_for(minor):
 registry=json.loads((ROOT/'tools/rig/runtime-registry.json').read_text(encoding='utf-8'))
 rows=[row for row in registry['servers'] if row['minor']==minor and row['channel']=='stable' and row['required']]
 if minor not in RUNTIMES or len(rows)!=1:raise ValueError('Required runtime registry mismatch')
 return (ROOT/rows[0]['runtime']).resolve()

def native_data(out,config,phase):
 """Create one owned host data directory with its plugin directory on VHD."""
 proof=json.loads((out/'vhd-proof.json').read_text(encoding='utf-8-sig'))
 if not proof.get('attached') or proof.get('driveLetter','').upper()!=config.drive.rstrip(':').upper():raise ValueError('VHD proof does not bind config drive')
 image=Path(proof['imagePath']).resolve(strict=True)
 if not image.is_relative_to(out) or proof.get('fileSystem')!='NTFS' or not (0 < proof.get('sizeBytes',0) <= 70*1024*1024):raise ValueError('VHD proof identity or size invalid')
 checker=ROOT/'tools/rig/disk_full_identity.ps1'
 command=['powershell.exe','-NoProfile','-NonInteractive','-File',str(checker),'-ImagePath',str(image),'-DriveLetter',proof['driveLetter']]
 result=subprocess.run(command,capture_output=True,text=True,encoding='utf-8',errors='replace')
 observation={'command':command,'sourceSha256':sha(checker),'returncode':result.returncode,'stdout':result.stdout,'stderr':result.stderr}
 (out/('vhd-identity-'+phase+'.json')).write_text(json.dumps(observation,indent=2)+'\n',encoding='utf-8')
 if result.returncode:raise ValueError('Live VHD identity check failed')
 live=json.loads(result.stdout)
 for key in ('attached','driveLetter','fileSystem','sizeBytes','volumeSerial'):
  if live.get(key)!=proof.get(key):raise ValueError('Live VHD identity differs: '+key)
 if Path(live['imagePath']).resolve()!=image:raise ValueError('Live VHD image differs')
 data=out/'native-data';target=(config/'plugins').resolve(strict=True)
 if not target.is_relative_to(config):raise ValueError('Plugin target escaped bounded config')
 data.mkdir(exist_ok=True)
 if not data.resolve().is_relative_to(out):raise ValueError('Native data escaped owned output')
 link=data/'plugins'
 if not link.exists():
  if link.is_symlink():raise ValueError('Broken plugin mount')
  result=subprocess.run(['cmd.exe','/d','/c','mklink','/J',str(link),str(target)],capture_output=True,text=True)
  if result.returncode:raise RuntimeError('Could not create owned plugin junction: '+result.stderr+result.stdout)
 if link.resolve(strict=True)!=target:raise ValueError('Existing plugin mount points elsewhere')
 return data,target

def inventory(config,out,phase):
 result={}
 for name,path in [('plugins',config/'plugins'),('config',config/'config'),('media',config/'media'),('nativeConfig',out/'native-data/config')]:
  result[name]=file_inventory(path) if path.exists() else {}
 (out/(phase+'-inventory.json')).write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
 return result

def native_phase(config,out,minor,phase,archive=None):
 candidate_path=None;candidate_hash=None
 if phase=='recovered':
  prefix,dll,_=plugin_files(archive);candidate_path=config/'plugins'/prefix/'Jellyfin.Plugin.Velvetfin.dll';candidate_hash=hashlib.sha256(dll).hexdigest()
 def action():
  data,target=native_data(out,config,phase)
  baseline=json.loads((out/'before.json').read_text(encoding='utf-8'))
  expected=baseline['oldDll'] if phase!='recovered' else candidate_hash
  result=observe(runtime_for(minor),minor,data,target,out/(phase+'-native'),expected,baseline=phase=='baseline')
  inventory(config,out,phase)
  return result
 return run_observed(config,out,phase,action,candidate_path,candidate_hash)

def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def plugin_files(archive):
 return plugin_file_data(archive)
def main():
 p=argparse.ArgumentParser();p.add_argument('--config',type=Path,required=True);p.add_argument('--zip',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--runtime-minor',choices=RUNTIMES,required=True);mode=p.add_mutually_exclusive_group(required=True);mode.add_argument('--prepare',action='store_true');mode.add_argument('--expect-full',action='store_true');mode.add_argument('--retry',action='store_true');mode.add_argument('--baseline-native',action='store_true');mode.add_argument('--exhausted-native',action='store_true');mode.add_argument('--recovered-native',action='store_true');a=p.parse_args();config=a.config.resolve();out=a.output.resolve();assert out.is_relative_to((ROOT/'.test-results').resolve());assert config.drive and config.drive!=ROOT.drive,'recovery target must be a separate bounded VHD'
 protected=config/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml';old_prefix,dll,meta=plugin_files(resolve_baseline_zip(ROOT));old=config/'plugins'/old_prefix/'Jellyfin.Plugin.Velvetfin.dll'
 if a.prepare:
  def prepare():
   folder=config/'plugins'/old_prefix;folder.mkdir(parents=True);(folder/'Jellyfin.Plugin.Velvetfin.dll').write_bytes(dll);(folder/'meta.json').write_bytes(meta);protected.parent.mkdir(parents=True,exist_ok=True);protected.write_text('<PluginConfiguration><ConfigVersion>3</ConfigVersion><AccentColor>#123456</AccentColor></PluginConfiguration>',encoding='utf-8');(config/'config').mkdir();(config/'config'/'protected.xml').write_text('<protected>owned</protected>',encoding='utf-8');(config/'media').mkdir();(config/'media'/'protected.nfo').write_text('owned media sentinel\n',encoding='utf-8');(out/'before.json').write_text(json.dumps({'oldDll':sha(old),'settings':sha(protected)}));return 0
  return run_observed(config,out,'prepare',prepare)
 if a.baseline_native or a.exhausted_native or a.recovered_native:
  phase='baseline' if a.baseline_native else 'exhausted' if a.exhausted_native else 'recovered'
  native_phase(config,out,a.runtime_minor,phase,a.zip.resolve());return 0
 def install():
  before=json.loads((out/'before.json').read_text(encoding="utf-8"));test=Installer();test.setUp()
  try:
   test.config=config;test.env['MQ_TEST_CONFIG']=config.as_posix();result=test.run_installer(a.zip.resolve());label='full' if a.expect_full else 'retry';(out/(label+'-install.log')).write_text(result.stdout,encoding='utf-8',newline='\n');(out/(label+'-installer-process.json')).write_text(json.dumps({'returncode':result.returncode,'scriptSha256':sha(SCRIPT),'zipSha256':sha(a.zip),'logSha256':sha(out/(label+'-install.log'))},indent=2)+'\n',encoding='utf-8');assert sha(protected)==before['settings'],'installer changed original settings';assert sha(old)==before['oldDll'],'installer changed the recoverable old DLL'
   if a.expect_full:
    assert result.returncode!=0,'installer unexpectedly succeeded on exhausted VHD';assert any(word in result.stdout.lower() for word in ['no space left','not enough space','disk full','there is not enough space']),'failure was not actual disk exhaustion: '+result.stdout[-600:];assert not (test.root/'restarts').exists(),'installer restarted after failed replacement';(out/'full-install-receipt.json').write_text(json.dumps({'passed':True,'actualOsDiskFull':True,'oldDllPreserved':True,'settingsPreserved':True,'returnCode':result.returncode},indent=2)+'\n');return 0
   assert result.returncode==0,result.stdout;prefix,dll,_=plugin_files(a.zip);assert (config/'plugins'/prefix/'Jellyfin.Plugin.Velvetfin.dll').read_bytes()==dll,'retry did not install exact ZIP DLL'
   (out/'retry-install-receipt.json').write_text(json.dumps({'candidateZipSha256':sha(a.zip),'candidateDllSha256':hashlib.sha256(dll).hexdigest(),'originalSettingsPreserved':sha(protected)==before['settings']},indent=2)+'\n');return 0
  finally:test.tearDown()
 return run_observed(config,out,'full' if a.expect_full else 'retry',install)
if __name__=='__main__':raise SystemExit(main())
