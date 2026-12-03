import base64, copy, unittest
from pathlib import Path
import native_auth_evidence as evidence

class SeededConnectingCloseTests(unittest.TestCase):
    def test_only_the_verified_signout_close_joins_the_old_socket_and_warning(self):
        base='http://127.0.0.1:8197/jellyfin/'
        url=base.replace('http:','ws:')+'socket'
        source=base+'web/'+evidence.FILES['sdk']
        observer='velvetfin-test-instrumentation://native-socket-close/init.js'
        terminal='WebSocket is closed before the connection is established.'
        token='a'*64
        tokens=[{'parameter':'apikey','sha256':token}]
        request='connecting'
        document={'frameId':'frame','loaderId':'loader'}
        join={'closeIndex':0,'requestId':request,'socketIndex':0,'errorIndex':0,'consoleIndex':0,
              'callerScriptId':'sdk',**document}
        stack='\n'.join(['Error',f'    at WebSocket.close ({observer}:6:129)',
                         f'    at e.value ({source}:2:674396)',f'    at e.value ({source}:2:57083)',
                         f'    at {source}:2:515473','    at async Promise.allSettled (index 1)'])
        frames=[dict(scriptId='sdk',url=source,functionName=name,lineNumber=1,columnNumber=column)
                for name,column in [('value',672564),('',673539)]]
        fixture=dict(
            action=dict(tokenSha256=token,start=1100,completedAt=1500,revocationControl={'startedAt':1490}),
            completed=[(dict(wallTime=wall,timestamp=stamp,**document),dict(status=204,timestamp=end))
                       for wall,stamp,end in [(1.11,2.11,2.201),(1.18,2.18,2.202)]],
            trace=dict(closeCapture=dict(url=observer,calls=[dict(before=0,after=2,at=1200,executionContextId=7,
                                                                  url=url,tokens=tokens,stack=stack)]),
                       sockets=[dict(kind='created',at=1196,url=url,tokens=tokens,
                                     initiator={'type':'script','stack':{'callFrames':frames}}),
                                dict(kind='error',at=1203,timestamp=2.203,errorMessage=terminal),
                                dict(kind='closed',at=1204,timestamp=2.204)]),
            evidence=dict(issues=[],joins=[join]),
            raw=dict(sockets=[dict(url=url,playwrightGuid='old-browser',createdAt=1197,closedAt=1205,
                                    sentFrames=0,receivedFrames=0,errors=[terminal])],
                     authenticationSockets=[dict(url=url,playwrightGuid='old-browser',at=1198,tokens=tokens)],
                     console=[dict(type='warning',url=observer,at=1203,
                                   text=f"WebSocket connection to '{url}' failed: {terminal}")]))
        for event in fixture['trace']['sockets']:
            event['requestId']=request
        scripts={'sdk':dict(kind='sdk',sha256=evidence.PINS['sdk'],executionContextId=7,url=source)}

        def proof(case,owns_document=True):
            return evidence.seeded_connecting_close(case['raw'],case['trace'],scripts,base,case['action'],case['completed'],
                                                    case['evidence'],lambda *args: owns_document)

        expected=dict(kind='seeded-native-connecting-close',requestId=request,socketIndex=0,errorIndex=0,consoleIndex=0)
        self.assertEqual(proof(fixture),expected)
        delivered=copy.deepcopy(fixture)
        delivered['trace']['closeCapture']['calls'][0]['receivedAt']=1204
        delivered['trace']['sockets'][0]['at']=1202
        delivered['raw']['sockets'][0]['createdAt']=1202
        delivered['raw']['authenticationSockets'][0]['at']=1202
        self.assertEqual(proof(delivered),expected,
                         'the verified close binding can arrive after the native creation event and renderer close')
        for label,mutation in (
            ('creation after binding',lambda case:case['trace']['closeCapture']['calls'][0].update(receivedAt=1201)),
            ('creation after action',lambda case:case['action'].update(completedAt=1201)),
            *[(f'malformed receipt {value!r}',lambda case,value=value:case['trace']['closeCapture']['calls'][0].update(receivedAt=value))
              for value in (None,True,'1204',float('nan'),float('inf'))],
        ):
            with self.subTest(delivery_control=label):
                changed=copy.deepcopy(delivered);mutation(changed)
                self.assertIsNone(proof(changed))
        before_open=copy.deepcopy(fixture)
        before_open['evidence']['joins'][0]['hostAt']=1192
        self.assertIsNone(proof(before_open),'the renderer clock alone would put the close after socket creation')
        skewed=copy.deepcopy(fixture)
        skewed['trace']['closeCapture']['calls'][0]['at']=1208
        skewed['evidence']['joins'][0]['hostAt']=1200
        for send,_ in skewed['completed']:
            send['wallTime']+=.008
        self.assertEqual(proof(skewed),expected)
        late_upgrade=copy.deepcopy(fixture)
        late_upgrade['trace']['sockets'].extend([
            dict(kind='willSend',requestId=request,at=1200,wallTime=1.2,timestamp=2.200),
            dict(kind='handshake',requestId=request,at=1203,status=101,timestamp=2.2035),
        ])
        self.assertEqual(proof(late_upgrade),{**expected,'kind':'seeded-native-connecting-late-upgrade'})
        skewed_upgrade=copy.deepcopy(late_upgrade)
        skewed_upgrade['trace']['closeCapture']['calls'][0]['at']=1208
        skewed_upgrade['trace']['sockets'][-2]['wallTime']=1.208
        skewed_upgrade['completed']=copy.deepcopy(skewed['completed'])
        skewed_upgrade['evidence']['joins'][0]['hostAt']=1200
        self.assertEqual(proof(skewed_upgrade),{**expected,'kind':'seeded-native-connecting-late-upgrade'})
        self.assertIsNone(proof(late_upgrade,owns_document=False))
        for label,mutation in [
            ('upgrade before the browser error',lambda v:v['trace']['sockets'][-1].update(timestamp=2.2025)),
            ('upgrade after terminal close',lambda v:v['trace']['sockets'][-1].update(timestamp=2.2045)),
            ('already revoked when handshake sent',lambda v:v['trace']['sockets'][-2].update(timestamp=2.2015)),
            ('upgrade sent before logout began',lambda v:v['trace']['sockets'][-2].update(timestamp=2.179)),
            ('upgrade not successful',lambda v:v['trace']['sockets'][-1].update(status=403)),
            ('duplicate upgrade',lambda v:v['trace']['sockets'].append(copy.deepcopy(v['trace']['sockets'][-1]))),
            ('duplicate network send',lambda v:v['trace']['sockets'].append(copy.deepcopy(v['trace']['sockets'][-2]))),
            ('native peer frame',lambda v:v['trace']['sockets'].append(dict(kind='frame',requestId=request))),
            ('browser outbound frame',lambda v:v['raw']['sockets'][0].update(sentFrames=1)),
            ('wrong session',lambda v:v['action'].update(tokenSha256='b'*64)),
            ('other loader',lambda v:v['evidence']['joins'][0].update(loaderId='other')),
        ]:
            with self.subTest(late_upgrade=label):
                changed=copy.deepcopy(late_upgrade)
                mutation(changed)
                self.assertIsNone(proof(changed))
        already_revoked=copy.deepcopy(fixture)
        already_revoked['completed'][0][1]['timestamp']=2.190
        self.assertEqual(proof(already_revoked),expected)
        self.assertIsNone(proof(fixture,owns_document=False))
        for label,mutation in [
            ('unverified observer',lambda v:v['evidence'].update(issues=['late observer'])),
            ('ambiguous verified join',lambda v:v['evidence']['joins'].append(copy.deepcopy(join))),
            ('other renderer',lambda v:v['evidence']['joins'][0].update(loaderId='foreign')),
            ('other token',lambda v:v['action'].update(tokenSha256='b'*64)),
            ('other SDK caller',lambda v:v['trace']['closeCapture']['calls'][0].update(stack=stack.replace('674396','674714'))),
            ('already open',lambda v:v['trace']['closeCapture']['calls'][0].update(before=1)),
            ('revocation sent after the call',lambda v:v['completed'][1][0].update(wallTime=1.201)),
            ('revocation failed',lambda v:v['completed'][1][1].update(status=401)),
            ('revocation response after old-token control',lambda v:v['completed'][1][1].update(timestamp=2.491)),
            ('native upgrade',lambda v:v['trace']['sockets'].append(dict(kind='handshake',status=101,requestId=request))),
            ('browser traffic',lambda v:v['raw']['sockets'][0].update(receivedFrames=1)),
            ('unrelated warning',lambda v:v['raw']['console'][0].update(text='different warning')),
            ('unbound browser socket',lambda v:v['raw']['authenticationSockets'][0].update(playwrightGuid='other')),
        ]:
            with self.subTest(label=label):
                changed=copy.deepcopy(fixture)
                mutation(changed)
                self.assertIsNone(proof(changed))


class SeededLogoutHttpTests(unittest.TestCase):
    def test_seeded_literal_null_requires_the_exact_native_endpoint_and_two_completed_revokes(self):
        base='http://127.0.0.1:8197/jellyfin/'
        names={'System/Info':618036,'UserViews':662869,'SyncPlay/List':587524,'Items/'+'a'*32+'/Ancestors':275326}
        for endpoint,callee in names.items():
            with self.subTest(endpoint=endpoint):
                url=base+endpoint
                headers=dict(queryParameters=[],deviceIdSha256='1'*64,
                             headerSha256={'authorization':'2'*64},
                             tokens=[{'header':'authorization','sha256':evidence.sha(b'null')}])
                scripts={kind:{'kind':kind,'url':base+'web/'+name} for kind,name in evidence.FILES.items()}
                def frame(kind,name,col,line=1):
                    return dict(scriptId=kind,url=scripts[kind]['url'],functionName=name,lineNumber=line,columnNumber=col)
                request=dict(requestId='native',method='GET',url=url,at=1230,wallTime=1.229,timestamp=2.229,
                             frameId='frame',loaderId='loader',**headers,
                             initiator={'type':'script','stack':{'callFrames':[frame('sdk','value',callee)],
                                         'parent':{'callFrames':[frame('main','s.logout',230393)]}}})
                response=dict(requestId='native',url=url,frameId='frame',loaderId='loader',status=401,timestamp=2.232)
                browser=dict(method='GET',url=url,status=401,body=None,at=1232,nativeRequestId='native',requestGuid='browser')
                sent=dict(method='GET',url=url,at=1233,requestGuid='browser',**headers)
                raw=dict(authenticationActions=[{'tokenSha256':'3'*64}],requests=[browser],authenticationRequests=[sent],
                         badResponses=[dict(url=url,status=401,at=1234)],
                         console=[dict(url=url,at=1235,type='error',text='Failed to load resource: the server responded with a status of 401 (Unauthorized)')])
                phase=dict(lower=1050,upper=1400)
                action=dict(start=1100,completedAt=1250,preRevocationControl={'deviceIdSha256':'1'*64})
                trace=dict(requests=[request],responses=[response])
                completed=[({'frameId':'frame','loaderId':'loader'},{'timestamp':2.2}),
                           ({'frameId':'frame','loaderId':'loader'},{'timestamp':2.228})]
                def join(values):
                    r,t,p,a,c=values
                    return evidence.seeded_logout_http(r,t,scripts,base,p,a,c,lambda *_:True)
                values=(raw,trace,phase,action,completed)
                self.assertEqual(join(values),[dict(httpIndex=0,consoleIndex=0,requestId='native',kind='seeded-literal-null')])
                for change in (
                    lambda r,t,p,a,c: c[1][1].update(timestamp=2.230),
                    lambda r,t,p,a,c: c.pop(),
                    lambda r,t,p,a,c: t['responses'][0].update(loaderId='foreign'),
                    lambda r,t,p,a,c: t['requests'][0]['initiator']['stack']['callFrames'][0].update(columnNumber=1),
                    lambda r,t,p,a,c: t['requests'][0]['initiator']['stack']['parent']['callFrames'][0].update(functionName='refresh'),
                    lambda r,t,p,a,c: r['authenticationRequests'][0].update(deviceIdSha256='4'*64),
                    lambda r,t,p,a,c: r['authenticationRequests'][0].update(tokens=[]),
                    lambda r,t,p,a,c: r['authenticationRequests'][0].update(queryParameters=[{'name':'userId'}]),
                    lambda r,t,p,a,c: r['requests'].append({**browser,'nativeRequestId':'another'}),
                    lambda r,t,p,a,c: r['requests'].append({**browser,'url':base+'System/Only'}),
                    lambda r,t,p,a,c: r['console'].append({**raw['console'][0]}),
                    lambda r,t,p,a,c: p.update(upper=1234),
                    lambda r,t,p,a,c: a.update(completedAt=1231),
                ):
                    altered=copy.deepcopy(values)
                    change(*altered)
                    self.assertEqual(join(altered),[],change)

                resize = 'native:78701.10911a248782664da343.chunk.js'
                query_core = 'native:node_modules.@tanstack.query-core.bundle.js'
                query_fn = {'System/Info': (resize, 0, 78612), 'UserViews': (resize, 0, 76586),
                            'SyncPlay/List': ('main', 1, 389735),
                            'Items/'+'a'*32+'/Ancestors': (resize, 0, 5400)}.get(endpoint)
                if not query_fn:
                    continue
                scripts[resize] = {'kind': resize, 'url': base + 'web/' + resize.removeprefix('native:'),
                                   'sha256': 'e1d543f94450b1d8d58f5021527b42d36675798064df2e7702c6a37d74ec6e08'}
                scripts[query_core] = {'kind': query_core, 'url': base + 'web/' + query_core.removeprefix('native:'),
                                       'sha256': 'efd6fb458620923fc1dc34b5407761697a07a4895b48d907b37b8e072bc716c0'}
                kind, line, column = query_fn
                query = {**frame(kind, 'queryFn', column), 'lineNumber': line}
                task = {'description': 'postMessage', 'callFrames': [{**frame(resize, '', 71595), 'lineNumber': 0}],
                        'parent': {'description': 'requestAnimationFrame',
                                   'callFrames': [{**frame(resize, '', 71193), 'lineNumber': 0}]}}
                chain = {'description': 'Promise.then',
                         'callFrames': [frame('sdk', 'value', callee), query, frame(query_core, 'm', 49912),
                                        frame(query_core, 'w', 94319), frame(query_core, 'start', 95085)], 'parent': task}
                request['initiator']['stack'] = {'callFrames': [frame('axios', 'xhr', 47637)], 'parent': chain}
                self.assertEqual(join(values), [
                    dict(httpIndex=0, consoleIndex=0, requestId='native', kind='seeded-literal-null')])
                for entry, field, wrong in [
                    (query, 'columnNumber', column+1), (chain['callFrames'][2], 'columnNumber', 49913),
                    (chain, 'description', 'postMessage'), (task, 'description', 'setTimeout'),
                    (task['parent'], 'description', 'Promise.then'), (task['parent']['callFrames'][0], 'columnNumber', 71192),
                    (scripts[resize], 'sha256', '0'*64), (scripts[query_core], 'sha256', '0'*64),
                ]:
                    with self.subTest(altered=field, value=wrong):
                        original = entry[field]
                        entry[field] = wrong
                        try:
                            self.assertEqual(join(values), [])
                        finally:
                            entry[field] = original
                self.assertEqual(evidence.seeded_logout_http(raw, trace, scripts, base, phase, action, completed,
                                                             lambda *_: False), [])
                query_changes = [
                    lambda r,t,p,a,c:r['requests'][0].update(requestGuid='other'),
                    lambda r,t,p,a,c:t['requests'][0].update(requestId='other'),
                    lambda r,t,p,a,c:t['requests'][0].update(loaderId='other'),
                    lambda r,t,p,a,c:t['responses'][0].update(status=200),
                    lambda r,t,p,a,c:r['authenticationRequests'][0].update(tokens=[]),
                    lambda r,t,p,a,c:r['authenticationRequests'][0].update(queryParameters=[{'name':'extra'}]),
                    lambda r,t,p,a,c:a.update(completedAt=1231),
                    lambda r,t,p,a,c:c[1][1].update(timestamp=2.230),
                    lambda r,t,p,a,c:t['requests'][0]['initiator']['stack']['parent']['callFrames'].reverse(),
                    lambda r,t,p,a,c:t['requests'][0]['initiator']['stack']['parent']['callFrames'][0].update(columnNumber=callee+1),
                    lambda r,t,p,a,c:t['requests'][0]['initiator']['stack']['parent']['callFrames'][1].update(url=base+'web/foreign.js'),
                ]
                for mutate in query_changes:
                    changed=copy.deepcopy(values);mutate(*changed)
                    self.assertEqual(join(changed),[])
                if endpoint.endswith('/Ancestors'):
                    for wrong in ['Items/'+'a'*31+'/Ancestors','Items/'+'g'*32+'/Ancestors',endpoint+'?extra=true',endpoint+'/']:
                        changed=copy.deepcopy(values);r,t,p,a,c=changed
                        for row in [*r['requests'],*r['authenticationRequests'],*r['badResponses'],*r['console'],*t['requests'],*t['responses']]:
                            row['url']=base+wrong
                        self.assertEqual(join(changed),[],wrong)

                core = 'native:node_modules.core-js.bundle.js'
                scheduler = 'native:1133.bundle.js'
                react = 'native:node_modules.react-dom.bundle.js'
                mui = 'native:node_modules.@mui.material.bundle.js'
                transition = 'native:node_modules.react-transition-group.bundle.js'
                native_pins = {
                    core: '3e38f9b6d20304dc1b72a30591a77c7cac5f2c307895a78f7710a689bdb1d02f',
                    scheduler: 'acf3ff02ba2b49462bddc149e77c54a6c6d9ced6bb454a270f8abe2e335d05d5',
                    react: 'd40ac0dd2fca0fa59eba45b1205c416950173bcd493af3ae237be2c7961da78c',
                    mui: '847f30b3ac3d7a6f6eddab89f1ddf4d1c89dacc399d21b6c448455f97db7649d',
                    transition: '828cc469bddfa76e117e7495ebd606bd4e77e24183cb6d114f60059e4b1d9e1b',
                }
                for kind, pin in native_pins.items():
                    scripts[kind] = {'kind': kind, 'url': base+'web/'+kind.removeprefix('native:'), 'sha256': pin}
                scripts['instrumentation'] = {'kind': 'instrumentation', 'url': 'velvetfin-test-instrumentation://metrics/init.js'}
                common = [frame(core, 'setImmediate', 73390, 0), frame(scheduler, 'x', 48912),
                          frame(scheduler, '$', 49104), frame(scheduler, 't.unstable_scheduleCallback', 50567),
                          frame(react, 'Ps', 114341), frame(react, 'rs', 103205), frame(react, 'ts', 102535)]
                mui_task = {'description': 'postMessage', 'callFrames': common+[frame(react, 'Ku', 65617), frame(mui, 'e', 721793, 0)]}
                timer = {'description': 'setTimeout', 'callFrames': [frame('instrumentation', 'window.setTimeout', 5, 55),
                         frame(mui, '', 114013, 0), frame(react, 'ri', 93060), frame(react, 'Ss', 113005),
                         frame(react, '', 111782), frame(react, 'ws', 111842), frame(react, 'is', 105658),
                         frame(react, 'Bl', 46686), frame(react, '', 103086)]}
                exited_task = {'description': 'postMessage', 'callFrames': common+[
                    frame(react, 'enqueueSetState', 69088), frame(scheduler, 'b.setState', 41338),
                    frame(transition, 'e.handleExited', 8412, 0), frame('instrumentation', '', 118, 55)], 'parent': timer}
                for family, task in [('mui-effect', mui_task), ('mui-exited', exited_task)]:
                    with self.subTest(endpoint=endpoint, family=family):
                        request['initiator']['stack']['parent'] = {**chain, 'parent': task}
                        if endpoint.endswith('/Ancestors'):
                            self.assertEqual(join(values), [], 'new MUI paths cannot authorize Ancestors')
                            continue
                        self.assertEqual(join(values), [dict(httpIndex=0, consoleIndex=0, requestId='native', kind='seeded-literal-null')])
                        for mutate in query_changes:
                            changed=copy.deepcopy(values);mutate(*changed)
                            self.assertEqual(join(changed), [])
                        changed=copy.deepcopy(values);changed[4].pop()
                        self.assertEqual(join(changed), [], 'both completed revokes remain required')
                        parts = [task]+([task['parent']] if task.get('parent') else [])
                        for part in parts:
                            for entry in part['callFrames']:
                                for field, wrong in [('columnNumber', entry['columnNumber']+1), ('lineNumber', entry['lineNumber']+1), ('functionName', 'foreign')]:
                                    original=entry[field];entry[field]=wrong
                                    try:self.assertEqual(join(values), [], (family, field))
                                    finally:entry[field]=original
                            part['callFrames'].reverse()
                            try:self.assertEqual(join(values), [], 'native frame order is exact')
                            finally:part['callFrames'].reverse()
                        used={entry['scriptId'] for part in parts for entry in part['callFrames']}
                        for kind in used.intersection(native_pins):
                            original=scripts[kind]['sha256'];scripts[kind]['sha256']='0'*64
                            try:self.assertEqual(join(values), [], kind)
                            finally:scripts[kind]['sha256']=original
                        scripts['wrong-core']={**scripts[core], 'sha256':'0'*64}
                        try:
                            for part in parts:
                                part['callFrames'].insert(0,{**frame(core,'setImmediate',73390,0),'scriptId':'wrong-core'})
                                try:self.assertEqual(join(values), [], 'a wrong-hash extra frame cannot disappear from the exact lineage')
                                finally:part['callFrames'].pop(0)
                            promise=request['initiator']['stack']['parent']
                            promise['callFrames'].append({**frame(core,'setImmediate',73390,0),'scriptId':'wrong-core'})
                            try:self.assertEqual(join(values), [], 'an extra wrong-hash Promise frame cannot disappear after the required anchors')
                            finally:promise['callFrames'].pop()
                        finally:
                            del scripts['wrong-core']
                        ending=parts[-1]
                        for extra in [{}, {'description':'setTimeout','callFrames':[frame(react,'Ku',65617)]}]:
                            ending['parent']=extra
                            try:self.assertEqual(join(values), [], 'an extra async ancestor cannot qualify')
                            finally:del ending['parent']
                        if task.get('parent'):
                            original=task['parent']['description'];task['parent']['description']='requestAnimationFrame'
                            try:self.assertEqual(join(values), [], 'transition completion needs its exact native timer')
                            finally:task['parent']['description']=original
                        self.assertEqual(evidence.seeded_logout_http(raw, trace, scripts, base, phase, action, completed,
                                                                   lambda *_:False), [])

    def test_seeded_native_bitrate_pair_requires_the_prior_sign_in_and_exact_source(self):
        base = 'http://127.0.0.1:8197/jellyfin/'
        login_kind = 'native:session-login.6addd55f3321bb7b4f28.chunk.js'
        scripts = {kind: {'kind': kind, 'url': base + 'web/' + name} for kind, name in evidence.FILES.items()}
        scripts[login_kind] = {'kind': login_kind, 'url': base + 'web/' + login_kind.removeprefix('native:')}
        scripts['instrumentation'] = {'kind': 'instrumentation', 'url': 'velvetfin-test-instrumentation://metrics/init.js'}

        def frame(kind, name, column, line=1):
            return {'scriptId': kind, 'url': scripts[kind]['url'], 'functionName': name,
                    'lineNumber': line, 'columnNumber': column}

        def timer_parent():
            return {'callFrames': [frame('main', 'value', 241985), frame('main', 'd', 224662),
                                   frame('main', 'l', 224376), frame('main', 'e.onAuthenticated', 229003)],
                    'parent': {'callFrames': [frame(login_kind, 'I', 3932)]}}

        def endpoint_stack():
            return {'callFrames': [frame('instrumentation', 'XMLHttpRequest.send', 225, 14)],
                    'parent': {'callFrames': [frame('sdk', 'value', 616715), frame('main', 'c', 462687),
                                              frame('main', '', 242021)], 'parent': timer_parent()}}

        def bitrate_stack():
            return {'callFrames': [frame('instrumentation', 'XMLHttpRequest.send', 225, 14),
                                   frame('main', '', 462179), frame('main', '', 461263),
                                   frame('main', 'l', 462193), frame('main', 'u', 462318),
                                   frame('main', '', 462763)],
                    'parent': {'callFrames': [frame('main', 'c', 462705), frame('main', '', 242021)],
                               'parent': timer_parent()}}

        old_user, new_user, old_token, new_token = '1' * 32, '2' * 32, '3' * 64, '4' * 64
        server = '7' * 32
        before = {'kind': 'sign-in', 'completed': True, 'start': 970, 'completedAt': 1000,
                  'userId': old_user, 'tokenSha256': old_token, 'serverId': server,
                  'nativeIdentity': {'uid': old_user, 'userId': old_user, 'serverId': server}}
        action = {'kind': 'sign-out', 'completed': True, 'start': 1100, 'completedAt': 1250,
                  'userId': old_user, 'tokenSha256': old_token, 'nativeBefore': {'uid': old_user, 'serverId': server},
                  'preRevocationControl': {'deviceIdSha256': '5' * 64}}
        phase = {'start': action['start'], 'lower': 1050, 'upper': 1400, 'oldUser': old_user, 'newUser': new_user,
                 'oldToken': old_token, 'newToken': new_token}
        completed = [({'frameId': 'frame', 'loaderId': 'loader'}, {'timestamp': timestamp}) for timestamp in (2.2, 2.228)]
        raw = {'authenticationActions': [before, action], 'requests': [], 'authenticationRequests': [],
               'badResponses': [], 'console': []}
        trace = {'requests': [], 'responses': []}
        expected = []
        for index, (path, query, stack) in enumerate((
            ('System/Endpoint', '', endpoint_stack()),
            ('Playback/BitrateTest', '?Size=500000', bitrate_stack()),
        )):
            path_url, browser_url = base + path, base + path + query
            request_id, guid = f'native-{index}', f'browser-{index}'
            at, timestamp = 1230 + 8 * index, 2.229 + .008 * index
            headers = {'queryParameters': [{'name': 'Size', 'sha256': evidence.sha(b'500000')}] if query else [],
                       'deviceIdSha256': '5' * 64, 'headerSha256': {'authorization': '6' * 64},
                       'tokens': [{'header': 'authorization', 'sha256': evidence.sha(b'null')}]}
            raw['requests'].append({'method': 'GET', 'url': browser_url, 'status': 401, 'body': None,
                                    'at': at, 'nativeRequestId': request_id, 'requestGuid': guid})
            raw['authenticationRequests'].append({'method': 'GET', 'url': path_url, 'at': at,
                                                  'requestGuid': guid, **copy.deepcopy(headers)})
            raw['badResponses'].append({'url': browser_url, 'status': 401, 'at': at + 4})
            raw['console'].append({'url': browser_url, 'at': at + 5, 'type': 'error',
                                   'text': 'Failed to load resource: the server responded with a status of 401 (Unauthorized)'})
            trace['requests'].append({'requestId': request_id, 'method': 'GET', 'url': path_url, 'at': at,
                                      'wallTime': at / 1000, 'timestamp': timestamp, 'frameId': 'frame', 'loaderId': 'loader',
                                      'initiator': {'type': 'script', 'stack': stack}, **copy.deepcopy(headers)})
            trace['responses'].append({'requestId': request_id, 'url': path_url, 'status': 401,
                                       'timestamp': timestamp + .003, 'frameId': 'frame', 'loaderId': 'loader'})
            expected.append({'httpIndex': index, 'consoleIndex': index,
                             'requestId': request_id, 'kind': 'seeded-literal-null'})

        def join(values, current_stack=lambda *_: True, verify_issuer=lambda *_: True,
                 read_actor_artifact=lambda _: {'Id': old_user}):
            r, t, p, a, c = values
            return evidence.seeded_logout_http(r, t, scripts, base, p, a, c, current_stack,
                                               verify_issuer=verify_issuer,read_actor_artifact=read_actor_artifact)

        values = raw, trace, phase, action, completed
        self.assertEqual(join(values), expected)
        self.assertEqual(join(values, lambda request, *_: request['requestId'] == 'native-0'), [])
        self.assertEqual(join(values, lambda request, *_: request['requestId'] == 'native-1'), [])

        def query(r, t, values):
            browser_url = base + 'Playback/BitrateTest?' + '&'.join(f'{name}={value}' for name, value in values)
            for key in ('requests', 'badResponses', 'console'):
                r[key][1]['url'] = browser_url
            for captured in (r['authenticationRequests'][1], t['requests'][1]):
                captured['queryParameters'] = [{'name': name, 'sha256': evidence.sha(value.encode())}
                                               for name, value in values]

        def stack(t, index, depth=0):
            part = t['requests'][index]['initiator']['stack']
            for _ in range(depth):
                part = part['parent']
            return part['callFrames']

        for label, change in (
            ('prior sign-in missing', lambda r, t, p, a, c: r['authenticationActions'].pop(0)),
            ('prior sign-in is incomplete', lambda r, t, p, a, c: r['authenticationActions'][0].update(completed=False)),
            ('prior sign-in belongs to another actor', lambda r, t, p, a, c: r['authenticationActions'][0].update(userId=new_user)),
            ('prior sign-in belongs to another token', lambda r, t, p, a, c: r['authenticationActions'][0].update(tokenSha256=new_token)),
            ('prior sign-in finishes during logout', lambda r, t, p, a, c: r['authenticationActions'][0].update(completedAt=a['start']+1)),
            ('prior sign-in is no longer adjacent', lambda r, t, p, a, c: r['authenticationActions'].insert(1, {'kind': 'sign-out'})),
            ('no matching Endpoint request', lambda r, t, p, a, c: t['requests'].pop(0)),
            ('no direct Endpoint response', lambda r, t, p, a, c: t['responses'].pop(0)),
            ('no matching Bitrate console row', lambda r, t, p, a, c: r['console'].pop(1)),
            ('duplicate Bitrate console row', lambda r, t, p, a, c: r['console'].append(copy.deepcopy(r['console'][1]))),
            ('Endpoint response follows Bitrate start', lambda r, t, p, a, c: t['responses'][0].update(timestamp=t['requests'][1]['timestamp']+.001)),
            ('Bitrate query with a later test size', lambda r, t, p, a, c: query(r, t, [('Size', '1000000')])),
            ('Bitrate query key casing differs', lambda r, t, p, a, c: query(r, t, [('size', '500000')])),
            ('Bitrate query repeats an otherwise valid size', lambda r, t, p, a, c: query(r, t, [('Size', '500000')] * 2)),
            ('Bitrate query hash differs from the browser URL', lambda r, t, p, a, c: t['requests'][1]['queryParameters'][0].update(sha256=evidence.sha(b'1000000'))),
            ('Bitrate raw auth path includes the query', lambda r, t, p, a, c: r['authenticationRequests'][1].update(url=r['requests'][1]['url'])),
            ('Bitrate raw CDP response path includes the query', lambda r, t, p, a, c: t['responses'][1].update(url=r['requests'][1]['url'])),
            ('different Bitrate device', lambda r, t, p, a, c: t['requests'][1].update(deviceIdSha256='8' * 64)),
            ('different Bitrate loader', lambda r, t, p, a, c: t['responses'][1].update(loaderId='other')),
            ('Bitrate runs before both revocations', lambda r, t, p, a, c: c[-1][1].update(timestamp=t['requests'][1]['timestamp'])),
            ('wrong SDK Endpoint pin', lambda r, t, p, a, c: stack(t, 0, 1)[0].update(columnNumber=616713)),
            ('wrong main Endpoint call', lambda r, t, p, a, c: stack(t, 0, 1)[1].update(columnNumber=462705)),
            ('wrong main Bitrate fallback', lambda r, t, p, a, c: stack(t, 1)[-1].update(columnNumber=462740)),
            ('Bitrate l and u pins reversed', lambda r, t, p, a, c: stack(t, 1).__setitem__(slice(3, 5), stack(t, 1)[3:5][::-1])),
            ('timer scheduled by another main method', lambda r, t, p, a, c: stack(t, 0, 2)[0].update(columnNumber=241984)),
            ('wrong pinned authentication trigger', lambda r, t, p, a, c: stack(t, 0, 2)[-1].update(functionName='e.onAuthenticatedUnknown')),
            ('wrong native login chunk pin', lambda r, t, p, a, c: stack(t, 1, 3)[0].update(columnNumber=3933)),
        ):
            with self.subTest(label=label):
                changed = copy.deepcopy(values)
                change(*changed)
                self.assertEqual(join(changed), [])

        def resume_timer():
            return {'description': 'setTimeout',
                    'callFrames': [frame('main', 'value', 241985), frame('main', 'd', 224662),
                                   frame('main', '', 227713)],
                    'parent': {'description': 'Promise.then', 'callFrames': [frame('main', 'O', 227695)],
                               'parent': {'description': 'Promise.then', 'callFrames': [frame('main', 'O', 227025)],
                                          'parent': {'description': 'Promise.then',
                                                     'callFrames': [frame('main', 's.connectToServer', 231748),
                                                                    frame('main', 's.connectToServers', 231473)]}}}}

        resumed = copy.deepcopy(values)
        r, t, p, a, _ = resumed
        r['authenticationActions'].pop(0)
        p['bootstrap'] = {'kind': 'real authenticated persisted native session', 'verified': True, 'userId': old_user,
                          'serverId': server, 'tokenSha256': old_token, 'nativeIdentity': copy.deepcopy(before['nativeIdentity']),
                          'authenticationSource': {'endpoint': 'Users/AuthenticateByName', 'status': 200}}
        t['frameNavigations'] = [{'frameId': 'frame', 'loaderId': 'loader', 'url': base + 'web/', 'at': 990}]
        for request in t['requests']:
            request['initiator']['stack']['parent']['parent'] = resume_timer()
        self.assertEqual(join(resumed), expected)
        reloaded = copy.deepcopy(resumed)
        reloaded[1]['frameNavigations'].insert(0, {
            'frameId': 'frame', 'loaderId': 'initial-loader', 'url': base + 'web/', 'at': 980,
        })
        self.assertEqual(join(reloaded), expected,
                         'an earlier initial document does not replace the exact current Reload loader')
        for label, change in (
            ('tied latest loaders', lambda t: t['frameNavigations'].append({
                **t['frameNavigations'][-1], 'loaderId': 'ambiguous-loader'})),
            ('duplicate latest navigation', lambda t: t['frameNavigations'].append(
                copy.deepcopy(t['frameNavigations'][-1]))),
            ('current navigation has another URL', lambda t: t['frameNavigations'][-1].update(url=base+'elsewhere')),
            ('current navigation has a nonfinite clock', lambda t: t['frameNavigations'][-1].update(at=float('nan'))),
            ('current navigation has a boolean clock', lambda t: t['frameNavigations'][-1].update(at=True)),
        ):
            with self.subTest(reloaded_resume=label):
                changed = copy.deepcopy(reloaded)
                change(changed[1])
                self.assertEqual(join(changed), [])
        for label, change in [
            ('different boot actor', lambda r, t, p, a, c: p['bootstrap'].update(userId=new_user)),
            ('different boot token', lambda r, t, p, a, c: p['bootstrap'].update(tokenSha256=new_token)),
            ('different boot server', lambda r, t, p, a, c: p['bootstrap'].update(serverId='8' * 32)),
            ('unverified boot', lambda r, t, p, a, c: p['bootstrap'].update(verified=False)),
            ('boot source is not a native 200', lambda r, t, p, a, c: p['bootstrap']['authenticationSource'].update(status=401)),
            ('replaced boot document', lambda r, t, p, a, c: t['frameNavigations'][0].update(loaderId='reloaded')),
            ('second document before logout', lambda r, t, p, a, c: t['frameNavigations'].append(
                {**t['frameNavigations'][0], 'loaderId': 'later', 'at': 1010})),
            ('wrong first connect caller', lambda r, t, p, a, c: stack(t, 0, 5)[0].update(columnNumber=231740)),
            ('wrong start task', lambda r, t, p, a, c: t['requests'][1]['initiator']['stack']['parent']['parent'].update(
                description='Promise.then')),
            ('mixed timer ancestry', lambda r, t, p, a, c: t['requests'][1]['initiator']['stack']['parent'].update(
                parent=timer_parent())),
            ('later switch', lambda r, t, p, a, c: r['authenticationActions'].insert(0, copy.deepcopy(before))),
        ]:
            with self.subTest(label=label):
                changed = copy.deepcopy(resumed)
                change(*changed)
                self.assertEqual(join(changed), [])

        crossover = copy.deepcopy(resumed)
        r, t, p, a, c = crossover
        replacement={**before,'start':1251,'completedAt':1340,'userId':new_user,'tokenSha256':new_token}
        r['authenticationActions'].append(replacement)
        r['authenticationResponses']=[{'status':200,'at':1310,'fields':{'tokenSha256':new_token}}]
        t['frameNavigations'].append(dict(frameId='frame',loaderId='replacement',url=base+'web/',at=1262))
        t['documentRequests']=[dict(requestId='replacement',frameId='frame',loaderId='replacement',
                                    url=base+'web/',method='GET',at=1259,wallTime=1.258,timestamp=2.258)]
        t['requests'][1].update(at=1245,wallTime=1.245,timestamp=2.245)
        t['responses'][1]['timestamp']=2.253
        r['requests'][1]['at']=r['authenticationRequests'][1]['at']=1245
        r['badResponses'][1]['at']=r['console'][1]['at']=1254
        for _,done in c:
            done['status']=204
        self.assertEqual(join(crossover),expected)
        for label,change in [
            ('send exactly on completed sign-out',lambda r,t,p,a,c:t['requests'][1].update(wallTime=1.250)),
            ('send after completed sign-out',lambda r,t,p,a,c:t['requests'][1].update(wallTime=1.251)),
            ('predecessor does not exist',lambda r,t,p,a,c:t['responses'].pop(0)),
            ('first failure finishes after the send',lambda r,t,p,a,c:t['responses'][0].update(timestamp=2.246)),
            ('terminal follows the replacement send',lambda r,t,p,a,c:t['responses'][1].update(timestamp=2.260)),
            ('replacement rooted in a different frame',lambda r,t,p,a,c:t['documentRequests'][0].update(frameId='other')),
            ('fresh credentials appeared early',lambda r,t,p,a,c:r['authenticationResponses'][0].update(at=1252)),
            ('changed browser Authorization',lambda r,t,p,a,c:r['authenticationRequests'][1]['headerSha256'].update(authorization='9'*64)),
            ('changed paired Authorization',lambda r,t,p,a,c:[row['headerSha256'].update(authorization='9'*64)
              for row in (r['authenticationRequests'][1],t['requests'][1])]),
            ('changed literal null token',lambda r,t,p,a,c:t['requests'][1]['tokens'][0].update(sha256=old_token)),
            ('companion revocation failed',lambda r,t,p,a,c:c[1][1].update(status=401)),
        ]:
            with self.subTest(crossover=label):
                changed=copy.deepcopy(crossover)
                change(*changed)
                self.assertEqual(join(changed),[])
        self.assertEqual(join(crossover, verify_issuer=lambda *_: False),[])

        overlap = copy.deepcopy(values)
        r, t, p, a, c = overlap
        a['preRevocationControl']['headerSha256'] = {'authorization': '6' * 64}
        a['completedAt'] = 1270
        r['requests'][0]['status'] = 200
        r['badResponses'].pop(0)
        r['console'].pop(0)
        t['requests'][0].update(timestamp=2.101, wallTime=1.114)
        t['responses'][0].update(status=200, timestamp=2.219)
        t['requests'][1].update(timestamp=2.220, wallTime=1.233)
        t['responses'][1].update(timestamp=2.241)
        for post, done in c:
            post.update(timestamp=2.200)
            done.update(status=204)
        c[1][0]['timestamp'], c[0][1]['timestamp'] = 2.201, 2.221
        for at, browser, sent, request in zip((1115, 1234), r['requests'], r['authenticationRequests'], t['requests']):
            for row in (browser, sent, request):
                row['at'] = at
            for row in (sent, request):
                row['tokens'][0]['sha256'] = old_token
        for row in t['requests']:
            row['initiator']['stack']['parent']['parent']['description'] = 'setTimeout'
        stack(t, 1)[-1]['columnNumber'] = 462730
        accepted = [{**expected[1], 'httpIndex': 0, 'consoleIndex': 0,
                     'kind': 'seeded-bitrate-revocation-overlap'}]
        self.assertEqual(join(overlap), accepted)
        self.assertEqual(join(overlap, verify_issuer=lambda login: login is r['authenticationActions'][0]), accepted)
        self.assertEqual(join(overlap, verify_issuer=lambda *_: False), [])
        self.assertEqual(join(overlap, verify_issuer=None), [])
        for label, change in (
            ('Endpoint start is after the first logout send', lambda r,t,p,a,c: t['requests'][0].update(timestamp=2.201)),
            ('Endpoint completes before logout sends', lambda r,t,p,a,c: t['responses'][0].update(timestamp=2.199)),
            ('Endpoint response follows Bitrate send', lambda r,t,p,a,c: t['responses'][0].update(timestamp=2.222)),
            ('Bitrate send follows a revocation', lambda r,t,p,a,c: c[0][1].update(timestamp=2.218)),
            ('Bitrate finishes before both revocations', lambda r,t,p,a,c: t['responses'][1].update(timestamp=2.225)),
            ('companion revocation is incomplete', lambda r,t,p,a,c: c[1][1].update(status=200)),
            ('laundered Endpoint header', lambda r,t,p,a,c: (r['authenticationRequests'][0]['headerSha256'].update(authorization='9'*64),
                                                           t['requests'][0]['headerSha256'].update(authorization='9'*64))),
            ('wrong success callback', lambda r,t,p,a,c: stack(t,1)[-1].update(columnNumber=462763)),
            ('different native timer ancestry', lambda r,t,p,a,c: stack(t,1,2)[1].update(columnNumber=224663)),
            ('Endpoint host identity outside network wall time', lambda r,t,p,a,c: t['requests'][0].update(wallTime=1.001)),
        ):
            with self.subTest(overlap_control=label):
                changed = copy.deepcopy(overlap)
                change(*changed)
                self.assertEqual(join(changed), [])

        later = copy.deepcopy(resumed)
        r, t, p, a, _ = later
        r['authenticationActions'].insert(0, copy.deepcopy(before))
        p.pop('bootstrap')
        t['frameNavigations'][0]['loaderId'] = 'previous'
        t['frameNavigations'].append({'frameId': 'frame', 'loaderId': 'loader', 'url': base+'web/', 'at': 1050})
        t['documentRequests'] = [{'requestId': 'loader', 'loaderId': 'loader', 'frameId': 'frame',
                                  'method': 'GET', 'url': base+'web/', 'at': 1040, 'wallTime': 1.0403}]
        url = base + 'Users/' + old_user
        headers = {'tokens': [{'header': 'authorization', 'sha256': old_token}], 'queryParameters': [],
                   'headerSha256': {'authorization': '5'*64}, 'deviceIdSha256': '5'*64}
        a['preRevocationControl']['headerSha256'] = copy.deepcopy(headers['headerSha256'])
        legacy = evidence.LEGACY_APICLIENT_KIND
        scripts[legacy] = {'kind': legacy, 'url': base+'web/'+legacy.removeprefix('native:'),
                           'sha256': evidence.LEGACY_APICLIENT_SHA256}
        r['authenticationResponses'] = []
        r['authenticationCurrentUsers'] = [{'requestGuid': 'resumed-user', 'url': url, 'status': 200,
                                            'at': 1074, 'userId': old_user}]
        r['requests'].append({'method': 'GET', 'url': url, 'body': None, 'requestGuid': 'resumed-user',
                              'nativeRequestId': 'resumed-cdp', 'status': 200, 'at': 1068})
        r['authenticationRequests'].append({'method': 'GET', 'url': url, 'requestGuid': 'resumed-user',
                                           'at': 1068, **copy.deepcopy(headers)})
        t['requests'].append({'method': 'GET', 'url': url, 'requestId': 'resumed-cdp', 'frameId': 'frame',
                              'loaderId': 'loader', 'at': 1068, 'timestamp': 2.000,
                              'wallTime': 1.068, **copy.deepcopy(headers), 'initiator': {'type': 'script', 'stack': {
                                  'callFrames': [frame('instrumentation', 'window.fetch', 241, 11),
                                                 frame(legacy, 'k', 11095), frame(legacy, 'value', 14706),
                                                 frame(legacy, 'value', 19374), frame(legacy, 'value', 40188),
                                                 frame(legacy, 'value', 15938), frame('main', 'O', 227678)],
                                  'parent': resume_timer()['parent']['parent']}}})
        t['responses'].append({'status': 200, 'url': url, 'requestId': 'resumed-cdp', 'frameId': 'frame',
                               'loaderId': 'loader', 'timestamp': 2.003})
        self.assertEqual(join(later), expected)
        self.assertEqual(join(later, verify_issuer=lambda *_: False), [])
        self.assertEqual(join(later, read_actor_artifact=lambda _: None), [])
        self.assertEqual(join(later, read_actor_artifact=lambda _: {'Id': new_user}), [])
        self.assertEqual(join(later, current_stack=lambda row, *_: row['requestId']!='resumed-cdp'), [])
        for label, change in (
            ('no exact document GET', lambda r,t,p,a,c: t['documentRequests'].clear()),
            ('document send not in resumed session', lambda r,t,p,a,c: t['documentRequests'][0].update(wallTime=0.999)),
            ('foreign navigation root', lambda r,t,p,a,c: t['frameNavigations'][1].update(url=base+'elsewhere')),
            ('replaced later loader', lambda r,t,p,a,c: t['frameNavigations'].append({**t['frameNavigations'][1],
                                                                                      'loaderId': 'other', 'at': 1090})),
            ('native login issued again before the switch', lambda r,t,p,a,c: r['authenticationResponses'].append(
                {'status': 200, 'at': 1070})),
            ('current user response changed loader', lambda r,t,p,a,c: t['responses'][-1].update(loaderId='previous')),
            ('current user browser credential changed device', lambda r,t,p,a,c: r['authenticationRequests'][-1].update(
                deviceIdSha256='9'*64)),
            ('native user read completed after sign-out', lambda r,t,p,a,c: t['responses'][-1].update(timestamp=2.050)),
            ('native read from another connect task', lambda r,t,p,a,c: stack(t,-1,1)[0].update(columnNumber=227026)),
            ('401s from different resume timers', lambda r,t,p,a,c: t['requests'][1]['initiator']['stack']['parent']['parent'].update(
                request='different')),
        ):
            with self.subTest(later_resume_control=label):
                altered = copy.deepcopy(later)
                change(*altered)
                self.assertEqual(join(altered), [])


class NativeAuthEvidenceTests(unittest.TestCase):
    def test_close_failed_socket_pairing_is_unique_and_token_bound(self):
        rows=[{'at':1000,'tokenSha256':'a'*64},{'at':1050,'tokenSha256':None}];events=[{'at':1001,'tokenSha256':'a'*64,'index':2},{'at':1055,'tokenSha256':None,'index':3}]
        self.assertEqual(evidence.pair_failed_sockets(rows,events),[2,3]);self.assertIsNone(evidence.pair_failed_sockets(rows,[events[0],{**events[1],'tokenSha256':'a'*64}]));self.assertIsNone(evidence.pair_failed_sockets([{'at':1000,'tokenSha256':None}],[{'at':999,'tokenSha256':None,'index':1},{'at':1001,'tokenSha256':None,'index':2}]));self.assertIsNone(evidence.pair_failed_sockets([{'at':1000,'tokenSha256':None},{'at':1010,'tokenSha256':None}],[{'at':1001,'tokenSha256':None,'index':1}]))
    def test_seeded_close_sockets_require_exact_distinct_handshake_send_events(self):
        created = [{'requestId':'a','at':551,'tokens':[]}, {'requestId':'b','at':588,'tokens':[]}]
        failures = [{'requestId':'a','at':603,'timestamp':12}, {'requestId':'b','at':605,'timestamp':13}]
        protocol = [
            {'kind':'willSend','requestId':'a','at':576,'wallTime':.575498,'timestamp':10},
            {'kind':'willSend','requestId':'b','at':601,'wallTime':.597074,'timestamp':11},
            {'kind':'closed','requestId':'a','at':605,'timestamp':14},
            {'kind':'closed','requestId':'b','at':606,'timestamp':15},
        ]
        auth = [{'index':index,'at':at,'tokenSha256':None,'playwrightGuid':guid}
                for index,at,guid in [(5,576,'socket-a'),(6,601,'socket-b')]]
        browser = [{**row,'index':index,'seenIndex':row['index']} for row,index in zip(auth,[8,9])]
        self.assertIsNone(evidence.pair_failed_sockets(created,browser))
        self.assertEqual(evidence.sent_socket_pairs(created,failures,protocol,browser,auth,700),([8,9],[5,6]))
        for changed in (protocol[1:], protocol+[copy.deepcopy(protocol[0])],
                        [{**protocol[0],'requestId':'elsewhere'},*protocol[1:]],
                        [{**protocol[0],'wallTime':.9},*protocol[1:]],
                        [{**protocol[0],'timestamp':14},*protocol[1:]],
                        [*protocol[:2],{**protocol[2],'at':602},protocol[3]]):
            self.assertIsNone(evidence.sent_socket_pairs(created,failures,changed,browser,auth,700))
        self.assertIsNone(evidence.sent_socket_pairs(created,failures,protocol,
                          [{**browser[0],'playwrightGuid':'socket-b'},browser[1]],auth,700))
        self.assertIsNone(evidence.sent_socket_pairs(created,failures,protocol,browser,
                          [{**auth[0],'tokenSha256':'f'*64},auth[1]],700))
        self.assertIsNone(evidence.sent_socket_pairs(created,failures,protocol,browser,auth+[copy.deepcopy(auth[0])],700))

    def test_deferred_tokenless_retry_requires_both_revokes_and_the_native_logout_event(self):
        scripts={kind:dict(kind=kind,url=self.authority['base']+'web/'+name) for kind,name in evidence.FILES.items()}
        def frame(kind,name,column):
            return dict(scriptId=kind,url=scripts[kind]['url'],functionName=name,lineNumber=1,columnNumber=column)
        head=[frame('sdk','value',672564),frame('sdk','value',674922),frame('sdk','value',56961),frame('main','l',470257)]
        event=[frame('main',name,column) for name,column in (
            ('',211591),('',466754),('trigger',466731),('A',217678),('',466754),('trigger',466731),('r',224824))]
        logout=[frame('main','P',225045),frame('main','s.logout',230393)]
        opening=dict(requestId='retry',kind='created',url=self.authority['base'].replace('http:','ws:')+'socket',
                     at=1529,tokens=[],initiator={'type':'script','stack':{'callFrames':head,
                         'parent':{'description':'Promise.then','callFrames':event,
                                   'parent':{'description':'Promise.then','callFrames':logout}}}})
        phase=dict(start=1070,completedAt=2000)
        completed=[(dict(frameId='frame',loaderId='loader',wallTime=1.482,timestamp=3.482),
                    dict(status=204,timestamp=3.529)),
                   (dict(frameId='frame',loaderId='loader',wallTime=1.507,timestamp=3.507),
                    dict(status=204,timestamp=3.530))]
        send=dict(kind='willSend',requestId='retry',wallTime=1.567,at=1562,timestamp=3.567)
        protocol=[opening,send,dict(kind='error',requestId='retry',at=1584,timestamp=3.584,
                                   errorMessage='Error during WebSocket handshake: Unexpected response code: 403'),
                  dict(kind='closed',requestId='retry',at=1584,timestamp=3.586)]
        fixture=opening,protocol,phase,completed
        def proof(values,owns=lambda *_:True):
            created,events,action,revokes=values
            return evidence.deferred_tokenless_retry(created,events,scripts,action,revokes,owns)
        self.assertTrue(proof(fixture))
        self.assertFalse(proof(fixture,lambda *_:False))
        for label,change in (
            ('send before first revoke',lambda c,p,a,r:p[1].update(timestamp=3.528)),
            ('send before second revoke',lambda c,p,a,r:p[1].update(timestamp=3.5295)),
            ('send exactly with second revoke',lambda c,p,a,r:p[1].update(timestamp=3.530)),
            ('startup has a token',lambda c,p,a,r:c.update(tokens=[{'sha256':'a'*64}])),
            ('foreign startup caller',lambda c,p,a,r:c['initiator']['stack']['callFrames'][1].update(columnNumber=674923)),
            ('unrelated event',lambda c,p,a,r:c['initiator']['stack']['parent']['callFrames'][-1].update(columnNumber=224825)),
            ('no native logout ancestor',lambda c,p,a,r:c['initiator']['stack']['parent'].pop('parent')),
            ('duplicate native send',lambda c,p,a,r:p.append(copy.deepcopy(p[1]))),
            ('failed companion',lambda c,p,a,r:r[1][1].update(status=401)),
            ('different revocation loader',lambda c,p,a,r:r[1][0].update(loaderId='other')),
            ('after logout terminal',lambda c,p,a,r:p[2].update(at=2001)),
            ('traffic',lambda c,p,a,r:p.append(dict(kind='frame',requestId='retry'))),
        ):
            with self.subTest(deferred_retry=label):
                altered=copy.deepcopy(fixture)
                change(*altered)
                self.assertFalse(proof(altered))

    def test_literal_null_sentinel_requires_actual_logout_source_and_recovery(self):
        import hashlib
        sentinel=hashlib.sha256(b'null').hexdigest();case={'tokenHashes':[sentinel],'issuedTokenHashes':['a'*64,'b'*64],'sdkHeaderSource':True,'logoutAncestor':True,'pre200':True,'post401':True,'sameIdentity':True,'afterRevoke':True,'insideCompletedLogout':True,'laterActorRecovery':True}
        self.assertTrue(evidence.literal_null_evidence(case))
        for key in ('sdkHeaderSource','logoutAncestor','pre200','post401','sameIdentity','afterRevoke','insideCompletedLogout','laterActorRecovery'):self.assertFalse(evidence.literal_null_evidence({**case,key:False}),key)
        self.assertFalse(evidence.literal_null_evidence({**case,'tokenHashes':['f'*64]}));self.assertFalse(evidence.literal_null_evidence({**case,'tokenHashes':[sentinel,'f'*64]}));self.assertFalse(evidence.literal_null_evidence({**case,'issuedTokenHashes':[sentinel]}))
    def setUp(self):
        data=(Path(__file__).resolve().parents[1]/'.test-results/rig-runtime-12.2/jellyfin-web'/evidence.FILES['sdk']).read_bytes();url='http://127.0.0.1:8197/jellyfin/web/node_modules.%40jellyfin.sdk.bundle.js'
        script={'kind':'sdk','sessionId':'session','scriptId':'1','url':url,'sha256':evidence.PINS['sdk'],'at':4,'executionContextId':7}
        self.trace={'sessionId':'session','pageGuid':'page','contexts':[{'id':7,'auxData':{'frameId':'frame'}}],'scripts':[script],'commands':[{'method':'Debugger.getScriptSource','sessionId':'session','params':{'scriptId':'1'},'startedAt':4,'completedAt':5,'response':{'scriptSource':data.decode('utf8')}}],'sources':[{'kind':'sdk','url':url,'status':200,'at':3,'nativeRequestId':'sdk-request','base64':base64.b64encode(data).decode(),'sha256':evidence.PINS['sdk'],'bytes':len(data)}],'sourceResponses':[{'requestId':'sdk-request','url':url,'status':200,'frameId':'frame','loaderId':'loader','at':3}]}
        self.authority={'base':'http://127.0.0.1:8197/jellyfin/'};self.stack={'type':'script','stack':{'callFrames':[{'scriptId':'1','url':url,'lineNumber':1,'columnNumber':1}]}}
    def test_executed_and_served_bytes_are_required(self):
        scripts=evidence.verified_scripts(self.trace,self.authority);self.assertTrue(evidence.native_stack(self.stack,scripts,'sdk'))
        for change in [lambda x:x['sources'][0].update(sha256='f'*64),lambda x:x['commands'][0]['response'].update(scriptSource='tampered'),lambda x:x['scripts'].append(copy.deepcopy(x['scripts'][0]))]:
            trace=copy.deepcopy(self.trace);change(trace);self.assertFalse(evidence.native_stack(self.stack,evidence.verified_scripts(trace,self.authority),'sdk'))
    def test_unknown_and_unresolved_frames_fail(self):
        scripts=evidence.verified_scripts(self.trace,self.authority)
        for change in [lambda x:x['stack'].update(parentId={'id':'unresolved'}),lambda x:x['stack']['callFrames'][0].update(url='http://127.0.0.1/velvetfin/boot.js'),lambda x:x['stack']['callFrames'].append({'scriptId':'unknown','url':'unknown','lineNumber':1,'columnNumber':1})]:
            stack=copy.deepcopy(self.stack);change(stack);self.assertFalse(evidence.native_stack(stack,scripts,'sdk'))
    def test_bound_source_and_command_artifacts_are_required_for_owned_run(self):
        import tempfile, json, hashlib
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);run=root/'run-1';folder=run/'journeys';folder.mkdir(parents=True);trace=copy.deepcopy(self.trace);consumed={}
            def write(name,data):
                digest=hashlib.sha256(data).hexdigest();name='native-auth-bytes-'+digest+'.bin';file=folder/name;file.write_bytes(data);consumed[file.relative_to(root).as_posix()]=digest;return {'path':name,'sha256':digest,'byteLength':len(data)}
            source=trace['sources'][0];source['bodyArtifact']=write('served.bin',base64.b64decode(source.pop('base64')));command=trace['commands'][0];command['responseArtifact']=write('reply.json',json.dumps(command.pop('response')).encode());authority={**self.authority,'_owned':True}
            scripts=evidence.verified_scripts(trace,authority,root,run,consumed);self.assertTrue(evidence.native_stack(self.stack,scripts,'sdk'))
            consumed[(folder/source['bodyArtifact']['path']).relative_to(root).as_posix()]='f'*64;self.assertFalse(evidence.verified_scripts(trace,authority,root,run,consumed))
    def test_parent_trace_requires_exact_native_reply_and_unique_join(self):
        parent=copy.deepcopy(self.stack['stack']);original=copy.deepcopy(self.stack);original['stack']['parentId']={'id':'parent'};resolved=copy.deepcopy(original);resolved['stack']['parent']=copy.deepcopy(parent);read={'method':'Debugger.getStackTrace','params':{'stackTraceId':{'id':'parent'}},'response':{'stackTrace':parent}}
        row={'initiator':original,'resolvedInitiator':resolved,'parentReads':[read]};scripts=evidence.verified_scripts(self.trace,self.authority);self.assertTrue(evidence.native_stack(evidence.resolved_initiator(row),scripts,'sdk'))
        for change in [lambda x:x['parentReads'].clear(),lambda x:x['parentReads'].append(copy.deepcopy(x['parentReads'][0])),lambda x:x['parentReads'][0]['response']['stackTrace']['callFrames'][0].update(url='http://127.0.0.1/velvetfin/boot.js'),lambda x:x['resolvedInitiator']['stack']['parent']['callFrames'][0].update(scriptId='unknown')]:
            altered=copy.deepcopy(row);change(altered);self.assertIsNone(evidence.resolved_initiator(altered))
    def test_unbound_run_never_produces_an_allowance(self):
        result=evidence.audit({'nativeAuthTrace':self.trace},{},Path(__file__).parent,Path(__file__).parent,{},{});self.assertEqual(result['startup'],[]);self.assertEqual(result['logout'],[]);self.assertTrue(result['problems'])

class NativeAuthJoinTests(NativeAuthEvidenceTests):
    def make_case(self, directory):
        import json, hashlib
        root=Path(directory);run=root/'run-1';folder=run/'journeys';folder.mkdir(parents=True);token='unit-token';digest=hashlib.sha256(token.encode()).hexdigest();user='1'*32;server='2'*32;consumed={}
        def body(name,obj):
            data=json.dumps(obj).encode();file=folder/name;file.write_bytes(data);h=hashlib.sha256(data).hexdigest();consumed[file.relative_to(root).as_posix()]=h;return {'bodyArtifact':{'path':name,'sha256':h,'byteLength':len(data)},'sha256':h,'byteLength':len(data)}
        auth={**body('auth.bin',{'User':{'Id':user},'ServerId':server,'AccessToken':token}),'status':200,'at':22,'fields':{'userId':user,'serverId':server,'tokenSha256':digest}}
        current={**body('current.bin',{'Id':user}),'status':200,'at':26,'requestGuid':'u','url':self.authority['base']+'Users/'+user,'userId':user}
        action={'kind':'sign-in','start':10,'completedAt':30,'completed':True,'userId':user,'serverId':server,'nativeIdentity':{'uid':user,'userId':user,'serverId':server},'tokenSha256':digest};trace=copy.deepcopy(self.trace);trace['scripts'][0]['executionContextId']=7;trace.update({'contexts':[{'id':7,'auxData':{'frameId':'frame'}}],'requests':[{'requestId':'u-native','url':current['url'],'method':'GET','frameId':'frame'}],'responses':[{'requestId':'u-native','status':200}],'sockets':[{'kind':'created','requestId':'old','url':'ws://127.0.0.1:8197/jellyfin/socket','at':20,'tokens':[],'initiator':copy.deepcopy(self.stack)},{'kind':'error','requestId':'old','at':21,'errorMessage':'Error during WebSocket handshake: Unexpected response code: 403'},{'kind':'created','requestId':'new','at':25,'url':'ws://127.0.0.1:8197/jellyfin/socket','initiator':copy.deepcopy(self.stack),'tokens':[{'sha256':digest}]},{'kind':'handshake','requestId':'new','status':101},{'kind':'frame','requestId':'new','opcode':1,'payloadData':'{"MessageType":"KeepAlive"}'}]})
        trace['frameNavigations']=[{'frameId':'frame','loaderId':'loader','at':9}];trace['contexts'][0]['at']=10;trace['contextEvents']=[];trace['requests'][0]['loaderId']='loader';trace['sockets'][3]['at']=25;trace['sockets'][4]['at']=26
        raw={'nativeAuthTrace':trace,'authenticationActions':[action],'authenticationResponses':[auth],'authenticationCurrentUsers':[current],'authenticationRequests':[{'requestGuid':'u','tokens':[{'sha256':digest}]}],'authenticationSockets':[{'url':'ws://127.0.0.1:8197/jellyfin/socket','at':25,'tokens':[{'sha256':digest}]}],'requests':[{'requestGuid':'u','nativeRequestId':'u-native','method':'GET','status':200}],'sockets':[{'url':'ws://127.0.0.1:8197/jellyfin/socket','createdAt':20,'errors':['Error during WebSocket handshake: Unexpected response code: 403']},{'url':'ws://127.0.0.1:8197/jellyfin/socket?ApiKey=REDACTED','createdAt':25,'errors':[],'receivedFrames':1,'closedAt':None}],'console':[{'type':'error','url':self.trace['scripts'][0]['url'],'at':21,'text':'WebSocket connection failed: Unexpected response code: 403'}]}
        return raw,{'serverId':server},root,run,consumed
    def test_exact_synthetic_candidate_and_strict_mutations(self):
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            raw,bootstrap,root,run,consumed=self.make_case(directory);arguments=(bootstrap,self.authority,run,root,consumed)
            self.assertEqual(len(evidence.candidate_joins(raw,*arguments)['startup']),1)
            for change in [lambda x:x['nativeAuthTrace']['contexts'][0]['auxData'].update(frameId='other'),lambda x:x['nativeAuthTrace']['sockets'][2]['tokens'][0].update(sha256='f'*64),lambda x:x['nativeAuthTrace']['sockets'].pop(),lambda x:x['nativeAuthTrace']['sockets'].append(copy.deepcopy(x['nativeAuthTrace']['sockets'][0])),lambda x:x['authenticationRequests'][0]['tokens'].append({'sha256':'f'*64}),lambda x:x['authenticationActions'][0].update(completed=False),lambda x:x['console'].append(copy.deepcopy(x['console'][0]))]:
                altered=copy.deepcopy(raw);change(altered);self.assertEqual(evidence.candidate_joins(altered,*arguments)['startup'],[])
    def test_v2_candidate_requires_failure_before_completed_authentication(self):
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            raw,bootstrap,root,run,consumed=self.make_case(directory);scripts=evidence.verified_scripts(raw['nativeAuthTrace'],self.authority);arguments=(bootstrap,self.authority,run,root,consumed)
            self.assertEqual(len(evidence.candidate_joins(raw,*arguments,verified_v2=scripts)['startup']),1)
            for change in [lambda x:x['authenticationResponses'][0].update(at=19),lambda x:x['authenticationActions'][0].update(completed=False),lambda x:x['nativeAuthTrace']['sockets'][2]['tokens'][0].update(sha256='f'*64),lambda x:x['nativeAuthTrace']['sockets'].pop(),lambda x:x['nativeAuthTrace']['requests'][0].update(loaderId='foreign'),lambda x:x['nativeAuthTrace']['frameNavigations'].append({'frameId':'frame','loaderId':'other','at':24}),lambda x:x['nativeAuthTrace']['contextEvents'].append({'kind':'destroyed','executionContextId':7,'at':24}),lambda x:x['nativeAuthTrace']['sockets'][4].update(at=31)]:
                altered=copy.deepcopy(raw);change(altered);self.assertEqual(evidence.candidate_joins(altered,*arguments,verified_v2=scripts)['startup'],[])
    def test_v2_healthy_socket_auth_observation_belongs_to_the_same_playwright_socket(self):
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            raw,bootstrap,root,run,consumed=self.make_case(directory)
            scripts=evidence.verified_scripts(raw['nativeAuthTrace'],self.authority)
            failed_guid,closed_guid,live_guid=('ws@'+digit*32 for digit in '123')
            raw['sockets'][0]['playwrightGuid']=failed_guid
            live=raw['sockets'][1]
            live.update(playwrightGuid=live_guid,createdAt=27)
            raw['sockets'].insert(1,{**live,'playwrightGuid':closed_guid,'createdAt':24,'closedAt':26})
            live_auth=raw['authenticationSockets'][0]
            live_auth.update(playwrightGuid=live_guid,at=26)
            raw['authenticationSockets']=[
                {**live_auth,'playwrightGuid':failed_guid,'at':20,'tokens':[]},
                {**live_auth,'playwrightGuid':closed_guid,'at':24},
                live_auth,
            ]

            def startup(receipt):
                return evidence.candidate_joins(receipt,bootstrap,self.authority,run,root,consumed,verified_v2=scripts)['startup']

            # The two authenticated observations tie around the CDP creation at 25.
            # Only the exact Playwright object that stays live owns its credentials.
            self.assertEqual(startup(raw),[{'socketIndex':0,'errorIndex':0,'consoleIndex':0,'requestId':'old'}])
            for label,change in [
                ('foreign auth GUID',lambda x:x['authenticationSockets'][2].update(playwrightGuid='ws@'+'4'*32)),
                ('duplicate browser GUID on a closed socket',lambda x:x['sockets'][1].update(playwrightGuid=live_guid)),
                ('duplicate auth GUID outside the current host bracket',lambda x:x['authenticationSockets'].append({**live_auth,'at':200})),
                ('partly upgraded browser ledger',lambda x:x['sockets'][0].pop('playwrightGuid')),
                ('partly upgraded auth ledger',lambda x:x['authenticationSockets'][0].pop('playwrightGuid')),
                ('malformed guid',lambda x:x['authenticationSockets'][0].update(playwrightGuid=' ')),
                ('wrong server token',lambda x:x['authenticationSockets'][2].update(tokens=[{'sha256':'f'*64}])),
                ('different auth socket URL',lambda x:x['authenticationSockets'][2].update(url=live_auth['url']+'/other')),
                ('outside host delivery bracket',lambda x:x['authenticationSockets'][2].update(at=127)),
                ('nonfinite host delivery',lambda x:x['authenticationSockets'][2].update(at=float('nan'))),
                ('CDP socket outside the sign-in action',lambda x:x['nativeAuthTrace']['sockets'][2].update(at=31)),
            ]:
                with self.subTest(label=label):
                    altered=copy.deepcopy(raw);change(altered)
                    self.assertEqual(startup(altered),[])

    def test_logout_candidate_requires_old_token_before_revocation_and_new_healthy_actor(self):
        import tempfile, json, hashlib
        with tempfile.TemporaryDirectory() as directory:
            raw,bootstrap,root,run,consumed=self.make_case(directory);trace=raw['nativeAuthTrace'];old=raw['authenticationActions'][0]['tokenSha256'];user='3'*32;token='new-unit-token';new=hashlib.sha256(token.encode()).hexdigest()
            def body(name,obj):
                data=json.dumps(obj).encode();file=run/'journeys'/name;file.write_bytes(data);h=hashlib.sha256(data).hexdigest();consumed[file.relative_to(root).as_posix()]=h;return {'bodyArtifact':{'path':name,'sha256':h,'byteLength':len(data)},'sha256':h,'byteLength':len(data)}
            login={'kind':'sign-in','start':21,'completedAt':30,'completed':True,'userId':user,'serverId':bootstrap['serverId'],'nativeIdentity':{'uid':user,'userId':user,'serverId':bootstrap['serverId']},'tokenSha256':new};raw['authenticationActions']=[{'kind':'sign-out','start':10,'completedAt':20,'completed':True,'userId':'1'*32,'nativeBefore':{'uid':'1'*32,'serverId':bootstrap['serverId']},'remainingTokenSha256':None,'tokenSha256':old,'revocationControl':{'method':'GET','url':self.authority['base']+'Users/'+'1'*32,'userId':'1'*32,'tokenSha256':old,'startedAt':16,'completedAt':19,'status':401}},login]
            raw['authenticationResponses']=[{**body('new-auth.bin',{'User':{'Id':user},'ServerId':bootstrap['serverId'],'AccessToken':token}),'status':200,'at':22,'fields':{'userId':user,'serverId':bootstrap['serverId'],'tokenSha256':new}}]
            current={**body('new-current.bin',{'Id':user}),'status':200,'at':26,'requestGuid':'u','url':self.authority['base']+'Users/'+user,'userId':user};raw['authenticationCurrentUsers']=[current];raw['authenticationRequests']=[{'requestGuid':'u','tokens':[{'sha256':new}]},{'requestGuid':'old','tokens':[{'sha256':old}]},{'requestGuid':'logout-guid','tokens':[{'sha256':old}]}];trace['requests'][0]['url']=current['url'];trace['sockets'][2]['tokens']=[{'sha256':new}];raw['authenticationSockets'][0]['tokens']=[{'sha256':new}]
            data=(Path(__file__).resolve().parents[1]/'.test-results/rig-runtime-12.2/jellyfin-web'/evidence.FILES['axios']).read_bytes();url=self.authority['base']+'web/'+evidence.FILES['axios'];script={'kind':'axios','sessionId':'session','scriptId':'2','url':url,'sha256':evidence.PINS['axios'],'executionContextId':7,'at':4};trace['scripts'].append(script);trace['commands'].append({'method':'Debugger.getScriptSource','sessionId':'session','params':{'scriptId':'2'},'startedAt':4,'completedAt':5,'response':{'scriptSource':data.decode('utf8')}});trace['sources'].append({'kind':'axios','url':url,'status':200,'at':3,'nativeRequestId':'axios-request','base64':__import__('base64').b64encode(data).decode(),'sha256':evidence.PINS['axios'],'bytes':len(data)});trace['sourceResponses'].append({'requestId':'axios-request','url':url,'status':200,'frameId':'frame','loaderId':'loader','at':3})
            request_url=self.authority['base']+'UserViews';initiator={'type':'script','stack':{'callFrames':[{'scriptId':'2','url':url,'lineNumber':1,'columnNumber':1}]}};trace['requests'] += [{'requestId':'logout','method':'POST','url':self.authority['base']+'Sessions/Logout','wallTime':0.013,'timestamp':1.002,'frameId':'frame','initiator':initiator},{'requestId':'old-native','method':'GET','url':request_url,'wallTime':0.012,'timestamp':1.0,'frameId':'frame','initiator':initiator}];trace['responses'] += [{'requestId':'logout','status':204,'timestamp':1.004},{'requestId':'old-native','status':401,'timestamp':1.006}];raw['requests'].append({'requestGuid':'logout-guid','nativeRequestId':'logout','method':'POST','status':204,'url':self.authority['base']+'Sessions/Logout'});raw['requests'].append({'requestGuid':'old','nativeRequestId':'old-native','method':'GET','status':401,'url':request_url});raw['badResponses']=[{'status':401,'url':request_url,'at':18}];raw['console']=[{'type':'error','url':request_url,'at':18,'text':'Failed to load resource: the server responded with a status of 401 (Unauthorized)'}]
            arguments=(bootstrap,self.authority,run,root,consumed);self.assertEqual(len(evidence.candidate_joins(raw,*arguments)['logout']),1)
            for change in [lambda x:x['authenticationRequests'][1]['tokens'].append({'sha256':new}),lambda x:x['nativeAuthTrace']['requests'][-1].update(timestamp=1.005),lambda x:x['nativeAuthTrace']['responses'][-1].update(timestamp=1.030),lambda x:x['nativeAuthTrace']['responses'][-2].update(status=500),lambda x:x['nativeAuthTrace']['sockets'].pop(),lambda x:x['authenticationCurrentUsers'][0].update(userId='4'*32),lambda x:x['nativeAuthTrace']['requests'][-1]['initiator']['stack']['callFrames'][0].update(url='http://127.0.0.1/velvetfin/boot.js'),lambda x:x['authenticationActions'][0].update(completed=False)]:
                altered=copy.deepcopy(raw);change(altered);self.assertEqual(evidence.candidate_joins(altered,*arguments)['logout'],[])
            # The v2 anonymous case begins only after the real logout response,
            # carries no token in header or query, and ends before the next login.
            v2=copy.deepcopy(raw);v2['authenticationRequests'][1].update(tokens=[],queryParameters=[]);v2['nativeAuthTrace']['requests'][-1].update(wallTime=.018,timestamp=1.007,queryParameters=[]);v2['nativeAuthTrace']['responses'][-1].update(timestamp=1.008);v2['badResponses'][0]['at']=19;v2['console'][0]['at']=19
            v2['authenticationActions'][0]['preRevocationControl']={**body('pre-revocation.bin',{'Id':'1'*32}),'method':'GET','url':self.authority['base']+'Users/'+'1'*32,'userId':'1'*32,'tokenSha256':old,'status':200,'startedAt':10,'completedAt':12,'deviceIdSha256':'d'*64,'headerSha256':{'authorization':'e'*64}};v2['authenticationActions'][0]['revocationControl'].update(deviceIdSha256='d'*64,headerSha256={'authorization':'e'*64})
            sdk_frame=copy.deepcopy(self.stack['stack']['callFrames'][0]);v2['nativeAuthTrace']['requests'][-1]['initiator']['stack']['callFrames'].append(sdk_frame);v2['nativeAuthTrace']['requests'][-2]['initiator']['stack']['callFrames'].append(sdk_frame)
            scripts=evidence.verified_scripts(v2['nativeAuthTrace'],self.authority);self.assertEqual(len(evidence.candidate_joins(v2,*arguments,verified_v2=scripts)['logout']),1)
            wrapped=copy.deepcopy(v2)
            wrapped_trace=wrapped['nativeAuthTrace']
            legacy,follow_up=wrapped_trace['requests'][-2:]
            native_scripts={
                **scripts,
                'metrics':{'kind':'instrumentation','url':'velvetfin-test-instrumentation://metrics/init.js','executionContextId':7},
                'apiclient':{'kind':'native:node_modules.jellyfin-apiclient.bundle.js','url':self.authority['base']+'web/node_modules.jellyfin-apiclient.bundle.js','executionContextId':7,'sha256':'e1559b790ac04421e7ccb8e35d2476d8f144daf77c9aa5ddd241f59389bcd44b'},
                'main':{'kind':'main','url':self.authority['base']+'web/main.jellyfin.bundle.js','executionContextId':7},
            }
            app={'url':self.authority['base']+'web/velvetfin/velvetfin.js?v=012345abcdef','executionContextId':7,'applyPosition':(14,24)}
            def call_frame(script, name, line, column):
                source=app if script=='app' else native_scripts[script]
                return {'scriptId':script,'url':source['url'],'functionName':name,'lineNumber':line,'columnNumber':column}
            chain=[
                call_frame('metrics','window.fetch',11,241),
                call_frame('apiclient','k',1,11095),
                call_frame('apiclient','value',1,14706),
                call_frame('apiclient','value',1,15701),
                call_frame('apiclient','value',1,16587),
                call_frame('app','',14,24),
                call_frame('main','P',1,224952),
                call_frame('main','s.logout',1,230393),
            ]
            transport={'tokens':[{'header':'authorization','sha256':old}], 'queryParameters':[], 'deviceIdSha256':'d'*64, 'headerSha256':{'authorization':'e'*64}}
            legacy.update(initiator={'type':'script','stack':{'callFrames':chain}}, loaderId='loader', at=13, **transport)
            wrapped['authenticationRequests'][-1].update(method='POST',url=legacy['url'],at=13,**transport)
            wrapped['requests'][-2].update(at=13,body=None)
            wrapped_trace['responses'][-2].update(url=legacy['url'],frameId='frame',loaderId='loader')
            companion={**legacy,'requestId':'sdk-logout','at':14,'wallTime':.014,'timestamp':1.003,'initiator':copy.deepcopy(v2['nativeAuthTrace']['requests'][-2]['initiator'])}
            wrapped_trace['requests'].append(companion)
            wrapped_trace['responses'].append({**wrapped_trace['responses'][-2],'requestId':'sdk-logout','timestamp':1.005})
            wrapped['requests'].append({**wrapped['requests'][-2],'nativeRequestId':'sdk-logout','requestGuid':'sdk-logout-guid','at':14})
            wrapped['authenticationRequests'].append({**wrapped['authenticationRequests'][-1],'requestGuid':'sdk-logout-guid','at':14})
            wrapped_trace['contexts'][0]['auxData']['isDefault']=True
            checked=lambda receipt: evidence.candidate_joins(receipt,*arguments,verified_v2=native_scripts,verified_logout={'app':app})['logout']
            expected=[{'httpIndex':0,'consoleIndex':0,'requestId':follow_up['requestId'],'kind':'anonymous-post-logout'}]
            self.assertEqual(checked(wrapped),expected)

            overlap=copy.deepcopy(wrapped)
            overlap_trace=overlap['nativeAuthTrace']
            sdk_logout=overlap_trace['requests'][-1]
            sdk_logout['initiator']={'type':'script','stack':{
                'callFrames':[call_frame('metrics','XMLHttpRequest.send',14,225),
                    *[call_frame('2',name,1,column) for name,column in (
                        ('',49738),('xhr',47637),('Mr',73137),('value',80616),
                        ('',78198),('',76160),('',77010),('$r',77193),('a',78760),
                        ('',78821),('t',78700),('value',78858),('',177))],
                    *[call_frame('1','',1,column) for column in (30498,505391,511708)]],
                'parent':{'description':'Promise.then','callFrames':[
                    *[call_frame('1',name,1,column) for name,column in
                      (('value',511683),('',515421),('value',515435))],
                    call_frame('main','P',1,224978),call_frame('main','s.logout',1,230393)]}}}
            overlap_trace['responses'][-1]['status']=401
            overlap['requests'][-1]['status']=401
            logout_url=sdk_logout['url']
            overlap['badResponses'].append({'status':401,'url':logout_url,'at':17})
            overlap['console'].append({'type':'error','url':logout_url,'at':17,
                'text':'Failed to load resource: the server responded with a status of 401 (Unauthorized)'})
            phase={'start':10,'oldUser':'1'*32,'newUser':user,'oldToken':old,'newToken':new,'lower':9,'upper':31}
            def overlap_matches(case):
                joined=evidence.candidate_joins(case,*arguments,verified_v2=native_scripts,
                                               verified_logout={'app':app},seeded_phases=[phase])
                return [row for row in joined['logout'] if row['requestId']=='sdk-logout']
            overlap_expected=[{'httpIndex':1,'consoleIndex':1,'requestId':'sdk-logout',
                               'kind':'seeded-native-logout-overlap'}]
            self.assertEqual(overlap_matches(overlap),overlap_expected)
            for label,change in (
                ('SDK sent after wrapped completion',lambda x:x['nativeAuthTrace']['requests'][-1].update(timestamp=1.0045)),
                ('SDK completed before wrapped revocation',lambda x:x['nativeAuthTrace']['responses'][-1].update(timestamp=1.0035)),
                ('SDK started before wrapped request',lambda x:x['nativeAuthTrace']['requests'][-1].update(timestamp=1.001)),
                ('wrong SDK callee',lambda x:x['nativeAuthTrace']['requests'][-1]['initiator']['stack']['parent']['callFrames'][0].update(columnNumber=511684)),
                ('wrong logout ancestor',lambda x:x['nativeAuthTrace']['requests'][-1]['initiator']['stack']['parent']['callFrames'][-1].update(functionName='query')),
                ('extra logout frame',lambda x:x['nativeAuthTrace']['requests'][-1]['initiator']['stack']['callFrames'].append(chain[-1])),
                ('unresolved logout ancestor',lambda x:x['nativeAuthTrace']['requests'][-1]['initiator']['stack']['parent'].update(parentId={'id':'unread'})),
                ('foreign SDK source',lambda x:x['nativeAuthTrace']['requests'][-1]['initiator']['stack']['callFrames'][0].update(url=app['url'])),
                ('foreign frame',lambda x:x['nativeAuthTrace']['requests'][-1].update(frameId='foreign')),
                ('foreign loader',lambda x:x['nativeAuthTrace']['requests'][-1].update(loaderId='foreign')),
                ('duplicate native ID',lambda x:x['nativeAuthTrace']['requests'].append(copy.deepcopy(x['nativeAuthTrace']['requests'][-1]))),
                ('duplicate browser GUID',lambda x:x['requests'].append(copy.deepcopy(x['requests'][-1]))),
                ('foreign browser GUID',lambda x:x['requests'][-1].update(requestGuid='foreign')),
                ('foreign token',lambda x:x['authenticationRequests'][-1]['tokens'][0].update(sha256=new)),
                ('foreign device',lambda x:x['nativeAuthTrace']['requests'][-1].update(deviceIdSha256='f'*64)),
                ('foreign authority',lambda x:x['nativeAuthTrace']['requests'][-1]['headerSha256'].update(authorization='f'*64)),
                ('query credential',lambda x:x['nativeAuthTrace']['requests'][-1]['queryParameters'].append({'name':'api_key','sha256':old})),
                ('POST body',lambda x:x['requests'][-1].update(body='unexpected')),
                ('different response status',lambda x:x['nativeAuthTrace']['responses'][-1].update(status=500)),
                ('missing wrapped success',lambda x:x['nativeAuthTrace']['responses'][1].update(status=401)),
                ('post-control before rejection',lambda x:x['authenticationActions'][0]['revocationControl'].update(startedAt=14)),
                ('failed pre-control',lambda x:x['authenticationActions'][0]['preRevocationControl'].update(status=401)),
                ('failed replacement actor',lambda x:x['authenticationCurrentUsers'][0].update(userId='4'*32)),
                ('noncanonical console',lambda x:x['console'][-1].update(text='Unauthorized')),
                ('duplicate HTTP diagnostic',lambda x:x['badResponses'].append(copy.deepcopy(x['badResponses'][-1]))),
                ('late console',lambda x:x['console'][-1].update(at=200)),
            ):
                with self.subTest(native_logout_overlap=label):
                    broken=copy.deepcopy(overlap)
                    change(broken)
                    self.assertEqual(overlap_matches(broken),[])

            deferred=copy.deepcopy(wrapped)
            deferred_trace=deferred['nativeAuthTrace']
            for i,browser in enumerate(deferred['sockets']):
                browser['playwrightGuid']=f'existing-{i}'
            deferred['authenticationSockets'][0]['playwrightGuid']='existing-1'
            socket_url=self.authority['base'].replace('http:','ws:')+'socket'
            first=[call_frame('1','value',1,672564),call_frame('1','value',1,674922),
                   call_frame('1','value',1,56961),call_frame('main','l',1,470257)]
            event=[call_frame('main',name,1,column) for name,column in (
                ('',211591),('',466754),('trigger',466731),('A',217678),
                ('',466754),('trigger',466731),('r',224824))]
            logout=[call_frame('main','P',1,225045),call_frame('main','s.logout',1,230393)]
            opening={'kind':'created','requestId':'deferred','url':socket_url,'at':14,'tokens':[],
                     'initiator':{'type':'script','stack':{'callFrames':first,
                         'parent':{'description':'Promise.then','callFrames':event,
                                   'parent':{'description':'Promise.then','callFrames':logout}}}}}
            deferred_trace['sockets'].extend([opening,
                {'kind':'willSend','requestId':'deferred','at':17,'wallTime':.017,'timestamp':1.006},
                {'kind':'error','requestId':'deferred','at':18,'timestamp':1.007,
                 'errorMessage':'Error during WebSocket handshake: Unexpected response code: 403'},
                {'kind':'closed','requestId':'deferred','at':19,'timestamp':1.008}])
            si,ci=len(deferred['sockets']),len(deferred['console'])
            deferred['sockets'].append({'url':socket_url,'createdAt':17,'closedAt':19,'errors':[
                'Error during WebSocket handshake: Unexpected response code: 403'],
                'playwrightGuid':'deferred-guid','sentFrames':0,'receivedFrames':0})
            deferred['authenticationSockets'].append({'url':socket_url,'at':17,'tokens':[],
                                                      'playwrightGuid':'deferred-guid'})
            deferred['console'].append({'type':'error','url':native_scripts['1']['url'],'at':18,
                'text':f"WebSocket connection to '{socket_url}' failed: Error during WebSocket handshake: Unexpected response code: 403"})
            phase={'start':deferred['authenticationActions'][0]['start'],'oldUser':'1'*32,'newUser':user,
                   'oldToken':old,'newToken':new,'lower':9,'upper':31}
            def deferred_matches(case):
                joined=evidence.candidate_joins(case,*arguments,verified_v2=native_scripts,
                                               verified_logout={'app':app},seeded_phases=[phase])
                return [row for row in joined['startup'] if row['requestId']=='deferred']
            self.assertEqual(deferred_matches(deferred),[{'socketIndex':si,'errorIndex':0,'consoleIndex':ci,
                                                         'requestId':'deferred','kind':'logout-retry'}])
            for label,change in (
                ('sent before both revocations',lambda x:x['nativeAuthTrace']['sockets'][-3].update(timestamp=1.0035)),
                ('sent before companion revocation',lambda x:x['nativeAuthTrace']['sockets'][-3].update(timestamp=1.0045)),
                ('old-token control failed',lambda x:x['authenticationActions'][0]['preRevocationControl'].update(status=401)),
                ('replacement unavailable',lambda x:x['nativeAuthTrace']['sockets'].pop(4)),
                ('different seeded actor',lambda x:x['authenticationActions'][0].update(userId='4'*32)),
            ):
                with self.subTest(deferred_candidate=label):
                    broken=copy.deepcopy(deferred)
                    change(broken)
                    self.assertEqual(deferred_matches(broken),[])

            # Stretch the synthetic window to leave room for delayed host delivery.
            clock_fields={'at','start','startedAt','completedAt','createdAt','closedAt','wallTime','timestamp'}
            def stretch_clocks(value):
                if isinstance(value,dict):
                    for key,member in value.items():
                        if key in clock_fields and type(member) in (int,float):
                            value[key]=member*100
                        else:
                            stretch_clocks(member)
                elif isinstance(value,list):
                    for member in value:
                        stretch_clocks(member)
            delayed=copy.deepcopy(wrapped)
            stretch_clocks(delayed)
            delayed_revoke=delayed['nativeAuthTrace']['requests'][1]
            delivery=delayed_revoke['wallTime']*1000+130
            delayed_revoke['at']=delivery
            delayed['requests'][1]['at']=delivery+3
            delayed['authenticationRequests'][2]['at']=delivery+4
            self.assertEqual(checked(delayed),expected,'host observers agree even when the network start predates delivery')
            for label,change in [
                ('missing CDP delivery',lambda x:x['nativeAuthTrace']['requests'][1].pop('at')),
                ('nonfinite CDP delivery',lambda x:x['nativeAuthTrace']['requests'][1].update(at=float('nan'))),
                ('mismatched host delivery',lambda x:x['nativeAuthTrace']['requests'][1].update(at=delivery+103)),
                ('foreign browser request ID',lambda x:x['requests'][1].update(nativeRequestId='foreign')),
                ('foreign header GUID',lambda x:x['authenticationRequests'][2].update(requestGuid='foreign')),
                ('revocation response outside action',lambda x:x['nativeAuthTrace']['responses'][1].update(timestamp=delayed_revoke['timestamp']+1)),
            ]:
                with self.subTest(label=label):
                    altered=copy.deepcopy(delayed);change(altered)
                    self.assertEqual(checked(altered),[])

            for label,change in [
                ('wrong apply line',lambda x:x['nativeAuthTrace']['requests'][1]['initiator']['stack']['callFrames'][5].update(lineNumber=15)),
                ('wrong native caller',lambda x:x['nativeAuthTrace']['requests'][1]['initiator']['stack']['callFrames'][6].update(functionName='query')),
                ('extra app frame',lambda x:x['nativeAuthTrace']['requests'][1]['initiator']['stack']['callFrames'].append(chain[5])),
                ('missing SDK companion',lambda x:x['nativeAuthTrace']['requests'].pop()),
                ('non-SDK companion',lambda x:x['nativeAuthTrace']['requests'][-1]['initiator']['stack'].update(callFrames=[chain[6]])),
                ('foreign SDK loader',lambda x:x['nativeAuthTrace']['requests'][-1].update(loaderId='foreign')),
                ('changed native authority',lambda x:x['nativeAuthTrace']['requests'][-1].update(deviceIdSha256='f'*64)),
                ('changed Playwright authority',lambda x:x['authenticationRequests'][-1].update(headerSha256={'authorization':'f'*64})),
                ('app frame in GET',lambda x:x['nativeAuthTrace']['requests'][2]['initiator']['stack']['callFrames'].append(chain[5])),
            ]:
                with self.subTest(label=label):
                    altered=copy.deepcopy(wrapped);change(altered)
                    self.assertEqual(checked(altered),[])
            owned={**self.authority,'people':['1'*32,user]};foreign={**self.authority,'people':['1'*32]};self.assertEqual(len(evidence.candidate_joins(v2,bootstrap,owned,run,root,consumed,verified_v2=scripts)['logout']),1);self.assertEqual(evidence.candidate_joins(v2,bootstrap,foreign,run,root,consumed,verified_v2=scripts)['logout'],[])
            for change in [lambda x:x['authenticationRequests'][1]['tokens'].append({'sha256':old}),lambda x:x['authenticationRequests'][1]['queryParameters'].append({'name':'api_key','sha256':old}),lambda x:x['nativeAuthTrace']['responses'][-2].update(status=500),lambda x:x['nativeAuthTrace']['sockets'].pop(),lambda x:x['authenticationActions'][0].update(completed=False),lambda x:x['authenticationActions'][0]['preRevocationControl'].update(status=401),lambda x:x['authenticationActions'][0]['preRevocationControl']['headerSha256'].update(authorization='f'*64),lambda x:x['nativeAuthTrace']['requests'][-1].update(wallTime=.021),lambda x:x['nativeAuthTrace']['requests'][-1]['initiator']['stack']['callFrames'][0].update(url='http://127.0.0.1/velvetfin/boot.js')]:
                altered=copy.deepcopy(v2);change(altered);self.assertEqual(evidence.candidate_joins(altered,*arguments,verified_v2=scripts)['logout'],[])
            retry=copy.deepcopy(v2);retry['nativeAuthTrace']['sockets']=[x for x in retry['nativeAuthTrace']['sockets'] if x.get('requestId')!='old'];retry['sockets']=retry['sockets'][1:];socket_url='ws://127.0.0.1:8197/jellyfin/socket';retry['nativeAuthTrace']['sockets'] += [{'kind':'created','requestId':'retry','url':socket_url,'at':16,'tokens':[{'sha256':old}],'initiator':copy.deepcopy(self.stack)},{'kind':'error','requestId':'retry','at':17,'errorMessage':'Error during WebSocket handshake: Unexpected response code: 403'}];retry['authenticationSockets'].append({'url':socket_url,'at':16,'tokens':[{'sha256':old}]});retry['sockets'].append({'url':socket_url+'?ApiKey=unit-token','createdAt':16,'errors':['Error during WebSocket handshake: Unexpected response code: 403']});retry['console'].append({'type':'error','url':self.trace['scripts'][0]['url'],'at':17,'text':"WebSocket connection to 'ws://127.0.0.1:8197/jellyfin/socket?ApiKey=unit-token' failed: Error during WebSocket handshake: Unexpected response code: 403"})
            self.assertEqual(len(evidence.candidate_joins(retry,*arguments,verified_v2=scripts)['startup']),1)
            for change in [lambda x:x['nativeAuthTrace']['sockets'][-2]['tokens'][0].update(sha256=new),lambda x:x['authenticationActions'][0]['preRevocationControl'].update(status=401),lambda x:x['nativeAuthTrace']['sockets'][-1].update(at=21),lambda x:x['nativeAuthTrace']['sockets'][-2]['initiator']['stack']['callFrames'][0].update(url='http://127.0.0.1/velvetfin/boot.js')]:
                altered=copy.deepcopy(retry);change(altered);self.assertEqual(evidence.candidate_joins(altered,*arguments,verified_v2=scripts)['startup'],[])
            sentinel=copy.deepcopy(v2);adult='1'*32;login=sentinel['authenticationActions'][1];login['userId']=adult;login['nativeIdentity'].update(uid=adult,userId=adult);sentinel['authenticationResponses'][0].update(**body('same-auth.bin',{'User':{'Id':adult},'ServerId':bootstrap['serverId'],'AccessToken':token}),fields={'userId':adult,'serverId':bootstrap['serverId'],'tokenSha256':new});current=sentinel['authenticationCurrentUsers'][0];current.update(**body('same-current.bin',{'Id':adult}),userId=adult,url=self.authority['base']+'Users/'+adult);sentinel['nativeAuthTrace']['requests'][0]['url']=current['url'];sentinel['authenticationRequests'][1]['tokens']=[{'header':'authorization','sha256':hashlib.sha256(b'null').hexdigest()}]
            main_url=self.authority['base']+'web/main.jellyfin.bundle.js';verified={**scripts,'3':{'kind':'main','url':main_url,'executionContextId':7}};sentinel['nativeAuthTrace']['requests'][-1]['initiator']['stack']['callFrames'].append({'scriptId':'3','url':main_url,'functionName':'s.logout','lineNumber':1,'columnNumber':1})
            self.assertEqual(evidence.candidate_joins(sentinel,*arguments,verified_v2=verified)['logout'][0]['kind'],'literal-null-sentinel')
            for change in [lambda x:x['authenticationRequests'][1]['tokens'][0].update(sha256='f'*64),lambda x:x['authenticationRequests'][1]['tokens'].append({'header':'authorization','sha256':'f'*64}),lambda x:x['nativeAuthTrace']['requests'][-1]['initiator']['stack']['callFrames'][-1].update(functionName='unknown'),lambda x:x['authenticationActions'][0]['preRevocationControl'].update(status=401),lambda x:x['authenticationActions'][1]['nativeIdentity'].update(uid='4'*32)]:
                altered=copy.deepcopy(sentinel);change(altered);self.assertEqual(evidence.candidate_joins(altered,*arguments,verified_v2=verified)['logout'],[])

class NativeAuthAuthorityTests(unittest.TestCase):
    def authority_case(self, version, runtime):
        import tempfile, json, hashlib
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);run=root/'.test-results/rig-receipts/run-1';web=root/runtime/'jellyfin-web';run.mkdir(parents=True);web.mkdir(parents=True);browser=root/'tools/test-deps/node_modules/playwright-core/browsers.json';browser.parent.mkdir(parents=True);consumed={};files=[]
            def write(path,data):
                path.write_bytes(data);consumed[path.relative_to(root).as_posix()]=hashlib.sha256(data).hexdigest()
            workspace=Path(__file__).resolve().parents[1]
            actual=workspace/runtime/'jellyfin-web'
            registry=root/'tools/rig/runtime-registry.json';registry.parent.mkdir(parents=True)
            write(registry,(workspace/'tools/rig/runtime-registry.json').read_bytes())
            for kind,name in evidence.FILES.items():
                data=(actual/name).read_bytes();write(web/name,data);digest=hashlib.sha256(data).hexdigest();files.append({'path':name,'sourceSha256':digest,'configuredSha256':digest,'bytes':len(data)})
            write(browser,json.dumps({'browsers':[{'name':'chromium','revision':'1234','browserVersion':'151.0.7922.34'}]}).encode());write(run/'people.json',json.dumps({'users':{'adult':{'Id':'1'*32}}}).encode());write(run/'offline-receipt.json',json.dumps({'passed':True,'sampleCount':1,'failure':None,'externalConnections':[],'observations':[{'loopback':True}],'identityQueries':[{'queryStartedEpochNs':1000000,'queryCompletedEpochNs':2000000}]}).encode())
            summary={'runtimeVersion':version,'runtime':str(web.parent),'runDirectory':str(root/'velvetfin-rig/run-1'),'nativeWebProfile':{'sourceWebroot':str(web),'files':files},'port':8197,'baseUrl':'/jellyfin'};write(run/'run-summary.json',json.dumps(summary).encode());self.assertIsNotNone(evidence.source_authority(root,run,summary,consumed))
            for target in [web/evidence.FILES['axios'],browser,run/'people.json',run/'offline-receipt.json',run/'run-summary.json']:
                changed=dict(consumed);changed[target.relative_to(root).as_posix()]='f'*64;self.assertIsNone(evidence.source_authority(root,run,summary,changed))
            if version!='12.2':
                changed=dict(consumed);changed.pop(registry.relative_to(root).as_posix())
                self.assertIsNone(evidence.source_authority(root,run,summary,changed))
                main=web/evidence.FILES['main'];write(main,b'different native source')
                row=next(row for row in files if row['path']==main.name)
                row.update(sourceSha256=hashlib.sha256(main.read_bytes()).hexdigest(),configuredSha256=hashlib.sha256(main.read_bytes()).hexdigest(),bytes=main.stat().st_size)
                write(run/'run-summary.json',json.dumps(summary).encode())
                self.assertIsNone(evidence.source_authority(root,run,summary,consumed))
            offline=json.dumps({'passed':True,'sampleCount':1,'failure':None,'externalConnections':[{'remoteAddress':'8.8.8.8'}],'observations':[{'loopback':False}]}).encode();write(run/'offline-receipt.json',offline);self.assertIsNone(evidence.source_authority(root,run,summary,consumed))

    def test_loaded_source_runtime_people_browser_and_offline_are_hash_bound(self):
        self.authority_case('12.2','.test-results/rig-runtime-12.2')

    def test_scripted_logout_replays_the_matching_native_runtime_authority(self):
        for version in ('12.0','12.1','12.3'):
            with self.subTest(version=version):
                self.authority_case(version,f'.test-results/rig-runtime-{version}/jellyfin')

class NativeAuthCaptureV2Tests(unittest.TestCase):
    def test_capture_is_evidence_only_and_rejects_changed_source_loader_and_instrumentation(self):
        import tempfile, json, hashlib
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);run=root/'run-1';folder=run/'journeys';folder.mkdir(parents=True);runtime=root/'runtime';web=runtime/'jellyfin-web';web.mkdir(parents=True);consumed={}
            def store(file,data):
                file.write_bytes(data);digest=hashlib.sha256(data).hexdigest();consumed[file.relative_to(root).as_posix()]=digest;return digest
            def artifact(data):
                digest=hashlib.sha256(data).hexdigest();file=folder/('native-auth-bytes-'+digest+'.bin');store(file,data);return {'path':file.name,'sha256':digest,'byteLength':len(data)}
            producer=root/'native-auth-observer.js';producer_sha=store(producer,b'producer');creator=root/'metrics.js';creator_sha=store(creator,b'creator');sdk=(Path(__file__).resolve().parents[1]/'.test-results/rig-runtime-12.2/jellyfin-web'/evidence.FILES['sdk']).read_bytes();store(web/evidence.FILES['sdk'],sdk);instrument=b'unit-exact-init-script';url='http://127.0.0.1:8197/jellyfin/web/node_modules.%40jellyfin.sdk.bundle.js';session='session';
            def command(method,params,response):return {'method':method,'sessionId':session,'params':params,'startedAt':0,'completedAt':1,'response':response}
            source_command={'method':'Debugger.getScriptSource','sessionId':session,'params':{'scriptId':'1'},'startedAt':6,'completedAt':7,'responseArtifact':artifact(json.dumps({'scriptSource':sdk.decode()}).encode())};init_command={'method':'Debugger.getScriptSource','sessionId':session,'params':{'scriptId':'2'},'startedAt':6,'completedAt':7,'responseArtifact':artifact(json.dumps({'scriptSource':instrument.decode()}).encode())}
            trace={'schema':'native-auth-cdp/v2','helper':{'path':str(producer),'sha256':producer_sha},'sessionId':session,'pageGuid':'page','browserVersion':'151.0.7922.34','errors':[],'instrumentation':{'url':'velvetfin-test-instrumentation://metrics/init.js','sha256':hashlib.sha256(instrument).hexdigest(),'sourceArtifact':artifact(instrument),'creator':{'path':str(creator),'sha256':creator_sha},'transport':'pinned Playwright InitScript IIFE'},'frameNavigations':[{'frameId':'f','loaderId':'l','url':'http://127.0.0.1:8197/jellyfin/web/','at':3}],'documentRequests':[{'frameId':'f','loaderId':'l','url':'http://127.0.0.1:8197/jellyfin/web/','method':'GET','at':2}],'contexts':[{'id':7,'at':4,'auxData':{'frameId':'f','isDefault':True}}],'contextEvents':[],'scripts':[{'kind':'sdk','sessionId':session,'scriptId':'1','url':url,'executionContextId':7,'at':6,'sha256':evidence.PINS['sdk']},{'kind':'instrumentation','sessionId':session,'scriptId':'2','url':'velvetfin-test-instrumentation://metrics/init.js','executionContextId':7,'at':6,'sha256':hashlib.sha256(instrument).hexdigest()}],'sources':[{'kind':'sdk','url':url,'status':200,'nativeRequestId':'r','bodyArtifact':artifact(sdk),'sha256':evidence.PINS['sdk'],'bytes':len(sdk)}],'sourceResponses':[{'requestId':'r','url':url,'status':200,'frameId':'f','loaderId':'l','at':5}],'commands':[command('Runtime.enable',{},{}),command('Debugger.enable',{},{}),command('Debugger.setAsyncCallStackDepth',{'maxDepth':32},{}),command('Page.enable',{},{}),command('Network.enable',{},{}),source_command,init_command]}
            summary={'nativeWebProfile':{'files':[{'path':evidence.FILES['sdk'],'sourceSha256':evidence.PINS['sdk'],'configuredSha256':evidence.PINS['sdk'],'bytes':len(sdk)}]}};authority={'base':'http://127.0.0.1:8197/jellyfin/','runtime':str(runtime),'browserVersion':'151.0.7922.34'};raw={'nativeAuthTrace':trace,'sockets':[{'url':'ws://127.0.0.1:8197/jellyfin/socket','errors':['error']}]}
            result=evidence.audit_capture_v2(raw,root,run,summary,consumed,authority);self.assertEqual(result['startup'],[]);self.assertEqual(result['logout'],[]);self.assertEqual(set(result['capture']['verifiedScriptIds']),{'1','2'});self.assertEqual(result['capture']['tokenlessSockets'][0]['socketIndex'],0);self.assertTrue(result['problems'])
            for expected,change in [('1',lambda x:x['sourceResponses'][0].update(loaderId='wrong')),('1',lambda x:x['sources'][0].update(sha256='f'*64)),('1',lambda x:x['scripts'][0].update(url='http://127.0.0.1:8197/jellyfin/web/velvetfin/velvetfin.js')),('1',lambda x:x['commands'][-2].update(sessionId='wrong')),('2',lambda x:x['scripts'][1].update(sha256='f'*64)),('1',lambda x:x['contextEvents'].append({'kind':'destroyed','executionContextId':7,'at':5})),('1',lambda x:x['frameNavigations'].append({'frameId':'f','loaderId':'new','at':5}))]:
                altered=copy.deepcopy(raw);change(altered['nativeAuthTrace']);observed=evidence.audit_capture_v2(altered,root,run,summary,consumed,authority);self.assertIn(expected,[row['scriptId'] for row in observed['capture']['unverifiedScripts']]);self.assertNotIn(expected,observed['capture']['verifiedScriptIds']);self.assertEqual(observed['startup'],[]);self.assertEqual(observed['logout'],[])
            bundle=b'  function wrapLogout(client, original, owns, reconcile) {\n    return function(...args) {\n      try {\n        return original.apply(this, args);\n      } catch (error) {\n        throw error;\n      }\n    };\n  }\n'
            embedded=len(bundle).to_bytes(4,'little')+bundle
            dll=b'MZ'+embedded+b'Velvetfin.velvetfin.js\0'
            trace['installedPlugin']=artifact(dll)
            summary['pluginDllSha256']=trace['installedPlugin']['sha256']
            app_url=authority['base']+'web/velvetfin/velvetfin.js?v=012345abcdef'
            body=artifact(bundle)
            trace['commands'].append({**source_command,'params':{'scriptId':'3'},'responseArtifact':artifact(json.dumps({'scriptSource':bundle.decode()}).encode())})
            trace['scripts'].append({'kind':'velvetfin-logout','sessionId':session,'scriptId':'3','url':app_url,'executionContextId':7,'at':6,'sha256':body['sha256']})
            trace['sources'].append({'kind':'velvetfin-logout','url':app_url,'status':200,'nativeRequestId':'app-response','bodyArtifact':body,'sha256':body['sha256'],'bytes':len(bundle)})
            trace['sourceResponses'].append({'requestId':'app-response','url':app_url,'status':200,'frameId':'f','loaderId':'l','at':5})
            observed=evidence.audit_capture_v2(raw,root,run,summary,consumed,authority)
            self.assertEqual(observed['capture']['verifiedLogoutScriptIds'],['3'])
            self.assertEqual(set(observed['capture']['verifiedScriptIds']),{'1','2'})
            for label,altered_dll in [('missing executable header',dll[2:]),('missing resource marker',b'MZ'+embedded),('changed resource prefix',b'MZ'+bundle+b'Velvetfin.velvetfin.js\0'),('duplicated resource bytes',dll+embedded)]:
                with self.subTest(label=label):
                    altered=copy.deepcopy(raw)
                    altered_ref=artifact(altered_dll)
                    altered['nativeAuthTrace']['installedPlugin']=altered_ref
                    observed=evidence.audit_capture_v2(altered,root,run,{**summary,'pluginDllSha256':altered_ref['sha256']},consumed,authority)
                    self.assertNotIn('verifiedLogoutScriptIds',observed['capture'])
                    self.assertEqual(set(observed['capture']['verifiedScriptIds']),{'1','2'})
            for label,change in [
                ('no installed artifact',lambda x:x.pop('installedPlugin')),
                ('wrong installed identity',lambda x:x.update(installedPlugin=artifact(dll+b'x'))),
                ('foreign source loader',lambda x:x['sourceResponses'][-1].update(loaderId='old-loader')),
                ('substituted fetched body',lambda x:x['sources'][-1].update(bodyArtifact=artifact(bundle+b'x'))),
                ('wrong asset query',lambda x:x['scripts'][-1].update(url=app_url+'&x=y')),
                ('duplicate executed script ID',lambda x:x['scripts'].append(copy.deepcopy(x['scripts'][-1]))),
            ]:
                with self.subTest(label=label):
                    altered=copy.deepcopy(raw);change(altered['nativeAuthTrace'])
                    observed=evidence.audit_capture_v2(altered,root,run,summary,consumed,authority)
                    self.assertNotIn('verifiedLogoutScriptIds',observed['capture'])
            installed_path=(folder/trace['installedPlugin']['path']).relative_to(root).as_posix()
            unconsumed={path:digest for path,digest in consumed.items() if path!=installed_path}
            observed=evidence.audit_capture_v2(raw,root,run,summary,unconsumed,authority)
            self.assertNotIn('verifiedLogoutScriptIds',observed['capture'])

    def test_installed_logout_position_handles_compacted_bundle_and_rejects_ambiguity(self):
        bundle=b'"use strict";(function(){function wrapLogout(client,original,isCurrent,reconcile){return function(...args){try{return original.apply(this,args)}catch(e){throw e}}}})();'
        dll=b'MZ'+len(bundle).to_bytes(4,'little')+bundle+b'Velvetfin.velvetfin.js\0'
        pos=evidence.installed_logout_position(dll,bundle)
        self.assertIsNotNone(pos)
        line,col=pos
        self.assertEqual(line,0)
        self.assertTrue(bundle.decode('utf8').splitlines()[line][col:].startswith('apply(this,args)'))

        real_bundle=(Path(__file__).resolve().parents[1]/'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js').read_bytes()
        real_dll=b'MZ'+len(real_bundle).to_bytes(4,'little')+real_bundle+b'Velvetfin.velvetfin.js\0'
        rpos=evidence.installed_logout_position(real_dll,real_bundle)
        self.assertIsNotNone(rpos)
        rline,rcol=rpos
        self.assertEqual(rline,0)
        self.assertTrue(real_bundle.decode('utf8').splitlines()[rline][rcol:].startswith('apply('))

        for bad in [bundle+bundle, bundle.replace(b'return original.apply(this,args)', b'if(0)return original.apply(this,args);return original.apply(this,args)'), bundle[:bundle.index(b'catch')]]:
            bdll=b'MZ'+len(bad).to_bytes(4,'little')+bad+b'Velvetfin.velvetfin.js\0'
            self.assertIsNone(evidence.installed_logout_position(bdll,bad))

if __name__=='__main__':unittest.main()
