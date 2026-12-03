"""Validate an exact503 against an owned restart and its first route recovery."""
import base64,hashlib,io,json,math,re,uuid,zipfile
from pathlib import Path
from urllib.parse import urlsplit
from flat_package import CATALOG_TARGET_ABI,FILES,GUID,_catalog_timestamp,archive_plugin_paths,plugin_file_data,validate_release_archive
from release_evidence import ROOT

def finite(value):return isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value)
def integer(value):return type(value) is int
def digest(value):return isinstance(value,str) and re.fullmatch('[a-f0-9]{64}',value) is not None
def sha(value):return hashlib.sha256(value).hexdigest()
def decode(value):return base64.b64decode(value,validate=True)


def _catalog_archive(root,summary,expected,cache):
    version,dll_sha,zip_sha=(expected[key] for key in ('version','dllSha256','zipSha256'))
    if (not version or not digest(dll_sha) or not digest(zip_sha)
            or any(summary['identity'].get(key)!=expected.get(key) for key in ('version','sourceSha256','dllSha256','zipSha256'))
            or (summary['pluginVersion'],summary['pluginDllSha256'],summary['pluginZipSha256'])!=(version,dll_sha,zip_sha)):
        raise ValueError('Installed catalog source summary differs from the expected ZIP and DLL')
    root=Path(root).resolve();path=Path(summary['pluginSource'])
    if not path.is_absolute() or not path.is_relative_to(root) or path.suffix.lower()!='.zip':
        raise ValueError('Installed catalog source must be a workspace ZIP')
    path=path.resolve(strict=True)
    if not path.is_relative_to(root) or path.suffix.lower()!='.zip' or not path.is_file():
        raise ValueError('Installed catalog source must be a workspace ZIP')
    key=('catalog-upgrade-archive',path,version,dll_sha,zip_sha)
    if key not in cache:
        data=path.read_bytes()
        if sha(data)!=zip_sha:
            raise ValueError('Actual installed catalog ZIP differs from the expected archive')
        snapshot=io.BytesIO(data)
        validate_release_archive(snapshot,version,dll_sha)
        with zipfile.ZipFile(snapshot) as archive:
            member,metadata=archive_plugin_paths(archive)
            if member!='Jellyfin.Plugin.Velvetfin.dll':
                cache[key]=None
            else:
                if path.name!=f'Velvetfin-{version}.zip' or set(archive.namelist())!=FILES or archive.testzip() is not None:
                    raise ValueError('Actual catalog ZIP does not have the exact flat package bytes')
                meta=json.loads(archive.read(metadata))
                required=('description','overview','owner','category','changelog')
                if (meta.get('targetAbi')!=CATALOG_TARGET_ABI
                        or any(not isinstance(meta.get(field),str) or not meta[field].strip() for field in required)):
                    raise ValueError('Actual flat ZIP lacks catalog metadata')
                _catalog_timestamp(meta.get('timestamp'))
                cache[key]=(path.name,meta,hashlib.md5(data,usedforsecurity=False).hexdigest())
    return cache[key]


def _catalog_rejection(rejection, package, repository, version, checksum, paths, baseline, native_log):
    manifest_path, archive_path = ('/bad-checksum'+path for path in paths)
    origin = repository['Url'].removesuffix(paths[0])
    wrong = ('1' if checksum[0]=='0' else '0')+checksum[1:]
    release = {**package['versions'][0], 'sourceUrl':origin+archive_path, 'checksum':wrong,
               'repositoryUrl':origin+manifest_path}
    if rejection['status']!=500 or rejection['package']!={**package,'versions':[release]}:
        raise ValueError('Rejected listing did not advertise the same archive with the deliberate checksum mismatch')
    served = rejection['servedPaths']
    if (not isinstance(served,list) or not {manifest_path,archive_path}<=set(served)
            or not set(served)<={manifest_path,archive_path,'/logo.png'} or served.index(manifest_path)>=served.index(archive_path)):
        raise ValueError('Native package manager did not fetch the bad-checksum manifest and archive in order')
    before = rejection['before']
    if (before!=rejection['after'] or before['candidateExists'] is not False or not isinstance(before['completed'],list)
            or before['baselineDllSha256']!=baseline or not digest(before['configurationSha256'])):
        raise ValueError('Wrong-checksum install did not preserve the prior plugin, configuration and completion list')
    start,end = rejection['logRange']
    if not isinstance(native_log,bytes) or not integer(start) or not integer(end) or not 0<=start<end<=len(native_log):
        raise ValueError('Checksum rejection is missing a bounded native log segment')
    lines = native_log[start:end].decode('utf-8').splitlines()
    prefix = r'^\[.+?\] \[ERR\] \[\d+\] Emby\.Server\.Implementations\.Updates\.InstallationManager: '
    mismatch = f"The checksums didn't match while installing Velvetfin, expected: {wrong}, got: {checksum.upper()}"
    failure = f'Package installation failed: Velvetfin {version}'
    matches = [i for i,line in enumerate(lines) if re.fullmatch(prefix+re.escape(mismatch),line)]
    failures = [i for i,line in enumerate(lines) if re.fullmatch(prefix+re.escape(failure),line)]
    if (len(matches)!=1 or len(failures)!=1 or not matches[0]<failures[0]<len(lines)-1
            or lines[failures[0]+1]!="System.IO.InvalidDataException: The checksum of the received data doesn't match."):
        raise ValueError('Native package manager did not report rejecting the exact checksum mismatch')


def catalog_upgrade_errors(control_response,root,summary,expected_identity,*,cache=None,native_log=None):
    """Check recorded native J25 catalog evidence against the exact owned ZIP."""
    try:
        archived=_catalog_archive(root,summary,expected_identity,{} if cache is None else cache)
        if archived is None:
            return ['Catalog install evidence refers to a nested legacy ZIP'] if 'catalogInstall' in control_response else []
        install=control_response.get('catalogInstall')
        if not isinstance(install,dict):
            return ['Flat candidate lacks its native catalog install']

        filename,meta,checksum=archived
        version=meta['version'];guid_forms=(GUID,GUID.replace('-',''))
        repository=install['repository'];url=repository['Url'];port=urlsplit(url).port
        origin=f'http://127.0.0.1:{port}';manifest_path='/manifest.json';archive_path='/'+filename
        if (not port or port==control_response['listenerOwnership']['port'] or url!=origin+manifest_path
                or repository['Name']!='Velvetfin rig catalog' or repository['Enabled'] is not True):
            return ['Native catalog repository is not the exact owned loopback manifest URL']
        package=install['package']
        package_fields=('name','description','overview','owner','category')
        if (package['guid'] not in guid_forms or package['imageUrl']!=origin+'/logo.png'
                or any(package.get(key)!=meta[key] for key in package_fields)):
            return ['Native catalog listing differs from the archive package metadata']
        versions=package['versions']
        expected_version={key:meta[key] for key in ('version','changelog','targetAbi','timestamp')}
        expected_version.update(VersionNumber=version,sourceUrl=origin+archive_path,checksum=checksum,
                                repositoryName=repository['Name'],repositoryUrl=url)
        if not isinstance(versions,list) or len(versions)!=1 or any(versions[0].get(key)!=value for key,value in expected_version.items()):
            return ['Native catalog version differs from the exact archive URL, checksum or metadata']

        _catalog_rejection(install['checksumRejection'],package,repository,version,checksum,(manifest_path,archive_path),
                           control_response['upgradeDll']['baselineDllSha256'],native_log)

        completion=install['completion']
        expected_completion={'Name':meta['name'],'Version':version,'Changelog':meta['changelog'],
                             'SourceUrl':origin+archive_path,'Checksum':checksum,'PackageInfo':package}
        if completion['Guid'] not in guid_forms or any(completion.get(key)!=value for key,value in expected_completion.items()):
            return ['Native catalog completion differs from the listed and installed package']
        if (install['zipSha256']!=expected_identity['zipSha256']
                or any(value!=expected_identity['dllSha256'] for value in
                       (install['installedDllSha256'],control_response['dll']['expectedSha256'],control_response['dll']['restoredSha256']))):
            return ['Native installed ZIP or DLL hash differs from the exercised candidate']
        served=install['servedPaths']
        if (not isinstance(served,list) or not {manifest_path,archive_path}<=set(served)
                or not set(served)<={manifest_path,archive_path,'/logo.png'} or served.index(manifest_path)>=served.index(archive_path)):
            return ['Native package manager did not fetch the owned catalog and archive paths in order']
        if install['repositoriesAfter']!=[]:
            return ['Native package repository list was not restored to empty']
        active=install['activePlugin']
        if active['Id'] not in guid_forms or (active['Name'],active['Version'],active['Status'])!=(meta['name'],version,'Active'):
            return ['Restart did not report the exact active catalog plugin']
        return []
    except (AttributeError,KeyError,NotImplementedError,OSError,OverflowError,TypeError,ValueError,zipfile.BadZipFile) as error:
        return ['Invalid or missing native catalog upgrade evidence: '+str(error)]


def restart_errors(proof,run_dir,expected_dll):
    issues=[]
    def need(condition,message):
        if not condition:issues.append(message)
    try:
        p=proof;base=urlsplit(p['base']);q=p['controlRequest'];c=p['controlResponse'];old=c['oldProcess'];new=c['newProcess'];nonce=q['nonce']
        need(p.get('schema') in ['availability-faults/v1','availability-websocket/v1'],'Wrong controlled restart proof schema')
        need(base.scheme in ['http','https'] and base.hostname=='127.0.0.1' and not base.username and not base.password and not base.query and not base.fragment,'Availability base is not owned loopback')
        need(str(uuid.UUID(nonce))==nonce and q['action']==c['action'] and q['action'] in ['restart','upgrade'] and c['nonce']==nonce and c['passed'] is True and not c.get('error'),'Owned control nonce/action failed')
        for key in ['requestObservedAt','stopRequestedAt','healthyAt','completedAt']:need(finite(c[key]),'Missing finite control timestamp '+key)
        for proc in [old,new]:
            need(integer(proc['pid']) and proc['pid']>0 and isinstance(proc['creationFileTime'],str) and re.fullmatch(r'\d{15,22}',proc['creationFileTime']) and finite(proc['startEpochMs']),'Native process identity missing')
            need((int(proc['creationFileTime'])-116444736000000000)//10000==proc['startEpochMs'],'Native process creation timestamp mismatch')
        need(old['pid']!=new['pid'] and old['creationFileTime']!=new['creationFileTime'],'Replacement is not a distinct owned process')
        need(old['exited'] is True and integer(old['exitCode']) and finite(old['exitedAt']) and finite(old['observedExitedAt']),'Actual old process exit missing')
        need(old['startEpochMs']<=c['requestObservedAt']<=c['stopRequestedAt']<=old['exitedAt']<=old['observedExitedAt']<=new['startEpochMs']<=c['healthyAt']<=c['completedAt'],'Owned restart chronology invalid')
        listener=c['listenerOwnership'];need(listener['passed'] is True and listener['port']==(base.port or (443 if base.scheme=='https' else 80)) and listener['expectedPid']==new['pid'] and isinstance(listener['actualPids'],list) and listener['actualPids'] and all(integer(pid) and pid==new['pid'] for pid in listener['actualPids']),'Replacement listener is not owned by the new process')
        need(digest(expected_dll) and p['expectedDllSha256']==expected_dll and all(c['dll'][key]==expected_dll for key in ['expectedSha256','restoredSha256']),'Exact candidate DLL was not restored')
        if q['action']=='restart':need(c['dll']['beforeSha256']==expected_dll,'Restart did not begin with candidate DLL')
        else:
            u=c['upgradeDll'];relative='control-events/'+nonce+'-baseline.zip';path=(Path(run_dir)/relative).resolve()
            need(u['baselineArchive']==relative and path.is_relative_to(Path(run_dir).resolve()),'Baseline archive escaped its actual run')
            data=path.read_bytes()
            _,raw_baseline,meta_bytes=plugin_file_data(io.BytesIO(data))
            baseline_meta=json.loads(meta_bytes)
            baseline=sha(raw_baseline)
            need(digest(u['baselineZipSha256']) and sha(data)==u['baselineZipSha256'] and digest(baseline) and baseline==u['baselineDllSha256'] and baseline!=expected_dll and c['dll']['beforeSha256'] is None and u['stagedCandidateSha256']==expected_dll,'Actual baseline archive/installed DLL and staged candidate do not agree')
            prior=p['baselineControl'];bq=prior['request'];bc=prior['response'];bn=bq['nonce'];bp=bc['newProcess'];bl=bc['listenerOwnership'];install=bc['baselineInstall']
            need(str(uuid.UUID(bn))==bn and bn!=nonce and bq['action']==bc['action']=='load-baseline' and bc['nonce']==bn and bc['passed'] is True and not bc.get('error'),'Prior baseline control identity is missing or invalid')
            need(all(bp[key]==old[key] for key in ['pid','creationFileTime','startEpochMs']) and finite(bc['healthyAt']) and finite(bc['completedAt']) and bp['startEpochMs']<=bc['healthyAt']<=bc['completedAt']<=c['requestObservedAt'],'Prior baseline process does not match the actual upgrade old process')
            need(bl['passed'] is True and bl['port']==(base.port or (443 if base.scheme=='https' else 80)) and bl['expectedPid']==old['pid'] and isinstance(bl['actualPids'],list) and bl['actualPids'] and all(integer(pid) and pid==old['pid'] for pid in bl['actualPids']),'Prior baseline listener was not owned by the upgrade old process')
            need(install['version']==baseline_meta['version'] and install['zipSha256']==u['baselineZipSha256'] and install['installedDllSha256']==u['baselineDllSha256'] and bc['dll']['expectedSha256']==bc['dll']['beforeSha256']==expected_dll and bc['dll']['restoredSha256'] is None,'Prior baseline installation does not match the archived source and upgrade DLL')
            for key,actual in [('request',bq),('response',bc)]:
                artifact=prior['artifacts'][key];relative='control-events/'+bn+'-'+key+'.json';prior_path=(Path(run_dir)/relative).resolve();prior_data=decode(artifact['rawBase64'])
                need(artifact['relativePath']==relative and prior_path.is_relative_to(Path(run_dir).resolve()) and prior_path.read_bytes()==prior_data and sha(prior_data)==artifact['sha256'] and json.loads(prior_data)==actual,'Prior baseline control artifact differs from its archived actual bytes')
        for key,actual in [('request',q),('response',c)]:
            artifact=p['controlArtifacts'][key];relative='control-events/'+nonce+'-'+key+'.json';data=decode(artifact['rawBase64']);path=(Path(run_dir)/relative).resolve()
            need(artifact['relativePath']==relative and path.is_relative_to(Path(run_dir).resolve()),'Control artifact escaped its actual run')
            need(path.read_bytes()==data and sha(data)==artifact['sha256'] and json.loads(data)==actual,'Actual archived control artifact differs from copied proof')
    except (KeyError,ValueError,TypeError,OSError,AttributeError,OverflowError,zipfile.BadZipFile) as error:issues.append('Incomplete controlled restart proof: '+str(error))
    return issues


def errors(proof,run_dir,expected_dll):
    issues=restart_errors(proof,run_dir,expected_dll)
    def need(condition,message):
        if not condition:issues.append(message)
    try:
        p=proof;base=urlsplit(p['base']);c=p['controlResponse'];r=p['response'];v=p['recovery'];old=c['oldProcess']
        need(p.get('schema')=='availability-faults/v1','Wrong HTTP availability proof schema')
        def owned(address):
            parsed=urlsplit(address);prefix=base.path.rstrip('/');return (parsed.scheme,parsed.hostname,parsed.port or (443 if parsed.scheme=='https' else 80))==(base.scheme,base.hostname,base.port or (443 if base.scheme=='https' else 80)) and (not prefix or parsed.path==prefix or parsed.path.startswith(prefix+'/')) and not parsed.username and not parsed.password
        need(owned(r['url']) and r['url']==v['url'] and r['method']==v['method']=='GET' and r['status']==503 and v['status']==200,'Recovery is not the same exact failed GET route')
        for response,key in [(r,'requestAt'),(v,'startedAt')]:
            need(all(finite(response[name]) for name in [key,'at','finishedAt']) and response[key]<=response['at']<=response['finishedAt'],'Actual response completion times invalid')
            body=response['body'];data=decode(body['base64']);need(body['finished'] is True and not body.get('error') and integer(body['bytes']) and body['bytes']==len(data) and body['sha256']==sha(data) and body['representation']=='actual browser-exposed body bytes','Actual completed browser body missing or different')
            if not data:need(response['headers'].get('content-length')=='0' and not response['headers'].get('content-encoding'),'Empty body lacks actual zero-length unencoded HTTP headers')
        attempts=p['recoveryAttempts'];need(isinstance(attempts,list) and attempts,'Exact route recovery attempts missing')
        authority=lambda headers:{key:value for key,value in headers.items() if key in ['authorization','x-emby-authorization','x-emby-token','x-mediabrowser-token']}
        for response in [r,*attempts]:
            headers=response.get('requestHeaderSha256');need(isinstance(headers,dict) and all(isinstance(key,str) and key==key.lower() and digest(value) for key,value in headers.items()),'Actual captured request-header digest map missing')
        need(not r.get('requestHeadersError') and all(authority(attempt['requestHeaderSha256'])==authority(r['requestHeaderSha256']) for attempt in attempts),'Recovery did not reuse the actual original native authentication')
        previous=c['completedAt']
        for attempt in attempts:
            need(attempt['url']==r['url'] and attempt['method']=='GET' and finite(attempt['startedAt']) and finite(attempt['finishedAt']) and max(previous,c['healthyAt'],c['completedAt'])<=attempt['startedAt']<=attempt['finishedAt'],'Recovery attempts are not ordered exact-route probes')
            previous=attempt['finishedAt']
        first=next((attempt for attempt in attempts if attempt.get('status')==200),None)
        need(first==v and finite(p['routeRecoveredAt']) and p['routeRecoveredAt']==v['finishedAt'],'Recovery is not the first actual exact-route200')
        captured=r['nativeBody']
        need(captured.get('complete') is True and captured.get('noRefetch') is True and captured.get('durableMessages') is True and captured.get('readBy')=='direct native CDP Network.getResponseBody; no HTTP refetch','Original native body has no direct no-refetch provenance')
        need(isinstance(captured.get('requestId'),str) and bool(captured['requestId']) and isinstance(captured.get('loaderId'),str) and bool(captured['loaderId']) and captured['loaderId']==captured.get('requestLoaderId') and captured.get('playwrightRequestGuid')==r['transport']['requestGuid'] and captured.get('playwrightResponseGuid')==r['transport']['responseGuid'],'Native body does not join the actual protocol request/response and loader')
        need(finite(captured.get('responseTimestamp')) and finite(captured.get('loadingFinishedTimestamp')),'Direct native body completion chronology missing')
        pending=p['pendingAtStop'];transport=r['transport'];timing=pending['timing']
        need(re.fullmatch('request@[a-f0-9]{32}',pending['requestGuid']) and re.fullmatch('response@[a-f0-9]{32}',pending['responseGuid']) and pending['stopRequestedAt']==c['stopRequestedAt'] and transport=={key:pending[key] for key in ['requestGuid','responseGuid','timing']},'Native request/response transport identity differs')
        need(all(finite(timing[key]) for key in ['startTime','responseStart','responseEnd']) and timing['responseEnd']>=timing['responseStart']>=0,'Native HTTP timing is incomplete')
        first_byte=timing['startTime']+timing['responseStart'];complete=timing['startTime']+timing['responseEnd']
        need(old['startEpochMs']<=timing['startTime']<=first_byte and c['stopRequestedAt']<=first_byte<=complete<=p['routeRecoveredAt'],'Native response was already completed before the controlled stop or after recovery')
        if p['controlRequest']['action']=='upgrade':need(first_byte<=c['completedAt'] and r['at']<=c['completedAt'],'Upgrade response failed after owned control completion')
        need(c['stopRequestedAt']<=r['at']<=r['finishedAt']<=p['routeRecoveredAt'] and v['startedAt']>=max(c['healthyAt'],c['completedAt']) and 0<=p['routeRecoveredAt']-c['stopRequestedAt']<=90000,'503 is outside the bounded exact route outage')
        need(isinstance(r['id'],str) and bool(r['id']),'Actual failed response identity missing')
    except (KeyError,ValueError,TypeError,OSError,AttributeError,OverflowError) as error:issues.append('Incomplete availability proof: '+str(error))
    return issues

def transport_errors(proof,raw):
    try:
        response=proof['response'];transport=response['transport']
        matching_requests=[row for row in raw['requests'] if row.get('transport')==transport and row.get('url')==response['url'] and row.get('method')=='GET' and row.get('status')==503 and row.get('at')==response['requestAt']]
        matching_responses=[row for row in raw['badResponses'] if row.get('transport')==transport and row.get('url')==response['url'] and row.get('method')=='GET' and row.get('status')==503 and row.get('availabilityResponseId')==response['id'] and row.get('at')==response['at']]
        return [] if len(matching_requests)==len(matching_responses)==1 else ['Native restart503 transport does not join the actual original request and HTTP response']
    except (KeyError,TypeError,ValueError,AttributeError):return ['Native restart503 raw transport records missing']

def matches(proof,entry,run_dir,expected_dll):
    if errors(proof,run_dir,expected_dll):return False
    r=proof['response'];c=proof['controlResponse']
    if entry.get('url')!=r['url'] or not finite(entry.get('at')) or not c['stopRequestedAt']<=entry['at']<=proof['routeRecoveredAt']:return False
    if 'status' in entry:return entry.get('status')==503 and entry.get('method')=='GET' and entry.get('availabilityResponseId')==r['id'] and entry['at']==r['at']
    return entry.get('type')=='error' and bool(re.fullmatch(r'Failed to load resource: the server responded with a status of 503 \([^\r\n]*\)',entry.get('text',''))) and abs(entry['at']-r['at'])<=250
