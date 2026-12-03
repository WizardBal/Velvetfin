"""Adversarial B5 validator unit fixtures; no native execution is claimed."""
from copy import deepcopy
from datetime import datetime,timezone
import json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
import server_string_evidence as evidence
from release_evidence import ROOT,capture_inputs,write_receipt
from test_result_receipt import ReceiptResult
from test_server_log_evidence import write_log_proof,PROVIDER_FILES

BASE='http://127.0.0.1:8197/jellyfin/'
AT=1792930000000
UID='b'*32
ITEM='a'*32


def stamp(at):return datetime.fromtimestamp(at/1000,timezone.utc).isoformat()
def view(text,selector='#field',empty=False):
    return {'matched':True,'matchCount':1,'texts':[text],'oldLabelCount':0,'containerPresent':True,'xss':False,'unsafeDescendants':0,'unhandled':[], 'body':{'display':'block','visibility':'visible','height':768},'viewport':{'width':1366,'scrollWidth':1366,'scrollX':0},'emptyOutcome':{'kind':'specific native/owned label omitted after changed DTO','containerPresent':True,'fieldSelector':selector,'originalLabelCount':0} if empty else None}


class StringEvidence(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name);self.directory=self.root/'.test-results/rig-receipts/run-1/journeys';self.directory.mkdir(parents=True);self.inputs={}
        self.identity={'version':'1.2.0.20','sourceSha256':'a'*64,'dllSha256':'b'*64,'zipSha256':'c'*64}
    def tearDown(self):self.temp.cleanup()
    def write(self,path,value,encoded=None):
        data=evidence.json_bytes(value) if encoded is None else encoded;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(data);self.inputs[path.relative_to(self.root).as_posix()]=evidence.sha(data);return {'path':path.relative_to(self.root).as_posix(),'sha256':evidence.sha(data)}
    def record(self,family='names',index=1):
        case=f'{family}/{index:02}';text=evidence.VALUES[index];target_index={'studios':1,'tags':1,'collection-names':1}.get(family,0);target,endpoint,array=evidence.TARGETS[family][target_index];original='Original actual field';selected=UID if family=='usernames' else ITEM
        if family=='usernames':upstream={'Id':selected,'Name':original};path=['Name']
        elif family=='library-names':upstream={'Items':[{'Id':selected,'Name':original}]};path=['Items',0,'Name']
        elif family in ['studios','tags','collection-names','person-names']:
            upstream={'Id':selected,'Type':'BoxSet' if family=='collection-names' else 'Episode'}
            if family=='collection-names':upstream['Name']=original;path=['Name']
            elif family=='tags':upstream['Tags']=[original];path=['Tags']
            else:field='Studios' if family=='studios' else 'People';upstream[field]=[{'Name':original}];path=[field,0,'Name']
        else:field={'names':'Name','overviews':'Overview','genres':'Genres'}[family];upstream={'Items':[{'Id':selected,'Type':'Movie',field:[original] if array else original}]};path=['Items',0,field]
        changed=deepcopy(upstream);node=changed
        for segment in path[:-1]:node=node[segment]
        before=node[path[-1]];node[path[-1]]=[text] if array else text
        raw=evidence.json_bytes(upstream);mutated=evidence.json_bytes(changed);prefix='server-string-'+case.replace('/','-');url=BASE+('Users/'+UID if family=='usernames' else 'UserViews' if family=='library-names' else 'Users/'+UID+'/Items/'+ITEM if endpoint=='UserItem' else 'Items')
        self.write(self.directory/(prefix+'-upstream.json'),None,raw);self.write(self.directory/(prefix+'-mutated.json'),None,mutated);self.write(self.directory/(prefix+'-browser.json'),None,mutated)
        kind=upstream.get('Type') or (upstream.get('Items')or[{}])[0].get('Type');digest=evidence.sha(mutated);delivery={'caseId':case,'mutationId':'unit-only-operation','url':url,'method':'GET','status':200,'at':AT+1000,'fulfilledAt':AT+1002,'upstreamBody':prefix+'-upstream.json','mutatedBody':prefix+'-mutated.json','upstreamSha256':evidence.sha(raw),'upstreamBytes':len(raw),'mutatedSha256':digest,'mutatedBytes':len(mutated),'mutation':{'targetIndex':target_index,'field':family.replace('-',' '),'valueIndex':index,'endpoint':endpoint,'allRegisteredTargets':False,'selectedIds':[selected],'valueShape':'string-array' if array else 'string','outputSha256':digest,'changedCount':1,'changedPaths':[{'path':path,'before':before,'after':[text] if array else text,'identityTrail':[selected],'dtoType':kind}]}}
        response={'caseId':case,'mutationId':delivery['mutationId'],'url':url,'method':'GET','status':200,'at':AT+1003,'sha256':digest,'digestHeader':digest,'bytes':len(mutated),'bodyFile':prefix+'-browser.json','nativeBody':{'readBy':'direct native CDP Network.getResponseBody; no HTTP refetch','complete':True,'durableMessages':True,'noRefetch':True,'requestId':'native.1','loaderId':'loader','requestLoaderId':'loader','responseTimestamp':1,'loadingFinishedTimestamp':2,'startedAt':AT+1003,'finishedAt':AT+1004,'playwrightRequestGuid':'request@unit','playwrightResponseGuid':'response@unit'},'nativeHeaders':{'x-velvetfin-b5-case':case,'x-velvetfin-b5-mutation':delivery['mutationId'],'x-velvetfin-b5-body-sha256':digest}}
        request={'nativeRequestGuid':'request@unit','nativeResponseGuid':'response@unit','url':url,'method':'GET','status':200};current={'url':BASE+'Users/'+UID,'method':'GET','status':200};socket={'url':'ws://127.0.0.1:8197/jellyfin/socket?ApiKey=REDACTED','closedAt':None,'receivedFrames':2,'errors':[]}
        prefs={'CustomPrefs':{'home':'off','theme':'off','unrelated':'preserve'}};state={'preferences':prefs,'configuration':{'HeroCount':6},'userName':'original actor','userData':{},'itemMetadata':{'Id':selected} if family not in ['usernames','library-names'] else None};during=deepcopy(state);during['preferences']['CustomPrefs'].update(home='on')
        paths=['DisplayPreferences/velvetfin','Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration','Users/'+UID]
        if state['itemMetadata']:paths.append('Users/'+UID+'/Items/'+selected)
        server_requests=[]
        for phase,at in enumerate([AT+100,AT+2000,AT+4000]):
            for path_name in paths:server_requests.append({'url':BASE+path_name,'method':'GET','status':200,'startedAt':at,'finishedAt':at+1,'sha256':'f'*64})
            if phase<2:server_requests.append({'url':BASE+'DisplayPreferences/velvetfin','method':'POST','status':204,'startedAt':at+10,'finishedAt':at+11,'sha256':evidence.sha(b''),'requestBodySha256':evidence.sha(evidence.json_bytes(prefs))})
        record={'id':case,'family':family.replace('-',' '),'valueIndex':index,'passed':True,'assertions':['visible','requests','state','console'],'startedAt':stamp(AT),'finishedAt':stamp(AT+5000),'xssEver':False,'handlerErrors':[],'deliveries':[delivery],'browserResponses':[response],'precondition':{'selectedId':selected,'itemId':selected if state['itemMetadata'] else None,'originalFieldValue':original,'surface':'#field','route':'web/#/details?id='+selected,'readOnlyEditor':family=='usernames'},'originalConsumer':view(original),'visible':view(text,empty=not text.strip()),'authentication':{'status':200,'tokenSha256':'d'*64,'userId':UID,'serverId':'server'},'setup':{'passed':True,'unexpected':[],'requests':[current],'console':[],'exceptions':[],'badResponses':[],'sockets':[socket],'bootstrap':{'verified':True,'userId':UID,'serverId':'server','nativeIdentity':{'uid':UID,'userId':UID,'serverId':'server'},'tokenSha256':'e'*64,'authenticationSource':{'endpoint':'Users/AuthenticateByName','status':200,'userIdField':'User.Id','serverIdField':'ServerId'},'currentUserRequests':[current],'handshakes':[{'status':101,'url':socket['url']}],'liveSockets':[socket]}},'raw':{'requests':[request],'console':[],'exceptions':[],'badResponses':[],'sockets':[socket],'unhandledRejections':[],'failedRequests':[]},'state':{'before':state,'during':during,'afterRestore':deepcopy(state)},'restoration':{'verified':True},'serverRequests':server_requests,'fixture':{}}
        if family in evidence.NATIVE:
            geometry={'viewport':{'width':1366,'scrollWidth':1366},'rows':[],'wide':[],'labels':[{'box':{'left':1,'right':20,'width':19},'scrollWidth':19,'clientWidth':19}]};record.update(originalGeometry=deepcopy(geometry),literalGeometry={**deepcopy(geometry),'errors':[]})
            if family!='usernames':record.update(appearanceOpen={'transport':'first actual trusted pointer click','before':AT+1100,'mountedAt':AT+1200,'trace':[{'event':{'type':'click','isTrusted':True}},{'panels':[{'leaving':False}]}]},nativeIdentity=[{'connected':True,'same':True}],afterAppearance=view(text,empty=not text.strip()))
            else:record['nativeReadOnlyEditor']={'literalValue':text,'submitted':False}
        if family=='collection-names':record['fixture']={'collection':{'id':selected},'cleanup':{'deleteStatus':204,'verified':True,'originalCollectionsPreserved':True,'memberMetadataPreserved':True,'memberMediaPreserved':True}};record['serverRequests'].append({'url':BASE+'Items/'+selected,'method':'DELETE','status':204,'startedAt':AT+4500,'finishedAt':AT+4501,'sha256':evidence.sha(b'')})
        return record
    def errors(self,record):return evidence.record_errors(record,self.directory,self.root,self.inputs,BASE)
    def test_exact_all_nine_families_and_thirteen_values_validate_with_real_boundary_shapes(self):
        for family in evidence.FAMILIES:
            for index in range(13):self.assertEqual(self.errors(self.record(family,index)),[],(family,index))
    def test_registry_flags_cannot_replace_actual_upstream_browser_bodies_or_exact_scope(self):
        original=self.record();d=original['deliveries'][0]
        for edit in [lambda r:r['deliveries'][0]['mutation'].update(selectedIds=['foreign']),lambda r:r['deliveries'][0]['mutation']['changedPaths'][0].update(identityTrail=['foreign']),lambda r:r['deliveries'][0]['mutation']['changedPaths'][0].update(path=['Items',0,'Overview']),lambda r:r['browserResponses'][0]['nativeBody'].update(readBy='HTTP refetch'),lambda r:r['browserResponses'][0]['nativeBody'].update(loaderId='other'),lambda r:r['raw']['requests'][0].update(nativeResponseGuid='other')]:
            changed=deepcopy(original);edit(changed);self.assertTrue(self.errors(changed))
        for name in [d['upstreamBody'],d['mutatedBody'],original['browserResponses'][0]['bodyFile']]:
            path=self.directory/name;data=path.read_bytes();path.write_bytes(b'{}');self.assertTrue(self.errors(original));path.write_bytes(data)
    def test_positive_flags_cannot_hide_undeclared_dto_changes_or_invented_original_field(self):
        record=self.record();delivery=record['deliveries'][0];path=self.directory/delivery['mutatedBody'];body=json.loads(path.read_bytes());body['Items'][0]['ForeignField']='unregistered';data=evidence.json_bytes(body);self.write(path,None,data);delivery['mutatedSha256']=evidence.sha(data);delivery['mutatedBytes']=len(data);delivery['mutation']['outputSha256']=evidence.sha(data);self.assertTrue(self.errors(record))
        record=self.record();record['precondition']['originalFieldValue']='never existed';record['originalConsumer']=view('never existed');self.assertTrue(self.errors(record))
    def test_literal_empty_xss_css_and_actual_geometry_fail_independently(self):
        for edit in [lambda r:r['visible'].update(texts=['wrong']),lambda r:r['visible'].update(xss=True),lambda r:r['visible'].update(unsafeDescendants=1),lambda r:r['visible']['body'].update(display='none'),lambda r:r['visible']['viewport'].update(scrollWidth=2000),lambda r:r.update(xssEver=True)]:
            record=self.record();edit(record);self.assertTrue(self.errors(record))
        record=self.record(index=0);record['visible'].update(matched=False,emptyOutcome={'containerPresent':True},oldLabelCount=1);self.assertTrue(self.errors(record))
    def test_native_first_click_cannot_be_replaced_by_retry_or_changed_node(self):
        for edit in [lambda r:r['appearanceOpen'].update(firstFailure='timed out'),lambda r:r['appearanceOpen'].update(secondDiagnostic={'mountedAt':AT+1300}),lambda r:r['appearanceOpen']['trace'][0]['event'].update(isTrusted=False),lambda r:r['nativeIdentity'][0].update(same=False),lambda r:r['literalGeometry']['labels'][0]['box'].update(right=2000)]:
            record=self.record('person-names');edit(record);self.assertTrue(self.errors(record))
        record=self.record('person-names');record['nativeScrollerGeometry']={'before':record['originalGeometry'],'changed':deepcopy(record['originalGeometry']),'pageScroll':{'before':{'x':0,'y':0},'attempted':{'x':585,'y':0},'restored':{'x':0,'y':0}},'navigation':[],'errors':[]}
        self.assertTrue(any('page scroll' in error for error in self.errors(record)))
    def test_native_username_literal_editor_never_submits_or_changes_actual_user_record(self):
        for edit in [lambda r:r['nativeReadOnlyEditor'].update(literalValue='wrong literal'),lambda r:r['nativeReadOnlyEditor'].update(submitted=True),lambda r:r['raw']['exceptions'].append({'text':'native error'}),lambda r:r['state']['afterRestore'].update(userName='changed actual user')]:
            record=self.record('usernames');edit(record);self.assertTrue(self.errors(record))
    def test_restore_flags_cannot_hide_changed_metadata_unrelated_preferences_or_missing_actual_readback(self):
        for edit in [lambda r:r['state']['afterRestore'].update(userName='foreign'),lambda r:r['state']['during'].update(configuration={'changed':True}),lambda r:r['state']['during']['preferences']['CustomPrefs'].update(unrelated='changed'),lambda r:r['serverRequests'].clear(),lambda r:r['serverRequests'][-1].update(status=500)]:
            record=self.record();edit(record);self.assertTrue(self.errors(record))
        record=self.record('collection-names');record['fixture']['cleanup']['memberMediaPreserved']=False;self.assertTrue(self.errors(record))
    def test_all_unsliced_native_errors_remain_blocking_without_a_broad_waiver(self):
        for field,row in [('console',{'type':'error','text':'native failure'}),('badResponses',{'status':500}),('exceptions',{'text':'native exception'}),('unhandledRejections',{'text':'rejected'}),('failedRequests',{'error':'net::ERR_ABORTED'})]:
            record=self.record();record['raw'][field].append(row);record['expectedNativeErrors']=[row];self.assertTrue(self.errors(record))
    def test_successful_native204_transport_limitation_needs_exact_response_and_independent_empty_ack(self):
        url=BASE+'Sessions/Capabilities/Full';request={'url':url,'method':'POST','status':204,'nativeRequestGuid':'request@ack','nativeResponseGuid':'response@ack','at':AT+1000,'responseObservedAt':AT+1010,'transportFailedAt':AT+1011,'transportFailure':'net::ERR_ABORTED','initiatorStack':'/web/node_modules.jellyfin-apiclient.bundle.js\n/web/main.jellyfin.bundle.js'}
        failure={'url':url,'method':'POST','error':'net::ERR_ABORTED','nativeRequestGuid':'request@ack','nativeResponseGuid':'response@ack'};observation={'url':url,'method':'POST','status':204,'kind':'native-successful-204-no-content','startedAt':AT+1000,'fulfilledAt':AT+1010,'bodyIsNull':True,'bodyUsed':False,'nativeUIBodyReadClaimed':False};raw={'requests':[request],'failedRequests':[failure],'native204Observations':[observation]}
        self.assertEqual(evidence.transport_errors(raw,BASE),[])
        for edit in [lambda r:r['requests'][0].update(status=503),lambda r:r['failedRequests'][0].update(nativeResponseGuid='foreign'),lambda r:r['native204Observations'][0].update(bodyIsNull=False),lambda r:r['requests'][0].update(initiatorStack='/velvetfin/boot.js'),lambda r:r['failedRequests'].append(deepcopy(failure))]:
            changed=deepcopy(raw);edit(changed);self.assertTrue(evidence.transport_errors(changed,BASE))
    def lane(self):
        tests=[]
        for minor in ['12.0','12.1','12.2','12.3']:
            run=self.root/'.test-results/rig-receipts'/minor;run.mkdir(parents=True);summary={'healthy':True,'releaseEligible':True,'runtimeVersion':minor,'identity':self.identity,'pluginDllSha256':self.identity['dllSha256'],'pluginZipSha256':self.identity['zipSha256'],'port':8197,'baseUrl':'/jellyfin','pid':123};write_log_proof(run,summary,'[2026-10-25 05:00:00.000 -06:00] [INF] [1] Main: Jellyfin version: '+minor+'.0\n[2026-10-25 05:00:00.001 -06:00] [INF] [1] Main: Loaded assembly Jellyfin.Plugin.Velvetfin, Version=1.2.0.20\n')
            for path in run.iterdir():self.inputs[path.relative_to(self.root).as_posix()]=evidence.sha(path.read_bytes())
            refs={'summary':self.write(run/'run-summary.json',summary),'offline':self.write(run/'offline-receipt.json',{'passed':True,'sampleCount':1,'externalConnections':[],'ownedPids':[123]})}
            bundle=self.root/'.test-results/rig-inputs'/minor;consumed={}
            for name in evidence.FROZEN_INPUTS:
                data=(ROOT/name).read_bytes() if name=='tools/unit-inputs.json' else b'unit-only frozen executable source'
                reference=self.write(bundle/name,None,data);consumed[reference['path']]=reference['sha256']
            wrapper=self.write(bundle/'tools/rig/frozen_python.py',None,b'unit-only frozen Python bootstrap');consumed[wrapper['path']]=wrapper['sha256']
            execution_path=self.root/'.test-results/server-string-runs'/minor/'execution.json';imports_path=execution_path.parent/'native-python-imports.json'
            def imports(names,script):
                return {'schema':'frozen-python-imports/v1','workspaceRoot':str(self.root),'bundle':str(bundle),'imports':{(bundle/name).relative_to(self.root).as_posix():consumed[(bundle/name).relative_to(self.root).as_posix()] for name in names},'executedScripts':{(bundle/script).relative_to(self.root).as_posix():consumed[(bundle/script).relative_to(self.root).as_posix()]},'liveWorkspaceImports':[]}
            native=imports(['tools/rig/frozen_python.py','tools/release_evidence.py'],'tools/rig/rig.py');worker=imports(['tools/rig/frozen_python.py','tools/rig/execute_worker.py','tools/rig/run_matrix.py','tools/release_evidence.py'],'tools/rig/execute_worker.py')
            reference=self.write(imports_path,native);consumed[reference['path']]=reference['sha256']
            execution={'passed':True,'exitCode':0,'receiptDirectory':str(run),'identity':self.identity,'command':['python','-u',str(bundle/'tools/rig/frozen_python.py'),'--bundle',str(bundle),'--script',str(bundle/'tools/rig/rig.py'),'--imports-output',str(imports_path),'--','--browser-entry','server-string-cli.js'],'consumed_inputs':consumed,'nativePythonImports':native,'workerPythonImports':worker,'pythonIsolationErrors':[]};refs['execution']=self.write(execution_path,execution)
            records=[{'id':case} for case in evidence.CASES];refs['receipt']=self.write(run/'journeys/server-string-receipt.json',{'schema_version':1,'passed':True,'complete':True,'diagnosticOnly':False,'requiredCases':117,'environment':{'runtimeVersion':minor,'engine':'chromium','layout':'desktop'},'results':records})
            for record in records:
                reference=self.write(run/'journeys'/('server-string-'+record['id'].replace('/','-')+'.json'),record);tests.append({'passed':True,'caseId':record['id'],'behaviours':[evidence.BEHAVIOURS[record['id']]],'server_string_evidence':{**refs,'record':reference}})
        return {'tests':tests,'consumed_inputs':self.inputs}
    def test_complete_unique_468_floor_is_independent_of_grouped_behavior_ids(self):
        proof=self.lane()
        # Only denominator/runtime input validation is under test here; the
        # independently tested actual body/DOM validator is explicitly isolated.
        with patch.object(evidence,'record_errors',return_value=[]):
            self.assertEqual(evidence.gaps(self.root,proof,self.identity),[])
            proof['tests'][-1]=deepcopy(proof['tests'][0]);self.assertTrue(any('duplicate' in gap for gap in evidence.gaps(self.root,proof,self.identity)));self.assertTrue(any('Missing 1' in gap for gap in evidence.gaps(self.root,proof,self.identity)))
    def frozen_execution(self):
        proof=self.lane();path=self.root/proof['tests'][0]['server_string_evidence']['execution']['path'];return json.loads(path.read_bytes()),path
    def qualify_python(self,execution,path):return evidence.frozen_python_bundle(execution,path,self.root,self.inputs)
    def rebind_native_imports(self,execution):
        reference=self.write(Path(execution['command'][8]),execution['nativePythonImports']);execution['consumed_inputs'][reference['path']]=reference['sha256']
    def test_frozen_unit_manifest_must_exist_and_be_bound_by_both_execution_and_lane(self):
        execution,path=self.frozen_execution();bundle=Path(execution['command'][4]);manifest=bundle/'tools/unit-inputs.json';relative=manifest.relative_to(self.root).as_posix();original=manifest.read_bytes()
        self.assertEqual(self.qualify_python(execution,path),bundle)
        changed=deepcopy(execution);del changed['consumed_inputs'][relative]
        with self.assertRaisesRegex(ValueError,'unit manifest'):self.qualify_python(changed,path)
        digest=self.inputs.pop(relative)
        try:
            with self.assertRaisesRegex(ValueError,'unit-inputs.json'):self.qualify_python(execution,path)
        finally:self.inputs[relative]=digest
        manifest.write_bytes(original+b'\n')
        with self.assertRaisesRegex(ValueError,'unit-inputs.json'):self.qualify_python(execution,path)
        manifest.unlink();live=self.root/'tools/unit-inputs.json';live.parent.mkdir(parents=True);live.write_bytes(original)
        with self.assertRaises(FileNotFoundError):self.qualify_python(execution,path)
    def test_exact_frozen_wrapper_flags_bundle_script_and_output_are_required(self):
        execution,path=self.frozen_execution();bundle=Path(execution['command'][4]);self.assertEqual(self.qualify_python(execution,path),bundle)
        for index,value in [(1,'-i'),(2,str(bundle/'tools/rig/rig.py')),(3,'--script'),(4,str(self.root)),(5,'--bundle'),(6,str(bundle/'tools/rig/run_matrix.py')),(7,'--output'),(8,str(path.parent/'other-imports.json')),(9,'--other')]:
            changed=deepcopy(execution);changed['command'][index]=value
            with self.subTest(index=index),self.assertRaises(ValueError):self.qualify_python(changed,path)
        changed=deepcopy(execution);changed['command']=['python','-u',str(bundle/'tools/rig/rig.py'),'--browser-entry','server-string-cli.js']
        with self.assertRaises(ValueError):self.qualify_python(changed,path)
    def test_actual_native_and_worker_import_proofs_cannot_be_missing_live_changed_or_unconsumed(self):
        execution,path=self.frozen_execution();bundle=Path(execution['command'][4]);self.assertEqual(self.qualify_python(execution,path),bundle)
        for key in ['nativePythonImports','workerPythonImports']:
            for edit in [lambda r:r.update(schema='unproven'),lambda r:r.update(workspaceRoot=str(self.root.parent)),lambda r:r.update(bundle=str(bundle.parent)),lambda r:r.update(liveWorkspaceImports=[{'module':'release_evidence','path':str(self.root/'tools/release_evidence.py')}]),lambda r:r.update(imports={}),lambda r:r.update(executedScripts={}),lambda r:r['executedScripts'].update({(bundle/'tools/rig/run_matrix.py').relative_to(self.root).as_posix():'a'*64}),lambda r:r['imports'].update({'tools/release_evidence.py':'a'*64}),lambda r:r['imports'].update({next(iter(r['imports'])):'0'*64})]:
                changed=deepcopy(execution);edit(changed[key]);self.rebind_native_imports(changed)
                with self.subTest(key=key,edit=edit),self.assertRaises(ValueError):self.qualify_python(changed,path)
            changed=deepcopy(execution);del changed[key]
            self.rebind_native_imports(execution)
            with self.subTest(missing=key),self.assertRaises(KeyError):self.qualify_python(changed,path)
        for name in [next(iter(execution['nativePythonImports']['imports'])),next(iter(execution['workerPythonImports']['imports'])),(bundle/'tools/rig/rig.py').relative_to(self.root).as_posix(),Path(execution['command'][8]).relative_to(self.root).as_posix()]:
            changed=deepcopy(execution);del changed['consumed_inputs'][name]
            with self.subTest(unconsumed=name),self.assertRaises(ValueError):self.qualify_python(changed,path)
        changed=deepcopy(execution);changed['nativePythonImports']['workspaceRoot']=str(self.root.parent)
        with self.assertRaises(ValueError):self.qualify_python(changed,path)
        for key in ['pythonIsolationErrors']:
            changed=deepcopy(execution);del changed[key]
            with self.assertRaises(ValueError):self.qualify_python(changed,path)
        source=bundle/'tools/rig/frozen_python.py';source.write_bytes(b'changed frozen source')
        with self.assertRaises(ValueError):self.qualify_python(execution,path)
    def test_partial_diagnostic_stale_identity_or_changed_frozen_source_cannot_claim_full_lane(self):
        proof=self.lane();first=proof['tests'][0]['server_string_evidence'];receipt=self.root/first['receipt']['path'];raw=json.loads(receipt.read_bytes());raw['diagnosticOnly']=True;first['receipt'].update(self.write(receipt,raw))
        self.assertTrue(any('Diagnostic or incomplete' in gap for gap in evidence.gaps(self.root,proof,self.identity)))
        raw['diagnosticOnly']=False;first['receipt'].update(self.write(receipt,raw))
        expected={**self.identity,'zipSha256':'d'*64};self.assertTrue(any('sealed ZIP differs' in gap for gap in evidence.gaps(self.root,proof,expected)))
        bundle=self.root/'.test-results/rig-inputs/12.0';(bundle/evidence.FROZEN_INPUTS[0]).write_bytes(b'changed frozen source');self.assertTrue(any('unbound' in gap for gap in evidence.gaps(self.root,proof,self.identity)))
    def test_current_positive_summary_cannot_relabel_a_different_actual_native_runtime(self):
        proof=self.lane();reference=proof['tests'][0]['server_string_evidence']['summary'];path=self.root/reference['path'];summary=json.loads(path.read_bytes());run=path.parent
        write_log_proof(run,summary,'[2026-10-25 05:00:00.000 -06:00] [INF] [1] Main: Jellyfin version: 12.1.0\n[2026-10-25 05:00:00.001 -06:00] [INF] [1] Main: Loaded assembly Jellyfin.Plugin.Velvetfin, Version=1.2.0.20\n');reference.update(self.write(path,summary))
        for file in run.iterdir():
            if file.is_file():self.inputs[file.relative_to(self.root).as_posix()]=evidence.sha(file.read_bytes())
        with patch.object(evidence,'record_errors',return_value=[]):self.assertTrue(any('native log runtime version differs' in gap for gap in evidence.gaps(self.root,proof,self.identity)))
    def test_value_mapping_keeps_both_rtl_and_combining_cases_and_all_new_url_ids(self):
        self.assertEqual(len(evidence.CASES),117);self.assertEqual(evidence.BEHAVIOURS['names/04'],evidence.BEHAVIOURS['names/05']);self.assertEqual(evidence.BEHAVIOURS['names/06'],evidence.BEHAVIOURS['names/07']);self.assertEqual([evidence.BEHAVIOURS[family+'/11'] for family in evidence.FAMILIES],[f'VF-{449+i:04}' for i in range(9)])


if __name__=='__main__':
    files=[Path(__file__),ROOT/'tools/server_string_evidence.py',*[ROOT/'tools'/name for name in ['release_evidence.py','release_counts.py','journey_evidence.py','server_log_evidence.py','provider_evidence.py','corpus_evidence.py','rig/offline_providers.py','rig/server_log.py','test_server_log_evidence.py','test_result_receipt.py']],ROOT/'tools/fixtures/jellyfin/library-provider-options-12.2.json',ROOT/'plugin/tools/rig/e2e/native-warning-allowlist.json',ROOT/'plugin/tests/behaviours.yaml',ROOT/'tools/rig/runtime-registry.json'];before=capture_inputs(files);result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(StringEvidence));changed=before!=capture_inputs(files)
    write_receipt(ROOT/'.test-results/server-string-tooling-verification.json',{'passed':result.wasSuccessful() and not changed,'tests':result.records,'consumed_inputs':before,'changedInputs':changed,'scope':'Independent validator unit fixtures; no full native execution claim'})
    raise SystemExit(0 if result.wasSuccessful() and not changed else 1)
