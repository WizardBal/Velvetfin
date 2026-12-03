import base64
"""Atomic fault/recovery evidence must retain every actual runtime/case pair."""
import copy,hashlib,json,tempfile,unittest,subprocess,sys,shutil
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from release_evidence import ROOT,sha256
import corpus_evidence as evidence
from test_server_log_evidence import write_log_proof,PROVIDER_FILES
from rig.run_matrix import required_jobs

def synthetic_confirmed_preference_ack(record):
    origin = 'http://127.0.0.1'
    preference_path = '/DisplayPreferences/velvetfin'
    path = preference_path + '?userId=user&client=velvetfin'
    url = origin + path
    purpose = 'confirmed-preferences-write-malformed-ack'
    malformed = b'{"truncated":'
    digest = hashlib.sha256(malformed).hexdigest()
    before = {'Id':'velvetfin','CustomPrefs':{'hero':'random','unrelated':'preserve'}}
    updated = {'Id':'velvetfin','CustomPrefs':{'hero':'latest','unrelated':'preserve'}}
    body = json.dumps(updated)
    read_transport = {'requestGuid':'read','responseGuid':'read-response',
                      'timing':{'startTime':30,'responseStart':1,'responseEnd':3}}
    write_transport = {'requestGuid':'write','responseGuid':'write-response',
                       'timing':{'startTime':40,'responseStart':3,'responseEnd':5}}
    read = {'url':url,'requestedAt':30,'completedAt':33,'status':200,'readable':True,'pending':False}
    get = {'url':url,'method':'GET','status':200,'at':30,'requestGuid':'read','preferenceRead':read}
    post = {'url':url,'method':'POST','status':200,'at':40,'requestGuid':'write','body':body}
    marker = {'x-velvetfin-test-upstream-status':'204','x-velvetfin-test-fault':'1',
              'x-velvetfin-test-body-sha256':digest}
    upstream = {'status':204,'receivedAt':42,'bytes':0,'sha256':hashlib.sha256(b'').hexdigest(),
                'headersSha256':{'server':'a'*64}}
    config = {'origin':origin,'method':'POST','status':200,'ruleId':1,'digest':digest,'purpose':purpose,
              'preferencePath':preference_path,'userId':'user'}
    clone = {'url':url,'method':'POST','status':200,'ruleId':'1','purpose':purpose,'upstreamStatus':204,
             'contentType':'application/json','startedAt':43,'finishedAt':46,'bytesReadByObserver':len(malformed),
             'sha256':digest,'digestHeader':digest,'kind':'test-observer-native-response-clone',
             'nativeUIBodyReadClaimed':False,'bodyUsedBefore':False,'bodyUsedAfter':False,'complete':True}
    fault = {'path':path,'method':'POST','status':200,'upstreamStatus':204,'ruleId':1,'at':41,
             'kind':'malformed','injected':True,'ackMutationApplied':True,'upstreamResponse':upstream,
             'responseReceivedAt':42,'respondedAt':43,'responseFinished':True,'responseFinishedAt':44,
             'responseHeaders':marker,'responseBytes':len(malformed),'responseSha256':digest,
             'requestBodyBytes':len(body.encode()),'requestBodySha256':hashlib.sha256(body.encode()).hexdigest()}
    record.update(
        cloneObserver={'config':config,'errors':[],'capture':{'config':copy.deepcopy(config),'records':[clone],'transportErrors':[]}},
        target={'armedAt':10,'pattern':preference_path,'method':'POST','hits':1,'consumerRequests':[post]},
        requests=[get,post],faults=[fault],faultClearedAt=100,
        saveAttempt={'startedAt':20,'finishedAt':50,'selected':'latest'},
        consumerResponses=[
            {'url':url,'method':'GET','status':200,'faultId':None,'transport':read_transport},
            {'url':url,'method':'POST','status':200,'faultId':'1','transport':write_transport,
             'headers':dict(marker),'bytes':len(malformed),'sha256':digest},
        ],
        server={'before':{'preferences':before},'during':{'preferences':updated},'after':{'preferences':copy.deepcopy(updated)}},
        ackWriteProof={'priorConfirmedRead':dict(read,transport=copy.deepcopy(read_transport)),
                       'write':dict(post,transport=copy.deepcopy(write_transport)),'upstream':copy.deepcopy(upstream),
                       'editedKey':'hero','expectedValue':'latest','actualValue':'latest','unrelatedKeysPreserved':True})
    record.setdefault('setup', {'bootstrap':{'userId':'user'}})
    retry = {'url':url,'method':'POST','status':204,'at':110}
    record['requests'].append(retry)
    record.setdefault('recovered',{})['operationRequests'] = [retry]

class AuthorizationMembershipTests(unittest.TestCase):
    def test_hidden_only_shared_and_visible_membership(self):
        items=[{'Id':'hidden-only'},{'Id':'shared'},{'Id':'visible-only'}]
        views=[{'Id':'HIDDEN'},{'Id':'VISIBLE'}]
        memberships={'hidden':[{'Id':'hidden-only'},{'Id':'shared'}], 'visible':[{'Id':'visible-only'},{'Id':'SHARED'}]}
        self.assertEqual(evidence.authorization_membership(items,views,['hidden'],memberships),{'shared','visibleonly','visible'})
        with self.assertRaisesRegex(ValueError,'membership query missing'):
            evidence.authorization_membership(items,views,['hidden'],{'hidden':memberships['hidden']})

def synthetic_preference_recovery(record,service_tiles=False):
    """Synthetic adversarial control only; never a native execution receipt."""
    from test_discovery_evidence import native_document
    actor='user';base='http://127.0.0.1';url=base+'/DisplayPreferences/velvetfin?userId=user&client=velvetfin';home=base+'/web/#/home';status=[401,503,200][record['variant']]
    payload=b'{"truncated":' if record['variant']==2 else json.dumps({'error':'injected owned-loopback fault','ruleId':1},separators=(',',':')).encode();digest=hashlib.sha256(payload).hexdigest()
    script=r'''process.env.TZ='UTC';const {readOracle}=require(process.argv[1]);const crypto=require('node:crypto');(async()=>{async function build(nowMs){let rows=[];const get=async route=>{const u=new URL(route,'http://127.0.0.1');const movies=u.pathname==='/Items'&&u.searchParams.get('IncludeItemTypes')==='Movie'&&u.searchParams.has('MinPremiereDate');const items=movies?[1,2,3].map(i=>({Id:'item'+i,Type:'Movie',PremiereDate:'1970-01-01T00:00:00Z'})):[];const body={Items:items,TotalRecordCount:items.length},rawBody=JSON.stringify(body);rows.push({url:u.href,method:'GET',status:200,userId:'user',startedAt:3,finishedAt:4,rawBody,rawBodySha256:crypto.createHash('sha256').update(rawBody).digest('hex'),body});return body};const config={Rows:'recent,genres'},prefs={CustomPrefs:{hero:'latest'}},model=await readOracle({get,userId:'user',settings:{},config,prefs,requireComplete:true,nowMs});return{rows,model}}process.stdout.write(JSON.stringify({baseline:await build(1),recovery:await build(121)}));})().catch(e=>{process.stderr.write(String(e));process.exit(1)});'''
    if service_tiles:
        script=script.replace("const items=movies?", "const services=u.pathname==='/Items'&&u.searchParams.get('IncludeItemTypes')==='Movie,Series'&&u.searchParams.get('SortBy')==='DateCreated,SortName';const items=services?[{Id:'show1',Type:'Series',Studios:[{Name:'Netflix'}]}]:movies?").replace("Rows:'recent,genres'","Rows:'recent,genres,services',ServiceStyle:'tiles'")
    generated=json.loads(subprocess.run(['node','-e',script,str(ROOT/'plugin/tools/rig/e2e/j08-rows.js')],check=True,capture_output=True,text=True,encoding='utf-8').stdout)
    root={'visible':True,'owner':actor,'hero':1,'errorRows':0,'rows':{'recent':['item1','item2','item3']}}
    def document(at):
        snap={'at':at,'url':home,'userId':actor,'roots':[copy.deepcopy(root)]}
        return {'current':snap,'nativeDocument':native_document(snap,loader='loader',frame='frame',origin=1)}
    fault={'ruleId':1,'kind':'malformed' if record['variant']==2 else 'status','injected':True,'method':'GET','status':status,'path':'/DisplayPreferences/velvetfin?userId=user&client=velvetfin','at':30,'responseFinishedAt':34,'responseSha256':digest}
    req={'url':url,'method':'GET','at':29,'requestGuid':'guid-fault','nativeRequestId':'native-fault'}
    recovery={'url':url,'method':'GET','at':110,'status':200,'requestGuid':'guid-recovery','nativeRequestId':'native-recovery'}
    native={'url':url,'method':'GET','requestId':'native-fault','frameId':'frame','loaderId':'loader','requestTimestamp':1,'initiator':{'stack':{'callFrames':[{'url':base+'/web/velvetfin/velvetfin.js'}]}}}
    raw={'url':url,'method':'GET','status':status,'at':31,'requestTimestamp':1,'requestId':'native-fault','frameId':'frame','loaderId':'loader','faultId':'1','headers':{'x-velvetfin-test-fault':'1'},'bytes':len(payload),'base64':base64.b64encode(payload).decode(),'sha256':digest,'nativeBody':{'complete':True,'noRefetch':True,'durableMessages':True,'readBy':'direct native CDP Network.getResponseBody; no HTTP refetch','requestId':'native-fault','loaderId':'loader','requestLoaderId':'loader','requestFrameId':'frame','responseFrameId':'frame','responseTimestamp':2,'loadingFinishedTimestamp':3,'startedAt':32,'finishedAt':33,'playwrightRequestGuid':'guid-fault'}}
    recovered_bytes=json.dumps({'CustomPrefs':{'hero':'latest'}},separators=(',',':')).encode();recovered=copy.deepcopy(raw);recovered.update(status=200,at=112,requestId='native-recovery',faultId=None,headers={},bytes=len(recovered_bytes),base64=base64.b64encode(recovered_bytes).decode(),sha256=hashlib.sha256(recovered_bytes).hexdigest());recovered['nativeBody'].update(requestId='native-recovery',startedAt=113,finishedAt=114,playwrightRequestGuid='guid-recovery')
    record.update(preferenceBaseline=document(15),preferenceBeforeClear=document(60),preferenceAfterClear=document(130),preferenceExpectedRows=['recent'],authorizedIds=['item1','item2','item3'],nativePreferenceCaptureErrors=[],nativePreferenceRequests=[native,{'url':url,'method':'GET','requestId':'native-recovery','frameId':'frame','loaderId':'loader','requestTimestamp':1}],consumerResponses=[raw,recovered],server={phase:{'settings':{},'preferences':{'CustomPrefs':{'hero':'latest'}}} for phase in ('before','during','after')})
    record['faults']=[fault];record['unreadablePreferenceProof']['faults']=[fault];record['requests'].extend([req,recovery]);record['preferenceFullRequests']=copy.deepcopy(record['requests']);record['saveAttempt'].update(previous='latest',selected='random',actualSelected='random',panelClosed=True,selectedAt=21,doneStartedAt=22,doneCompletedAt=23,ui={'selectCount':1,'doneCount':1,'selectVisible':True,'selectEnabled':True,'doneVisible':True,'doneEnabled':True})
    native['asyncStack']={'enabled':True,'maxDepth':32,'commands':[{'method':'Debugger.enable','response':{}},{'method':'Debugger.setAsyncCallStackDepth','params':{'maxDepth':32},'response':{}}],'parentReads':[]};native['resolvedInitiator']=copy.deepcopy(native['initiator']);retry_native=record['nativePreferenceRequests'][1];retry_native['initiator']=copy.deepcopy(native['initiator']);retry_native['resolvedInitiator']=copy.deepcopy(native['initiator']);retry_native['asyncStack']=copy.deepcopy(native['asyncStack'])
    config={'Rows':'recent,genres'};prefs=record['server']['before']['preferences'];oracle=copy.deepcopy(generated['baseline']['model']);oracle.update(config=config,settings={},prefs=prefs,off=[]);fresh=copy.deepcopy(generated['recovery']['model']);fresh['off']=[];coverage={'recent':{'enabled':True,'withContent':['recent'],'empty':[]},'genres':{'enabled':True,'withContent':[],'empty':[]}}
    snap={'rootCount':1,'activeRootCount':1,'rows':[{'key':'recent','skeleton':False,'error':False,'ids':['item1','item2','item3']}]}
    if service_tiles:
        config.update(Rows='recent,genres,services',ServiceStyle='tiles');oracle['config']=copy.deepcopy(config);coverage['services']={'enabled':True,'withContent':['services'],'empty':[]}
        snap['rows'].append({'key':'services','skeleton':False,'error':False,'ids':[],'service':{'style':'tiles','controls':[{'kind':'tiles','name':'Netflix','expanded':'false','controls':'panel'}],'panel':{'id':'panel','hidden':True,'name':'','ids':[]}}})
    record.update(preferenceScenario={'kind':'same-document-retry','variant':record['variant']},preferenceOracle=copy.deepcopy(oracle),preferenceRecoveryOracle=copy.deepcopy(fresh),preferenceOracleClock={'nowMs':1,'timeZone':'UTC'},preferenceRecoveryOracleClock={'nowMs':121,'timeZone':'UTC'},preferenceOracleCoverage=copy.deepcopy(coverage),preferenceRecoveryOracleCoverage=copy.deepcopy(coverage),preferenceBaselineRows=copy.deepcopy(snap),preferenceRecoveredRows=copy.deepcopy(snap),preferenceRecoverySettlement=[{'action':'capture','at':115,'origin':{'url':home,'timeOrigin':1,'userId':actor}},{'action':'settled','at':120}])
    def read(phase,route,body,start,user='user'):
        raw=json.dumps(body,separators=(',',':'));return {'phase':phase,'userId':user,'url':base+route,'method':'GET','status':200,'startedAt':start,'finishedAt':start+1,'rawBody':raw,'rawBodySha256':hashlib.sha256(raw.encode()).hexdigest(),'body':copy.deepcopy(body)}
    prefroute='/DisplayPreferences/velvetfin?userId=user&client=velvetfin'
    initial=[dict(row,phase='oracle') for row in generated['baseline']['rows']];later=[dict(row,phase='oracle-recovered',startedAt=122,finishedAt=123) for row in generated['recovery']['rows']]
    record['preferenceReads']=[read('admin-config','/Plugins/config',config,1,'admin'),read('settings','/Velvetfin/Settings',{},2),*initial,read('before',prefroute,prefs,5),read('during',prefroute,prefs,45),read('settings-recovered','/Velvetfin/Settings',{},105),*later,read('after',prefroute,prefs,125)]

def synthetic_selected_recovery(record,service_tiles=False):
    """Synthetic adversarial evidence; never an actual Native run."""
    from test_discovery_evidence import native_document
    actor='user';other='other';base='http://127.0.0.1';home=base+'/web/#/home'
    temp={'variant':1,'unreadablePreferenceProof':{},'requests':[],'saveAttempt':{},'target':{'armedAt':10}}
    synthetic_preference_recovery(temp,service_tiles=service_tiles)
    routes={'settings':'/Velvetfin/Settings','views':'/Users/user/Views','items':'/Items?userId=user'};route=routes[record['endpoint']];url=base+route
    prefs=temp['server']['before']['preferences'];other_prefs={'CustomPrefs':{'private':'second'}};settings={};config=temp['preferenceOracle']['config']
    def document(at,loader='loader',origin=11):
        snap={'at':at,'url':home,'userId':actor,'roots':[{'owner':actor,'visible':True,'hero':1,'errorRows':0,'rows':{'recent':['item1','item2','item3']}}]}
        return {'current':snap,'nativeDocument':native_document(snap,loader=loader,frame='frame',origin=origin),'snapshots':[]}
    def read(phase,route,body,at,user=actor):
        raw=json.dumps(body,separators=(',',':'));return {'phase':phase,'userId':user,'url':base+route,'method':'GET','status':200,'startedAt':at,'finishedAt':at+1,'rawBody':raw,'rawBodySha256':hashlib.sha256(raw.encode()).hexdigest(),'body':copy.deepcopy(body)}
    pref=lambda who:'/DisplayPreferences/velvetfin?userId='+who+'&client=velvetfin'
    reads=[read('baseline-current',pref(actor),prefs,2),read('baseline-other',pref(other),other_prefs,2,other),read('baseline-config','/Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration',config,2,'admin'),read('baseline-settings','/Velvetfin/Settings',settings,2),read('baseline-authorization','/Items?userId=user&Recursive=true&Limit=150000&EnableTotalRecordCount=true',{'Items':[{'Id':'item1'},{'Id':'item2'},{'Id':'item3'}],'TotalRecordCount':3},2),read('baseline-authorization','/Users/user/Views',{'Items':[]},2)]
    reads += [dict(row,phase='baseline-oracle') for row in temp['preferenceReads'] if row['phase']=='oracle']
    reads += [read('during-current',pref(actor),prefs,60),read('during-other',pref(other),other_prefs,60,other),read('after-current',pref(actor),prefs,140),read('after-other',pref(other),other_prefs,140,other),read('recovery-settings','/Velvetfin/Settings',settings,121)]
    reads += [dict(row,phase='recovery-oracle') for row in temp['preferenceReads'] if row['phase']=='oracle-recovered']
    data=[(503,b'{"error":"owned"}','fault',29),(200,b'{"ok":true}','retry',110)];entries=[];responses=[];natives=[];requests=[]
    for status,raw,tag,at in data:
        digest=hashlib.sha256(raw).hexdigest();guid='guid-'+tag;native='native-'+tag
        entries.append({'operation':route,'guid':guid,'responseGuid':'response-'+tag,'startedAt':at,'finishedAt':at+2,'terminal':'finished','status':status,'bodyValid':True,'bodyBytes':len(raw),'bodyBase64':base64.b64encode(raw).decode(),'bodySha256':digest,'bodyCompletedAt':at+2})
        requests.append({'url':url,'method':'GET','status':status,'at':at,'requestGuid':guid,'nativeRequestId':native})
        natives.append({'url':url,'method':'GET','requestId':native,'frameId':'frame','loaderId':'loader','requestTimestamp':1})
        responses.append({'faultId':'1' if status==503 else None,'headers':{'x-velvetfin-test-fault':'1'} if status==503 else {},'url':url,'method':'GET','status':status,'at':at+1,'requestTimestamp':1,'requestId':native,'frameId':'frame','loaderId':'loader','bytes':len(raw),'base64':base64.b64encode(raw).decode(),'sha256':digest,'nativeBody':{'complete':True,'noRefetch':True,'durableMessages':True,'readBy':'direct native CDP Network.getResponseBody; no HTTP refetch','requestId':native,'loaderId':'loader','requestLoaderId':'loader','requestFrameId':'frame','responseFrameId':'frame','responseTimestamp':2,'loadingFinishedTimestamp':3,'startedAt':at+1,'finishedAt':at+2,'playwrightRequestGuid':guid,'playwrightResponseGuid':'response-'+tag}})
    failed,retry=entries;fault={'ruleId':1,'injected':True,'method':'GET','status':503,'path':route,'at':30,'responseSha256':failed['bodySha256']}
    snap=temp['preferenceBaselineRows'];recovered_snap=copy.deepcopy(snap)
    if service_tiles:
        row=recovered_snap['rows'][1];row['service']['controls'][0]['expanded']='true';row['service']['panel'].update(hidden=False,name='Netflix',ids=['show1']);row['ids']=['show1']
        auth=next(r for r in reads if r['phase']=='baseline-authorization' and '/Items?' in r['url']);auth['body']['Items'].append({'Id':'show1'});auth['body']['TotalRecordCount']+=1;auth['rawBody']=json.dumps(auth['body'],separators=(',',':'));auth['rawBodySha256']=hashlib.sha256(auth['rawBody'].encode()).hexdigest()
    viewport={'uid':actor,'timeOrigin':11,'now':107,'at':118,'viewport':{'width':1000,'height':800},'hero':{'id':'item1','title':'title','bounds':{'left':0,'right':500,'top':0,'bottom':300,'width':500,'height':300},'style':{'display':'block','visibility':'visible','opacity':1,'hidden':False,'ancestors':[{'display':'block','visibility':'visible','opacity':1}]}},'visible':[{'key':'recent','ids':['item1','item2','item3']}],'rejections':[]}
    baseline_viewport=copy.deepcopy(viewport);baseline_viewport.update(timeOrigin=1,now=8,at=9)
    baseline={'document':document(5,loader='baseline-loader',origin=1),'captureStartedAt':8,'captureFinishedAt':9,'at':9,'prefs':prefs,'otherPrefs':other_prefs,'settings':settings,'config':config,'oracle':{k:v for k,v in temp['preferenceOracle'].items() if k not in ('config','settings','prefs','off')},'nowMs':1,'timeZone':'UTC','snapshot':snap,'viewport':baseline_viewport,'expectedVisible':['recent']}
    lazy={'oracle':{k:v for k,v in temp['preferenceRecoveryOracle'].items() if k!='off'},'nowMs':121,'timeZone':'UTC','snapshot':recovered_snap}
    record.update(faultClearedAt=100,authorizedIds=['item1','item2','item3']+(['show1'] if service_tiles else []),faults=[fault],requests=requests,consumerResponses=responses)
    record['target'].update(armedAt=10,pattern=route.split('?')[0],method='GET',consumerRequests=[requests[0]])
    record['recovered']['operationRequests']=[requests[1]]
    record['autoRecovery']={'secondActor':other,'baseline':baseline,'before':document(60),'after':document(150),'faultClearedAt':100,'faultedOperation':{'operation':route,'requestGuid':failed['guid'],'responseGuid':failed['responseGuid'],'bodySha256':failed['bodySha256'],'ruleId':1},'faultRequests':[failed],'retry':retry,'requests':[retry],'nativeRequests':natives,'nativeCaptureErrors':[],'duplicates':[],'navigations':[],'nodeStart':10,'browserStart':{'uid':actor,'timeOrigin':11,'now':88,'at':99},'browserEnd':{'rejections':[]},'automatic':{'at':120,'nodeAt':29,'nodeElapsedMs':19,'browserElapsedMs':19,'captureStartedAt':118,'captureFinishedAt':119,'browser':viewport,'document':document(113)},'duringPreferences':{'current':prefs,'other':other_prefs},'afterPreferences':{'current':prefs,'other':other_prefs},'reads':reads,'lazyValidation':lazy}

    if record['endpoint']=='views':
        proof=record['autoRecovery'];root=base+'/web/'
        def witness(entry,req,native,body,kind):
            frames={
                'fetch':[('fetch','node_modules.jellyfin-apiclient.bundle.js'),('getJSON','velvetfin/velvetfin.js')],
                'xhr':[('send','node_modules.axios.bundle.js'),('getUserViews','node_modules.@jellyfin.sdk.bundle.js')],
            }
            initiator={'type':'script','stack':{'callFrames':[{'functionName':fn,'url':root+path} for fn,path in frames[kind]]}}
            entry['nativeRequestId']=native['requestId'];req['type']=kind;native['initiator']=initiator
            body['initiator']=copy.deepcopy(initiator);body['type']={'fetch':'Fetch','xhr':'XHR'}[kind]
        for values in zip(entries,requests,natives,responses):witness(*values,'fetch')
        fault.update(id=2,method='GET');proof['faultedOperation']['viewsFaultId']=fault['id']
        for entry,req,native,body in list(zip(entries,requests,natives,responses)):
            sibling,sibling_request,sibling_native,sibling_body=copy.deepcopy((entry,req,native,body))
            sibling_id=native['requestId']+'-native-ui'
            for key in ('guid','responseGuid'):sibling[key]+='-native-ui'
            sibling_request.update(requestGuid=sibling['guid'],nativeRequestId=sibling_id)
            sibling_native['requestId']=sibling_id;sibling_body['requestId']=sibling_id
            durable=sibling_body['nativeBody'];durable.update(requestId=sibling_id,playwrightRequestGuid=sibling['guid'],playwrightResponseGuid=sibling['responseGuid'])
            for row,keys in ((sibling,('startedAt','finishedAt','bodyCompletedAt')),(sibling_request,('at',)),(sibling_body,('at',)),(durable,('startedAt','finishedAt'))):
                for key in keys:row[key]-=4
            witness(sibling,sibling_request,sibling_native,sibling_body,'xhr')
            proof['faultRequests' if entry['status']==503 else 'requests'].insert(0,sibling)
            requests.append(sibling_request);natives.append(sibling_native);responses.append(sibling_body)
        record['faults'].insert(0,dict(fault,id=1,at=fault['at']-4))

def synthetic_owned_views_fault(record):
    origin='http://127.0.0.1'
    path='/UserViews?userId=user'
    status=401 if record['variant']==0 else 200
    raw=b'{"error":"injected"}' if status==401 else b'{"truncated":'
    digest=hashlib.sha256(raw).hexdigest()
    fault={'requestOwner':'velvetfin','ruleId':1,'method':'GET','status':status,'path':path,
           'injected':True,'at':30,'responseSha256':digest,'kind':'status' if status==401 else 'malformed'}
    ledger={'url':origin+path,'method':'GET','status':status,'type':'fetch','requestGuid':'request-1','nativeRequestId':'native-1','at':29}
    source=origin+'/web/velvetfin/velvetfin.js'
    native={'requestId':'native-1','loaderId':'loader','requestLoaderId':'loader','complete':True,
            'durableMessages':True,'noRefetch':True,'readBy':'direct native CDP Network.getResponseBody; no HTTP refetch',
            'responseTimestamp':2,'loadingFinishedTimestamp':3,'startedAt':32,'finishedAt':33,
            'playwrightRequestGuid':'request-1','playwrightResponseGuid':'response-1','requestFrameId':'main','responseFrameId':'main'}
    response={'url':origin+path,'method':'GET','status':status,'faultId':'1','type':'Fetch','requestId':'native-1',
              'loaderId':'loader','frameId':'main','at':31,'requestTimestamp':1,'bytes':len(raw),'base64':base64.b64encode(raw).decode(),
              'sha256':digest,'nativeBody':native,'initiator':{'type':'script','stack':{'callFrames':[
                  {'url':source,'functionName':'getJSON'},{'url':source,'functionName':''}]}}}
    record.update(faults=[fault],requests=[ledger],consumerResponses=[response],faultClearedAt=100)
    record['target'].update(armedAt=10,pattern='/UserViews',method='GET',consumerRequests=[ledger])
    recovered_body=b'{"Items":[{"Id":"view"}]}'
    retry=dict(ledger,requestGuid='request-retry',nativeRequestId='native-retry',status=200,at=110)
    retry_body=dict(native,requestId='native-retry',loaderId='recovered',requestLoaderId='recovered',
                    startedAt=112,finishedAt=113,playwrightRequestGuid='request-retry',playwrightResponseGuid='response-retry')
    record['requests'].append(retry)
    record['consumerResponses'].append(dict(response,requestId='native-retry',loaderId='recovered',
        faultId=None,at=111,status=200,nativeBody=retry_body,bytes=len(recovered_body),
        base64=base64.b64encode(recovered_body).decode(),sha256=hashlib.sha256(recovered_body).hexdigest()))
    record['recovered'].update(url=origin+'/web/#/home?mq=',uid='user',operationRequests=[dict(retry)])


def synthetic_held_views_fault(record):
    response=record['consumerResponses'][0]
    keys=('requestId','url','method','initiator','requestTimestamp','loaderId','frameId')
    record['nativeHeldViewsRequests']=[{key:response[key] for key in keys}]
    record['faults'][0].update(kind='hold',injected=False,upstreamStatus=200,
                              responseReceivedAt=32,releasedByClearAt=100,delivery='response-delivered',
                              responseBytes=response['bytes'],decodedResponseSha256=response['sha256'])
    response['at']=101
    response['nativeBody'].update(startedAt=102,finishedAt=103)
    record.update(staleDestination='http://127.0.0.1/web/#/mypreferencesmenu',during={'visibleRoots':0})


class CorpusEvidence(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name);self.directory=self.root/'.test-results/rig-receipts/run-1';self.directory.mkdir(parents=True)
        self.identity={'version':'1.2.0.20','sourceSha256':'a'*64,'dllSha256':'b'*64,'zipSha256':'c'*64}
    def tearDown(self):self.temp.cleanup()
    def scripted(self,name='slow-images'):
        return {'id':evidence.case_ids('scripted-recovery')[evidence.SCRIPTED.index(name)],'name':name,'passed':True,'assertions':list(evidence.ASSERTIONS),'requests':[{'requestGuid':'request@image','url':'http://127.0.0.1:8197/Items/movie/Images/Primary','method':'GET','status':200,'at':1000}], 'faults':[{'id':1,'requestGuid':'request@image','url':'http://127.0.0.1:8197/Items/movie/Images/Primary','path':'/Items/movie/Images/Primary','method':'GET','kind':'delay','plannedDelayMs':3000,'at':1001,'completedAt':4001}], 'before':{'CustomPrefs':{'unchanged':'saved'}},'after':{'CustomPrefs':{'unchanged':'saved'}},'observations':{'advancedFrom':'old','advancedTo':'new','finalDom':{'url':'http://127.0.0.1:8197/web/#/home','roots':1,'heroes':1,'cards':8,'loadedCards':8}},'console':[],'badResponses':[],'exceptions':[],'unhandledRejections':[],'unexpected':{'console':[],'responses':[],'exceptions':[]}}
    def test_scripted_unknown_raw_warning_cannot_hide_behind_empty_unexpected(self):
        record=self.scripted();record['console']=[{'type':'warning','text':'[Velvetfin] unknown diagnostic','url':'http://127.0.0.1:8197/velvetfin/velvetfin.js','at':4100}]
        self.assertTrue(evidence.record_errors(record,'scripted-recovery'))
    def test_scripted_all_twelve_label_only_records_fail_independently(self):
        for name in evidence.SCRIPTED:
            record=self.scripted(name);record.update(before={},after={},faults=[]);record['observations']={'claimedScenarioPass':True}
            with self.subTest(name=name):self.assertTrue(evidence.record_errors(record,'scripted-recovery'))
    def scripted_case(self,name):
        """Synthetic raw controls exercise the qualifier; never native evidence."""
        r=self.scripted(name);r.update(requests=[],faults=[],faultResponses=[]);o=r['observations'];o.pop('advancedFrom');o.pop('advancedTo')
        base='http://127.0.0.1:8197'
        def request(route,method='GET',at=1000,status=200,body=None):
            row={'requestGuid':'request@'+str(len(r['requests'])),'url':base+route,'method':method,'at':at,'status':status}
            if body is not None:row['body']=json.dumps({'CustomPrefs':body})
            r['requests'].append(row);return row
        def fault(kind,route,method='GET',at=1000,status=200):
            row=request(route,method,at,status);event={'id':len(r['faults'])+1,'requestGuid':row['requestGuid'],'url':row['url'],'path':route,'kind':kind,'method':method,'at':at+1,'completedAt':at+21}
            if kind=='status':
                body=b'{"error":"injected rig fault"}';event.update(status=503,injected=True,bodySha256=hashlib.sha256(body).hexdigest());row['status']=503
                r['faultResponses'].append({'requestGuid':row['requestGuid'],'faultId':str(event['id']),'url':row['url'],'method':method,'status':503,'sha256':event['bodySha256'],'bytes':len(body),'at':at+10})
            if kind=='delay':event.update(plannedDelayMs=3000,completedAt=at+3001)
            r['faults'].append(event);return event,row
        if name=='new-device-preferences':
            r['before']['CustomPrefs'].update(libsCustom='1',libsHidden='library');r['after']=copy.deepcopy(r['before'])
            o.update(forbiddenIds=['hidden'],failClosedIds=[],finalItemIds=['visible'],preferenceFaultClearedAt=2000)
            fault('status','/DisplayPreferences/velvetfin?userId=actor');request('/DisplayPreferences/velvetfin?userId=actor',at=2100)
        elif name=='preference-write-retry':
            route='/DisplayPreferences/velvetfin?userId=actor'
            f,_=fault('status',route,'POST')
            read=request(route,at=1130)
            r['after']['CustomPrefs']['hero']='random';request(route,'POST',2000,204,r['after']['CustomPrefs'])
            o['failedWriteRead']={'url':f['url'],'method':'GET','status':200,'startedAt':1100,'finishedAt':1200,
                                  'requestGuid':read['requestGuid'],'body':copy.deepcopy(r['before'])}
        elif name=='overlapping-saves':
            f,first=fault('reorder','/DisplayPreferences/velvetfin?userId=actor','POST',1000,204);f.update(responseStatus=204,responseReceivedAt=1010,deliveredAt=1600,completedAt=1600)
            first['body']=json.dumps({'CustomPrefs':{'unchanged':'saved','hero':'latest'}});r['after']['CustomPrefs'].update(hero='latest',rowsOff='gems');second=request('/DisplayPreferences/velvetfin?userId=actor','POST',1601,204,r['after']['CustomPrefs']);o['writes']=[first,second]
        elif name=='account-switch-pending':
            f,_=fault('hold','/Shows/NextUp?userId=old');f.update(responseStatus=200,requestedUserId='old',responseReceivedAt=1100,deliveredAt=2500,completedAt=2500)
            o.update(firstUser='old',secondUser='new',switchedAt=2000,allowedItemIds=['visible'],accountChecks=[{'id':'current-account-home','actual':{'userId':'new','snapshot':{'userId':'new','at':2600,'roots':[{'visible':True,'owner':'new','rows':{'mylist':['visible']}}]},'truth':{'mylist':['visible'],'rewatch':[],'continue':[]}}}])
            request('/Users/old',at=800);request('/Users/new',at=1750);request('/Users/new',at=2050)
            pairs={};o['actualServerPrefsByUser']=pairs
            for uid,initial,final,state in [('old',(900,950),(2700,2750),r['before']),('new',(1800,1900),(2650,2675),{'CustomPrefs':{'unchanged':'second-person','libsHidden':'private-library'}})]:
                pair={'userId':uid};pairs[uid]=pair
                for phase,interval in [('before',initial),('after',final)]:
                    body=copy.deepcopy(state);pair[phase+'Prefs']=body;pair[phase+'Read']={'userId':uid,'url':base+'/DisplayPreferences/velvetfin?userId='+uid+'&client=velvetfin','method':'GET','status':200,'startedAt':interval[0],'finishedAt':interval[1],'rawBody':json.dumps(body),'body':copy.deepcopy(body)}
        elif name in ['slow-images','all-requests-slow']:
            fault('delay','/Items/movie/Images/Primary' if name=='slow-images' else '/Items');o.update(advancedFrom='old',advancedTo='new',realElapsedMs=3000)
        elif name=='offline-twenty-seconds':
            url=base+'/Velvetfin/Settings';request('/Velvetfin/Settings');request('/Velvetfin/Settings',at=22001)
            r['failedRequests']=[{'url':url,'at':2001,'error':'net::ERR_INTERNET_DISCONNECTED'}]
            o['offlineWindow']={'start':2000,'end':22000,'url':url,'cacheMode':'no-store','offlineNavigator':True,'onlineNavigator':True,'onlineBefore':{'url':url,'failed':False,'status':200},'probe':{'url':url,'failed':True},'restored':{'url':url,'failed':False,'status':200},'restoredStatus':200}
        elif name=='abandoned-request':
            _,row=fault('never','/Items');row.pop('status');o['destination']=base+'/web/#/mypreferencesmenu';o['finalDom'].update(url=o['destination'],roots=0,heroes=0)
            o['abandonedRequest']={'requestGuid':row['requestGuid'],'pendingObservedAt':1100,'navigatedAt':1200,'clearedAt':1300,'observedAt':2000}
        elif name=='established-websocket-drop':
            request('/Items');url='ws://127.0.0.1:8197/socket?ApiKey=REDACTED';connection={'id':1,'path':'/socket?ApiKey=REDACTED','kind':'drop-established-websocket','establishedAt':1005,'lastBackendDataAt':1900,'backendBytes':40}
            o['dropped']={'at':2000,'count':1,'connections':[connection],'events':[connection]};r['sockets']=[{'url':url,'createdAt':1000,'closedAt':2010,'receivedFrames':1,'messageTypes':['KeepAlive'],'errors':[]},{'url':url,'createdAt':3000,'closedAt':None,'receivedFrames':1,'messageTypes':['KeepAlive'],'errors':[]}];o['sockets']=r['sockets'];r['bootstrapHandshakes']=[{'url':url,'at':1010,'status':101},{'url':url,'at':3010,'status':101}]
        return r
    def test_three_second_delay_uses_the_measured_monotonic_interval(self):
        record=self.scripted_case('all-requests-slow')
        fault=record['faults'][0]
        fault.update(completedAt=fault['at']+2999,delayElapsedMs=3000.01)
        self.assertEqual(evidence.record_errors(record,'scripted-recovery'),[])
        fault['completedAt']=fault['at']+3001
        for value in [2999.99,True,float('inf')]:
            with self.subTest(value=value):
                fault['delayElapsedMs']=value
                self.assertIn('Scripted all-requests-slow: actual three-second matching request delay missing',evidence.record_errors(record,'scripted-recovery'))

    def test_abandoned_request_requires_ordered_navigation_and_a_full_post_clear_interval(self):
        record=self.scripted_case('abandoned-request')
        proof=record['observations']['abandonedRequest']
        proof['observedAt']=proof['clearedAt']+600
        self.assertEqual(evidence.record_errors(record,'scripted-recovery'),[])
        issue='Scripted abandoned-request: pending request, clear and post-clear DOM chronology not retained'
        for change in ({'navigatedAt':proof['pendingObservedAt']},{'observedAt':proof['clearedAt']+599}):
            with self.subTest(change=change):
                altered=copy.deepcopy(record)
                altered['observations']['abandonedRequest'].update(change)
                self.assertEqual(evidence.record_errors(altered,'scripted-recovery'),[issue])

    def test_scripted_websocket_drop_matches_distinct_upgrades_within_socket_lifetimes(self):
        record=self.scripted_case('established-websocket-drop')
        old,replacement=record['sockets']
        record['sockets'].insert(0,{**old,'createdAt':1614,'closedAt':1685})
        old.update(createdAt=1685,closedAt=2009)
        replacement.update(createdAt=2692)
        record['bootstrapHandshakes']=[{'url':old['url'],'at':at,'status':101} for at in (1621,1698,2701)]
        record['observations']['dropped']['connections'][0].update(establishedAt=1656,lastBackendDataAt=1710)
        self.assertEqual(evidence.record_errors(record,'scripted-recovery'),[])

        def reuse_upgrade(altered):
            altered['sockets'][0].update(createdAt=1670,closedAt=1705)
            altered['bootstrapHandshakes'].pop(0)

        def use_suffix_path(altered):
            for row in altered['sockets']+altered['bootstrapHandshakes']:
                row['url']=row['url'].replace('/socket?','/other/socket?')

        for label,edit,message in [
            ('reused overlapping upgrade',reuse_upgrade,'native101 handshake'),
            ('suffix-only proxy path',use_suffix_path,'proxy drop does not join'),
            ('missing old upgrade',lambda r:r['bootstrapHandshakes'].pop(1),'native101 handshake'),
            ('foreign old upgrade',lambda r:r['bootstrapHandshakes'][1].update(url='ws://127.0.0.1:8198/socket?ApiKey=REDACTED'),'native101 handshake'),
            ('proxy 101 after browser 101',lambda r:r['observations']['dropped']['connections'][0].update(establishedAt=1705),'proxy drop does not join'),
        ]:
            with self.subTest(label=label):
                altered=copy.deepcopy(record)
                edit(altered)
                self.assertTrue(any(message in issue for issue in evidence.record_errors(altered,'scripted-recovery')))

    def test_scripted_preference_retry_requires_the_exact_intermediate_get(self):
        record=self.scripted_case('preference-write-retry')
        self.assertEqual(evidence.record_errors(record,'scripted-recovery'),[])
        for edit in (
            lambda r:r['observations']['failedWriteRead'].update(requestGuid='request@other'),
            lambda r:r['requests'].append({**r['requests'][1],'requestGuid':'request@duplicate'}),
            lambda r:r['requests'][1].update(at=1099),
            lambda r:r['requests'][1].update(status=304),
        ):
            altered=copy.deepcopy(record);edit(altered)
            self.assertTrue(any('intermediate' in issue for issue in evidence.record_errors(altered,'scripted-recovery')))

    def test_scripted_typed_positive_controls_and_each_causal_mutation(self):
        edits={
            'new-device-preferences':lambda r:r['observations']['finalItemIds'].append('hidden'),
            'preference-write-retry':lambda r:r['observations']['failedWriteRead']['body']['CustomPrefs'].update(unchanged='overwritten'),
            'overlapping-saves':lambda r:r['observations']['writes'][1].update(at=1500),
            'account-switch-pending':lambda r:r['observations']['accountChecks'][0]['actual']['truth'].update(mylist=[]),
            'slow-images':lambda r:r['observations'].update(advancedTo='old'),
            'all-requests-slow':lambda r:r['faults'][0].update(completedAt=2000),
            'offline-twenty-seconds':lambda r:r['observations']['offlineWindow']['restored'].update(status=401),
            'abandoned-request':lambda r:r['observations']['abandonedRequest'].update(observedAt=1400),
            'established-websocket-drop':lambda r:r['bootstrapHandshakes'][1].update(status=403)}
        for name,edit in edits.items():
            with self.subTest(name=name):
                record=self.scripted_case(name);self.assertEqual(evidence.record_errors(record,'scripted-recovery'),[])
                edit(record);self.assertTrue(evidence.record_errors(record,'scripted-recovery'))

    def test_scripted_account_switch_rejects_a_fulfill_attempt_without_browser_delivery(self):
        record=self.scripted_case('account-switch-pending')
        held=next(row for row in record['requests'] if row['requestGuid']==record['faults'][0]['requestGuid'])
        held.pop('status')
        self.assertTrue(evidence.record_errors(record,'scripted-recovery'))

    def test_scripted_new_device_cannot_claim_live_browse_from_a_legacy_dom_sample(self):
        record=self.scripted_case('new-device-preferences')
        self.assertEqual(evidence.record_errors(record,'scripted-recovery'),[])
        record['observations']['newDeviceVisibility']={'schema':'scripted-new-device-visibility/v1'}
        self.assertTrue(evidence.record_errors(record,'scripted-recovery'))

    def test_scripted_live_browse_binds_owned_response_complete_membership_and_hover(self):
        from test_discovery_evidence import BASE,UID,native_document,response
        hidden,visible,private,movie,series=[value*32 for value in 'bcdef']
        prefs={'CustomPrefs':{'libsCustom':'1','libsHidden':hidden}}
        route='/DisplayPreferences/velvetfin?userId='+UID+'&client=velvetfin'

        def read(path,body,at=200):
            return {'userId':UID,'method':'GET','status':200,'url':BASE+path,
                    'rawBody':json.dumps(body),'body':body,'startedAt':at,'finishedAt':at+1}

        def parent(identifier,items):
            return read('/Items?userId='+UID+'&ParentId='+identifier+'&Recursive=true&EnableTotalRecordCount=true&Limit=150000',
                        {'Items':items,'TotalRecordCount':len(items)})

        def sample(fragment,at,surface=None,card=None,insertions=None):
            address=BASE+'/web/#'+fragment
            current={'url':address,'at':at,'userId':UID}
            items=[{'surface':surface,'id':card},{'surface':'hover','id':card}] if card else []
            pointers=[{'surface':surface,'id':card,'url':address,'at':at-1,'isTrusted':True,'pointerType':'mouse'}] if surface else []
            browser={**current,'actor':UID,'homeRoots':1,'initialPreferenceKeys':[],'timeOrigin':100,
                     'browseKey':'latestMovies' if '?' in fragment else None,'items':items,'insertions':insertions or [],
                     'pointers':pointers,'activePreviews':[card] if card else []}
            return {'startedAt':at-5,'finishedAt':at+5,'browser':browser,'cardId':card,'pointerStartedAt':at-7,
                    'inputStartedAt':at-8,
                    'document':{'current':current,'nativeDocument':native_document(current)}}

        before=sample('/home',1050)
        blocked=sample('/home?mq=latestMovies',1080,'browse')
        browse=sample('/home?mq=latestMovies',1130,'browse',movie)
        home=sample('/home',1160,'home',series)
        native=response(BASE+route,200,prefs,at=1110)
        native.update(requestTimestamp=2,frameId='main',requestId='native.retry')
        native['nativeBody'].update(requestId='native.retry',requestFrameId='main',responseFrameId='main',
                                    responseTimestamp=3,loadingFinishedTimestamp=4,playwrightRequestGuid='retry')
        failure=response(BASE+route,503,{'error':'injected rig fault'},fault=1,at=1005)
        failure['frameId']='main'
        failed_event={'kind':'status','status':503,'id':1,'url':BASE+route,'requestGuid':'failed',
                      'nativeRequestId':'native.1','bodySha256':failure['sha256'],'respondedAt':1005,'completedAt':1021}
        held={'kind':'hold','url':BASE+route,'requestGuid':'retry','requestedUserId':UID,'responseStatus':200,
              'at':1031,'responseReceivedAt':1036,'deliveredAt':1114}
        retry={'requestGuid':'retry','nativeRequestId':'native.retry','method':'GET','status':200,
               'url':BASE+route,'at':1030,'preferenceRead':{'url':BASE+route,'readable':True,'pending':False,'completedAt':1112}}
        inventory={'views':read('/Users/'+UID+'/Views',{'Items':[{'Id':hidden,'CollectionType':'movies'},
                                                                {'Id':visible,'CollectionType':'mixed'}]}),
                   'settings':read('/Velvetfin/Settings',{'defaultHidden':[]}),
                   'preferences':read(route,prefs),
                   'parents':[parent(hidden,[{'Id':private,'Type':'Movie'}]),
                              parent(visible,[{'Id':movie,'Type':'Movie'},{'Id':series,'Type':'Series'}])]}
        proof={'schema':'scripted-new-device-visibility/v1','actor':UID,'hiddenLibraryId':hidden,'inventory':inventory,
               'before':before,'blocked':blocked,'browse':browse,'home':home,'retryResponse':native,'releasedAt':1100,
               'persisted':read(route,prefs,1180),'otherPreferenceResponses':[],'settingsGuid':'settings'}
        settings_request={'requestGuid':'settings','method':'GET','status':200,'url':BASE+'/Velvetfin/Settings','at':1000}
        record={'before':prefs,'after':prefs,'nativeSession':{'userId':UID,'verified':True},
                'faults':[failed_event,held],'requests':[settings_request,retry],'nativeFaultResponses':[failure],
                'nativeFaultRequests':[{'requestId':request_id,'requestTimestamp':stamp,'url':BASE+route,
                                        'frameId':'main','loaderId':'loader.1'}
                                       for request_id,stamp in [('native.1',0.5),('native.retry',2)]],
                'observations':{'forbiddenIds':[private],'newDeviceVisibility':proof}}
        qualify=evidence.scripted_new_device_visibility_errors
        self.assertEqual(qualify(record),[])
        for name,edit in [
            ('different actor',lambda p:p['blocked']['browser'].update(actor=visible)),
            ('missing parent',lambda p:p['inventory']['parents'].pop()),
            ('missing browser Settings response',lambda p:p.update(settingsGuid='absent')),
            ('wrong response bytes',lambda p:p['retryResponse'].update(sha256='c'*64)),
            ('hold released before Browse',lambda p:p.update(releasedAt=1065)),
            ('missing trusted mouse',lambda p:p['browse']['browser']['pointers'][0].update(isTrusted=False)),
            ('missing Home popup',lambda p:p['home']['browser']['items'].pop()),
            ('Home popup already leaving',lambda p:p['home']['browser']['activePreviews'].clear()),
            ('hidden transient publication',lambda p:p['blocked']['browser']['insertions'].append({'surface':'browse','id':private})),
        ]:
            with self.subTest(case=name):
                changed=copy.deepcopy(record)
                edit(changed['observations']['newDeviceVisibility'])
                self.assertTrue(qualify(changed))
    def test_scripted_exact_known_warning_is_allowed_but_source_text_and_type_are_bound(self):
        entry={'type':'warning','text':'Service Worker registration blocked by Playwright','url':''}
        for changed in [{},{'type':'error'},{'text':entry['text']+' extra'},{'url':'http://127.0.0.1/velvetfin/velvetfin.js'}]:
            record=self.scripted();record['console']=[{**entry,**changed}]
            self.assertEqual(bool(evidence.record_errors(record,'scripted-recovery')),bool(changed))
    def test_account_switch_requires_both_real_preference_pairs_before_and_after_held_delivery(self):
        original=self.scripted_case('account-switch-pending');self.assertEqual(evidence.record_errors(original,'scripted-recovery'),[])
        edits=[lambda r:r['observations'].pop('actualServerPrefsByUser'),lambda r:r['observations']['actualServerPrefsByUser'].pop('new'),lambda r:r['observations']['actualServerPrefsByUser']['new'].update(userId='old'),lambda r:r['observations']['actualServerPrefsByUser']['new']['beforeRead'].update(status=503),lambda r:r['observations']['actualServerPrefsByUser']['new']['beforeRead'].update(url='http://127.0.0.1:8198/DisplayPreferences/velvetfin?userId=new&client=velvetfin'),lambda r:r['observations']['actualServerPrefsByUser']['new']['beforeRead'].update(url='http://127.0.0.1:8197/DisplayPreferences/velvetfin?userId=old&client=velvetfin'),lambda r:r['observations']['actualServerPrefsByUser']['new']['beforeRead'].update(rawBody='{}'),lambda r:r['observations']['actualServerPrefsByUser']['old']['beforeRead'].update(finishedAt=1100),lambda r:r['observations']['actualServerPrefsByUser']['new']['beforeRead'].update(finishedAt=2600),lambda r:r['observations']['actualServerPrefsByUser']['new']['afterRead'].update(startedAt=2499),lambda r:r['observations']['actualServerPrefsByUser']['old']['afterRead'].update(startedAt=2499),lambda r:r['observations']['actualServerPrefsByUser']['new']['afterPrefs']['CustomPrefs'].update(unchanged='changed'),lambda r:r.update(before=copy.deepcopy(r['observations']['actualServerPrefsByUser']['new']['beforePrefs'])),lambda r:r['requests'].__setitem__(slice(None),[row for row in r['requests'] if not row['url'].endswith('/Users/old')])]
        for edit in edits:
            with self.subTest(edit=edit):
                record=copy.deepcopy(original);edit(record);self.assertTrue(evidence.record_errors(record,'scripted-recovery'))
    def test_scripted_request_identity_cannot_be_borrowed_duplicated_or_forged(self):
        edits=[lambda r:r['faults'][0].update(requestGuid='missing'),lambda r:r['requests'].append(copy.deepcopy(r['requests'][0])),lambda r:r['faults'][0].update(nativeRequestId='foreign'),lambda r:r['faults'][0].update(url=r['faults'][0]['url'].replace('8197','8198')),lambda r:r['faults'][0].update(completedAt=True)]
        for edit in edits:
            record=self.scripted();edit(record);self.assertTrue(evidence.record_errors(record,'scripted-recovery'))
    def test_scripted_positive_labels_cannot_hide_native_body_or_identity_capture_failures(self):
        for field in ['nativeFaultCaptureErrors','requestIdentityErrors','cleanupErrors']:
            record=self.scripted_case('preference-write-retry');self.assertEqual(evidence.record_errors(record,'scripted-recovery'),[])
            record[field]=[{'message':'actual native capture failed'}];self.assertTrue(evidence.record_errors(record,'scripted-recovery'))
    def test_account_raw_body_aliases_preserve_boolean_number_types_and_json_number_semantics(self):
        self.assertFalse(evidence.json_equal({'x':True},{'x':1}));self.assertFalse(evidence.json_equal([False],[0]));self.assertTrue(evidence.json_equal({'x':1},{'x':1.0}))
        record=self.scripted_case('account-switch-pending');pair=record['observations']['actualServerPrefsByUser']['new']
        for phase in ['before','after']:
            pair[phase+'Prefs']['RememberIndexing']=True;pair[phase+'Read']['body']['RememberIndexing']=True;pair[phase+'Read']['rawBody']=json.dumps(pair[phase+'Read']['body'])
        self.assertEqual(evidence.record_errors(record,'scripted-recovery'),[]);pair['beforeRead']['body']['RememberIndexing']=1;self.assertTrue(evidence.record_errors(record,'scripted-recovery'))
    def test_scripted_marked_body_requires_one_response_from_the_same_request(self):
        for edit in [lambda r:r['faultResponses'][0].pop('requestGuid'),lambda r:r['faultResponses'][0].update(requestGuid='another-hit'),lambda r:r['faultResponses'].append(copy.deepcopy(r['faultResponses'][0]))]:
            record=self.scripted_case('preference-write-retry');edit(record)
            self.assertTrue(evidence.record_errors(record,'scripted-recovery'))
    def test_scripted_unknown_errors_and_malformed_raw_console_stay_strict(self):
        for entry in [{'type':'error','text':'CancelledError'},{'type':'error','text':'AxiosError: Request failed with status code 401'},{'type':'warning','text':'[Velvetfin] unknown'},None]:
            record=self.scripted();record['console']=[entry];self.assertTrue(evidence.record_errors(record,'scripted-recovery'))
        for status in [401,403,404,500]:
            record=self.scripted();entry={'url':'http://127.0.0.1:8197/System/Info','status':status,'at':1000};record['badResponses']=[entry];record['expectedInjectedDiagnostics']=[entry];self.assertTrue(evidence.record_errors(record,'scripted-recovery'))
    def test_scripted_startup_and_revocation_missing_producer_proof_remain_actionable(self):
        for name,message in [('startup-settings','native frame/loader'),('expired-token','owned-token revocation')]:
            record=self.scripted_case(name);issues=evidence.scripted_state_errors(record)
            self.assertTrue(any(message in issue for issue in issues))
    def test_scripted_typed_contracts_reject_missing_native_identity_membership_and_state(self):
        changes={
            'new-device-preferences':[lambda r:r['observations'].pop('finalItemIds'),lambda r:r['observations'].update(preferenceFaultClearedAt=99999),lambda r:r['before']['CustomPrefs'].update(libsCustom='0')],
            'preference-write-retry':[lambda r:r['observations'].pop('failedWriteRead'),lambda r:r['faultResponses'][0].update(bytes=0),lambda r:r['after']['CustomPrefs'].update(unchanged='lost')],
            'overlapping-saves':[lambda r:r['faults'][0].update(responseStatus=503),lambda r:r['requests'][1].update(body='{}')],
            'account-switch-pending':[lambda r:r['requests'].pop(),lambda r:r['observations']['accountChecks'][0]['actual']['snapshot'].update(at=2499),lambda r:r['observations']['accountChecks'][0]['actual']['snapshot']['roots'][0].update(owner='old'),lambda r:r['observations'].update(allowedItemIds=[])],
            'established-websocket-drop':[lambda r:r['sockets'][1].update(url='ws://127.0.0.1:8198/socket?ApiKey=REDACTED'),lambda r:r['observations']['dropped']['connections'][0].update(path='/other'),lambda r:r['sockets'][1].update(messageTypes=[])]}
        for name,edits in changes.items():
            for edit in edits:
                with self.subTest(name=name,edit=edit):
                    record=self.scripted_case(name);edit(record);self.assertTrue(evidence.record_errors(record,'scripted-recovery'))
        record=self.scripted();record['observations']['finalDom'].update(roots=True,heroes=True);self.assertTrue(evidence.record_errors(record,'scripted-recovery'))
    def test_scripted_restart_labels_cannot_replace_archived_owned_process_and_dll_proof(self):
        record=self.scripted_case('server-restart');record['observations']['journey']={'journey':'J-24','status':'pass','server':{'restartAvailability':{'proofs':[{'schema':'availability-faults/v1','passed':True}]}}}
        self.assertTrue(evidence.scripted_state_errors(record))
        self.assertTrue(evidence.scripted_state_errors(record,self.directory,'a'*64))
    def test_scripted_restart_replays_a_socket_only_outage_and_exact_native_diagnostics(self):
        from test_websocket_evidence import WebsocketEvidence
        from websocket_evidence import MESSAGE
        fixture=WebsocketEvidence()
        fixture.directory=self.directory
        fixture.dll=self.identity['dllSha256']
        proof=fixture.fixture()
        record=self.scripted_case('server-restart')
        record.update(nativeSession=fixture.bootstrap,sockets=fixture.raw['sockets'],bootstrapHandshakes=[],
                      requests=[{'url':proof['base']+'Velvetfin/Settings','method':'GET','status':200,'at':2300}],
                      console=[{'type':'error','url':proof['base']+'web/node_modules.%40jellyfin.sdk.bundle.js','at':1400,
                                'text':"WebSocket connection to 'ws://127.0.0.1:8197/jellyfin/socket?ApiKey=fixture-token' failed: "+MESSAGE}])
        record['observations']['finalDom']['url']=proof['base']+'web/#/home'
        restart={key:copy.deepcopy(proof[key]) for key in ['controlRequest','controlResponse','controlArtifacts']}
        restart.update(faults=[],proofs=[],socketLedger=copy.deepcopy(proof['handshakes']),socketProofs=[proof])
        record['observations']['journey']={'journey':'J-24','status':'pass','server':{'restart':proof['controlResponse'],'restartAvailability':restart}}
        def issues(candidate,expected=fixture.dll):
            return evidence.record_errors(candidate,'scripted-recovery',self.directory,expected)
        self.assertEqual(issues(record),[])
        for label,edit,message in [
            ('unproved raw console',lambda r:r['console'][0].update(at=2000),'Raw native errors'),
            ('duplicate raw console',lambda r:r['console'].append(copy.deepcopy(r['console'][0])),'Duplicate native restart socket console'),
            ('unproved raw socket',lambda r:r['sockets'].append({'errors':[MESSAGE]}),'Unmatched native restart socket'),
            ('different bootstrap',lambda r:r['nativeSession'].update(tokenSha256='a'*64),'native socket authority differs'),
            ('missing raw socket',lambda r:r['sockets'].pop(0),'Native socket ID does not uniquely join'),
        ]:
            with self.subTest(label=label):
                altered=copy.deepcopy(record)
                edit(altered)
                self.assertTrue(any(message.lower() in issue.lower() for issue in issues(altered)))
        self.assertTrue(any('Exact candidate DLL' in issue for issue in issues(record,'a'*64)))
        self.assertTrue(any('exact run/DLL context' in issue for issue in issues(record,'')))
        archived=self.directory/proof['controlArtifacts']['response']['relativePath']
        archived.write_text('{}',encoding='utf-8')
        self.assertTrue(any('archived control artifact differs' in issue for issue in issues(record)))
    def test_scripted_restart_requires_the_exact_http_failure_in_both_raw_ledgers(self):
        from test_availability_evidence import AvailabilityEvidence
        fixture=AvailabilityEvidence()
        fixture.directory=self.directory
        fixture.dll=self.identity['dllSha256']
        proof=fixture.fixture()
        record=self.scripted_case('server-restart')
        response=proof['response']
        raw={key:copy.deepcopy(response[key]) for key in ('url','method','status','transport')}
        record.update(requests=[{**raw,'at':response['requestAt']}],sockets=[],bootstrapHandshakes=[],
                      badResponses=[{**raw,'at':response['at'],'availabilityResponseId':response['id']}])
        record['observations']['finalDom']['url']=proof['base']+'web/#/home'
        restart={key:copy.deepcopy(proof[key]) for key in ['controlRequest','controlResponse','controlArtifacts']}
        restart.update(faults=[response],proofs=[proof])
        record['observations']['journey']={'journey':'J-24','status':'pass','server':{'restart':proof['controlResponse'],'restartAvailability':restart}}
        self.assertEqual(evidence.record_errors(record,'scripted-recovery',self.directory,fixture.dll),[])
        record['badResponses'][0].pop('transport')
        issues=evidence.record_errors(record,'scripted-recovery',self.directory,fixture.dll)
        self.assertIn('Scripted server-restart: Native restart503 transport does not join the actual original request and HTTP response',issues)
    def test_scripted_restart_attributes_the_shutdown_reset_once_across_two_503_proofs(self):
        from test_websocket_evidence import WebsocketEvidence
        from websocket_evidence import MESSAGE
        fixture=WebsocketEvidence()
        fixture.directory=self.directory
        fixture.dll=self.identity['dllSha256']
        proof=fixture.fixture()
        first,live=proof['handshakes']
        live['request']['wallTime']=1.9
        proof['nativeSockets'][1]['createdAt']=1900
        second=copy.deepcopy(first)
        second.update(requestId='second',request={'wallTime':1.6,'timestamp':30},closed={'timestamp':30.101})
        second['errors'][0].update(requestId='second',timestamp=30.1)
        reset=copy.deepcopy(first)
        reset_message='Error during WebSocket handshake: net::ERR_CONNECTION_RESET'
        source=proof['base']+'web/node_modules.%40jellyfin.sdk.bundle.js'
        reset.update(requestId='shutdown',request={'wallTime':1.011,'timestamp':5},closed={'timestamp':5.012},
                     initiator={'type':'script','stack':{'callFrames':[{'url':source}]}})
        reset['errors'][0].update(requestId='shutdown',timestamp=5.011,errorMessage=reset_message)
        proof['handshakes']=[reset,first,second,live]
        proof['nativeSockets'].extend([
            {**proof['nativeSockets'][0],'nativeCdpRequestId':'second','createdAt':1600,'closedAt':1701},
            {**proof['nativeSockets'][0],'nativeCdpRequestId':'shutdown','createdAt':1011,'closedAt':1023,
             'errors':[reset_message],'sentFrames':0,'messageTypes':[]},
        ])
        second_proof=copy.deepcopy(proof)
        second_proof['failedHandshakeId']='second'
        record=self.scripted_case('server-restart')
        record.update(nativeSession=fixture.bootstrap,sockets=copy.deepcopy(proof['nativeSockets']),bootstrapHandshakes=[],
                      requests=[{'url':proof['base']+'Velvetfin/Settings','method':'GET','status':200,'at':2300}],
                      console=[{'type':'error','url':source,'at':at,
                                'text':"WebSocket connection to 'ws://127.0.0.1:8197/jellyfin/socket?ApiKey=fixture-token' failed: "+message}
                               for at,message in [(1023,reset_message),(1400,MESSAGE),(1700,MESSAGE)]])
        record['observations']['finalDom']['url']=proof['base']+'web/#/home'
        restart={key:copy.deepcopy(proof[key]) for key in ['controlRequest','controlResponse','controlArtifacts']}
        restart.update(faults=[],proofs=[],socketLedger=copy.deepcopy(proof['handshakes']),socketProofs=[proof,second_proof])
        record['observations']['journey']={'journey':'J-24','status':'pass','server':{'restart':proof['controlResponse'],'restartAvailability':restart}}
        self.assertEqual(evidence.record_errors(record,'scripted-recovery',self.directory,fixture.dll),[])
        duplicate=copy.deepcopy(record)
        duplicate['console'].append(copy.deepcopy(record['console'][0]))
        self.assertTrue(evidence.record_errors(duplicate,'scripted-recovery',self.directory,fixture.dll))
    def test_passive_clone_witness_preserves_native_body_ownership_and_matches_actual_transport(self):
        config={'origin':'http://127.0.0.1:1234','method':'GET','status':401,'ruleId':1,'digest':'a'*64}
        clone={'kind':'test-observer-native-response-clone','nativeUIBodyReadClaimed':False,'bodyUsedBefore':False,'bodyUsedAfter':False,'complete':True,'ruleId':'1','url':config['origin']+'/Velvetfin/Settings','method':'GET','status':401,'contentType':'application/json','startedAt':1002,'finishedAt':1004,'bytesReadByObserver':4,'sha256':'a'*64,'digestHeader':'a'*64}
        record={'endpoint':'settings','cloneObserver':{'config':config,'capture':{'config':copy.deepcopy(config),'records':[clone],'transportErrors':[]},'errors':[]},'faults':[{'ruleId':1,'path':'/Velvetfin/Settings','method':'GET','status':401,'at':1000,'responseFinishedAt':1003,'responseBytes':4,'responseSha256':'a'*64}],'consumerResponses':[{'url':clone['url'],'method':'GET','status':401,'faultId':'1','bytes':4,'sha256':'a'*64}]}
        self.assertEqual(evidence.clone_observer_errors(record),[])
        edits=[lambda r:r['cloneObserver']['capture']['records'][0].update(nativeUIBodyReadClaimed=True),lambda r:r['cloneObserver']['capture']['records'][0].update(bodyUsedAfter=True),lambda r:r['cloneObserver']['capture']['records'][0].update(complete=False),lambda r:r['cloneObserver']['capture']['records'][0].update(sha256='b'*64),lambda r:r['consumerResponses'][0].update(bytes=0),lambda r:r.update(endpoint='assets'),lambda r:r['cloneObserver']['capture'].update(records=[])]
        for edit in edits:
            changed=copy.deepcopy(record);edit(changed);self.assertTrue(evidence.clone_observer_errors(changed))

    def test_settings_passive_clones_bind_to_distinct_faulted_requests(self):
        record={'endpoint':'settings','variant':1,'setup':{'bootstrap':{'userId':'user'}},'target':{},'recovered':{}}
        synthetic_selected_recovery(record)
        tracked,=record['autoRecovery']['faultRequests']
        fault,=record['faults'];response=record['consumerResponses'][0]
        response['type']='Fetch'
        fault.update(id=1,responseFinishedAt=31,responseBytes=response['bytes'])
        sibling=copy.deepcopy(response)
        sibling['nativeBody'].update(playwrightRequestGuid='second-get',playwrightResponseGuid='second-response')
        record['consumerResponses'].append(sibling)
        record['autoRecovery']['faultRequests'].append(dict(tracked,guid='second-get',responseGuid='second-response',startedAt=49,finishedAt=51,bodyCompletedAt=52))
        record['faults'].append(dict(fault,id=2,at=50,responseFinishedAt=51))
        config={'origin':'http://127.0.0.1','method':'GET','status':503,'ruleId':1,'digest':response['sha256']}
        clone={'kind':'test-observer-native-response-clone','nativeUIBodyReadClaimed':False,'bodyUsedBefore':False,
            'bodyUsedAfter':False,'complete':True,'ruleId':'1','url':response['url'],'method':'GET','status':503,
            'contentType':'application/json','startedAt':30,'finishedAt':32,'bytesReadByObserver':response['bytes'],
            'sha256':response['sha256'],'digestHeader':response['sha256']}
        record['cloneObserver']={'config':config,'capture':{'config':copy.deepcopy(config),'records':[clone,dict(clone,startedAt=50,finishedAt=52)],'transportErrors':[]},'errors':[]}
        self.assertEqual(evidence.clone_observer_errors(record),[])

        def clones(row):
            return row['cloneObserver']['capture']['records']
        for change in (
            lambda row:clones(row).pop(),
            lambda row:clones(row).append(copy.deepcopy(clones(row)[0])),
            lambda row:clones(row)[1].update(startedAt=48),
            lambda row:row['consumerResponses'].pop(),
            lambda row:row['faults'][1].update(at=30),
        ):
            changed=copy.deepcopy(record);change(changed)
            self.assertTrue(evidence.clone_observer_errors(changed))

    def test_malformed_preference_ack_requires_the_signed_in_actors_confirmed_write(self):
        record = {'endpoint':'preferences-write','variant':2}
        synthetic_confirmed_preference_ack(record)
        self.assertEqual(evidence.clone_observer_errors(record), [])
        for edit in (
            lambda row: row.pop('cloneObserver'),
            lambda row: row.update(variant=1),
            lambda row: row['setup']['bootstrap'].update(userId='other'),
            lambda row: row['cloneObserver']['capture']['records'].append({}),
            lambda row: row['faults'][0].update(path='/DisplayPreferences/velvetfin?userId=other&client=velvetfin'),
            lambda row: row['faults'][0].update(ackMutationApplied=False),
            lambda row: row['faults'][0]['upstreamResponse'].update(status=404),
            lambda row: row['faults'][0].update(responseReceivedAt=45),
            lambda row: row['consumerResponses'][1]['headers'].pop('x-velvetfin-test-upstream-status'),
            lambda row: row['consumerResponses'][1]['transport'].update(requestGuid='foreign-write'),
            lambda row: row['consumerResponses'][1].update(bytes=0),
            lambda row: row['consumerResponses'].append(dict(row['consumerResponses'][1], transport={'requestGuid':'other'})),
            lambda row: row['requests'][1].update(body='{}'),
            lambda row: row['requests'].append(dict(row['requests'][1], requestGuid='second-write')),
            lambda row: row['requests'][0].pop('preferenceRead'),
            lambda row: row['ackWriteProof']['priorConfirmedRead'].update(completedAt=41),
            lambda row: row['server']['during']['preferences']['CustomPrefs'].update(unrelated='changed'),
            lambda row: row['server']['before']['preferences']['CustomPrefs'].update(hero='latest'),
        ):
            changed = copy.deepcopy(record)
            edit(changed)
            self.assertTrue(evidence.clone_observer_errors(changed), changed)

    def test_preference_ack_uses_the_browser_clock_to_order_the_read_before_the_write(self):
        record = {'endpoint':'preferences-write','variant':2}
        synthetic_confirmed_preference_ack(record)
        # Playwright reports the request event in milliseconds. Its transport
        # timing and its matching read completion include fractional milliseconds.
        for read in (record['requests'][0]['preferenceRead'], record['ackWriteProof']['priorConfirmedRead']):
            read['completedAt'] = 40.5
        record['ackWriteProof']['priorConfirmedRead']['transport']['timing']['responseEnd'] = 10.5
        record['consumerResponses'][0]['transport']['timing']['responseEnd'] = 10.5
        record['ackWriteProof']['write']['transport']['timing']['startTime'] = 41.25
        record['consumerResponses'][1]['transport']['timing']['startTime'] = 41.25
        self.assertEqual(evidence.clone_observer_errors(record), [])
        record['ackWriteProof']['write']['transport']['timing']['startTime'] = 40.25
        record['consumerResponses'][1]['transport']['timing']['startTime'] = 40.25
        self.assertTrue(evidence.clone_observer_errors(record))

    def fixture(self,lane):
        results=[]
        for index,identifier in enumerate(evidence.case_ids(lane)):
            record={'passed':True,'assertions':list(evidence.ASSERTIONS),'requests':[{'url':'/Items','method':'GET'}]}
            if lane=='endpoint-faults':record.update(behaviorIds=[identifier],name=identifier,endpoint=evidence.ENDPOINTS[index//4],variant=index%4,target={'hits':1,'consumerRequests':[{'url':'/Items'}]},faults=[{'ruleId':1}],server={phase:{'preferences':{}} for phase in ['before','during','after']},during={'roots':1},recovered={'roots':1},errorAccounting={'unexpected':[]})
            else:record.update(id=identifier,name=evidence.SCRIPTED[index],before={},after={},observations={'finalDom':{'roots':1}},unexpected={'console':[],'responses':[],'exceptions':[]},console=[],badResponses=[],exceptions=[],unhandledRejections=[])
            results.append(record)
            if lane=='endpoint-faults':
                record.update(console=[],exceptions=[],badResponses=[],consumerResponses=[],faultClearedAt=100);record['target'].update(pattern='/Items',method='GET',consumerRequests=[{'url':'/Items','method':'GET'}],consumerSockets=[{'url':'/Items'}]);record['recovered'].update(operationRequests=[{'url':'/Items','method':'GET','status':200,'at':110}],sockets=[{'url':'/Items','closedAt':None,'errors':[],'createdAt':110}])
                current={'url':'http://127.0.0.1/Users/user','method':'GET','status':200};socket={'url':'ws://127.0.0.1/socket?api_key=REDACTED','closedAt':None,'errors':[]}
                record['setup']={'passed':True,'unexpected':[],'requests':[current],'console':[],'exceptions':[],'badResponses':[],'sockets':[socket],'bootstrap':{'verified':True,'userId':'user','serverId':'server','tokenSha256':'a'*64,'authenticationSource':{'endpoint':'Users/AuthenticateByName','status':200,'userIdField':'User.Id','serverIdField':'ServerId'},'nativeIdentity':{'uid':'user','userId':'user','serverId':'server'},'currentUserRequests':[current],'handshakes':[{'url':socket['url'],'status':101}],'liveSockets':[socket]}}
                if record['endpoint']=='preferences-read' and record['variant'] in [0,1,2]:
                    fault={'ruleId':1,'injected':True,'method':'GET','path':'/DisplayPreferences/velvetfin?userId=user','at':30}
                    record['faults']=[fault];record['target']['armedAt']=10;record['saveAttempt']={'startedAt':20,'settledAt':40}
                    record['unreadablePreferenceProof']={'startedAt':20,'settledAt':40,'faultRuleId':1,'faults':[fault],'writes':[]}
                    record['requests'].append({'url':'/DisplayPreferences/velvetfin?userId=user','method':'GET','at':29})
                    record['during']['rejections']=[]
                if record['endpoint']=='preferences-read' and record['variant'] in [0,1,2]:
                    synthetic_preference_recovery(record)
                if record['endpoint']=='preferences-write' and record['variant']==2:
                    synthetic_confirmed_preference_ack(record)
                if record['endpoint']=='views' and record['variant'] in (0,2,3):
                    synthetic_owned_views_fault(record)
                    if record['variant']==3:
                        synthetic_held_views_fault(record)
                if record['endpoint']=='playback-info':
                    sample={'session':{'id':'session','userId':'user','itemId':'item'},'video':{'sameNode':True,'source':'blob:video','currentTime':1.0,'paused':False,'ended':False,'monotonic':1000,'playerCount':1,'foreignNodes':0,'visibleOverlays':0}}
                    record['playbackRecovery']={'userId':'user','itemId':'item','before':sample,'after':copy.deepcopy(sample)};record['playbackRecovery']['after']['video'].update(currentTime=2.5,monotonic=2500)
        for record in results:
            if record.get('endpoint') in ('settings','views','items') and record.get('variant')==1:synthetic_selected_recovery(record)
        from test_image_evidence import fixture as image_fixture
        for record in results:
            if record.get('endpoint')=='image' and record['variant'] in [0,1,2]:
                image_fixture(record)
                record['recovered']['operationRequests']=[{'url':record['target']['consumerRequests'][0]['url'],'method':'GET','status':200,'at':110}]
        summary={'runtimeVersion':'12.2.0','releaseEligible':True,'identity':self.identity,'pluginDllSha256':'b'*64,'pluginZipSha256':'c'*64}
        raw={'passed':True,'results':results};program={'records':[{'name':lane,'status':'pass','observations':copy.deepcopy(raw)}]}
        write_log_proof(self.directory,summary)
        proof={'tests':[],'consumed_inputs':{}};references={} 
        if lane=='endpoint-faults':
            for source in evidence.REPLAY_SOURCES:
                dst=self.root/source;dst.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(ROOT/source,dst);proof['consumed_inputs'][source]=sha256(dst)
        for path in [self.directory/'stdout.log',self.directory/'server-log-verification.json',*[self.directory/name for name in PROVIDER_FILES]]:proof['consumed_inputs'][path.relative_to(self.root).as_posix()]=sha256(path)
        for kind,value in [('summary',summary),('offline',{'passed':True,'sampleCount':2}),('receipt',raw),('program',program)]:
            relative_path={'summary':'run-summary.json','offline':'offline-receipt.json','receipt':'journeys/'+('endpoint-corpus-receipt.json' if lane=='endpoint-faults' else 'scripted-recovery-receipt.json'),'program':'journeys/program-receipt.json'}[kind]
            path=self.directory/relative_path;path.parent.mkdir(parents=True,exist_ok=True);path.write_text(json.dumps(value));relative=path.relative_to(self.root).as_posix();references[kind]={'path':relative,'sha256':sha256(path)};proof['consumed_inputs'][relative]=sha256(path)
        proof['tests']=[{'passed':True,'behaviours':[identifier],'corpus_evidence':copy.deepcopy(references)} for identifier in evidence.case_ids(lane)]
        return proof
    def gaps(self,proof,lane):
        with patch.object(evidence,'required_servers',return_value=('12.2',)):return evidence.corpus_gaps(self.root,proof,self.identity,lane)
    def test_complete_endpoint_raw_records_validate_and_scripted_labels_do_not(self):
        self.assertEqual(self.gaps(self.fixture('endpoint-faults'),'endpoint-faults'),[])
        gaps=self.gaps(self.fixture('scripted-recovery'),'scripted-recovery');self.assertEqual(len(gaps),12);self.assertTrue(all('Scripted ' in gap for gap in gaps))

    def test_unauthorized_and_malformed_user_views_require_the_exact_owned_consumer(self):
        for variant in (0,2):
            record={'endpoint':'views','variant':variant,'setup':{'bootstrap':{'userId':'user'}},'target':{},'recovered':{}}
            synthetic_owned_views_fault(record)
            self.assertEqual(evidence.owned_user_views_fault_errors(record),[])
            for edit in (
                lambda row:row['faults'][0].pop('requestOwner'),
                lambda row:row['consumerResponses'][0].update(type='XHR'),
                lambda row:row['consumerResponses'][0]['initiator']['stack'].update(callFrames=[{'url':'http://127.0.0.1/web/native.js','functionName':'getJSON'}]),
                lambda row:row['consumerResponses'][0]['nativeBody'].update(playwrightRequestGuid='foreign'),
                lambda row:row['consumerResponses'][0]['nativeBody'].update(responseFrameId='foreign'),
                lambda row:row['faults'].append(copy.deepcopy(row['faults'][0])),
                lambda row:row['setup']['bootstrap'].update(userId='other'),
                lambda row:row['faults'][0].update(kind='hold'),
            ):
                bad=copy.deepcopy(record);edit(bad)
                self.assertTrue(evidence.owned_user_views_fault_errors(bad))

    def test_stale_user_views_requires_a_held_velvetfin_get_before_navigation(self):
        record={'endpoint':'views','variant':3,'setup':{'bootstrap':{'userId':'user'}},'target':{},'recovered':{}}
        synthetic_owned_views_fault(record)
        self.assertTrue(evidence.owned_user_views_fault_errors(record))

        synthetic_held_views_fault(record)
        self.assertEqual(evidence.owned_user_views_fault_errors(record),[])
        for edit in (
            lambda row:row['requests'][0].update(type='xhr'),
            lambda row:row['nativeHeldViewsRequests'].clear(),
            lambda row:row['faults'][0].update(releasedByClearAt=99),
            lambda row:row['faults'][0].update(upstreamStatus=404),
            lambda row:row['faults'][0].update(decodedResponseSha256='0'*64),
            lambda row:row['consumerResponses'].clear(),
            lambda row:row['during'].update(visibleRoots=1),
            lambda row:row.update(staleDestination='http://127.0.0.1/web/#/home'),
        ):
            bad=copy.deepcopy(record);edit(bad)
            self.assertTrue(evidence.owned_user_views_fault_errors(bad))

    def test_explicit_user_views_recovery_requires_velvetfin_finished_fetch_on_direct_home(self):
        recovery_error='Explicit UserViews recovery lacks a completed Velvetfin Fetch on direct Home'
        for variant in (0,2,3):
            record={'endpoint':'views','variant':variant,'behaviorIds':[f'VF-{166+variant:04}'],
                    'setup':{'bootstrap':{'userId':'user'}},'target':{},'recovered':{}}
            synthetic_owned_views_fault(record)
            if variant==3:synthetic_held_views_fault(record)
            self.assertNotIn(recovery_error,evidence.record_errors(record,'endpoint-faults'))
            for edit in (
                lambda row:row['requests'][-1].update(type='xhr'),
                lambda row:row['consumerResponses'][-1].update(type='XHR'),
                lambda row:row['consumerResponses'][-1]['initiator']['stack'].update(callFrames=[]),
                lambda row:row['consumerResponses'][-1]['nativeBody'].update(complete=False),
                lambda row:row['consumerResponses'][-1]['nativeBody'].update(responseFrameId='foreign'),
                lambda row:row['requests'][-1].update(at=99),
                lambda row:row['recovered']['operationRequests'][-1].update(requestGuid='foreign'),
                lambda row:row['recovered'].update(uid='other'),
                lambda row:row['recovered'].update(url='http://127.0.0.1/web/#/home'),
            ):
                bad=copy.deepcopy(record);edit(bad)
                with self.subTest(variant=variant,edit=edit.__code__.co_firstlineno):
                    self.assertIn(recovery_error,evidence.record_errors(bad,'endpoint-faults'))
    def test_startup_recovery_alias_requires_complete_passing_atomic_replay(self):
        import run_release
        proof=self.fixture('endpoint-faults')
        proof['passed']=True
        for test in proof['tests']:test['assertions']=sorted(evidence.ASSERTIONS)
        inventory=self.root/'plugin/tests/behaviours.yaml'
        inventory.parent.mkdir(parents=True,exist_ok=True)
        shutil.copy2(ROOT/'plugin/tests/behaviours.yaml',inventory)
        receipt=self.root/'.test-results/endpoint-fault-verification.json'

        def collect(candidate,exit_code=0):
            receipt.write_text(json.dumps(candidate),encoding='utf-8')
            with patch.object(run_release,'ROOT',self.root),patch.object(run_release,'identity',return_value=self.identity), \
                 patch.object(run_release,'freshness',return_value=[]),patch.object(evidence,'required_servers',return_value=('12.2',)):
                return run_release.collect(2,None,{'endpoint-faults':{'exit_code':exit_code}})

        result=collect(proof)
        self.assertTrue(result['lanes']['endpoint-faults']['passed'])
        self.assertIn('VF-0021',result['qualified_behaviours'])
        self.assertIn('VF-0021',result['executed_behaviours'])
        self.assertIn('VF-0377',result['qualified_behaviours'])
        self.assertIn('VF-0377',result['executed_behaviours'])
        self.assertTrue({'VF-0151','VF-0167'}<=set(result['qualified_behaviours']))
        self.assertTrue(all(len(test['behaviours'])==1 for test in proof['tests']))

        wrong=copy.deepcopy(proof)
        settings=next(test for test in wrong['tests'] if test['behaviours']==['VF-0151'])
        settings['behaviours'].append('VF-0021')
        control=copy.deepcopy(proof)
        next(test for test in control['tests'] if test['behaviours']==['VF-0167'])['control']=True
        missing={**proof,'tests':[test for test in proof['tests'] if test['behaviours']!=['VF-0167']]}
        for name,candidate,code in [('wrapper alias',wrong,0),('negative control',control,0),('missing Views case',missing,0),('failed command',proof,1)]:
            with self.subTest(case=name):
                result=collect(candidate,code)
                self.assertFalse(result['lanes']['endpoint-faults']['passed'])
                self.assertNotIn('VF-0021',result['qualified_behaviours'])
                self.assertNotIn('VF-0021',result['executed_behaviours'])
                self.assertNotIn('VF-0377',result['qualified_behaviours'])
                self.assertNotIn('VF-0377',result['executed_behaviours'])
    def test_selected_503_requires_replayed_same_document_automatic_recovery(self):
        self.fixture('endpoint-faults');raw=json.loads((self.directory/'journeys/endpoint-corpus-receipt.json').read_text())
        from test_discovery_evidence import native_document
        def replace_baseline(r, *, url=None, actor=None):
            baseline=r['autoRecovery']['baseline'];doc=baseline['document'];snap=copy.deepcopy(doc['current'])
            if url is not None:snap['url']=url
            if actor is not None:snap['userId']=actor;baseline['viewport']['uid']=actor
            doc['current']=snap;doc['nativeDocument']=native_document(snap,loader='baseline-loader',frame='frame',origin=1)
        for index in (1,17,21):
            record=raw['results'][index];self.assertEqual(evidence.endpoint_automatic_recovery_errors(record),[])
            changes=[lambda r:replace_baseline(r,actor='foreign'),lambda r:replace_baseline(r,url='http://localhost/web/#/home'),lambda r:replace_baseline(r,url='http://127.0.0.1/web/#/mypreferencesmenu'),lambda r:r['autoRecovery']['baseline']['document']['nativeDocument']['after']['response']['frameTree']['frame'].update(loaderId='foreign'),lambda r:r['autoRecovery']['baseline']['viewport'].update(at=118),lambda r:r['consumerResponses'][1].update(url=r['consumerResponses'][1]['url'].replace('127.0.0.1','localhost')),lambda r:r['autoRecovery']['automatic']['browser'].update(at=90),lambda r:r['autoRecovery']['automatic']['document']['current'].update(at=90),lambda r:r['autoRecovery']['automatic']['browser']['visible'].append({'key':'foreign','ids':['foreign']}),lambda r:r['autoRecovery']['automatic']['browser']['visible'].append(copy.deepcopy(r['autoRecovery']['automatic']['browser']['visible'][0])),lambda r:r['autoRecovery']['automatic']['browser']['hero']['style'].update(visibility='hidden'),lambda r:r['autoRecovery']['automatic']['browser']['hero']['bounds'].update(left=2000,right=2500),lambda r:r['consumerResponses'][1].update(url='http://127.0.0.1/other'),lambda r:r['consumerResponses'][1].update(method='POST'),lambda r:r['consumerResponses'][1]['nativeBody'].update(responseFrameId='other'),lambda r:r['autoRecovery']['automatic'].update(nodeElapsedMs=10001),lambda r:r['autoRecovery']['automatic']['document']['nativeDocument']['after']['response']['frameTree']['frame'].update(loaderId='different'),lambda r:r['autoRecovery']['retry'].update(terminal='failed'),lambda r:r['autoRecovery']['retry'].update(bodyBase64='e30='),lambda r:r['autoRecovery']['reads'].pop(),lambda r:r['autoRecovery']['automatic']['browser']['hero'].update(id='foreign'),lambda r:r['autoRecovery']['baseline']['expectedVisible'].clear(),lambda r:r['autoRecovery']['afterPreferences']['other']['CustomPrefs'].update(private='changed'),lambda r:r['autoRecovery']['nativeRequests'][1].update(loaderId='other')]
            for change in changes:
                changed=copy.deepcopy(record);change(changed);self.assertTrue(evidence.endpoint_automatic_recovery_errors(changed))

    def test_selected_views_503_orders_v3_native_and_renderer_captures_independently(self):
        record={'endpoint':'views','variant':1,'setup':{'bootstrap':{'userId':'user'}},'target':{},'recovered':{}}
        synthetic_selected_recovery(record)
        proof=record['autoRecovery'];automatic=proof['automatic'];baseline=proof['baseline']
        documents=[baseline['document'],proof['before'],automatic['document'],proof['after']]
        for document in documents:
            native=document['nativeDocument'];at=document['current']['at']
            native['schema']='native-document-observation/v3'
            native['dom'].update(browserStartedAt=at,browserFinishedAt=at)
        proof.update(browserStartCaptureStartedAt=95,browserStartCaptureFinishedAt=99)
        proof['browserStart'].update(at=102,now=91)
        automatic['browser'].update(at=121,now=110)
        proof['browserEnd'].update(uid='user',timeOrigin=11,at=152,now=141)
        baseline['viewport'].update(at=10,now=9)
        self.assertEqual(evidence.endpoint_automatic_recovery_errors(record,replay_root=ROOT),[])
        for mutate in [
            lambda a:a.pop('browserStartCaptureFinishedAt'),
            lambda a:a.update(browserStartCaptureStartedAt=61),
            lambda a:a.update(browserStartCaptureFinishedAt=101),
            lambda a:a['automatic'].update(captureFinishedAt=117),
            lambda a:a['automatic']['browser'].update(at=101,now=90),
            lambda a:a['browserEnd'].update(timeOrigin=12),
            lambda a:a['baseline'].update(captureFinishedAt=7),
            lambda a:a['baseline']['viewport'].update(at=4,now=3),
            lambda a:a['after']['nativeDocument'].update(schema='native-document-observation/v2'),
        ]:
            bad=copy.deepcopy(record);mutate(bad['autoRecovery'])
            self.assertTrue(evidence.endpoint_automatic_recovery_errors(bad,replay_root=ROOT))

    def test_selected_views_503_uses_native_initiators_to_distinguish_same_url_siblings(self):
        record={'endpoint':'views','variant':1,'setup':{'bootstrap':{'userId':'user'}},'target':{},'recovered':{}}
        synthetic_selected_recovery(record)
        self.assertEqual(evidence.endpoint_automatic_recovery_errors(record,replay_root=ROOT),[])
        owned=record['consumerResponses'][0]
        for fault in record['faults']:
            fault.update(responseFinishedAt=fault['at']+2,responseBytes=owned['bytes'])
        config={'origin':'http://127.0.0.1','method':'GET','status':503,'ruleId':1,'digest':owned['sha256']}
        clone={'kind':'test-observer-native-response-clone','nativeUIBodyReadClaimed':False,'bodyUsedBefore':False,
            'bodyUsedAfter':False,'complete':True,'ruleId':'1','url':owned['url'],'method':'GET','status':503,
            'contentType':'application/json','startedAt':30,'finishedAt':32,'bytesReadByObserver':owned['bytes'],
            'sha256':owned['sha256'],'digestHeader':owned['sha256']}
        record['cloneObserver']={'config':config,'capture':{'config':copy.deepcopy(config),'records':[clone],'transportErrors':[]},'errors':[]}
        self.assertEqual(evidence.clone_observer_errors(record),[])
        for mutate in (
            lambda r:r['consumerResponses'].pop(0),
            lambda r:r['consumerResponses'][0].update(type='XHR'),
            lambda r:r['autoRecovery']['faultedOperation'].update(viewsFaultId=3),
            lambda r:r['cloneObserver']['capture']['records'].append(copy.deepcopy(clone)),
        ):
            changed=copy.deepcopy(record);mutate(changed)
            self.assertTrue(evidence.clone_observer_errors(changed))
        def swap_resource(r):r['consumerResponses'][-1]['type']='Fetch'
        def drop_ledger(r):r['requests'].pop()
        def duplicate_native(r):r['autoRecovery']['nativeRequests'].append(copy.deepcopy(r['autoRecovery']['nativeRequests'][-1]))
        def foreign_source(r):
            for row in (r['consumerResponses'][-1],r['autoRecovery']['nativeRequests'][-1]):
                frame=row['initiator']['stack']['callFrames'][0];frame['url']=frame['url'].replace('127.0.0.1','localhost')
        def mixed_source(r):
            for row in (r['consumerResponses'][-1],r['autoRecovery']['nativeRequests'][-1]):
                row['initiator']['stack']['callFrames'].extend(r['consumerResponses'][1]['initiator']['stack']['callFrames'])
        def duplicate_owned(r):
            proof=r['autoRecovery'];ledger=r['requests'][-1];native=proof['nativeRequests'][-1];body=r['consumerResponses'][-1]
            ledger['type']='fetch';body['type']='Fetch';body['initiator']=copy.deepcopy(r['consumerResponses'][1]['initiator']);native['initiator']=copy.deepcopy(body['initiator'])
        def duplicate_original_proxy_event(r):r['faults'].append(dict(r['faults'][0],id=9))
        def wrong_proxy_pair(r):r['autoRecovery']['faultedOperation']['viewsFaultId']=1
        def unbound_proxy_event(r):r['faults'].append(dict(r['faults'][0],id=9,at=40))
        for change in (swap_resource,drop_ledger,duplicate_native,foreign_source,mixed_source,duplicate_owned,duplicate_original_proxy_event,wrong_proxy_pair,unbound_proxy_event):
            with self.subTest(change=change.__name__):
                changed=copy.deepcopy(record);change(changed)
                self.assertTrue(evidence.endpoint_automatic_recovery_errors(changed,replay_root=ROOT))

    def test_views_recovery_accepts_a_verified_stock_xhr_after_velvetfin_recovers(self):
        record={'endpoint':'views','variant':1,'setup':{'bootstrap':{'userId':'user'}},'target':{},'recovered':{}}
        synthetic_selected_recovery(record)
        proof=record['autoRecovery']
        stock=proof['requests'][0]
        ledger=record['requests'][-1]
        body=record['consumerResponses'][-1]
        self.assertEqual((ledger['type'],body['type']),('xhr','XHR'))
        for row,keys in ((stock,('startedAt','finishedAt','bodyCompletedAt')),(ledger,('at',)),
                         (body,('at',)),(body['nativeBody'],('startedAt','finishedAt'))):
            for key in keys:row[key]+=25
        self.assertGreater(body['nativeBody']['finishedAt'],proof['automatic']['at'])
        self.assertEqual(evidence.endpoint_automatic_recovery_errors(record,replay_root=ROOT),[])

        too_late=copy.deepcopy(record)
        too_late['consumerResponses'][-1]['nativeBody']['finishedAt']+=100
        self.assertTrue(evidence.endpoint_automatic_recovery_errors(too_late,replay_root=ROOT))

        owned=copy.deepcopy(record)
        owned['requests'][-1]['type']='fetch'
        initiator=copy.deepcopy(owned['consumerResponses'][1]['initiator'])
        owned['consumerResponses'][-1].update(type='Fetch',initiator=initiator)
        owned['autoRecovery']['nativeRequests'][-1]['initiator']=copy.deepcopy(initiator)
        self.assertTrue(evidence.endpoint_automatic_recovery_errors(owned,replay_root=ROOT))

    def test_selected_503_replay_validates_collapsed_baseline_and_expanded_service_panel(self):
        self.fixture('endpoint-faults');raw=json.loads((self.directory/'journeys/endpoint-corpus-receipt.json').read_text());record=raw['results'][1];synthetic_selected_recovery(record,service_tiles=True)
        self.assertEqual(evidence.endpoint_automatic_recovery_errors(record),[])
        timed=copy.deepcopy(record);service=timed['autoRecovery']['baseline']['oracle']['services'];names=[g['name'] for g in service['groups']];timed['autoRecovery']['automatic']['browser']['visible'].append({'key':'services','ids':['foreign'],'service':{'style':service['style'],'controls':[{'name':n,'expanded':'false','controls':'panel'} for n in names],'panel':{'id':'panel','hidden':True,'name':'','ids':[]}}});self.assertTrue(evidence.endpoint_automatic_recovery_errors(timed))
        for mutate in [lambda row:row['service']['controls'][0].update(name='Foreign'),lambda row:row['service']['panel'].update(ids=['foreign']),lambda row:row['service']['panel'].update(hidden=True),lambda row:row['service']['controls'][0].update(controls='different')]:
            changed=copy.deepcopy(record);mutate(changed['autoRecovery']['lazyValidation']['snapshot']['rows'][1]);self.assertTrue(evidence.endpoint_automatic_recovery_errors(changed))

    def test_settings_recovery_binds_identical_fault_bodies_to_the_selected_request(self):
        record={'endpoint':'settings','variant':1,'setup':{'bootstrap':{'userId':'user'}},'target':{},'recovered':{}}
        synthetic_selected_recovery(record)
        selected,=record['faults']
        record['faults'].append(dict(selected,id=2,at=50))
        self.assertEqual(evidence.endpoint_automatic_recovery_errors(record,replay_root=ROOT),[])

        overlapping=copy.deepcopy(record)
        overlapping['faults'][1]['at']=selected['at']
        self.assertTrue(evidence.endpoint_automatic_recovery_errors(overlapping,replay_root=ROOT))

        for change in ({'at':45},{'method':'POST'},{'responseSha256':'0'*64}):
            with self.subTest(change=change):
                wrong=copy.deepcopy(record)
                wrong['faults'][0].update(change)
                self.assertTrue(evidence.endpoint_automatic_recovery_errors(wrong,replay_root=ROOT))

    def test_settings_recovery_requires_proof_for_all_enabled_row_families(self):
        record={'endpoint':'settings','variant':1,'setup':{'bootstrap':{'userId':'user'}},'target':{},'recovered':{}}
        synthetic_selected_recovery(record,service_tiles=True)
        self.assertEqual(evidence.endpoint_automatic_recovery_errors(record,replay_root=ROOT),[])
        missing=copy.deepcopy(record)
        snapshots=missing['autoRecovery']['lazyValidation']['snapshot']['rows']
        self.assertEqual(snapshots.pop()['key'],'services')
        self.assertEqual(missing['autoRecovery']['automatic']['browser']['visible'],record['autoRecovery']['automatic']['browser']['visible'])
        self.assertTrue(evidence.endpoint_automatic_recovery_errors(missing,replay_root=ROOT))

        proof=record['autoRecovery']
        config=next(row for row in proof['reads'] if row['phase']=='baseline-config')
        config['body']['Rows']+=',uncoveredFamily'
        config['rawBody']=json.dumps(config['body'],separators=(',',':'))
        config['rawBodySha256']=hashlib.sha256(config['rawBody'].encode()).hexdigest()
        proof['baseline']['config']=copy.deepcopy(config['body'])
        for phase in ('baseline','lazyValidation'):
            proof[phase]['oracle']['order'].append('uncoveredFamily')
        self.assertTrue(evidence.endpoint_automatic_recovery_errors(record,replay_root=ROOT))

    def test_duplicate_case_cannot_fill_missing_case_even_with_claimed_totals(self):
        proof=self.fixture('endpoint-faults');proof['tests'][-1]=copy.deepcopy(proof['tests'][0]);proof['requiredCases']=60;proof['passed']=True
        gaps=self.gaps(proof,'endpoint-faults');self.assertTrue(any('duplicate' in gap for gap in gaps));self.assertTrue(any('Missing 1 ' in gap for gap in gaps))
    def test_changed_or_unbound_raw_artifact_rejects(self):
        for unbound in [False,True]:
            proof=self.fixture('scripted-recovery');reference=proof['tests'][0]['corpus_evidence']['receipt']
            if unbound:proof['consumed_inputs'].pop(reference['path'])
            else:(self.root/reference['path']).write_text('{"passed":true}')
            self.assertTrue(self.gaps(proof,'scripted-recovery'))
    def test_positive_flag_cannot_replace_consumer_state_or_error_checks(self):
        record={'passed':True,'behaviorIds':['VF-0150'],'endpoint':'settings','variant':0,'assertions':list(evidence.ASSERTIONS),'requests':[{}]}
        self.assertTrue(evidence.record_errors(record,'endpoint-faults'))
        record.update(target={'hits':1,'consumerRequests':[{}]},faults=[{}],server={phase:{'x':1} for phase in ['before','during','after']},during={'roots':1},recovered={'roots':1},errorAccounting={'unexpected':[{'text':'native error'}]})
        self.assertTrue(any('diagnostic' in gap for gap in evidence.record_errors(record,'endpoint-faults')))
    def test_success_before_fault_clear_is_not_a_recovery(self):
        self.fixture('endpoint-faults');raw=json.loads((self.directory/'journeys/endpoint-corpus-receipt.json').read_text());record=raw['results'][0]
        self.assertEqual(evidence.record_errors(record,'endpoint-faults'),[])
        record['recovered']['operationRequests'][0]['at']=99
        self.assertTrue(any('retry' in gap for gap in evidence.record_errors(record,'endpoint-faults')))
    def test_unreadable_preference_requires_faulted_settled_save_without_post(self):
        self.fixture('endpoint-faults');raw=json.loads((self.directory/'journeys/endpoint-corpus-receipt.json').read_text())
        for record in raw['results'][4:7]:
            self.assertEqual(evidence.unreadable_preference_errors(record),[])
            for mutate in [lambda r:r.pop('unreadablePreferenceProof'),lambda r:r['unreadablePreferenceProof'].update(faults=[]),lambda r:r['saveAttempt'].pop('settledAt'),lambda r:r['requests'].append({'method':'POST','url':'/DisplayPreferences/velvetfin?userId=user','at':35}),lambda r:r['requests'].append({'method':'POST','url':'/DisplayPreferences/marquee?userId=user','at':15}),lambda r:r['unreadablePreferenceProof'].update(settledAt=101)]:
                changed=copy.deepcopy(record);mutate(changed);self.assertTrue(evidence.unreadable_preference_errors(changed))
    def test_preference_read_cases_reject_missing_native_recovery_and_forged_joins(self):
        self.fixture('endpoint-faults');raw=json.loads((self.directory/'journeys/endpoint-corpus-receipt.json').read_text())
        for record in raw['results'][4:7]:
            self.assertEqual(evidence.preference_read_recovery_errors(record),[])
            edits=[lambda r:r['preferenceAfterClear']['nativeDocument']['after']['response']['frameTree']['frame'].update(loaderId='other'),lambda r:r['preferenceAfterClear']['current'].update(userId='other'),lambda r:r['preferenceAfterClear']['current']['roots'][0]['rows'].update(recent=['foreign']),lambda r:r['saveAttempt']['ui'].update(doneEnabled=False),lambda r:r['server']['during']['preferences']['CustomPrefs'].update(hero='changed'),lambda r:r['consumerResponses'][0].update(sha256='0'*64),lambda r:r['nativePreferenceRequests'][0].update(initiator={'stack':{'callFrames':[]}}),lambda r:r['nativePreferenceRequests'][1].update(loaderId='other'),lambda r:r['consumerResponses'][1].update(sha256='0'*64),lambda r:(r['requests'].append({'method':'POST','url':'http://127.0.0.1/DisplayPreferences/velvetfin?userId=user','at':135}),r['preferenceFullRequests'].append({'method':'POST','url':'http://127.0.0.1/DisplayPreferences/velvetfin?userId=user','at':135})),lambda r:r['preferenceRecoveredRows']['rows'].append(copy.deepcopy(r['preferenceRecoveredRows']['rows'][0])),lambda r:(r['preferenceRecoveryOracle']['rows'].update({'genre:New':{'count':1,'pool':['item1']}}),r['preferenceRecoveryOracleCoverage']['genres'].update(withContent=['genre:New'],empty=[])),lambda r:r['preferenceRecoveredRows'].update(rows=[]),lambda r:r['preferenceRecoveredRows']['rows'][0].update(ids=[]),lambda r:(r['preferenceRecoveryOracle']['rows'].pop('recent'),r['preferenceRecoveryOracleCoverage']['recent'].update(withContent=[])),lambda r:r['nativePreferenceRequests'][0].update(url='http://127.0.0.1/other'),lambda r:(r['requests'][-2].update(url='http://127.0.0.1/other?userId=user&client=velvetfin'),r['preferenceFullRequests'][-2].update(url='http://127.0.0.1/other?userId=user&client=velvetfin')),lambda r:r['nativePreferenceRequests'][1].update(method='POST'),lambda r:r['consumerResponses'][1]['nativeBody'].update(responseFrameId='other'),lambda r:r['consumerResponses'][1]['nativeBody'].update(finishedAt=140),lambda r:r['preferenceReads'][0]['body'].update(Rows='forged'),lambda r:(r['nativePreferenceRequests'][0]['initiator']['stack'].update(callFrames=[]),r['nativePreferenceRequests'][0].update(resolvedInitiator={'stack':{'callFrames':[{'url':'http://127.0.0.1/web/velvetfin/velvetfin.js'}]}})),lambda r:(r['requests'][-1].update(url='http://127.0.0.1/DisplayPreferences/velvetfin?userId=other&client=velvetfin'),r['preferenceFullRequests'][-1].update(url='http://127.0.0.1/DisplayPreferences/velvetfin?userId=other&client=velvetfin'))]
            for edit in edits:
                with self.subTest(case=record['behaviorIds'][0],edit=edit):
                    changed=copy.deepcopy(record);edit(changed);self.assertTrue(evidence.preference_read_recovery_errors(changed))

    def test_preference_collapsed_service_tiles_require_real_choices(self):
        self.fixture('endpoint-faults');raw=json.loads((self.directory/'journeys/endpoint-corpus-receipt.json').read_text());record=raw['results'][4];record['requests']=[row for row in record['requests'] if row.get('requestGuid') not in ('guid-fault','guid-recovery')];synthetic_preference_recovery(record,service_tiles=True)
        self.assertEqual(evidence.preference_read_recovery_errors(record),[])
        for edit in [lambda row:row['service'].update(controls=[]),lambda row:row['service']['controls'][0].update(name=''),lambda row:row['service']['controls'][0].update(name='Foreign'),lambda row:row['service'].update(style='bar'),lambda row:row['service']['controls'][0].update(kind='bar')]:
            changed=copy.deepcopy(record);edit(changed['preferenceRecoveredRows']['rows'][1]);self.assertTrue(evidence.preference_read_recovery_errors(changed))
        changed=copy.deepcopy(record);changed['preferenceRecoveredRows']['rows'].pop();self.assertTrue(evidence.preference_read_recovery_errors(changed))
        for index in (0,1):
            changed=copy.deepcopy(record);del changed['consumerResponses'][index]['nativeBody']['responseFrameId'];self.assertTrue(evidence.preference_read_recovery_errors(changed))

    def test_preference_row_replay_rejects_omitted_raw_or_forged_model(self):
        self.fixture('endpoint-faults');raw=json.loads((self.directory/'journeys/endpoint-corpus-receipt.json').read_text());record=raw['results'][5]
        self.assertEqual(evidence.preference_read_recovery_errors(record),[])
        missing=copy.deepcopy(record);index=next(i for i,row in enumerate(missing['preferenceReads']) if row['phase']=='oracle-recovered');missing['preferenceReads'].pop(index)
        self.assertTrue(any('replay' in error for error in evidence.preference_read_recovery_errors(missing)))
        model=copy.deepcopy(record);model['preferenceRecoveryOracle']['rows']['recent']['pool']=[]
        self.assertTrue(any('reproduce' in error for error in evidence.preference_read_recovery_errors(model)))
        extra=copy.deepcopy(record);row=copy.deepcopy(next(row for row in extra['preferenceReads'] if row['phase']=='oracle-recovered'));extra['preferenceReads'].append(row)
        self.assertTrue(any('replay' in error for error in evidence.preference_read_recovery_errors(extra)))

    def test_playback_retry_requires_real_progress_and_matching_session(self):
        self.fixture('endpoint-faults');raw=json.loads((self.directory/'journeys/endpoint-corpus-receipt.json').read_text());record=raw['results'][48]
        self.assertEqual(evidence.record_errors(record,'endpoint-faults'),[])
        for mutate in [lambda r:r.pop('playbackRecovery'),lambda r:r['playbackRecovery']['after']['session'].update(userId='other'),lambda r:r['playbackRecovery']['after']['session'].update(itemId='other'),lambda r:r['playbackRecovery']['after']['session'].update(id='other'),lambda r:r['playbackRecovery']['after']['video'].update(currentTime=1.0),lambda r:r['playbackRecovery']['after']['video'].update(sameNode=False),lambda r:r['playbackRecovery']['after']['video'].update(source='blob:other'),lambda r:r['playbackRecovery']['after']['video'].update(monotonic=1000),lambda r:r['playbackRecovery']['after']['video'].update(paused=True),lambda r:r['playbackRecovery']['after']['video'].update(foreignNodes=1),lambda r:r['playbackRecovery']['after']['video'].update(visibleOverlays=1)]:
            changed=copy.deepcopy(record);mutate(changed);self.assertTrue(any('playback' in error for error in evidence.record_errors(changed,'endpoint-faults')))
    def test_malformed_preference_rejects_unhandled_or_missing_rejection_trace(self):
        self.fixture('endpoint-faults');raw=json.loads((self.directory/'journeys/endpoint-corpus-receipt.json').read_text());record=raw['results'][6]
        for mutate in [lambda r:r['during'].pop('rejections'),lambda r:r['during'].update(rejections=[{'text':'unhandled'}])]:
            changed=copy.deepcopy(record);mutate(changed);self.assertTrue(any('unhandled' in error for error in evidence.record_errors(changed,'endpoint-faults')))
    def test_wrong_runtime_or_candidate_never_reuses_passed_cases(self):
        proof=self.fixture('endpoint-faults');self.identity['zipSha256']='d'*64;self.assertTrue(self.gaps(proof,'endpoint-faults'))
    def test_raw_results_cannot_be_relabelled_under_another_runtime_summary(self):
        proof=self.fixture('endpoint-faults');reference=proof['tests'][0]['corpus_evidence']['summary'];original=self.root/reference['path'];other=self.directory.parent/'run-2/run-summary.json';other.parent.mkdir();other.write_bytes(original.read_bytes())
        replacement={'path':other.relative_to(self.root).as_posix(),'sha256':sha256(other)};proof['consumed_inputs'][replacement['path']]=replacement['sha256'];proof['tests'][0]['corpus_evidence']['summary']=replacement
        self.assertTrue(any('same actual run' in gap for gap in self.gaps(proof,'endpoint-faults')))
    def test_startup_recovery_requires_original_native_frame_loader_and_timing(self):
        url='http://127.0.0.1:8096/web/index.html#/home'; endpoint='http://127.0.0.1:8096/Velvetfin/Settings'
        def document(at,healthy):
            snapshot={'at':at,'url':url,'userId':'fixture','roots':[{'owner':'fixture','visible':True,'hero':1,'errorRows':0,'rows':{'latest':['item']}}] if healthy else []}
            frame={'id':'frame','loaderId':'loader','url':url.split('#')[0],'urlFragment':'#/home'}
            command=lambda start:{'method':'Page.getFrameTree','params':{},'startedAt':start,'finishedAt':start+1,'response':{'frameTree':{'frame':copy.deepcopy(frame)}}}
            return {'current':snapshot,'nativeDocument':{'schema':'native-document-observation/v1','supported':True,'errors':[],'before':command(at-3),'dom':{'startedAt':at-1,'finishedAt':at+1,'topLevel':True,'snapshot':snapshot,'url':url,'timeOrigin':100,'documentStartedAt':100,'performanceStartedAt':at-101,'performanceFinishedAt':at-99},'after':command(at+2)}}
        events=[]; samples=[]; native_requests=[]; native_responses=[];body=b'fault'; digest=hashlib.sha256(body).hexdigest()
        for index,at in enumerate([110,130],1):
            guid='guid'+str(index); rid='native'+str(index);event={'id':index,'requestGuid':guid,'nativeRequestId':rid,'url':endpoint,'method':'GET','status':503,'at':at,'completedAt':at+4,'bodySha256':digest}
            events.append((event,{'nativeRequestId':rid}));samples.append({'faultId':str(index),'requestGuid':guid,'url':endpoint,'status':503,'observedAt':at+9,'document':document(at+6,False)})
            native_requests.append({'requestId':rid,'frameId':'frame','loaderId':'loader','url':endpoint,'method':'GET'})
            native_responses.append({'requestId':rid,'url':endpoint,'method':'GET','status':503,'faultId':str(index),'headers':{'x-velvetfin-test-fault':str(index)},'frameId':'frame','loaderId':'loader','requestTimestamp':1,'at':at+1,'base64':base64.b64encode(body).decode(),'bytes':len(body),'sha256':digest,'nativeBody':{'complete':True,'noRefetch':True,'durableMessages':True,'readBy':'direct native CDP Network.getResponseBody; no HTTP refetch','requestId':rid,'requestLoaderId':'loader','loaderId':'loader','requestFrameId':'frame','responseFrameId':'frame','loadingFinishedTimestamp':3,'responseTimestamp':2,'startedAt':at+2,'finishedAt':at+3}})
        bootstrap={'userId':'fixture','serverId':'server','nativeIdentity':{'uid':'fixture','userId':'fixture','serverId':'server'},'authenticationSource':{'endpoint':'Users/AuthenticateByName','status':200,'userIdField':'User.Id','serverIdField':'ServerId'}}
        record={'nativeSession':bootstrap,'observations':{'startupRecovery':{'schema':'scripted-startup-recovery-observation/v1','failures':samples,'recovered':{'receivedAt':160,'document':document(155,True)}}},'nativeFaultRequests':native_requests,'nativeFaultResponses':native_responses,'requests':[{'url':endpoint,'method':'GET','status':200,'at':145}]}
        self.assertTrue(evidence.startup_recovery_proven(record,events))
        for mutate in [lambda r:r['nativeFaultRequests'][0].update(frameId='other'),lambda r:r['nativeFaultResponses'][0]['nativeBody'].update(responseFrameId='other'),lambda r:r['observations']['startupRecovery']['recovered']['document']['nativeDocument']['after']['response']['frameTree']['frame'].update(loaderId='other'),lambda r:r['requests'][0].update(at=120),lambda r:r['nativeFaultResponses'][0].update(sha256='0'*64),lambda r:r['observations']['startupRecovery']['failures'].append(copy.deepcopy(r['observations']['startupRecovery']['failures'][0]))]:
            changed=copy.deepcopy(record);mutate(changed);self.assertFalse(evidence.startup_recovery_proven(changed,events))
        for offset,expected in [(10000,True),(10001,False)]:
            changed=copy.deepcopy(record); at=134+offset; changed['observations']['startupRecovery']['recovered']={'receivedAt':at+5,'document':document(at,True)}
            self.assertEqual(evidence.startup_recovery_proven(changed,events),expected)
        for mutate in [lambda r:r['nativeSession']['nativeIdentity'].update(serverId='other'),lambda r:r['nativeSession']['nativeIdentity'].update(uid='other'),lambda r:r['observations']['startupRecovery']['recovered']['document']['current']['roots'][0].update(owner='other'),lambda r:r['observations']['startupRecovery']['recovered'].update(receivedAt=float('inf')),lambda r:r['observations']['startupRecovery']['recovered'].update(receivedAt=True),lambda r:r['observations']['startupRecovery']['failures'][0].update(observedAt=118),lambda r:r['nativeFaultResponses'][0].update(at=117),lambda r:r['requests'][0].update(at=True)]:
            changed=copy.deepcopy(record);mutate(changed);self.assertFalse(evidence.startup_recovery_proven(changed,events))
        changed=copy.deepcopy(record);changed['observations']['startupRecovery']['recovered']={'receivedAt':142,'document':document(137,True)};changed['requests'][0]['at']=136
        self.assertFalse(evidence.startup_recovery_proven(changed,events),'Recovery must follow both complete failure document reads')
    def test_revocation_diagnostic_requires_owned_control_and_exact_native_401(self):
        url='http://127.0.0.1:8096/Users/fixture'; login='http://127.0.0.1:8096/web/index.html#/login';token='a'*64
        def control(method,status,start,end,target=url,body=''):
            return {'url':target,'method':method,'status':status,'startedAt':start,'finishedAt':end,'rawBody':body,'rawBodySha256':hashlib.sha256(body.encode()).hexdigest(),'tokenSha256':token}
        browser={'requestGuid':'guid','nativeRequestId':'native','url':url,'method':'GET','status':401,'at':150,'tokenSha256':token}
        native_body={'requestId':'native','loaderId':'loader','requestLoaderId':'loader','requestFrameId':'frame','responseFrameId':'frame','startedAt':152,'finishedAt':153,'complete':True,'noRefetch':True,'durableMessages':True,'readBy':'direct native CDP Network.getResponseBody; no HTTP refetch'}
        response={'requestId':'native','url':url,'method':'GET','status':401,'frameId':'frame','loaderId':'loader','base64':'','bytes':0,'sha256':hashlib.sha256(b'').hexdigest(),'at':151,'nativeBody':native_body}
        copied=copy.deepcopy(response);copied['nativeBody']['playwrightRequestGuid']='guid'
        dom={'url':login,'roots':0,'heroes':0,'customize':0}
        proof={'userId':'fixture','tokenSha256':token,'before':control('GET',200,100,110,body='{"Id":"fixture"}'),'logout':control('POST',204,111,120,'http://127.0.0.1:8096/Sessions/Logout'),'denied':control('GET',401,121,130),'browserRequest':browser,'browserResponse':copied,'nativeRequests':[{'requestId':'native','url':url,'method':'GET','frameId':'frame','loaderId':'loader'}],'nativeResponses':[response],'captureErrors':[],'afterRead':{'method':'GET','status':200,'url':'http://127.0.0.1:8096/DisplayPreferences/velvetfin?userId=fixture','userId':'fixture','rawBody':'{"CustomPrefs":{"hero":"saved"}}','body':{'CustomPrefs':{'hero':'saved'}},'startedAt':161,'finishedAt':162}}
        snapshot={'at':156,'url':login,'roots':[]};frame={'id':'frame2','loaderId':'loader2','url':login.split('#')[0],'urlFragment':'#/login'}
        command=lambda start:{'method':'Page.getFrameTree','params':{},'startedAt':start,'finishedAt':start+1,'response':{'frameTree':{'frame':copy.deepcopy(frame)}}}
        document={'current':snapshot,'nativeDocument':{'schema':'native-document-observation/v1','supported':True,'errors':[],'before':command(153),'dom':{'startedAt':155,'finishedAt':157,'topLevel':True,'snapshot':snapshot,'url':login,'timeOrigin':100,'documentStartedAt':100,'performanceStartedAt':55,'performanceFinishedAt':57},'after':command(158)}}
        record={'name':'expired-token','before':{'CustomPrefs':{'hero':'saved'}},'after':{'CustomPrefs':{'hero':'saved'}},'observations':{'tokenRevocation':proof,'loggedOut':dom,'finalDom':dom,'loggedOutDocument':document,'loggedOutAt':160},'requests':[{'requestGuid':'guid','nativeRequestId':'native','url':url,'method':'GET','status':401}]}
        entry={'url':url,'status':401,'at':152};self.assertTrue(evidence.token_revocation_proven(record,entry));self.assertFalse(evidence.injected_diagnostic(record,entry))
        for mutate in [lambda r:r['observations']['tokenRevocation']['logout'].update(status=500),lambda r:r['observations']['tokenRevocation']['browserRequest'].update(tokenSha256='b'*64),lambda r:r['observations']['tokenRevocation']['browserResponse']['nativeBody'].update(responseFrameId='other'),lambda r:r['observations']['tokenRevocation']['nativeResponses'].append(copy.deepcopy(response)),lambda r:r['observations']['loggedOut'].update(roots=1),lambda r:r['requests'][0].update(status=403)]:
            changed=copy.deepcopy(record);mutate(changed);self.assertFalse(evidence.token_revocation_proven(changed,entry))
        self.assertFalse(evidence.token_revocation_proven(record,{**entry,'status':403}));self.assertFalse(evidence.token_revocation_proven(record,{**entry,'url':url+'/other'}))
        changed=copy.deepcopy(record);changed['observations']['tokenRevocation']['afterRead']['rawBody']='{"CustomPrefs":{"hero":true}}';changed['observations']['tokenRevocation']['afterRead']['body']['CustomPrefs']['hero']=1;changed['before']['CustomPrefs']['hero']=1;changed['after']['CustomPrefs']['hero']=1
        self.assertFalse(evidence.token_revocation_proven(changed,entry),'Raw preference JSON booleans cannot alias numeric body values')
        system_info='http://127.0.0.1:8096/System/Info'
        record['nativeSession']={'verified':True,'userId':'fixture','tokenSha256':token}
        proof.update(reloadStartedAt=140,preRevocationSettlement={'startedAt':90,'finishedAt':99,'complete':True,'faultEvents':[],'pendingRequests':[]})
        browser['url']=system_info;record['requests'][0].update(url=system_info,at=150)
        proof['nativeRequests'][0].update(url=system_info,requestTimestamp=1)
        for row in (response,copied):
            row.update(url=system_info,headers={'content-length':'0'},faultId=None,bodyError='Actual native loading failure: net::ERR_ABORTED')
            for field in ['base64','sha256','bytes']:del row[field]
            body=row['nativeBody']
            del body['startedAt'],body['finishedAt']
            body.update(complete=False,failedAt=153,responseTimestamp=2,loadingFailure={'event':'Network.loadingFailed','requestId':'native','timestamp':3,'type':'Fetch','errorText':'net::ERR_ABORTED','canceled':True})
        native_document=document['nativeDocument']
        native_document['dom'].update(timeOrigin=145,documentStartedAt=145,performanceStartedAt=10,performanceFinishedAt=12)
        for phase in ('before','after'):
            native_document[phase]['response']['frameTree']['frame'].update(id='frame',loaderId='loader')
        entry={'url':system_info,'status':401,'at':151}
        self.assertTrue(evidence.token_revocation_proven(record,entry))
        for update in [
            lambda p:p['browserResponse']['headers'].update({'content-length':'1'}),
            lambda p:p['browserResponse']['nativeBody']['loadingFailure'].update(canceled=False),
            lambda p:p['browserResponse']['nativeBody']['loadingFailure'].update(requestId='other'),
            lambda p:p.update(reloadStartedAt=151),
            lambda p:p['preRevocationSettlement'].update(pendingRequests=['GET /Items']),
        ]:
            changed=copy.deepcopy(record);update(changed['observations']['tokenRevocation'])
            self.assertFalse(evidence.token_revocation_proven(changed,entry))
    def test_native_error_cannot_be_forged_into_intentional_diagnostics(self):
        entry={'url':'http://127.0.0.1/Items','status':503,'at':110}
        record={'name':'startup-settings','expectedInjectedDiagnostics':[entry],'faults':[],'faultResponses':[]}
        self.assertFalse(evidence.injected_diagnostic(record,entry))
        record['faults']=[{'id':1,'kind':'status','injected':True,'url':entry['url'],'path':'/Items','method':'GET','status':503,'at':100,'completedAt':120,'bodySha256':'a'*64}]
        self.assertFalse(evidence.injected_diagnostic(record,entry),'A rule definition alone is not browser receipt proof')
        response={'faultId':'1','url':entry['url'],'method':'GET','status':503,'at':115,'sha256':'a'*64,'bytes':20};record['faultResponses']=[response]
        self.assertTrue(evidence.injected_diagnostic(record,entry))
        for key,value in [('faultId','2'),('sha256','b'*64),('status',401),('url','http://127.0.0.1/Other'),('at',5000)]:
            original=response[key];response[key]=value;self.assertFalse(evidence.injected_diagnostic(record,entry),key);response[key]=original
        self.assertFalse(evidence.injected_diagnostic(record,{**entry,'at':5000}))
    def test_websocket_diagnostic_requires_exact_wire_and_browser_handshake_proof(self):
        body=b'{"error":"injected owned-loopback WebSocket handshake","ruleId":1}'
        header=f'HTTP/1.1 503 Injected Fault\r\nContent-Type: application/json\r\nContent-Length: {len(body)}\r\nX-Velvetfin-Test-Fault: 1\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n'.encode()
        fault={'websocket':True,'ruleId':1,'injected':True,'status':503,'path':'/socket?ApiKey=REDACTED','at':100,'respondedAt':120,'faultResponseMarker':'1','responseHeaders':{'x-velvetfin-test-fault':'1','content-length':str(len(body))},'responseSha256':hashlib.sha256(body).hexdigest(),'wireHeaderSha256':hashlib.sha256(header).hexdigest(),'wireResponseSha256':hashlib.sha256(header+body).hexdigest()}
        socket={'url':'ws://127.0.0.1/socket?ApiKey=REDACTED','errors':['503']};consumer={'websocket':True,'url':socket['url'],'method':'GET','status':503,'faultId':'1','headers':{'x-velvetfin-test-fault':'1','content-type':'application/json'},'at':130}
        entry={'type':'error','text':"WebSocket connection to 'ws://127.0.0.1/socket?ApiKey=REDACTED' failed: Error during WebSocket handshake: Unexpected response code: 503",'url':'http://127.0.0.1/web/node_modules.%40jellyfin.sdk.bundle.js?abc','at':140}
        record={'faults':[fault],'sockets':[socket],'consumerResponses':[consumer],'console':[entry],'exceptions':[],'badResponses':[],'during':{},'errorAccounting':{'intentional':[{'kind':'injected-websocket-handshake','entry':entry,'ruleId':1,'fault':fault,'consumer':consumer,'consumerSocket':socket}],'knownWarnings':[]}}
        self.assertEqual(evidence.endpoint_accounting_errors(record),[])
        for key in ['responseSha256','wireHeaderSha256','wireResponseSha256']:
            original=fault[key];fault[key]='0'*64;self.assertTrue(evidence.endpoint_accounting_errors(record),key);fault[key]=original
        consumer['headers']['x-velvetfin-test-fault']='2';self.assertTrue(evidence.endpoint_accounting_errors(record))
    def test_explicit_offline_window_requires_real_failure_and_successful_recovery(self):
        url='http://127.0.0.1/Velvetfin/Settings';entry={'type':'error','text':'Failed to load resource: net::ERR_INTERNET_DISCONNECTED','url':url,'at':1000}
        window={'start':500,'end':20500,'url':url,'cacheMode':'no-store','offlineNavigator':True,'onlineNavigator':True,'onlineBefore':{'url':url,'failed':False,'status':200},'probe':{'url':url,'failed':True},'restored':{'url':url,'failed':False,'status':200},'restoredStatus':200}
        record={'name':'offline-twenty-seconds','observations':{'offlineWindow':window},'requests':[{'url':url,'method':'GET','status':200,'at':400},{'url':url,'method':'GET','at':1000},{'url':url,'method':'GET','status':200,'at':20600}],'failedRequests':[{'url':url,'error':'net::ERR_INTERNET_DISCONNECTED','at':1000}]}
        self.assertTrue(evidence.injected_diagnostic(record,entry))
        for key,value in [('end',20000),('restoredStatus',401),('offlineNavigator',False),('url',url+'/Other')]:
            original=window[key];window[key]=value;self.assertFalse(evidence.injected_diagnostic(record,entry),key);window[key]=original
        record['failedRequests']=[];self.assertFalse(evidence.injected_diagnostic(record,entry))
    def test_offline_resources_require_same_origin_actual_get_failure_and_real_probe_recovery(self):
        url='http://127.0.0.1:8197/Velvetfin/Settings';image='http://127.0.0.1:8197/Items/fixture/Images/Logo';entry={'type':'error','text':'Failed to load resource: net::ERR_INTERNET_DISCONNECTED','url':image,'at':1000}
        window={'start':500,'end':20500,'url':url,'cacheMode':'no-store','offlineNavigator':True,'onlineNavigator':True,'onlineBefore':{'url':url,'failed':False,'status':200},'probe':{'url':url,'failed':True},'restored':{'url':url,'failed':False,'status':200},'restoredStatus':200}
        record={'name':'offline-twenty-seconds','observations':{'offlineWindow':window},'requests':[{'url':url,'method':'GET','status':200,'at':400},{'url':url,'method':'GET','status':200,'at':20600},{'url':image,'method':'GET','at':600}],'failedRequests':[{'url':url,'error':'net::ERR_INTERNET_DISCONNECTED','at':900},{'url':image,'error':'net::ERR_INTERNET_DISCONNECTED','at':1000}]}
        self.assertTrue(evidence.injected_diagnostic(record,entry))
        for mutate in [lambda r:r['requests'].pop(),lambda r:r['failedRequests'].pop(),lambda r:r['observations']['offlineWindow']['restored'].update(status=401),lambda r:r['requests'].pop(1)]:
            changed=copy.deepcopy(record);mutate(changed);self.assertFalse(evidence.injected_diagnostic(changed,entry))
        self.assertFalse(evidence.injected_diagnostic(record,{**entry,'url':image.replace('8197','8198')}));self.assertFalse(evidence.injected_diagnostic(record,{**entry,'text':'TypeError: unrelated product bug'}))
        address='ws://127.0.0.1:8197/socket?ApiKey=actual-fixture-token';socket_entry={**entry,'url':'http://127.0.0.1:8197/web/native-sdk.js','text':"WebSocket connection to '"+address+"' failed: Error in connection establishment: net::ERR_INTERNET_DISCONNECTED"}
        record['sockets']=[{'url':address.replace('actual-fixture-token','REDACTED'),'createdAt':800,'errors':['net::ERR_INTERNET_DISCONNECTED']}];self.assertTrue(evidence.injected_diagnostic(record,socket_entry));record['sockets'][0]['errors']=[];self.assertFalse(evidence.injected_diagnostic(record,socket_entry))
    def test_discarded_owned_asset_body_requires_finished_independent_transport_proof(self):
        record={'endpoint':'assets','variant':0};digest='a'*64;empty=hashlib.sha256(b'').hexdigest();headers={'x-velvetfin-test-fault':'1','x-velvetfin-test-body-sha256':digest}
        fault={'ruleId':1,'method':'GET','kind':'status','status':401,'at':100,'injected':True,'responseHeaders':dict(headers),'responseSha256':digest,'bodyDigestHeader':digest,'responseFinished':True,'responseFinishedAt':120,'proxyWrittenBytes':52,'proxyWrittenSha256':digest,'responseBytes':52}
        response={'method':'GET','status':401,'at':130,'bytes':0,'sha256':empty,'faultId':'1','headers':dict(headers),'bodyProof':{'kind':'browser-discarded-error-script-body','browserBytes':0,'browserSha256':empty,'proxyWrittenBytes':52,'proxyBodySha256':digest,'digestHeader':digest,'bytesMeaning':'Proxy stream finish proves bytes written by the proxy, not received or read by the browser.'}}
        self.assertTrue(evidence.discarded_asset_body(record,response,fault))
        for key,value in [('responseFinished',False),('proxyWrittenBytes',0),('proxyWrittenSha256','b'*64),('responseFinishedAt',99),('status',503)]:
            original=fault[key];fault[key]=value;self.assertFalse(evidence.discarded_asset_body(record,response,fault),key);fault[key]=original
        for key,value in [('bytes',False),('sha256','b'*64),('faultId','2'),('at',9000)]:
            original=response[key];response[key]=value;self.assertFalse(evidence.discarded_asset_body(record,response,fault),key);response[key]=original
        record['endpoint']='settings';self.assertFalse(evidence.discarded_asset_body(record,response,fault))
    def test_every_stable_runtime_schedules_both_complete_lanes(self):
        runtimes={version:Path(version) for version in ['12.0','12.1','12.2','12.3']}
        with patch.dict('sys.modules',{'recovery':SimpleNamespace(SCENARIOS=[])}):jobs=required_jobs(2,runtimes)
        names=[job[0] for job in jobs]
        for version in runtimes:
            for lane in ['endpoint-faults','scripted','conflict-clock']:self.assertEqual(names.count(version+'-'+lane),1)
    def test_scripted_release_job_is_accepted_by_the_actual_rig_argument_parser(self):
        run=subprocess.run([sys.executable,str(ROOT/'tools/rig/rig.py'),'--lane','scripted','--help'],cwd=ROOT,capture_output=True,text=True,encoding='utf-8',timeout=20)
        self.assertEqual(run.returncode,0,run.stderr)
        self.assertIn('scripted',run.stdout)
    def test_matrix_rejects_unknown_job_before_running_any_selected_job(self):
        from contextlib import redirect_stderr
        from io import StringIO
        from rig import run_matrix

        archive = self.directory / 'candidate.zip'
        archive.touch()
        registry = self.directory / 'tools/rig/runtime-registry.json'
        registry.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / 'tools/rig/runtime-registry.json', registry)
        args = ['run_matrix.py', '--level', '2', '--zip', str(archive),
                '--no-aggregate', '--only-job', '12.2-scripted']
        with patch.object(run_matrix, 'ROOT', self.directory), \
             patch.object(run_matrix, 'freeze', return_value=(self.directory, {})) as freeze, \
             patch.object(run_matrix, 'identity', return_value={}), \
             patch.object(run_matrix, 'execute', return_value={'passed': True}) as execute, \
             patch.dict(sys.modules, {'recovery': SimpleNamespace(SCENARIOS=[])}):
            stderr = StringIO()
            with patch.object(sys, 'argv', [*args, '--only-job', '12.2-scriptedd']), redirect_stderr(stderr):
                with self.assertRaises(SystemExit) as stopped:
                    run_matrix.main()
            self.assertEqual(stopped.exception.code, 2)
            self.assertIn('12.2-scriptedd', stderr.getvalue())
            freeze.assert_not_called()
            execute.assert_not_called()
            with patch.object(sys, 'argv', args):
                self.assertEqual(run_matrix.main(), 0)
            freeze.assert_called_once_with()
            execute.assert_called_once()
            self.assertEqual(execute.call_args.args[0][0], '12.2-scripted')
    def test_action_success_cannot_hide_missing_or_failed_native_setup(self):
        self.fixture('endpoint-faults');record=json.loads((self.directory/'journeys/endpoint-corpus-receipt.json').read_text())['results'][0]
        self.assertEqual(evidence.setup_errors(record['setup']),[]);record['setup']['console'].append({'type':'error','text':'tokenless socket403'})
        self.assertTrue(evidence.setup_errors(record['setup']));self.assertTrue(evidence.setup_errors(None))

    def test_offline_resources_accept_read_only_home_reads_post_and_reject_other_posts(self):
        url='http://127.0.0.1:8197/Velvetfin/Settings';home_reads='http://127.0.0.1:8197/Velvetfin/HomeReads'
        window={'start':500,'end':20500,'url':url,'cacheMode':'no-store','offlineNavigator':True,'onlineNavigator':True,'onlineBefore':{'url':url,'failed':False,'status':200},'probe':{'url':url,'failed':True},'restored':{'url':url,'failed':False,'status':200},'restoredStatus':200}
        for candidate,expected in [(home_reads,True),(home_reads+'?x=1',False),('http://127.0.0.1:8197/DisplayPreferences/velvetfin',False)]:
            entry={'type':'error','text':'Failed to load resource: net::ERR_INTERNET_DISCONNECTED','url':candidate,'at':1000}
            record={'name':'offline-twenty-seconds','observations':{'offlineWindow':window},'requests':[{'url':url,'method':'GET','status':200,'at':400},{'url':url,'method':'GET','status':200,'at':20600},{'url':candidate,'method':'POST','at':600}],'failedRequests':[{'url':url,'error':'net::ERR_INTERNET_DISCONNECTED','at':900},{'url':candidate,'error':'net::ERR_INTERNET_DISCONNECTED','at':1000}]}
            self.assertEqual(bool(evidence.injected_diagnostic(record,entry)),expected,candidate)

    def test_scripted_account_switch_and_abandoned_accept_matching_home_reads_batches(self):
        switch_record=self.scripted_case('account-switch-pending')
        switch_fault=switch_record['faults'][0];switch_req=switch_record['requests'][0]
        batch_url='http://127.0.0.1:8197/Velvetfin/HomeReads'
        switch_fault.update(url=batch_url,path='/Velvetfin/HomeReads',method='POST')
        switch_req.update(url=batch_url,method='POST',type='fetch',initiatorStack='at https://host/velvetfin/velvetfin.js:1:1',body=json.dumps([{'operation':'UserItems/Resume','parameters':{'Limit':'40'}}]))
        switch_record['observations']['heldVelvetfinRequestGuid']=switch_req['requestGuid']
        self.assertEqual(evidence.record_errors(switch_record,'scripted-recovery'),[])
        bad_limit=copy.deepcopy(switch_record);bad_limit['requests'][0]['body']=json.dumps([{'operation':'UserItems/Resume','parameters':{'Limit':'24'}}])
        self.assertTrue(evidence.record_errors(bad_limit,'scripted-recovery'))

        abandoned=self.scripted_case('abandoned-request')
        ab_fault=abandoned['faults'][0];ab_req=abandoned['requests'][0]
        ab_fault.update(url=batch_url,path='/Velvetfin/HomeReads',method='POST')
        ab_req.update(url=batch_url,method='POST',body=json.dumps([{'operation':'Items','parameters':{'Limit':'24'}}]))
        self.assertEqual(evidence.record_errors(abandoned,'scripted-recovery'),[])
        bad_op=copy.deepcopy(abandoned);bad_op['requests'][0]['body']=json.dumps([{'operation':'UserViews','parameters':{}}])
        self.assertTrue(evidence.record_errors(bad_op,'scripted-recovery'))

if __name__=='__main__':unittest.main(verbosity=2)
