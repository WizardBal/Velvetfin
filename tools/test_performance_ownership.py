"""Native-event validator unit boundaries; no performance or native server runs."""
from copy import deepcopy
import json,subprocess,tempfile,unittest
from pathlib import Path
import base64
from perf import ownership_evidence as evidence
from release_evidence import ROOT,capture_inputs,write_receipt
from test_result_receipt import ReceiptResult
from test_server_log_evidence import write_log_proof

BASE='http://127.0.0.1:8197/jellyfin/'
NATIVE=BASE+'web/main.js'
PLUGIN=BASE+'web/velvetfin/velvetfin.js'
SCRIPT=b'unit-only native script source'


def mobile_scroll_samples(directory, write):
    """Build distinct synthetic CDP captures for archive-verifier tests."""
    samples = []
    for cpu in (1, 4, 6):
        start = 123_000_000 + cpu * 10_000_000
        events = [{'name': 'PipelineReporter', 'ph': 'b', 'pid': 11, 'ts': start + 50_000 + index * 250_000,
                   'args': {'frame_reporter': {
            'scroll_state': 'SCROLL_COMPOSITOR_THREAD', 'state': 'STATE_DROPPED' if index == 0 else 'STATE_PRESENTED_ALL',
            'affects_smoothness': index == 0, 'frame_source': 1, 'frame_sequence': 100 * cpu + index, 'layer_tree_host_id': 2}}}
            for index in range(20)]
        events.extend({'name': 'InputLatency::' + name, 'ph': 'b', 'pid': 12, 'ts': start + offset}
                      for name, offset in [('TouchStart', 0), ('TouchMove', 2_500_000), ('TouchEnd', 5_010_000)])
        path = directory / f'mobile-scroll-{cpu}x.json'
        trace = write(path, {'traceEvents': events})
        samples.append({'profile': 'mobile Chromium', 'cpu': cpu, 'durationMs': 5010, 'distance': 1800,
                        'viewport': {'width': 412, 'height': 915, 'y': 0, 'dpr': 2.625, 'touch': True},
                        'frames': {'expected': 20, 'presented': 19, 'dropped': 1}, 'droppedPercent': 5,
                        'passed': True, 'trace': {'file': path.name, 'sha256': trace['sha256'], 'bytes': path.stat().st_size}})
    return samples


class Ownership(unittest.TestCase):
    def test_mobile_scroll_replays_frames_and_rejects_missing_or_replaced_proof(self):
        self.sample()
        traces = self.directory / 'journeys'
        samples = mobile_scroll_samples(traces, self.write)
        summary = {**self.summary, 'tier': {'tier': 'large'}, 'runtimeVersion': '12.2'}
        summary_ref = self.write(self.directory / 'run-summary.json', summary)

        def validate(rows, reference=summary_ref):
            raw = self.write(traces / 'performance-receipt.json', {'mobileScroll': rows})
            proof = {'mobileScrollEvidence': {'raw': raw, 'summary': reference}, 'consumed_inputs': self.inputs}
            return evidence.mobile_scroll_errors(self.root, proof, self.identity)

        self.assertEqual(validate(samples), [])
        self.assertRegex(' '.join(validate(samples[:2])), '1x, 4x and 6x')
        changed = deepcopy(samples)
        changed[0].update(frames={'expected': 20, 'presented': 20, 'dropped': 0}, droppedPercent=0)
        self.assertRegex(' '.join(validate(changed)), 'does not match the retained trace')
        over_budget = deepcopy(samples)
        for row in reversed(over_budget[:2]):
            path = traces / row['trace']['file']
            contents = json.loads(path.read_bytes())
            contents['traceEvents'][1]['args']['frame_reporter'].update(state='STATE_DROPPED', affects_smoothness=True)
            ref = self.write(path, contents)
            row['trace'].update(sha256=ref['sha256'], bytes=path.stat().st_size)
            row.update(frames={'expected': 20, 'presented': 18, 'dropped': 2}, droppedPercent=10)
            if row['cpu'] == 4:
                self.assertEqual(validate(over_budget), [])
        self.assertRegex(' '.join(validate(over_budget)), 'drops 10.00% of frames, limit 5%')
        wrong = self.write(self.directory / 'run-summary.json', {**summary, 'pluginZipSha256': 'f' * 64})
        self.assertRegex(' '.join(validate(samples, wrong)), 'exact ZIP differs')

    def test_mobile_scroll_requires_native_touch_timing_for_the_counted_frames(self):
        self.sample()
        traces = self.directory / 'journeys'
        samples = mobile_scroll_samples(traces, self.write)
        summary = self.write(self.directory / 'run-summary.json',
                             {**self.summary, 'tier': {'tier': 'large'}, 'runtimeVersion': '12.2'})
        path = traces / samples[0]['trace']['file']
        original = json.loads(path.read_bytes())

        def validate(contents):
            rows = deepcopy(samples)
            bound = self.write(path, contents)
            rows[0]['trace'].update(sha256=bound['sha256'], bytes=path.stat().st_size)
            raw = self.write(traces / 'performance-receipt.json', {'mobileScroll': rows})
            proof = {'mobileScrollEvidence': {'raw': raw, 'summary': summary}, 'consumed_inputs': self.inputs}
            return ' '.join(evidence.mobile_scroll_errors(self.root, proof, self.identity))

        self.assertEqual(validate(original), '')
        events = original['traceEvents']
        self.assertRegex(validate({'traceEvents': events[:-3]}), 'native touch')
        self.assertRegex(validate({'traceEvents': events[:-1]}), 'native touch')
        shortened = deepcopy(original)
        first_touch, move, release = shortened['traceEvents'][-3:]
        move['ts'] = first_touch['ts'] + 100_000
        release['ts'] = first_touch['ts'] + 200_000
        self.assertRegex(validate(shortened), 'native touch duration')
        unrelated = deepcopy(original)
        for frame in unrelated['traceEvents'][:-3]:
            frame['ts'] += 6_000_000
        self.assertRegex(validate(unrelated), 'outside the native touch window')

    def test_missing_instrumentation_contract_and_required_native_sampling_cannot_pass_cached_numbers(self):
        for edit in [lambda r:r['raw']['metrics'].pop('instrumentation',None),lambda r:r['raw'].pop('native',None)]:
            record=self.sample();edit(record);self.assertTrue(self.errors(record))
    def test_full_and_lean_modes_use_the_same_strict_absolute_measurements_and_owned_ledger(self):
        record=self.sample();self.assertEqual(self.errors(record),[]);before=deepcopy(record['measurement']);self.instrumentation(record,lean=True);self.measure(record);self.assertEqual(self.errors(record),[]);self.assertEqual(record['measurement'],before);self.assertEqual([record['raw']['counts'][name] for name in ['timeouts','intervals','observers']],[None,None,None])
    def test_mode_schema_bool_flags_and_exact_unavailable_reasons_cannot_be_spoofed(self):
        original=self.sample()
        changes=[lambda r:r['raw']['metrics']['instrumentation'].update(schema='unknown'),lambda r:r['raw']['metrics']['instrumentation']['settings'].update(captureJsTraffic='false'),lambda r:r['raw']['metrics']['instrumentation']['settings'].update(extra=True),lambda r:r['raw']['metrics']['instrumentation']['settings'].update(longRunTelemetry=True),lambda r:r['raw']['metrics']['capabilities'].update(jsTraffic=False),lambda r:r['raw']['metrics'].update(captureJsInitiatorStacks=True),lambda r:r['raw']['metrics']['unavailable'].append('JS traffic bookkeeping disabled by explicit instrumentation configuration'),lambda r:r['raw']['metrics']['unavailable'].append('longtask: native observe failed'),lambda r:r['raw']['metrics']['unavailable'].append('layout-shift: native observe failed'),lambda r:r['raw']['metrics']['capabilities'].update(longTasks=False),lambda r:r['raw']['metrics']['capabilities'].update(layoutShift=False)]
        for change in changes:
            record=deepcopy(original);change(record);self.assertTrue(self.errors(record),str(change))
        self.instrumentation(original,lean=True);self.measure(original);self.assertEqual(self.errors(original),[])
        for change in [lambda r:r['raw']['counts'].update(timeouts=0),lambda r:r['raw']['counts'].pop('observers'),lambda r:r['raw']['metrics']['unavailable'].append('unknown native failure'),lambda r:r['raw']['metrics']['unavailable'].pop(),lambda r:r['raw']['metrics']['instrumentation']['settings'].update(captureJsStacks=True)]:
            record=deepcopy(original);change(record);self.assertTrue(self.errors(record),str(change))
    def test_required_native_heap_dom_and_listener_sampling_rejects_positive_flags_with_missing_or_changed_results(self):
        original=self.sample()
        for change in [lambda r:r['raw']['native']['capabilities'].update(cdp=False),lambda r:r['raw']['native']['capabilities'].update(heap=False),lambda r:r['raw']['native']['capabilities'].update(dom=False),lambda r:r['raw']['native']['capabilities'].update(listeners=False),lambda r:r['raw']['native'].update(heap=None),lambda r:r['raw']['native']['heap'].update(usedSize=0),lambda r:r['raw']['native']['heap'].update(totalSize=1),lambda r:r['raw']['native']['dom'].update(nodes=None),lambda r:r['raw']['native']['dom'].update(jsEventListeners=-1),lambda r:r['raw']['native']['unavailable'].append('Memory.getDOMCounters failed'),lambda r:r['raw']['counts'].update(heap=0),lambda r:r['raw']['counts'].update(heapMethod='performance.memory.usedJSHeapSize'),lambda r:r['raw']['counts'].update(nativeDomNodes=0),lambda r:r['raw']['counts'].update(jsEventListeners=0),lambda r:r['raw']['counts'].update(timeouts=None)]:
            record=deepcopy(original);change(record);self.assertTrue(self.errors(record),str(change))
    def test_exact_frozen_creator_source_settings_and_actual_native_script_context_are_all_required(self):
        original=self.sample()
        edits=[lambda r:r['ownershipInputs'].update(trustedInstrumentationSources=[]),lambda r:r['ownershipInputs']['trustedInstrumentationSources'].append(deepcopy(r['ownershipInputs']['trustedInstrumentationSources'][0])),lambda r:r['ownershipInputs']['trustedInstrumentationSources'][0].pop('creator'),lambda r:r['ownershipInputs']['trustedInstrumentationSources'][0]['creator'].update(path=str(ROOT/'plugin/tools/rig/e2e/metrics.js')),lambda r:r['ownershipInputs']['trustedInstrumentationSources'][0]['creator'].update(path=str(self.root/'unfrozen/metrics.js')),lambda r:r['ownershipInputs']['trustedInstrumentationSources'][0]['creator'].update(sha256='0'*64),lambda r:r['ownershipInputs']['trustedInstrumentationSources'][0]['settings'].update(captureJsTraffic=False),lambda r:r['ownershipInputs']['trustedInstrumentationSources'][0].update(source='untrusted receipt JS'),lambda r:r['ownershipInputs']['trustedInstrumentationSources'][0].update(installSource='untrusted receipt JS'),lambda r:r['network']['scriptHashes'][-1].update(sha256='f'*64),lambda r:r['network']['scriptHashes'][-1].update(targetId='foreign-target'),lambda r:r['network']['scriptHashes'][-1]['context'].update(frameId='foreign-frame'),lambda r:r['network']['scriptHashes'][-1]['context'].update(isDefault=False),lambda r:r['network']['scriptHashes'][-1].update(hashMethod='asserted hash'),lambda r:r['network']['scriptHashes'].append(deepcopy(r['network']['scriptHashes'][-1]))]
        for edit in edits:
            record=deepcopy(original);edit(record);self.assertTrue(self.errors(record),str(edit))
        record=deepcopy(original);record['network']['scriptHashes'].append({**deepcopy(record['network']['scriptHashes'][-1]),'url':NATIVE});self.assertTrue(self.errors(record))
    def test_creator_boundaries_and_byte_hash_are_independently_checked_without_executing_artifact_javascript(self):
        original=self.sample();before=self.creator.read_bytes();relative=self.creator.relative_to(self.root).as_posix()
        for suffix in [b'\n// function instrument(options={}){\n',b'\nasync function snapshot(page){\n']:
            self.creator.write_bytes(before+suffix);digest=evidence.sha(self.creator.read_bytes());self.inputs[relative]=digest;record=deepcopy(original);record['ownershipInputs']['trustedInstrumentationSources'][0]['creator']['sha256']=digest;self.assertTrue(self.errors(record))
        marker=self.root/'MUST-NOT-EXECUTE.txt';payload="\nrequire('node:fs').writeFileSync("+json.dumps(str(marker))+",'unexpected artifact execution');\n";self.creator.write_bytes(before+payload.encode());digest=evidence.sha(self.creator.read_bytes());self.inputs[relative]=digest;record=deepcopy(original);record['ownershipInputs']['trustedInstrumentationSources'][0]['creator']['sha256']=digest;self.errors(record);self.assertFalse(marker.exists(),'Independent validation must never eval or require receipt-selected JS')
        self.creator.write_bytes(before);self.inputs[relative]=evidence.sha(before);self.assertEqual(self.errors(original),[]);self.creator.write_bytes(before+b'\n// unbound bytes\n');self.assertTrue(self.errors(original))
    def test_frozen_creator_crlf_bytes_reconstruct_the_actual_node_function_without_newline_conversion(self):
        record=self.sample();raw=self.creator.read_bytes().replace(b'\r\n',b'\n').replace(b'\n',b'\r\n');self.creator.write_bytes(raw);self.inputs[self.creator.relative_to(self.root).as_posix()]=evidence.sha(raw);self.creator_proofs.clear();self.instrumentation(record,lean=True);self.measure(record);self.assertEqual(self.errors(record),[])
    def test_other_document_started_after_navigation_cannot_be_omitted_by_positive_scope_flags(self):
        record=self.sample();other=self.request('child',10.5,20,loaderId='unproven-child-loader',frameId='child-frame');record['network']['allCaptured']['requests'].append(other);self.measure(record)
        self.assertTrue(self.errors(record),'A different post-navigation loader needs actual current/older document scope proof')
        other['timestamp']=9;other['wallTime']=999;other['responseTimestamp']=9.1;other['finishedTimestamp']=9.2;other['endTimestamp']=9.2;self.measure(record);self.assertEqual(self.errors(record),[])
    def async_sample(self):
        record=self.sample();identity={'id':'native-parent','debuggerId':'unit-debugger'};trace={'callFrames':[{'scriptId':'native','url':NATIVE}]};network=record['network']
        for rows in [network['allCaptured']['requests'],network['coldDocument']['requests']]:rows[1]['initiator']['stack']['parentId']=deepcopy(identity)
        command={'targetId':'page','debuggerId':'unit-debugger','stackTraceId':deepcopy(identity),'method':'Debugger.getStackTrace','params':{'stackTraceId':deepcopy(identity)},'observedAt':1001001,'completedAt':1001002,'response':{'stackTrace':deepcopy(trace)}}
        network['asyncStackCapture']={'schema':'native-cdp-async-stacks/v2','method':'post-snapshot native Debugger.getStackTrace; no HTTP refetch','targetId':'page','debuggerId':'unit-debugger','debuggerHandshake':{'targetId':'page','method':'Debugger.enable','params':{},'response':{'debuggerId':'unit-debugger'},'startedAt':1001000,'observedAt':1001000,'completedAt':1001001},'maxDepth':32,'maxParents':4096,'startedAt':1001000,'finishedAt':1001003,'commands':[command],'errors':[],'limitReached':False}
        network['asyncStackTraces']=[{'targetId':'page','debuggerId':'unit-debugger','stackTraceId':deepcopy(identity),'stackTrace':deepcopy(trace),'commandIndex':0}]
        return record
    def test_async_parent_exemptions_require_independently_replayed_exact_native_protocol_replies(self):
        original=self.async_sample();self.measure(original);self.assertEqual(self.errors(original),[]);self.assertEqual(original['workBudget']['ledger'][1]['class'],'native-proven')
        changes=[lambda n:n.pop('asyncStackCapture'),lambda n:n['asyncStackCapture']['commands'][0].update(targetId='foreign'),lambda n:n['asyncStackCapture'].update(debuggerId='foreign'),lambda n:n['asyncStackCapture']['commands'][0].update(method='Runtime.evaluate'),lambda n:n['asyncStackCapture']['commands'][0]['params']['stackTraceId'].update(id='other'),lambda n:n['asyncStackTraces'][0]['stackTrace']['callFrames'][0].update(scriptId='plugin'),lambda n:n['asyncStackCapture'].update(startedAt=999999),lambda n:n['asyncStackCapture']['commands'][0].update(completedAt=1000999),lambda n:n['asyncStackCapture']['commands'][0].update(error='expired'),lambda n:n['asyncStackCapture']['commands'].append(deepcopy(n['asyncStackCapture']['commands'][0])),lambda n:n['asyncStackTraces'].append(deepcopy(n['asyncStackTraces'][0]))]
        for change in changes:
            with self.subTest(change=change):
                record=deepcopy(original);change(record['network']);self.assertTrue(self.errors(record),'Positive cached ledger must not hide tampered raw parent replies')
                ledger,_,_=evidence.derive(record,BASE,self.profile,[]);self.assertEqual(ledger[1]['class'],'ambiguous')
    def test_pre_reload_warmup_is_required_and_geometry_clocks_pending_events_are_reconstructed(self):
        original=self.sample();self.measure(original);self.assertEqual(self.errors(original),[])
        changes=[lambda r:r.pop('warmup'),lambda r:r['warmup'].update(quietMs=499),lambda r:r['warmup'].update(armedAt=1000001),lambda r:r['warmup']['observations'][-1]['native']['hero']['rect'].update(width=0),lambda r:r['warmup']['observations'][5]['native'].update(timeOrigin=997001),lambda r:r['warmup']['armNetwork'].update(sequence=3),lambda r:r['warmup']['observations'][4]['network'].update(requestCount=0),lambda r:r['warmup']['requests'][0].update(endSequence=None),lambda r:r['warmup']['observations'][-1]['network']['pending'].append({'targetId':'page','requestId':'warmup-doc','hop':0}),lambda r:r['warmup'].update(quietStartedAt=998201)]
        for change in changes:
            with self.subTest(change=change):
                record=deepcopy(original);change(record);self.assertTrue(self.errors(record))
    def test_invalid_early_query_requires_empty_completion_and_fresh_continuous_quiet_suffix(self):
        record=self.sample();proof=record['warmup'];proof['observations'][0]['resourceQuery']['nodeBeforeEpochMs']-=10
        last=deepcopy(proof['observations'][-1]);at=998750;last['at']=at;last['network']['observedAt']=at;last['native']['sampleTime']=at-997000;q=last['resourceQuery'];q.update(nodeBeforeEpochMs=at,nodeAfterEpochMs=at,wallBefore=at,wallAfter=at,startedAt=at,completedAt=at);q['response']['sampleTime']=last['native']['sampleTime'];q['frame'].update(startedAt=at-1,completedAt=at-1);q['frameAfter'].update(startedAt=at,completedAt=at);proof['observations'].append(last)
        proof.update(quietStartedAt=998250,finishedAt=at,armedAt=at+1);proof['armNetwork']['observedAt']=at+1
        self.measure(record);self.assertEqual(self.errors(record),[])
        for change in [lambda r:r['warmup']['observations'][0]['completions'].append({'key':['page','forged',0]}),lambda r:r['warmup']['observations'][-1]['resourceQuery'].update(nodeBeforeEpochMs=0),lambda r:r['warmup']['observations'][-1]['native']['row'].update(visible=False),lambda r:r['warmup']['armNetwork'].update(sequence=3)]:
            bad=deepcopy(record);change(bad);self.assertTrue(self.errors(bad))
    def test_v3_browser_and_node_monotonic_clocks_reject_reordered_or_foreign_anchors(self):
        record=self.sample();proof=record['warmup'];proof.update(schema='native-pre-reload-warmup/v3',startedMono=200,finishedMono=700,armedMono=701,quietStartedAt=1200)
        for rows in [proof['requests'],proof['armNetwork']['requests'],record['network']['allCaptured']['requests']]:
            for row in rows:
                if row['requestId']=='warmup-doc':row.update(requestObservedMono=0,endObservedMono=100)
                if row['requestId']=='doc':row.update(requestObservedMono=702,requestSequence=4)
        primary=record['network']['primary'];primary.update(targetId='page',requestObservedMono=702)
        for o in proof['observations']:
            at=o.pop('at');mono=at-998000;q=o['resourceQuery'];q['schema']='native-resource-buffer-observation/v2';q.update(nodeBeforeMono=mono,nodeAfterMono=mono,anchorBeforeMono=mono,anchorAfterMono=mono);q['response']['sampleStart']=q['response']['sampleTime'];q['anchor']={'timeOrigin':q['response']['timeOrigin'],'documentURL':q['response']['documentURL'],'at':q['response']['sampleTime']};q['frame'].update(startedMono=mono,completedMono=mono);q['frameAfter'].update(startedMono=mono,completedMono=mono);q['anchorFrame']=deepcopy(q['frameAfter']);o['atMono']=mono;o['network'].update(observedMono=mono,afterMono=mono,afterSequence=o['network']['sequence'])
        proof['armFrame']=deepcopy(proof['observations'][-1]['resourceQuery']['anchorFrame']);proof['armFrame'].update(startedMono=701,completedMono=701);proof['armNetwork']['observedMono']=701
        self.measure(record);self.assertEqual(self.errors(record),[])
        changes=[lambda r:r['warmup']['observations'][-1]['resourceQuery']['anchor'].update(timeOrigin=0),lambda r:r['warmup']['observations'][-1]['resourceQuery']['anchor'].update(at=0),lambda r:r['warmup']['observations'][-1]['resourceQuery'].update(anchorBeforeMono=0),lambda r:r['warmup']['observations'][-1]['network'].update(afterSequence=3),lambda r:r['warmup'].update(finishedMono=30201),lambda r:r['warmup']['armFrame']['response']['frameTree']['frame'].update(loaderId='wrong')]
        for change in changes:
            bad=deepcopy(record);change(bad);self.assertTrue(self.errors(bad))
    def test_current_native_debugger_handshake_can_prove_a_changed_renderer_nonce(self):
        record=self.async_sample();network=record['network'];capture=network['asyncStackCapture'];current='current-renderer-debugger'
        capture['debuggerHandshake']['response']['debuggerId']=current;capture['debuggerId']=current
        for rows in [network['allCaptured']['requests'],network['coldDocument']['requests']]:rows[1]['initiator']['stack']['parentId']['debuggerId']=current
        for command in capture['commands']:
            command['debuggerId']=current;command['stackTraceId']['debuggerId']=current;command['params']['stackTraceId']['debuggerId']=current
        for alias in network['asyncStackTraces']:alias['debuggerId']=current;alias['stackTraceId']['debuggerId']=current
        self.measure(record);self.assertEqual(self.errors(record),[]);self.assertEqual(record['workBudget']['ledger'][1]['class'],'native-proven')
        capture['debuggerHandshake']['response']['debuggerId']='unjoined-asserted-nonce';self.assertTrue(self.errors(record))
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name);self.directory=self.root/'.test-results/rig-receipts/run-1';(self.directory/'journeys').mkdir(parents=True);self.inputs={}
        self.identity={'version':'1.2.0.20','sourceSha256':'a'*64,'dllSha256':'b'*64,'zipSha256':'c'*64}
        self.creator=self.root/'.test-results/rig-inputs/unit-producer/plugin/tools/rig/e2e/metrics.js';self.creator.parent.mkdir(parents=True,exist_ok=True);self.creator.write_bytes((ROOT/'plugin/tools/rig/e2e/metrics.js').read_bytes());self.inputs[self.creator.relative_to(self.root).as_posix()]=evidence.sha(self.creator.read_bytes());self.creator_proofs={}
        package=self.creator.parent/'package.json';package.write_bytes((ROOT/'plugin/tools/rig/e2e/package.json').read_bytes());self.inputs[package.relative_to(self.root).as_posix()]=evidence.sha(package.read_bytes())
    def tearDown(self):self.temp.cleanup()
    def write(self,path,value):
        path.parent.mkdir(parents=True,exist_ok=True);path.write_text(json.dumps(value,separators=(',',':')),encoding='utf-8',newline='\n');relative=path.relative_to(self.root).as_posix();digest=evidence.sha(path.read_bytes());self.inputs[relative]=digest;return {'path':relative,'sha256':digest}
    def request(self,name,at,amount,**extra):
        row={'targetId':'page','requestId':name,'hop':0,'loaderId':'cold','frameId':'main','url':BASE+'Items?'+name,'method':'GET','type':'fetch','timestamp':at,'wallTime':at+990,'armed':True,'responseTimestamp':at+.01,'responseHeaderBytes':amount,'chunks':[],'finishedTimestamp':at+.1,'finishedBytes':amount,'endTimestamp':at+.1,'terminal':'finished','transferBytesAtSnapshot':amount,'initiator':{'type':'other'},'contentType':'application/json','status':200};row.update(extra);return row
    def sample(self):
        self.nativeBodies={'main.js':SCRIPT};self.profile={'sourceWebroot':str(self.root/'runtime/jellyfin-web'),'configuredWebroot':str(self.directory/'offline-native-web'),'files':[{'path':'main.js','sourceSha256':evidence.sha(SCRIPT),'configuredSha256':evidence.sha(SCRIPT)}],'finalVerification':{'passed':True,'sourceUnchanged':True}}
        doc=self.request('doc',10,100,url=BASE+'web/',type='document',contentType='text/html')
        def initiator(script_id,url):return {'type':'script','stack':{'callFrames':[{'scriptId':script_id,'url':url}]}}
        native=self.request('native',10.2,50,initiator=initiator('native',NATIVE));plugin=self.request('plugin',10.3,70,initiator=initiator('plugin',PLUGIN));unknown=self.request('unknown',10.4,900,url=BASE+'Items/a/Images/Primary',type='image',contentType='image/png')
        rows=[doc,native,plugin,unknown];network={'scopeComplete':True,'scopeGaps':[],'captureErrors':[],'stackCapture':{'schema':'native-stack-capture/v2','mode':'runtime-async-post-sample-debugger','configured':True,'maxCallStackSize':256,'asyncDepth':32,'commands':[{'method':'Runtime.enable','params':{},'response':{}},{'method':'Runtime.setMaxCallStackSizeToCapture','params':{'size':256},'response':{}},{'method':'Runtime.setAsyncCallStackDepth','params':{'maxDepth':32},'response':{}}]},'primary':{'timestamp':10,'wallTime':1000,'clockOffsetSeconds':990,'requestId':'doc','loaderId':'cold','frameId':'main','url':BASE+'web/'},'cutoff':{'browserTimeOrigin':1000000,'browserSampleTime':1000,'cdpTimestamp':11},'allCaptured':{'requests':rows},'coldDocument':{'requests':deepcopy(rows),'duplicates':[]},'scriptHashes':[{'scriptId':'native','url':NATIVE,'sha256':evidence.sha(SCRIPT),'targetId':'page','context':{'frameId':'main'}},{'scriptId':'plugin','url':PLUGIN,'sha256':'d'*64,'targetId':'page','context':{'frameId':'main'}}]}
        record={'name':'small-lan-1x','passed':True,'raw':{'timeOrigin':1000000,'sampleTime':1000,'resources':[],'metrics':{'heroVisibleMs':700,'rowVisibleMs':800,'longTasks':[{'start':100,'duration':60}],'shifts':[{'value':.01,'hadRecentInput':False}],'capabilities':{'longTasks':True,'layoutShift':True}}},'network':network,'ownershipInputs':{'base':BASE,'trustedInstrumentationSources':[],'nativeReferenceSources':[]}}
        warm=self.request('warmup-doc',8,100,url=BASE+'web/',documentURL=BASE+'web/',type='document',loaderId='warmup',armed=False,redirect=False,requestObservedAt=998000,endObservedAt=998100,requestSequence=1,endSequence=2);network['allCaptured']['requests'].append(deepcopy(warm))
        image={'complete':True,'naturalWidth':100,'naturalHeight':100,'rect':{'top':0,'bottom':100,'left':0,'right':100,'width':100,'height':100},'viewport':{'width':1000,'height':800},'style':{'opacity':'1','visibility':'visible'},'visible':True}
        observations=[]
        for at in range(998200,998701,50):
            native={'documentURL':BASE+'web/','timeOrigin':997000,'sampleTime':at-997000,'heroVisibleMs':20,'rowVisibleMs':30,'hero':deepcopy(image),'row':deepcopy(image)}
            query={'schema':'native-resource-buffer-observation/v1','targetId':'page','method':evidence.RT_METHOD,'frame':{'targetId':'page','method':'Page.getFrameTree','params':{},'startedAt':at-1,'completedAt':at-1,'response':{'frameTree':{'frame':{'id':'main','loaderId':'warmup','url':BASE+'web/'}}}},'nodeBeforeEpochMs':at,'nodeAfterEpochMs':at,'wallBefore':at,'wallAfter':at,'startedAt':at,'completedAt':at,'response':{'documentURL':native['documentURL'],'timeOrigin':native['timeOrigin'],'sampleTime':native['sampleTime'],'resources':[]}}
            query['frameAfter']={**deepcopy(query['frame']),'startedAt':at,'completedAt':at}
            observations.append({'at':at,'native':native,'resourceQuery':query,'completions':[],'network':{'observedAt':at,'sequence':2,'requestCount':1,'pending':[],'effectivePending':[]}})
        record['warmup']={'schema':'native-pre-reload-warmup/v2','quietMs':500,'timeoutMs':30000,'pollMs':50,'startedAt':998200,'quietStartedAt':998200,'finishedAt':998700,'armedAt':998701,'requests':[deepcopy(warm)],'completionProofs':[],'armNetwork':{'observedAt':998701,'sequence':2,'requests':[deepcopy(warm)],'pending':[],'effectivePending':[]},'observations':observations};network['preReloadWarmup']=record['warmup']
        user='b'*32;socket={'url':'ws://127.0.0.1:8197/jellyfin/socket?ApiKey=REDACTED','closedAt':None,'receivedFrames':1,'errors':[]};user_request={'url':BASE+'Users/'+user,'method':'GET','status':200};record['setup']={'passed':True,'unexpected':[],'requests':[user_request],'console':[],'exceptions':[],'badResponses':[],'sockets':[socket],'bootstrap':{'verified':True,'userId':user,'serverId':'server','nativeIdentity':{'uid':user,'userId':user,'serverId':'server'},'tokenSha256':'e'*64,'authenticationSource':{'endpoint':'Users/AuthenticateByName','status':200,'userIdField':'User.Id','serverIdField':'ServerId'},'currentUserRequests':[user_request],'handshakes':[{'status':101,'url':socket['url']}],'liveSockets':[socket]}};record['diagnostics']={'console':[],'exceptions':[],'badResponses':[],'sockets':[socket],'handshakes':[{'status':101,'url':socket['url']}],'unhandledRejections':[],'failedRequests':[]}
        self.summary={'healthy':True,'releaseEligible':True,'port':8197,'baseUrl':'/jellyfin','pid':123,'runtime':str(self.root/'runtime'),'runDirectory':str(self.directory),'identity':self.identity,'pluginDllSha256':self.identity['dllSha256'],'pluginZipSha256':self.identity['zipSha256'],'nativeWebProfile':deepcopy(self.profile)};write_log_proof(self.directory,self.summary)
        for path in self.directory.iterdir():
            if path.is_file():self.inputs[path.relative_to(self.root).as_posix()]=evidence.sha(path.read_bytes())
        self.write(self.directory/'offline-receipt.json',{'passed':True,'sampleCount':1,'externalConnections':[],'ownedPids':[123]});self.write(self.directory/'offline-webroot.json',self.profile);self.instrumentation(record);self.measure(record);return record
    def instrumentation(self,record,lean=False,worker_starts=False):
        key=(lean,worker_starts)
        if key not in self.creator_proofs:
            # This executes only the known creator copied by setUp, never a path
            # or JavaScript selected from a receipt being independently checked.
            options={'captureJsStacks':False,'captureJsTraffic':not lean,'captureJsLifecycle':not lean,'captureWorkerStarts':worker_starts}
            program="process.stdout.write(JSON.stringify(require(process.argv[1]).instrumentationSource(JSON.parse(process.argv[2]))));"
            self.creator_proofs[key]=json.loads(subprocess.check_output(['node','-e',program,str(self.creator),json.dumps(options)],text=True))
        proof=deepcopy(self.creator_proofs[key]);metrics=record['raw']['metrics'];settings=proof['settings'];metrics.update(captureJsInitiatorStacks=False,instrumentation={'schema':'performance-instrumentation/v2','settings':deepcopy(settings)},unavailable=[])
        metrics['capabilities'].update(jsTraffic=not lean,jsLifecycleCounters=not lean,elementTiming=True)
        if lean:metrics['unavailable']=['JS traffic bookkeeping disabled by explicit instrumentation configuration','JS lifecycle counters disabled by explicit instrumentation configuration']
        record['raw']['native']={'capabilities':{'cdp':True,'heap':True,'dom':True,'listeners':True},'heap':{'usedSize':1234,'totalSize':2048},'dom':{'documents':1,'nodes':30,'jsEventListeners':7},'unavailable':[]}
        record['raw']['counts']={'heap':1234,'heapMethod':'CDP Runtime.getHeapUsage','nativeDomNodes':30,'jsEventListeners':7,'timeouts':None if lean else 1,'intervals':None if lean else 2,'observers':None if lean else 3}
        record['ownershipInputs']['trustedInstrumentationSources']=[proof];parsed=record['network']['scriptHashes'];parsed[:]=[row for row in parsed if row.get('url')!=evidence.INSTRUMENTATION_URL];parsed.append({'targetId':'page','scriptId':'instrumentation','url':evidence.INSTRUMENTATION_URL,'sha256':proof['sha256'],'executionContextId':5,'context':{'isDefault':True,'type':'default','frameId':'main'},'hashMethod':'Native Debugger.scriptParsed SHA-256 of parsed script content'})
    def measure(self,record):
        # Execute the actual independent producer helper; Python replay never
        # invokes JS. This fixture checks the producer/verifier contract too.
        for file in self.profile['files']:
            file.setdefault('sourceSha256',file['configuredSha256'])
            for folder in [Path(self.profile['sourceWebroot']),Path(self.profile['configuredWebroot'])]:
                path=folder/file['path'];path.parent.mkdir(parents=True,exist_ok=True)
                if file['path'] in self.nativeBodies and not path.exists():path.write_bytes(self.nativeBodies[file['path']])
        self.summary['nativeWebProfile']=deepcopy(self.profile);self.write(self.directory/'offline-webroot.json',self.profile)
        program="const fs=require('node:fs'),x=JSON.parse(fs.readFileSync(0,'utf8'));process.stdout.write(JSON.stringify(require(process.argv[1]).deriveOwnership(x.network,x.options)));"
        profile={**self.profile,'referenceSources':record['ownershipInputs'].get('nativeReferenceSources',[])};options={**record['ownershipInputs'],'nativeWebProfile':profile}
        completed=subprocess.run(['node','-e',program,str(ROOT/'plugin/tools/rig/e2e/performance-ownership.js')],input=json.dumps({'network':record['network'],'options':options}),capture_output=True,text=True,check=True);budget=json.loads(completed.stdout);record['workBudget']=budget;record['network']['budgetOwnership']=deepcopy(budget);record['networkBudgetScope']=evidence.POLICY;record['networkOwnershipComplete']=budget['complete']
        metrics=record['raw']['metrics'];tasks=[row for row in metrics['longTasks'] if row['duration']>50];absolute={'firstHeroMs':metrics['heroVisibleMs'],'firstRowMs':metrics['rowVisibleMs'],'layoutShift':sum(row['value'] for row in metrics['shifts'] if not row['hadRecentInput']),'longTasks':len(tasks),'totalBlockingTimeMs':sum(row['duration']-50 for row in tasks),'maxLongTaskMs':max([row['duration'] for row in tasks],default=0)}
        record['measurement']={'profile':'small-lan','cpuThrottle':1,**absolute,'requests':budget['totals']['charged']['requests'],'nonImageBytes':budget['totals']['charged']['nonImageBytes'],'duplicateRequests':budget['totals']['globalDuplicateRequests']};record['wholePageMeasurement']={**record['measurement'],'requests':budget['totals']['whole']['requests'],'nonImageBytes':budget['totals']['whole']['nonImageBytes']}
    def errors(self,record):return evidence.record_errors(record,self.summary,self.directory,self.root,self.inputs)
    def test_loaderless_worker_constructor_credit_preserves_the_raw_request_and_bytes(self):
        record=self.sample();self.instrumentation(record,worker_starts=True)
        name='blurhash.worker.bundle.js';url=BASE+'web/'+name;network=record['network'];origin=record['raw']['timeOrigin']
        self.nativeBodies[name]=b'fixture native worker'
        self.profile['files'].append({'path':name,'configuredSha256':evidence.sha(self.nativeBodies[name])})
        request=self.request('loaderless-worker',10.7,310,url=url,documentURL=url,type='script',loaderId='')
        resource={'name':url,'initiatorType':'other','startTime':700,'responseEnd':780,'transferSize':310}
        network['allCaptured']['requests'].append(request)
        network['coldDocument']['requests'].append({**deepcopy(request),'documentOwnership':'resource-timing-worker','resourceTiming':resource})
        record['raw']['resources'].append(resource)
        event={'type':'debug','targetId':'page','timestamp':origin+699,'executionContextId':5,
               'args':[{'type':'string','value':'velvetfin-rig-worker-start'},{'type':'string','value':url},{'type':'number','value':origin}],
               'stackTrace':{'callFrames':[{'scriptId':'instrumentation','url':evidence.INSTRUMENTATION_URL},{'scriptId':'native','url':NATIVE}]}}
        network['workerStarts']=[event];self.measure(record)
        self.assertEqual(self.errors(record),[])
        result=record['workBudget']['ledger'][-1]
        self.assertEqual((result['class'],result['charged'],result['transferBytesAtSnapshot']),('native-proven',0,310))
        for edit in [lambda n:n.pop('workerStarts'),lambda n:n['workerStarts'].append(deepcopy(event)),
                     lambda n:n['workerStarts'][0].update(executionContextId=7),
                     lambda n:n['workerStarts'][0]['stackTrace']['callFrames'].append({'scriptId':'plugin','url':PLUGIN}),
                     lambda n:n['coldDocument']['requests'][-1].update(documentURL=NATIVE)]:
            mutated=deepcopy(record);edit(mutated['network']);self.assertTrue(self.errors(mutated))

    def worker_warmup_sample(self):
        record=self.sample();network=record['network'];warmup=record['warmup']
        worker=self.request('initial-worker',8.15,0,url=BASE+'web/worker.js',documentURL=BASE+'web/worker.js',type='script',method='GET',loaderId='',armed=False,redirect=False,requestSequence=3,requestObservedAt=998150,endSequence=None,endObservedAt=None,endTimestamp=None,terminal=None,finishedTimestamp=None,finishedBytes=0,responseTimestamp=None,responseHeaderBytes=0,status=None)
        network['allCaptured']['requests'].append(deepcopy(worker));warmup['requests'].append(deepcopy(worker));warmup['armNetwork']['requests'].append(deepcopy(worker));pending={'targetId':'page','requestId':'initial-worker','hop':0};warmup['armNetwork'].update(sequence=3,pending=[deepcopy(pending)])
        resource={'name':worker['url'],'entryType':'resource','initiatorType':'other','startTime':1150,'responseEnd':1143.1,'duration':-6.9,'transferSize':32770,'encodedBodySize':32470,'decodedBodySize':73376}
        for observation in warmup['observations']:
            observation['network'].update(sequence=3,requestCount=2,pending=[deepcopy(pending)])
            observation['resourceQuery']['response']['resources']=[deepcopy(resource)];observation['completions']=evidence.buffer_completions(observation['resourceQuery'],warmup['requests'])
        warmup['completionProofs']=[{**warmup['observations'][0]['completions'][0],'observationIndex':0}]
        current=self.request('current-worker',10.8,300,url=worker['url'],type='script')
        network['allCaptured']['requests'].append(deepcopy(current));network['coldDocument']['requests'].append(deepcopy(current));self.measure(record);return record
    def test_completed_worker_buffer_is_independently_replayed_without_changing_raw_events_bytes_or_ownership(self):
        record=self.worker_warmup_sample();self.assertEqual(self.errors(record),[])
        self.assertEqual(record['measurement']['duplicateRequests'],0);self.assertEqual(record['measurement']['nonImageBytes'],470);self.assertEqual(record['workBudget']['ledger'][-1]['class'],'ambiguous')
        initial=next(row for row in record['network']['allCaptured']['requests'] if row['requestId']=='initial-worker');self.assertIsNone(initial['endTimestamp']);self.assertIsNone(initial['status'])
        # CDP alone remains pending: no subtraction, rewritten timestamp or synthetic terminal.
        unbounded=deepcopy(record);unbounded['network'].pop('preReloadWarmup');_,_,duplicates=evidence.derive(unbounded,BASE,self.profile,[]);self.assertEqual(len(duplicates),1)
        for edit in [lambda r:r['warmup']['observations'][0]['resourceQuery']['response'].update(resources=[]),lambda r:r['warmup']['observations'][0]['resourceQuery']['response']['resources'].append(deepcopy(r['warmup']['observations'][0]['resourceQuery']['response']['resources'][0])),lambda r:r['warmup']['observations'][0]['resourceQuery'].update(wallAfter=998210),lambda r:r['warmup']['completionProofs'][0].update(completionUpperBound=998199),lambda r:r['warmup']['requests'][-1].update(type='fetch'),lambda r:r['warmup']['observations'][0]['resourceQuery']['frame']['response']['frameTree']['frame'].update(loaderId='foreign'),lambda r:r['warmup']['observations'][0]['resourceQuery']['response']['resources'][0].update(startTime=1180,responseEnd=1181),lambda r:r['warmup']['observations'][0]['resourceQuery']['response']['resources'][0].update(encodedBodySize=0),lambda r:r['warmup']['observations'][0]['network'].update(pending=[])]:
            changed=deepcopy(record);edit(changed);self.assertTrue(self.errors(changed),str(edit))
    def test_v3_worker_terminal_after_arm_replays_cutoff_without_rewriting_raw_event(self):
        record=self.worker_warmup_sample();proof=record['warmup'];proof.update(schema='native-pre-reload-warmup/v3',startedMono=200,finishedMono=700,armedMono=701,quietStartedAt=1200)
        for rows in [proof['requests'],proof['armNetwork']['requests'],record['network']['allCaptured']['requests']]:
            for row in rows:
                if row['requestId']=='warmup-doc':row.update(requestObservedMono=0,endObservedMono=100)
                if row['requestId']=='initial-worker':row.update(requestObservedMono=150,endObservedMono=None)
                if row['requestId']=='doc':row.update(requestObservedMono=702,requestSequence=4)
        record['network']['primary'].update(targetId='page',requestObservedMono=702)
        for o in proof['observations']:
            at=o.pop('at');mono=at-998000;q=o['resourceQuery'];q['schema']='native-resource-buffer-observation/v2';q.update(nodeBeforeMono=mono,nodeAfterMono=mono,anchorBeforeMono=mono,anchorAfterMono=mono);q['response']['sampleStart']=q['response']['sampleTime'];q['anchor']={'timeOrigin':q['response']['timeOrigin'],'documentURL':q['response']['documentURL'],'at':q['response']['sampleTime']};q['frame'].update(startedMono=mono,completedMono=mono);q['frameAfter'].update(startedMono=mono,completedMono=mono);q['anchorFrame']=deepcopy(q['frameAfter']);o['atMono']=mono;o['network'].update(observedMono=mono,afterMono=mono,afterSequence=o['network']['sequence']);o['completions']=evidence.buffer_completions(q,proof['requests'])
        proof['completionProofs']=[{**proof['observations'][0]['completions'][0],'observationIndex':0}];proof['armFrame']=deepcopy(proof['observations'][-1]['resourceQuery']['anchorFrame']);proof['armFrame'].update(startedMono=701,completedMono=701);proof['armNetwork']['observedMono']=701
        worker=next(row for row in record['network']['allCaptured']['requests'] if row['requestId']=='initial-worker')
        # The timed capture labels an unresolved raw request at its cutoff;
        # the earlier arm ledger correctly retains the original null terminal.
        worker['terminal']='pending-at-snapshot';self.measure(record)
        self.assertEqual(self.errors(record),[]);self.assertTrue(record['workBudget']['complete']);self.assertEqual(record['measurement']['duplicateRequests'],0)
        for change in [lambda r:r.update(terminal='finished'),lambda r:r.update(endTimestamp=10.9),lambda r:r.update(endObservedMono=704),lambda r:r.update(endSequence=5)]:
            bad=deepcopy(record);change(next(row for row in bad['network']['allCaptured']['requests'] if row['requestId']=='initial-worker'));self.measure(bad);self.assertTrue(self.errors(bad))
        worker.update(endSequence=5,endObservedMono=704,endTimestamp=10.9,terminal='finished')
        self.measure(record);self.assertEqual(self.errors(record),[]);self.assertEqual(record['measurement']['duplicateRequests'],0);self.assertEqual(worker['endTimestamp'],10.9);self.assertIsNone(proof['requests'][-1]['endTimestamp'])
        for change in [lambda r:r.update(endSequence=3),lambda r:r.update(endSequence=4),lambda r:r.update(endObservedMono=700),lambda r:r.update(endTimestamp=0)]:
            bad=deepcopy(record);change(next(row for row in bad['network']['allCaptured']['requests'] if row['requestId']=='initial-worker'));self.assertTrue(self.errors(bad))
        bad=deepcopy(record);bad['warmup']['observations'][0]['resourceQuery']['response']['resources'][0]['responseEnd']=99999;self.assertTrue(self.errors(bad))
    def test_worker_completion_uses_conservative_query_ceiling_and_rejects_floor_as_end(self):
        record=self.worker_warmup_sample();query=record['warmup']['observations'][0]['resourceQuery'];query.update(nodeBeforeEpochMs=998199.9,nodeAfterEpochMs=998200.25,completedAt=998201,startedAt=998199)
        self.assertTrue(evidence.resource_query_valid(query));self.assertEqual(evidence.buffer_completions(query,record['warmup']['requests'])[0]['completionUpperBound'],998201)
        query['completedAt']=998200;self.assertFalse(evidence.resource_query_valid(query));self.assertEqual(evidence.buffer_completions(query,record['warmup']['requests']),[])
    def test_same_url_reload_foreign_target_and_torn_frame_observation_cannot_complete_a_worker(self):
        original=self.worker_warmup_sample()
        for change in [lambda q:q['frameAfter']['response']['frameTree']['frame'].update(loaderId='new-document-same-url'),lambda q:q['frameAfter']['response']['frameTree']['frame'].update(url=BASE+'web/#new-fragment'),lambda q:q['frameAfter'].update(targetId='foreign-target'),lambda q:q['frameAfter'].update(startedAt=998199),lambda q:q.pop('frameAfter')]:
            record=deepcopy(original);query=record['warmup']['observations'][0]['resourceQuery'];change(query);self.assertFalse(evidence.resource_query_valid(query));self.assertTrue(self.errors(record))
    def test_actual_native_loaderless_worker_self_document_url_is_not_an_arbitrary_document(self):
        fixture=json.loads((ROOT/'tools/fixtures/performance/native-loaderless-worker-run250.json').read_text());worker=next(row for row in fixture['requests'] if row['type']=='script');self.assertEqual(worker['documentURL'],worker['url']);proof=evidence.buffer_completions(fixture['query'],fixture['requests']);self.assertEqual(len(proof),1)
        for value in [None,'',fixture['query']['response']['documentURL'],'http://foreign.invalid/web/worker.js',worker['url']+'?different=1',worker['url']+'#different',BASE+'web/arbitrary-document']:
            changed=deepcopy(fixture);next(row for row in changed['requests'] if row['type']=='script')['documentURL']=value;self.assertEqual(evidence.buffer_completions(changed['query'],changed['requests']),[])
    def test_actual_run251_worker_interval_not_point_match_is_replayed_with_competitors_blocking(self):
        original=json.loads((ROOT/'tools/fixtures/performance/native-loaderless-worker-run251.json').read_text());proof=evidence.buffer_completions(original['query'],original['requests']);self.assertEqual(len(proof),1);self.assertEqual(proof[0]['association']['clockToleranceMs'],10);self.assertIs(proof[0]['association']['nativeIntervalReversed'],True);self.assertEqual(proof[0]['completionUpperBound'],original['query']['completedAt'])
        for change in [lambda r:r['requests'].append({**next(row for row in r['requests'] if row['type']=='script'),'requestId':'competing'}),lambda r:next(row for row in r['requests'] if row['type']=='script').update(frameId='other-document'),lambda r:next(row for row in r['requests'] if row['type']=='script').update(wallTime=1),lambda r:next(row for row in r['requests'] if row['type']=='script').update(timestamp=1),lambda r:r['query']['response']['resources'][0].update(responseEnd=-1),lambda r:r['query']['response']['resources'][0].update(responseEnd=float('inf')),lambda r:r['query']['response']['resources'][0].update(startTime=-1)]:
            altered=deepcopy(original);change(altered);self.assertEqual(evidence.buffer_completions(altered['query'],altered['requests']),[])
    def body_proof(self,request,text,name):
        data=text.encode();path=self.directory/'journeys'/name;path.write_bytes(data);self.inputs[path.relative_to(self.root).as_posix()]=evidence.sha(data)
        native=evidence.web_path(request['url'],BASE)
        if any(file['path']==native and file['configuredSha256']==evidence.sha(data) for file in self.profile['files']):self.nativeBodies[native]=data
        return {'targetId':request['targetId'],'requestId':request['requestId'],'hop':request['hop'],'url':request['url'],'method':evidence.METHOD,'sha256':evidence.sha(data),'bytes':len(data),'bodyBase64':base64.b64encode(data).decode(),'bodyFile':name}
    def test_actual_ledger_is_replayed_independently_and_whole_page_is_preserved(self):
        record=self.sample();self.assertEqual(self.errors(record),[]);self.assertEqual(record['measurement']['requests'],3);self.assertEqual(record['wholePageMeasurement']['requests'],4);self.assertEqual(record['measurement']['nonImageBytes'],170)
    def test_positive_flags_cannot_turn_ambiguous_or_plugin_requests_into_native_exemptions(self):
        record=self.sample()
        for index in [2,3]:
            changed=deepcopy(record);changed['workBudget']['ledger'][index].update({'class':'native-proven','charged':0});changed['network']['budgetOwnership']=deepcopy(changed['workBudget']);self.assertTrue(self.errors(changed))
        changed=deepcopy(record);changed['network'].pop('budgetOwnership');self.assertTrue(self.errors(changed))
    def test_missing_script_hash_and_unresolved_async_parent_are_charged_not_dropped(self):
        record=self.sample();record['network']['scriptHashes'][0]['sha256']='f'*64;self.measure(record);self.assertEqual(self.errors(record),[]);self.assertEqual(record['measurement']['requests'],4)
        record=self.sample()
        for rows in [record['network']['allCaptured']['requests'],record['network']['coldDocument']['requests']]:rows[1]['initiator']['stack']['parentId']={'id':'unresolved'}
        self.measure(record);self.assertEqual(self.errors(record),[]);self.assertEqual(record['workBudget']['ledger'][1]['class'],'ambiguous')
        record=self.sample();record['network']['scriptHashes'].append(deepcopy(record['network']['scriptHashes'][0]));self.measure(record);self.assertEqual(self.errors(record),[]);self.assertEqual(record['workBudget']['ledger'][1]['class'],'ambiguous')
    def test_forged_network_totals_missing_request_or_duplicate_ledger_rows_cannot_qualify(self):
        original=self.sample()
        for edit in [lambda r:r['workBudget']['totals']['charged'].update(requests=0),lambda r:r['measurement'].update(nonImageBytes=0),lambda r:r['wholePageMeasurement'].update(requests=3),lambda r:r['network']['coldDocument']['requests'].pop(),lambda r:r['workBudget']['ledger'].append(deepcopy(r['workBudget']['ledger'][0]))]:
            record=deepcopy(original);edit(record);self.assertTrue(self.errors(record))
    def test_partial_native_byte_events_and_snapshot_cutoff_are_rederived(self):
        record=self.sample()
        for rows in [record['network']['allCaptured']['requests'],record['network']['coldDocument']['requests']]:
            rows[2].update(finishedTimestamp=None,finishedBytes=0,endTimestamp=None,terminal='pending-at-snapshot',responseHeaderBytes=20,chunks=[{'timestamp':10.6,'encodedDataLength':30}],transferBytesAtSnapshot=50)
        self.measure(record);self.assertEqual(self.errors(record),[]);record['network']['allCaptured']['requests'][2]['chunks'][0]['timestamp']=12;self.assertTrue(self.errors(record))
        record=self.sample();record['network']['cutoff']['cdpTimestamp']=10.9;self.assertTrue(self.errors(record))
    def test_worker_timing_requires_unique_actual_resource_and_preserves_empty_native_loader(self):
        record=self.sample();worker=self.request('worker',10.8,0,url=BASE+'web/worker.js',type='script',loaderId='',finishedTimestamp=None,finishedBytes=0,endTimestamp=None,responseTimestamp=None,responseHeaderBytes=0,terminal='pending-at-snapshot')
        resource={'name':worker['url'],'initiatorType':'other','startTime':800,'responseEnd':850,'transferSize':300};record['raw']['resources']=[resource];record['network']['allCaptured']['requests'].append(worker);record['network']['coldDocument']['requests'].append({**deepcopy(worker),'documentOwnership':'resource-timing-worker','resourceTiming':resource,'transferBytesAtSnapshot':300});self.measure(record);self.assertEqual(self.errors(record),[])
        record['raw']['resources'].append(deepcopy(resource));self.assertTrue(self.errors(record))
    def test_css_literal_comments_and_scripts_cannot_fake_static_native_parser_references(self):
        self.assertEqual(evidence.html_references('<!--<script src="main.js"></script>--><script>const fake="<script src=main.js>";</script>',BASE+'web/'),[])
        self.assertEqual(evidence.html_references('<script defer="defer" src="main.js?v=1"></script>',BASE+'web/'),[BASE+'web/main.js?v=1'])
        self.assertEqual(evidence.css_references('/*url(fake)*/ .x{content:"url(fake)"} @font-face{src:url("font.woff2")}',BASE+'web/a.css'),[BASE+'web/font.woff2'])
    def test_static_native_html_and_font_provenance_is_checked_across_both_languages(self):
        record=self.sample();original='<html><script defer="defer" src="main.js"></script></html>';served=original.replace('</html>','<script src="velvetfin/boot.js"></script></html>')
        for rows in [record['network']['allCaptured']['requests'],record['network']['coldDocument']['requests']]:rows[1].update(url=NATIVE,type='script',initiator={'type':'parser','url':BASE+'web/'})
        self.profile['files'].append({'path':'index.html','configuredSha256':evidence.sha(original.encode()),'sourceSha256':evidence.sha(original.encode())});reference=self.body_proof(record['network']['allCaptured']['requests'][0],original,'native-original-index.html');reference['path']='index.html';record['ownershipInputs']['nativeReferenceSources']=[reference];record['network']['sourceProofs']=[self.body_proof(record['network']['allCaptured']['requests'][0],served,'native-served-index.html')];self.summary['nativeWebProfile']=deepcopy(self.profile);self.write(self.directory/'offline-webroot.json',self.profile);self.measure(record)
        self.assertEqual(record['workBudget']['ledger'][1]['class'],'native-proven');self.assertEqual(self.errors(record),[])
        (self.directory/'journeys/native-served-index.html').write_bytes(b'changed actual parent body');self.assertTrue(self.errors(record))
        record=self.sample();css='@font-face{src:url("font.woff2")}';font='unit-only font bytes';parent=self.request('css',10.6,50,url=BASE+'web/native.css',type='stylesheet',contentType='text/css',initiator={'type':'script','stack':{'callFrames':[{'scriptId':'native','url':NATIVE}]}});child=self.request('font',10.8,30,url=BASE+'web/font.woff2',type='font',contentType='font/woff2',initiator={'type':'parser','url':parent['url']})
        for rows in [record['network']['allCaptured']['requests'],record['network']['coldDocument']['requests']]:rows.extend(deepcopy([parent,child]))
        self.profile['files'].extend([{'path':'native.css','configuredSha256':evidence.sha(css.encode())},{'path':'font.woff2','configuredSha256':evidence.sha(font.encode())}]);self.summary['nativeWebProfile']=deepcopy(self.profile);self.write(self.directory/'offline-webroot.json',self.profile);record['network']['sourceProofs']=[self.body_proof(parent,css,'native-style.css'),self.body_proof(child,font,'native-font.woff2')];self.measure(record);self.assertEqual(record['workBudget']['ledger'][-1]['class'],'native-proven');self.assertEqual(self.errors(record),[])
        for rows in [record['network']['allCaptured']['requests'],record['network']['coldDocument']['requests']]:rows[-2]['initiator']['stack']['callFrames']=[{'scriptId':'plugin','url':PLUGIN}]
        self.measure(record);self.assertEqual(record['workBudget']['ledger'][-1]['class'],'velvetfin');self.assertEqual(self.errors(record),[])
    def test_unknown_cpu_values_and_changed_offline_monitor_cannot_be_hidden_by_positive_flags(self):
        original=self.sample()
        for value in [True,None,float('nan'),float('inf'),-1]:
            record=deepcopy(original);record['raw']['metrics']['longTasks'][0]['duration']=value;self.assertTrue(self.errors(record))
        record=deepcopy(original);record['measurement']['totalBlockingTimeMs']=True;self.assertTrue(self.errors(record))
        path=self.directory/'offline-receipt.json';path.write_text('{"passed":true}');self.assertTrue(self.errors(original))
    def test_successful_canceled_native204_ack_never_excuses_console_errors_or_other_failed_requests(self):
        record=self.sample();api_script=b'unit native API client';api_url=BASE+'web/node_modules.jellyfin-apiclient.bundle.js';self.nativeBodies['node_modules.jellyfin-apiclient.bundle.js']=api_script;self.profile['files'].append({'path':'node_modules.jellyfin-apiclient.bundle.js','configuredSha256':evidence.sha(api_script)});self.summary['nativeWebProfile']=deepcopy(self.profile);self.write(self.directory/'offline-webroot.json',self.profile);record['network']['scriptHashes'].append({'scriptId':'api','targetId':'page','url':api_url,'sha256':evidence.sha(api_script)})
        ack=self.request('ack',10.6,50,url=BASE+'Sessions/Capabilities/Full',method='POST',status=204,contentType='',responseHeaders={'content-length':'0'},terminal='failed',failure={'errorText':'net::ERR_ABORTED','canceled':True},endTimestamp=10.7,finishedTimestamp=None,finishedBytes=0,initiator={'type':'script','stack':{'callFrames':[{'scriptId':'api','url':api_url}]}})
        for rows in [record['network']['allCaptured']['requests'],record['network']['coldDocument']['requests']]:rows.append(deepcopy(ack))
        record['diagnostics']['failedRequests']=[{'url':ack['url'],'error':'net::ERR_ABORTED'}];self.measure(record);self.assertEqual(self.errors(record),[])
        original=deepcopy(record)
        for field,value in [('url',ack['url']+'?not-reviewed=1'),('status',503),('responseHeaders',{'content-length':'1'}),('failure',{'errorText':'net::ERR_ABORTED','canceled':False}),('initiator',{'type':'other'})]:
            changed=deepcopy(original)
            for rows in [changed['network']['allCaptured']['requests'],changed['network']['coldDocument']['requests']]:rows[-1][field]=value
            self.measure(changed);self.assertTrue(self.errors(changed),field)
        changed=deepcopy(original);changed['diagnostics']['console'].append({'type':'error','text':'native error'});self.assertTrue(self.errors(changed))
        changed=deepcopy(original);changed['diagnostics']['unhandledRejections'].append('native rejection');self.assertTrue(self.errors(changed))
    def test_native_capture_limits_and_acknowledged_configuration_are_required_for_exemption(self):
        for edit in [lambda r:r['network'].pop('stackCapture'),lambda r:r['network']['stackCapture']['commands'].pop(),lambda r:r['network']['stackCapture']['commands'][0].update(response={'error':'native command rejected'})]:
            record=self.sample();edit(record);self.measure(record);self.assertTrue(self.errors(record));self.assertEqual(record['workBudget']['ledger'][1]['class'],'ambiguous')
        record=self.sample()
        for rows in [record['network']['allCaptured']['requests'],record['network']['coldDocument']['requests']]:rows[1]['initiator']['stack']['callFrames']=[{'scriptId':'native','url':NATIVE} for _ in range(256)]
        self.measure(record);self.assertEqual(self.errors(record),[]);self.assertEqual(record['workBudget']['ledger'][1]['class'],'ambiguous')
    def test_changed_actual_native_file_cannot_hide_behind_matching_manifest_and_positive_flags(self):
        record=self.sample();path=Path(self.profile['sourceWebroot'])/'main.js';path.write_bytes(b'changed actual runtime source');self.assertTrue(any('file bytes changed' in issue for issue in self.errors(record)))
    def test_only_exact_webroot_empty_suffix_maps_to_native_index_html(self):
        self.assertEqual(evidence.web_path(BASE+'web/',BASE),'index.html');self.assertEqual(evidence.web_path(BASE+'web/?cache=current',BASE),'index.html');self.assertEqual(evidence.web_path(BASE+'web/index.html',BASE),'index.html');self.assertEqual(evidence.web_path(BASE+'web/nested/file.js',BASE),'nested/file.js')
        for value in [BASE+'web/nested/',BASE+'web',BASE+'other/',BASE+'web-sibling/','http://foreign.invalid/jellyfin/web/']:self.assertIsNone(evidence.web_path(value,BASE),value)
    def test_whole_long_task_durations_and_absolute_visible_timings_cannot_be_subtracted_or_prorated(self):
        original=self.sample()
        for field in ['firstHeroMs','firstRowMs','layoutShift','longTasks','maxLongTaskMs','totalBlockingTimeMs']:
            record=deepcopy(original);record['measurement'][field]=0;self.assertTrue(self.errors(record),field)
        record=deepcopy(original);record['raw']['metrics']['longTasks'][0]['duration']=190;self.assertTrue(self.errors(record))

    def test_layout_shift_is_replayed_in_browser_addition_order(self):
        record = self.sample()
        values = [2.7019215172633583e-05, 0.005271539072163277, 0.006571786030441634]
        record['raw']['metrics']['shifts'] = [{'value':value, 'hadRecentInput':False} for value in values]
        record['raw']['metrics']['shifts'].append({'value':0.25, 'hadRecentInput':True})
        browser_cls = 0.011870344317777545
        for measurement in ('measurement', 'wholePageMeasurement'):
            record[measurement]['layoutShift'] = browser_cls
        self.assertEqual(self.errors(record), [])

        for measurement in ('measurement', 'wholePageMeasurement'):
            record[measurement]['layoutShift'] = 0.011870344317777544
        self.assertRegex(' '.join(self.errors(record)), 'Absolute timings/CLS')

    def test_named_raw_record_and_exact_runtime_identity_are_mandatory_for_real_qualification(self):
        record=self.sample();raw_ref=self.write(self.directory/'journeys/performance-receipt.json',{'passed':True,'results':[record]});raw_ref['recordName']=record['name'];summary_ref=self.write(self.directory/'run-summary.json',self.summary);test={'passed':True,'measurements':record['measurement'],'rawEvidence':raw_ref,'summaryEvidence':summary_ref};proof={'consumed_inputs':self.inputs}
        self.assertEqual(evidence.errors(self.root,test,proof,self.identity),[])
        self.assertTrue(evidence.errors(self.root,{'passed':True,'measurements':record['measurement']},proof,self.identity))
        raw_ref['recordName']='wrong named record';self.assertTrue(evidence.errors(self.root,test,proof,self.identity));raw_ref['recordName']=record['name'];(self.directory/'journeys/performance-receipt.json').write_text('{"passed":true}');self.assertTrue(evidence.errors(self.root,test,proof,self.identity))


if __name__=='__main__':
    files=[Path(__file__),ROOT/'tools/perf/ownership_evidence.py',*[ROOT/'plugin/tools/rig/e2e'/name for name in ['package.json','performance-ownership.js','performance-completion.js','performance-warmup.js','performance-capture.js','metrics.js','playwright.js']],*[ROOT/'tools'/name for name in ['check_performance_ownership.cjs','check_performance_instrumentation_mode.cjs','release_evidence.py','release_counts.py','journey_evidence.py','corpus_evidence.py','server_log_evidence.py','provider_evidence.py','rig/offline_providers.py','rig/server_log.py','test_server_log_evidence.py','test_result_receipt.py']],ROOT/'tools/fixtures/jellyfin/library-provider-options-12.2.json',ROOT/'plugin/tools/rig/e2e/native-warning-allowlist.json',ROOT/'tools/rig/runtime-registry.json'];files.extend([ROOT/'tools/fixtures/performance/native-loaderless-worker-run250.json',ROOT/'tools/fixtures/performance/native-loaderless-worker-run251.json']);before=capture_inputs(files);result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(Ownership));changed=before!=capture_inputs(files)
    write_receipt(ROOT/'.test-results/performance-ownership-tooling-verification.json',{'passed':result.wasSuccessful() and not changed,'tests':result.records,'consumed_inputs':before,'changedInputs':changed,'scope':'Independent native-event validator unit fixtures; no performance/native timing execution'})
    raise SystemExit(0 if result.wasSuccessful() and not changed else 1)
