"""Qualify all42 real navigation cases; native error attribution is not a waiver."""
import json
from pathlib import Path
from release_evidence import confined,sha256

ROUTES=['home','Recently Released','Newly Added Movies','Newly Added Episodes','Because You Watched','My List','Watch It Again','Highly Rated','decade','genre','service','library','movie details','episode details']
ACTIONS=['back','reload','switch']
NAV_IDS={f'VF-{number:04d}' for number in range(206,248)}


def navigation_gaps(root:Path,proof:dict,expected:dict)->list[str]:
    errors=[]
    try:
        inventory=json.loads((root/'plugin/tests/behaviours.yaml').read_text(encoding='utf-8'))
        if not NAV_IDS & {row['id'] for row in inventory['behaviours']}:return []
        tests=proof.get('tests',[])
        if not isinstance(tests,list) or len(tests)!=42:return ['Navigation requires42 individually executed cases']
        directory=confined(root,proof['receipt_directory'])
        if not directory.is_relative_to((root/'.test-results/rig-receipts').resolve()):raise ValueError('navigation runtime directory escapes retained rig evidence')
        raw_path=confined(root,proof['raw_evidence'])
        if raw_path!=(directory/'journeys/navigation-receipt.json').resolve():raise ValueError('navigation raw receipt differs from this actual rig')
        raw=json.loads(raw_path.read_text(encoding='utf-8'))
        if raw.get('passed') is not True or raw.get('gaps'):errors.append('Actual raw42-case navigation run failed')
        if json.dumps(raw.get('tests'),sort_keys=True)!=json.dumps(tests,sort_keys=True):errors.append('Navigation wrapper outcomes differ from raw execution')
        summary_path=directory/'run-summary.json';offline_path=directory/'offline-receipt.json'
        summary=json.loads(summary_path.read_text(encoding='utf-8'));offline=json.loads(offline_path.read_text(encoding='utf-8'))
        from server_log_evidence import bound_errors
        errors.extend(bound_errors(summary,directory,root,proof.get('consumed_inputs',{})))
        if summary.get('healthy') is not True or summary.get('releaseEligible') is not True:errors.append('Navigation actual server was not healthy/current-release eligible')
        if any(summary.get('identity',{}).get(key)!=expected.get(key) for key in ['version','sourceSha256','dllSha256','zipSha256']):errors.append('Navigation actual installed source/DLL/ZIP differs')
        if summary.get('pluginDllSha256')!=expected.get('dllSha256') or summary.get('pluginZipSha256')!=expected.get('zipSha256'):errors.append('Navigation installed artifact differs from the exact candidate')
        if offline.get('passed') is not True or offline.get('sampleCount',0)<=0:errors.append('Navigation lacks actual loopback-only network samples')
        inputs=proof.get('consumed_inputs',{})
        for path in [raw_path,summary_path,offline_path]:
            if inputs.get(path.relative_to(root).as_posix())!=sha256(path):errors.append('Navigation actual raw input lacks its execution-bound hash: '+path.name)
        seen=set()
        for test in tests:
            bids=test.get('behaviours',[])
            if not isinstance(bids,list) or len(bids)!=1 or bids[0] not in NAV_IDS:errors.append('Navigation case has no single known atomic ID');continue
            bid=bids[0];index=int(bid[3:])-206
            if bid in seen:errors.append('Duplicate navigation case: '+bid)
            seen.add(bid)
            if test.get('route')!=ROUTES[index//3] or test.get('action')!=ACTIONS[index%3]:errors.append('Navigation route/action differs from its case ID: '+bid)
            if test.get('passed') is not True or not {'visible','requests','state','console'}<=set(test.get('assertions',[])) or not test.get('steps'):errors.append('Navigation case lacks its actual four assertion kinds: '+bid)
            console=test.get('console',{});classified=test.get('nativeStockClassification',{})
            if not isinstance(console,dict) or any(not isinstance(console.get(key),list) for key in ['entries','exceptions','badResponses','failedRequests']):errors.append('Navigation lacks retained actual console observations: '+bid);console={}
            if not isinstance(test.get('requests'),list) or not test['requests']:errors.append('Navigation lacks actual request observations: '+bid)
            if any(not isinstance(step,dict) or not isinstance(step.get('dom'),dict) or not step['dom'] for step in test.get('steps',[])):errors.append('Navigation lacks actual per-step DOM observations: '+bid)
            # No human-approved native-error exemption exists. Keep attribution
            # visible while rejecting error-level logs, HTTP failures and throws.
            if classified.get('classifications') or classified.get('exceptionClassifications'):errors.append('Native stock-attributed error has no explicit user-approved exception: '+bid)
            if any(entry.get('type')=='error' for entry in console.get('entries',[])) or console.get('exceptions') or any(response.get('status',0)>=400 for response in console.get('badResponses',[])) or test.get('unhandledRejections'):
                errors.append('Navigation raw console/network errors remain blocking: '+bid)
            if not test.get('beforeState') or test.get('beforeState')!=test.get('afterState'):errors.append('Navigation lacks unchanged actual persisted settings: '+bid)
        if seen!=NAV_IDS:errors.append('Navigation is missing required atomic cases: '+', '.join(sorted(NAV_IDS-seen)))
    except (ValueError,TypeError,AttributeError,KeyError,OSError):errors.append('Navigation actual runtime/raw evidence is malformed or absent')
    return list(dict.fromkeys(errors))
