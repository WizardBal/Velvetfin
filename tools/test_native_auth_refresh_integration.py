"""Behavioral RED for a source-bound asynchronous Native refresh.

All artifacts are reconstructed from pinned runtime bytes; no old receipt is used.
"""
import copy
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from urllib.parse import quote

import native_auth_evidence as evidence
import test_native_auth_evidence

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / '.test-results/rig-runtime-12.2/jellyfin-web'
BASE = 'http://127.0.0.1:8197/jellyfin/'
SHA = lambda b: hashlib.sha256(b).hexdigest()


def build(directory, instrument=b'unit-exact-init-script'):
    # Reuse the existing healthy replacement/session fixture and replace its
    # simplified script graph with real served/executed v2 artifacts.
    helper = test_native_auth_evidence.NativeAuthJoinTests(); helper.setUp()
    raw, bootstrap, root, run, consumed = helper.make_case(directory)
    folder = run / 'journeys'; runtime = root / 'runtime'; web = runtime / 'jellyfin-web'; web.mkdir(parents=True)
    def store(file, data):
        file.write_bytes(data); digest = SHA(data); consumed[file.relative_to(root).as_posix()] = digest; return digest
    def artifact(data):
        digest = SHA(data); file = folder / ('native-auth-bytes-' + digest + '.bin'); store(file, data)
        return {'path':file.name, 'sha256':digest, 'byteLength':len(data)}
    def body(name, obj):
        data=json.dumps(obj).encode(); file=folder/name; digest=store(file,data)
        return {'bodyArtifact':{'path':name,'sha256':digest,'byteLength':len(data)},'sha256':digest,'byteLength':len(data)}
    producer=root/'native-auth-observer.js'; producer_sha=store(producer,b'producer'); creator=root/'metrics.js'; creator_sha=store(creator,b'creator'); session='session'
    trace=raw['nativeAuthTrace']; trace.update(schema='native-auth-cdp/v2', helper={'path':str(producer),'sha256':producer_sha}, browserVersion='151.0.7922.34', errors=[], frameNavigations=[{'frameId':'frame','loaderId':'loader','url':BASE+'web/','at':3}], documentRequests=[{'frameId':'frame','loaderId':'loader','url':BASE+'web/','method':'GET','at':2}], contexts=[{'id':7,'at':4,'auxData':{'frameId':'frame','isDefault':True}}], contextEvents=[], scripts=[], sources=[], sourceResponses=[], commands=[])
    trace['instrumentation']={'url':'velvetfin-test-instrumentation://metrics/init.js','sha256':SHA(instrument),'sourceArtifact':artifact(instrument),'creator':{'path':str(creator),'sha256':creator_sha},'transport':'pinned Playwright InitScript IIFE'}
    for method,params in [('Runtime.enable',{}),('Debugger.enable',{}),('Debugger.setAsyncCallStackDepth',{'maxDepth':32}),('Page.enable',{}),('Network.enable',{})]:trace['commands'].append({'method':method,'sessionId':session,'params':params,'startedAt':0,'completedAt':1,'response':{}})
    files=[('sdk','node_modules.@jellyfin.sdk.bundle.js'),('axios','node_modules.axios.bundle.js'),('native:78701.10911a248782664da343.chunk.js','78701.10911a248782664da343.chunk.js'),('native:node_modules.@tanstack.query-core.bundle.js','node_modules.@tanstack.query-core.bundle.js'),('native:node_modules.@tanstack.react-query.bundle.js','node_modules.@tanstack.react-query.bundle.js'),('native:node_modules.react-dom.bundle.js','node_modules.react-dom.bundle.js'),('native:node_modules.@mui.material.bundle.js','node_modules.@mui.material.bundle.js')]
    manifest=[]; ids={};
    for index,(kind,name) in enumerate(files,1):
        data=(WEB/name).read_bytes();digest=store(web/name,data);url=BASE+'web/'+quote(name);sid=str(index);ids[kind]=(sid,url)
        manifest.append({'path':name,'sourceSha256':digest,'configuredSha256':digest,'bytes':len(data)})
        trace['scripts'].append({'kind':kind,'sessionId':session,'scriptId':sid,'url':url,'executionContextId':7,'at':6,'sha256':digest})
        trace['commands'].append({'method':'Debugger.getScriptSource','sessionId':session,'params':{'scriptId':sid},'startedAt':6,'completedAt':7,'responseArtifact':artifact(json.dumps({'scriptSource':data.decode('utf8')}).encode())})
        trace['sources'].append({'kind':kind,'url':url,'status':200,'nativeRequestId':'source-'+sid,'bodyArtifact':artifact(data),'sha256':digest,'bytes':len(data)})
        trace['sourceResponses'].append({'requestId':'source-'+sid,'url':url,'status':200,'frameId':'frame','loaderId':'loader','at':5})
    sid='instrument';url=trace['instrumentation']['url'];ids['instrumentation']=(sid,url)
    trace['scripts'].append({'kind':'instrumentation','sessionId':session,'scriptId':sid,'url':url,'executionContextId':7,'at':6,'sha256':SHA(instrument)})
    trace['commands'].append({'method':'Debugger.getScriptSource','sessionId':session,'params':{'scriptId':sid},'startedAt':6,'completedAt':7,'responseArtifact':artifact(json.dumps({'scriptSource':instrument.decode()}).encode())})
    def frame(kind,name,col):
        sid,url=ids[kind]; return {'scriptId':sid,'url':url,'functionName':name,'lineNumber':0,'columnNumber':col}
    sdk={'type':'script','stack':{'callFrames':[frame('sdk','value',618036)]}}
    # CDP frames are zero-based. These ordered anchors and stack boundaries are
    # from the actual Native 295 System/Info request, with unrelated frames omitted.
    def anchor(kind,name,line,col):
        row=frame(kind,name,col);row['lineNumber']=line;return row
    query={'type':'script','stack':{'callFrames':[anchor('instrumentation','XMLHttpRequest.send',12,225),anchor('axios','xhr',1,47637),anchor('axios','Mr',1,73137),anchor('sdk','',1,30498),anchor('sdk','',1,611583),anchor('sdk','',1,618061)],'parent':{'description':'Promise.then','callFrames':[anchor('sdk','value',1,618036),anchor('native:78701.10911a248782664da343.chunk.js','queryFn',0,78612),anchor('native:node_modules.@tanstack.query-core.bundle.js','m',1,49912),anchor('native:node_modules.@tanstack.react-query.bundle.js','',0,3879),anchor('native:node_modules.react-dom.bundle.js','ri',1,93060)],'parent':{'description':'postMessage','callFrames':[anchor('native:node_modules.@mui.material.bundle.js','value',0,108132),anchor('native:node_modules.react-dom.bundle.js','De',1,16771)]}}}}
    old=raw['authenticationActions'][0]['tokenSha256']; user='1'*32; token='new-unit-token'; new=SHA(token.encode()); device='d'*64; header='e'*64
    signout={'kind':'sign-out','start':10,'completedAt':20,'completed':True,'userId':user,'nativeBefore':{'uid':user,'serverId':bootstrap['serverId']},'remainingTokenSha256':None,'tokenSha256':old,'preRevocationControl':{**body('before-user.json',{'Id':user}),'method':'GET','url':BASE+'Users/'+user,'userId':user,'tokenSha256':old,'status':200,'startedAt':10,'completedAt':12,'deviceIdSha256':device,'headerSha256':{'authorization':header}},'revocationControl':{'method':'GET','url':BASE+'Users/'+user,'userId':user,'tokenSha256':old,'status':401,'startedAt':19,'completedAt':20,'deviceIdSha256':device,'headerSha256':{'authorization':header}}}
    login={'kind':'sign-in','start':21,'completedAt':30,'completed':True,'userId':user,'serverId':bootstrap['serverId'],'nativeIdentity':{'uid':user,'userId':user,'serverId':bootstrap['serverId']},'tokenSha256':new}
    raw['authenticationActions']=[signout,login];raw['authenticationResponses']=[{**body('new-auth.json',{'User':{'Id':user},'ServerId':bootstrap['serverId'],'AccessToken':token}),'status':200,'at':22,'fields':{'userId':user,'serverId':bootstrap['serverId'],'tokenSha256':new}}]
    current={**body('current-user.json',{'Id':user}),'status':200,'at':26,'requestGuid':'current','url':BASE+'Users/'+user,'userId':user};raw['authenticationCurrentUsers']=[current]
    trace['requests']=[{'requestId':'current','method':'GET','url':current['url'],'frameId':'frame','loaderId':'loader','at':26},{'requestId':'revoke','method':'POST','url':BASE+'Sessions/Logout','frameId':'frame','loaderId':'loader','at':13,'wallTime':.013,'timestamp':1.002,'initiator':sdk},{'requestId':'failed','method':'GET','url':BASE+'System/Info','frameId':'frame','loaderId':'loader','at':16,'wallTime':.016,'timestamp':1.006,'queryParameters':[],'initiator':query}]
    trace['responses']=[{'requestId':'current','status':200},{'requestId':'revoke','status':204,'timestamp':1.004},{'requestId':'failed','status':401,'timestamp':1.007}]
    trace['sockets']=[{'kind':'created','requestId':'live','url':'ws://127.0.0.1:8197/jellyfin/socket','at':25,'tokens':[{'sha256':new}],'initiator':sdk},{'kind':'handshake','requestId':'live','status':101,'at':25},{'kind':'frame','requestId':'live','opcode':1,'payloadData':'{"MessageType":"KeepAlive"}','at':26}]
    raw['authenticationSockets']=[{'url':'ws://127.0.0.1:8197/jellyfin/socket','at':25,'tokens':[{'sha256':new}]}];raw['sockets']=[{'url':'ws://127.0.0.1:8197/jellyfin/socket?ApiKey=REDACTED','createdAt':25,'errors':[],'receivedFrames':1,'closedAt':None}]
    raw['requests']=[{'requestGuid':'current','nativeRequestId':'current','method':'GET','status':200,'url':current['url']},{'requestGuid':'revoke','nativeRequestId':'revoke','method':'POST','status':204,'url':BASE+'Sessions/Logout'},{'requestGuid':'failed','nativeRequestId':'failed','method':'GET','status':401,'url':BASE+'System/Info','body':None},{'requestGuid':'before','nativeRequestId':'before','method':'GET','status':200,'url':BASE+'System/Info','body':None,'at':9},{'requestGuid':'after','nativeRequestId':'after','method':'GET','status':200,'url':BASE+'System/Info','body':None,'at':31}]
    raw['authenticationRequests']=[{'requestGuid':'current','tokens':[{'sha256':new}]},{'requestGuid':'revoke','tokens':[{'sha256':old}]},{'requestGuid':'failed','tokens':[{'header':'authorization','sha256':SHA(b'null')}],'queryParameters':[],'deviceIdSha256':device,'headerSha256':{'authorization':header}},{'requestGuid':'before','tokens':[{'header':'authorization','sha256':old}],'queryParameters':[],'deviceIdSha256':device,'headerSha256':{'authorization':header}},{'requestGuid':'after','tokens':[{'header':'authorization','sha256':new}],'queryParameters':[],'deviceIdSha256':device,'headerSha256':{'authorization':header}}]
    raw['badResponses']=[{'status':401,'url':BASE+'System/Info','at':17}];raw['console']=[{'type':'error','url':BASE+'System/Info','at':17,'text':'Failed to load resource: the server responded with a status of 401 (Unauthorized)'}]
    # The recovery request succeeds after token issuance (22), before the
    # complete sign-in (30), matching the actual Native observation.
    raw['requests'][-1]['at']=28
    for name,at in [('before',9),('after',28)]:trace['requests'].append({'requestId':name,'method':'GET','url':BASE+'System/Info','frameId':'frame','loaderId':'loader','at':at,'wallTime':at/1000,'timestamp':at/1000,'queryParameters':[],'initiator':query});trace['responses'].append({'requestId':name,'status':200,'timestamp':at/1000})
    for name,token_hash in [('failed',SHA(b'null')),('before',old),('after',new)]:
        row=next(x for x in trace['requests'] if x['requestId']==name);row.update(deviceIdSha256=device,headerSha256={'authorization':header},tokens=[{'header':'authorization','sha256':token_hash}])
    authority={'base':BASE,'runtime':str(runtime),'browserVersion':'151.0.7922.34','_owned':True,'people':[user]};summary={'nativeWebProfile':{'files':manifest}}
    return raw,bootstrap,root,run,consumed,authority,summary,ids


def parsed_hash_capture(raw, run):
    trace = raw['nativeAuthTrace']
    trace['sourceProof'] = 'script-parsed-sha256/v1'
    for script in trace['scripts']:
        command = next(row for row in trace['commands'] if row.get('method') == 'Debugger.getScriptSource'
                       and row['params']['scriptId'] == script['scriptId'])
        reply = json.loads((run/'journeys'/command['responseArtifact']['path']).read_bytes())
        lines = reply['scriptSource'].split('\n')
        script['scriptParsed'] = {'hash':script['sha256'], 'startLine':0, 'startColumn':0,
                                  'endLine':len(lines)-1, 'endColumn':len(lines[-1].encode('utf-16-le'))//2,
                                  'length':len(reply['scriptSource'].encode('utf-16-le'))//2, 'isLiveEdit':False}
    trace['commands'] = [row for row in trace['commands'] if row.get('method') != 'Debugger.getScriptSource']


class NativeRefreshIntegrationTests(unittest.TestCase):
    def test_native_parse_hashes_bind_exact_served_bytes_without_legacy_source_commands(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as directory:
            raw, bootstrap, root, run, consumed, authority, summary, ids = build(directory, '/* é 😀 */'.encode())
            parsed_hash_capture(raw, run)
            def qualify(value):
                return evidence.audit_capture_v2(value, root, run, summary, consumed, authority, bootstrap)
            expected = [{'httpIndex':0, 'consoleIndex':0, 'requestId':'failed', 'kind':'native-async-system-info-refresh'}]
            self.assertEqual(qualify(raw)['logout'], expected)
            self.assertEqual(qualify(raw)['capture']['unverifiedScripts'], [])
            for at in [float('inf'), float('-inf'), float('nan'), True]:
                changed = copy.deepcopy(raw)
                script = changed['nativeAuthTrace']['scripts'][0]
                script['at'] = at
                with self.subTest(parse_time=at):
                    self.assertNotIn(script['scriptId'], qualify(changed)['capture']['verifiedScriptIds'])
            for label, change in [
                ('missing hash', lambda t:t['scripts'][0]['scriptParsed'].pop('hash')),
                ('wrong hash', lambda t:t['scripts'][0]['scriptParsed'].update(hash='f'*64)),
                ('live edit', lambda t:t['scripts'][0]['scriptParsed'].update(isLiveEdit=True)),
                ('unknown edit state', lambda t:t['scripts'][0]['scriptParsed'].update(isLiveEdit=None)),
                ('unknown format', lambda t:t.update(sourceProof='future')),
                ('explicit null format', lambda t:t.update(sourceProof=None)),
                ('missing format', lambda t:t.pop('sourceProof')),
                ('missing original metadata', lambda t:t['scripts'][0].pop('scriptParsed')),
                ('mixed old command', lambda t:t['commands'].append({'method':'Debugger.getScriptSource'})),
                ('wrong session', lambda t:t['scripts'][0].update(sessionId='other')),
                ('wrong loader', lambda t:t['sourceResponses'][0].update(loaderId='other')),
                ('wrapped parse source', lambda t:t['scripts'][0]['scriptParsed'].update(startColumn=1)),
                ('wrong end line', lambda t:t['scripts'][0]['scriptParsed'].update(endLine=1000)),
                ('wrong end column', lambda t:t['scripts'][0]['scriptParsed'].update(endColumn=1000)),
                ('wrong UTF16 length', lambda t:t['scripts'][0]['scriptParsed'].update(length=1)),
                ('wrong source URL', lambda t:t['scripts'][0].update(url=BASE+'web/other.js')),
                ('old capture error', lambda t:t['errors'].append({'phase':'script-source', 'message':'No script for id:1'})),
            ]:
                changed = copy.deepcopy(raw)
                change(changed['nativeAuthTrace'])
                with self.subTest(label=label):
                    self.assertEqual(qualify(changed)['logout'], [])
            for source in ['const name="é 😀";\n', '\ufeffconst name="é";\n', 'const x=1;\n//# sourceURL=other.js']:
                lines = source.split('\n')
                script = {'sha256':SHA(source.encode()), 'scriptParsed':{
                    'hash':SHA(source.encode()), 'startLine':0, 'startColumn':0, 'endLine':len(lines)-1,
                    'endColumn':len(lines[-1].encode('utf-16-le'))//2, 'length':len(source.encode('utf-16-le'))//2}}
                self.assertTrue(evidence.script_parsed_source(script, source.encode()))
                altered = copy.deepcopy(script)
                altered['scriptParsed']['length'] = len(source)
                self.assertEqual(evidence.script_parsed_source(altered, source.encode()), '😀' not in source)
                self.assertFalse(evidence.script_parsed_source(script, (' '+source).encode()))
                self.assertFalse(evidence.script_parsed_source(script, source.lstrip('\ufeff').encode()+b' '))
                self.assertFalse(evidence.script_parsed_source(script, b'\xff'))
                for malformed in [None, 1, [], {}]:
                    altered = copy.deepcopy(script)
                    altered['scriptParsed']['hash'] = malformed
                    self.assertFalse(evidence.script_parsed_source(altered, source.encode()))

    def test_full_owned_capture_and_async_refresh_join(self):
        with tempfile.TemporaryDirectory() as directory:
            raw,bootstrap,root,run,consumed,authority,summary,ids=build(directory)
            capture=evidence.audit_capture_v2(raw,root,run,summary,consumed,authority,bootstrap)
            self.assertEqual(capture['capture']['unverifiedScripts'],[])
            self.assertEqual(set(capture['capture']['verifiedScriptIds']),{sid for sid,_ in ids.values()})
            request=next(x for x in raw['nativeAuthTrace']['requests'] if x['requestId']=='failed')
            resolved=evidence.resolved_initiator(request);self.assertIsNotNone(resolved)
            frames=[];stack=resolved['stack']
            while stack:frames.extend(stack['callFrames']);stack=stack.get('parent')
            self.assertFalse(any(x['functionName']=='s.logout' for x in frames))
            self.assertEqual(capture['logout'],[{'httpIndex':0,'consoleIndex':0,'requestId':'failed','kind':'native-async-system-info-refresh'}])
            changes=[lambda x:x['nativeAuthTrace']['requests'][2].update(url=BASE+'UserViews'),lambda x:x['nativeAuthTrace']['requests'][2]['queryParameters'].append({'name':'token','sha256':'f'*64}),lambda x:x['nativeAuthTrace']['requests'][2]['initiator']['stack']['parent']['callFrames'][1].update(lineNumber=1),lambda x:x['nativeAuthTrace']['requests'][2]['initiator']['stack']['parent']['callFrames'][1].update(columnNumber=1),lambda x:x['nativeAuthTrace']['requests'][2]['initiator']['stack']['parent']['parent']['callFrames'][0].update(lineNumber=1),lambda x:x['nativeAuthTrace']['requests'][2]['initiator']['stack']['parent']['parent']['callFrames'][0].update(url=BASE+'velvetfin/velvetfin.js'),lambda x:x['nativeAuthTrace']['contextEvents'].append({'kind':'destroyed','executionContextId':7,'at':15}),lambda x:x['nativeAuthTrace']['requests'][2].update(loaderId='other'),lambda x:x['nativeAuthTrace']['requests'][2].update(deviceIdSha256='f'*64),lambda x:x['authenticationRequests'][2]['tokens'][0].update(sha256='f'*64),lambda x:x['authenticationActions'][0].update(completed=False),lambda x:x['authenticationActions'][1]['nativeIdentity'].update(uid='2'*32),lambda x:x['requests'][-1].update(status=401),lambda x:x['console'].append(copy.deepcopy(x['console'][0]))]
            for change in changes:
                altered=copy.deepcopy(raw);change(altered)
                with self.subTest(change=str(change)):self.assertEqual(evidence.audit_capture_v2(altered,root,run,summary,consumed,authority,bootstrap)['logout'],[])
            more=[lambda x:x['requests'][2].update(method='POST'),lambda x:x['requests'][2].update(body='payload'),lambda x:x['requests'][2].update(status=403),lambda x:x['authenticationRequests'][2]['queryParameters'].append({'name':'other'}),lambda x:x['authenticationRequests'][2]['tokens'].append({'header':'authorization','sha256':'f'*64}),lambda x:x['nativeAuthTrace']['requests'][2].pop('headerSha256'),lambda x:x['nativeAuthTrace']['requests'][2]['tokens'][0].update(sha256='f'*64),lambda x:x['nativeAuthTrace']['requests'][2].update(frameId='other'),lambda x:x['nativeAuthTrace']['contexts'][0]['auxData'].update(isDefault=False),lambda x:x['nativeAuthTrace']['requests'][2].update(wallTime=.021),lambda x:x['nativeAuthTrace']['responses'][1].update(status=500),lambda x:x['authenticationActions'][0]['revocationControl'].update(status=200),lambda x:x['authenticationActions'][0]['preRevocationControl'].update(status=401),lambda x:x['authenticationActions'][1].update(tokenSha256=x['authenticationActions'][0]['tokenSha256']),lambda x:x['authenticationActions'][1].update(completed=False),lambda x:x['authenticationRequests'][-1]['tokens'][0].update(sha256='f'*64),lambda x:x['requests'][-2].update(status=401),lambda x:x['badResponses'].append(copy.deepcopy(x['badResponses'][0])),lambda x:x['console'][0].update(at=1000),lambda x:x['nativeAuthTrace']['scripts'][2].update(sha256='f'*64)]
            for change in more:
                altered=copy.deepcopy(raw);change(altered)
                with self.subTest(change=str(change)):self.assertEqual(evidence.audit_capture_v2(altered,root,run,summary,consumed,authority,bootstrap)['logout'],[])
            altered=copy.deepcopy(raw);altered['authenticationRequests'][2]['headerSha256']['authorization']='f'*64
            self.assertEqual(evidence.audit_capture_v2(altered,root,run,summary,consumed,authority,bootstrap)['logout'],[])
            timing=[('before started during logout',3,'wallTime',.010),('before response after logout',3,'responseTimestamp',.011),('after before auth issuance',4,'wallTime',.021),('after after sign-in',4,'wallTime',.031),('after response after sign-in',4,'responseTimestamp',.031)]
            for label,index,key,value in timing:
                altered=copy.deepcopy(raw);rid=altered['nativeAuthTrace']['requests'][index]['requestId']
                if key=='responseTimestamp':next(x for x in altered['nativeAuthTrace']['responses'] if x['requestId']==rid)['timestamp']=value
                else:altered['nativeAuthTrace']['requests'][index][key]=value
                with self.subTest(case=label):self.assertEqual(evidence.audit_capture_v2(altered,root,run,summary,consumed,authority,bootstrap)['logout'],[])
            altered=copy.deepcopy(raw);trace=altered['nativeAuthTrace'];mui=next(x for x in trace['scripts'] if x['kind']=='native:node_modules.@mui.material.bundle.js');mui['executionContextId']=8;trace['contexts'].append({'id':8,'at':4,'auxData':{'frameId':'frame','isDefault':True}});trace['contextEvents'].append({'kind':'destroyed','executionContextId':8,'at':15})
            capture=evidence.audit_capture_v2(altered,root,run,summary,consumed,authority,bootstrap);self.assertEqual(capture['capture']['unverifiedScripts'],[]);self.assertEqual(capture['logout'],[])
            for change in [lambda s:s['callFrames'].pop(1),lambda s:s['callFrames'][1].update(columnNumber=1),lambda s:s['callFrames'][3].update(columnNumber=1),lambda s:s['callFrames'].reverse()]:
                altered=copy.deepcopy(raw);change(altered['nativeAuthTrace']['requests'][2]['initiator']['stack']);self.assertEqual(evidence.audit_capture_v2(altered,root,run,summary,consumed,authority,bootstrap)['logout'],[])
            for index,destroyed in [(3,8),(4,27)]:
                altered=copy.deepcopy(raw);trace=altered['nativeAuthTrace'];original=next(s for s in trace['scripts'] if s['kind']=='native:node_modules.@mui.material.bundle.js');script=copy.deepcopy(original);script.update(scriptId='control-ancestor',executionContextId=8);trace['scripts'].append(script)
                command=copy.deepcopy(next(c for c in trace['commands'] if c.get('method')=='Debugger.getScriptSource' and c.get('params',{}).get('scriptId')==original['scriptId']));command['params']['scriptId']='control-ancestor';trace['commands'].append(command);trace['contexts'].append({'id':8,'at':4,'auxData':{'frameId':'frame','isDefault':True}});trace['contextEvents'].append({'kind':'destroyed','executionContextId':8,'at':destroyed})
                control=trace['requests'][index];control['initiator']=copy.deepcopy(control['initiator']);control['initiator']['stack']['parent']['parent']['callFrames'][0]['scriptId']='control-ancestor'
                capture=evidence.audit_capture_v2(altered,root,run,summary,consumed,authority,bootstrap);self.assertEqual(capture['capture']['unverifiedScripts'],[])
                with self.subTest(control=control['requestId']):self.assertEqual(capture['logout'],[])


    def test_native_resize_refresh_requires_source_anchors_and_joins(self):
        with tempfile.TemporaryDirectory() as directory:
            raw,bootstrap,root,run,consumed,authority,summary,ids=build(directory)
            sid,url=ids['native:78701.10911a248782664da343.chunk.js']
            def frame(column):return {'scriptId':sid,'url':url,'functionName':'','lineNumber':0,'columnNumber':column}
            request=raw['nativeAuthTrace']['requests'][2]
            request['initiator']['stack']['parent']['parent']={'description':'postMessage','callFrames':[frame(71595)],'parent':{'description':'requestAnimationFrame','callFrames':[frame(71193)]}}
            def qualify(value):return evidence.audit_capture_v2(value,root,run,summary,consumed,authority,bootstrap)['logout']
            self.assertEqual(qualify(raw),[{'httpIndex':0,'consoleIndex':0,'requestId':'failed','kind':'native-async-system-info-refresh'}])
            def first(x):return x['nativeAuthTrace']['requests'][2]['initiator']['stack']['parent']['parent']
            changes=[lambda x:first(x)['callFrames'][0].update(columnNumber=71596),lambda x:first(x)['parent']['callFrames'][0].update(columnNumber=71194),lambda x:first(x)['parent'].update(description='timeout'),lambda x:first(x)['callFrames'].append({'scriptId':'unknown','url':'http://example/velvetfin.js','functionName':'','lineNumber':0,'columnNumber':0}),lambda x:x['nativeAuthTrace']['requests'][2].update(deviceIdSha256='f'*64),lambda x:x['authenticationRequests'][2]['tokens'][0].update(sha256='f'*64),lambda x:next(r for r in x['nativeAuthTrace']['responses'] if r['requestId']=='failed').update(requestId='broken'),lambda x:x['requests'][-2].update(status=401),lambda x:x['requests'][-1].update(status=401),lambda x:x['nativeAuthTrace']['contextEvents'].append({'kind':'destroyed','executionContextId':7,'at':15})]
            for change in changes:
                changed=copy.deepcopy(raw);change(changed)
                with self.subTest(change=str(change)):self.assertEqual(qualify(changed),[])

if __name__=='__main__':
    import sys
    instrument = '/* é 😀 */'.encode() if len(sys.argv) > 2 and sys.argv[2] == 'parsed' else b'unit-exact-init-script'
    raw,bootstrap,root,run,consumed,authority,summary,ids=build(sys.argv[1], instrument)
    if len(sys.argv) > 2 and sys.argv[2] == 'parsed':
        parsed_hash_capture(raw, run)
    summary.update(runtimeVersion='12.2',port=8197,baseUrl='/jellyfin')
    summary['nativeWebProfile']['sourceWebroot']=str(Path(authority['runtime'])/'jellyfin-web')
    print(json.dumps({'raw':raw,'bootstrap':bootstrap,'root':str(root),'run':str(run),'authority':authority,'summary':summary,'ids':ids}))

