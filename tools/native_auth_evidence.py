"""Experimental independent native-auth evidence audit; never waives diagnostics."""
import base64, hashlib, json, math, re
from pathlib import Path
from urllib.parse import urlsplit,parse_qsl

PINS = {'sdk':'3099b14b90b3940b4917108b630adbe250fc29b4f2d19d6737f46487aaf941fe', 'axios':'d5af675fc6041e78db9918bd9464db7f4410fc51f484736a8bf296828920e34d', 'main':'5ddd1a9db7171efe85d499687015c9c9b3fe9cda5822b9e1ea83b3907a22477e'}
FILES = {'sdk':'node_modules.@jellyfin.sdk.bundle.js','axios':'node_modules.axios.bundle.js','main':'main.jellyfin.bundle.js'}
RUNTIME_REGISTRY = Path(__file__).resolve().with_name('rig') / 'runtime-registry.json'
LOGOUT_ASSET_KIND = 'velvetfin-logout'
LEGACY_APICLIENT_KIND = 'native:node_modules.jellyfin-apiclient.bundle.js'
LEGACY_APICLIENT_SHA256 = 'e1559b790ac04421e7ccb8e35d2476d8f144daf77c9aa5ddd241f59389bcd44b'
CONNECTING_CLOSE_KIND = 'seeded-native-connecting-close'
CONNECTING_LATE_UPGRADE_KIND = 'seeded-native-connecting-late-upgrade'
CONNECTING_CLOSE_MESSAGE = 'WebSocket is closed before the connection is established.'


def installed_logout_position(dll, source):
    if not dll or not dll.startswith(b'MZ') or dll.count(b'Velvetfin.velvetfin.js\0') != 1:
        return None
    if dll.count(len(source).to_bytes(4, 'little')+source) != 1:
        return None
    text=source.decode('utf8')
    matches=list(re.finditer(r'function wrapLogout\(\s*client\s*,\s*original\s*,\s*(?:owns|isCurrent)\s*,\s*reconcile\s*\)\s*\{', text))
    if len(matches) != 1:
        return None
    open_brace=matches[0].end()-1
    depth, quote, escape, end = 0, None, False, -1
    for idx in range(open_brace, len(text)):
        ch = text[idx]
        if escape: escape = False; continue
        if quote:
            if ch == '\\': escape = True
            elif ch == quote: quote = None
            continue
        if ch in ("'", '"'): quote = ch; continue
        if ch == '{': depth += 1
        elif ch == '}':
            depth -= 1
            if depth == 0: end = idx; break
    if end < 0:
        return None
    calls=list(re.finditer(r'return original\.apply\(\s*this\s*,\s*args\s*\)', text[open_brace+1:end]))
    if len(calls) != 1:
        return None
    pos = open_brace + 1 + calls[0].start() + len('return original.')
    prefix = re.split(r'\r?\n', text[:pos])
    return len(prefix) - 1, len(prefix[-1])


def sha(data): return hashlib.sha256(data).hexdigest()
def uid(value): return str(value or '').replace('-','').lower()
def one(rows, predicate):
    selected=[row for row in rows if isinstance(row,dict) and predicate(row)]
    return selected[0] if len(selected)==1 else None

def pair_failed_sockets(rows,events):
    selected=[]
    for row in rows:
        matches=sorted((x for x in events if x.get('tokenSha256')==row.get('tokenSha256') and abs(x.get('at',0)-row.get('at',0))<100),key=lambda x:abs(x['at']-row['at']))
        if not matches or len(matches)>1 and abs(matches[0]['at']-row['at'])==abs(matches[1]['at']-row['at']) or matches[0].get('index') in selected:return None
        selected.append(matches[0]['index'])
    return selected

def sent_socket_pairs(created,failures,protocol,browser_events,auth_events,ended):
    """Join close logout attempts at the native event that emits Playwright's socket."""
    if not created or len(created)!=len(failures):return None
    browser_ids,auth_ids=[],[]
    for opening,failure in zip(created,failures):
        request=opening['requestId']
        sent=one(protocol,lambda row:row.get('requestId')==request and row.get('kind')=='willSend')
        closed=one(protocol,lambda row:row.get('requestId')==request and row.get('kind')=='closed')
        if not sent or not closed or not failure or failure.get('requestId')!=request:return None
        if any(isinstance(row,dict) and row.get('requestId')==request and row.get('kind')=='handshake'
               and row.get('status')!=403 for row in protocol):return None
        values=(opening.get('at'),sent.get('at'),failure.get('at'),closed.get('at'),ended,
                sent.get('wallTime'),sent.get('timestamp'),failure.get('timestamp'),closed.get('timestamp'))
        if not all(type(value) in (int,float) and math.isfinite(value) for value in values):return None
        started,sent_at,error_at,closed_at,ended_at,wall,sent_stamp,error_stamp,closed_stamp=values
        if not started<=sent_at<=error_at<=closed_at<=ended_at or not sent_stamp<=error_stamp<=closed_stamp or abs(wall*1000-sent_at)>=100:
            return None
        token=opening['tokens'][0]['sha256'] if opening['tokens'] else None
        auth=one(auth_events,lambda row:row['at']==sent_at and row['tokenSha256']==token)
        guid=auth.get('playwrightGuid') if auth else None
        if not isinstance(guid,str) or not guid or not one(auth_events,lambda row:row.get('playwrightGuid')==guid):return None
        browser=one(browser_events,lambda row:row['at']==sent_at and row['tokenSha256']==token
                    and row.get('playwrightGuid')==guid and row['seenIndex']==auth['index'])
        if not browser or browser['index'] in browser_ids or auth['index'] in auth_ids:return None
        browser_ids.append(browser['index'])
        auth_ids.append(auth['index'])
    return browser_ids,auth_ids


def deferred_tokenless_retry(opening,protocol,scripts,action,completed,current_stack):
    """Verify the native logout startup whose actual handshake waits for revocation."""
    if opening.get('tokens')!=[] or len(completed)!=2 or any(done.get('status')!=204 for _,done in completed):
        return False
    frame,loader=completed[0][0].get('frameId'),completed[0][0].get('loaderId')
    if not frame or not loader or any((post.get('frameId'),post.get('loaderId'))!=(frame,loader) for post,_ in completed):
        return False
    initiator=resolved_initiator(opening)
    if not native_stack(initiator,scripts,'sdk') or not current_stack(opening,initiator,frame,loader):
        return False
    stack=initiator['stack']
    event=stack.get('parent') or {}
    logout=event.get('parent') or {}
    def locations(part):
        return [(scripts[row['scriptId']]['kind'],row.get('functionName'),row['lineNumber'],row['columnNumber'])
                for row in part.get('callFrames',[])]
    if (locations(stack)!=[('sdk','value',1,672564),('sdk','value',1,674922),('sdk','value',1,56961),('main','l',1,470257)]
            or event.get('description')!='Promise.then' or logout.get('description')!='Promise.then'
            or locations(event)!=[('main',name,1,column) for name,column in (
                ('',211591),('',466754),('trigger',466731),('A',217678),('',466754),('trigger',466731),('r',224824))]
            or locations(logout)[:2]!=[('main','P',1,225045),('main','s.logout',1,230393)]):
        return False
    events=[row for row in protocol if row.get('requestId')==opening['requestId']]
    sent=one(events,lambda row:row.get('kind')=='willSend')
    error=one(events,lambda row:row.get('kind')=='error')
    closed=one(events,lambda row:row.get('kind')=='closed')
    if not sent or not error or not closed or any(row.get('kind')=='frame' for row in events):
        return False
    clocks=[opening.get('at'),sent.get('at'),error.get('at'),closed.get('at'),sent.get('timestamp'),
            error.get('timestamp'),closed.get('timestamp'),sent.get('wallTime'),
            *[done.get('timestamp') for _,done in completed]]
    if not all(type(value) in (int,float) and math.isfinite(value) for value in clocks):
        return False
    return (action['start']<=opening['at']<=sent['at']<=error['at']<=closed['at']<=action['completedAt']
            and max(done['timestamp'] for _,done in completed)<sent['timestamp']<=error['timestamp']<=closed['timestamp']
            and abs(sent['wallTime']*1000-sent['at'])<100
            and error.get('errorMessage')=='Error during WebSocket handshake: Unexpected response code: 403')


def literal_null_evidence(value):
    sentinel=sha(b'null')
    return isinstance(value,dict) and value.get('tokenHashes')==[sentinel] and isinstance(value.get('issuedTokenHashes'),list) and sentinel not in value['issuedTokenHashes'] and all(value.get(key) is True for key in ('sdkHeaderSource','logoutAncestor','pre200','post401','sameIdentity','afterRevoke','insideCompletedLogout','laterActorRecovery'))

def source_authority(root,run_dir,summary,consumed):
    """Bind the native runtime and run summary to actually consumed bytes."""
    try:
        root,run_dir=Path(root).resolve(),Path(run_dir).resolve()
        if not run_dir.is_relative_to(root/'.test-results/rig-receipts') or not re.fullmatch(r'run-\d+',run_dir.name):return None
        def read(path):
            path=path.resolve(); relative=path.relative_to(root).as_posix(); data=path.read_bytes()
            if consumed.get(relative)!=sha(data):raise ValueError('unbound source')
            return data
        if json.loads(read(run_dir/'run-summary.json'))!=summary:return None
        version=summary['runtimeVersion']
        runtime_path,pins,logout_caller=runtime_logout_sources(version)
        if version!='12.2' and read(root/'tools/rig/runtime-registry.json')!=RUNTIME_REGISTRY.read_bytes():return None
        original=Path(summary['runDirectory'])
        if original.name!=run_dir.name or original.parent.name.lower()!='velvetfin-rig':return None
        people=json.loads(read(run_dir/'people.json'))['users'];offline=json.loads(read(run_dir/'offline-receipt.json'));browsers=json.loads(read(root/'tools/test-deps/node_modules/playwright-core/browsers.json'))['browsers'];browser=one(browsers,lambda x:x.get('name')=='chromium')
        if offline.get('passed') is not True or type(offline.get('sampleCount')) is not int or offline['sampleCount']<=0 or offline.get('failure') is not None or offline.get('externalConnections')!=[] or not isinstance(offline.get('observations'),list) or any(not isinstance(row,dict) or row.get('loopback') is not True for row in offline['observations']):return None
        queries=offline.get('identityQueries')
        if not isinstance(queries,list) or len(queries)!=offline['sampleCount'] or any(not isinstance(row,dict) or type(row.get('queryStartedEpochNs')) is not int or type(row.get('queryCompletedEpochNs')) is not int or row['queryCompletedEpochNs']<row['queryStartedEpochNs'] for row in queries):return None
        bounds=(min(row['queryStartedEpochNs'] for row in queries)/1e6,max(row['queryCompletedEpochNs'] for row in queries)/1e6)
        if not isinstance(people,dict) or not browser or browser.get('revision')!='1234' or browser.get('browserVersion')!='151.0.7922.34':return None
        runtime=(root/runtime_path).resolve();profile=summary['nativeWebProfile']
        if Path(summary['runtime']).resolve()!=runtime or Path(profile['sourceWebroot']).resolve()!=runtime/'jellyfin-web':return None
        for kind,name in FILES.items():
            data=read(runtime/'jellyfin-web'/name);row=one(profile['files'],lambda x:x.get('path')==name)
            if not row or sha(data)!=pins[kind] or row.get('sourceSha256')!=pins[kind] or row.get('configuredSha256')!=pins[kind] or row.get('bytes')!=len(data):return None
        if not re.fullmatch(r'(?:/[A-Za-z0-9_-]+)*',summary['baseUrl']) or type(summary['port']) is not int or not 0<summary['port']<=65535:return None
        roles={name:uid(row.get('Id')) for name,row in people.items() if isinstance(row,dict)}
        return {'base':f"http://127.0.0.1:{summary['port']}{summary['baseUrl']}/",'runtime':str(runtime),'runtimeVersion':version,'run':str(run_dir),'browserVersion':browser['browserVersion'],'offlineBounds':bounds,'people':list(roles.values()),'roles':roles,'logoutCaller':logout_caller,'_owned':True}
    except (KeyError,TypeError,ValueError,OSError,UnicodeError):return None

def runtime_logout_sources(version):
    if version=='12.2':
        return '.test-results/rig-runtime-12.2',PINS,('P',224952,230393)
    registry=json.loads(RUNTIME_REGISTRY.read_bytes())
    proof=registry['nativeLogoutProof'][version]
    runtime=one(registry['servers'],lambda row:row['minor']==version and row['channel']=='stable' and row['required'] is True)
    return runtime['runtime'],{**PINS,'sdk':proof['sdk'],'main':proof['main']},(proof.get('delegationFunction','P'),*proof['delegationColumns'])

def raw_artifact(ref,run_dir,root,consumed):
    try:
        name=ref['path']
        if not isinstance(name,str) or not re.fullmatch(r'native-auth-bytes-[a-f0-9]{64}\.bin',name) or name!='native-auth-bytes-'+str(ref.get('sha256'))+'.bin':return None
        path=(Path(run_dir)/'journeys'/name).resolve()
        if path.parent!=(Path(run_dir)/'journeys').resolve():return None
        relative=path.relative_to(Path(root).resolve()).as_posix();data=path.read_bytes()
        if consumed.get(relative)!=sha(data) or ref['sha256']!=sha(data) or ref['byteLength']!=len(data):return None
        return data
    except (KeyError,TypeError,ValueError,AttributeError,OSError):return None

def verified_scripts(trace,authority,root=None,run_dir=None,consumed=None):
    result={};base=urlsplit(authority['base']);session=trace.get('sessionId')
    if not isinstance(session,str) or not session or not isinstance(trace.get('pageGuid'),str) or not trace['pageGuid']:return result
    for script in trace.get('scripts',[]):
        if not isinstance(script,dict) or script.get('kind') not in PINS:continue
        kind=script['kind']; command=one(trace.get('commands',[]),lambda x:x.get('method')=='Debugger.getScriptSource' and x.get('sessionId')==session and x.get('params')=={'scriptId':script.get('scriptId')});context=one(trace.get('contexts',[]),lambda x:x.get('id')==script.get('executionContextId'));frame=(context.get('auxData') or {}).get('frameId') if context else None
        if script.get('sessionId')!=session:continue
        def is_source(row):
            response=one(trace.get('sourceResponses',[]),lambda x:x.get('requestId')==row.get('nativeRequestId') and x.get('url')==row.get('url') and x.get('status')==200 and x.get('frameId')==frame and bool(x.get('loaderId')))
            return bool(frame and response and row.get('kind')==kind and row.get('url')==script.get('url') and row.get('status')==200 and isinstance(response.get('at'),(int,float)) and isinstance(script.get('at'),(int,float)) and 0<=script['at']-response['at']<=5000)
        source=one(trace.get('sources',[]),is_source)
        try:
            from urllib.parse import unquote
            url=urlsplit(script['url'])
            if authority.get('_owned'):
                body=raw_artifact(source['bodyArtifact'],run_dir,root,consumed);reply=raw_artifact(command['responseArtifact'],run_dir,root,consumed)
                if body is None or reply is None:continue
                text=json.loads(reply)['scriptSource'].encode('utf8')
            else:
                body=base64.b64decode(source['base64'],validate=True);text=command['response']['scriptSource'].encode('utf8')
            if url.scheme!=base.scheme or url.netloc!=base.netloc or unquote(url.path)!=base.path+'web/'+FILES[kind] or command.get('error') or command['startedAt']<script['at'] or command['completedAt']<command['startedAt'] or sha(body)!=PINS[kind] or sha(text)!=PINS[kind] or source['sha256']!=PINS[kind] or source['bytes']!=len(body) or script['sha256']!=PINS[kind]:continue
            if script['scriptId'] in result:return {}
            result[script['scriptId']]=script
        except (KeyError,TypeError,ValueError,UnicodeError):continue
    return result

def resolved_initiator(row):
    original=row.get('initiator') or {};resolved=row.get('resolvedInitiator',original);reads=row.get('parentReads',[])
    if not isinstance(original,dict) or not isinstance(resolved,dict) or not isinstance(reads,list):return None
    if {k:v for k,v in original.items() if k!='stack'}!={k:v for k,v in resolved.items() if k!='stack'}:return None
    left,right=original.get('stack'),resolved.get('stack');used=[];depth=0
    while left or right:
        depth+=1
        if depth>64 or not isinstance(left,dict) or not isinstance(right,dict) or {k:v for k,v in left.items() if k!='parent'}!={k:v for k,v in right.items() if k!='parent'}:return None
        if left.get('parent'):
            left,right=left['parent'],right.get('parent');continue
        if left.get('parentId'):
            matches=[(i,x) for i,x in enumerate(reads) if isinstance(x,dict) and x.get('method')=='Debugger.getStackTrace' and x.get('params')=={'stackTraceId':left['parentId']}]
            if len(matches)!=1 or matches[0][0] in used:return None
            used.append(matches[0][0]);left=matches[0][1].get('response',{}).get('stackTrace');right=right.get('parent');continue
        if right.get('parent'):return None
        left=right=None
    return resolved if len(used)==len(reads) else None

def native_stack(initiator,scripts,required):
    if not isinstance(initiator,dict) or initiator.get('type')!='script':return False
    stack=initiator.get('stack');kinds=set();depth=0
    while stack:
        depth+=1
        if depth>64 or not isinstance(stack,dict) or stack.get('parentId') and not stack.get('parent') or not isinstance(stack.get('callFrames'),list) or not stack['callFrames']:return False
        for frame in stack['callFrames']:
            script=scripts.get(frame.get('scriptId')) if isinstance(frame,dict) else None
            if not script or frame.get('url')!=script.get('url') or type(frame.get('lineNumber')) is not int or type(frame.get('columnNumber')) is not int:return False
            kinds.add(script['kind'])
        stack=stack.get('parent')
    return required in kinds


def wrapped_legacy_stack(initiator, scripts, wrappers, caller=('P',224952,230393)):
    if not isinstance(initiator,dict) or initiator.get('type')!='script' or not wrappers:
        return False
    stack=initiator.get('stack') or {}
    frames=stack.get('callFrames')
    if not isinstance(frames,list) or len(frames)<8 or any(not isinstance(item,dict) for item in frames[:8]):
        return False
    delegate=frames[5]
    wrapper=wrappers.get(delegate.get('scriptId'))
    if not wrapper or delegate.get('url')!=wrapper['url'] or delegate.get('functionName')!='' or (delegate.get('lineNumber'),delegate.get('columnNumber'))!=wrapper['applyPosition']:
        return False
    prefix=[
        ('instrumentation','window.fetch',11,241),
        (LEGACY_APICLIENT_KIND,'k',1,11095),
        (LEGACY_APICLIENT_KIND,'value',1,14706),
        (LEGACY_APICLIENT_KIND,'value',1,15701),
        (LEGACY_APICLIENT_KIND,'value',1,16587),
        ('main',caller[0],1,caller[1]),
        ('main','s.logout',1,caller[2]),
    ]
    native_frames=frames[:5]+frames[6:]
    for item, expected in zip(native_frames,prefix):
        script=scripts.get(item.get('scriptId')) or {}
        kind=script.get('kind')
        if (kind,item.get('functionName'),item.get('lineNumber'),item.get('columnNumber'))!=expected:
            return False
        if kind==LEGACY_APICLIENT_KIND and script.get('sha256')!=LEGACY_APICLIENT_SHA256:
            return False
    return native_stack({**initiator,'stack':{**stack,'callFrames':native_frames}},scripts,'main')


def artifact(row,run_dir,root=None,consumed=None):
    try:
        ref=row['bodyArtifact'];name=ref['path']
        if not isinstance(name,str) or Path(name).name!=name:return None
        path=(Path(run_dir)/'journeys'/name).resolve()
        if path.parent!=(Path(run_dir)/'journeys').resolve():return None
        data=path.read_bytes()
        if root is None or not isinstance(consumed,dict) or consumed.get(path.relative_to(Path(root).resolve()).as_posix())!=sha(data):return None
        if sha(data)!=ref['sha256'] or len(data)!=ref['byteLength'] or sha(data)!=row['sha256'] or len(data)!=row['byteLength']:return None
        return json.loads(data)
    except (KeyError,TypeError,ValueError,OSError,UnicodeError):return None

def audit(raw,bootstrap,root,run_dir,summary,consumed,*,account_switch=None,seeded_phases=None):
    """Return evidence observations only; candidates are never diagnostic allowances."""
    authority=source_authority(root,run_dir,summary,consumed);trace=raw.get('nativeAuthTrace') if isinstance(raw,dict) else None
    result={'startup':[],'logout':[],'problems':['Fresh native positive and negative controls have not qualified this audit']}
    if isinstance(trace,dict) and trace.get('schema')=='native-auth-cdp/v2':
        return audit_capture_v2(raw,root,run_dir,summary,consumed,authority,bootstrap,account_switch=account_switch,seeded_phases=seeded_phases)
    if not isinstance(bootstrap,dict) or not authority or not isinstance(trace,dict) or trace.get('schema')!='native-auth-cdp/v1' or trace.get('browserVersion')!=authority['browserVersion'] or trace.get('errors') or raw.get('nativeAuthTraceError'):
        result['problems'].append('Owned pinned source authority or native protocol trace unavailable');return result
    try:
        helper=trace['helper'];path=Path(helper['path']).resolve();relative=path.relative_to(Path(root).resolve()).as_posix();data=path.read_bytes()
        if path.name!='native-auth-observer.js' or sha(data)!=helper['sha256'] or consumed.get(relative)!=helper['sha256']:raise ValueError('unbound helper')
    except (KeyError,TypeError,ValueError,OSError):result['problems'].append('Actual loaded native auth observer source is not bound')
    scripts=verified_scripts(trace,authority,root,run_dir,consumed)
    if not scripts:result['problems'].append('Executed and served native source bytes are not uniquely bound')
    documents=[row for row in raw.get('requests',[]) if isinstance(row,dict) and row.get('type')=='document' and row.get('method')=='GET' and row.get('url','').split('?')[0] in [authority['base']+'web',authority['base']+'web/',authority['base']+'web/index.html'] and isinstance(row.get('at'),(int,float))];first=min(documents,key=lambda row:row['at']) if documents else None
    for method,params in [('Runtime.enable',{}),('Debugger.enable',{}),('Debugger.setAsyncCallStackDepth',{'maxDepth':32}),('Network.enable',{})]:
        command=one(trace.get('commands',[]),lambda row:row.get('method')==method and row.get('sessionId')==trace.get('sessionId') and row.get('params')==params)
        if not first or not command or command.get('error') or not isinstance(command.get('response'),dict) or not isinstance(command.get('completedAt'),(int,float)) or command['completedAt']>first.get('at',0):result['problems'].append('Native auth observer was not armed before its first document: '+method)
    identity=bootstrap.get('nativeIdentity') or {};user=uid(bootstrap.get('userId'));server=uid(bootstrap.get('serverId'))
    if not re.fullmatch('[a-f0-9]{32}',user) or not re.fullmatch('[a-f0-9]{32}',server) or not re.fullmatch('[a-f0-9]{64}',str(bootstrap.get('tokenSha256') or '')) or authority['people'].count(user)!=1 or uid(identity.get('uid'))!=user or uid(identity.get('userId'))!=user or uid(identity.get('serverId'))!=server:result['problems'].append('Initial native actor is not bound to its unique owned fixture and server')
    # Require re-readable response bodies before any future causal join can qualify.
    for row in raw.get('authenticationResponses',[]):
        body=artifact(row,run_dir,root,consumed)
        if not isinstance(body,dict) or uid((body.get('User') or {}).get('Id'))!=uid((row.get('fields') or {}).get('userId')) or uid(body.get('ServerId'))!=uid((row.get('fields') or {}).get('serverId')) or sha(str(body.get('AccessToken') or '').encode())!=(row.get('fields') or {}).get('tokenSha256'):
            result['problems'].append('Browser authentication body cannot be independently reconstructed')
    for row in raw.get('authenticationCurrentUsers',[]):
        body=artifact(row,run_dir,root,consumed)
        if not isinstance(body,dict) or uid(body.get('Id'))!=uid(row.get('userId')):result['problems'].append('Current-user response body cannot be independently reconstructed')
    if len(result['problems'])==1:
        try:result.update(candidate_joins(raw,bootstrap,authority,run_dir,root,consumed))
        except (KeyError,TypeError,ValueError,AttributeError,OverflowError):result['problems'].append('Malformed causal authentication evidence')
    return result

def account_switch_matches(actors,authority,bootstrap,action,later,headers,request,revokes):
    roles=authority.get('roles',{})
    first,second=roles.get('adult-history',''),roles.get('shared-device-b','')
    if actors!=(first,second) or first==second or not all(re.fullmatch('[a-f0-9]{32}',actor) for actor in (first,second)):
        return False
    device=(action.get('preRevocationControl') or {}).get('deviceIdSha256','')
    authorization=(headers.get('headerSha256') or {}).get('authorization','')
    return (
        first==uid(bootstrap.get('userId'))==uid(action.get('userId')) and second==uid(later.get('userId'))
        and action.get('tokenSha256')==bootstrap.get('tokenSha256')
        and re.fullmatch('[a-f0-9]{64}',str(device)) and re.fullmatch('[a-f0-9]{64}',str(authorization))
        and device==headers.get('deviceIdSha256')==request.get('deviceIdSha256')
        and authorization==(request.get('headerSha256') or {}).get('authorization')
        and headers.get('queryParameters')==request.get('queryParameters')==[]
        and request.get('tokens')==headers.get('tokens')
        and bool(request.get('frameId') and request.get('loaderId'))
        and any(revoke.get('frameId')==request['frameId'] and revoke.get('loaderId')==request['loaderId'] for revoke in revokes)
    )

def native_resize_query(initiator, scripts, route, sdk_anchor):
    """Recognize pinned native async query paths for a specific SDK read."""
    resize = 'native:78701.10911a248782664da343.chunk.js'
    query = 'native:node_modules.@tanstack.query-core.bundle.js'
    core = 'native:node_modules.core-js.bundle.js'
    scheduler = 'native:1133.bundle.js'
    react = 'native:node_modules.react-dom.bundle.js'
    mui = 'native:node_modules.@mui.material.bundle.js'
    transition = 'native:node_modules.react-transition-group.bundle.js'
    callees = {
        'System/Info': (resize, 'queryFn', 0, 78612),
        'UserViews': (resize, 'queryFn', 0, 76586),
        'SyncPlay/List': ('main', 'queryFn', 1, 389735),
    }
    if re.fullmatch(r'Items/[a-f0-9]{32}/Ancestors',route) and sdk_anchor==275326:
        callees[route]=(resize,'queryFn',0,5400)
    if route not in callees:
        return False
    pins = {
        resize: 'e1d543f94450b1d8d58f5021527b42d36675798064df2e7702c6a37d74ec6e08',
        query: 'efd6fb458620923fc1dc34b5407761697a07a4895b48d907b37b8e072bc716c0',
        core: '3e38f9b6d20304dc1b72a30591a77c7cac5f2c307895a78f7710a689bdb1d02f',
        scheduler: 'acf3ff02ba2b49462bddc149e77c54a6c6d9ced6bb454a270f8abe2e335d05d5',
        react: 'd40ac0dd2fca0fa59eba45b1205c416950173bcd493af3ae237be2c7961da78c',
        mui: '847f30b3ac3d7a6f6eddab89f1ddf4d1c89dacc399d21b6c448455f97db7649d',
        transition: '828cc469bddfa76e117e7495ebd606bd4e77e24183cb6d114f60059e4b1d9e1b',
    }

    def locations(part):
        for frame in part.get('callFrames', []):
            source = scripts[frame['scriptId']]
            kind = source['kind']
            if kind not in pins or source.get('sha256') == pins[kind]:
                yield kind, frame.get('functionName'), frame['lineNumber'], frame['columnNumber']

    promise = initiator['stack'].get('parent') or {}
    task = promise.get('parent') or {}
    animation = task.get('parent') or {}
    if (promise.get('description'), task.get('description')) != ('Promise.then', 'postMessage'):
        return False
    ordered = locations(promise)
    required = [('sdk', 'value', 1, sdk_anchor), callees[route],
                (query, 'm', 1, 49912), (query, 'w', 1, 94319), (query, 'start', 1, 95085)]
    if not all(anchor in ordered for anchor in required):
        return False
    if animation.get('description') == 'requestAnimationFrame':
        return ((resize, '', 0, 71595) in locations(task)
                and (resize, '', 0, 71193) in locations(animation))
    if route not in ('System/Info', 'UserViews', 'SyncPlay/List'):
        return False
    if len(list(locations(promise))) != len(promise.get('callFrames', [])):
        return False
    common = [(core, 'setImmediate', 0, 73390), (scheduler, 'x', 1, 48912),
              (scheduler, '$', 1, 49104), (scheduler, 't.unstable_scheduleCallback', 1, 50567),
              (react, 'Ps', 1, 114341), (react, 'rs', 1, 103205), (react, 'ts', 1, 102535)]
    frames = list(locations(task))
    if len(frames) != len(task.get('callFrames', [])):
        return False
    if task.get('parent') is None:
        return frames == common+[(react, 'Ku', 1, 65617), (mui, 'e', 0, 721793)]
    parent_frames = list(locations(animation))
    return (animation.get('description') == 'setTimeout' and animation.get('parent') is None
            and len(parent_frames) == len(animation.get('callFrames', []))
            and frames == common+[(react, 'enqueueSetState', 1, 69088), (scheduler, 'b.setState', 1, 41338),
                                  (transition, 'e.handleExited', 0, 8412), ('instrumentation', '', 55, 118)]
            and parent_frames == [('instrumentation', 'window.setTimeout', 55, 5), (mui, '', 0, 114013),
                                               (react, 'ri', 1, 93060), (react, 'Ss', 1, 113005), (react, '', 1, 111782),
                                               (react, 'ws', 1, 111842), (react, 'is', 1, 105658), (react, 'Bl', 1, 46686),
                                               (react, '', 1, 103086)])


def later_seeded_resume(raw,trace,scripts,base,login,action,frame,loader,timer,current_stack,read_actor_artifact):
    """Bind a later resume timer to its browser's own old-user read and reload."""
    def finite(value):
        return type(value) in (int,float) and math.isfinite(value)
    issued,started=login['completedAt'],action['start']
    navigations=[row for row in trace.get('frameNavigations',[]) if row.get('frameId')==frame
                 and finite(row.get('at')) and issued<row['at']<started]
    if not navigations:
        return False
    latest=max(row['at'] for row in navigations)
    navigation=one(navigations,lambda row:row['at']==latest)
    if not navigation or navigation.get('loaderId')!=loader or navigation.get('url') not in (base+'web/',base+'web/index.html'):
        return False
    document=one(trace.get('documentRequests',[]),lambda row:row.get('requestId')==loader)
    if (not document or document.get('method')!='GET' or document.get('url')!=navigation['url']
            or document.get('frameId')!=frame or document.get('loaderId')!=loader or not finite(document.get('at'))
            or not finite(document.get('wallTime')) or not issued<document['wallTime']*1000<=latest
            or not issued<document['at']<=latest or latest-document['at']>=100
            or abs(document['at']-document['wallTime']*1000)>=100):
        return False
    if any(row.get('status')==200 and finite(row.get('at')) and issued<row['at']<started
           for row in raw['authenticationResponses']):
        return False

    resume=timer.get('parent',{}).get('parent')
    control=action['preRevocationControl']
    url=base+'Users/'+action['userId']
    expected_tokens=[{'header':'authorization','sha256':action['tokenSha256']}]
    if not resume:
        return False
    def verified_user(row):
        if (row.get('url')!=url or row.get('status')!=200 or uid(row.get('userId'))!=uid(action['userId'])
                or not finite(row.get('at')) or not latest<=row['at']<started):
            return False
        guid=row.get('requestGuid')
        browser=one(raw['requests'],lambda item:item.get('requestGuid')==guid) if guid else None
        if not browser or browser.get('method')!='GET' or browser.get('url')!=url or browser.get('status')!=200 or browser.get('body','missing') is not None:
            return False
        rid=browser.get('nativeRequestId')
        request=one(trace['requests'],lambda item:item.get('requestId')==rid) if rid else None
        reply=one(trace['responses'],lambda item:item.get('requestId')==rid) if rid else None
        sent=one(raw['authenticationRequests'],lambda item:item.get('requestGuid')==guid)
        if not request or not reply or not sent or reply.get('status')!=200 or sent.get('method')!='GET' or request.get('method')!='GET':
            return False
        if any(item.get('url')!=url for item in (request,reply,sent)) or any(item.get('frameId')!=frame or item.get('loaderId')!=loader for item in (request,reply)):
            return False
        if any(item.get('tokens')!=expected_tokens or item.get('queryParameters')!=[] or
               item.get('deviceIdSha256')!=control['deviceIdSha256'] or item.get('headerSha256')!=control['headerSha256'] for item in (request,sent)):
            return False
        wall,send,finish=request.get('wallTime'),request.get('timestamp'),reply.get('timestamp')
        if not all(map(finite,(wall,send,finish))) or not send<=finish or not latest<=wall*1000<=wall*1000+(finish-send)*1000<=row['at']<started:
            return False
        if not all(finite(item.get('at')) and latest<=item['at']<=row['at'] and abs(item['at']-wall*1000)<100 for item in (request,browser,sent)):
            return False
        initiator=resolved_initiator(request)
        if not native_stack(initiator,scripts,'main') or not current_stack(request,initiator,frame,loader):
            return False
        stack=initiator['stack']
        if stack.get('parent')!=resume:
            return False
        frames=stack['callFrames']
        pins=[(scripts[f['scriptId']]['kind'],f['functionName'],f['lineNumber'],f['columnNumber']) for f in frames]
        prefix=[('instrumentation','window.fetch',11,241), (LEGACY_APICLIENT_KIND,'k',1,11095),
                (LEGACY_APICLIENT_KIND,'value',1,14706), (LEGACY_APICLIENT_KIND,'value',1,19374),
                (LEGACY_APICLIENT_KIND,'value',1,40188), (LEGACY_APICLIENT_KIND,'value',1,15938), ('main','O',1,227678)]
        if pins[:len(prefix)]!=prefix or any(scripts[f['scriptId']].get('sha256')!=LEGACY_APICLIENT_SHA256 for f in frames[1:6]):
            return False
        body=read_actor_artifact(row)
        return isinstance(body,dict) and uid(body.get('Id'))==uid(action['userId'])
    return one(raw['authenticationCurrentUsers'],verified_user) is not None


def resumes_before_replacement(raw,trace,base,phase,action,later,frame,loader,terminal,finished,verify_issuer):
    """Bind late delivery to the still-active renderer before the new sign-in document."""
    def finite(value):
        return type(value) in (int,float) and math.isfinite(value)
    if (not later or later.get('kind')!='sign-in' or later.get('completed') is not True
            or later.get('userId')!=phase.get('newUser') or later.get('tokenSha256')!=phase.get('newToken')
            or not action['completedAt']<=later['start']<later['completedAt'] or not verify_issuer or not verify_issuer(later)):
        return False
    navigations=[row for row in trace.get('frameNavigations',[]) if row.get('frameId')==frame and row.get('loaderId')!=loader]
    if not navigations or not all(finite(row.get('at')) for row in navigations):
        return False
    first=min(row['at'] for row in navigations)
    nav=one(navigations,lambda row:row['at']==first)
    if not nav or nav.get('parentId') or nav.get('url') not in (base+'web/',base+'web/index.html'):
        return False
    replacement=nav.get('loaderId')
    doc=one(trace.get('documentRequests',[]),lambda row:row.get('requestId')==replacement) if replacement else None
    if (not doc or doc.get('method')!='GET' or doc.get('url')!=nav['url'] or doc.get('frameId')!=frame
            or doc.get('loaderId')!=replacement or not all(finite(doc.get(key)) for key in ('at','wallTime','timestamp'))):
        return False
    if not (terminal<doc['timestamp'] and finished<doc['wallTime']*1000<=first<=later['completedAt']
            and later['start']<=doc['wallTime']*1000 and doc['at']<=first
            and abs(doc['at']-doc['wallTime']*1000)<100):
        return False
    issued=one(raw.get('authenticationResponses',[]),lambda row:row.get('status')==200
               and (row.get('fields') or {}).get('tokenSha256')==later['tokenSha256'])
    return bool(issued and first<=issued['at']<=later['completedAt']
                and all(finite(row.get('timestamp')) and row['timestamp']>terminal
                        for row in trace['requests'] if any(token.get('sha256')==later['tokenSha256']
                                                            for token in row.get('tokens',[]))))


def seeded_logout_http(raw,trace,scripts,base,phase,action,completed,current_stack,*,verify_issuer=None,read_actor_artifact=None):
    """Join the exact 401 from the native logout stack in one seed switch."""
    literal=sha(b'null')
    issued=[pair.get('tokenSha256') for pair in raw['authenticationActions']]
    if literal in issued or len(completed)!=2:
        return []
    frame=completed[0][0]['frameId'];loader=completed[0][0]['loaderId']
    device=action['preRevocationControl']['deviceIdSha256']
    sentinel=[{'header':'authorization','sha256':literal}]
    anchors={'System/Info':618036,'UserViews':662869,'SyncPlay/List':587524}
    endpoint_route,bitrate_route='System/Endpoint','Playback/BitrateTest?Size=500000'
    connection_calls={
        endpoint_route: [('sdk','value',1,616715),('main','c',1,462687)],
        bitrate_route: [
            ('main','',1,462179),('main','l',1,462193),('main','u',1,462318),
            ('main','',1,462763),('main','c',1,462705),
        ],
    }
    overlap_status={endpoint_route:200,bitrate_route:401}
    old_token=action.get('tokenSha256')
    old_header=action['preRevocationControl'].get('headerSha256')
    old_tokens=[{'header':'authorization','sha256':old_token}]
    login_timer=[
        ('main','value',1,241985),('main','e.onAuthenticated',1,229003),
        ('native:session-login.6addd55f3321bb7b4f28.chunk.js','I',1,3932),
    ]
    resume_timer=[
        ('main','value',1,241985),('main','d',1,224662),('main','',1,227713),
        ('main','O',1,227695),('main','O',1,227025),
        ('main','s.connectToServer',1,231748),('main','s.connectToServers',1,231473),
    ]
    message='Failed to load resource: the server responded with a status of 401 (Unauthorized)'
    def finite(value):
        return type(value) in (int,float) and math.isfinite(value)
    def in_window(row):
        at=row.get('at')
        return finite(at) and phase['lower']<=at<=phase['upper']
    matches=[]
    probes={route:[] for route in connection_calls}
    overlaps={route:[] for route in connection_calls}
    crossover=[]
    for browser in raw['requests']:
        url,status=browser.get('url',''),browser.get('status')
        if not url.startswith(base) or status not in (200,401) or not in_window(browser):
            continue
        route=url[len(base):]
        if status==200 and route!=endpoint_route:
            continue
        connection=connection_calls.get(route)
        anchor=anchors.get(route)
        if anchor is None and re.fullmatch(r'Items/[a-f0-9]{32}/Ancestors',route):
            anchor=275326
        if (anchor is None and not connection) or browser.get('method')!='GET' or browser.get('body','missing') is not None:
            continue
        rid,guid=browser.get('nativeRequestId'),browser.get('requestGuid')
        if not rid or not guid or len([row for row in raw['requests'] if row.get('url')==url and row.get('status')==status and in_window(row)])!=1:
            continue
        if one(raw['requests'],lambda row:row.get('requestGuid')==guid) is not browser or one(raw['requests'],lambda row:row.get('nativeRequestId')==rid) is not browser:
            continue
        sent=one(raw['authenticationRequests'],lambda row:row.get('requestGuid')==guid)
        request=one(trace['requests'],lambda row:row.get('requestId')==rid)
        response=one(trace['responses'],lambda row:row.get('requestId')==rid)
        if not sent or not request or not response or response.get('status')!=status:
            continue
        target=url.split('?',1)[0]
        if any(row.get('url')!=target for row in (sent,request,response)) or any(row.get('method')!='GET' for row in (sent,request)):
            continue
        if any(row.get('frameId')!=frame or row.get('loaderId')!=loader for row in (request,response)):
            continue
        auth=request.get('headerSha256') or {}
        if set(auth)!={'authorization'} or not re.fullmatch('[a-f0-9]{64}',str(auth['authorization'])):
            continue
        overlap=(verify_issuer is not None and overlap_status.get(route)==status and auth==old_header
                 and isinstance(old_token,str) and re.fullmatch('[a-f0-9]{64}',old_token) is not None
                 and request.get('tokens')==old_tokens)
        if not overlap and status!=401:
            continue
        query=[{'name':'Size','sha256':sha(b'500000')}] if route==bitrate_route else []
        if any(row.get('queryParameters')!=query or row.get('deviceIdSha256')!=device or row.get('headerSha256')!=auth
               or row.get('tokens')!=(old_tokens if overlap else sentinel) for row in (sent,request)):
            continue
        wall,start,end=request.get('wallTime'),request.get('timestamp'),response.get('timestamp')
        revoked=max(done['timestamp'] for _,done in completed)
        if not all(map(finite,(wall,start,end,revoked))) or start>end or not overlap and revoked>=start:
            continue
        started=wall*1000;finished=started+(end-start)*1000
        late=(route==bitrate_route and not overlap and action['start']<=started<action['completedAt']<finished)
        if not (late or action['start']<=started<=finished<=action['completedAt']) or not in_window(sent) or not in_window(request):
            continue
        if overlap and (abs(browser['at']-started)>=100 or abs(request['at']-browser['at'])>=100
                        or abs(sent['at']-browser['at'])>=100):
            continue
        initiator=resolved_initiator(request)
        if not native_stack(initiator,scripts,'main' if connection else 'sdk') or not current_stack(request,initiator,frame,loader):
            continue
        stack=initiator['stack'];locations=[]
        while stack:
            for item in stack['callFrames']:
                script=scripts[item['scriptId']]
                locations.append((script['kind'],item['functionName'],item['lineNumber'],item['columnNumber']))
            stack=stack.get('parent')
        if connection:
            if overlap and route==bitrate_route:
                connection=[('main','',1,462730) if call==('main','',1,462763) else call for call in connection]
            def matches_timer(timer):
                ordered=iter(locations)
                return all(position in ordered for position in connection+timer)
            timer=((initiator['stack'].get('parent') or {}).get('parent') or {})
            families=[name for name,anchors in [('sign-in',login_timer),('resume',resume_timer)]
                      if matches_timer(anchors) and (name=='sign-in' or timer.get('description')=='setTimeout')]
            if len(families)!=1:
                continue
            if overlap:
                if families!=['sign-in'] or timer.get('description')!='setTimeout':
                    continue
                if route==endpoint_route:
                    overlaps[route].append((None,start,end,timer))
                    continue
        elif not (('main','s.logout',1,230393) in locations and ('sdk','value',1,anchor) in locations
                  or native_resize_query(initiator, scripts, route, anchor)):
            continue
        bad=one([{**row,'index':i} for i,row in enumerate(raw['badResponses'])],lambda row:in_window(row) and row.get('status')==401 and row.get('url')==url)
        console=one([{**row,'index':i} for i,row in enumerate(raw['console'])],lambda row:in_window(row) and row.get('type')=='error' and row.get('text')==message and row.get('url')==url)
        if bad and console:
            matched={'httpIndex':bad['index'],'consoleIndex':console['index'],'requestId':rid,'kind':'seeded-literal-null'}
            if overlap:
                if abs(bad['at']-finished)<100 and abs(console['at']-finished)<100:
                    overlaps[route].append(({**matched,'kind':'seeded-bitrate-revocation-overlap'},start,end,timer))
            elif late:
                if (families==['resume'] and all(done.get('status')==204 for _,done in completed)
                        and all(abs(row['at']-started)<100 for row in (browser,sent,request))
                        and all(abs(row['at']-finished)<100 for row in (bad,console))
                        and current_stack({**request,'at':max(request['at'],finished)},initiator,frame,loader)):
                    crossover.append((matched,start,end,families[0],timer,auth,finished))
            elif connection:
                probes[route].append((matched,start,end,families[0],timer,auth))
            else:
                matches.append(matched)
    # Jellyfin's native connection timer can start during sign-in or the first
    # persisted session. Its Endpoint 401 must precede the same timer's fallback.
    actions=raw['authenticationActions']
    index=next((i for i,row in enumerate(actions) if row is action),None)
    login=actions[index-1] if index else None
    prior_login=(login and login.get('kind')=='sign-in' and login.get('completed') is True
                 and uid(login.get('userId'))==uid(action.get('userId'))
                 and login.get('tokenSha256')==old_token
                 and finite(login.get('completedAt')) and login['completedAt']<=action['start'])
    endpoint,bitrate=probes.values()
    if index==0 and len(endpoint)==len(crossover)==1 and not bitrate:
        candidate=crossover[0]
        later=actions[1] if len(actions)>1 else None
        if (endpoint[0][2]<candidate[1] and endpoint[0][3:6]==candidate[3:6]
                and resumes_before_replacement(raw,trace,base,phase,action,later,frame,loader,
                                               candidate[2],candidate[6],verify_issuer)):
            bitrate=crossover
    if (len(endpoint)==len(bitrate)==1 and endpoint[0][2]<=bitrate[0][1]
            and endpoint[0][3]==bitrate[0][3]):
        if prior_login and endpoint[0][3]=='sign-in':
            matches.extend((endpoint[0][0],bitrate[0][0]))
        elif (prior_login and endpoint[0][3]=='resume' and endpoint[0][4]==bitrate[0][4]
              and verify_issuer and read_actor_artifact and verify_issuer(login)
              and later_seeded_resume(raw,trace,scripts,base,login,action,frame,loader,endpoint[0][4],
                                     current_stack,read_actor_artifact)):
            matches.extend((endpoint[0][0],bitrate[0][0]))
        elif index==0 and endpoint[0][3]=='resume':
            boot=phase.get('bootstrap') or {}
            identity=boot.get('nativeIdentity') or {}
            source=boot.get('authenticationSource') or {}
            navigations=[row for row in trace.get('frameNavigations',[]) if row.get('frameId')==frame
                         and finite(row.get('at')) and row['at']<=action['start']]
            latest=max((row['at'] for row in navigations),default=None)
            first=one(navigations,lambda row:row['at']==latest)
            if (boot.get('kind')=='real authenticated persisted native session' and boot.get('verified') is True
                    and source.get('endpoint')=='Users/AuthenticateByName' and source.get('status')==200
                    and uid(boot.get('userId'))==uid(identity.get('uid'))==uid(identity.get('userId'))==uid(action['userId'])
                    and uid(boot.get('serverId'))==uid(identity.get('serverId'))==uid(action['nativeBefore']['serverId'])
                    and boot.get('tokenSha256')==action['tokenSha256'] and first and first.get('loaderId')==loader
                    and first.get('url') in (base+'web/',base+'web/index.html')):
                matches.extend((endpoint[0][0],bitrate[0][0]))
    endpoint,bitrate=overlaps.values()
    if prior_login and len(endpoint)==len(bitrate)==1 and endpoint[0][3]==bitrate[0][3]:
        _,endpoint_start,endpoint_end,_=endpoint[0]
        match,rate_start,rate_end,_=bitrate[0]
        sends=[post.get('timestamp') for post,_ in completed]
        revocations=[done.get('timestamp') for _,done in completed]
        if (all(done.get('status')==204 for _,done in completed) and all(map(finite,sends+revocations))
                and endpoint_start<min(sends)<=max(sends)<endpoint_end<rate_start<min(revocations)<=max(revocations)<rate_end
                and verify_issuer(login)):
            matches.append(match)
    return matches


def seeded_connecting_close(raw,trace,scripts,base,action,completed,evidence,current_stack):
    """Join the direct native sign-out close of one still-connecting socket."""
    if not evidence or evidence.get('issues') or len(completed)!=2:
        return None
    old_tokens=[{'parameter':'apikey','sha256':action['tokenSha256']}]
    frame,loader=completed[0][0]['frameId'],completed[0][0]['loaderId']
    started,ended=action['start'],action['completedAt']
    capture=trace['closeCapture']
    calls=capture['calls']
    join=one(evidence['joins'],lambda row: row['frameId']==frame and row['loaderId']==loader
             and started<=row.get('hostAt',calls[row['closeIndex']]['at'])<=ended and calls[row['closeIndex']]['tokens']==old_tokens)
    if not join:
        return None
    call=calls[join['closeIndex']]
    at=join.get('hostAt',call['at'])
    # An absent binding receipt retains the original normalized close bound.
    received=call.get('receivedAt',at)
    if type(received) not in (int,float) or not math.isfinite(received):
        return None
    chromium_lead=call['at']-at
    sdk=scripts.get(join['callerScriptId']) or {}
    if (call['before'],call['after'])!=(0,2) or call['url']!=base.replace('http:','ws:')+'socket' or (
            sdk.get('kind'),sdk.get('sha256'),sdk.get('executionContextId'))!=('sdk',PINS['sdk'],call['executionContextId']):
        return None
    source=urlsplit(sdk['url'])._replace(query='',fragment='').geturl()
    caller=call['stack'].splitlines()
    if caller[:5]!=['Error',f"    at WebSocket.close ({capture['url']}:6:129)",
                    f'    at e.value ({source}:2:674396)',f'    at e.value ({source}:2:57083)',
                    f'    at {source}:2:515473']:
        return None
    for send,response in completed:
        sent=send['wallTime']*1000-chromium_lead
        finished=sent+(response['timestamp']-send['timestamp'])*1000
        if (send['frameId'],send['loaderId'])!=(frame,loader) or response['status']!=204 or not (
                started<=sent<at<=ended and sent<=finished<=action['revocationControl']['startedAt']<=ended):
            return None

    events=[row for row in trace['sockets'] if row.get('requestId')==join['requestId']]
    opening=one(events,lambda row:row['kind']=='created')
    error=one(events,lambda row:row['kind']=='error')
    closed=one(events,lambda row:row['kind']=='closed')
    if (not opening or not error or not closed or any(row['kind'] not in ('created','willSend','error','handshake','closed') for row in events)
            or opening['url']!=call['url'] or opening['tokens']!=old_tokens or error['errorMessage']!=CONNECTING_CLOSE_MESSAGE
            or not started<=opening['at']<=min(received,ended) or not at-1<=error['at']<=closed['at']<=min(at+100,ended)
            or not max(send['timestamp'] for send,_ in completed)<error['timestamp']<=closed['timestamp']):
        return None
    initiator=resolved_initiator(opening)
    if not native_stack(initiator,scripts,'sdk') or not current_stack(opening,initiator,frame,loader):
        return None
    constructor=initiator['stack']['callFrames'][:2]
    if [(row['scriptId'],row.get('functionName'),row['lineNumber'],row['columnNumber']) for row in constructor]!=[
            (join['callerScriptId'],'value',1,672564),(join['callerScriptId'],'',1,673539)]:
        return None

    browser=raw['sockets'][join['socketIndex']]
    guid=browser.get('playwrightGuid')
    auth=one(raw['authenticationSockets'],lambda row:row.get('playwrightGuid')==guid) if isinstance(guid,str) and guid else None
    warning=raw['console'][join['consoleIndex']]
    if (not auth or auth.get('url')!=call['url'] or auth.get('tokens')!=old_tokens or abs(auth['at']-browser['createdAt'])>=100
            or not isinstance(browser.get('closedAt'),(int,float)) or abs(browser['closedAt']-closed['at'])>=100
            or browser.get('sentFrames')!=0 or browser.get('receivedFrames')!=0
            or browser.get('errors')!=[CONNECTING_CLOSE_MESSAGE] or join['errorIndex']!=0 or warning.get('type')!='warning'
            or warning.get('url')!=capture['url'] or not abs(warning['at']-error['at'])<100
            or not re.fullmatch(r"WebSocket connection to '[^']+' failed: "+re.escape(CONNECTING_CLOSE_MESSAGE),warning['text'])):
        return None

    kind=CONNECTING_CLOSE_KIND
    if any(row['kind']=='handshake' for row in events):
        # The browser already closed its connecting socket when this pending
        # Upgrade response arrived. A handshake sent after revoke stays unqualified.
        pending=one(events,lambda row:row['kind']=='willSend')
        upgrade=one(events,lambda row:row['kind']=='handshake')
        if not pending or not upgrade or upgrade.get('status')!=101:
            return None
        clocks=(pending.get('wallTime'),pending.get('timestamp'),pending.get('at'),upgrade.get('timestamp'),upgrade.get('at'))
        if not all(type(value) in (int,float) and math.isfinite(value) for value in clocks):
            return None
        socket_wall,socket_send,send_at,upgrade_stamp,upgrade_at=clocks
        socket_host=socket_wall*1000-chromium_lead
        sends=[send['timestamp'] for send,_ in completed]
        revokes=[response['timestamp'] for _,response in completed]
        if (not max(sends)<socket_send<min(revokes)<=max(revokes)<error['timestamp']<upgrade_stamp<closed['timestamp']
                or not started<=socket_host<=at+1
                or socket_host+(error['timestamp']-socket_send)*1000<at-1
                or not opening['at']<=send_at<=error['at']<=upgrade_at<=closed['at']
                or abs(send_at-browser['createdAt'])>=100 or abs(socket_host-send_at)>=100):
            return None
        kind=CONNECTING_LATE_UPGRADE_KIND
    return {key:join[key] for key in ('socketIndex','errorIndex','consoleIndex','requestId')} | {'kind':kind}


def candidate_joins(raw, bootstrap, authority, run_dir, root, consumed, verified_v2=None,*,account_switch=None,verified_logout=None,seeded_phases=None,close_evidence=None):
    """Compute candidate joins for review; results are never accepted by release gates."""
    trace=raw.get('nativeAuthTrace') or {};scripts=verified_v2 if verified_v2 is not None else verified_scripts(trace,authority,root,run_dir,consumed);base=authority['base'];sockets=trace.get('sockets',[])
    def rows(name):
        value=raw.get(name,[]);return value if isinstance(value,list) else []
    def tokens(row,token):
        values=row.get('tokens') if isinstance(row,dict) else None
        return isinstance(values,list) and bool(values) and all(isinstance(item,dict) and item.get('sha256')==token for item in values)
    def actor_response(action):
        result=[]
        for row in rows('authenticationResponses'):
            fields=row.get('fields') or {};body=artifact(row,run_dir,root,consumed)
            if row.get('status')==200 and isinstance(body,dict) and uid((body.get('User') or {}).get('Id'))==uid(action.get('userId')) and uid(body.get('ServerId'))==uid(bootstrap.get('serverId')) and isinstance(body.get('AccessToken'),str) and sha(body['AccessToken'].encode())==action.get('tokenSha256') and uid(fields.get('userId'))==uid(action.get('userId')) and uid(fields.get('serverId'))==uid(bootstrap.get('serverId')) and fields.get('tokenSha256')==action.get('tokenSha256') and action['start']<=row.get('at',0)<=action['completedAt']:result.append(row)
        return len(result)==1
    def document_at(frame,at):
        events=sorted((x for x in trace.get('frameNavigations',[]) if isinstance(x,dict) and x.get('frameId')==frame and isinstance(x.get('at'),(int,float)) and x['at']<=at),key=lambda x:x['at'],reverse=True)
        return events[0].get('loaderId') if events and (len(events)==1 or events[0]['at']>events[1]['at']) else None
    def source_document(row,frame,loader):
        stack=(resolved_initiator(row) or {}).get('stack') or {};frames=stack.get('callFrames') or [];script=scripts.get(frames[0].get('scriptId')) if frames else None;context=one(trace.get('contexts',[]),lambda x:script and x.get('id')==script.get('executionContextId'))
        if not context or not isinstance(context.get('at'),(int,float)) or context['at']>row['at'] or (context.get('auxData') or {}).get('frameId')!=frame or document_at(frame,context['at'])!=loader:return False
        return not any(isinstance(x.get('at'),(int,float)) and context['at']<=x['at']<=row['at'] and (x.get('kind')=='cleared' or x.get('kind')=='destroyed' and x.get('executionContextId')==context.get('id')) for x in trace.get('contextEvents',[]) if isinstance(x,dict))
    def current_logout_stack(revoke,initiator,frame,loader):
        at=revoke.get('at')
        if not isinstance(at,(int,float)) or not math.isfinite(at) or document_at(frame,at)!=loader:
            return False
        stack=initiator['stack']
        while stack:
            for item in stack['callFrames']:
                sid=item.get('scriptId')
                script=scripts.get(sid) or (verified_logout or {}).get(sid)
                if not script:
                    return False
                context=one(trace.get('contexts',[]),lambda x:x.get('id')==script.get('executionContextId'))
                where=(context or {}).get('auxData') or {}
                started=(context or {}).get('at')
                if not where.get('isDefault') or where.get('frameId')!=frame or not isinstance(started,(int,float)) or not started<=at or document_at(frame,started)!=loader:
                    return False
                if any(started<=event.get('at',0)<=at and (event.get('kind')=='cleared' or event.get('kind')=='destroyed' and event.get('executionContextId')==context['id']) for event in trace.get('contextEvents',[]) if isinstance(event,dict)):
                    return False
            stack=stack.get('parent')
        return True
    def wrapped_revocation_pair(wrapped,direct,action,*,direct_status=204):
        revoke,_,browser,_,_=wrapped
        other,_,companion,_,initiator=direct
        frame,loader=revoke.get('frameId'),revoke.get('loaderId')
        if not frame or not loader or frame!=other.get('frameId') or loader!=other.get('loaderId') or revoke['requestId']==other['requestId'] or browser.get('requestGuid')==companion.get('requestGuid') or not native_stack(initiator,scripts,'sdk'):
            return False
        before=action.get('preRevocationControl') or {}
        device,header=before.get('deviceIdSha256'),before.get('headerSha256')
        if not isinstance(device,str) or not re.fullmatch('[a-f0-9]{64}',device) or not isinstance(header,dict) or set(header)!={'authorization'} or not re.fullmatch('[a-f0-9]{64}',str(header['authorization'])):
            return False
        expected_tokens=[{'header':'authorization','sha256':action['tokenSha256']}]
        for proof,status in ((wrapped,204),(direct,direct_status)):
            post,response,pw,sent,stack=proof
            start=post.get('wallTime')
            request_stamp,response_stamp=post.get('timestamp'),response.get('timestamp')
            cdp_at,pw_at,sent_at=post.get('at'),pw.get('at'),sent.get('at')
            if not all(type(value) in (int,float) and math.isfinite(value) for value in (start,request_stamp,response_stamp,cdp_at,pw_at,sent_at)) or request_stamp>response_stamp or not action['start']<=start*1000+(response_stamp-request_stamp)*1000<=action['completedAt']:
                return False
            if response.get('status')!=status or response.get('url')!=post['url'] or response.get('frameId')!=frame or response.get('loaderId')!=loader:
                return False
            # These observers timestamp delivery. CDP's network clock orders revocation above.
            if not pw.get('requestGuid') or pw.get('method')!='POST' or pw.get('url')!=post['url'] or pw.get('status')!=status or pw.get('body','missing') is not None or not abs(pw_at-cdp_at)<100 or not abs(sent_at-pw_at)<100:
                return False
            if sent.get('method')!='POST' or sent.get('url')!=post['url'] or any(row.get('queryParameters')!=[] or row.get('tokens')!=expected_tokens or row.get('deviceIdSha256')!=device or row.get('headerSha256')!=header for row in (post,sent)):
                return False
            if not current_logout_stack(post,stack,frame,loader):
                return False
        return True
    def overlapping_logout_pair(wrapped,direct,action):
        if not wrapped_revocation_pair(wrapped,direct,action,direct_status=401):
            return None
        revoke,done,browser,_,initiator=direct
        first,finished,_,_,_=wrapped
        if not first['timestamp']<revoke['timestamp']<finished['timestamp']<done['timestamp']:
            return None
        completed_at=revoke['wallTime']*1000+(done['timestamp']-revoke['timestamp'])*1000
        controlled_at=(action.get('revocationControl') or {}).get('startedAt')
        if (type(controlled_at) not in (int,float) or not math.isfinite(controlled_at)
                or not completed_at<=controlled_at):
            return None
        for proof in (wrapped,direct):
            post,response,pw,sent,_=proof
            if (one(trace['requests'],lambda row:row.get('requestId')==post['requestId']) is not post
                    or one(trace['responses'],lambda row:row.get('requestId')==post['requestId']) is not response
                    or one(rows('requests'),lambda row:row.get('nativeRequestId')==post['requestId']) is not pw
                    or one(rows('requests'),lambda row:row.get('requestGuid')==pw['requestGuid']) is not pw
                    or one(rows('authenticationRequests'),lambda row:row.get('requestGuid')==pw['requestGuid']) is not sent):
                return None
        stack=initiator['stack']
        transport=[('instrumentation','XMLHttpRequest.send',14,225),
                   *[('axios',name,1,column) for name,column in (
                       ('',49738),('xhr',47637),('Mr',73137),('value',80616),
                       ('',78198),('',76160),('',77010),('$r',77193),('a',78760),
                       ('',78821),('t',78700),('value',78858),('',177))],
                   *[('sdk','',1,column) for column in (30498,505391,511708)]]
        logout=[('sdk','value',1,511683),('sdk','',1,515421),('sdk','value',1,515435),
                ('main','P',1,224978),('main','s.logout',1,230393)]
        def locations(frames):
            return [(scripts[item['scriptId']]['kind'],item.get('functionName'),
                     item['lineNumber'],item['columnNumber']) for item in frames]
        parent=stack.get('parent') or {}
        if (locations(stack['callFrames'])!=transport or parent.get('description')!='Promise.then'
                or locations(parent.get('callFrames',[]))[:len(logout)]!=logout):
            return None
        message='Failed to load resource: the server responded with a status of 401 (Unauthorized)'
        def diagnostic(row):
            at=row.get('at')
            return (row.get('url')==revoke['url'] and type(at) in (int,float) and math.isfinite(at)
                    and completed_at<=at<completed_at+100 and at<=action['completedAt'])
        bad=one([{'index':i,**row} for i,row in enumerate(rows('badResponses'))],
                lambda row:row.get('status')==401 and diagnostic(row))
        console=one([{'index':i,**row} for i,row in enumerate(rows('console'))],
                    lambda row:row.get('type')=='error' and row.get('text')==message and diagnostic(row))
        if not bad or not console:
            return None
        return {'httpIndex':bad['index'],'consoleIndex':console['index'],'requestId':revoke['requestId'],
                'kind':'seeded-native-logout-overlap'}
    def current_user(action):
        found=[]
        for row in rows('authenticationCurrentUsers'):
            body=artifact(row,run_dir,root,consumed)
            headers=one(rows('authenticationRequests'),lambda x:x.get('requestGuid')==row.get('requestGuid'))
            browser=one(rows('requests'),lambda x:x.get('requestGuid')==row.get('requestGuid') and x.get('status')==200 and x.get('method')=='GET')
            cdp=one(trace.get('requests',[]),lambda x:browser and x.get('requestId')==browser.get('nativeRequestId') and x.get('url')==row.get('url') and x.get('method')=='GET')
            response=one(trace.get('responses',[]),lambda x:cdp and x.get('requestId')==cdp.get('requestId') and x.get('status')==200)
            if isinstance(body,dict) and uid(body.get('Id'))==uid(action.get('userId'))==uid(row.get('userId')) and headers and tokens(headers,action.get('tokenSha256')) and cdp and response and action['start']<=row.get('at',0)<=action['completedAt'] and cdp.get('loaderId') and cdp['loaderId']==document_at(cdp.get('frameId'),row['at']):found.append(cdp)
        return found
    def healthy(action,frames):
        found=[]
        browser_sockets=rows('sockets')
        authentication_sockets=rows('authenticationSockets')
        ledgers=(browser_sockets,authentication_sockets)
        auth_by_guid=None
        if any(isinstance(item,dict) and 'playwrightGuid' in item for ledger in ledgers for item in ledger):
            for ledger in ledgers:
                guids=[item.get('playwrightGuid') if isinstance(item,dict) else None for item in ledger]
                if any(not isinstance(guid,str) or not guid or guid!=guid.strip() for guid in guids) or len(set(guids))!=len(guids):
                    return False
            auth_by_guid={item['playwrightGuid']:item for item in authentication_sockets}

        def has_auth_observation(row,browser):
            if auth_by_guid is not None:
                observed=auth_by_guid.get(browser['playwrightGuid'])
                if not observed or observed.get('url')!=row.get('url') or not tokens(observed,action.get('tokenSha256')):
                    return False
                at,created_at=observed.get('at'),browser.get('createdAt')
                return all(type(value) in (int,float) and math.isfinite(value) for value in (at,created_at)) and abs(at-created_at)<100
            matches=[item for item in authentication_sockets if item.get('url')==row.get('url') and tokens(item,action.get('tokenSha256')) and abs(item.get('at',0)-row['at'])<100]
            matches.sort(key=lambda item:abs(item['at']-row['at']))
            return bool(matches and (len(matches)==1 or abs(matches[0]['at']-row['at'])<abs(matches[1]['at']-row['at'])))

        for row in sockets:
            if not isinstance(row,dict) or row.get('kind')!='created' or row.get('url')!=base.replace('http:','ws:')+'socket' or not action['start']<=row.get('at',0)<=action['completedAt'] or not tokens(row,action.get('tokenSha256')) or not native_stack(resolved_initiator(row),scripts,'sdk'):continue
            if verified_v2 is not None and any(isinstance(event,dict) and event.get('kind')=='closed' and event.get('requestId')==row.get('requestId') and event.get('at',0)<=action['completedAt'] for event in sockets):continue
            rid=row.get('requestId');handshake=one(sockets,lambda x:x.get('kind')=='handshake' and x.get('requestId')==rid and x.get('status')==101 and x.get('at',0)<=action['completedAt'])
            received=[]
            for event in sockets:
                try:
                    if event.get('kind')=='frame' and event.get('requestId')==rid and event.get('opcode')==1 and event.get('at',0)<=action['completedAt'] and json.loads(event.get('payloadData','')).get('MessageType')=='KeepAlive':received.append(event)
                except (AttributeError,TypeError,ValueError):pass
            same=one(browser_sockets,lambda x:x.get('url','').split('?')[0]==row.get('url') and abs(x.get('createdAt',0)-row['at'])<100 and (not x.get('closedAt') or verified_v2 is not None and x.get('closedAt')>action['completedAt']) and not x.get('errors') and x.get('receivedFrames',0)>0)
            frame=context_frame(resolved_initiator(row))
            loader=document_at(frame,row['at']) if frame else None
            if handshake and received and same and frame and loader and source_document(row,frame,loader) and has_auth_observation(row,same) and any(item.get('frameId')==frame and item.get('loaderId')==loader for item in frames):found.append(row)
        return len(found)==1 and bool(frames)
    def context_frame(initiator):
        stack=(initiator or {}).get('stack') or {};frames=stack.get('callFrames') or []
        if not frames:return None
        script=scripts.get(frames[0].get('scriptId'));context=one(trace.get('contexts',[]),lambda x:script and x.get('id')==script.get('executionContextId'))
        return (context.get('auxData') or {}).get('frameId') if context else None
    def logout_ancestor(event):
        stack=(resolved_initiator(event) or {}).get('stack')
        while isinstance(stack,dict):
            for frame in stack.get('callFrames',[]):
                script=scripts.get(frame.get('scriptId')) if isinstance(frame,dict) else None
                if script and script.get('kind')=='main' and frame.get('functionName')=='s.logout' and frame.get('url')==script.get('url'):return True
            stack=stack.get('parent')
        return False
    def async_refresh(browser,headers,cdp,action,later):
        try:
            literal=sha(b'null');device=action['preRevocationControl']['deviceIdSha256'];frame=context_frame(resolved_initiator(cdp));loader=document_at(frame,cdp['at']);stack=resolved_initiator(cdp)['stack'];frames=[]
            while stack:frames.extend(stack['callFrames']);stack=stack.get('parent')
            ordered=[('instrumentation','XMLHttpRequest.send',12,225),('axios','xhr',1,47637),('axios','Mr',1,73137),('sdk','',1,30498),('sdk','',1,611583),('sdk','',1,618061),('sdk','value',1,618036),('native:78701.10911a248782664da343.chunk.js','queryFn',0,78612)];position=-1
            for kind,name,line,column in ordered:
                matches=[i for i,f in enumerate(frames) if i>position and (scripts.get(f.get('scriptId')) or {}).get('kind')==kind and f.get('functionName')==name and f.get('lineNumber')==line and f.get('columnNumber')==column]
                if not matches:return False
                position=matches[0]
            def exact(kind,digest):return any((scripts.get(f.get('scriptId')) or {}).get('kind')==kind and (scripts.get(f.get('scriptId')) or {}).get('sha256')==digest for f in frames)
            if browser.get('url')!=base+'System/Info' or browser.get('body','missing') is not None or headers.get('queryParameters')!=[] or cdp.get('queryParameters')!=[] or headers.get('tokens')!=[{'header':'authorization','sha256':literal}] or any(x.get('tokenSha256')==literal for x in actions) or logout_ancestor(cdp) or not native_stack(resolved_initiator(cdp),scripts,'sdk') or not frame or cdp.get('frameId')!=frame or cdp.get('loaderId')!=loader or not source_document(cdp,frame,loader):return False
            chunk='native:78701.10911a248782664da343.chunk.js'
            mui=any((scripts.get(f.get('scriptId')) or {}).get('kind')=='native:node_modules.@mui.material.bundle.js' and f.get('functionName')=='value' and f.get('lineNumber')==0 and f.get('columnNumber')==108132 for f in frames[position+1:]) and exact('native:node_modules.@mui.material.bundle.js','847f30b3ac3d7a6f6eddab89f1ddf4d1c89dacc399d21b6c448455f97db7649d')
            def has_anchor(part,column):return any((scripts.get(f.get('scriptId')) or {}).get('kind')==chunk and f.get('functionName')=='' and f.get('lineNumber')==0 and f.get('columnNumber')==column for f in (part or {}).get('callFrames',[]))
            resize=False;part=resolved_initiator(cdp)['stack']
            while part:
                parent=part.get('parent') or {}
                if part.get('description')=='postMessage' and has_anchor(part,71595) and parent.get('description')=='requestAnimationFrame' and has_anchor(parent,71193) and any(any(f is a for a in part['callFrames']) and (scripts.get(f.get('scriptId')) or {}).get('kind')==chunk and f.get('functionName')=='' and f.get('lineNumber')==0 and f.get('columnNumber')==71595 for f in frames[position+1:]):resize=True
                part=part.get('parent')
            resize=resize and all((kind:=(scripts.get(f.get('scriptId')) or {}).get('kind')) in ('instrumentation','axios','sdk') or isinstance(kind,str) and kind.startswith('native:') for f in frames)
            if not exact(chunk,'e1d543f94450b1d8d58f5021527b42d36675798064df2e7702c6a37d74ec6e08') or not (mui or resize):return False
            # Additional async Native frames are allowed only when each source
            # and its execution context remain current in this same document.
            def all_current(row,frame_id,loader_id):
                initiator=resolved_initiator(row)
                if not native_stack(initiator,scripts,'sdk'):return False
                stack=initiator['stack']
                while stack:
                    for item in stack['callFrames']:
                        script=scripts.get(item.get('scriptId'));context=one(trace.get('contexts',[]),lambda x:script and x.get('id')==script.get('executionContextId'))
                        if not context or not (context.get('auxData') or {}).get('isDefault') or (context.get('auxData') or {}).get('frameId')!=frame_id or context.get('at',float('inf'))>row['at'] or document_at(frame_id,context['at'])!=loader_id or any(context['at']<=x.get('at',0)<=row['at'] and (x.get('kind')=='cleared' or x.get('kind')=='destroyed' and x.get('executionContextId')==context['id']) for x in trace.get('contextEvents',[])):return False
                    stack=stack.get('parent')
                return True
            if not all_current(cdp,frame,loader):return False
            def hashed(row,token):
                return bool(row and row.get('deviceIdSha256')==device and re.fullmatch('[a-f0-9]{64}',str((row.get('headerSha256') or {}).get('authorization') or '')) and row.get('tokens')==[{'header':'authorization','sha256':token}])
            def bridge(h,c,token):
                return hashed(h,token) and hashed(c,token) and h['headerSha256']['authorization']==c['headerSha256']['authorization']
            if not bridge(headers,cdp,literal) or uid(later.get('userId'))!=uid(action.get('userId')):return False
            def control(token,predicate):
                for row in rows('requests'):
                    if row.get('method')!='GET' or row.get('url')!=browser['url'] or row.get('status')!=200 or row.get('body','missing') is not None:continue
                    h=one(rows('authenticationRequests'),lambda x:x.get('requestGuid')==row.get('requestGuid'));c=one(trace.get('requests',[]),lambda x:x.get('requestId')==row.get('nativeRequestId') and x.get('url')==row.get('url') and x.get('method')=='GET');response=one(trace.get('responses',[]),lambda x:c and x.get('requestId')==c.get('requestId') and x.get('status')==200);f=context_frame(resolved_initiator(c)) if c else None;l=document_at(f,c.get('at',0)) if c else None
                    if not c or not response:continue
                    start=c['wallTime']*1000;end=start+(response['timestamp']-c['timestamp'])*1000
                    if start<=end and abs(row.get('at',0)-start)<100 and predicate(start,end) and h and h.get('queryParameters')==[] and h.get('tokens')==[{'header':'authorization','sha256':token}] and c.get('queryParameters')==[] and bridge(h,c,token) and native_stack(resolved_initiator(c),scripts,'sdk') and f==frame and c.get('frameId')==f and c.get('loaderId')==l and source_document(c,f,l) and all_current(c,f,l):return True
                return False
            auth=one(rows('authenticationResponses'),lambda x:x.get('status')==200 and (x.get('fields') or {}).get('tokenSha256')==later['tokenSha256'] and later['start']<=x.get('at',0)<=later['completedAt'])
            return bool(auth and control(action['tokenSha256'],lambda start,end:end<action['start']) and control(later['tokenSha256'],lambda start,end:auth['at']<=start<=end<=later['completedAt']))
        except (KeyError,TypeError,ValueError,AttributeError):return False
    starts=[];http=[];actions=rows('authenticationActions')
    for action in actions:
        if not isinstance(action,dict) or action.get('completed') is not True or not isinstance(action.get('start'),(int,float)) or not isinstance(action.get('completedAt'),(int,float)) or action['completedAt']<action['start'] or not re.fullmatch('[a-f0-9]{64}',str(action.get('tokenSha256') or '')) or not re.fullmatch('[a-f0-9]{32}',uid(action.get('userId'))):continue
        if 'offlineBounds' in authority and not authority['offlineBounds'][0]<=action['start']<=action['completedAt']<=authority['offlineBounds'][1]:continue
        if 'people' in authority and authority['people'].count(uid(action['userId']))!=1:continue
        native=action.get('nativeIdentity') or {}
        if action.get('kind')=='sign-in' and uid(action.get('serverId'))==uid(bootstrap.get('serverId')) and uid(native.get('serverId'))==uid(bootstrap.get('serverId')) and uid(native.get('uid'))==uid(action['userId']) and uid(native.get('userId'))==uid(action['userId']) and actor_response(action):
            current=current_user(action)
            if not healthy(action,current):continue
            tokenless=[row for row in sockets if isinstance(row,dict) and row.get('kind')=='created' and row.get('url')==base.replace('http:','ws:')+'socket' and row.get('tokens')==[] and action['start']<=row.get('at',0)<=action['completedAt']]
            if not tokenless or verified_v2 is None and len(tokenless)!=1:continue
            for created in tokenless:
                if not isinstance(created,dict) or created.get('kind')!='created' or created.get('url')!=base.replace('http:','ws:')+'socket' or created.get('tokens')!=[] or not action['start']<=created.get('at',0)<=action['completedAt'] or not native_stack(resolved_initiator(created),scripts,'sdk'):continue
                if verified_v2 is not None:
                    auth_rows=[row for row in rows('authenticationResponses') if row.get('status')==200 and (row.get('fields') or {}).get('tokenSha256')==action.get('tokenSha256') and action['start']<=row.get('at',0)<=action['completedAt']]
                    if len(auth_rows)!=1 or created['at']>=auth_rows[0]['at']:continue
                frame=context_frame(resolved_initiator(created))
                if not frame or not any(item.get('frameId')==frame for item in current):continue
                err=one(sockets,lambda x:x.get('kind')=='error' and x.get('requestId')==created.get('requestId') and x.get('errorMessage')=='Error during WebSocket handshake: Unexpected response code: 403')
                socket=one([{'index':i,**x} for i,x in enumerate(rows('sockets')) if isinstance(x,dict)],lambda x:x.get('url')==created['url'] and abs(x.get('createdAt',0)-created['at'])<100 and x.get('errors')==['Error during WebSocket handshake: Unexpected response code: 403'])
                console=one([{'index':i,**x} for i,x in enumerate(rows('console')) if isinstance(x,dict)],lambda x:err and x.get('type')=='error' and 'Unexpected response code: 403' in x.get('text','') and abs(x.get('at',0)-err.get('at',0))<100 and x.get('url') in [s['url'] for s in scripts.values() if s['kind']=='sdk'])
                if err and socket and console:starts.append({'socketIndex':socket['index'],'errorIndex':0,'consoleIndex':console['index'],'requestId':created['requestId']})
        elif action.get('kind')=='sign-out' and uid((action.get('nativeBefore') or {}).get('uid'))==uid(action['userId']) and uid((action.get('nativeBefore') or {}).get('serverId'))==uid(bootstrap.get('serverId')) and action.get('remainingTokenSha256') is None:
            if verified_v2 is not None:
                revokes=[x for x in trace.get('requests',[]) if isinstance(x,dict) and x.get('method')=='POST' and x.get('url')==base+'Sessions/Logout' and action['start']<=x.get('wallTime',0)*1000<=action['completedAt']]
                direct=[]
                wrapped=[]
                for revoke in revokes:
                    done=one(trace.get('responses',[]),lambda x:x.get('requestId')==revoke.get('requestId') and x.get('status') in [200,204,401]);browser=one(rows('requests'),lambda x:x.get('nativeRequestId')==revoke.get('requestId') and x.get('status') in [200,204,401]);headers=one(rows('authenticationRequests'),lambda x:browser and x.get('requestGuid')==browser.get('requestGuid'))
                    if not done or not headers or not tokens(headers,action['tokenSha256']):
                        continue
                    initiator=resolved_initiator(revoke)
                    proof=(revoke,done,browser,headers,initiator)
                    if native_stack(initiator,scripts,'sdk') or native_stack(initiator,scripts,'main'):
                        direct.append(proof)
                    elif wrapped_legacy_stack(initiator,scripts,verified_logout,authority.get('logoutCaller',('P',224952,230393))):
                        wrapped.append(proof)
                overlap=None
                if wrapped and len(revokes)==2 and len(wrapped)==1 and len(direct)==1:
                    overlap=overlapping_logout_pair(wrapped[0],direct[0],action)
                if wrapped and (len(revokes)!=2 or len(wrapped)!=1 or len(direct)!=1
                                or not overlap and not wrapped_revocation_pair(wrapped[0],direct[0],action)):
                    continue
                if not overlap and any(proof[1].get('status') not in (200,204) for proof in direct+wrapped):
                    continue
                completed=[(proof[0],proof[1]) for proof in direct+wrapped]
                later_actions=[x for x in actions if x.get('kind')=='sign-in' and x.get('completed') is True and x.get('start',0)>=action['completedAt']]
                later=min(later_actions,key=lambda x:x['start']) if later_actions else None;native=later.get('nativeIdentity') if later else None;control=action.get('revocationControl') or {};before_control=action.get('preRevocationControl') or {}
                if not revokes or len(completed)!=len(revokes) or not later or 'people' in authority and authority['people'].count(uid(later.get('userId')))!=1 or later.get('tokenSha256')==action.get('tokenSha256') or not isinstance(native,dict) or uid(native.get('uid'))!=uid(later.get('userId')) or uid(native.get('userId'))!=uid(later.get('userId')) or uid(native.get('serverId'))!=uid(bootstrap.get('serverId')) or not actor_response(later):continue
                later_users=current_user(later)
                if not healthy(later,later_users):continue
                if control.get('method')!='GET' or control.get('url')!=base+'Users/'+action['userId'] or control.get('tokenSha256')!=action['tokenSha256'] or control.get('status')!=401 or not action['start']<=control.get('startedAt',0)<=control.get('completedAt',0)<=action['completedAt']:continue
                pre_body=artifact(before_control,run_dir,root,consumed)
                if before_control.get('method')!='GET' or before_control.get('url')!=control.get('url') or before_control.get('status')!=200 or not isinstance(pre_body,dict) or uid(pre_body.get('Id'))!=uid(action['userId']) or uid(before_control.get('userId'))!=uid(action['userId']) or before_control.get('tokenSha256')!=action['tokenSha256'] or not before_control.get('headerSha256') or before_control.get('headerSha256')!=control.get('headerSha256') or not before_control.get('deviceIdSha256') or before_control.get('deviceIdSha256')!=control.get('deviceIdSha256') or not action['start']<=before_control.get('startedAt',0)<=before_control.get('completedAt',0)<=min(x[0]['wallTime']*1000 for x in completed):continue
                revoked=min(revoke['wallTime']*1000+(done['timestamp']-revoke['timestamp'])*1000 for revoke,done in completed)
                socket_url=base.replace('http:','ws:')+'socket'
                def url_token(value):
                    try:
                        params=[v for k,v in parse_qsl(urlsplit(value).query,keep_blank_values=True) if re.fullmatch(r'api_?key|token|access_token',k,re.I)]
                        return None if not params else sha(params[0].encode()) if len(params)==1 else False
                    except (ValueError,TypeError):return False
                failed=[x for x in sockets if isinstance(x,dict) and x.get('kind')=='created' and x.get('url')==socket_url and revoked<=x.get('at',0)<=action['completedAt'] and isinstance(x.get('tokens'),list) and len(x['tokens'])<=1 and (not x['tokens'] or tokens(x,action['tokenSha256'])) and one(sockets,lambda e:e.get('kind')=='error' and e.get('requestId')==x.get('requestId') and e.get('errorMessage')=='Error during WebSocket handshake: Unexpected response code: 403' and x['at']<=e.get('at',0)<=action['completedAt'])]
                wanted=[{'at':x['at'],'tokenSha256':x['tokens'][0]['sha256'] if x['tokens'] else None} for x in failed]
                auth_events=[{'index':i,'at':x['at'],'playwrightGuid':x.get('playwrightGuid'),'tokenSha256':None if x.get('tokens')==[] else x['tokens'][0].get('sha256')} for i,x in enumerate(rows('authenticationSockets')) if isinstance(x,dict) and x.get('url')==socket_url and isinstance(x.get('tokens'),list) and len(x['tokens'])<=1]
                browser_events=[]
                for i,row in enumerate(rows('sockets')):
                    if not isinstance(row,dict) or row.get('url','').split('?')[0]!=socket_url or row.get('errors')!=['Error during WebSocket handshake: Unexpected response code: 403']:continue
                    nearby=sorted([x for x in auth_events if abs(x['at']-row['createdAt'])<100],key=lambda x:abs(x['at']-row['createdAt']))
                    if not nearby or len(nearby)>1 and abs(nearby[0]['at']-row['createdAt'])==abs(nearby[1]['at']-row['createdAt']):continue
                    seen=nearby[0]
                    if ('?' in row['url'])!=bool(seen['tokenSha256']):continue
                    browser_events.append({'index':i,'at':row['createdAt'],'playwrightGuid':row.get('playwrightGuid'),'tokenSha256':seen['tokenSha256'],'seenIndex':seen['index']})
                failed_errors=[one(sockets,lambda e:e.get('kind')=='error' and e.get('requestId')==x['requestId'] and e.get('errorMessage')=='Error during WebSocket handshake: Unexpected response code: 403' and x['at']<=e.get('at',0)<=action['completedAt']) for x in failed]
                console_events=[]
                for i,row in enumerate(rows('console')):
                    if not isinstance(row,dict) or row.get('type')!='error' or 'Unexpected response code: 403' not in row.get('text','') or row.get('url') not in [s['url'] for s in scripts.values() if s['kind']=='sdk']:continue
                    match=re.search(r"WebSocket connection to '([^']+)' failed:",row.get('text',''));value=url_token(match.group(1)) if match else False
                    if value is not False:console_events.append({'index':i,'at':row.get('at'),'tokenSha256':value})
                socket_pairs=pair_failed_sockets(wanted,browser_events);auth_pairs=pair_failed_sockets(wanted,auth_events);console_pairs=pair_failed_sockets([{'at':event['at'],'tokenSha256':wanted[i]['tokenSha256']} for i,event in enumerate(failed_errors)],console_events)
                if seeded_phases is not None and (socket_pairs is None or auth_pairs is None) and console_pairs is not None:
                    sent_pairs=sent_socket_pairs(failed,failed_errors,sockets,browser_events,auth_events,action['completedAt'])
                    if sent_pairs is not None:socket_pairs,auth_pairs=sent_pairs
                if socket_pairs is not None and auth_pairs is not None and console_pairs is not None and all(next(x for x in browser_events if x['index']==index)['seenIndex']==auth_pairs[i] for i,index in enumerate(socket_pairs)):
                    for i,created in enumerate(failed):
                        frame=context_frame(resolved_initiator(created))
                        if native_stack(resolved_initiator(created),scripts,'sdk') and frame and any(context_frame(resolved_initiator(revoke))==frame for revoke,_ in completed) and any(item.get('frameId')==frame for item in current_user(later)):starts.append({'socketIndex':socket_pairs[i],'errorIndex':0,'consoleIndex':console_pairs[i],'requestId':created['requestId'],'kind':'logout-retry'})
                if seeded_phases is not None:
                    phase=one(seeded_phases,lambda row:row.get('start')==action['start'])
                    if (phase and len(wrapped)==1 and len(direct)==1 and phase['oldUser']==action['userId']
                            and phase['newUser']==later['userId'] and phase['oldToken']==action['tokenSha256']
                            and phase['newToken']==later['tokenSha256']):
                        if overlap:
                            http.append(overlap)
                        for created in sockets:
                            if (created.get('kind')!='created' or created.get('url')!=socket_url
                                    or not action['start']<=created.get('at',0)<revoked
                                    or not deferred_tokenless_retry(created,sockets,scripts,action,completed,current_logout_stack)):
                                continue
                            failure=one(sockets,lambda row:row.get('kind')=='error' and row.get('requestId')==created['requestId'])
                            paired=sent_socket_pairs([created],[failure],sockets,browser_events,auth_events,action['completedAt'])
                            console_pair=pair_failed_sockets([{'at':failure['at'],'tokenSha256':None}],console_events)
                            if paired and console_pair:
                                browser_ids,_=paired
                                browser=rows('sockets')[browser_ids[0]]
                                if browser.get('sentFrames')==0 and browser.get('receivedFrames')==0:
                                    starts.append({'socketIndex':browser_ids[0],'errorIndex':0,'consoleIndex':console_pair[0],
                                                   'requestId':created['requestId'],'kind':'logout-retry'})
                        http.extend(seeded_logout_http(raw,trace,scripts,base,{**phase,'bootstrap':bootstrap},action,
                                                       completed,current_logout_stack,verify_issuer=actor_response,
                                                       read_actor_artifact=lambda row:artifact(row,run_dir,root,consumed)))
                        close=seeded_connecting_close(raw,trace,scripts,base,action,completed,close_evidence,current_logout_stack)
                        if close:
                            frame,loader=completed[0][0]['frameId'],completed[0][0]['loaderId']
                            index=next(i for i,row in enumerate(actions) if row is action)
                            prior=actions[index-1] if index else None
                            if prior:
                                issued=(prior.get('kind')=='sign-in' and prior.get('completed') is True
                                        and prior.get('userId')==action['userId'] and prior.get('tokenSha256')==action['tokenSha256']
                                        and prior['completedAt']<=action['start'] and actor_response(prior))
                            else:
                                source=bootstrap.get('authenticationSource') or {}
                                issued=(bootstrap.get('kind')=='real authenticated persisted native session' and bootstrap.get('verified') is True
                                        and bootstrap.get('userId')==action['userId'] and bootstrap.get('tokenSha256')==action['tokenSha256']
                                        and source.get('endpoint')=='Users/AuthenticateByName' and source.get('status')==200)
                            old_doc=one(trace['frameNavigations'],lambda row:row['frameId']==frame and row['loaderId']==loader)
                            replacement=document_at(frame,later['completedAt'])
                            new_doc=one(trace['frameNavigations'],lambda row:row['frameId']==frame and row['loaderId']==replacement)
                            if (issued and old_doc and old_doc['at']<action['start'] and new_doc and replacement!=loader
                                    and action['completedAt']<=new_doc['at']<=later['completedAt']
                                    and later['userId']!=action['userId']
                                    and all((row.get('frameId'),row.get('loaderId'))==(frame,replacement) for row in later_users)):
                                old_reads=current_user({**action,'start':old_doc['at'],'completedAt':action['start']})
                                for row in old_reads:
                                    initiator=resolved_initiator(row)
                                    if ((row.get('frameId'),row.get('loaderId'))==(frame,loader)
                                            and all(row.get(key)==before_control[key] for key in ('deviceIdSha256','headerSha256'))
                                            and row.get('tokens')==[{'header':'authorization','sha256':action['tokenSha256']}]
                                            and native_stack(initiator,scripts,'main') and current_logout_stack(row,initiator,frame,loader)):
                                        starts.append(close)
                                        break
                    continue
                for browser in rows('requests'):
                    status=browser.get('status')
                    legacy_syncplay=(status==400 and authority.get('runtimeVersion')=='12.0' and account_switch
                                     and browser.get('url')==base+'SyncPlay/List')
                    if (status!=401 and not legacy_syncplay or browser.get('method')!='GET'
                            or browser.get('url') not in [base+'System/Info',base+'UserViews',base+'SyncPlay/List']):continue
                    headers=one(rows('authenticationRequests'),lambda x:x.get('requestGuid')==browser.get('requestGuid'));cdp=one(trace.get('requests',[]),lambda x:x.get('requestId')==browser.get('nativeRequestId') and x.get('url')==browser.get('url') and x.get('method')=='GET');response=one(trace.get('responses',[]),lambda x:cdp and x.get('requestId')==cdp.get('requestId') and x.get('status')==status)
                    if not headers or not isinstance(headers.get('tokens'),list) or not isinstance(headers.get('queryParameters'),list) or any(re.search(r'^(?:api_?key|token|access_token)$',str(x.get('name','')),re.I) for x in headers['queryParameters'] if isinstance(x,dict)) or not cdp or not response or not native_stack(resolved_initiator(cdp),scripts,'sdk'):continue
                    if not isinstance(cdp.get('queryParameters'),list) or any(re.search(r'^(?:api_?key|token|access_token)$',str(x.get('name','')),re.I) for x in cdp['queryParameters'] if isinstance(x,dict)):continue
                    at=cdp['wallTime']*1000+(response['timestamp']-cdp['timestamp'])*1000
                    if not revoked<=cdp['wallTime']*1000<=at<=action['completedAt']<=later['start']:continue
                    frame=context_frame(resolved_initiator(cdp))
                    if legacy_syncplay:
                        roles=authority['roles']
                        actors=(uid(action['userId']),uid(later['userId']))
                        device=action['preRevocationControl']['deviceIdSha256']
                        if (actors!=account_switch or actors!=(roles.get('adult-history'),roles.get('shared-device-b'))
                                or not source_document(cdp,frame,cdp['loaderId']) or not logout_ancestor(cdp)
                                or browser.get('body') is not None or not re.fullmatch('[a-f0-9]{64}',device)
                                or any(packet.get('emptyTokenDeviceIdSha256')!=device for packet in (headers,cdp))
                                or headers['tokens']!=[] or 'tokens' in cdp or headers['queryParameters']!=[] or cdp['queryParameters']!=[]
                                or any(response.get(key)!=cdp.get(key) for key in ('url','frameId','loaderId'))):continue
                        stack=resolved_initiator(cdp)['stack'];callers=set()
                        while stack:
                            callers.update((f.get('functionName'),f.get('lineNumber'),f.get('columnNumber'))
                                           for f in stack['callFrames'] if scripts[f['scriptId']]['kind']=='main')
                            stack=stack.get('parent')
                        if not {('queryFn',1,388996),('s.logout',1,230088)}<=callers:continue
                    switched=account_switch_matches(account_switch,authority,bootstrap,action,later,headers,cdp,revokes) and source_document(cdp,frame,cdp.get('loaderId'))
                    values=headers['tokens'];sentinel=len(values)==1 and values[0].get('header')=='authorization' and literal_null_evidence({'tokenHashes':[x.get('sha256') for x in values],'issuedTokenHashes':[x.get('tokenSha256') for x in actions],'sdkHeaderSource':True,'logoutAncestor':logout_ancestor(cdp),'pre200':True,'post401':True,'sameIdentity':uid(later.get('userId'))==uid(action['userId']) or switched,'afterRevoke':True,'insideCompletedLogout':True,'laterActorRecovery':True})
                    refresh=not sentinel and async_refresh(browser,headers,cdp,action,later)
                    if values and not sentinel and not refresh:continue
                    detail='400 (Bad Request)' if legacy_syncplay else '401 (Unauthorized)'
                    bad=one([{'index':i,**x} for i,x in enumerate(rows('badResponses')) if isinstance(x,dict)],lambda x:x.get('status')==status and x.get('url')==cdp['url'] and abs(x.get('at',0)-at)<100);console=one([{'index':i,**x} for i,x in enumerate(rows('console')) if isinstance(x,dict)],lambda x:x.get('type')=='error' and x.get('url')==cdp['url'] and x.get('text')=='Failed to load resource: the server responded with a status of '+detail and abs(x.get('at',0)-at)<100)
                    if frame and cdp.get('frameId')==frame and bad and console:http.append({'httpIndex':bad['index'],'consoleIndex':console['index'],'requestId':cdp['requestId'],'kind':'native-anonymous-syncplay' if legacy_syncplay else 'native-async-system-info-refresh' if refresh else 'literal-null-sentinel' if sentinel else 'anonymous-post-logout'})
                continue
            revoke=one(trace.get('requests',[]),lambda x:x.get('method')=='POST' and x.get('url')==base+'Sessions/Logout' and action['start']<=x.get('wallTime',0)*1000<=action['completedAt'])
            done=one(trace.get('responses',[]),lambda x:revoke and x.get('requestId')==revoke.get('requestId') and x.get('status') in [200,204])
            revoke_browser=one(rows('requests'),lambda x:revoke and x.get('nativeRequestId')==revoke.get('requestId') and x.get('method')=='POST' and x.get('url')==revoke.get('url') and x.get('status') in [200,204]);revoke_header=one(rows('authenticationRequests'),lambda x:revoke_browser and x.get('requestGuid')==revoke_browser.get('requestGuid'))
            control=action.get('revocationControl') or {}
            later=one(actions,lambda x:x.get('kind')=='sign-in' and x.get('completed') is True and x.get('start',0)>=action['start'] and uid(x.get('userId'))!=uid(action['userId']))
            native=later.get('nativeIdentity') if later else None
            if not done or not revoke_header or not tokens(revoke_header,action['tokenSha256']) or not native_stack(resolved_initiator(revoke),scripts,'axios') or not later or not isinstance(native,dict) or uid(native.get('uid'))!=uid(later.get('userId')) or uid(native.get('userId'))!=uid(later.get('userId')) or uid(native.get('serverId'))!=uid(bootstrap.get('serverId')) or uid(later.get('serverId'))!=uid(bootstrap.get('serverId')) or not actor_response(later):continue
            revocation_at=revoke['wallTime']*1000+(done['timestamp']-revoke['timestamp'])*1000
            if control.get('method')!='GET' or control.get('url')!=base+'Users/'+action['userId'] or uid(control.get('userId'))!=uid(action['userId']) or control.get('tokenSha256')!=action['tokenSha256'] or control.get('status')!=401 or not isinstance(control.get('startedAt'),(int,float)) or not isinstance(control.get('completedAt'),(int,float)) or not revocation_at<=control['startedAt']<=control['completedAt']<=action['completedAt']:continue
            current=current_user(later)
            if not healthy(later,current):continue
            for browser in rows('requests'):
                if browser.get('status')!=401 or browser.get('method')!='GET' or browser.get('url') not in [base+'System/Info',base+'UserViews',base+'SyncPlay/List']:continue
                headers=one(rows('authenticationRequests'),lambda x:x.get('requestGuid')==browser.get('requestGuid'))
                cdp=one(trace.get('requests',[]),lambda x:x.get('requestId')==browser.get('nativeRequestId') and x.get('url')==browser.get('url') and x.get('method')=='GET')
                response=one(trace.get('responses',[]),lambda x:cdp and x.get('requestId')==cdp.get('requestId') and x.get('status')==401)
                if not headers or not tokens(headers,action['tokenSha256']) or not cdp or not response or not native_stack(resolved_initiator(cdp),scripts,'axios') or cdp.get('timestamp',float('inf'))>=done.get('timestamp',0) or not done.get('timestamp',0)<=response.get('timestamp',0) or not action['start']<=cdp.get('wallTime',0)*1000<=action['completedAt']:continue
                frame=context_frame(resolved_initiator(cdp));at=cdp['wallTime']*1000+(response['timestamp']-cdp['timestamp'])*1000
                if not action['start']<=at<=action['completedAt']:continue
                bad=one([{'index':i,**x} for i,x in enumerate(rows('badResponses')) if isinstance(x,dict)],lambda x:x.get('status')==401 and x.get('url')==cdp['url'] and abs(x.get('at',0)-at)<100)
                console=one([{'index':i,**x} for i,x in enumerate(rows('console')) if isinstance(x,dict)],lambda x:x.get('type')=='error' and x.get('url')==cdp['url'] and x.get('text')=='Failed to load resource: the server responded with a status of 401 (Unauthorized)' and abs(x.get('at',0)-at)<100)
                if frame and cdp.get('frameId')==frame and context_frame(resolved_initiator(revoke))==frame and revoke.get('frameId')==frame and bad and console:http.append({'httpIndex':bad['index'],'consoleIndex':console['index'],'requestId':cdp['requestId']})
    return {'startup':starts,'logout':http}

def script_parsed_source(script, source):
    """Bind the native parse hash to exact retained UTF-8 bytes, without decoding repairs."""
    if not isinstance(script, dict) or not isinstance(source, bytes):
        return False
    parsed = script.get('scriptParsed')
    if not isinstance(parsed, dict) or set(parsed) - {'hash', 'startLine', 'startColumn', 'endLine', 'endColumn', 'length', 'isLiveEdit'}:
        return False
    if (not isinstance(parsed.get('hash'), str) or not re.fullmatch(r'[a-f0-9]{64}', parsed['hash'])
            or parsed['hash'] != script.get('sha256') or parsed['hash'] != sha(source)
            or 'isLiveEdit' in parsed and parsed['isLiveEdit'] is not False):
        return False
    if any(type(parsed.get(key)) is not int or parsed[key] < 0
           for key in ['startLine', 'startColumn', 'endLine', 'endColumn']):
        return False
    try:
        text = source.decode('utf8')
    except UnicodeError:
        return False
    lines = re.split(r'\r\n|[\n\r\u2028\u2029]', text)
    if 'length' in parsed and (type(parsed['length']) is not int or parsed['length'] != len(text.encode('utf-16-le')) // 2):
        return False
    return (parsed['startLine'] == parsed['startColumn'] == 0 and parsed['endLine'] == len(lines)-1
            and parsed['endColumn'] == len(lines[-1].encode('utf-16-le')) // 2)


def audit_capture_v2(raw,root,run_dir,summary,consumed,authority=None,bootstrap=None,*,account_switch=None,seeded_phases=None):
    """Validate v2 capture provenance only. No returned row is an allowance."""
    from urllib.parse import unquote
    result={'startup':[],'logout':[],'problems':['Capture v2 is evidence only; no native-auth error is qualified'], 'capture':{'verifiedScriptIds':[],'unverifiedScripts':[],'tokenlessSockets':[]}}
    trace=raw.get('nativeAuthTrace') or {};authority=authority or source_authority(root,run_dir,summary,consumed)
    if not authority or trace.get('schema')!='native-auth-cdp/v2' or trace.get('browserVersion')!=authority['browserVersion'] or trace.get('errors') or raw.get('nativeAuthTraceError'):
        result['problems'].append('Owned authority or complete Chromium v2 capture unavailable');return result
    try:
        source_proof = trace.get('sourceProof')
        if 'sourceProof' in trace and source_proof != 'script-parsed-sha256/v1':
            raise ValueError('unknown loaded source proof')
        parsed_hash = source_proof == 'script-parsed-sha256/v1'
        source_commands = trace.get('commands', []) + (trace.get('closeCapture') or {}).get('commands', [])
        if parsed_hash and any(row.get('method') == 'Debugger.getScriptSource' for row in source_commands):
            raise ValueError('mixed loaded source proofs')
        if not parsed_hash and any('scriptParsed' in row for row in trace.get('scripts', []) + (trace.get('closeCapture') or {}).get('scripts', [])):
            raise ValueError('mixed loaded source proofs')
        helper=trace['helper'];helper_path=Path(helper['path']).resolve();helper_rel=helper_path.relative_to(Path(root).resolve()).as_posix()
        if helper_path.name!='native-auth-observer.js' or consumed.get(helper_rel)!=helper['sha256'] or sha(helper_path.read_bytes())!=helper['sha256']:raise ValueError('unbound producer')
        if not isinstance(trace.get('sessionId'),str) or not trace['sessionId'] or not isinstance(trace.get('pageGuid'),str) or not trace['pageGuid']:raise ValueError('session identity')
        first_documents=[row for row in trace.get('documentRequests',[]) if isinstance(row,dict) and isinstance(row.get('at'),(int,float))];first_at=min((row['at'] for row in first_documents),default=None)
        for method,params in [('Runtime.enable',{}),('Debugger.enable',{}),('Debugger.setAsyncCallStackDepth',{'maxDepth':32}),('Page.enable',{}),('Network.enable',{})]:
            cmd=one(trace.get('commands',[]),lambda x:x.get('method')==method and x.get('sessionId')==trace['sessionId'] and x.get('params')==params)
            if not cmd or cmd.get('error') or not isinstance(cmd.get('response'),dict) or not isinstance(cmd.get('startedAt'),(int,float)) or not isinstance(cmd.get('completedAt'),(int,float)) or cmd['completedAt']<cmd['startedAt'] or first_at is None or cmd['completedAt']>first_at:raise ValueError('observer setup '+method)
        navigation=trace.get('frameNavigations');documents=trace.get('documentRequests');contexts=trace.get('contexts')
        if not isinstance(navigation,list) or not isinstance(documents,list) or not isinstance(contexts,list) or not isinstance(trace.get('contextEvents'),list):raise ValueError('document/context capture')
        manifest=summary['nativeWebProfile']['files'];base=urlsplit(authority['base']);runtime=Path(authority['runtime'])/'jellyfin-web';instrumentation=trace['instrumentation'];creator=instrumentation['creator'];creator_path=Path(creator['path']).resolve();creator_rel=creator_path.relative_to(Path(root).resolve()).as_posix();instrument_bytes=raw_artifact(instrumentation['sourceArtifact'],run_dir,root,consumed)
        if creator_path.name!='metrics.js' or consumed.get(creator_rel)!=creator.get('sha256') or sha(creator_path.read_bytes())!=creator.get('sha256') or not instrument_bytes or sha(instrument_bytes)!=instrumentation.get('sha256') or instrumentation.get('url')!='velvetfin-test-instrumentation://metrics/init.js' or instrumentation.get('transport')!='pinned Playwright InitScript IIFE':raise ValueError('test instrumentation provenance')
        installed=raw_artifact(trace['installedPlugin'],run_dir,root,consumed) if trace.get('installedPlugin') else None
        if installed and sha(installed)!=summary.get('pluginDllSha256'):
            installed=None
        wrappers={}
        for script in trace.get('scripts',[]):
            if not isinstance(script,dict):continue
            kind=script.get('kind');sid=script.get('scriptId');command=one(trace.get('commands',[]),lambda x:x.get('method')=='Debugger.getScriptSource' and x.get('sessionId')==trace['sessionId'] and x.get('params')=={'scriptId':sid});context=one(contexts,lambda x:x.get('id')==script.get('executionContextId'));frame=(context.get('auxData') or {}).get('frameId') if context else None
            try:
                if script.get('sessionId')!=trace['sessionId'] or not isinstance(sid,str) or not frame:raise ValueError('script/context identity')
                if not parsed_hash:
                    if 'scriptParsed' in script or not command or command.get('error') or command.get('startedAt',0)<script.get('at',float('inf')) or command.get('completedAt',0)<command.get('startedAt',float('inf')):raise ValueError('script/command/context identity')
                    reply=raw_artifact(command['responseArtifact'],run_dir,root,consumed)
                    source=json.loads(reply)['scriptSource'].encode('utf8') if reply else None
                    if source is None or sha(source)!=script.get('sha256'):raise ValueError('executed source bytes')
                navs=[x for x in navigation if isinstance(x,dict) and x.get('frameId')==frame and isinstance(x.get('at'),(int,float)) and x['at']<=context.get('at',0)]
                if not navs:raise ValueError('context has no preceding native document')
                latest=max(x['at'] for x in navs);nav=one(navs,lambda x:x.get('at')==latest)
                doc=one(documents,lambda x:nav and x.get('frameId')==frame and x.get('loaderId')==nav.get('loaderId') and x.get('method')=='GET')
                nav_url=urlsplit(nav.get('url','') if nav else '');doc_url=urlsplit(doc.get('url','') if doc else '')
                if not nav or nav.get('parentId') or not (context.get('auxData') or {}).get('isDefault') or nav_url.scheme!=base.scheme or nav_url.netloc!=base.netloc or nav_url.path not in [base.path+'web',base.path+'web/',base.path+'web/index.html'] or (doc_url.scheme,doc_url.netloc,doc_url.path)!=(nav_url.scheme,nav_url.netloc,nav_url.path):raise ValueError('native top-level document identity')
                if any(isinstance(event,dict) and isinstance(event.get('at'),(int,float)) and context.get('at',0)<=event['at']<=script['at'] and (event.get('kind')=='cleared' or event.get('kind')=='destroyed' and event.get('executionContextId')==context.get('id')) for event in trace['contextEvents']) or any(isinstance(event,dict) and event.get('frameId')==frame and isinstance(event.get('at'),(int,float)) and nav['at']<event['at']<=script['at'] for event in navigation):raise ValueError('document or execution context changed before script capture')
                if parsed_hash:
                    if (any(type(row.get('at')) not in (int, float) or not math.isfinite(row['at'])
                            for row in (script, context)) or context['at'] > script['at']):
                        raise ValueError('native parse capture time')
                    if kind == 'instrumentation':
                        source = instrument_bytes
                    else:
                        served = []
                        for row in trace.get('sources', []):
                            if row.get('kind') != kind or row.get('url') != script.get('url') or row.get('status') != 200:
                                continue
                            response = one(trace.get('sourceResponses', []), lambda x:
                                x.get('requestId') == row.get('nativeRequestId') and x.get('url') == row.get('url')
                                and x.get('status') == 200 and x.get('frameId') == frame and x.get('loaderId') == nav.get('loaderId'))
                            body = raw_artifact(row.get('bodyArtifact') or {}, run_dir, root, consumed)
                            if (response and body is not None and row.get('sha256') == script.get('sha256') == sha(body)
                                    and row.get('bytes') == len(body) and doc['at'] <= response.get('at', 0) <= script['at']):
                                served.append(body)
                        if len(served) != 1:
                            raise ValueError('native parse has no exact served bytes')
                        source = served[0]
                    if not script_parsed_source(script, source):
                        raise ValueError('native parse hash differs from exact source bytes')
                if kind=='instrumentation':
                    if script.get('url')!=instrumentation['url'] or source!=instrument_bytes:raise ValueError('executed test instrumentation mismatch')
                else:
                    if kind==LOGOUT_ASSET_KIND:
                        asset_prefix=authority['base']+'web/velvetfin/velvetfin.js?v='
                        position=installed_logout_position(installed,source)
                        if not position or not re.fullmatch(re.escape(asset_prefix)+r'[a-f0-9]{12}',script['url']) or not one(trace['scripts'],lambda row:row.get('scriptId')==sid):
                            raise ValueError('installed logout wrapper source mismatch')
                        expected_sha=sha(source)
                    else:
                        filename=FILES.get(kind) if kind in FILES else kind[len('native:'):] if isinstance(kind,str) and kind.startswith('native:') else None
                        if not filename or Path(filename).name!=filename or not filename.endswith('.js'):raise ValueError('unknown source kind')
                        url=urlsplit(script['url'])
                        if url.scheme!=base.scheme or url.netloc!=base.netloc or unquote(url.path)!=base.path+'web/'+filename:raise ValueError('native source URL')
                        expected=one(manifest,lambda x:x.get('path')==filename);native=(runtime/filename).resolve();relative=native.relative_to(Path(root).resolve()).as_posix()
                        if native.parent!=runtime.resolve() or not expected or consumed.get(relative)!=expected.get('sourceSha256') or sha(native.read_bytes())!=expected.get('sourceSha256') or expected.get('configuredSha256')!=expected.get('sourceSha256') or len(source)!=expected.get('bytes') or sha(source)!=expected.get('sourceSha256'):raise ValueError('original manifest/runtime source mismatch')
                        expected_sha=expected['sourceSha256']
                    source_rows=[x for x in trace.get('sources',[]) if isinstance(x,dict) and x.get('kind')==kind and x.get('url')==script['url'] and x.get('status')==200]
                    matches=[]
                    for row in source_rows:
                        response=one(trace.get('sourceResponses',[]),lambda x:x.get('requestId')==row.get('nativeRequestId') and x.get('url')==row.get('url') and x.get('status')==200 and x.get('frameId')==frame and nav and x.get('loaderId')==nav.get('loaderId'))
                        body=raw_artifact(row.get('bodyArtifact') or {},run_dir,root,consumed)
                        if response and doc and body==source and row.get('sha256')==expected_sha and row.get('bytes')==len(body) and doc.get('at',float('inf'))<=response.get('at',0)<=script.get('at',0):matches.append(row)
                    if len(matches)!=1:raise ValueError('native response/document/loader join')
                if kind==LOGOUT_ASSET_KIND:
                    wrappers[sid]={**script,'applyPosition':position}
                else:
                    result['capture']['verifiedScriptIds'].append(sid)
            except (KeyError,TypeError,ValueError,OSError,UnicodeError,AttributeError) as error:
                result['capture']['unverifiedScripts'].append({'scriptId':sid,'kind':kind,'reason':str(error)})
        if wrappers:
            result['capture']['verifiedLogoutScriptIds']=sorted(wrappers)
        for index,socket in enumerate(raw.get('sockets',[])):
            if not isinstance(socket,dict) or '?' in socket.get('url','') or not socket.get('errors'):continue
            created=one(trace.get('sockets',[]),lambda x:x.get('kind')=='created' and x.get('url')==socket.get('url') and x.get('tokens')==[] and isinstance(x.get('at'),(int,float)) and abs(x['at']-socket.get('createdAt',0))<100)
            actions=[{'index':i,**action} for i,action in enumerate(raw.get('authenticationActions',[])) if isinstance(action,dict) and action.get('kind')=='sign-in' and action.get('completed') is True and isinstance(action.get('start'),(int,float)) and isinstance(action.get('completedAt'),(int,float)) and created and action['start']<=created['at']<=action['completedAt']]
            item={'socketIndex':index,'errorIndices':list(range(len(socket['errors']))),'requestId':created.get('requestId') if created else None,'actionIndex':actions[0]['index'] if len(actions)==1 else None,'note':'Observation only; no action, source or replacement allowance is inferred'}
            if created:
                initiator=resolved_initiator(created);stack=initiator.get('stack') if isinstance(initiator,dict) and initiator.get('type')=='script' else None;frames=[];depth=0
                while isinstance(stack,dict) and depth<64:
                    depth+=1
                    for frame in stack.get('callFrames',[]) if isinstance(stack.get('callFrames'),list) else []:
                        script=one(trace.get('scripts',[]),lambda x:x.get('scriptId')==frame.get('scriptId') and x.get('url')==frame.get('url')) if isinstance(frame,dict) else None
                        frames.append({'scriptId':frame.get('scriptId') if isinstance(frame,dict) else None,'kind':script.get('kind') if script else None,'sourceVerified':bool(script and script.get('scriptId') in result['capture']['verifiedScriptIds'])})
                    stack=stack.get('parent')
                item['stackFrames']=frames;item['resolvedParentChain']=initiator is not None and stack is None and bool(frames);item['allStackSourcesVerified']=bool(frames) and item['resolvedParentChain'] and all(frame['sourceVerified'] for frame in frames)
            if len(actions)==1:
                action=actions[0];responses=[row for row in raw.get('authenticationResponses',[]) if isinstance(row,dict) and row.get('status')==200 and (row.get('fields') or {}).get('tokenSha256')==action.get('tokenSha256') and isinstance(row.get('at'),(int,float)) and action['start']<=row['at']<=action['completedAt']+1000];item['authenticationResponseAt']=responses[0]['at'] if len(responses)==1 else None;item['createdBeforeAuthResponse']=created['at']<responses[0]['at'] if len(responses)==1 else None
                replacements=[row for row in trace.get('sockets',[]) if isinstance(row,dict) and row.get('kind')=='created' and row.get('at',0)>created['at'] and row.get('at',0)<=action['completedAt'] and isinstance(row.get('tokens'),list) and len(row['tokens'])==1 and row['tokens'][0].get('sha256')==action.get('tokenSha256')]
                item['replacementRequestId']=replacements[0].get('requestId') if len(replacements)==1 else None
                if len(replacements)==1:
                    rid=replacements[0]['requestId'];handshakes=[row for row in trace.get('sockets',[]) if isinstance(row,dict) and row.get('kind')=='handshake' and row.get('requestId')==rid and row.get('status')==101];item['replacement101Count']=len(handshakes)
                    frames=[]
                    for row in trace.get('sockets',[]):
                        try:
                            if isinstance(row,dict) and row.get('kind')=='frame' and row.get('requestId')==rid and row.get('opcode')==1 and json.loads(row.get('payloadData','')).get('MessageType')=='KeepAlive':frames.append(row)
                        except (ValueError,TypeError,AttributeError):pass
                    item['replacementKeepAliveCount']=len(frames)
            result['capture']['tokenlessSockets'].append(item)
        if trace.get('closeCapture') is not None:
            import native_close_evidence
            module=Path(native_close_evidence.__file__).resolve();relative=module.relative_to(Path(root).resolve()).as_posix()
            if consumed.get(relative)!=sha(module.read_bytes()):raise ValueError('independent close verifier not bound')
            result['capture']['close']=native_close_evidence.verify(raw,root,run_dir,consumed,set(result['capture']['verifiedScriptIds']))
            result['problems'].extend(result['capture']['close']['issues'])
        if authority.get('_owned') and isinstance(bootstrap,dict):
            verified_ids=set(result['capture']['verifiedScriptIds']);verified={row['scriptId']:row for row in trace.get('scripts',[]) if isinstance(row,dict) and row.get('scriptId') in verified_ids}
            result.update(candidate_joins(raw,bootstrap,authority,run_dir,root,consumed,verified_v2=verified,account_switch=account_switch,verified_logout=wrappers,seeded_phases=seeded_phases,close_evidence=result['capture'].get('close')))
    except (KeyError,TypeError,ValueError,OSError,UnicodeError,AttributeError) as error:
        result['problems'].append('V2 capture provenance incomplete: '+str(error))
    return result
