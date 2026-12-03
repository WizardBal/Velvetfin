"""Qualify the independent conflict and browser-clock lane from actual raw runs."""
import hashlib,json,math
from pathlib import Path
from release_evidence import confined
from release_counts import required_servers
from corpus_evidence import FIXTURE_FILES,fixture_report_errors

NAMES=['same-person-two-customize-contexts','admin-setting-and-other-person-home','native-and-velvetfin-favorite','clock-utc-minus12','clock-utc-plus14','clock-kathmandu','clock-lord-howe','clock-dst-transition','clock-new-year-midnight','clock-browser-ten-minutes-ahead']
IDS=[f'VF-{number:04}' for number in range(439,449)]
ASSERTIONS={'visible','requests','state','console'}
ZONES=['Etc/GMT+12','Pacific/Kiritimati','Asia/Kathmandu','Australia/Lord_Howe','America/New_York','Pacific/Kiritimati','UTC']
OFFSETS=[[720],[-840],[-345],[-630],[300,240],[-840,-840],[0]]

def record_gaps(record):
    errors=[];identifier=record.get('id')
    if identifier not in IDS:return ['Unexpected conflict/clock atomic identifier']
    index=IDS.index(identifier)
    if record.get('name')!=NAMES[index] or record.get('behaviorIds')!=[identifier] or record.get('passed') is not True or set(record.get('assertions',[]))!=ASSERTIONS:errors.append('Conflict/clock identity or four passing assertions missing')
    if not record.get('requests') or not record.get('observations'):errors.append('Actual browser request/visible observations missing')
    server=record.get('server') or {};restoration=record.get('restoration') or {}
    if not all(isinstance(server.get(phase),dict) and server[phase] for phase in ['before','after']):errors.append('Actual server record snapshots missing')
    if restoration.get('verified') is not True or restoration.get('configurationVerified') is not True:errors.append('Actual fixture records/configuration were not restored')
    if record.get('unexpected')!=[]:errors.append('Unexpected diagnostics remain or were not checked')
    for observed in [record,*record.get('setup',[])]:
        if any(not isinstance(observed.get(key),list) for key in ['console','exceptions','badResponses']) or observed.get('exceptions') or observed.get('badResponses') or any(entry.get('type')=='error' for entry in observed.get('console',[])):errors.append('Unwaived raw conflict/clock native error or missing trace')
    if index in [0,2]:
        rounds=record.get('rounds',[]);expected=[['A','B'],['B','A']] if index==0 else [['native','velvetfin'],['velvetfin','native']]
        if len(rounds)!=2 or [row.get('order') for row in rounds]!=expected:errors.append('Both actual conflict write orders are required')
        for row in rounds:
            if index==0:
                saves=row.get('saves',[])
                if len(saves)!=2 or not row.get('fresh'):errors.append('Actual saved records and fresh-context result missing')
                else:
                    look=json.loads(saves[-1].get('CustomPrefs',{}).get('look','null'))
                    if saves[-1].get('CustomPrefs',{}).get('hero')!=('latest' if row['order'][-1]=='A' else 'favorites') or not isinstance(look,dict) or look.get('accent')!='#2468ac':errors.append('Last explicit shared key or disjoint appearance merge failed')
            elif len(row.get('states',[]))!=2 or any(state.get('userData',{}).get('IsFavorite') is not value for state,value in zip(row.get('states',[]),[False,True])) or (row.get('native') or {}).get('favorite') is not True or row.get('velvetfin')!='true':errors.append('Actual native/Velvetfin favorite records and controls disagree')
    elif index==1:
        target=record.get('targetHeroCount');before=(server.get('before') or {}).get('configuration',{}).get('HeroCount');after=(server.get('after') or {}).get('configuration',{}).get('HeroCount')
        if type(target) is not int or target not in [1,2] or target==before or after!=target:errors.append('Actual admin setting did not change and persist')
        if any((server.get('before') or {}).get(key,{}).get('CustomPrefs')!=(server.get('after') or {}).get(key,{}).get('CustomPrefs') for key in ['preferences','otherPreferences']):errors.append('Admin setting changed personal records')
        observations=record.get('observations',[])
        if len(observations)<3 or len(observations[-1].get('afterDocumentedReload',{}).get('heroIds',[]))!=target:errors.append('Admin/other-home/reload observations missing or not updated')
    else:
        calendars=record.get('calendars',[]);clock=record.get('clock') or {};history=record.get('history') or {}
        if clock.get('zone')!=ZONES[index-3] or [calendar.get('offset') for calendar in calendars]!=OFFSETS[index-3]:errors.append('Actual browser timezone does not match its named profile')
        if not calendars or len(history.get('seeded',[]))!=5 or len(history.get('heroOrder',[]))!=6 or not record.get('historyCutoffs'):errors.append('Actual date/history query and rendered-order proof missing')
        years=record.get('renderedYears');items=record.get('yearItems')
        if not isinstance(years,list) or not isinstance(items,list) or len(years)!=6 or len(items)!=6 or any(not isinstance(row,dict) or not isinstance(row.get('id'),str) or type(row.get('productionYear')) is not int for row in items):errors.append('Actual rendered production years or independently fetched items missing')
        else:
            expected={row['id'].lower():str(row['productionYear']) for row in items}
            if len(expected)!=6 or any(not isinstance(row,dict) or not isinstance(row.get('id'),str) or row.get('text')!=expected.get(row['id'].lower()) for row in years) or {row.get('id','').lower() for row in years if isinstance(row,dict) and isinstance(row.get('id'),str)}!=set(expected):errors.append('Rendered production year differs from the actual server item')
        for calendar in calendars:
            proof=calendar.get('dateProof') or {}
            if any(proof.get(key) is not True for key in ['dateOnly','timeoutUnchanged','intervalUnchanged','rafUnchanged','performanceUnchanged']):errors.append('Wall-clock fixture changed a real scheduler or monotonic timer')
            if sum(request.get('status')==200 for request in calendar.get('requests',[]))<2:errors.append('Actual movie/episode calendar queries did not succeed')
            wall,native,shift=proof.get('wallNow'),proof.get('nativeNow'),clock.get('offset')
            if any(not isinstance(value,(int,float)) or isinstance(value,bool) or not math.isfinite(value) for value in [wall,native,shift]) or abs(wall-native-shift)>=20:errors.append('Actual Date-only wall-clock shift differs from its configured offset')
        if index in [7,8]:
            start,end=clock.get('realStartedAt'),clock.get('realFinishedAt')
            if any(not isinstance(value,(int,float)) or isinstance(value,bool) or not math.isfinite(value) for value in [start,end]) or end-start<30000 or len(calendars)!=2:errors.append('Real thirty-second calendar crossing missing')
            elif index==7 and [row.get('offset') for row in calendars]!=[300,240] or index==8 and [row.get('year') for row in calendars]!=[2026,2027]:errors.append('Actual DST/New Year boundary did not cross')
        if index==9 and clock.get('offset')!=600000:errors.append('Ten-minute browser clock offset missing')
    return errors

def conflict_gaps(root:Path,proof:dict,expected:dict):
    required={(minor,identifier) for minor in required_servers() for identifier in IDS};seen=set();errors=[];cache={}
    for test in proof.get('tests',[]):
        try:
            references=test['conflict_evidence'];loaded={};paths={}
            for kind in ['summary','offline','receipt','log',*[name for name in FIXTURE_FILES if name in references]]:
                reference=references[kind];path=confined(root,reference['path']);relative=path.relative_to(root).as_posix();wanted=reference['sha256']
                if not path.is_relative_to((root/'.test-results/rig-receipts').resolve()) or proof.get('consumed_inputs',{}).get(relative)!=wanted:raise ValueError('Conflict/clock artifact is not actual retained execution-bound input')
                if (relative,wanted) not in cache:
                    raw=path.read_bytes()
                    if hashlib.sha256(raw).hexdigest()!=wanted:raise ValueError('Conflict/clock raw bytes changed')
                    cache[(relative,wanted)]=raw.decode('utf-8') if kind=='log' else json.loads(raw)
                loaded[kind]=cache[(relative,wanted)];paths[kind]=path
            directory=paths['summary'].parent
            if paths['summary'].name!='run-summary.json' or paths['offline']!=directory/'offline-receipt.json' or paths['receipt']!=directory/'journeys/conflict-clock-receipt.json' or paths['log']!=directory/'journey-run.log':raise ValueError('Conflict/clock artifacts belong to different runtime executions')
            summary=loaded['summary'];minor='.'.join(str(summary['runtimeVersion']).split('.')[:2]);offline=loaded['offline'];raw=loaded['receipt']
            if any(paths[name]!=directory/name for name in FIXTURE_FILES if name in paths):raise ValueError('Fixture reports belong to a different actual conflict run')
            from server_log_evidence import bound_errors
            log_issues=bound_errors(summary,directory,root,proof.get('consumed_inputs',{}))
            if log_issues:raise ValueError('; '.join(log_issues))
            fixture_issues=fixture_report_errors(summary,loaded,references)
            if fixture_issues:raise ValueError('; '.join(fixture_issues))
            if summary.get('releaseEligible') is not True or summary.get('journeysExitCode')!=0 or any(summary.get('identity',{}).get(key)!=expected[key] for key in ['version','sourceSha256','dllSha256','zipSha256']) or summary.get('pluginDllSha256')!=expected['dllSha256'] or summary.get('pluginZipSha256')!=expected['zipSha256']:raise ValueError('Conflict/clock installed candidate or completed CLI identity differs')
            if offline.get('passed') is not True or type(offline.get('sampleCount')) is not int or offline['sampleCount']<1:raise ValueError('Actual conflict/clock offline monitoring missing')
            if raw.get('passed') is not True or raw.get('complete') is not True or raw.get('requiredCases')!=10 or len(raw.get('results',[]))!=10 or {row.get('id') for row in raw['results']}!=set(IDS):raise ValueError('Actual raw conflict/clock corpus is incomplete')
            identifiers=test['behaviours']
            if not isinstance(identifiers,list) or len(identifiers)!=1:raise ValueError('Exactly one conflict/clock atomic behavior is required')
            identifier=identifiers[0];key=(minor,identifier)
            if key not in required or key in seen:raise ValueError('Duplicate or unexpected runtime/conflict-clock case')
            seen.add(key);record=next(row for row in raw['results'] if row['id']==identifier);issues=record_gaps(record)
            if issues or test.get('passed') is not True:raise ValueError('; '.join(issues) or 'Conflict/clock outcome failed')
            lines=[]
            for line in loaded['log'].splitlines():
                try:value=json.loads(line)
                except ValueError:continue
                if isinstance(value,dict) and value.get('id')==identifier and 'passed' in value:lines.append(value)
            if len(lines)!=1 or lines[0].get('passed') is not True:raise ValueError('Actual completed CLI log does not confirm this atomic outcome')
        except (KeyError,ValueError,TypeError,AttributeError,OSError,StopIteration) as error:errors.append(str(error))
    if required-seen:errors.append(f'Missing {len(required-seen)} distinct required runtime/conflict-clock executions')
    return errors
