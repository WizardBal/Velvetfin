"""Validate concrete per-runtime endpoint and scripted recovery executions."""
import base64,hashlib,json,math,re,subprocess
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit,parse_qsl,unquote,urlencode
from release_evidence import confined,sha256
from release_counts import required_servers
from journey_evidence import auth_indices,known_warning,timestamp
from native_startup_context import context_for_run,qualified_snapshot

ASSERTIONS={'visible','requests','state','console'}
ENDPOINTS=['settings','preferences-read','preferences-write','current-user','views','items','resume','next-up','latest','genres','image','index','playback-info','session','assets']
SCRIPTED=['startup-settings','new-device-preferences','preference-write-retry','overlapping-saves','account-switch-pending','slow-images','all-requests-slow','offline-twenty-seconds','abandoned-request','established-websocket-drop','server-restart','expired-token']
REPLAY_SOURCES=['tools/corpus_evidence.py','tools/discovery_evidence.py','tools/flat_package.py','tools/replay_preference_row_oracle.cjs','plugin/tools/rig/e2e/package.json','plugin/tools/rig/e2e/j08-rows.js','tools/replay_endpoint_auto_recovery.cjs']
FIXTURE_FILES=['offline-webroot.json','offline-webroot-original-config.json','fixture-cache-verification.json','source-fixture-manifest.json','fixture-profile.json']

def json_equal(actual,expected):
    """JSON numbers share one domain; booleans must never equal numbers."""
    if type(expected) in [int,float]:return type(actual) in [int,float] and math.isfinite(actual) and math.isfinite(expected) and actual==expected
    if isinstance(expected,dict):return isinstance(actual,dict) and actual.keys()==expected.keys() and all(json_equal(actual[key],value) for key,value in expected.items())
    if isinstance(expected,list):return isinstance(actual,list) and len(actual)==len(expected) and all(json_equal(a,b) for a,b in zip(actual,expected))
    return type(actual) is type(expected) and actual==expected

def setup_errors(setup,*,startup_context=None):
    if not isinstance(setup,dict):return ['Explicit native endpoint setup proof missing']
    errors=[];bootstrap=setup.get('bootstrap') or {};identity=bootstrap.get('nativeIdentity') or {};auth=bootstrap.get('authenticationSource') or {}
    normalize=lambda value:str(value).replace('-','').lower()
    uid,server=bootstrap.get('userId'),bootstrap.get('serverId')
    if setup.get('passed') is not True or setup.get('unexpected')!=[] or bootstrap.get('verified') is not True:errors.append('Native endpoint setup did not explicitly pass without unexpected diagnostics')
    if not isinstance(uid,str) or not uid or not isinstance(server,str) or not server or any(normalize(identity.get(key))!=normalize(uid) for key in ['uid','userId']) or normalize(identity.get('serverId'))!=normalize(server):errors.append('Actual native user/server identity proof missing')
    if auth.get('endpoint')!='Users/AuthenticateByName' or auth.get('status')!=200 or auth.get('userIdField')!='User.Id' or auth.get('serverIdField')!='ServerId' or not re.fullmatch('[0-9a-f]{64}',bootstrap.get('tokenSha256','')):errors.append('Actual returning-session authentication provenance missing')
    for key in ['console','exceptions','badResponses','requests','sockets']:
        if not isinstance(setup.get(key),list):errors.append('Raw native setup trace missing: '+key)
    startup=qualified_snapshot(setup,startup_context);eligible_console=set(startup['console_indices']);eligible_socket={tuple(pair) for pair in startup['socket_error_indices']}
    if startup['problems']:errors.append('Native startup proof invalid: '+'; '.join(startup['problems']))
    if setup.get('exceptions') or setup.get('badResponses') or setup.get('captureErrors') or setup.get('unhandledRejections') or any(entry.get('type')=='error' and index not in eligible_console or entry.get('type')=='warning' and not known_warning(entry) for index,entry in enumerate(setup.get('console',[]))):errors.append('Unwaived native setup error remains')
    if any(any((index,error_index) not in eligible_socket for error_index,_ in enumerate(socket.get('errors',[]))) for index,socket in enumerate(setup.get('sockets',[]))):errors.append('Unwaived native setup socket error remains')
    requests=bootstrap.get('currentUserRequests',[])
    matching=[request for request in requests if request.get('method')=='GET' and request.get('status')==200 and normalize(urlsplit(request.get('url','')).path.split('/')[-1]) in [normalize(uid),'me'] and '/Users/' in urlsplit(request.get('url','')).path]
    if not matching or not any(any(actual.get('url')==request.get('url') and actual.get('method')==request.get('method') and actual.get('status')==200 for actual in setup.get('requests',[])) for request in matching):errors.append('Actual successful current-user browser GET missing')
    tokenized=lambda url:any(re.fullmatch(r'api_?key|token|access_token',key,re.I) and value for key,value in parse_qsl(urlsplit(url).query))
    handshakes=bootstrap.get('handshakes',[]);sockets=bootstrap.get('liveSockets',[])
    if any(row.get('status',0)>=400 for row in handshakes) or not any(row.get('status')==101 and tokenized(row.get('url','')) for row in handshakes):errors.append('Actual authenticated native101 handshake proof missing or failed')
    if not any(not socket.get('closedAt') and not socket.get('errors') and tokenized(socket.get('url','')) for socket in sockets):errors.append('Actual live authenticated native socket missing')
    return errors

def fixture_report_errors(summary,loaded,references):
    errors=[]
    if summary.get('nativeWebProfile'):
        native=loaded.get('offline-webroot.json') or {};original=references.get('offline-webroot-original-config.json') or {}
        if native.get('finalVerification',{}).get('passed') is not True or native.get('finalVerification',{}).get('sourceUnchanged') is not True or native.get('originalConfigSha256')!=original.get('sha256'):errors.append('Actual final offline webroot/original config proof missing or changed')
    tier=summary.get('tier') or {}
    if tier.get('fixtureCache'):
        cache=loaded.get('fixture-cache-verification.json') or {};manifest=loaded.get('source-fixture-manifest.json') or {}
        if cache.get('passed') is not True or cache.get('copyVerifiedBeforeHealthyArt') is not True or cache.get('sourceFingerprint')!=cache.get('expectedFingerprint') or cache.get('copiedFingerprint')!=cache.get('expectedFingerprint') or manifest.get('fileFingerprint')!=cache.get('expectedFingerprint'):errors.append('Actual source/copied fixture fingerprint proof missing or changed')
    if tier.get('fixtureProfile')=='healthy-art' and (loaded.get('fixture-profile.json') or {}).get('fixtureProfile')!='healthy-art':errors.append('Actual healthy-art fixture transform proof missing')
    return errors

def confirmed_preference_ack(record, config, row, fault, responses):
    """Join VF-0160's malformed acknowledgement to one confirmed native write."""
    def require(condition, reason):
        if not condition:
            raise ValueError(reason)

    url = urlsplit(row['url'])
    actor = record['setup']['bootstrap']['userId']
    purpose = 'confirmed-preferences-write-malformed-ack'
    malformed = b'{"truncated":'
    require(
        url.scheme in ('http', 'https') and url.hostname in ('127.0.0.1', 'localhost', '::1')
        and not (url.username or url.password or url.fragment)
        and url.path == config['preferencePath'] and url.path.endswith('/DisplayPreferences/velvetfin')
        and sorted(parse_qsl(url.query, keep_blank_values=True)) == [('client', 'velvetfin'), ('userId', actor)]
        and config['userId'] == actor and config['purpose'] == row['purpose'] == purpose
        and row['method'] == 'POST' and row['upstreamStatus'] == 204
        and row['bytesReadByObserver'] == len(malformed) and row['sha256'] == hashlib.sha256(malformed).hexdigest(),
        'marked payload or actor route',
    )
    proof = record['ackWriteProof']
    write, prior, upstream = proof['write'], proof['priorConfirmedRead'], fault['upstreamResponse']
    attempt, cleared = record['saveAttempt'], record['faultClearedAt']
    headers = {
        'x-velvetfin-test-upstream-status': '204',
        'x-velvetfin-test-fault': str(row['ruleId']),
        'x-velvetfin-test-body-sha256': row['sha256'],
    }
    require(
        fault['path'] == url.path + '?' + url.query and fault['kind'] == 'malformed'
        and fault['injected'] is True and fault['ackMutationApplied'] is True and fault['responseFinished'] is True
        and fault['upstreamStatus'] == upstream['status'] == 204 and upstream['bytes'] == 0
        and upstream['sha256'] == hashlib.sha256(b'').hexdigest()
        and upstream['headersSha256'] and all(re.fullmatch('[0-9a-f]{64}', value) for value in upstream['headersSha256'].values())
        and json_equal(upstream, proof['upstream'])
        and all(fault['responseHeaders'].get(key) == value for key, value in headers.items()),
        'upstream HTTP 204 proof',
    )
    posts = [
        request for request in record['requests']
        if request.get('method') == 'POST' and urlsplit(request.get('url', '')).path == url.path
        and record['target']['armedAt'] <= request['at'] < cleared
    ]
    require(
        len(posts) == 1 and posts[0]['url'] == row['url'] and posts[0]['status'] == 200
        and all(json_equal(posts[0][key], write[key]) for key in ('url', 'method', 'status', 'at', 'requestGuid', 'body')),
        'unique browser preference POST',
    )
    body = write['body'].encode('utf-8')
    require(len(body) == fault['requestBodyBytes'] and hashlib.sha256(body).hexdigest() == fault['requestBodySha256'],
            'posted bytes do not match the proxy')

    def response_for(method, transport, expected_fault):
        selected = [
            response for response in responses
            if response.get('method') == method and response.get('status') == 200 and response.get('url') == row['url']
            and response.get('faultId') == expected_fault and transport['requestGuid'] and transport['responseGuid']
            and json_equal(response.get('transport'), transport)
        ]
        require(len(selected) == 1, 'unique browser ' + method + ' response')
        return selected[0]

    require(write['requestGuid'] == write['transport']['requestGuid'], 'browser POST request identity')
    response = response_for('POST', write['transport'], str(row['ruleId']))
    require(
        sum(item.get('faultId') == str(row['ruleId']) for item in responses) == 1
        and all(response['headers'].get(key) == value for key, value in headers.items())
        and response['bytes'] == row['bytesReadByObserver'] and response['sha256'] == row['sha256'],
        'exact browser acknowledgement headers and body',
    )
    response_for('GET', prior['transport'], None)
    reads = [
        request for request in record['requests']
        if request.get('url') == row['url'] and request.get('method') == 'GET' and request.get('status') == 200
        and request.get('requestGuid') == prior['transport']['requestGuid']
        and json_equal(request.get('preferenceRead'), {key: value for key, value in prior.items() if key != 'transport'})
    ]
    require(len(reads) == 1 and prior['status'] == 200 and prior['readable'] is True and prior['pending'] is False,
            'confirmed fresh browser preference GET')
    read_timing, write_timing = prior['transport']['timing'], write['transport']['timing']
    response_timing = [read_timing['startTime'], read_timing['responseEnd'], write_timing['startTime']]
    attempt_start = attempt['startedAt']
    browser_events = [attempt_start, prior['requestedAt'], write['at'], attempt['finishedAt'], cleared]
    proxy_events = [
        record['target']['armedAt'], attempt_start, fault['at'], upstream['receivedAt'],
        fault['respondedAt'], fault['responseFinishedAt'], cleared,
    ]
    read_finished = read_timing['startTime'] + read_timing['responseEnd']
    # The browser event callback and the proxy receipt have different
    # precision from Chromium's transport clock. Compare both I/O times there.
    require(
        all(type(value) in (int, float) and math.isfinite(value) for value in browser_events + proxy_events + response_timing)
        and browser_events == sorted(browser_events) and proxy_events == sorted(proxy_events)
        and fault['responseReceivedAt'] == upstream['receivedAt']
        and attempt_start <= read_timing['startTime'] <= read_finished == prior['completedAt'] <= write_timing['startTime'] <= cleared,
        'GET, write, acknowledgement and recovery order',
    )
    before, during = (record['server'][phase]['preferences'] for phase in ('before', 'during'))
    selected = attempt['selected']
    expected = dict(before, CustomPrefs=dict(before['CustomPrefs'], hero=selected))
    require(
        before['CustomPrefs'].get('hero') != selected and proof['editedKey'] == 'hero'
        and proof['actualValue'] == proof['expectedValue'] == selected and proof['unrelatedKeysPreserved'] is True
        and json_equal(json.loads(body), expected) and json_equal(during, expected),
        'only the edited preference must persist before recovery',
    )


def clone_observer_errors(record):
    """Keep a passive TEST clone read distinct from native UI consumption."""
    observer=record.get('cloneObserver')
    ack = record.get('endpoint') == 'preferences-write' and record.get('variant') == 2
    if observer is None:return ['Confirmed preference acknowledgement lacks its passive clone'] if ack else []
    try:
        capture=observer['capture'];config=observer.get('config');records=capture['records'];errors=[]
        if observer.get('errors') or capture.get('transportErrors'):errors.append('Passive clone observer recorded errors')
        if config is None:return errors if records==[] and not ack else errors+['Clone records have no configured marked response']
        if record.get('endpoint') in ['assets','image','index','session'] or config.get('status') not in ((200,) if ack else (401,503)) or capture.get('config')!=config:return errors+['Passive clone escaped the approved marked JSON scope']
        if not isinstance(records,list) or not records:return errors+['Actual passive clone observation missing']
        if ack and len(records) != 1:return errors+['Confirmed preference acknowledgement requires one passive clone']
        faults=record.get('faults',[]);responses=record.get('consumerResponses',[])
        settings_recovery = record.get('endpoint') == 'settings' and record.get('variant') == 1 and config.get('status') == 503
        cloned_requests = set()
        settings_responses = [
            response for response in responses
            if settings_recovery and response.get('type') == 'Fetch' and response.get('method') == 'GET'
            and response.get('status') == 503 and response.get('faultId') == str(config.get('ruleId'))
            and response.get('sha256') == config.get('digest')
        ]
        if record.get('endpoint')=='views' and record.get('variant')==1:
            # Automatic recovery replay proves this is the one Velvetfin Fetch;
            # the same route and digest can also have a separately proved stock XHR.
            selected=record['autoRecovery']['faultedOperation']
            if len(records)!=1 or selected['viewsFaultId'] is None:return errors+['Passive clone lacks a unique selected Views fault']
            faults=[fault for fault in faults if fault.get('id')==selected['viewsFaultId']]
            responses=[response for response in responses if response.get('type')=='Fetch' and response.get('status')==503 and
                response.get('nativeBody',{}).get('playwrightRequestGuid')==selected['requestGuid']]
            if len(faults)!=1 or len(responses)!=1:return errors+['Passive clone lacks a unique selected Views response']
        for row in records:
            started,finished=row.get('startedAt'),row.get('finishedAt')
            if not all(isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value) for value in [started,finished]):
                errors.append('Passive clone completion is not bounded by its actual response');continue
            matches=[fault for fault in faults if str(fault.get('ruleId'))==str(row.get('ruleId')) and fault.get('status')==row.get('status') and fault.get('method')==row.get('method') and urlsplit(row.get('url','')).path==urlsplit(fault.get('path','')).path]
            native_responses = responses
            if settings_recovery:
                url = urlsplit(row['url'])
                tracked = [
                    request for request in record['autoRecovery']['faultRequests']
                    if request.get('status') == 503 and request.get('terminal') == 'finished' and request.get('bodyValid') is True
                    and (url.path, url.query) == (urlsplit(request['operation']).path, urlsplit(request['operation']).query)
                    and request.get('bodySha256') == row.get('sha256')
                    and request['startedAt'] <= started <= request['finishedAt']
                ]
                if len(tracked) != 1 or not tracked[0].get('guid') or tracked[0]['guid'] in cloned_requests:
                    errors.append('Passive Settings clone lacks a distinct original request');continue
                request = tracked[0]
                cloned_requests.add(request['guid'])
                matches = [fault for fault in matches if request['startedAt'] <= fault['at'] <= request['finishedAt']]
                native_responses = [
                    response for response in settings_responses
                    if response.get('nativeBody', {}).get('playwrightRequestGuid') == request['guid']
                    and request.get('responseGuid') and response.get('nativeBody', {}).get('playwrightResponseGuid') == request['responseGuid']
                ]
                if len(native_responses) != 1:errors.append('Passive Settings clone lacks a unique native body response');continue
            if len(matches)!=1:errors.append('Passive clone lacks an exact actual injected response');continue
            fault=matches[0]
            if ack:
                try:
                    confirmed_preference_ack(record, config, row, fault, responses)
                except (KeyError, TypeError, ValueError, AttributeError, OverflowError) as error:
                    errors.append('Confirmed preference acknowledgement proof invalid: '+str(error))
            if row.get('kind')!='test-observer-native-response-clone' or row.get('nativeUIBodyReadClaimed') is not False or row.get('bodyUsedBefore') is not False or row.get('bodyUsedAfter') is not False or row.get('complete') is not True or row.get('error'):errors.append('Passive observer changed or misrepresented native response consumption')
            if not fault.get('at',1e100)<=started<=finished<=fault.get('responseFinishedAt',-1)+5000:errors.append('Passive clone completion is not bounded by its actual response')
            if config.get('origin')!=urlsplit(row.get('url','')).scheme+'://'+urlsplit(row.get('url','')).netloc or str(config.get('ruleId'))!=str(row.get('ruleId')) or config.get('method')!=row.get('method') or config.get('status')!=row.get('status') or not row.get('contentType','').lower().startswith('application/json'):errors.append('Passive clone configuration differs from its actual response')
            if type(row.get('bytesReadByObserver')) is not int or row['bytesReadByObserver']<1 or row['bytesReadByObserver']!=fault.get('responseBytes') or row.get('sha256')!=fault.get('responseSha256') or row.get('digestHeader')!=row.get('sha256') or config.get('digest')!=row.get('sha256'):errors.append('Passive clone bytes/digest differ from the actual proxy response')
            if not any(response.get('url')==row.get('url') and response.get('method')==row.get('method') and response.get('status')==row.get('status') and response.get('faultId')==str(row.get('ruleId')) and response.get('bytes')==row.get('bytesReadByObserver') and response.get('sha256')==row.get('sha256') for response in native_responses):errors.append('Actual Playwright body observation does not independently match the passive clone')
        if settings_recovery and cloned_requests != {response.get('nativeBody', {}).get('playwrightRequestGuid') for response in settings_responses}:
            errors.append('Passive Settings clones do not cover the marked native Fetch responses')
        return errors
    except (KeyError,TypeError,ValueError,AttributeError):return ['Malformed passive clone observer proof']

def discarded_asset_body(record,response,fault):
    """Prove an intentional status fault without pretending the browser read it."""
    if record.get('endpoint')!='assets' or type(record.get('variant')) is not int or record['variant'] not in [0,1]:return False
    proof=response.get('bodyProof') or {};headers=response.get('headers') or {};sent=fault.get('responseHeaders') or {};digest=headers.get('x-velvetfin-test-body-sha256');marker=str(fault.get('ruleId'))
    empty=hashlib.sha256(b'').hexdigest();finished=fault.get('responseFinishedAt');started=fault.get('at');observed=response.get('at')
    if any(not isinstance(value,(int,float)) or isinstance(value,bool) or not math.isfinite(value) for value in [finished,started,observed]):return False
    if type(fault.get('ruleId')) is not int or fault['ruleId']<1 or type(response.get('bytes')) is not int or type(proof.get('browserBytes')) is not int:return False
    return bool(response.get('method')==fault.get('method')=='GET' and fault.get('kind')=='status' and response.get('status')==fault.get('status')==[401,503][record['variant']] and response.get('bytes')==0 and response.get('sha256')==empty and not response.get('bodyError') and isinstance(digest,str) and re.fullmatch('[0-9a-f]{64}',digest) and digest==fault.get('responseSha256')==fault.get('bodyDigestHeader')==fault.get('proxyWrittenSha256') and response.get('faultId')==marker==headers.get('x-velvetfin-test-fault')==sent.get('x-velvetfin-test-fault') and sent.get('x-velvetfin-test-body-sha256')==digest and fault.get('responseFinished') is True and fault.get('injected') is True and not fault.get('error') and finished>=started and started<=observed<=finished+1500 and type(fault.get('proxyWrittenBytes')) is int and fault['proxyWrittenBytes']>0 and fault['proxyWrittenBytes']==fault.get('responseBytes')==proof.get('proxyWrittenBytes') and proof.get('kind')=='browser-discarded-error-script-body' and proof.get('browserBytes')==0 and proof.get('browserSha256')==empty and proof.get('proxyBodySha256')==proof.get('digestHeader')==digest and proof.get('bytesMeaning')=='Proxy stream finish proves bytes written by the proxy, not received or read by the browser.')

def is_home_reads_url(address):
    try:
        parsed=urlsplit(address)
    except (ValueError,TypeError,AttributeError):
        return False
    return not parsed.query and not parsed.fragment and not parsed.username and not parsed.password and parsed.path in ('/Velvetfin/HomeReads','/jellyfin/Velvetfin/HomeReads')


def is_home_reads_op(request,operation,limit=None):
    if not isinstance(request,dict) or request.get('method')!='POST' or not is_home_reads_url(request.get('url','')):
        return False
    try:
        batch=json.loads(request.get('body') or 'null')
    except (ValueError,TypeError):
        return False
    if not isinstance(batch,list):
        return False
    for query in batch:
        if not isinstance(query,dict) or query.get('operation')!=operation:
            continue
        if limit is None:
            return True
        params=query.get('parameters') or {}
        if isinstance(params,dict) and str(params.get('Limit') if 'Limit' in params else params.get('limit'))==str(limit):
            return True
    return False


def offline_diagnostic(record,entry):
    """Independently join a real offline failure to authenticated recovery."""
    def number(value):return isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value)
    def origin(url):
        value=urlsplit(url)
        return value.scheme,value.hostname,value.port or (443 if value.scheme in ['https','wss'] else 80)
    def socket_identity(url):
        value=urlsplit(url)
        return origin(url),value.path,tuple((key,'REDACTED' if re.fullmatch(r'api_?key|token|access_token',key,re.I) else item) for key,item in parse_qsl(value.query,keep_blank_values=True)),value.fragment
    try:
        if record.get('name')!='offline-twenty-seconds' or entry.get('type')!='error' or not number(entry.get('at')):return False
        window=(record.get('observations') or {}).get('offlineWindow') or {};start,end=window.get('start'),window.get('end');url=window.get('url');target=urlsplit(url)
        if not number(start) or not number(end) or end-start<20000 or not start<=entry['at']<=end or window.get('offlineNavigator') is not True or window.get('onlineNavigator') is not True or window.get('cacheMode')!='no-store':return False
        if target.scheme not in ['http','https'] or target.hostname not in ['127.0.0.1','localhost','::1']:return False
        before,probe,restored=window.get('onlineBefore') or {},window.get('probe') or {},window.get('restored') or {}
        if any(part.get('url')!=url for part in [before,probe,restored]) or before.get('failed') is not False or before.get('status')!=200 or probe.get('failed') is not True or restored.get('failed') is not False or restored.get('status')!=200 or window.get('restoredStatus')!=200:return False
        failed,requests=record.get('failedRequests',[]),record.get('requests',[]);error='net::ERR_INTERNET_DISCONNECTED'
        def actual_failure(address,at):return any(request.get('url')==address and request.get('error')==error and number(request.get('at')) and start<=request['at']<=end and abs(request['at']-at)<=1500 for request in failed)
        if not any(request.get('url')==url and request.get('error')==error and number(request.get('at')) and start<=request['at']<=end for request in failed):return False
        if not any(request.get('url')==url and request.get('method')=='GET' and request.get('status')==200 and number(request.get('at')) and request['at']<start for request in requests) or not any(request.get('url')==url and request.get('method')=='GET' and request.get('status')==200 and number(request.get('at')) and request['at']>=end for request in requests):return False
        if entry.get('text')=='Failed to load resource: '+error:return origin(entry.get('url'))==origin(url) and actual_failure(entry['url'],entry['at']) and any(request.get('url')==entry['url'] and (request.get('method')=='GET' or request.get('method')=='POST' and is_home_reads_url(entry['url'])) and number(request.get('at')) and request['at']<=entry['at'] for request in requests)
        match=re.fullmatch(r"WebSocket connection to '([^']+)' failed: Error in connection establishment: net::ERR_INTERNET_DISCONNECTED",entry.get('text',''))
        if not match:return False
        address=match[1];socket=urlsplit(address)
        if socket.scheme!=('wss' if target.scheme=='https' else 'ws') or (socket.hostname,socket.port or (443 if socket.scheme=='wss' else 80))!=(target.hostname,target.port or (443 if target.scheme=='https' else 80)) or not socket.path.endswith('/socket'):return False
        return any(socket_identity(row.get('url'))==socket_identity(address) and number(row.get('createdAt')) and start<=row['createdAt']<=end and row['createdAt']<=entry['at']+1500 and any(error in str(value) for value in row.get('errors',[])) for row in record.get('sockets',[]))
    except (TypeError,ValueError,AttributeError):return False

def token_revocation_proven(record,entry=None):
    """A single old-token browser 401 is accountable only after owned revocation."""
    try:
        o=record['observations'];proof=o['tokenRevocation'];before=proof['before'];logout=proof['logout'];denied=proof['denied'];request=proof['browserRequest'];response=proof['browserResponse'];native=proof['nativeRequests'];responses=proof['nativeResponses'];dom=o['loggedOut'];token=proof['tokenSha256'];uid=proof['userId']
        number=lambda value:isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value)
        if record.get('name')!='expired-token' or not isinstance(uid,str) or not uid or not isinstance(token,str) or not re.fullmatch('[0-9a-f]{64}',token) or proof.get('captureError') or proof.get('captureErrors')!=[]:return False
        if json.loads(before['rawBody']).get('Id','').lower()!=uid.lower():return False
        target=urlsplit(before['url']);logout_url=urlsplit(logout['url']);address=urlsplit(dom['url'])
        if target.scheme not in ['http','https'] or target.hostname not in ['127.0.0.1','localhost','::1'] or target.username or target.password or not target.path.lower().endswith('/users/'+uid.lower()) or (target.scheme,target.netloc)!=(logout_url.scheme,logout_url.netloc) or not logout_url.path.endswith('/Sessions/Logout') or (address.scheme,address.netloc)!=(target.scheme,target.netloc):return False
        if any(hashlib.sha256(row['rawBody'].encode('utf-8')).hexdigest()!=row.get('rawBodySha256') for row in [before,logout,denied]):return False
        if before['method']!='GET' or before['status']!=200 or logout['method']!='POST' or logout['status'] not in [200,204] or denied['method']!='GET' or denied['status']!=401 or denied['url']!=before['url'] or any(row.get('tokenSha256')!=token for row in [before,logout,denied,request]):return False
        base_path=target.path.rsplit('/',2)[0]
        browser_url=urlsplit(request['url']);system_info=browser_url.path==base_path+'/System/Info'
        body=response['nativeBody'];failure=body.get('loadingFailure')
        canceled=system_info and isinstance(failure,dict) and body.get('complete') is False
        terminal_at=body['failedAt'] if canceled else body['finishedAt']
        times=[before['startedAt'],before['finishedAt'],logout['startedAt'],logout['finishedAt'],denied['startedAt'],denied['finishedAt'],request['at'],response['at'],terminal_at,o['loggedOutAt']]
        if not canceled:times.insert(-2,body['startedAt'])
        if not all(number(value) for value in times) or times!=sorted(times):return False
        after=proof['afterRead']; persisted=after.get('body',{}).get('CustomPrefs'); original=record.get('before',{}).get('CustomPrefs')
        if after.get('method')!='GET' or after.get('status')!=200 or after.get('userId','').lower()!=uid.lower() or not json_equal(json.loads(after['rawBody']),after.get('body')) or (urlsplit(after['url']).scheme,urlsplit(after['url']).netloc)!=(target.scheme,target.netloc) or not urlsplit(after['url']).path.endswith('/DisplayPreferences/velvetfin') or not isinstance(original,dict) or not json_equal(persisted,original) or not json_equal(record.get('after'),after.get('body')) or not number(after.get('startedAt')) or not number(after.get('finishedAt')) or after['startedAt']<o['loggedOutAt'] or after['finishedAt']<after['startedAt']:return False
        from discovery_evidence import native_document_identity
        logged_document=o['loggedOutDocument']; identity=native_document_identity(logged_document['nativeDocument'],logged_document['current'])
        if not identity or identity[2]!=dom['url'] or logged_document['current'].get('roots')!=[] or logged_document['current']['at']>o['loggedOutAt']:return False
        if not address.fragment.startswith('/login') or any(type(dom.get(key)) is not int or dom[key]!=0 for key in ['roots','heroes','customize']) or dom!=o.get('finalDom'):return False
        matches=[row for row in record['requests'] if row.get('requestGuid')==request['requestGuid']]
        protocol=[row for row in native if row.get('requestId')==request['nativeRequestId']]
        if len(matches)!=1 or len(protocol)!=1 or len(responses)!=1:return False
        original=responses[0]
        if any(original.get(key)!=response.get(key) for key in ['requestId','url','method','status','frameId','loaderId','base64','bytes','sha256','at']) or any(original.get('nativeBody',{}).get(key)!=response.get('nativeBody',{}).get(key) for key in ['requestId','loaderId','requestLoaderId','requestFrameId','responseFrameId','startedAt','finishedAt','complete','noRefetch','durableMessages','readBy']):return False
        valid_path=system_info or browser_url.path.lower() in [target.path.lower(),target.path.rsplit('/',1)[0].lower()+'/me']
        if (browser_url.scheme,browser_url.netloc)!=(target.scheme,target.netloc) or not valid_path or any(row.get('url')!=request['url'] or row.get('method')!='GET' for row in [request,matches[0],protocol[0],response]) or request['status']!=401 or matches[0].get('status')!=401 or matches[0].get('nativeRequestId')!=request['nativeRequestId'] or response.get('requestId')!=request['nativeRequestId'] or response.get('status')!=401:return False
        if body.get('playwrightRequestGuid')!=request['requestGuid'] or body.get('requestId')!=request['nativeRequestId'] or body.get('noRefetch') is not True or body.get('durableMessages') is not True or body.get('readBy')!='direct native CDP Network.getResponseBody; no HTTP refetch':return False
        if canceled:
            if original.get('nativeBody',{}).get('loadingFailure')!=failure or original.get('nativeBody',{}).get('failedAt')!=terminal_at or original.get('bodyError')!=response.get('bodyError') or response.get('bodyError')!='Actual native loading failure: net::ERR_ABORTED':return False
            if response.get('headers',{}).get('content-length')!='0' or original.get('headers')!=response.get('headers') or response.get('faultId','missing') is not None or any(key in response for key in ['base64','sha256','bytes']):return False
            if failure.get('event')!='Network.loadingFailed' or failure.get('requestId')!=response['requestId'] or failure.get('type')!='Fetch' or failure.get('errorText')!='net::ERR_ABORTED' or failure.get('canceled') is not True or not all(number(value) for value in (protocol[0].get('requestTimestamp'),body.get('responseTimestamp'),failure.get('timestamp'))) or not protocol[0]['requestTimestamp']<=body['responseTimestamp']<=failure['timestamp']:return False
        else:
            raw=base64.b64decode(response['base64'],validate=True)
            if body.get('complete') is not True or response.get('bodyError') or response.get('bytes')!=len(raw) or response.get('sha256')!=hashlib.sha256(raw).hexdigest():return False
        if not protocol[0].get('frameId') or protocol[0].get('frameId')!=response.get('frameId') or body.get('requestFrameId')!=response['frameId'] or body.get('responseFrameId')!=response['frameId'] or not protocol[0].get('loaderId') or protocol[0]['loaderId']!=response.get('loaderId') or body.get('loaderId')!=response['loaderId'] or body.get('requestLoaderId')!=response['loaderId']:return False
        if system_info:
            native_session=record.get('nativeSession') or {};settlement=proof.get('preRevocationSettlement') or {};reload_at=proof.get('reloadStartedAt')
            if browser_url.query or browser_url.fragment or logout_url.path!=base_path+'/Sessions/Logout' or logout_url.query or target.query or target.fragment or address.path not in [base_path+'/web/',base_path+'/web/index.html']:return False
            if native_session.get('verified') is not True or native_session.get('tokenSha256')!=token or str(native_session.get('userId','')).lower()!=uid.lower() or matches[0].get('at')!=request['at'] or response.get('faultId','missing') is not None:return False
            if settlement.get('complete') is not True or settlement.get('faultEvents')!=[] or settlement.get('pendingRequests')!=[] or not all(number(value) for value in (settlement.get('startedAt'),settlement.get('finishedAt'),reload_at)) or not settlement['startedAt']<=settlement['finishedAt']<=before['startedAt']:return False
            if not denied['finishedAt']<=reload_at<=identity[3]<=request['at'] or identity[:2]!=(response['frameId'],response['loaderId']):return False
            if entry is None:return True
            return entry.get('url')==request['url'] and number(entry.get('at')) and entry['at']>=request['at'] and abs(entry['at']-response['at'])<=100 and (entry.get('status')==401 or entry.get('type')=='error' and entry.get('text')=='Failed to load resource: the server responded with a status of 401 (Unauthorized)')
        if entry is None:return True
        return entry.get('url')==request['url'] and number(entry.get('at')) and request['at']<=entry['at']<=body['finishedAt']+1500 and (entry.get('status')==401 or entry.get('type')=='error' and bool(re.fullmatch(r'Failed to load resource: the server responded with a status of 401 \([^\r\n]+\)',entry.get('text',''))))
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError):return False

def injected_diagnostic(record,entry):
    """A permitted-list entry alone cannot waive a real native error."""
    def number(value):return isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value)
    if not isinstance(entry,dict) or not number(entry.get('at')):return False
    if offline_diagnostic(record,entry):return True
    for event in record.get('faults',[]):
        if not isinstance(event,dict) or event.get('kind')!='status' or event.get('injected') is not True or event.get('error'):continue
        if type(event.get('id')) is not int or type(event.get('status')) is not int or not 400<=event['status']<=599:continue
        address=urlsplit(event.get('url',''))
        if event.get('path')!=address.path+('?' + address.query if address.query else ''):continue
        if not number(event.get('at')) or not number(event.get('completedAt')) or event['completedAt']<event['at']:continue
        if not event['at']<=entry['at']<=event['completedAt']+1500:continue
        digest=event.get('bodySha256')
        if not isinstance(digest,str) or not re.fullmatch('[0-9a-f]{64}',digest):continue
        responses=[response for response in record.get('faultResponses',[]) if isinstance(response,dict) and response.get('faultId')==str(event['id']) and response.get('url')==event.get('url') and response.get('method')==event.get('method') and response.get('status')==event['status'] and response.get('sha256')==digest and type(response.get('bytes')) is int and response['bytes']>0 and number(response.get('at')) and event['at']<=response['at']<=event['completedAt']+1500]
        if not responses:continue
        same_http=entry.get('url')==event.get('url') and (entry.get('status')==event['status'] or re.search(r'status of '+str(event['status'])+r'(?: |$)',entry.get('text','')) is not None)
        failed_save_warning=record.get('name')=='preference-write-retry' and event.get('method')=='POST' and re.search(r'/DisplayPreferences/velvetfin(?:\?|$)',event.get('url','')) and entry.get('type')=='warning' and entry.get('text','').startswith('[Velvetfin] preferences could not be confirmed and saved; existing server choices were preserved')
        if same_http or failed_save_warning:return True
    return False

def endpoint_accounting_errors(record):
    errors=[];accounting=record.get('errorAccounting') or {};intentional=accounting.get('intentional',[])
    if not isinstance(intentional,list):return ['Intentional endpoint diagnostics must be explicit records']
    if any(not isinstance(record.get(key),list) for key in ['console','exceptions','badResponses','consumerResponses']):errors.append('Raw endpoint HTTP/console/exception/response traces missing')
    if any(not isinstance(entry,dict) or entry.get('type')!='warning' for entry in accounting.get('knownWarnings',[])):errors.append('Native errors cannot be classified as known warnings')
    def key(address):
        parsed=urlsplit(address);query=[(name,'REDACTED' if re.fullmatch(r'api_?key|token|access_token',name,re.I) else value) for name,value in parse_qsl(parsed.query,keep_blank_values=True)]
        return parsed.path+('?' + urlencode(sorted(query)) if query else '')
    def marked(entry,rule):
        for response in record.get('consumerResponses',[]):
            for fault in record.get('faults',[]):
                if fault.get('ruleId')!=rule or fault.get('injected') is not True or fault.get('error') or response.get('faultId')!=str(rule):continue
                same_body=isinstance(response.get('sha256'),str) and re.fullmatch('[0-9a-f]{64}',response['sha256']) and response['sha256']==fault.get('responseSha256')
                if not same_body and not discarded_asset_body(record,response,fault):continue
                if key(response.get('url',''))!=key(fault.get('path','')) or response.get('status')!=fault.get('status'):continue
                status=entry.get('status')
                if status is None:
                    match=re.search(r'status of (\d+)',entry.get('text',''));status=int(match[1]) if match else None
                address=urlsplit(entry.get('url',''));observed=urlsplit(response.get('url',''))
                if address.scheme==observed.scheme and address.netloc==observed.netloc and key(entry.get('url',''))==key(response.get('url','')) and status==response['status'] and abs(response.get('at',0)-entry.get('at',-9999))<=1500:return True
        return False
    permitted=[];rejections=[]
    for item in intentional:
        entry=item.get('entry') or {};kind=item.get('kind');valid=False
        if kind in ['HTTP','resource-console']:valid=item.get('consumer') in record.get('consumerResponses',[]) and marked(entry,item.get('ruleId'))
        elif kind=='injected-websocket-handshake':
            fault=item.get('fault') or {};consumer=item.get('consumer') or {};socket=item.get('consumerSocket') or {};rule=item.get('ruleId');status=fault.get('status')
            match=re.fullmatch(r"WebSocket connection to '([^']+)' failed: Error during WebSocket handshake: Unexpected response code: (\d+)",entry.get('text',''))
            if type(rule) is int and type(status) is int:
                body=json.dumps({'error':'injected owned-loopback WebSocket handshake','ruleId':rule},separators=(',',':')).encode()
                header=f'HTTP/1.1 {status} Injected Fault\r\nContent-Type: application/json\r\nContent-Length: {len(body)}\r\nX-Velvetfin-Test-Fault: {rule}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n'.encode()
                headers=fault.get('responseHeaders') or {};observed=consumer.get('headers') or {}
                valid=bool(match and entry.get('type')=='error' and re.search(r'/node_modules\.%40jellyfin\.sdk\.bundle\.js\?',entry.get('url','')) and fault in record.get('faults',[]) and fault.get('websocket') is True and fault.get('ruleId')==rule and fault.get('injected') is True and not fault.get('error') and fault.get('faultResponseMarker')==str(rule) and headers.get('x-velvetfin-test-fault')==str(rule) and headers.get('content-length')==str(len(body)) and fault.get('responseSha256')==hashlib.sha256(body).hexdigest() and fault.get('wireHeaderSha256')==hashlib.sha256(header).hexdigest() and fault.get('wireResponseSha256')==hashlib.sha256(header+body).hexdigest() and consumer in record.get('consumerResponses',[]) and consumer.get('websocket') is True and consumer.get('faultId')==str(rule) and observed.get('x-velvetfin-test-fault')==str(rule) and observed.get('content-type')=='application/json' and consumer.get('status')==status==int(match[2]) and consumer.get('method')=='GET' and key(consumer.get('url',''))==key(fault.get('path',''))==key(match[1]) and socket in record.get('sockets',[]) and key(socket.get('url',''))==key(fault.get('path','')) and fault.get('at',1e100)<=entry.get('at',0)<=fault.get('respondedAt',0)+3000 and fault.get('at',1e100)<=consumer.get('at',0)<=fault.get('respondedAt',0)+3000)
        elif kind=='injected-response-rejection':
            rejection=item.get('rejection') or {};response=rejection.get('response') or {}
            valid=rejection in (record.get('during') or {}).get('rejections',[]) and abs(rejection.get('at',0)-entry.get('at',-9999))<100 and marked({'url':response.get('url'),'status':response.get('status'),'at':rejection.get('at')},item.get('ruleId')) and response.get('faultId')==str(item.get('ruleId'))
            if valid:rejections.append(rejection)
        elif kind=='own-operation-diagnostic':
            fault=item.get('fault') or {};prefixes={'preferences-read':['[Velvetfin] preferences could not be confirmed and saved; existing server choices were preserved'],'preferences-write':['[Velvetfin] preferences could not be confirmed and saved; existing server choices were preserved'],'items':['[Velvetfin] hidden library unavailable; querying visible libraries until retry','[Velvetfin] library list unavailable; feeds wait until retry'],'views':['[Velvetfin] hidden library unavailable; querying visible libraries until retry','[Velvetfin] library list unavailable; feeds wait until retry'],'genres':['[Velvetfin] browse genre:Fixture Drama']}
            valid=entry.get('type')=='warning' and fault in record.get('faults',[]) and fault.get('injected') is True and not fault.get('error') and re.search(r'/velvetfin/velvetfin\.js(?:\?|$)',entry.get('url','')) and any(entry.get('text','').startswith(prefix) for prefix in prefixes.get(record.get('endpoint'),[])) and fault.get('at',1e100)<=entry.get('at',0)<=fault.get('respondedAt',0)+5000
            valid=valid and any(response.get('faultId')==str(fault.get('ruleId')) and response.get('status')==fault.get('status') and key(response.get('url',''))==key(fault.get('path','')) and isinstance(response.get('sha256'),str) and re.fullmatch('[0-9a-f]{64}',response['sha256']) and response['sha256']==fault.get('responseSha256') for response in record.get('consumerResponses',[]))
            if record.get('endpoint') in ['preferences-read','preferences-write']:
                attempt=item.get('saveAttempt') or {};valid=valid and attempt==record.get('saveAttempt') and isinstance(attempt.get('startedAt'),(int,float)) and attempt['startedAt']<=entry.get('at',0)
        if not valid:errors.append('Intentional endpoint diagnostic lacks independent exact fault correlation')
        else:permitted.append(entry)
    raw_errors=[*record.get('badResponses',[]),*record.get('exceptions',[]),*[entry for entry in record.get('console',[]) if entry.get('type')=='error']]
    if any(entry not in permitted for entry in raw_errors):errors.append('Unmatched raw native endpoint errors remain')
    if any(entry not in rejections for entry in (record.get('during') or {}).get('rejections',[])):errors.append('Unmatched raw endpoint promise rejection remains')
    return errors

def owned_user_views_get(request, path, actor):
    from discovery_evidence import _owned_fault_frames, normal
    address = urlsplit(request['url'])
    mount, _, route = address.path.rpartition('/')
    query = [(name.lower(), normal(value)) for name,value in parse_qsl(address.query, keep_blank_values=True)]
    request_path = address.path + ('?' + address.query if address.query else '')
    return (route == 'UserViews' and request_path == path and query == [('userid', actor)]
            and request['method'] == 'GET' and _owned_fault_frames(request['initiator'], address, mount, {'getJSON', ''}))


def owned_user_views_hold_errors(record, actor):
    from discovery_evidence import native_response
    error = ['Stale-navigation check lacks a held Velvetfin UserViews GET']
    faults = record['faults']
    if not actor or len(faults) != 1:
        return error
    fault = faults[0]
    cleared = record['faultClearedAt']
    destination = urlsplit(record['staleDestination'])
    if (fault.get('requestOwner') != 'velvetfin' or fault['method'] != 'GET'
        or fault['kind'] != 'hold' or fault.get('upstreamStatus') != 200
        or fault.get('delivery') not in ('response-delivered', 'client-closed-before-release')
        or type(fault.get('responseBytes')) is not int or fault['responseBytes'] < 1
        or not re.fullmatch('[a-f0-9]{64}', fault.get('decodedResponseSha256',''))
        or not all(type(value) in (int, float) and math.isfinite(value)
                   for value in (cleared, fault['at'], fault['responseReceivedAt'], fault['releasedByClearAt']))
        or not fault['at'] <= fault['responseReceivedAt'] <= cleared <= fault['releasedByClearAt']
        or destination.fragment != '/mypreferencesmenu' or record['during']['visibleRoots'] != 0):
        return error
    owned = [
        request for request in record['nativeHeldViewsRequests']
        if request.get('requestId') and request.get('loaderId') and request.get('frameId')
        and owned_user_views_get(request, fault['path'], actor)
        and (urlsplit(request['url']).scheme, urlsplit(request['url']).netloc) == (destination.scheme, destination.netloc)
        and any(row.get('requestGuid') and row.get('nativeRequestId') == request['requestId']
                and row['url'] == request['url'] and row['method'] == 'GET' and row['type'] == 'fetch'
                and record['target']['armedAt'] <= row['at'] <= fault['at'] for row in record['requests'])
    ]
    if len(owned) != 1:
        return error
    if fault['delivery'] == 'response-delivered':
        delivered = [
            response for response in record['consumerResponses']
            if response.get('requestId') == owned[0]['requestId'] and response.get('status') == 200
            and response.get('sha256') == fault['decodedResponseSha256']
            and response['at'] >= fault['releasedByClearAt'] and native_response(response)
        ]
        if len(delivered) != 1:
            return ['Held UserViews response lacks exact native delivery evidence']
    return []


def owned_user_views_fault_errors(record):
    if record.get('endpoint') != 'views' or record.get('variant') not in (0, 2, 3):
        return []
    from discovery_evidence import native_response, normal
    try:
        target = record['target']
        actor = normal(record['setup']['bootstrap']['userId'])
        if record['variant'] == 3:
            return owned_user_views_hold_errors(record, actor)
        status = 401 if record['variant'] == 0 else 200
        kind = 'status' if status == 401 else 'malformed'
        faults = record['faults']
        responses = [row for row in record['consumerResponses'] if row.get('faultId')]
        if not actor or not faults or len(responses) != len(faults):
            return ['UserViews fault must reach an exact Velvetfin Fetch response']
        matched = set()
        for fault in faults:
            if (fault.get('requestOwner') != 'velvetfin' or fault.get('method') != 'GET'
                or fault.get('injected') is not True or fault.get('status') != status or fault.get('kind') != kind):
                return ['UserViews fault lacked its exact Velvetfin owner']
            if kind == 'malformed' and fault.get('responseSha256') != hashlib.sha256(b'{"truncated":').hexdigest():
                return ['Malformed UserViews fault lacks its exact truncated response']
            eligible = []
            for response in responses:
                body = response.get('nativeBody') or {}
                guid, native_id = body.get('playwrightRequestGuid'), response.get('requestId')
                rows = [
                    row for row in record['requests']
                    if row.get('requestGuid') == guid and row.get('nativeRequestId') == native_id
                ]
                if not guid or not native_id or not body.get('playwrightResponseGuid') or len(rows) != 1 or response.get('type') != 'Fetch':
                    continue
                row = rows[0]
                if (row['url'] == response['url'] and row['method'] == response['method'] == 'GET'
                    and row['status'] == response['status'] == status
                    and response['faultId'] == str(fault['ruleId']) and response['sha256'] == fault['responseSha256']
                    and response.get('frameId') and body.get('requestFrameId') == body.get('responseFrameId') == response['frameId']
                    and target['armedAt'] <= row['at'] <= fault['at'] <= response['at'] <= record['faultClearedAt']
                    and native_response(response) and owned_user_views_get(response, fault['path'], actor)):
                    eligible.append(native_id)
            if len(eligible) != 1 or eligible[0] in matched:
                return ['UserViews fault must reach an exact Velvetfin Fetch response']
            matched.add(eligible[0])
        return []
    except (AttributeError, KeyError, TypeError, ValueError):
        return ['Malformed native UserViews ownership evidence']


def owned_user_views_recovery_errors(record):
    if record.get('endpoint') != 'views' or record.get('variant') not in (0, 2, 3):
        return []
    from discovery_evidence import finite, native_response, normal
    error = ['Explicit UserViews recovery lacks a completed Velvetfin Fetch on direct Home']
    try:
        recovered = record['recovered']
        actor = normal(record['setup']['bootstrap']['userId'])
        page = urlsplit(recovered['url'])
        cleared = record['faultClearedAt']
        if not actor or normal(recovered['uid']) != actor or page.fragment != '/home?mq=' or not finite(cleared):
            return error
        paths = {fault['path'] for fault in record['faults']}
        for retry in recovered['operationRequests']:
            if (retry.get('type') != 'fetch' or retry['method'] != 'GET' or retry['status'] != 200
                or not finite(retry['at']) or retry['at'] < cleared
                or not retry.get('requestGuid') or not retry.get('nativeRequestId')):
                continue
            address = urlsplit(retry['url'])
            if (address.scheme, address.netloc) != (page.scheme, page.netloc):
                continue
            keys = ('requestGuid', 'nativeRequestId', 'url', 'method', 'type', 'status', 'at')
            rows = [row for row in record['requests'] if row.get('requestGuid') == retry['requestGuid']]
            if len(rows) != 1 or any(rows[0].get(key) != retry[key] for key in keys):
                continue
            responses = [response for response in record['consumerResponses']
                         if response.get('requestId') == retry['nativeRequestId']]
            if len(responses) != 1:
                continue
            response = responses[0]
            body = response.get('nativeBody') or {}
            if (response['url'] != retry['url'] or response['type'] != 'Fetch' or response['status'] != 200
                or response.get('faultId') or body.get('playwrightRequestGuid') != retry['requestGuid']
                or not body.get('playwrightResponseGuid') or not response.get('frameId')
                or body.get('requestFrameId') != response['frameId'] or body.get('responseFrameId') != response['frameId']
                or not native_response(response) or response['at'] < retry['at']
                or not any(owned_user_views_get(response, path, actor) for path in paths)):
                continue
            data = json.loads(base64.b64decode(response['base64'], validate=True))
            if isinstance(data, dict) and isinstance(data.get('Items'), list):
                return []
    except (AttributeError, KeyError, TypeError, ValueError):
        return error
    return error


def case_ids(lane):
    return [f'VF-{number:04}' for number in ([*range(150,206),*range(416,420)] if lane=='endpoint-faults' else range(427,439))]

def record_id(record,lane):
    ids=record.get('behaviorIds') if lane=='endpoint-faults' else [record.get('id')]
    if not isinstance(ids,list) or len(ids)!=1:return None
    return ids[0]

def startup_recovery_proven(record, failures):
    """Bind each actual failed response and the recovered DOM to one native document."""
    from discovery_evidence import native_document_identity, native_response
    try:
        number=lambda value:isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value)
        normalize=lambda value:value.replace('-','').lower() if isinstance(value,str) else ''
        observation=record['observations']['startupRecovery']; samples=observation['failures']; recovered=observation['recovered']; final=recovered['document']
        if observation.get('schema')!='scripted-startup-recovery-observation/v1' or len(failures)!=2 or len(samples)!=2 or recovered.get('captureError') or record.get('nativeFaultCaptureErrors') or record.get('requestIdentityErrors'):return False
        identity=native_document_identity(final['nativeDocument'],final['current'])
        if not identity or not number(recovered.get('receivedAt')) or recovered['receivedAt']<final['nativeDocument']['after']['finishedAt']:return False
        frame,loader,url,origin=identity; roots=final['current']['roots']
        bootstrap=record['nativeSession']; actor=normalize(bootstrap['userId']); server=normalize(bootstrap['serverId']); native_actor=bootstrap['nativeIdentity']; auth=bootstrap['authenticationSource']
        if not actor or not server or auth.get('endpoint')!='Users/AuthenticateByName' or auth.get('status')!=200 or auth.get('userIdField')!='User.Id' or auth.get('serverIdField')!='ServerId' or normalize(native_actor.get('uid'))!=actor or normalize(native_actor.get('userId'))!=actor or normalize(native_actor.get('serverId'))!=server:return False
        if normalize(final['current'].get('userId'))!=actor or not urlsplit(url).fragment.startswith('/home') or len(roots)!=1 or normalize(roots[0].get('owner'))!=actor or roots[0].get('visible') is not True or roots[0].get('hero')!=1 or roots[0].get('errorRows')!=0 or not any(roots[0].get('rows',{}).values()):return False
        finished=[]
        for event,request in failures:
            matching=[sample for sample in samples if sample.get('requestGuid')==event.get('requestGuid') and sample.get('faultId')==str(event.get('id')) and sample.get('url')==event.get('url') and sample.get('status')==503]
            if len(matching)!=1:return False
            sample=matching[0]; doc=sample['document']; snapshot=doc['current']; proof=doc['nativeDocument']
            if sample.get('captureError') or native_document_identity(proof,snapshot)!=identity or normalize(snapshot.get('userId'))!=actor or any(normalize(root.get('owner'))!=actor for root in snapshot['roots']) or not all(number(value) for value in [event['at'],event['completedAt'],sample['observedAt']]) or not origin<=event['at']<=snapshot['at']<=proof['after']['finishedAt']<=sample['observedAt']<=recovered['receivedAt']:return False
            finished.append(proof['after']['finishedAt'])
            protocol=[row for row in record['nativeFaultRequests'] if row.get('requestId')==event.get('nativeRequestId')]
            responses=[row for row in record['nativeFaultResponses'] if row.get('requestId')==event.get('nativeRequestId')]
            if len(protocol)!=1 or len(responses)!=1:return False
            native=responses[0]; body=native.get('nativeBody',{})
            if protocol[0].get('frameId')!=frame or protocol[0].get('loaderId')!=loader or protocol[0].get('url')!=event['url'] or protocol[0].get('method')!='GET' or request.get('nativeRequestId')!=event.get('nativeRequestId') or not native_response(native) or native['at']>snapshot['at'] or native.get('headers',{}).get('x-velvetfin-test-fault')!=str(event['id']) or native.get('url')!=event['url'] or native.get('method')!='GET' or native.get('status')!=503 or native.get('faultId')!=str(event['id']) or native.get('sha256')!=event.get('bodySha256') or native.get('frameId')!=frame or body.get('requestFrameId')!=frame or body.get('responseFrameId')!=frame or body.get('requestLoaderId')!=loader or body.get('loaderId')!=loader:return False
        last=max(event['completedAt'] for event,_ in failures)
        return max(finished)<=final['current']['at'] and last<=final['current']['at']<=last+10000 and recovered['receivedAt']>=final['current']['at'] and any(row.get('method')=='GET' and row.get('status')==200 and (urlsplit(row.get('url','')).scheme,urlsplit(row.get('url','')).netloc)==(urlsplit(url).scheme,urlsplit(url).netloc) and re.search(r'/Velvetfin/Settings$',urlsplit(row.get('url','')).path,re.I) and number(row.get('at')) and last<=row['at']<=final['current']['at'] for row in record['requests'])
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError):return False

def scripted_new_device_visibility_errors(record):
    """Replay the owned preference hold and both live surfaces from raw evidence."""
    from discovery_evidence import native_document_identity,native_response

    def need(condition,message):
        if not condition:raise ValueError(message)

    def norm(value):
        return str(value or '').replace('-','').lower()

    try:
        proof=record['observations']['newDeviceVisibility']
        need(proof['schema']=='scripted-new-device-visibility/v1','unknown evidence schema')
        actor=norm(proof['actor'])
        need(re.fullmatch('[a-f0-9]{32}',actor) and norm(record['nativeSession']['userId'])==actor,
             'authenticated actor differs')
        before,blocked,browse,home=[proof[phase] for phase in ('before','blocked','browse','home')]
        original=urlsplit(before['browser']['url'])
        base,separator,_=original.path.rpartition('/web/')
        need(separator and record['nativeSession']['verified'] is True,'native Web document or authentication missing')

        def endpoint(url,name):
            parsed=urlsplit(url)
            need((parsed.scheme,parsed.netloc,parsed.path)==(original.scheme,original.netloc,base+name)
                 and not parsed.fragment,'authenticated endpoint identity differs')
            args=parse_qsl(parsed.query,keep_blank_values=True)
            need(len(dict(args))==len(args),'duplicate authenticated endpoint query')
            return dict(args)

        def read(row,name):
            args=endpoint(row['url'],name)
            need(row['method']=='GET' and row['status']==200 and norm(row['userId'])==actor
                 and row['startedAt']<=row['finishedAt'] and json_equal(json.loads(row['rawBody']),row['body'])
                 and ('userId' not in args or norm(args['userId'])==actor),'native API read bytes, actor or timing differ')
            return row['body'],args

        identities=[]
        for phase,fragment in [(before,'/home'),(blocked,'/home?mq=latestMovies'),
                               (browse,'/home?mq=latestMovies'),(home,'/home')]:
            browser=phase['browser']
            document=phase['document']
            bracket=document['nativeDocument']
            identity=native_document_identity(bracket,document['current'])
            need(identity and browser['url']==identity[2] and browser['timeOrigin']==identity[3]
                 and norm(browser['actor'])==norm(document['current']['userId'])==actor
                 and browser['initialPreferenceKeys']==[] and browser['homeRoots']==1
                 and urlsplit(browser['url']).fragment==fragment
                 and phase['startedAt']<=bracket['before']['startedAt']<=bracket['after']['finishedAt']<=phase['finishedAt']
                 and bracket['dom'].get('browserFinishedAt',document['current']['at'])<=browser['at'],
                 'fresh native document or visible route differs')
            need(browser['browseKey']==('latestMovies' if '?' in fragment else None),'actual Browse surface differs')
            identities.append((identity[0],identity[1],identity[3]))
        need(len(set(identities))==1,'native document changed during recovery')
        frame,loader,_=identities[0]

        inventory=proof['inventory']
        views,_=read(inventory['views'],'/Users/'+proof['actor']+'/Views')
        settings,_=read(inventory['settings'],'/Velvetfin/Settings')
        preferences,args=read(inventory['preferences'],'/DisplayPreferences/velvetfin')
        persisted,after_args=read(proof['persisted'],'/DisplayPreferences/velvetfin')
        hidden=norm(proof['hiddenLibraryId'])
        need(args==after_args and norm(args.get('userId'))==actor and args.get('client')=='velvetfin'
             and preferences['CustomPrefs']['libsCustom']=='1' and norm(preferences['CustomPrefs']['libsHidden'])==hidden
             and hidden not in {norm(value) for value in settings['defaultHidden']}
             and json_equal(preferences,record['before']) and json_equal(persisted,record['after'])
             and json_equal(preferences,persisted),'saved personal policy or before/after state differs')
        media_types={'movies','tvshows','homevideos','musicvideos','mixed'}
        native_view_ids=[norm(view['Id']) for view in views['Items']]
        parents={norm(view['Id']) for view in views['Items'] if not view.get('CollectionType') or view['CollectionType'] in media_types}
        need(len(set(native_view_ids))==len(native_view_ids) and hidden in parents,'native view inventory differs')
        memberships={}
        for row in inventory['parents']:
            body,args=read(row,'/Items')
            parent=norm(args.get('ParentId'))
            titles={norm(item['Id']):item['Type'] for item in body['Items']}
            need(parent in parents and parent not in memberships and norm(args.get('userId'))==actor
                 and args.get('Recursive')=='true' and args.get('Limit')=='150000'
                 and args.get('EnableTotalRecordCount')=='true' and type(body['TotalRecordCount']) is int
                 and body['TotalRecordCount']==len(body['Items'])==len(titles),'complete native parent membership missing')
            memberships[parent]=titles
        need(set(memberships)==parents,'native parent inventory is incomplete')
        authorized={item:kind for parent,titles in memberships.items() if parent!=hidden for item,kind in titles.items()}
        forbidden=set(memberships[hidden])-authorized.keys()
        need(forbidden and forbidden=={norm(item) for item in record['observations']['forbiddenIds']},
             'hidden-only title membership differs')

        route='/DisplayPreferences/velvetfin'
        loaded_settings=[row for row in record['requests'] if row.get('requestGuid')==proof['settingsGuid']]
        need(len(loaded_settings)==1 and loaded_settings[0]['method']=='GET' and loaded_settings[0]['status']==200
             and loaded_settings[0]['at']<=before['startedAt'],'browser Settings response missing before Browse')
        endpoint(loaded_settings[0]['url'],'/Velvetfin/Settings')
        response=proof['retryResponse']
        request_proof=response['nativeBody']
        guid=request_proof['playwrightRequestGuid']
        holds=[event for event in record['faults'] if event['kind']=='hold']
        failures=[event for event in record['faults'] if event['kind']=='status' and event['status']==503]
        ledger=[row for row in record['requests'] if row.get('requestGuid')==guid]
        need(len(holds)==len(failures)==len(ledger)==1,'owned status and held retry are not unique')
        hold,failed,request=holds[0],failures[0],ledger[0]
        cleared=proof['releasedAt']
        retry_args=endpoint(response['url'],route)
        readback=request['preferenceRead']
        native_requests=record['nativeFaultRequests']
        prior=[row for row in record['nativeFaultResponses'] if row['faultId']==str(failed['id'])]
        failed_native=[row for row in native_requests if row['requestId']==failed['nativeRequestId']]
        pending=[row for row in native_requests if row['requestId']==response['requestId']]
        need(len(prior)==len(failed_native)==len(pending)==1 and native_response(prior[0])
             and prior[0]['status']==503 and prior[0]['sha256']==failed['bodySha256']
             and prior[0]['requestId']==failed_native[0]['requestId']
             and prior[0]['requestTimestamp']==failed_native[0]['requestTimestamp']
             and failed_native[0]['url']==response['url'] and failed_native[0]['frameId']==frame and failed_native[0]['loaderId']==loader
             and prior[0]['url']==response['url'] and prior[0]['frameId']==frame and prior[0]['loaderId']==loader
             and prior[0]['nativeBody']['responseTimestamp']<=pending[0]['requestTimestamp']==response['requestTimestamp']
             and pending[0]['url']==response['url'] and pending[0]['frameId']==frame and pending[0]['loaderId']==loader,
             'native 503 and held retry ordering differ')
        need(hold['requestGuid']==guid and failed['requestGuid']!=guid and norm(hold['requestedUserId'])==actor
             and hold['responseStatus']==response['status']==request['status']==200
             and hold['url']==failed['url']==response['url']==request['url']
             and set(retry_args)=={'userId','client'} and norm(retry_args['userId'])==actor and retry_args['client']=='velvetfin'
             and request['method']==response['method']=='GET' and native_response(response)
             and response['requestId']==request.get('nativeRequestId') and response['loaderId']==loader
             and response['frameId']==request_proof['requestFrameId']==request_proof['responseFrameId']==frame
             and json_equal(json.loads(base64.b64decode(response['base64'])),preferences)
             and readback['readable'] is True and readback['pending'] is False and readback['url']==response['url']
             and failed['respondedAt']<=hold['at']<=hold['responseReceivedAt']<=before['startedAt']
             and failed['completedAt']<=before['startedAt']
             <=before['finishedAt']<=blocked['startedAt']<=blocked['finishedAt']<=cleared
             <=hold['deliveredAt']<=browse['startedAt'] and cleared<=response['at']<=request_proof['finishedAt']
             <=browse['startedAt']<=browse['finishedAt']<=home['startedAt']<=home['finishedAt']
             <=proof['persisted']['startedAt'],'retry bytes, ownership or hold chronology differ')
        other_successes=[row for row in record['requests'] if row.get('method')=='GET'
                         and row.get('status')==200 and urlsplit(row['url']).path==base+route
                         and row.get('requestGuid')!=guid]
        responses=proof['otherPreferenceResponses']
        need(len(other_successes)==len(responses)
             and {row['nativeRequestId'] for row in other_successes}=={row['requestId'] for row in responses}
             and all(native_response(row) and row['at']>=cleared for row in responses),
             'another preference response could establish visibility before the held retry')

        prior_insertions=[]
        for phase in (before,blocked,browse,home):
            browser=phase['browser']
            insertions=browser['insertions']
            need(json_equal(insertions[:len(prior_insertions)],prior_insertions)
                 and all(norm(item['id']) in authorized for item in browser['items']+insertions),
                 'media publication trace changed or an unauthorized title appeared')
            prior_insertions=insertions
        def trusted(pointer,surface,address,first,last,card=None):
            return (pointer['isTrusted'] is True and pointer['pointerType']=='mouse' and pointer['surface']==surface
                    and pointer['url']==address and first<=pointer['at']<=last
                    and (card is None or norm(pointer['id'])==card))
        blocked_browser=blocked['browser']
        need(before['finishedAt']<=blocked['inputStartedAt']<=blocked['startedAt']
             and before['browser']['at']<=blocked['pointerStartedAt']<=blocked_browser['at']
             and blocked_browser['activePreviews']==[] and
             any(trusted(pointer,'browse',blocked_browser['url'],blocked['pointerStartedAt'],blocked_browser['at'])
                 for pointer in blocked_browser['pointers']),'trusted pointer input in blocked Browse missing')
        for phase,surface,kind,first in [(browse,'browse','Movie',hold['deliveredAt']),
                                          (home,'home','Series',browse['finishedAt'])]:
            browser=phase['browser']
            card=norm(phase['cardId'])
            need(authorized.get(card)==kind and
                 any(item['surface']==surface and norm(item['id'])==card for item in browser['items']) and
                 any(item['surface']=='hover' and norm(item['id'])==card for item in browser['items']) and
                 card in {norm(item) for item in browser['activePreviews']} and
                 first<=phase['inputStartedAt']<=phase['startedAt'] and
                 blocked_browser['at']<=phase['pointerStartedAt']<=browser['at'] and
                 any(trusted(pointer,surface,browser['url'],phase['pointerStartedAt'],browser['at'],card) for pointer in browser['pointers']),
                 'independently visible card or its actual mouse preview missing')
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError) as error:
        return ['Live new-device Browse and hover are unproven: '+str(error)]
    return []


def scripted_restart_proofs(journey):
    restart=(journey.get('server') or {}).get('restartAvailability') or {}
    http=restart.get('proofs',[])
    sockets=restart.get('socketProofs',[])
    if any(not isinstance(ledger,list) or any(not isinstance(proof,dict) for proof in ledger) for ledger in (http,sockets)):
        raise ValueError('Owned restart proof ledgers must contain actual proof records')
    return restart,http,sockets

def scripted_state_errors(record,run_dir=None,expected_dll=None):
    """Recompute scenario outcomes from retained data; assertion labels are not proof.

    Missing producer observations are deliberately gaps, including revocation:
    no unmarked401/403 or native cancellation exception is approved here.
    """
    errors=[];name=record.get('name');o=record.get('observations') or {}
    def need(condition,message):
        if not condition:errors.append('Scripted '+str(name)+': '+message)
    def number(value):return isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value)
    def ids(value):return isinstance(value,list) and all(isinstance(item,str) and item for item in value)
    def route(address,ending):return re.search(ending+r'$',urlsplit(address).path) is not None
    def prefs(value):return value.get('CustomPrefs') if isinstance(value,dict) and isinstance(value.get('CustomPrefs'),dict) else None
    def normalize(value):return str(value).replace('-','').lower()
    try:
        dom=o.get('finalDom') or {};requests=record.get('requests',[]);faults=record.get('faults',[])
        if not isinstance(requests,list) or not all(isinstance(row,dict) for row in requests):return ['Scripted raw request records malformed']
        if not isinstance(faults,list) or not all(isinstance(row,dict) for row in faults):return ['Scripted actual fault records missing or malformed']
        address=urlsplit(dom.get('url',''));origin=(address.scheme,address.netloc)
        need(address.scheme in ['http','https'] and address.hostname in ['127.0.0.1','localhost','::1'] and not address.username and not address.password,'actual final loopback DOM URL missing')
        if name not in ['abandoned-request','expired-token']:
            need(type(dom.get('roots')) is type(dom.get('heroes')) is int and dom['roots']==dom['heroes']==1 and type(dom.get('loadedCards')) is int and dom['loadedCards']>0 and type(dom.get('cards')) is int and dom['cards']>=dom['loadedCards'] and address.fragment.startswith('/home'),'actual recovered single home/hero/cards missing')
        before,after=prefs(record.get('before')),prefs(record.get('after'))
        need(before is not None,'actual before CustomPrefs missing')
        if name!='expired-token':
            need(after is not None,'actual after CustomPrefs missing')
            allowed={'hero'} if name=='preference-write-retry' else {'hero','rowsOff'} if name=='overlapping-saves' else set()
            if before is not None and after is not None:need(all(before.get(key)==after.get(key) for key in set(before)|set(after) if key not in allowed),'an unrelated persisted preference changed')
        matched=[]
        for event in faults:
            guid=event.get('requestGuid');actual=[row for row in requests if row.get('requestGuid')==guid] if isinstance(guid,str) and guid else []
            need(len(actual)==1,'fault lacks one unique actual browser requestGUID')
            if len(actual)!=1:continue
            request=actual[0];url=urlsplit(event.get('url',''))
            valid=request.get('url')==event.get('url') and request.get('method')==event.get('method') and (url.scheme,url.netloc)==origin and event.get('path')==url.path+('?' + url.query if url.query else '') and number(event.get('at')) and number(request.get('at')) and 0<=event['at']-request['at']<=1500 and number(event.get('completedAt')) and event['completedAt']>=event['at'] and not event.get('error') and not event.get('requestIdentityError')
            if event.get('nativeRequestId') is not None:valid=valid and event['nativeRequestId']==request.get('nativeRequestId')
            need(valid,'fault identity, origin or completion chronology differs from the actual request')
            if valid:matched.append((event,request))
        need(len({event.get('requestGuid') for event,_ in matched})==len(matched),'fault deliveries reused one request identity')
        def status_body(event):
            body=b'{"error":"injected rig fault"}';digest=hashlib.sha256(body).hexdigest()
            responses=[row for row in record.get('faultResponses',[]) if isinstance(row,dict) and row.get('requestGuid')==event.get('requestGuid') and row.get('faultId')==str(event.get('id')) and row.get('url')==event.get('url') and row.get('method')==event.get('method') and row.get('status')==event.get('status')==503 and row.get('sha256')==event.get('bodySha256')==digest and row.get('bytes')==len(body) and number(row.get('at')) and event['at']<=row['at']<=event['completedAt']+1500 and not row.get('bodyError')]
            return len(responses)==1 and injected_diagnostic(record,{'url':event['url'],'status':503,'at':event['at']})
        for event,_ in matched:
            if event.get('kind')=='status':need(status_body(event),'marked response body lacks one exact actual requestGUID join')
        def events(kind,ending,method='GET'):
            return [(event,request) for event,request in matched if event.get('kind')==kind and event.get('method')==method and route(event['url'],ending)]
        def marked(ending,method='GET'):
            # The exact frozen Faults status implementation sends these bytes.
            return [(event,request) for event,request in events('status',ending,method) if request.get('status')==503 and status_body(event)]
        def successful(ending,method='GET'):
            return [row for row in requests if row.get('method')==method and row.get('status') in [200,204] and route(row.get('url',''),ending) and (urlsplit(row['url']).scheme,urlsplit(row['url']).netloc)==origin and number(row.get('at'))]
        if name=='startup-settings':
            failures=marked(r'/Velvetfin/Settings');need(len(failures)==2,'exact two marked actual settings503 responses missing')
            need(startup_recovery_proven(record,failures),'same native frame/loader, original responses and timed recovered DOM are not proven')
        elif name=='new-device-preferences':
            failures=marked(r'/DisplayPreferences/(?:velvetfin|marquee)');need(bool(failures),'actual failed fresh-device preference GET missing')
            forbidden,visible,final=o.get('forbiddenIds'),o.get('failClosedIds'),o.get('finalItemIds')
            need(before is not None and before.get('libsCustom')=='1' and bool(before.get('libsHidden')),'persisted personal hidden-library precondition missing')
            need(ids(forbidden) and bool(forbidden) and ids(visible) and ids(final) and bool(final) and not ({normalize(item) for item in forbidden}&{normalize(item) for item in (visible or [])+(final or [])}),'before/after recovery item IDs do not prove hidden content stayed excluded')
            need(not any(row.get('method')=='POST' and route(row.get('url',''),r'/DisplayPreferences/velvetfin') for row in requests),'failed fresh-device read dispatched a preference write')
            if 'newDeviceVisibility' in o:
                errors.extend(scripted_new_device_visibility_errors(record))
            else:
                cleared=o.get('preferenceFaultClearedAt');need(number(cleared) and bool(failures) and cleared>=max(event['completedAt'] for event,_ in failures) and any(row['at']>=cleared for row in successful(r'/DisplayPreferences/velvetfin')),'actual fault-clear time and subsequent readable preference GET missing')
        elif name=='preference-write-retry':
            failures=marked(r'/DisplayPreferences/velvetfin','POST');writes=successful(r'/DisplayPreferences/velvetfin','POST')
            need(len(failures)==1 and len(writes)==1 and writes[0]['url']==failures[0][0]['url'] and writes[0]['at']>=failures[0][0]['completedAt'],'one marked failed write and later exact successful retry missing')
            read=o.get('failedWriteRead') or {};state=prefs(read.get('body'))
            started,finished=read.get('startedAt'),read.get('finishedAt')
            reads=[row for row in requests if row.get('method')=='GET' and row.get('url')==read.get('url')
                   and number(row.get('at')) and started<=row['at']<=finished] if number(started) and number(finished) else []
            need(len(failures)==1 and len(writes)==1 and len(reads)==1 and read.get('method')=='GET'
                 and read.get('url')==writes[0]['url'] and read.get('status')==reads[0].get('status')==200
                 and isinstance(read.get('requestGuid'),str) and read['requestGuid'] and read['requestGuid']==reads[0].get('requestGuid')
                 and failures[0][0]['completedAt']<=started<=finished<=writes[0]['at'] and state is not None and state==before,
                 'exact intermediate server read proving the failed write preserved choices is missing')
            need(after is not None and after.get('hero')=='random','successful retry did not persist the requested hero choice')
            need(len(writes)==1 and prefs(json.loads(writes[0].get('body','null'))) is not None and json.loads(writes[0]['body'])['CustomPrefs'].get('hero')=='random','actual retry POST body missing the requested choice')
        elif name=='overlapping-saves':
            delayed=events('reorder',r'/DisplayPreferences/velvetfin','POST');writes=o.get('writes');actual=successful(r'/DisplayPreferences/velvetfin','POST')
            need(isinstance(writes,list) and len(writes)==len(actual)==2 and all(row in requests for row in writes),'both successful overlapping POST records must be actual browser requests')
            need(len(delayed)==1 and delayed[0][0].get('responseStatus') in [200,204] and number(delayed[0][0].get('responseReceivedAt')) and number(delayed[0][0].get('deliveredAt')) and delayed[0][0]['responseReceivedAt']<=delayed[0][0]['deliveredAt'] and len(actual)==2 and sorted(actual,key=lambda row:row['at'])[0].get('requestGuid')==delayed[0][1].get('requestGuid') and sorted(actual,key=lambda row:row['at'])[1]['at']>=delayed[0][0]['deliveredAt'],'second save preceded the actual first response delivery or delivery proof is missing')
            bodies=[prefs(json.loads(row.get('body','null'))) for row in sorted(actual,key=lambda row:row['at'])]
            need(len(bodies)==2 and all(body is not None for body in bodies) and bodies[0].get('hero')=='latest' and bodies[1].get('hero')=='latest' and bodies[1].get('rowsOff')=='gems' and after is not None and after.get('hero')=='latest' and after.get('rowsOff')=='gems','actual serialized saves/server state lost a requested change')
        elif name=='account-switch-pending':
            first,second=o.get('firstUser'),o.get('secondUser');switched=o.get('switchedAt');held=events('hold',r'/(?:UserItems/Resume|Shows/NextUp)')+[pair for pair in events('hold',r'/Velvetfin/HomeReads(?:\?|$)','POST') if is_home_reads_op(pair[1],'UserItems/Resume','40')]
            need(isinstance(first,str) and first and isinstance(second,str) and second and normalize(first)!=normalize(second) and number(switched),'actual distinct account switch identities/time missing')

            def retired_document(event,request):
                from discovery_evidence import native_document_identity
                proof=o.get('nativeHeldDisplacement') or {}
                documents=o.get('heldDocuments') or {}
                holding,replacement=[documents.get(key,{}) for key in ('holding','replacement')]
                source,native_replacement=[native_document_identity(value.get('nativeDocument',{}),value.get('current',{}))
                                           for value in (holding,replacement)]
                if not source or not native_replacement or not proof:
                    return False
                native=[row for row in o.get('nativeHeldRequests',[]) if row.get('requestId')==proof.get('nativeRequestId')]
                return (len(native)==1 and request.get('status') is None and
                        proof.get('requestGuid')==request['requestGuid'] and proof.get('type')=='Fetch' and
                        proof['nativeRequestId']==request.get('nativeRequestId')==event.get('nativeRequestId') and
                        proof.get('frameId')==native[0]['frameId']==source[0]==native_replacement[0] and
                        proof.get('loaderId')==native[0]['loaderId']==source[1] and source[1]!=native_replacement[1] and
                        bool(proof.get('replacementLoaderId')) and proof['replacementLoaderId']!=source[1] and
                        native[0]['url']==request['url'] and native[0]['method']==request.get('method') and (native[0]['method']=='GET' or is_home_reads_op(request,'UserItems/Resume','40')) and
                        normalize(holding['current'].get('userId'))==normalize(first) and
                        normalize(replacement['current'].get('userId'))==normalize(second) and
                        event['responseReceivedAt']<=holding['nativeDocument']['before']['startedAt']<=switched and
                        switched<=replacement['nativeDocument']['before']['startedAt']
                        <=replacement['nativeDocument']['after']['finishedAt']<=event['deliveredAt'])

            released=[request for event,request in held if number(switched) and event.get('responseStatus')==200
                      and normalize(event.get('requestedUserId'))==normalize(first) and number(event.get('responseReceivedAt'))
                      and number(event.get('deliveredAt')) and event['responseReceivedAt']<=switched<=event['deliveredAt']
                      and (request.get('status')==200 or retired_document(event,request))]
            need(bool(released),'real old-account response release or exact native document retirement missing')
            if 'heldVelvetfinRequestGuid' in o:
                need(len(released)==1 and released[0].get('requestGuid')==o['heldVelvetfinRequestGuid']
                     and released[0].get('type')=='fetch'
                     and (route(released[0]['url'],r'/UserItems/Resume') and dict(parse_qsl(urlsplit(released[0]['url']).query)).get('Limit')=='40'
                          or is_home_reads_op(released[0],'UserItems/Resume','40'))
                     and '/velvetfin/velvetfin.js' in released[0].get('initiatorStack',''),'held release is not the old Velvetfin Resume fetch')
            allowed=o.get('allowedItemIds');checks=o.get('accountChecks',[]);snapshots=[check.get('actual',{}) for check in checks if isinstance(check,dict) and check.get('id')=='current-account-home']
            need(ids(allowed) and bool(allowed),'server-authorized item set was not retained')
            latest=max((event['deliveredAt'] for event,_ in held if number(event.get('deliveredAt'))),default=math.inf)
            recent=[actual for actual in snapshots if number((actual.get('snapshot') or {}).get('at')) and actual['snapshot']['at']>=latest]
            need(bool(recent),'actual current-account row read after held response delivery missing')
            for actual in recent:
                snapshot=actual['snapshot'];roots=[row for row in snapshot.get('roots',[]) if row.get('visible')];truth=actual.get('truth') or {}
                need(any(normalize(urlsplit(row['url']).path.split('/')[-1])==normalize(second) and row['at']>=switched and row['at']<=snapshot['at'] for row in successful(r'/Users/[^/]+')),'new account lacks its actual successful current-user GET before the post-delivery DOM read')
                need(normalize(actual.get('userId'))==normalize(second)==normalize(snapshot.get('userId')) and len(roots)==1 and normalize(roots[0].get('owner'))==normalize(second),'post-delivery DOM belongs to another account')
                need(all(ids(truth.get(row)) for row in ['mylist','rewatch','continue']),'actual current-account membership sets missing')
                for root in roots:
                    for row,values in root.get('rows',{}).items():need(ids(values) and ids(allowed) and all(normalize(item) in {normalize(value) for value in allowed} and (row not in ['mylist','rewatch','continue'] or normalize(item) in {normalize(value) for value in truth.get(row,[])}) for item in values),'post-delivery DOM contains inaccessible or wrong-row account data')
            # Each person's unchanged server record needs its own real read pair.
            # The current account's after-read cannot stand in for the old account.
            pairs=o.get('actualServerPrefsByUser')
            need(isinstance(pairs,dict) and len(pairs)==2 and {normalize(key) for key in pairs}=={normalize(first),normalize(second)},'both actual account preference read pairs are missing or ambiguous')
            if isinstance(pairs,dict):
                earliest=min((event['at'] for event,_ in held if number(event.get('at'))),default=-math.inf)
                for uid in [first,second]:
                    found=[pair for key,pair in pairs.items() if normalize(key)==normalize(uid)]
                    if len(found)!=1 or not isinstance(found[0],dict):continue
                    pair=found[0];need(normalize(pair.get('userId'))==normalize(uid),'preference pair belongs to another account')
                    for phase in ['before','after']:
                        read=pair.get(phase+'Read') or {};body=pair.get(phase+'Prefs');read_url=urlsplit(read.get('url',''));query=parse_qsl(read_url.query,keep_blank_values=True)
                        need(normalize(read.get('userId'))==normalize(uid) and read.get('method')=='GET' and type(read.get('status')) is int and read['status']==200 and (read_url.scheme,read_url.netloc)==origin and not read_url.username and not read_url.password and not read_url.fragment and route(read.get('url',''),r'/DisplayPreferences/velvetfin') and len(query)==2 and dict(query)=={'userId':uid,'client':'velvetfin'},'actual per-account preference GET identity/status/URL differs')
                        need(isinstance(read.get('rawBody'),str) and json_equal(json.loads(read['rawBody']),read.get('body')) and json_equal(read.get('body'),body) and prefs(body) is not None,'per-account preference bytes/body aliases are missing or differ')
                        started,finished=read.get('startedAt'),read.get('finishedAt')
                        need(number(started) and number(finished) and started<=finished,'actual per-account preference read interval missing')
                        if number(started) and number(finished):
                            if phase=='before':
                                limit=earliest if normalize(uid)==normalize(first) else switched
                                need(number(limit) and finished<=limit and any(normalize(urlsplit(row['url']).path.split('/')[-1])==normalize(uid) and row['at']<=started for row in successful(r'/Users/[^/]+')),'account preference baseline was not read for the native person before the pending response delivery')
                            else:need(started>=latest,'account preference after-read preceded actual held-response delivery')
                    need(json_equal(prefs(pair.get('beforePrefs')),prefs(pair.get('afterPrefs'))) and prefs(pair.get('beforePrefs')) is not None,'pending old-account response changed saved preferences for an account')
                    if normalize(uid)==normalize(first):need(json_equal(pair.get('beforePrefs'),record.get('before')) and json_equal(pair.get('afterPrefs'),record.get('after')),'shared before/after preferences were relabelled as another person')
        elif name in ['slow-images','all-requests-slow']:
            delayed=events('delay',r'/Images/.*') if name=='slow-images' else [(event,request) for event,request in matched if event.get('kind')=='delay']
            intervals=[event.get('delayElapsedMs',event['completedAt']-event['at']) for event,_ in delayed]
            need(bool(delayed) and all(event.get('plannedDelayMs')==3000 for event,_ in delayed) and all(number(interval) and interval>=3000 for interval in intervals),'actual three-second matching request delay missing')
            if name=='slow-images':need(isinstance(o.get('advancedFrom'),str) and bool(o['advancedFrom']) and isinstance(o.get('advancedTo'),str) and bool(o['advancedTo']) and o['advancedFrom']!=o['advancedTo'],'actual hero did not advance while images were delayed')
            else:need(number(o.get('realElapsedMs')) and o['realElapsedMs']>=3000,'actual delayed navigation interval missing')
        elif name=='offline-twenty-seconds':
            window=o.get('offlineWindow') or {};entry={'type':'error','url':window.get('url'),'text':'Failed to load resource: net::ERR_INTERNET_DISCONNECTED','at':(window.get('start',0)+1) if number(window.get('start')) else 0}
            failed=[row for row in record.get('failedRequests',[]) if row.get('url')==window.get('url')]
            need(any(offline_diagnostic(record,{**entry,'at':row.get('at')}) for row in failed),'actual twenty-second authenticated offline failure and recovered probe missing')
        elif name=='abandoned-request':
            abandoned=events('never',r'/Items')+[pair for pair in events('never',r'/Velvetfin/HomeReads(?:\?|$)','POST') if is_home_reads_op(pair[1],'Items')]
            need(len(abandoned)==1,'one uniquely identified unanswered real Items request missing')
            need(o.get('destination')==dom.get('url') and address.fragment.startswith('/mypreferencesmenu') and type(dom.get('roots')) is type(dom.get('heroes')) is int and dom['roots']==dom['heroes']==0,'abandoned request revived the home or actual destination DOM missing')
            proof=o.get('abandonedRequest') or {};need(len(abandoned)==1 and proof.get('requestGuid')==abandoned[0][1].get('requestGuid') and number(proof.get('pendingObservedAt')) and number(proof.get('navigatedAt')) and number(proof.get('clearedAt')) and number(proof.get('observedAt')) and abandoned[0][0]['at']<=proof['pendingObservedAt']<proof['navigatedAt']<=proof['clearedAt']<=proof['observedAt']-600,'pending request, clear and post-clear DOM chronology not retained')
        elif name=='established-websocket-drop':
            dropped=o.get('dropped') or {};at=dropped.get('at');connections=dropped.get('connections');sockets=record.get('sockets',[])
            need(number(at) and isinstance(connections,list) and bool(connections) and dropped.get('count')==len(connections) and all(row in dropped.get('events',[]) and row.get('kind')=='drop-established-websocket' and number(row.get('establishedAt')) and row['establishedAt']<at and number(row.get('lastBackendDataAt')) and row['establishedAt']<=row['lastBackendDataAt']<=at and type(row.get('backendBytes')) is int and row['backendBytes']>0 for row in connections),'actual established socket/drop bytes and chronology missing')
            tokenized=lambda row:any(re.fullmatch(r'api_?key|token|access_token',key,re.I) and value for key,value in parse_qsl(urlsplit(row.get('url','')).query))
            need(any(number(row.get('createdAt')) and number(row.get('closedAt')) and row['createdAt']<at<=row['closedAt'] and row.get('receivedFrames',0)>0 and tokenized(row) for row in sockets) if number(at) else False,'old authenticated socket closure missing')
            need(any(number(row.get('createdAt')) and at<=row['createdAt']<=at+45000 and not row.get('closedAt') and not row.get('errors') and row.get('receivedFrames',0)>0 and 'KeepAlive' in row.get('messageTypes',[]) and tokenized(row) for row in sockets) if number(at) else False,'new authenticated socket did not receive a real recovery frame')
            need(o.get('sockets')==sockets,'recovery socket observation differs from the raw socket ledger')
            handshakes=record.get('bootstrapHandshakes',[])
            used_handshakes=set()
            opened_sockets=[]
            for socket in sockets:
                target=urlsplit(socket.get('url',''));need(target.scheme==('wss' if address.scheme=='https' else 'ws') and target.hostname==address.hostname and target.port==address.port,'socket belongs to another actual origin')
                if socket.get('receivedFrames',0)>0 and number(socket.get('createdAt')):
                    closed=socket.get('closedAt')
                    joins=[i for i,row in enumerate(handshakes)
                           if row.get('url')==socket.get('url') and row.get('status')==101 and number(row.get('at'))
                           and socket['createdAt']<=row['at']<=socket['createdAt']+1500
                           and (closed is None or number(closed) and row['at']<=closed)]
                    distinct=len(joins)==1 and joins[0] not in used_handshakes
                    need(distinct,'received socket frames lack one distinct actual successful native101 handshake')
                    if distinct:
                        index=joins[0]
                        used_handshakes.add(index)
                        relative_path=target.path+('?' + target.query if target.query else '')
                        opened_sockets.append((socket,relative_path,handshakes[index]['at']))
            if number(at) and isinstance(connections,list):
                used_drops=set()
                for connection in connections:
                    established=connection.get('establishedAt')
                    # The proxy can receive the upstream upgrade before the browser's creation event is delivered.
                    matches=[i for i,(socket,path,opened) in enumerate(opened_sockets)
                             if path==connection.get('path') and tokenized(socket) and number(established)
                             and socket['createdAt']<at and number(socket.get('closedAt'))
                             and established<=opened<=at<=socket['closedAt']]
                    distinct=len(matches)==1 and matches[0] not in used_drops
                    need(distinct,'actual proxy drop does not join the old browser socket')
                    if distinct:used_drops.add(matches[0])
        elif name=='server-restart':
            journey=o.get('journey') or {};restart,http,sockets=scripted_restart_proofs(journey)
            need(journey.get('journey')=='J-24' and journey.get('status')=='pass' and bool(http or sockets),'actual owned restart journey and control proofs missing')
            if http or sockets:
                from availability_evidence import digest,errors as availability_errors,transport_errors
                from websocket_evidence import errors as socket_errors
                context=run_dir is not None and digest(expected_dll)
                need(context,'owned restart lacks exact run/DLL context')
                if context:
                    for proof in http+sockets:
                        need((proof.get('controlRequest') or {}).get('action')=='restart'
                             and json_equal((journey.get('server') or {}).get('restart'),proof.get('controlResponse'))
                             and all(json_equal(restart.get(key),proof.get(key)) for key in ('controlRequest','controlResponse','controlArtifacts')),
                             'journey actual restart request, reply or archive differs from its control proof')
                    need(json_equal(restart.get('faults'),[proof.get('response') for proof in http]),'original restart HTTP outage ledger differs')
                    for proof in http:
                        issues=availability_errors(proof,run_dir,expected_dll)+transport_errors(proof,record)
                        errors.extend('Scripted server-restart: '+issue for issue in issues)
                    for proof in sockets:
                        need(json_equal(restart.get('socketLedger'),proof.get('handshakes')),'original native restart handshake ledger differs')
                        issues=socket_errors(proof,run_dir,expected_dll,record.get('nativeSession') or {},record)
                        errors.extend('Scripted server-restart: '+issue for issue in issues)
        elif name=='expired-token':
            need(all(type(dom.get(key)) is int and dom[key]==0 for key in ['roots','heroes','customize']) and address.fragment.startswith('/login') and o.get('loggedOut')==dom,'actual signed-out DOM must contain no home/customize')
            need(token_revocation_proven(record),'actual owned-token revocation, original unauthorized browser response and signed-out DOM are not proven')
        else:need(False,'unknown typed scenario')
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError) as error:errors.append('Scripted '+str(name)+': malformed or incomplete typed observations ('+str(error)+')')
    return errors

def unreadable_preference_errors(record):
    if record.get('endpoint')!='preferences-read' or record.get('variant') not in [0,1,2]:return []
    try:
        number=lambda value:isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value)
        proof=record['unreadablePreferenceProof'];attempt=record['saveAttempt'];armed=record['target']['armedAt'];cleared=record['faultClearedAt']
        start,end=proof['startedAt'],proof['settledAt'];rule=proof['faultRuleId']
        if not all(number(value) for value in [armed,start,end,cleared]) or not armed<=start<=end<=cleared or attempt.get('startedAt')!=start or attempt.get('settledAt')!=end:raise ValueError('save interval')
        faults=proof['faults']
        if not isinstance(faults,list) or not faults or any(fault not in record['faults'] or fault.get('ruleId')!=rule or fault.get('injected') is not True or fault.get('method')!='GET' or not re.search(r'/DisplayPreferences/velvetfin(?:\?|$)',fault.get('path',''),re.I) or not start<=fault.get('at',-1)<=end for fault in faults):raise ValueError('faulted save read')
        if not any(request.get('method')=='GET' and urlsplit(request.get('url','')).path==urlsplit(fault['path']).path and number(request.get('at')) and 0<=fault['at']-request['at']<=1500 for fault in faults for request in record['requests']):raise ValueError('native faulted read')
        writes=[request for request in record['requests'] if request.get('method')=='POST' and re.search(r'/DisplayPreferences/(?:velvetfin|marquee)(?:\?|$)',request.get('url',''),re.I) and armed<=request.get('at',-1)<=end]
        if writes or proof.get('writes')!=[]:raise ValueError('preference write')
    except (KeyError,TypeError,ValueError,AttributeError):return ['Unreadable preference save lacks a settled, faulted read with no preference POST']
    return []

def preference_read_recovery_errors(record,*,replay_root=None):
    """Replay the three preference-read faults against same-document native observations."""
    if record.get('endpoint')!='preferences-read' or record.get('variant') not in (0,1,2):return []
    try:
        from discovery_evidence import native_document_identity, native_response, _resolved_initiator
        def need(value,message):
            if not value:raise ValueError(message)
        def normalize(value):return str(value or '').replace('-','').lower()
        def finite(value):return type(value) in (int,float) and math.isfinite(value)
        scenario=record['preferenceScenario'];need(scenario.get('kind')=='same-document-retry' and scenario.get('variant')==record['variant'],'selected same-document scenario missing; native reauthentication alternative remains unqualified')
        actor=record['setup']['bootstrap']['userId'];need(isinstance(actor,str) and actor,'actor')
        before=record['preferenceBeforeClear'];after=record['preferenceAfterClear'];baseline=record['preferenceBaseline'];cleared=record['faultClearedAt']
        first=native_document_identity(before['nativeDocument'],before['current']);last=native_document_identity(after['nativeDocument'],after['current']);base=native_document_identity(baseline['nativeDocument'],baseline['current'])
        need(first and first==last and base and finite(cleared),'native document identity')
        need(before['nativeDocument']['after']['finishedAt']<=cleared<=after['nativeDocument']['before']['startedAt'],'clear chronology')
        frame,loader,document_url,origin=first;need(normalize(before['current']['userId'])==normalize(actor)==normalize(after['current']['userId'])==normalize(baseline['current']['userId']),'native actor')
        roots=[row for row in baseline['current']['roots'] if row.get('visible')];current=[row for row in after['current']['roots'] if row.get('visible')]
        need(len(roots)==len(current)==1 and isinstance(roots[0].get('rows'),dict) and isinstance(current[0].get('rows'),dict),'baseline/current Home roots')
        expected=sorted(key for key,ids in roots[0]['rows'].items() if isinstance(ids,list) and ids)
        need(expected and sorted(record['preferenceExpectedRows'])==expected and current[0].get('hero')==1 and current[0].get('errorRows')==0,'same-document Home recovery')
        allowed={normalize(value) for value in record['authorizedIds']};need(bool(allowed),'authorization set')
        need(all(normalize(value) in allowed for values in current[0]['rows'].values() for value in values),'recovered forbidden item')
        full=record['preferenceFullRequests'];need(isinstance(full,list) and bool(full) and isinstance(record['requests'],list) and len(full)>=len(record['requests']) and full[-len(record['requests']):]==record['requests'],'complete browser request ledger')
        for row in full:
            parsed=urlsplit(row['url']);query=parse_qsl(parsed.query,keep_blank_values=True);uids=[value for key,value in query if key.lower()=='userid'];path_actor=re.search(r'/Users/([0-9a-fA-F-]{32,36})(?:/|$)',parsed.path)
            need(not path_actor or normalize(path_actor.group(1))==normalize(actor),'browser user path targets a different actor')
            need(len(uids)<=1 and all(normalize(uid)==normalize(actor) for uid in uids),'browser request targets a different actor')
            need(not (row.get('method')=='POST' and re.search(r'/DisplayPreferences/',parsed.path,re.I)),'browser preference POST anywhere in case')
        reads=record['preferenceReads'];need(isinstance(reads,list) and bool(reads),'independent raw API reads')
        read_origin=None
        for row in reads:
            raw=row['rawBody'];need(isinstance(raw,str) and hashlib.sha256(raw.encode('utf-8')).hexdigest()==row['rawBodySha256'] and json_equal(json.loads(raw),row['body']) and row['status']==200 and row['method']=='GET' and finite(row['startedAt']) and finite(row['finishedAt']) and row['startedAt']<=row['finishedAt'],'raw API read bytes/status/time aliases')
            parsed=urlsplit(row['url']);need(parsed.hostname in ('127.0.0.1','localhost','::1') and not parsed.username and not parsed.password and not parsed.fragment,'raw API origin')
            origin_key=(parsed.scheme,parsed.netloc)
            if read_origin is None:read_origin=origin_key
            need(origin_key==read_origin,'independent API reads changed origin')
            if row['phase']!='admin-config':
                need(normalize(row['userId'])==normalize(actor),'raw API actor')
                uids=[value for key,value in parse_qsl(parsed.query,keep_blank_values=True) if key.lower()=='userid'];need(len(uids)<=1 and all(normalize(uid)==normalize(actor) for uid in uids),'raw API query actor')
            if row['phase'] in ('oracle','oracle-recovered'):
                body=row['body'];need(isinstance(body,dict) and isinstance(body.get('Items'),list) and type(body.get('TotalRecordCount')) is int and body['TotalRecordCount']==len(body['Items']) and dict(parse_qsl(parsed.query)).get('EnableTotalRecordCount')=='true','complete independent row query')
        need(any(row.get('phase')=='oracle' for row in reads) and any(row.get('phase')=='oracle-recovered' for row in reads),'independent baseline/recovered content queries')
        need(all(row['finishedAt']<=record['target']['armedAt'] for row in reads if row.get('phase')=='oracle') and all(row['startedAt']>=cleared for row in reads if row.get('phase')=='oracle-recovered'),'content query chronology')
        def read_phase(phase):
            found=[row for row in reads if row.get('phase')==phase];need(len(found)==1,'raw '+phase+' read');return found[0]
        server=record['server']
        for phase in ('before','during','after'):
            row=read_phase(phase);query=dict(parse_qsl(urlsplit(row['url']).query,keep_blank_values=True));need(urlsplit(row['url']).path.endswith('/DisplayPreferences/velvetfin') and normalize(query.get('userId'))==normalize(actor) and query.get('client')=='velvetfin' and json_equal(row['body'],server[phase]['preferences']),'raw preference read identity/body')
        need(read_phase('before')['finishedAt']<=record['target']['armedAt']<=read_phase('during')['startedAt']<=read_phase('during')['finishedAt']<=cleared<=read_phase('after')['startedAt'],'independent read chronology')
        oracle=record['preferenceOracle'];fresh=record['preferenceRecoveryOracle'];config=read_phase('admin-config')['body'];settings=read_phase('settings')['body'];recovered_settings=read_phase('settings-recovered')['body']
        need(json_equal(config,oracle['config']) and json_equal(settings,oracle['settings']) and json_equal(recovered_settings,settings) and json_equal(settings,server['before']['settings']) and json_equal(oracle['prefs'],server['before']['preferences']),'oracle source aliases')
        replay_root=Path(replay_root or Path(__file__).resolve().parents[1]);script=replay_root/'tools/replay_preference_row_oracle.cjs';settings_url=urlsplit(read_phase('settings')['url']);prefix=settings_url.path.removesuffix('/Velvetfin/Settings');base_url=settings_url.scheme+'://'+settings_url.netloc+prefix+'/'
        for model,phase,clock,removed,model_settings in [(oracle,'oracle',record['preferenceOracleClock'],{'config','settings','prefs','off'},settings),(fresh,'oracle-recovered',record['preferenceRecoveryOracleClock'],{'off'},recovered_settings)]:
            phase_reads=[row for row in reads if row['phase']==phase];need(type(clock.get('nowMs')) is int and isinstance(clock.get('timeZone'),str) and bool(clock['timeZone']) and all(clock['nowMs']<=row['startedAt'] for row in phase_reads) and (clock['nowMs']<=record['target']['armedAt'] if phase=='oracle' else cleared<=clock['nowMs']<=after['current']['at']),'oracle clock chronology')
            payload={'base':base_url,'userId':actor,'settings':model_settings,'config':config,'prefs':server['before']['preferences'],'reads':phase_reads,'nowMs':clock['nowMs'],'timeZone':clock['timeZone']}
            result=subprocess.run(['node',str(script)],input=json.dumps(payload),capture_output=True,text=True,encoding='utf-8',timeout=60,check=False)
            need(result.returncode==0,'offline retained oracle replay failed');replayed=json.loads(result.stdout);expected_model={key:value for key,value in model.items() if key not in removed}
            need(replayed.get('consumed')==len(phase_reads) and json_equal(replayed.get('model'),expected_model),'retained reads do not reproduce complete oracle model')
        order=[part.strip() for part in config['Rows'].split(',') if part.strip()];families={'continue','recent','latestMovies','latestShows','services','because','mylist','rewatch','gems','decades','genres','libraries'};need(len(order)==len(set(order)) and set(order)<=families and oracle['order']==fresh['order']==order,'complete configured row families')
        off=[part for part in server['before']['preferences']['CustomPrefs'].get('rowsOff','').split(',') if part];need(oracle['off']==fresh['off']==off,'confirmed personal disabled rows')
        def group(key):return 'genres' if key.startswith('genre:') else 'decades' if key.startswith('decade:') else 'services' if key.startswith('svc-') else key
        def check_rows(model,snapshot,coverage):
            specs=model['rows'];need(isinstance(specs,dict) and set(coverage)==set(order),'row oracle coverage')
            fixed={'continue','recent','latestMovies','latestShows','because','mylist','rewatch','gems','libraries'}
            need(all(key in specs for key in fixed if key in order),'missing fixed row oracle')
            if 'decades' in order:need(all('decade:'+str(year) in specs for year in (1980,1990,2000,2010,2020)),'missing decade oracle')
            if 'services' in order and model['services']['style']!='rows':need('services' in specs,'missing service container oracle')
            for family in order:
                entries=[(key,spec) for key,spec in specs.items() if group(key)==family];need(all(type(spec.get('count')) is int and spec['count']>=0 and isinstance(spec.get('pool'),list) for _,spec in entries),'invalid row spec')
                enabled=family not in off;expected_coverage={'enabled':enabled,'withContent':[key for key,spec in entries if enabled and spec['count']>0],'empty':[key for key,spec in entries if enabled and spec['count']==0]}
                need(coverage[family]==expected_coverage,'eligible/empty coverage aliases')
            rows=snapshot['rows'];need(snapshot['rootCount']==snapshot['activeRootCount']==1 and isinstance(rows,list),'row snapshot root')
            keys=[row['key'] for row in rows];need(len(keys)==len(set(keys)),'duplicate rendered row before map')
            for row in rows:
                key=row['key'];need(key in specs and group(key) in order and group(key) not in off and specs[key]['count']>0 and row['skeleton'] is False and row['error'] is False,'unexpected, empty, disabled or unfinished row')
                ids=row['ids'];need(isinstance(ids,list) and len(ids)==len({normalize(uid) for uid in ids}) and all(normalize(uid) in {normalize(item) for item in specs[key]['pool']} for uid in ids),'row content or native content pool differs')
                if specs[key].get('serviceContainer') is True:
                    service=row['service'];style=model['services']['style'];groups=model['services']['groups'];controls=service['controls'];panel=service['panel']
                    need(key=='services' and style in ('bar','tiles') and service['style']==style and len(groups)>0 and len(controls)==len(groups) and [control['name'] for control in controls]==[group['name'] for group in groups] and all(control['kind']==style and control['expanded'] in ('true','false') for control in controls),'service style or choices differ from oracle')
                    need(isinstance(panel,dict) and bool(panel['id']) and all(control['controls']==panel['id'] for control in controls),'service controls do not address actual panel')
                    selected=[index for index,control in enumerate(controls) if control['expanded']=='true'];need(len(selected)<=1 and panel['hidden']==(len(selected)==0) and panel['ids']==ids,'service panel selection mismatch')
                    if selected:
                        chosen=groups[selected[0]];ranks=chosen['ranks'];normalized=[normalize(uid) for uid in ids];need(panel['name']==chosen['name'] and len(normalized)==min(250,len(chosen['items'])) and all(uid in ranks for uid in normalized) and all(ranks[normalized[i]]<=ranks[normalized[i+1]] for i in range(len(normalized)-1)) and all(rank>=ranks[normalized[-1]] or uid in normalized for uid,rank in ranks.items()),'selected service panel differs from oracle')
                    else:need(panel['name']=='' and ids==[],'collapsed service panel contains stale content')
                else:need(bool(ids) and len(ids)==specs[key]['count'],'row content cardinality differs')
            need(all(key in keys for key,spec in specs.items() if group(key) in order and group(key) not in off and spec['count']>0),'enabled content row omitted')
        check_rows(oracle,record['preferenceBaselineRows'],record['preferenceOracleCoverage']);check_rows(fresh,record['preferenceRecoveredRows'],record['preferenceRecoveryOracleCoverage'])
        trace=record['preferenceRecoverySettlement'];captures=[row for row in trace if row.get('action')=='capture'];settled=[row for row in trace if row.get('action')=='settled'];need(len(captures)==1 and len(settled)==1 and cleared<=captures[0]['at']<=settled[0]['at']<=after['current']['at'] and normalize(captures[0]['origin']['userId'])==normalize(actor) and captures[0]['origin']['timeOrigin']==origin and captures[0]['origin']['url']==document_url,'same-document lazy settlement')
        ui=record['saveAttempt']['ui'];need(all(ui.get(key) is True for key in ('selectVisible','selectEnabled','doneVisible','doneEnabled')) and ui.get('selectCount')==ui.get('doneCount')==1,'reachable native save controls')
        attempt=record['saveAttempt'];need(attempt.get('panelClosed') is True and attempt.get('selected')==attempt.get('actualSelected') and attempt.get('selected')!=attempt.get('previous') and record['target']['armedAt']<=attempt['startedAt']<=attempt['selectedAt']<=attempt['doneStartedAt']<=attempt['doneCompletedAt']<=attempt['settledAt']<=cleared,'actual changed UI save')
        server=record['server'];need(all(isinstance(server.get(key),dict) for key in ('before','during','after')),'server snapshots')
        for phase in ('during','after'):
            need(json_equal(server[phase]['settings'],server['before']['settings']) and json_equal(server[phase]['preferences']['CustomPrefs'],server['before']['preferences']['CustomPrefs']),'server choices changed')
        need(record.get('nativePreferenceCaptureErrors')==[],'native capture errors')
        events=record['unreadablePreferenceProof']['faults'];responses=record['consumerResponses'];native_requests=record['nativePreferenceRequests'];requests=record['requests'];variant=record['variant'];status=[401,503,200][variant]
        def frames(stack):
            result=[]
            for _ in range(64):
                if not isinstance(stack,dict):break
                result.extend(stack.get('callFrames',[]));stack=stack.get('parent')
            return result
        def matched_fault(event):
            rule=event.get('ruleId');payload=b'{"truncated":' if variant==2 else json.dumps({'error':'injected owned-loopback fault','ruleId':rule},separators=(',',':')).encode();digest=hashlib.sha256(payload).hexdigest()
            if event.get('kind')!=('malformed' if variant==2 else 'status') or event.get('status')!=status or event.get('responseSha256')!=digest or event.get('injected') is not True:return False
            for response in responses:
                try:
                    native=[row for row in native_requests if row.get('requestId')==response.get('requestId')];actual=[row for row in requests if row.get('nativeRequestId')==response.get('requestId') and row.get('requestGuid')==response['nativeBody'].get('playwrightRequestGuid')]
                    if len(native)!=1 or len(actual)!=1 or not native_response(response):continue
                    item=native[0];url=urlsplit(response['url']);event_url=urlsplit(event['path']);query=dict(parse_qsl(url.query,keep_blank_values=True))
                    need(item.get('asyncStack',{}).get('enabled') is True,'bounded debugger parent capture');source=frames(_resolved_initiator(item).get('stack'))
                    if not any(urlsplit(row.get('url','')).path.endswith('/velvetfin/velvetfin.js') and urlsplit(row.get('url','')).netloc==url.netloc for row in source):continue
                    if not (response['url']==actual[0]['url']==item['url'] and response['method']==actual[0]['method']==item['method']=='GET' and response['status']==status and response.get('faultId')==str(rule)==response.get('headers',{}).get('x-velvetfin-test-fault') and response['sha256']==digest and url.path==event_url.path and url.query==event_url.query and normalize(query.get('userId'))==normalize(actor) and query.get('client')=='velvetfin'):continue
                    if not (response.get('frameId')==item.get('frameId')==frame and response.get('loaderId')==item.get('loaderId')==loader and origin<=actual[0]['at']<=event['at']<=response['at']<=response['nativeBody']['finishedAt']<=before['current']['at'] and event['at']<=event['responseFinishedAt']<=before['current']['at'] and response['requestTimestamp']==item['requestTimestamp'] and response['nativeBody'].get('requestFrameId')==frame and response['nativeBody'].get('responseFrameId')==frame):continue
                    return True
                except (KeyError,TypeError,ValueError,AttributeError):continue
            return False
        need(any(matched_fault(event) for event in events),'marked native fault body/request/initiator join')
        recovery=[row for row in requests if row.get('method')=='GET' and row.get('status')==200 and finite(row.get('at')) and cleared<=row['at']<=captures[0]['at'] and urlsplit(row.get('url','')).scheme==urlsplit(document_url).scheme and urlsplit(row.get('url','')).netloc==urlsplit(document_url).netloc and urlsplit(row.get('url','')).path.endswith('/DisplayPreferences/velvetfin') and normalize(dict(parse_qsl(urlsplit(row['url']).query)).get('userId'))==normalize(actor) and dict(parse_qsl(urlsplit(row['url']).query)).get('client')=='velvetfin']
        def recovered_body(row):
            for response in responses:
                try:
                    native=[item for item in native_requests if item.get('requestId')==row.get('nativeRequestId') and item.get('frameId')==frame and item.get('loaderId')==loader and item.get('method')=='GET' and item.get('url')==row.get('url')]
                    if len(native)!=1 or response.get('requestId')!=row.get('nativeRequestId') or response.get('status')!=200 or response.get('url')!=row.get('url') or response.get('frameId')!=frame or response.get('loaderId')!=loader or response.get('nativeBody',{}).get('requestFrameId')!=frame or response.get('nativeBody',{}).get('responseFrameId')!=frame or response.get('requestTimestamp')!=native[0].get('requestTimestamp') or response.get('nativeBody',{}).get('finishedAt',float('inf'))>after['current']['at'] or response.get('nativeBody',{}).get('playwrightRequestGuid')!=row.get('requestGuid') or not native_response(response):continue
                    if native[0].get('asyncStack',{}).get('enabled') is not True:continue
                    resolved=_resolved_initiator(native[0]);source=frames(resolved.get('stack'));origin_url=urlsplit(row['url'])
                    if not any(urlsplit(item.get('url','')).path.endswith('/velvetfin/velvetfin.js') and urlsplit(item.get('url','')).netloc==origin_url.netloc for item in source):continue
                    body=json.loads(base64.b64decode(response['base64'],validate=True))
                    if isinstance(body,dict) and json_equal(body.get('CustomPrefs'),server['after']['preferences']['CustomPrefs']):return True
                except (KeyError,TypeError,ValueError,AttributeError):continue
            return False
        need(any(recovered_body(row) for row in recovery),'actual same-document successful preference retry/body')
        need(not unreadable_preference_errors(record),'faulted save permitted preference POST')
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError,OSError,subprocess.SubprocessError) as error:return ['Preference-read native recovery is unproven: '+str(error)]
    return []

def authorization_membership(all_items, views, hidden, memberships):
    """Reconstruct authorization independently from complete retained library reads."""
    norm=lambda value:str(value or '').replace('-','').lower()
    view_ids={norm(view['Id']) for view in views}
    hidden_ids={norm(value) for value in hidden}&view_ids
    excluded=set(hidden_ids)
    included=set()
    if hidden_ids:
        for view in views:
            key=norm(view['Id'])
            if key not in memberships:raise ValueError('complete library membership query missing')
            target=excluded if key in hidden_ids else included
            target.update(norm(item['Id']) for item in memberships[key])
    return {norm(item['Id']) for item in all_items+views if norm(item['Id']) not in excluded or norm(item['Id']) in included}

def endpoint_automatic_recovery_errors(record, *, replay_root=None):
    """Qualify only the three selected same-document 503 scenarios from raw evidence."""
    if record.get('endpoint') not in ('settings','views','items') or record.get('variant') != 1:return []
    try:
        from discovery_evidence import native_document_identity, native_response
        def need(ok,message):
            if not ok:raise ValueError(message)
        def norm(value):return str(value or '').replace('-','').lower()
        def finite(value):return type(value) in (int,float) and math.isfinite(value)
        def baseline_visible_keys(view):
            keys=[row['key'] for row in view['visible']];need(len(keys)==len(set(keys)),'duplicate baseline visible rows');return keys
        def operation(value):
            parsed=urlsplit(value);query=[(k,'REDACTED' if re.fullmatch(r'api_?key|token|access_token',k,re.I) else v) for k,v in parse_qsl(parsed.query,keep_blank_values=True)]
            from urllib.parse import urlencode
            return parsed.path+('?' + urlencode(sorted(query)) if query else '')
        proof=record['autoRecovery'];actor=record['setup']['bootstrap']['userId'];other=proof['secondActor'];need(norm(actor) and norm(other) and norm(actor)!=norm(other),'two independent actors')
        before,automatic,after=proof['before'],proof['automatic'],proof['after']
        captured=automatic['document'];baseline=proof['baseline'];bv=baseline['viewport'];bd=baseline['document']
        documents=(before,captured,after)
        identities=[native_document_identity(row['nativeDocument'],row['current']) for row in documents]
        schemas={row['nativeDocument']['schema'] for row in (*documents,bd)}
        independent_clocks='native-document-observation/v3' in schemas
        need(not independent_clocks or schemas=={'native-document-observation/v3'},'mixed native document clock schemas')
        need(identities[0] and identities.count(identities[0])==3,'same real native frame, loader, URL and time origin')
        frame,loader,url,origin=identities[0]
        document_url=urlsplit(url);document_origin=(document_url.scheme.lower(),document_url.netloc.lower())
        def same_origin(value):
            address=urlsplit(value);return (address.scheme.lower(),address.netloc.lower())==document_origin and not address.username and not address.password
        for doc in (before,automatic['document'],after):
            current=doc['current'];need(norm(current['userId'])==norm(actor) and len(current['roots'])<=1 and all(not r.get('owner') or norm(r['owner'])==norm(actor) for r in current['roots']),'native document actor or root ownership')
            for snap in doc.get('snapshots',[]):
                if snap.get('at',0)>=before['current']['at']:need(len(snap['roots'])<=1 and (not snap.get('userId') or norm(snap['userId'])==norm(actor)) and all(not r.get('owner') or norm(r['owner'])==norm(actor) for r in snap['roots']),'transient cross-account root')
        roots=automatic['document']['current']['roots'];need(len(roots)==1 and roots[0]['visible'] is True and norm(roots[0]['owner'])==norm(actor) and roots[0]['hero']==1 and roots[0]['errorRows']==0,'automatic visible owned Home')
        clear=proof['faultClearedAt'];start=proof['nodeStart'];node_at=automatic['nodeAt'];browser_start=proof['browserStart'];browser=automatic['browser'];elapsed=automatic['nodeElapsedMs'];belapsed=automatic['browserElapsedMs']
        need(all(finite(v) for v in (clear,start,node_at,elapsed,belapsed,browser_start['now'],browser['now'],browser_start['at'],browser['at'],automatic['captureStartedAt'],automatic['captureFinishedAt'],automatic['at'])) and node_at-start==elapsed and browser['now']-browser_start['now']==belapsed and 0<=elapsed<=10000 and 0<=belapsed<=10000 and browser_start['timeOrigin']==browser['timeOrigin']==origin and norm(browser_start['uid'])==norm(browser['uid'])==norm(actor),'real 10-second node/browser clocks')
        if independent_clocks:
            start_capture=(proof['browserStartCaptureStartedAt'],proof['browserStartCaptureFinishedAt'])
            browser_end=proof['browserEnd']
            need(all(finite(v) for v in (*start_capture,browser_end['at'],browser_end['now'])) and
                 before['nativeDocument']['after']['finishedAt']<=start_capture[0]<=start_capture[1]<=clear<=captured['nativeDocument']['before']['startedAt'] and
                 captured['nativeDocument']['after']['finishedAt']<=automatic['captureStartedAt']<=automatic['captureFinishedAt']<=automatic['at']<=clear+10000 and
                 automatic['at']<=after['nativeDocument']['before']['startedAt'],'automatic recovery Node capture chronology')
            need(before['current']['at']<=browser_start['at']<=captured['current']['at']<=browser['at']<=after['current']['at']<=browser_end['at'] and
                 browser_end['now']>=browser['now'] and browser_end['timeOrigin']==origin and norm(browser_end['uid'])==norm(actor) and
                 abs(origin+browser_end['now']-browser_end['at'])<=2,'automatic recovery renderer capture chronology')
        else:
            need(before['nativeDocument']['after']['finishedAt']<=browser_start['at']<=clear<=captured['nativeDocument']['before']['startedAt'] and
                 captured['nativeDocument']['after']['finishedAt']<=automatic['captureStartedAt']<=browser['at']<=automatic['captureFinishedAt']<=automatic['at']<=clear+10000 and
                 automatic['at']<=after['current']['at'],'automatic recovery capture chronology')
        need(abs(origin+browser_start['now']-browser_start['at'])<=2 and abs(origin+browser['now']-browser['at'])<=2 and
             abs((browser['at']-browser_start['at'])-belapsed)<=4,'automatic recovery browser clock binding')
        need(not proof['duplicates'] and not proof['navigations'] and not browser.get('rejections') and not proof['browserEnd'].get('rejections'),'duplicate request, navigation or rejection')
        selected=proof['faultedOperation'];fault_entries=proof['faultRequests'];requests=proof['requests'];retry=proof['retry'];faults=record['faults']
        selected_path=urlsplit(selected['operation']).path
        need((record['endpoint']=='settings' and selected_path.endswith('/Velvetfin/Settings')) or (record['endpoint']=='views' and (selected_path.endswith('/UserViews') or selected_path.endswith('/Users/'+actor+'/Views'))) or (record['endpoint']=='items' and re.search(r'/Items(?:/|$)',selected_path)),'selected operation is not the named endpoint')
        baseline_identity=native_document_identity(bd['nativeDocument'],bd['current'])
        need(baseline_identity and same_origin(baseline_identity[2]) and urlsplit(baseline_identity[2]).path==document_url.path and
             urlsplit(baseline_identity[2]).fragment==document_url.fragment and document_url.fragment.startswith('/home') and
             norm(bd['current']['userId'])==norm(bv['uid'])==norm(actor) and all(not r.get('owner') or norm(r['owner'])==norm(actor) for r in bd['current']['roots']) and
             bv['timeOrigin']==baseline_identity[3] and abs(bv['timeOrigin']+bv['now']-bv['at'])<=2 and
             baseline_visible_keys(bv)==baseline['expectedVisible'],'pre-arm baseline native document and viewport identity')
        capture_start,capture_finish=baseline['captureStartedAt'],baseline['captureFinishedAt']
        need(bd['nativeDocument']['after']['finishedAt']<=capture_start<=capture_finish<=baseline['at']<=record['target']['armedAt'] and
             (bd['current']['at']<=bv['at'] if independent_clocks else capture_start<=bv['at']<=capture_finish),'pre-arm baseline viewport chronology')
        def valid_body(row,status):
            raw=base64.b64decode(row['bodyBase64'],validate=True);json.loads(raw);return bool(raw and row['status']==status and row['terminal']=='finished' and row['bodyValid'] is True and row['bodyBytes']==len(raw) and hashlib.sha256(raw).hexdigest()==row['bodySha256'] and finite(row['startedAt']) and finite(row['finishedAt']) and finite(row['bodyCompletedAt']) and row['startedAt']<=row['finishedAt'] and row['startedAt']<=row['bodyCompletedAt'] and row.get('guid') and row.get('responseGuid'))
        views=record['endpoint']=='views'
        armed=record['target']['armedAt']
        def fault_events(tracked):
            return [
                fault for fault in faults
                if fault.get('ruleId') == selected['ruleId']
                and fault.get('injected') is True and fault.get('method') == 'GET' and fault.get('status') == 503
                and operation(fault['path']) == selected['operation']
                and fault.get('responseSha256') == tracked['bodySha256']
                and tracked['startedAt'] <= fault['at'] <= tracked['finishedAt']
            ]
        failed=[row for row in fault_entries if row.get('guid')==selected['requestGuid'] and row.get('responseGuid')==selected['responseGuid'] and row.get('operation')==selected['operation'] and row.get('bodySha256')==selected['bodySha256']]
        need(len(failed)==1 and valid_body(failed[0],503),'exact terminal original 503 response/body')
        faults_matching=fault_events(failed[0])
        need(len(faults_matching)==1 and failed[0]['bodyCompletedAt']<=clear,'exact terminal original 503 response/body')
        matched=[row for row in requests if row.get('operation')==selected['operation'] and row.get('status')==200 and row.get('startedAt',0)>=clear]
        need(proof['nativeCaptureErrors']==[],'native CDP request capture errors')
        def joined_body(tracked,status,finished_by=automatic['at']):
            browser_rows=[row for row in record['requests'] if row.get('requestGuid')==tracked['guid'] and row.get('nativeRequestId') and row.get('method')=='GET' and same_origin(row['url']) and operation(row['url'])==selected['operation']];need(len(browser_rows)==1,'unique browser/CDP request identity')
            native_id=browser_rows[0]['nativeRequestId']
            native=[row for row in proof['nativeRequests'] if row.get('requestId')==native_id]
            body=[row for row in record['consumerResponses'] if row.get('requestId')==native_id]
            need(len(native)==len(body)==1,'unique browser/CDP request identity')
            ledger,protocol,response=browser_rows[0],native[0],body[0]
            durable=response.get('nativeBody',{})
            need(all(row.get('method')=='GET' and same_origin(row['url']) and operation(row['url'])==selected['operation'] and row.get('frameId')==frame and row.get('loaderId')==loader for row in (protocol,response)) and ledger.get('status')==response.get('status')==status and response.get('sha256')==tracked['bodySha256'] and durable.get('playwrightRequestGuid')==tracked['guid'] and durable.get('playwrightResponseGuid')==tracked['responseGuid'] and durable.get('requestFrameId')==durable.get('responseFrameId')==frame and durable.get('requestLoaderId')==loader and durable.get('finishedAt',float('inf'))<=finished_by and native_response(response) and (status!=503 or response.get('faultId')==str(selected['ruleId'])==response.get('headers',{}).get('x-velvetfin-test-fault')),'CDP request and response belong to native document')
            return ledger,protocol,response
        if views:
            from urllib.parse import unquote
            web_prefix=unquote(document_url.path).rsplit('/web/',1)[0]+'/web/'
            need('/web/' in unquote(document_url.path),'native Views document has no web path')
            def views_source(tracked,status):
                # The stock XHR can finish during the final same-document observation.
                finished_by = after['nativeDocument']['after']['finishedAt'] if status == 200 else automatic['at']
                ledger,protocol,response=joined_body(tracked,status,finished_by)
                initiator=protocol['initiator']
                need(tracked.get('nativeRequestId')==protocol['requestId'] and ledger['url']==protocol['url']==response['url'] and protocol['requestTimestamp']==response['requestTimestamp'] and response['initiator']==initiator and initiator.get('type')=='script' and valid_body(tracked,status),'exact native Views initiator and terminal body')
                def path(frame):
                    address=frame.get('url','')
                    return unquote(urlsplit(address).path) if same_origin(address) else None
                frames=initiator.get('stack',{}).get('callFrames',[])
                paths={path(frame) for frame in frames}
                vf_path=web_prefix+'velvetfin/velvetfin.js'
                vf=vf_path in paths or web_prefix+'node_modules.jellyfin-apiclient.bundle.js' in paths
                jf=web_prefix+'node_modules.axios.bundle.js' in paths and web_prefix+'node_modules.@jellyfin.sdk.bundle.js' in paths
                if response.get('type')=='Fetch' and ledger.get('type')=='fetch' and not jf and web_prefix+'node_modules.jellyfin-apiclient.bundle.js' in paths and any(f.get('functionName')=='getJSON' and path(f)==vf_path for f in frames):
                    need(response['nativeBody']['finishedAt']<=automatic['at'],'Velvetfin Views body must finish before the recovery snapshot')
                    return 'velvetfin'
                if response.get('type')=='XHR' and ledger.get('type')=='xhr' and jf and not vf:return 'jellyfin'
                raise ValueError('native Views initiator is unknown or mixed')
            def sources(entries,status,first,last=float('inf')):
                ledger=[r for r in record['requests'] if r.get('method')=='GET' and r.get('status')==status and first<=r.get('at',-1)<=last and operation(r['url'])==selected['operation']]
                guids={row.get('requestGuid') for row in ledger}
                need(len(ledger)==len(guids)==len(entries) and guids=={row['guid'] for row in entries},'complete independent Views request ledger')
                sourced=[(views_source(row,status),row) for row in entries]
                need(sum(source=='jellyfin' for source,_ in sourced)<=1,'duplicate native Jellyfin Views request')
                return [row for source,row in sourced if source=='velvetfin']
            original=[row for row in fault_entries if row.get('operation')==selected['operation'] and row.get('status')==503 and armed<=row.get('startedAt',0)<=clear]
            events=[fault_events(row) for row in original]
            all_events=[f for f in faults if f.get('ruleId')==selected['ruleId'] and f.get('injected') is True and f.get('status')==503 and f.get('method')=='GET' and operation(f['path'])==selected['operation'] and armed<=f['at']<=clear]
            need(len(all_events)==len(original) and all(len(found)==1 and row['bodyCompletedAt']<=clear for row,found in zip(original,events)) and len({found[0]['id'] for found in events})==len(events) and selected.get('viewsFaultId')==faults_matching[0]['id'],'unique chronologically bound original Views fault events')
            need(sources(original,503,armed,clear)==failed,'unique original Velvetfin Views fault')
            matched=sources(matched,200,clear)
        else:
            joined_body(failed[0],503)
            joined_body(retry,200)
        need(len(matched)==1 and json_equal(matched[0],retry) and retry['guid']!=selected['requestGuid'] and valid_body(retry,200) and retry['finishedAt']<=automatic['at'] and retry['bodyCompletedAt']<=automatic['at'],'exact terminal retry GUID/query/body')
        reads=proof['reads'];need(isinstance(reads,list) and reads,'retained API reads')
        origins=set()
        for r in reads:
            raw=r['rawBody'];parsed=urlsplit(r['url']);origins.add((parsed.scheme,parsed.netloc));need(parsed.hostname in ('127.0.0.1','localhost','::1') and not parsed.username and not parsed.password and not parsed.fragment and r['method']=='GET' and r['status']==200 and finite(r['startedAt']) and finite(r['finishedAt']) and r['startedAt']<=r['finishedAt'] and hashlib.sha256(raw.encode()).hexdigest()==r['rawBodySha256'] and json_equal(json.loads(raw),r['body']),'retained API bytes, origin or time')
            if r['phase']!='baseline-config':
                expected_actor=other if r['phase'] in ('baseline-other','during-other','after-other') else actor;need(norm(r['userId'])==norm(expected_actor),'retained API actor');uids=[value for key,value in parse_qsl(parsed.query,keep_blank_values=True) if key.lower()=='userid'];need(len(uids)<=1 and all(norm(value)==norm(expected_actor) for value in uids),'retained API query actor');user_path=re.search(r'/Users/([^/]+)(?:/|$)',parsed.path,re.I);need(not user_path or norm(user_path.group(1))==norm(expected_actor),'retained API path actor')
        need(len(origins)==1,'retained API origin changed')
        def one(phase):
            rows=[r for r in reads if r['phase']==phase];need(len(rows)==1,'unique retained '+phase);return rows[0]
        def preferences(phase,uid):
            row=one(phase);q=dict(parse_qsl(urlsplit(row['url']).query,keep_blank_values=True));need(urlsplit(row['url']).path.endswith('/DisplayPreferences/velvetfin') and norm(q.get('userId'))==norm(uid) and q.get('client')=='velvetfin','preference route actor');return row
        c0,c1,c2=[preferences(x,actor) for x in ('baseline-current','during-current','after-current')];o0,o1,o2=[preferences(x,other) for x in ('baseline-other','during-other','after-other')]
        need(json_equal(c0['body'],c1['body']) and json_equal(c0['body'],c2['body']) and json_equal(o0['body'],o1['body']) and json_equal(o0['body'],o2['body']) and json_equal(c0['body'],proof['baseline']['prefs']) and json_equal(o0['body'],proof['baseline']['otherPrefs']) and json_equal(c1['body'],proof['duringPreferences']['current']) and json_equal(o1['body'],proof['duringPreferences']['other']) and json_equal(c2['body'],proof['afterPreferences']['current']) and json_equal(o2['body'],proof['afterPreferences']['other']),'two-account preference integrity')
        need(max(c0['finishedAt'],o0['finishedAt'])<=record['target']['armedAt']<=min(c1['startedAt'],o1['startedAt']) and max(c1['finishedAt'],o1['finishedAt'])<=clear<=min(c2['startedAt'],o2['startedAt']),'preference read phases')
        baseline=proof['baseline'];lazy=proof['lazyValidation'];config=one('baseline-config');settings=one('baseline-settings');fresh=one('recovery-settings')
        need(urlsplit(config['url']).path.endswith('/Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration') and urlsplit(settings['url']).path.endswith('/Velvetfin/Settings') and urlsplit(fresh['url']).path.endswith('/Velvetfin/Settings') and json_equal(config['body'],baseline['config']) and json_equal(settings['body'],baseline['settings']) and json_equal(fresh['body'],settings['body']),'independent config/settings')
        authorization=[r for r in reads if r['phase']=='baseline-authorization'];need(authorization and all(r['finishedAt']<=record['target']['armedAt'] for r in authorization),'baseline authorization reads')
        all_items=[r for r in authorization if urlsplit(r['url']).path.endswith('/Items') and not dict(parse_qsl(urlsplit(r['url']).query)).get('ParentId')];views=[r for r in authorization if urlsplit(r['url']).path.endswith('/Users/'+actor+'/Views')];need(len(all_items)==len(views)==1,'native authorization library queries')
        need(all(dict(parse_qsl(urlsplit(r['url']).query)).get('EnableTotalRecordCount')=='true' and type(r['body'].get('TotalRecordCount')) is int and r['body']['TotalRecordCount']==len(r['body']['Items']) for r in authorization if urlsplit(r['url']).path.endswith('/Items')),'complete authorization queries');view_ids={norm(v['Id']) for v in views[0]['body']['Items']};prefs=c0['body']['CustomPrefs'];hidden=prefs.get('libsHidden','').split(',') if prefs.get('libsCustom')=='1' else settings['body'].get('defaultHidden',[]);memberships={}
        if any(norm(lib) in view_ids for lib in hidden):
            for lib in views[0]['body']['Items']:
                matches=[r for r in authorization if norm(dict(parse_qsl(urlsplit(r['url']).query)).get('ParentId'))==norm(lib['Id'])];need(len(matches)==1,'per-library authorization query');memberships[norm(lib['Id'])]=matches[0]['body']['Items']
        allowed=authorization_membership(all_items[0]['body']['Items'],views[0]['body']['Items'],hidden,memberships);need(allowed and allowed=={norm(x) for x in record['authorizedIds']},'reconstructed authorized item set')
        off=[x for x in prefs.get('rowsOff','').split(',') if x];script=Path(replay_root or Path(__file__).resolve().parents[1])/'tools/replay_endpoint_auto_recovery.cjs';base=urlsplit(settings['url']);base_url=base.scheme+'://'+base.netloc+base.path.removesuffix('/Velvetfin/Settings')+'/'
        for state,phase,setting,snapshot,viewport in [(baseline,'baseline-oracle',settings,baseline['snapshot'],baseline['viewport']),(lazy,'recovery-oracle',fresh,lazy['snapshot'],browser)]:
            subset=[r for r in reads if r['phase']==phase];need(type(state['nowMs']) is int and subset and all(state['nowMs']<=r['startedAt'] and (r['finishedAt']<=record['target']['armedAt'] if phase=='baseline-oracle' else r['startedAt']>=clear) for r in subset),'oracle read chronology')
            payload={'base':base_url,'userId':actor,'settings':setting['body'],'config':config['body'],'prefs':c0['body'],'reads':subset,'nowMs':state['nowMs'],'timeZone':state['timeZone'],'snapshot':snapshot,'viewport':viewport,'expectedVisible':baseline['expectedVisible'],'allowedIds':list(allowed),'off':off,'requireServiceOpen':phase=='recovery-oracle'}
            result=subprocess.run(['node',str(script)],input=json.dumps(payload),capture_output=True,text=True,encoding='utf-8',timeout=60,check=False);need(result.returncode==0,'offline oracle replay failure');replay=json.loads(result.stdout);need(replay['consumed']==len(subset) and json_equal(replay['model'],state['oracle']) and replay['errors']==[],'independent J08 row, hero or service oracle')
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError,OSError,subprocess.SubprocessError) as error:return ['Selected endpoint automatic recovery is unproven: '+str(error)]
    return []

def expired_socket_console(record,errors):
    """Join the tokenless native socket rejection after the verified reload."""
    try:
        o=record['observations'];proof=o['tokenRevocation'];address=urlsplit(proof['browserRequest']['url'])
        base=address.path.removesuffix('/System/Info')
        socket=f"{'wss' if address.scheme=='https' else 'ws'}://{address.netloc}{base}/socket"
        sdk=f'{address.scheme}://{address.netloc}{base}/web/node_modules.@jellyfin.sdk.bundle.js'
        reason='Error during WebSocket handshake: Unexpected response code: 403'
        failures=[row for row in proof['socketHandshakes'] if row.get('errors')]
        sockets=[row for row in record['sockets'] if row.get('errors')]
        if not failures and not sockets:return set()
        if len(failures)!=1 or len(sockets)!=1:raise ValueError('ambiguous socket failures')
        native,actual=failures[0],sockets[0];request=native['request'];event=native['errors'][0]
        at=request['wallTime']*1000+(event['timestamp']-request['timestamp'])*1000
        if native.get('url')!=socket or native.get('urlSha256')!=hashlib.sha256(socket.encode()).hexdigest() or native.get('tokenSha256','missing') is not None or native.get('response') or native.get('frames')!=[] or len(native['errors'])!=1:raise ValueError('unowned socket rejection')
        if event.get('event')!='Network.webSocketFrameError' or event.get('requestId')!=native.get('requestId') or event.get('errorMessage')!=reason or event.get('statusSource')!='native CDP error message; HTTP headers/status response not observed':raise ValueError('original rejection was not captured')
        if not request['timestamp']<=event['timestamp']<=native['closed']['timestamp'] or not proof['reloadStartedAt']<=request['wallTime']*1000<=at<=o['loggedOutAt']:raise ValueError('socket rejection outside reload')
        initiator=native['initiator'];first=initiator['stack']['callFrames'][0];source=urlsplit(first['url'])
        if initiator.get('type')!='script' or f'{source.scheme}://{source.netloc}{unquote(source.path)}'!=sdk or source.fragment or source.query and not re.fullmatch('[a-f0-9]{20}',source.query):raise ValueError('socket source differs from native SDK')
        if actual.get('nativeCdpRequestId')!=native['requestId'] or actual.get('url')!=socket or actual.get('errors')!=[reason] or not actual['createdAt']<=actual['closedAt']<=o['loggedOutAt'] or abs(actual['createdAt']-request['wallTime']*1000)>100:raise ValueError('browser socket lacks the original rejection')
        indices={index for index,row in enumerate(record['console']) if row.get('type')=='error' and row.get('url')==first['url'] and row.get('text')==f"WebSocket connection to '{socket}' failed: {reason}" and abs(row['at']-at)<=100}
        if len(indices)==1 and (record.get('unexpected') or {}).get('native')==[]:return indices
    except (KeyError,IndexError,TypeError,ValueError,AttributeError,OverflowError):pass
    errors.append('Unmatched native socket diagnostics after expired-token reload')
    return set()

def scripted_restart_diagnostic_indices(record,run_dir,expected_dll,errors):
    from availability_evidence import matches as http_matches
    from websocket_evidence import diagnostic_id,matches as socket_matches
    _,http,sockets=scripted_restart_proofs(record['observations']['journey'])
    console=set();responses=set()
    socket_console={index:[owner for proof in sockets if (owner:=diagnostic_id(proof,entry)) is not None]
                    for index,entry in enumerate(record['console']) if isinstance(entry,dict) and entry.get('type')=='error'}
    counts=Counter(owner for claims in socket_console.values() for owner in claims)
    duplicate_console={index for index,claims in socket_console.items() if any(counts[owner]>1 for owner in claims)}
    if duplicate_console:errors.append('Duplicate native restart socket console diagnostics')
    for index,entry in enumerate(record['console']):
        if isinstance(entry,dict) and entry.get('type')=='error':
            matches=sum(http_matches(proof,entry,run_dir,expected_dll) for proof in http)
            matches+=len(socket_console[index])
            if matches==1 and index not in duplicate_console:console.add(index)
    for index,entry in enumerate(record['badResponses']):
        if isinstance(entry,dict) and sum(http_matches(proof,entry,run_dir,expected_dll) for proof in http)==1:
            responses.add(index)
    raw_sockets=record.get('sockets');handshakes=record.get('bootstrapHandshakes')
    if not isinstance(raw_sockets,list) or any(not isinstance(row,dict) or not isinstance(row.get('errors'),list)
            or row['errors'] and sum(socket_matches(proof,row) for proof in sockets)!=1 for row in raw_sockets):
        errors.append('Unmatched native restart socket errors remain')
    if not isinstance(handshakes,list) or any(not isinstance(row,dict) or type(row.get('status')) is not int or row['status']>=400 for row in handshakes):
        errors.append('Unmatched native restart handshake errors remain')
    return {'console':console,'http':responses}

def account_diagnostic_indices(record,auth_context,errors):
    empty={'console':set(),'http':set(),'socket':set()}
    raw=record.get('rawDiagnostics');setup=record.get('setup');annotation=record.get('authQualification')
    if not isinstance(raw,dict) or not isinstance(setup,dict) or not isinstance(annotation,dict):
        errors.append('Complete native sign-out diagnostic capture missing')
        return empty
    fields=['requests','badResponses','console','exceptions','failedRequests','sockets','unhandledRejections']
    if any(not isinstance(raw.get(field),list) or not json_equal(record.get(field),raw[field]) for field in fields) or not isinstance(raw.get('handshakes'),list) or not json_equal(record.get('bootstrapHandshakes'),raw['handshakes']):
        errors.append('Native sign-out diagnostics differ from the raw snapshot')
        return empty
    trace=raw.get('nativeAuthTrace') or {}
    if not isinstance(trace,dict) or trace.get('schema')!='native-auth-cdp/v2' or trace.get('errors')!=[] or raw.get('nativeAuthTraceError') or raw.get('captureErrors')!=[] or (record.get('unexpected') or {}).get('native')!=[]:
        errors.append('Native sign-out diagnostic capture incomplete or unexpected')
        return empty
    bootstrap=setup.get('bootstrap') or {}
    errors.extend(setup_errors(setup))
    if not json_equal(record.get('nativeSession'),bootstrap):
        errors.append('Initial sign-out actor differs from the native bootstrap')
        return empty
    observed=record.get('observations') or {}
    actors=tuple(str(observed.get(key) or '').replace('-','').lower() for key in ('firstUser','secondUser'))
    indices=auth_indices(raw,bootstrap,annotation,auth_context,setup.get('producerInputs'),account_switch=actors)
    if any(not isinstance(annotation.get(key),list) for key in ('startup','logout')) or len(indices['http'])!=len(annotation['logout']) or len(indices['socket'])!=len(annotation['startup']):
        errors.append('Native sign-out diagnostic claims do not replay against owned sources')
    if any(not isinstance(row,dict) or type(row.get('status')) is not int or row['status']>=400 for row in raw['handshakes']) or any(not isinstance(socket,dict) or not isinstance(socket.get('errors'),list) or any((index,error_index) not in indices['socket'] for error_index in range(len(socket['errors']))) for index,socket in enumerate(raw['sockets'])):
        errors.append('Unmatched native WebSocket diagnostics remain after sign-out')
    return indices

def record_errors(record,lane,run_dir=None,expected_dll=None,*,startup_context=None,replay_root=None,auth_context=None):
    errors=[];identifier=record_id(record,lane)
    if identifier not in case_ids(lane):return ['Unexpected atomic corpus identifier']
    index=case_ids(lane).index(identifier)
    if record.get('passed') is not True or set(record.get('assertions',[]))!=ASSERTIONS:errors.append('Four actual passing assertion kinds are required')
    if not isinstance(record.get('requests'),list) or not record['requests']:errors.append('Actual browser request trace missing')
    if lane=='endpoint-faults':
        errors.extend(setup_errors(record.get('setup'),startup_context=startup_context))
        endpoint=ENDPOINTS[index//4];target=record.get('target') or {};server=record.get('server') or {};accounting=record.get('errorAccounting') or {}
        if record.get('endpoint')!=endpoint or type(record.get('variant')) is not int or record['variant']!=index%4:errors.append('Endpoint/variant does not match its atomic identifier')
        if type(target.get('hits')) is not int or target['hits']<1 or not (target.get('consumerRequests') or endpoint=='session' and target.get('consumerSockets')) or not record.get('faults'):errors.append('Fault lacks a matching actual browser consumer')
        try:
            pattern=re.compile(target['pattern']);method=target['method'];consumers=target.get('consumerSockets',[]) if endpoint=='session' else target.get('consumerRequests',[])
            if not consumers or any(not pattern.search(consumer['url']) or endpoint!='session' and consumer.get('method')!=method for consumer in consumers):errors.append('Browser consumer does not match the actual target route/method')
            if endpoint!='session' and any(not any(request.get('url')==consumer.get('url') and request.get('method')==consumer.get('method') and request.get('at')==consumer.get('at') for request in record['requests']) for consumer in consumers):errors.append('Claimed browser consumer is absent from the actual request trace')
            recovery=record.get('recovered') or {}
            cleared=record.get('faultClearedAt')
            if not isinstance(cleared,(int,float)) or isinstance(cleared,bool) or not math.isfinite(cleared):raise ValueError('Actual fault-clear timestamp missing')
            if endpoint=='session':
                if not any(pattern.search(socket['url']) and socket.get('createdAt',-1)>=cleared and not socket.get('closedAt') and not socket.get('errors') for socket in recovery.get('sockets',[])):errors.append('No actual live reconnected native socket')
            elif not any(pattern.search(request['url']) and request.get('method')==method and request.get('status') in [200,204] and request.get('at',-1)>=cleared for request in recovery.get('operationRequests',[])):errors.append('No successful actual retry of the exact faulted operation')
        except (KeyError,TypeError,ValueError,re.error):errors.append('Actual fault consumer/recovery route proof missing or invalid')
        if not all(isinstance(server.get(phase),dict) and server[phase] for phase in ['before','during','after']) or not record.get('during') or not record.get('recovered'):errors.append('Actual visible, recovery or server-state snapshots missing')
        if not isinstance(accounting.get('unexpected'),list) or accounting['unexpected']:errors.append('Unexpected native or plugin diagnostics remain')
        errors.extend(endpoint_accounting_errors(record))
        errors.extend(owned_user_views_fault_errors(record))
        errors.extend(owned_user_views_recovery_errors(record))
        errors.extend(clone_observer_errors(record))
        errors.extend(unreadable_preference_errors(record))
        errors.extend(preference_read_recovery_errors(record,replay_root=replay_root))
        errors.extend(endpoint_automatic_recovery_errors(record,replay_root=replay_root))
        if endpoint=='preferences-read' and record.get('variant')==2 and (record.get('during') or {}).get('rejections')!=[]:errors.append('Unreadable preference response has unhandled rejections or lacks the raw rejection trace')
        if endpoint=='playback-info':
            try:
                playback=record['playbackRecovery'];before=playback['before'];after=playback['after'];uid=playback['userId'];item=playback['itemId'];number=lambda value:type(value) in [int,float] and math.isfinite(value)
                if not uid or not item or uid!=record['setup']['bootstrap']['userId']:raise ValueError('actor')
                for sample in [before,after]:
                    session=sample['session'];video=sample['video']
                    if not session.get('id') or session.get('userId')!=uid or session.get('itemId')!=item or video.get('sameNode') is not True or not isinstance(video.get('source'),str) or not video['source'] or not number(video.get('currentTime')) or video['currentTime']<=0 or not number(video.get('monotonic')) or video.get('paused') is not False or video.get('ended') is not False or type(video.get('playerCount')) is not int or video['playerCount']<1 or video.get('foreignNodes')!=0 or video.get('visibleOverlays')!=0:raise ValueError('native sample')
                if before['session']['id']!=after['session']['id'] or before['video']['source']!=after['video']['source'] or after['video']['monotonic']-before['video']['monotonic']<1000 or after['video']['currentTime']-before['video']['currentTime']<0.5:raise ValueError('advancement')
            except (KeyError,TypeError,ValueError,AttributeError):errors.append('Retried playback lacks advancing same native video and matching actor/item session')
        if endpoint=='image' and record['variant'] in [0,1,2]:
            from image_evidence import errors as image_errors
            errors.extend(image_errors(record))
    else:
        errors.extend(scripted_state_errors(record,run_dir,expected_dll))
        if record.get('nativeFaultCaptureErrors') or record.get('requestIdentityErrors') or record.get('cleanupErrors'):errors.append('Actual scripted native body capture, request identity correlation or cleanup failed')
        if record.get('name')!=SCRIPTED[index]:errors.append('Scripted scenario does not match its atomic identifier')
        if not isinstance(record.get('before'),dict) or not isinstance(record.get('after'),dict) or not record.get('observations'):errors.append('Actual scripted state/DOM observations missing')
        unexpected=record.get('unexpected') or {}
        if any(not isinstance(unexpected.get(key),list) or unexpected[key] for key in ['console','responses','exceptions']):errors.append('Unexpected scripted diagnostics remain or were not checked')
        permitted=record.get('expectedInjectedDiagnostics',[])
        if not isinstance(permitted,list):permitted=[]
        if any(not injected_diagnostic(record,entry) for entry in permitted):errors.append('Claimed intentional diagnostic lacks an independently marked actual fault response')
        if not isinstance(record.get('badResponses'),list) or not isinstance(record.get('console'),list) or not isinstance(record.get('exceptions'),list):errors.append('Raw native HTTP/console/exception traces missing')
        raw_console=record.get('console') if isinstance(record.get('console'),list) else [];raw_responses=record.get('badResponses') if isinstance(record.get('badResponses'),list) else []
        auth={'console':set(),'http':set()}
        if identifier=='VF-0431' and (auth_context is not None or 'rawDiagnostics' in record):
            auth=account_diagnostic_indices(record,auth_context,errors)
        if identifier=='VF-0437' and not errors:
            auth=scripted_restart_diagnostic_indices(record,run_dir,expected_dll,errors)
        if identifier=='VF-0438' and token_revocation_proven(record):
            revoked_console={index for index,entry in enumerate(raw_console) if token_revocation_proven(record,entry)}
            revoked_http={index for index,entry in enumerate(raw_responses) if token_revocation_proven(record,entry)}
            if len(revoked_http)!=1 or len(revoked_console)>1:errors.append('Original expired-token diagnostic is missing or ambiguous')
            else:auth={'console':revoked_console|expired_socket_console(record,errors),'http':revoked_http}
        if record.get('exceptions') or any(index not in auth['http'] and entry not in permitted for index,entry in enumerate(raw_responses)) or any(not isinstance(entry,dict) or entry.get('type')=='error' and index not in auth['console'] and entry not in permitted or entry.get('type')=='warning' and entry not in permitted and not known_warning(entry) for index,entry in enumerate(raw_console)):errors.append('Raw native errors/warnings have no approved exact diagnostic accounting')
        if not isinstance(record.get('unhandledRejections'),list) or record['unhandledRejections']:errors.append('Unhandled promise rejection trace missing or nonempty')
    return errors

def corpus_gaps(root:Path,proof:dict,expected:dict,lane:str,*,derived_behaviours:set[str]|None=None):
    if lane=='endpoint-faults':
        for relative in REPLAY_SOURCES:
            path=root/relative
            if not path.is_file() or proof.get('consumed_inputs',{}).get(relative)!=sha256(path):return ['Offline row replay source missing or changed: '+relative]
        import discovery_evidence as loaded_discovery
        import flat_package as loaded_flat_package
        for relative,path in [('tools/corpus_evidence.py',Path(__file__).resolve()),('tools/discovery_evidence.py',Path(loaded_discovery.__file__).resolve()),('tools/flat_package.py',Path(loaded_flat_package.__file__).resolve())]:
            if sha256(path)!=proof['consumed_inputs'][relative]:return ['Loaded replay qualifier source differs: '+relative]
    if lane not in ['endpoint-faults','scripted-recovery']:return ['Unknown corpus evidence lane']
    servers=required_servers()
    errors=[];seen=set();live_visibility=set();cache={};required={(minor,identifier) for minor in servers for identifier in case_ids(lane)}
    for test in proof.get('tests',[]):
        try:
            references=test['corpus_evidence'];loaded={};paths={}
            for kind in ['summary','offline','receipt','program',*[name for name in FIXTURE_FILES if name in references]]:
                reference=references[kind];path=confined(root,reference['path']);relative=path.relative_to(root).as_posix()
                if not path.is_relative_to((root/'.test-results/rig-receipts').resolve()) or proof.get('consumed_inputs',{}).get(relative)!=reference['sha256']:raise ValueError('Actual corpus artifact missing, changed or not execution-bound')
                cache_key=(relative,reference['sha256'])
                if cache_key not in cache:
                    encoded=path.read_bytes()
                    if hashlib.sha256(encoded).hexdigest()!=reference['sha256']:raise ValueError('Actual corpus artifact missing, changed or not execution-bound')
                    cache[cache_key]=json.loads(encoded)
                loaded[kind]=cache[cache_key];paths[kind]=path
            directory=paths['summary'].parent
            if paths['summary'].name!='run-summary.json' or paths['offline']!=directory/'offline-receipt.json' or paths['program']!=directory/'journeys/program-receipt.json' or paths['receipt']!=directory/'journeys'/('endpoint-corpus-receipt.json' if lane=='endpoint-faults' else 'scripted-recovery-receipt.json'):raise ValueError('Corpus runtime summary and raw records must belong to the same actual run')
            summary=loaded['summary'];minor='.'.join(str(summary['runtimeVersion']).split('.')[:2])
            if any(paths[name]!=directory/name for name in FIXTURE_FILES if name in paths):raise ValueError('Fixture reports belong to a different actual run')
            from server_log_evidence import bound_errors
            log_issues=bound_errors(summary,directory,root,proof.get('consumed_inputs',{}))
            if log_issues:raise ValueError('; '.join(log_issues))
            fixture_issues=fixture_report_errors(summary,loaded,references)
            if fixture_issues:raise ValueError('; '.join(fixture_issues))
            if summary.get('releaseEligible') is not True or any(summary.get('identity',{}).get(key)!=expected[key] for key in ['version','sourceSha256','dllSha256','zipSha256']) or summary.get('pluginDllSha256')!=expected['dllSha256'] or summary.get('pluginZipSha256')!=expected['zipSha256']:raise ValueError('Corpus installed runtime identity differs from exact candidate')
            offline=loaded['offline']
            if offline.get('passed') is not True or type(offline.get('sampleCount')) is not int or offline['sampleCount']<1:raise ValueError('Actual offline monitoring missing')
            identifiers=test['behaviours']
            if not isinstance(identifiers,list) or len(identifiers)!=1:raise ValueError('Corpus test must identify exactly one atomic behavior')
            identifier=identifiers[0];key=(minor,identifier)
            if key not in required or key in seen:raise ValueError('Unexpected or duplicate runtime/corpus case')
            seen.add(key)
            raw=loaded['receipt'];matches=[record for record in raw.get('results',[]) if record_id(record,lane)==identifier]
            raw_ids=[record_id(record,lane) for record in raw.get('results',[])]
            if len(raw_ids)!=len(case_ids(lane)) or set(raw_ids)!=set(case_ids(lane)):raise ValueError('Raw corpus must contain every required atomic case exactly once')
            if raw.get('passed') is not True or len(matches)!=1:raise ValueError('Complete actual raw corpus did not pass or atomic record is ambiguous')
            if lane=='scripted-recovery' and matches[0].get('name')=='server-restart':
                _,http,sockets=scripted_restart_proofs((matches[0].get('observations') or {}).get('journey') or {})
                for native in http+sockets:
                    for artifact in native.get('controlArtifacts',{}).values():
                        actual=confined(directory,artifact['relativePath']);relative=actual.relative_to(root).as_posix()
                        if proof.get('consumed_inputs',{}).get(relative)!=sha256(actual):raise ValueError('Actual owned restart control artifact is outside the consumed input closure')
            # These two producers launch Chromium explicitly. A record-supplied
            # engine label cannot expand the WebKit-only startup policy.
            startup_context=context_for_run(root,directory,summary,proof.get('consumed_inputs',{}),'chromium',matches[0].get('setup'))
            auth_context=(root,directory,summary,proof.get('consumed_inputs',{})) if identifier=='VF-0431' else None
            issues=record_errors(matches[0],lane,directory,expected['dllSha256'],startup_context=startup_context,replay_root=root,auth_context=auth_context)
            if issues:raise ValueError('; '.join(issues))
            program_name='endpoint-faults' if lane=='endpoint-faults' else 'scripted-recovery'
            records=[record for record in loaded['program'].get('records',[]) if record.get('name')==program_name]
            if len(records)!=1 or records[0].get('status')!='pass' or records[0].get('observations',{}).get('results')!=raw.get('results'):raise ValueError('Raw corpus differs from the actual completed program execution')
            if test.get('passed') is not True or test.get('control') or test.get('skipped') or test.get('todo'):
                raise ValueError('Atomic corpus outcome requires a passing positive execution')
            if lane=='scripted-recovery' and identifier=='VF-0428' and 'newDeviceVisibility' in matches[0]['observations']:
                live_visibility.add(minor)
        except (KeyError,TypeError,AttributeError,ValueError,OSError) as error:errors.append(str(error))
    missing=required-seen
    if missing:errors.append(f'Missing {len(missing)} distinct required runtime/{lane} executions')
    if derived_behaviours is not None and lane=='endpoint-faults' and not errors:
        startup_cases={(minor,case) for minor in servers for case in ('VF-0151','VF-0167')}
        if startup_cases and startup_cases<=seen:derived_behaviours.add('VF-0021')
        settings_cases={(minor,'VF-0151') for minor in servers}
        if settings_cases and settings_cases<=seen:derived_behaviours.add('VF-0377')
    if derived_behaviours is not None and lane=='scripted-recovery' and not errors and servers and live_visibility==set(servers):
        derived_behaviours.add('VF-0022')
    return errors
