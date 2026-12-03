"""Reject fabricated completion totals and prove the required matrix denominator."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock
import release_counts as counts
from release_evidence import ROOT,sha256,write_receipt
from test_result_receipt import ReceiptResult
from test_journey_evidence import JourneyEvidence
from test_availability_evidence import AvailabilityEvidence
from test_websocket_evidence import WebsocketEvidence
from test_server_log_evidence import ServerLogEvidence


def seed_observation(seed):
    url='http://127.0.0.1:8197/web/#/home'
    counts={'listeners':8,'observers':3,'timeouts':2,'intervals':1}
    view={'url':url,'timeOrigin':123,'viewport':[1366,768],'visibility':'visible','surfaces':[],'featuredRotation':[],'rows':[],
          'nativeBackdropFades':[]}
    evidence={'status':'sampled','document':['main','loader',url,123],'userId':'actor','view':view,
              'forcedGC':True,'firstCounts':counts.copy(),'counts':counts.copy()}
    delta=dict.fromkeys(counts,0)
    return {'seed':seed,'passed':True,'steps':[{'action':'home'}],'results':[{'dom':{'roots':1}}],
            'faults':[{'kind':'delay'}],'settlement':{'complete':True,'pendingRequests':[]},
            'finalObservation':{'userId':'actor','snapshot':{'url':url,'userId':'actor'},
                                'nativeCurrentUser':{'status':200,'returnedUserId':'actor'}},
            'resourceObservations':[dict(evidence,phase='initial',baseline=None),
                                    dict(evidence,phase=0,baseline=0,delta=delta.copy()),
                                    dict(evidence,phase='final',baseline=0,delta=delta.copy())]}


def login_observation(seed):
    raw=json.loads(json.dumps(seed_observation(seed)))
    raw['steps'][0]['action']='back'
    url='http://127.0.0.1:8197/web/#/login'
    for sample in raw['resourceObservations']:
        sample['document'][2]=sample['view']['url']=url
        sample['view']['nativeLogin']=[{'visible':True,'initialized':True,'forms':[False,True],'users':[],
                                       'inputs':[False,False,False],'buttons':[None]*6,'header':[],'drawer':[],'tabs':[]}]
    raw['finalObservation']['snapshot']['url']=url
    return raw,url.split('#')[0]


def details_history_observation():
    raw=json.loads(json.dumps(seed_observation(187)))
    initial, baseline, final=raw['resourceObservations']
    web='http://127.0.0.1:8197/web/'
    details=web+'#/details?id='+'a'*32
    home=web+'#/home'
    raw['steps']=[{'action':action} for action in ('reload','hide','wait','back','forward')]
    raw['results']=[{'observation':{'snapshot':{'url':url}}} for url in (details,details,details,home,details)]
    for sample in (baseline,final):
        sample['view']={**sample['view'],'url':details,'surfaces':[[],[],[],[],[],[[True,4]]]}
        sample['document']=['main','reloaded',details,123]
    baseline.update(baseline=None)
    baseline.pop('delta')
    raw['resourceObservations']=[initial,baseline,*[{'phase':i,'status':'unmatched'} for i in range(1,5)],final]
    raw['finalObservation']['snapshot']['url']=details
    final['baseline']=1
    return raw,web


def pre_final_observation():
    raw=json.loads(json.dumps(seed_observation(73)))
    initial,generated,final=raw['resourceObservations']
    initial['document'][1]='previous-loader'
    generated.clear()
    generated.update(phase=0,status='unmatched',reason='native work pending')
    raw['settlement'].update(startedAt=1000,finishedAt=1010)
    raw['finalObservation']['startedAt']=1080
    sample=json.loads(json.dumps(final))
    sample.pop('delta')
    sample.update(phase='pre-final',baseline=None,sampleStartedAt=1020,sampleFinishedAt=1070)
    raw['resourceObservations'].insert(-1,sample)
    final['baseline']=2
    return raw


def home_completion_observation():
    raw=json.loads(json.dumps(seed_observation(33)))
    initial,numeric,final=raw['resourceObservations'];initial['document'][1]='old-loader'
    numeric.update(baseline=None);numeric.pop('delta')
    numeric['view']['rows']=[['recent',True,0]]
    final['view']['rows']=[['recent',True,1]]
    snapshot={'at':990,'userId':'actor','url':final['document'][2],'roots':[{
        'id':1,'owner':'actor','visible':True,'hero':1,'errorRows':0,'renderPending':True,
        'pendingRows':['recent'],'rows':{'recent':[]}}]}
    raw['results'][0]['observation']={'at':1000,'userId':'actor','snapshot':snapshot,
        'nativeCurrentUser':{'status':200,'returnedUserId':'actor'}}
    def observed(at,complete):
        current=json.loads(json.dumps(snapshot));current['at']=at
        if complete:current['roots'][0].update(renderPending=False,pendingRows=[],rows={'recent':['item']})
        page,fragment=current['url'].split('#');frame={'id':'main','loaderId':'loader','url':page,'urlFragment':'#'+fragment}
        def command(time):return {'method':'Page.getFrameTree','params':{},'startedAt':time,'finishedAt':time+1,
            'response':{'frameTree':{'frame':frame.copy()}}}
        return {'snapshot':current,'nativeDocument':{'schema':'native-document-observation/v1','supported':True,'errors':[],
            'before':command(at-4),'after':command(at+2),'dom':{'startedAt':at-2,'finishedAt':at+1,
                'url':current['url'],'timeOrigin':123,'documentStartedAt':123,'topLevel':True,
                'performanceStartedAt':at-124,'performanceFinishedAt':at-122,'snapshot':json.loads(json.dumps(current))}}}
    event={'id':1,'kind':'delay','at':900,'completedAt':1030,'deliveredAt':1030};raw['faults']=[event.copy()]
    def settled(start,finish,deadline):return {'startedAt':start,'finishedAt':finish,'deadline':deadline,
        'complete':True,'pendingRequests':[],'faultEvents':[event.copy()],
        'observations':[{'at':finish,'pendingRequests':[],'faultEvents':[event.copy()]}]}
    proof={'sourcePhase':0,'lastObservationAt':1000,'recoveryIndex':None,'before':observed(1100,False),
        'firstCompletion':dict(observed(1200,True),acquiredAt=1204),'confirmation':observed(1300,True),
        'settlement':settled(1001,1050,36001),'completionSettlement':settled(1205,1210,36001),
        'deadline':36001,'sampleStartedAt':1310,'sampleFinishedAt':1370}
    sample=json.loads(json.dumps(final));sample.pop('delta');sample.update(phase='home-complete',baseline=None,homeCompletion=proof)
    raw['resourceObservations'].insert(-1,sample);final['baseline']=2
    raw['settlement']=settled(1380,1400,36380)
    raw['finalObservation'].update(startedAt=1401,at=1410)
    raw['lifecycle']={'recoveries':[]}
    return raw


def failed_home_pair_observation(status):
    raw=home_completion_observation()
    sample=raw['resourceObservations'][2]
    final=raw['resourceObservations'][-1]
    sample.update(status=status)
    for key in ('forcedGC','baseline','delta'):
        sample.pop(key,None)
    if status=='unstable':
        sample['reason']='resource counters or native work changed during sample'
        sample['firstCounts']['timeouts']-=1
    else:
        sample['reason']='document, actor, or view changed during sample'
        sample.pop('firstCounts')
        sample.pop('counts')
        sample['view']['featuredRotation']=[[False,False,0,[['first',False],['second',False]]]]
        sample['afterView']=json.loads(json.dumps(sample['view']))
        sample['afterView']['featuredRotation'][0][2]=1
        final['view']=json.loads(json.dumps(sample['afterView']))
        final['firstFeaturedRotation']=json.loads(json.dumps(final['view']['featuredRotation']))
    independent=json.loads(json.dumps(final))
    independent.pop('delta')
    independent.update(phase='pre-final',baseline=None,sampleStartedAt=1410,sampleFinishedAt=1460)
    raw['resourceObservations'].insert(-1,independent)
    final['baseline']=3
    raw['finalObservation'].update(startedAt=1470,at=1480)
    return raw


def home_views_failure_observation(count=1):
    from test_discovery_evidence import network_views_warning_record, UID
    raw=json.loads(json.dumps(home_completion_observation()).replace('"actor"',json.dumps(UID)))
    network=network_views_warning_record(count=count)
    for key in ('faults','requests','nativeFaultRequests','faultResponses','console','rawDiagnostics'):
        raw[key]=network[key]
    for event,native in zip(raw['faults'],raw['nativeFaultRequests']):
        event['nativeInitiator']['loaderId']='loader';native['loaderId']='loader'
    proof=raw['resourceObservations'][2]['homeCompletion']
    proof.update(lastObservationAt=1400,deadline=36401,viewsFailure={'faultIndex':count-1,'warningIndex':2*count-1})
    raw['results'][0]['observation']['at']=1400
    raw['results'][0]['observation']['snapshot']['at']=1399
    raw['results'][0]['observation']['snapshot']['roots'][0]['errorRows']=9
    proof['before']['snapshot']['roots'][0]['errorRows']=9
    for key in ('before','firstCompletion','confirmation'):
        read=proof[key];read['snapshot']['at']+=1000
        for stage in ('before','after','dom'):
            for clock in ('startedAt','finishedAt'):read['nativeDocument'][stage][clock]+=1000
        for clock in ('performanceStartedAt','performanceFinishedAt'):read['nativeDocument']['dom'][clock]+=1000
        read['nativeDocument']['dom']['snapshot']=json.loads(json.dumps(read['snapshot']))
    proof['firstCompletion']['acquiredAt']+=1000
    for clock in ('sampleStartedAt','sampleFinishedAt'):proof[clock]+=1000
    proof['settlement'].update(startedAt=1401,finishedAt=1450,deadline=36401)
    proof['settlement']['observations'][-1]['at']=1450
    proof['completionSettlement'].update(startedAt=2205,finishedAt=2210,deadline=36401)
    proof['completionSettlement']['observations'][-1]['at']=2210
    raw['settlement'].update(startedAt=2380,finishedAt=2400,deadline=37380)
    raw['settlement']['observations'][-1]['at']=2400
    raw['finalObservation'].update(startedAt=2401,at=2410)
    events=[{key:event[key] for key in ('id','kind','at','completedAt','deliveredAt','error') if key in event} for event in raw['faults']]
    for receipt in (proof['settlement'],proof['completionSettlement'],raw['settlement']):
        receipt['faultEvents']=json.loads(json.dumps(events))
        receipt['observations'][-1]['faultEvents']=json.loads(json.dumps(events))
    return raw


class Counts(unittest.TestCase):
    def test_retired_home_post_requires_its_browser_request_and_native_document_pair(self):
        raw=seed_observation(180)
        url='http://127.0.0.1:8197/web/#/home'
        def document(loader,origin,at):
            snapshot={'at':at,'url':url}
            frame={'id':'main','loaderId':loader,'url':url.split('#')[0],'urlFragment':'#/home'}
            def command(time):
                return {'method':'Page.getFrameTree','params':{},'startedAt':time,'finishedAt':time+1,
                        'response':{'frameTree':{'frame':frame.copy()}}}
            proof={'schema':'native-document-observation/v1','supported':True,'errors':[],
                   'before':command(at-3),'after':command(at+2),
                   'dom':{'startedAt':at-1,'finishedAt':at+1,'topLevel':True,'url':url,'snapshot':snapshot,
                          'documentStartedAt':origin,'timeOrigin':origin,
                          'performanceStartedAt':at-origin-1,'performanceFinishedAt':at-origin+1}}
            return {'current':snapshot,'nativeDocument':proof}
        raw['lifecycle']={'documents':[document('old',100,150),document('loader',210,230)]}
        request={'nativeRequestId':'9.14','requestGuid':'pw-post','type':'fetch','method':'POST',
                 'at':200,'url':'http://127.0.0.1:8197/Velvetfin/HomeReads',
                 'body':json.dumps([{'operation':'Items','parameters':{'Limit':'8'}}])}
        post={'nativeRequestId':'9.14','requestGuid':'pw-post','frameId':'main','loaderId':'old',
              'replacementLoaderId':'loader','type':'Fetch','method':'POST',
              'terminal':{'method':'Tracing.ResourceFinish','nativeRequestId':'9.14','requestTimestamp':1.0,
                          'timestamp':1.02,'didFail':True,'rendererPid':9,'rendererTid':7}}
        raw['requests']=[request]
        raw['settlement'].update(startedAt=260,finishedAt=300,retiredDocumentRequests=[post])
        self.assertEqual(counts.fault_resource_errors(raw),[])

        def claim(row):return row['settlement']['retiredDocumentRequests'][0]
        network=json.loads(json.dumps(raw))
        claim(network)['terminal']={'method':'Network.loadingFailed','timestamp':1.02,'canceled':True}
        self.assertEqual(counts.fault_resource_errors(network),[])
        for label,mutate in [
            ('writing route',lambda row:row['requests'][0].update(url='http://127.0.0.1:8197/DisplayPreferences/velvetfin')),
            ('wrong browser GUID',lambda row:claim(row).update(requestGuid='other')),
            ('wrong native ID',lambda row:claim(row).update(nativeRequestId='9.15')),
            ('duplicate browser identity',lambda row:row['requests'].append(dict(row['requests'][0]))),
            ('foreign origin',lambda row:row['requests'][0].update(url='http://127.0.0.1:8198/Velvetfin/HomeReads')),
            ('unowned method',lambda row:row['requests'][0].update(method='DELETE')),
            ('missing method proof',lambda row:claim(row).pop('method')),
            ('write disguised as a read',lambda row:row['requests'][0].update(body='[{"operation":"DeleteItems","parameters":{}}]')),
            ('current document',lambda row:claim(row).update(loaderId='loader')),
            ('foreign frame',lambda row:claim(row).update(frameId='subframe')),
            ('invalid document proof',lambda row:row['lifecycle']['documents'][1]['nativeDocument']['after']['response']['frameTree']['frame'].update(loaderId='other')),
            ('request after replacement',lambda row:row['requests'][0].update(at=211)),
            ('missing terminal',lambda row:claim(row).pop('terminal')),
            ('foreign terminal',lambda row:claim(row)['terminal'].update(nativeRequestId='9.15')),
            ('terminal before send',lambda row:claim(row)['terminal'].update(timestamp=0.5)),
            ('malformed network terminal',lambda row:claim(row).update(terminal={'method':'Network.loadingFailed','timestamp':1.02,'canceled':'true'})),
            ('changed later proof',lambda row:row['resourceObservations'][-1].update(retiredDocumentRequests=[dict(claim(row),terminal={'method':'Network.loadingFinished','timestamp':1.0})])),
        ]:
            with self.subTest(label=label):
                changed=json.loads(json.dumps(raw));mutate(changed)
                self.assertTrue(counts.fault_resource_errors(changed))

    def test_named_test_crashes_are_not_assertion_kills(self):
        output="""# Subtest: real behavior assertion
not ok 1 - real behavior assertion
  ---
  error: expected protected bytes
  code: 'ERR_ASSERTION'
  ...
# Subtest: broken fixture
not ok 2 - broken fixture
  ---
  error: missing test dependency
  code: 'MODULE_NOT_FOUND'
  ...
# Subtest: undefined helper
not ok 3 - undefined helper
  ---
  name: 'TypeError'
  ...
"""
        self.assertEqual(counts.assertion_failures(output,'unit'),['real behavior assertion'])
    def test_later_assertion_cannot_relabel_an_earlier_infrastructure_failure(self):
        output="not ok 1 - missing fixture\n  ---\n  code: 'ENOENT'\n  ...\n# Subtest: actual regression\nnot ok 2 - actual regression\n  ---\n  code: 'ERR_ASSERTION'\n  ...\n"
        self.assertEqual(counts.assertion_failures(output,'unit'),['actual regression'])
    def test_tap_names_preserve_hash_routes_and_literal_backslashes(self):
        route = 'direct boot permits supported theme on #/search'
        fallback = r'circular content C:\fixture on #/details'
        output = (
            r'not ok 1 - direct boot permits supported theme on \#/search'+'\n'
            "  ---\n  code: 'ERR_ASSERTION'\n  ...\n"
            r'not ok 2 - circular content C:\\fixture on \#/details'+'\n'
            "  ---\n  code: 'ERR_TEST_FAILURE'\n  ...\n"
        )
        output += 'VF_MUTATION_ASSERTION '+json.dumps({'name':fallback,'code':'ERR_ASSERTION'})+'\n'
        self.assertEqual(counts.assertion_failures(output,'unit'),[route,fallback])
    def test_original_node_event_cause_recovers_circular_dom_assertions_only(self):
        output='not ok 1 - circular DOM identity\n  ---\n  code: \'ERR_TEST_FAILURE\'\n  ...\nnot ok 2 - missing dependency\n  ---\n  code: \'ERR_TEST_FAILURE\'\n  ...\n'
        output+='VF_MUTATION_ASSERTION '+json.dumps({'name':'circular DOM identity','code':'ERR_ASSERTION'})+'\n'
        output+='VF_MUTATION_ASSERTION '+json.dumps({'name':'missing dependency','code':'MODULE_NOT_FOUND'})+'\n'
        output+='VF_MUTATION_ASSERTION '+json.dumps({'name':'not an actual failing named test','code':'ERR_ASSERTION'})+'\n'
        self.assertEqual(counts.assertion_failures(output,'unit'),['circular DOM identity'])
    def test_nested_tap_attributes_assertion_to_child_not_parent(self):
        # Names reflect retained mobile red output; TAP indentation is synthetic.
        output="""# Subtest: touch Featured and row navigation controls retain 44px visible hit areas
    # Subtest: {"width":320,"height":740,"touch":true,"rtl":false}
    not ok 1 - {"width":320,"height":740,"touch":true,"rtl":false}
      ---
      failureType: 'testCodeFailure'
      code: 'ERR_ASSERTION'
      ...
not ok 1 - touch Featured and row navigation controls retain 44px visible hit areas
  ---
  failureType: 'subtestsFailed'
  code: 'ERR_TEST_FAILURE'
  ...
"""
        self.assertEqual(counts.assertion_failures(output,'unit'),['{"width":320,"height":740,"touch":true,"rtl":false}'])
    def test_nested_tap_never_borrows_neighbor_parent_or_truncated_diagnostics(self):
        output="""    not ok 1 - broken fixture
      ---
      code: 'ENOENT'
      ...
    not ok 2 - actual nested assertion
      ---
      code: 'ERR_ASSERTION'
      ...
    not ok 3 - truncated
      ---
      code: 'ERR_ASSERTION'
not ok 1 - parent
  ---
  failureType: 'subtestsFailed'
  code: 'ERR_TEST_FAILURE'
  ...
"""
        self.assertEqual(counts.assertion_failures(output,'unit'),['actual nested assertion'])
    def test_nested_structured_event_requires_unique_failing_tap_name(self):
        output="    not ok 1 - circular child\n      ---\n      code: 'ERR_TEST_FAILURE'\n      ...\nnot ok 1 - parent\n  ---\n  failureType: 'subtestsFailed'\n  code: 'ERR_TEST_FAILURE'\n  ...\n"
        output+='VF_MUTATION_ASSERTION '+json.dumps({'name':'circular child','code':'ERR_ASSERTION'})+'\n'
        output+='VF_MUTATION_ASSERTION '+json.dumps({'name':'parent','code':'ERR_ASSERTION'})+'\n'
        self.assertEqual(counts.assertion_failures(output,'unit'),['circular child'])
        output+="    not ok 2 - circular child\n      ---\n      code: 'ENOENT'\n      ...\n"
        self.assertEqual(counts.assertion_failures(output,'unit'),[])
    def test_nested_code_deeper_than_own_diagnostic_does_not_count(self):
        output="not ok 1 - parent\n  ---\n  failureType: 'subtestsFailed'\n  cause:\n    code: 'ERR_ASSERTION'\n  ...\n"
        self.assertEqual(counts.assertion_failures(output,'unit'),[])
    def test_structured_fallback_rejects_infrastructure_and_lifecycle_failures(self):
        for diagnostic in ["code: 'MODULE_NOT_FOUND'", "code: 'ENOENT'", "failureType: 'testTimeoutFailure'", "failureType: 'cancelledByParent'", "failureType: 'hookFailed'"]:
            with self.subTest(diagnostic=diagnostic):
                output="    not ok 1 - nested child\n      ---\n      "+diagnostic+"\n      ...\n"
                output+='VF_MUTATION_ASSERTION '+json.dumps({'name':'nested child','code':'ERR_ASSERTION'})+'\n'
                self.assertEqual(counts.assertion_failures(output,'unit'),[])
    def test_structured_fallback_requires_one_event_but_direct_assertion_stands(self):
        marker='VF_MUTATION_ASSERTION '+json.dumps({'name':'nested child','code':'ERR_ASSERTION'})+'\n'
        fallback="    not ok 1 - nested child\n      ---\n      failureType: 'testCodeFailure'\n      code: 'ERR_TEST_FAILURE'\n      ...\n"
        self.assertEqual(counts.assertion_failures(fallback+marker,'unit'),['nested child'])
        self.assertEqual(counts.assertion_failures(fallback+marker+marker,'unit'),[])
        direct=fallback.replace('ERR_TEST_FAILURE','ERR_ASSERTION')
        self.assertEqual(counts.assertion_failures(direct+marker+marker,'unit'),['nested child'])
    def test_direct_assertion_rejects_contradictory_lifecycle_type(self):
        for failure_type in ['hookFailed','testTimeoutFailure','cancelledByParent']:
            with self.subTest(failure_type=failure_type):
                output="not ok 1 - child\n  ---\n  failureType: '"+failure_type+"'\n  code: 'ERR_ASSERTION'\n  ...\n"
                self.assertEqual(counts.assertion_failures(output,'unit'),[])
    def test_direct_assertion_rejects_duplicate_own_codes(self):
        output="not ok 1 - child\n  ---\n  code: 'ERR_ASSERTION'\n  code: 'ERR_ASSERTION'\n  ...\n"
        self.assertEqual(counts.assertion_failures(output,'unit'),[])
    def test_interleaved_reporter_preserves_actual_top_level_tap_assertion(self):
        # Result name and order reflect the retained B9.home-render-coalescing log.
        name='overlapping same-scope Home.show shares initial hero work'
        marker='VF_MUTATION_ASSERTION '+json.dumps({'name':name,'code':'ERR_ASSERTION'})+'\n'
        output='not ok 1 - '+name+'\n'+marker+"  ---\n  failureType: 'testCodeFailure'\n  code: 'ERR_ASSERTION'\n  ...\n"
        self.assertEqual(counts.assertion_failures(output,'unit'),[name])
    def test_interleaved_nested_marker_counts_child_only(self):
        name='{"width":320,"height":740,"touch":true,"rtl":false}'
        marker='VF_MUTATION_ASSERTION '+json.dumps({'name':name,'code':'ERR_ASSERTION'})+'\n'
        output='    not ok 1 - '+name+'\n'+marker+"      ---\n      failureType: 'testCodeFailure'\n      code: 'ERR_ASSERTION'\n      ...\nnot ok 1 - parent\n  ---\n  failureType: 'subtestsFailed'\n  code: 'ERR_TEST_FAILURE'\n  ...\n"
        self.assertEqual(counts.assertion_failures(output,'unit'),[name])
    def test_interleaved_unrelated_marker_cannot_upgrade_infrastructure_failure(self):
        marker='VF_MUTATION_ASSERTION '+json.dumps({'name':'different child','code':'ERR_ASSERTION'})+'\n'
        output="    not ok 1 - broken fixture\n"+marker+"      ---\n      failureType: 'testCodeFailure'\n      code: 'ENOENT'\n      ...\n"
        self.assertEqual(counts.assertion_failures(output,'unit'),[])
        related='VF_MUTATION_ASSERTION '+json.dumps({'name':'broken fixture','code':'ERR_ASSERTION'})+'\n'
        self.assertEqual(counts.assertion_failures(output.replace(marker,related),'unit'),[])
    def test_only_column_zero_reporter_lines_are_removed_from_tap_view(self):
        output="not ok 1 - child\n  VF_MUTATION_ASSERTION fake\n  ---\n  code: 'ERR_ASSERTION'\n  ...\n"
        self.assertEqual(counts.assertion_failures(output,'unit'),[])
    def test_interleaved_event_recovers_circular_assertion_from_original_log(self):
        marker='VF_MUTATION_ASSERTION '+json.dumps({'name':'circular child','code':'ERR_ASSERTION'})+'\n'
        output="    not ok 1 - circular child\n"+marker+"      ---\n      failureType: 'testCodeFailure'\n      code: 'ERR_TEST_FAILURE'\n      ...\n"
        self.assertEqual(counts.assertion_failures(output,'unit'),['circular child'])
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='count-proof-',dir=ROOT/'.test-results');self.root=Path(self.temp.name)
    def tearDown(self):self.temp.cleanup()
    def journey(self,journey='J-01',repetition=1,server='12.2',engine='chromium',layout='desktop'):
        return {'name':journey,'journey':journey,'repetition':repetition,'passed':True,'environment':{'server':server,'engine':engine,'layout':layout},'assertions':['visible','requests','state','console']}
    def seed(self,seed=1):
        path=self.root/f'seed-{seed}.json';path.write_text(json.dumps(seed_observation(seed)),encoding='utf-8')
        return {'name':'seed '+str(seed),'seed':seed,'passed':True,'trace':{'path':path.relative_to(self.root).as_posix(),'sha256':sha256(path)}}
    def test_required_stable_matrix_contains_all_5040_runs(self):
        required=counts.required_journey_runs(3,{})
        self.assertEqual(counts.required_servers(),('12.0','12.1','12.2','12.3'))
        self.assertEqual(len(required),5040)
        self.assertEqual(len({value[:3] for value in required}),60)
        self.assertEqual(len(counts.required_journey_runs(1,{})),5)
    @mock.patch.object(counts,'journey_proof_errors',return_value=[])
    def test_one_journey_repeated_cannot_claim_all_environments(self,_raw_transport_checked_separately):
        proof={'tests':[self.journey(repetition=n) for n in [1,2,3]],'journey_repetitions':3}
        derived,errors=counts.journey_counts(proof,3)
        self.assertEqual(derived['journey_runs_verified'],3);self.assertEqual(derived['journey_repetitions'],0);self.assertTrue(errors)
    @mock.patch.object(counts,'journey_proof_errors',return_value=[])
    def test_complete_named_matrix_passes_and_duplicate_repetition_is_reported(self,_raw_transport_checked_separately):
        tests=[self.journey(j,r,s,e,l) for s,e,l,j,r in counts.required_journey_runs(3,{})]
        derived,errors=counts.journey_counts({'tests':tests},3)
        self.assertFalse(errors);self.assertEqual(derived['journey_repetitions'],3)
        self.assertTrue(counts.journey_counts({'tests':tests+[tests[0]]},3)[1])
    def test_missing_server_assertion_cannot_count_as_a_complete_journey(self):
        test=self.journey();test['assertions'].remove('state')
        derived,errors=counts.journey_counts({'tests':[test]},1)
        self.assertEqual(derived['journey_runs_verified'],0);self.assertTrue(any('four assertion' in error for error in errors))
    def test_duplicate_seed_traces_cannot_inflate_a_claimed_thousand(self):
        test=self.seed();derived,errors=counts.fault_counts(self.root,{'tests':[test]*1000,'fault_conditions':1000},3)
        self.assertEqual(derived['fault_conditions'],1);self.assertTrue(any('disagrees' in error for error in errors))
    def test_hash_changed_or_incomplete_seed_trace_is_rejected(self):
        test=self.seed();(self.root/'seed-1.json').write_text('{}')
        derived,errors=counts.fault_counts(self.root,{'tests':[test]},2)
        self.assertEqual(derived['fault_conditions'],0);self.assertTrue(any('changed' in error for error in errors))
    def test_two_hundred_distinct_complete_traces_meet_the_beta_seed_floor(self):
        tests=[self.seed(seed) for seed in range(200)]
        derived,errors=counts.fault_counts(self.root,{'tests':tests,'fault_conditions':200},2)
        self.assertFalse(errors);self.assertEqual(derived['fault_conditions'],200)
    def test_seed_counter_verification_rejects_rehashed_unproved_final_baselines(self):
        test=self.seed();path=self.root/'seed-1.json'
        def increased(raw):
            sample=raw['resourceObservations'][-1]
            sample['firstCounts']['listeners']+=1;sample['counts']['listeners']+=1
        def changed_actor(raw):
            raw['finalObservation']['nativeCurrentUser']['returnedUserId']='another-actor'
        def changed_view(raw):
            raw['resourceObservations'][-1]['view']['viewport']=[1280,720]
        def bad_counter(raw):
            raw['resourceObservations'][-1]['counts']['observers']=True
        for label,change in (
            ('missing',lambda x:x.pop('resourceObservations')),
            ('rebased',lambda x:x['resourceObservations'][-1].update(baseline=1)),
            ('unmatched',lambda x:x['resourceObservations'][-1].update(status='unmatched')),
            ('pending',lambda x:x['settlement'].update(pendingRequests=[{'count':1}])),
            ('wrong actor',changed_actor),('wrong view',changed_view),('invalid count',bad_counter),
            ('changed Featured rotation',lambda x:x['resourceObservations'][-1]['view'].update(featuredRotation=[[False,True]])),
            ('invalid rotation flags',lambda x:x['resourceObservations'][-1]['view'].update(featuredRotation=[[False,1]])),
            ('increased with forged zero',increased),
        ):
            with self.subTest(label=label):
                raw=json.loads(json.dumps(seed_observation(1)));change(raw)
                path.write_text(json.dumps(raw),encoding='utf-8');test['trace']['sha256']=sha256(path)
                derived,errors=counts.fault_counts(self.root,{'tests':[test]},1)
                self.assertEqual(derived['fault_conditions'],0)
                self.assertTrue(errors)

    def test_pre_final_checkpoint_supplies_one_ordinary_independent_baseline(self):
        self.assertEqual(counts.fault_resource_errors(pre_final_observation()),[])
        self.assertEqual(counts.fault_resource_errors(seed_observation(73)),[],
                         'unchanged old captures retain their original checkpoint inventory')
        raw=pre_final_observation()
        raw['resourceObservations'][-2].update(sampleStartedAt=1010,sampleFinishedAt=1010)
        raw['finalObservation']['startedAt']=1010
        self.assertEqual(counts.fault_resource_errors(raw),[],'coarse Node clocks may share a boundary millisecond')

    def test_pre_final_checkpoint_requires_its_position_scope_and_actual_settlement_clocks(self):
        for label,change in (
            ('missing start',lambda r:r['resourceObservations'][-2].pop('sampleStartedAt')),
            ('missing finish',lambda r:r['resourceObservations'][-2].pop('sampleFinishedAt')),
            ('boolean start',lambda r:r['resourceObservations'][-2].update(sampleStartedAt=True)),
            ('string finish',lambda r:r['resourceObservations'][-2].update(sampleFinishedAt='1070')),
            ('nonfinite start',lambda r:r['resourceObservations'][-2].update(sampleStartedAt=float('nan'))),
            ('nonfinite finish',lambda r:r['resourceObservations'][-2].update(sampleFinishedAt=float('inf'))),
            ('before settlement',lambda r:r['resourceObservations'][-2].update(sampleStartedAt=999)),
            ('before settlement completion',lambda r:r['resourceObservations'][-2].update(sampleStartedAt=1009)),
            ('reversed sample',lambda r:r['resourceObservations'][-2].update(sampleFinishedAt=1019)),
            ('after final observation',lambda r:r['resourceObservations'][-2].update(sampleFinishedAt=1081)),
            ('missing final clock',lambda r:r['finalObservation'].pop('startedAt')),
            ('invalid settlement order',lambda r:r['settlement'].update(startedAt=1011)),
            ('missing settlement clock',lambda r:r['settlement'].pop('finishedAt')),
            ('duplicate checkpoint',lambda r:r['resourceObservations'].insert(-1,json.loads(json.dumps(r['resourceObservations'][-2])))),
            ('before generated action',lambda r:r['resourceObservations'].insert(1,r['resourceObservations'].pop(-2))),
            ('after final',lambda r:r['resourceObservations'].append(r['resourceObservations'].pop(-2))),
            ('unmatched checkpoint',lambda r:r['resourceObservations'][-2].update(status='unmatched')),
            ('other checkpoint actor',lambda r:r['resourceObservations'][-2].update(userId='foreign')),
            ('other checkpoint loader',lambda r:r['resourceObservations'][-2]['document'].__setitem__(1,'foreign-loader')),
            ('other checkpoint view',lambda r:r['resourceObservations'][-2]['view'].update(viewport=[360,740])),
            ('other native final actor',lambda r:r['finalObservation']['nativeCurrentUser'].update(returnedUserId='foreign')),
            ('other native final view',lambda r:r['finalObservation']['snapshot'].update(url='http://127.0.0.1:8197/web/#/details')),
            ('wrong selected baseline',lambda r:r['resourceObservations'][-1].update(baseline=1)),
        ):
            with self.subTest(mutation=label):
                raw=pre_final_observation()
                change(raw)
                self.assertTrue(counts.fault_resource_errors(raw))

    def test_pre_final_checkpoint_preserves_earlier_baselines_and_positive_raw_growth(self):
        raw=pre_final_observation()
        initial,_,sample,final=raw['resourceObservations']
        initial.update(document=final['document'].copy(),view=json.loads(json.dumps(final['view'])))
        sample.update(baseline=0,delta=final['delta'].copy())
        final['baseline']=0
        self.assertEqual(counts.fault_resource_errors(raw),[])
        rebased=json.loads(json.dumps(raw))
        rebased['resourceObservations'][-1]['baseline']=2
        self.assertTrue(counts.fault_resource_errors(rebased),'the ordinary checkpoint cannot replace an earlier matching read')
        for label,earlier,forged in [('new baseline growth',False,False),('earlier baseline growth',True,False),('forged zero',False,True)]:
            with self.subTest(mutation=label):
                changed=json.loads(json.dumps(raw if earlier else pre_final_observation()))
                if earlier:
                    changed['resourceObservations'][-2]['firstCounts']['listeners']+=1
                    changed['resourceObservations'][-2]['counts']['listeners']+=1
                    changed['resourceObservations'][-2]['delta']['listeners']=1
                changed['resourceObservations'][-1]['firstCounts']['listeners']+=1
                changed['resourceObservations'][-1]['counts']['listeners']+=1
                if not forged:changed['resourceObservations'][-1]['delta']['listeners']=1
                self.assertTrue(counts.fault_resource_errors(changed))

    def test_pre_final_checkpoint_follows_completed_home_without_replacing_its_proof(self):
        raw=home_completion_observation()
        final=raw['resourceObservations'][-1]
        sample=json.loads(json.dumps(final))
        sample.update(phase='pre-final',sampleStartedAt=1410,sampleFinishedAt=1460)
        raw['resourceObservations'].insert(-1,sample)
        raw['finalObservation'].update(startedAt=1470,at=1480)
        self.assertEqual(counts.fault_resource_errors(raw),[])
        raw['resourceObservations'][2]['homeCompletion']['sourcePhase']=True
        self.assertTrue(counts.fault_resource_errors(raw),'the separate Home completion proof still receives its full validation')

    def test_native_login_stages_have_exact_shapes_and_preserve_the_first_same_view_baseline(self):
        def stage(complete):
            return {'visible':True, 'initialized':True, 'forms':[False, True],
                    'users':['a'*32] if complete else [], 'inputs':[complete, complete, complete],
                    'buttons':[[True, complete] for _ in range(6)],
                    'header':[[True, True, True]], 'drawer':[[False, True, [['settings', False, complete]]]],
                    'tabs':[[True, complete, complete]]}
        raw=json.loads(json.dumps(seed_observation(196)))
        initial,numeric,final=raw['resourceObservations']
        initial['view']['nativeLogin']=[stage(False)]
        for sample in (numeric,final): sample['view']['nativeLogin']=[stage(True)]
        numeric.update(baseline=None);numeric.pop('delta')
        final['baseline']=1
        self.assertEqual(counts.fault_resource_errors(raw),[])
        self.assertEqual(counts.fault_resource_errors(seed_observation(196)),[], 'legacy absence remains valid')
        for change in [
            lambda row:row.update(extraCount=16),
            lambda row:row.pop('initialized'),
            lambda row:row.update(visible=1),
            lambda row:row.update(forms=[True]),
            lambda row:row.update(forms=[1,False]),
            lambda row:row.update(users=['a'*32,'a'*32]),
            lambda row:row.update(users=['not-a-native-user']),
            lambda row:row.update(inputs=[True,True]),
            lambda row:row.update(inputs=[True,1,None]),
            lambda row:row.update(buttons=[[True,True]]),
            lambda row:row['buttons'].__setitem__(0,True),
            lambda row:row.update(header=[[True,True]]),
            lambda row:row.update(drawer=[[False,True,[['',False,True]]]]),
            lambda row:row.update(drawer=[[False,True,[['settings',False]]]]),
            lambda row:row.update(tabs=[[True,True,1]]),
        ]:
            changed=json.loads(json.dumps(raw))
            for sample in changed['resourceObservations']: change(sample['view']['nativeLogin'][0])
            self.assertTrue(counts.fault_resource_errors(changed))
        for malformed in [None, [], {}, [True]]:
            changed=json.loads(json.dumps(raw))
            for sample in changed['resourceObservations']: sample['view']['nativeLogin']=malformed
            self.assertTrue(counts.fault_resource_errors(changed))
        ready=json.loads(json.dumps(raw))
        ready['resourceObservations'][0]['view']['nativeLogin']=[stage(True)]
        ready['resourceObservations'][1].update(baseline=0,delta=dict.fromkeys(counts.RESOURCE_COUNTERS,0))
        ready['resourceObservations'][-1]['baseline']=0
        self.assertEqual(counts.fault_resource_errors(ready),[])
        forged=json.loads(json.dumps(ready));forged['resourceObservations'][-1]['baseline']=1
        self.assertTrue(counts.fault_resource_errors(forged),'an earlier identical completed Login stays authoritative')
        drift=json.loads(json.dumps(ready));last=drift['resourceObservations'][-1]
        last['firstCounts']['listeners']+=16;last['counts']['listeners']+=16;last['delta']['listeners']=16
        self.assertIn('renderer resources did not return to baseline',counts.fault_resource_errors(drift)[0])

    def test_login_accounts_for_exact_native_image_observers_and_rejects_other_growth(self):
        raw,web=login_observation(180)
        for sample in raw['resourceObservations']:
            sample.update(firstNativeImageObservers=[],nativeImageObservers=[])
        last=raw['resourceObservations'][-1]
        pin=json.loads((ROOT/'tools/rig/runtime-registry.json').read_text())['seededImageObserverSource']
        native=[{'id':i,'scriptUrl':web+pin['file'],'line':pin['line'],
                 'column':pin['column'],'sourceSha256':pin['sha256']} for i in range(1,6)]
        last.update(firstNativeImageObservers=native,nativeImageObservers=json.loads(json.dumps(native)))
        last['firstCounts']['observers']=last['counts']['observers']=8
        last['delta']['observers']=5
        self.assertEqual(counts.fault_resource_errors(raw),[])
        for change in (
            lambda r:r.pop('firstNativeImageObservers'),
            lambda r:r['nativeImageObservers'][0].update(id=2),
            lambda r:r['nativeImageObservers'][0].update(column=5901),
            lambda r:r['nativeImageObservers'][0].update(sourceSha256='0'*64),
            lambda r:r['nativeImageObservers'][0].update(scriptUrl='http://elsewhere.test/web/'+pin['file']),
            lambda r:r['firstCounts'].update(observers=9),
        ):
            changed=json.loads(json.dumps(raw));change(changed['resourceObservations'][-1]);
            self.assertTrue(counts.fault_resource_errors(changed))
        for resource in ('listeners','observers','timeouts','intervals'):
            changed=json.loads(json.dumps(raw));final=changed['resourceObservations'][-1]
            for values in ('firstCounts','counts','delta'):final[values][resource]+=1
            self.assertTrue(counts.fault_resource_errors(changed))

    def test_login_requires_each_pinned_attached_and_detached_listener_change(self):
        raw,web=login_observation(193)
        for sample in raw['resourceObservations']:
            sample.update(firstNativeLoginListeners=[],nativeLoginListeners=[])
        last=raw['resourceObservations'][-1]
        pins=json.loads((ROOT/'tools/rig/runtime-registry.json').read_text())['seededLoginListenerSources']
        native=[{**{key:value for key,value in site.items() if key not in ('increase','alternateIncrease')},'count':site['increase'],
                 'scriptUrl':web+pin['file'],'sourceSha256':pin['sha256']} for pin in pins for site in pin['callsites']]
        attached=sum(row['count'] for row in native if row['scope']!='detached')
        detached=sum(row['count'] for row in native if row['scope']=='detached')
        self.assertEqual((attached,detached),(136,44))
        last.update(firstNativeLoginListeners=native,nativeLoginListeners=json.loads(json.dumps(native)))
        last['firstCounts']['listeners']=last['counts']['listeners']=188
        last['delta']['listeners']=180
        self.assertEqual(counts.fault_resource_errors(raw),[])
        variant=json.loads(json.dumps(raw));variant_final=variant['resourceObservations'][-1]
        for key in ('firstNativeLoginListeners','nativeLoginListeners'):
            row=next(row for row in variant_final[key] if row['scope']=='detached' and row.get('type')=='touchcancel')
            row['count']=12
        for key in ('firstCounts','counts','delta'):variant_final[key]['listeners']+=1
        self.assertEqual(counts.fault_resource_errors(variant),[],'the additional touchcancel listener is pinned to Jellyfin')
        for key in ('firstNativeLoginListeners','nativeLoginListeners'):
            row=next(row for row in variant_final[key] if row['scope']=='detached' and row.get('type')=='touchcancel')
            row['count']=13
        for key in ('firstCounts','counts','delta'):variant_final[key]['listeners']+=1
        self.assertTrue(counts.fault_resource_errors(variant),'unobserved counts still fail on the pinned callsite')
        def change_site(final,field,value):
            for key in ('firstNativeLoginListeners','nativeLoginListeners'):final[key][0][field]=value
        for change in (
            lambda r:r.pop('firstNativeLoginListeners'),
            lambda r:r['nativeLoginListeners'].pop(),
            lambda r:change_site(r,'scope','detached'),
            lambda r:change_site(r,'scriptUrl','http://elsewhere.test/web/'+pins[0]['file']),
            lambda r:change_site(r,'sourceSha256','0'*64),
            lambda r:change_site(r,'column',0),
            lambda r:change_site(r,'count',72),
            lambda r:r['firstCounts'].update(listeners=189),
        ):
            changed=json.loads(json.dumps(raw));change(changed['resourceObservations'][-1]);
            self.assertTrue(counts.fault_resource_errors(changed))
        raw['steps'][0]['action']='home'
        self.assertTrue(counts.fault_resource_errors(raw),'the exact source change still requires a recorded history action')
        raw['steps'][0]['action']='back'
        for name in ('firstCounts','counts','delta'):last[name]['listeners']+=1
        self.assertTrue(counts.fault_resource_errors(raw),'an additional listener remains a failure')

    def test_details_history_accounts_for_only_the_verified_detached_listeners(self):
        raw,web=details_history_observation()
        baseline,final=raw['resourceObservations'][1],raw['resourceObservations'][-1]
        for sample in (baseline,final):
            sample.update(firstNativeDetailsListeners=[],nativeDetailsListeners=[])
        pins=json.loads((ROOT/'tools/rig/runtime-registry.json').read_text())['seededLoginListenerSources']
        native=[{**{key:value for key,value in site.items() if key not in ('increase','alternateIncrease')},
                 'count':site['increase'],'scriptUrl':web+pin['file'],'sourceSha256':pin['sha256']}
                for pin in pins for site in pin['callsites'] if site['scope']=='detached']
        self.assertEqual(sum(row['count'] for row in native),44)
        final.update(firstNativeDetailsListeners=native,nativeDetailsListeners=json.loads(json.dumps(native)))
        final['firstCounts']['listeners']=final['counts']['listeners']=52
        final['delta']['listeners']=44
        self.assertEqual(counts.fault_resource_errors(raw),[])

        for resource in ('listeners','observers'):
            changed=json.loads(json.dumps(raw));sample=changed['resourceObservations'][-1]
            for field in ('firstCounts','counts','delta'):sample[field][resource]+=1
            remaining=dict.fromkeys(counts.RESOURCE_COUNTERS,0)
            remaining[resource]=1
            self.assertIn(f'renderer resources did not return to baseline: {remaining}',counts.fault_resource_errors(changed)[0])
        invalid=json.loads(json.dumps(raw))
        invalid['results'][-2]['observation']['snapshot']['url']=final['view']['url']
        self.assertTrue(counts.fault_resource_errors(invalid))
        invalid=json.loads(json.dumps(raw))
        for field in ('nativeDetailsListeners','firstNativeDetailsListeners'):
            invalid['resourceObservations'][-1][field][0]['sourceSha256']='0'*64
        self.assertTrue(counts.fault_resource_errors(invalid))

    def test_seed_187_details_history_accounts_for_only_five_verified_image_observers(self):
        raw,web=details_history_observation()
        baseline,final=raw['resourceObservations'][1],raw['resourceObservations'][-1]
        pin=json.loads((ROOT/'tools/rig/runtime-registry.json').read_text())['seededImageObserverSource']
        def observer(identifier):
            return {'id':identifier,'scriptUrl':web+pin['file'],'line':pin['line'],
                    'column':pin['column'],'sourceSha256':pin['sha256']}
        def record(sample, ids):
            sample['firstNativeImageObservers']=[observer(i) for i in ids]
            sample['nativeImageObservers']=[observer(i) for i in ids]
        retained=(1,2,3)
        observed=(*retained,4,7,8,9,10)
        record(baseline,retained)
        record(final,observed)
        final['firstCounts']['observers']=final['counts']['observers']=8
        final['delta']['observers']=5
        self.assertEqual(counts.fault_resource_errors(raw),[])

        for defect, change in (
            ('another seed',lambda item:item.update(seed=188)),
            ('different Back route',lambda item:item['results'][-2]['observation']['snapshot'].update(url=final['view']['url'])),
            ('replaced prior ID',lambda item:record(item['resourceObservations'][-1],(1,2,4,6,7,8,9,10))),
            ('second read missing',lambda item:item['resourceObservations'][-1].pop('nativeImageObservers')),
        ):
            with self.subTest(defect=defect):
                changed=json.loads(json.dumps(raw));change(changed)
                self.assertTrue(counts.fault_resource_errors(changed))
        for extra_pinned in (False,True):
            with self.subTest(extra_pinned=extra_pinned):
                changed=json.loads(json.dumps(raw));sample=changed['resourceObservations'][-1]
                for key in ('firstCounts','counts','delta'):sample[key]['observers']+=1
                if extra_pinned:record(sample,(*observed,11))
                self.assertTrue(counts.fault_resource_errors(changed))
        changed=json.loads(json.dumps(raw));sample=changed['resourceObservations'][-1]
        for field in ('firstNativeImageObservers','nativeImageObservers'):
            sample[field][-1]['sourceSha256']='0'*64
        self.assertTrue(counts.fault_resource_errors(changed))

    def test_seed_featured_baseline_preserves_the_visible_title_and_warmed_slides(self):
        raw=json.loads(json.dumps(seed_observation(1)))
        initial,hover,final=raw['resourceObservations']
        before=[False,False,0,[['one',False],['two',False],['three',True],['four',True]]]
        after=[False,False,1,[['one',False],['two',False],['three',False],['four',True]]]
        for sample,rotation in [(initial,before),(hover,after),(final,after)]:
            sample['view']['featuredRotation']=[rotation]
            sample['firstFeaturedRotation']=json.loads(json.dumps([rotation]))
        raw['steps'][0]['action']='hover'
        hover.update(baseline=None,beforeFeaturedAdvance=before)
        hover.pop('delta')
        final['baseline']=1
        self.assertEqual(counts.fault_resource_errors(raw),[])

        def final_change(sample,change):
            change(sample['view']['featuredRotation'][0])
            sample['firstFeaturedRotation']=json.loads(json.dumps(sample['view']['featuredRotation']))

        for label,change in (
            ('different title',lambda t:final_change(t[-1],lambda r:r.__setitem__(2,2))),
            ('different warm state',lambda t:final_change(t[-1],lambda r:r[3][3].__setitem__(1,False))),
            ('torn read',lambda t:t[-1]['firstFeaturedRotation'][0].__setitem__(2,2)),
            ('missing bracket',lambda t:t[-1].pop('firstFeaturedRotation')),
            ('wrong transition',lambda t:t[1]['beforeFeaturedAdvance'].__setitem__(2,2)),
            ('wrong checkpoint',lambda t:t[0].update(beforeFeaturedAdvance=before)),
        ):
            with self.subTest(label=label):
                altered=json.loads(json.dumps(raw));change(altered['resourceObservations'])
                self.assertTrue(counts.fault_resource_errors(altered))

        settled=pre_final_observation()
        baseline,final=settled['resourceObservations'][-2:]
        baseline['beforeFeaturedAdvance']=before
        for sample in (baseline,final):
            sample['view']['surfaces']=[[[True,2]],[[True,1]],[],[],[[True,2]],[]]
            sample['view']['featuredRotation']=[after]
            sample['firstFeaturedRotation']=json.loads(json.dumps([after]))
        self.assertEqual(counts.fault_resource_errors(settled),[])
        for surfaces in ([], [[],[],[],[],[[False,2]]], [[],[],[],[],[[True,2],[True,2]]]):
            with self.subTest(surfaces=surfaces):
                altered=json.loads(json.dumps(settled))
                altered['resourceObservations'][-2]['view']['surfaces']=surfaces
                self.assertEqual(counts.fault_resource_errors(altered),
                                 ['Featured advance does not belong to its resource checkpoint'])

    def test_seed_terminal_settings_delay_retains_an_independent_same_document_checkpoint(self):
        raw=json.loads(json.dumps(seed_observation(1)))
        earlier,generated,final=raw['resourceObservations']
        earlier['document'][1]='previous-loader'
        generated.clear()
        generated.update(phase=0,status='unmatched',reason='native work pending')
        sample=json.loads(json.dumps(final))
        sample.pop('delta')
        sample.update(phase='settings-settled',baseline=None,settingsSettlement={
            'requestId':'settings','pendingAt':1020,'settleStartedAt':1021,'settleFinishedAt':1040,
            'sampleStartedAt':1041,'sampleFinishedAt':1120})
        raw['resourceObservations'].insert(-1,sample)
        final['baseline']=2
        raw['results'][0]['observation']={'at':1019}
        raw['settlement'].update(startedAt=1130,finishedAt=1140)
        raw['finalObservation'].update(startedAt=1141,at=1145)
        url='http://127.0.0.1:8197/Velvetfin/Settings'
        native={'requestId':'settings','url':url,'method':'GET','frameId':'main','loaderId':'loader'}
        raw['faults']=[{'nativeRequestId':'settings','requestGuid':'pw-settings','kind':'delay','method':'GET','url':url,
                        'at':1010,'completedAt':1030}]
        raw['nativeFaultRequests']=[native]
        raw['requests']=[{'nativeRequestId':'settings','requestGuid':'pw-settings','url':url,'method':'GET','status':200}]
        raw['faultResponses']=[dict(native,at=1035,status=200)]
        self.assertEqual(counts.fault_resource_errors(raw),[])

        for label,change in (
            ('before generated actions',lambda t:t['resourceObservations'].insert(1,t['resourceObservations'].pop(2))),
            ('no outstanding phase',lambda t:t['resourceObservations'][1].update(reason='native artwork transition pending')),
            ('already completed',lambda t:t['faults'][0].update(completedAt=1010)),
            ('other loader',lambda t:t['nativeFaultRequests'][0].update(loaderId='previous-loader')),
            ('other response',lambda t:t['faultResponses'][0].update(requestId='unrelated')),
            ('unconfirmed browser request',lambda t:t['requests'][0].update(requestGuid='another-request')),
            ('response after sample',lambda t:t['faultResponses'][0].update(at=1050)),
            ('reused final read',lambda t:t['resourceObservations'][2]['settingsSettlement'].update(sampleFinishedAt=1145)),
            ('existing earlier baseline',lambda t:t['resourceObservations'][0]['document'].__setitem__(1,'loader')),
        ):
            with self.subTest(label=label):
                checked=json.loads(json.dumps(raw))
                change(checked)
                self.assertTrue(counts.fault_resource_errors(checked))

    def test_terminal_home_completion_supplies_an_independent_first_complete_resource_baseline(self):
        self.assertEqual(counts.fault_resource_errors(home_completion_observation()),[])
        for marker in ('pending row','pending error','empty completion'):
            raw=home_completion_observation();proof=raw['resourceObservations'][2]['homeCompletion']
            if marker=='pending row':raw['results'][0]['observation']['snapshot']['roots'][0]['renderPending']=False
            elif marker=='pending error':raw['results'][0]['observation']['snapshot']['roots'][0]['errorRows']=1
            else:
                for key in ('firstCompletion','confirmation'):
                    proof[key]['snapshot']['roots'][0]['rows']={}
                    proof[key]['nativeDocument']['dom']['snapshot']=json.loads(json.dumps(proof[key]['snapshot']))
                for sample in raw['resourceObservations'][2:]:sample['view']['rows']=[]
            self.assertEqual(counts.fault_resource_errors(raw),[],marker)
        raw=home_completion_observation();initial,_,sample,final=raw['resourceObservations']
        initial.update(document=final['document'].copy(),view=json.loads(json.dumps(final['view'])))
        sample.update(baseline=0,delta=final['delta'].copy());final['baseline']=0
        self.assertEqual(counts.fault_resource_errors(raw),[],'an existing earlier exact baseline remains authoritative')

    def test_completed_home_proof_survives_a_failed_pair_with_a_separate_ordinary_baseline(self):
        for status in ('unstable','unmatched'):
            with self.subTest(status=status):
                raw=failed_home_pair_observation(status)
                sample=raw['resourceObservations'][2]
                self.assertNotIn('forcedGC',sample)
                self.assertNotIn('baseline',sample)
                self.assertNotIn('delta',sample)
                self.assertEqual(counts.fault_resource_errors(raw),[])

    def test_failed_home_pair_preserves_its_full_document_actor_rows_and_completion_checks(self):
        for status in ('unstable','unmatched'):
            for label,change in (
                ('other document',lambda r:r['resourceObservations'][2]['document'].__setitem__(1,'foreign-loader')),
                ('other actor',lambda r:r['resourceObservations'][2].update(userId='foreign')),
                ('other URL',lambda r:r['resourceObservations'][2]['view'].update(url='http://127.0.0.1:8197/web/#/details')),
                ('other time origin',lambda r:r['resourceObservations'][2]['view'].update(timeOrigin=124)),
                ('missing document',lambda r:r['resourceObservations'][2].pop('document')),
                ('missing view',lambda r:r['resourceObservations'][2].pop('view')),
                ('missing rows',lambda r:r['resourceObservations'][2]['view'].pop('rows')),
                ('wrong row count',lambda r:r['resourceObservations'][2]['view']['rows'][0].__setitem__(2,2)),
                ('unknown status',lambda r:r['resourceObservations'][2].update(status='failed')),
                ('pretend stable',lambda r:r['resourceObservations'][2].update(status='sampled')),
                ('wrong source phase',lambda r:r['resourceObservations'][2]['homeCompletion'].update(sourcePhase=True)),
                ('incomplete native root',lambda r:r['resourceObservations'][2]['homeCompletion']['confirmation']['snapshot']['roots'][0].update(renderPending=True)),
                ('reversed completion clock',lambda r:r['resourceObservations'][2]['homeCompletion'].update(sampleFinishedAt=1300)),
                ('failed selected baseline',lambda r:r['resourceObservations'][-1].update(baseline=2)),
            ):
                with self.subTest(status=status,mutation=label):
                    raw=failed_home_pair_observation(status)
                    change(raw)
                    self.assertTrue(counts.fault_resource_errors(raw))

    def test_failed_home_pair_rejects_a_boolean_native_document_origin(self):
        for status in ('unstable','unmatched'):
            with self.subTest(status=status):
                raw=failed_home_pair_observation(status)
                for sample in raw['resourceObservations']:
                    sample['document'][3]=1
                    sample['view']['timeOrigin']=1
                    if 'afterView' in sample:sample['afterView']['timeOrigin']=1
                proof=raw['resourceObservations'][2]['homeCompletion']
                for key in ('before','firstCompletion','confirmation'):
                    dom=proof[key]['nativeDocument']['dom']
                    dom.update(timeOrigin=1,documentStartedAt=1)
                    dom['performanceStartedAt']+=122
                    dom['performanceFinishedAt']+=122
                self.assertEqual(counts.fault_resource_errors(raw),[],'the integer origin has complete native proof')
                raw['resourceObservations'][2]['document'][3]=True
                self.assertTrue(counts.fault_resource_errors(raw),'JSON true cannot borrow numeric-origin equality')

    def test_failed_home_pair_never_replaces_a_missing_or_earlier_growing_baseline(self):
        raw=failed_home_pair_observation('unmatched')
        raw['resourceObservations'].pop(-2)
        raw['resourceObservations'][-1].update(baseline=None)
        raw['resourceObservations'][-1].pop('delta')
        self.assertEqual(counts.fault_resource_errors(raw),['final resource sample has no exact first matching baseline'])

        raw=failed_home_pair_observation('unstable')
        initial,_,_,independent,final=raw['resourceObservations']
        initial.update(document=final['document'].copy(),view=json.loads(json.dumps(final['view'])))
        independent.update(baseline=0,delta=final['delta'].copy())
        final['baseline']=0
        self.assertEqual(counts.fault_resource_errors(raw),[])
        rebased=json.loads(json.dumps(raw))
        rebased['resourceObservations'][-1]['baseline']=3
        self.assertEqual(counts.fault_resource_errors(rebased),['final resource sample has no exact first matching baseline'])
        for sample in (independent,final):
            sample['firstCounts']['listeners']+=4
            sample['counts']['listeners']+=4
            sample['delta']['listeners']=4
        self.assertTrue(any('renderer resources did not return to baseline' in error for error in counts.fault_resource_errors(raw)))
        raw['resourceObservations'].pop(-2)
        self.assertTrue(any('renderer resources did not return to baseline' in error for error in counts.fault_resource_errors(raw)),
                        'an original capture with an earlier pair and four extra listeners remains failed')

    def test_terminal_home_completion_honors_an_existing_same_document_recovery_deadline(self):
        raw=home_completion_observation();proof=raw['resourceObservations'][2]['homeCompletion']
        recovery={'baselineKnown':True,'deadline':35000,'before':proof['before']['snapshot'],'beforeNativeDocument':proof['before']['nativeDocument'],
                  'after':proof['firstCompletion']['snapshot'],'afterNativeDocument':proof['firstCompletion']['nativeDocument']}
        raw['lifecycle']['recoveries']=[recovery];proof.update(recoveryIndex=0,deadline=35000)
        proof['completionSettlement']['deadline']=35000
        self.assertEqual(counts.fault_resource_errors(raw),[])
        for label,change in (
            ('ignored cap',lambda r:r['resourceObservations'][2]['homeCompletion'].update(deadline=36001)),
            ('foreign recovery',lambda r:r['lifecycle']['recoveries'][0]['before'].update(userId='foreign')),
            ('foreign document',lambda r:r['lifecycle']['recoveries'][0]['beforeNativeDocument']['before']['response']['frameTree']['frame'].update(loaderId='foreign')),
            ('unproved first completion',lambda r:r['lifecycle']['recoveries'][0].update(firstCompletion={})),
        ):
            with self.subTest(label=label):
                changed=json.loads(json.dumps(raw));change(changed)
                self.assertTrue(counts.fault_resource_errors(changed))

    def test_terminal_home_completion_performance_clock_proves_independent_reads_with_equal_node_milliseconds(self):
        from discovery_evidence import native_document_identity
        raw=home_completion_observation();proof=raw['resourceObservations'][2]['homeCompletion']
        acquired=proof['firstCompletion']['acquiredAt']
        proof['completionSettlement'].update(startedAt=acquired,finishedAt=acquired)
        proof['completionSettlement']['observations'][-1]['at']=acquired
        proof['confirmation']['nativeDocument']['before'].update(startedAt=acquired,finishedAt=acquired)
        for key in ('before','firstCompletion','confirmation'):
            read=proof[key];read['nativeDocument']['schema']='native-document-observation/v3'
            read['nativeDocument']['dom'].update(browserStartedAt=read['snapshot']['at']-2,browserFinishedAt=read['snapshot']['at']+1)
            self.assertEqual(native_document_identity(read['nativeDocument'],read['snapshot']),tuple(raw['resourceObservations'][1]['document']))
        self.assertEqual(counts.fault_resource_errors(raw),[],'independent renderer reads can share one coarse Node millisecond')
        for label,mutate in (
            ('overlapping renderer interval',lambda p:p['confirmation']['nativeDocument']['dom'].update(
                performanceStartedAt=p['firstCompletion']['nativeDocument']['dom']['performanceFinishedAt'],
                performanceFinishedAt=p['firstCompletion']['nativeDocument']['dom']['performanceFinishedAt']+1)),
            ('earlier renderer interval',lambda p:p['confirmation']['nativeDocument']['dom'].update(
                performanceStartedAt=p['firstCompletion']['nativeDocument']['dom']['performanceStartedAt']-1,
                performanceFinishedAt=p['firstCompletion']['nativeDocument']['dom']['performanceStartedAt'])),
            ('earlier Node bracket',lambda p:p['confirmation']['nativeDocument']['before'].update(startedAt=acquired-1,finishedAt=acquired-1)),
            ('same snapshot',lambda p:(p['confirmation'].update(snapshot=json.loads(json.dumps(p['firstCompletion']['snapshot']))),
                p['confirmation']['nativeDocument']['dom'].update(snapshot=json.loads(json.dumps(p['firstCompletion']['snapshot'])),
                    browserStartedAt=p['firstCompletion']['snapshot']['at']-2,browserFinishedAt=p['firstCompletion']['snapshot']['at']+1))),
        ):
            with self.subTest(mutation=label):
                changed=json.loads(json.dumps(raw));altered=changed['resourceObservations'][2]['homeCompletion'];mutate(altered)
                confirmation=altered['confirmation']
                self.assertEqual(native_document_identity(confirmation['nativeDocument'],confirmation['snapshot']),tuple(changed['resourceObservations'][1]['document']),
                    'the negative control must remain a valid individual native read')
                self.assertTrue(counts.fault_resource_errors(changed))

    def test_terminal_home_completion_preserves_every_hit_of_a_shared_native_fault_rule(self):
        raw=home_completion_observation();proof=raw['resourceObservations'][2]['homeCompletion']
        raw['faults'][0].update(ruleId=1,requestGuid='request@first',nativeRequestId='native.1',burstIndex=1,matchingCall=1,plannedTimes=2)
        second=dict(raw['faults'][0],requestGuid='request@second',nativeRequestId='native.2',burstIndex=2,matchingCall=2,
                    at=910,completedAt=1035,deliveredAt=1035)
        raw['faults'].append(second)
        events=[{key:event[key] for key in ('id','kind','at','completedAt','deliveredAt')} for event in raw['faults']]
        for receipt in (proof['settlement'],proof['completionSettlement'],raw['settlement']):
            receipt['faultEvents']=json.loads(json.dumps(events))
            receipt['observations'][-1]['faultEvents']=json.loads(json.dumps(events))
        self.assertEqual([event['id'] for event in raw['faults']],[1,1],'dispatch uses the rule ID for each burst hit')
        self.assertEqual(len({event['requestGuid'] for event in raw['faults']}),2)
        self.assertEqual(len({event['nativeRequestId'] for event in raw['faults']}),2)
        self.assertEqual(counts.fault_resource_errors(raw),[])
        for key in ('settlement','completionSettlement'):
            for label,mutate in (
                ('omitted',lambda events:events.pop()),
                ('duplicated',lambda events:events.append(events[0].copy())),
                ('reordered',lambda events:events.reverse()),
            ):
                with self.subTest(receipt=key,mutation=label):
                    changed=json.loads(json.dumps(raw));receipt=changed['resourceObservations'][2]['homeCompletion'][key]
                    mutate(receipt['faultEvents'])
                    receipt['observations'][-1]['faultEvents']=json.loads(json.dumps(receipt['faultEvents']))
                    self.assertTrue(counts.fault_resource_errors(changed),'the ordered full event ledger stays mandatory')

    def test_terminal_home_completion_follows_the_existing_settings_settlement_checkpoint(self):
        raw=home_completion_observation();numeric=raw['resourceObservations'][1]
        numeric.update(status='unmatched',reason='native work pending')
        proof=raw['resourceObservations'][2]['homeCompletion']
        url='http://127.0.0.1:8197/Velvetfin/Settings'
        protocol={'requestId':'settings','url':url,'method':'GET','frameId':'main','loaderId':'loader'}
        raw['faults'][0].update(nativeRequestId='settings',requestGuid='pw-settings',url=url,method='GET',completedAt=1008,deliveredAt=1008)
        raw['requests']=[dict(nativeRequestId='settings',requestGuid='pw-settings',url=url,method='GET',status=200)]
        raw['nativeFaultRequests']=[protocol];raw['faultResponses']=[dict(protocol,at=1009,status=200)]
        event={key:raw['faults'][0][key] for key in ('id','kind','at','completedAt','deliveredAt')}
        for receipt in (proof['settlement'],proof['completionSettlement'],raw['settlement']):
            receipt['faultEvents']=[event.copy()];receipt['observations'][-1]['faultEvents']=[event.copy()]
        proof['settlement'].update(startedAt=1002,finishedAt=1010,deadline=36002)
        proof['settlement']['observations'][-1]['at']=1010
        proof['deadline']=36002;proof['completionSettlement']['deadline']=36002
        settled=json.loads(json.dumps(raw['resourceObservations'][2]))
        settled.pop('homeCompletion');settled.update(phase='settings-settled',settingsSettlement={
            'requestId':'settings','pendingAt':1001,'settleStartedAt':1002,'settleFinishedAt':1010,
            'sampleStartedAt':1011,'sampleFinishedAt':1020})
        settled['view']['rows']=[['recent',True,0]]
        raw['resourceObservations'].insert(2,settled);raw['resourceObservations'][-1]['baseline']=3
        self.assertEqual(counts.fault_resource_errors(raw),[])
        swapped=json.loads(json.dumps(raw));swapped['resourceObservations'][2:4]=reversed(swapped['resourceObservations'][2:4])
        self.assertTrue(counts.fault_resource_errors(swapped),'the optional completion cannot precede its existing settlement boundary')

    def test_terminal_home_completion_recovers_only_the_exact_current_document_network_views_failure(self):
        from discovery_evidence import _network_fault_diagnostic_pairs, _network_library_warning_indices
        message='[Velvetfin] library list unavailable; feeds wait until retry'
        for count in (1,2,3):
            raw=home_views_failure_observation(count)
            self.assertEqual(_network_fault_diagnostic_pairs(raw)[0],[])
            self.assertEqual(_network_library_warning_indices(raw,message),set(range(1,2*count,2)))
            self.assertEqual(counts.fault_resource_errors(raw),[])

    def test_terminal_home_error_start_rejects_unbound_native_fault_warning_and_scope(self):
        def foreign_actor(raw):
            from test_discovery_evidence import UID, OLD
            for key in ('faults','requests','nativeFaultRequests','console','rawDiagnostics'):
                raw[key]=json.loads(json.dumps(raw[key]).replace(UID,OLD))
        def foreign_document(raw):
            raw['nativeFaultRequests'][0]['loaderId']='previous-loader'
            raw['faults'][0]['nativeInitiator']['loaderId']='previous-loader'
        def late_observation(raw,at):
            raw['results'][0]['observation']['at']=at
            raw['results'][0]['observation']['snapshot']['at']=at-1
            raw['resourceObservations'][2]['homeCompletion']['lastObservationAt']=at
        def fault_before_document(raw):
            for sample in raw['resourceObservations']:
                sample['document'][3]=1001;sample['view']['timeOrigin']=1001
            for key in ('before','firstCompletion','confirmation'):
                dom=raw['resourceObservations'][2]['homeCompletion'][key]['nativeDocument']['dom']
                dom.update(timeOrigin=1001,documentStartedAt=1001)
                dom['performanceStartedAt']-=878;dom['performanceFinishedAt']-=878
        for label,change in (
            ('missing cause',lambda r:r['resourceObservations'][2]['homeCompletion'].pop('viewsFailure')),
            ('wrong fault',lambda r:r['resourceObservations'][2]['homeCompletion']['viewsFailure'].update(faultIndex=1)),
            ('error diagnostic instead of warning',lambda r:r['resourceObservations'][2]['homeCompletion']['viewsFailure'].update(warningIndex=0)),
            ('boolean reference',lambda r:r['resourceObservations'][2]['homeCompletion']['viewsFailure'].update(faultIndex=False)),
            ('healthy start borrowing failure',lambda r:r['resourceObservations'][2]['homeCompletion']['before']['snapshot']['roots'][0].update(errorRows=0)),
            ('last snapshot had no errors',lambda r:r['results'][0]['observation']['snapshot']['roots'][0].update(errorRows=0)),
            ('boolean starting count',lambda r:r['resourceObservations'][2]['homeCompletion']['before']['snapshot']['roots'][0].update(errorRows=True)),
            ('string starting count',lambda r:r['resourceObservations'][2]['homeCompletion']['before']['snapshot']['roots'][0].update(errorRows='9')),
            ('infinite starting count',lambda r:r['resourceObservations'][2]['homeCompletion']['before']['snapshot']['roots'][0].update(errorRows=float('inf'))),
            ('boolean last count',lambda r:r['results'][0]['observation']['snapshot']['roots'][0].update(errorRows=True)),
            ('string last count',lambda r:r['results'][0]['observation']['snapshot']['roots'][0].update(errorRows='9')),
            ('infinite last count',lambda r:r['results'][0]['observation']['snapshot']['roots'][0].update(errorRows=float('inf'))),
            ('completion still has errors',lambda r:r['resourceObservations'][2]['homeCompletion']['firstCompletion']['snapshot']['roots'][0].update(errorRows=1)),
            ('confirmation still has errors',lambda r:r['resourceObservations'][2]['homeCompletion']['confirmation']['snapshot']['roots'][0].update(errorRows=1)),
            ('foreign actor',foreign_actor),('previous native document',foreign_document),
            ('fault precedes current document',fault_before_document),
            ('fault incomplete at observation',lambda r:late_observation(r,1005)),
            ('native terminal later than observation',lambda r:late_observation(r,1010)),
            ('warning later than observation',lambda r:(late_observation(r,1020),r['console'][1].update(at=1030))),
            ('unowned warning source',lambda r:r['console'][1].update(url='http://127.0.0.1:8197/web/stock.js')),
            ('unmatched error stack',lambda r:r['console'][1]['arguments'][1].update(stack='TypeError: Failed to fetch')),
            ('duplicate warning',lambda r:r['console'].append(json.loads(json.dumps(r['console'][1])))),
            ('duplicate browser GUID',lambda r:r['requests'].append(r['requests'][1].copy())),
            ('duplicate native request',lambda r:r['nativeFaultRequests'].append(json.loads(json.dumps(r['nativeFaultRequests'][0])))),
            ('canceled native terminal',lambda r:r['nativeFaultRequests'][0]['loadingFailure'].update(canceled=True)),
        ):
            with self.subTest(mutation=label):
                raw=home_views_failure_observation();change(raw)
                raw['rawDiagnostics']['console']=json.loads(json.dumps(raw['console']))
                raw['rawDiagnostics']['requests']=json.loads(json.dumps(raw['requests']))
                for key in ('before','firstCompletion','confirmation'):
                    read=raw['resourceObservations'][2]['homeCompletion'][key]
                    read['nativeDocument']['dom']['snapshot']=json.loads(json.dumps(read['snapshot']))
                self.assertTrue(counts.fault_resource_errors(raw))
        for count in (2,3):
            for pair in ({'faultIndex':0,'warningIndex':1},{'faultIndex':0,'warningIndex':2*count-1}):
                raw=home_views_failure_observation(count)
                raw['resourceObservations'][2]['homeCompletion']['viewsFailure']=pair
                self.assertTrue(counts.fault_resource_errors(raw),'the latest forced warning must identify its own native request')
        raw=home_views_failure_observation();late_observation(raw,1020)
        raw['rawDiagnostics']['console'][1]['at']=1030
        self.assertLessEqual(raw['console'][1]['at'],raw['results'][0]['observation']['at'])
        self.assertGreater(raw['rawDiagnostics']['console'][1]['at'],raw['results'][0]['observation']['at'])
        self.assertTrue(counts.fault_resource_errors(raw),'an older top-level console time cannot authorize a later canonical warning')

    def test_terminal_home_completion_rejects_unbound_readiness_authority_and_clocks(self):
        for label,change in (
            ('wrong phase',lambda r:r['resourceObservations'][2]['homeCompletion'].update(sourcePhase=True)),
            ('old observation',lambda r:r['resourceObservations'][2]['homeCompletion'].update(lastObservationAt=999)),
            ('not pending',lambda r:r['results'][0]['observation']['snapshot']['roots'][0].update(renderPending=False,pendingRows=[])),
            ('wrong actor',lambda r:r['resourceObservations'][2]['homeCompletion']['confirmation']['snapshot'].update(userId='foreign')),
            ('wrong owner',lambda r:r['resourceObservations'][2]['homeCompletion']['confirmation']['snapshot']['roots'][0].update(owner='foreign')),
            ('wrong root',lambda r:r['resourceObservations'][2]['homeCompletion']['confirmation']['snapshot']['roots'][0].update(id=2)),
            ('wrong document',lambda r:r['resourceObservations'][1]['document'].__setitem__(1,'foreign')),
            ('pending confirmation',lambda r:r['resourceObservations'][2]['homeCompletion']['confirmation']['snapshot']['roots'][0].update(renderPending=True)),
            ('error confirmation',lambda r:r['resourceObservations'][2]['homeCompletion']['confirmation']['snapshot']['roots'][0].update(errorRows=1)),
            ('missing readiness',lambda r:r['resourceObservations'][2]['homeCompletion']['firstCompletion']['snapshot']['roots'][0].pop('pendingRows')),
            ('lost row',lambda r:r['resourceObservations'][2]['homeCompletion']['confirmation']['snapshot']['roots'][0]['rows'].update(recent=[])),
            ('invented original fault',lambda r:r['resourceObservations'][2]['homeCompletion']['settlement']['faultEvents'][0].update(completedAt=1040)),
            ('early original',lambda r:r['resourceObservations'][2]['homeCompletion']['settlement'].update(startedAt=999)),
            ('late original',lambda r:r['resourceObservations'][2]['homeCompletion']['settlement'].update(finishedAt=1100)),
            ('early acquisition',lambda r:r['resourceObservations'][2]['homeCompletion']['firstCompletion'].update(acquiredAt=1202)),
            ('late acquisition',lambda r:r['resourceObservations'][2]['homeCompletion']['firstCompletion'].update(acquiredAt=1296)),
            ('late second settlement',lambda r:r['resourceObservations'][2]['homeCompletion']['completionSettlement'].update(finishedAt=1300)),
            ('new window',lambda r:r['resourceObservations'][2]['homeCompletion'].update(deadline=37000)),
            ('same sample interval',lambda r:r['resourceObservations'][2]['homeCompletion'].update(sampleFinishedAt=1310)),
            ('late sample',lambda r:r['resourceObservations'][2]['homeCompletion'].update(sampleFinishedAt=37000)),
            ('unreferenced recovery',lambda r:r['resourceObservations'][2]['homeCompletion'].update(recoveryIndex=0)),
            ('missing original observations',lambda r:r['resourceObservations'][2]['homeCompletion']['settlement'].update(observations=[])),
            ('pending second receipt',lambda r:r['resourceObservations'][2]['homeCompletion']['completionSettlement'].update(pendingRequests=[{'key':'GET native','count':1}])),
            ('missing actual result',lambda r:r.update(results=[])),
            ('forged numeric proof',lambda r:r['resourceObservations'][1].update(homeCompletion=r['resourceObservations'][2]['homeCompletion'])),
            ('wrong row count',lambda r:r['resourceObservations'][2]['view']['rows'][0].__setitem__(2,2)),
            ('growth',lambda r:[r['resourceObservations'][-1][key].update(listeners=9) for key in ('firstCounts','counts')]),
            ('honestly recorded growth',lambda r:([r['resourceObservations'][-1][key].update(listeners=9) for key in ('firstCounts','counts')],r['resourceObservations'][-1]['delta'].update(listeners=1))),
            ('skip earlier first baseline',lambda r:r['resourceObservations'][0].update(document=r['resourceObservations'][-1]['document'].copy(),view=json.loads(json.dumps(r['resourceObservations'][-1]['view'])))),
        ):
            with self.subTest(label=label):
                raw=home_completion_observation();change(raw)
                for key in ('before','firstCompletion','confirmation'):
                    read=raw['resourceObservations'][2]['homeCompletion'][key]
                    read['nativeDocument']['dom']['snapshot']=json.loads(json.dumps(read['snapshot']))
                self.assertTrue(counts.fault_resource_errors(raw))

    def test_seed_retired_user_views_reorder_requires_a_separate_replacement_document_read(self):
        raw=json.loads(json.dumps(seed_observation(10)))
        earlier,generated,final=raw['resourceObservations']
        earlier['document'][1]='earlier'
        generated.clear()
        generated.update(phase=0,status='unmatched',reason='native work pending')
        url='http://127.0.0.1:8197/UserViews?userId=old-actor'
        web=final['document'][2]
        final['document'][3]=1070
        final['view']['timeOrigin']=1070
        final['view']['featuredRotation']=[[False,False,1,[['first',False],['second',False],['third',False]]]]
        final['firstFeaturedRotation']=json.loads(json.dumps(final['view']['featuredRotation']))
        request_id,guid='555.7','request@views'
        retirement={'requestGuid':guid,'nativeRequestId':request_id,'frameId':'main','loaderId':'previous',
                    'type':'Fetch','replacementLoaderId':'loader','terminal':{
                        'method':'Tracing.ResourceFinish','timestamp':5.032,'requestTimestamp':5,
                        'rendererPid':555,'rendererTid':12,'nativeRequestId':request_id,'didFail':True}}
        sample=json.loads(json.dumps(final))
        sample.pop('delta')
        sample.update(phase='retired-views-settled',baseline=None,retiredViewsSettlement={
            'requestId':request_id,'pendingAt':1121,'settleStartedAt':1122,'settleFinishedAt':23060,
            'sampleStartedAt':23061,'sampleFinishedAt':23130,'retirement':retirement})
        raw['resourceObservations'].insert(-1,sample)
        final['baseline']=2
        raw['results'][0]['observation']={'at':1120,'userId':'actor','snapshot':{'userId':'actor','url':web},
                                         'nativeCurrentUser':{'status':200,'returnedUserId':'actor'}}
        settled={'id':1,'kind':'reorder','at':1040,'completedAt':23055,'deliveredAt':23055}
        raw['settlement'].update(startedAt=23140,finishedAt=23140,faultEvents=[settled],retiredDocumentRequests=[retirement])
        raw['finalObservation'].update(startedAt=23141,at=23145)
        raw['faults']=[dict(settled,nativeRequestId=request_id,requestGuid=guid,method='GET',url=url,plannedDelayMs=22000,
                            requestedUserId='old-actor',responseReceivedAt=1050,responseStatus=200)]
        raw['requests']=[{'requestGuid':guid,'nativeRequestId':request_id,'url':url,'method':'GET','type':'fetch','at':1040}]
        asset=web.split('#')[0]+'velvetfin/velvetfin.js?v=42'
        raw['nativeFaultRequests']=[{'requestId':request_id,'url':url,'method':'GET','frameId':'main','loaderId':'previous',
                                     'requestWallTime':1.039,'requestTimestamp':5,'initiator':{'type':'script','stack':{
                                         'callFrames':[{'functionName':'getJSON','url':asset},{'functionName':'','url':asset}]}}}]
        raw['faultResponses']=[]

        def document(loader,actor,origin,at):
            page,fragment=web.split('#')
            frame={'id':'main','loaderId':loader,'url':page,'urlFragment':'#'+fragment}
            def read_frame(time):
                return {'method':'Page.getFrameTree','params':{},'startedAt':time,'finishedAt':time,'response':{'frameTree':{'frame':frame}}}
            current={'userId':actor,'url':web,'at':at}
            return {'documentStartedAt':origin,'current':current,'nativeDocument':{
                'schema':'native-document-observation/v3','supported':True,'errors':[],
                'before':read_frame(at-2),'after':read_frame(at+2),'dom':{
                    'url':web,'timeOrigin':origin,'documentStartedAt':origin,'topLevel':True,'snapshot':current,
                    'startedAt':at-1,'finishedAt':at+1,'browserStartedAt':at-1,'browserFinishedAt':at+1,
                    'performanceStartedAt':0,'performanceFinishedAt':at-origin}}}

        raw['lifecycle']={'documents':[document('previous','old-actor',1000,1060),document('loader','actor',1070,23138)]}
        self.assertEqual(counts.fault_resource_errors(raw),[])
        for label,change in (
            ('same loader',lambda t:t['nativeFaultRequests'][0].update(loaderId='loader')),
            ('subframe',lambda t:t['nativeFaultRequests'][0].update(frameId='subframe')),
            ('stock request',lambda t:t['nativeFaultRequests'][0]['initiator']['stack']['callFrames'].clear()),
            ('different browser request',lambda t:t['requests'][0].update(requestGuid='request@other')),
            ('duplicate browser GUID',lambda t:t['requests'].append(dict(t['requests'][0],nativeRequestId='foreign'))),
            ('deliverable native response',lambda t:t['requests'][0].update(status=200)),
            ('different previous actor',lambda t:t['faults'][0].update(requestedUserId='unrelated')),
            ('different current actor',lambda t:t['results'][0]['observation']['nativeCurrentUser'].update(returnedUserId='unrelated')),
            ('additional unresolved fault',lambda t:t['faults'].append(dict(t['faults'][0],id=2,nativeRequestId='other'))),
            ('completed before boundary',lambda t:t['faults'][0].update(completedAt=1120)),
            ('settlement lacks actual delivery',lambda t:t['settlement']['faultEvents'][0].pop('deliveredAt')),
            ('replacement lacks native bracket',lambda t:t['lifecycle']['documents'].pop()),
            ('another previous owner',lambda t:t['lifecycle']['documents'][0]['current'].update(userId='unrelated')),
            ('late native terminal',lambda t:t['resourceObservations'][2]['retiredViewsSettlement']['retirement']['terminal'].update(timestamp=5.082)),
            ('final interval reused',lambda t:t['resourceObservations'][2]['retiredViewsSettlement'].update(sampleFinishedAt=23140)),
            ('new Featured slide',lambda t:t['resourceObservations'][-1]['view']['featuredRotation'][0].__setitem__(2,2)),
            ('unexpected observer',lambda t:[t['resourceObservations'][-1][key].update(observers=4) for key in ('firstCounts','counts')]),
        ):
            with self.subTest(label=label):
                checked=json.loads(json.dumps(raw));change(checked)
                self.assertTrue(counts.fault_resource_errors(checked))

    def test_final_native_stylesheet_completion_requires_the_original_interrupted_bracket(self):
        raw=json.loads(json.dumps(seed_observation(8)))
        final=raw['resourceObservations'][-1]
        before=json.loads(json.dumps(final));before.pop('baseline');before.pop('delta')
        before.update(status='unstable',reason='resource counters or native work changed during sample')
        request={'requestGuid':'request@css','nativeRequestId':'1217.9','method':'GET','type':'stylesheet',
                 'url':'http://127.0.0.1:8197/web/66884.1cd569ac04ac2a6cd721.css','at':1025,'status':200,'contentType':'text/css',
                 'stylesheetCompletion':{'finishedAt':1035,'timing':{'startTime':1025,'responseEnd':10}}}
        raw['requests']=[request]
        raw['finalObservation'].update(startedAt=990,at=995,browserRequestCount=0)
        final['nativeStylesheetSettlement']={'before':before,'request':request,'requestIndex':0,
            'timing':{'startTime':1025,'responseEnd':10},'bracketStartedAt':1000,'bracketFinishedAt':1050,
            'settleStartedAt':1050,'settleFinishedAt':1100,'sampleStartedAt':1100,'sampleFinishedAt':1150}
        self.assertEqual(counts.fault_resource_errors(raw),[])
        for label,change in (
            ('earlier phase',lambda t:t['resourceObservations'][1].update(nativeStylesheetSettlement=t['resourceObservations'][-1].pop('nativeStylesheetSettlement'))),
            ('missing raw request',lambda t:t['requests'].clear()),
            ('missing identity',lambda t:t['resourceObservations'][-1]['nativeStylesheetSettlement']['request'].pop('nativeRequestId')),
            ('changed counters in rejected bracket',lambda t:t['resourceObservations'][-1]['nativeStylesheetSettlement']['before']['firstCounts'].update(timeouts=3)),
            ('changed actor',lambda t:t['resourceObservations'][-1]['nativeStylesheetSettlement']['before'].update(userId='foreign')),
            ('changed view',lambda t:t['resourceObservations'][-1]['nativeStylesheetSettlement']['before']['view'].update(viewport=[1280,768])),
            ('late request',lambda t:t['resourceObservations'][-1]['nativeStylesheetSettlement']['request'].update(at=1060)),
            ('missing completion',lambda t:t['resourceObservations'][-1]['nativeStylesheetSettlement']['timing'].update(responseEnd=-1)),
            ('response without successful terminal',lambda t:t['resourceObservations'][-1]['nativeStylesheetSettlement']['request'].pop('stylesheetCompletion')),
            ('completion after new sample',lambda t:t['resourceObservations'][-1]['nativeStylesheetSettlement']['timing'].update(responseEnd=100)),
            ('synthetic reused final',lambda t:t['resourceObservations'][-1]['nativeStylesheetSettlement'].update(sampleStartedAt=1000)),
            ('later request',lambda t:t['requests'].append(dict(t['requests'][0],requestGuid='request@extra',nativeRequestId='native-extra'))),
        ):
            with self.subTest(label=label):
                checked=json.loads(json.dumps(raw));change(checked)
                self.assertTrue(counts.fault_resource_errors(checked))

    def test_zero_resource_delta_cannot_qualify_an_active_native_backdrop(self):
        raw=json.loads(json.dumps(seed_observation(1)))
        samples=raw['resourceObservations']
        for sample in samples:
            sample['view']['nativeBackdropFades']=['backdropImage0']
        self.assertEqual(counts.fault_resource_errors(raw),['resource sample includes an active native backdrop transition'])
        samples[0]['status']='unmatched'
        for sample in samples[1:]:
            sample['view']['nativeBackdropFades']=[]
        samples[1]['baseline']=None
        samples[-1]['baseline']=1
        self.assertEqual(counts.fault_resource_errors(raw),[])

    def test_tooltip_exit_requires_the_unchanged_native_document_and_original_raw_sample(self):
        raw=json.loads(json.dumps(seed_observation(1)))
        samples=raw['resourceObservations']
        opened=samples[1]
        opened['view']['nativeTooltips']=1
        opened['baseline']=None
        for key in ('firstCounts','counts'):
            opened[key]['listeners']+=5
        final=samples[-1]
        final['nativeTooltipExit']={'before':json.loads(json.dumps(opened)),'pointer':[-1,-1],'drainMs':850}
        self.assertEqual(counts.fault_resource_errors(raw),[])
        for label,mutate in [
            ('missing original',lambda x:x.pop('before')),
            ('unrelated view changed',lambda x:x['before']['view'].update(viewport=[1280,720])),
            ('no native tooltip',lambda x:x['before']['view'].pop('nativeTooltips')),
            ('wrong document',lambda x:x['before']['document'].__setitem__(1,'other-loader')),
            ('no exit input',lambda x:x.update(pointer=[0,0])),
            ('no tooltip timer drain',lambda x:x.update(drainMs=0)),
        ]:
            with self.subTest(case=label):
                changed=json.loads(json.dumps(raw))
                mutate(changed['resourceObservations'][-1]['nativeTooltipExit'])
                self.assertTrue(counts.fault_resource_errors(changed))

    def test_last_generated_tooltip_exit_supplies_the_exact_first_closed_baseline(self):
        raw=json.loads(json.dumps(seed_observation(1)))
        raw['steps'].append({'action':'watched'})
        raw['results'].append({'dom':{'roots':1}})
        initial,generated,final=raw['resourceObservations']
        for sample in raw['resourceObservations']:
            sample['view']['surfaces']=[[],[],[],[],[],[]]
        for sample in (initial,generated):
            sample['view']['nativeTooltips']=1
            for key in ('firstCounts','counts'):
                sample[key]['listeners']+=5
        baseline=json.loads(json.dumps(final))
        baseline.update(phase=1,baseline=None)
        baseline.pop('delta')
        opened=json.loads(json.dumps(baseline))
        opened.pop('phase')
        opened.pop('baseline')
        opened['view']['nativeTooltips']=1
        for key in ('firstCounts','counts'):
            opened[key]['listeners']+=5
        baseline['nativeTooltipExit']={'before':opened,'pointer':[-1,-1],'drainMs':850}
        raw['resourceObservations'].insert(-1,baseline)
        final['baseline']=2
        self.assertEqual(counts.fault_resource_errors(raw),[])
        for label,change in (
            ('before missing',lambda t:t['resourceObservations'][-2]['nativeTooltipExit'].pop('before')),
            ('first-phase pointer move',lambda t:t['resourceObservations'][1].update(nativeTooltipExit=t['resourceObservations'][-2].pop('nativeTooltipExit'))),
            ('last Hover',lambda t:t['steps'][-1].update(action='hover')),
            ('existing preview',lambda t:[view['surfaces'].__setitem__(4,[[True,2]]) for view in (
                t['resourceObservations'][-2]['view'],t['resourceObservations'][-1]['view'],
                t['resourceObservations'][-2]['nativeTooltipExit']['before']['view'])]),
            ('different prior view',lambda t:t['resourceObservations'][-2]['nativeTooltipExit']['before']['view'].update(rows=[['top',True,3]])),
            ('raw listener growth',lambda t:[t['resourceObservations'][-1][key].update(listeners=amount)
                for key,amount in (('firstCounts',9),('counts',9),('delta',1))]),
        ):
            with self.subTest(case=label):
                changed=json.loads(json.dumps(raw))
                change(changed)
                self.assertTrue(counts.fault_resource_errors(changed))

    def test_seed_artwork_settlement_requires_both_bound_empty_samples_and_unchanged_raw_counters(self):
        registry=self.root/'tools/rig/runtime-registry.json';registry.parent.mkdir(parents=True)
        pin={'file':'12011.fixture.chunk.js','line':0,'column':2822,'type':'animationend','sha256':'a'*64}
        registry.write_text(json.dumps({'seededArtworkSource':pin}),encoding='utf-8')
        witness={**pin,'sourceSha256':pin['sha256'],'pending':[]}
        del witness['sha256']
        raw=json.loads(json.dumps(seed_observation(1)))
        for sample in raw['resourceObservations']:
            sample.update(firstNativeArtwork=witness.copy(),nativeArtwork=witness.copy())
        self.assertEqual(counts.fault_resource_errors(raw,self.root),[])
        for label,edit in [
            ('prior missing',lambda x:x[0].pop('firstNativeArtwork')),
            ('wrong SHA',lambda x:x[-1]['nativeArtwork'].update(sourceSha256='b'*64)),
            ('wrong callback',lambda x:x[-1]['nativeArtwork'].update(column=2823)),
            ('actual pending callback',lambda x:x[0]['nativeArtwork'].update(pending=[432])),
            ('persistent raw difference',lambda x:[x[-1][key].update(listeners=9) for key in ('firstCounts','counts')]),
        ]:
            with self.subTest(case=label):
                changed=json.loads(json.dumps(raw))
                edit(changed['resourceObservations'])
                final=changed['resourceObservations'][-1]
                final['delta']['listeners']=final['counts']['listeners']-8
                self.assertTrue(counts.fault_resource_errors(changed,self.root))

    def test_seed_requires_the_same_proven_hidden_home_artwork_without_waiving_listener_growth(self):
        registry=self.root/'tools/rig/runtime-registry.json';registry.parent.mkdir(parents=True)
        pin={'file':'12011.fixture.chunk.js','line':0,'column':2822,'type':'animationend','sha256':'a'*64}
        registry.write_text(json.dumps({'seededArtworkSource':pin}),encoding='utf-8')
        source={key:value for key,value in pin.items() if key!='sha256'}
        keys=('firstNativeArtwork','nativeArtwork')
        nodes=[5521,5522,5523,5524]
        raw=json.loads(json.dumps(seed_observation(30)))
        for sample in raw['resourceObservations']:
            sample['view']['surfaces']=[[[True,2]],[[True,5]],[],[],[],[]]
            for key in keys:
                sample[key]={**source,'sourceSha256':pin['sha256'],'pending':nodes.copy(),'hiddenHome':[
                    {'backendNodeId':node,'tag':'A','sectionClass':'sections homeSectionsContainer',
                     'sectionDisplay':'none','fadeClass':'lazy-image-fadein','animations':0,'painted':True}
                    for node in nodes]}
        self.assertEqual(counts.fault_resource_errors(raw,self.root),[])

        def change_final_artwork(final,edit):
            for key in keys: edit(final[key])

        def shift_target(witness):
            witness['pending'][-1]=5525
            witness['hiddenHome'][-1]['backendNodeId']=5525

        def increased(final):
            for key in ('firstCounts','counts'): final[key]['listeners']+=1
            final['delta']['listeners']=1

        for label,edit,issue in (
            ('removed proof',lambda row:row['nativeArtwork'].pop('hiddenHome'),'paired witness'),
            ('unproven pending callback',lambda row:change_final_artwork(row,lambda proof:proof['hiddenHome'].pop()),'remained pending'),
            ('reversed callback order',lambda row:row['nativeArtwork']['hiddenHome'].reverse(),'invalid hidden Home'),
            ('different native ancestor',lambda row:row['nativeArtwork']['hiddenHome'][0].update(sectionClass='sections'),'invalid hidden Home'),
            ('visible stock section',lambda row:row['nativeArtwork']['hiddenHome'][0].update(sectionDisplay='block'),'invalid hidden Home'),
            ('running animation',lambda row:row['nativeArtwork']['hiddenHome'][0].update(animations=1),'invalid hidden Home'),
            ('Boolean animation count',lambda row:row['nativeArtwork']['hiddenHome'][0].update(animations=False),'invalid hidden Home'),
            ('unpainted artwork',lambda row:row['nativeArtwork']['hiddenHome'][0].update(painted=False),'invalid hidden Home'),
            ('hidden root',lambda row:row['view']['surfaces'][0][0].__setitem__(0,False),'does not belong to mounted Home'),
            ('changed during bracket',lambda row:row['nativeArtwork']['hiddenHome'][0].update(fadeClass='lazy-image-fadein-fast'),'paired witness'),
            ('same count with new target',lambda row:change_final_artwork(row,shift_target),'changed from the resource baseline'),
            ('same targets with changed fade',lambda row:change_final_artwork(row,lambda proof:proof['hiddenHome'][0].update(fadeClass='lazy-image-fadein-fast')),'changed from the resource baseline'),
            ('unexplained listener growth',increased,'renderer resources did not return to baseline'),
        ):
            with self.subTest(case=label):
                changed=json.loads(json.dumps(raw));edit(changed['resourceObservations'][-1])
                errors=counts.fault_resource_errors(changed,self.root)
                self.assertEqual(len(errors),1,errors)
                self.assertIn(issue,errors[0])

        skipped=raw['resourceObservations'][1]
        skipped.update(status='unmatched',reason='native artwork transition pending')
        self.assertEqual(counts.fault_resource_errors(raw,self.root),
                         ['skipped artwork checkpoint lacks an unproven native callback'])
        skipped['nativeArtwork']['pending'].append(5525)
        self.assertEqual(counts.fault_resource_errors(raw,self.root),[])

    def test_seed_notification_delta_accounts_for_only_the_exact_document_pair(self):
        registry=self.root/'tools/rig/runtime-registry.json';registry.parent.mkdir(parents=True)
        pin={'file':'44184.fixture.chunk.js','sha256':'a'*64,'line':0,'column':442,'types':['click','keydown']}
        registry.write_text(json.dumps({'seededNotificationSource':pin}),encoding='utf-8')
        empty={key:value for key,value in pin.items() if key!='sha256'}
        empty.update(sourceSha256=pin['sha256'],pending=[])
        active={**empty,'documentBackendNodeId':42,'pending':[{'type':event,'backendNodeId':42} for event in pin['types']]}
        raw=json.loads(json.dumps(seed_observation(1)))
        first,*_,last=raw['resourceObservations']
        for checkpoint,witness in [(first,active),(last,empty)]:
            checkpoint.update(firstNativeNotifications=witness,nativeNotifications=witness)
        for key in ('firstCounts','counts'):first[key]['listeners']=10
        last['delta']['listeners']=-2
        self.assertEqual(counts.fault_resource_errors(raw,self.root),[])

        for label,edit in [
            ('missing endpoint witness',lambda b,f:f.pop('nativeNotifications')),
            ('absent endpoint authority',lambda b,f:[f.pop(key) for key in ('firstNativeNotifications','nativeNotifications')]),
            ('wrong source',lambda b,f:b['nativeNotifications'].update(sourceSha256='b'*64)),
            ('wrong target',lambda b,f:b['nativeNotifications']['pending'][1].update(backendNodeId=43)),
            ('partial pair',lambda b,f:b['firstNativeNotifications']['pending'].pop()),
            ('extra unaccounted listener',lambda b,f:f['counts'].update(listeners=7)),
            ('opposite unaccounted listener pair',lambda b,f:f['counts'].update(listeners=10)),
            ('extra observer',lambda b,f:f['counts'].update(observers=4)),
        ]:
            with self.subTest(case=label):
                changed=json.loads(json.dumps(raw));before,*_,after=changed['resourceObservations']
                edit(before,after)
                after['firstCounts']=after['counts'].copy()
                after['delta']={key:value-before['counts'][key] for key,value in after['counts'].items()}
                self.assertTrue(counts.fault_resource_errors(changed,self.root))

    def test_favorite_row_settlement_keeps_the_original_pre_final_scope_and_actual_reads(self):
        raw=pre_final_observation()
        raw['steps'][-1]['action']='favorite'
        prefinal=raw['resourceObservations'][-2]
        raw['finalObservation']['browserRequestCount']=1
        for sample in (prefinal,raw['resourceObservations'][-1]):
            sample['view']['surfaces']=[[[True,2]],[],[],[],[],[]]
        original={key:prefinal[key] for key in ('document','userId','view')}
        original.update(status='unmatched',reason='native work pending')
        prefinal['favoriteRowSettlement']={'before':original,'requestRange':[0,1],'settledAt':1050}
        url='http://127.0.0.1:8197/Items?userId=actor'
        asset='http://127.0.0.1:8197/web/velvetfin/velvetfin.js'
        raw['requests']=[{'url':url,'method':'GET','status':200,'at':1025,'requestGuid':'guid','nativeRequestId':'native'}]
        raw['nativeFaultRequests']=[{'requestId':'native','method':'GET','url':url,'frameId':'main','loaderId':'loader',
            'initiator':{'type':'script','stack':{'callFrames':[{'functionName':'getJSON','url':asset}],
                'parent':{'callFrames':[{'functionName':'refreshHomeFeed','url':asset},
                                        {'functionName':'applyUserStateNotification','url':asset}]}}}}]
        self.assertEqual(counts.fault_resource_errors(raw,self.root),[])
        interrupted=json.loads(json.dumps(raw));reading=interrupted['resourceObservations'][-2]
        original_reading=reading['favoriteRowSettlement']['before']
        original_reading.update(status='unstable',reason='resource counters or native work changed during sample',
                                counts=reading['counts'].copy(),firstCounts=reading['firstCounts'].copy())
        self.assertEqual(counts.fault_resource_errors(interrupted,self.root),[])
        original_reading['firstCounts']['listeners']+=1
        self.assertTrue(counts.fault_resource_errors(interrupted,self.root))
        for label,change in [
            ('missing prefix',lambda changed:changed['resourceObservations'][-2]['favoriteRowSettlement'].update(requestRange=[1,1])),
            ('outside the checkpoint',lambda changed:changed['requests'][0].update(at=1080)),
            ('changed actor',lambda changed:changed['requests'][0].update(url=url.replace('actor','other'))),
            ('failed read',lambda changed:changed['requests'][0].update(status=503)),
            ('different loader',lambda changed:changed['nativeFaultRequests'][0].update(loaderId='other')),
            ('unrelated action',lambda changed:changed['steps'][-1].update(action='home')),
        ]:
            with self.subTest(case=label):
                changed=json.loads(json.dumps(raw));change(changed)
                self.assertTrue(counts.fault_resource_errors(changed,self.root))

    def test_final_details_favorite_drain_binds_the_prior_raw_bracket_and_exact_timers(self):
        raw=json.loads(json.dumps(seed_observation(126)))
        baseline,_,final=raw['resourceObservations']
        for sample in raw['resourceObservations']:
            url='http://127.0.0.1:8197/web/#/details?id=one'
            sample['document'][2]=sample['view']['url']=url
            sample['view']['surfaces']=[[],[],[],[],[],[[True,1]]]
        raw['finalObservation']['snapshot']['url']=url
        raw['finalObservation']['at']=1000
        raw['requests']=[]
        registry=self.root/'tools/rig/runtime-registry.json'
        registry.parent.mkdir(parents=True)
        pin=next(row for row in json.loads((ROOT/'tools/rig/runtime-registry.json').read_bytes())['seededTimerSources']
                 if row['delayMs']==10000)
        registry.write_text(json.dumps({'seededTimerSources':[pin]}),encoding='utf-8')
        timers=[{'id':identifier,'scriptUrl':'http://127.0.0.1:8197/web/'+pin['file'],
                 'line':pin['line'],'column':pin['column'],'delayMs':pin['delayMs'],'sourceSha256':pin['sha256']}
                for identifier in (11,12,13,14)]
        baseline.update(nativeTimeouts=timers,firstNativeTimeouts=timers)
        baseline['firstCounts']['timeouts']=baseline['counts']['timeouts']=6
        original=json.loads(json.dumps(baseline))
        original.pop('phase');original.pop('baseline')
        original['firstCounts']=original['counts']={'listeners':47,'observers':8,'timeouts':6,'intervals':1}
        final.update(nativeTimeouts=[],firstNativeTimeouts=[])
        final['delta']['timeouts']=-4
        final['nativeFavoriteSettlement']={'before':original,'startedAt':1010,'timersClearedAt':1510,
                                           'sampleFinishedAt':1560,'requestCount':0}
        self.assertEqual(counts.fault_resource_errors(raw,self.root),[])
        for label,change in [
            ('changed prior timer',lambda receipt:receipt['before']['nativeTimeouts'][0].update(id=20)),
            ('foreign document',lambda receipt:receipt['before']['document'].__setitem__(1,'other')),
            ('missing original increase',lambda receipt:receipt['before']['counts'].update(observers=3)),
            ('outside the final boundary',lambda receipt:receipt.update(startedAt=990)),
            ('deadline exceeded',lambda receipt:receipt.update(timersClearedAt=11200,sampleFinishedAt=11250)),
            ('intervening request',lambda receipt:receipt.update(requestCount=1)),
        ]:
            with self.subTest(case=label):
                changed=json.loads(json.dumps(raw))
                change(changed['resourceObservations'][-1]['nativeFavoriteSettlement'])
                self.assertTrue(counts.fault_resource_errors(changed,self.root))

    def test_seed_timeout_delta_requires_both_stable_samples_and_exact_native_timer_pins(self):
        test=self.seed();trace_path=self.root/'seed-1.json'
        registry=self.root/'tools/rig/runtime-registry.json';registry.parent.mkdir(parents=True)
        pin={'file':'65126.fixture.chunk.js','line':0,'column':22,'delayMs':10000,'sha256':'a'*64}
        second_pin={**pin,'column':23}
        registry.write_text(json.dumps({'seededTimerSources':[pin,second_pin]}),encoding='utf-8')
        source='http://127.0.0.1:8197/jellyfin/web/'+pin['file']
        prior={'id':1,'scriptUrl':source,'sourceSha256':pin['sha256'],'delayMs':10000,'line':0,'column':22}
        next_timer={**prior,'id':2}

        def observation(delta):
            raw=json.loads(json.dumps(seed_observation(1)))
            samples=raw['resourceObservations']
            for sample in samples:
                sample['view']['url']=sample['document'][2]='http://127.0.0.1:8197/jellyfin/web/#/home'
            raw['finalObservation']['snapshot']['url']=samples[-1]['view']['url']
            before,after=samples[0],samples[-1]
            before['firstNativeTimeouts']=before['nativeTimeouts']=[prior] if delta==1 else [prior,next_timer]
            after['firstNativeTimeouts']=after['nativeTimeouts']=[prior,next_timer] if delta==1 else [prior]
            after['firstCounts']['timeouts']+=delta
            after['counts']['timeouts']+=delta
            after['delta']['timeouts']=delta
            return json.loads(json.dumps(raw))

        def replay(raw):
            trace_path.write_text(json.dumps(raw),encoding='utf-8')
            test['trace']['sha256']=sha256(trace_path)
            result,errors=counts.fault_counts(self.root,{'tests':[test]},1)
            return result['fault_conditions'],errors

        for signed in (1,-1):
            with self.subTest(delta=signed):
                self.assertEqual(replay(observation(signed)),(1,[]))

        cache_pin={'file':'node_modules.@tanstack.query-core.bundle.js','line':1,'column':98447,'delayMs':86400000,
                   'callers':[[1,98350],[1,99294],[1,90521]],'sha256':'b'*64}
        registry.write_text(json.dumps({'seededTimerSources':[pin,second_pin,cache_pin]}),encoding='utf-8')
        cache_timer={**next_timer,**{key:cache_pin[key] for key in ('line','column','delayMs','callers')},
                     'scriptUrl':source.replace(pin['file'],cache_pin['file'].replace('@','%40')),'sourceSha256':cache_pin['sha256']}
        raw=observation(-1)
        for key in ('firstNativeTimeouts','nativeTimeouts'):
            raw['resourceObservations'][0][key][1]=cache_timer
        self.assertEqual(replay(raw),(1,[]))
        for label,value in [('wrong caller',[[1,98350],[1,99294],[1,87215]]),('incomplete stack',[[1,90521]])]:
            with self.subTest(case=label):
                changed=json.loads(json.dumps(raw))
                for key in ('firstNativeTimeouts','nativeTimeouts'):
                    changed['resourceObservations'][0][key][1]['callers']=value
                self.assertEqual(replay(changed)[0],0)
        registry.write_text(json.dumps({'seededTimerSources':[pin,second_pin]}),encoding='utf-8')

        def changed_registered_timer(after,field,value):
            for key in ('firstNativeTimeouts','nativeTimeouts'):
                after[key][0][field]=value

        def counter_delta(after,name,value):
            for key in ('firstCounts','counts','delta'):
                after[key][name]+=value

        for label,change in (
            ('missing bracket',lambda after:after.pop('firstNativeTimeouts')),
            ('changed registration during sample',lambda after:after['firstNativeTimeouts'][0].update(id=3)),
            ('bool equals a numeric ID',lambda after:after['firstNativeTimeouts'][0].update(id=True)),
            ('duplicate active ID',lambda after:changed_registered_timer(after,'id',2)),
            ('same active ID at another valid site',lambda after:changed_registered_timer(after,'column',23)),
            ('unknown offsets',lambda after:changed_registered_timer(after,'column',29)),
            ('different source hash',lambda after:changed_registered_timer(after,'sourceSha256','b'*64)),
            ('same site but different delay',lambda after:changed_registered_timer(after,'delayMs',9999)),
            ('Velvetfin timer',lambda after:changed_registered_timer(after,'scriptUrl','http://127.0.0.1:8197/jellyfin/web/velvetfin/velvetfin.js')),
            ('different origin',lambda after:changed_registered_timer(after,'scriptUrl',source.replace(':8197',':8198'))),
            ('different Base URL',lambda after:changed_registered_timer(after,'scriptUrl',source.replace('/jellyfin',''))),
            ('script with a query',lambda after:changed_registered_timer(after,'scriptUrl',source+'?cache=1')),
            ('extra timer property',lambda after:changed_registered_timer(after,'kind','interval')),
            ('more proven timers than counted',lambda after:counter_delta(after,'timeouts',-30)),
            ('remaining unattributed timeout',lambda after:counter_delta(after,'timeouts',1)),
            ('unexplained listener',lambda after:counter_delta(after,'listeners',1)),
            ('unexplained observer',lambda after:counter_delta(after,'observers',1)),
            ('unexplained interval',lambda after:counter_delta(after,'intervals',1)),
        ):
            with self.subTest(case=label):
                raw=observation(1);change(raw['resourceObservations'][-1])
                count,errors=replay(raw)
                self.assertEqual(count,0)
                self.assertTrue(errors)

        registry.write_text(json.dumps({'seededTimerSources':[pin,{**second_pin,'line':True}]}),encoding='utf-8')
        count,errors=replay(observation(1))
        self.assertEqual(count,0)
        self.assertIn('native timeout source location or SHA-256 is invalid',errors[0])
    def test_control_counts_require_named_failures_in_the_hashed_log(self):
        path = self.root/'control.log'
        manifest = self.root/'tools/controls/server/fixture.json'
        manifest.parent.mkdir(parents=True)
        manifest.write_text(json.dumps({'id':'fixture','file':'x','before':'a','after':'b','suite':'server'}), encoding='utf-8')
        failure = 'FAIL expected behavior\n'
        with mock.patch.object(counts,'expected_control_ids',return_value={'fixture'}):
            for label, status, log, caught in (
                ('fixed run', 0, 'PASS expected behavior\nALL PASS\n', 0),
                ('different named failure', 1, 'FAIL unrelated behavior\n1 FAILURES\n', 0),
                ('early failure followed by an abort', 3221226505,
                 failure+'Unhandled exception. System.InvalidOperationException: runner aborted\n', 0),
                ('early failure without completion', 1, failure, 0),
                ('duplicate completion', 1, failure+'1 FAILURES\n1 FAILURES\n', 0),
                ('incorrect failure count', 1, failure+'2 FAILURES\n', 0),
                ('contradictory completions', 1, failure+'ALL PASS\n1 FAILURES\n', 0),
                ('completion followed by an abort', 1,
                 failure+'1 FAILURES\nUnhandled exception. System.InvalidOperationException: runner aborted\n', 0),
                ('completed named failure', 1, 'PASS unaffected check\n'+failure+'1 FAILURES\n', 1),
                ('completed repeated named failure', 1, failure+failure+'2 FAILURES\n', 1),
            ):
                with self.subTest(label=label):
                    path.write_text(log, encoding='utf-8')
                    test = {'control':'fixture','passed':True,'caught_by':['expected behavior'],'log':'control.log',
                            'logSha256':sha256(path),'exit_code':status,'error':''}
                    derived, errors = counts.control_counts(self.root, {'tests':[test],'controls_caught':1,'controls_total':1})
                    self.assertEqual(derived['controls_caught'], caught)
                    self.assertEqual(bool(errors), caught == 0)

    def test_xunit_server_control_replays_only_exact_assertions_from_raw_trx(self):
        method = 'Velvetfin.Tests.ControlFixtureTests.RequiresNativeContent'
        display_name = 'native content is available'
        error_message = 'Assert.Contains() Failure: Sub-string not found'
        stack = f'<StackTrace>   at {method}()</StackTrace>'
        result = (
            '<UnitTestResult executionId="55555555-5555-5555-5555-555555555555"'
            ' testId="56789abc-abcd-4321-ffff-987654321234"'
            f' testName="{display_name}" outcome="Failed">'
            f'<Output><ErrorInfo><Message>{error_message}</Message>{stack}</ErrorInfo></Output>'
            '</UnitTestResult>'
        )
        definition = (
            f'<UnitTest name="{display_name}" id="56789abc-abcd-4321-ffff-987654321234">'
            '<Execution id="55555555-5555-5555-5555-555555555555"/>'
            '<TestMethod codeBase="Velvetfin.Tests.dll" adapterTypeName="executor://xunit/VsTestRunner2/netcoreapp"'
            ' className="Velvetfin.Tests.ControlFixtureTests" name="RequiresNativeContent"/>'
            '</UnitTest>'
        )
        raw = (
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010">'
            f'<Results>{result}</Results><TestDefinitions>{definition}</TestDefinitions>'
            '<ResultSummary outcome="Failed">'
            '<Counters total="1" executed="1" passed="0" failed="1" error="0" timeout="0"'
            ' aborted="0" inconclusive="0" passedButRunAborted="0" notRunnable="0"'
            ' notExecuted="0" disconnected="0" warning="0" completed="0" inProgress="0" pending="0"/>'
            '</ResultSummary></TestRun>\n'
        )
        path = self.root/'xunit-control.log'
        manifest = self.root/'tools/controls/server/fixture.json'
        manifest.parent.mkdir(parents=True)
        manifest.write_text(json.dumps({
            'id':'fixture','file':'x','before':'a','after':'b','suite':'server','xunit_test':method,
        }), encoding='utf-8')
        duplicate_results = raw.replace(result, result+result).replace(
            'total="1" executed="1" passed="0" failed="1"', 'total="2" executed="2" passed="0" failed="2"')
        passed_result = result[:result.index('<Output>')].replace('outcome="Failed"', 'outcome="Passed"') + '</UnitTestResult>'
        passed = raw.replace(result, passed_result)
        passed = passed.replace('ResultSummary outcome="Failed"', 'ResultSummary outcome="Completed"')
        passed = passed.replace('passed="0" failed="1"', 'passed="1" failed="0"')

        with mock.patch.object(counts, 'expected_control_ids', return_value={'fixture'}):
            for label, status, log, name, caught in (
                ('completed exact assertion', 1, raw, display_name, 1),
                ('harness output instead of TRX', 1, f'FAIL {display_name}\n1 FAILURES\n', display_name, 0),
                ('no report', 1, '', display_name, 0),
                ('abnormal exit', 3221226505, raw, display_name, 0),
                ('failed row with successful exit', 0, raw, display_name, 0),
                ('passed row with unsuccessful exit', 1, passed, display_name, 0),
                ('setup exception', 1, raw.replace(error_message, 'System.IO.FileNotFoundException : Fixture unavailable'), display_name, 0),
                ('assertion message without stack', 1, raw.replace(stack, ''), display_name, 0),
                ('mismatched method', 1, raw.replace('name="RequiresNativeContent"', 'name="UnrelatedMethod"'), display_name, 0),
                ('mismatched claimed name', 1, raw, 'another assertion', 0),
                ('aborted run', 1, raw.replace('ResultSummary outcome="Failed"', 'ResultSummary outcome="Aborted"'), display_name, 0),
                ('aborted counter', 1, raw.replace('aborted="0"', 'aborted="1"'), display_name, 0),
                ('incomplete counters', 1, raw.replace('executed="1"', 'executed="0"'), display_name, 0),
                ('duplicate result rows', 1, duplicate_results, display_name, 0),
            ):
                with self.subTest(label=label):
                    path.write_text(log, encoding='utf-8', newline='')
                    test = {'control':'fixture','passed':True,'caught_by':[name],'log':path.name,
                            'logSha256':sha256(path),'exit_code':status,'error':''}
                    derived, errors = counts.control_counts(self.root, {'tests':[test],'controls_caught':1,'controls_total':1})
                    self.assertEqual(derived['controls_caught'], caught)
                    self.assertEqual(bool(errors), caught == 0)

    def test_control_denominator_includes_all_part_a_and_new_stored_data_patches(self):
        expected=counts.expected_control_ids(ROOT)
        self.assertTrue(counts.PART_A<=expected);self.assertEqual(len(counts.PART_A),53)
        self.assertFalse({'1.1','1.2','1.3','1.5','1.6','1.7','B5.downloaded-image'} & expected)
        self.assertTrue({'1.4','1.10','VF-0471'}<=expected)
        self.assertTrue({'B5.preferences-current','B5.logo-state','B5.current-XML'}<=expected)
        self.assertNotIn('B5.preferences-legacy',expected)
        self.assertTrue({'M4.single-home-root','M4.settings-recovery','M4.account-ownership'}<=expected)
        self.assertTrue({'M4.single-home-root','M4.settings-recovery','M4.account-ownership'}<=counts.expected_control_ids(self.root))

    def test_only_exact_retired_manifest_paths_and_ids_are_excluded(self):
        controls=self.root/'tools/controls/server';controls.mkdir(parents=True)
        def put(name,identifier):
            (controls/name).write_text(json.dumps({'id':identifier,'file':'x','before':'a','after':'b','suite':'server'}),encoding='utf-8')
        put('1.1.json','1.1');put('1.7.json','1.7');put('active.json','current-other')
        expected=counts.expected_control_ids(self.root)
        self.assertTrue(counts.PART_A<=expected);self.assertIn('current-other',expected)
        self.assertFalse({'1.1','1.7'} & expected)
        put('other.json','1.1')
        self.assertIn('1.1',counts.expected_control_ids(self.root),'a different path is not silently excluded')
        put('1.7.json','other-current')
        self.assertIn('other-current',counts.expected_control_ids(self.root),'a changed ID at a retired path remains required')

    def test_retired_receipt_rows_cannot_inflate_active_control_counts(self):
        required={'M4.single-home-root','M4.settings-recovery','M4.account-ownership'}
        path=self.root/'control.log';path.write_text('FAIL caught assertion\n1 FAILURES\n',encoding='utf-8')
        tests=[{'control':identifier,'passed':True,'caught_by':['caught assertion'],
                'log':'control.log','logSha256':sha256(path),'exit_code':1,'error':''} for identifier in sorted(required)]
        with mock.patch.object(counts,'PART_A',set()):
            current={'tests':tests,'controls_caught':3,'controls_total':3}
            result,errors=counts.control_counts(self.root,current)
            self.assertEqual(errors,[]);self.assertEqual(result['controls_caught'],3)
            for identifier in ('1.1', '1.2', 'B5.downloaded-image'):
                with self.subTest(control=identifier):
                    forged={'tests':tests+[{'control':identifier,'passed':True,'caught_by':['caught assertion'],
                                            'log':'control.log','logSha256':sha256(path),'exit_code':1,'error':''}],
                            'controls_caught':4,'controls_total':4}
                    result,errors=counts.control_counts(self.root,forged)
                    self.assertEqual(result['controls_total'],3);self.assertEqual(result['controls_caught'],3)
                    self.assertTrue(any('Unknown known-broken control: '+identifier in error for error in errors))
                    self.assertTrue(any('denominator' in error for error in errors))


if __name__=='__main__':
    inputs=[Path(__file__),ROOT/'tools/release_counts.py',ROOT/'tools/journey_evidence.py',ROOT/'tools/availability_evidence.py',ROOT/'tools/websocket_evidence.py',ROOT/'tools/test_websocket_evidence.py',ROOT/'tools/test_availability_evidence.py',ROOT/'tools/test_journey_evidence.py',ROOT/'tools/server_log_evidence.py',ROOT/'tools/test_server_log_evidence.py',ROOT/'tools/rig/server_log.py',ROOT/'tools/provider_evidence.py',ROOT/'tools/rig/offline_providers.py',ROOT/'tools/fixtures/jellyfin/library-provider-options-12.2.json',ROOT/'plugin/tools/rig/e2e/native-warning-allowlist.json',ROOT/'tools/rig/runtime-registry.json',ROOT/'tools/test_result_receipt.py']
    before={path.relative_to(ROOT).as_posix():sha256(path) for path in inputs}
    suite=unittest.TestSuite(unittest.defaultTestLoader.loadTestsFromTestCase(case) for case in [Counts,JourneyEvidence,AvailabilityEvidence,WebsocketEvidence,ServerLogEvidence])
    result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(suite)
    changed=[relative for relative,wanted in before.items() if not (ROOT/relative).is_file() or sha256(ROOT/relative)!=wanted]
    write_receipt(ROOT/'.test-results/release-counts-verification.json',{'passed':result.wasSuccessful() and not changed,'changedInputs':changed,'tests':result.records,'hashes':before})
    raise SystemExit(0 if result.wasSuccessful() and not changed else 1)
