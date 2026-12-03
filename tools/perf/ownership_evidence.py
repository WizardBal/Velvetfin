"""Recompute additional-work network budgets from retained native CDP evidence."""
from collections import Counter
from functools import reduce
from html.parser import HTMLParser
from html import unescape
import base64,hashlib,json,math,re
from operator import add
from pathlib import Path
from urllib.parse import urljoin,urlsplit,urlunsplit,unquote
from release_evidence import confined
from server_log_evidence import bound_errors
from corpus_evidence import setup_errors
from journey_evidence import known_warning

SCHEMA='velvetfin-work-budget/v2'
POLICY='velvetfin-plus-unproven'
INSTRUMENTATION_URL='velvetfin-test-instrumentation://metrics/init.js'
METHOD='direct native CDP Network.getResponseBody; no HTTP refetch'

def need(condition,message):
    if not condition:raise ValueError(message)
def number(value):return type(value) in (int,float) and math.isfinite(value) and value>=0
def digest(value):return isinstance(value,str) and re.fullmatch('[a-f0-9]{64}',value) is not None
def sha(value):return hashlib.sha256(value).hexdigest()

def safe_count(value):return number(value) and value<=2**53-1 and value==int(value)

def measurement_proof(record,root,consumed):
    """Rebuild installed instrumentation from bound creator bytes, never execute JS."""
    raw=record['raw'];metrics=raw['metrics'];declaration=metrics['instrumentation'];settings=declaration['settings']
    fields=['captureJsStacks','captureJsTraffic','captureJsLifecycle','longRunTelemetry']
    if isinstance(settings,dict) and settings.get('captureWorkerStarts') is True:fields.append('captureWorkerStarts')
    need(declaration.get('schema')=='performance-instrumentation/v2' and set(declaration)=={'schema','settings'} and isinstance(settings,dict) and set(settings)==set(fields) and all(type(settings[name]) is bool for name in fields),'Instrumentation schema/settings are missing or malformed')
    need(settings['longRunTelemetry'] is False and (settings['captureJsTraffic'] or settings['captureJsStacks'] is False),'Short-performance instrumentation settings are inconsistent')
    capabilities=metrics['capabilities'];need(all(type(capabilities.get(name)) is bool for name in ['jsTraffic','jsLifecycleCounters','longTasks','layoutShift','elementTiming']) and capabilities['jsTraffic']==settings['captureJsTraffic'] and capabilities['jsLifecycleCounters']==settings['captureJsLifecycle'] and metrics.get('captureJsInitiatorStacks') is settings['captureJsStacks'],'Instrumentation capability/settings aliases differ')
    allowed=[]
    if not settings['captureJsTraffic']:allowed.append('JS traffic bookkeeping disabled by explicit instrumentation configuration')
    if not settings['captureJsLifecycle']:allowed.append('JS lifecycle counters disabled by explicit instrumentation configuration')
    need(strict_equal(metrics.get('unavailable'),allowed),'Required measurement observer failed or unavailable reasons differ from exact disabled JS settings')
    need(capabilities['longTasks'] is True and capabilities['layoutShift'] is True,'Actual long-task/layout-shift observation unsupported')
    proofs=[value for value in record['ownershipInputs']['trustedInstrumentationSources'] if value.get('url')==INSTRUMENTATION_URL]
    need(len(proofs)==1,'Exactly one Node-built instrumentation source is required');proof=proofs[0];creator=proof['creator']
    need(creator.get('schema')=='node-loaded-metrics-creator/v1' and digest(creator.get('sha256')) and isinstance(creator.get('path'),str),'Instrumentation creator provenance unavailable')
    path=Path(creator['path']);need(path.is_absolute(),'Instrumentation creator must identify its actual loaded absolute file');path=path.resolve();need(path.is_relative_to(root),'Instrumentation creator escaped the workspace');relative=path.relative_to(root);parts=relative.parts
    need(parts[:2]==('.test-results','rig-inputs') and parts[3:]==('plugin','tools','rig','e2e','metrics.js'),'Instrumentation creator is not an actual frozen metrics helper')
    creator_bytes=path.read_bytes();need(len(creator_bytes)<=1000000 and consumed.get(relative.as_posix())==creator['sha256']==sha(creator_bytes),'Frozen loaded instrumentation creator bytes missing, changed or unbound')
    # Byte decoding deliberately preserves CRLF/LF. V8 Function.toString retains
    # those exact source characters; text-mode newline conversion is unsafe.
    text=creator_bytes.decode('utf-8');start='function instrument(options={}){';ends=list(re.finditer(r'\r?\nasync function snapshot\(page\)\{',text))
    need(text.count(start)==1 and len(ends)==1 and text.index(start)<ends[0].start(),'Instrumentation creator function boundaries are ambiguous')
    function=text[text.index(start):ends[0].start()];need(function.endswith('}'),'Instrumentation creator function boundary malformed')
    ordered={name:settings[name] for name in fields};literal=json.dumps(ordered,separators=(',',':'));install='('+function+')('+literal+');\n//# sourceURL='+INSTRUMENTATION_URL+'\n';source='(() => {\n      '+install+'\n    })();'
    need(strict_equal(proof.get('settings'),settings) and proof.get('role')=='exact Node-built test instrumentation installed before native code' and proof.get('transport')=='pinned Playwright InitScript IIFE' and proof.get('installSource')==install and proof.get('source')==source and proof.get('installSha256')==sha(install.encode()) and proof.get('sha256')==sha(source.encode()),'Instrumentation source/settings differ from independently reconstructed frozen creator')
    primary=record['network']['primary'];documents=[row for row in record['network']['coldDocument']['requests'] if row.get('requestId')==primary['requestId'] and row.get('loaderId')==primary['loaderId'] and row.get('type')=='document'];need(len(documents)==1,'Instrumentation current native document target is ambiguous');target=documents[0]['targetId']
    parsed=[row for row in record['network']['scriptHashes'] if row.get('url')==INSTRUMENTATION_URL and row.get('targetId')==target and (row.get('context') or {}).get('frameId')==primary['frameId'] and (row.get('context') or {}).get('isDefault') is True and (row.get('context') or {}).get('type')=='default']
    need(len(parsed)==1 and isinstance(parsed[0].get('scriptId'),str) and bool(parsed[0]['scriptId']) and safe_count(parsed[0].get('executionContextId')) and parsed[0]['executionContextId']>0 and parsed[0].get('sha256')==proof['sha256'] and parsed[0].get('hashMethod')=='Native Debugger.scriptParsed SHA-256 of parsed script content','Actual current-target/default-frame native parsed instrumentation hash is missing or differs')
    need(sum(row.get('targetId')==target and str(row.get('scriptId'))==parsed[0]['scriptId'] for row in record['network']['scriptHashes'])==1,'Native instrumentation script ID is duplicated or ambiguous')
    counts=raw['counts'];native=raw['native'];need(all(native.get('capabilities',{}).get(name) is True for name in ['cdp','heap','dom','listeners']) and strict_equal(native.get('unavailable'),[]),'Required native CDP heap/DOM/listener sampling unavailable')
    heap=native['heap'];dom=native['dom'];need(safe_count(heap.get('usedSize')) and heap['usedSize']>0 and safe_count(heap.get('totalSize')) and heap['totalSize']>=heap['usedSize'] and all(safe_count(dom.get(name)) for name in ['documents','nodes','jsEventListeners']) and dom['documents']>0 and dom['nodes']>0,'Native CDP heap/DOM/listener results invalid')
    need(strict_equal(counts.get('heap'),heap['usedSize']) and counts.get('heapMethod')=='CDP Runtime.getHeapUsage' and strict_equal(counts.get('nativeDomNodes'),dom['nodes']) and strict_equal(counts.get('jsEventListeners'),dom['jsEventListeners']),'Native CDP snapshot/count aliases differ')
    for name in ['timeouts','intervals','observers']:
        need(safe_count(counts.get(name)) if settings['captureJsLifecycle'] else name in counts and counts[name] is None,'Disabled JS lifecycle counters must be explicit null; enabled counters must be measured integers')
def strict_equal(actual,expected):
    # Raw native replies can contain signed clocks/positions. Numeric domain
    # checks belong to their consumers, not to exact-alias comparison.
    if type(expected) in [int,float]:return type(actual) in [int,float] and math.isfinite(actual) and actual==expected
    if isinstance(expected,dict):return isinstance(actual,dict) and actual.keys()==expected.keys() and all(strict_equal(actual[name],value) for name,value in expected.items())
    if isinstance(expected,list):return isinstance(actual,list) and len(actual)==len(expected) and all(strict_equal(first,second) for first,second in zip(actual,expected))
    return type(actual) is type(expected) and actual==expected
def key(row):return row.get('targetId'),row.get('requestId'),row.get('hop')
def canonical(value,base=None):
    try:
        parsed=urlsplit(urljoin(base or '',value));return urlunsplit((parsed.scheme,parsed.netloc,parsed.path,parsed.query,'')) if parsed.scheme and parsed.netloc and not parsed.username and not parsed.password else None
    except (ValueError,TypeError):return None
def owned(value,base):
    try:
        first,second=urlsplit(value),urlsplit(base);prefix=second.path.rstrip('/')
        return (first.scheme,first.hostname,first.port or (443 if first.scheme=='https' else 80))==(second.scheme,second.hostname,second.port or (443 if second.scheme=='https' else 80)) and not first.username and not first.password and (first.path==prefix or first.path.startswith(prefix+'/'))
    except (ValueError,TypeError):return False
def plugin(value,base):
    if not owned(value,base):return False
    path=unquote(urlsplit(value).path)[len(urlsplit(base).path.rstrip('/')):]
    return re.match(r'^/(?:web/velvetfin/|Velvetfin(?:/|$)|DisplayPreferences/velvetfin(?:/|$))',path,re.I) is not None
def web_path(value,base):
    if not owned(value,base):return None
    prefix=urlsplit(base).path.rstrip('/')+'/web/';path=unquote(urlsplit(value).path)
    if path==prefix:return 'index.html'
    if not path.startswith(prefix):return None
    relative=path[len(prefix):]
    return None if relative.endswith('/') or any(part in ['.','..'] or '\\' in part for part in relative.split('/')) else relative
def proof_body(value):
    try:
        raw=base64.b64decode(value['bodyBase64'],validate=True)
        return raw if base64.b64encode(raw).decode()==value['bodyBase64'] and len(raw)==value['bytes'] and digest(value['sha256']) and sha(raw)==value['sha256'] else None
    except (KeyError,TypeError,ValueError):return None
def stack_configured(value):
    if not isinstance(value,dict) or value.get('schema')!='native-stack-capture/v2' or value.get('mode')!='runtime-async-post-sample-debugger' or value.get('configured') is not True or value.get('maxCallStackSize')!=256 or value.get('asyncDepth')!=32 or value.get('errors'):return False
    commands=value.get('commands');required=[('Runtime.enable',{}),('Runtime.setMaxCallStackSizeToCapture',{'size':256}),('Runtime.setAsyncCallStackDepth',{'maxDepth':32})]
    return isinstance(commands,list) and len(commands)==3 and all(isinstance(actual,dict) and actual.get('method')==method and strict_equal(actual.get('params'),params) and isinstance(actual.get('response'),dict) and not actual.get('error') and not actual['response'].get('error') for actual,(method,params) in zip(commands,required))


RT_METHOD='performance.getEntriesByType("resource").map(entry=>entry.toJSON())'
WARMUP_CORE=['targetId','requestId','hop','url','method','type','loaderId','frameId','documentURL','timestamp','wallTime','armed','requestSequence','requestObservedAt','redirect']
def resource_query_valid(query):
    try:
        frame=query['frame'];main=frame['response']['frameTree']['frame'];response=query['response'];after=query['frameAfter'];end=after['response']['frameTree']['frame']
        fragment=main.get('urlFragment','')
        if query.get('schema')=='native-resource-buffer-observation/v2':
            last=query['anchorFrame'];tail=last['response']['frameTree']['frame'];anchor=query['anchor'];names=['id','loaderId','url','urlFragment']
            return bool(query.get('method')==RT_METHOD and isinstance(query.get('targetId'),str) and query['targetId'] and all(all(main.get(n)==value.get(n) for n in names) for value in [end,tail]) and all(value.get('targetId')==query['targetId'] and value.get('method')=='Page.getFrameTree' and strict_equal(value.get('params'),{}) and number(value.get('startedMono')) and number(value.get('completedMono')) and value['startedMono']<=value['completedMono'] for value in [frame,after,last]) and isinstance(main.get('id'),str) and main['id'] and isinstance(main.get('loaderId'),str) and main['loaderId'] and isinstance(fragment,str) and (not fragment or fragment.startswith('#')) and main['url']+fragment==response['documentURL'] and canonical(main['url'])==canonical(response['documentURL']) and isinstance(response.get('resources'),list) and number(response.get('timeOrigin')) and response['timeOrigin']>0 and number(response.get('sampleStart')) and number(response.get('sampleTime')) and response['sampleStart']<=response['sampleTime'] and anchor.get('timeOrigin')==response['timeOrigin'] and anchor.get('documentURL')==response['documentURL'] and number(anchor.get('at')) and anchor['at']>=response['sampleTime'] and all(number(query.get(n)) for n in ['nodeBeforeMono','nodeAfterMono','anchorBeforeMono','anchorAfterMono']) and frame['completedMono']<=query['nodeBeforeMono']<=query['nodeAfterMono']<=after['startedMono'] and after['completedMono']<=query['anchorBeforeMono']<=query['anchorAfterMono']<=last['startedMono'])
        if after.get('targetId')!=query.get('targetId') or after.get('method')!='Page.getFrameTree' or not strict_equal(after.get('params'),{}) or any(main.get(name)!=end.get(name) for name in ['id','loaderId','url','urlFragment']) or not isinstance(fragment,str) or fragment and not fragment.startswith('#') or main['url']+fragment!=response.get('documentURL') or not number(after.get('startedAt')) or not number(after.get('completedAt')) or not query['wallAfter']<=after['startedAt']<=after['completedAt']:return False
        def address(value):return canonical(value) if urlsplit(value).scheme in ['http','https'] else None
        return query.get('schema')=='native-resource-buffer-observation/v1' and query.get('method')==RT_METHOD and isinstance(query.get('targetId'),str) and bool(query['targetId']) and frame.get('targetId')==query['targetId'] and frame.get('method')=='Page.getFrameTree' and strict_equal(frame.get('params'),{}) and isinstance(main.get('id'),str) and bool(main['id']) and isinstance(main.get('loaderId'),str) and bool(main['loaderId']) and address(main['url']) and address(main['url'])==address(response['documentURL']) and isinstance(response.get('resources'),list) and number(response.get('timeOrigin')) and response['timeOrigin']>0 and number(response.get('sampleTime')) and all(number(query.get(name)) for name in ['nodeBeforeEpochMs','nodeAfterEpochMs','wallBefore','wallAfter','startedAt','completedAt']) and query['nodeBeforeEpochMs']<=query['nodeAfterEpochMs'] and query['wallBefore']<=query['wallAfter'] and abs(query['wallBefore']-query['nodeBeforeEpochMs'])<=2 and abs(query['wallAfter']-query['nodeAfterEpochMs'])<=2 and query['startedAt']==math.floor(query['nodeBeforeEpochMs']) and query['completedAt']==math.ceil(query['nodeAfterEpochMs']) and query['startedAt']<=response['timeOrigin']+response['sampleTime']<=query['completedAt'] and number(frame.get('startedAt')) and number(frame.get('completedAt')) and frame['startedAt']<=frame['completedAt']<=query['wallBefore']
    except (KeyError,TypeError,ValueError,AttributeError):return False

def buffer_completions(query,rows):
    """Buffered presence ends HTTP; RT bounds only associate, never time completion."""
    if not resource_query_valid(query):return []
    response=query['response'];frame=query['frame']['response']['frameTree']['frame']
    query_end=response['timeOrigin']+response['sampleTime'] if query['schema'].endswith('/v2') else query['completedAt'];query_start=response['timeOrigin']+response['sampleStart'] if query['schema'].endswith('/v2') else query['startedAt']
    documents=sorted([row for row in rows if row.get('targetId')==query['targetId'] and row.get('frameId')==frame['id'] and row.get('type')=='document' and number(row.get('timestamp')) and number(row.get('wallTime')) and row['wallTime']*1000<=query_end],key=lambda row:row['timestamp'])
    if not documents or documents[-1]['loaderId']!=frame['loaderId'] or canonical(documents[-1]['url'])!=canonical(response['documentURL']):return []
    result=[]
    for index,resource in enumerate(response['resources']):
        if resource.get('entryType')!='resource' or resource.get('initiatorType')!='other' or not canonical(resource.get('name')) or not all(number(resource.get(name)) for name in ['startTime','responseEnd']) or not all(number(resource.get(name)) and 0<resource[name]<=2**53-1 and int(resource[name])==resource[name] for name in ['encodedBodySize','decodedBodySize','transferSize']):continue
        if query['schema']=='native-resource-buffer-observation/v2' and (resource['startTime']>response['sampleTime'] or resource['responseEnd']>response['sampleTime']):continue
        if sum(value.get('name')==resource['name'] and value.get('initiatorType')=='other' for value in response['resources'])!=1:continue
        uncertainty={'lower':response['timeOrigin']+min(resource['startTime'],resource['responseEnd'])-10,'upper':response['timeOrigin']+max(resource['startTime'],resource['responseEnd'])+10}
        choices=[row for row in rows if row.get('targetId')==query['targetId'] and row.get('frameId')==frame['id'] and row.get('url')==resource['name'] and number(row.get('wallTime')) and uncertainty['lower']<=row['wallTime']*1000<=uncertainty['upper']]
        if len(choices)!=1:continue
        row=choices[0]
        # Actual native loaderless worker events use self URL, independently
        # joined to the stable parent frame/document and its native RT buffer.
        first,second=urlsplit(row['url']),urlsplit(response['documentURL'])
        same_origin=(first.scheme,first.hostname,first.port or (443 if first.scheme=='https' else 80))==(second.scheme,second.hostname,second.port or (443 if second.scheme=='https' else 80))
        worker_self_document=row.get('documentURL')==row['url'] and same_origin
        if row.get('armed') is not False or row.get('endTimestamp') is not None or row.get('type')!='script' or row.get('method')!='GET' or row.get('loaderId')!='' or row.get('hop')!=0 or row.get('redirect') or not worker_self_document or not number(row.get('timestamp')) or row['timestamp']<documents[-1]['timestamp'] or row['wallTime']<documents[-1]['wallTime'] or row['wallTime']*1000>query_start:continue
        result.append({'key':list(key(row)),'resourceIndex':index,'completionUpperBound':response['sampleTime'] if query['schema'].endswith('/v2') else query['completedAt'],'association':{'clockToleranceMs':10,'documentTimeOrigin':response['timeOrigin'],'requestEpochMs':row['wallTime']*1000,'resourceStartTime':resource['startTime'],'resourceResponseEnd':resource['responseEnd'],'nativeIntervalReversed':resource['responseEnd']<resource['startTime'],'uncertaintyBoundsEpochMs':uncertainty}})
    return result

def warmup_completion_bounds(proof,actual_rows):
    if proof.get('schema')=='native-pre-reload-warmup/v3':return warmup_completion_bounds_v3(proof,actual_rows)
    need(proof.get('schema')=='native-pre-reload-warmup/v2' and isinstance(proof.get('observations'),list) and isinstance(proof.get('requests'),list) and isinstance(proof.get('completionProofs'),list) and number(proof.get('quietStartedAt')) and number(proof.get('finishedAt')) and proof['quietStartedAt']<=proof['finishedAt'],'Initial completion proof schema/interval unavailable')
    actual={key(row):row for row in actual_rows};found={};quiet=None;document=None;count=None;previous_at=float('-inf');previous_sequence=-1
    need(all(key(row) in actual and all(strict_equal(row.get(name),actual[key(row)].get(name)) for name in WARMUP_CORE) for row in proof['requests']),'Initial completion identities differ from actual CDP events')
    for index,observation in enumerate(proof['observations']):
        query=observation['resourceQuery'];sequence=observation['network']['sequence'];native=observation['native']
        at=observation.get('at');need(type(sequence) is int and sequence>=previous_sequence and number(at) and previous_at<=at<=proof['finishedAt'],'Native buffered-query sequence/time invalid');previous_sequence=sequence;previous_at=at
        if resource_query_valid(query):need(strict_equal([query['response'][name] for name in ['documentURL','timeOrigin','sampleTime']],[native.get(name) for name in ['documentURL','timeOrigin','sampleTime']]),'Native buffered-query document aliases differ')
        seen=[]
        for row in proof['requests']:
            if row['requestSequence']>sequence:continue
            value=dict(row)
            if row['endSequence'] is not None and row['endSequence']>sequence:value.update(endTimestamp=None,endSequence=None,endObservedAt=None,terminal=None)
            seen.append(value)
        completions=buffer_completions(query,seen);need(strict_equal(completions,observation.get('completions')),'Native buffered completion aliases differ')
        for value in completions:found.setdefault(tuple(value['key']),{**value,'observationIndex':index})
        need(sequence==max([0,*[value['requestSequence'] for value in seen],*[value['endSequence'] or 0 for value in seen]]),'Native buffered-query event sequence differs')
        effective=[value for value in seen if value['endTimestamp'] is None and key(value) not in found];network=observation['network']
        need(network.get('requestCount')==len(seen) and isinstance(network.get('effectivePending'),list) and sorted(key(value) for value in network['effectivePending'])==sorted(key(value) for value in effective),'Native buffered-query pending differs')
        valid=resource_query_valid(query);frame=query.get('frame',{}).get('response',{}).get('frameTree',{}).get('frame',{});url=native.get('documentURL');current=(native.get('timeOrigin'),frame.get('id'),frame.get('loaderId'),url.split('#')[0] if isinstance(url,str) else None)
        if valid:need(query['frameAfter']['completedAt']<=at,'Native buffered-query barrier follows observation')
        ready=valid and all(number(native.get(name)) for name in ['heroVisibleMs','rowVisibleMs']) and native.get('hero',{}).get('visible') is True and native.get('row',{}).get('visible') is True
        if quiet is None or not ready or effective or document!=current or count!=len(seen):quiet=max(at,query['completedAt']) if ready and not effective else None
        document=current;count=len(seen)
    bounds=list(found.values());need(strict_equal(bounds,proof['completionProofs']) and all(value['completionUpperBound']<=proof['quietStartedAt'] for value in bounds),'Initial worker completion bounds were changed or observed after quiet started')
    need(quiet==proof['quietStartedAt'] and previous_at==proof['finishedAt'] and proof['finishedAt']-quiet>=500,'Initial completion quiet suffix invalid')
    return bounds

def warmup_completion_bounds_v3(proof,actual_rows):
    observations=proof['observations'];rows=proof['requests'];actual={key(row):row for row in actual_rows};found={};quiet=None;document=None;count=None;previous=proof['startedMono'];previous_sequence=-1;last_anchor=None
    need(isinstance(observations,list) and observations and isinstance(rows,list) and isinstance(proof.get('completionProofs'),list) and all(number(proof.get(n)) for n in ['startedMono','finishedMono','quietStartedAt']) and 0<=proof['finishedMono']-proof['startedMono']<=30000,'Invalid monotonic warmup interval')
    need(len({key(row) for row in rows})==len(rows) and all(key(row) in actual and all(strict_equal(row.get(name),actual[key(row)].get(name)) for name in [*WARMUP_CORE,'requestObservedMono']) for row in rows),'Monotonic warmup request identities differ')
    sequences=set()
    for row in rows:
        begin=row.get('requestSequence');end=row.get('endSequence');need(type(begin) is int and begin>0 and begin not in sequences and number(row.get('requestObservedMono')) and row['requestObservedMono']<=proof['finishedMono'] and row.get('armed') is False,'Monotonic request event invalid');sequences.add(begin)
        if end is None:need(row.get('endTimestamp') is None and row.get('endObservedMono') is None,'Monotonic pending terminal invalid')
        else:need(type(end) is int and end>begin and end not in sequences and number(row.get('endObservedMono')) and row['requestObservedMono']<=row['endObservedMono']<=proof['finishedMono'],'Monotonic terminal event invalid');sequences.add(end)
    for index,o in enumerate(observations):
        q=o['resourceQuery'];n=o['network'];native=o['native'];seq=n['sequence'];at=o['atMono']
        need(type(seq) is int and seq>=previous_sequence and number(at) and previous<=at<=proof['finishedMono'],'Monotonic observation order invalid');previous=at;previous_sequence=seq
        seen=[]
        for row in rows:
            if row['requestSequence']>seq:continue
            value=dict(row)
            if row['endSequence'] is not None and row['endSequence']>seq:value.update(endTimestamp=None,endSequence=None,endObservedAt=None,endObservedMono=None,terminal=None)
            seen.append(value)
        need(seq==max([0,*[row['requestSequence'] for row in seen],*[row['endSequence'] or 0 for row in seen]]),'Monotonic event sequence differs')
        valid=q.get('schema')=='native-resource-buffer-observation/v2' and resource_query_valid(q);values=buffer_completions(q,seen) if valid else [];need(strict_equal(values,o['completions']),'Buffered completions differ')
        for value in values:found.setdefault(tuple(value['key']),{**value,'observationIndex':index})
        pending=[row for row in seen if row['endTimestamp'] is None];effective=[row for row in pending if key(row) not in found]
        need(n['requestCount']==len(seen) and sorted(key(row) for row in n['pending'])==sorted(key(row) for row in pending) and sorted(key(row) for row in n['effectivePending'])==sorted(key(row) for row in effective) and all(row['requestObservedMono']<=n['observedMono'] and (row['endObservedMono'] is None or row['endObservedMono']<=n['observedMono']) for row in seen),'Monotonic effective pending differs')
        if valid:
            need(strict_equal([q['response'][name] for name in ['documentURL','timeOrigin','sampleTime']],[native.get(name) for name in ['documentURL','timeOrigin','sampleTime']]) and all(number(n.get(name)) for name in ['observedMono','afterMono']) and q['frameAfter']['completedMono']<=n['observedMono']<=q['anchorBeforeMono'] and q['anchorFrame']['completedMono']<=n['afterMono']<=at,'Anchor does not follow HTTP snapshot and frame barriers')
        frame=q.get('frame',{}).get('response',{}).get('frameTree',{}).get('frame',{});url=native.get('documentURL');current=(native.get('timeOrigin'),frame.get('id'),frame.get('loaderId'),url.split('#')[0] if isinstance(url,str) else None)
        def visible(value):
            if not isinstance(value,dict) or value.get('complete') is not True or not number(value.get('naturalWidth')) or value['naturalWidth']<=0 or not number(value.get('naturalHeight')) or value['naturalHeight']<=0:return False
            rect=value.get('rect') or {};viewport=value.get('viewport') or {};style=value.get('style') or {}
            return all(type(rect.get(name)) in [int,float] and math.isfinite(rect[name]) for name in ['top','bottom','left','right','width','height']) and all(number(viewport.get(name)) and viewport[name]>0 for name in ['width','height']) and rect['width']>0 and rect['height']>0 and rect['top']<viewport['height'] and rect['bottom']>0 and rect['left']<viewport['width'] and rect['right']>0 and style.get('opacity')=='1' and style.get('visibility')!='hidden' and value.get('visible') is True
        ready=valid and n.get('afterSequence')==seq and all(number(native.get(name)) and native[name]<=native['sampleTime'] for name in ['heroVisibleMs','rowVisibleMs']) and visible(native.get('hero')) and visible(native.get('row'))
        if quiet is None or not ready or effective or document!=current or count!=len(seen):quiet=q['anchor']['at'] if ready and not effective else None
        if valid and last_anchor is not None and document==current:need(q['anchor']['at']>=last_anchor,'Browser anchor reversed')
        document=current;count=len(seen);last_anchor=q['anchor']['at'] if valid else None
    bounds=list(found.values());origin=observations[-1]['resourceQuery']['response']['timeOrigin'];need(strict_equal(bounds,proof['completionProofs']) and all(value['association']['documentTimeOrigin']==origin and value['completionUpperBound']<=proof['quietStartedAt'] for value in bounds) and quiet==proof['quietStartedAt'] and previous==proof['finishedMono'] and last_anchor is not None and last_anchor-quiet>=500,'Monotonic quiet suffix or completion bounds invalid')
    return bounds


def native_204_shape(row,base):
    """A successful no-body native HTTP ACK, never a console/error exemption."""
    try:
        parsed=urlsplit(row['url']);headers=row['responseHeaders'];failure=row['failure']
        return owned(row['url'],base) and parsed.path==urlsplit(base).path.rstrip('/')+'/Sessions/Capabilities/Full' and not parsed.query and not parsed.fragment and row['method']=='POST' and row['type'] in ['fetch','xhr'] and row['status']==204 and row['terminal']=='failed' and failure.get('errorText')=='net::ERR_ABORTED' and failure.get('canceled') is True and number(row['responseTimestamp']) and number(row['endTimestamp']) and row['timestamp']<=row['responseTimestamp']<=row['endTimestamp'] and row['finishedTimestamp'] is None and isinstance(headers,dict) and all(isinstance(name,str) and name==name.lower() for name in headers) and headers.get('content-type','')=='' and headers.get('content-encoding','')=='' and headers.get('transfer-encoding','')=='' and headers.get('content-length') in [None,'0'] and all(chunk.get('dataLength')==0 and chunk.get('encodedDataLength')==0 for chunk in row['chunks'])
    except (KeyError,TypeError,ValueError):return False


class NativeHTML(HTMLParser):
    def __init__(self,base):super().__init__(convert_charrefs=True);self.base=base;self.references=[];self.skip=[];self.unsupported=False
    def handle_starttag(self,tag,attrs):
        if self.skip:
            if tag in ['template','noscript']:self.skip.append(tag)
            return
        if tag=='base':self.unsupported=True;return
        names=[name for name,value in attrs]
        if len(names)!=len(set(names)):return
        # The accepted provenance grammar uses quoted attribute values only.
        rest=re.sub(r'^<[^\s/>]+','',self.get_starttag_text()).rstrip('>')
        while rest.strip() not in ['', '/']:
            match=re.match(r'\s+([a-z_:][\w:.-]*)(?:\s*=\s*(["\x27])([\s\S]*?)\2)?',rest,re.I)
            if not match:return
            if match.group(3) is None and match.group(1).lower() not in ['async','defer','nomodule','crossorigin']:return
            rest=rest[match.end():]
        values=dict(attrs)
        if any(value is None and name not in ['async','defer','nomodule','crossorigin'] for name,value in attrs):return
        attribute='src' if tag in ['script','img'] else 'href' if tag=='link' else None
        if attribute and values.get(attribute):
            target=canonical(values[attribute],self.base)
            if target:self.references.append({'url':target,'tag':tag,'attribute':attribute,'rel':' '.join(sorted((values.get('rel') or '').lower().split())),'as':(values.get('as') or '').lower()})
        if tag in ['script','style','template','noscript']:self.skip.append(tag)
    def handle_endtag(self,tag):
        if self.skip and tag==self.skip[-1]:self.skip.pop()
    def handle_startendtag(self,tag,attrs):self.handle_starttag(tag,attrs);self.handle_endtag(tag)


def html_details(text,parent):
    parser=NativeHTML(parent)
    try:parser.feed(text);parser.close();return [] if parser.unsupported else parser.references
    except (ValueError,TypeError):return []
def html_references(text,parent):return [value['url'] for value in html_details(text,parent)]
def reference_matches_type(value,kind):
    if value['tag']=='script':return kind=='script'
    if value['tag']=='img':return kind=='image'
    rel=value['rel'].split()
    if 'stylesheet' in rel:return kind=='stylesheet'
    if 'icon' in rel or 'apple-touch-icon' in rel:return kind=='image'
    return bool({'preload','prefetch'}&set(rel)) and (value['as']==kind or value['as']=='style' and kind=='stylesheet')
def css_references(text,parent):
    at=0;references=[]
    while at<len(text):
        if text.startswith('/*',at):
            end=text.find('*/',at+2)
            if end<0:return []
            at=end+2;continue
        if text[at] in ['"',"'"]:
            quote=text[at];at+=1
            while at<len(text) and text[at]!=quote:at+=2 if text[at]=='\\' else 1
            at+=1;continue
        match=re.match(r'url\s*\(',text[at:],re.I)
        if not match or at and re.match(r'[\w-]',text[at-1]):at+=1;continue
        at+=len(match.group());end=text.find(')',at)
        if end<0:return references
        token=text[at:end].strip();at=end+1
        if token[:1] in ['"',"'"]:
            if len(token)<2 or token[-1]!=token[0]:continue
            token=token[1:-1]
            if '\\' in token:continue
        elif re.search(r'[\\"\s\x27]',token):continue
        target=canonical(token,parent)
        if target:references.append(target)
    return references


def scoped_requests(record):
    """Derive the cold set and byte counters without trusting captured totals."""
    raw=record['raw'];network=record['network'];primary=network['primary'];cutoff=network['cutoff']['cdpTimestamp'];all_rows=network['allCaptured']['requests'];seen={}
    need(network.get('scopeComplete') is True and network.get('scopeGaps')==[] and network.get('captureErrors')==[],'Native performance document scope incomplete')
    computed=(raw['timeOrigin']+raw['sampleTime'])/1000-primary['clockOffsetSeconds'];need(number(cutoff) and abs(computed-cutoff)<=0.000001,'Native document cutoff clock anchor differs')
    need(network['cutoff']['browserTimeOrigin']==raw['timeOrigin'] and network['cutoff']['browserSampleTime']==raw['sampleTime'],'Native browser snapshot cutoff differs')
    for row in all_rows:
        identity=key(row);need(isinstance(identity[0],str) and identity[0] and isinstance(identity[1],str) and identity[1] and type(identity[2]) is int and identity[2]>=0 and identity not in seen,'Actual CDP request identity missing or duplicate');seen[identity]=row
        need(number(row['timestamp']) and row['timestamp']<=cutoff and number(row['transferBytesAtSnapshot']),'Native request timestamp or bytes missing')
        need(row.get('endTimestamp') is None or number(row['endTimestamp']) and row['timestamp']<=row['endTimestamp']<=cutoff,'Actual terminal request event outside native snapshot interval')
        finish=row['finishedTimestamp'];response=row['responseTimestamp'];chunks=row['chunks']
        need(all(number(chunk['timestamp']) and row['timestamp']<=chunk['timestamp']<=cutoff and number(chunk['encodedDataLength']) for chunk in chunks),'Native partial byte event is outside measurement interval')
        if finish is not None:
            need(number(finish) and row['timestamp']<=finish<=cutoff and number(row['finishedBytes']),'Native final transfer counter is outside measurement interval');actual=row['finishedBytes']
        else:
            need(response is None or number(response) and row['timestamp']<=response<=cutoff,'Native response timestamp outside measurement interval')
            actual=(row['responseHeaderBytes'] if response is not None else 0)+sum(chunk['encodedDataLength'] for chunk in chunks)
        need(number(actual) and actual==row['transferBytesAtSnapshot'],'Actual CDP byte events differ from request transfer total')
    documents=[row for row in all_rows if row['loaderId']==primary['loaderId'] and row['requestId']==primary['requestId'] and row['frameId']==primary['frameId'] and row['type']=='document']
    need(len(documents)==1 and documents[0]['timestamp']==primary['timestamp'] and documents[0]['url']==primary['url'],'Actual main document request/loader missing or ambiguous')
    main=[row for row in all_rows if row['loaderId']==primary['loaderId']];unknown=[row for row in all_rows if not row['loaderId']]
    need(not any(row['loaderId'] and row['loaderId']!=primary['loaderId'] and row['timestamp']>=primary['timestamp'] for row in all_rows),'Other-document request began after navigation without proven document scope')
    eligible=[value for value in raw['resources'] if value.get('initiatorType') in ['other','worker'] and all(number(value.get(name)) for name in ['startTime','responseEnd','transferSize']) and value['responseEnd']>0]
    def matches(row,resource):
        low=raw['timeOrigin']+min(resource['startTime'],resource['responseEnd'])-10;high=raw['timeOrigin']+max(resource['startTime'],resource['responseEnd'])+10
        return row['type']=='script' and row['frameId']==primary['frameId'] and row['url']==resource['name'] and low<=row['wallTime']*1000<=high
    workers={}
    for resource in eligible:
        native=[row for row in main if matches(row,resource)];candidates=[row for row in unknown if matches(row,resource)]
        if not candidates:continue
        need(not native and len(candidates)==1 and len([other for other in eligible if matches(candidates[0],other)])==1,'Actual worker resource ownership is ambiguous')
        row=candidates[0];need(key(row) not in workers,'Native worker request matched more than once');workers[key(row)]=resource
    need(not any(row['timestamp']>=primary['timestamp'] and key(row) not in workers for row in unknown),'Actual current-document worker/unknown request was omitted')
    expected={key(row):row for row in main};expected.update({identity:seen[identity] for identity in workers});cold=network['coldDocument']['requests'];need(len(cold)==len(expected) and {key(row) for row in cold}==set(expected),'Cold document request denominator differs from actual loader/worker events')
    for row in cold:
        original=expected[key(row)]
        for name in ['targetId','requestId','hop','url','method','type','timestamp','loaderId','frameId','documentURL','redirect','fromServiceWorker','initiator','endTimestamp','status','responseTimestamp','responseHeaderBytes','finishedTimestamp','finishedBytes','responseHeaders','failure','chunks','terminal','contentType','wallTime','armed']:need(row.get(name)==original.get(name),'Cold request was relabeled after native capture: '+name)
        if key(row) in workers:need(row.get('documentOwnership')=='resource-timing-worker' and row.get('resourceTiming')==workers[key(row)] and row['transferBytesAtSnapshot']==workers[key(row)]['transferSize'],'Cold worker native resource bytes or proof differ')
        else:need(row['transferBytesAtSnapshot']==original['transferBytesAtSnapshot'],'Cold native bytes differ from actual capture')
        need((not row.get('failure') and row.get('terminal')!='failed' or native_204_shape(row,record['ownershipInputs']['base'])) and (row.get('status') is None or type(row['status']) in [int,float] and row['status']<400),'Actual current-document HTTP/transport error remains blocking')
    return cold,all_rows


def derive(record,base,profile,trusted):
    """Independent classification uses actual native hashes and structured ancestry."""
    network=record['network'];cold,all_rows=scoped_requests(record);manifest={};parsed=network['scriptHashes'];sources=network.get('sourceProofs',[])
    for row in profile['files']:
        need(row['path'] not in manifest and digest(row['configuredSha256']),'Native source manifest malformed or duplicated');manifest[row['path']]=row
    actual={key(row):row for row in all_rows};memo={};active=set()
    trusted=[value for value in trusted if value.get('url')==INSTRUMENTATION_URL and isinstance(value.get('source'),str) and sha(value['source'].encode())==value.get('sha256') and '//# sourceURL='+INSTRUMENTATION_URL in value['source']]
    def file_for(value):return manifest.get(web_path(value,base))
    def source_for(row):
        choices=[value for value in sources if key(value)==key(row) and value.get('url')==row['url'] and value.get('method')==METHOD and proof_body(value) is not None]
        return choices[0] if len(choices)==1 else None
    def parsed_for(frame,row):
        choices=[value for value in parsed if str(value.get('scriptId'))==str(frame.get('scriptId')) and value.get('targetId')==row['targetId'] and (not (value.get('context') or {}).get('frameId') or not row.get('frameId') or value['context']['frameId']==row['frameId'])]
        return choices[0] if len(choices)==1 else None
    def async_parent(identity,row):
        try:
            capture=network['asyncStackCapture'];handshake=capture['debuggerHandshake'];debugger_id=handshake['response']['debuggerId'];cutoff=network['cutoff']['browserTimeOrigin']+network['cutoff']['browserSampleTime']
            if not isinstance(identity,dict) or not isinstance(identity.get('id'),str) or not identity['id'] or set(identity)-{'id','debuggerId'} or identity.get('debuggerId',debugger_id)!=debugger_id:return None
            if capture.get('schema')!='native-cdp-async-stacks/v2' or capture.get('method')!='post-snapshot native Debugger.getStackTrace; no HTTP refetch' or capture.get('targetId')!=row['targetId'] or capture.get('debuggerId')!=debugger_id or capture.get('maxDepth')!=32 or capture.get('maxParents')!=4096:return None
            commands=capture['commands'];start=capture['startedAt'];finish=capture['finishedAt']
            if not isinstance(commands,list) or len(commands)>4096 or not number(start) or not number(finish) or start<int(cutoff) or finish<start:return None
            if not isinstance(debugger_id,str) or not debugger_id or handshake.get('targetId')!=row['targetId'] or handshake.get('method')!='Debugger.enable' or not strict_equal(handshake.get('params'),{}) or handshake.get('error') or handshake['response'].get('error') or handshake.get('startedAt')!=handshake.get('observedAt') or not number(handshake.get('observedAt')) or not number(handshake.get('completedAt')) or not start<=handshake['observedAt']<=handshake['completedAt']<=finish:return None
            previous=handshake['completedAt']
            for value in commands:
                if value.get('targetId')!=row['targetId'] or value.get('debuggerId')!=debugger_id or value.get('method')!='Debugger.getStackTrace' or not strict_equal(value.get('params'),{'stackTraceId':value.get('stackTraceId')}) or not number(value.get('observedAt')) or not number(value.get('completedAt')) or not previous<=value['observedAt']<=value['completedAt']<=finish:return None
                previous=value['completedAt']
            candidates=[value for value in commands if isinstance(value,dict) and strict_equal((value.get('params') or {}).get('stackTraceId'),identity)]
            aliases=[value for value in network.get('asyncStackTraces',[]) if isinstance(value,dict) and strict_equal(value.get('stackTraceId'),identity)]
            if len(candidates)!=1 or len(aliases)!=1:return None
            command=candidates[0];alias=aliases[0];response=command['response'];observed=command['observedAt'];completed=command['completedAt']
            if command.get('targetId')!=row['targetId'] or command.get('debuggerId')!=debugger_id or command.get('method')!='Debugger.getStackTrace' or not strict_equal(command.get('stackTraceId'),identity) or not strict_equal(command.get('params'),{'stackTraceId':identity}) or command.get('error') or response.get('error') or not isinstance(response.get('stackTrace',{}).get('callFrames'),list):return None
            if not number(observed) or not number(completed) or not start<=observed<=completed<=finish or type(alias.get('commandIndex')) is not int or alias['commandIndex']!=commands.index(command) or alias.get('targetId')!=row['targetId'] or alias.get('debuggerId')!=debugger_id or not strict_equal(alias.get('stackTrace'),response['stackTrace']):return None
            return response['stackTrace']
        except (KeyError,TypeError,ValueError,AttributeError,StopIteration):return None
    def chain(stack,row,visited=None):
        visited=set() if visited is None else visited
        if not isinstance(stack,dict) or id(stack) in visited or len(visited)>64 or not isinstance(stack.get('callFrames'),list) or not stack['callFrames']:return False,False,[]
        limits=network.get('stackCapture') or {};complete=stack_configured(limits)
        visited.add(id(stack));is_plugin=False;is_native=complete and len(stack['callFrames'])<limits['maxCallStackSize'] and len(visited)-1<limits['asyncDepth'];proofs=[]
        for frame in stack['callFrames']:
            actual_script=parsed_for(frame,row)
            if plugin(frame.get('url'),base) or actual_script and plugin(actual_script.get('url'),base):is_plugin=True;proofs.append({'kind':'velvetfin-stack-frame','scriptId':frame.get('scriptId'),'url':frame.get('url')});continue
            file=file_for(actual_script.get('url')) if actual_script else None
            if file and actual_script['sha256']==file['configuredSha256'] and (not frame.get('url') or canonical(frame['url'])==canonical(actual_script['url'])):proofs.append({'kind':'native-stack-frame','scriptId':frame.get('scriptId'),'path':file['path'],'sha256':actual_script['sha256']})
            elif actual_script and any(value['sha256']==actual_script.get('sha256') and actual_script.get('url') in ['',value['url']] and frame.get('url','') in ['',value['url']] for value in trusted):proofs.append({'kind':'trusted-test-wrapper','scriptId':frame.get('scriptId'),'sha256':actual_script['sha256']})
            else:is_native=False
        parent=stack.get('parent')
        if stack.get('parentId'):
            if parent:is_native=False
            else:
                parent=async_parent(stack['parentId'],row)
                if parent is None:is_native=False
        if parent:
            p,n,evidence=chain(parent,row,visited);is_plugin|=p;is_native&=n;proofs+=evidence
        return is_plugin,is_native,proofs
    def asset(row):
        file=file_for(row['url'])
        if not file:return None
        choices=[value for value in parsed if value.get('url')==row['url'] and value.get('targetId')==row['targetId'] and value.get('sha256')==file['configuredSha256'] and (not (value.get('context') or {}).get('frameId') or not row.get('frameId') or value['context']['frameId']==row['frameId'])]
        if choices:return {'kind':'native-parsed-asset','path':file['path'],'sha256':file['configuredSha256'],'scriptIds':[value['scriptId'] for value in choices]}
        value=source_for(row)
        return {'kind':'native-response-asset','path':file['path'],'sha256':value['sha256'],'request':list(key(row))} if value and value['sha256']==file['configuredSha256'] else None
    def worker_constructor(row):
        file=file_for(row['url']);events=network.get('workerStarts')
        if (row['loaderId'] or row.get('documentOwnership')!='resource-timing-worker' or row.get('documentURL')!=row['url']
                or row['type']!='script' or row['method']!='GET' or row['hop'] or row.get('redirect') or row.get('fromServiceWorker')
                or not file or file['path']!='blurhash.worker.bundle.js' or not isinstance(events,list)):
            return False,False,[]
        origin=network['cutoff']['browserTimeOrigin'];cutoff=origin+network['cutoff']['browserSampleTime'];requested=row['wallTime']*1000
        def arguments_match(event):
            wanted=[('string','velvetfin-rig-worker-start'),('string',row['url']),('number',origin)]
            args=event.get('args')
            return (event.get('targetId')==row['targetId'] and event.get('type')=='debug' and isinstance(args,list)
                    and len(args)==len(wanted) and all(isinstance(arg,dict) and arg.get('type')==kind
                    and strict_equal(arg.get('value'),value) for arg,(kind,value) in zip(args,wanted)))
        starts=[event for event in events if isinstance(event,dict) and arguments_match(event)]
        if len(starts)!=1:return False,False,[]
        start=starts[0];timestamp=start.get('timestamp');context_id=start.get('executionContextId');trace=start.get('stackTrace')
        if (not number(timestamp) or not origin<=timestamp<=cutoff or not -10<=requested-timestamp<=1000
                or not safe_count(context_id) or not context_id or not isinstance(trace,dict)
                or not isinstance(trace.get('callFrames'),list) or not trace['callFrames'] or not isinstance(trace['callFrames'][0],dict)):
            return False,False,[]
        first=trace['callFrames'][0];wrapper=parsed_for(first,row);context=(wrapper or {}).get('context') or {}
        if (not wrapper or wrapper.get('url')!=INSTRUMENTATION_URL or first.get('url')!=INSTRUMENTATION_URL
                or context.get('frameId')!=row['frameId'] or context.get('isDefault') is not True or wrapper.get('executionContextId')!=context_id
                or not any(source.get('settings',{}).get('captureWorkerStarts') is True and source['sha256']==wrapper.get('sha256') for source in trusted)):
            return False,False,[]
        p,n,proofs=chain(trace,row)
        return p,n and any(proof['kind']=='native-stack-frame' for proof in proofs),[
            {'kind':'worker-constructor','timestamp':timestamp,'executionContextId':context_id},*proofs]
    def classify(row):
        identity=key(row)
        if identity in memo:return memo[identity]
        if identity in active:return 'ambiguous',[]
        active.add(identity);ancestry=[];initiator=row.get('initiator') or {}
        if row['hop']>0:
            previous=actual.get((row['targetId'],row['requestId'],row['hop']-1));ancestry.append(classify(previous)[0] if previous else 'ambiguous')
        if initiator.get('requestId'):
            choices=[value for value in all_rows if value['targetId']==row['targetId'] and value['requestId']==initiator['requestId'] and value['timestamp']<=row['timestamp'] and key(value)!=identity];ancestry.append(classify(choices[0])[0] if len(choices)==1 else 'ambiguous')
        worker=initiator.get('type')=='other' and not initiator.get('stack')
        p,n,proofs=worker_constructor(row) if worker else chain(initiator.get('stack'),row);result=('ambiguous',[])
        if plugin(row['url'],base) or p or 'velvetfin' in ancestry:result=('velvetfin',proofs)
        elif 'ambiguous' not in ancestry:
            if (initiator.get('type')=='script' or worker) and n:result=('native-proven',proofs)
            elif initiator.get('type')=='parser':
                parents=[value for value in all_rows if canonical(value['url'])==canonical(initiator.get('url')) and value['targetId']==row['targetId'] and value['loaderId']==row['loaderId'] and value['frameId']==row['frameId'] and value['timestamp']<=row['timestamp']]
                if len(parents)==1:
                    parent=parents[0];parent_class,parent_proofs=classify(parent);response=source_for(parent);file=file_for(parent['url']);target=asset(row);references=[]
                    if parent_class=='velvetfin':result=('velvetfin',[{'kind':'parser-ancestor','request':list(key(parent)),'class':'velvetfin'},*parent_proofs])
                    if response and file and target:
                        text=proof_body(response).decode('utf-8',errors='replace')
                        if file['path']=='index.html':
                            originals=[value for value in profile.get('referenceSources',[]) if value.get('path')=='index.html' and value.get('sha256')==file['configuredSha256'] and proof_body(value) is not None]
                            if len(originals)==1:
                                original_refs=[value for value in html_details(proof_body(originals[0]).decode('utf-8',errors='replace'),parent['url']) if value['url']==canonical(row['url']) and reference_matches_type(value,row['type'])];served_refs=[value for value in html_details(text,parent['url']) if value['url']==canonical(row['url']) and reference_matches_type(value,row['type'])]
                                if len(original_refs)==len(served_refs)==1 and original_refs==served_refs:references=[canonical(row['url'])]
                        elif parent_class=='native-proven' and response['sha256']==file['configuredSha256'] and (parent.get('contentType')=='text/css' or parent['type']=='stylesheet'):references=css_references(text,parent['url'])
                        if parent_class!='velvetfin' and canonical(row['url']) in references:result=('native-proven',[target,{'kind':'native-parser-parent','path':file['path'],'sha256':response['sha256'],'request':list(key(parent))}])
        if not owned(row['url'],base):result=('ambiguous',[])
        active.remove(identity);memo[identity]=result;return result
    ledger=[]
    for row in cold:
        need(owned(row['url'],base),'Actual current-document request escaped owned base');classification,proofs=classify(row);image=row['type']=='image' or re.match('image/',row.get('contentType') or '',re.I) is not None
        if row.get('failure') or row.get('terminal')=='failed':need(classification=='native-proven' and native_204_shape(row,base) and any(proof.get('kind')=='native-stack-frame' and re.search(r'(?:^|/)node_modules\.jellyfin-apiclient\.bundle\.js$',proof.get('path','')) for proof in proofs),'Successful native204 ACK lacks complete verified native API-client provenance')
        ledger.append({'key':list(key(row)),'class':classification,'charged':0 if classification=='native-proven' else 1,'transferBytesAtSnapshot':row['transferBytesAtSnapshot'],'nonImageBytes':0 if image else row['transferBytesAtSnapshot'],'imageExcluded':image,'proofs':proofs})
    def sum_rows(predicate):
        values=[row for row in ledger if predicate(row)];return {'requests':len(values),'nonImageBytes':sum(row['nonImageBytes'] for row in values)}
    warmup=network.get('preReloadWarmup');v3=warmup and warmup.get('schema')=='native-pre-reload-warmup/v3';bounds=verify_warmup_v3(record) if v3 else warmup_completion_bounds(warmup,all_rows) if warmup else [];completed={tuple(value['key']):value['completionUpperBound'] for value in bounds}
    def end(row):return row['endTimestamp'] if row['endTimestamp'] is not None else row['timestamp']+(completed[key(row)]/1000-row['wallTime']) if not v3 and key(row) in completed else None
    ordered=sorted(all_rows,key=lambda value:value['timestamp']);duplicates=[]
    for index,row in enumerate(ordered):
        if not network['primary']['timestamp']<=row['timestamp']<=network['cutoff']['cdpTimestamp']:continue
        primary=network['primary']
        def causal(value):return bool(v3 and key(value) in completed and value.get('armed') is False and row.get('armed') is True and value.get('targetId')==row.get('targetId')==primary.get('targetId') and value.get('frameId')==row.get('frameId')==primary.get('frameId') and number(warmup.get('armedMono')) and number(primary.get('requestObservedMono')) and warmup['armedMono']<=primary['requestObservedMono'])
        previous=[value for value in ordered[:index] if value['method']==row['method'] and value['url']==row['url'] and not causal(value) and (end(value) is None or end(value)>row['timestamp'])]
        if previous:duplicates.append({'key':list(key(row)),'previous':[list(key(value)) for value in previous]})
    return ledger,{'whole':sum_rows(lambda row:True),'velvetfin':sum_rows(lambda row:row['class']=='velvetfin'),'nativeProven':sum_rows(lambda row:row['class']=='native-proven'),'ambiguous':sum_rows(lambda row:row['class']=='ambiguous'),'charged':sum_rows(lambda row:row['charged']==1),'globalDuplicateRequests':len(duplicates)},duplicates


def verify_warmup(record):
    """Reconstruct initial HTTP idleness and native image readiness before reload."""
    if record['warmup'].get('schema')=='native-pre-reload-warmup/v3':return verify_warmup_v3(record)
    proof=record['warmup'];need(proof.get('schema')=='native-pre-reload-warmup/v2' and proof.get('quietMs')==500 and proof.get('timeoutMs')==30000 and proof.get('pollMs')==50,'Actual pre-reload warmup evidence missing or wrong policy')
    need(strict_equal(record['network'].get('preReloadWarmup'),proof),'Pre-reload warmup aliases differ')
    start,finish,armed=proof['startedAt'],proof['finishedAt'],proof['armedAt'];quiet=proof['quietStartedAt'];observations=proof['observations'];rows=proof['requests'];arm=proof['armNetwork'];primary=record['network']['primary']
    need(all(number(value) for value in [start,finish,armed,quiet]) and start<=quiet<=finish<=armed<=int(primary['wallTime']*1000) and finish-start<=30000 and finish-quiet>=500,'Initial readiness interval occurred after timed navigation or outside its deadline')
    need(isinstance(observations,list) and 2<=len(observations)<=602 and isinstance(rows,list) and rows and isinstance(arm.get('requests'),list) and number(arm.get('observedAt')) and finish<=arm['observedAt']<=armed,'Initial native HTTP ledger/arm snapshot missing or changed')
    arm_rows={key(row):row for row in arm['requests']};need(set(arm_rows)=={key(row) for row in rows} and all(all(strict_equal(row.get(name),arm_rows[key(row)].get(name)) for name in [*WARMUP_CORE,'endTimestamp','endSequence','endObservedAt']) for row in rows),'Initial native arm identities/terminal events changed')
    bounds=warmup_completion_bounds(proof,record['network']['allCaptured']['requests']);bound_ids={tuple(value['key']) for value in bounds}
    sequences=set();identities=set()
    for row in rows:
        identity=key(row);begin=row['requestSequence'];end=row['endSequence'];received=row['requestObservedAt'];ended=row['endObservedAt']
        need(identity not in identities and row['targetId']==record['network']['allCaptured']['requests'][0]['targetId'] and owned(row['url'],record['ownershipInputs']['base']) and row.get('armed') is False,'Warmup native request identity/owned scope missing');identities.add(identity)
        need(type(begin) is int and 0<begin<=2**53-1 and begin not in sequences and number(received) and received<=finish,'Warmup native request chronology is incomplete');sequences.add(begin)
        if end is None:need(row['endTimestamp'] is None and ended is None and row['terminal'] is None and identity in bound_ids,'Unresolved initial HTTP remains blocking')
        else:
            need(type(end) is int and begin<end<=2**53-1 and end not in sequences and number(ended) and received<=ended<=finish and number(row['endTimestamp']) and row['timestamp']<=row['endTimestamp'] and row['terminal'] in ['finished','failed','redirect'],'Warmup native terminal chronology is incomplete');sequences.add(end)
    def ready(value):
        if not isinstance(value,dict) or value.get('complete') is not True or not number(value.get('naturalWidth')) or value['naturalWidth']<=0 or not number(value.get('naturalHeight')) or value['naturalHeight']<=0:return False
        rect=value.get('rect') or {};viewport=value.get('viewport') or {};style=value.get('style') or {}
        return all(type(rect.get(name)) in [int,float] and math.isfinite(rect[name]) for name in ['top','bottom','left','right','width','height']) and all(number(viewport.get(name)) and viewport[name]>0 for name in ['width','height']) and rect['width']>0 and rect['height']>0 and rect['top']<viewport['height'] and rect['bottom']>0 and rect['left']<viewport['width'] and rect['right']>0 and style.get('opacity')=='1' and style.get('visibility')!='hidden' and value.get('visible') is True
    previous=start;last_sequence=-1;expected_quiet=None;previous_document=None;previous_count=None;completed={}
    for observation in observations:
        at=observation['at'];native=observation['native'];network=observation['network'];sequence=network['sequence']
        need(number(at) and previous<=at<=finish and number(network['observedAt']) and network['observedAt']<=at and type(sequence) is int and last_sequence<=sequence<=max(sequences),'Warmup sample clocks/native event sequence invalid');previous=at;last_sequence=sequence
        actual=[row for row in rows if row['requestSequence']<=sequence];pending=[row for row in actual if row['endSequence'] is None or row['endSequence']>sequence]
        need(sequence==max([0,*[row['requestSequence'] for row in actual],*[row['endSequence'] for row in actual if row['endSequence'] is not None and row['endSequence']<=sequence]]),'Warmup HTTP event sequence has no actual native event')
        need(network.get('requestCount')==len(actual) and {key(row) for row in network['pending']}=={key(row) for row in pending} and len(network['pending'])==len(pending),'Warmup pending HTTP differs from actual native start/terminal events')
        for value in observation['completions']:completed.setdefault(tuple(value['key']),value)
        effective=[row for row in pending if key(row) not in completed]
        need({key(row) for row in network['effectivePending']}=={key(row) for row in effective} and len(network['effectivePending'])==len(effective),'Warmup effective HTTP pending list hid an unproved request')
        query=observation['resourceQuery'];need(query['frameAfter']['completedAt']<=at,'Native document barrier completed after its observation');frame=query['frame']['response']['frameTree']['frame'];document=(native['timeOrigin'],frame['id'],frame['loaderId'],native['documentURL'].split('#')[0])
        ready_now=resource_query_valid(query) and all(number(native.get(name)) for name in ['timeOrigin','sampleTime','heroVisibleMs','rowVisibleMs']) and native['heroVisibleMs']<=native['sampleTime'] and native['rowVisibleMs']<=native['sampleTime'] and ready(native.get('hero')) and ready(native.get('row'))
        if expected_quiet is None or not ready_now or effective or document!=previous_document or len(actual)!=previous_count:expected_quiet=max(at,query['completedAt']) if ready_now and not effective else None
        previous_document=document;previous_count=len(actual)
    need(expected_quiet==quiet and observations[-1]['at']==finish and arm.get('sequence')==last_sequence,'Warmup quiet interval/document continuity is incomplete')
    final_pending=[row for row in rows if row['endSequence'] is None];need({key(row) for row in arm['pending']}=={key(row) for row in final_pending} and len(arm['pending'])==len(final_pending) and arm.get('effectivePending')==[] and all(key(row) in bound_ids for row in final_pending),'Initial native arm still has unproved HTTP pending')
    need(not any(row['requestObservedAt']>quiet for row in rows),'An initial native HTTP request began inside the quiet interval')
    captured=record['network']['allCaptured']['requests']
    original={key(row):row for row in captured if row.get('armed') is False and urlsplit(row['url']).scheme in ['http','https']}
    need(set(original)==identities and all(all(strict_equal(original[key(row)].get(name),row.get(name)) for name in WARMUP_CORE) for row in rows),'Warmup HTTP ledger differs from actual pre-reload native events')
    need(all(all(strict_equal(original[key(row)].get(name),row.get(name)) for name in ['endTimestamp','endSequence','endObservedAt','terminal']) for row in rows if row['endSequence'] is not None),'Warmup fabricated a native terminal event')
    return bounds

def verify_warmup_v3(record):
    proof=record['warmup'];network=record['network'];rows=proof['requests'];arm=proof['armNetwork'];primary=network['primary'];captured=network['allCaptured']['requests']
    need(proof.get('quietMs')==500 and proof.get('timeoutMs')==30000 and proof.get('pollMs')==50 and strict_equal(network.get('preReloadWarmup'),proof),'Monotonic warmup policy or aliases differ')
    need(all(number(proof.get(name)) for name in ['startedMono','finishedMono','armedMono']) and proof['startedMono']<=proof['finishedMono']<=arm['observedMono']<=proof['armedMono']<=primary['requestObservedMono'],'Monotonic warmup/arm/primary ordering invalid')
    bounds=warmup_completion_bounds_v3(proof,captured);bound_ids={tuple(value['key']) for value in bounds};original={key(row):row for row in captured if row.get('armed') is False and urlsplit(row['url']).scheme in ['http','https']};arm_rows={key(row):row for row in arm['requests']}
    need(set(original)==set(arm_rows)=={key(row) for row in rows},'Monotonic warmup arm identities changed')
    for row in rows:
        armed_row=arm_rows[key(row)];later=original[key(row)];core=[*WARMUP_CORE,'requestObservedMono'];tail=['endTimestamp','endSequence','endObservedMono','terminal']
        need(all(strict_equal(row.get(name),armed_row.get(name)) for name in core+tail) and all(strict_equal(row.get(name),later.get(name)) for name in core),'Monotonic warmup arm ledger changed')
        future=row.get('endSequence') is None and type(later.get('endSequence')) is int and later['endSequence']>arm['sequence'] and number(later.get('endObservedMono')) and later['endObservedMono']>=proof['armedMono'] and number(later.get('endTimestamp')) and later['endTimestamp']>=row['timestamp'] and later.get('terminal') in ['finished','failed','redirect']
        pending=row.get('terminal') is None and later.get('terminal')=='pending-at-snapshot' and all(name in row and name in later and row[name] is None and later[name] is None for name in ['endTimestamp','endSequence','endObservedMono','endObservedAt'])
        need(future or pending or all(strict_equal(row.get(name),later.get(name)) for name in tail),'Monotonic terminal event differs before arm')
    barrier=proof['armFrame'];old=proof['observations'][-1]['resourceQuery']['anchorFrame']['response']['frameTree']['frame'];current=barrier['response']['frameTree']['frame'];need(barrier['targetId']==primary['targetId'] and barrier['method']=='Page.getFrameTree' and strict_equal(barrier['params'],{}) and all(old.get(name)==current.get(name) for name in ['id','loaderId','url','urlFragment']) and number(barrier.get('startedMono')) and number(barrier.get('completedMono')) and proof['finishedMono']<=barrier['startedMono']<=barrier['completedMono']<=arm['observedMono'],'Final arm frame differs or reordered')
    pending=[row for row in rows if row['endSequence'] is None];need(arm['sequence']==proof['observations'][-1]['network']['sequence'] and arm.get('effectivePending')==[] and sorted(key(row) for row in arm['pending'])==sorted(key(row) for row in pending) and all(key(row) in bound_ids for row in pending),'HTTP restarted at arm')
    for row in rows:
        need(number(row.get('requestObservedMono')) and row['requestObservedMono']<=proof['finishedMono'] and row.get('armed') is False,'Initial request monotonic ordering missing')
        if row['endSequence'] is None:need(row['endTimestamp'] is None and row.get('endObservedMono') is None and key(row) in bound_ids,'Initial worker completion unproven')
        else:need(number(row.get('endObservedMono')) and row['requestObservedMono']<=row['endObservedMono']<=proof['finishedMono'] and number(row.get('endTimestamp')),'Initial HTTP terminal ordering invalid')
    primary_rows=[row for row in captured if row.get('requestId')==primary['requestId'] and row.get('loaderId')==primary['loaderId'] and row.get('frameId')==primary['frameId'] and row.get('targetId')==primary['targetId'] and row.get('armed') is True]
    need(len(primary_rows)==1 and primary_rows[0].get('requestObservedMono')==primary['requestObservedMono'] and primary_rows[0].get('timestamp')==primary['timestamp'],'Actual primary request mismatch')
    primary_sequence=primary_rows[0].get('requestSequence');need(type(primary_sequence) is int and primary_sequence>arm['sequence'],'Primary request sequence invalid')
    for row in rows:
        later=original[key(row)]
        if row['endSequence'] is None and later['endSequence'] is not None:need((later['endSequence']>primary_sequence) if later['endObservedMono']>=primary['requestObservedMono'] else (later['endSequence']<primary_sequence),'Post-arm terminal and primary sequences disagree')
    return bounds


def record_errors(record,summary,directory,root,consumed):
    try:
        directory=Path(directory).resolve();root=Path(root).resolve();profile_path=directory/'offline-webroot.json';raw=profile_path.read_bytes();need(consumed.get(profile_path.relative_to(root).as_posix())==sha(raw),'Native web profile bytes are missing, changed or unbound');profile=json.loads(raw)
        need(profile.get('finalVerification',{}).get('passed') is True and profile.get('finalVerification',{}).get('sourceUnchanged') is True,'Actual native web files changed')
        need(summary.get('nativeWebProfile',{}).get('files')==profile.get('files'),'Native runtime source manifest differs from actual retained profile')
        options=record['ownershipInputs'];base=options['base'];need(owned(base,'http://127.0.0.1:'+str(summary['port'])+summary.get('baseUrl','')+'/'),'Ownership base differs from actual owned runtime')
        need(not setup_errors(record['setup']),'Actual native performance setup failed')
        need(stack_configured(record['network'].get('stackCapture')),'Required acknowledged Runtime-only pre-timing stack capture is unavailable')
        measurement_proof(record,root,consumed)
        initial_completion=verify_warmup(record)
        diagnostics=record['diagnostics'];need(all(isinstance(diagnostics.get(name),list) for name in ['console','exceptions','badResponses','sockets','handshakes','unhandledRejections','failedRequests']),'Unsliced actual native diagnostic arrays missing')
        need(not diagnostics['exceptions'] and not diagnostics['badResponses'] and not diagnostics['unhandledRejections'] and not any(value.get('errors') for value in diagnostics['sockets']) and not any(type(value.get('status')) is int and value['status']>=400 for value in diagnostics['handshakes']),'Actual native exception, rejection, HTTP or socket error remains blocking')
        need(not any(value.get('type')=='error' or value.get('type')=='warning' and not known_warning(value) for value in diagnostics['console']),'Actual native console error remains blocking')
        profile['referenceSources']=options.get('nativeReferenceSources',[])
        for proof in [*record['network'].get('sourceProofs',[]),*options.get('nativeReferenceSources',[])]:
            if proof.get('bodyFile'):
                name=proof['bodyFile'];need(Path(name).name==name and name not in ['.','..'],'Native body proof escaped its run');path=(directory/'journeys'/name).resolve();need(path.parent==directory/'journeys','Native body proof escaped its run');body_bytes=path.read_bytes();need(consumed.get(path.relative_to(root).as_posix())==sha(body_bytes) and proof_body(proof)==body_bytes,'Actual CDP response body bytes missing, changed or unbound')
        ledger,totals,duplicates=derive(record,base,profile,options.get('trustedInstrumentationSources',[]));declared=record['workBudget'];need(declared.get('schema')==SCHEMA and declared.get('policy')==POLICY and declared.get('complete') is True and declared.get('errors')==[],'Native work budget ownership proof incomplete or wrong policy')
        paths={proof['path'] for row in ledger if row['class']=='native-proven' for proof in row['proofs'] if proof.get('path')}
        if paths:
            source=Path(profile['sourceWebroot']).resolve();configured=Path(profile['configuredWebroot']).resolve();need(source==(Path(summary['runtime'])/'jellyfin-web').resolve() and configured==(Path(summary['runDirectory'])/'offline-native-web').resolve(),'Actual native exemption files belong to different runtime roots')
            manifest={row['path']:row for row in profile['files']}
            for name in paths:
                for folder,field in [(source,'sourceSha256'),(configured,'configuredSha256')]:
                    path=(folder/name).resolve();need(path.is_relative_to(folder) and digest(manifest[name].get(field)) and sha(path.read_bytes())==manifest[name][field],'Actual native exemption source/configured file bytes changed: '+name)
        need(strict_equal(record['network'].get('budgetOwnership'),declared) and record.get('networkBudgetScope')==POLICY and record.get('networkOwnershipComplete') is True,'Ownership aliases or measurement policy differ from actual work budget')
        need(len(declared['ledger'])==len(ledger),'Ownership ledger request denominator differs')
        for expected,actual in zip(ledger,declared['ledger']):
            need(all(strict_equal(actual.get(name),value) for name,value in expected.items()),'Ownership class/bytes/provenance differs from actual native evidence')
            need(isinstance(actual.get('reasons'),list) and actual['reasons'],'Ownership decision has no retained reason')
        need(strict_equal(declared['totals'],totals) and strict_equal(declared['globalDuplicates'],duplicates) and strict_equal(declared.get('initialWorkerCompletionBounds'),initial_completion),'Owned/ambiguous/native/global totals or completion bounds do not reconcile to actual requests')
        measurement=record['measurement'];need(strict_equal({name:measurement.get(name) for name in ['requests','nonImageBytes','duplicateRequests']},{'requests':totals['charged']['requests'],'nonImageBytes':totals['charged']['nonImageBytes'],'duplicateRequests':len(duplicates)}),'Budget measurements differ from actual additional-work ledger')
        main=sorted([row for row in record['network']['allCaptured']['requests'] if row['loaderId']==record['network']['primary']['loaderId']],key=lambda row:row['timestamp']);cold_duplicates=sum(any(previous['url']==row['url'] and previous['method']==row['method'] and (previous['endTimestamp'] is None or previous['endTimestamp']>row['timestamp']) for previous in main[:index]) for index,row in enumerate(main))
        whole=record['wholePageMeasurement'];need(strict_equal({name:whole.get(name) for name in ['requests','nonImageBytes','duplicateRequests']},{'requests':totals['whole']['requests'],'nonImageBytes':totals['whole']['nonImageBytes'],'duplicateRequests':cold_duplicates}),'Whole-page measurements were changed, subtracted or omitted')
        metrics=record['raw']['metrics'];need(all(number(row.get('duration')) and number(row.get('start')) for row in metrics['longTasks']),'Actual long-task duration/start unavailable; unknown work cannot be dropped');need(all(number(row.get('value')) and type(row.get('hadRecentInput')) is bool for row in metrics['shifts']),'Actual layout-shift value/input state unavailable')
        tasks = [row for row in metrics['longTasks'] if row['duration'] > 50]
        # Match the browser's left-to-right Number addition. Python sum can compensate for rounding.
        layout_shift = reduce(add, (row['value'] for row in metrics['shifts'] if not row['hadRecentInput']), 0.0)
        blocking_time = reduce(add, (row['duration'] - 50 for row in tasks), 0.0)
        absolute = {'firstHeroMs':metrics['heroVisibleMs'], 'firstRowMs':metrics['rowVisibleMs'], 'layoutShift':layout_shift,
                    'longTasks':len(tasks), 'totalBlockingTimeMs':blocking_time, 'maxLongTaskMs':max([row['duration'] for row in tasks],default=0)}
        need(metrics['capabilities']['longTasks'] is True and metrics['capabilities']['layoutShift'] is True,'Actual long-task/layout-shift observation unsupported')
        need(all(strict_equal(measurement.get(name),value) and strict_equal(whole.get(name),value) and number(value) for name,value in absolute.items()),'Absolute timings/CLS/strict whole-task fallback were altered by ownership attribution')
        need(not bound_errors(summary,directory,root,consumed),'Actual stopped native log/provider proof failed')
        offline_path=directory/'offline-receipt.json';offline_bytes=offline_path.read_bytes();need(consumed.get(offline_path.relative_to(root).as_posix())==sha(offline_bytes),'Actual offline monitoring bytes missing, changed or unbound');offline=json.loads(offline_bytes);need(offline.get('passed') is True and type(offline.get('sampleCount')) is int and offline['sampleCount']>0 and offline.get('externalConnections')==[] and type(summary.get('pid')) is int and summary['pid'] in offline.get('ownedPids',[]),'Actual owned native performance offline process monitoring failed')
        return []
    except (KeyError,TypeError,ValueError,OSError,AttributeError,UnicodeError) as error:return [str(error)]


def errors(root,test,proof,expected):
    """Bind the named actual per-profile raw record before independent replay."""
    try:
        root=Path(root).resolve();consumed=proof['consumed_inputs'];raw_ref=test['rawEvidence'];summary_ref=test['summaryEvidence'];loaded=[];paths=[]
        for reference in [raw_ref,summary_ref]:
            path=confined(root,reference['path']);data=path.read_bytes();need(consumed.get(reference['path'])==reference['sha256']==sha(data),'Actual performance raw/summary bytes missing, changed or unbound');loaded.append(json.loads(data));paths.append(path)
        raw,summary=loaded;directory=paths[1].parent;need(paths[1].name=='run-summary.json' and paths[0]==directory/'journeys/performance-receipt.json' and directory.is_relative_to(root/'.test-results/rig-receipts'),'Performance raw and summary belong to different actual runtime')
        need(summary.get('healthy') is True and summary.get('releaseEligible') is True and all(summary['identity'].get(name)==expected[name] and expected[name] for name in ['version','sourceSha256','dllSha256','zipSha256']) and summary['pluginDllSha256']==expected['dllSha256'] and summary['pluginZipSha256']==expected['zipSha256'],'Actual performance runtime source/DLL/exact ZIP differs')
        matching=[row for row in raw['results'] if row.get('name')==raw_ref['recordName']];need(len(matching)==1,'Actual performance profile record missing or duplicated');record=matching[0]
        need(test.get('measurements')==record['measurement'],'Wrapper measurements differ from actual named performance record')
        need(record.get('passed') is True and test.get('passed') is True,'Actual additional-work performance record failed')
        issues=record_errors(record,summary,directory,root,consumed)
        for reference,path in zip([raw_ref,summary_ref],paths):need(sha(path.read_bytes())==reference['sha256'],'Performance raw/summary changed during validation')
        return issues
    except (KeyError,TypeError,ValueError,OSError,AttributeError,UnicodeError) as error:return [str(error)]


def verify_scroll_touch_window(touch_events, frame_times, duration_ms):
    """Confirm the counted frames came from the same native touch interval."""
    need(touch_events and safe_count(touch_events[0].get('pid'))
         and all(number(event.get('ts')) and event.get('pid') == touch_events[0]['pid'] for event in touch_events),
         'Mobile scroll native touch stream is missing or ambiguous')
    events = sorted(touch_events, key=lambda event: event['ts'])
    pressed = moved = False
    for event in events:
        name = event['name']
        if name == 'InputLatency::TouchStart':
            need(not pressed, 'Mobile scroll native touch starts before the preceding release')
            pressed = True
        else:
            need(pressed, 'Mobile scroll native touch move or release has no press')
            if name == 'InputLatency::TouchMove':
                moved = True
            else:
                pressed = False
    need(moved and not pressed, 'Mobile scroll native touch did not complete')
    start, end = events[0]['ts'], events[-1]['ts']
    # Node times the dispatch loop. Chromium timestamps the input and records
    # two final animation frames after release, on its own monotonic clock.
    dispatch_tolerance_us = 100_000
    need(abs(end - start - duration_ms * 1000) <= dispatch_tolerance_us,
         'Mobile scroll native touch duration differs from the reported duration')
    need(min(frame_times) >= start and max(frame_times) <= end + dispatch_tolerance_us,
         'Mobile scroll frames fall outside the native touch window')


def scroll_frame_counts(trace, duration_ms):
    frames = {}
    frame_times = []
    touch_events = []
    renderer = None
    for event in trace['traceEvents']:
        if event.get('ph') != 'b':
            continue
        name = event.get('name')
        if name in ('InputLatency::TouchStart', 'InputLatency::TouchMove', 'InputLatency::TouchEnd'):
            touch_events.append(event)
            continue
        if name != 'PipelineReporter':
            continue
        frame = event.get('args', {}).get('frame_reporter', {})
        if frame.get('scroll_state') not in ('SCROLL_COMPOSITOR_THREAD', 'SCROLL_MAIN_THREAD', 'SCROLL_RASTER'):
            continue
        host = (event.get('pid'), frame.get('layer_tree_host_id'))
        frame_id = (frame.get('frame_source'), frame.get('frame_sequence'))
        need(all(safe_count(value) for value in (*host, *frame_id)), 'Scroll frame has incomplete Chromium identity')
        need(renderer in (None, host), 'Scroll trace has more than one scrolling layer tree')
        renderer = host
        state = frame.get('state')
        if state == 'STATE_NO_UPDATE_DESIRED':
            continue
        affected = frame.get('affects_smoothness')
        can_drop = state in ('STATE_DROPPED', 'STATE_PRESENTED_PARTIAL')
        need((can_drop or state == 'STATE_PRESENTED_ALL') and type(affected) is bool and (can_drop or not affected),
             'Scroll frame has an unrecognized Chromium presentation state')
        if state != 'STATE_DROPPED' or affected:
            need(number(event.get('ts')), 'Mobile scroll frame has no native timestamp')
            frame_times.append(event['ts'])
            frames[frame_id] = frames.get(frame_id, False) or affected
    need(bool(frames), 'Scroll trace has no Chromium presentation outcomes')
    verify_scroll_touch_window(touch_events, frame_times, duration_ms)
    dropped = sum(frames.values())
    return {'expected': len(frames), 'presented': len(frames) - dropped, 'dropped': dropped}


def mobile_scroll_errors(root, proof, expected):
    """Check the three mobile captures against the exact installed archive and raw frames."""
    try:
        root = Path(root).resolve()
        refs = proof.get('mobileScrollEvidence')
        need(isinstance(refs, dict), 'Exact-ZIP mobile scroll evidence is missing')
        consumed = proof['consumed_inputs']

        def read_bound(path, digest_value):
            data = path.read_bytes()
            need(sha(data) == digest_value == consumed.get(path.relative_to(root).as_posix()),
                 'Mobile scroll evidence is changed or unbound')
            return data

        summary_path = confined(root, refs['summary']['path'])
        directory = summary_path.parent
        raw_path = confined(root, refs['raw']['path'])
        need(summary_path.name == 'run-summary.json' and directory.is_relative_to(root / '.test-results/rig-receipts')
             and raw_path == directory / 'journeys/performance-receipt.json', 'Mobile scroll evidence is outside its owned run')
        summary = json.loads(read_bound(summary_path, refs['summary']['sha256']))
        need(summary.get('healthy') is True and summary.get('releaseEligible') is True and
             all(expected[name] and summary['identity'].get(name) == expected[name]
                 for name in ('version', 'sourceSha256', 'dllSha256', 'zipSha256')) and
             summary.get('pluginDllSha256') == expected['dllSha256'] and summary.get('pluginZipSha256') == expected['zipSha256'],
             'Mobile scroll runtime source/DLL/exact ZIP differs')
        need(summary.get('runtimeVersion') == '12.2' and summary.get('tier', {}).get('tier') == 'large',
             'Mobile scroll requires the canonical large-library Jellyfin 12.2 run')
        raw = json.loads(read_bound(raw_path, refs['raw']['sha256']))
        samples = raw.get('mobileScroll')
        need(isinstance(samples, list) and len(samples) == 3 and
             all(type(sample.get('cpu')) is int for sample in samples) and {sample['cpu'] for sample in samples} == {1, 4, 6},
             'Mobile scroll requires one capture each at 1x, 4x and 6x')
        trace_hashes = set()
        for sample in samples:
            cpu = sample['cpu']
            viewport = sample['viewport']
            need(sample.get('profile') == 'mobile Chromium' and viewport.get('width') == 412 and viewport.get('height') == 915
                 and type(viewport.get('y')) is int and viewport['y'] == 0 and viewport.get('touch') is True and viewport.get('dpr') == 2.625
                 and number(sample.get('durationMs')) and 5000 <= sample['durationMs'] <= 6000
                 and number(sample.get('distance')) and sample['distance'] >= 915, f'Mobile scroll {cpu}x input or viewport is incomplete')
            trace = sample['trace']
            filename = f'mobile-scroll-{cpu}x.json'
            need(trace.get('file') == filename and trace['sha256'] not in trace_hashes, 'Mobile scroll trace name or identity is reused')
            trace_hashes.add(trace['sha256'])
            path = confined(root, (raw_path.parent / filename).relative_to(root).as_posix())
            need(path == raw_path.parent / filename and path.stat().st_size <= 256 * 1024 * 1024,
                 'Mobile scroll trace exceeds its confined file or byte limit')
            data = read_bound(path, trace['sha256'])
            need(type(trace.get('bytes')) is int and len(data) == trace['bytes'], 'Mobile scroll trace has the wrong byte count')
            counts = scroll_frame_counts(json.loads(data), sample['durationMs'])
            dropped = 100 * counts['dropped'] / counts['expected']
            need(strict_equal(sample.get('frames'), counts) and number(sample.get('droppedPercent'))
                 and sample['droppedPercent'] == dropped, f'Mobile scroll {cpu}x result does not match the retained trace')
            need(cpu != 1 or dropped <= 5, f'Mobile scroll 1x drops {dropped:.2f}% of frames, limit 5%')
            need(sample.get('passed') is True, f'Mobile scroll {cpu}x did not complete successfully')
        return []
    except (KeyError, TypeError, ValueError, OSError, AttributeError, UnicodeError) as error:
        return [str(error)]
