"""Pre-start recovery cases and real-server assertions for exact ZIP installs."""
from __future__ import annotations
from datetime import datetime, timezone
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
from pathlib import Path
import re
import stat
import tempfile
import threading
import time
import uuid
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from urllib.parse import urlencode, urlsplit
import zipfile

from flat_package import archive_plugin_paths, flat_catalog_candidate, plugin_file_data

UNREADABLE_CONFIG_SCENARIOS=('current-config-truncated','current-config-null','current-config-future')
WEB_CONTRACT_SCENARIO='web-compatibility-fallback'
DOWNGRADE_SCENARIO='installer-downgrade'
SCENARIOS=['fresh',*UNREADABLE_CONFIG_SCENARIOS,'logo-state-truncated','logo-state-wrong-type','logo-state-future',
           WEB_CONTRACT_SCENARIO,DOWNGRADE_SCENARIO]
SETTINGS_LINK_SCENARIO='current-config-symlink'
SETTINGS_PATH=Path('plugins/configurations/Jellyfin.Plugin.Velvetfin.xml')
LINK_TARGET='protected-settings.xml'
SCOPED_CONFIG_SCENARIOS=('current-config-damaged-journal','current-config-directory',SETTINGS_LINK_SCENARIO)
GUID='7ec9b8b8-51c5-4462-bad0-63ba142c905e'
GUID_FORMS = (GUID, GUID.replace('-', ''))
def has_injection(body:bytes)->bool:
 class Scripts(HTMLParser):
  found=False
  def handle_starttag(self,tag,attrs):
   if tag=='script':
    source=dict(attrs).get('src','')
    if urlsplit(source).path.split('/')[-2:]==['velvetfin','boot.js']:self.found=True
 parser=Scripts();parser.feed(body.decode('utf-8','replace'));return parser.found
def task_name(name):return str(uuid.UUID(bytes_le=hashlib.md5(name.encode('utf-16le')).digest()))+'.js'
def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()


def settings_link(path):
    try:
        info = path.lstat()
        if not stat.S_ISLNK(info.st_mode):
            return None
        destination = path.readlink().as_posix()
    except FileNotFoundError:
        return None
    return {'device': info.st_dev, 'inode': info.st_ino, 'uid': info.st_uid, 'gid': info.st_gid,
            'mode': info.st_mode, 'destination': destination}


def install_catalog_upgrade(api, archive, candidate_dll, version, zip_sha, dll_sha, *, baseline_dll, server_log):
    """Install the owned flat input using the running Jellyfin package manager."""
    if not archive.is_file() or archive.suffix.lower() != '.zip':
        return None
    archive_bytes = archive.read_bytes()
    with zipfile.ZipFile(BytesIO(archive_bytes)) as zipped:
        dll_member, _ = archive_plugin_paths(zipped)
        if dll_member != 'Jellyfin.Plugin.Velvetfin.dll':
            return None
        logo = zipped.read('logo.png')

    catalog = flat_catalog_candidate(archive, version, dll_sha)
    if hashlib.sha256(archive_bytes).hexdigest() != zip_sha or catalog['zipSha256'] != zip_sha:
        raise RuntimeError('Flat catalog upgrade archive differs from the owned input')
    if candidate_dll.parent.exists():
        raise RuntimeError('Catalog upgrade candidate is already present')

    def request(method, path, expected_status, body=None):
        status, data, _ = api.call(method, path, body, timeout=5)
        if status != expected_status:
            raise RuntimeError(f'Catalog upgrade {method} {path} returned HTTP {status}, expected {expected_status}')
        return json.loads(data) if data else None

    if request('GET', '/Repositories', 200) != []:
        raise RuntimeError('Catalog upgrade requires an empty native repository list')
    previous = request('GET', '/System/Info', 200)['CompletedInstallations']
    served = []

    def list_release(repository, package, release):
        request('POST', '/Repositories', 204, [repository])
        if request('GET', '/Repositories', 200) != [repository]:
            raise RuntimeError('Catalog upgrade repository registration differs')
        packages = request('GET', '/Packages', 200)
        listed = [row for row in packages if row.get('guid') in GUID_FORMS]
        if len(listed) != 1:
            raise RuntimeError('Catalog upgrade requires exactly one listing for the Velvetfin GUID')
        listed_package, = listed
        wrong_fields = [key for key in package if key not in ('guid', 'versions') and listed_package.get(key) != package[key]]
        if wrong_fields:
            raise RuntimeError('Catalog upgrade listed package differs in: ' + ', '.join(wrong_fields))
        listed_versions = listed_package.get('versions', [])
        if len(listed_versions) != 1:
            raise RuntimeError('Catalog upgrade requires exactly one listed version')
        wrong_fields = [key for key in release if listed_versions[0].get(key) != release[key]]
        if wrong_fields:
            raise RuntimeError('Catalog upgrade listed version differs in: ' + ', '.join(wrong_fields))
        return listed_package

    def install(repository, expected_status):
        query = urlencode({'assemblyGuid': GUID, 'version': version, 'repositoryUrl': repository['Url']})
        status, _, _ = api.call('POST', '/Packages/Installed/Velvetfin?' + query, timeout=5)
        if status != expected_status:
            raise RuntimeError(f'Native catalog install returned HTTP {status}, expected {expected_status}')
        return status

    def installed_state():
        settings = request('GET', '/Plugins/' + GUID + '/Configuration', 200)
        return {'completed': request('GET', '/System/Info', 200)['CompletedInstallations'],
                'baselineDllSha256': digest(baseline_dll),
                'configurationSha256': hashlib.sha256(json.dumps(settings, sort_keys=True).encode()).hexdigest(),
                'candidateExists': candidate_dll.parent.exists()}

    class CatalogHandler(BaseHTTPRequestHandler):
        def do_GET(self):
            item = files.get(self.path)
            if item is None:
                self.send_error(404)
                return
            content_type, payload = item
            self.send_response(200)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            served.append(self.path)

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(('127.0.0.1', 0), CatalogHandler) as server:
        origin = f'http://127.0.0.1:{server.server_port}'
        manifest_path = '/manifest.json'
        archive_path = '/' + catalog['filename']
        repository = {'Name': 'Velvetfin rig catalog', 'Url': origin + manifest_path, 'Enabled': True}
        package, = catalog['manifest']
        package['imageUrl'] = origin + '/logo.png'
        release, = package['versions']
        release['sourceUrl'] = origin + archive_path
        wrong_manifest = '/bad-checksum' + manifest_path
        wrong_archive = '/bad-checksum' + archive_path
        wrong_repo = {**repository, 'Url': origin + wrong_manifest}
        correct = release['checksum']
        wrong = ('1' if correct[0] == '0' else '0') + correct[1:]
        wrong_release = {**release, 'sourceUrl': origin + wrong_archive, 'checksum': wrong}
        wrong_package = {**package, 'versions': [wrong_release]}
        files = {manifest_path: ('application/json', json.dumps([package]).encode('utf-8')),
                 wrong_manifest: ('application/json', json.dumps([wrong_package]).encode('utf-8')),
                 wrong_archive: ('application/zip', archive_bytes),
                 archive_path: ('application/zip', archive_bytes), '/logo.png': ('image/png', logo)}
        worker = threading.Thread(target=server.serve_forever, kwargs={'poll_interval': 0.05}, daemon=True)
        worker.start()
        try:
            rejected_package = list_release(wrong_repo, wrong_package, wrong_release)
            before = installed_state()
            with server_log.open('rb') as log:
                log.seek(0, 2)
                log_start = log.tell()
                status = install(wrong_repo, 500)
                deadline = time.monotonic() + 15
                while time.monotonic() < deadline:
                    log.seek(log_start)
                    tail = log.read()
                    if b"System.IO.InvalidDataException: The checksum of the received data doesn't match.\n" in tail.replace(b'\r\n', b'\n'):
                        log_end = log.tell()
                        break
                    if candidate_dll.parent.exists():
                        raise RuntimeError('Native catalog installed the archive with a wrong checksum')
                    time.sleep(0.1)
                else:
                    raise RuntimeError('Native catalog did not report a checksum rejection')
            after = installed_state()
            if before != after or before['candidateExists'] or not {wrong_manifest, wrong_archive} <= set(served):
                raise RuntimeError('Checksum rejection did not preserve the previous install')
            rejection = {'package': rejected_package, 'status': status, 'before': before, 'after': after,
                         'servedPaths': served[:], 'logRange': [log_start, log_end]}
            served.clear()

            listed_package = list_release(repository, package, release)
            install(repository, 204)
            expected_completion = {'Name': 'Velvetfin', 'Version': version,
                                   'SourceUrl': release['sourceUrl'], 'Checksum': release['checksum']}
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline:
                completed = request('GET', '/System/Info', 200)['CompletedInstallations']
                matches = [row for row in completed if row not in previous and
                           all(row.get(key) == value for key, value in expected_completion.items())]
                if len(matches) == 1:
                    completion, = matches
                    break
                if len(matches) > 1:
                    raise RuntimeError('Catalog upgrade has duplicate native completions')
                time.sleep(0.1)
            else:
                raise RuntimeError('Catalog upgrade did not complete in the native package manager')

            if manifest_path not in served or archive_path not in served:
                raise RuntimeError('Catalog upgrade did not fetch the owned manifest and archive')
            if not candidate_dll.is_file() or candidate_dll.is_symlink() or digest(candidate_dll) != dll_sha:
                raise RuntimeError('Catalog upgrade installed DLL differs from the owned archive')
        finally:
            try:
                request('POST', '/Repositories', 204, [])
                repositories_after = request('GET', '/Repositories', 200)
                if repositories_after != []:
                    raise RuntimeError('Catalog upgrade did not restore the empty repository list')
            finally:
                server.shutdown()
                worker.join()

    return {'repository': repository, 'package': listed_package,
            'zipSha256': zip_sha, 'completion': completion, 'installedDllSha256': dll_sha,
            'servedPaths': served, 'repositoriesAfter': repositories_after, 'checksumRejection': rejection}


def new_logo_completion(previous, observed, requested_at, sampled_at):
 try:
  result=observed['LastExecutionResult'];prior=previous.get('LastExecutionResult')
  start=datetime.fromisoformat(result['StartTimeUtc']);end=datetime.fromisoformat(result['EndTimeUtc'])
  prior_end=datetime.fromisoformat(prior['EndTimeUtc']) if prior is not None else None
  return (previous['State']=='Idle' and observed['State']=='Idle' and result['Status']=='Completed'
          and previous['Id']==observed['Id']==result['Id']
          and previous['Key']==observed['Key']==result['Key']=='VelvetfinEnglishLogos'
          and requested_at<=start<=end<=sampled_at and (prior_end is None or prior_end<end))
 except (KeyError, TypeError, ValueError):
  return False

def seed(data:Path,scenario:str)->dict:
 record={'scenario':scenario,'protected':{},'expected':{}};configuration=data/'plugins/configurations';configuration.mkdir(parents=True,exist_ok=True)
 def protect(path:Path,body:str):path.parent.mkdir(parents=True,exist_ok=True);path.write_text(body,encoding='utf-8',newline='\n');record['protected'][path.relative_to(data).as_posix()]=digest(path)
 if scenario=='current-config-damaged-journal':
  original=configuration/'Jellyfin.Plugin.Velvetfin.xml'
  protect(original,'<PluginConfiguration><ConfigVersion>3</ConfigVersion><AccentColor>#445566</AccentColor></PluginConfiguration>')
  protect(original.with_name(original.name+'.save-journal'),'null')
 elif scenario=='current-config-directory':
  protect(configuration/'Jellyfin.Plugin.Velvetfin.xml'/'existing-marker.txt','Settings directory marker')
 elif scenario==SETTINGS_LINK_SCENARIO:
  protect(configuration/LINK_TARGET,'<PluginConfiguration><ConfigVersion>3</ConfigVersion><HeroTag>Protected settings link target</HeroTag></PluginConfiguration>')
  path=data/SETTINGS_PATH
  path.symlink_to(LINK_TARGET)
  record['settingsLink']=settings_link(path)
  if not record['settingsLink'] or record['settingsLink']['destination']!=LINK_TARGET:
   raise RuntimeError('The disposable settings symlink was not created')
 elif scenario.startswith('current-config-'):
  body={'current-config-truncated':'<PluginConfiguration><AccentColor>','current-config-null':'<PluginConfiguration xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:nil="true"/>','current-config-future':'<PluginConfiguration><ConfigVersion>999</ConfigVersion><AccentColor>#445566</AccentColor><UnknownFuture>preserved</UnknownFuture></PluginConfiguration>'}[scenario];protect(configuration/'Jellyfin.Plugin.Velvetfin.xml',body)
 elif scenario.startswith('logo-state-'):
  (configuration/'Jellyfin.Plugin.Velvetfin.xml').write_text('<PluginConfiguration><ConfigVersion>3</ConfigVersion><EnglishLogos>true</EnglishLogos></PluginConfiguration>',encoding='utf-8',newline='\n')
  body={'logo-state-truncated':'{"truncated":','logo-state-wrong-type':'[]','logo-state-future':'{"version":999,"records":{"future":true}}'}[scenario];protect(data/'data/velvetfin/english-logos.json',body)
 (data/'recovery-before.json').write_text(json.dumps(record,indent=2)+'\n',encoding='utf-8',newline='\n');return record

def verify_web_contract(data,base,check):
 from rig import _request
 web=data/'offline-native-web'
 index,bundle=web/'index.html',web/'main.jellyfin.bundle.js'
 if not web.resolve().is_relative_to(data.resolve()) or any(p.is_symlink() for p in (index,bundle)):
  raise RuntimeError('Refusing to change web files outside the owned fixture')
 html,script=index.read_bytes(),bundle.read_bytes()
 banner=rb'(console\.info\("\["\.concat\("jellyfin-web","\]\\nversion: "\)\.concat\(")12\.[0-4]\.0'
 unsupported,matches=re.subn(banner,rb'\g<1>99.0.0',script)
 changed=html.replace(b'main.jellyfin.bundle.js',b'changed-native.bundle.js')
 if matches!=1 or changed==html:
  raise RuntimeError('Owned native web fixture is missing the verified bundle and banner')
 status,body,_=_request(base,'/web/index.html')
 check('requests','official native web contract permits Velvetfin injection',[status,has_injection(body)],[200,True],['VF-0413'])
 with tempfile.TemporaryDirectory(prefix='web-contract-',dir=data) as directory:
  for label,target,replacement,native_index in (
      ('changed index',index,changed,changed),('unsupported web version',bundle,unsupported,html),
      ('unreadable web bundle',bundle,None,html)):
   saved=Path(directory)/target.name
   target.rename(saved)
   try:
    # The installed runtime can share these files through hard links. Change only the owned path.
    if replacement is not None:target.write_bytes(replacement)
    time.sleep(10.1)
    status,body,_=_request(base,'/web/index.html')
    check('requests',label+' serves the stock index bytes',[status,body==native_index,has_injection(body)],
          [200,True,False],['VF-0413'])
   finally:saved.replace(target)
 time.sleep(10.1)
 status,body,_=_request(base,'/web/index.html')
 check('requests','restored official web files allow injection again',[status,has_injection(body)],[200,True],['VF-0413'])
 check('state','restored native index and bundle match their originals',
       [index.read_bytes()==html,bundle.read_bytes()==script],[True,True],['VF-0413'])

def verify_installer_downgrade(data,api,check):
 from check_installer import Installer, ROOT
 from controls.installer_interruptions import verify_real_archive
 from installer_coverage import file_inventory
 summary=json.loads((data/'run-summary.json').read_text(encoding='utf-8'))
 version=summary['pluginVersion']
 historical=verify_real_archive(ROOT,'legacy-nested')
 _, _, historical_meta = plugin_file_data(historical)
 historical_version = json.loads(historical_meta)['version']
 plugins=data/'plugins'
 library=f'Velvetfin_{version}/Jellyfin.Plugin.Velvetfin.dll'
 expected_config='configurations/Jellyfin.Plugin.Velvetfin.xml'
 before=file_inventory(plugins)
 if before.get(library)!=summary['pluginDllSha256'] or expected_config not in before:
  raise RuntimeError('Owned Jellyfin is missing its higher installed DLL or saved settings')

 def runtime_settings():
  status,body,_=api.call('GET','/Plugins')
  versions=[p['Version'] for p in json.loads(body) if p['Id'] in GUID_FORMS and p['Status']=='Active'] if status==200 else []
  config_status,config,_=api.call('GET',f'/Plugins/{GUID}/Configuration')
  return status,versions,config_status,config

 before_runtime=runtime_settings()
 installer=Installer('test_downgrades_stop_without_moving_current_install')
 installer.setUp()
 try:
  # Only Docker discovery uses a fixture. Bash reads and protects the live server's owned data mount.
  installer.env['MQ_TEST_CONFIG']=data.resolve().as_posix()
  result=installer.run_installer(historical)
  effects=[path.exists() for path in (installer.mvlog,installer.chmodlog,installer.root/'ownership',installer.root/'restarts')]
 finally:installer.tearDown()
 reason=f'{version} is installed; this zip is older ({historical_version})'
 after_runtime=runtime_settings()
 check('requests','native Jellyfin starts with the higher active version',list(before_runtime[:3]),[200,[version],200],['VF-0321'])
 check('state','installer refuses the exact older ZIP',[result.returncode,reason in result.stdout],[1,True],['VF-0321'])
 check('state','downgrade attempts no moves, permission changes or restart',effects,[False]*4,['VF-0321'])
 check('state','higher installation and settings bytes survive the downgrade',file_inventory(plugins),before,['VF-0321'])
 check('requests','native Jellyfin retains the active version and settings',
       [*after_runtime[:3],after_runtime[3]==before_runtime[3]],[200,[version],200,True],['VF-0321'])
 return {'downgradeArchiveSha256':digest(historical),'installerExitCode':result.returncode}

def verify(data:Path,record:dict,api,*,restart_with_settings)->dict:
 failures=[];observations=[];checks=[];scenario=record['scenario']
 def check(kind,name,actual,expected,behaviours=()):
  checks.append({'kind':kind,'name':name,'passed':actual==expected,'actual':actual,'expected':expected,'behaviours':list(behaviours)})
  if actual!=expected:failures.append(name+': '+repr(actual)+' != '+repr(expected))
 for relative,expected in record['protected'].items():
  target=data/relative;observations.append({'path':relative,'exists':target.exists(),'before':expected,'after':digest(target) if target.is_file() else None})
  if not target.is_file() or digest(target)!=expected:failures.append('protected original changed: '+relative)
  check('state','protected original bytes '+relative,digest(target) if target.is_file() else None,expected)
 status,body,_=api.call('GET',f'/Plugins/{GUID}/Configuration')
 if scenario=='fresh':
  from rig import _request
  page_status,index,_=_request(api.base,'/web/index.html')
  private_status,_,private_headers=api.call('GET','/Velvetfin/Settings')
  cache_control=private_headers.get('Cache-Control','')
  observations.append({'pluginConfigurationHttp':status,'privateSettingsHttp':private_status,'indexHttp':page_status,
                       'injected':has_injection(index),'privateSettingsCacheControl':cache_control})
  if status!=200 or private_status!=200 or page_status!=200 or not has_injection(index):failures.append('fresh exact-ZIP plugin was not active on real Jellyfin')
  # proves: VF-0019 -- actual supported runtime index, not an ABI stand-in.
  check('requests','fresh configuration/settings/index HTTP and injected script',[status,private_status,page_status,has_injection(index)],[200,200,200,True],['VF-0019'])
  check('requests','authenticated settings forbid HTTP storage',
        'no-store' in {directive.strip().lower() for directive in cache_control.split(',')},True)
  assembly=data/'plugins'/('Velvetfin_'+json.loads((data/'run-summary.json').read_text(encoding='utf-8'))['pluginVersion'])/'Jellyfin.Plugin.Velvetfin.dll'
  expected=json.loads((data/'run-summary.json').read_text(encoding='utf-8'))['pluginDllSha256'];check('state','installed exact-ZIP assembly bytes',digest(assembly),expected)
 if scenario.startswith('current-config-'):
  status,body,_=api.call('GET','/Velvetfin/Settings');observations.append({'settingsHttp':status})
  private_settings_status=status
  if status!=503:failures.append('unreadable configuration did not fail closed: '+str(status))
  check('requests','unreadable settings HTTP',status,503)
  from rig import _request
  status,index,_=_request(api.base,'/web/index.html');observations.append({'indexHttp':status,'injected':has_injection(index)})
  if has_injection(index):failures.append('unreadable configuration still injected Velvetfin')
  check('requests','unreadable configuration suppresses index injection',has_injection(index),False)
  if scenario in SCOPED_CONFIG_SCENARIOS:
   check('requests','blocked settings leave the native index available',status,200)
  if scenario in ('current-config-directory',SETTINGS_LINK_SCENARIO):
   journal=data/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml.save-journal'
   check('state','blocked initialization leaves no new journal',journal.exists(),False)
  if scenario==SETTINGS_LINK_SCENARIO:
   linked=data/SETTINGS_PATH
   protected=linked.with_name(LINK_TARGET)
   write_status,_,_=api.call('POST',f'/Plugins/{GUID}/Configuration',{'ConfigVersion':3,'HeroTag':'Rejected settings edit'})
   after=settings_link(linked)
   target_hash=digest(protected) if protected.is_file() and not protected.is_symlink() else None
   journal_present=journal.exists() or journal.is_symlink()
   observations.append({'settingsLink':{'readStatus':private_settings_status,'writeStatus':write_status,
                                        'after':after,'targetSha256':target_hash,'journalPresent':journal_present}})
   check('requests','administrator save is refused for linked settings',write_status,500)
   check('state','rejected save preserves the original settings link',after,record['settingsLink'])
   check('state','rejected save preserves the original link target',target_hash,
         record['protected'][protected.relative_to(data).as_posix()])
   check('state','rejected linked save leaves no journal',journal_present,False)
 if scenario in UNREADABLE_CONFIG_SCENARIOS:
  # proves: VF-0403 -- the original file is preserved through a real admin save and known repair.
  settings_path='plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
  original_hash=record['protected'][settings_path]
  target=data/settings_path
  tag='Fixture settings repaired after restart'
  update={'ConfigVersion':3,'HeroTag':'Fixture administrator edit'}
  configuration_route=f'/Plugins/{GUID}/Configuration'
  status,_,_=api.call('POST',configuration_route,update)
  check('requests','administrator update is refused while settings are unreadable',status,500,['VF-0403'])
  check('state','refused update preserves the original settings bytes',digest(target) if target.is_file() else None,
        original_hash,['VF-0403'])
  if not failures:
   repaired=f'<PluginConfiguration><ConfigVersion>3</ConfigVersion><HeroTag>{tag}</HeroTag></PluginConfiguration>'.encode()
   observations.append({'settingsRestart':restart_with_settings(target,repaired)})
   status,body,_=api.call('GET','/Velvetfin/Settings')
   repaired_tag=json.loads(body).get('heroTag') if status==200 else None
   check('requests','restarted server serves the repaired authenticated settings',[status,repaired_tag],[200,tag],['VF-0403'])
   status,index,_=_request(api.base,'/web/index.html')
   check('requests','restarted server restores Velvetfin injection',[status,has_injection(index)],[200,True],['VF-0403'])
   check('state','restarted server preserves the repaired settings bytes',digest(target) if target.is_file() else None,
         hashlib.sha256(repaired).hexdigest(),['VF-0403'])
   status,_,_=api.call('POST',configuration_route,update)
   current_status,body,_=api.call('GET','/Velvetfin/Settings')
   current_tag=json.loads(body).get('heroTag') if current_status==200 else None
   check('requests','same administrator update succeeds after the repair',[status,current_status,current_tag],
         [204,200,update['HeroTag']],['VF-0403'])
 if scenario.startswith('logo-state-'):
  from rig import _require
  tasks=_require(api,'GET','/ScheduledTasks')
  task=next((t for t in tasks if t.get('Key')=='VelvetfinEnglishLogos'),None)
  if not task:failures.append('English logos task unavailable')
  else:
   requested_at=datetime.now(timezone.utc)
   status,_,_=api.call('POST','/ScheduledTasks/Running/'+task['Id'])
   check('requests','real logo task start HTTP',status,204)
   observed=None;sampled_at=None;completed=False
   if status==204:
    for _ in range(100):
     observed=_require(api,'GET','/ScheduledTasks/'+task['Id']);sampled_at=datetime.now(timezone.utc)
     completed=new_logo_completion(task,observed,requested_at,sampled_at)
     if completed:break
     time.sleep(.1)
   observations.append({'taskStartHttp':status,'taskRequestedAtUtc':requested_at.isoformat(),
                        'taskSampledAtUtc':sampled_at.isoformat() if sampled_at else None,
                        'taskBefore':task,'taskAfter':observed})
   # proves: VF-0401 -- a real task execution preserves the seeded legacy file.
   check('requests','new English Logos task completion',completed,True,['VF-0401'])
   relative='data/velvetfin/english-logos.json';target=data/relative
   check('state','legacy logo state bytes after task',digest(target) if target.is_file() else None,
         record['protected'][relative],['VF-0401'])
 if scenario==WEB_CONTRACT_SCENARIO:
  # proves: VF-0413 -- the native HTTP server retains its stock index throughout each compatibility fault.
  verify_web_contract(data,api.base,check)
 if scenario==DOWNGRADE_SCENARIO:
  # proves: VF-0321 -- the actual installer rejects a lower ZIP against the running server's data.
  observations.append(verify_installer_downgrade(data,api,check))
 log_text=(data/'stdout.log').read_text(encoding='utf-8',errors='replace')
 loaded=any('Loaded plugin: Velvetfin ' in line and 'TestProvider' not in line for line in log_text.splitlines())
 check('server-log','real Jellyfin plugin loader recognized installed Velvetfin',loaded,True)
 if scenario=='fresh':
  # proves: VF-0019 -- preserve the real middleware-registration log line.
  middleware=[line for line in log_text.splitlines() if '[Velvetfin] Adding web client middleware' in line]
  observations.append({'middlewareRegistrationLogLines':middleware})
  check('server-log','real runtime registered Velvetfin middleware',bool(middleware),True,['VF-0019'])
 result={'schema_version':2,'passed':not failures,'scenario':scenario,'observations':observations,'checks':checks,'failures':failures,'behaviours':sorted({bid for row in checks if row['passed'] for bid in row.get('behaviours',[])}) if not failures else []};(data/'recovery-receipt.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8',newline='\n');return result
