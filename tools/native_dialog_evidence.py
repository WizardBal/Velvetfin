"""Independently qualify the retained native playlist-dialog boundary."""
import hashlib,json,math
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from release_counts import required_servers
from release_evidence import confined
from corpus_evidence import FIXTURE_FILES,fixture_report_errors

CASE='VF-0325'
def _norm(value):return str(value or '').replace('-','').lower()
def _hash(value):return isinstance(value,str) and len(value)==64 and all(c in '0123456789abcdef' for c in value)

def record_gaps(raw,people,offline):
    errors=[]
    def need(ok,message):
        if not ok:errors.append(message)
    need(raw.get('schema_version')==1 and raw.get('passed') is True and raw.get('diagnosticSelection')==[CASE],'playlist-only execution missing')
    need(raw.get('requiredCases')==['VF-0383',CASE] and len(raw.get('results',[]))==1 and raw['results'][0].get('id')==CASE,'required playlist case missing or duplicated')
    if errors:return errors
    row=raw['results'][0];obs=row.get('playlistObservation') or {};bootstrap=(row.get('setup') or {}).get('bootstrap') or {}
    user=((people.get('users') or {}).get('adult-new') or {}).get('Id');actor=_norm(user)
    native=bootstrap.get('nativeIdentity') or {}
    need(bool(actor) and bootstrap.get('verified') is True and _norm(bootstrap.get('userId'))==actor and _norm(native.get('uid'))==actor and native.get('serverId')==bootstrap.get('serverId') and bool(native.get('serverId')) and all(_norm(obs.get(key))==actor for key in ['actorBefore','actorAfterCancel','actorAfterBack']),'playlist native actor differs')
    start,end=obs.get('waitStart'),obs.get('waitEnd')
    need(obs.get('schema')=='native-playlist-observation/v1' and all(isinstance(x,(int,float)) and not isinstance(x,bool) and math.isfinite(x) for x in [start,end]) and end-start>=2000 and row.get('realDialogWaitMs')==end-start,'real monotonic wait absent or short')
    dialog=row.get('nativeDialog') or {}
    need(obs.get('visibleBefore') is True and obs.get('visibleAfterCancel') is False and isinstance(dialog.get('html'),str) and 'selectPlaylistToAddTo' in dialog['html'],'dialog visibility transition missing')
    before=obs.get('urlBefore');cancel=obs.get('urlAfterCancel');back=obs.get('urlAfterBack');after=row.get('afterBack') or {}
    need(isinstance(before,str) and isinstance(back,str) and before==row.get('feedUrl')==dialog.get('url')==dialog.get('afterWaitUrl') and cancel==before==row.get('afterCancelUrl') and back==after.get('url') and 'mq' in parse_qs(urlsplit(before).fragment.partition('?')[2]) and 'mq' not in parse_qs(urlsplit(back).fragment.partition('?')[2]),'feed/cancel/Back URLs do not establish return Home')
    need(after.get('feeds')==0 and after.get('roots')==1 and after.get('heroes')==1,'Back did not restore one Home')
    need(row.get('passed') is True and row.get('classification')=='actual-native-browser-pass' and set(row.get('assertions',[]))=={'visible','requests','state','console'},'case outcome incomplete')
    need(row.get('serverBefore')==row.get('serverAfter') and bool(row.get('serverBefore')),'server snapshots differ or are absent')
    need(row.get('setupUnexpected')==[] and row.get('unexpectedConsole')==[] and row.get('unhandled')==[],'unwaived diagnostics')
    for key in ['exceptions','badResponses']:
        need((row.get('raw') or {}).get(key)==[],'raw '+key+' missing or nonempty')
    trace=row.get('raw') or {};console=trace.get('console');sockets=trace.get('sockets')
    need(isinstance(console,list) and all(isinstance(item,dict) and isinstance(item.get('type'),str) and (item['type'].lower() not in ('warning','error') or item['type'].lower()=='warning' and item.get('text')=='Service Worker registration blocked by Playwright' and item.get('url') in ('','debugger eval code','web-inspector://bootstrap.js')) for item in console),'raw console warnings/errors remain')
    need(isinstance(sockets,list) and all(isinstance(item,dict) and item.get('errors')==[] for item in sockets),'raw socket diagnostics missing or nonempty')
    requests=trace.get('requests');need(isinstance(requests,list) and bool(requests),'raw browser requests missing')
    if isinstance(requests,list):
        for request in requests:
            if not isinstance(request,dict) or not isinstance(request.get('url'),str):errors.append('malformed raw browser request');continue
            query=parse_qs(urlsplit(request['url']).query)
            if any(_norm(value)!=actor for key,values in query.items() if key.lower()=='userid' for value in values):errors.append('request selected another actor')
            if request.get('method')!='GET' and ('/Playlists' in urlsplit(request['url']).path or '/DisplayPreferences/velvetfin' in urlsplit(request['url']).path):errors.append('playlist flow changed server state')
    need(not raw.get('watchdog') and raw.get('cleanup',{}).get('ownedBrowserClosed') is True,'owned browser cleanup failed')
    process=raw.get('browserProcess') or {};cleanup=raw.get('cleanup') or {};pid=process.get('pid')
    identities=[v for v in (offline.get('processIdentities') or {}).values() if isinstance(v,dict) and v.get('pid')==pid]
    birth=None
    if len(identities)==1:
        try:birth=(int(identities[0]['creationFileTimeMicroseconds'])-11644473600000000)/1000
        except (KeyError,ValueError,TypeError):pass
    started,launched=process.get('launchStartedAt'),process.get('launchedAt')
    need(type(pid) is int and pid>0 and cleanup.get('pid')==pid and (type(cleanup.get('exitCode')) is int or isinstance(cleanup.get('signalCode'),str)) and len(identities)==1 and identities[0].get('source')=='observed-descendant' and isinstance(started,(int,float)) and isinstance(launched,(int,float)) and birth is not None and started-2000<=birth<=launched+2000,'browser exact-birth/exit proof missing')
    return errors

def native_dialog_gaps(root:Path,proof:dict,expected:dict):
    errors=[];seen=set();required=set(required_servers())
    for test in proof.get('tests',[]):
        try:
            refs=test['native_dialog_evidence'];loaded={};paths={}
            for kind in ['summary','offline','people','receipt','log','execution','identityImports',*[x for x in FIXTURE_FILES if x in refs]]:
                ref=refs[kind];path=confined(root,ref['path']);rel=path.relative_to(root).as_posix()
                if proof.get('consumed_inputs',{}).get(rel)!=ref['sha256'] or hashlib.sha256(path.read_bytes()).hexdigest()!=ref['sha256']:raise ValueError('unbound native-dialog '+kind)
                paths[kind]=path;loaded[kind]=path.read_text(encoding='utf-8') if kind=='log' else json.loads(path.read_text(encoding='utf-8-sig'))
            directory=paths['summary'].parent
            if not directory.is_relative_to((root/'.test-results/rig-receipts').resolve()) or paths['receipt']!=directory/'journeys/native-dialog-receipt.json' or paths['offline']!=directory/'offline-receipt.json' or paths['people']!=directory/'people.json' or paths['log']!=directory/'journey-run.log' or paths['identityImports']!=directory/'journeys/native-dialog-identity-imports.json':raise ValueError('native-dialog artifacts cross runs')
            summary=loaded['summary'];minor='.'.join(str(summary['runtimeVersion']).split('.')[:2]);raw=loaded['receipt'];offline=loaded['offline'];locked=raw.get('lockedInputs') or {}
            if minor not in required or minor in seen:raise ValueError('duplicate or unsupported native-dialog runtime')
            seen.add(minor)
            if summary.get('releaseEligible') is not True or summary.get('journeysExitCode')!=0 or summary.get('pluginZipSha256')!=expected['zipSha256'] or summary.get('pluginDllSha256')!=expected['dllSha256'] or any(summary.get('identity',{}).get(k)!=expected[k] or locked.get('identity',{}).get(k)!=expected[k] for k in ['version','sourceSha256','dllSha256','zipSha256']):raise ValueError('candidate identity differs')
            if raw.get('identityAfter')!=locked or raw.get('environment')!={'engine':'chromium','layout':'desktop','runtimeVersion':summary['runtimeVersion']}:raise ValueError('candidate or browser environment changed')
            execution=loaded['execution']
            if execution.get('passed') is not True or Path(execution.get('receiptDirectory','')).resolve()!=directory or any(execution.get('identity',{}).get(k)!=expected[k] for k in ['version','sourceSha256','dllSha256','zipSha256']) or offline.get('passed') is not True or not offline.get('sampleCount') or offline.get('externalConnections')!=[] or offline.get('failure'):raise ValueError('execution/offline proof failed')
            from server_log_evidence import bound_errors
            issues=bound_errors(summary,directory,root,proof.get('consumed_inputs',{}))+fixture_report_errors(summary,loaded,refs)+record_gaps(raw,loaded['people'],offline)
            for source in locked.get('sources',[]):
                source_path=Path(source['path']).resolve();rel=source_path.relative_to(root).as_posix()
                if not source_path.is_relative_to((root/'.test-results/rig-inputs').resolve()) or proof.get('consumed_inputs',{}).get(rel)!=source['sha256'] or execution.get('consumed_inputs',{}).get(rel)!=source['sha256'] or hashlib.sha256(source_path.read_bytes()).hexdigest()!=source['sha256']:issues.append('unbound native-dialog source')
            manifest=loaded['identityImports'];bundle=Path(manifest.get('bundle','')).resolve()
            if manifest.get('schema')!='frozen-python-imports/v1' or Path(manifest.get('workspaceRoot','')).resolve()!=root or bundle.parent!=(root/'.test-results/rig-inputs').resolve() or manifest.get('liveWorkspaceImports')!=[]:raise ValueError('frozen identity import proof missing')
            collector_rel=(bundle/'tools/release_evidence.py').relative_to(root).as_posix();script_rel=(bundle/'tools/perf/instrumentation_ownership.py').relative_to(root).as_posix()
            if collector_rel not in manifest.get('imports',{}) or set(manifest.get('executedScripts',{}))!={script_rel}:raise ValueError('identity imports incomplete or paths differ')
            for mapping in [manifest.get('imports',{}),manifest.get('executedScripts',{})]:
                for rel,digest in mapping.items():
                    source_path=confined(root,rel)
                    if not source_path.is_relative_to(bundle/'tools') or source_path.relative_to(root).as_posix()!=rel or source_path.suffix!='.py' or execution.get('consumed_inputs',{}).get(rel)!=digest or proof.get('consumed_inputs',{}).get(rel)!=digest or hashlib.sha256(source_path.read_bytes()).hexdigest()!=digest:issues.append('unbound frozen identity import')
            dependency=bundle/'tools/unit-inputs.json';dependency_rel=dependency.relative_to(root).as_posix();dependency_hash=hashlib.sha256(dependency.read_bytes()).hexdigest()
            if execution.get('consumed_inputs',{}).get(dependency_rel)!=dependency_hash or proof.get('consumed_inputs',{}).get(dependency_rel)!=dependency_hash or not any(Path(row.get('path','')).resolve()==dependency and row.get('sha256')==dependency_hash for row in locked.get('sources',[])):issues.append('unbound frozen identity unit manifest')
            required_sources={'native-dialog-cli.js','native-dialog-boundaries.js','native-session.js','playwright.js','run.js','metrics.js','native-warning-allowlist.json','release_evidence.py','instrumentation_ownership.py'}
            names={Path(row.get('path','')).name for row in locked.get('sources',[])}
            if not required_sources.issubset(names) or not _hash(locked.get('productionJsSha256')):issues.append('source identity missing')
            rules=[row for row in locked.get('sources',[]) if Path(row.get('path','')).name=='native-warning-allowlist.json']
            if len(rules)!=1 or not any(rule.get('message')=='^Service Worker registration blocked by Playwright$' and rule.get('source')==r'^(?:|debugger eval code|web-inspector://bootstrap\.js)$' and not rule.get('during') for rule in json.loads(Path(rules[0]['path']).read_text(encoding='utf-8'))):issues.append('native warning rule missing')
            parsed=raw['results'][0].get('actualParsedPlugin') or []
            if not parsed or any(x.get('sha256')!=locked.get('productionJsSha256') for x in parsed):issues.append('parsed plugin source differs')
            if test.get('behaviours')!=[CASE] or test.get('passed') is not True:issues.append('playlist case not qualified')
            events=[]
            for line in loaded['log'].splitlines():
                try:event=json.loads(line)
                except ValueError:continue
                if isinstance(event,dict) and event.get('id')==CASE and 'passed' in event:events.append(event)
            if len(events)!=1 or events[0].get('passed') is not True:issues.append('completed native playlist log missing')
            if issues:raise ValueError('; '.join(issues))
        except (OSError,ValueError,KeyError,TypeError,AttributeError,IndexError) as error:errors.append(str(error))
    if required-seen:errors.append('missing native-dialog runtimes: '+', '.join(sorted(required-seen)))
    return errors
