"""Run cumulative release levels and produce source-bound, fail-closed receipts.

Use --collect-only to audit existing results without running costly checks. Missing
evidence is always a blocking gap. No receipt is made green by skipping a lane.
"""
from __future__ import annotations

import argparse
import ast
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
from datetime import datetime,timezone
import shutil

from release_evidence import ROOT, DLL, freshness, identity, sha256, validate_hashes, write_receipt, private_beta_soak_waiver, SOAK_WAIVER_STATUS
from release_counts import derive_counts
from backend_evidence import BACKEND_LANES,qualify_backend,server_performance_gaps
from release_cache import reusable
from navigation_evidence import navigation_gaps
from corpus_evidence import corpus_gaps
from conflict_evidence import conflict_gaps
from server_string_evidence import gaps as server_string_gaps
from discovery_evidence import gaps as discovery_gaps

BASE = {
    'unit': (["node", "tools/check_all.cjs"], 'unit-verification.json'),
    'server': ([sys.executable, 'tools/check_server.py'], 'server-verification.json'),
    'bindings': ([sys.executable, 'tools/check_bindings.py'], 'binding-verification.json'),
    'installer': ([sys.executable, 'tools/check_installer.py'], 'installer-verification.json'),
    'packaging': ([sys.executable, 'tools/check_packaging.py'], 'packaging-verification.json'),
    'hygiene': ([sys.executable, 'tools/test_release_hygiene.py'], 'hygiene-verification.json'),
    'release-tooling': ([sys.executable, 'tools/test_release_program.py'], 'release-tooling-verification.json'),
    'release-counts': ([sys.executable, 'tools/test_release_counts.py'], 'release-counts-verification.json'),
    'release-backend': ([sys.executable, 'tools/test_backend_evidence.py'], 'backend-evidence-verification.json'),
    'release-cache': ([sys.executable, 'tools/test_release_cache.py'], 'release-cache-verification.json'),
    'server-performance-tooling': ([sys.executable, 'tests/perf/test_server_performance.py'], 'server-performance-tooling-verification.json'),
    'server-log-tooling': ([sys.executable, 'tools/test_server_log.py'], 'server-log-tooling-verification.json'),
    'offline-provider-tooling': ([sys.executable, 'tools/test_offline_providers.py'], 'offline-provider-tooling-verification.json'),
    'provider-evidence-tooling': ([sys.executable, 'tools/test_provider_evidence.py'], 'provider-evidence-tooling-verification.json'),
    'installer-probe-tooling': ([sys.executable, 'tools/test_installer_probe_evidence.py'], 'installer-probe-tooling-verification.json'),
    'server-string-tooling': ([sys.executable, 'tools/test_server_string_evidence.py'], 'server-string-tooling-verification.json'),
    'native-dialog-tooling': ([sys.executable, 'tools/test_native_dialog_evidence.py'], 'native-dialog-tooling-verification.json'),
    'sequence-shrinking-tooling': ([sys.executable, 'tools/test_sequence_shrinking.py'], 'sequence-shrinking-verification.json'),
    'corpus-payload-tooling': ([sys.executable, 'tools/test_corpus_payload.py'], 'corpus-payload-verification.json'),
    'library-fingerprint-tooling': ([sys.executable, 'tools/test_library_fingerprint.py'], 'library-fingerprint-verification.json'),
    'inventory': ([sys.executable, 'tools/check_inventory.py'], 'inventory-receipt.json'),
    'inventory-selftests': ([sys.executable, 'tools/test_inventory.py'], 'inventory-selftests.json'),
    'signing': ([sys.executable, 'tools/test_receipt_signing.py'], 'signing-verification.json'),
    'screenshot-tooling': ([sys.executable, 'tools/test_screenshots.py'], 'screenshot-tooling-verification.json'),
}
EXTRA = {
    'native-browser': 'browser-verification.json',
    'disk-full': 'disk-full-verification.json',
    'settings-save-crash': 'settings-save-crash-verification.json',
    'installer-interruptions': 'installer-interruption-verification.json',
    'rig': 'rig-verification.json', 'offline': 'offline-verification.json',
    'faults': 'fault-verification.json', 'pairwise': 'pairwise-verification.json',
    'a11y': 'a11y-verification.json', 'screenshots': 'screenshot-verification.json',
    'performance': 'performance-verification.json', 'leaks': 'leak-verification.json',
    'server-performance':'server-performance-verification.json',
    'navigation':'navigation-12.2-chromium-desktop.json',
    'endpoint-faults':'endpoint-fault-verification.json','scripted-recovery':'scripted-recovery-verification.json',
    'conflict-clock':'conflict-clock-verification.json',
    'native-dialog':'native-dialog-verification.json',
    'server-strings':'server-string-verification.json',
    'discovery':'discovery-verification.json',
    'install-recovery': 'install-recovery-verification.json', 'security': 'security-verification.json',
    'controls': 'controls-verification.json', 'browser-engines': 'engines-verification.json',
    'mutation': 'mutation-verification.json', 'soak': 'soak-verification.json',
    'proxy': 'proxy-verification.json', 'nas-probe': 'nas-probe-verification.json', 'manual': 'manual-verification.json',
}
BOUNDARIES={engine:'browser-boundaries-'+engine+'.json' for engine in ['chromium','firefox','webkit']}
GEOMETRY={engine:'browser-geometry-'+engine+'.json' for engine in ['chromium','firefox','webkit']}
ENVIRONMENTS={engine:'browser-environments-'+engine+'.json' for engine in ['chromium','firefox','webkit']}
APPEARANCE={engine:'browser-appearance-'+engine+'.json' for engine in ['chromium','firefox','webkit']}


def read_json(path: Path) -> dict:
    if path.name=='browser-verification.json':
        from release_evidence import read_browser_receipt
        return read_browser_receipt(path)
    return json.loads(path.read_text(encoding='utf-8'))


def run(command: list[str], log: Path, timeout: int) -> dict:
    started = time.monotonic()
    log.parent.mkdir(parents=True, exist_ok=True)
    process = None
    try:
        with log.open('w', encoding='utf-8') as handle:
            process = subprocess.Popen(command, cwd=ROOT, stdout=handle, stderr=subprocess.STDOUT,
                                       text=True, encoding='utf-8', start_new_session=os.name!='nt')
            process.wait(timeout=timeout)
        return {'command': command, 'exit_code': process.returncode, 'duration_seconds': round(time.monotonic()-started, 3), 'log': log.relative_to(ROOT).as_posix()}
    except (subprocess.TimeoutExpired, OSError) as exc:
        if process is not None and process.poll() is None:
            # The process was created above by this run; clean up only its tree.
            if os.name=='nt':subprocess.run(['taskkill','/PID',str(process.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            else:os.killpg(process.pid,signal.SIGKILL)
            process.wait()
        return {'command': command, 'exit_code': None, 'duration_seconds': round(time.monotonic()-started, 3), 'error': str(exc), 'log': log.relative_to(ROOT).as_posix()}


def lint(out: Path) -> dict:
    errors = []
    checked = []
    for base in ['tools', 'plugin/tools']:
        for path in (ROOT/base).rglob('*.py'):
            if {'node_modules', '__pycache__', '.test-results'} & set(path.parts): continue
            try: ast.parse(path.read_text(encoding='utf-8-sig'), filename=str(path))
            except (SyntaxError, UnicodeError) as exc: errors.append(str(exc))
            checked.append(path)
    assets = ROOT / 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets'
    for path in assets.glob('*.js'):
        result = run(['node', '--check', str(path)], out/'release-logs'/('lint-'+path.name+'.log'), 60)
        if result['exit_code'] != 0: errors.append('JavaScript syntax: '+path.name)
        checked.append(path)
    path = out/'lint-verification.json'
    write_receipt(path, {'passed': not errors, 'errors': errors, 'hashes': {p.relative_to(ROOT).as_posix():sha256(p) for p in checked}, 'tests': [{'name':'syntax '+p.relative_to(ROOT).as_posix(),'passed':not errors} for p in checked]})
    return {'command':['internal syntax checks'], 'exit_code':0 if not errors else 1}


def collect(level: int, archive: Path | None, executions: dict, public: bool = False) -> dict:
    out = ROOT / '.test-results'
    current_release_identity=identity(ROOT,archive,include_tests=False)
    gaps, failures, evidence, lanes, environments, performance, manual, approvals = [], [], [], {}, [], [], [], []
    executed, qualified = set(), set()
    inventory_path = out / 'inventory-receipt.json'
    inventory = read_json(inventory_path) if inventory_path.is_file() else {}
    records = read_json(ROOT/'plugin/tests/behaviours.yaml')['behaviours']
    required = list(BASE) + ['lint', 'rig', 'offline']
    if level >= 2: required += ['native-browser','faults','pairwise','a11y','screenshots','performance','leaks','install-recovery','security','controls','browser-engines']+['boundaries-'+engine for engine in BOUNDARIES]+['geometry-'+engine for engine in GEOMETRY]+['environment-'+engine for engine in ENVIRONMENTS]
    if level >= 2: required += ['installer-interruptions','server-performance','navigation','endpoint-faults','scripted-recovery','conflict-clock','native-dialog','server-strings','discovery']+['appearance-'+engine for engine in APPEARANCE]
    if level >= 3:
        # Historical Marquee-only crash/coexistence campaigns are retired.
        # Current installs must still pass native disk-full and interruption recovery.
        required += ['mutation','proxy','disk-full','settings-save-crash']
        if public or not private_beta_soak_waiver(ROOT): required.append('soak')
        required += [lane for lane in ['nas-probe','manual'] if (out/EXTRA[lane]).is_file()]
    loaded = {}
    for lane in required:
        name = BASE[lane][1] if lane in BASE else ('lint-verification.json' if lane=='lint' else BOUNDARIES[lane.removeprefix('boundaries-')] if lane.startswith('boundaries-') else GEOMETRY[lane.removeprefix('geometry-')] if lane.startswith('geometry-') else ENVIRONMENTS[lane.removeprefix('environment-')] if lane.startswith('environment-') else APPEARANCE[lane.removeprefix('appearance-')] if lane.startswith('appearance-') else EXTRA[lane])
        path = out/name
        errors = []
        data = {}
        corpus_behaviours = set()
        if not path.is_file(): errors.append('receipt missing: '+name)
        else:
            try:
                if name=='browser-verification.json':
                    from release_evidence import read_browser_receipt
                    data,browser_raw=read_browser_receipt(path,with_bytes=True)
                    import hashlib
                    artifact_hash=hashlib.sha256(browser_raw).hexdigest()
                else:data=read_json(path);artifact_hash=sha256(path)
                artifact = {'path':path.relative_to(ROOT).as_posix(), 'sha256':artifact_hash}
                evidence.append(artifact)
                if lane == 'inventory':
                    if data.get('passed') is not True:errors.append('inventory checker reports failure')
                    errors+=freshness(data,ROOT,require_zip=False) if data.get('schema_version')==2 else validate_hashes(data,ROOT,lane)
                    if data.get('hashes'):errors+=validate_hashes(data,ROOT,lane)
                    for key in ['uncovered','high_risk_without_rig_or_browser','manual_missing_checklist_line','unknown_ids_in_tests','part_a_unmapped']:
                        if data.get(key): errors.append(key+': '+str(len(data[key])))
                else:
                    if data.get('passed') is not True: errors.append('reports failure')
                    if lane in BASE or lane in {'lint','native-browser'}:
                        if data.get('schema_version')==2 and data.get('consumed_inputs'):errors+=freshness(data,ROOT,require_zip=False)
                        else:errors += validate_hashes(data,ROOT,lane)
                    else:
                        fixture_lane=lane.startswith(('boundaries-','geometry-','environment-','appearance-'))
                        errors += freshness(data,ROOT,archive,require_zip=level>=2 and not fixture_lane)
                        if fixture_lane:errors+=validate_hashes(data,ROOT,lane)
                        if not data.get('tests') and lane not in {'manual','nas-probe'}: errors.append('no named executed tests')
                    named_tests=data.get('tests',[])
                    if lane == 'performance':
                        from perf.ownership_evidence import mobile_scroll_errors
                        errors += mobile_scroll_errors(ROOT,data,current_release_identity)
                    if lane == 'disk-full':
                        from disk_full_evidence import receipt_errors
                        errors+=receipt_errors(ROOT,data,current_release_identity,archive)
                    if lane == 'settings-save-crash':
                        from settings_recovery_evidence import receipt_errors
                        errors += receipt_errors(ROOT, data, current_release_identity, archive)
                    if lane=='navigation':errors+=navigation_gaps(ROOT,data,current_release_identity)
                    if lane in {'endpoint-faults','scripted-recovery'}:
                        errors+=corpus_gaps(ROOT,data,current_release_identity,lane,derived_behaviours=corpus_behaviours)
                    if lane=='conflict-clock':errors+=conflict_gaps(ROOT,data,current_release_identity)
                    if lane=='native-dialog':
                        from native_dialog_evidence import native_dialog_gaps
                        errors+=native_dialog_gaps(ROOT,data,current_release_identity)
                    if lane=='server-strings':errors+=server_string_gaps(ROOT,data,current_release_identity)
                    if lane=='discovery':errors+=discovery_gaps(ROOT,data,current_release_identity)
                    if lane not in {'manual','nas-probe'} and (not isinstance(named_tests,list) or not named_tests or any(not isinstance(test,dict) for test in named_tests)):
                        errors.append('no valid named executed test list');named_tests=[]
                    for test in named_tests if isinstance(named_tests,list) else []:
                        if test.get('passed') is not True or test.get('skipped') or test.get('todo'):
                            errors.append('test failed or skipped: '+str(test.get('name')))
                            failures.append(test)
                        else:
                            if test.get('control') is True:continue
                            # Catching a deliberately broken patch proves the
                            # test's sensitivity, not the positive behavior.
                            if not errors and lane!='controls':executed.update(test.get('behaviours',[]))
                            if not errors and lane in {'rig','browser-engines','faults','navigation','endpoint-faults','scripted-recovery','conflict-clock','native-dialog','server-strings'}:
                                required_assertions={'visible','requests','state','console'}
                                if required_assertions <= set(test.get('assertions',[])):
                                    qualified.update(test.get('behaviours',[]))
                            if not errors and lane.startswith(('boundaries-','geometry-','environment-','appearance-')):
                                qualified.update(test.get('behaviours',[]))
                            if not errors and lane=='native-browser':qualified.update(test.get('behaviours',[]))
                            if not errors and lane in BACKEND_LANES and test.get('behaviours'):
                                backend_ok,_=qualify_backend(ROOT,test,current_release_identity,interrupted=lane=='installer-interruptions' and test.get('coverage',{}).get('phase')=='before-retry')
                                if backend_ok:qualified.update(test['behaviours'])
                    errors += [str(gap) for gap in data.get('gaps',[])]
                    if lane=='server-performance':
                        errors+=server_performance_gaps(ROOT,data,current_release_identity,require_asset_budget=public and level>=3)
                    if lane=='installer-interruptions':
                        from installer_coverage import coverage_errors
                        errors+=coverage_errors(ROOT,data)
                execution = executions.get(lane)
                if execution and execution['exit_code'] != 0: errors.append('command did not pass')
                loaded[lane]=data
                environments.extend(data.get('environments',[]))
                performance.extend(data.get('performance',[]))
                manual.extend(data.get('manual_gaps',[])); approvals.extend(data.get('approval_gaps',[]))
            except (ValueError,KeyError,TypeError,OSError) as exc: errors.append('invalid receipt: '+str(exc))
        if not errors:
            executed.update(corpus_behaviours)
            qualified.update(corpus_behaviours)
        lanes[lane]={'passed':not errors, 'evidence':[path.relative_to(ROOT).as_posix()] if path.is_file() else [], 'errors':errors}
        gaps.extend(lane+': '+error for error in errors)
    # Only named execution outcomes above establish a pass. Inventory comments
    # and hashed files alone never manufacture a behavior execution.
    unverified=[]
    for row in records:
        if row['level']=='manual':
            if row['id'] not in executed:manual.append(row['id']+': '+row['then'])
        elif row['id'] not in executed:
            unverified.append(row['id'])
            if level>=2:gaps.append('unverified behavior '+row['id']+': '+row['then'])
        if level>=2 and row['risk']=='high' and row['level']!='manual' and row['id'] not in qualified:
            gaps.append('high-risk behavior lacks real rig/browser assertion proof: '+row['id'])
    if level>=2 and not archive: gaps.append('exact release candidate ZIP was not supplied')
    faults=loaded.get('faults',{}); controls=loaded.get('controls',{})
    count = faults.get('fault_conditions',0)
    if level>=2 and count<(1000 if level==3 else 200): gaps.append('required fault seed count not reached')
    repetitions=loaded.get('rig',{}).get('journey_repetitions',0)
    if level>=2 and repetitions<3: gaps.append('three repetitions of every required journey not proven')
    total=controls.get('controls_total',0); caught=controls.get('controls_caught',0)
    if level>=2 and (not total or caught!=total): gaps.append('known-broken controls missing or survived')
    derived,count_gaps=derive_counts(ROOT,loaded,level);gaps.extend(count_gaps)
    return {'level':level,'passed':not gaps and not approvals,'verified_behaviours':len(executed),'total_behaviours':len(records),
            'executed_behaviours':sorted(executed),'qualified_behaviours':sorted(qualified),'environments':environments,'fault_conditions':count,
            'unverified_behaviours':unverified,'scope':'every-change subset' if level==1 else 'complete automated beta matrix' if level==2 else 'private beta matrix with soak waived' if not public and private_beta_soak_waiver(ROOT) else 'public release matrix',
            'soak_status':dict(SOAK_WAIVER_STATUS) if level>=3 and not public and private_beta_soak_waiver(ROOT) else {'status':'required' if level>=3 else 'not_in_scope','waived':False},
            'controls_caught':caught,'controls_total':total,'journey_repetitions':repetitions,
            'gaps':list(dict.fromkeys(gaps)), 'manual_gaps':list(dict.fromkeys(manual)),
            'approval_gaps':list(dict.fromkeys(approvals)), 'failures':failures,'performance':performance,
            'screenshot_changes':loaded.get('screenshots',{}).get('screenshot_changes',[]),
            'screenshot_gallery':loaded.get('screenshots',{}).get('gallery'),
            'evidence':evidence,'lanes':lanes,'executions':executions,**derived}


def retained_soak_paths(log:Path)->tuple[Path,Path]:
    """Follow this launch's explicit paths; never select the newest run."""
    launches=[]
    for line in log.read_text(encoding='utf-8').splitlines():
        try:row=json.loads(line)
        except ValueError:continue
        if isinstance(row,dict) and row.get('status')=='running' and row.get('bundle'):launches.append(row)
    if len(launches)!=1:raise ValueError('Soak supervisor did not record exactly one owned bundle')
    bundle=Path(launches[0]['bundle']).resolve()
    if not bundle.is_relative_to((ROOT/'.test-results/rig-soak-inputs').resolve()):raise ValueError('Soak bundle escapes the owned workspace')
    supervisor=bundle/'soak-supervisor-receipt.json'
    # rig.py prints one structured runDirectory record before running journeys.
    raw_text=(bundle/'supervisor.log').read_text(encoding='utf-8');decoder=json.JSONDecoder();directories=[]
    for position,character in enumerate(raw_text):
        if character!='{':continue
        try:row,_=decoder.raw_decode(raw_text[position:])
        except ValueError:continue
        if isinstance(row,dict) and row.get('runDirectory'):directories.append(Path(row['runDirectory']))
    if len(directories)!=1:raise ValueError('Soak did not record exactly one actual rig directory')
    run_name=directories[0].name
    if not run_name.startswith('run-') or not run_name[4:].isdigit():raise ValueError('Invalid explicit soak run directory')
    raw=ROOT/'.test-results/rig-receipts'/run_name/'journeys/soak-receipt.json'
    if not supervisor.is_file() or not raw.is_file():raise ValueError('Completed supervisor or raw soak evidence missing')
    return supervisor,raw


def orchestrate(level:int,archive:Path|None,out:Path,timeout:int,long_timeout:int,force:set[str],public:bool=False)->dict:
    executions={};stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ');logs=out/'release-logs'/stamp
    def cached(lane,name,require_zip=None):
        return None if lane in force else reusable(ROOT,out/name,lane,archive,level,require_zip)
    def execute(lane,command,name=None,long=False,require_zip=None):
        retained=cached(lane,name,require_zip) if name else None
        if retained:print('Retained current '+lane+' proof',flush=True);executions[lane]=retained;return retained
        if name and (out/name).is_file():
            history=out/'release-receipt-history'/stamp/name;history.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(out/name,history)
        print('Running '+lane,flush=True)
        result=run(command,logs/(lane+'.log'),long_timeout if long else timeout)
        if lane in {'navigation','discovery'} and result['exit_code']==0:
            try:
                qualifier=navigation_gaps if lane=='navigation' else discovery_gaps
                proof=read_json(out/name);issues=freshness(proof,ROOT,archive,require_zip=True)+qualifier(ROOT,proof,identity(ROOT,archive,include_tests=False))
            except (ValueError,TypeError,KeyError,AttributeError,OSError) as error:issues=['Missing or invalid actual '+lane+' proof: '+str(error)]
            if issues:result.update(exit_code=1,evidence_errors=issues)
        executions[lane]=result;return result
    def run_browser_check(lane, command, name):
        result = execute(lane, command, name, require_zip=False)
        if result['exit_code'] == 0 and not result.get('reused'):
            if reusable(ROOT, out / name, lane, archive, level, require_zip=False) is None:
                result.update(exit_code=1, error='Missing, stale or failed browser evidence: ' + name)
    def check_recovery_campaigns():
        # These captures run explicitly on an owned native host or volume.
        for lane in ('disk-full', 'settings-save-crash'):
            executions[lane] = cached(lane, EXTRA[lane]) or {
                'command': ['validate retained ' + lane + ' evidence'], 'exit_code': 1,
                'error': 'Missing or invalid independently replayed campaign',
            }
    for lane,(command,name) in BASE.items():execute(lane,[*command,str(archive.resolve())] if lane=='bindings' and archive else command,name,require_zip=False)
    executions['lint']=lint(out)
    # Long jobs must start from a viable base, not spend eight hours behind an
    # already known failing unit/build/tooling gate.
    if any(result['exit_code']!=0 for result in executions.values()):return executions
    if not archive:
        executions['rig']={'command':[],'exit_code':None,'error':'Exact candidate ZIP required before real server execution'};return executions
    common=['--level',str(level),'--zip',str(archive.resolve())]
    if level>=2:
        run_browser_check('native-browser', ['node', 'tools/run_browser_matrix.cjs'], EXTRA['native-browser'])
        for engine in BOUNDARIES:
            for prefix,script,names in [('boundaries','boundaries',BOUNDARIES),('geometry','geometry',GEOMETRY),('environment','environments',ENVIRONMENTS),('appearance','appearance',APPEARANCE)]:
                run_browser_check(prefix + '-' + engine, ['node', 'tools/browser/' + script + '.cjs', engine], names[engine])
        if any(result['exit_code'] != 0 for result in executions.values()):
            return executions
    if level >= 3:
        check_recovery_campaigns()
        if any(result['exit_code'] != 0 for result in executions.values()):
            return executions
    matrix_lanes=['rig','offline']+(['faults','a11y','performance','leaks','server-performance','install-recovery','security','browser-engines','endpoint-faults','scripted-recovery','conflict-clock','native-dialog','server-strings'] if level>=2 else [])+(['proxy'] if level>=3 else [])
    all_retained={lane:cached(lane,EXTRA[lane]) for lane in matrix_lanes}
    if all(all_retained.values()):executions.update(all_retained)
    else:
        if level>=2:
            name='rig-preflight-validated.json';retained=cached('preflight-validation',name)
            if retained:executions['preflight-validation']=retained
            else:
                short=execute('preflight',[sys.executable,'tools/rig/run_matrix.py',*common,'--preflight'],long=True)
                if short['exit_code']!=0:return executions
                checked=execute('preflight-validation',[sys.executable,'tools/rig/validate_preflight.py','--zip',str(archive.resolve())],name)
                if checked['exit_code']!=0:return executions
        matrix_result=execute('rig',[sys.executable,'tools/rig/run_matrix.py',*common],long=True)
        if matrix_result['exit_code']!=0:return executions
        # A process exit cannot replace each independent matrix receipt. Raw
        # performance/leak records receive their canonical budget checks below.
        for lane in matrix_lanes:
            if lane in {'performance','leaks'}:continue
            proof=reusable(ROOT,out/EXTRA[lane],lane,archive,level)
            executions[lane]=proof or {'command':['validate completed matrix evidence'],'exit_code':1,'error':'Missing, stale or failed actual matrix lane: '+lane}
        if any(result['exit_code']!=0 for lane,result in executions.items() if lane in matrix_lanes and lane not in {'performance','leaks'}):return executions
    if level>=2:
        execute('pairwise',[sys.executable,'tools/rig/run_pairwise.py',*common],EXTRA['pairwise'],long=True)
        execute('installer-interruptions',[sys.executable,'tools/controls/installer_interruptions.py','--zip',str(archive.resolve())],EXTRA['installer-interruptions'],long=True)
        execute('controls',[sys.executable,'tools/controls/run_controls.py',*common],EXTRA['controls'],long=True)
        execute('navigation',[sys.executable,'tools/rig/run_navigation.py','--runtime','12.2','--engine','chromium','--layout','desktop','--zip',str(archive.resolve())],EXTRA['navigation'],long=True)
        execute('discovery',[sys.executable,'tools/discovery_evidence.py','--release-inputs',str(out/'current-discovery-inputs.json'),'--zip',str(archive.resolve()),'--output',str(out/EXTRA['discovery'])],EXTRA['discovery'])
        # Each raw lane is copied before validation. This keeps validating a new
        # performance result from replacing an independent retained soak proof.
        for lane in ['performance','leaks']:
            execute(lane,[sys.executable,'tools/perf/check_performance.py',*common,'--lane',lane,'--from-receipt',str(out/EXTRA[lane])],EXTRA[lane])
        execute('screenshots',[sys.executable,'tools/screenshots.py',*common],EXTRA['screenshots'])
    if level>=3:
        check_recovery_campaigns()
        blocking=[lane for lane,result in executions.items() if result['exit_code']!=0 and not (lane=='screenshots' and (reusable(ROOT,out/EXTRA[lane],lane,archive,level) or {}).get('approval_pending'))]
        if blocking:return executions
        # Let mutation finish before measuring eight hours of browser use.
        execute('mutation',[sys.executable,'tools/mutation/run_mutation.py',*common],EXTRA['mutation'],long=True)
        def soak():
            retained=cached('soak',EXTRA['soak'])
            if retained:executions['soak']=retained;return retained
            result=execute('soak-supervisor',[sys.executable,'tools/rig/start_soak.py',str(archive.resolve())],long=True)
            if result['exit_code']!=0:executions['soak']=result;return result
            try:
                supervisor,raw=retained_soak_paths(ROOT/result['log'])
                return execute('soak',[sys.executable,'tools/perf/check_performance.py',*common,'--lane','soak','--from-receipt',str(supervisor),'--raw-soak',str(raw)])
            except (ValueError,OSError) as error:
                result.update(exit_code=None,error=str(error));executions['soak']=result;return result
        if public or not private_beta_soak_waiver(ROOT):soak()
    return executions


def main() -> int:
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--level',type=int,choices=[1,2,3],default=1)
    parser.add_argument('--zip',type=Path,help='exact immutable release candidate archive')
    parser.add_argument('--collect-only',action='store_true')
    parser.add_argument('--public',action='store_true',help='require an actual eight-hour soak for public release')
    parser.add_argument('--force-lane',action='append',default=[],help='rerun this named lane instead of retaining valid unchanged proof')
    parser.add_argument('--timeout',type=int,default=1200)
    parser.add_argument('--long-timeout',type=int,default=86400,help='maximum seconds for the complete real-server or mutation matrix')
    args=parser.parse_args()
    out=ROOT/'.test-results';out.mkdir(exist_ok=True)
    if args.zip and not args.zip.is_file(): parser.error('candidate ZIP is missing')
    before=identity(ROOT,args.zip)
    executions={}
    if not args.collect_only:executions=orchestrate(args.level,args.zip,out,args.timeout,args.long_timeout,set(args.force_lane),public=args.public)
    changed=identity(ROOT,args.zip)!=before
    # A broader real execution establishes its cumulative lower-level subsets.
    # Recollect them against the same current artifacts instead of leaving old
    # Level1/2 receipts pointing at files replaced by a valid Level3 run.
    for level in range(1,args.level+1):
        data=collect(level,args.zip,executions,public=args.public)
        if changed:data['gaps'].append('source, tests, DLL or archive changed during the release run');data['passed']=False
        path=out/f'release-level-{level}.json';write_receipt(path,data,archive=args.zip)
    from verify_release import release_report
    release_report(ROOT,required_level=args.level,archive=args.zip,public=args.public)
    print(f"Level {args.level}: {data['verified_behaviours']}/{data['total_behaviours']} behavior executions; {len(data['gaps'])} automated gaps. {path}")
    return 0 if data['passed'] else 1


if __name__=='__main__': raise SystemExit(main())
