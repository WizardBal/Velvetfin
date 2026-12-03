"""SIGKILL the actual installer at executed source-line boundaries in owned copies.

Every checkpoint is retained before retry. Real Jellyfin startup uses another
copy, so it cannot rewrite the checkpoint or its protected-file inventory.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from legacy_archive import (LEGACY_DLL_MEMBER, LEGACY_DLL_SHA256, LEGACY_FIXTURE_REL,
                            LEGACY_ZIP_SHA256, write_legacy_nested_zip)

ROOT=Path(os.environ.get('VELVETFIN_WORKSPACE_ROOT',str(Path(__file__).resolve().parents[2]))).resolve()
REAL_ARCHIVES={
    'legacy-nested':(LEGACY_FIXTURE_REL,LEGACY_ZIP_SHA256,LEGACY_DLL_MEMBER,LEGACY_DLL_SHA256),
}

def verify_real_archive(root,scenario):
    relative,archive_hash,dll_name,dll_hash=REAL_ARCHIVES[scenario];path=Path(root)/relative
    if scenario=='legacy-nested' and not path.exists():
        write_legacy_nested_zip(path)
    if hashlib.sha256(path.read_bytes()).hexdigest()!=archive_hash:raise ValueError('Historical '+scenario+' archive identity differs')
    with zipfile.ZipFile(path) as zipped:
        if hashlib.sha256(zipped.read(dll_name)).hexdigest()!=dll_hash:raise ValueError('Historical '+scenario+' DLL identity differs')
    return path

def observed_installer(item,archive,bash,output,scenario):
    """Retain the exact child command and both streams even on an early exit."""
    argv=[bash,'-c','export PATH="$MQ_TEST_BIN:$PATH"; exec bash "$@"','velvetfin-test',item.script.as_posix(),str(archive)]
    cwd=item.script.parents[2]
    result=subprocess.run(argv,env=item.env,cwd=cwd,text=True,encoding='utf-8',errors='replace',stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    (output/(scenario+'-baseline.stdout.log')).write_text(result.stdout,encoding='utf-8',newline='\n')
    (output/(scenario+'-baseline.stderr.log')).write_text(result.stderr,encoding='utf-8',newline='\n')
    trace=item.root/'source-lines.tsv'
    if trace.is_file():shutil.copy2(trace,output/(scenario+'-source-lines.tsv'))
    (output/(scenario+'-process.json')).write_text(json.dumps({'argv':argv,'cwd':str(cwd),'returncode':result.returncode,'tracePresent':trace.is_file()},indent=2)+'\n',encoding='utf-8',newline='\n')
    return result


def configure_offline_probe(api,directory):
    """Read real native descriptors, configure the owned empty server and read back."""
    from rig.offline_providers import plan,verify
    def request(method,path,body=None):
        status,payload,_=api.call(method,path,body)
        if status not in (200,201,204):raise RuntimeError('Native interruption setup failed: '+method+' '+path+' HTTP '+str(status))
        return json.loads(payload) if payload else None
    request('POST','/Startup/Configuration',{'UICulture':'en-US','MetadataCountryCode':'US','PreferredMetadataLanguage':'en'})
    request('GET','/Startup/User');request('POST','/Startup/User',{'Name':'rigadmin','Password':'rig-pass-1'})
    request('POST','/Startup/RemoteAccess',{'EnableRemoteAccess':False,'EnableAutomaticPortMapping':False});request('POST','/Startup/Complete')
    auth=request('POST','/Users/AuthenticateByName',{'Username':'rigadmin','Pw':'rig-pass-1'});api.token=auth['AccessToken'];api.user_id=auth['User']['Id']
    config=request('GET','/System/Configuration');available=request('GET','/Libraries/AvailableOptions?isNewLibrary=true')
    available['ByContentType']={kind:request('GET','/Libraries/AvailableOptions?isNewLibrary=true&libraryContentType='+kind) for kind in ['movies','tvshows','mixed','music','homevideos','boxsets']}
    (directory/'offline-provider-options.json').write_text(json.dumps(available,indent=2)+'\n',encoding='utf-8',newline='\n')
    config,types,policy=plan(config,available);request('POST','/System/Configuration',config)
    actual=request('GET','/System/Configuration');folders=request('GET','/Library/VirtualFolders')
    issues=verify(actual,folders,types,policy['remoteProviderNames'],[])
    if folders!=[]:issues.append('Owned installer startup probe unexpectedly contains libraries')
    (directory/'offline-provider-verification.json').write_text(json.dumps({'passed':not issues,'errors':issues,'actualConfiguration':actual,'actualVirtualFolders':folders,'expectedTypes':types,'policy':policy},indent=2)+'\n',encoding='utf-8',newline='\n')
    if issues:raise RuntimeError('Native interruption provider readback failed: '+'; '.join(issues))


def retain_probe(directory,data,identity,result,process,coverage=None,checkpoint_inventory=None,previous_dll=None,native_inventory_sha=None):
    """Finalize only after owned native exit; every positive is derived from bytes."""
    from rig.server_log import retain
    from provider_evidence import errors as provider_errors
    from release_evidence import sha256
    if process.poll() is None:raise RuntimeError('Cannot scan interruption native output before owned process exit')
    proof=retain(directory,'fresh');proof_path=directory/'server-log-verification.json'
    dlls=list((data/'plugins').glob('Velvetfin_*/Jellyfin.Plugin.Velvetfin.dll'))
    installed=sha256(dlls[0]) if len(dlls)==1 else None
    summary={'runtimeVersion':result.get('actualVersion'),'healthy':result.get('healthy') is True,'identity':identity,'scenario':'fresh','runDirectory':str(directory),'tier':{'libraries':[]},'pluginDllSha256':installed,'pluginZipSha256':identity['zipSha256'],
             'serverLogVerification':{'passed':proof['passed'],'receipt':proof_path.name,'sha256':sha256(proof_path)},'nativeExitCode':process.returncode}
    issues=provider_errors(summary,directory)
    offline=json.loads((directory/'offline-receipt.json').read_text(encoding='utf-8'))
    summary['offlineVerification']={'passed':offline.get('passed') is True,'sampleCount':offline.get('sampleCount'),'externalConnections':len(offline.get('externalConnections',[]))}
    log=(directory/'stdout.log').read_text(encoding='utf-8');result['pluginLoaded']='Loaded assembly Jellyfin.Plugin.Velvetfin, Version='+identity['version'] in log
    result.update(serverLogPassed=proof['passed'],providerErrors=issues,offlinePassed=offline.get('passed') is True)
    result['passed']=result.get('passed') is True and proof['passed'] and not issues and offline.get('passed') is True
    if coverage is not None:
        from installer_coverage import inventory_ok
        summary.update(coverage=coverage,checkpointDllInventory=checkpoint_inventory,previousDllSha256=previous_dll,nativeFileInventorySha256=native_inventory_sha)
        valid=inventory_ok(coverage['scenario'],coverage['phase'],checkpoint_inventory,identity['dllSha256'],previous_dll)
        summary['releaseEligible']=result['passed'] and valid and (coverage['phase']=='before-retry' or (installed==identity['dllSha256'] and result['pluginLoaded']))
    else:summary['releaseEligible']=result['passed'] and installed==identity['dllSha256'] and result['pluginLoaded']
    path=directory/'run-summary.json';path.write_text(json.dumps(summary,indent=2)+'\n',encoding='utf-8',newline='\n')
    result['summary']=path
    result['log']=directory/'stdout.log';result['logProof']=proof_path
    return result


def bind_retry_probes(record,probes,root,identity,phase='after-retry'):
    """Each required runtime qualifies its own actual stopped log and readback."""
    from release_evidence import sha256
    from backend_evidence import qualify_backend
    tests=[]
    for probe in probes:
        directory=(root/probe['summary']['path']).parent
        coverage={'scenario':record['scenario'],'boundary':[record['ordinal'],record['afterLine'],record['beforeLine']],'runtime':probe['server'],'phase':phase}
        raw={'name':record['name']+'/'+phase+'/'+probe['server'],'coverage':coverage,'passed':record['passed'] and probe['passed'],'behaviours':record['behaviours'],'failures':[],
             'checks':record['checks']+[{'kind':'requests','name':'this native runtime answered healthy','actual':[probe['healthy'],probe['httpStatus']],'expected':[True,200],'passed':probe['healthy'] and probe['httpStatus']==200,'behaviours':record['behaviours']}]}
        path=directory/'checkpoint-observations.json';path.write_text(json.dumps(raw,indent=2)+'\n',encoding='utf-8',newline='\n')
        test={key:raw[key] for key in ['name','passed','behaviours','coverage']}
        test['backend_evidence']={key:probe[key] for key in ['summary','log','logProof']}
        test['backend_evidence'].update(probe['providerReferences']);test['backend_evidence']['receipt']={'path':path.relative_to(root).as_posix(),'sha256':sha256(path)}
        qualified,issues=qualify_backend(root,test,identity,interrupted=phase=='before-retry');test['passed']=test['passed'] and qualified;test['errors']=issues;tests.append(test)
    return tests


def snapshot():
    output=Path(tempfile.mkdtemp(prefix='run-',dir=ROOT/'.test-results/installer-interruptions'))
    bundle=output/'inputs'
    for relative in ['tools/controls/installer_interruptions.py','tools/controls/installer-boundaries.json','tools/installer_coverage.py','tools/legacy_archive.py','tools/flat_package.py','tools/check_installer.py','tools/test_result_receipt.py','tools/release_evidence.py','tools/unit-inputs.json','tools/backend_evidence.py','tools/server_log_evidence.py','tools/provider_evidence.py','tools/rig/offline_providers.py','tools/rig/server_log.py','tools/rig/native_logging.py','tools/rig/rig.py','tools/rig/offline_webroot.py','tools/rig/runtime-registry.json','plugin/package/install-velvetfin.sh']:
        destination=bundle/relative;destination.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(ROOT/relative,destination)
    env={**os.environ,'VELVETFIN_WORKSPACE_ROOT':str(ROOT),'VELVETFIN_INSTALLER_BUNDLE':str(bundle),'VELVETFIN_INSTALLER_OUTPUT':str(output),'PYTHONUNBUFFERED':'1'}
    return subprocess.call([sys.executable,'-u',str(bundle/'tools/controls/installer_interruptions.py'),*sys.argv[1:]],env=env,cwd=ROOT)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--zip',type=Path,required=True)
    parser.add_argument('--limit',type=int,help='diagnostic checkpoint limit; never a release pass')
    parser.add_argument('--fixture-only',action='store_true',help='diagnostic filesystem checks without real server startup')
    parser.add_argument('--trace-only',action='store_true',help='capture success-path command traces only; never release evidence')
    parser.add_argument('--hook-smoke',action='store_true',help='run one fresh installer DEBUG-hook diagnostic only; never release evidence')
    args=parser.parse_args()
    if (args.trace_only or args.hook_smoke) and (args.limit is not None or args.fixture_only or (args.trace_only and args.hook_smoke)):parser.error('Trace and hook diagnostics cannot be combined with each other or checkpoint diagnostics')
    if not os.environ.get('VELVETFIN_INSTALLER_BUNDLE'):
        (ROOT/'.test-results/installer-interruptions').mkdir(parents=True,exist_ok=True)
        return snapshot()
    bundle=Path(os.environ['VELVETFIN_INSTALLER_BUNDLE']);output=Path(os.environ['VELVETFIN_INSTALLER_OUTPUT'])
    sys.path.insert(0,str(bundle/'tools'))
    from release_evidence import capture_inputs,identity,sha256,write_receipt
    from check_installer import Installer,BASH
    from rig.rig import choose_port,write_network_config,wait_healthy,OfflineSampler,RigApi
    from rig.offline_webroot import prepare_offline_webroot,verify_offline_webroot
    from installer_coverage import manifest,validate_registry,validate_trace,phase_keys_errors,file_inventory,dll_inventory,inventory_ok,candidate_archive_layout,prepare_reinstall_fixture,reinstall_pruned,SCENARIOS
    archive=args.zip.resolve()
    if not archive.is_file():parser.error('exact candidate ZIP must exist')
    before=identity(ROOT,archive,include_tests=False)
    layout=candidate_archive_layout(archive,before)
    if layout is None:raise RuntimeError('Candidate ZIP does not contain the exact launch DLL')
    consumed=capture_inputs([path for path in bundle.rglob('*') if path.is_file()],ROOT)
    registry=json.loads((bundle/'tools/rig/runtime-registry.json').read_text(encoding='utf-8'))
    # Proposal traces establish new source boundaries for human review; they
    # never produce a release receipt or bypass the strict manifest in a run.
    reviewed=({'fixtures':{'same-version':{'sentinel':'obsolete-reinstall-fixture.txt'}},'scenarios':{}}
              if args.trace_only else manifest(bundle,layout=layout))
    validate_registry(registry)
    if not args.trace_only and sha256(bundle/'plugin/package/install-velvetfin.sh')!=reviewed['installerSha256']:raise RuntimeError('Installer differs from reviewed boundaries')
    real_archives={scenario:verify_real_archive(ROOT,scenario) for scenario in REAL_ARCHIVES}
    runtimes={row['minor']:ROOT/row['runtime'] for row in registry['servers'] if row['channel']=='stable' and row['required']}
    tests=[];gaps=[];webroots={}
    trace_code='''VF_INDEX=0
vf_line_boundary() {
  if [ "${BASH_SUBSHELL:-0}" != 0 ] || [ ! "${BASH_SOURCE[1]:-}" -ef "$VF_SCRIPT" ]; then return 0; fi
  VF_INDEX=$((VF_INDEX+1))
  printf '%s\\t%s\\n' "$VF_INDEX" "${BASH_LINENO[0]}" >> "$VF_TRACE"
  if [ "$VF_INDEX" = "${VF_KILL_AT:-0}" ]; then trap - DEBUG; kill -KILL "$BASHPID"; fi
  return 0
}
set -o functrace
trap vf_line_boundary DEBUG
'''

    def fixture(scenario):
        item=Installer('test_explicit_archive_replaces_only_its_version_and_preserves_older_installs');item.setUp()
        if scenario in real_archives:
            with zipfile.ZipFile(real_archives[scenario]) as zipped:zipped.extractall(item.config/'plugins')
        elif scenario=='same-version':
            prepare_reinstall_fixture(item.config,archive,before,reviewed['fixtures']['same-version']['sentinel'])
        elif scenario!='fresh':raise ValueError('Unknown installer fixture scenario: '+scenario)
        protected=item.config/'plugins/configurations/UserOwnedSettings.xml';protected.parent.mkdir(parents=True,exist_ok=True);protected.write_bytes(b'<UserOwnedSettings>preserve-byte-for-byte</UserOwnedSettings>')
        media=item.root/'media';media.mkdir();(media/'unchanged.nfo').write_bytes(b'preserved media metadata')
        hook=item.root/'line-hook.sh';hook.write_text(trace_code,encoding='utf-8',newline='\n')
        item.env.update(BASH_ENV=hook.as_posix(),VF_SCRIPT=item.script.as_posix(),VF_TRACE=(item.root/'source-lines.tsv').as_posix())
        return item

    def inventory(item):
        protected={}
        for base in [item.config,item.root/'media']:
            for path in base.rglob('*'):
                if not path.is_file():continue
                relative=path.relative_to(item.root).as_posix();parts=Path(relative).parts
                own=any(part.startswith(('.velvetfin-staging.','Velvetfin_')) for part in parts)
                if not own:protected[relative]=sha256(path)
        return protected

    def probe(checkpoint,version,runtime,record,phase='before-retry'):
        checkpoint_config=checkpoint/phase/'config'
        checkpoint_files=file_inventory(checkpoint_config);checkpoint_dlls=dll_inventory(checkpoint_files)
        previous_dll=before['dllSha256'] if record['scenario']=='same-version' else reviewed['fixtures'].get(record['scenario'],{}).get('dllSha256')
        coverage={'scenario':record['scenario'],'boundary':[record['ordinal'],record['afterLine'],record['beforeLine']],'runtime':version,'phase':phase}
        suffix=version+'-'+phase;destination=checkpoint/('probe-'+suffix);shutil.copytree(checkpoint/phase/'config',destination)
        native_before=file_inventory(destination)
        if native_before!=checkpoint_files:raise RuntimeError('Copied native startup data differs from checkpoint')
        assert destination.resolve().is_relative_to(output.resolve())
        port=choose_port(8700);write_network_config(destination/'config',port)
        if version not in webroots:
            owner=output/'offline-native-webroots'/version;owner.mkdir(parents=True)
            webroots[version]=prepare_offline_webroot(runtime/'jellyfin-web',owner)
        native_web,profile=webroots[version]
        probe_directory=checkpoint/'native-probes'/suffix;probe_directory.mkdir(parents=True)
        from rig.native_logging import prepare as prepare_native_logging
        logging_profile=prepare_native_logging(runtime,destination/'config',probe_directory)
        log_path=probe_directory/'stdout.log';log=log_path.open('w',encoding='utf-8');result={'passed':False}
        command=[str(runtime/'jellyfin.exe'),'--datadir',str(destination),'--configdir',str(destination/'config'),'--cachedir',str(destination/'cache'),'--logdir',str(destination/'log'),'--webdir',str(native_web),'--ffmpeg',str(runtime/'ffmpeg.exe')]
        process=subprocess.Popen(command,stdout=log,stderr=subprocess.STDOUT,env={**os.environ,'HTTP_PROXY':'http://127.0.0.1:9','HTTPS_PROXY':'http://127.0.0.1:9','ALL_PROXY':'http://127.0.0.1:9','http_proxy':'http://127.0.0.1:9','https_proxy':'http://127.0.0.1:9','all_proxy':'http://127.0.0.1:9','NO_PROXY':'127.0.0.1,localhost,::1','no_proxy':'127.0.0.1,localhost,::1'},creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0));sampler=OfflineSampler([process])
        try:
            sampler.start(1)
            healthy=wait_healthy('http://127.0.0.1:'+str(port),process,60)
            status,public,_=RigApi('http://127.0.0.1:'+str(port)).call('GET','/System/Info/Public') if healthy else (0,b'{}',{})
            actual=json.loads(public).get('Version') if healthy else None
            result.update(server=version,healthy=healthy,httpStatus=status,actualVersion=actual,passed=healthy and status==200 and str(actual).startswith(version+'.'))
            if healthy:configure_offline_probe(RigApi('http://127.0.0.1:'+str(port)),probe_directory)
            return result
        finally:
            sampler.stop()
            if process.poll() is None:
                process.terminate()
                try:process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    subprocess.run(['taskkill','/PID',str(process.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL);process.wait()
            sampler.receipt(probe_directory/'offline-receipt.json');log.close()
            from rig.native_logging import verify as verify_native_logging
            logging_profile['finalVerification']=verify_native_logging(logging_profile)
            (probe_directory/'native-logging-verification.json').write_text(json.dumps(logging_profile,indent=2)+'\n',encoding='utf-8',newline='\n')
            if not logging_profile['finalVerification']['passed']:result['passed']=False
            native_after=file_inventory(destination)
            protected='plugins/configurations/UserOwnedSettings.xml'
            if native_after.get(protected)!=native_before.get(protected) or not inventory_ok(record['scenario'],phase,dll_inventory(native_after),before['dllSha256'],previous_dll):result['passed']=False
            retained=probe_directory/'native-retained-files'
            for relative in set(dll_inventory(native_after))|{protected}:
                source=destination/relative
                if source.is_file():
                    target=retained/relative;target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(source,target)
            native_path=probe_directory/'native-file-inventory.json';native_path.write_text(json.dumps({'before':native_before,'after':native_after},indent=2)+'\n',encoding='utf-8',newline='\n')
            retain_probe(probe_directory,destination,before,result,process,coverage,checkpoint_dlls,previous_dll,sha256(native_path))
            for key in ['summary','log','logProof']:
                path=result[key];result[key]={'path':path.relative_to(ROOT).as_posix(),'sha256':sha256(path)}
            result['providerReferences']={name:{'path':(probe_directory/name).relative_to(ROOT).as_posix(),'sha256':sha256(probe_directory/name)} for name in ['offline-provider-options.json','offline-provider-verification.json']}
            # Only the disposable probe copy is removed, after the owned process exits.
            assert destination.resolve().is_relative_to(output.resolve()) and destination.name=='probe-'+suffix
            shutil.rmtree(destination)

    trace_scenarios=['fresh'] if args.hook_smoke else list(SCENARIOS)
    trace_results=[];trace_evidence={}
    for scenario in trace_scenarios:
        baseline=fixture(scenario)
        try:
            result=observed_installer(baseline,archive,BASH,output,scenario)
            if result.returncode:raise RuntimeError('Uninterrupted '+scenario+' baseline failed with exit '+str(result.returncode)+'; see retained process JSON and stdout/stderr logs in '+str(output))
            trace_path=baseline.root/'source-lines.tsv'
            if not trace_path.is_file():raise RuntimeError('Installer completed without a DEBUG trace; see retained process JSON and stdout/stderr logs in '+str(output))
            baseline_trace=trace_path.read_text().splitlines()
            rows=[tuple(map(int,line.split('\t'))) for line in baseline_trace]
            # Each command boundary is immediately after the previously executed
            # source line. Repeated visits are retained, rather than deduplicated.
            checkpoints=[(ordinal,rows[index-1][1],line) for index,(ordinal,line) in enumerate(rows) if index]
            if scenario in reviewed['scenarios']:validate_trace(reviewed,scenario,checkpoints)
            (output/(scenario+'-boundaries.json')).write_text(json.dumps(checkpoints,indent=2)+'\n',encoding='utf-8')
            trace_path=output/(scenario+'-boundaries.json');trace_evidence[scenario]={'path':trace_path.relative_to(ROOT).as_posix(),'sha256':sha256(trace_path)}
        finally:baseline.tearDown()
        if args.trace_only or args.hook_smoke:
            path=output/(scenario+'-boundaries.json')
            trace_results.append({'scenario':scenario,'count':len(checkpoints),'boundaries':path.relative_to(ROOT).as_posix(),'sha256':sha256(path),'fixture':('empty' if scenario=='fresh' else 'exact candidate ZIP with obsolete sentinel' if scenario=='same-version' else REAL_ARCHIVES[scenario][0])})
            continue
        selected=checkpoints[:args.limit] if args.limit is not None else checkpoints
        # proves: VF-0395
        for ordinal,after_line,before_line in selected:
            item=fixture(scenario);checkpoint=output/(scenario+'-'+str(ordinal));checkpoint.mkdir();record={'name':scenario+' SIGKILL after source line '+str(after_line)+' boundary '+str(ordinal),'afterLine':after_line,'beforeLine':before_line,'ordinal':ordinal,'scenario':scenario,'behaviours':['VF-0395'],'passed':False}
            try:
                protected_before=inventory(item);item.env['VF_KILL_AT']=str(ordinal)
                result=item.run_installer(archive);(checkpoint/'interrupted.log').write_text(result.stdout,encoding='utf-8')
                observed=(item.root/'source-lines.tsv').read_text().splitlines()
                killed=result.returncode!=0 and observed[-1]==str(ordinal)+'\t'+str(before_line)
                protected_after=inventory(item)
                shutil.copytree(item.config,checkpoint/'before-retry/config');shutil.copytree(item.root/'media',checkpoint/'before-retry/media')
                prior=before['dllSha256'] if scenario=='same-version' else reviewed['fixtures'].get(scenario,{}).get('dllSha256')
                recoverable=inventory_ok(scenario,'before-retry',dll_inventory(file_inventory(item.config)),before['dllSha256'],prior)
                # Every interrupted and retried checkpoint starts on every supported version.
                interrupted_probes=[] if args.fixture_only else [probe(checkpoint,version,runtime,record) for version,runtime in runtimes.items()]
                item.env.pop('BASH_ENV');retry=item.run_installer(archive);(checkpoint/'retry.log').write_text(retry.stdout,encoding='utf-8')
                installed=item.config/'plugins'/('Velvetfin_'+before['version'])/'Jellyfin.Plugin.Velvetfin.dll'
                with zipfile.ZipFile(archive) as zipped:
                    from flat_package import archive_plugin_paths
                    member,_=archive_plugin_paths(zipped);expected=hashlib.sha256(zipped.read(member)).hexdigest()
                sentinel_removed=scenario!='same-version' or reinstall_pruned(item.config,before['version'],reviewed['fixtures']['same-version']['sentinel'])
                retry_ok=(retry.returncode==0 and installed.is_file() and sha256(installed)==expected and
                          inventory_ok(scenario,'after-retry',dll_inventory(file_inventory(item.config)),before['dllSha256'],prior) and
                          inventory(item)==protected_before and sentinel_removed)
                shutil.copytree(item.config,checkpoint/'after-retry/config')
                probes=[] if args.fixture_only else [probe(checkpoint,version,runtime,record,'after-retry') for version,runtime in runtimes.items()]
                probes_ok=all(p['passed'] and p['pluginLoaded'] for p in probes)
                checks=[{'kind':'requests','name':'all stable runtimes answer healthy after the exact retry','actual':[(p['server'],p['httpStatus']) for p in probes],'expected':[(version,200) for version in runtimes] if not args.fixture_only else []},
                        {'kind':'state','name':'protected config/media inventory is byte identical','actual':protected_after,'expected':protected_before},
                        {'kind':'state','name':'retry installs the exact candidate DLL','actual':sha256(installed) if installed.is_file() else None,'expected':before['dllSha256']},
                        {'kind':'server-log','name':'every real runtime loads the installed candidate assembly','actual':[p['pluginLoaded'] for p in probes],'expected':[True for _ in runtimes] if not args.fixture_only else []}]
                if scenario=='same-version':checks.append({'kind':'state','name':'same-version retry removes the obsolete fixture file','actual':sentinel_removed,'expected':True})
                if scenario=='legacy-nested':
                    old='plugins/'+LEGACY_DLL_MEMBER
                    for phase in ('before-retry','after-retry'):
                        previous=checkpoint/phase/'config'/old
                        checks.append({'kind':'state','name':'previous Velvetfin DLL survives '+phase,
                                       'actual':sha256(previous) if previous.is_file() else None,'expected':prior})
                for check in checks:check['passed']=check['actual']==check['expected'];check['behaviours']=['VF-0395']
                record.update(killed=killed,interruptedExitCode=result.returncode,protectedBefore=protected_before,protectedAfter=protected_after,recoverable=recoverable,retryPassed=retry_ok,interruptedServers=interrupted_probes,servers=probes,checks=checks,failures=[],currentZipSha256=sha256(archive),passed=killed and protected_before==protected_after and recoverable and retry_ok and all(p['passed'] for p in interrupted_probes) and probes_ok and all(c['passed'] for c in checks))
                raw_path=checkpoint/'observations.json';raw_path.write_text(json.dumps(record,indent=2)+'\n',encoding='utf-8')
                if probes:
                    qualified=bind_retry_probes(record,interrupted_probes,ROOT,before,'before-retry')+bind_retry_probes(record,probes,ROOT,before);tests.extend(qualified)
                    if not all(test['passed'] for test in qualified):record['passed']=False;record['qualificationErrors']=[issue for test in qualified for issue in test['errors']]
            except Exception as error:record['error']=str(error)
            finally:item.tearDown()
            (checkpoint/'checkpoint.json').write_text(json.dumps(record,indent=2)+'\n',encoding='utf-8');tests.append(record);print(json.dumps({'checkpoint':checkpoint.name,'passed':record['passed'],'error':record.get('error')}),flush=True)
    if args.trace_only or args.hook_smoke:
        inputs=[archive,*real_archives.values(),*[p for p in bundle.rglob('*') if p.is_file()]]
        diagnostic={'releaseEligible':False,'passed':False,'scope':'Single hook smoke only; no SIGKILL, native recovery or release qualification' if args.hook_smoke else 'Trace capture only; no SIGKILL, native recovery or release qualification','identity':before,'consumedInputs':capture_inputs(inputs,ROOT),'scenarios':trace_results}
        (output/'trace-diagnostic.json').write_text(json.dumps(diagnostic,indent=2)+'\n',encoding='utf-8',newline='\n')
        print(json.dumps({'traceDiagnostic':str(output/'trace-diagnostic.json'),'releaseEligible':False}),flush=True)
        return 0
    if args.limit is not None or args.fixture_only:gaps.append('Diagnostic partial execution cannot establish the complete recovery lane')
    gaps.extend(phase_keys_errors(reviewed,tests))
    for version,(webroot,profile) in webroots.items():
        profile['finalVerification']=verify_offline_webroot(profile)
        if not profile['finalVerification']['passed']:gaps.append('Native/shared web bytes changed: '+version)
        (webroot.parent/'offline-webroot.json').write_text(json.dumps(profile,indent=2)+'\n',encoding='utf-8',newline='\n')
    if identity(ROOT,archive,include_tests=False)!=before:gaps.append('Production source, DLL or exact candidate changed during interruption recovery')
    consumed.update(capture_inputs([p for p in output.rglob('*') if p.is_file() and 'inputs' not in p.relative_to(output).parts],ROOT))
    consumed.update(capture_inputs([archive,*real_archives.values()],ROOT))
    write_receipt(ROOT/'.test-results/installer-interruption-verification.json',{'passed':bool(tests) and all(t['passed'] for t in tests) and not gaps,'tests':tests,'gaps':gaps,'traceEvidence':trace_evidence,'candidateFixture':{'path':archive.relative_to(ROOT).as_posix(),'sha256':sha256(archive),'layout':layout},'consumed_inputs':consumed,'environments':[{'servers':list(runtimes),'scope':reviewed['coverageScope']}]},root=ROOT,archive=archive)
    return 0 if tests and all(t['passed'] for t in tests) and not gaps else 1


if __name__=='__main__':raise SystemExit(main())
