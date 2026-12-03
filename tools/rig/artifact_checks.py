"""Exercise the real release CLI and installed PE metadata in an owned server."""
from __future__ import annotations
from copy import deepcopy
from datetime import datetime,timezone
import hashlib,json,os,zipfile
from pathlib import Path
import shutil,subprocess,sys

from backend_evidence import SHIPPED_ASSET_MEDIA_TYPES

ROOT=Path(os.environ.get('VELVETFIN_WORKSPACE_ROOT',str(Path(__file__).resolve().parents[2])))
REPORTS=['unit-verification.json','server-verification.json','browser-verification.json','installer-verification.json','binding-verification.json','packaging-verification.json']
VERIFIER_INPUTS=['tools/verify_release.py','tools/release_evidence.py','tools/release_counts.py','tools/journey_evidence.py','tools/j01_evidence.py','tools/availability_evidence.py','tools/websocket_evidence.py','tools/server_log_evidence.py','tools/rig/server_log.py','tools/provider_evidence.py','tools/rig/offline_providers.py','tools/backend_evidence.py','tools/navigation_evidence.py','tools/corpus_evidence.py','tools/discovery_evidence.py','tools/image_evidence.py','tools/conflict_evidence.py','tools/soak_proof.py','tools/release-policy.json','tools/rig/runtime-registry.json','tools/coverage-baseline.json','plugin/tools/rig/e2e/native-warning-allowlist.json']
VERIFIER_INPUTS.append('tools/server_string_evidence.py')
VERIFIER_INPUTS.append('tools/flat_package.py')
VERIFIER_INPUTS.extend(['tools/native_startup_evidence.py','tools/native_startup_context.py'])
VERIFIER_INPUTS.extend(['tools/j11_evidence.py','tools/perf/ownership_evidence.py','tools/rig/rig.py'])
VERIFIER_INPUTS.extend(['tools/unit_inputs.cjs','tools/unit-inputs.json'])
VERIFIER_INPUTS.append('tools/rig/server_performance.py')


def digest(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def save(path,value):path.parent.mkdir(parents=True,exist_ok=True);path.write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
def confined(root,relative):
    path=(root/relative).resolve()
    if Path(relative).is_absolute() or not path.is_relative_to(root.resolve()):raise ValueError('Input path escapes its owned root')
    return path


def mirror_base(folder,archive):
    """Copy actual receipts verbatim and every recorded input, without inventing results."""
    mirror=folder/'base-mirror';mirror.mkdir()
    sources={};originals={}
    for name in REPORTS:
        relative='.test-results/'+name;path=ROOT/relative;raw=path.read_bytes();report=json.loads(raw)
        if name=='browser-verification.json':
            from release_evidence import read_browser_receipt
            report,raw=read_browser_receipt(path,with_bytes=True)
            retained='.test-results/'+report['finalization']['receipt']
            sources[retained]=raw
        if report.get('passed') is not True:raise ValueError('Actual base receipt is not passing: '+name)
        hashes=report.get('hashes')
        if not isinstance(hashes,dict) or not hashes:raise ValueError('Actual base receipt has no input hashes: '+name)
        originals[name]=hashlib.sha256(raw).hexdigest()
        for item,expected in hashes.items():
            source=confined(ROOT,item)
            if digest(source)!=expected:raise ValueError('Actual base receipt is stale: '+item)
            sources[item]=source.read_bytes()
        sources[relative]=raw
    project='plugin/src/Jellyfin.Plugin.Velvetfin/'
    for relative in [*VERIFIER_INPUTS,project+'Jellyfin.Plugin.Velvetfin.csproj',project+'bin/Release/net10.0/Jellyfin.Plugin.Velvetfin.dll','.test-results/release-package-verification.json']:
        sources[relative]=(ROOT/relative).read_bytes()
    for relative,raw in sources.items():
        target=confined(mirror,relative);target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(raw)
    command=[sys.executable,str(mirror/'tools/verify_release.py')]
    mirror_env={**os.environ,'VELVETFIN_WORKSPACE_ROOT':str(mirror)}
    healthy=subprocess.run([*command,'--candidate'],cwd=mirror,env=mirror_env,capture_output=True,encoding='utf-8',timeout=120)
    (folder/'base-positive.log').write_text(healthy.stdout+healthy.stderr,encoding='utf-8',newline='\n')
    if healthy.returncode:raise ValueError('Verbatim actual base mirror does not pass: '+healthy.stdout.strip())
    # Exercise every exact-ZIP check as well. This deliberately base-only mirror
    # has no completed release levels; the genuine CLI must reach that M10 gap,
    # rather than failing an earlier archive/DLL/manifest check.
    packaged=subprocess.run([*command,'--zip',str(archive)],cwd=mirror,env=mirror_env,capture_output=True,encoding='utf-8',timeout=120)
    package_message=(packaged.stdout+packaged.stderr).strip()
    (folder/'package-preflight.log').write_text(packaged.stdout+packaged.stderr,encoding='utf-8',newline='\n')
    if packaged.returncode==0 or not package_message.startswith('Release report has blocking gaps:'):
        raise ValueError('Actual exact-ZIP baseline did not reach its expected incomplete M10 levels: '+package_message)
    binding=mirror/'.test-results/binding-verification.json';original=binding.read_bytes();changed=deepcopy(json.loads(original));changed['packaged']=False
    before=json.loads(original)
    if before.get('packaged') is not True:raise ValueError('Actual baseline does not already cover the packaged ZIP')
    differences=[key for key in set(before)|set(changed) if before.get(key)!=changed.get(key)]
    if differences!=['packaged']:raise ValueError('Negative control changed more than packaged')
    save(binding,changed)
    negative=subprocess.run([*command,'--zip',str(archive)],cwd=mirror,env=mirror_env,capture_output=True,encoding='utf-8',timeout=120)
    (folder/'base-negative.log').write_text(negative.stdout+negative.stderr,encoding='utf-8',newline='\n')
    binding.write_bytes(original)
    expected='Bindings receipt must prove the exact packaged ZIP'
    return {'passed':negative.returncode!=0 and (negative.stdout+negative.stderr).strip()==expected,'positiveExitCode':healthy.returncode,'exactZipPreflightReached':'M10 incomplete release levels (expected; no passing release is manufactured)','exactZipPreflightMessage':package_message,'negativeExitCode':negative.returncode,'negativeMessage':(negative.stdout+negative.stderr).strip(),'expectedMessage':expected,'changedFields':['binding-verification.json.packaged'],'actualReceiptHashes':originals,'copiedInputs':{relative:hashlib.sha256(raw).hexdigest() for relative,raw in sources.items()},'root':str(mirror)}


def capture_served_assets(api, folder):
    """Keep the uncompressed bodies to replay the public gzip budgets later."""
    folder.mkdir()
    observations = {}
    for name, expected_type in SHIPPED_ASSET_MEDIA_TYPES.items():
        status, body, headers = api.call('GET', f'/web/velvetfin/{name}')
        media_type = headers.get('Content-Type', '').split(';', 1)[0].strip().lower()
        if status != 200 or not body or media_type != expected_type or headers.get('Content-Encoding', 'identity') != 'identity':
            raise ValueError(f'Shipped asset {name} did not return a nonempty identity response of type {expected_type}')
        (folder/name).write_bytes(body)
        observations[name] = {'status':status, 'mediaType':media_type, 'sha256':hashlib.sha256(body).hexdigest()}
    return observations


def execute(data:Path,api,summary)->dict:
    """Return actual/expected checks for server_performance.execute to merge."""
    data=Path(data);folder=data/'artifact-checks';folder.mkdir(exist_ok=False)
    result={'schema_version':2,'passed':False,'checks':[],'behaviours':[],'requests':[],'failures':[],'artifacts':{}}
    def check(kind,name,actual,expected,behaviours=(),observations=None):
        passed=actual==expected;row={'kind':kind,'name':name,'actual':actual,'expected':expected,'passed':passed,'behaviours':list(behaviours)}
        if observations is not None:row['observations']=observations
        result['checks'].append(row)
        if passed:result['behaviours'].extend(behaviours)
        else:result['failures'].append(name)
    def request(route):
        status,body,_=api.call('GET',route);result['requests'].append({'method':'GET','route':route,'status':status,'at':datetime.now(timezone.utc).isoformat(),'responseSha256':hashlib.sha256(body).hexdigest()})
        if status!=200:raise RuntimeError('Actual server read failed: '+route+' status '+str(status))
        if route=='/Velvetfin/Settings' and not isinstance(json.loads(body),dict):raise RuntimeError('Actual authenticated settings response is not an object')
        return {'status':status,'sha256':hashlib.sha256(body).hexdigest()}
    try:
        archive=Path(summary['pluginSource']).resolve()
        if not archive.is_file() or digest(archive)!=summary['pluginZipSha256']:raise ValueError('Actual server does not identify the exact candidate ZIP')
        expected=summary['pluginDllSha256'];dll=data/'plugins'/('Velvetfin_'+summary['pluginVersion'])/'Jellyfin.Plugin.Velvetfin.dll'
        if digest(dll)!=expected:raise ValueError('Installed production DLL differs from the actual launch summary')
        with zipfile.ZipFile(archive) as packaged:
            from flat_package import archive_plugin_paths
            member,_=archive_plugin_paths(packaged)
            packaged_hash=hashlib.sha256(packaged.read(member)).hexdigest()
            if packaged_hash!=expected:raise ValueError('Exact packaged DLL differs from the actual installed assembly')
            result['artifacts']['exactPackagedAssembly']={'zipSha256':digest(archive),'member':member,'dllSha256':packaged_hash}
        result['servedAssets'] = capture_served_assets(api, folder/'web-assets')
        positive=list((data/'plugins').rglob('Velvetfin.TestProvider.dll'))
        if len(positive)!=1:raise ValueError('Exactly one actually installed test-provider positive control is required')
        log_path=data/'stdout.log';log_before=log_path.read_bytes();loader_before=[line for line in log_before.decode('utf-8',errors='replace').splitlines() if 'Loaded plugin: Velvetfin ' in line and 'TestProvider' not in line]
        if not loader_before:raise ValueError('Actual loader log does not identify the production plugin')
        health=request('/health');settings=request('/Velvetfin/Settings');before=digest(dll)
        inspector=folder/'inputs/assembly-inspect';inspector.mkdir(parents=True)
        for name in ['AssemblyInspect.csproj','Program.cs','NuGet.Config']:shutil.copy2(ROOT/'tools/perf/assembly-inspect'/name,inspector/name)
        output=folder/'installed-type-references.json'
        command=['dotnet','run','--project',str(inspector/'AssemblyInspect.csproj'),'-c','Release','--',str(dll),str(positive[0]),str(output)]
        inspected=subprocess.run(command,cwd=folder,capture_output=True,encoding='utf-8',timeout=120)
        (folder/'assembly-inspect.log').write_text(inspected.stdout+inspected.stderr,encoding='utf-8',newline='\n')
        if inspected.returncode or not output.is_file():raise ValueError('Installed PE metadata inspection failed: '+inspected.stdout.strip())
        metadata=json.loads(output.read_text(encoding='utf-8'));result['artifacts']['typeReferences']=metadata
        no_http=metadata.get('passed') is True and metadata['production']['sha256']==expected and not metadata['production']['httpTypeReferences'] and bool(metadata['positiveControl']['httpTypeReferences'])
        # proves: VF-0371
        check('state','actual installed production DLL has no Http type references and installed positive control does',no_http,True,['VF-0371'],metadata)
        # proves: VF-0398
        no_internet=no_http and metadata['production'].get('internetClientTypeReferences')==[] and packaged_hash==metadata['production']['sha256']
        check('state','exact packaged DLL has no direct internet-client type references',no_internet,True,['VF-0398'],{'package':result['artifacts']['exactPackagedAssembly'],'metadata':metadata})
        mirrored=mirror_base(folder,archive);result['artifacts']['verifier']=mirrored
        # proves: VF-0357
        check('state','actual release CLI rejects only packaged=false using verbatim current passing base evidence',mirrored['passed'],True,['VF-0357'],mirrored)
        check('requests','actual server health stays available during read-only artifact checks',request('/health')['status'],health['status'])
        check('requests','actual authenticated filtered settings remain byte identical',request('/Velvetfin/Settings'),settings)
        check('state','actual installed production DLL remains byte identical',digest(dll),before)
        log_after=log_path.read_bytes();loader_after=[line for line in log_after.decode('utf-8',errors='replace').splitlines() if 'Loaded plugin: Velvetfin ' in line and 'TestProvider' not in line]
        check('server-log','actual plugin loader identity remains unchanged',loader_after,loader_before)
        check('server-log','actual retained server log prefix is unchanged',hashlib.sha256(log_after[:len(log_before)]).hexdigest(),hashlib.sha256(log_before).hexdigest())
    except Exception as error:result['failures'].append(str(error))
    result['behaviours']=sorted(set(result['behaviours']));result['passed']=bool(result['checks']) and not result['failures'] and all(row['passed'] for row in result['checks'])
    result['retainedInputs']={path.relative_to(data).as_posix():digest(path) for path in folder.rglob('*') if path.is_file()}
    save(folder/'artifact-receipt.json',result)
    return result
