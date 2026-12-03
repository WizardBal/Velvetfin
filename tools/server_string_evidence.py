"""Independently qualify B.5 HTTP DTO boundary cases; never claim database writes."""
from copy import deepcopy
from datetime import datetime
import hashlib,json,math,re
from pathlib import Path
from urllib.parse import urlsplit
from release_evidence import confined
from release_counts import required_servers
from journey_evidence import known_warning
from server_log_evidence import bound_errors
from corpus_evidence import setup_errors,fixture_report_errors,FIXTURE_FILES

FAMILIES=('names','overviews','genres','studios','tags','collection-names','library-names','usernames','person-names')
VALUES=('', 'x', 'Z'*300, '   ', 'مرحبا بالعالم', 'mixed RTL שלום', 'Family 👨‍👩‍👧‍👦 👍🏽', 'e\u0301', 'join\u200der', '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" onload="window.__velvetfinXss=true">', '</style><style>body{display:none}</style>', 'http://example.invalid/fixture', 'W'*400)
CASES=tuple(f'{family}/{index:02}' for family in FAMILIES for index in range(13))
# Traceability only; no passing credit exists until all468 runtime/case pairs qualify.
# proves: VF-0449, VF-0450, VF-0451, VF-0452, VF-0453, VF-0454, VF-0455, VF-0456, VF-0457
VALUE_BEHAVIOUR=(0,1,2,3,4,4,5,5,6,7,8,None,9)
BEHAVIOURS={f'{family}/{index:02}':f'VF-{449+family_index if index==11 else 60+10*family_index+VALUE_BEHAVIOUR[index]:04}' for family_index,family in enumerate(FAMILIES) for index in range(13)}
NATIVE={'studios','tags','collection-names','usernames','person-names'}
# Independently stated target paths. A registry label or a query match is not proof.
TARGETS={
 'names':[(('Items','*','Name'),'Items',False),(('Name',),'UserItem',False),(('Items','*','SeriesName'),'Items',False)],
 'overviews':[(('Items','*','Overview'),'Items',False),(('Overview',),'UserItem',False)],
 'genres':[(('Items','*','Genres'),'Items',True),(('Items','*','Name'),'Genres',False),(('Genres',),'UserItem',True)],
 'studios':[(('Items','*','Studios','*','Name'),'Items',False),(('Studios','*','Name'),'UserItem',False)],
 'tags':[(('Items','*','Tags'),'Items',True),(('Tags',),'UserItem',True)],
 'collection-names':[(('Items','*','Name'),'Items',False),(('Name',),'UserItem',False)],
 'library-names':[(('Items','*','Name'),'UserViews',False)],
 'usernames':[(('Name',),'User',False),(('Name',),'Users/Me',False)],
 'person-names':[(('People','*','Name'),'UserItem',False),(('Items','*','People','*','Name'),'Items',False)]}
FROZEN_INPUTS=('tools/rig/rig.py','tools/rig/run_matrix.py','tools/rig/execute_worker.py','tools/rig/frozen_python.py','tools/rig/offline_providers.py','tools/rig/offline_webroot.py','tools/rig/server_log.py','tools/rig/native_logging.py','tools/rig/runtime-registry.json','tools/release_evidence.py','tools/unit-inputs.json','tools/test-deps/package.json','tools/test-deps/package-lock.json','plugin/tools/rig/e2e/native-warning-allowlist.json',*[f'plugin/tools/rig/e2e/{name}.js' for name in ['server-string-cli','server-string-browser','server-string-corpus','server-string-proof','server-string-geometry','server-string-customize-observer','native-session','native-body','native-no-content-observer','playwright','run','metrics','cdp']])


def sha(data):return hashlib.sha256(data).hexdigest()
def finite(value):return type(value) in (int,float) and math.isfinite(value)
def digest(value):return isinstance(value,str) and re.fullmatch('[a-f0-9]{64}',value) is not None
def need(condition,message):
    if not condition:raise ValueError(message)
def unique_object(pairs):
    result={}
    for key,value in pairs:
        need(key not in result,'Duplicate JSON key in actual input');result[key]=value
    return result
def decode(data):return json.loads(data,object_pairs_hook=unique_object,parse_constant=lambda value:need(False,'Nonfinite literal in actual native JSON'))
def json_bytes(value):return json.dumps(value,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode('utf-8')
def epoch(value):
    value=datetime.fromisoformat(value.replace('Z','+00:00'));need(value.tzinfo is not None,'Actual case time lacks UTC offset');return value.timestamp()*1000
def owned(url,base):
    first,second=urlsplit(url),urlsplit(base);prefix=second.path.rstrip('/')
    return first.scheme in ['http','https'] and first.hostname=='127.0.0.1' and (first.scheme,first.hostname,first.port)==(second.scheme,second.hostname,second.port) and (not prefix or first.path==prefix or first.path.startswith(prefix+'/')) and not first.username and not first.password
def bound_read(path,root,inputs):
    path=Path(path).resolve();relative=path.relative_to(root).as_posix();data=path.read_bytes();need(inputs.get(relative)==sha(data),'Actual B5 bytes missing, changed or unbound: '+relative);return data
def artifact(directory,name,root,inputs):
    need(isinstance(name,str) and Path(name).name==name and name not in ['.','..'],'B5 body must be an actual direct child file')
    path=(directory/name).resolve();need(path.parent==directory.resolve(),'B5 body escaped its actual run');return bound_read(path,root,inputs)


def frozen_python_bundle(execution,execution_path,root,inputs):
    """Bind the native bootstrap and worker's actual Python import closures."""
    root=Path(root).resolve();command=execution['command']
    need(isinstance(command,list) and len(command)>=10 and all(isinstance(value,str) for value in command),'Actual frozen Python command missing or malformed')
    need(command[1]=='-u' and command[3]=='--bundle' and command[5]=='--script' and command[7]=='--imports-output' and command[9]=='--','Actual frozen Python bootstrap arguments differ')
    bundle=Path(command[4]).resolve();need(bundle.parent==root/'.test-results/rig-inputs','Native B5 producer was not an owned frozen rig bundle')
    need(Path(command[2]).resolve()==bundle/'tools/rig/frozen_python.py' and Path(command[6]).resolve()==bundle/'tools/rig/rig.py','Actual frozen Python wrapper or rig script differs')
    imports_path=Path(command[8]).resolve();need(imports_path==Path(execution_path).resolve().parent/'native-python-imports.json','Actual native Python import output belongs to a different execution')
    need(execution.get('pythonIsolationErrors')==[],'Actual frozen Python isolation failed or is missing')
    consumed=execution['consumed_inputs'];need(isinstance(consumed,dict) and consumed,'Frozen native B5 consumed inputs missing')
    unit_manifest=bundle/'tools/unit-inputs.json';manifest_data=bound_read(unit_manifest,root,inputs)
    need(consumed.get(unit_manifest.relative_to(root).as_posix())==sha(manifest_data),'Actual frozen Python unit manifest was not consumed by this execution')
    data=bound_read(imports_path,root,inputs);relative=imports_path.relative_to(root).as_posix()
    need(consumed.get(relative)==sha(data),'Actual native Python import proof was not consumed by this execution')
    need(decode(data)==execution['nativePythonImports'],'Actual native Python import proof differs from retained bytes')
    for key,script,required in [('nativePythonImports','tools/rig/rig.py',('tools/rig/frozen_python.py','tools/release_evidence.py')),('workerPythonImports','tools/rig/execute_worker.py',('tools/rig/frozen_python.py','tools/rig/execute_worker.py','tools/rig/run_matrix.py','tools/release_evidence.py'))]:
        proof=execution[key];need(isinstance(proof,dict) and proof.get('schema')=='frozen-python-imports/v1','Actual frozen Python import schema differs')
        need(Path(proof['workspaceRoot']).resolve()==root and Path(proof['bundle']).resolve()==bundle,'Actual frozen Python workspace or bundle differs')
        need(proof.get('liveWorkspaceImports')==[],'Actual frozen Python loaded live workspace modules')
        imported=proof['imports'];scripts=proof['executedScripts'];need(isinstance(imported,dict) and isinstance(scripts,dict),'Actual frozen Python imports/scripts missing')
        script_path=(bundle/script).relative_to(root).as_posix()
        need(set(scripts)=={script_path},'Actual frozen Python executed script differs')
        need(all((bundle/name).relative_to(root).as_posix() in imported for name in required),'Actual frozen Python import closure is incomplete')
        for mapping in [imported,scripts]:
            for name,expected_hash in mapping.items():
                path=confined(root,name);need(path.is_relative_to(bundle/'tools') and path.suffix=='.py' and path.relative_to(root).as_posix()==name,'Actual frozen Python import escaped its retained bundle')
                need(digest(expected_hash) and consumed.get(name)==expected_hash and sha(bound_read(path,root,inputs))==expected_hash,'Actual frozen Python import was changed or not consumed')
    return bundle


def consumer_errors(view,value,original,selector):
    issues=[]
    if not isinstance(view,dict):return ['Actual rendered literal consumer missing']
    try:
        need(view['xss'] is False and view['unsafeDescendants']==0 and view['unhandled']==[],'Actual consumer contains executable markup or unhandled rejection')
        body=view['body'];need(body['display']!='none' and body['visibility']!='hidden' and finite(body['height']) and body['height']>0,'Actual consumer/CSS is hidden')
        viewport=view['viewport'];need(all(finite(viewport[key]) for key in ['width','scrollWidth','scrollX']) and viewport['width']>0 and viewport['scrollX']==0,'Actual viewport measurements missing or horizontally displaced')
        if value.strip():need(view['matched'] is True and type(view['matchCount']) is int and view['matchCount']>0 and view['texts'] and all(text==value for text in view['texts']),'Literal text does not equal the exact adversarial string')
        else:
            empty=view.get('emptyOutcome')
            literal=view.get('matched') is True and view.get('texts') and all(text==value for text in view['texts'])
            omitted=isinstance(empty,dict) and empty.get('kind')=='specific native/owned label omitted after changed DTO' and empty.get('containerPresent') is True and empty.get('fieldSelector')==selector and empty.get('originalLabelCount')==0
            need((literal or omitted) and view.get('oldLabelCount')==0,'Empty string lacks its exact real container/old-label removal observation')
        need(view.get('containerPresent') is True,'Declared real consumer container missing')
    except (KeyError,TypeError,ValueError) as error:issues.append(str(error))
    return issues


def label_okay(label,width):
    box=label.get('clipping',{}).get('box') if label.get('clipping') else label['box']
    if not all(finite(box[key]) for key in ['left','right','width']) or box['width']<=0 or box['left']< -2 or box['right']>width+2:return False
    if label.get('clipping'):return label['clipping'].get('textOverflow')=='ellipsis' and label['clipping'].get('overflowX') in ['hidden','clip']
    return label['scrollWidth']<=label['clientWidth']+2 or label.get('input') is True or label.get('textOverflow')=='ellipsis' and label.get('overflowX') in ['hidden','clip']


def transport_errors(raw,base):
    """Only a separately observed successful native no-content ACK can qualify.

    This never permits a console error, failed HTTP response, exception or
    rejected promise. It rechecks the actual unsliced transport identities.
    """
    try:
        failures=raw['failedRequests'];need(isinstance(failures,list),'Actual failed-request array missing');used=set()
        endpoint=urlsplit(base).path.rstrip('/')+'/Sessions/Capabilities/Full'
        for failure in failures:
            need(failure.get('error')=='net::ERR_ABORTED' and failure.get('method')=='POST' and owned(failure['url'],base) and urlsplit(failure['url']).path==endpoint,'Unwaived actual failed browser request')
            requests=[row for row in raw['requests'] if row.get('nativeRequestGuid')==failure.get('nativeRequestGuid') and row.get('nativeResponseGuid')==failure.get('nativeResponseGuid') and row.get('nativeRequestGuid') and row.get('nativeResponseGuid') and row.get('url')==failure['url'] and row.get('method')=='POST' and row.get('status')==204]
            need(len(requests)==1,'Native no-content ACK lacks its unique actual successful response');request=requests[0];identity=(request['nativeRequestGuid'],request['nativeResponseGuid']);need(identity not in used,'Native no-content ACK transport reused');used.add(identity)
            need(request.get('transportFailure')=='net::ERR_ABORTED' and not request.get('transportFinishedAt') and finite(request['responseObservedAt']) and finite(request['transportFailedAt']) and request['responseObservedAt']<=request['transportFailedAt'],'Native transport failure did not follow an actual successful204 response')
            stack=request.get('initiatorStack','');need('/web/node_modules.jellyfin-apiclient.bundle.js' in stack and '/web/main.jellyfin.bundle.js' in stack and not re.search('/velvetfin/',stack,re.I),'No-content ACK has no native-only initiating call stack')
            observations=[row for row in raw['native204Observations'] if row.get('kind')=='native-successful-204-no-content' and row.get('url')==failure['url'] and row.get('method')=='POST' and row.get('status')==204 and finite(row.get('startedAt')) and finite(row.get('fulfilledAt')) and abs(row['startedAt']-request['at'])<=100 and abs(row['fulfilledAt']-request['responseObservedAt'])<=100]
            need(len(observations)==1,'No-content ACK lacks one independent native response observation');observation=observations[0]
            clone=observation.get('testClone',{});empty=observation.get('bodyIsNull') is True or clone.get('complete') is True and clone.get('bytes')==0 and clone.get('sha256')==sha(b'') and observation.get('originalBodyUsedAfterClone') is False and not observation.get('cloneError')
            need(empty and observation.get('bodyUsed') is False and observation.get('nativeUIBodyReadClaimed') is False,'Native204 was not independently observed as an unread successful no-content ACK')
        return []
    except (KeyError,TypeError,ValueError) as error:return [str(error)]


def geometry_errors(record,family,value):
    try:
        view=record['visible'];width=view['viewport']['width'];overflow=view['viewport']['scrollWidth']>width+2
        if family in NATIVE:
            baseline=record['originalGeometry'];need(isinstance(baseline.get('rows'),list) and baseline['viewport']['width']==width,'Original native geometry missing')
            if value.strip():
                geometry=record['literalGeometry'];need(geometry.get('errors')==[] and geometry['labels'] and all(label_okay(label,width) for label in geometry['labels']),'Actual literal label is outside viewport or clipped without explicit ellipsis')
        if overflow or record.get('nativeScrollerGeometry') is not None:
            need(family in NATIVE,'Owned string produced horizontal page overflow');g=record['nativeScrollerGeometry'];before,after=g['before'],g['changed'];probe=g['pageScroll']
            need(before==record['originalGeometry'] and g['errors']==[] and after['viewport']['width']==width and abs(after['viewport']['scrollWidth']-before['viewport']['scrollWidth'])<=2,'Native text changed original page width')
            need(probe['attempted']['x']==0 and probe['restored']==probe['before'],'Actual native page scroll was possible or not restored')
            for index in {row['scroller'] for row in after['wide']}:
                need(type(index) is int and index>=0,'Wide content outside actual native scroller');row,old=after['rows'][index],before['rows'][index]
                need(row['id']==old['id'] and row['cardCount']==old['cardCount'] and row['overflowX'] in ['hidden','clip','auto','scroll'] and row['box']['left']>=-2 and row['box']['right']<=width+2 and abs(row['box']['width']-old['box']['width'])<=2,'Native scroller clipping or card identity changed')
                proofs=[value for value in g['navigation'] if value['index']==index];need(len(proofs)==1,'Native scroller navigation missing or ambiguous');p=proofs[0]
                need(p['exposed'] is True and p['restored'] is True and p['cardId']==p['afterCardId'] and p['beforeTransform']!=p['afterTransform'] and p['beforeTransform']==p['restoredTransform'],'Actual native controls did not expose and restore the same offscreen card')
        return []
    except (KeyError,IndexError,TypeError,ValueError) as error:return [str(error)]


def delivery_errors(record,directory,root,inputs,base):
    try:
        family,index=record['id'].split('/');index=int(index);selected=record['precondition']['selectedId'];value=VALUES[index];deliveries=record['deliveries'];responses=record['browserResponses']
        need(deliveries and responses,'Actual native HTTP delivery/body observations missing');ids=set();matched=0;source_bound=False
        for d in deliveries:
            mutation=d['mutation'];target_index=mutation['targetIndex'];need(type(target_index) is int and 0<=target_index<len(TARGETS[family]),'Unregistered actual DTO target')
            target,endpoint,array=TARGETS[family][target_index];wanted=[value] if array else value
            need(d['caseId']==record['id'] and owned(d['url'],base) and d['method']=='GET' and d['status']==200 and finite(d['at']) and finite(d['fulfilledAt']) and d['at']<=d['fulfilledAt'],'Actual HTTP mutation route/status/timing invalid')
            need(d['mutationId'] not in ids,'Duplicate actual mutation identity');ids.add(d['mutationId'])
            need(mutation['field']==family.replace('-',' ') and mutation['valueIndex']==index and mutation['endpoint']==endpoint and mutation['allRegisteredTargets'] is False and mutation['selectedIds']==[selected] and mutation['valueShape']==('string-array' if array else 'string'),'DTO mutation does not identify the exact case and owned ID')
            upstream=artifact(directory,d['upstreamBody'],root,inputs);changed=artifact(directory,d['mutatedBody'],root,inputs)
            need(d['upstreamSha256']==sha(upstream) and d['mutatedSha256']==sha(changed) and d['upstreamBytes']==len(upstream) and d['mutatedBytes']==len(changed) and mutation['outputSha256']==sha(changed),'Actual upstream/mutated native bytes differ')
            original=decode(upstream);actual=decode(changed);expected=deepcopy(original);paths=mutation['changedPaths'];need(type(mutation['changedCount']) is int and mutation['changedCount']>0 and mutation['changedCount']==len(paths),'Actual DTO mutation was empty or miscounted');changed_paths=set()
            for delta in paths:
                path=delta['path'];need(len(path)==len(target) and all(type(path[i]) is int and path[i]>=0 if segment=='*' else path[i]==segment for i,segment in enumerate(target)),'Actual delta is outside registered server field');need(tuple(path) not in changed_paths,'Duplicate DTO changed path');changed_paths.add(tuple(path));node=expected;trail=[];kind=None
                for segment in path[:-1]:
                    if isinstance(node,dict):
                        if isinstance(node.get('Id'),str):trail.append(node['Id'])
                        kind=node.get('Type',kind)
                    node=node[segment]
                if isinstance(node,dict):
                    if isinstance(node.get('Id'),str):trail.append(node['Id'])
                    kind=node.get('Type',kind)
                need(selected in trail and delta['identityTrail']==trail and delta['dtoType']==kind,'Actual native DTO field does not belong to selected entity')
                if family=='collection-names':need(kind=='BoxSet','Collection-name case mutated a noncollection DTO')
                need(node[path[-1]]==delta['before'] and delta['before']!=wanted and delta['after']==wanted,'Actual DTO did not change from its upstream field to the requested literal');node[path[-1]]=wanted
                source_bound=source_bound or delta['before']==record['precondition']['originalFieldValue'] or isinstance(delta['before'],list) and record['precondition']['originalFieldValue'] in delta['before']
            need(expected==actual,'Actual delivered DTO has undeclared changes outside selected field')
            for response in [row for row in responses if row.get('mutationId')==d['mutationId']]:
                native=response['nativeBody'];headers=response['nativeHeaders'];body=artifact(directory,response['bodyFile'],root,inputs)
                need(response['caseId']==record['id'] and response['url']==d['url'] and response['method']=='GET' and response['status']==200 and not response.get('bodyError') and response['sha256']==sha(changed)==response['digestHeader'] and body==changed and response['bytes']==len(body),'Original browser response bytes do not equal actual delivered mutation')
                need(finite(response['at']) and d['at']<=response['at']<=d['fulfilledAt']+20000,'Original browser response is outside actual delivery interval')
                need(native['readBy']=='direct native CDP Network.getResponseBody; no HTTP refetch' and all(native[key] is True for key in ['complete','durableMessages','noRefetch']) and native['requestId'] and native['loaderId']==native['requestLoaderId'] and native['loaderId'],'Actual original native body provenance missing')
                need(all(finite(native[key]) for key in ['responseTimestamp','loadingFinishedTimestamp','startedAt','finishedAt']) and native['startedAt']<=native['finishedAt'],'Native body completion timing missing')
                need(headers['x-velvetfin-b5-case']==record['id'] and headers['x-velvetfin-b5-mutation']==d['mutationId'] and headers['x-velvetfin-b5-body-sha256']==sha(body),'Original native mutation headers differ')
                requests=[row for row in record['raw']['requests'] if row.get('nativeRequestGuid')==native['playwrightRequestGuid'] and row.get('nativeResponseGuid')==native['playwrightResponseGuid'] and row.get('url')==response['url'] and row.get('method')=='GET' and row.get('status')==200]
                need(len(requests)==1,'Original native body does not join one actual browser request/response');matched+=1
        need(matched>0,'No actual original browser body matches a changed native DTO')
        need(source_bound,'Actual mutated upstream DTO never contained the observed original field')
        need(all(row.get('mutationId') in ids for row in responses),'Browser mutation response has no actual upstream delivery')
        return []
    except (KeyError,IndexError,TypeError,ValueError,OSError,UnicodeError) as error:return [str(error)]


def record_errors(record,directory,root,inputs,base):
    issues=[]
    try:
        case=record['id'];need(case in CASES,'Unknown actual server string case');family,index=case.split('/');value=VALUES[int(index)]
        need(record['family']==family.replace('-',' ') and type(record['valueIndex']) is int and record['valueIndex']==int(index),'Wrong case family/value denominator')
        need(record.get('passed') is True and set(record['assertions'])=={'visible','requests','state','console'} and len(record['assertions'])==4,'Actual B5 case failed or assertion scopes missing')
        need(not any(record.get(key) for key in ['error','finalDiagnosticError','handlerErrors','restorationError','fixtureCleanupError','bodyObserverCloseError']),'Actual case retains a failed operation')
        need(record['xssEver'] is False and epoch(record['startedAt'])<epoch(record['finishedAt']),'Actual XSS sentinel or case chronology failed')
        p=record['precondition'];need(isinstance(p['originalFieldValue'],str) and p['originalFieldValue'].strip() and p['originalFieldValue']!=value and p['selectedId'] and p['surface'] and p['route'],'Actual original server field/surface missing')
        issues.extend(consumer_errors(record['originalConsumer'],p['originalFieldValue'],None,p['surface']));issues.extend(consumer_errors(record['visible'],value,p['originalFieldValue'],p['surface']));issues.extend(geometry_errors(record,family,value));issues.extend(delivery_errors(record,directory,root,inputs,base))
        auth=record['authentication'];setup=record['setup'];bootstrap=setup['bootstrap'];native=bootstrap['nativeIdentity']
        issues.extend(setup_errors(setup))
        need(auth['status']==200 and digest(auth['tokenSha256']) and setup['passed'] is True and setup['unexpected']==[] and bootstrap['verified'] is True and auth['userId']==bootstrap['userId']==native['uid']==native['userId'] and auth['serverId']==bootstrap['serverId']==native['serverId'],'Actual native setup identity differs from authenticated actor')
        for raw in [setup,record['raw']]:
            need(all(isinstance(raw.get(key),list) for key in ['requests','console','exceptions','badResponses','sockets']),'Unsliced setup/final native diagnostics missing')
            need(not raw['exceptions'] and not raw['badResponses'] and not any(row.get('errors') for row in raw['sockets']),'Unwaived native HTTP, exception or socket error')
            need(not any(row.get('type')=='error' or row.get('type')=='warning' and not known_warning(row) for row in raw['console']),'Unwaived native console diagnostic')
            need(not any(type(row.get('status')) is int and row['status']>=400 for row in raw['requests']),'Actual failed HTTP response remains in unsliced request trace')
            need(all(owned(row['url'],base) for row in raw['requests'] if urlsplit(row.get('url','')).scheme in ['http','https']),'Actual browser request escaped the owned offline origin')
        raw=record['raw'];need(raw['unhandledRejections']==[],'Native rejection remains blocking');issues.extend(transport_errors(raw,base))
        need(any(row.get('receivedFrames',0)>0 and not row.get('closedAt') and not row.get('errors') for row in raw['sockets']),'No actual live native session receiving frames')
        before,during,restored=[record['state'][key] for key in ['before','during','afterRestore']]
        need(record['restoration']['verified'] is True and before==restored,'Actual native records were not read back and restored exactly')
        for key in ['configuration','userName','userData','itemMetadata']:need(before[key]==during[key],'HTTP boundary injection changed persisted native '+key)
        prefs_before,prefs_during=before['preferences']['CustomPrefs'],during['preferences']['CustomPrefs'];need(all(prefs_before.get(key)==prefs_during.get(key) for key in set(prefs_before)|set(prefs_during) if key not in ['home','theme']),'Unrelated server preference changed')
        requests=record['serverRequests'];need(isinstance(requests,list) and requests,'Actual native state API trace missing')
        for request in requests:need(owned(request['url'],base) and request['status'] in [200,201,204] and finite(request['startedAt']) and finite(request['finishedAt']) and epoch(record['startedAt'])<=request['startedAt']<=request['finishedAt']<=epoch(record['finishedAt']) and digest(request['sha256']),'Actual state API operation failed or lacks bytes/timing')
        prefs=[row for row in requests if urlsplit(row['url']).path.endswith('/DisplayPreferences/velvetfin')];need(len([row for row in prefs if row['method']=='GET'])>=3 and len([row for row in prefs if row['method']=='POST'])>=2,'Actual before/during/restore preferences readback/save trace missing')
        writes=[row for row in prefs if row['method']=='POST'];first,last=writes[0],writes[-1]
        need(first['finishedAt']<=last['startedAt'] and last['requestBodySha256']==sha(json_bytes(before['preferences'])),'Exact original preference bytes were not submitted on restore')
        required_paths=['/DisplayPreferences/velvetfin','/Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration','/Users/'+auth['userId']]
        if p.get('itemId'):required_paths.append('/Users/'+auth['userId']+'/Items/'+p['itemId'])
        for path in required_paths:
            reads=[row for row in requests if row['method']=='GET' and urlsplit(row['url']).path.endswith(path)]
            need(any(row['finishedAt']<=first['startedAt'] for row in reads) and any(first['finishedAt']<=row['startedAt'] and row['finishedAt']<=last['startedAt'] for row in reads) and any(last['finishedAt']<=row['startedAt'] for row in reads),'Actual before/during/after-restore readback missing for '+path)
        if p.get('itemId'):need(before['itemMetadata']['Id']==p['itemId']==p['selectedId'],'Readback metadata belongs to a different native item')
        if family in NATIVE and family!='usernames':
            appearance=record['appearanceOpen'];need(appearance['transport']=='first actual trusted pointer click' and finite(appearance['before']) and finite(appearance['mountedAt']) and appearance['before']<=appearance['mountedAt'] and not appearance.get('firstFailure') and not appearance.get('secondDiagnostic'),'First actual Customize input failed or was replaced by diagnostic retry')
            trace=appearance['trace'];need(any(row.get('event',{}).get('type')=='click' and row['event'].get('isTrusted') is True for row in trace if row.get('event')) and any(len(row.get('panels',[]))==1 and not row['panels'][0].get('leaving') for row in trace),'Actual trusted click/mounted native appearance observation missing')
            need(record['nativeIdentity'] and all(row.get('connected') is True and row.get('same') is True for row in record['nativeIdentity']),'Original native consumer node was replaced')
            selector=record.get('appearanceConsumer',{}).get('surface',p['surface']);issues.extend(consumer_errors(record['afterAppearance'],value,p['originalFieldValue'],selector));need(record['afterAppearance']['viewport']['scrollWidth']<=record['afterAppearance']['viewport']['width']+2,'Native field caused page overflow after appearance')
        if family=='usernames':need(p['readOnlyEditor'] is True and record['nativeReadOnlyEditor']['literalValue']==value and record['nativeReadOnlyEditor']['submitted'] is False,'Actual native username editor literal observation missing')
        if family=='collection-names':
            fixture=record['fixture']['collection'];cleanup=record['fixture']['cleanup'];need(fixture['id']==p['selectedId'] and cleanup.get('deleteStatus') in [200,204] and all(cleanup.get(key) is True for key in ['verified','originalCollectionsPreserved','memberMetadataPreserved','memberMediaPreserved']),'Owned collection fixture cleanup failed')
            need(any(row['method']=='DELETE' and urlsplit(row['url']).path.endswith('/Items/'+fixture['id']) for row in requests),'Actual owned collection delete operation missing')
    except (KeyError,IndexError,TypeError,ValueError,OSError,AttributeError,UnicodeError) as error:issues.append(str(error))
    return issues


def gaps(root,proof,expected):
    """Full lane only: all117 unique cases on each required stable native runtime."""
    if not isinstance(proof,dict) or not isinstance(proof.get('tests'),list):return ['Actual B5 lane/test array missing or malformed']
    root=Path(root).resolve();issues=[];seen=set();required={(minor,case) for minor in required_servers() for case in CASES};cache={};objects={}
    for test in proof.get('tests',[]):
        try:
            refs=test['server_string_evidence'];loaded={};paths={};inputs=proof['consumed_inputs']
            for kind in ['summary','offline','receipt','record','execution']:
                reference=refs[kind];path=confined(root,reference['path']);object_key=(path,reference['sha256']);need(inputs.get(path.relative_to(root).as_posix())==reference['sha256'],'B5 reference not execution-bound')
                if object_key not in objects:
                    data=bound_read(path,root,inputs);need(sha(data)==reference['sha256'],'B5 reference differs from actual bytes');objects[object_key]=decode(data)
                loaded[kind]=objects[object_key];paths[kind]=path
            directory=paths['summary'].parent;need(directory.is_relative_to(root/'.test-results/rig-receipts') and paths['summary'].name=='run-summary.json' and paths['offline']==directory/'offline-receipt.json' and paths['receipt']==directory/'journeys/server-string-receipt.json','B5 artifacts belong to a different actual native run')
            summary=loaded['summary'];minor='.'.join(summary['runtimeVersion'].split('.')[:2]);case=loaded['record']['id'];key=(minor,case);need(key in required and key not in seen,'Unexpected or duplicate actual runtime/server-string case')
            need(test.get('caseId')==case and test.get('passed') is True and test.get('behaviours')==[BEHAVIOURS[case]],'Typed wrapper differs from actual server-string case or semantic behavior');need(paths['record']==directory/'journeys'/('server-string-'+case.replace('/','-')+'.json'),'B5 case record belongs to a different actual run')
            need(summary['healthy'] is True and summary['releaseEligible'] is True and all(summary['identity'].get(name)==expected[name] and expected[name] for name in ['version','sourceSha256','dllSha256','zipSha256']) and summary['pluginDllSha256']==expected['dllSha256'] and summary['pluginZipSha256']==expected['zipSha256'],'Actual installed native B5 source/DLL/sealed ZIP differs')
            cache_key=tuple((kind,str(paths[kind]),refs[kind]['sha256']) for kind in ['summary','offline','receipt','execution'])
            if cache_key not in cache:
                raw=loaded['receipt'];need(raw.get('schema_version')==1 and raw.get('passed') is True and raw.get('complete') is True and raw.get('diagnosticOnly') is False and raw.get('requiredCases')==117,'Diagnostic or incomplete server-string receipt cannot qualify full lane')
                ids=[row['id'] for row in raw['results']];need(len(ids)==len(set(ids))==117 and set(ids)==set(CASES),'Actual B5 raw corpus must contain every unique family/value once')
                need(raw['environment']['runtimeVersion']==summary['runtimeVersion'] and raw['environment']['engine']=='chromium' and raw['environment']['layout']=='desktop','Actual B5 native browser environment differs')
                offline=loaded['offline'];need(offline.get('passed') is True and type(offline.get('sampleCount')) is int and offline['sampleCount']>0 and offline.get('externalConnections')==[],'Actual B5 offline process/socket monitoring missing or failed')
                need(type(summary.get('pid')) is int and summary['pid'] in offline.get('ownedPids',[]),'Actual native server PID is absent from the owned offline process monitor')
                log_issues=bound_errors(summary,directory,root,inputs);need(not log_issues,'; '.join(log_issues))
                stdout=bound_read(directory/'stdout.log',root,inputs).decode('utf-8-sig');versions=re.findall(r'\bJellyfin version: (12\.\d+(?:\.\d+){0,2})\b',stdout)
                need(versions and {'.'.join(value.split('.')[:2]) for value in versions}=={minor},'Actual stopped native log runtime version differs from typed environment')
                need('Loaded assembly Jellyfin.Plugin.Velvetfin, Version='+expected['version'] in stdout,'Actual stopped native log never loaded the expected candidate assembly')
                fixtures={};fixture_refs={}
                for name in FIXTURE_FILES:
                    path=directory/name
                    if path.is_file():
                        data=bound_read(path,root,inputs);fixtures[name]=decode(data);fixture_refs[name]={'sha256':sha(data)}
                fixture_issues=fixture_report_errors(summary,fixtures,fixture_refs);need(not fixture_issues,'; '.join(fixture_issues))
                execution=loaded['execution'];need(execution.get('passed') is True and execution['exitCode']==0 and Path(execution['receiptDirectory']).resolve()==directory and all(execution['identity'].get(name)==expected[name] for name in ['version','sourceSha256','dllSha256','zipSha256']),'Actual frozen native B5 execution failed or differs from sealed candidate')
                bundle=frozen_python_bundle(execution,paths['execution'],root,inputs);command=execution['command'];at=command.index('--browser-entry',10);need(command.count('--browser-entry')==1 and command[at+1]=='server-string-cli.js','Actual native execution used a different browser producer')
                need(execution.get('consumed_inputs'),'Frozen native B5 consumed inputs missing')
                for name,expected_hash in execution['consumed_inputs'].items():need(sha(bound_read(confined(root,name),root,inputs))==expected_hash,'Actual frozen native execution input differs')
                for name in FROZEN_INPUTS:
                    path=bundle/name;data=bound_read(path,root,inputs);need(execution['consumed_inputs'].get(path.relative_to(root).as_posix())==sha(data),'Actual frozen B5 producer input was not consumed by this execution')
                selection=bundle/'server-string-selection.json'
                if selection.exists():
                    value=decode(bound_read(selection,root,inputs));need(value.get('diagnosticOnly') is False and value.get('selectedCases')==[],'Actual native B5 selection was diagnostic or partial')
                cache[cache_key]=True
            matches=[row for row in loaded['receipt']['results'] if row['id']==case];need(len(matches)==1 and matches[0]==loaded['record'],'Individual B5 bytes differ from complete actual raw corpus')
            errors=record_errors(loaded['record'],directory/'journeys',root,inputs,'http://127.0.0.1:'+str(summary['port'])+summary.get('baseUrl','')+'/');need(not errors,'; '.join(errors));seen.add(key)
        except (KeyError,IndexError,TypeError,ValueError,OSError,AttributeError,UnicodeError) as error:issues.append(str(error))
    missing=required-seen
    for (path,expected_hash) in objects:
        try:need(sha(path.read_bytes())==expected_hash,'B5 input changed during qualification: '+str(path))
        except (ValueError,OSError) as error:issues.append(str(error))
    if missing:issues.append('Missing '+str(len(missing))+' distinct required runtime/server-string executions')
    return list(dict.fromkeys(issues))
