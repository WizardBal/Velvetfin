"""Synthetic unit cases for separate native WebSocket restart evidence."""
import copy,unittest
from test_availability_evidence import AvailabilityEvidence
import websocket_evidence as evidence

class WebsocketEvidence(unittest.TestCase):
    setUp=AvailabilityEvidence.setUp
    tearDown=AvailabilityEvidence.tearDown
    archive=AvailabilityEvidence.archive
    def fixture(self):
        common=AvailabilityEvidence.fixture(self);actual='ws://127.0.0.1:8197/jellyfin/socket?ApiKey=fixture-token'
        identity={'url':'ws://127.0.0.1:8197/jellyfin/socket?ApiKey=REDACTED','urlSha256':evidence.sha(actual.encode()),'tokenSha256':evidence.sha(b'fixture-token')}
        failed={**identity,'requestId':'failed','request':{'wallTime':1.3,'timestamp':10},'errors':[{'event':'Network.webSocketFrameError','requestId':'failed','timestamp':10.1,'errorMessage':evidence.MESSAGE,'statusSource':evidence.STATUS_SOURCE}],'closed':{'timestamp':10.101},'frames':[]}
        live={**identity,'requestId':'live','request':{'wallTime':1.6,'timestamp':20},'response':{'event':'Network.webSocketHandshakeResponseReceived','timestamp':20.1,'status':101},'frames':[{'timestamp':20.2,'bytes':10,'opcode':1,'payloadSha256':'b'*64}],'errors':[]}
        authority={'userId':'fixture-user','serverId':'fixture-server','tokenSha256':identity['tokenSha256']}
        p={key:copy.deepcopy(common[key]) for key in ['base','expectedDllSha256','controlRequest','controlResponse','controlArtifacts']}
        p.update(schema='availability-websocket/v1',handshakes=[failed,live],failedHandshakeId='failed',recoveryHandshakeId='live',postStop101Ids=['live'],observedAt=2200,authority={'before':authority,'after':copy.deepcopy(authority)},nativeSockets=[{'nativeCdpRequestId':'failed','url':identity['url'],'createdAt':1300,'closedAt':1401,'errors':[evidence.MESSAGE],'receivedFrames':0},{'nativeCdpRequestId':'live','url':identity['url'],'createdAt':1600,'closedAt':None,'errors':[],'receivedFrames':1}])
        self.bootstrap=authority;self.raw={'sockets':copy.deepcopy(p['nativeSockets'])};return p
    def validate(self,p):return evidence.errors(p,self.directory,self.dll,self.bootstrap,self.raw)
    def fixture_reset(self):
        p=self.fixture()
        failed=p['handshakes'][0]
        message='Error during WebSocket handshake: net::ERR_CONNECTION_RESET'
        reset={key:failed[key] for key in ['url','urlSha256','tokenSha256']}
        reset.update(requestId='reset',request={'wallTime':1.025,'timestamp':5},errors=[{'event':'Network.webSocketFrameError','requestId':'reset','timestamp':5.01,'errorMessage':message,'statusSource':evidence.STATUS_SOURCE}],closed={'timestamp':5.015},frames=[])
        socket={'nativeCdpRequestId':'reset','url':reset['url'],'createdAt':1025,'closedAt':1040,'errors':[message],'receivedFrames':0,'sentFrames':0,'messageTypes':[]}
        console={'type':'error','text':"WebSocket connection to 'ws://127.0.0.1:8197/jellyfin/socket?ApiKey=fixture-token' failed: "+message,'url':'http://127.0.0.1:8197/jellyfin/web/node_modules.%40jellyfin.sdk.bundle.js?hash','at':1035}
        p['handshakes'].insert(0,reset)
        p['nativeSockets'].append(socket)
        self.raw['sockets'].append(copy.deepcopy(socket))
        self.raw['console']=[console]
        return p
    def test_exact_reset_during_owned_stop_supplements_existing_503_and_first_recovered101(self):
        p=self.fixture_reset()
        self.assertEqual(self.validate(p),[])
        self.assertEqual(evidence.diagnostic_id(p,self.raw['sockets'][-1]),'reset')
        self.assertEqual(evidence.diagnostic_id(p,self.raw['console'][0]),'reset')
        self.assertEqual(evidence.diagnostic_id(p,self.raw['sockets'][0]),'failed')
        sibling=copy.deepcopy(p['handshakes'][1])
        sibling['requestId']='second-failed'
        sibling['request']['wallTime']=1.35
        sibling['errors'][0]['requestId']='second-failed'
        p['handshakes'].insert(2,sibling)
        saved={**p['nativeSockets'][0],'nativeCdpRequestId':'second-failed','createdAt':1350,'closedAt':1451}
        p['nativeSockets'].append(saved)
        self.raw['sockets'].append(copy.deepcopy(saved))
        secondary={**p,'failedHandshakeId':'second-failed'}
        self.assertEqual(self.validate(p),[])
        self.assertEqual(self.validate(secondary),[])
        self.assertEqual(evidence.diagnostic_id(p,self.raw['console'][0]),'reset')
        self.assertIsNone(evidence.diagnostic_id(secondary,self.raw['console'][0]))
        self.assertIsNone(evidence.diagnostic_id(secondary,self.raw['sockets'][-2]))
        self.assertEqual(evidence.diagnostic_id(secondary,self.raw['sockets'][-1]),'second-failed')
    def test_reset_requires_exact_cdp_and_raw_records_inside_the_stop_window(self):
        for label,edit in [
            ('before stop',lambda p,raw:p['handshakes'][0]['request'].update(wallTime=1.009)),
            ('error after observed exit',lambda p,raw:p['handshakes'][0]['errors'][0].update(timestamp=5.08)),
            ('close after observed exit',lambda p,raw:p['handshakes'][0]['closed'].update(timestamp=5.08)),
            ('close before error',lambda p,raw:p['handshakes'][0]['closed'].update(timestamp=5.005)),
            ('wrong native error request ID',lambda p,raw:p['handshakes'][0]['errors'][0].update(requestId='other')),
            ('generic socket failure',lambda p,raw:p['handshakes'][0]['errors'][0].update(errorMessage='net::ERR_CONNECTION_REFUSED')),
            ('actual HTTP response',lambda p,raw:p['handshakes'][0].update(response={'status':101,'timestamp':5.01,'event':'Network.webSocketHandshakeResponseReceived'})),
            ('actual frame',lambda p,raw:p['handshakes'][0]['frames'].append({'timestamp':5.01,'bytes':10})),
            ('foreign token',lambda p,raw:p['handshakes'][0].update(tokenSha256='c'*64)),
            ('missing Playwright socket',lambda p,raw:raw['sockets'].pop()),
            ('different Playwright close',lambda p,raw:raw['sockets'][-1].update(closedAt=1050)),
            ('Playwright closed after observed exit',lambda p,raw:[row.update(closedAt=1103) for row in (p['nativeSockets'][-1],raw['sockets'][-1])]),
            ('Playwright saw a frame',lambda p,raw:[row.update(sentFrames=1) for row in (p['nativeSockets'][-1],raw['sockets'][-1])]),
            ('duplicate console',lambda p,raw:raw['console'].append(copy.deepcopy(raw['console'][0]))),
            ('console from Velvetfin',lambda p,raw:raw['console'][0].update(url='http://127.0.0.1:8197/jellyfin/web/velvetfin/velvetfin.js')),
            ('console from another token',lambda p,raw:raw['console'][0].update(text=raw['console'][0]['text'].replace('fixture-token','other'))),
            ('console after observed exit',lambda p,raw:raw['console'][0].update(at=1103)),
            ('no selected 503',lambda p,raw:p.update(failedHandshakeId='reset')),
            ('no recovered 101',lambda p,raw:p['handshakes'].pop()),
        ]:
            with self.subTest(label=label):
                p=self.fixture_reset()
                edit(p,self.raw)
                self.assertTrue(self.validate(p))
    def test_exact_native_rejected_handshake_and_first_recovered_received_frame_validate(self):
        p=self.fixture();self.assertEqual(self.validate(p),[])
        self.assertTrue(evidence.matches(p,self.raw['sockets'][0]))
        entry={'type':'error','text':"WebSocket connection to 'ws://127.0.0.1:8197/jellyfin/socket?ApiKey=fixture-token' failed: "+evidence.MESSAGE,'url':'http://127.0.0.1:8197/jellyfin/web/node_modules.%40jellyfin.sdk.bundle.js?hash','at':1400}
        self.assertTrue(evidence.matches(p,entry))
        for edit in [lambda r:r.update(text=r['text'].replace('503','403')),lambda r:r.update(text=r['text'].replace('fixture-token','another')),lambda r:r.update(url='http://127.0.0.1:8197/velvetfin/velvetfin.js'),lambda r:r.update(at=2000),lambda r:r.update(text='TypeError:503')]:
            changed=copy.deepcopy(entry);edit(changed);self.assertFalse(evidence.matches(p,changed))
    def test_missing_cdp_evidence_cannot_be_replaced_with_a_status_or_boolean(self):
        for edit in [lambda p:p['handshakes'][0]['errors'].clear(),lambda p:p['handshakes'][0]['errors'][0].update(errorMessage=evidence.MESSAGE.replace('503','403')),lambda p:p['handshakes'][0]['errors'][0].update(statusSource='assumed503'),lambda p:p['handshakes'][0]['errors'][0].update(requestId='another'),lambda p:p['handshakes'][0].update(response={'status':503,'timestamp':10.1})]:
            p=self.fixture();edit(p);self.assertTrue(self.validate(p))
    def test_same_authority_live_frame_unique_page_join_and_complete_first101_ledger_required(self):
        for edit in [lambda p:p['authority']['after'].update(serverId='other'),lambda p:p['handshakes'][1].update(tokenSha256='c'*64),lambda p:p['handshakes'][1]['frames'].clear(),lambda p:p['handshakes'][1]['frames'][0].update(bytes=True),lambda p:p['handshakes'][1]['frames'][0].update(opcode=2),lambda p:p['handshakes'][1]['frames'][0].update(timestamp=19),lambda p:p['handshakes'][1].update(closed={'timestamp':21}),lambda p:p.update(postStop101Ids=[]),lambda p:p.update(observedAt=1900),lambda p:p['nativeSockets'].append(copy.deepcopy(p['nativeSockets'][0]))]:
            p=self.fixture();edit(p);self.assertTrue(self.validate(p))
        p=self.fixture();self.raw['sockets'][0]['nativeCdpRequestId']='other';self.assertTrue(self.validate(p))
    def test_copied_control_cannot_replace_same_run_archived_bytes_or_exact_dll(self):
        p=self.fixture();(self.directory/p['controlArtifacts']['response']['relativePath']).write_text('{}');self.assertTrue(self.validate(p))
        p=self.fixture();self.assertTrue(evidence.errors(p,self.directory,'b'*64,self.bootstrap,self.raw))

if __name__=='__main__':unittest.main()
