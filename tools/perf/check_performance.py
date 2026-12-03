"""Validate measured rig performance; missing measurements are release gaps."""
from __future__ import annotations
import argparse
import json
import math
from pathlib import Path
import sys
import tempfile
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from release_evidence import ROOT, freshness, write_receipt,capture_inputs,sha256,identity,confined

LEAK_PHASES = {'home-details-back': (10, 200), 'customize-open-close': (10, 200),
               'account-switch': (10, 50), 'mixed-navigation': (5, 50)}

def assess(measurements: list[dict], budgets: dict, report_only_throttled: bool=False) -> tuple[list[dict],list[str]]:
    results=[];gaps=[]
    for profile in ['small-lan','large-lan','large-slow-nas']:
        samples=[sample for sample in measurements if sample.get('profile')==profile]
        if not samples:gaps.append('No measured performance samples for '+profile)
        for sample in samples:
            failures=[];errors=[];throttle=sample.get('cpuThrottle')
            report_only=report_only_throttled and type(throttle) is int and throttle in (4,6)
            for metric,base in budgets[profile].items():
                # B.7 doubles the listed budgets at 4x/6x. A zero duplicate
                # ceiling stays zero; the separate task ceiling stays <200ms.
                limit=base*2 if throttle in (4,6) else base
                actual=sample.get(metric)
                if not isinstance(actual,(int,float)) or isinstance(actual,bool) or not math.isfinite(actual) or actual<0:
                    errors.append(metric+': '+str(actual)+' unavailable or invalid')
                elif actual>limit:
                    failures.append(metric+': '+str(actual)+' > '+str(limit))
            if type(throttle) is not int or throttle not in (1,4,6):errors.append('Unknown or unrecorded CPU throttle')
            if throttle in (4,6):
                task=sample.get('maxLongTaskMs')
                if not isinstance(task,(int,float)) or isinstance(task,bool) or not math.isfinite(task) or task<0:errors.append('CPU-throttled long task measurement unavailable or invalid')
                elif task>=200:failures.append('CPU-throttled long task limit must be below 200 ms')
            results.append({'name':sample.get('name',profile),'passed':not errors and (report_only or not failures),'report_only':report_only,'failures':failures+errors,'measurements':sample,'behaviours':sample.get('behaviours',[])})
            gaps.extend(profile+': '+failure for failure in errors+([] if report_only else failures))
    return results,gaps


def assess_long_sessions(data: dict, budgets: dict, soak: bool=False) -> tuple[list[dict],list[str]]:
    gaps=[];tests=[]
    sessions=data.get('soak' if soak else 'leaks',[])
    if not sessions:return [],['No actual '+('eight-hour soak' if soak else 'leak-cycle')+' measurements']
    for session in sessions:
        errors=[];before=session.get('before',{});after=session.get('after',{})
        if session.get('forcedGC') is not True:errors.append('Forced garbage collection was not recorded')
        for metric,limit in [('heapBytes',5000000),('domNodes',0),('listeners',0),('timers',0),('observers',0)]:
            first=before.get(metric);last=after.get(metric)
            if not isinstance(first,(int,float)) or not isinstance(last,(int,float)) or isinstance(first,bool) or isinstance(last,bool) or not math.isfinite(first) or not math.isfinite(last):
                errors.append(metric+' unavailable')
            elif last-first>limit or metric!='heapBytes' and last!=first:
                errors.append(metric+' did not return to its baseline: '+str(first)+' -> '+str(last))
        if session.get('consoleErrors'):errors.append('Console errors occurred')
        if soak:
            from soak_proof import soak_gaps
            errors+=soak_gaps(session)
            if session.get('durationSeconds',0)<8*60*60:errors.append('Soak duration below eight hours')
            if session.get('hideShowCycles',0)<47:errors.append('Ten-minute hide/show cycle not completed throughout the soak')
            if session.get('heroAdvancingAtEnd') is not True:errors.append('Featured did not advance at the end of the soak')
        else:
            for key,minimum in [('homeDetailsBackCycles',200),('customizeDismissCycles',200),('accountSwitchCycles',50)]:
                if session.get(key,0)<minimum:errors.append(key+' incomplete')
            if session.get('baselineCycle')!=10 or session.get('finalCycle')!=200:errors.append('Leak comparison must use cycles 10 and 200')
        tests.append({'name':session.get('name','soak' if soak else 'leak cycles'),'passed':not errors,'failures':errors,'measurements':session,'behaviours':session.get('behaviours',[])})
        gaps.extend(errors)
    return tests,gaps


def listener_census(sample: dict, driver: dict | None = None) -> tuple[dict, int] | None:
    rows = sample.get('listenerCensus')
    listeners = sample.get('listeners')
    if type(listeners) is not int or not isinstance(rows, list):
        return None
    counts = {}
    observed = set()
    for row in rows:
        if not isinstance(row, list) or len(row) != 7:
            return None
        scope, event, line, column, source, hash_, count = row
        if (scope not in ('document', 'window', 'detached') or not isinstance(event, str) or not event
                or any(type(number) is not int or number < 0 for number in (line, column))
                or not isinstance(source, str) or not isinstance(hash_, str) or type(count) is not int or count <= 0):
            return None
        identity = tuple(row[:-1])
        if identity in observed:
            return None
        observed.add(identity)
        driver_callback = (driver and hash_ in driver['hashes'] and scope == 'window' and not source
                           and ((line == 7894 and column == 21 and event in driver['pointerEvents'])
                                or (line == 7878 and column == 30 and event == '__playwright_global_listeners_check__')))
        key = (*identity[:-1], driver['hashes'][0]) if driver_callback else identity
        counts[key] = counts.get(key, 0) + count
    uninspected = listeners - sum(counts.values())
    return (counts, uninspected) if uninspected >= 0 else None


def listener_errors(phase: str, before: dict, after: dict, limits: dict) -> list[str]:
    driver = limits.get('accountSwitchDriver') if phase == 'account-switch' else None
    first = listener_census(before,driver)
    last = listener_census(after,driver)
    if first is None or last is None:
        return ['Listener census missing or inconsistent with renderer count']
    approved = {tuple(row[:-1]): row[-1] for row in limits['nativeListeners'].get(phase, [])}
    native = 0
    errors = []
    for callback, count in last[0].items():
        growth = count - first[0].get(callback, 0)
        if growth <= 0:
            continue
        if growth <= approved.get(callback, 0):
            native += growth
        else:
            errors.append(f'Unverified retained listener growth: {callback} +{growth}')
    if last[1] > first[1]:
        errors.append('Listener growth outside inspected roots')
    if after['listeners'] - before['listeners'] - native > limits['listenerGrowth']:
        errors.append('Listener count after subtracting verified native growth exceeds baseline')
    return errors


def detached_roots_pass(before: dict, after: dict, limits: dict) -> bool:
    if any(type(n) is not int or not 0 <= n < 2**53 for n in (before.get('detachedRoots'), after.get('detachedRoots'))):
        return False
    if after['detachedRoots'] == 0:
        return True
    def key(fields):
        if len(fields) not in (7, 8) or any(type(value) not in (str, int) for value in fields[:7]):
            return None
        if len(fields) == 7:
            return tuple(fields)
        path = fields[7]
        if not isinstance(path, list) or len(path) != 2 or any(
                not isinstance(link, list) or len(link) != 5 or any(type(value) not in (str, int) for value in link)
                for link in path):
            return None
        return (*fields[:7], tuple(tuple(link) for link in path))

    pins = {key(row) for row in limits.get('nativeDetachedRoots', [])}

    def verified(sample):
        ids, witnesses = sample.get('detachedRootIds'), sample.get('detachedRootWitnesses')
        if not isinstance(ids, list) or not isinstance(witnesses, list) or any(type(n) is not int or not 0 < n < 2**53 for n in ids):
            return None
        roots = set(ids)
        if len(roots) != len(ids) or len(roots) != sample['detachedRoots']:
            return None
        found, slots = {}, set()
        for row in witnesses:
            if not isinstance(row, list) or not row or type(row[0]) is not int:
                return None
            root, *fields = row
            pin = key(fields)
            if pin is None or root not in roots or root in found or pin not in pins or pin in slots:
                return None
            found[root] = pin
            slots.add(pin)
        search = set()
        if 'nativeSearchRoot' in sample:
            proof = sample['nativeSearchRoot']
            pin = limits.get('nativeSearchSelection')
            if not isinstance(proof, dict) or not pin or proof.get('source') != pin['source']:
                return None
            if any(type(actual) is not type(expected) for actual, expected in zip(proof['source'], pin['source'])):
                return None
            page, input_id, attributes = (proof.get(name) for name in ('page', 'input', 'attributes'))
            if (type(page) is not int or page not in roots or page in found or type(input_id) is not int or
                    not 0 < input_id < 2**53 or input_id in roots or not isinstance(attributes, list)):
                return None
            search.add(page)
            names = set()
            for row in attributes:
                if not isinstance(row, list) or len(row) != 2:
                    return None
                root, name = row
                if (type(root) is not int or root not in roots or root in found or root in search or
                        type(name) is not str or name in names or name not in pin['attributes']):
                    return None
                search.add(root)
                names.add(name)
        return found, search

    first, last = verified(before), verified(after)
    if first is None or last is None:
        return False
    first_fixed, first_search = first
    last_fixed, last_search = last
    return (len(last_fixed) + len(last_search) == after['detachedRoots'] and
            (not last_search or bool(first_search)) and
            all(first_fixed.get(root) == pin for root, pin in last_fixed.items()))


def assess_phases(phases: list[dict],budgets:dict)->tuple[list[dict],list[str]]:
    seen=set();tests=[];gaps=[]
    for phase in phases:
        errors=[];name=phase.get('name');before=phase.get('before',{});after=phase.get('after',{})
        if name not in LEAK_PHASES or name in seen:errors.append('Unknown or duplicated leak phase: '+str(name))
        else:
            seen.add(name)
            baseline,total=LEAK_PHASES[name]
            if phase.get('total')!=total or before.get('iteration')!=baseline or after.get('iteration')!=total:errors.append('Actual leak phase iteration counts are incomplete')
        if phase.get('forcedGC') is not True or before.get('forcedGC') is not True or after.get('forcedGC') is not True:errors.append('Actual per-phase forced garbage collection missing')
        mixed=name=='mixed-navigation'
        if mixed:
            if phase.get('visits')!=['details','home','see-all','search','home']*10:errors.append('Missing actual mixed leak navigation sequence')
            if not detached_roots_pass(before,after,budgets['leaks']):
                errors.append('Mixed navigation has detached roots without matching stock ownership at both checkpoints')
        errors += listener_errors(name,before,after,budgets['leaks'])
        for metric,limit in [('heapBytes',budgets['leaks']['heapGrowthBytes']),('domNodes',0),('timers',0),('observers',0)]:
            first=before.get(metric);last=after.get(metric)
            if not isinstance(first,(int,float)) or not isinstance(last,(int,float)) or isinstance(first,bool) or isinstance(last,bool) or not math.isfinite(first) or not math.isfinite(last):errors.append(metric+' unavailable')
            elif mixed and metric=='heapBytes':
                if first<=0 or abs(last-first)>first/10:errors.append('Mixed navigation heap differs by more than 10% from navigation five')
            elif last-first>limit or metric!='heapBytes' and last!=first:errors.append(metric+' did not return to baseline')
        tests.append({'name':'actual leak phase '+str(name),'passed':not errors,'failures':errors,'measurements':phase,'behaviours':phase.get('behaviours',[])})
        gaps.extend(errors)
    for name in LEAK_PHASES.keys()-seen:gaps.append('Missing actual leak phase: '+name)
    return tests,gaps


def independent_source(path:Path,lane:str,archive:Path|None,raw_soak:Path|None=None)->tuple[dict,list[str],dict]:
    directory=ROOT/'.test-results/performance-validation-inputs';directory.mkdir(parents=True,exist_ok=True)
    folder=Path(tempfile.mkdtemp(prefix=lane+'-',dir=directory));copied=folder/'source-receipt.json';copied.write_bytes(path.read_bytes())
    source=json.loads(copied.read_text(encoding='utf-8'));gaps=freshness(source,ROOT,archive,require_zip=True)
    if source.get('passed') is not True:gaps.append('Independent raw lane reports failure')
    consumed={**source.get('consumed_inputs',{}),**capture_inputs([copied,Path(__file__),ROOT/'tools/perf/budgets.json',ROOT/'tools/release_evidence.py',ROOT/'tools/soak_proof.py'])}
    tests=source.get('tests',[])
    if lane=='performance':
        from perf.ownership_evidence import errors as ownership_errors, mobile_scroll_errors
        expected=identity(ROOT,archive,include_tests=False)
        for test in tests:gaps.extend(str(test.get('name'))+': '+issue for issue in ownership_errors(ROOT,test,source,expected))
        consumed.update(capture_inputs([ROOT/'tools/perf/ownership_evidence.py','tools/corpus_evidence.py','tools/release_counts.py',ROOT/'tools/server_log_evidence.py',ROOT/'tools/provider_evidence.py',ROOT/'tools/rig/server_log.py',ROOT/'tools/rig/offline_providers.py',ROOT/'tools/journey_evidence.py',ROOT/'plugin/tools/rig/e2e/native-warning-allowlist.json']))
        data={'measurements':[test['measurements'] for test in tests if isinstance(test.get('measurements'),dict)]}
        large = [test for test in tests if test.get('measurements', {}).get('profile') == 'large-lan'
                 and test['measurements'].get('cpuThrottle') == 1]
        if len(large) == 1:
            data['mobileScrollEvidence'] = {'raw': large[0].get('rawEvidence'), 'summary': large[0].get('summaryEvidence')}
        gaps.extend(mobile_scroll_errors(ROOT, {**data, 'consumed_inputs': consumed}, expected))
    elif lane=='leaks':data={'phases':[test['measurements'] for test in tests if isinstance(test.get('measurements'),dict)]}
    else:
        if raw_soak is None:return {},gaps+['Explicit retained raw soak receipt required'],consumed
        raw=folder/'raw-soak.json';raw.write_bytes(raw_soak.read_bytes());session=json.loads(raw.read_text(encoding='utf-8'))
        expected=identity(ROOT,archive,include_tests=False)
        if any(session.get('identity',{}).get(key)!=expected[key] for key in ['version','sourceSha256','dllSha256','zipSha256']):gaps.append('Raw soak source/DLL/exact-ZIP identity differs')
        if session.get('passed') is not True or session.get('failures') or session.get('gaps'):gaps.append('Raw soak did not pass')
        consumed.update(capture_inputs([raw]));data={'soak':[session],'manual_gaps':session.get('manualGaps',[])}
    data['environments']=source.get('environments',[])
    data['manual_gaps']=list(dict.fromkeys([*source.get('manual_gaps',[]),*data.get('manual_gaps',[])]))
    return data,gaps,consumed


def main() -> int:
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--level',type=int,default=2);parser.add_argument('--zip',type=Path)
    parser.add_argument('--measurements',type=Path,default=ROOT/'.test-results/performance-measurements.json')
    parser.add_argument('--lane',choices=['all','performance','leaks','soak'],default='all')
    parser.add_argument('--from-receipt',type=Path,help='actual independent rig lane or soak-supervisor receipt')
    parser.add_argument('--raw-soak',type=Path,help='actual retained completed soak-receipt.json')
    parser.add_argument('--output-dir',type=Path,default=ROOT/'.test-results',help='independent validation output folder inside .test-results')
    args=parser.parse_args();budgets=json.loads((ROOT/'tools/perf/budgets.json').read_text())
    output=args.output_dir.resolve()
    if not output.is_relative_to((ROOT/'.test-results').resolve()):parser.error('validation outputs must remain inside the owned .test-results folder')
    output.mkdir(parents=True,exist_ok=True)
    consumed={};source_gaps=[]
    if args.from_receipt:
        if args.lane=='all':parser.error('--from-receipt requires an explicit lane to avoid overwriting independent long-session results')
        data,source_gaps,consumed=independent_source(args.from_receipt,args.lane,args.zip,args.raw_soak)
        tests,gaps=assess(data.get('measurements',[]),budgets,report_only_throttled=args.level<3)
    elif args.measurements.is_file():
        data=json.loads(args.measurements.read_text());tests,gaps=assess(data.get('measurements',[]),budgets,report_only_throttled=args.level<3)
        gaps+=freshness(data,ROOT,args.zip,require_zip=args.level>=2)
        if args.lane in ['all','performance']:gaps.append('Numbers-only measurements cannot qualify scoped performance; use a raw named-profile receipt with ownership evidence')
        # Every budget profile also needs unthrottled, 4x and 6x CPU runs.
        for profile in ['small-lan','large-lan','large-slow-nas']:
            for throttle in [1,4,6]:
                if not any(s.get('profile')==profile and s.get('cpuThrottle',1)==throttle for s in data.get('measurements',[])):gaps.append(f'{profile}: missing {throttle}x CPU run')
    else:data={};tests=[];gaps=['Performance measurement receipt missing; run real rig metrics before validating budgets.']
    selected_gaps=[]
    for lane,soak in [('leak',False),('soak',True)]:
        if soak and args.level<3 and args.lane=='all':continue
        if args.lane not in ['all','soak' if soak else 'leaks']:continue
        session_tests,session_gaps=assess_phases(data['phases'],budgets) if not soak and 'phases' in data else assess_long_sessions(data,budgets,soak)
        session_gaps+=source_gaps
        if data and not args.from_receipt:session_gaps+=freshness(data,ROOT,args.zip,require_zip=args.level>=2)
        write_receipt(output/f'{lane}-verification.json',{'budget_validation':True,'passed':not session_gaps,'tests':session_tests,'gaps':session_gaps,'manual_gaps':data.get('manual_gaps',[]),'consumed_inputs':consumed,'environments':data.get('environments',[])},archive=args.zip)
        selected_gaps+=session_gaps
    if args.lane in ['all','performance']:
        gaps+=source_gaps
        for profile in ['small-lan','large-lan','large-slow-nas']:
            for throttle in [1,4,6]:
                if not any(s.get('profile')==profile and s.get('cpuThrottle',1)==throttle for s in data.get('measurements',[])):gaps.append(f'{profile}: missing {throttle}x CPU run')
        write_receipt(output/'performance-verification.json',{'budget_validation':True,'passed':not gaps,'tests':tests,'performance':tests,'gaps':gaps,'consumed_inputs':consumed,'environments':data.get('environments',[]),'mobileScrollEvidence':data.get('mobileScrollEvidence')},archive=args.zip)
        selected_gaps+=gaps
    print('\n'.join(selected_gaps) if selected_gaps else 'All selected measured budgets met')
    return 1 if selected_gaps else 0


if __name__=='__main__':raise SystemExit(main())
