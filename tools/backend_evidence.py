"""Qualify actual backend rig checks without inventing browser DOM assertions."""
import gzip
import hashlib,json
from pathlib import Path
import re
from statistics import median
from release_evidence import confined,sha256
from server_log_evidence import errors as server_log_errors
from provider_evidence import errors as provider_errors,FILES as PROVIDER_FILES

BACKEND_LANES={'security','install-recovery','proxy','performance','leaks','server-performance','soak','installer-interruptions'}
SERVER_COLD_HOME_IDS={f'VF-{number:04d}' for number in range(420,424)}
SERVER_PERFORMANCE_IDS={'VF-0357','VF-0371','VF-0424', *SERVER_COLD_HOME_IDS}
SERVER_COLD_HOME_INPUTS={'serverHome':'journeys/server-home-receipt.json','processSamples':'server-process-samples.jsonl'}
SHIPPED_ASSET_MEDIA_TYPES = {
    'velvetfin.js':'text/javascript', 'boot.js':'text/javascript',
    'home.css':'text/css', 'theme.css':'text/css',
}

def restricted_settings_errors(program,people):
    """Replay the exact accessible default from the owned restricted account."""
    try:
        def need(condition,message):
            if not condition:raise ValueError(message)
        def norm(value):return value.replace('-','').lower()
        records=[row for row in program['records'] if row['name']=='security']
        need(program['passed'] is True and len(records)==1 and records[0]['status']=='pass','native security program did not pass')
        observations=records[0]['observations']
        rows=[row for row in observations['observations'] if row.get('name')=='restricted-settings']
        need(observations['behaviorIds'].count('VF-0311')==1 and len(rows)==1 and rows[0]['behaviours']==['VF-0311'],
             'one named restricted settings assertion is required')
        proof=rows[0]['proof'];admin,restricted=(norm(people['users'][key]['Id']) for key in ('admin','one-library'))
        need(admin!=restricted and all(re.fullmatch('[a-f0-9]{32}',value) for value in (admin,restricted))
             and proof['actors']=={'admin':admin,'restricted':restricted}, 'native roles differ from the owned fixture users')
        folders={row['Name']:row['ItemId'] for row in proof['folders']}
        need(len(proof['folders'])==2 and set(folders)=={'Movies','TV Shows'},'two named native folders are required')
        allowed,forbidden=(folders[name] for name in ('Movies','TV Shows'))
        need(allowed!=forbidden and all(re.fullmatch('[a-f0-9]{32}',value) for value in (allowed,forbidden)),
             'native folder IDs are missing or duplicated')
        views=proof['views']
        need(isinstance(views,list) and allowed in views and forbidden not in views,'restricted native Views must contain only the accessible control')
        original=proof['original']
        need(isinstance(original['DefaultHiddenLibraries'],str) and proof['restored']==original
             and proof['configured']=={**original,'DefaultHiddenLibraries':allowed+','+forbidden},'native configuration write or full restoration differs')
        need(proof['defaultHidden']==[allowed],'restricted Settings did not return the exact accessible configured default')
        config='/Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration'
        actions=[(admin,'GET',config),(admin,'GET','/Library/VirtualFolders'),(restricted,'GET',f'/Users/{restricted}/Views'),
                 (admin,'POST',config),(admin,'GET',config),(restricted,'GET','/Velvetfin/Settings'),(admin,'POST',config),(admin,'GET',config)]
        requests=proof['requests']
        need(len(requests)==len(actions) and all((row['actor'],row['method'],row['route'])==action
                 and row['status'] in ((200,) if action[1]=='GET' else (200,204)) for row,action in zip(requests,actions)),
             'owned native request sequence differs')
    except ValueError as error:return ['VF-0311: '+str(error)]
    except (KeyError,TypeError,AttributeError,IndexError):return ['VF-0311: owned restricted settings observations are incomplete']
    return []

def settings_visibility_errors(proof):
    """Recompute membership and transitions in archived text-title observations."""
    errors=[]
    try:
        norm=lambda x:str(x).replace('-','').lower()
        selected=proof['selected'];ids={norm(x['Id']) for x in selected};actors=proof['actors']
        if len(ids)!=4 or len(actors)!=2 or norm(actors[0])==norm(actors[1]):raise ValueError('distinct selected titles and actors required')
        task=proof['task'];records=task['records'];events=task['providerCalls']
        if (task['completed']['LastExecutionResult']['Status']!='Completed' or any(records.get(i,{}).get('Result')!='text' for i in ids) or any(not any(e.get('action')=='offers' and e.get('title')==x['Name'] for e in events) for x in selected)):raise ValueError('task-produced text records or provider calls missing')
        def snap(row,actor):
            allowed=row['allowed'];titles=row['settings']['textTitles']
            if norm(row['actor'])!=norm(actor) or not isinstance(allowed,list) or row['total']!=len(allowed) or not isinstance(titles,list) or not set(map(norm,titles))<=set(map(norm,allowed)):raise ValueError('same-actor native inventory or membership invalid')
            return set(map(norm,allowed)),set(map(norm,titles))
        baseline=proof['baseline']['subject'];other=proof['baseline']['other'];_,before=snap(baseline,actors[0]);snap(other,actors[1])
        if not ids<=before or not ids<=set(map(norm,other['settings']['textTitles'])):raise ValueError('initial text title visibility missing')
        phases=proof['phases']
        if [p['name'] for p in phases]!=['folder','tag','rating']:raise ValueError('policy phases incomplete')
        for phase in phases:
            warm=phase['warm'];changed=phase['changed'];allowed,titles=snap(changed,actors[0]);snap(warm,actors[0]);snap(phase['other'],actors[1]);snap(phase['restored'],actors[0]);absent=ids-allowed
            elapsed=phase['warmElapsedMs']
            if isinstance(elapsed,bool) or not isinstance(elapsed,(int,float)) or not 0<=elapsed<300000:raise ValueError('warm cache window not established')
            if warm!=baseline or phase['other']!=other or phase['restored']!=baseline or not absent or not absent<=set(map(norm,warm['settings']['textTitles'])) or absent&titles:raise ValueError('policy transition or actor isolation missing')
            if any(phase['policy'].get(k)!=v for k,v in phase['requestedPolicy'].items()):raise ValueError('policy readback differs from requested change')
            if phase['name']=='folder' and (phase['requestedPolicy'].get('EnableAllFolders') is not False or absent!=ids or norm(proof['moviesView']['Id']) in set(map(norm,phase['requestedPolicy'].get('EnabledFolders',[])))):raise ValueError('Movies folder revocation missing')
            if phase['name']=='tag' and (proof['taggedItem'] not in selected or norm(proof['taggedItem']['Id']) not in absent or not set(proof['taggedItem']['Tags']) & set(phase['requestedPolicy'].get('BlockedTags',[]))):raise ValueError('tag revocation missing')
            if phase['name']=='rating' and (phase['requestedPolicy'].get('MaxParentalRating')!=0 or not any(norm(x['Id']) in absent and x.get('OfficialRating') for x in selected)):raise ValueError('rated title revocation missing')
        restoration=proof['restoration']
        if restoration['policy']!=proof['originalPolicy'] or restoration['configuration']!=proof['originalConfiguration'] or restoration['providerSha256']!=restoration['expectedProviderSha256']:raise ValueError('fixture restoration differs')
    except (KeyError,TypeError,ValueError,AttributeError) as error:errors.append('Settings visibility evidence invalid: '+str(error))
    return errors


def _parallel_server_workload_errors(raw):
    """Replay the native responses behind the two passing workload checks."""
    parallel = raw.get('parallel')
    if not isinstance(parallel, dict):
        return ['Server performance lacks actual 50 parallel workload observations']

    def has_workload(name, rows):
        matches = [check for check in raw['checks'] if check['name'] == name]
        return (isinstance(rows, list) and len(rows) == 50 and all(isinstance(row, dict) for row in rows)
                and len(matches) == 1 and matches[0]['kind'] == 'requests' and matches[0]['actual'] is True
                and matches[0].get('observations') == rows)

    errors = []
    assets = parallel.get('assets')
    if (not has_workload('50 parallel compressed assets and conditional requests', assets)
            or not all(row.get('status') == 200 and row.get('encoding') == 'gzip' and row.get('gzipValid') is True
                       and isinstance(row.get('etag'), str) and row['etag'].strip()
                       and row.get('conditionalStatus') == 304 and type(row.get('conditionalBytes')) is int
                       and row['conditionalBytes'] == 0 and _has_digest(row.get('decodedSha256'))
                       and _has_elapsed(row.get('elapsedMs')) and _has_elapsed(row.get('conditionalElapsedMs')) for row in assets)
            or len({(row['etag'], row['decodedSha256']) for row in assets}) != 1):
        errors.append('Server performance lacks 50 valid compressed assets and matching empty HTTP 304 responses')

    settings = parallel.get('settings')
    if (not has_workload('settings endpoint for 50 parallel distinct users', settings)
            or not all(isinstance(row.get('userId'), str) and row['userId'].strip()
                       and row.get('status') == 200 and row.get('validJsonObject') is True
                       and _has_digest(row.get('bodySha256')) and _has_elapsed(row.get('elapsedMs')) for row in settings)
            or len({row['userId'].replace('-', '').lower() for row in settings}) != 50):
        errors.append('Server performance lacks 50 valid settings responses from distinct users')
    return errors


def _has_digest(value):
    return isinstance(value, str) and re.fullmatch(r'[a-f0-9]{64}', value) is not None


def _has_elapsed(value):
    return type(value) in (int, float) and 0 <= value < float('inf')


def _server_index_errors(root, raw):
    """Recompute VF-0424 from all three native sets of index requests."""
    try:
        limit = json.loads((root/'tools/perf/budgets.json').read_bytes())['server']['indexAddedMs']
        if not _has_elapsed(limit):
            raise ValueError('invalid server index latency limit')
        index = raw['index']
        measurements = {}
        hashes = {}
        for phase, injected in (('withPlugin', True), ('withoutPlugin', False), ('restoredPlugin', True)):
            group = index[phase]
            samples = group['samples']
            if (not isinstance(samples, list) or len(samples) != 100
                    or not all(isinstance(row, dict) and row.get('status') == 200 and row.get('injected') is injected
                               and type(row.get('bytes')) is int and row['bytes'] > 0
                               and _has_digest(row.get('bodySha256')) and _has_elapsed(row.get('elapsedMs')) for row in samples)):
                raise ValueError(phase+' lacks 100 valid index responses in the expected injection state')
            times = sorted(row['elapsedMs'] for row in samples)
            measured = {'medianMs': median(times), 'p95Ms': times[94]}
            if any(group.get(key) != value for key, value in measured.items()):
                raise ValueError(phase+' index summary differs from the retained samples')
            measurements[phase] = measured
            hashes[phase] = {row['bodySha256'] for row in samples}
        if hashes['withoutPlugin'] & (hashes['withPlugin'] | hashes['restoredPlugin']):
            raise ValueError('stock and injected index responses claim the same bytes')

        def added(metric):
            return max(measurements['withPlugin'][metric], measurements['restoredPlugin'][metric]) - measurements['withoutPlugin'][metric]

        observed = {'medianAddedMs': added('medianMs'), 'p95AddedMs': added('p95Ms')}
        checks = [row for row in raw['checks'] if 'VF-0424' in row.get('behaviours', [])]
        if (len(checks) != 1 or checks[0]['kind'] != 'requests' or checks[0]['actual'] is not True
                or checks[0].get('observations') != observed or any(index.get(key) != value for key, value in observed.items())):
            raise ValueError('named index results differ from the recomputed latency')
        if any(value > limit for value in observed.values()):
            raise ValueError(f'index latency exceeds {limit} ms of added time')
    except (OSError, KeyError, TypeError, ValueError, OverflowError) as error:
        return ['VF-0424: '+str(error)]
    return []


def _server_cold_home_errors(root, reference, summary, raw, claimed):
    """Join the original browser interval to its owned Windows process samples."""
    from rig.server_performance import CPU_IDS, summarize

    try:
        directory = confined(root, reference['summary']['path']).parent
        originals = {}
        for kind, name in SERVER_COLD_HOME_INPUTS.items():
            item = reference[kind]
            path = confined(root, item['path'])
            if path != directory/name or sha256(path) != item['sha256']:
                raise ValueError('original '+name+' is outside this run or differs')
            originals[kind] = path.read_text(encoding='utf-8')
        browser = json.loads(originals['serverHome'])
        tier = summary['tier']['tier']
        cold = raw['coldHome']
        if (claimed != {CPU_IDS[tier]} or browser != cold['browser'] or browser['passed'] is not True
                or browser['tier'] != tier or set(browser['assertions']) != {'visible','requests','state','console'}):
            raise ValueError('original cold Home assertions, fixture tier or browser interval differ')

        pid = summary['pid']
        listener = summary['listenerOwnership']
        samples = [json.loads(line) for line in originals['processSamples'].splitlines()]
        if (type(pid) is not int or pid <= 0 or listener['passed'] is not True
                or listener['expectedPid'] != pid or listener['actualPids'] != [pid]
                or any(row['pid'] != pid for row in samples)):
            raise ValueError('server samples are outside the owned initial Jellyfin process')
        computed = summarize(samples,browser['startEpochMs'],browser['endEpochMs'])
        check = [row for row in raw['checks'] if claimed & set(row.get('behaviours', []))]
        if (computed != cold['resources'] or computed['maxWorkingSetBytes'] <= 0 or computed['maxPrivateBytes'] <= 0
                or len(check) != 1 or check[0]['kind'] != 'state' or check[0]['actual'] is not True
                or check[0].get('observations') != computed):
            raise ValueError('named CPU and memory checks differ from the retained samples')
    except (OSError, KeyError, TypeError, ValueError, OverflowError, ZeroDivisionError) as error:
        return ['Native cold Home counter evidence: '+str(error)]
    return []


def _shipped_asset_errors(root, run, raw, consumed):
    """Recompress the exact identity response bytes with the baseline gzip settings."""
    try:
        limits = json.loads((root/'tools/perf/budgets.json').read_bytes())['shippedGzipBytes']
        if (not isinstance(limits, dict) or limits.keys() != SHIPPED_ASSET_MEDIA_TYPES.keys()
                or any(type(value) is not int or value <= 0 for value in limits.values())):
            raise ValueError('invalid limits')
    except (KeyError, OSError, TypeError, ValueError):
        return ['Shipped asset gzip limits are missing or invalid']

    errors = []
    for name, media_type in SHIPPED_ASSET_MEDIA_TYPES.items():
        try:
            artifacts = raw['artifactChecks']
            response = artifacts['servedAssets'][name]
            if response['status'] != 200 or response['mediaType'] != media_type:
                raise ValueError('invalid response status or media type')
            relative = f'artifact-checks/web-assets/{name}'
            path = confined(run, relative)
            body = path.read_bytes()
            digest = hashlib.sha256(body).hexdigest()
            if (not body or digest != response['sha256'] or digest != artifacts['retainedInputs'][relative]
                    or digest != consumed[path.relative_to(root.resolve()).as_posix()]):
                raise ValueError('retained response does not match the collected bytes')
            size = len(gzip.compress(body, compresslevel=9, mtime=0))
            if size > limits[name]:
                errors.append(f'Shipped asset {name} uses {size:,} gzip bytes, limit {limits[name]:,}')
        except (KeyError, OSError, TypeError, ValueError) as error:
            errors.append(f'Shipped asset {name} has missing or invalid native evidence ({error})')
    return errors


def server_performance_gaps(root:Path,proof:dict,expected_identity:dict,*, require_asset_budget=False)->list[str]:
    inventory=json.loads((root/'plugin/tests/behaviours.yaml').read_text(encoding='utf-8'))
    required=SERVER_PERFORMANCE_IDS & {row['id'] for row in inventory['behaviours']};observed=set();errors=[]
    if not required and not require_asset_budget:return []
    if require_asset_budget and not proof.get('tests'):
        errors.append('Shipped asset evidence requires an actual server performance run')
    for test in proof.get('tests',[]):
        if not isinstance(test,dict):errors.append('Server performance test is malformed');continue
        okay,issues=qualify_backend(root,test,expected_identity)
        if not okay:errors+=issues;continue
        reference = test['backend_evidence']
        receipt = confined(root, reference['receipt']['path'])
        raw=json.loads(receipt.read_text(encoding='utf-8'))
        errors.extend(_parallel_server_workload_errors(raw))
        if require_asset_budget:
            run = confined(root, reference['summary']['path']).parent
            if receipt.parent != run:
                errors.append('Shipped asset evidence belongs to a different native run')
            else:
                errors.extend(_shipped_asset_errors(root, run, raw, proof.get('consumed_inputs', {})))
        if 'VF-0424' in raw.get('behaviours', []):
            errors.extend(_server_index_errors(root,raw))
        # Actual individually executed checks carry their own IDs. A wrapper's
        # broad list or one repeated library tier cannot manufacture the floor.
        actual={bid for check in raw['checks'] if check.get('passed') is True for bid in check.get('behaviours',[])}
        observed.update(actual & set(raw.get('behaviours',[])) & set(test.get('behaviours',[])))
    missing=required-observed
    if missing:errors.append('Server performance lacks qualified actual checks: '+', '.join(sorted(missing)))
    return list(dict.fromkeys(errors))


def qualify_backend(root:Path,test:dict,expected_identity:dict,interrupted=False)->tuple[bool,list[str]]:
    errors=[];reference=test.get('backend_evidence')
    if not isinstance(reference,dict):return False,['backend evidence references missing']
    loaded={}
    for kind in ['summary','receipt','log']:
        try:
            item=reference[kind];path=confined(root,item['path'])
            encoded=path.read_bytes()
            if hashlib.sha256(encoded).hexdigest()!=item['sha256']:raise ValueError('missing or changed bytes')
            loaded[kind]=encoded.decode('utf-8') if kind=='log' else json.loads(encoded)
        except (OSError,KeyError,TypeError,ValueError):errors.append('backend '+kind+' is missing, changed or invalid')
    if errors:return False,errors
    summary=loaded['summary'];raw=loaded['receipt']
    if not isinstance(summary,dict) or not isinstance(raw,dict):return False,['backend summary/receipt must be objects']
    try:
        summary_path=confined(root,reference['summary']['path']);proof_reference=reference['logProof'];proof_path=confined(root,proof_reference['path'])
        if proof_path.parent!=summary_path.parent or confined(root,reference['log']['path']).parent!=summary_path.parent:errors.append('Backend scanned log/proof belong to a different runtime')
        errors.extend(server_log_errors(summary,summary_path.parent,proof_reference,reference['log']))
    except (KeyError,TypeError,ValueError,OSError):errors.append('Backend actual scanned server log reference missing')
    try:
        summary_path=confined(root,reference['summary']['path'])
        provider_inputs={}
        for name in PROVIDER_FILES:
            item=reference[name];path=confined(root,item['path'])
            if path!=summary_path.parent/name:raise ValueError('Backend provider proof belongs to a different runtime')
            provider_inputs[item['path']]=item['sha256']
        errors.extend(provider_errors(summary,summary_path.parent,root,provider_inputs))
    except (KeyError,TypeError,ValueError,OSError):errors.append('Backend actual provider descriptor/readback references missing or outside this runtime')
    runtime=summary.get('runtimeVersion')
    if not isinstance(runtime,str) or not re.fullmatch(r'12\.\d+(?:\.\d+){0,2}',runtime):errors.append('backend actual runtime version missing')
    if summary.get('healthy') is not True or summary.get('releaseEligible') is not True:errors.append('backend runtime is unhealthy or diagnostic-only')
    actual=summary.get('identity',{})
    if not isinstance(actual,dict) or any(not expected_identity.get(key) or actual.get(key)!=expected_identity[key] for key in ['version','sourceSha256','dllSha256','zipSha256']):
        errors.append('backend runtime source/DLL/exact-ZIP identity differs')
    if interrupted:
        from installer_coverage import inventory_ok
        coverage=test.get('coverage',{})
        if raw.get('coverage')!=coverage or summary.get('coverage')!=coverage:errors.append('Interrupted phase identity differs between evidence files')
        if not str(runtime).startswith(str(coverage.get('runtime'))+'.'):errors.append('Interrupted phase runtime differs')
        if not inventory_ok(coverage.get('scenario'),coverage.get('phase'),summary.get('checkpointDllInventory'),expected_identity.get('dllSha256'),summary.get('previousDllSha256')):errors.append('Interrupted checkpoint DLL inventory invalid')
    elif summary.get('pluginDllSha256')!=expected_identity.get('dllSha256') or summary.get('pluginZipSha256')!=expected_identity.get('zipSha256'):errors.append('backend actually installed DLL/ZIP differs')
    claimed=test.get('behaviours',[])
    if isinstance(claimed,list) and 'VF-0311' in claimed:
        if claimed!=['VF-0311'] or test.get('passed') is not True or test.get('control') or test.get('skipped') or test.get('todo'):
            return False,errors+['VF-0311 requires its single named passing security test']
        try:
            summary_path=confined(root,reference['summary']['path']);directory=summary_path.parent
            if summary_path.name!='run-summary.json' or confined(root,reference['receipt']['path'])!=directory/'journeys/program-receipt.json':
                raise ValueError('security program belongs to another runtime')
            observations={}
            for kind,name in [('offline','offline-receipt.json'),('people','people.json')]:
                item=reference[kind];path=confined(root,item['path']);data=path.read_bytes()
                if path!=directory/name or hashlib.sha256(data).hexdigest()!=item['sha256']:
                    raise ValueError('owned '+kind+' evidence belongs to another runtime or differs')
                observations[kind]=json.loads(data)
            offline=observations['offline']
            if offline.get('passed') is not True or type(offline.get('sampleCount')) is not int or offline['sampleCount']<1 or not loaded['log'].strip():
                raise ValueError('owned offline monitoring or server log is incomplete')
            errors.extend(restricted_settings_errors(raw,observations['people']))
        except (KeyError,TypeError,ValueError,OSError,AttributeError) as error:
            errors.append('VF-0311: '+str(error))
        return not errors,errors
    if raw.get('passed') is not True or raw.get('failures',[]):errors.append('backend raw checks failed')
    ids=raw.get('behaviours',[])
    if not isinstance(ids,list) or not isinstance(claimed,list) or any(not isinstance(value,str) for value in ids+claimed):
        return False,errors+['backend wrapper behavior IDs malformed']
    if not set(claimed)<=set(ids):errors.append('backend wrapper claims unasserted behavior IDs')
    checks=raw.get('checks',[]);kinds=set();asserted=set()
    if not isinstance(checks,list) or not checks:errors.append('backend actual checks missing');checks=[]
    for check in checks:
        if not isinstance(check,dict) or not isinstance(check.get('kind'),str) or not check.get('name') or check.get('passed') is not True or 'actual' not in check or 'expected' not in check or check['actual']!=check['expected']:
            errors.append('backend check has no matching actual/expected observation');continue
        kinds.add(check.get('kind'))
        actual_ids=check.get('behaviours',[])
        if not isinstance(actual_ids,list) or any(not isinstance(value,str) for value in actual_ids):errors.append('backend individual check behavior IDs malformed')
        else:asserted.update(actual_ids)
    if not set(claimed)<=asserted:errors.append('backend claimed behavior has no actual individual passing check')
    cold_claims = set(claimed) & SERVER_COLD_HOME_IDS
    if cold_claims:
        errors.extend(_server_cold_home_errors(root,reference,summary,raw,cold_claims))
    claims_visibility='VF-0370' in claimed
    if 'settingsVisibility' in raw or claims_visibility:
        visibility=raw.get('settingsVisibility')
        errors.extend(settings_visibility_errors(visibility))
        matches=[check for check in checks if isinstance(check,dict) and check.get('name')=='real settings visibility under warm policy changes']
        if len(matches)!=1 or matches[0].get('observations')!=visibility or matches[0].get('passed') is not True:
            errors.append('Settings visibility check differs from raw observations')
        elif claims_visibility and matches[0].get('behaviours')!=['VF-0370']:
            errors.append('VF-0370 requires the named settings visibility check')
    if not {'requests','state','server-log'}<=kinds:errors.append('backend request, persisted-state or server-log assertion missing')
    if not loaded['log'].strip():errors.append('backend server log is empty')
    if test.get('passed') is not True:errors.append('backend named test did not pass')
    return not errors,errors


def validate_backend_references(root:Path,level:dict,expected_identity:dict,*, require_asset_budget=False)->list[str]:
    errors=[];lanes=level.get('lanes',{});restricted_settings_bound=False
    if not isinstance(lanes,dict):return ['Backend lane references malformed']
    for lane in BACKEND_LANES & lanes.keys():
        references=lanes[lane].get('evidence',[]) if isinstance(lanes[lane],dict) else []
        for relative in references if isinstance(references,list) else []:
            try:proof=json.loads(confined(root,relative).read_text(encoding='utf-8'))
            except (ValueError,TypeError,OSError):errors.append('Backend lane receipt missing or invalid: '+lane);continue
            tests=proof.get('tests',[]) if isinstance(proof,dict) else []
            if lane=='server-performance':
                try:errors.extend(server_performance_gaps(root,proof,expected_identity,require_asset_budget=require_asset_budget))
                except (KeyError,ValueError,TypeError,OSError):errors.append('Invalid actual server-performance floor evidence')
            if lane=='installer-interruptions':
                try:
                    from installer_coverage import coverage_errors
                    errors.extend(coverage_errors(root,proof))
                except (KeyError,ValueError,TypeError,OSError):errors.append('Invalid installer interruption coverage evidence')
            for test in tests if isinstance(tests,list) else []:
                if not isinstance(test,dict):continue
                behaviours=test.get('behaviours',[])
                restricted_settings=lane=='security' and isinstance(behaviours,list) and 'VF-0311' in behaviours
                if 'backend_evidence' in test or restricted_settings:
                    qualified,issues=qualify_backend(root,test,expected_identity,interrupted=lane=='installer-interruptions' and test.get('coverage',{}).get('phase')=='before-retry')
                    errors.extend(lane+'/'+str(test.get('name'))+': '+issue for issue in issues)
                    restricted_settings_bound=restricted_settings_bound or (restricted_settings and qualified)
    executed=level.get('executed_behaviours',[])
    if isinstance(executed,list) and 'VF-0311' in executed and not restricted_settings_bound:
        errors.append('VF-0311 requires an exact sealed security program observation')
    return errors
