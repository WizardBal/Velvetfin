"""Qualify native socket failures with exact owned restart evidence."""
import re
from urllib.parse import urlsplit,unquote
from availability_evidence import restart_errors,finite,digest,integer,sha

MESSAGE='Error during WebSocket handshake: Unexpected response code: 503'
RESET_MESSAGE='Error during WebSocket handshake: net::ERR_CONNECTION_RESET'
STATUS_SOURCE='native CDP error message; HTTP headers/status response not observed'

def rejected(row):
    response=row.get('response')
    if response is not None:return response if response.get('status')==503 else None
    matches=[event for event in row.get('errors',[]) if event.get('event')=='Network.webSocketFrameError' and event.get('requestId')==row.get('requestId') and event.get('errorMessage')==MESSAGE and event.get('statusSource')==STATUS_SOURCE]
    return matches[0] if len(matches)==1 else None

def epoch(row,event=None):
    event=event or row.get('response') or rejected(row)
    return row['request']['wallTime']*1000+(event['timestamp']-row['request']['timestamp'])*1000


def stopped_reset(row,control):
    """A handshake with no HTTP response that reset while the old process stopped."""
    errors=row.get('errors')
    request=row.get('request')
    closed=row.get('closed')
    if control.get('action')!='restart' or row.get('response') is not None or row.get('frames')!=[] or not request or not closed or not isinstance(errors,list) or len(errors)!=1:
        return None
    event=errors[0]
    if event.get('event')!='Network.webSocketFrameError' or event.get('requestId')!=row.get('requestId') or event.get('errorMessage')!=RESET_MESSAGE or event.get('statusSource')!=STATUS_SOURCE:
        return None
    if not all(finite(value) for value in (request.get('wallTime'),request.get('timestamp'),event.get('timestamp'),closed.get('timestamp'))):
        return None
    if control['stopRequestedAt']<=request['wallTime']*1000<=epoch(row,event)<=epoch(row,closed)<=control['oldProcess']['observedExitedAt']:
        return event
    return None


def same_socket(first,second):
    return all(first.get(key)==second.get(key) for key in ('url','urlSha256','tokenSha256'))


def console_matches(p,row,event,message,entry):
    text=re.fullmatch(r"WebSocket connection to '([^']+)' failed: "+re.escape(message),entry.get('text',''))
    if not text or entry.get('type')!='error' or not finite(entry.get('at')) or abs(entry['at']-epoch(row,event))>250:
        return False
    source=urlsplit(entry.get('url',''))
    base=urlsplit(p['base'])
    expected=base.path.rstrip('/')+'/web/node_modules.@jellyfin.sdk.bundle.js'
    default=443 if base.scheme=='https' else 80
    return source.scheme==base.scheme and source.hostname==base.hostname and (source.port or default)==(base.port or default) and not source.username and not source.password and unquote(source.path)==expected and sha(text.group(1).encode())==row['urlSha256']


def reset_console_matches(p,row,event,entry):
    control=p['controlResponse']
    at=entry.get('at')
    return finite(at) and control['stopRequestedAt']<=at<=control['oldProcess']['observedExitedAt'] and console_matches(p,row,event,RESET_MESSAGE,entry)


def reset_page_socket(p,row,ledger):
    control=p['controlResponse']
    joined=[socket for socket in ledger if socket.get('nativeCdpRequestId')==row['requestId']]
    if len(joined)!=1:
        return None
    socket=joined[0]
    created,closed=socket.get('createdAt'),socket.get('closedAt')
    if not finite(created) or not finite(closed) or not control['stopRequestedAt']<=created<=closed<=control['oldProcess']['observedExitedAt']:
        return None
    if socket.get('url')!=row['url'] or socket.get('errors')!=[RESET_MESSAGE] or socket.get('messageTypes')!=[] or not all(integer(socket.get(key)) and socket[key]==0 for key in ('receivedFrames','sentFrames')):
        return None
    near=[other for other in ledger if other.get('url')==row['url'] and finite(other.get('createdAt')) and abs(other['createdAt']-row['request']['wallTime']*1000)<=250]
    native=[other for other in p['handshakes'] if other.get('url')==row['url'] and finite((other.get('request') or {}).get('wallTime')) and abs(created-other['request']['wallTime']*1000)<=250]
    return socket if near==[socket] and native==[row] and abs(closed-epoch(row,row['closed']))<=250 else None


def errors(p,run_dir,expected_dll,bootstrap,raw):
    issues=restart_errors(p,run_dir,expected_dll)
    def need(condition,message):
        if not condition:issues.append(message)
    try:
        need(p['schema']=='availability-websocket/v1','Wrong native socket proof schema');c=p['controlResponse'];base=urlsplit(p['base']);rows=p['handshakes'];prefix=base.path.rstrip('/');scheme='wss' if base.scheme=='https' else 'ws'
        need(isinstance(rows,list) and rows and len({row['requestId'] for row in rows})==len(rows),'Native handshake ledger is missing or duplicated')
        resets=[]
        for row in rows:
            if not row.get('request') and not row.get('response') and not row.get('errors'):continue
            url=urlsplit(row['url']);request=row['request'];response=row.get('response') or rejected(row)
            need(url.scheme==scheme and url.hostname==base.hostname and (url.port or (443 if scheme=='wss' else 80))==(base.port or (443 if base.scheme=='https' else 80)) and url.path==prefix+'/socket' and digest(row['urlSha256']) and digest(row['tokenSha256']),'Socket is not the exact owned tokenized native transport')
            reset=stopped_reset(row,c)
            if any(event.get('errorMessage')==RESET_MESSAGE for event in row.get('errors',[])):
                need(reset,'Native handshake reset lacks an exact response-free stop window')
            if reset:
                resets.append((row,reset))
            else:
                need(all(finite(request[key]) for key in ['timestamp','wallTime']) and response and finite(response['timestamp']) and response['timestamp']>=request['timestamp'],'Native handshake chronology or rejected-frame evidence missing')
            if row.get('response'):need(response.get('event')=='Network.webSocketHandshakeResponseReceived' and integer(response.get('status')),'Native HTTP handshake response was not observed')
        failed=next(row for row in rows if row['requestId']==p['failedHandshakeId']);successes=sorted([row for row in rows if (row.get('response') or {}).get('status')==101 and epoch(row)>=c['stopRequestedAt']],key=epoch);first=successes[0]
        need(first['requestId']==p['recoveryHandshakeId'] and p['postStop101Ids']==[row['requestId'] for row in successes],'Recovery is not the first and complete observed post-stop101 ledger')
        need(rejected(failed) and c['stopRequestedAt']<=epoch(failed)<epoch(first) and failed.get('closed'),'The exact failed503 was not closed during the controlled restart')
        need(first['requestId']!=failed['requestId'] and first['url']==failed['url'] and first['urlSha256']==failed['urlSha256'] and first['tokenSha256']==failed['tokenSha256'],'Native socket recovery changed the original endpoint/token')
        authority=p['authority'];before=authority['before'];normalize=lambda value:str(value or '').replace('-','').lower()
        need(before==authority['after'] and normalize(before['userId'])==normalize(bootstrap.get('userId')) and normalize(before['serverId'])==normalize(bootstrap.get('serverId')) and before['tokenSha256']==bootstrap.get('tokenSha256')==failed['tokenSha256'],'Native socket authority differs from actual authenticated setup')
        for reset,event in resets:
            need(same_socket(reset,failed) and same_socket(reset,first),'Native handshake reset changed the owned socket identity')
            saved=reset_page_socket(p,reset,p['nativeSockets'])
            actual=reset_page_socket(p,reset,raw['sockets'])
            need(saved and saved==actual,'Native handshake reset does not uniquely join the saved and actual page socket')
            consoles=[entry for entry in raw.get('console',[]) if reset_console_matches(p,reset,event,entry)]
            need(len(consoles)==1,'Native handshake reset requires one exact raw SDK console diagnostic')
        need(not first.get('closed') and not first.get('errors'),'Recovered native CDP socket has an error or has closed')
        frames=[frame for frame in first['frames'] if finite(frame.get('timestamp')) and frame['timestamp']>=first['response']['timestamp'] and integer(frame.get('bytes')) and frame['bytes']>0 and integer(frame.get('opcode')) and frame['opcode']==1 and digest(frame.get('payloadSha256'))]
        need(frames and min(epoch(first,frame) for frame in frames)-c['stopRequestedAt']<=90000 and epoch(first)>=c['newProcess']['startEpochMs'],'Actual received native text frame is missing or outside bounded replacement recovery')
        need(finite(p['observedAt']) and max(c['completedAt'],c['healthyAt'])<=p['observedAt']<=c['stopRequestedAt']+90000,'Live native recovery was not observed after healthy completed control')
        for selected,failed_case in [(failed,True),(first,False)]:
            saved=[socket for socket in p['nativeSockets'] if socket.get('nativeCdpRequestId')==selected['requestId']];actual=[socket for socket in raw['sockets'] if socket.get('nativeCdpRequestId')==selected['requestId']]
            need(len(saved)==len(actual)==1,'Native socket ID does not uniquely join the actual page ledger')
            if len(saved)!=1 or len(actual)!=1:continue
            socket,observed=saved[0],actual[0];need(socket['url']==observed['url']==selected['url'] and socket['createdAt']==observed['createdAt'] and abs(socket['createdAt']-selected['request']['wallTime']*1000)<=250,'Native socket URL/creation does not match the actual handshake')
            if failed_case:need(socket.get('errors')==observed.get('errors')==[MESSAGE] and socket.get('closedAt') and observed.get('closedAt'),'Failed native page socket was not the exact closed503 transport')
            else:
                # J25 subsequently reloads the retained old document. Its socket
                # may close then, but not before the recorded live observation.
                raw_live=not observed.get('closedAt') or p['controlRequest']['action']=='upgrade' and observed['closedAt']>=p['observedAt']
                need(not socket.get('closedAt') and raw_live and not socket.get('errors') and not observed.get('errors') and integer(socket.get('receivedFrames')) and socket['receivedFrames']>0 and integer(observed.get('receivedFrames')) and observed['receivedFrames']>=socket['receivedFrames'],'Recovered actual native page socket is not alive with received frames')
    except (KeyError,ValueError,TypeError,OSError,AttributeError,OverflowError,IndexError,StopIteration) as error:issues.append('Incomplete native socket restart proof: '+str(error))
    return issues

def diagnostic_id(p,entry):
    """Return the one CDP request accounted for by this validated proof."""
    try:
        rows=p['handshakes']
        failed=next(row for row in rows if row['requestId']==p['failedHandshakeId'])
        socket=isinstance(entry.get('errors'),list)
        if socket:
            if entry.get('nativeCdpRequestId')==failed['requestId'] and entry.get('url')==failed['url'] and entry['errors']==[MESSAGE]:
                return failed['requestId']
            if entry['errors']!=[RESET_MESSAGE]:
                return None
        elif console_matches(p,failed,rejected(failed),MESSAGE,entry):
            return failed['requestId']
        elif not entry.get('text','').endswith(': '+RESET_MESSAGE):
            return None
        control=p['controlResponse']
        recovered=next(row for row in rows if row['requestId']==p['recoveryHandshakeId'])
        primary=next(row for row in rows if same_socket(row,failed) and rejected(row) and control['stopRequestedAt']<=epoch(row)<epoch(recovered))
        if primary['requestId']!=failed['requestId']:
            return None
        found=[]
        for row in rows:
            event=stopped_reset(row,control)
            if not event or not same_socket(row,failed):
                continue
            saved=reset_page_socket(p,row,p['nativeSockets'])
            matched=entry==saved if socket else reset_console_matches(p,row,event,entry)
            if saved and matched:
                found.append(row['requestId'])
        return found[0] if len(found)==1 else None
    except (KeyError,ValueError,TypeError,AttributeError,OverflowError,StopIteration):
        return None


def matches(p,entry):
    return diagnostic_id(p,entry) is not None
