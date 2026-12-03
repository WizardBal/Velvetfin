"""Synthetic source-closure and close-target counterexamples; no diagnostic allowance."""
import copy,hashlib,json,tempfile,unittest
from pathlib import Path
import native_close_evidence as evidence

class NativeCloseEvidence(unittest.TestCase):
    def test_source_context_and_unique_connecting_target_are_required(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);run=root/'run';out=run/'journeys';out.mkdir(parents=True);consumed={}
            def artifact(data):
                digest=hashlib.sha256(data).hexdigest();name='native-auth-bytes-'+digest+'.bin';file=out/name;file.write_bytes(data);consumed[file.relative_to(root).as_posix()]=digest;return {'path':name,'sha256':digest,'byteLength':len(data)}
            creator=root/'native-socket-close-observer.js';creator.write_bytes(b'observer');creator_sha=hashlib.sha256(b'observer').hexdigest();consumed[creator.name]=creator_sha
            source=b'close observer source';source_sha=hashlib.sha256(source).hexdigest();browser=root/'native-socket-close-browser.js';browser.write_bytes(source);consumed[browser.name]=source_sha;sdk='function caller() { return 1; }';url='http://127.0.0.1:8197/jellyfin/web/node_modules.%40jellyfin.sdk.bundle.js';socket='ws://127.0.0.1:8197/jellyfin/socket';token=hashlib.sha256(b'secret').hexdigest()
            def reply(text):return artifact(json.dumps({'scriptSource':text}).encode())
            close={'schema':'native-close-call/v1','creator':{'path':str(creator),'sha256':creator_sha},'browserSource':{'path':str(browser),'sha256':source_sha},'sourceSha256':source_sha,'sourceArtifact':artifact(source),'url':'velvetfin-test-instrumentation://native-socket-close/init.js','errors':[],'scripts':[{'scriptId':'close','executionContextId':7,'at':5,'sha256':source_sha}],'commands':[{'method':'Runtime.addBinding','sessionId':'s','params':{'name':'__vfNativeCloseCapture'},'response':{},'completedAt':1},{'method':'Page.addScriptToEvaluateOnNewDocument','sessionId':'s','params':{'source':source.decode()},'response':{'identifier':'id'},'completedAt':1},{'method':'Debugger.getScriptSource','sessionId':'s','params':{'scriptId':'close'},'responseArtifact':reply(source.decode())}],'calls':[{'executionContextId':7,'receivedAt':12,'documentId':'d','sequence':1,'at':11,'timeOrigin':2,'url':socket,'tokens':[{'parameter':'apikey','sha256':token}],'before':0,'after':2,'stack':'Error\n at close (velvetfin-test-instrumentation://native-socket-close/init.js:1:1)\n at caller ('+url+':1:2)'}]}
            trace={'sessionId':'s','documentRequests':[{'at':2}],'frameNavigations':[{'frameId':'f','loaderId':'l','at':3}],'contexts':[{'id':7,'at':4,'auxData':{'frameId':'f','isDefault':True}}],'contextEvents':[],'scripts':[{'scriptId':'sdk','kind':'sdk','url':url,'executionContextId':7}],'commands':[{'method':'Debugger.getScriptSource','sessionId':'s','params':{'scriptId':'sdk'},'responseArtifact':reply(sdk)}],'sockets':[{'kind':'created','requestId':'request','url':socket,'at':10,'tokens':[{'parameter':'apikey','sha256':token}],'initiator':{'stack':{'callFrames':[{'scriptId':'sdk'}]}}},{'kind':'error','requestId':'request','at':11,'errorMessage':'WebSocket is closed before the connection is established.'},{'kind':'closed','requestId':'request','at':12}],'closeCapture':close};raw={'nativeAuthTrace':trace,'authenticationSockets':[{'url':socket,'at':10,'tokens':[{'parameter':'apikey','sha256':token}]}],'sockets':[{'url':socket+'?ApiKey=REDACTED','createdAt':10,'errors':['WebSocket is closed before the connection is established.']}],'console':[{'type':'warning','at':11,'text':"WebSocket connection to '"+socket+"?ApiKey=secret' failed: WebSocket is closed before the connection is established."}]}
            result=evidence.verify(raw,root,run,consumed,{'sdk'});self.assertEqual(result['issues'],[]);self.assertEqual(result['joins'][0]['requestId'],'request');self.assertIs(result['qualificationEnabled'],False)
            parsed = copy.deepcopy(raw)
            parsed_trace = parsed['nativeAuthTrace']
            parsed_trace['sourceProof'] = 'script-parsed-sha256/v1'
            parsed_trace['commands'] = []
            parsed_trace['documentRequests'][0].update(frameId='f', loaderId='l', method='GET')
            parsed_close = parsed_trace['closeCapture']
            parsed_close['commands'] = [row for row in parsed_close['commands']
                                        if row['method'] != 'Debugger.getScriptSource']
            sdk_bytes = sdk.encode('utf8')
            sdk_sha = hashlib.sha256(sdk_bytes).hexdigest()
            parsed_trace['sources'] = [dict(kind='sdk', url=url, status=200, sha256=sdk_sha, nativeRequestId='sdk-source',
                                             bytes=len(sdk_bytes), bodyArtifact=artifact(sdk_bytes))]
            parsed_trace['sourceResponses'] = [dict(requestId='sdk-source', url=url, status=200,
                                                     frameId='f', loaderId='l', at=4)]
            for script, script_url, data in [(parsed_trace['scripts'][0], url, sdk_bytes),
                                             (parsed_close['scripts'][0], parsed_close['url'], source)]:
                script.update(sessionId='s', url=script_url, at=5, sha256=hashlib.sha256(data).hexdigest(),
                              scriptParsed=dict(hash=hashlib.sha256(data).hexdigest(), startLine=0,
                                                startColumn=0, endLine=0, endColumn=len(data), length=len(data), isLiveEdit=False))
            self.assertEqual(evidence.verify(parsed, root, run, consumed, {'sdk'}), result)
            def delivered_case(created_at=12):
                case=copy.deepcopy(parsed)
                trace=case['nativeAuthTrace']
                trace['closeCapture']['calls'][0]['receivedAt']=14
                trace['sockets'][0]['at']=created_at
                trace['sockets'][1]['at']=created_at+1
                trace['sockets'][2]['at']=created_at+2
                case['authenticationSockets'][0]['at']=created_at
                case['sockets'][0]['createdAt']=created_at
                case['console'][0]['at']=created_at+1
                return case
            delivered=delivered_case()
            self.assertEqual(evidence.verify(delivered,root,run,consumed,{'sdk'}),result,
                             'native socket creation may reach the host after renderer close but before its binding receipt')
            for label,change in (
                ('duplicate target',lambda case:case['nativeAuthTrace']['sockets'].append({
                    **copy.deepcopy(case['nativeAuthTrace']['sockets'][0]),'requestId':'second'})),
                ('different close context',lambda case:case['nativeAuthTrace']['closeCapture']['calls'][0].update(executionContextId=8)),
                ('different creation source',lambda case:case['nativeAuthTrace']['sockets'][0]['initiator']['stack']['callFrames'][0].update(scriptId='other')),
                ('different token',lambda case:case['nativeAuthTrace']['sockets'][0]['tokens'][0].update(sha256='f'*64)),
            ):
                with self.subTest(delivery_control=label):
                    changed=delivered_case();change(changed)
                    self.assertTrue(evidence.verify(changed,root,run,consumed,{'sdk'})['issues'])
            self.assertTrue(evidence.verify(delivered_case(15),root,run,consumed,{'sdk'})['issues'],
                            'creation delivered after the close binding is outside the proved window')
            established=copy.deepcopy(parsed)
            established['nativeAuthTrace']['sockets'].append({'kind':'handshake','requestId':'request','at':10,'status':101})
            self.assertTrue(evidence.verify(established,root,run,consumed,{'sdk'})['issues'])
            expired=copy.deepcopy(parsed)
            expired['nativeAuthTrace']['closeCapture']['calls'][0].update(at=1011,receivedAt=1014)
            expired['nativeAuthTrace']['sockets'][1]['at']=1013
            expired['nativeAuthTrace']['sockets'][2]['at']=1014
            expired['console'][0]['at']=1013
            self.assertTrue(evidence.verify(expired,root,run,consumed,{'sdk'})['issues'],
                            'the original normalized one-second creation lookback remains bounded')
            for label, change in [
                ('unknown format', lambda trace: trace.update(sourceProof='unknown')),
                ('null format', lambda trace: trace.update(sourceProof=None)),
                ('missing format', lambda trace: trace.pop('sourceProof')),
                ('mixed regular RPC', lambda trace: trace['commands'].append(raw['nativeAuthTrace']['commands'][0])),
                ('mixed close RPC', lambda trace: trace['closeCapture']['commands'].append(close['commands'][-1])),
                ('missing observer proof', lambda trace: trace['closeCapture']['scripts'][0].pop('scriptParsed')),
                ('observer live edit', lambda trace: trace['closeCapture']['scripts'][0]['scriptParsed'].update(isLiveEdit=True)),
                ('unknown observer live edit', lambda trace: trace['closeCapture']['scripts'][0]['scriptParsed'].update(isLiveEdit=None)),
                ('observer hash mismatch', lambda trace: trace['closeCapture']['scripts'][0]['scriptParsed'].update(hash='f'*64)),
                ('observer source URL', lambda trace: trace['closeCapture']['scripts'][0].update(url=url)),
                ('observer session', lambda trace: trace['closeCapture']['scripts'][0].update(sessionId='other')),
                ('observer empty ID', lambda trace: trace['closeCapture']['scripts'][0].update(scriptId='')),
                ('observer missing coordinate', lambda trace: trace['closeCapture']['scripts'][0]['scriptParsed'].pop('endLine')),
                ('observer noninteger coordinate', lambda trace: trace['closeCapture']['scripts'][0]['scriptParsed'].update(endColumn=True)),
                ('observer shifted source', lambda trace: trace['closeCapture']['scripts'][0]['scriptParsed'].update(startColumn=1)),
                ('observer wrong end line', lambda trace: trace['closeCapture']['scripts'][0]['scriptParsed'].update(endLine=1)),
                ('observer wrong end column', lambda trace: trace['closeCapture']['scripts'][0]['scriptParsed'].update(endColumn=1)),
                ('observer wrong length', lambda trace: trace['closeCapture']['scripts'][0]['scriptParsed'].update(length=1)),
                ('observer noninteger length', lambda trace: trace['closeCapture']['scripts'][0]['scriptParsed'].update(length=True)),
                ('observer unknown metadata', lambda trace: trace['closeCapture']['scripts'][0]['scriptParsed'].update(sourceURL='other')),
                ('missing SDK hash', lambda trace: trace['scripts'][0]['scriptParsed'].pop('hash')),
                ('SDK live edit', lambda trace: trace['scripts'][0]['scriptParsed'].update(isLiveEdit=True)),
                ('SDK wrong span', lambda trace: trace['scripts'][0]['scriptParsed'].update(endColumn=1)),
                ('SDK wrong length', lambda trace: trace['scripts'][0]['scriptParsed'].update(length=1)),
                ('SDK source session', lambda trace: trace['scripts'][0].update(sessionId='other')),
                ('SDK response frame', lambda trace: trace['sourceResponses'][0].update(frameId='other')),
                ('SDK response loader', lambda trace: trace['sourceResponses'][0].update(loaderId='other')),
                ('SDK response timing', lambda trace: trace['sourceResponses'][0].update(at=6)),
                ('duplicate SDK response', lambda trace: trace['sourceResponses'].append(copy.deepcopy(trace['sourceResponses'][0]))),
                ('duplicate SDK body', lambda trace: trace['sources'].append(copy.deepcopy(trace['sources'][0]))),
                ('SDK body status', lambda trace: trace['sources'][0].update(status=403)),
                ('SDK caller line outside source', lambda trace: trace['closeCapture']['calls'][0].update(
                    stack='Error\n at caller ('+url+':2:1)')),
                ('SDK caller column outside source', lambda trace: trace['closeCapture']['calls'][0].update(
                    stack='Error\n at caller ('+url+':1:999)')),
            ]:
                with self.subTest(parsed_control=label):
                    changed = copy.deepcopy(parsed)
                    change(changed['nativeAuthTrace'])
                    observed = evidence.verify(changed, root, run, consumed, {'sdk'})
                    self.assertTrue(observed['issues'])
                    self.assertEqual(observed['joins'], [])
            missing_optional = copy.deepcopy(parsed)
            for script in missing_optional['nativeAuthTrace']['scripts'] + missing_optional['nativeAuthTrace']['closeCapture']['scripts']:
                script['scriptParsed'].pop('isLiveEdit')
                script['scriptParsed'].pop('length')
            self.assertEqual(evidence.verify(missing_optional, root, run, consumed, {'sdk'}), result)
            unicode_source = 'function caller() { return "é😀"; }'.encode('utf8')
            unicode_case = copy.deepcopy(parsed)
            unicode_trace = unicode_case['nativeAuthTrace']
            unicode_sha = hashlib.sha256(unicode_source).hexdigest()
            unicode_trace['sources'][0].update(sha256=unicode_sha, bytes=len(unicode_source),
                                               bodyArtifact=artifact(unicode_source))
            unicode_trace['scripts'][0]['sha256'] = unicode_sha
            unicode_trace['scripts'][0]['scriptParsed'].update(hash=unicode_sha,
                endColumn=len(unicode_source.decode('utf8').encode('utf-16-le'))//2,
                length=len(unicode_source.decode('utf8').encode('utf-16-le'))//2)
            unicode_columns = len(unicode_source.decode('utf8').encode('utf-16-le'))//2
            unicode_trace['closeCapture']['calls'][0]['stack'] = 'Error\n at caller ('+url+':1:'+str(unicode_columns+1)+')'
            self.assertEqual(evidence.verify(unicode_case, root, run, consumed, {'sdk'}), result)
            invalid_column = copy.deepcopy(unicode_case)
            invalid_column['nativeAuthTrace']['closeCapture']['calls'][0]['stack'] = \
                'Error\n at caller ('+url+':1:'+str(unicode_columns+2)+')'
            self.assertTrue(evidence.verify(invalid_column, root, run, consumed, {'sdk'})['issues'])
            for text, line, end_line, end_column in [('a\nb', 2, 1, 1), ('a\r\nb', 2, 1, 1),
                                                     ('a\u2028b', 2, 1, 1), ('a\u2029b', 2, 1, 1),
                                                     ('a\vb', 1, 0, 3)]:
                changed = copy.deepcopy(parsed)
                trace = changed['nativeAuthTrace']
                data = text.encode('utf8')
                sha = hashlib.sha256(data).hexdigest()
                trace['sources'][0].update(sha256=sha, bytes=len(data), bodyArtifact=artifact(data))
                trace['scripts'][0]['sha256'] = sha
                trace['scripts'][0]['scriptParsed'].update(hash=sha, endLine=end_line, endColumn=end_column,
                                                          length=len(text.encode('utf-16-le'))//2)
                trace['closeCapture']['calls'][0]['stack'] = 'Error\n at caller ('+url+':'+str(line)+':2)'
                self.assertEqual(evidence.verify(changed, root, run, consumed, {'sdk'}), result)
                if text == 'a\vb':
                    trace['closeCapture']['calls'][0]['stack'] = 'Error\n at caller ('+url+':2:1)'
                    self.assertTrue(evidence.verify(changed, root, run, consumed, {'sdk'})['issues'])
            for changed_bytes in [b'\xef\xbb\xbf'+sdk_bytes, sdk_bytes+b'\n//# sourceURL=other.js']:
                changed = copy.deepcopy(parsed)
                changed['nativeAuthTrace']['sources'][0].update(sha256=hashlib.sha256(changed_bytes).hexdigest(),
                    bytes=len(changed_bytes), bodyArtifact=artifact(changed_bytes))
                self.assertTrue(evidence.verify(changed, root, run, consumed, {'sdk'})['issues'])
            rounded=copy.deepcopy(raw)
            rounded['nativeAuthTrace']['closeCapture']['calls'][0]['receivedAt']=10
            self.assertEqual(evidence.verify(rounded,root,run,consumed,{'sdk'}),result)
            for received in (9,float('inf'),float('nan'),True):
                rounded['nativeAuthTrace']['closeCapture']['calls'][0]['receivedAt']=received
                with self.subTest(received=received):
                    self.assertTrue(evidence.verify(rounded,root,run,consumed,{'sdk'})['issues'])
            skewed=copy.deepcopy(raw)
            skewed_trace=skewed['nativeAuthTrace']
            web='http://127.0.0.1:8197/jellyfin/web/'
            skewed_trace['frameNavigations'][0].update(url=web)
            skewed_trace['documentRequests'][0].update(requestId='l',loaderId='l',frameId='f',url=web,
                                                       method='GET',wallTime=.010,timestamp=1.01)
            skewed['requests']=[dict(nativeRequestId='l',url=web,method='GET',type='document',status=200,at=2)]
            skewed_trace['closeCapture']['calls'][0].update(at=19,receivedAt=11,timeOrigin=9.5)
            self.assertEqual(evidence.verify(skewed,root,run,consumed,{'sdk'}),
                             {**result,'joins':[{**result['joins'][0],'hostAt':11}]})
            for key,method in (
                ('unmeasured clock gap',lambda x:x['closeCapture']['calls'][0].update(receivedAt=9)),
                ('wrong document request',lambda x:x['documentRequests'][0].update(requestId='other')),
                ('wrong frame',lambda x:x['documentRequests'][0].update(frameId='other')),
                ('wrong method',lambda x:x['documentRequests'][0].update(method='POST')),
                ('ambiguous anchor',lambda x:x['documentRequests'].append(copy.deepcopy(x['documentRequests'][0]))),
                ('altered native clock',lambda x:x['documentRequests'][0].update(wallTime=.013)),
                ('origin unrelated to navigation',lambda x:x['closeCapture']['calls'][0].update(timeOrigin=0)),
                ('outlier clock offset',lambda x:x['documentRequests'][0].update(wallTime=.310)),
                ('replaced document',lambda x:x['frameNavigations'].append({'frameId':'f','loaderId':'other','at':9})),
                ('expired context',lambda x:x['contextEvents'].append({'kind':'destroyed','executionContextId':7,'at':9})),
            ):
                with self.subTest(clock_control=key):
                    broken=copy.deepcopy(skewed)
                    method(broken['nativeAuthTrace'])
                    self.assertTrue(evidence.verify(broken,root,run,consumed,{'sdk'})['issues'])
            for change in ({'nativeRequestId':'other'},{'status':403},{'type':'fetch'}):
                broken=copy.deepcopy(skewed);broken['requests'][0].update(change)
                self.assertTrue(evidence.verify(broken,root,run,consumed,{'sdk'})['issues'])
            for change in [lambda x:x['closeCapture']['calls'][0].update(executionContextId=8),lambda x:x['closeCapture']['calls'][0].update(stack='Error'),lambda x:x['closeCapture']['calls'][0]['tokens'][0].update(sha256='f'*64),lambda x:x['contextEvents'].append({'kind':'destroyed','executionContextId':7,'at':9}),lambda x:x['frameNavigations'].append({'frameId':'f','loaderId':'other','at':9}),lambda x:x['sockets'].append({**copy.deepcopy(x['sockets'][0]),'requestId':'second'}),lambda x:x['sockets'].pop(),lambda x:x['sockets'].append({'kind':'handshake','requestId':'request','at':10,'status':101}),lambda x:x['closeCapture']['commands'][0].update(completedAt=3),lambda x:x['closeCapture']['calls'][0].update(stack='Error\n at caller (http://localhost/velvetfin.js:1:2)')]:
                altered=copy.deepcopy(raw);change(altered['nativeAuthTrace']);self.assertTrue(evidence.verify(altered,root,run,consumed,{'sdk'})['issues'])
            altered=copy.deepcopy(raw);altered['console'].append(copy.deepcopy(altered['console'][0]));self.assertTrue(evidence.verify(altered,root,run,consumed,{'sdk'})['issues'])
            self.assertTrue(evidence.verify(raw,root,run,consumed,set())['issues']);changed=dict(consumed);changed[creator.name]='f'*64;self.assertTrue(evidence.verify(raw,root,run,changed,{'sdk'})['issues']);changed=dict(consumed);changed[browser.name]='f'*64;self.assertTrue(evidence.verify(raw,root,run,changed,{'sdk'})['issues'])

if __name__=='__main__':unittest.main()
