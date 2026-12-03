"""Real Jellyfin release matrix. Every scheduled case retains its actual outcome."""
from __future__ import annotations
import argparse
from concurrent.futures import ThreadPoolExecutor,as_completed
from datetime import datetime,timezone
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import sys
import time

ROOT=Path(os.environ.get('VELVETFIN_WORKSPACE_ROOT',str(Path(__file__).resolve().parents[2]))).resolve()
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import release_evidence
from release_evidence import capture_inputs,identity,sha256,write_receipt
import native_startup_context
import native_startup_evidence
import native_auth_evidence
import native_close_evidence
import discovery_evidence
import flat_package
import j01_evidence
import j11_evidence
import journey_evidence
import server_log_evidence
from perf import ownership_evidence
LOADED_MATRIX_SOURCE=(Path(__file__).resolve(),sha256(Path(__file__).resolve()))
LOADED_STARTUP_SOURCES=tuple((Path(module.__file__).resolve(),sha256(Path(module.__file__).resolve())) for module in [native_startup_context,native_startup_evidence,native_auth_evidence,discovery_evidence,flat_package,release_evidence,j01_evidence,j11_evidence,journey_evidence,ownership_evidence,server_log_evidence,server_log_evidence.scanner_module])
_startup_manifest=Path(release_evidence.__file__).resolve().with_name('unit-inputs.json')
LOADED_STARTUP_SOURCES+=((_startup_manifest,sha256(_startup_manifest)),)
if getattr(server_log_evidence._rig,'__file__',None):LOADED_STARTUP_SOURCES+=((Path(server_log_evidence._rig.__file__).resolve(),sha256(Path(server_log_evidence._rig.__file__).resolve())),)

def bind_startup_collector_sources(consumed):
 """Bind the code actually imported, including its retained frozen location."""
 for path,loaded_hash in LOADED_STARTUP_SOURCES:
  if not path.is_file():raise ValueError('Consumed test input missing: '+path.relative_to(ROOT).as_posix())
  if sha256(path)!=loaded_hash:raise ValueError('Loaded native startup collector source changed: '+str(path))
  for relative in capture_inputs([path]):bind_startup_input(ROOT/relative,consumed)

def bind_startup_input(path,consumed):
 path=Path(path).resolve()
 if not path.is_relative_to(ROOT):raise ValueError('Native startup input escaped actual workspace: '+str(path))
 relative=path.relative_to(ROOT).as_posix();actual=sha256(path)
 if relative in consumed and consumed[relative]!=actual:raise ValueError('Changed consumed native startup input: '+relative)
 consumed[relative]=actual

def startup_context_for_record(directory,summary,consumed,engine,setup):
 # Clean and unsupported records need no optional native cache. Their existing
 # raw diagnostic guards remain strict, including errors delivered later.
 if engine!='webkit' or summary.get('runtimeVersion')!='12.2' or not isinstance(setup,dict) or not setup.get('nativeStartup'):return None
 if not any(isinstance(row,dict) and row.get('type')=='error' for row in setup.get('console',[])) and not any(isinstance(row,dict) and row.get('errors') for row in setup.get('sockets',[])):return None
 inputs=[directory/'run-summary.json',directory/'people.json',ROOT/'tools/test-deps/node_modules/playwright-core/browsers.json',*[ROOT/'.test-results/rig-runtime-12.2/jellyfin-web'/name for name in native_startup_context.FILES.values()]]
 if any(not path.is_file() for path in inputs):return None
 for path in inputs:bind_startup_input(path,consumed)
 return native_startup_context.context_for_run(ROOT,directory,summary,consumed,engine,setup)

def collect_j12_native_sources(summary,consumed,observation):
 """Collect only the SDK/UI files identified by this J12's bound runtime."""
 if observation.get('journey')!='J-12':return
 try:
  fixture=observation['childPolicyFixture'];reference=fixture['runtimeRegistry'];registry_path=(ROOT/reference['path']).resolve();relative=registry_path.relative_to(ROOT).as_posix()
  if not relative.startswith('.test-results/rig-inputs/') or consumed.get(relative)!=reference['sha256'] or sha256(registry_path)!=reference['sha256']:return
  registry=json.loads(registry_path.read_text(encoding='utf-8'));minor='.'.join(str(summary['runtimeVersion']).split('.')[:2]);matches=[row for row in registry['servers'] if row.get('minor')==minor and row.get('channel')=='stable' and row.get('required') is True]
  if len(matches)!=1 or reference['minor']!=minor:return
  runtime=(ROOT/matches[0]['runtime']).resolve()
  if not runtime.is_relative_to(ROOT) or runtime!=Path(summary['runtime']).resolve() or runtime!=Path(reference['runtime']).resolve():return
  native_dir=(runtime/'jellyfin-web').resolve();entries=fixture['nativeSources']
  if not isinstance(entries,list) or len(entries)!=2:return
  files=[]
  for entry in entries:
   candidate=(ROOT/entry['path']).resolve();name=candidate.name
   if candidate.parent!=native_dir or not (name=='node_modules.@jellyfin.sdk.bundle.js' or re.fullmatch(r'users-edit\..*\.chunk\.js',name)) or not candidate.is_file() or sha256(candidate)!=entry['sha256']:return
   files.append(candidate)
  if len(set(files))!=2 or sum(p.name=='node_modules.@jellyfin.sdk.bundle.js' for p in files)!=1:return
  if any((key:=candidate.relative_to(ROOT).as_posix()) in consumed and consumed[key]!=sha256(candidate) for candidate in files):return
  for candidate in files:bind_startup_input(candidate,consumed)
 except (KeyError,TypeError,ValueError,OSError,AttributeError):return

def collect_j11_sole_source_sdk(summary,consumed,observation):
 """Bind only this J11's exact SDK in its frozen-registry-selected runtime."""
 if observation.get('journey')!='J-11':return
 try:
  proof=observation['server']['hiddenLibraryProgress']['soleSourceNativeSdk'];ref=proof['runtimeRegistry'];registry_path=(ROOT/ref['path']).resolve();relative=registry_path.relative_to(ROOT).as_posix()
  if not relative.startswith('.test-results/rig-inputs/') or consumed.get(relative)!=ref['sha256'] or sha256(registry_path)!=ref['sha256']:return
  registry=json.loads(registry_path.read_text(encoding='utf-8'));minor='.'.join(str(summary['runtimeVersion']).split('.')[:2]);matches=[row for row in registry['servers'] if row.get('minor')==minor and row.get('channel')=='stable' and row.get('required') is True]
  if len(matches)!=1 or ref['minor']!=minor:return
  runtime=(ROOT/matches[0]['runtime']).resolve()
  if not runtime.is_relative_to(ROOT) or runtime!=Path(summary['runtime']).resolve() or runtime!=Path(ref['runtime']).resolve():return
  source=proof['nativeSource'];candidate=(ROOT/source['path']).resolve();expected=(runtime/'jellyfin-web/node_modules.@jellyfin.sdk.bundle.js').resolve()
  if candidate!=expected or not candidate.is_file() or sha256(candidate)!=source['sha256']:return
  key=candidate.relative_to(ROOT).as_posix()
  if key in consumed and consumed[key]!=source['sha256']:return
  bind_startup_input(candidate,consumed)
 except (KeyError,TypeError,ValueError,OSError,AttributeError):return

def collect_auth_inputs(directory,summary,consumed,engine,observation):
 """Bind actual candidate inputs; collection never permits any diagnostic."""
 if observation.get('journey') in ('J-11','J-12','J-19','J-28') and (directory/'people.json').is_file():bind_startup_input(directory/'people.json',consumed)
 if observation.get('journey')=='J-20' and (directory/'provider-calls.jsonl').is_file():bind_startup_input(directory/'provider-calls.jsonl',consumed)
 collect_j12_native_sources(summary,consumed,observation)
 collect_j11_sole_source_sdk(summary,consumed,observation)
 if observation.get('journey')=='J-12':
  try:
   ref=observation['childVisibilityProof']['nativeOracleIdentity']['loginArtifact'];name=ref['path'];candidate=(directory/'journeys'/name).resolve()
   if Path(name).name==name and candidate.parent==(directory/'journeys').resolve() and candidate.is_file() and sha256(candidate)==ref['sha256']:bind_startup_input(candidate,consumed)
  except (KeyError,TypeError,ValueError,OSError):pass
 restricted=observation.get('restrictedEvidence') or {}
 if restricted:startup_context_for_record(directory,summary,consumed,engine,restricted.get('setup'))
 if engine!='chromium':return
 version=summary.get('runtimeVersion')
 try:runtime_path,_,_=native_auth_evidence.runtime_logout_sources(version)
 except (KeyError,TypeError,ValueError,OSError):return
 runtime=Path(summary.get('runtime','')).resolve();expected=(ROOT/runtime_path).resolve()
 if runtime!=expected:return
 traces=[observation.get('rawDiagnostics') or {},(observation.get('publicRouteEvidence') or {}).get('rawDiagnostics') or {},restricted.get('rawDiagnostics') or {},restricted.get('setup') or {}]
 if not any(isinstance(raw,dict) and raw.get('nativeAuthTrace') for raw in traces):return
 paths=[directory/'run-summary.json',directory/'people.json',directory/'offline-receipt.json',ROOT/'tools/test-deps/node_modules/playwright-core/browsers.json',*[runtime/'jellyfin-web'/name for name in native_auth_evidence.FILES.values()]]
 if version!='12.2':paths.append(ROOT/'tools/rig/runtime-registry.json')
 for raw in traces:
  for action in raw.get('authenticationActions',[]) if isinstance(raw,dict) else []:
   row=action.get('preRevocationControl') if isinstance(action,dict) else None;ref=row.get('bodyArtifact') if isinstance(row,dict) else None;name=ref.get('path') if isinstance(ref,dict) else None
   if isinstance(name,str) and name.startswith('native-auth-pre-revocation-') and name.endswith('.bin') and Path(name).name==name:
    candidate=(directory/'journeys'/name).resolve()
    if candidate.parent==(directory/'journeys').resolve() and candidate.is_file() and sha256(candidate)==ref.get('sha256'):paths.append(candidate)
  for kind in ['authenticationResponses','authenticationCurrentUsers']:
   for row in raw.get(kind,[]) if isinstance(raw,dict) else []:
    ref=row.get('bodyArtifact') if isinstance(row,dict) else None;name=ref.get('path') if isinstance(ref,dict) else None
    if isinstance(name,str) and Path(name).name==name:
     candidate=(directory/'journeys'/name).resolve()
     if candidate.parent==(directory/'journeys').resolve() and candidate.is_file() and sha256(candidate)==ref.get('sha256'):paths.append(candidate)
  trace=raw.get('nativeAuthTrace') if isinstance(raw,dict) else None
  if isinstance(trace,dict):
   ref=trace.get('installedPlugin')
   if isinstance(ref,dict):
    digest=ref.get('sha256');name=ref.get('path')
    if isinstance(digest,str) and re.fullmatch('[a-f0-9]{64}',digest) and digest==summary.get('pluginDllSha256') and name=='native-auth-bytes-'+digest+'.bin':
     candidate=(directory/'journeys'/name).resolve()
     if candidate.parent==(directory/'journeys').resolve() and candidate.is_file() and candidate.stat().st_size==ref.get('byteLength') and sha256(candidate)==digest:paths.append(candidate)
   close=trace.get('closeCapture')
   if isinstance(close,dict):
    paths.append(Path(native_close_evidence.__file__).resolve())
    creator=close.get('creator') or {};creator_path=Path(creator.get('path','')).resolve()
    if creator_path.name=='native-socket-close-observer.js' and creator_path.is_relative_to(ROOT) and creator_path.is_file() and sha256(creator_path)==creator.get('sha256'):paths.append(creator_path)
    browser_source=close.get('browserSource') or {};browser_path=Path(browser_source.get('path','')).resolve()
    if browser_path.name=='native-socket-close-browser.js' and browser_path.is_relative_to(ROOT) and browser_path.is_file() and sha256(browser_path)==browser_source.get('sha256'):paths.append(browser_path)
    refs=[close.get('sourceArtifact')]+[x.get('responseArtifact') for x in close.get('commands',[]) if isinstance(x,dict)]
    for ref in refs:
     name=ref.get('path') if isinstance(ref,dict) else None;digest=ref.get('sha256') if isinstance(ref,dict) else None
     if isinstance(digest,str) and re.fullmatch('[a-f0-9]{64}',digest) and name=='native-auth-bytes-'+digest+'.bin':
      candidate=(directory/'journeys'/name).resolve()
      if candidate.parent==(directory/'journeys').resolve() and candidate.is_file() and sha256(candidate)==digest:paths.append(candidate)
   instrumentation=trace.get('instrumentation');ref=instrumentation.get('sourceArtifact') if isinstance(instrumentation,dict) else None;name=ref.get('path') if isinstance(ref,dict) else None
   creator=Path(((instrumentation or {}).get('creator') or {}).get('path','')).resolve()
   if creator.name=='metrics.js' and creator.is_relative_to(ROOT) and creator.is_file():paths.append(creator)
   if isinstance(name,str) and isinstance(ref.get('sha256'),str) and name=='native-auth-bytes-'+ref['sha256']+'.bin' and len(ref['sha256'])==64 and all(char in '0123456789abcdef' for char in ref['sha256']):
    candidate=(directory/'journeys'/name).resolve()
    if candidate.parent==(directory/'journeys').resolve() and candidate.is_file() and sha256(candidate)==ref.get('sha256'):paths.append(candidate)
   for row in trace.get('sources',[]):
    kind=row.get('kind') if isinstance(row,dict) else None
    if isinstance(kind,str) and kind.startswith('native:'):
     name=kind[len('native:'):];candidate=(runtime/'jellyfin-web'/name).resolve()
     if name.endswith('.js') and Path(name).name==name and candidate.parent==(runtime/'jellyfin-web').resolve() and candidate.is_file():paths.append(candidate)
   for collection,key in [('sources','bodyArtifact'),('commands','responseArtifact')]:
    for row in trace.get(collection,[]):
     ref=row.get(key) if isinstance(row,dict) else None;name=ref.get('path') if isinstance(ref,dict) else None
     if isinstance(name,str) and isinstance(ref.get('sha256'),str) and name=='native-auth-bytes-'+ref['sha256']+'.bin' and len(ref['sha256'])==64 and all(char in '0123456789abcdef' for char in ref['sha256']):
      candidate=(directory/'journeys'/name).resolve()
      if candidate.parent==(directory/'journeys').resolve() and candidate.is_file() and sha256(candidate)==ref.get('sha256'):paths.append(candidate)
 for path in paths:
  if path.is_file():bind_startup_input(path,consumed)

LANE_FILES={'rig':'rig-verification.json','offline':'offline-verification.json','faults':'fault-verification.json','endpoint-faults':'endpoint-fault-verification.json','conflict-clock':'conflict-clock-verification.json','native-dialog':'native-dialog-verification.json','scripted-recovery':'scripted-recovery-verification.json','server-strings':'server-string-verification.json','pairwise':'pairwise-verification.json','a11y':'a11y-verification.json','screenshots':'screenshot-verification.json','server-performance':'server-performance-verification.json','performance':'performance-verification.json','leaks':'leak-verification.json','install-recovery':'install-recovery-verification.json','security':'security-verification.json','browser-engines':'engines-verification.json','proxy':'proxy-verification.json'}

def owned_baseline_archives(directory):
 """Only bind a retained archive identified by this run's actual upgrade control."""
 control=directory/'control-events'
 for path in control.glob('*-baseline.zip'):
  match=re.fullmatch(r'([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-baseline\.zip',path.name)
  if not match or not path.is_file() or not path.resolve().is_relative_to(directory.resolve()):continue
  nonce=match.group(1);request_path=control/(nonce+'-request.json');response_path=control/(nonce+'-response.json')
  try:
   if not all(p.is_file() and p.resolve().is_relative_to(directory.resolve()) for p in [request_path,response_path]):continue
   request=json.loads(request_path.read_text(encoding='utf-8'));response=json.loads(response_path.read_text(encoding='utf-8'));upgrade=response['upgradeDll']
   if request.get('nonce')==response.get('nonce')==nonce and request.get('action')==response.get('action')=='upgrade' and response.get('passed') is True and upgrade.get('baselineArchive')=='control-events/'+path.name and upgrade.get('baselineZipSha256')==sha256(path):yield path
  except (OSError,ValueError,KeyError,TypeError,AttributeError):continue

def freeze()->tuple[Path,dict]:
 if sha256(LOADED_MATRIX_SOURCE[0])!=LOADED_MATRIX_SOURCE[1]:raise RuntimeError('Loaded matrix source changed before freezing')
 stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ');bundle=ROOT/'.test-results/rig-inputs'/stamp;bundle.mkdir(parents=True)
 sources=[ROOT/'tools/unit-inputs.json',ROOT/'tools/replay_preference_row_oracle.cjs',ROOT/'tools/replay_endpoint_auto_recovery.cjs',*list((ROOT/'tools').glob('*.py')),*list((ROOT/'tools/rig').glob('*.py')),*list((ROOT/'tools/perf').glob('*.py')),ROOT/'tools/perf/budgets.json',ROOT/'tools/rig/runtime-registry.json',ROOT/'tools/test-deps/package.json',ROOT/'tools/test-deps/package-lock.json',ROOT/'plugin/tests/rig/seeded-people.json',ROOT/'plugin/tests/rig/fixture-assumptions.json',ROOT/'plugin/tools/rig/e2e/package.json',*list((ROOT/'plugin/tools/rig/e2e').glob('*.js')),*list((ROOT/'plugin/tools/rig/e2e').glob('*.json')),*list((ROOT/'plugin/tools/rig/test-provider').glob('*.cs')),*list((ROOT/'plugin/tools/rig/test-provider').glob('*.csproj')),ROOT/'plugin/tools/rig/test-provider/bin/Release/net10.0/Velvetfin.TestProvider.dll',ROOT/'plugin/tools/rig/test-provider/meta.json']
 for source in sources:
  target=bundle/source.relative_to(ROOT);target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(source,target)
 provider=bundle/'plugin/tools/rig/test-provider';shutil.copy2(provider/'bin/Release/net10.0/Velvetfin.TestProvider.dll',provider/'Velvetfin.TestProvider.dll')
 actual=[*list(bundle.rglob('*')),ROOT/'tools/test-deps/node_modules/playwright-core/lib/coreBundle.js'];return bundle,capture_inputs([p for p in actual if p.is_file()])

def execute(job,bundle,archive,output,consumed):
 name,runtime,extra=job;spec=output/(name+'-job.json');spec.write_text(json.dumps({'job':[name,str(runtime),extra],'bundle':str(bundle),'archive':str(archive),'output':str(output),'consumed':consumed}),encoding='utf-8',newline='\n')
 result=subprocess.run([sys.executable,'-u',str(bundle/'tools/rig/execute_worker.py'),str(spec)],cwd=ROOT,env={**os.environ,'VELVETFIN_WORKSPACE_ROOT':str(ROOT)})
 record=output/name/'execution.json'
 if not record.is_file():raise RuntimeError(name+': frozen execution worker produced no receipt; exit '+str(result.returncode))
 return json.loads(record.read_text(encoding='utf-8'))

def execute_frozen(job,bundle,archive,output,consumed):
 name,runtime,extra=job;folder=output/name;folder.mkdir(parents=True);log=folder/'runner.log';runner=bundle/'tools/rig/rig.py';imports=folder/'native-python-imports.json';command=[sys.executable,'-u',str(bundle/'tools/rig/frozen_python.py'),'--bundle',str(bundle),'--script',str(runner),'--imports-output',str(imports),'--','--jellyfin',str(runtime),'--plugin',str(archive),'--keep','--runner-dir',str(bundle/'plugin/tools/rig/e2e'),*extra]
 before=identity(ROOT,archive)
 provider=bundle/'plugin/tools/rig/test-provider'
 env={**os.environ,'VELVETFIN_WORKSPACE_ROOT':str(ROOT),'VELVETFIN_RIG_BUDGETS':str(bundle/'tools/perf/budgets.json'),'VELVETFIN_RIG_RUNTIME_REGISTRY':str(bundle/'tools/rig/runtime-registry.json'),'VELVETFIN_RIG_FIXTURE_ASSUMPTIONS':str(bundle/'plugin/tests/rig/fixture-assumptions.json'),'VELVETFIN_FROZEN_PROVIDER_DIR':str(provider),'PYTHONUNBUFFERED':'1'};started=time.monotonic()
 for diagnostic in ['VELVETFIN_ENDPOINT_ONLY','VELVETFIN_CONFLICT_CLOCK_ONLY']:env.pop(diagnostic,None)
 if name.endswith('-native-dialog'):env['VELVETFIN_NATIVE_DIALOG_ONLY']='VF-0325'
 if name.endswith('-server-strings'):env.pop('VELVETFIN_STRING_SELECTION',None)
 with log.open('w',encoding='utf-8') as handle:result=subprocess.run(command,cwd=ROOT,env=env,stdout=handle,stderr=subprocess.STDOUT)
 # A rig writes its exact receipt directory in its JSON stdout; identify only
 # this run by the runDirectory marker, never by the newest unrelated folder.
 text=log.read_text(encoding='utf-8');run_directory=None
 import re
 match=re.search(r'"runDirectory":\s*"((?:[^"\\]|\\.)*)"',text)
 if match:run_directory=Path(json.loads('"'+match.group(1)+'"'))
 receipt_dir=ROOT/'.test-results/rig-receipts'/run_directory.name if run_directory else None
 isolation_errors=[];actual_consumed=dict(consumed);native_imports=None
 try:
  native_imports=json.loads(imports.read_bytes())
  if native_imports.get('liveWorkspaceImports')!=[]:isolation_errors.append('Native Python runner loaded live workspace tools')
  for relative,digest in {**native_imports.get('imports',{}),**native_imports.get('executedScripts',{})}.items():
   if consumed.get(relative)!=digest:isolation_errors.append('Native Python import was not bound to frozen launch input: '+relative)
  actual_consumed[imports.relative_to(ROOT).as_posix()]=sha256(imports)
 except (ValueError,TypeError,OSError) as error:isolation_errors.append('Actual native Python import evidence missing: '+str(error))
 record={'name':name,'command':command,'exitCode':result.returncode,'durationSeconds':time.monotonic()-started,'receiptDirectory':str(receipt_dir) if receipt_dir else None,'passed':result.returncode==0 and not isolation_errors and all(before[k]==identity(ROOT,archive)[k] for k in ['version','sourceSha256','dllSha256','zipSha256']),'identity':before,'consumed_inputs':actual_consumed,'nativePythonImports':native_imports,'pythonIsolationErrors':isolation_errors,'zipSha256':before['zipSha256'],'log':log.relative_to(ROOT).as_posix()};(folder/'execution.json').write_text(json.dumps(record,indent=2)+'\n',encoding='utf-8',newline='\n');print(json.dumps({k:record[k] for k in ['name','passed','durationSeconds','receiptDirectory']}),flush=True);return record

def required_jobs(level,runtimes):
 jobs=[]
 if level==1:jobs.append(('12.2-core',runtimes['12.2'],['--program','--lane','journeys','--journeys','J-01,J-02,J-10,J-11,J-13','--repetitions','1']))
 else:
  for version,runtime in runtimes.items():
   jobs.append((version+'-journeys',runtime,['--program','--lane','journeys','--journeys','all','--matrix','--repetitions','3','--base-url','/jellyfin']))
   for lane in ['security','corpus','protocol','fidelity','endpoint-faults','scripted']:jobs.append((version+'-'+lane,runtime,['--program','--lane',lane,'--journeys','J-01','--seeds','0']))
   jobs.append((version+'-server-strings',runtime,['--browser-entry','server-string-cli.js','--journeys=','--engine','chromium','--layout','desktop','--base-url','/jellyfin','--fixture-profile','healthy-art','--library-root',str(ROOT/'.test-results/rig-library-corpus-v2')]))
   jobs.append((version+'-conflict-clock',runtime,['--browser-entry','conflict-clock-cli.js','--journeys=','--engine','chromium','--layout','desktop','--base-url','/jellyfin','--fixture-profile','healthy-art']))
   jobs.append((version+'-native-dialog',runtime,['--browser-entry','native-dialog-cli.js','--journeys=','--engine','chromium','--layout','desktop','--base-url','/jellyfin','--fixture-profile','healthy-art']))
  jobs.append(('12.2-faults',runtimes['12.2'],[
   '--program','--lane','faults','--library','small','--fault-shared-library','--journeys=','--seeds','1000' if level==3 else '200']))
  for tier in ['small','large']:
   fixture=ROOT/'.test-results'/('rig-library-corpus-v2' if tier=='small' else 'rig-large-corpus-v2')
   extra=['--program','--lane','performance','--library',tier,'--fixture-profile','healthy-art','--journeys','J-01','--seeds','0']
   if (fixture/'manifest.json').is_file():extra+=['--library-root',str(fixture)]
   jobs.append(('12.2-performance-'+tier,runtimes['12.2'],extra))
  jobs.append(('12.2-leaks',runtimes['12.2'],['--program','--lane','leaks','--journeys','J-01','--seeds','0']))
  for tier in ['empty','small','medium','large']:
   extra=['--server-performance','--browser-entry','server-home.js','--library',tier,'--fixture-profile','healthy-art','--journeys=']
   fixture=ROOT/'.test-results'/('rig-library-corpus-v2' if tier=='small' else 'rig-large-corpus-v2')
   if tier in ['small','large'] and (fixture/'manifest.json').is_file():extra+=['--library-root',str(fixture)]
   jobs.append(('12.2-server-performance-'+tier,runtimes['12.2'],extra))
  from recovery import SCENARIOS
  for version,runtime in runtimes.items():
   for scenario in SCENARIOS:jobs.append((version+'-recovery-'+scenario,runtime,['--scenario',scenario,'--library','empty','--journeys=']))
  if level==3:
   for version,runtime in runtimes.items():
    for prefix in ['', '/jellyfin']:jobs.append((version+'-proxy-'+('base' if prefix else 'root'),runtime,['--proxy','--base-url',prefix,'--library','empty','--journeys=']))
 return jobs


def main():
 parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--level',type=int,choices=[1,2,3],default=1);parser.add_argument('--zip',type=Path,required=True);parser.add_argument('--workers',type=int,default=1);parser.add_argument('--collect-only',action='store_true');parser.add_argument('--only-job',action='append',help='execute only these exact registry job names');parser.add_argument('--no-aggregate',action='store_true',help='retain partial job executions without replacing shared lane receipts');parser.add_argument('--preflight',action='store_true',help='separate 28-journey, nine-profile and four-leak-phase preflight');args=parser.parse_args();archive=args.zip.resolve()
 if not archive.is_file():parser.error('exact candidate ZIP missing')
 if args.preflight:args.level=max(2,args.level)
 registry_path=Path('tools/rig/runtime-registry.json')
 registry_bytes=(ROOT/registry_path).read_bytes()
 registry=json.loads(registry_bytes)
 runtimes={row['minor']:ROOT/row['runtime'] for row in registry['servers'] if row['channel']=='stable' and row['required']}
 jobs=required_jobs(args.level,runtimes)
 if args.preflight or args.only_job and '12.2-preflight' in args.only_job:
  short=('12.2-preflight',runtimes['12.2'],['--program','--lane','journeys','--journeys','all','--repetitions','1','--engine','chromium','--layout','desktop','--base-url','/jellyfin'])
  jobs=[short,*[job for job in jobs if job[0] in ['12.2-performance-small','12.2-performance-large','12.2-leaks']]] if args.preflight else [*jobs,short]
  args.no_aggregate=True
 if args.only_job:
  selected=set(args.only_job)
  unknown=selected-{job[0] for job in jobs}
  if unknown:parser.error('Unknown matrix job: '+', '.join(sorted(unknown)))
  jobs=[job for job in jobs if job[0] in selected]
 bundle,consumed=freeze()
 if (bundle/registry_path).read_bytes()!=registry_bytes:
  parser.error('Runtime registry changed while preparing the selected jobs')
 before=identity(ROOT,archive)
 output=ROOT/'.test-results/rig-matrix'/bundle.name
 output.mkdir(parents=True)
 executions=[]
 if not args.collect_only:
  with ThreadPoolExecutor(max_workers=args.workers) as executor:
   futures=[executor.submit(execute,job,bundle,archive,output,consumed) for job in jobs]
   for future in as_completed(futures):
    try:executions.append(future.result())
    except Exception as error:executions.append({'name':'runner-exception','passed':False,'error':str(error)})
 else:
  executions=[row for p in (ROOT/'.test-results/rig-matrix').glob('*/**/execution.json') if (row:=json.loads(p.read_text(encoding="utf-8"))).get('zipSha256')==before['zipSha256'] and all(row.get('identity',{}).get(k)==before[k] for k in ['version','sourceSha256','dllSha256','zipSha256'])]
 if any(row.get('name')=='12.2-preflight' for row in executions):write_preflight(archive,executions,consumed)
 if not args.no_aggregate:aggregate(args.level,archive,before,consumed,executions)
 return 0 if executions and all(x['passed'] for x in executions) else 1

def write_preflight(archive,executions,consumed):
 tests=[];gaps=[];artifacts=[];actual_inputs={key:value for row in executions for key,value in row.get('consumed_inputs',{}).items()}
 actual_inputs.update(capture_inputs([ROOT/'tools/journey_evidence.py',ROOT/'tools/j11_evidence.py',ROOT/'tools/availability_evidence.py',ROOT/'tools/websocket_evidence.py',ROOT/'tools/server_log_evidence.py',ROOT/'tools/rig/server_log.py',ROOT/'tools/provider_evidence.py',ROOT/'tools/rig/offline_providers.py',ROOT/'tools/rig/native_logging.py',ROOT/'plugin/tools/rig/e2e/native-warning-allowlist.json']))
 actual_inputs.update(capture_inputs([ROOT/'tools/j01_evidence.py',ROOT/'tools/perf/ownership_evidence.py',ROOT/'tools/replay_preference_row_oracle.cjs',ROOT/'tools/replay_endpoint_auto_recovery.cjs',ROOT/'plugin/tools/rig/e2e/j08-rows.js']))
 actual_inputs.update(capture_inputs([ROOT/'tools/backend_evidence.py']))
 actual_inputs[LOADED_MATRIX_SOURCE[0].relative_to(ROOT).as_posix()]=LOADED_MATRIX_SOURCE[1]
 bind_startup_collector_sources(actual_inputs)
 for execution in executions:
  if execution.get('name')!='12.2-preflight':
   artifacts.append({'job':execution.get('name'),'passed':execution.get('passed'),'receiptDirectory':execution.get('receiptDirectory'),'consumed_inputs':execution.get('consumed_inputs')});continue
  directory=Path(execution['receiptDirectory']) if execution.get('receiptDirectory') else None
  if directory is None:gaps.append('No actual preflight run directory');continue
  summary_path=directory/'run-summary.json';program_path=directory/'journeys/program-receipt.json'
  if not summary_path.is_file() or not program_path.is_file():gaps.append('Actual preflight summary/program receipt missing');continue
  summary=json.loads(summary_path.read_text(encoding='utf-8'));program=json.loads(program_path.read_text(encoding='utf-8'))
  for raw_path in [summary_path,program_path,directory/'offline-receipt.json',directory/'offline-webroot.json',directory/'offline-webroot-original-config.json',directory/'fixture-cache-verification.json',directory/'source-fixture-manifest.json',directory/'fixture-profile.json',directory/'server-log-verification.json',directory/'stdout.log',directory/'offline-provider-options.json',directory/'offline-provider-verification.json',directory/'native-logging-original.json',directory/'native-logging-config.json',directory/'native-logging-verification.json']:
   if raw_path.is_file():
    if raw_path==summary_path:bind_startup_input(raw_path,actual_inputs)
    else:actual_inputs[raw_path.relative_to(ROOT).as_posix()]=sha256(raw_path)
  for raw_path in [*(directory/'control-events').glob('*.json'),*owned_baseline_archives(directory)]:
   if raw_path.is_file() and raw_path.resolve().is_relative_to(directory.resolve()):actual_inputs[raw_path.relative_to(ROOT).as_posix()]=sha256(raw_path)
  if summary.get('releaseEligible') is not True:gaps.append('Preflight installed inputs do not match the sealed current candidate')
  for record in program.get('records',[]):
   observation=record.get('observations') or {};kinds=observation.get('assertions',[])
   from journey_evidence import record_errors
   engine=observation.get('environment',{}).get('engine','chromium');startup_context=startup_context_for_record(directory,summary,actual_inputs,engine,observation.get('setup'));collect_auth_inputs(directory,summary,actual_inputs,engine,observation)
   issues=record_errors(observation,engine,directory,identity(ROOT,archive,include_tests=False)['dllSha256'],startup_context=startup_context,auth_context=(ROOT,directory,summary,actual_inputs))
   tests.append({'name':record['name'],'recordName':record['name'],'journey':observation.get('journey'),'passed':execution.get('passed') is True and record.get('status')=='pass' and set(kinds)=={'visible','requests','state','console'} and not issues,'errors':issues,'assertions':kinds,'behaviours':observation.get('behaviorIds',[]),'environment':{'server':summary.get('runtimeVersion'),**observation.get('environment',{})},'repetition':observation.get('environment',{}).get('repetition'),'artifact':program_path.relative_to(ROOT).as_posix(),'artifactSha256':sha256(program_path),'summaryArtifact':{'path':summary_path.relative_to(ROOT).as_posix(),'sha256':sha256(summary_path)}})
  if {test.get('journey') for test in tests}!={f'J-{i:02}' for i in range(1,29)} or len(tests)!=28:gaps.append('Preflight must execute all28 named journeys exactly once')
 if any(not test['passed'] for test in tests):gaps.append('A preflight journey or one of its actual four assertion kinds failed')
 write_receipt(ROOT/'.test-results/rig-preflight-verification.json',{'passed':len(tests)==28 and not gaps,'tests':tests,'gaps':gaps,'consumed_inputs':actual_inputs,'role':'short-preflight-only','independentMeasuredJobs':artifacts,'note':'Performance/leak raw executions require their independent canonical validators; this receipt alone never qualifies the full release matrix.'},archive=archive)

def aggregate(level,archive,before,consumed,executions):
 # Collector-only helpers are bound to the assembled receipt, not falsely
 # recorded as code consumed by every independent execution worker.
 actual_inputs=capture_inputs([ROOT/'tools/release_evidence.py',ROOT/'tools/corpus_evidence.py',ROOT/'tools/image_evidence.py',ROOT/'tools/conflict_evidence.py',ROOT/'tools/server_string_evidence.py',ROOT/'tools/release_counts.py',ROOT/'tools/journey_evidence.py',ROOT/'tools/j11_evidence.py',ROOT/'tools/availability_evidence.py',ROOT/'tools/websocket_evidence.py',ROOT/'tools/server_log_evidence.py',ROOT/'tools/rig/server_log.py',ROOT/'tools/provider_evidence.py',ROOT/'tools/rig/offline_providers.py',ROOT/'tools/rig/native_logging.py',ROOT/'plugin/tools/rig/e2e/native-warning-allowlist.json'])
 actual_inputs.update(capture_inputs([ROOT/'tools/j01_evidence.py',ROOT/'tools/perf/ownership_evidence.py',ROOT/'tools/replay_preference_row_oracle.cjs',ROOT/'tools/replay_endpoint_auto_recovery.cjs',ROOT/'plugin/tools/rig/e2e/j08-rows.js']))
 actual_inputs[LOADED_MATRIX_SOURCE[0].relative_to(ROOT).as_posix()]=LOADED_MATRIX_SOURCE[1]
 bind_startup_collector_sources(actual_inputs)
 for execution in executions:
  if execution.get('name')=='12.2-preflight':continue
  for key,value in execution.get('consumed_inputs',{}).items():
   if key in actual_inputs and actual_inputs[key]!=value:raise ValueError('Different consumed source versions cannot be combined: '+key)
   actual_inputs[key]=value
 consumed=actual_inputs
 grouped={lane:[] for lane in LANE_FILES};environments=[];gaps={lane:[] for lane in LANE_FILES};repetitions=3 if level>=2 else 1
 for execution in executions:
  if execution.get('name')=='12.2-preflight':continue
  if not execution.get('receiptDirectory'):gaps['rig'].append(execution['name']+': no concrete receipt directory');continue
  directory=Path(execution['receiptDirectory']);summary_path=directory/'run-summary.json';summary=json.loads(summary_path.read_text(encoding="utf-8")) if summary_path.is_file() else {};env={'server':summary.get('runtimeVersion'),'library':summary.get('tier',{}).get('tier'),'run':directory.name};environments.append(env)
  if summary.get('releaseEligible') is not True or summary.get('pluginDllSha256')!=before['dllSha256'] or summary.get('pluginZipSha256')!=before['zipSha256']:
   gaps['rig'].append(execution['name']+': installed DLL/ZIP is diagnostic-only or differs from sealed Release identity')
   continue
  offline_path=directory/'offline-receipt.json'
  if offline_path.is_file():
   off=json.loads(offline_path.read_text(encoding="utf-8"));grouped['offline'].append({'name':execution['name']+' loopback-only','passed':execution.get('passed') is True and off.get('passed') is True and off.get('sampleCount',0)>0,'behaviours':[],'artifact':str(offline_path.relative_to(ROOT)),'sampleCount':off.get('sampleCount')})
  program_path=directory/'journeys/program-receipt.json'
  # Bind the exact raw bytes used below, rather than trusting a wrapper's totals.
  for raw_path in [summary_path,offline_path,program_path,directory/'offline-webroot.json',directory/'offline-webroot-original-config.json',directory/'fixture-cache-verification.json',directory/'source-fixture-manifest.json',directory/'fixture-profile.json',directory/'server-log-verification.json',directory/'stdout.log',directory/'offline-provider-options.json',directory/'offline-provider-verification.json',directory/'native-logging-original.json',directory/'native-logging-config.json',directory/'native-logging-verification.json']:
   if raw_path.is_file():
    if raw_path==summary_path:bind_startup_input(raw_path,consumed)
    else:consumed[raw_path.relative_to(ROOT).as_posix()]=sha256(raw_path)
  for raw_path in [*(directory/'control-events').glob('*.json'),*owned_baseline_archives(directory)]:
   if raw_path.is_file() and raw_path.resolve().is_relative_to(directory.resolve()):consumed[raw_path.relative_to(ROOT).as_posix()]=sha256(raw_path)
  if program_path.is_file():
   program=json.loads(program_path.read_text(encoding="utf-8"))
   for record in program.get('records',[]):
    observation=record.get('observations') or {};name=record['name'];test={'name':env['server']+'/'+name,'passed':execution.get('passed') is True and record['status']=='pass','behaviours':observation.get('behaviorIds',[]),'artifact':program_path.relative_to(ROOT).as_posix(),'assertions':observation.get('assertions',[]),'journey':observation.get('journey'),'environment':{'server':env['server'],**{k:v for k,v in observation.get('environment',{}).items() if k!='repetition'}},'repetition':observation.get('environment',{}).get('repetition')}
    if '/J-' in name:
     from journey_evidence import record_errors
     engine=test['environment'].get('engine','chromium');startup_context=startup_context_for_record(directory,summary,consumed,engine,observation.get('setup'));collect_auth_inputs(directory,summary,consumed,engine,observation)
     issues=record_errors(observation,engine,directory,before['dllSha256'],startup_context=startup_context,auth_context=(ROOT,directory,summary,consumed));test.update(recordName=name,artifactSha256=sha256(program_path),summaryArtifact={'path':summary_path.relative_to(ROOT).as_posix(),'sha256':sha256(summary_path)},errors=issues,passed=test['passed'] and not issues);grouped['rig'].append(test);grouped['browser-engines'].append(test)
    if name in ['stored-data','protocol-data','fidelity']:grouped['rig'].append(test)
    if name=='performance':
     try:
      perf_path=directory/'journeys/performance-receipt.json';raw_perf=json.loads(perf_path.read_text(encoding='utf-8'))
      if (raw_perf.get('results')!=observation.get('results') or raw_perf.get('mobileScroll')!=observation.get('mobileScroll')):
       raise ValueError('Actual raw performance profiles or mobile scroll differ from executed program observations')
      for perf_input in (directory/'journeys').iterdir():
       if perf_input.is_file():consumed[perf_input.relative_to(ROOT).as_posix()]=sha256(perf_input)
      for sample in observation.get('results',[]):
       grouped['performance'].append({'name':env['server']+'/'+sample['name'],'passed':execution.get('passed') is True and record['status']=='pass' and sample.get('passed') is True,'behaviours':[],'artifact':program_path.relative_to(ROOT).as_posix(),'measurements':sample.get('measurement'),'budget':sample.get('budget'),'rawEvidence':{'path':perf_path.relative_to(ROOT).as_posix(),'sha256':sha256(perf_path),'recordName':sample['name']},'summaryEvidence':{'path':summary_path.relative_to(ROOT).as_posix(),'sha256':sha256(summary_path)}})
     except (OSError,ValueError,KeyError,TypeError) as error:gaps['performance'].append(str(error))
    if name=='leaks':
     for phase in observation.get('phases',[]):grouped['leaks'].append({'name':env['server']+'/'+phase['name'],'passed':execution.get('passed') is True and record['status']=='pass' and phase.get('passed') is True,'behaviours':[],'artifact':program_path.relative_to(ROOT).as_posix(),'measurements':phase})
    if name=='security':
     grouped['security'].append({**test,'behaviours':[bid for bid in test['behaviours'] if bid!='VF-0311']})
     try:
      paths={'summary':summary_path,'receipt':program_path,'offline':offline_path,'people':directory/'people.json',
             'log':directory/'stdout.log','logProof':directory/'server-log-verification.json',
             'offline-provider-options.json':directory/'offline-provider-options.json',
             'offline-provider-verification.json':directory/'offline-provider-verification.json'}
      refs={kind:{'path':path.relative_to(ROOT).as_posix(),'sha256':sha256(path)} for kind,path in paths.items()}
      consumed.update({ref['path']:ref['sha256'] for ref in refs.values()})
      exact={**test,'name':test['name']+'/VF-0311','behaviours':['VF-0311'],'backend_evidence':refs}
      from backend_evidence import qualify_backend
      qualified,issues=qualify_backend(ROOT,exact,before)
      exact.update(passed=exact['passed'] and qualified,errors=issues)
      grouped['security'].append(exact);gaps['security'].extend(issues)
     except (OSError,ValueError,KeyError,TypeError) as error:gaps['security'].append('VF-0311: '+str(error))
    if name in ['endpoint-faults','scripted-recovery']:
     from corpus_evidence import record_id,record_errors
     lane=name;raw_path=directory/'journeys'/('endpoint-corpus-receipt.json' if lane=='endpoint-faults' else 'scripted-recovery-receipt.json')
     try:
      raw=json.loads(raw_path.read_text(encoding='utf-8'));consumed[raw_path.relative_to(ROOT).as_posix()]=sha256(raw_path)
      if raw.get('results')!=observation.get('results'):raise ValueError('Raw corpus results differ from executed program observations')
      references={kind:{'path':path.relative_to(ROOT).as_posix(),'sha256':sha256(path)} for kind,path in [('summary',summary_path),('offline',offline_path),('program',program_path),('receipt',raw_path)]}
      from corpus_evidence import FIXTURE_FILES
      references.update({name:{'path':(directory/name).relative_to(ROOT).as_posix(),'sha256':sha256(directory/name)} for name in FIXTURE_FILES if (directory/name).is_file()})
      consumed.update({reference['path']:reference['sha256'] for reference in references.values()})
      for outcome in raw.get('results',[]):
       identifier=record_id(outcome,lane);auth_context=None
       if identifier=='VF-0431':
        collect_auth_inputs(directory,summary,consumed,'chromium',outcome)
        auth_context=(ROOT,directory,summary,consumed)
       issues=record_errors(outcome,lane,directory,before['dllSha256'],auth_context=auth_context)
       grouped[lane].append({'name':env['server']+'/'+outcome.get('name','unnamed'),'passed':execution.get('passed') is True and record['status']=='pass' and raw.get('passed') is True and not issues,'behaviours':[identifier] if identifier else [],'assertions':outcome.get('assertions',[]),'environment':env,'corpus_evidence':references,'errors':issues})
     except (OSError,ValueError,KeyError,TypeError) as error:gaps[lane].append(str(error))
    if name.startswith('fault-seed-'):
     seed=int(name.removeprefix('fault-seed-'));trace=(directory/f'journeys/seed-{seed}.json').resolve()
     test['seed']=seed;test['trace']=None
     if trace.is_relative_to(directory.resolve()) and trace.is_file():
      bind_startup_input(trace,consumed)
      relative=trace.relative_to(ROOT).as_posix();test['trace']={'path':relative,'sha256':consumed[relative]}
     grouped['faults'].append(test)
     continue
    for step in observation.get('steps',[]):
     a11y=step.get('a11y',{});violations=a11y.get('ownedViolations');classification=a11y.get('classificationErrors')
     grouped['a11y'].append({'name':test['name']+'/'+step['name'],'passed':a11y.get('passed') is True and isinstance(violations,list) and not violations and isinstance(classification,list) and not classification,'behaviours':[],'violations':violations,'classificationErrors':classification})
     grouped['screenshots'].append({'name':test['name']+'/'+step['name'],'passed':False,'behaviours':[],'screenshot':step.get('screenshot'),'approvalRequired':True})
  string_path=directory/'journeys/server-string-receipt.json'
  if string_path.is_file():
   try:
    from server_string_evidence import BEHAVIOURS
    raw=json.loads(string_path.read_text(encoding='utf-8'));execution_path=(ROOT/execution['log']).parent/'execution.json'
    for raw_path in (directory/'journeys').iterdir():
     if raw_path.is_file():consumed[raw_path.relative_to(ROOT).as_posix()]=sha256(raw_path)
    consumed[execution_path.relative_to(ROOT).as_posix()]=sha256(execution_path)
    for outcome in raw.get('results',[]):
     case=outcome.get('id');record_path=directory/'journeys'/('server-string-'+str(case).replace('/','-')+'.json')
     refs={kind:{'path':path.relative_to(ROOT).as_posix(),'sha256':sha256(path)} for kind,path in [('summary',summary_path),('offline',offline_path),('receipt',string_path),('record',record_path),('execution',execution_path)]}
     consumed.update({ref['path']:ref['sha256'] for ref in refs.values()})
     grouped['server-strings'].append({'name':env['server']+'/'+str(case),'caseId':case,'passed':execution.get('passed') is True and raw.get('passed') is True and outcome.get('passed') is True,'behaviours':[BEHAVIOURS[case]] if case in BEHAVIOURS else [],'assertions':outcome.get('assertions',[]),'environment':env,'server_string_evidence':refs})
   except (OSError,ValueError,KeyError,TypeError) as error:gaps['server-strings'].append(str(error))
  conflict_path=directory/'journeys/conflict-clock-receipt.json'
  if conflict_path.is_file():
   try:
    from conflict_evidence import record_gaps
    raw=json.loads(conflict_path.read_text(encoding='utf-8'));log_path=directory/'journey-run.log'
    references={kind:{'path':path.relative_to(ROOT).as_posix(),'sha256':sha256(path)} for kind,path in [('summary',summary_path),('offline',offline_path),('receipt',conflict_path),('log',log_path)]}
    from corpus_evidence import FIXTURE_FILES
    references.update({name:{'path':(directory/name).relative_to(ROOT).as_posix(),'sha256':sha256(directory/name)} for name in FIXTURE_FILES if (directory/name).is_file()})
    consumed.update({reference['path']:reference['sha256'] for reference in references.values()})
    for outcome in raw.get('results',[]):
     issues=record_gaps(outcome);grouped['conflict-clock'].append({'name':env['server']+'/'+outcome.get('name','unnamed'),'passed':execution.get('passed') is True and raw.get('passed') is True and not issues,'behaviours':[outcome.get('id')],'assertions':outcome.get('assertions',[]),'environment':env,'conflict_evidence':references,'errors':issues})
   except (OSError,ValueError,KeyError,TypeError,AttributeError) as error:gaps['conflict-clock'].append(str(error))
  dialog_path=directory/'journeys/native-dialog-receipt.json'
  if dialog_path.is_file():
   try:
    from native_dialog_evidence import record_gaps
    from corpus_evidence import FIXTURE_FILES
    raw=json.loads(dialog_path.read_text(encoding='utf-8'));execution_path=(ROOT/execution['log']).parent/'execution.json'
    paths=[('summary',summary_path),('offline',offline_path),('people',directory/'people.json'),('receipt',dialog_path),('log',directory/'journey-run.log'),('execution',execution_path),('identityImports',directory/'journeys/native-dialog-identity-imports.json')]
    paths.extend((name,directory/name) for name in FIXTURE_FILES if (directory/name).is_file())
    refs={name:{'path':path.relative_to(ROOT).as_posix(),'sha256':sha256(path)} for name,path in paths}
    consumed.update({ref['path']:ref['sha256'] for ref in refs.values()})
    issues=record_gaps(raw,json.loads((directory/'people.json').read_text(encoding='utf-8')),json.loads(offline_path.read_text(encoding='utf-8')))
    grouped['native-dialog'].append({'name':env['server']+'/VF-0325','passed':execution.get('passed') is True and not issues,'behaviours':['VF-0325'],'assertions':raw.get('results',[{}])[0].get('assertions',[]),'environment':env,'native_dialog_evidence':refs,'errors':issues})
   except (OSError,ValueError,KeyError,TypeError,AttributeError) as error:gaps['native-dialog'].append(str(error))
  for lane,filename in [('proxy','proxy-receipt.json'),('install-recovery','recovery-receipt.json'),('server-performance','server-performance-receipt.json')]:
   p=directory/filename
   if p.is_file():
    r=json.loads(p.read_text(encoding='utf-8'));test={'name':execution['name'],'passed':execution.get('passed') is True and r.get('passed') is True,'behaviours':r.get('behaviours',[]),'artifact':p.relative_to(ROOT).as_posix(),'observations':r}
    if lane=='server-performance':
     try:
      for relative,expected in r.get('artifactChecks',{}).get('retainedInputs',{}).items():
       actual=(directory/relative).resolve()
       if not actual.is_relative_to(directory.resolve()) or not actual.is_file() or sha256(actual)!=expected:raise ValueError('Retained actual backend input differs: '+relative)
       consumed[actual.relative_to(ROOT).as_posix()]=expected
     except (OSError,ValueError,KeyError) as error:test['passed']=False;gaps[lane].append(str(error))
    try:
     test['backend_evidence']={kind:{'path':path.relative_to(ROOT).as_posix(),'sha256':sha256(path)} for kind,path in [('summary',summary_path),('receipt',p),('log',directory/'stdout.log'),('logProof',directory/'server-log-verification.json'),('offline-provider-options.json',directory/'offline-provider-options.json'),('offline-provider-verification.json',directory/'offline-provider-verification.json')]}
     if lane=='server-performance':
      from backend_evidence import SERVER_COLD_HOME_INPUTS
      for kind,name in SERVER_COLD_HOME_INPUTS.items():
       path=directory/name
       test['backend_evidence'][kind]={'path':path.relative_to(ROOT).as_posix(),'sha256':sha256(path)}
     consumed.update({reference['path']:reference['sha256'] for reference in test['backend_evidence'].values()})
     from backend_evidence import qualify_backend
     qualified,issues=qualify_backend(ROOT,test,before)
     if not qualified:test['passed']=False;gaps[lane].extend(issues)
    except (OSError,ValueError,KeyError) as error:test['passed']=False;gaps[lane].append(str(error))
    grouped[lane].append(test)
 actual=identity(ROOT,archive);production_unchanged=all(before[k]==actual[k] for k in ['version','sourceSha256','dllSha256','zipSha256'])
 for lane,filename in LANE_FILES.items():
  tests=grouped[lane];lane_gaps=gaps[lane]
  if not tests:lane_gaps.append('No named execution evidence for '+lane)
  if not production_unchanged:lane_gaps.append('Production source, DLL or exact ZIP changed during the run')
  if any(not t['passed'] for t in tests):lane_gaps.append('A required execution failed: '+lane)
  if lane=='rig':
   from release_counts import required_journey_runs
   from j11_evidence import coverage_gaps
   required_j11={item for item in required_journey_runs(level,{}) if item[3]=='J-11'}
   lane_gaps.extend(coverage_gaps(tests,required_j11))
  if lane in ['pairwise','screenshots']:
   external=ROOT/'.test-results'/('pairwise-verification.json' if lane=='pairwise' else 'screenshot-verification.json')
   if external.is_file():
    from release_evidence import freshness
    independent=json.loads(external.read_text(encoding='utf-8'))
    if independent.get('passed') is True and not freshness(independent,ROOT,archive,require_zip=True):continue
   if lane=='pairwise':lane_gaps.append('Pairwise configurations require actual environment executions; generation alone is insufficient')
  data={'passed':bool(tests) and not lane_gaps,'tests':tests,'gaps':lane_gaps,'consumed_inputs':consumed,'environments':environments,'executions':executions,'journey_repetitions':repetitions}
  if lane=='faults':
   from release_counts import fault_counts
   verified,issues=fault_counts(ROOT,data,level)
   data.update(verified);lane_gaps.extend(issues);data['passed']=bool(tests) and not lane_gaps
  if lane in ['endpoint-faults','scripted-recovery'] and level>=2:
   from corpus_evidence import corpus_gaps
   lane_gaps.extend(corpus_gaps(ROOT,data,before,lane));data['passed']=bool(tests) and not lane_gaps
  if lane=='conflict-clock' and level>=2:
   from conflict_evidence import conflict_gaps
   lane_gaps.extend(conflict_gaps(ROOT,data,before));data['passed']=bool(tests) and not lane_gaps
  if lane=='native-dialog' and level>=2 and tests:
   consumed.update(capture_inputs([ROOT/'tools/native_dialog_evidence.py']))
   from native_dialog_evidence import native_dialog_gaps
   lane_gaps.extend(native_dialog_gaps(ROOT,data,before));data['passed']=bool(tests) and not lane_gaps
  if lane=='server-strings' and level>=2:
   from server_string_evidence import gaps as string_gaps
   lane_gaps.extend(string_gaps(ROOT,data,before));data['passed']=bool(tests) and not lane_gaps
  if lane=='screenshots':data['approval_gaps']=['Deliberate approval of every new candidate screenshot is required.']
  write_receipt(ROOT/'.test-results'/filename,data,archive=archive)

if __name__=='__main__':raise SystemExit(main())
