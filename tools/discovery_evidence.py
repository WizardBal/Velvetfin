"""Fail-closed M4 discovery and same-step current-candidate replay evidence.

Historical discoveries never grant current-build credit. The floor is 200 exact
normal-generator seeds, three independently causal classes, two distinct native
minimized confirmations per class, and exact original/minimized current replays.
"""
from __future__ import annotations
import argparse,base64,copy,hashlib,io,ipaddress,itertools,json,math,re,zipfile
from pathlib import Path
from urllib.parse import parse_qsl,quote,urlsplit
from flat_package import plugin_file_data,validate_release_archive
import native_auth_evidence
from release_evidence import confined,identity,capture_inputs,write_receipt

ACTIONS=['home','details','back','forward','reload','customize','save','dismiss','hover','hide','resize','fault','clear','wait','favorite','watched','switch']
CLASSES={'initial-home-mount':'fresh-sign-in-double-mount','home-recovers-after-clear':'startup-settings-recovery','current-account-home':'late-previous-account-refresh'}
FIXTURES=['adult-new','adult-history','shared-device-a','shared-device-b','one-library','child-pg']
OLD19={'version':'1.2.0.19','zipSha256':'cddabbba16ee84cf974dc1701bdf4bab9c9caea429656668f44faf86f01538e0','dllSha256':'25dd8726587aef92ff43b36c923996455b361c702048f9bc7db68b4f8313538b'}
QUALIFIER_INPUTS=('tools/discovery_evidence.py','tools/flat_package.py','tools/release_evidence.py','tools/release_counts.py','tools/corpus_evidence.py','tools/journey_evidence.py','tools/server_log_evidence.py','tools/provider_evidence.py','tools/rig/offline_providers.py','tools/rig/server_log.py','tools/rig/runtime-registry.json','plugin/tools/rig/e2e/native-warning-allowlist.json')
QUALIFICATION_NAMES=['historical200-three-causal-classes-two-minimized-confirmations',*[identifier+'-'+kind for identifier in CLASSES for kind in ['generated','minimized']]]
CURRENT_QUALIFICATION_NAMES=['current-200-native-seeds',*[identifier+'-two-causal-success-seeds' for identifier in CLASSES],'current-three-negative-controls']
sha=lambda raw:hashlib.sha256(raw).hexdigest()
finite=lambda value:isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value)
normal=lambda value:str(value or '').replace('-','').lower()
_AUTH_VERIFIER = Path(native_auth_evidence.__file__).resolve()
_AUTH_VERIFIER_SHA = sha(_AUTH_VERIFIER.read_bytes())
_NEXT_UP_PATH = re.compile(r'(/jellyfin)?/Shows/NextUp')

def _seed_rng(seed):
    """Bit-exact Mulberry32/Math.imul used by the normal generator."""
    x=seed&0xffffffff
    def rng():
        nonlocal x
        x=(x+0x6d2b79f5)&0xffffffff;n=x
        n=((n^(n>>15))*(n|1))&0xffffffff
        n^=(n+(((n^(n>>7))*(n|61))&0xffffffff))&0xffffffff
        return ((n^(n>>14))&0xffffffff)/4294967296
    return rng

def generated(seed):
    rng = _seed_rng(seed)
    return [{'action':ACTIONS[int(rng()*len(ACTIONS))],'value':int(rng()*100000)} for _ in range(20+int(rng()*41))]

def archive_identity(path):
    # Read once: the identity and both validations must describe the same ZIP
    # bytes, even if another process replaces the path while this runs.
    raw=Path(path).read_bytes()
    _folder,dll,meta_bytes=plugin_file_data(io.BytesIO(raw))
    version=json.loads(meta_bytes)['version']
    validate_release_archive(io.BytesIO(raw),version,sha(dll))
    return {'version':version,'zipSha256':sha(raw),'dllSha256':sha(dll)}

def _require(condition,message):
    if not condition:raise ValueError(message)

class Reader:
    def __init__(self,root):self.root=Path(root).resolve();self.consumed={}
    def read(self,path,digest=None,json_value=True,artifact=True):
        path=confined(self.root,str(path));relative=path.relative_to(self.root).as_posix()
        if artifact:_require(path.is_relative_to(self.root/'.test-results'),'Discovery artifacts must be retained workspace test results')
        raw=path.read_bytes();actual=sha(raw)
        if digest is not None:_require(digest==actual,'Changed raw discovery artifact: '+relative)
        if relative in self.consumed:_require(self.consumed[relative]==actual,'Artifact changed during discovery audit: '+relative)
        self.consumed[relative]=actual
        return json.loads(raw) if json_value is True else raw.decode('utf-8') if json_value is False else raw
    def reference(self,reference,directory=None):
        _require(isinstance(reference,dict) and re.fullmatch('[a-f0-9]{64}',reference.get('sha256','')),'Missing exact raw artifact hash')
        path=reference['path']
        if directory is not None:
            _require(Path(path).name==path,'Raw replay reference escaped its own journeys directory')
            path=(directory/path).relative_to(self.root).as_posix()
        return self.read(path,reference['sha256'])

def _loopback(url):
    try:
        parsed=urlsplit(url)
        return parsed.scheme in ['http','https'] and not parsed.username and not parsed.password and (parsed.hostname=='localhost' or ipaddress.ip_address(parsed.hostname).is_loopback)
    except (TypeError,ValueError):return False

def _native_actor(record,user_id,before=None):
    """An actual successful native browser user GET, never an assertion label."""
    return bool(normal(user_id)) and any(request.get('method')=='GET' and request.get('status')==200 and _loopback(request.get('url')) and re.search(r'/Users/'+re.escape(normal(user_id))+r'$',urlsplit(request['url']).path,re.I) and finite(request.get('at')) and (before is None or request['at']<=before) for request in record.get('requests',[]))

def native_response(response, *, allow_empty=False):
    """Actual durable CDP bytes; no Response.body fallback or hidden HTTP read."""
    try:
        proof=response['nativeBody'];data=base64.b64decode(response['base64'],validate=True)
        # Chromium's fulfilled-route loading-finished timestamp can precede its
        # response-received timestamp. Bind both to the same native request
        # clock, and separately prove the observed response/body-read order.
        valid_length = bool(data) or allow_empty and all(
            key.lower() != 'content-length' or str(value) == '0'
            for key, value in response.get('headers', {}).items())
        clocks = (response['requestTimestamp'], response['at'], proof['loadingFinishedTimestamp'],
                  proof['responseTimestamp'], proof['startedAt'], proof['finishedAt'])
        return bool(
            _loopback(response['url']) and proof['complete'] is True and proof['noRefetch'] is True
            and proof['durableMessages'] is True
            and proof['readBy'] == 'direct native CDP Network.getResponseBody; no HTTP refetch'
            and proof['requestId'] == response['requestId']
            and response['loaderId'] and proof['requestLoaderId'] == response['loaderId'] == proof['loaderId']
            and not response.get('bodyError') and valid_length and type(response['bytes']) is int
            and response['bytes'] == len(data) and response['sha256'] == sha(data)
            and all(map(finite, clocks))
            and response['requestTimestamp'] <= min(proof['loadingFinishedTimestamp'], proof['responseTimestamp'])
            and response['at'] <= proof['startedAt'] <= proof['finishedAt'])
    except (KeyError,ValueError,TypeError,AttributeError):return False

def _initiator_frames(initiator):
    frames=[];stack=initiator.get('stack')
    for _ in range(64):
        if not stack:break
        frames.extend(stack.get('callFrames',[]));stack=stack.get('parent')
    return frames

def _initiator_stack(initiator):
    return '\n'.join(f"{frame.get('functionName') or '(anonymous)'} at {frame.get('url','')}:{frame['lineNumber']+1}:{frame['columnNumber']+1}" for frame in _initiator_frames(initiator))

def _resolved_initiator(protocol):
    """Rebuild only parents present in native events or exact native replies."""
    resolved=copy.deepcopy(protocol['initiator']);capture=protocol.get('asyncStack') or {};reads=capture.get('parentReads',[]);used=set();ids=set()
    if capture.get('enabled') is True:
        commands=capture['commands']
        _require(capture.get('maxDepth')==32 and len(commands)==2 and commands[0]['method']=='Debugger.enable' and isinstance(commands[0].get('response'),dict) and commands[1]['method']=='Debugger.setAsyncCallStackDepth' and commands[1].get('params')=={'maxDepth':32},'Actual bounded native async debugger configuration missing')
        def visit(stack,depth=0):
            if not stack:return
            _require(depth<64,'Native async parent depth exceeded')
            if stack.get('parent'):visit(stack['parent'],depth+1);return
            if not stack.get('parentId'):return
            identity=stack['parentId'];key=json.dumps(identity,sort_keys=True);_require(key not in ids,'Native async parent cycle');ids.add(key)
            matches=[(index,row) for index,row in enumerate(reads) if row.get('stackTraceId')==identity]
            _require(len(matches)==1,'Native async parent reply missing or ambiguous');index,row=matches[0];used.add(index)
            _require(row.get('method')=='Debugger.getStackTrace' and row.get('response',{}).get('stackTrace')==row.get('stackTrace') and isinstance(row.get('stackTrace'),dict) and finite(row.get('observedAt')),'Actual native async parent response differs')
            stack['parent']=copy.deepcopy(row['response']['stackTrace']);visit(stack['parent'],depth+1)
        visit(resolved.get('stack'))
    _require(used==set(range(len(reads))),'Unbound native async parent response')
    _require(protocol.get('resolvedInitiator',protocol['initiator'])==resolved,'Resolved initiator contains frames absent from actual native replies')
    return resolved

def _fault_identity(record,event):
    try:
        guid,native=event['requestGuid'],event['nativeRequestId'];actual=[row for row in record['requests'] if row.get('requestGuid')==guid];protocol=[row for row in record['nativeFaultRequests'] if row.get('requestId')==native];proof=event['nativeInitiator']
        if not(guid and native and len(actual)==len(protocol)==1):return False
        resolved=_resolved_initiator(protocol[0])
        return bool(actual[0]['nativeRequestId']==native and all(row['url']==event['url'] and row['method']==event['method'] for row in [actual[0],protocol[0]]) and proof['source']=='direct native CDP Network.requestWillBeSent.initiator' and proof['requestGuid']==guid and proof['nativeRequestId']==native and proof['url']==event['url'] and proof['method']==event['method'] and proof['initiator']==protocol[0]['initiator'] and proof.get('resolvedInitiator',proof['initiator'])==resolved and proof.get('asyncStack',{})==protocol[0].get('asyncStack',{}) and event['initiatorStack']==_initiator_stack(resolved) and not event.get('requestIdentityError'))
    except (KeyError,TypeError,ValueError,AttributeError):return False


def _owned_fault_frames(initiator, endpoint, mount, required):
    """Match direct frames from the versioned Velvetfin script for this server mount."""
    if initiator.get('type') != 'script':
        return False
    asset = (endpoint.scheme, endpoint.netloc, mount + '/web/velvetfin/velvetfin.js')
    callers = set()
    for frame in initiator['stack']['callFrames']:
        script = urlsplit(frame['url'])
        if (script.scheme, script.netloc, script.path) == asset and '#' not in frame['url']:
            callers.add(frame['functionName'])
    return required <= callers


def _owned_body_fault(record, event, endpoint, mount, body, callers):
    try:
        if (endpoint.fragment or event['method'] != 'GET' or event['status'] != 200 or event['injected'] is not True
                or event.get('error') or type(event['id']) is not int or event['id'] < 1
                or not _fault_identity(record, event)):
            return False

        request_id = event['nativeRequestId']
        request = next(row for row in record['nativeFaultRequests'] if row['requestId'] == request_id)
        responses = [row for row in record['faultResponses'] if row.get('requestId') == request_id]
        if len(responses) != 1:
            return False

        if not _owned_fault_frames(request['initiator'], endpoint, mount, callers):
            return False

        response = responses[0]
        proof = response['nativeBody']
        loader = request['loaderId']
        frame = request['frameId']
        marker = str(event['id'])
        return bool(native_response(response, allow_empty=not body)
                    and response['url'] == event['url'] and response['method'] == 'GET' and response['status'] == 200
                    and loader and loader == response['loaderId'] == event['nativeInitiator']['loaderId']
                    and frame and frame == response['frameId'] == event['nativeInitiator']['frameId'] == proof['requestFrameId']
                    and proof.get('responseFrameId', frame) == frame
                    and response['requestTimestamp'] == request['requestTimestamp']
                    and marker == response['faultId'] == response['headers']['x-velvetfin-test-fault']
                    and response['bytes'] == len(body) and response['sha256'] == event['bodySha256'] == sha(body)
                    and base64.b64decode(response['base64'], validate=True) == body)
    except (AttributeError, IndexError, KeyError, TypeError, ValueError):
        return False


def _continue_body_fault_errors(record):
    errors = []
    checked = set()
    for event in record.get('faults', []):
        kind = event.get('kind')
        if kind not in ('malformed', 'empty'):
            continue
        endpoint = urlsplit(event.get('url', ''))
        match = re.fullmatch(r'(/jellyfin)?/(Shows/NextUp|UserItems/Resume)', endpoint.path)
        if not match:
            continue
        request_id = event.get('nativeRequestId')
        body = b'{"truncated":' if kind == 'malformed' else b''
        if (not _owned_body_fault(record, event, endpoint, match[1] or '', body, {'getJSON', 'readContinueSources'})
                or request_id in checked):
            title = 'Next Up' if match[2] == 'Shows/NextUp' else 'Resume'
            errors.append(f'{kind.capitalize()} {title} fault lacks its exact Velvetfin request and response')
        else:
            checked.add(request_id)
    return errors


def _owned_user_views_fault(record, event, endpoint, mount):
    try:
        return (endpoint.path == mount + '/UserViews' and event['method'] == 'GET' and '#' not in event['url']
                and _loopback(event['url']) and _fault_identity(record, event)
                and _owned_fault_frames(event['nativeInitiator']['initiator'], endpoint, mount, {'getJSON', ''}))
    except (AttributeError, KeyError, TypeError, ValueError):
        return False


def _user_views_fault_errors(record):
    errors = []
    checked = set()
    for event in record.get('faults', []):
        kind = event.get('kind')
        if kind not in ('reorder', 'status', 'malformed', 'empty'):
            continue
        endpoint = urlsplit(event.get('url', ''))
        match = re.fullmatch(r'(/jellyfin)?/(UserViews|Users/[^/]+/Views)', endpoint.path)
        if not match:
            continue
        mount = match[1] or ''
        request_id = event.get('nativeRequestId')
        if kind in ('malformed', 'empty'):
            body = b'{"truncated":' if kind == 'malformed' else b''
            valid = (endpoint.path == mount + '/UserViews' and _loopback(event['url'])
                     and _owned_body_fault(record, event, endpoint, mount, body, {'getJSON', ''}))
            issue = f'{kind.capitalize()} UserViews fault lacks its exact Velvetfin request and response'
        else:
            valid = _owned_user_views_fault(record, event, endpoint, mount)
            issue = 'UserViews fault lacks its exact Velvetfin request'
        if not valid or request_id in checked:
            errors.append(issue)
        else:
            checked.add(request_id)
    return errors


def _network_fault_console_candidates(record, event, raw):
    """Join the acknowledged route abort to its direct Chromium/PW terminal and console row."""
    error = 'net::ERR_FAILED'
    delivery_ms = 200
    if (event['injected'] is not True or event['abortCode'] != 'failed' or event.get('error')
            or type(event['status']) is not int or event['status'] != 0 or event['method'] != 'GET'
            or not _loopback(event['url']) or '#' in event['url']
            or not _fault_identity(record, event)):
        return None

    request_id, guid = event['nativeRequestId'], event['requestGuid']
    native = next(row for row in record['nativeFaultRequests'] if row['requestId'] == request_id)
    endpoint = urlsplit(event['url'])
    next_up = _NEXT_UP_PATH.fullmatch(endpoint.path)
    if next_up and not _owned_fault_frames(native['initiator'], endpoint, next_up[1] or '', {'getJSON', 'continueWatching'}):
        return None

    requests = [row for row in raw['requests'] if row.get('nativeRequestId') == request_id or row.get('requestGuid') == guid]
    failures = [row for row in raw['failedRequests'] if row.get('nativeRequestId') == request_id or row.get('requestGuid') == guid]
    if (len(requests) != 1 or len(failures) != 1 or 'status' in requests[0]
            or any(row.get('requestId') == request_id for row in record['faultResponses'])):
        return None

    initiation = event['nativeInitiator']
    terminal, browser = native['loadingFailure'], failures[0]
    if (not native['frameId'] or native['frameId'] != initiation['frameId']
            or not native['loaderId'] or native['loaderId'] != initiation['loaderId']
            or terminal['event'] != 'Network.loadingFailed' or terminal['requestId'] != request_id
            or terminal['type'] not in ('Fetch', 'XHR') or terminal['type'].lower() != requests[0]['type']
            or terminal['errorText'] != error or terminal['canceled'] is not False
            or terminal.get('blockedReason')
            or browser['error'] != error or browser['nativeRequestId'] != request_id or browser['requestGuid'] != guid
            or browser['method'] != event['method'] or browser['url'] != event['url']):
        return None

    started, completed = event['at'], event['completedAt']
    request_time, request_wall_time = native['requestTimestamp'], native['requestWallTime']
    terminal_time, native_at, browser_at = terminal['timestamp'], terminal['at'], browser['at']
    # The CDP timestamp is monotonic. Use its original request clock pair to
    # compare the terminal with the host delivery times of the two listeners.
    if (not all(finite(value) for value in (started, completed, request_time, request_wall_time,
                                           terminal_time, native_at, browser_at, requests[0]['at']))
            or not requests[0]['at'] <= started <= min(completed, native_at, browser_at)
            or max(native_at, browser_at) > completed + delivery_ms
            or terminal_time < request_time):
        return None
    estimated_at = (request_wall_time + terminal_time - request_time) * 1000
    if abs(estimated_at - native_at) > delivery_ms or abs(native_at - browser_at) > delivery_ms:
        return None

    return {index for index, row in enumerate(raw['console'])
            if row.get('type') == 'error' and row.get('url') == event['url']
            and row.get('text') == 'Failed to load resource: ' + error and finite(row.get('at'))
            and started <= row['at'] and abs(row['at'] - native_at) <= delivery_ms
            and abs(row['at'] - browser_at) <= delivery_ms}


def _forced_console_pairs(candidates):
    pairs = {}
    while candidates:
        forced = {request: next(iter(indices)) for request, indices in candidates.items() if len(indices) == 1}
        claimed = set(forced.values())
        if not forced or len(claimed) != len(forced):
            break
        pairs.update(forced)
        for request in forced:
            del candidates[request]
        for indices in candidates.values():
            indices.difference_update(claimed)
    return pairs


def _network_fault_diagnostic_pairs(record):
    errors, candidates = [], {}
    issue = 'Injected network fault lacks its exact native request, terminal and console diagnostic'
    raw = record.get('rawDiagnostics') or {}
    for event in record.get('faults', []):
        if event.get('kind') != 'network':
            continue
        request_id = event.get('nativeRequestId')
        try:
            indices = (_network_fault_console_candidates(record, event, raw)
                       if raw['console'] == record['console'] and raw['requests'] == record['requests'] else None)
        except (AttributeError, IndexError, KeyError, OverflowError, TypeError, ValueError):
            indices = None
        if not indices or request_id in candidates:
            errors.append(issue)
        else:
            candidates[request_id] = indices
    # Close aborts can see the same console row. Resolve only pairs that are
    # forced by the exact transport evidence, and retain every unresolved row.
    pairs = _forced_console_pairs(candidates)
    errors.extend(issue for _ in candidates)
    return errors, pairs


def _network_fault_diagnostics(record):
    errors, pairs = _network_fault_diagnostic_pairs(record)
    return errors, set(pairs.values())


def _status_fault_response(event, response):
    marker=str(event.get('id'))
    return (native_response(response) and response['requestId']==event['nativeRequestId']
            and response.get('faultId')==marker==response.get('headers',{}).get('x-velvetfin-test-fault')
            and response.get('url')==event['url'] and response.get('method')==event.get('method')=='GET'
            and response.get('status')==event['status'] and response.get('sha256')==event.get('bodySha256')
            and event['at']<=response.get('at',-1)<=event['completedAt']+1500)


def intentional_status(record,entry):
    """Account only for an exact emitted marked status response, never a waiver."""
    for event in record.get('faults',[]):
        if not _fault_identity(record,event):continue
        if event.get('kind')!='status' or event.get('injected') is not True or event.get('error') or type(event.get('status')) is not int:continue
        if not finite(event.get('at')) or not finite(event.get('completedAt')) or not finite(entry.get('at')) or not event['at']<=entry['at']<=event['completedAt']+1500:continue
        if entry.get('url')!=event.get('url'):continue
        if entry.get('type')=='error':
            if not re.fullmatch(r'Failed to load resource: the server responded with a status of '+str(event['status'])+r' \([^\r\n]+\)',entry.get('text','')):continue
        elif entry.get('status')!=event['status']:continue
        if any(_status_fault_response(event,response) for response in record.get('faultResponses',[])):return True
    return False

def _empty_views_parse_warning(row, message, native_script):
    error = "Failed to execute 'json' on 'Response': Unexpected end of JSON input"
    arguments = row.get('arguments')
    if not isinstance(arguments, list) or len(arguments) != 2 or not isinstance(arguments[1], dict):
        return False
    stack = arguments[1].get('stack')
    if not isinstance(stack, str):
        return False
    header, _, frames = stack.partition('\n')
    native, asset = re.escape(native_script), re.escape(row['url'])
    location = r':[1-9][0-9]*:[1-9][0-9]*'
    expected = (rf'    at {native}{location}\n'
                rf'    at async Object\.feedViews \({asset}{location}\)\n'
                rf'    at async readLibraryReadiness \({asset}{location}\)')
    return (header == 'SyntaxError: Unexpected end of JSON input' and re.fullmatch(expected, frames)
            and row.get('text') == message + ' SyntaxError: ' + error + '\n' + frames
            and arguments == [message, {'message': error, 'stack': stack}])


def _network_views_warning(row, native, asset, api_asset, message):
    try:
        detail = row['arguments'][1]
        stack = detail['stack']
        frames = native['initiator']['stack']['callFrames']
        names = ['window.fetch', 'k', 'value', 'value', 'getJSON', '']
        if (row.get('type') != 'warning' or row['url'].split('?')[0] != asset or '#' in row['url']
                or row['arguments'] != [message, {'message':'Failed to fetch', 'stack':stack}]
                or row.get('text') != message + ' ' + stack or len(frames) != 6):
            return False
        if any(frame['functionName'] != names[index]
               or any(type(frame.get(key)) is not int or frame[key] < 0 for key in ['lineNumber', 'columnNumber'])
               for index, frame in enumerate(frames)):
            return False
        if (frames[0]['url'] != 'velvetfin-test-instrumentation://metrics/init.js'
                or any(frame['url'] != frames[1]['url'] or frame['url'].split('?')[0] != api_asset
                       or '#' in frame['url'] for frame in frames[1:4])
                or any(frame['url'] != row['url'] for frame in frames[4:])):
            return False
        labels = ['window.fetch', 'k', 'e.value', 'e.value', 'Object.getJSON']
        lines = [f"    at {labels[i]} ({frame['url']}:{frame['lineNumber']+1}:{frame['columnNumber']+1})"
                 if i < 5 else f"    at {frame['url']}:{frame['lineNumber']+1}:{frame['columnNumber']+1}"
                 for i, frame in enumerate(frames)]
        prefix = '\n'.join(['TypeError: Failed to fetch', *lines])
        location = re.escape(row['url']) + r':[1-9][0-9]*:[1-9][0-9]*'
        tail = (rf'\n    at async Object\.feedViews \({location}\)'
                rf'\n    at async readLibraryReadiness \({location}\)')
        return stack.startswith(prefix) and re.fullmatch(tail, stack[len(prefix):]) is not None
    except (AttributeError, IndexError, KeyError, TypeError, ValueError):
        return False


def _network_library_warning_indices(record, message, pairs=None):
    raw = record.get('rawDiagnostics') or {}
    _, network_pairs = _network_fault_diagnostic_pairs(record)
    candidates = {}
    for event in record.get('faults', []):
        request_id = event.get('nativeRequestId')
        if event.get('kind') != 'network' or request_id not in network_pairs:
            continue
        endpoint = urlsplit(event['url'])
        mount = re.fullmatch(r'(/jellyfin)?/UserViews', endpoint.path)
        query = parse_qsl(endpoint.query, keep_blank_values=True)
        if (not mount or len(query) != 1 or query[0][0] != 'userId' or not query[0][1]
                or not _owned_user_views_fault(record, event, endpoint, mount[1] or '')):
            continue
        actor_url = f"{endpoint.scheme}://{endpoint.netloc}{mount[1] or ''}/Users/{query[0][1]}"
        if not any(row.get('method') == 'GET' and row.get('status') == 200 and row.get('url') == actor_url
                   and finite(row.get('at')) and row['at'] <= event['at'] for row in raw['requests']):
            continue
        native = next(row for row in record['nativeFaultRequests'] if row['requestId'] == request_id)
        if native['loadingFailure']['type'] != 'Fetch':
            continue
        failure = next(row for row in raw['failedRequests'] if row['nativeRequestId'] == request_id)
        asset = f"{endpoint.scheme}://{endpoint.netloc}{mount[1] or ''}/web/velvetfin/velvetfin.js"
        api_asset = f"{endpoint.scheme}://{endpoint.netloc}{mount[1] or ''}/web/node_modules.jellyfin-apiclient.bundle.js"
        indices = {index for index, row in enumerate(raw['console'])
                   if finite(row.get('at')) and event['at'] <= row['at']
                   and abs(row['at'] - native['loadingFailure']['at']) <= 200
                   and abs(row['at'] - failure['at']) <= 200
                   and _network_views_warning(row, native, asset, api_asset, message)}
        if indices:
            candidates[request_id] = indices
    matched = _forced_console_pairs(candidates)
    if pairs is not None:
        pairs.update(matched)
    return set(matched.values())


def _library_status_observed(record, event, raw):
    responses=[row for row in record.get('faultResponses',[]) if _status_fault_response(event,row)]
    if len(responses)!=1:return False
    response=responses[0];proof=response['nativeBody']
    request=next(row for row in record['nativeFaultRequests'] if row['requestId']==event['nativeRequestId'])
    wall=request.get('requestWallTime');started=request.get('requestTimestamp');frame=request.get('frameId')
    if (not finite(wall) or wall!=response.get('requestWallTime') or started!=response['requestTimestamp']
            or not frame or frame!=response.get('frameId') or frame!=proof.get('requestFrameId') or frame!=proof.get('responseFrameId')
            or request['loaderId']!=response['loaderId']):return False
    first_byte=(wall+proof['responseTimestamp']-started)*1000
    if not event['respondedAt']<=first_byte<=response['at']:return False
    # Fault rules may fulfill several requests for the same URL and status.
    # Match this response clock to its own browser observation window.
    statuses=[row for row in raw.get('badResponses',[]) if row.get('url')==event['url'] and row.get('status')==event['status']
              and finite(row.get('at')) and event['respondedAt']<=row['at'] and abs(row['at']-first_byte)<=200]
    return len(statuses)==1


def _library_list_warning_indices(record):
    message = '[Velvetfin] library list unavailable; feeds wait until retry'
    raw = record.get('rawDiagnostics') or {}
    if raw.get('console') != record.get('console') or raw.get('requests') != record.get('requests'):
        return set()
    matches = []
    for event in record.get('faults', []):
        kind = event.get('kind')
        responded, completed = event.get('respondedAt'), event.get('completedAt')
        if (kind not in ('status', 'malformed', 'empty') or not all(map(finite, (event.get('at'), responded, completed)))
                or not event['at'] <= responded <= completed):
            continue
        endpoint = urlsplit(event.get('url', ''))
        mount = re.fullmatch(r'(/jellyfin)?/UserViews', endpoint.path)
        if not mount or not _owned_user_views_fault(record, event, endpoint, mount[1] or ''):
            continue
        asset = f"{endpoint.scheme}://{endpoint.netloc}{mount[1] or ''}/web/velvetfin/velvetfin.js"
        script_urls, native_script = None, None
        if kind == 'status':
            if event.get('status') != 503 or event.get('bodySha256') != sha(b'{"error":"injected rig fault"}'):
                continue
            if event.get('injected') is not True or event.get('error') or not _library_status_observed(record,event,raw):
                continue
            suffix = 'Response'
            error = {'type': 'basic'}
        else:
            body = b'{"truncated":' if kind == 'malformed' else b''
            if not _owned_body_fault(record, event, endpoint, mount[1] or '', body, {'getJSON', ''}):
                continue
            response = next(row for row in record['faultResponses'] if row['requestId'] == event['nativeRequestId'])
            if not finite(response.get('at')) or not event['at'] <= response['at'] <= completed + 1000:
                continue
            frames = event['nativeInitiator']['initiator']['stack']['callFrames']
            script_urls = {frame['url'] for frame in frames if frame['url'].split('?')[0] == asset and '#' not in frame['url']}
            if kind == 'empty':
                request = next(row for row in record['nativeFaultRequests'] if row['requestId'] == event['nativeRequestId'])
                wall_time = request.get('requestWallTime')
                if not finite(wall_time) or wall_time != response.get('requestWallTime'):
                    continue
                # Console delivery can precede Node's receipt of the CDP response event.
                first_byte = (wall_time + (response['nativeBody']['responseTimestamp'] - request['requestTimestamp'])) * 1000
                if not finite(first_byte) or not responded <= first_byte <= response['at']:
                    continue
                responded = first_byte
                native_asset = f"{endpoint.scheme}://{endpoint.netloc}{mount[1] or ''}/web/node_modules.jellyfin-apiclient.bundle.js"
                native_scripts = {frame['url'] for frame in frames if frame['url'].split('?')[0] == native_asset
                                  and '#' not in frame['url'] and urlsplit(frame['url']).query}
                if len(native_scripts) != 1:
                    continue
                native_script = native_scripts.pop()
            else:
                responded = max(responded, response['at'])
                suffix = 'SyntaxError: Unexpected end of JSON input'
                error = {'message': 'Unexpected end of JSON input', 'stack': suffix}
        warnings = [index for index, row in enumerate(raw['console'])
                    if row.get('type') == 'warning'
                    and row.get('url', '').split('?')[0] == asset and '#' not in row['url']
                    and (script_urls is None or row['url'] in script_urls)
                    and finite(row.get('at')) and responded <= row['at'] <= completed + 1000
                    and (_empty_views_parse_warning(row, message, native_script) if native_script is not None
                         else row.get('text') == message + ' ' + suffix and row.get('arguments') == [message, error])]
        if len(warnings) == 1:
            matches.extend(warnings)
    return {index for index in matches if matches.count(index) == 1} | _network_library_warning_indices(record, message)


def _same_historical_invariant(record,row,identifier):
    """A DOM assertion for the independently witnessed old duplicate root bug."""
    if identifier!='initial-home-mount':return False
    witness=causal_witness(record,identifier)
    if not witness:return False
    prefix='Error: duplicate Velvetfin roots/hero/panel '
    try:
        line=row['message'].splitlines()[0]
        if not line.startswith(prefix):return False
        dom=json.loads(line[len(prefix):]);count=len(witness['roots'])
        return dom.get('roots')==count>=2 and type(dom.get('heroes')) is int and 0<=dom['heroes']<=count and type(dom.get('panels')) is int and 0<=dom['panels']<=1 and not dom.get('xss') and not dom.get('unhandled')
    except (KeyError,TypeError,ValueError,AttributeError):return False

def _observed_actor(observation, actor):
    native = observation.get('nativeCurrentUser') or {}
    snapshot = observation.get('snapshot') or {}
    user_id = observation.get('userId')
    return (observation.get('producer') == 'explicit-node-native-api-oracle-and-passive-browser-DOM'
            and native.get('status') == 200 and native.get('route') == '/Users/' + str(user_id)
            and normal(user_id) == normal(native.get('returnedUserId')) == normal(snapshot.get('userId')) == actor)


def _seeded_auth_phases(record, people):
    """Bind raw transitions to the normal seed, owned actors and adjacent native observations."""
    seed, steps, results = record['seed'], record['steps'], record['results']
    _require(type(seed) is int and steps == generated(seed) and len(results) == len(steps),
             'Native authentication steps differ from the normal generator')
    profile = FIXTURES[int(_seed_rng(seed)() * len(FIXTURES))]
    actors = {role: normal(people['users'][role]['Id']) for role in FIXTURES}
    _require(record['profile'] == profile and len(set(actors.values())) == len(FIXTURES)
             and all(re.fullmatch('[a-f0-9]{32}', actor) for actor in actors.values()),
             'Native authentication fixture profile or actors differ')

    setup = record['setup']
    bootstrap = setup['bootstrap']
    identity = bootstrap['nativeIdentity']
    old_user, old_token, server = actors[profile], bootstrap['tokenSha256'], normal(bootstrap['serverId'])
    _require(bootstrap['verified'] is True and normal(bootstrap['userId']) == old_user
             and normal(identity['uid']) == normal(identity['userId']) == old_user
             and normal(identity['serverId']) == server and re.fullmatch('[a-f0-9]{32}', server)
             and re.fullmatch('[a-f0-9]{64}', old_token),
             'Native authentication bootstrap differs from its seeded actor')

    switches = [index for index, step in enumerate(steps) if step['action'] == 'switch']
    actions = record['rawDiagnostics']['authenticationActions']
    _require(switches and isinstance(actions, list) and len(actions) == 2 * len(switches),
             'Native authentication actions do not account for each seeded switch')
    phases, issued = [], {old_token}
    for pair, index in enumerate(switches):
        logout, login = actions[2 * pair:2 * pair + 2]
        _require(logout['kind'] == 'sign-out' and login['kind'] == 'sign-in'
                 and logout['completed'] is True and login['completed'] is True,
                 'Native authentication actions are not an adjacent completed sign-out and sign-in')
        new_user = actors['shared-device-b'] if old_user == actors['adult-new'] else actors['adult-new']
        new_token = login['tokenSha256']
        before, after = logout['nativeBefore'], login['nativeIdentity']
        _require(normal(logout['userId']) == normal(before['uid']) == old_user
                 and normal(before['serverId']) == server and logout['tokenSha256'] == old_token
                 and logout['remainingUserId'] is None and logout['remainingTokenSha256'] is None
                 and normal(login['userId']) == normal(after['uid']) == normal(after['userId']) == new_user
                 and normal(login['serverId']) == normal(after['serverId']) == server
                 and re.fullmatch('[a-f0-9]{64}', new_token) and new_token not in issued,
                 'Native authentication action gained, retained or reused another actor or token')

        outcome = results[index]
        observed = outcome['observation']
        lower = setup['completedAt']
        if index:
            prior = results[index - 1]
            preceding = prior['observation']
            _require(prior['index'] == index - 1 and prior['step'] == steps[index - 1]
                     and _observed_actor(preceding, old_user),
                     'Native authentication switch lacks the preceding actor observation')
            lower = preceding['at']
        upper = observed['at']
        _require(outcome['index'] == index and outcome['step'] == steps[index]
                 and _observed_actor(observed, new_user),
                 'Native authentication switch lacks the recovered actor observation')
        boundaries = (lower, logout['start'], logout['completedAt'], login['start'],
                      login['completedAt'], observed['startedAt'], upper)
        _require(all(finite(at) for at in boundaries)
                 and lower <= logout['start'] < logout['completedAt'] <= login['start']
                 < login['completedAt'] <= observed['startedAt'] <= upper
                 and (not phases or phases[-1]['upper'] <= lower),
                 'Native authentication switch lies outside its seeded observation window')
        phases.append({'start': logout['start'], 'lower': lower, 'upper': upper,
                       'oldUser': logout['userId'], 'newUser': login['userId'],
                       'oldToken': old_token, 'newToken': new_token})
        old_user, old_token = new_user, new_token
        issued.add(new_token)
    return phases


def _current_auth_indices(record, context):
    """Reproduce exact socket and HTTP diagnostics with their console counterparts."""
    reader, directory, summary, bundle_path = context
    bundle = confined(reader.root, bundle_path)
    _require(bundle.parent == reader.root / '.test-results/rig-inputs', 'Missing frozen native authentication runner')
    frozen_verifier = (bundle / 'tools/native_auth_evidence.py').relative_to(reader.root).as_posix()
    frozen_digest = reader.consumed.get(frozen_verifier)
    _require(isinstance(frozen_digest,str) and re.fullmatch('[a-f0-9]{64}',frozen_digest),
             'Frozen native authentication verifier is not bound')
    reader.read(frozen_verifier, frozen_digest, json_value=None, artifact=False)
    reader.read(_AUTH_VERIFIER.relative_to(reader.root).as_posix(), _AUTH_VERIFIER_SHA, json_value=None, artifact=False)

    raw = record['rawDiagnostics']
    setup = record['setup']
    trace = raw['nativeAuthTrace']
    _require(trace.get('schema') == 'native-auth-cdp/v2', 'Native authentication capture is not Chromium v2')
    producers = setup['producerInputs']
    for name in ('program.js', 'session-diagnostics.js', 'native-auth-observer.js', 'metrics.js'):
        path = bundle / 'plugin/tools/rig/e2e' / name
        bindings = [row for row in producers if Path(row['path']).name == name]
        if name == 'native-auth-observer.js':
            bindings.append(trace['helper'])
        if name == 'metrics.js':
            bindings = [trace['instrumentation']['creator']]
        digest = reader.consumed.get(path.relative_to(reader.root).as_posix())
        _require(digest and len(bindings) == (2 if name == 'native-auth-observer.js' else 1)
                 and all(Path(row['path']).resolve() == path and row['sha256'] == digest for row in bindings),
                 'Native authentication producer differs from the frozen run')

    people_path = (directory / 'people.json').relative_to(reader.root).as_posix()
    people = reader.read(people_path, reader.consumed[people_path])
    phases = _seeded_auth_phases(record, people)
    result = native_auth_evidence.audit(raw, setup['bootstrap'], reader.root, directory, summary, reader.consumed,
                                        seeded_phases=phases)
    _require(result['problems'] == ['Capture v2 is evidence only; no native-auth error is qualified']
             and isinstance(raw.get('sockets'), list), 'Native authentication capture did not replay')
    console, sockets, http, requests = set(), set(), set(), set()
    for row in result['startup']:
        ci, si, ei = row['consoleIndex'], row['socketIndex'], row['errorIndex']
        request = row['requestId']
        connecting = row.get('kind') in (native_auth_evidence.CONNECTING_CLOSE_KIND,
                                        native_auth_evidence.CONNECTING_LATE_UPGRADE_KIND)
        _require(type(ci) is int and type(si) is int and type(ei) is int
                 and 0 <= ci < len(raw['console']) and raw['console'][ci]['type'] == ('warning' if connecting else 'error') and ci not in console
                 and 0 <= si < len(raw['sockets']) and 0 <= ei < len(raw['sockets'][si]['errors']) and (si, ei) not in sockets
                 and isinstance(request,str) and request and request not in requests,
                 'Native authentication audit returned an invalid or duplicate socket/console pair')
        if connecting:
            warning=raw['console'][ci]
            message=native_auth_evidence.CONNECTING_CLOSE_MESSAGE
            _require(warning['url']==trace['closeCapture']['url'] and raw['sockets'][si]['errors']==[message]
                     and re.fullmatch(r"WebSocket connection to '[^']+' failed: "+re.escape(message),warning['text']),
                     'Native authentication audit returned a different connecting close warning')
        console.add(ci)
        sockets.add((si, ei))
        requests.add(request)
    for row in result['logout']:
        kind=row.get('kind')
        if kind not in ('seeded-literal-null','seeded-bitrate-revocation-overlap','seeded-native-logout-overlap'):
            continue
        ci, hi, request = row['consoleIndex'], row['httpIndex'], row['requestId']
        responses = raw.get('badResponses', [])
        _require(type(ci) is int and type(hi) is int and 0 <= ci < len(raw['console']) and ci not in console
                 and 0 <= hi < len(responses) and hi not in http and responses[hi]['status'] == 401
                 and raw['console'][ci]['type'] == 'error' and raw['console'][ci]['url'] == responses[hi]['url']
                 and raw['console'][ci]['text'] == 'Failed to load resource: the server responded with a status of 401 (Unauthorized)'
                 and (kind!='seeded-bitrate-revocation-overlap' or responses[hi]['url'].endswith('/Playback/BitrateTest?Size=500000'))
                 and (kind!='seeded-native-logout-overlap' or responses[hi]['url'].endswith('/Sessions/Logout'))
                 and isinstance(request, str) and request and request not in requests,
                 'Native authentication audit returned an invalid or duplicate HTTP/console pair')
        console.add(ci)
        http.add(hi)
        requests.add(request)
    return console, sockets, http


def diagnostic_errors(record,require_setup=False,historical_assertion=None,*,current=False,auth_context=None):
    errors=[]
    if record.get('setupFailure') or record.get('setupFailureEvidence'):errors.append('Native replay setup failed')
    for key in ['requests','console','exceptions']:
        if not isinstance(record.get(key),list):errors.append('Missing raw native diagnostic '+key)
    if record.get('exceptions') or any(not _same_historical_invariant(record,row,historical_assertion) for row in record.get('otherFailures',[])):errors.append('Unwaived native exception/generic invariant remains')
    auth_console, auth_sockets, auth_http = set(), set(), set()
    fault_console, expected_warnings = set(), set()
    if current:
        fault_errors, fault_console = _network_fault_diagnostics(record)
        errors.extend(fault_errors)
        expected_warnings = _library_list_warning_indices(record)
    if current and auth_context is not None:
        try:
            auth_console, auth_sockets, auth_http = _current_auth_indices(record, auth_context)
        except (AttributeError, IndexError, KeyError, OSError, OverflowError, TypeError, ValueError):
            errors.append('Current native authentication provenance did not replay')
    from journey_evidence import known_warning
    if any(row.get('type')=='error' and index not in auth_console and index not in fault_console and not intentional_status(record,row) or row.get('type')=='warning' and index not in auth_console and index not in expected_warnings and not known_warning(row) for index,row in enumerate(record.get('console',[]))):errors.append('Unwaived native console diagnostic remains')
    if require_setup:
        from corpus_evidence import setup_errors
        errors.extend(setup_errors(record.get('setup')))
        raw=record.get('rawDiagnostics') or {}
        if not raw or raw.get('exceptions') or any(index not in auth_http and not intentional_status(record,row) for index,row in enumerate(raw.get('badResponses',[]))) or raw.get('unhandledRejections') or raw.get('captureErrors') or record.get('bodyCaptureErrors') or record.get('requestIdentityErrors'):errors.append('Fresh current replay raw session diagnostics missing or failed')
        if any(raw.get(key)!=record.get(key) for key in ['console','exceptions','requests']):errors.append('Current raw diagnostic arrays were sliced or differ from complete native ledger')
        if current and (any(not isinstance(socket,dict) or not isinstance(socket.get('errors'),list)
                            or any((index,error) not in auth_sockets for error in range(len(socket['errors'])))
                            for index,socket in enumerate(raw.get('sockets',[])))
                        or any(not isinstance(row,dict) or type(row.get('status')) is not int or row['status']>=400
                               for row in raw.get('handshakes',[]))):
            errors.append('Unmatched current native WebSocket diagnostic remains')
        if record.get('settlement',{}).get('complete') is not True or record.get('settlement',{}).get('pendingRequests')!=[] or any(not finite(row.get('completedAt')) or row.get('error') for row in record.get('settlement',{}).get('faultEvents',[])):errors.append('Native delayed work was not settled before final diagnostics')
    return errors

def historical_generated_errors(record,identifier):
    """The generated witness needs the same complete native ledger as confirmations."""
    errors=diagnostic_errors(record,True,historical_assertion=identifier)
    if (record.get('failure') or {}).get('kind') in ['action-or-invariant','native-sequence-settlement']:
        errors.append('Generated discovery ended with an unwaived action or native settlement failure')
    return errors


def native_document_identity(proof,snapshot):
    """Rebuild one untorn native-frame/DOM sample from its actual raw replies."""
    try:
        schema=proof.get('schema')
        if schema not in ('native-document-observation/v1','native-document-observation/v2','native-document-observation/v3') or proof.get('supported') is not True or proof.get('errors')!=[]:return None
        before,dom,after=proof['before'],proof['dom'],proof['after'];identities=[]
        for command in [before,after]:
            if command.get('method')!='Page.getFrameTree' or command.get('params')!={} or command.get('error') or not all(finite(command.get(key)) for key in ['startedAt','finishedAt']) or command['startedAt']>command['finishedAt']:return None
            frame=command['response']['frameTree']['frame'];fragment=frame.get('urlFragment','')
            if not isinstance(frame.get('id'),str) or not frame['id'] or not isinstance(frame.get('loaderId'),str) or not frame['loaderId'] or frame.get('parentId') or not isinstance(frame.get('url'),str) or urlsplit(frame['url']).fragment or not isinstance(fragment,str) or fragment and not fragment.startswith('#'):return None
            full=frame['url']+fragment
            if not _loopback(full):return None
            identities.append((frame['id'],frame['loaderId'],full))
        if identities[0]!=identities[1] or dom.get('topLevel') is not True or dom.get('snapshot')!=snapshot or dom.get('url')!=snapshot.get('url') or dom['url']!=identities[0][2]:return None
        if not all(finite(dom.get(key)) for key in ['startedAt','finishedAt','timeOrigin','documentStartedAt','performanceStartedAt','performanceFinishedAt']) or not finite(snapshot.get('at')):return None
        origin=dom['timeOrigin']
        if origin<0 or dom['documentStartedAt']!=origin or not 0<=dom['performanceStartedAt']<=dom['performanceFinishedAt']:return None
        if not before['finishedAt']<=dom['startedAt']<=dom['finishedAt']<=after['startedAt']:return None
        if schema!='native-document-observation/v3' and not dom['startedAt']<=snapshot['at']<=dom['finishedAt']:return None
        if schema=='native-document-observation/v1':
            if not math.floor(origin+dom['performanceStartedAt'])<=snapshot['at']<=math.ceil(origin+dom['performanceFinishedAt']):return None
        else:
            started,finished=dom.get('browserStartedAt'),dom.get('browserFinishedAt')
            if not finite(started) or not finite(finished) or not started<=snapshot['at']<=finished:return None
            if schema=='native-document-observation/v2' and not dom['startedAt']<=started<=finished<=dom['finishedAt']:return None
        return (*identities[0],origin)
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError):return None


def settings_document_continuity(record,event,actual):
    """The failed original response and both recovery DOM reads own one loader."""
    try:
        before,after=actual['before'],actual['after'];first=native_document_identity(actual['beforeNativeDocument'],before);last=native_document_identity(actual['afterNativeDocument'],after)
        if not first or first!=last:return False
        frame,loader,_,origin=first
        if not origin<=event['at']<=event['completedAt']<=before['at'] or not actual['beforeNativeDocument']['after']['finishedAt']<=actual['clearedAt']<=actual['afterNativeDocument']['before']['startedAt'] or actual['afterNativeDocument']['after']['finishedAt']>actual['observedAt']:return False
        protocol=[row for row in record['nativeFaultRequests'] if row.get('requestId')==event.get('nativeRequestId')]
        if len(protocol)!=1 or protocol[0].get('frameId')!=frame or protocol[0].get('loaderId')!=loader or event['nativeInitiator'].get('frameId')!=frame or event['nativeInitiator'].get('loaderId')!=loader:return False
        return any(native_response(row) and row.get('requestId')==event['nativeRequestId'] and row.get('url')==event['url'] and row.get('method')==event.get('method')=='GET' and row.get('status')==event.get('status')==503 and row.get('faultId')==str(event.get('id'))==row.get('headers',{}).get('x-velvetfin-test-fault') and row.get('sha256')==event.get('bodySha256') and event['at']<=row['at']<=event['completedAt']+1500 and row.get('frameId')==frame and row['nativeBody'].get('requestFrameId')==frame and ('responseFrameId' not in row['nativeBody'] or row['nativeBody']['responseFrameId']==frame) and row['nativeBody']['loaderId']==row['nativeBody']['requestLoaderId']==loader for row in record.get('faultResponses',[]))
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError):return False

def causal_witness(record,identifier,passing=False):
    """Re-derive named outcome from DOM, native actor, HTTP and fault chronology."""
    if identifier not in CLASSES or record.get('setupFailure'):return None
    try:
        checks=record['lifecycle']['checks'];documents=record['lifecycle']['documents']
        for check in checks:
            if check.get('id')!=identifier or check.get('passed') is not passing:continue
            a=check['actual'];uid=a.get('userId') or (a.get('after') or {}).get('userId')
            if not _native_actor(record,uid):continue
            if identifier=='initial-home-mount':
                roots=a['roots'];origin=a['documentStartedAt']
                if a.get('phase')!='fresh-context' or not finite(origin) or (len(roots)!=1 if passing else len(roots)<2):continue
                if len({row['rootId'] for row in roots})!=len(roots) or not _native_actor(record,uid,max(row['at'] for row in roots)):continue
                if not all(row.get('kind')=='root-connected' and normal(row.get('userId'))==normal(uid) and finite(row.get('at')) and row['at']>=origin and _loopback(row.get('url')) for row in roots):continue
                matches=[doc for doc in documents if doc.get('documentStartedAt')==origin and all(row in doc.get('events',[]) for row in roots)]
                if not matches or not any(snapshot.get('userId') and normal(snapshot['userId'])==normal(uid) and snapshot.get('roots') for snapshot in matches[0].get('snapshots',[])):continue
                if record.get('results') and max(row['at'] for row in roots)>_epoch(record['results'][0]['at']):continue
                return {'class':CLASSES[identifier],'userId':uid,'documentStartedAt':origin,'roots':roots}
            if identifier=='home-recovers-after-clear':
                before,after=a['before'],a['after'];expected=a['expectedRows'];consumed=a['consumed']
                if a.get('baselineKnown') is not True or a.get('navigationDuringWindow') is not False or not expected or len(expected)!=len(set(expected)):continue
                if before.get('url')!=after.get('url') or normal(before.get('userId'))!=normal(uid) or normal(after.get('userId'))!=normal(uid):continue
                if not all(finite(a.get(key)) for key in ['clearedAt','deadline','observedAt']) or a['deadline']<a['clearedAt']+10000 or a['observedAt']<a['clearedAt']:continue
                events=[event for event in consumed if event in record.get('faults',[]) and event.get('kind')=='status' and event.get('status')==503 and re.search(r'/Velvetfin/Settings(?:\?|$)',event.get('url',''),re.I) and finite(event.get('completedAt')) and finite(event.get('at')) and event['at']<=event['completedAt']<=a['observedAt'] and not event.get('error') and settings_document_continuity(record,event,a)]
                if not events or not any(any(request.get('url')==event['url'] and request.get('status')==503 and request.get('method')=='GET' for request in record['requests']) and intentional_status(record,{'url':event['url'],'status':503,'at':event['completedAt']}) for event in events):continue
                healthy=any(root.get('visible') is True and root.get('hero')==1 and root.get('errorRows')==0 and all(root.get('rows',{}).get(key) for key in expected) for root in after['roots'])
                if healthy is not passing or not passing and (a['observedAt']<a['deadline'] or after['at']<a['deadline']):continue
                # The asserted baseline must actually exist before the failed call.
                if not any(snapshot.get('at',1e100)<=min(event['at'] for event in events) and normal(snapshot.get('userId'))==normal(uid) and any(all(root.get('rows',{}).get(key) for key in expected) for root in snapshot.get('roots',[])) for doc in documents for snapshot in doc.get('snapshots',[])):continue
                return {'class':CLASSES[identifier],'userId':uid,'faults':events,'state':a}
            snapshot=a['snapshot'];truth=a['truth'];wrong=a['wrong']
            if a.get('membershipChecked') is not True or normal(snapshot.get('userId'))!=normal(uid) or not finite(snapshot.get('at')):continue
            events=[event for event in record.get('faults',[]) if _fault_identity(record,event) and event.get('kind')=='reorder' and event.get('responseStatus')==200 and event.get('requestedUserId') and normal(event['requestedUserId'])!=normal(uid) and finite(event.get('deliveredAt')) and finite(event.get('at')) and event['at']<=event['deliveredAt']<=snapshot['at'] and event.get('responseItemIds') and any(frame.get('functionName','').split('.')[-1]=='refreshLive' and urlsplit(frame.get('url','')).path.endswith('/velvetfin/velvetfin.js') for frame in _initiator_frames(event['nativeInitiator'].get('resolvedInitiator',event['nativeInitiator']['initiator']))) and not event.get('error')]
            if not events or not any(any(request.get('url')==event.get('url') and request.get('status')==200 for request in record['requests']) and any(_reordered_response(response,event) for response in record.get('faultResponses',[])) for event in events):continue
            actual_wrong=[]
            for root in snapshot['roots']:
                if not root.get('visible'):continue
                if root.get('owner') and normal(root['owner'])!=normal(uid):actual_wrong.append({'owner':root['owner']})
                for row,ids in root.get('rows',{}).items():
                    if row in truth:
                        for item in ids:
                            if normal(item) not in {normal(value) for value in truth[row]}:actual_wrong.append({'row':row,'id':item})
            if passing and (wrong or actual_wrong):continue
            if not passing and not any(any(normal(row.get('id'))==normal(actual.get('id')) and row.get('row')==actual.get('row') for actual in actual_wrong) and any(normal(row.get('id')) in {normal(item) for item in event['responseItemIds']} for event in events) for row in wrong if row.get('id')):continue
            return {'class':CLASSES[identifier],'userId':uid,'faults':events,'state':a}
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError):return None
    return None

def _reordered_response(response,event):
    if not native_response(response) or response['requestId']!=event.get('nativeRequestId') or response.get('url')!=event.get('url') or response.get('method')!=event.get('method') or response.get('status')!=200 or not event['deliveredAt']-100<=response.get('at',-1)<=event['deliveredAt']+1500:return False
    try:
        body=json.loads(base64.b64decode(response['base64'],validate=True));items=body if isinstance(body,list) else body['Items']
        return [item['Id'] for item in items]==event['responseItemIds']
    except (KeyError,ValueError,TypeError):return False

def _epoch(value):
    from datetime import datetime
    return datetime.fromisoformat(value.replace('Z','+00:00')).timestamp()*1000


def _first_completion_valid(record,actual):
    """A newly completed Home confirms current readiness, never a pre-fault baseline."""
    try:
        if actual.get('baselineKnown') is not False or actual.get('expectedRows')!=[] or actual.get('navigationDuringWindow') is not False:return False
        acquired=actual['firstCompletion'];before,complete,after=actual['before'],acquired['snapshot'],actual['after']
        proofs=[actual['beforeNativeDocument'],acquired['nativeDocument'],actual['afterNativeDocument']]
        identities=[native_document_identity(proof,snapshot) for proof,snapshot in zip(proofs,[before,complete,after])]
        if not identities[0] or any(identity!=identities[0] for identity in identities):return False
        actor=before['userId'].lower()
        if not actor or not _native_actor(record,actor,before['at']):return False
        roots=[]
        for snapshot in [before,complete,after]:
            visible=[root for root in snapshot['roots'] if root.get('visible') is True]
            if snapshot['userId'].lower()!=actor or len(visible)!=1:return False
            root=visible[0]
            if root['owner'].lower()!=actor or type(root.get('id')) is not int or not 0<root['id']<=2**53-1:return False
            roots.append(root)
        if any(root['id']!=roots[0]['id'] for root in roots):return False
        for root in roots[1:]:
            if type(root.get('hero')) is not int or root['hero']!=1 or type(root.get('errorRows')) is not int or root['errorRows']!=0 or root.get('renderPending') is not False or root.get('pendingRows')!=[]:return False
            if not isinstance(root.get('rows'),dict) or any(not isinstance(key,str) or not key or not isinstance(items,list) for key,items in root['rows'].items()):return False
        expected=[key for key,items in roots[1]['rows'].items() if items]
        if acquired.get('expectedRows')!=expected or any(not roots[2]['rows'].get(key) for key in expected):return False
        clear,observed,deadline,acquired_at=actual['clearedAt'],actual['observedAt'],actual['deadline'],acquired['acquiredAt']
        if not all(finite(value) for value in [clear,observed,deadline,acquired_at]):return False
        if not before['at']<=complete['at']<after['at'] or not proofs[0]['after']['finishedAt']<=clear<=proofs[1]['before']['startedAt']:return False
        if not proofs[1]['after']['finishedAt']<=acquired_at<proofs[2]['before']['startedAt'] or not proofs[2]['after']['finishedAt']<=observed<=deadline:return False
        consumed=actual['consumed']
        if not isinstance(consumed,list) or not consumed:return False
        for event in consumed:
            if sum(event==original for original in record.get('faults',[]))!=1 or event.get('kind') not in ['status','network','malformed','empty'] or not re.search(r'/Velvetfin/Settings(?:\?|$)',event.get('url',''),re.I) or not finite(event.get('at')) or event['at']>clear:return False
        return deadline==max(clear+10000,max(event['at'] for event in consumed)+35000)
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError):return False


def _pending_mylist_membership_valid(record,check,check_index):
    """Defer only a known title's membership while its exact owned refresh is held."""
    try:
        actual=check['actual'];proof=actual['pendingMembership'];snapshot=actual['snapshot']
        if (check.get('passed') is not True or actual.get('membershipChecked') is not False or actual.get('wrong')!=[]
                or set(proof)!={'row','sourcePhase','faultIndex','observedAt','nativeDocument','items'} or proof['row']!='mylist'):
            return False
        phase=proof['sourcePhase'];results=record['results'];observed=proof['observedAt']
        if type(phase) is not int or not 0<=phase<len(results) or type(observed) is not int:return False
        phase_observation=results[phase]['observation'];actor=normal(actual['userId'])
        if (not _observed_actor(phase_observation,actor) or not finite(phase_observation.get('at'))
                or observed>phase_observation['at'] or phase and observed<results[phase-1]['observation']['at']):return False
        native=proof['nativeDocument'];current=native['dom']['snapshot'];document=native_document_identity(native,current)
        if not document or not native['after']['finishedAt']<=_epoch(check['at'])<=phase_observation['at']:return False
        frame,loader,url,origin=document
        if (current['at']!=observed or type(snapshot.get('at')) is not int or not origin<=snapshot['at']<=observed
                or snapshot.get('url')!=url or normal(snapshot.get('userId'))!=actor or normal(current.get('userId'))!=actor):return False
        page=urlsplit(url);mount=re.fullmatch(r'(.*)/web(?:/|/index\.html)?',page.path)
        if not mount:return False
        root_path=mount[1];endpoint=(page.scheme,page.netloc,root_path+'/Items')
        def home(state):
            roots=[root for root in state['roots'] if root.get('visible') is True]
            if len(roots)!=1:return None
            root=roots[0];writer=root.get('mylistWriter')
            if (normal(root.get('owner'))!=actor or type(root.get('id')) is not int or not 0<root['id']<=2**53-1
                    or not isinstance(writer,dict) or set(writer)!={'stateId','cacheId','pendingId','pending','dirty','queued','owned'}
                    or any(type(writer.get(key)) is not int or not 0<writer[key]<=2**53-1 for key in ('stateId','cacheId','pendingId'))
                    or any(type(writer.get(key)) is not bool for key in ('pending','dirty','queued','owned')) or writer['owned'] is not True
                    or not isinstance(root.get('rows'),dict) or any(not isinstance(ids,list) or any(not isinstance(item,str) or not item for item in ids) for ids in root['rows'].values())):
                return None
            return root
        root,live=home(snapshot),home(current)
        if not root or not live:return False
        def same_writer(other):
            return other['id']==root['id'] and all(other['mylistWriter'][key]==root['mylistWriter'][key] for key in ('stateId','cacheId','pendingId'))
        if not same_writer(live) or any(not state['mylistWriter'][key] for state in (root,live) for key in ('pending','dirty','queued')):return False
        documents=[doc for doc in record['lifecycle']['documents'] if doc.get('documentStartedAt')==origin]
        if not documents or snapshot!=current and not any(snapshot in doc.get('snapshots',[]) for doc in documents):return False
        def held(event):
            try:
                target=urlsplit(event['url']);query=parse_qsl(target.query,keep_blank_values=True)
                if ((target.scheme,target.netloc,target.path)!=endpoint or target.fragment or target.username or target.password
                        or [normal(value) for key,value in query if key=='userId']!=[actor]
                        or [value for key,value in query if key=='IsFavorite']!=['true'] or event.get('kind') not in ('delay','reorder')
                        or event.get('method')!='GET' or event.get('error') or not _fault_identity(record,event)
                        or type(event.get('plannedDelayMs')) is not int or not 100<=event['plannedDelayMs']<=30000
                        or not finite(event.get('at')) or not origin<=event['at']<=snapshot['at']
                        or not finite(event.get('completedAt')) or observed>=event['completedAt']):return False
                held_at=event['at']
                if event['kind']=='reorder':
                    held_at=event.get('responseReceivedAt')
                    if (event.get('responseStatus')!=200 or normal(event.get('requestedUserId'))!=actor
                            or not finite(held_at) or not event['at']<=held_at<=snapshot['at']
                            or not finite(event.get('deliveredAt')) or not observed<event['deliveredAt']<=event['completedAt']):return False
                due=held_at+event['plannedDelayMs']
                terminal=event['deliveredAt'] if event['kind']=='reorder' else event['completedAt']
                if not observed<due<=terminal:return False
                requests=[row for row in record['requests'] if row.get('requestGuid')==event['requestGuid'] or row.get('nativeRequestId')==event['nativeRequestId']]
                if len(requests)!=1 or not finite(requests[0].get('at')) or requests[0]['at']>event['at']:return False
                protocol=next(row for row in record['nativeFaultRequests'] if row.get('requestId')==event['nativeRequestId'])
                if any(row.get('frameId')!=frame or row.get('loaderId')!=loader for row in (protocol,event['nativeInitiator'])):return False
                source=(page.scheme,page.netloc,root_path+'/web/velvetfin/velvetfin.js')
                frames=[row for row in _initiator_frames(_resolved_initiator(protocol))
                        if (urlsplit(row.get('url','')).scheme,urlsplit(row.get('url','')).netloc,urlsplit(row.get('url','')).path)==source and not urlsplit(row['url']).fragment]
                return {'getJSON','myList','refreshHomeFeed'}<={row.get('functionName') for row in frames}
            except (KeyError,TypeError,ValueError,AttributeError,StopIteration):return False
        candidates=[index for index,event in enumerate(record['faults']) if held(event)]
        if type(proof['faultIndex']) is not int or not candidates or proof['faultIndex']!=candidates[-1]:return False
        event=record['faults'][proof['faultIndex']];held_at=event['responseReceivedAt'] if event['kind']=='reorder' else event['at']
        truth=actual['truth'];items=proof['items']
        if (set(truth)!={'mylist','rewatch','continue'} or any(not isinstance(ids,list) or any(not isinstance(item,str) or not item for item in ids) for ids in truth.values())
                or not isinstance(items,list) or not items or any(not isinstance(item,dict) or set(item)!={'id','writeIndex','baselineIndex'} or not isinstance(item['id'],str) or not item['id'] for item in items)):
            return False
        targets=[normal(item['id']) for item in items]
        if len(set(targets))!=len(targets):return False
        mismatches={normal(item) for item in root['rows'].get('mylist',[]) if normal(item) not in {normal(value) for value in truth['mylist']}}
        if set(targets)!=mismatches:return False
        if any(normal(item) not in {normal(value) for value in truth[row]} for row,ids in root['rows'].items() if row in truth and row!='mylist' for item in ids):return False
        for item in items:
            write_index,baseline_index=item['writeIndex'],item['baselineIndex']
            if type(write_index) is not int or not 0<=write_index<len(record['requests']) or type(baseline_index) is not int or not 0<=baseline_index<check_index:return False
            write=record['requests'][write_index];target=urlsplit(write['url']);query=parse_qsl(target.query,keep_blank_values=True)
            if ((target.scheme,target.netloc,target.path)!=(page.scheme,page.netloc,root_path+'/UserFavoriteItems/'+quote(item['id'],safe="~()*!.'-"))
                    or target.username or target.password or target.fragment or [normal(value) for key,value in query if key=='userId']!=[actor]
                    or write.get('method')!='DELETE' or write.get('status')!=200 or not finite(write.get('at'))
                    or not held_at<=write['at']<snapshot['at']):return False
            if any(not isinstance(write.get(key),str) or not write[key] for key in ('requestGuid','nativeRequestId')):return False
            if sum(row.get('requestGuid')==write['requestGuid'] or row.get('nativeRequestId')==write['nativeRequestId'] for row in record['requests'])!=1:return False
            if not any(result['step']['action']=='favorite' and _observed_actor(result['observation'],actor)
                       and (results[index-1]['observation']['at'] if index else origin)<=write['at']<=result['observation']['at']
                       for index,result in enumerate(results[:phase])):return False
            baseline=record['lifecycle']['checks'][baseline_index];prior=baseline['actual'];old=prior['snapshot'];old_root=home(old)
            if (baseline.get('id')!='current-account-home' or baseline.get('passed') is not True or prior.get('membershipChecked') is not True
                    or prior.get('wrong')!=[] or normal(prior.get('userId'))!=actor or normal(old.get('userId'))!=actor or old.get('url')!=url
                    or not finite(old.get('at')) or not event['at']<=old['at']<write['at'] or not old_root or not same_writer(old_root)
                    or old_root['mylistWriter']['pending'] is not True
                    or normal(item['id']) not in {normal(value) for value in old_root['rows'].get('mylist',[])}
                    or normal(item['id']) not in {normal(value) for value in prior['truth']['mylist']}):return False
        return True
    except (KeyError,TypeError,ValueError,AttributeError,IndexError,OverflowError):return False


def record_errors(record,steps,seed,current=False,*,auth_context=None):
    errors=[]
    if record.get('diagnosticContract'):errors.append('Mechanical diagnostic contracts cannot qualify unhinted discovery or exact regression replay')
    if type(seed) is not int or type(record.get('seed')) is not int or record.get('seed')!=seed or record.get('steps')!=steps:errors.append('Exact seed/steps differ from normal generator or selected replay')
    if record.get('setupFailure') or record.get('setupFailureEvidence'):errors.append('Fixture/native setup failed')
    restored=record.get('serverBaseline') or {}
    if restored.get('verified') is not True or not re.fullmatch('[a-f0-9]{64}',restored.get('baselineSha256','')):errors.append('Exact real-server baseline restoration missing')
    results=record.get('results',[])
    try:
        times=[_epoch(row.get('at','')) for row in results];start,end=_epoch(record['startedAt']),_epoch(record['finishedAt'])
        if not isinstance(results,list) or len(results)>len(steps) or any(row.get('index')!=index or row.get('step')!=step or not isinstance(row.get('dom') or (row.get('observation') or {}).get('snapshot'),dict) for index,(row,step) in enumerate(zip(results,steps))) or not all(finite(value) and start<=value<=end for value in times) or times!=sorted(times) or not finite(start) or not finite(end) or start>end:errors.append('Actual per-step DOM/chronology is incomplete')
        if len(results)<len(steps):
            failure=record.get('failure') or {}
            if current or record.get('passed') is not False or failure.get('kind') not in ['action-or-invariant','native-sequence-settlement'] or type(failure.get('index')) is not int or failure['index']!=len(results) or not isinstance(failure.get('message'),str) or not failure['message'].strip():errors.append('Historical attempted seed lacks an exact terminal failed prefix; current replays require every step')
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError):errors.append('Actual per-step DOM/chronology is incomplete')
    if not record.get('requests') or not (record.get('lifecycle') or {}).get('documents') or not record.get('startedAt') or not record.get('finishedAt'):errors.append('Actual native HTTP/fresh document observations missing')
    if current:
        errors.extend(diagnostic_errors(record,True,current=True,auth_context=auth_context))
        errors.extend(_continue_body_fault_errors(record))
        errors.extend(_user_views_fault_errors(record))
        if record.get('passed') is not True or record.get('failure') is not None or any(check.get('passed') is not True for check in (record.get('lifecycle') or {}).get('checks',[])):errors.append('Current replay has not explicitly passed every actual named assertion')
        for check_index,check in enumerate((record.get('lifecycle') or {}).get('checks',[])):
            actual=check.get('actual') or {}
            if 'pendingMembership' in actual and (check.get('id')!='current-account-home' or not _pending_mylist_membership_valid(record,check,check_index)):
                errors.append('Pending My List membership lacks its exact owned request, writer and Unfavorite baseline')
            if check.get('id')=='home-recovers-after-clear' and ('firstCompletion' in actual or check.get('passed') is True and (actual.get('baselineKnown') is not True or not actual.get('expectedRows'))) and not _first_completion_valid(record,actual):
                errors.append('Current unknown-baseline recovery lacks exact first completion and independent confirmation')
        for row in results:
            dom=row.get('dom') or {}
            if any(type(dom.get(key)) is not int or dom[key]>1 for key in ['roots','heroes','panels']) or len(dom.get('rowKeys',[]))!=len(set(dom.get('rowKeys',[]))):errors.append('Current per-step DOM violates root/hero/panel/row invariant')
        for observation in [*[row.get('observation') for row in results],record.get('finalObservation')]:
            if not isinstance(observation,dict):errors.append('Current per-step/final explicit actor oracle and DOM proof missing');continue
            uid=observation.get('userId')
            if not _observed_actor(observation,normal(uid)) or not _native_actor(record,uid):errors.append('Per-step explicit native oracle/current DOM/browser actor differ')
    return errors

def baseline_errors(record,baseline,people):
    """Join exact capture content, renewed native session identities and actor."""
    try:
        errors=[];users=baseline['users'];restored=record['serverBaseline'];sessions=restored['sessions'];catalog=people['users']
        if set(users)!=set(FIXTURES) or sha(json.dumps(users,ensure_ascii=False,separators=(',',':')).encode())!=baseline['sha256'] or restored.get('baselineSha256')!=baseline['sha256']:errors.append('Exact original captured baseline content/hash differs')
        if len(sessions)!=len(FIXTURES) or {row.get('key') for row in sessions}!=set(FIXTURES):errors.append('Every fixture native renewal is required before each replay')
        for key,user in users.items():
            if normal(user['userId'])!=normal(catalog[key]['Id']):errors.append('Captured baseline account differs from actual seeded fixture')
            matches=[row for row in sessions if row.get('key')==key]
            if len(matches)!=1 or normal(matches[0].get('userId'))!=normal(user['userId']) or matches[0].get('currentUserStatus')!=200 or not re.fullmatch('[a-f0-9]{64}',matches[0].get('tokenSha256','')):errors.append('Exact real current-user fixture renewal missing')
        uid=users[record['profile']]['userId'];initial=[check for check in record['lifecycle']['checks'] if check.get('id')=='initial-home-mount' and check.get('actual',{}).get('phase')=='fresh-context']
        if len(initial)!=1 or normal(initial[0]['actual']['userId'])!=normal(uid):errors.append('Fresh browser actor differs from its exact captured fixture profile')
        return errors
    except (KeyError,TypeError,ValueError,AttributeError):return ['Actual captured baseline/native renewal identity proof missing or malformed']

def historical_product_exit(summary,receipt):
    """Separate the rig's generic product-failure wrapper from real setup failure.

    This only describes a historical batch exit. Native health, listener,
    fixtures, providers, offline proof and each real bootstrap are still checked.
    It grants neither discovery credit nor any current-candidate exception.
    """
    try:
        prefix='real-browser journeys failed with exit 1: '
        text=summary['setupFailure']
        if type(summary.get('journeysExitCode')) is not int or summary['journeysExitCode']!=1 or not isinstance(text,str) or not text.startswith(prefix):return False
        payload=json.loads(text[len(prefix):])
        discoveries=[{'id':row['assertionId'],'confirmed':row['confirmed']} for row in receipt['discoveries']]
        return bool(receipt['records'] and receipt.get('setupFailures')==[] and receipt.get('finishedAt') and receipt.get('passed') is False and type(payload.get('records')) is int and type(payload.get('setupFailures')) is int and payload=={'passed':False,'records':len(receipt['records']),'discoveries':discoveries,'setupFailures':0})
    except (KeyError,TypeError,ValueError,AttributeError):return False

def native_run(reader,directory,expected,current=False,historical_receipt=None):
    """Read every independent native sidecar; never trust a campaign pass flag."""
    directory=Path(directory).resolve();root=reader.root
    _require(directory.is_relative_to(root/'.test-results/rig-receipts'),'Native discovery run must be retained under rig-receipts')
    summary=reader.read((directory/'run-summary.json').relative_to(root));issues=[]
    for key in ['version','zipSha256','dllSha256']:
        if summary.get('identity',{}).get(key)!=expected.get(key):issues.append('Actual installed discovery identity differs: '+key)
    if summary.get('pluginVersion')!=expected['version'] or summary.get('pluginZipSha256')!=expected['zipSha256'] or summary.get('pluginDllSha256')!=expected['dllSha256']:issues.append('Actual installed ZIP/DLL differs from supplied exact archive')
    setup_failed=bool(summary.get('setupFailure')) and not (not current and historical_product_exit(summary,historical_receipt))
    if str(summary.get('runtimeVersion'))!='12.2' or summary.get('healthy') is not True or setup_failed or type(summary.get('journeysExitCode')) is not int or summary.get('journeysExitCode') not in [0,1]:issues.append('Actual native runtime/setup/completion scope invalid')
    listener=summary.get('listenerOwnership') or {}
    if listener.get('passed') is not True or listener.get('expectedPid')!=summary.get('pid') or not listener.get('actualPids') or set(listener['actualPids'])!={summary.get('pid')}:issues.append('Actual native listener ownership missing')
    if current and (summary.get('releaseEligible') is not True or summary.get('journeysExitCode')!=0 or any(summary.get('identity',{}).get(key)!=expected.get(key) for key in ['sourceSha256','version','dllSha256','zipSha256'])):issues.append('Current replay is not exact eligible candidate/source')
    offline=reader.read((directory/'offline-receipt.json').relative_to(root))
    if offline.get('passed') is not True or type(offline.get('sampleCount')) is not int or offline['sampleCount']<1 or offline.get('failure') or offline.get('externalConnections')!=[] or not offline.get('ownedPids') or summary.get('pid') not in offline['ownedPids'] or not offline.get('observations'):issues.append('Actual independent offline observations missing or failed')
    for row in offline.get('observations',[]):
        address=row.get('remoteAddress')
        try:valid=address in ['0.0.0.0','::','*'] or ipaddress.ip_address(address).is_loopback
        except (TypeError,ValueError):valid=False
        if row.get('loopback') is not True or not valid or row.get('pid') not in offline.get('ownedPids',[]):issues.append('Actual offline connection escaped owned loopback')
    from corpus_evidence import FIXTURE_FILES,fixture_report_errors
    loaded={};references={}
    for name in [*FIXTURE_FILES,'offline-provider-options.json','offline-provider-verification.json','server-log-verification.json','stdout.log','journey-run.log']:
        relative=(directory/name).relative_to(root).as_posix();loaded[name]=reader.read(relative,json_value=not name.endswith('.log'));references[name]={'path':relative,'sha256':reader.consumed[relative]}
    issues.extend(fixture_report_errors(summary,loaded,references))
    from server_log_evidence import bound_errors
    issues.extend(bound_errors(summary,directory,root,reader.consumed))
    return summary,issues

def audit_campaign(root,campaign_path,baseline_zip):
    reader=Reader(root);errors=[];findings=[];seen=[];typed={};generated_actions=executed_actions=prefix_failures=0;_require(Path(baseline_zip).resolve().is_relative_to(reader.root),'Trusted historical archive must be inside this workspace');expected=archive_identity(baseline_zip)
    if expected!=OLD19:errors.append('Historical archive differs from exact retained 1.2.0.19 ZIP/DLL')
    campaign=reader.read(Path(campaign_path).resolve().relative_to(reader.root));declared=campaign.get('baseline') or {}
    if any(declared.get(key)!=value for key,value in expected.items()) or campaign.get('schema')!='m4-baseline-campaign/v1' or campaign.get('role')!='historical-discovery-only':errors.append('Wrong historical campaign role/installed identity')
    if campaign.get('requestedSeeds')!=200 or campaign.get('expectedReleaseSeeds')!=200:errors.append('M4 requires exactly 200 normal seeds')
    if campaign.get('setupFailures') or campaign.get('errors') or not campaign.get('finishedAt'):errors.append('Historical campaign incomplete or has setup failures')
    closure=campaign.get('consumed_inputs',{})
    if not closure or not all(any(path.endswith('/'+name) for path in closure) for name in ['faults.js','program.js','lifecycle.js','fuzz-state.js','session-diagnostics.js']):errors.append('Historical immutable runner input closure missing')
    for relative,digest in closure.items():
        try:
            _require(isinstance(digest,str) and re.fullmatch('[a-f0-9]{64}',digest),'Historical consumed runner hash missing');reader.read(relative,digest,json_value=None,artifact=False)
        except (ValueError,OSError,UnicodeError) as error:errors.append(str(error))
    for job in campaign.get('jobs',[]):
        try:
            directory=Path(job['receiptDirectory']).resolve();receipt=reader.reference(job['receipt']);_require(confined(reader.root,job['receipt']['path'])==directory/'journeys/lifecycle-search-receipt.json','Historical receipt belongs to another native run')
            _,issues=native_run(reader,directory,expected,historical_receipt=receipt);errors.extend(issues)
            _require(receipt.get('vocabulary')==ACTIONS and receipt.get('setupFailures')==[] and receipt.get('finishedAt'),'Historical batch vocabulary/setup/completion invalid')
            first,count=job['firstSeed'],job['seeds'];_require(type(first) is int and type(count) is int and 1<=count<=12 and receipt.get('firstSeed')==first and receipt.get('seeds')==count,'Historical batch scope invalid')
            records=receipt['records'];_require([row.get('seed') for row in records]==list(range(first,first+count)),'Historical batch seeds incomplete or duplicated')
            journeys=directory/'journeys';baseline=reader.read((journeys/'lifecycle-server-baseline.json').relative_to(reader.root));people=reader.read((directory/'people.json').relative_to(reader.root))
            for reference in records:
                seed=reference['seed'];record=reader.reference(reference,journeys);seen.append(seed)
                errors.extend(record_errors(record,generated(seed),seed)+baseline_errors(record,baseline,people))
                from corpus_evidence import setup_errors
                errors.extend(setup_errors(record.get('setup')))
                generated_actions+=len(generated(seed));executed_actions+=len(record.get('results',[]));prefix_failures+=len(record.get('results',[]))<len(generated(seed))
            for finding in receipt.get('discoveries',[]):
                identifier=finding.get('assertionId');seed=finding.get('seed')
                if identifier not in CLASSES:errors.append('Unexpected discovery causal class');continue
                raw=reader.reference(finding['raw'],journeys)
                _require(any(reference==finding['raw'] for reference in records) and raw.get('steps')==generated(seed) and finding.get('steps')==raw['steps'] and not raw.get('diagnosticContract') and causal_witness(raw,identifier),'Generated discovery lacks exact unhinted native causal witness')
                errors.extend(historical_generated_errors(raw,identifier))
                minimized=finding['minimized'];_require(isinstance(minimized,list) and _subsequence(minimized,raw['steps']),'Minimized sequence is not an exact ordered subset of generated steps')
                audit_shortest(reader,finding,raw,identifier,seed,journeys,baseline,people)
                shrink_records=[reader.reference(ref,journeys) for ref in finding.get('traces',[])];_require(any(record.get('steps')==minimized and causal_witness(record,identifier) for record in shrink_records),'No actual causal minimized shrink replay retained')
                confirmations=[];documents=set();paths=set()
                for confirmation in finding.get('confirmations',[]):
                    reference=confirmation['reference'];record=reader.reference(reference,journeys)
                    _require(reference['path'] not in paths,'Duplicate minimized confirmation artifact');paths.add(reference['path'])
                    issues=record_errors(record,minimized,seed)+diagnostic_errors(record,True,historical_assertion=identifier)+baseline_errors(record,baseline,people)
                    witness=causal_witness(record,identifier)
                    if not issues and witness:
                        document=record['lifecycle']['documents'][0]['documentStartedAt'];_require(document not in documents,'Minimized confirmations reused a native document');documents.add(document);confirmations.append({'reference':reference,'witness':witness})
                _require(len(confirmations)>=2,'Fewer than two clean causal minimized native confirmations')
                entry={'assertionId':identifier,'class':CLASSES[identifier],'seed':seed,'steps':raw['steps'],'minimized':minimized,'raw':finding['raw'],'confirmations':confirmations,'receipt':job['receipt']}
                findings.append(entry);typed.setdefault(identifier,entry)
        except (KeyError,ValueError,TypeError,OSError,AttributeError,UnicodeError,OverflowError) as error:errors.append(str(error))
    if sorted(seen)!=list(range(1,201)):errors.append('Missing or duplicate actual normal-generator seeds1..200')
    for identifier in CLASSES:
        if identifier not in typed:errors.append('Missing independently causal discovery class: '+identifier)
    campaign_relative=Path(campaign_path).resolve().relative_to(reader.root).as_posix()
    return {'schema':'m4-discovery-validation/v1','historicalPassed':not errors,'currentPassed':False,'passed':False,'baseline':expected,'campaign':{'path':campaign_relative,'sha256':reader.consumed[campaign_relative]},'attemptedSeeds':len(seen),'generatedActionCount':generated_actions,'executedActionCount':executed_actions,'prefixFailures':prefix_failures,'errors':errors,'findings':findings,'consumed_inputs':reader.consumed}

def _subsequence(small,large):
    cursor=iter(large)
    return all(any(item==candidate for item in cursor) for candidate in small)

def audit_shortest(reader,finding,raw,identifier,seed,journeys,baseline,people):
    proof=finding['shortestProof'];steps=raw['steps'];indices=proof['indices'];minimum=finding['minimized']
    _require(proof.get('complete') is True and isinstance(indices,list) and all(type(i) is int and 0<=i<len(steps) for i in indices) and indices==sorted(set(indices)) and [steps[i] for i in indices]==minimum and proof.get('steps')==minimum,'Shortest proof has no exact ordered original indices')
    trials=proof['trials'];_require(isinstance(trials,list) and len(trials)<=512,'Shortest trial budget exceeded')
    outcomes={}
    for trial in trials:
        ix=trial['indices'];_require(isinstance(ix,list) and all(type(i) is int and 0<=i<len(steps) for i in ix) and ix==sorted(set(ix)),'Invalid shortest trial indices')
        candidate=[steps[i] for i in ix];_require(trial.get('steps')==candidate,'Shortest trial changed original actions')
        record=reader.reference(trial['reference'],journeys)
        issues=record_errors(record,candidate,seed)+diagnostic_errors(record,True,historical_assertion=identifier)+baseline_errors(record,baseline,people)
        _require(not issues and (record.get('failure') or {}).get('kind') not in ['action-or-invariant','native-sequence-settlement'],'Shortest trial has unproven native diagnostics or execution')
        actual='reproduced' if causal_witness(record,identifier) else 'not-reproduced'
        _require(trial.get('outcome')==actual,'Shortest trial outcome differs from native causal evidence')
        key=json.dumps(candidate,sort_keys=True,separators=(',',':'));_require(key not in outcomes,'Duplicate actual shortest trial');outcomes[key]=actual
    checked=0
    for length in range(len(indices)+1):
        for ix in itertools.combinations(range(len(steps)),length):
            checked+=1;_require(checked<=100000,'Shortest proof exceeds independent enumeration bound')
            if length==len(indices) and list(ix)>indices:break
            key=json.dumps([steps[i] for i in ix],sort_keys=True,separators=(',',':'))
            _require(outcomes.get(key)==('reproduced' if list(ix)==indices else 'not-reproduced'),'Missing, uncertain, or shorter causal native replay in shortest proof')

def audit_replays(root,historical,replay_path,expected):
    reader=Reader(root);errors=[];seen=set();replays=reader.read(Path(replay_path).resolve().relative_to(reader.root))
    if historical.get('historicalPassed') is not True:errors.append('Full historical discovery floor has not passed')
    if expected.get('version')!='1.2.0.20' or not expected.get('sourceSha256'):errors.append('Current candidate/source identity missing')
    if replays.get('schema')!='m4-discovery-replays/v1' or replays.get('role')!='current-candidate-regressions' or replays.get('setupFailures')!=[] or not replays.get('finishedAt') or replays.get('errors')!=[] or replays.get('candidateUnchanged') is not True:errors.append('Wrong or incomplete current replay role/setup/source stability')
    if any((replays.get('candidate') or {}).get(key)!=expected.get(key) for key in ['version','sourceSha256','zipSha256','dllSha256']):errors.append('Current replay manifest candidate/source identity differs')
    if not historical.get('campaign') or replays.get('historicalCampaign')!=historical['campaign']:errors.append('Current replays refer to a different historical campaign')
    replay_keys=[(row.get('assertionId'),row.get('kind')) for row in replays.get('records',[])]
    if len(replay_keys)!=6 or set(replay_keys)!={(identifier,kind) for identifier in CLASSES for kind in ['generated','minimized']}:errors.append('Current replay manifest must contain exactly all six typed replays')
    closure=replays.get('consumed_inputs',{})
    if not closure or not all(any(path.endswith('/'+name) for path in closure) for name in ['discovery-replay-cli.js','discovery-replay-spec.json','program.js','native-body.js','sequence-settlement.js','session-diagnostics.js','fuzz-state.js']):errors.append('Current immutable replay producer/input closure missing')
    for relative,digest in closure.items():
        try:
            _require(isinstance(digest,str) and re.fullmatch('[a-f0-9]{64}',digest),'Current consumed replay hash missing');reader.read(relative,digest,json_value=None,artifact=False)
        except (ValueError,OSError,UnicodeError) as error:errors.append(str(error))
    for identifier in CLASSES:
        candidates=[row for row in historical.get('findings',[]) if row.get('assertionId')==identifier]
        pair=[row for row in replays.get('records',[]) if row.get('assertionId')==identifier]
        if len(pair)!=2 or any(type(row.get('seed')) is not int for row in pair) or len({row.get('seed') for row in pair})!=1:errors.append('Generated and minimized current replays must select the same historical discovery: '+identifier)
        for kind in ['generated','minimized']:
            key=(identifier,kind);rows=[row for row in replays.get('records',[]) if (row.get('assertionId'),row.get('kind'))==key]
            if len(rows)!=1:errors.append('Missing or duplicate current causal replay '+str(key));continue
            try:
                row=rows[0];_require(row.get('execution',{}).get('passed') is True and type(row['execution'].get('exitCode')) is int and row['execution']['exitCode']==0,'Current replay native execution failed or is missing');finding=next(f for f in candidates if f['seed']==row['seed']);steps=finding['steps' if kind=='generated' else 'minimized']
                directory=Path(row['receiptDirectory']).resolve();_,issues=native_run(reader,directory,expected,True);errors.extend(issues)
                receipt=reader.reference(row['receipt']);_require(confined(reader.root,row['receipt']['path'])==directory/'journeys/discovery-replay-receipt.json','Replay receipt belongs to another runtime')
                _require(receipt.get('assertionId')==identifier and receipt.get('kind')==kind and receipt.get('steps')==steps and receipt.get('seed')==finding['seed'],'Current regression replay changed the selected exact steps')
                record=reader.reference(receipt['raw'],directory/'journeys');baseline=reader.read((directory/'journeys/discovery-replay-baseline.json').relative_to(reader.root));people=reader.read((directory/'people.json').relative_to(reader.root));errors.extend(record_errors(record,steps,finding['seed'],True)+baseline_errors(record,baseline,people))
                _require(causal_witness(record,identifier,True),'Current regression lacks affirmative matching native causal success')
                seen.add(key)
            except (KeyError,ValueError,TypeError,OSError,AttributeError,StopIteration,UnicodeError,OverflowError) as error:errors.append(str(error))
    if len(seen)!=6:errors.append('Every causal class needs original and minimized current replays')
    return {**historical,'currentPassed':not errors,'passed':historical.get('historicalPassed') is True and not errors,'errors':historical.get('errors',[])+errors,'candidate':expected,'consumed_inputs':{**historical.get('consumed_inputs',{}),**reader.consumed}}


def qualify_release(root,selection_reference,expected):
    """Re-audit explicitly selected raw history and current replays, never labels."""
    reader=Reader(root);selection=reader.reference(selection_reference)
    if selection.get('schema')=='velvetfin-current-discovery-inputs/v1':
        paths={}
        for key in ['campaign','candidateZip']:
            reference=selection[key];_require(isinstance(reference,dict) and re.fullmatch('[a-f0-9]{64}',reference.get('sha256','')),'Missing exact current discovery '+key+' hash')
            paths[key]=confined(reader.root,reference['path']);reader.read(reference['path'],reference['sha256'],json_value=None,artifact=key!='candidateZip')
        from current_discovery_evidence import audit_current_campaign,control_sensitivity_errors
        report=audit_current_campaign(reader.root,paths['campaign'],paths['candidateZip'],expected)
        controls=reader.read('.test-results/controls-verification.json')
        control_errors=control_sensitivity_errors(reader.root,controls,paths['candidateZip'])
        report['errors'].extend(control_errors)
        report['negativeControlsPassed']=not control_errors
        report['passed']=report.get('currentPassed') is True and not control_errors
        report['consumed_inputs']={**reader.consumed,**report.get('consumed_inputs',{})}
        return report
    _require(selection.get('schema')=='m4-release-inputs/v1','Missing or invalid M4 release input selection schema')
    paths={}
    for key in ['campaign','baselineZip','replays']:
        reference=selection[key];_require(isinstance(reference,dict) and re.fullmatch('[a-f0-9]{64}',reference.get('sha256','')),'Missing exact M4 '+key+' manifest hash')
        paths[key]=confined(reader.root,reference['path']);reader.read(reference['path'],reference['sha256'],json_value=None,artifact=key!='baselineZip')
    historical=audit_campaign(reader.root,paths['campaign'],paths['baselineZip'])
    report=audit_replays(reader.root,historical,paths['replays'],expected)
    report['consumed_inputs']={**reader.consumed,**report.get('consumed_inputs',{})}
    return report


def gaps(root,proof,expected):
    """Mandatory full release floor, independently checked on collect and reuse."""
    errors=[]
    try:
        if isinstance(proof,dict) and proof.get('role')=='velvetfin-current-discovery':
            _require(proof.get('schema_version')==2 and proof.get('passed') is True and proof.get('currentPassed') is True and proof.get('negativeControlsPassed') is True,'Current discovery or negative-control evidence is not passing')
            tests=proof['tests'];_require(isinstance(tests,list) and len(tests)==len(CURRENT_QUALIFICATION_NAMES) and {row['name'] for row in tests}==set(CURRENT_QUALIFICATION_NAMES) and all(row.get('passed') is True and not row.get('skipped') and not row.get('todo') for row in tests),'All current native discovery checks are required')
            report=qualify_release(root,proof['discovery_evidence']['selection'],expected)
            errors.extend(report.get('errors',[]));_require(report.get('passed') is True and report.get('currentPassed') is True,'Raw current native discovery qualification did not pass')
            consumed=proof['consumed_inputs'];required={**report['consumed_inputs'],**capture_inputs([Path(root)/name for name in (*QUALIFIER_INPUTS,'tools/current_discovery_evidence.py')],Path(root))}
            for name,digest in required.items():
                _require(consumed.get(name)==digest and sha(confined(Path(root),name).read_bytes())==digest,'Current discovery raw artifact or qualifier source changed or is unbound: '+name)
            return list(dict.fromkeys(errors))
        _require(isinstance(proof,dict) and proof.get('schema_version')==2 and proof.get('role')=='m4-full-discovery-and-current-replays','Full typed M4 release qualification receipt missing')
        _require(proof.get('passed') is True and proof.get('historicalPassed') is True and proof.get('currentPassed') is True,'Historical-only or failed M4 evidence cannot qualify current release')
        tests=proof['tests'];_require(isinstance(tests,list) and len(tests)==7 and {row['name'] for row in tests}==set(QUALIFICATION_NAMES) and all(row.get('passed') is True and not row.get('skipped') and not row.get('todo') for row in tests),'All seven named M4 floor checks are required')
        report=qualify_release(root,proof['discovery_evidence']['selection'],expected)
        errors.extend(report.get('errors',[]));_require(report.get('passed') is True and report.get('historicalPassed') is True and report.get('currentPassed') is True,'Raw M4 historical and current native qualification did not pass')
        consumed=proof['consumed_inputs'];required={**report['consumed_inputs'],**capture_inputs([Path(root)/name for name in QUALIFIER_INPUTS],Path(root))}
        for name,digest in required.items():
            _require(consumed.get(name)==digest and sha(confined(Path(root),name).read_bytes())==digest,'M4 raw artifact or qualifier source changed or is unbound: '+name)
    except (KeyError,ValueError,TypeError,OSError,AttributeError,zipfile.BadZipFile,UnicodeError) as error:errors.append('M4 qualification: '+str(error))
    return list(dict.fromkeys(errors))


def release_receipt(root,selection_path,archive):
    """Build a reviewable canonical receipt from an explicit selection only."""
    root=Path(root).resolve();selection_path=Path(selection_path).resolve();consumed=capture_inputs([root/name for name in QUALIFIER_INPUTS],root);reference={'path':selection_path.relative_to(root).as_posix()}
    current=False
    try:
        current=json.loads(selection_path.read_text(encoding='utf-8')).get('schema')=='velvetfin-current-discovery-inputs/v1'
        if current:consumed.update(capture_inputs([root/'tools/current_discovery_evidence.py'],root))
        reference['sha256']=sha(selection_path.read_bytes());report=qualify_release(root,reference,identity(root,archive,include_tests=False));consumed.update(report.get('consumed_inputs',{}))
    except (KeyError,ValueError,TypeError,OSError,AttributeError,zipfile.BadZipFile,UnicodeError) as error:report={'historicalPassed':False,'currentPassed':False,'passed':False,'errors':['M4 input selection or raw replay manifest missing/invalid: '+str(error)]}
    names=CURRENT_QUALIFICATION_NAMES if current else QUALIFICATION_NAMES
    tests=[{'name':name,'passed':report.get('negativeControlsPassed') is True if current and name=='current-three-negative-controls' else report.get('currentPassed') is True if current or index else report.get('historicalPassed') is True} for index,name in enumerate(names)]
    return {**report,'schema_version':2,'role':'velvetfin-current-discovery' if current else 'm4-full-discovery-and-current-replays','discovery_evidence':{'selection':reference},'tests':tests,'gaps':report.get('errors',[]),'environments':['12.2/chromium/desktop'],'consumed_inputs':consumed}

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--campaign',type=Path);parser.add_argument('--baseline-zip',type=Path);parser.add_argument('--replays',type=Path);parser.add_argument('--release-inputs',type=Path);parser.add_argument('--zip',type=Path);parser.add_argument('--output',type=Path,required=True);args=parser.parse_args();root=Path(__file__).resolve().parents[1]
    if args.release_inputs:
        if not args.zip:parser.error('--release-inputs requires the exact current --zip')
        output=confined(root,args.output.resolve().relative_to(root).as_posix());_require(output.is_relative_to(root/'.test-results'),'Discovery qualification output must be test results');report=release_receipt(root,args.release_inputs,args.zip.resolve());write_receipt(output,report,root,args.zip.resolve());print(json.dumps({key:report.get(key) for key in ['historicalPassed','currentPassed','passed','gaps']}));return 0 if report['passed'] else 1
    if not args.campaign or not args.baseline_zip:parser.error('--campaign and --baseline-zip are required for an audit')
    try:
        report=audit_campaign(root,args.campaign,args.baseline_zip)
        if args.replays:
            _require(args.zip is not None,'Exact current candidate ZIP required for replay audit');report=audit_replays(root,report,args.replays,identity(root,args.zip.resolve()))
    except (KeyError,ValueError,TypeError,OSError,AttributeError,zipfile.BadZipFile) as error:report={'schema':'m4-discovery-validation/v1','historicalPassed':False,'currentPassed':False,'passed':False,'errors':[str(error)]}
    output=confined(root,args.output.resolve().relative_to(root).as_posix());_require(output.is_relative_to(root/'.test-results'),'Discovery audit output must be test results');output.parent.mkdir(parents=True,exist_ok=True);output.write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8');print(json.dumps({k:report.get(k) for k in ['historicalPassed','currentPassed','passed','errors']}));return 0 if report['passed'] else 1

if __name__=='__main__':raise SystemExit(main())
