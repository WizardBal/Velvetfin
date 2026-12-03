"""Independent evidence-only verification of J23 test-instrumented close calls.

This module never grants a warning or socket-error allowance.
"""
import hashlib,json,math,re
from pathlib import Path
from urllib.parse import urlsplit
from native_auth_evidence import raw_artifact,one,script_parsed_source

def digest(value):return hashlib.sha256(value).hexdigest()

SOURCE_PROOF = 'script-parsed-sha256/v1'


def parsed_source(script, source, session, url):
    if (not isinstance(script.get('scriptId'), str) or not script['scriptId']
            or script.get('sessionId') != session or script.get('url') != url):
        return False
    return script_parsed_source(script, source)


def served_source(trace, script, frame, nav, root, run_dir, consumed):
    matches = []
    document = one(trace['documentRequests'], lambda row:
                   row.get('frameId') == frame and row.get('loaderId') == nav['loaderId']
                   and row.get('method') == 'GET')
    for row in trace.get('sources', []):
        if (row.get('kind') != script.get('kind') or row.get('url') != script.get('url')
                or row.get('status') != 200 or row.get('sha256') != script.get('sha256')):
            continue
        response = one(trace.get('sourceResponses', []), lambda item:
                       item.get('requestId') == row.get('nativeRequestId')
                       and item.get('url') == row['url'] and item.get('status') == 200
                       and item.get('frameId') == frame and item.get('loaderId') == nav['loaderId'])
        data = raw_artifact(row.get('bodyArtifact') or {}, run_dir, root, consumed)
        if (document and response and data is not None and row.get('bytes') == len(data)
                and document.get('at', float('inf')) <= response.get('at', 0) <= script.get('at', 0)
                and parsed_source(script, data, trace['sessionId'], row['url'])):
            matches.append(data)
    if len(matches) != 1:
        raise ValueError('caller has no exact served source in its document')
    return matches[0]


def host_close_time(raw,trace,call,nav,context,script):
    at,received=call['at'],call['receivedAt']
    # Preserve the one-millisecond rounding tolerance when clocks already agree.
    if received+1>=at:
        return at
    loader=nav['loaderId']
    doc=one(trace['documentRequests'],lambda row:row.get('requestId')==loader)
    browser=one(raw.get('requests',[]),lambda row:row.get('nativeRequestId')==loader)
    if not doc or not browser or nav.get('parentId') or not loader:
        raise ValueError('close clock has no exact document anchor')
    sdk=urlsplit(script['url']); target=urlsplit(doc.get('url',''))
    web=sdk.path.rsplit('/',1)[0]+'/'
    if (doc.get('frameId')!=nav['frameId'] or doc.get('loaderId')!=loader or doc.get('method')!='GET'
            or doc.get('url')!=nav.get('url') or browser.get('url')!=doc['url']
            or browser.get('type')!='document' or browser.get('method')!='GET' or browser.get('status')!=200
            or (target.scheme,target.netloc)!=(sdk.scheme,sdk.netloc) or target.query or target.fragment
            or target.path not in (web.rstrip('/'),web,web+'index.html')):
        raise ValueError('close clock document differs')
    clocks=(doc.get('wallTime'),doc.get('timestamp'),doc.get('at'),browser.get('at'))
    if not all(type(value) in (int,float) and math.isfinite(value) for value in clocks):
        raise ValueError('close clock document times unavailable')
    wall,_,document_at,browser_at=clocks
    wall*=1000
    lead=wall-document_at
    normalized=at-lead
    # CDP includes both Chromium's send time and Node's delivery time for this
    # same document GET. Delivery delay can only reduce the demonstrated lead.
    if not (0<lead<100 and 0<=wall-call['timeOrigin']<=nav['at']-document_at+1
            and max(document_at,browser_at)<=nav['at'] and abs(document_at-browser_at)<100
            and context['at']<=normalized<=received+1):
        raise ValueError('close clock gap exceeds its document evidence')
    return normalized


def verify(raw,root,run_dir,consumed,verified_ids):
    issues=[];joins=[]
    try:
        trace=raw['nativeAuthTrace'];capture=trace['closeCapture'];session=trace['sessionId'];first=min(x['at'] for x in trace['documentRequests']);creator=capture['creator'];creator_path=Path(creator['path']).resolve();relative=creator_path.relative_to(Path(root).resolve()).as_posix()
        source_proof = trace.get('sourceProof')
        if 'sourceProof' in trace and source_proof != SOURCE_PROOF:
            raise ValueError('unknown executed source proof format')
        if source_proof == SOURCE_PROOF:
            if any(command.get('method') == 'Debugger.getScriptSource'
                   for command in trace['commands'] + capture['commands']):
                raise ValueError('mixed executed source proof formats')
        elif any('scriptParsed' in script for script in trace['scripts'] + capture['scripts']):
            raise ValueError('mixed executed source proof formats')
        if capture['schema']!='native-close-call/v1' or creator_path.name!='native-socket-close-observer.js' or digest(creator_path.read_bytes())!=creator['sha256'] or consumed.get(relative)!=creator['sha256']:raise ValueError('observer creator not bound')
        source=raw_artifact(capture['sourceArtifact'],run_dir,root,consumed)
        if not source or digest(source)!=capture['sourceSha256'] or capture['url']!='velvetfin-test-instrumentation://native-socket-close/init.js':raise ValueError('observer source not bound')
        browser=capture['browserSource'];browser_path=Path(browser['path']).resolve();browser_relative=browser_path.relative_to(Path(root).resolve()).as_posix()
        if browser_path.name!='native-socket-close-browser.js' or browser_path.parent!=creator_path.parent or browser_path.read_bytes()!=source or browser.get('sha256')!=digest(source) or consumed.get(browser_relative)!=digest(source):raise ValueError('exact loaded browser observer source not bound')
        for method in ('Runtime.addBinding','Page.addScriptToEvaluateOnNewDocument'):
            command=one(capture['commands'],lambda x:x.get('method')==method and x.get('sessionId')==session)
            if not command or command.get('error') or command.get('completedAt',float('inf'))>first or not isinstance(command.get('response'),dict):raise ValueError('observer was not installed before first document')
            if method=='Runtime.addBinding' and command.get('params')!={'name':'__vfNativeCloseCapture'}:raise ValueError('binding name differs')
            if method=='Page.addScriptToEvaluateOnNewDocument' and command.get('params')!={'source':source.decode('utf8')}:raise ValueError('installed observer bytes differ')
        if capture.get('errors'):raise ValueError('close observer reported capture failure')
        calls=capture['calls'];scripts=capture['scripts'];contexts=trace['contexts'];navs=trace['frameNavigations'];events=trace['contextEvents'];sockets=trace['sockets'];native=trace['scripts'];used=set();used_browser=set();used_console=set();seen=set()
        if not all(isinstance(x,list) for x in (calls,scripts,contexts,navs,events,sockets,native)):raise ValueError('close capture arrays missing')
        for index,call in enumerate(calls):
            try:
                context=one(contexts,lambda x:x.get('id')==call.get('executionContextId'));frame=(context.get('auxData') or {}).get('frameId') if context else None;at=call['at'];key=(call['executionContextId'],call['documentId'],call['sequence'])
                received=call['receivedAt']
                timestamps=(at,received,call['timeOrigin'])
                if (key in seen or not context or not frame or not (context.get('auxData') or {}).get('isDefault')
                        or not all(type(value) in (int,float) and math.isfinite(value) for value in timestamps)
                        or at<context['at']):
                    raise ValueError('duplicate or invalid close context/time')
                seen.add(key);previous=[n for n in navs if n.get('frameId')==frame and n.get('at',0)<=context['at']];latest=max(n['at'] for n in previous);nav=one(previous,lambda n:n['at']==latest)
                if not nav or any(e.get('at',0)>=context['at'] and e.get('at',0)<=at and (e.get('kind')=='cleared' or e.get('kind')=='destroyed' and e.get('executionContextId')==context['id']) for e in events) or any(n.get('frameId')==frame and nav['at']<n.get('at',0)<=at for n in navs):raise ValueError('close belongs to stale document')
                executed = one(scripts, lambda script: script.get('executionContextId') == context['id'])
                if not executed or executed.get('at', float('inf')) > at:
                    raise ValueError('executed observer/context differs')
                if source_proof == SOURCE_PROOF:
                    if not parsed_source(executed, source, session, capture['url']):
                        raise ValueError('executed observer/context differs')
                else:
                    command = one(capture['commands'], lambda item:
                                  item.get('method') == 'Debugger.getScriptSource'
                                  and item.get('params') == {'scriptId':executed.get('scriptId')}
                                  and item.get('sessionId') == session)
                    reply = raw_artifact(command['responseArtifact'], run_dir, root, consumed) if command else None
                    if (not reply or json.loads(reply)['scriptSource'].encode() != source
                            or executed.get('sha256') != capture['sourceSha256']):
                        raise ValueError('executed observer/context differs')
                target=urlsplit(call['url']);tokens=call['tokens']
                if target.scheme not in ('ws','wss') or target.query or target.fragment or not isinstance(tokens,list) or any(not re.fullmatch('[a-f0-9]{64}',str(t.get('sha256',''))) or not re.fullmatch(r'api_?key|token|access_token',str(t.get('parameter','')),re.I) for t in tokens) or call['before'] not in (0,1,2,3) or call['after'] not in (0,1,2,3):raise ValueError('invalid sanitized target/state')
                stack=call.get('stack');matches=re.findall(r'(https?://[^\s)]+):(\d+):(\d+)',stack or '')
                if not matches:raise ValueError('native caller stack missing')
                caller_url,line,column=matches[0];candidate=one(native,lambda s:s.get('scriptId') in verified_ids and s.get('executionContextId')==context['id'] and s.get('kind')=='sdk' and urlsplit(s.get('url',''))._replace(query='',fragment='').geturl()==caller_url)
                if not candidate:raise ValueError('immediate native SDK caller not source-bound')
                if source_proof == SOURCE_PROOF:
                    text = served_source(trace, candidate, frame, nav, root, run_dir, consumed).decode('utf8')
                    lines = re.split(r'\r\n|[\n\r\u2028\u2029]', text)
                else:
                    source_cmd = one(trace['commands'], lambda command:
                                     command.get('method') == 'Debugger.getScriptSource'
                                     and command.get('params') == {'scriptId':candidate['scriptId']}
                                     and command.get('sessionId') == session)
                    reply = raw_artifact(source_cmd['responseArtifact'], run_dir, root, consumed) if source_cmd else None
                    lines = json.loads(reply)['scriptSource'].splitlines() if reply else []
                if not 1 <= int(line) <= len(lines):
                    raise ValueError('caller location outside executed source')
                source_line = lines[int(line)-1]
                columns = len(source_line.encode('utf-16-le'))//2 if source_proof == SOURCE_PROOF else len(source_line)
                if not 1 <= int(column) <= columns+1:
                    raise ValueError('caller location outside executed source')
                at=host_close_time(raw,trace,call,nav,context,candidate)
                if executed['at']>at:raise ValueError('executed observer/context differs from normalized close time')
                if call['before']==0:
                    # Both creation and binding receipt use this session's host clock.
                    # A native event can arrive after the renderer's close timestamp.
                    candidates=[s for s in sockets if s.get('kind')=='created' and s.get('url')==call['url'] and s.get('tokens')==tokens and at-1000<=s.get('at',0)<=received and ((s.get('initiator') or {}).get('stack') or {}).get('callFrames') and any(f.get('scriptId') in verified_ids and one(native,lambda z:z.get('scriptId')==f.get('scriptId') and z.get('executionContextId')==context['id']) for f in (s['initiator']['stack']['callFrames']))]
                    if len(candidates)!=1 or candidates[0]['requestId'] in used:raise ValueError('connecting socket target is absent or ambiguous')
                    created=candidates[0];rid=created['requestId'];error=one(sockets,lambda x:x.get('kind')=='error' and x.get('requestId')==rid and x.get('errorMessage')=='WebSocket is closed before the connection is established.' and created['at']<=x.get('at',0)<=at+1000);closed=one(sockets,lambda x:x.get('kind')=='closed' and x.get('requestId')==rid and created['at']<=x.get('at',0)<=at+1000)
                    if not error or not closed or any(x.get('kind')=='handshake' and x.get('requestId')==rid and x.get('at',0)<=at for x in sockets):raise ValueError('connecting socket lifecycle incomplete or already established')
                    browser=[]
                    for bi,row in enumerate(raw.get('sockets',[])):
                        if row.get('url','').split('?')[0]!=call['url'] or abs(row.get('createdAt',0)-created['at'])>=100 or row.get('errors')!=['WebSocket is closed before the connection is established.']:continue
                        observed=[x for x in raw.get('authenticationSockets',[]) if x.get('url')==call['url'] and x.get('tokens')==tokens and abs(x.get('at',0)-row.get('createdAt',0))<100]
                        if len(observed)==1:browser.append(bi)
                    console=[]
                    for ci,row in enumerate(raw.get('console',[])):
                        match=re.search(r"WebSocket connection to '([^']+)' failed: WebSocket is closed before the connection is established\.",row.get('text',''))
                        if not match or row.get('type')!='warning' or abs(row.get('at',0)-error['at'])>=100:continue
                        url=urlsplit(match.group(1));params=__import__('urllib.parse',fromlist=['parse_qsl']).parse_qsl(url.query,keep_blank_values=True);hashed=[{'parameter':k.lower(),'sha256':digest(v.encode())} for k,v in params if re.fullmatch(r'api_?key|token|access_token',k,re.I)]
                        if url._replace(query='',fragment='').geturl()==call['url'] and hashed==tokens:console.append(ci)
                    if len(browser)!=1 or browser[0] in used_browser or len(console)!=1 or console[0] in used_console:raise ValueError('browser socket or warning join absent or ambiguous')
                    used.add(rid);used_browser.add(browser[0]);used_console.add(console[0])
                    join={'closeIndex':index,'requestId':rid,'socketIndex':browser[0],'errorIndex':0,'consoleIndex':console[0],'callerScriptId':candidate['scriptId'],'frameId':frame,'loaderId':nav['loaderId']}
                    if at!=call['at']:
                        join['hostAt']=at
                    joins.append(join)
            except (KeyError,TypeError,ValueError,AttributeError,OverflowError) as error:issues.append('close call '+str(index)+': '+str(error))
    except (KeyError,TypeError,ValueError,OSError,UnicodeError,AttributeError) as error:issues.append('close capture: '+str(error))
    return {'issues':issues,'joins':joins,'qualificationEnabled':False}
