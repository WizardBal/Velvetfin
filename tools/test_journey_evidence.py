"""Adversarial raw-session tests; synthetic observations are validator tests only."""
import base64,copy,hashlib,json,struct,tempfile,unittest
from pathlib import Path
from release_evidence import ROOT,sha256
import journey_evidence as evidence
from test_server_log_evidence import write_log_proof,PROVIDER_FILES

def observed(journey='J-02',engine='chromium'):
    socket={'url':'ws://127.0.0.1:1234/socket?ApiKey=REDACTED','receivedFrames':1,'errors':[],'closedAt':None}
    requests=[{'url':'http://127.0.0.1:1234/web/','method':'GET','type':'document','status':200,'at':1000},{'url':'http://127.0.0.1:1234/Users/user','method':'GET','status':200,'at':1100}]
    if journey=='J-01':requests.append({'url':'http://127.0.0.1:1234/Users/AuthenticateByName','method':'POST','status':200,'at':1050})
    setup={'kind':'interactive-login' if journey=='J-01' else 'authenticated-native-resume','startedAt':900,'completedAt':1200,'identity':{'userId':'user','serverId':'server'},'requests':requests,'console':[],'exceptions':[],'badResponses':[],'sockets':[socket],'unhandledRejections':[],'passed':True,'unexpected':[],'bootstrap':{'verified':True,'userId':'user','serverId':'server','nativeIdentity':{'uid':'user','userId':'user','serverId':'server'},'tokenSha256':'a'*64,'authenticationSource':{'endpoint':'Users/AuthenticateByName','status':200,'userIdField':'User.Id','serverIdField':'ServerId'},'handshakes':[{'url':socket['url'],'status':101}] if engine=='chromium' else []}}
    return{'journey':journey,'setup':setup,'assertions':['visible','requests','state','console'],'environment':{'engine':engine,'layout':'desktop','repetition':1},'rawDiagnostics':{'console':[],'exceptions':[],'badResponses':[],'unhandledRejections':[],'sockets':[copy.deepcopy(socket)],'handshakes':[],'captureErrors':[]}}

def j16_home_preview():
    return {'schema':'native-home-preview/v1','applicable':True,'status':'pass',
            'capabilities':{'fineHover':True,'tv':False,'maxTouchPoints':0},
            'closedPointer':{'expected':6,'observed':6,'trustedHomeMoves':6,'moves':6,'movesWithLayout':0}}

class JourneyEvidence(unittest.TestCase):
    def test_j20_native_upload_preservation_requires_bound_artwork_state_and_task(self):
        ids=['a'*32,'b'*32]
        payload=lambda data:{'base64':base64.b64encode(data).decode('ascii'),'sha256':hashlib.sha256(data).hexdigest()}
        request=lambda method,route,status,start,end:{'method':method,'route':route,'status':status,'startedAt':start,'at':end,'identity':'rig-admin'}
        uploads=[];items=[];metadata={};state={}
        for index,(identifier,width,height) in enumerate(zip(ids,[800,499],[310,101])):
            raw=b'\x89PNG\r\n\x1a\n'+struct.pack('>I4sII',13,b'IHDR',width,height)
            upload=request('POST',f'/Items/{identifier}/Images/Logo',204,1100+index*10,1105+index*10)
            encoded=payload(raw);uploads.append({'id':identifier,'width':width,'height':height,'request':upload,**encoded})
            image={'path':f'/owned/metadata/library/{identifier}/logo.png','sha256':encoded['sha256'],'bytes':len(raw)}
            backup={**image,'path':f'/owned/data/velvetfin/logo-backups/{identifier}/20000101T0000000000000-{identifier}.png'}
            stamp=image['path']+'|100'
            items.append({'id':identifier,'Name':f'Fixture {index}','IsLocked':False,'image':image,'backups':[backup],'stamp':stamp})
            metadata[identifier]=[{'ImageType':'Logo','Width':width,'Height':height}]
            state[identifier]={'Stamp':stamp,'Result':'text','Checked':'2000-01-01T00:00:00Z','HadOffers':True}
        offer_request=request('GET',f'/Items/{ids[0]}/RemoteImages?Type=Logo&IncludeAllLanguages=true',200,1140,1150)
        offers=[{'ProviderName':'Velvetfin Test Provider','Language':language,'Width':width,'Height':height}
                for language,width,height in [('ja',800,310),('en',1200,400)]]
        calls=[{'action':'offers','title':items[0]['Name'],'at':1145}]
        start=request('POST','/ScheduledTasks/Running/task',204,1201,1210)
        completion=request('GET','/ScheduledTasks/task',200,1211,1220)
        prior={'Id':'task','Key':'VelvetfinEnglishLogos','State':'Idle','Triggers':[]}
        task={**prior,'LastExecutionResult':{'Id':'task','Key':'VelvetfinEnglishLogos','Status':'Completed','StartTimeUtc':1205,'EndTimeUtc':1208}}
        before={'items':items,'metadata':metadata,'state':state,'stateBytes':payload(json.dumps(state).encode()),'calls':calls,'at':1200}
        settings=request('GET','/Velvetfin/Settings',200,1241,1245)
        proof={'uploads':uploads,'offers':{'request':offer_request,'images':offers},'task':{'previous':prior,'start':start,'completed':task,'completion':completion},
               'before':before,'after':{**copy.deepcopy(before),'at':1240},'settings':{'request':settings,'textTitles':[]}}
        server={'logoPreservation':proof,'taskRequests':[*(upload['request'] for upload in uploads),offer_request,start,completion,settings]}
        root=ROOT/'.test-results'
        with tempfile.TemporaryDirectory(dir=root) as directory:
            run=Path(directory);provider=run/'provider-calls.jsonl'
            provider.write_text(''.join(json.dumps(call)+'\n' for call in calls),encoding='utf-8')
            context=(root,run,{}, {provider.relative_to(root).as_posix():sha256(provider)})
            record=observed('J-20');record.update(behaviorIds=['VF-0012'],server=server)
            self.assertFalse(any('J20' in issue for issue in evidence.record_errors(record,auth_context=context)))
            controls=[lambda p:p['uploads'][0]['request'].update(status=200),lambda p:p['uploads'][0].update(sha256='e'*64),
                      lambda p:p['offers']['images'].pop(),lambda p:p['after']['items'][0]['image'].update(sha256='e'*64),
                      lambda p:p['after']['items'][0]['backups'].clear(),lambda p:p['after']['stateBytes'].update(sha256='e'*64),
                      lambda p:p['after']['metadata'][ids[0]][0].update(Width=1200),lambda p:p['task']['previous'].update(Triggers=[{}]),
                      lambda p:p['task']['previous'].update(LastExecutionResult=p['task']['completed']['LastExecutionResult']),
                      lambda p:p['settings']['textTitles'].append(ids[0])]
            for change in controls:
                altered=copy.deepcopy(record);change(altered['server']['logoPreservation'])
                self.assertTrue(any('J20' in issue for issue in evidence.record_errors(altered,auth_context=context)))
            self.assertTrue(any('J20' in issue for issue in evidence.record_errors(record)))
            with provider.open('a',encoding='utf-8') as stream:
                stream.write(json.dumps({'action':'offers','title':items[0]['Name'],'at':1206})+'\n')
            context[3][provider.relative_to(root).as_posix()]=sha256(provider)
            self.assertTrue(any('J20' in issue for issue in evidence.record_errors(record,auth_context=context)))

    def test_j20_no_offers_replays_two_distinct_runs_with_no_second_lookup(self):
        no_offer_id,other_id='a'*32,'b'*32
        no_offer={'id':no_offer_id,'Name':'Fixture without offers','stamp':'source','IsLocked':False,
                  'image':{'path':'/owned/original.png','sha256':'c'*64,'bytes':80},'backups':[]}
        other={**no_offer,'id':other_id,'Name':'Fixture with offers'}
        replaced={**other,'stamp':'replacement','image':{**other['image'],'sha256':'d'*64}}
        first,checked,last='2026-11-15T12:00:01Z','2026-11-15T12:00:02Z','2026-11-15T12:00:03Z'
        def task(start,end):
            return {'Id':'task','Key':'VelvetfinEnglishLogos','State':'Idle',
                    'LastExecutionResult':{'Id':'task','Key':'VelvetfinEnglishLogos','Status':'Completed',
                                           'StartTimeUtc':start,'EndTimeUtc':end}}
        calls=[{'action':'offers','title':no_offer['Name'],'at':checked,'emptyOffersItemId':no_offer_id},
               {'action':'download:valid','title':other['Name'],'at':checked}]
        state={'Result':'no-offers','Stamp':no_offer['stamp'],'Checked':checked,'HadOffers':False}
        server={'logoVerdicts':{'before':{'items':[no_offer,other],'state':{},'calls':[]},
                               'after':{'items':[copy.deepcopy(no_offer),replaced],'calls':calls,
                                        'state':{no_offer_id:state,other_id:{'Result':'replaced','Stamp':replaced['stamp']}}},
                               'completed':task(first,last)},
                'cachedCalls':{'itemId':no_offer_id,'before':len(calls),'after':len(calls), 'calls':copy.deepcopy(calls),
                               'record':copy.deepcopy(state),'item':copy.deepcopy(no_offer),
                               'completed':task('2026-11-15T12:00:04Z','2026-11-15T12:00:05Z')}}
        self.assertEqual(evidence.j20_no_offer_cache_errors(server,calls),[])

        def reject(change):
            bad=copy.deepcopy(server);change(bad)
            self.assertTrue(evidence.j20_no_offer_cache_errors(bad,bad['cachedCalls']['calls']))

        reject(lambda v:v['logoVerdicts']['after']['calls'][0].pop('emptyOffersItemId'))
        reject(lambda v:v['logoVerdicts']['after']['calls'][1].update(action='download:404'))
        reject(lambda v:v['logoVerdicts']['after']['state'][other_id].update(Result='error'))
        reject(lambda v:v['logoVerdicts']['before']['state'].update({no_offer_id:state}))
        reject(lambda v:v['cachedCalls'].update(completed=v['logoVerdicts']['completed']))
        reject(lambda v:v['cachedCalls'].update(completed=task('2026-11-22T12:00:02Z','2026-11-22T12:00:03Z')))
        reject(lambda v:v['cachedCalls']['record'].update(Checked='2026-11-15T12:00:04Z'))
        reject(lambda v:v['cachedCalls']['calls'].append({'action':'offers','title':no_offer['Name'],'at':'2026-11-15T12:00:04Z'}))
        self.assertTrue(evidence.j20_no_offer_cache_errors(server,calls+[{'action':'offers','title':no_offer['Name'],'at':'2026-11-15T12:00:04Z'}]))
        root=ROOT/'.test-results'
        root.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=root) as directory:
            run=Path(directory);provider=run/'provider-calls.jsonl'
            provider.write_text(''.join(json.dumps(call)+'\n' for call in calls),encoding='utf-8')
            record=observed('J-20')
            record.update(behaviorIds=['VF-0317'],server=server)
            context=(root,run,{}, {provider.relative_to(root).as_posix():sha256(provider)})
            self.assertFalse(any('J20' in issue for issue in evidence.record_errors(record,auth_context=context)))
            self.assertTrue(any('J20' in issue for issue in evidence.record_errors(record)))

    def test_j20_failed_logo_save_replays_the_new_backup_and_error_record(self):
        item_id='a'*32
        checked='2026-11-15T12:00:02Z'
        original={'path':'/owned/logo.png','sha256':'b'*64,'bytes':70}
        folder='/owned/velvetfin/logo-backups/'+item_id+'/'
        previous={'path':folder+'previous.png','sha256':'c'*64,'bytes':55}
        temporary={**original,'path':folder+'20261115T1200010000000-'+'d'*32+'.png'}
        item={'id':item_id,'Name':'Fixture Movie','IsLocked':False,'image':original,'stamp':'source-stamp','backups':[previous]}
        calls=[{'action':'offers','title':item['Name'],'at':checked},
               {'action':'download:corrupt','title':item['Name'],'at':checked,
                'backupObservation':{'itemId':item_id,'files':[previous,temporary]}}]
        task={'Id':'task','Key':'VelvetfinEnglishLogos','State':'Idle',
              'LastExecutionResult':{'Id':'task','Key':'VelvetfinEnglishLogos','Status':'Completed',
                                     'StartTimeUtc':'2026-11-15T12:00:01Z','EndTimeUtc':'2026-11-15T12:00:03Z'}}
        verdicts={'before':{'items':[item],'state':{},'calls':[]},
                  'after':{'items':[copy.deepcopy(item)],'calls':calls,
                           'state':{item_id:{'Result':'error','Stamp':item['stamp'],'Checked':checked}}},
                  'completed':task}
        actual=copy.deepcopy(calls)
        self.assertEqual(evidence.j20_failed_logo_save_errors(verdicts,actual),[])

        def reject(change):
            altered=copy.deepcopy(verdicts);change(altered)
            changed_actual=copy.deepcopy(altered['after']['calls'])
            self.assertTrue(evidence.j20_failed_logo_save_errors(altered,changed_actual))

        reject(lambda v:v['after']['calls'][1]['backupObservation']['files'].pop())
        reject(lambda v:v['after']['calls'][1]['backupObservation']['files'][1].update(sha256='e'*64))
        reject(lambda v:v['after']['calls'][1]['backupObservation'].update(itemId='f'*32))
        reject(lambda v:v['after']['items'][0]['backups'].append(temporary))
        reject(lambda v:v['after']['items'][0]['backups'].clear())
        reject(lambda v:v['after']['state'][item_id].update(Result='unknown'))
        reject(lambda v:v['after']['state'][item_id].update(Checked='2026-11-14T12:00:02Z'))
        reject(lambda v:v['completed']['LastExecutionResult'].update(Status='Failed'))
        self.assertTrue(evidence.j20_failed_logo_save_errors(verdicts,actual[:-1]))

        root=ROOT/'.test-results'
        with tempfile.TemporaryDirectory(dir=root) as directory:
            run=Path(directory);provider=run/'provider-calls.jsonl'
            provider.write_text(''.join(json.dumps(call)+'\n' for call in actual),encoding='utf-8')
            record=observed('J-20')
            record.update(behaviorIds=['VF-0319'],server={'logoVerdicts':verdicts})
            context=(root,run,{}, {provider.relative_to(root).as_posix():sha256(provider)})
            self.assertFalse(any('J20' in issue for issue in evidence.record_errors(record,auth_context=context)))
            self.assertTrue(any('J20' in issue for issue in evidence.record_errors(record)))
            provider.write_text('',encoding='utf-8')
            self.assertTrue(any('J20' in issue for issue in evidence.record_errors(record,auth_context=context)))

    def test_j17_keyboard_scope_requires_all_three_real_surfaces(self):
        box={'left':1,'top':1,'right':51,'bottom':51,'width':50,'height':50}
        viewport={'width':800,'height':700}
        events=[{'key':key,'type':'keydown','trusted':True} for key in ('Tab','Enter',' ','Escape')]
        focus={'focusVisible':True,'uncovered':True,'index':0,'outline':{'width':2,'style':'solid','color':'red'},
               'outlineWidth':'2px','outlineStyle':'solid','outlineColor':'red','boxShadow':'none','box':box,'viewport':viewport}
        escape={'closed':True,'openerRestored':True}
        checks=lambda count:[{**copy.deepcopy(focus),'index':i} for i in range(count)]
        customize={'expected':[{'index':i,'tabIndex':0} for i in range(25)],'keyboardEvents':events,'escape':escape,
                   'traversal':{'forward':checks(25),'reverse':list(reversed(checks(25)))}}
        collections=[{'kind':kind,'expectedControls':[{'index':0,'tabIndex':0}],
                      'forward':[{'index':0,'focus':focus}],'reverse':[{'index':0,'focus':focus}],
                      'keyboardEvents':events,'escape':escape,'artworkPixels':128} for kind in ('cast','similar')]
        proof={'actorBefore':'user','actorAfter':'user','preferencesUnchanged':True,'customize':customize,'collections':collections}
        self.assertEqual(evidence.j17_keyboard_scope_errors(proof,'user'),[])
        for change in (
            lambda p:p['collections'].pop(), lambda p:p['customize']['traversal']['reverse'].pop(),
            lambda p:p['customize']['keyboardEvents'][0].update(trusted=False),
            lambda p:p['collections'][0]['forward'][0]['focus'].update(uncovered=False),
            lambda p:p['collections'][1].update(artworkPixels=0),
            lambda p:p['collections'][1]['escape'].update(openerRestored=False),
            lambda p:p['collections'][1]['expectedControls'][0].update(tabIndex=-1),
            lambda p:p.update(preferencesUnchanged=False)):
            altered=copy.deepcopy(proof);change(altered)
            self.assertTrue(evidence.j17_keyboard_scope_errors(altered,'user'))
        record=observed('J-17')
        record.update(behaviorIds=['VF-0323'],keyboardModalScope=proof)
        self.assertFalse(any('J17' in issue for issue in evidence.record_errors(record)))
        del record['keyboardModalScope']
        self.assertTrue(any('J17' in issue for issue in evidence.record_errors(record)))

    def test_j06_touch_mouse_compatibility_requires_one_real_card_and_live_rotation(self):
        before={'actor':'user','url':'http://localhost/jellyfin/web/#/home','origin':20,'item':'a'*32}
        proof={'before':before,'after':{**before,'item':'b'*32},
               'events':[{'type':'touchstart','trusted':True,'item':before['item'],'at':100},
                         {'type':'touchend','trusted':True,'item':before['item'],'at':120},
                         {'type':'mouseenter','trusted':True,'rootEnter':True,'firesTouchEvents':True,'at':121},
                         {'type':'click','trusted':True,'item':before['item'],'at':122}]}
        self.assertEqual(evidence.j06_compatibility_errors(proof,'user'),[])
        for change in (
            lambda p:p['events'][0].update(item='foreign'),lambda p:p['events'][1].update(trusted=False),
            lambda p:p['events'][2].update(firesTouchEvents=False),lambda p:p['events'][2].update(rootEnter=False),
            lambda p:p['events'][2].update(at=119),lambda p:p['events'].pop(2),
            lambda p:p['after'].update(origin=21),lambda p:p['after'].update(item=p['before']['item']),
            lambda p:p['after'].update(url='http://localhost/jellyfin/web/#/details?id=x')):
            altered=copy.deepcopy(proof);change(altered)
            self.assertTrue(evidence.j06_compatibility_errors(altered,'user'))
        record=observed('J-06')
        record.update(behaviorIds=['VF-0349'],featuredCompatibility=proof)
        self.assertFalse(any('J06' in issue for issue in evidence.record_errors(record)))
        del record['featuredCompatibility']
        self.assertTrue(any('J06' in issue for issue in evidence.record_errors(record)))

    def test_j16_native_look_optout_rejects_cloned_nodes_and_untrusted_actions(self):
        item='a'*32
        library='http://localhost/jellyfin/web/#/movies?topParentId='+'b'*32
        href='#/details?id='+item
        before={'actor':'user','origin':10,'url':library,'ids':[item],'nativeLabel':'Native title','href':href,
                'lookOn':True,'sheetOn':True,'libraryStyling':True}
        proof={'before':before,'after':{**before,'lookOn':False,'sheetOn':False,'libraryStyling':False,
               'pageSame':True,'containerSame':True,'cardsSame':True,'anchorSame':True,'ownedArtwork':0},
              'savedTheme':'off','restored':True,'click':{'id':item,'trusted':True,'originalAnchor':True},
              'details':{'actor':'user','origin':10,'url':'http://localhost/jellyfin/web/'+href,'visible':True}}
        self.assertEqual(evidence.j16_native_optout_errors(proof,'user'),[])
        for field,changes in (
            ('after',{'cardsSame':False}),('after',{'anchorSame':False}),('after',{'ownedArtwork':1}),
            ('after',{'nativeLabel':'Changed'}),('after',{'href':'#/home'}),('after',{'libraryStyling':True}),
            ('after',{'actor':'another'}),('click',{'trusted':False}),('click',{'originalAnchor':False}),
            ('details',{'url':'http://localhost/jellyfin/web/#/details?id='+'c'*32})):
            altered=copy.deepcopy(proof);altered[field].update(changes)
            self.assertTrue(evidence.j16_native_optout_errors(altered,'user'),(field,changes))
        record=observed('J-16')
        record.update(behaviorIds=['VF-0385'],nativeLibraryOptOut=proof,homePreview=j16_home_preview())
        self.assertFalse(any('J16' in issue for issue in evidence.record_errors(record)))
        del record['nativeLibraryOptOut']
        self.assertTrue(any('J16' in issue for issue in evidence.record_errors(record)))

    def test_j16_desktop_chromium_requires_six_trusted_moves_with_no_layout(self):
        record=observed('J-16')
        record['homePreview']=j16_home_preview()
        self.assertEqual(evidence.record_errors(record),[])
        for mutate in (
            lambda p:p.pop('closedPointer'),
            lambda p:p.update(status='not-applicable',applicable=False),
            lambda p:p['capabilities'].update(fineHover=False),
            lambda p:p['closedPointer'].update(expected=0,observed=0,trustedHomeMoves=0,moves=0),
            lambda p:p['closedPointer'].update(trustedHomeMoves=5),
            lambda p:p['closedPointer'].update(moves=5),
            lambda p:p['closedPointer'].update(movesWithLayout=1),
            lambda p:p['closedPointer'].update(movesWithLayout=False),
        ):
            altered=copy.deepcopy(record)
            mutate(altered['homePreview'])
            self.assertIn('J16: closed-preview Chromium trace did not prove six trusted moves with zero layouts',
                          evidence.record_errors(altered))
        del record['homePreview']
        self.assertTrue(evidence.record_errors(record))
        record['environment']['layout']='mobile-portrait'
        self.assertEqual(evidence.record_errors(record),[])
        self.assertEqual(evidence.record_errors(observed('J-16','webkit'),'webkit'),[])

    def test_j09_date_boundaries_need_complete_native_feeds_and_requests(self):
        user='user'
        subjects=[{'id':letter*32,'year':year} for letter,year in zip('abcd',(1989,1990,1999,2000))]
        rows=[];requests=[]
        for start in (1980,1990,2000):
            key=f'decade:{start}'
            eligible=[item for item in subjects if start<=item['year']<start+10]
            request_id=f'request-{start}'
            years=','.join(str(year) for year in range(start,start+10))
            url=f'http://localhost/jellyfin/Items?userId={user}&Years={years}&SortBy=CommunityRating%2CSortName'
            requests.append({'requestGuid':request_id,'url':url,'method':'GET','status':200})
            rows.append({'key':key,'url':f'http://localhost/jellyfin/web/#/home?mq=decade%3A{start}','actor':user,'done':True,
                         'ids':[item['id'] for item in eligible],'eligible':eligible,'total':len(eligible),'requestGuids':[request_id]})
        proof={'subjects':subjects,'feeds':rows,'restored':[item['id'] for item in subjects]}
        self.assertEqual(evidence.j09_decade_errors(proof,requests,user),[])
        for mutate in (
            lambda p,r:p['feeds'][1]['ids'].pop(),
            lambda p,r:p['feeds'][1]['ids'].append(subjects[-1]['id']),
            lambda p,r:p['feeds'][1]['eligible'][0].update(year=1989),
            lambda p,r:p['feeds'][1].update(done=False),
            lambda p,r:p['feeds'][0].update(requestGuids=['request-1990']),
            lambda p,r:r[1].update(url=r[1]['url'].replace('1999','2000')),
            lambda p,r:r[1].update(url=r[1]['url'].replace('userId=user','userId=foreign')),
            lambda p,r:p['restored'].pop()):
            changed=copy.deepcopy(proof);raw=copy.deepcopy(requests);mutate(changed,raw)
            self.assertTrue(evidence.j09_decade_errors(changed,raw,user))
        record=observed('J-09')
        record.update(behaviorIds=['VF-0380'],decadeBoundaries=proof)
        record['rawDiagnostics']['requests']=requests
        self.assertFalse(any('J09' in issue for issue in evidence.record_errors(record)))
        del record['decadeBoundaries']
        self.assertTrue(any('J09' in issue for issue in evidence.record_errors(record)))

    def test_j09_service_back_uses_trusted_see_all_and_restores_the_departure(self):
        item='a'*32
        def ui(fragment,at,**state):
            return {'url':'http://localhost/jellyfin/web/#'+fragment,'actor':'user','origin':5,'at':at,**state}
        browse='/home?mq=service%3Anetflix'
        proof={'seeAll':ui('/home',10,trusted=True,row='services',label='See all: Netflix'),
               'departure':ui(browse,20,key='service:netflix',title='Netflix',scroll=512,item=item,trusted=True),
               'details':ui('/details?id='+item,30,visible=True),
               'returned':ui(browse,40,key='service:netflix',title='Netflix',scroll=514)}
        self.assertEqual(evidence.j09_service_back_errors(proof,'user'),[])
        for field,changes in (
            ('seeAll',{'trusted':False}),('seeAll',{'label':'See all: Another service'}),
            ('departure',{'scroll':0}),('departure',{'trusted':False}),
            ('details',{'url':'http://localhost/jellyfin/web/#/details?id='+'b'*32}),
            ('returned',{'url':'http://localhost/jellyfin/web/#/home?mq=service%3Adisney'}),
            ('returned',{'key':'service:disney'}),('returned',{'scroll':506}),
            ('returned',{'origin':6}),('returned',{'actor':'another'})):
            altered=copy.deepcopy(proof);altered[field].update(changes)
            self.assertTrue(evidence.j09_service_back_errors(altered,'user'),(field,changes))

        record=observed('J-09')
        record.update(behaviorIds=['VF-0334'],serviceBrowseBack=proof)
        self.assertFalse(any('J09' in issue for issue in evidence.record_errors(record)))
        del record['serviceBrowseBack']
        self.assertTrue(any('J09' in issue for issue in evidence.record_errors(record)))

    def test_j11_sole_source_sdk_requires_frozen_registry_and_exact_runtime_bytes(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);registry=root/'.test-results/rig-inputs/owned/tools/rig/runtime-registry.json';registry.parent.mkdir(parents=True);runtime=root/'runtime';sdk=runtime/'jellyfin-web/node_modules.@jellyfin.sdk.bundle.js';sdk.parent.mkdir(parents=True);sdk.write_bytes(b'sdk');registry.write_text(json.dumps({'servers':[{'minor':'12.2','channel':'stable','required':True,'runtime':'runtime'}]}));rp=registry.relative_to(root).as_posix();sp=sdk.relative_to(root).as_posix();ref={'runtimeRegistry':{'path':rp,'sha256':sha256(registry),'minor':'12.2','runtime':str(runtime)},'nativeSource':{'path':sp,'sha256':sha256(sdk)}};summary={'runtimeVersion':'12.2.3','runtime':str(runtime)};consumed={rp:sha256(registry),sp:sha256(sdk)}
            self.assertTrue(evidence.j11_sole_source_sdk_bound(root,summary,consumed,ref))
            for change in [lambda value:value.pop(sp),lambda value:value.update({sp:'0'*64}),lambda value:value.pop(rp)]:
                altered=copy.deepcopy(consumed);change(altered);self.assertFalse(evidence.j11_sole_source_sdk_bound(root,summary,altered,ref))
            altered=copy.deepcopy(ref);altered['nativeSource']['path']=rp;self.assertFalse(evidence.j11_sole_source_sdk_bound(root,summary,consumed,altered));sdk.write_bytes(b'changed');self.assertFalse(evidence.j11_sole_source_sdk_bound(root,summary,consumed,ref))
    def test_j12_native_oracle_identity_rejects_device_and_actor_mismatch(self):
        import hashlib
        child,server,token='child','server','secret';sha=lambda x:hashlib.sha256(x.encode()).hexdigest()
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);run=root/'run';folder=run/'journeys';folder.mkdir(parents=True);data=json.dumps({'User':{'Id':child},'ServerId':server,'AccessToken':token,'SessionInfo':{'DeviceId':'device','UserId':child,'ServerId':server}}).encode();(folder/'auth.bin').write_bytes(data);ref={'path':'auth.bin','sha256':hashlib.sha256(data).hexdigest(),'byteLength':len(data)};identity={'userId':child,'serverId':server,'base':'http://127.0.0.1:8197','tokenSha256':sha(token),'deviceIdSha256':sha('device'),'decodedDeviceIdSha256':sha('device'),'loginDeviceIdSha256':sha('device'),'headerSha256':{'authorization':sha('header')},'loginArtifact':ref,'browserRequestGuids':['request-1']};provenance={'kind':'browser-native','serverId':server,'deviceIdSha256':sha('device'),'decodedDeviceIdSha256':sha('device'),'headerSha256':identity['headerSha256']};proof={'nativeOracleIdentity':identity,'oracle':{'reads':[{'actor':child,'tokenSha256':sha(token),'url':'http://127.0.0.1:8197/Users/Me','provenance':provenance,'method':'GET','status':200,'body':'{}','sha256':sha('{}'),'start':1,'completedAt':2}]},'nativePreferenceReads':[{'actor':child,'tokenSha256':sha(token),'url':'http://127.0.0.1:8197/DisplayPreferences/velvetfin?userId=child&client=velvetfin','route':'/DisplayPreferences/velvetfin?userId=child&client=velvetfin','provenance':provenance,'method':'GET','status':200,'body':'{}','sha256':sha('{}'),'start':1,'completedAt':2}]};raw={'authenticationResponses':[{'status':200,'fields':{'userId':child,'tokenSha256':sha(token)},'bodyArtifact':ref}],'authenticationRequests':[{'requestGuid':'request-1','method':'GET','url':'http://127.0.0.1:8197/Users/Me','deviceIdSha256':sha('device'),'headerSha256':identity['headerSha256'],'tokens':[{'sha256':sha(token)}]}],'requests':[{'requestGuid':'request-1','status':200}]};consumed={'run/journeys/auth.bin':ref['sha256']}
            check=lambda p:evidence.j12_native_oracle_identity_errors(p,child,server,sha(token),raw,root,run,consumed)
            self.assertEqual(check(proof),[])
            for change in [lambda x:x['nativeOracleIdentity'].update(serverId='other'),lambda x:x['nativeOracleIdentity'].update(decodedDeviceIdSha256=sha('other')),lambda x:x['oracle']['reads'][0]['provenance'].update(deviceIdSha256=sha('other')),lambda x:x['oracle']['reads'][0].update(tokenSha256=sha('other'))]:
                changed=copy.deepcopy(proof);change(changed);self.assertTrue(check(changed))
            self.assertTrue(evidence.j12_native_oracle_identity_errors(proof,child,server,sha(token),raw,root,run,{}))
            # All browser-side hashes agree with each other but contradict the retained issued device.
            changed=copy.deepcopy(proof);changed_raw=copy.deepcopy(raw);forged=sha('other-device');changed['nativeOracleIdentity']['deviceIdSha256']=forged
            for row in changed['oracle']['reads']+changed['nativePreferenceReads']:row['provenance']['deviceIdSha256']=forged
            changed_raw['authenticationRequests'][0]['deviceIdSha256']=forged
            self.assertTrue(evidence.j12_native_oracle_identity_errors(changed,child,server,sha(token),changed_raw,root,run,consumed))
            # encodeURIComponent preserves !*'()~-._, encodes space/slash, and encodes UTF-8.
            from urllib.parse import quote
            self.assertEqual(quote("a /\u00e9!*'()~-._",safe="~!*'()-._",encoding='utf-8',errors='strict'),"a%20%2F%C3%A9!*'()~-._")

    def test_j19_phase_evidence_checks_all_owned_account_switches(self):
        user,admin,server='a'*32,'b'*32,'c'*32
        def out(t,u,n):return {'kind':'sign-out','start':t,'completedAt':t+10,'completed':True,'userId':u,'tokenSha256':str(n)*64,'nativeBefore':{'uid':u,'serverId':server},'remainingUserId':None,'remainingTokenSha256':None}
        def into(t,u,n):return {'kind':'sign-in','start':t,'completedAt':t+10,'completed':True,'userId':u,'serverId':server,'tokenSha256':str(n)*64,'nativeIdentity':{'uid':u,'userId':u,'serverId':server}}
        def request(t,u):return {'at':t,'method':'GET','url':'http://localhost/jellyfin/DisplayPreferences/usersettings?userId='+u}
        case={'initialUserId':user,'adminUserId':admin,'serverId':server,'initialTokenSha256':'1'*64,'startAt':90,'endAt':300,'actions':[out(100,user,1),into(110,admin,2),out(140,admin,2),into(150,user,3),out(180,user,3),into(190,admin,4),out(220,admin,4),into(230,user,5)],'requests':[request(95,user),request(115,admin),request(155,user),request(195,admin),request(235,user)]}
        self.assertEqual(evidence.j19_account_phase_errors(case),[])
        for change in [lambda x:x['requests'].__setitem__(1,request(115,user)),lambda x:x['requests'].__setitem__(2,request(155,admin)),lambda x:x['requests'].__setitem__(3,request(195,'d'*32)),lambda x:x['actions'][1].update(completed=False),lambda x:x['actions'][3]['nativeIdentity'].update(uid=admin),lambda x:x['actions'][4].update(start=155),lambda x:x['actions'][5].update(tokenSha256='2'*64),lambda x:x['actions'].pop()]:
            altered=copy.deepcopy(case);change(altered);self.assertTrue(evidence.j19_account_phase_errors(altered))
        import hashlib
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);run=root/'run-1';run.mkdir();data=json.dumps({'users':{'adult-new':{'Id':user},'admin':{'Id':admin}}}).encode();(run/'people.json').write_bytes(data);consumed={'run-1/people.json':hashlib.sha256(data).hexdigest()};observation=observed('J-19');observation['startedAt']='1970-01-01T00:00:00.090Z';observation['accountPhaseProof']={**copy.deepcopy(case),'requestStartIndex':0,'requestEndIndex':len(case['requests'])};observation['setup']['bootstrap'].update(userId=user,serverId=server,tokenSha256='1'*64);observation['rawDiagnostics'].update(requests=copy.deepcopy(case['requests']),authenticationActions=copy.deepcopy(case['actions']));context=(root,run,{},consumed)
            self.assertFalse(any('J19' in issue for issue in evidence.record_errors(observation,auth_context=context)))
            observation['accountPhaseProof']['requests'][1]=request(115,user);self.assertTrue(any('J19' in issue for issue in evidence.record_errors(observation,auth_context=context)))
            observation['accountPhaseProof']['requests']=copy.deepcopy(case['requests']);self.assertTrue(any('J19' in issue for issue in evidence.record_errors(observation,auth_context=(root,run,{},{}))))
    def test_j12_visibility_replays_raw_ids_and_rejects_missing_or_foreign_data(self):
        actor='b'*32;item='c'*32;view='d'*32
        proof={'oracle':{'actor':actor,'policy':{'MaxParentalRating':5,'BlockUnratedItems':['Movie','Series']},'items':{'route':'/Items?userId='+actor+'&Recursive=true','total':1,'records':[{'id':item,'rating':'PG'}]},'views':{'route':'/Users/'+actor+'/Views','ids':[view]}},'actualHome':{'actor':actor,'url':'http://localhost/#/home','foreign':0,'rows':[{'key':'latestMovies','ids':[item],'feeds':1}],'otherIds':[view]},'feeds':[{'rowKey':'latestMovies','snapshots':[{'actor':actor,'key':'latestMovies','url':'http://localhost/#/home?mq=latestMovies','ids':[item],'foreign':False,'done':True}]}]}
        import hashlib
        admin='a'*32
        from test_j01_evidence import config_page
        def read(route,owner,body):
            body=config_page(body) if route=='/web/' else json.dumps(body,separators=(',',':'));return {'method':'GET','route':route,'url':'http://localhost'+route,'actor':owner,'tokenSha256':'1'*64,'start':1,'completedAt':2,'status':200,'body':body,'sha256':hashlib.sha256(body.encode()).hexdigest(),'byteLength':len(body.encode())}
        policy={'MaxParentalRating':5,'BlockUnratedItems':['Movie','Series']};pg={'Name':'PG','Value':5}
        proof['oracle'].update(country='US',pg=pg,reads=[read('/Users/Me',actor,{'Id':actor,'Policy':policy}),read(proof['oracle']['items']['route'],actor,{'TotalRecordCount':1,'Items':[{'Id':item,'OfficialRating':'PG'}]}),read(proof['oracle']['views']['route'],actor,{'Items':[{'Id':view}]}),read('/Localization/ParentalRatings',admin,[pg]),read('/System/Configuration',admin,{'MetadataCountryCode':'US'}),read('/DisplayPreferences/velvetfin?userId='+actor+'&client=velvetfin',actor,{'CustomPrefs':{}}),read('/web/',actor,{'rows':['latestMovies']})])
        proof.update(expectedRows=['latestMovies'],missingRows=[],emptyRows=[],genreInventory=None,serviceInventory=None,serviceProof={'style':'bar','controls':[],'initialControls':{'actor':actor,'url':'http://localhost/#/home','controls':[]},'panels':[]});proof['actualHome']['serviceControls']=[]
        proof['feeds'][0]['key']='latestMovies'
        self.assertEqual(evidence.j12_visibility_errors(proof,actor),[])
        html=proof['oracle']['reads'][-1]['body']
        for bad_html in (html+html,'<!--'+html+'-->',config_page({'rows':['latestShows']}),html.replace('application/json','text/plain')):
            altered=copy.deepcopy(proof);row=altered['oracle']['reads'][-1];data=bad_html.encode()
            row.update(body=bad_html,sha256=hashlib.sha256(data).hexdigest(),byteLength=len(data))
            self.assertTrue(evidence.j12_visibility_errors(altered,actor))
        for fields in ({'byteLength':0},{'actor':admin},{'route':'/web/velvetfin/config.json','url':'http://localhost/web/velvetfin/config.json'}):
            altered=copy.deepcopy(proof);altered['oracle']['reads'][-1].update(fields)
            self.assertTrue(evidence.j12_visibility_errors(altered,actor))
        for change in [lambda x:x['actualHome']['rows'][0]['ids'].append('e'*32),lambda x:x['oracle']['items'].update(total=2),lambda x:x['feeds'][0]['snapshots'][0].update(done=False),lambda x:x['feeds'][0]['snapshots'][0].update(actor='a'*32),lambda x:x['feeds'].clear(),lambda x:x['oracle']['views']['ids'].clear(),lambda x:x['oracle']['reads'][0].update(body='{}'),lambda x:x['oracle']['reads'][0].update(actor='a'*32),lambda x:x.update(missingRows=['recent']),lambda x:x['oracle']['policy'].update(MaxParentalRating=10),lambda x:x['feeds'][0]['snapshots'][0]['ids'].append('e'*32)]:
            altered=copy.deepcopy(proof);change(altered);self.assertTrue(evidence.j12_visibility_errors(altered,actor))

        # Unknown or explicitly unrated media still fails even when Native
        # admits it despite the fixture's strict policy.
        for bad_rating in ['Unrated','not-in-native-rating-map',None]:
            altered=copy.deepcopy(proof);altered['oracle']['items']['records'][0]['rating']=bad_rating;row=next(x for x in altered['oracle']['reads'] if x['route']==altered['oracle']['items']['route']);raw=json.loads(row['body']);raw['Items'][0]['OfficialRating']=bad_rating;row['body']=json.dumps(raw,separators=(',',':'));row['sha256']=hashlib.sha256(row['body'].encode()).hexdigest();self.assertTrue(evidence.j12_visibility_errors(altered,actor))
        altered=copy.deepcopy(proof);altered['oracle']['policy']['BlockUnratedItems']=['Movie'];row=next(x for x in altered['oracle']['reads'] if x['route']=='/Users/Me');raw=json.loads(row['body']);raw['Policy']['BlockUnratedItems']=['Movie'];row['body']=json.dumps(raw,separators=(',',':'));row['sha256']=hashlib.sha256(row['body'].encode()).hexdigest();self.assertTrue(evidence.j12_visibility_errors(altered,actor))

        # A settled missing My List row is justified only by its same-actor
        # native favorite query returning no eligible items.
        from urllib.parse import urlencode
        config_read=next(x for x in proof['oracle']['reads'] if x['route']=='/web/')
        config_read.update(read('/web/',actor,{'rows':['latestMovies','mylist']}))
        route='/Items?'+urlencode({'userId':actor,'EnableTotalRecordCount':'true','Recursive':'true','Limit':'30','IncludeItemTypes':'Movie,Series','IsFavorite':'true','SortBy':'DateCreated','SortOrder':'Descending'})
        proof['oracle']['reads'].append(read(route,actor,{'Items':[],'TotalRecordCount':0}));proof['expectedRows'].append('mylist');proof['emptyRows'].append({'key':'mylist','outcome':'absent','threshold':1,'routes':[route]})
        self.assertEqual(evidence.j12_visibility_errors(proof,actor),[])
        def add_favorite(x):
            row=x['oracle']['reads'][-1];row['body']=json.dumps({'Items':[{'Id':item}],'TotalRecordCount':1},separators=(',',':'));row['sha256']=hashlib.sha256(row['body'].encode()).hexdigest()
        for change in [lambda x:x['emptyRows'].clear(),lambda x:x['emptyRows'][0].update(threshold=3),lambda x:x['emptyRows'][0].update(outcome='hidden'),lambda x:x['oracle']['reads'][-1].update(actor=admin),lambda x:x['oracle']['reads'][-1].update(status=403),lambda x:x['emptyRows'][0].update(routes=['/wrong']),add_favorite]:
            altered=copy.deepcopy(proof);change(altered);self.assertTrue(evidence.j12_visibility_errors(altered,actor))

    def test_j12_service_panel_inventory_rejects_skipped_controls_and_feeds(self):
        actor='b'*32;item='c'*32;view='d'*32;admin='a'*32
        import hashlib
        from test_j01_evidence import config_page
        def read(route,owner,body):
            body=config_page(body) if route=='/web/' else json.dumps(body,separators=(',',':'));return {'method':'GET','route':route,'url':'http://localhost'+route,'actor':owner,'tokenSha256':'1'*64,'start':1,'completedAt':2,'status':200,'body':body,'sha256':hashlib.sha256(body.encode()).hexdigest(),'byteLength':len(body.encode())}
        pg={'Name':'PG','Value':5};policy={'MaxParentalRating':5,'BlockUnratedItems':['Movie','Series']};item_route='/Items?userId='+actor+'&Recursive=true';view_route='/Users/'+actor+'/Views'
        reads=[read('/Users/Me',actor,{'Id':actor,'Policy':policy}),read(item_route,actor,{'TotalRecordCount':1,'Items':[{'Id':item,'OfficialRating':'PG'}]}),read(view_route,actor,{'Items':[{'Id':view}]}),read('/Localization/ParentalRatings',admin,[pg]),read('/System/Configuration',admin,{'MetadataCountryCode':'US'}),read('/DisplayPreferences/velvetfin?userId='+actor+'&client=velvetfin',actor,{'CustomPrefs':{}})]
        for style in ['bar','tiles']:
            controls=[{'index':i,'name':name,'controls':'baseline-panel','kind':'chip' if style=='bar' else 'tile'} for i,name in enumerate(['Netflix','Hulu'])]
            def generation(panel_id):return {'actor':actor,'url':'http://localhost/#/home','controls':[{**control,'controls':panel_id} for control in controls]}
            def panel_state(index,name,panel_id):return {'index':index,'actor':actor,'url':'http://localhost/#/home','id':panel_id,'controlId':panel_id,'owned':True,'idCount':1,'expanded':'true','hidden':False,'foreign':False,'name':name,'ids':[item],'allControls':1,'moreControls':1}
            panels=[]
            for i,(name,key) in enumerate([('Netflix','netflix'),('Hulu','hulu')]):
                first='first-generation-'+str(i);second='more-generation-'+str(i);panels.append({**panel_state(i,name,first),'activationControls':generation(first),'moreControlsSnapshot':generation(second),'morePanel':panel_state(i,name,second),'feedKey':'service:'+key,'feedIndices':[1+2*i,2+2*i]})
            def feed(row,key,ref=None):
                snapshots=[{'actor':actor,'key':key,'url':'http://localhost/#/home?mq='+key,'ids':[item],'foreign':False,'done':ref is None}]
                return {'rowKey':row,'key':key,'snapshots':snapshots,**({'duplicate':True,'completedFeedIndex':ref} if ref is not None else {})}
            feeds=[feed('latestMovies','latestMovies')]+[entry for i,key in enumerate(['service:netflix','service:hulu']) for entry in [feed('services',key),feed('services',key,1+2*i)]]
            proof={'oracle':{'actor':actor,'policy':policy,'items':{'route':item_route,'total':1,'records':[{'id':item,'rating':'PG'}]},'views':{'route':view_route,'ids':[view]},'country':'US','pg':pg,'reads':copy.deepcopy(reads)+[read('/web/',actor,{'rows':['latestMovies','services'],'serviceStyle':style})]},'actualHome':{'actor':actor,'url':'http://localhost/#/home','foreign':0,'rows':[{'key':'latestMovies','ids':[item],'feeds':1},{'key':'services','ids':[],'feeds':0}],'otherIds':[view],'serviceControls':generation('home-generation')['controls']},'expectedRows':['latestMovies','services'],'missingRows':[],'emptyRows':[],'genreInventory':None,'serviceInventory':None,'serviceProof':{'style':style,'controls':controls,'initialControls':generation('baseline-panel'),'panels':panels},'feeds':feeds}
            self.assertEqual(evidence.j12_visibility_errors(proof,actor),[])
            changes=[lambda x:x['serviceProof']['panels'].pop(),lambda x:x['serviceProof']['controls'].pop(),lambda x:x['serviceProof']['panels'][1].update(actor=admin),lambda x:x['serviceProof']['panels'][1]['ids'].append('e'*32),lambda x:x['serviceProof']['panels'][0].update(hidden=True),lambda x:x['serviceProof']['panels'][0].update(moreControls=0),lambda x:x['serviceProof']['panels'][1].update(feedIndices=[1,2]),lambda x:x['feeds'].pop(),lambda x:x['feeds'][3].update(key='service:netflix')]
            for change in changes:
                altered=copy.deepcopy(proof);change(altered);self.assertTrue(evidence.j12_visibility_errors(altered,actor))
            generation_changes=[lambda x:x['serviceProof']['panels'][0]['activationControls']['controls'].pop(),lambda x:x['serviceProof']['panels'][0]['activationControls']['controls'].reverse(),lambda x:x['serviceProof']['panels'][0]['activationControls']['controls'][1].update(name='Disney+'),lambda x:x['serviceProof']['panels'][0]['activationControls'].update(actor=admin),lambda x:x['serviceProof']['panels'][0].update(controlId='foreign-panel'),lambda x:x['serviceProof']['panels'][0].update(owned=False),lambda x:x['serviceProof']['panels'][0].update(idCount=2),lambda x:x['serviceProof']['panels'][0]['morePanel'].update(id='first-generation-0'),lambda x:x['serviceProof']['panels'][0]['morePanel'].update(controlId='foreign-panel'),lambda x:x['serviceProof']['panels'][0]['morePanel'].update(owned=False),lambda x:x['serviceProof']['panels'][0]['moreControlsSnapshot']['controls'].reverse(),lambda x:x['serviceProof']['panels'][0]['morePanel']['ids'].append('e'*32)]
            for change in generation_changes:
                altered=copy.deepcopy(proof);change(altered);self.assertTrue(evidence.j12_visibility_errors(altered,actor))
            duplicate_changes=[lambda x:x['feeds'][2]['snapshots'].clear(),lambda x:x['feeds'][2]['snapshots'][0]['ids'].append('e'*32),lambda x:x['feeds'][2]['snapshots'][0].update(actor=admin),lambda x:x['feeds'][2]['snapshots'][0].update(url='http://localhost/#/search?mq=service:netflix'),lambda x:x['feeds'][2]['snapshots'][0].update(url='http://localhost/#/home?mq=service:hulu'),lambda x:x['feeds'][2]['snapshots'][0].update(key='service:hulu'),lambda x:x['feeds'][2]['snapshots'][0].update(foreign=True),lambda x:x['feeds'][2]['snapshots'][0].update(done=None),lambda x:x['feeds'][2].pop('completedFeedIndex'),lambda x:x['feeds'][2].update(completedFeedIndex=2),lambda x:x['feeds'][2].update(completedFeedIndex=3),lambda x:x['feeds'][2].update(completedFeedIndex=0),lambda x:x['feeds'][4].update(completedFeedIndex=2),lambda x:x['feeds'][1]['snapshots'][-1].update(done=False)]
            for change in duplicate_changes:
                altered=copy.deepcopy(proof);change(altered);self.assertTrue(evidence.j12_visibility_errors(altered,actor))

    def test_j12_native_source_requires_consumed_and_matching_runtime_bytes(self):
        import hashlib
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);web=root/'runtime/jellyfin-web';web.mkdir(parents=True);file=web/'users-edit.abc.chunk.js';file.write_bytes(b'actual native source');relative=file.relative_to(root).as_posix();digest=hashlib.sha256(file.read_bytes()).hexdigest();entry={'path':relative,'sha256':digest}
            self.assertTrue(evidence.j12_native_source_is_bound(root,web,entry,{relative:digest}))
            self.assertFalse(evidence.j12_native_source_is_bound(root,web,entry,{}));self.assertFalse(evidence.j12_native_source_is_bound(root,web,entry,{relative:'0'*64}));self.assertFalse(evidence.j12_native_source_is_bound(root,root,entry,{relative:digest}));self.assertFalse(evidence.j12_native_source_is_bound(root,web,{'path':relative,'sha256':'0'*64},{relative:'0'*64}))
            file.write_bytes(b'changed native source');self.assertFalse(evidence.j12_native_source_is_bound(root,web,entry,{relative:digest}))

    def test_j12_native_parental_enum_source_binds_ui_module_and_sdk_export(self):
        sdk='36657:function(e,t,n){n.d(t,{d:function(){return r}});var r={Movie:"Movie",Series:"Series"}},35310:function(e,t,n){}'
        for alias in ['_','K']:
            ui=alias+'=n(36657);translate("Movies"),value:'+alias+'.d.Movie;translate("Shows"),value:'+alias+'.d.Series;BlockUnratedItems'
            result=evidence.j12_native_unrated_options(sdk,ui);self.assertEqual(result['alias'],alias);self.assertEqual(result['moduleId'],'36657')
            for bad_sdk,bad_ui in [(sdk.replace('Series:"Series"','Series:"Other"'),ui),(sdk,ui.replace(alias+'.d.Series','X.d.Series')),(sdk,ui.replace('n(36657)','n(99999)'))]:
                with self.assertRaises(ValueError):evidence.j12_native_unrated_options(bad_sdk,bad_ui)

    def test_j12_policy_fixture_replays_pg_unrated_and_full_restore(self):
        import hashlib
        child='b'*32;admin='a'*32;token='1'*64;original={'MaxParentalRating':5,'BlockUnratedItems':[],'EnableRemoteAccess':True};applied={**original,'BlockUnratedItems':['Movie','Series']};pg={'Name':'PG','Value':5};user='/Users/'+child
        def row(role,method,route,at,response,request=None):
            body='' if response is None else json.dumps(response,separators=(',',':'));payload=None if request is None else json.dumps(request,separators=(',',':'))
            return {'role':role,'method':method,'route':route,'url':'http://localhost'+route,'actor':admin,'tokenSha256':token,'startedAt':at,'completedAt':at+1,'status':204 if method=='POST' else 200,'requestBody':payload,'requestSha256':None if payload is None else hashlib.sha256(payload.encode()).hexdigest(),'body':body,'sha256':hashlib.sha256(body.encode()).hexdigest()}
        reads=[row('before','GET',user,10,{'Id':child,'Policy':original}),row('ratings','GET','/Localization/ParentalRatings',12,[pg]),row('apply','POST',user+'/Policy',14,None,applied),row('applied','GET',user,16,{'Id':child,'Policy':applied}),row('restore','POST',user+'/Policy',40,None,original),row('restored','GET',user,42,{'Id':child,'Policy':original})]
        proof={'actor':admin,'childId':child,'tokenSha256':token,'reads':reads,'appliedAt':18,'restoredAt':44};phase={'actions':[{'start':20},{'start':25},{'completedAt':39},{'start':45}]}
        self.assertEqual(evidence.j12_policy_fixture_errors(proof,child,admin,phase,applied),[])
        def mutate_body(row,value,request=False):
            field='requestBody' if request else 'body';digest='requestSha256' if request else 'sha256';row[field]=json.dumps(value,separators=(',',':'));row[digest]=hashlib.sha256(row[field].encode()).hexdigest()
        bad_policy={**original,'BlockUnratedItems':['Movie']};bad_restore={**original,'EnableRemoteAccess':False}
        changes=[lambda x:x['reads'][2].update(actor=child),lambda x:x['reads'][3].update(status=403),lambda x:x['reads'][3].update(body='{}'),lambda x:mutate_body(x['reads'][2],bad_policy,True),lambda x:mutate_body(x['reads'][3],{'Id':child,'Policy':bad_policy}),lambda x:mutate_body(x['reads'][4],bad_restore,True),lambda x:mutate_body(x['reads'][5],{'Id':child,'Policy':bad_restore}),lambda x:x.update(appliedAt=21),lambda x:x.update(restoredAt=46)]
        for change in changes:
            altered=copy.deepcopy(proof);change(altered);self.assertTrue(evidence.j12_policy_fixture_errors(altered,child,admin,phase,applied))
        self.assertTrue(evidence.j12_policy_fixture_errors(proof,child,admin,phase,bad_policy))

    def test_j12_phase_evidence_reconstructs_actor_changes_and_rejects_cross_account_requests(self):
        adult,child,third,server='a'*32,'b'*32,'c'*32,'d'*32
        def request(at,user,path=False):return {'at':at,'method':'GET','url':('http://127.0.0.1:8197/jellyfin/Users/'+user+'/Views') if path else ('http://127.0.0.1:8197/jellyfin/DisplayPreferences/usersettings?userId='+user+'&client=emby')}
        def logout(start,end,user,token):return {'kind':'sign-out','start':start,'completedAt':end,'completed':True,'userId':user,'tokenSha256':token*64,'nativeBefore':{'uid':user,'serverId':server},'remainingUserId':None,'remainingTokenSha256':None}
        def login(start,end,user,token):return {'kind':'sign-in','start':start,'completedAt':end,'completed':True,'userId':user,'serverId':server,'tokenSha256':token*64,'nativeIdentity':{'uid':user,'userId':user,'serverId':server}}
        case={'initialUserId':adult,'initialTokenSha256':'1'*64,'childUserId':child,'serverId':server,'startAt':100,'endAt':500,'actions':[logout(120,150,adult,'1'),login(150,210,child,'2'),logout(300,330,child,'2'),login(330,400,adult,'3')],'requests':[request(110,adult),request(180,child),request(250,child,True),request(310,child),request(350,adult),request(450,adult,True)]}
        self.assertEqual(evidence.j12_account_phase_errors(case),[])
        for change in [lambda x:x['requests'].__setitem__(1,request(180,adult)),lambda x:x['requests'].__setitem__(2,request(250,adult,True)),lambda x:x['requests'].__setitem__(4,request(350,child)),lambda x:x['requests'].__setitem__(5,request(450,third,True)),lambda x:x['requests'][2].update(url=x['requests'][2]['url']+'?userId='+adult),lambda x:x['requests'][1].pop('at'),lambda x:x['actions'][1].update(completed=False),lambda x:x['actions'][1]['nativeIdentity'].update(uid=third),lambda x:x['actions'][2].update(start=200),lambda x:x['actions'].append(copy.deepcopy(x['actions'][1]))]:
            changed=copy.deepcopy(case);change(changed);self.assertTrue(evidence.j12_account_phase_errors(changed))
        import hashlib
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);run=root/'run-1';run.mkdir();data=json.dumps({'users':{'adult-new':{'Id':adult},'child-pg':{'Id':child},'admin':{'Id':third}}}).encode();(run/'people.json').write_bytes(data);consumed={'run-1/people.json':hashlib.sha256(data).hexdigest()};observation=observed('J-12');observation['startedAt']='1970-01-01T00:00:00.100Z';observation['accountPhaseProof']={**copy.deepcopy(case),'requestStartIndex':0,'requestEndIndex':len(case['requests'])};observation['setup']['bootstrap'].update(userId=adult,serverId=server,tokenSha256='1'*64);observation['rawDiagnostics'].update(requests=copy.deepcopy(case['requests']),authenticationActions=copy.deepcopy(case['actions']));context=(root,run,{},consumed)
            self.assertFalse(any('J12 account phase' in issue or 'J12 owned actor' in issue for issue in evidence.record_errors(observation,auth_context=context)))
            observation['accountPhaseProof']['requests'][1]=request(180,adult);self.assertTrue(any('J12 account phase' in issue or 'J12 owned actor' in issue for issue in evidence.record_errors(observation,auth_context=context)))
            observation['accountPhaseProof']['requests']=copy.deepcopy(case['requests']);self.assertTrue(any('J12 owned actor' in issue for issue in evidence.record_errors(observation,auth_context=(root,run,{},{}))))
    def test_native_auth_indices_require_bound_independent_exact_join(self):
        from unittest.mock import patch
        import native_auth_evidence
        module=Path(native_auth_evidence.__file__).resolve();digest=sha256(module);relative=module.relative_to(ROOT).as_posix();row={'socketIndex':1,'errorIndex':0,'consoleIndex':2,'requestId':'native-1'};annotation={'startup':[row],'logout':[]};result={'startup':[row],'logout':[],'problems':['Capture v2 is evidence only; no native-auth error is qualified']};files=[ROOT/'plugin/tools/rig/e2e'/name for name in ['session-diagnostics.js','native-auth-transition.js','native-auth-audit.js','native-probe-auth.js']];producer=[{'path':str(f),'sha256':sha256(f)} for f in files];consumed={relative:digest,**{f.relative_to(ROOT).as_posix():sha256(f) for f in files}};context=(ROOT,ROOT,{},consumed)
        with patch.object(native_auth_evidence,'audit',return_value=result):
            self.assertEqual(evidence.auth_indices({}, {},annotation,context,producer)['socket'],{(1,0)})
            altered=copy.deepcopy(annotation);altered['startup'][0]['requestId']='other';self.assertEqual(evidence.auth_indices({}, {},altered,context,producer)['socket'],set())
            self.assertEqual(evidence.auth_indices({}, {},annotation,(ROOT,ROOT,{}, {**consumed,relative:'f'*64}),producer)['socket'],set())
    def test_upgrade_journey_cannot_pass_without_real_upgrade_control(self):
        self.assertTrue(any('J25 actual upgrade control proof missing' in issue for issue in evidence.record_errors(observed('J-25'))))
    def test_upgrade_recovery_is_bound_to_same_user_and_actual_live_socket(self):
        token='a'*64;socket={'nativeCdpRequestId':'s1','url':'ws://127.0.0.1:1234/jellyfin/socket?ApiKey=REDACTED','createdAt':1200,'receivedFrames':1,'errors':[],'closedAt':None}
        handshake={'requestId':'s1','url':socket['url'],'tokenSha256':token,'request':{'timestamp':1,'wallTime':1.2},'response':{'status':101,'timestamp':1.01},'frames':[{'opcode':1,'timestamp':1.02,'bytes':3,'payloadSha256':'b'*64}],'errors':[]}
        proof={'base':'http://127.0.0.1:1234/jellyfin/','controlRequest':{'action':'upgrade'},'controlResponse':{'stopRequestedAt':1000,'completedAt':1300,'newProcess':{'startEpochMs':1100}},'upgradeRecovery':{'authenticated':{'url':'http://127.0.0.1:1234/jellyfin/Users/user','method':'GET','status':200,'userId':'user','tokenSha256':token,'startedAt':1400,'finishedAt':1500},'handshakes':[handshake],'recoveryHandshakeId':'s1','nativeSockets':[copy.deepcopy(socket)],'observedAt':1600}}
        import base64,hashlib
        body=b'{"Id":"user"}';header={'authorization':'e'*64};url='http://127.0.0.1:1234/jellyfin/Users/user';current={'requestGuid':'browser-user','status':200,'userId':'user','at':800};proof['baselineControl']={'response':{'completedAt':700}}
        proof['upgradeRecovery'].update(preStopAttempts=[{'url':url,'status':200,'finishedAt':900,'tokenSha256':token,'requestHeaderSha256':dict(header),'body':{'base64':base64.b64encode(body).decode(),'bytes':len(body),'sha256':hashlib.sha256(body).hexdigest()}}],recoveryAttempts=[{'url':url,'status':200,'startedAt':1400,'finishedAt':1500,'tokenSha256':token,'requestHeaderSha256':dict(header)}],probeIdentity={'userId':'user','serverId':'server','tokenSha256':token,'deviceIdSha256':'d'*64,'headerSha256':dict(header)},preStopBrowserCurrentUser=[current])
        bootstrap={'userId':'user','serverId':'server','tokenSha256':token,'issuedSession':{'deviceId':'d'*64}};raw={'sockets':[socket],'requests':[{'requestGuid':'browser-user','method':'GET','status':200}],'authenticationCurrentUsers':[current],'authenticationRequests':[{'requestGuid':'browser-user','tokens':[{'sha256':token}]}]}
        self.assertEqual(evidence.upgrade_recovery_errors(proof,bootstrap,raw),[])
        for change in [lambda p:p['upgradeRecovery']['authenticated'].update(tokenSha256='c'*64),lambda p:p['upgradeRecovery']['authenticated'].update(status=503),lambda p:p['upgradeRecovery']['authenticated'].update(userId='other'),lambda p:p['upgradeRecovery']['preStopAttempts'][0].update(status=401),lambda p:p['upgradeRecovery']['recoveryAttempts'][0]['requestHeaderSha256'].update(authorization='f'*64),lambda p:p['upgradeRecovery']['probeIdentity'].update(deviceIdSha256='f'*64),lambda p:p['upgradeRecovery']['handshakes'][0].update(closed={'timestamp':2}),lambda p:p['upgradeRecovery']['handshakes'][0]['frames'].clear(),lambda p:p['upgradeRecovery'].update(recoveryHandshakeId='other'),lambda p:p['upgradeRecovery']['nativeSockets'][0].update(receivedFrames=0)]:
            changed=copy.deepcopy(proof);change(changed);self.assertTrue(evidence.upgrade_recovery_errors(changed,bootstrap,raw))
        changed=copy.deepcopy(raw);changed['sockets'][0]['nativeCdpRequestId']='other';self.assertTrue(evidence.upgrade_recovery_errors(proof,bootstrap,changed))
        changed=copy.deepcopy(raw);changed['sockets'][0]['closedAt']=1700;self.assertEqual(evidence.upgrade_recovery_errors(proof,bootstrap,changed),[])
        changed['sockets'][0]['closedAt']=1599;self.assertTrue(evidence.upgrade_recovery_errors(proof,bootstrap,changed))
    def test_complete_resumed_and_actual_interactive_setup_validate(self):
        for journey in ['J-01','J-02']:
            row=observed(journey);self.assertEqual(evidence.setup_errors(row['setup'],journey=journey),[])
    def test_complete_j01_record_requires_both_observation_phases(self):
        from test_j01_evidence import canonical_j01
        row=observed('J-01','firefox');row['j01'],row['rawDiagnostics']['requests']=canonical_j01()
        self.assertEqual(evidence.record_errors(row,'firefox'),[])
        broken=copy.deepcopy(row);broken['j01']['coldReload']['observation']['firstHero']['userId']='wrong'
        self.assertTrue(any('J01' in issue for issue in evidence.record_errors(broken,'firefox')))
        del row['j01'];self.assertTrue(any('J01' in issue for issue in evidence.record_errors(row,'firefox')))
    def test_explicit_initial403_cannot_be_sliced_or_waived_by_positive_flags(self):
        row=observed();row['setup']['console']=[{'type':'error','text':'WebSocket403','at':950}];row['setup']['knownWarnings']=copy.deepcopy(row['setup']['console'])
        self.assertTrue(any('initial setup console' in issue for issue in evidence.record_errors(row)))
    def test_setup_http_or_exception_before_old_start_still_blocks(self):
        for field in ['badResponses','exceptions','unhandledRejections']:
            row=observed();row['setup'][field]=[{'at':950,'status':403}];self.assertTrue(evidence.record_errors(row))
    def test_raw_diagnostics_cannot_be_replaced_with_four_assertion_names(self):
        row=observed();del row['rawDiagnostics'];self.assertTrue(any('unsliced' in issue for issue in evidence.record_errors(row)))
        for field in ['captureErrors','handshakes','sockets']:
            row=observed();row['rawDiagnostics'][field]=[{'status':503,'errors':['failed']}];self.assertTrue(evidence.record_errors(row))
    def test_setup_requires_initial_document_and_current_identity_transport(self):
        for change in [lambda row:row['setup']['requests'].pop(0),lambda row:row['setup']['identity'].update(userId='other'),lambda row:row['setup']['sockets'][0].update(receivedFrames=0),lambda row:row['setup'].update(completedAt=800)]:
            row=observed();change(row);self.assertTrue(evidence.record_errors(row))
    def test_interactive_login_and_resume_scopes_cannot_substitute(self):
        row=observed('J-01');row['setup']['kind']='authenticated-native-resume';self.assertTrue(evidence.record_errors(row))
        row=observed();row['setup']['kind']='interactive-login';self.assertTrue(evidence.record_errors(row))
    def test_browser_authentication_post_is_mandatory_for_interactive_login(self):
        row=observed('J-01');row['setup']['requests']=row['setup']['requests'][:2];self.assertTrue(evidence.setup_errors(row['setup'],journey='J-01'))
        row=observed('J-01');row['setup']['requests'][-1]['url']=row['setup']['requests'][-1]['url'].replace('AuthenticateByName','authenticatebyname');self.assertEqual(evidence.setup_errors(row['setup'],journey='J-01'),[])
    def test_firefox_and_webkit_require_real_socket_frames_without_claiming_cdp(self):
        for engine in ['firefox','webkit']:self.assertEqual(evidence.record_errors(observed(engine=engine),engine),[])
    def test_warning_allowlist_never_converts_an_error_to_a_warning(self):
        warning={'type':'warning','text':'Service Worker registration blocked by Playwright','url':''};self.assertTrue(evidence.known_warning(warning));warning['type']='error';self.assertFalse(evidence.known_warning(warning))
        row=observed();row['rawDiagnostics']['console']=[warning];self.assertTrue(evidence.record_errors(row))
    def test_exact_hash_bound_raw_record_is_required(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temp:
            root=Path(temp);path=root/'run/journeys/program-receipt.json';path.parent.mkdir(parents=True);row=observed();record={'name':'chromium/desktop/1/J-02','status':'pass','observations':row};path.write_text(json.dumps({'records':[record]}));digest=sha256(path)
            identity={'version':'1.2.0.20','sourceSha256':'a'*64,'dllSha256':'b'*64,'zipSha256':'c'*64};summary=root/'run/run-summary.json';summary_data={'releaseEligible':True,'runtimeVersion':'12.2.0','identity':identity,'pluginDllSha256':identity['dllSha256'],'pluginZipSha256':identity['zipSha256']};write_log_proof(summary.parent,summary_data);summary.write_text(json.dumps(summary_data));summary_digest=sha256(summary)
            test={'name':'12.2/'+record['name'],'recordName':record['name'],'artifact':'run/journeys/program-receipt.json','artifactSha256':digest,'summaryArtifact':{'path':'run/run-summary.json','sha256':summary_digest},'journey':'J-02','environment':{'server':'12.2','engine':'chromium','layout':'desktop'},'repetition':1,'assertions':row['assertions']};proof={'identity':identity,'consumed_inputs':{'run/journeys/program-receipt.json':digest,'run/run-summary.json':summary_digest}}
            for path in [summary.parent/'stdout.log',summary.parent/'server-log-verification.json',*[summary.parent/name for name in PROVIDER_FILES]]:proof['consumed_inputs'][path.relative_to(root).as_posix()]=sha256(path)
            self.assertEqual(evidence.proof_errors(root,test,proof),[])
            changed=copy.deepcopy(test);changed['environment']['engine']='firefox';self.assertTrue(evidence.proof_errors(root,changed,proof))
            changed=copy.deepcopy(test);changed['environment']['server']='12.3';self.assertTrue(evidence.proof_errors(root,changed,proof))
            self.assertTrue(evidence.proof_errors(root,test,{}));path.write_text('{"passed":true}');self.assertTrue(evidence.proof_errors(root,test,proof))

    def test_j25_rechecks_catalog_install_against_the_bound_workspace_archive(self):
        from unittest.mock import patch
        from zipfile import ZipFile
        from flat_package import FILES, GUID, write_flat_archive

        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temp:
            root=Path(temp)/'workspace';stage=root/'stage';stage.mkdir(parents=True)
            version='1.3.0.7';guid=GUID.replace('-','');filename=f'Velvetfin-{version}.zip'
            dll_name='Jellyfin.Plugin.Velvetfin.dll';dll=b'candidate assembly fixture'
            meta={'guid':GUID,'name':'Velvetfin','version':version,'imagePath':'logo.png','description':'Fixture description',
                  'overview':'Fixture overview','owner':'Fixture Publisher','category':'General','changelog':'Test release',
                  'targetAbi':'12.0.0.0','timestamp':'2026-01-01T00:00:00Z'}
            for name in FILES:
                (stage/name).write_bytes(dll if name==dll_name else json.dumps(meta).encode() if name=='meta.json' else name.encode())
            archive=root/filename;write_flat_archive(stage,archive,version);archive_bytes=archive.read_bytes()
            dll_sha=hashlib.sha256(dll).hexdigest()
            origin='http://127.0.0.1:53241';repo_url=origin+'/manifest.json';source_url=origin+'/'+filename
            checksum=hashlib.md5(archive_bytes,usedforsecurity=False).hexdigest()
            release={key:meta[key] for key in ('version','changelog','targetAbi','timestamp')}
            release.update(VersionNumber=version,sourceUrl=source_url,checksum=checksum,
                           repositoryName='Velvetfin rig catalog',repositoryUrl=repo_url)
            package={key:meta[key] for key in ('name','description','overview','owner','category')}
            package.update(guid=guid,imageUrl=origin+'/logo.png',versions=[release])
            baseline_sha='b'*64;wrong=('1' if checksum[0]=='0' else '0')+checksum[1:]
            wrong_manifest='/bad-checksum/manifest.json';wrong_archive='/bad-checksum/'+filename
            rejected_release={**release,'checksum':wrong,'sourceUrl':origin+wrong_archive,'repositoryUrl':origin+wrong_manifest}
            state={'completed':[],'candidateExists':False,'baselineDllSha256':baseline_sha,'configurationSha256':'c'*64}
            prefix='[2026-01-01 00:00:00.000 +00:00] [ERR] [1] Emby.Server.Implementations.Updates.InstallationManager: '
            log=(prefix+f"The checksums didn't match while installing Velvetfin, expected: {wrong}, got: {checksum.upper()}\n"
                 +prefix+f'Package installation failed: Velvetfin {version}\n'
                 +"System.IO.InvalidDataException: The checksum of the received data doesn't match.\n")
            catalog={'repository':{'Name':'Velvetfin rig catalog','Url':repo_url,'Enabled':True},'package':package,
                     'zipSha256':sha256(archive),'installedDllSha256':dll_sha,
                     'servedPaths':['/manifest.json','/manifest.json','/'+filename],'repositoriesAfter':[],
                     'checksumRejection':{'package':{**package,'versions':[rejected_release]},'status':500,
                                          'before':state,'after':copy.deepcopy(state),'servedPaths':[wrong_manifest,wrong_archive],
                                          'logRange':[0,len(log.encode())]},
                     'completion':{'Guid':guid,'Name':'Velvetfin','Version':version,'Changelog':meta['changelog'],
                                   'SourceUrl':source_url,'Checksum':checksum,'PackageInfo':copy.deepcopy(package)},
                     'activePlugin':{'Id':guid,'Name':'Velvetfin','Version':version,'Status':'Active'}}
            run=root/'run';program=run/'journeys/program-receipt.json';program.parent.mkdir(parents=True)
            summary_path=run/'run-summary.json';controls=run/'control-events';controls.mkdir()
            baseline=controls/'baseline.zip';baseline.write_bytes(b'baseline is verified by the separate restart check')

            def replay(control, source=archive, expected_archive=archive, native_log=log):
                zip_sha=sha256(expected_archive)
                identity={'version':version,'sourceSha256':'a'*64,'dllSha256':dll_sha,'zipSha256':zip_sha}
                summary={'releaseEligible':True,'runtimeVersion':'12.4','identity':identity,'pluginSource':str(source),
                         'pluginVersion':version,'pluginDllSha256':dll_sha,'pluginZipSha256':zip_sha}
                write_log_proof(run,summary,native_log);summary_path.write_text(json.dumps(summary))
                response=controls/'upgrade-response.json';response.write_text(json.dumps(control))
                response_proof={'relativePath':'control-events/'+response.name,'sha256':sha256(response),
                                'rawBase64':base64.b64encode(response.read_bytes()).decode()}
                row=observed('J-25');row['server']={'restartAvailability':{'controlProof':{
                    'controlRequest':{'action':'upgrade'},'controlResponse':control,'controlArtifacts':{'response':response_proof}}}}
                name='chromium/desktop/1/J-25'
                program.write_text(json.dumps({'records':[{'name':name,'status':'pass','observations':row}]}))
                test={'name':name,'artifact':'run/journeys/program-receipt.json','artifactSha256':sha256(program),
                      'summaryArtifact':{'path':'run/run-summary.json','sha256':sha256(summary_path)},'journey':'J-25',
                      'environment':{'server':'12.4','engine':'chromium','layout':'desktop'},'repetition':1,'assertions':row['assertions']}
                consumed={path.relative_to(root).as_posix():sha256(path) for path in
                          [program,summary_path,response,baseline,run/'stdout.log',run/'server-log-verification.json',
                           *(run/name for name in PROVIDER_FILES)]}
                with patch.object(evidence,'record_errors',return_value=[]):
                    return evidence.proof_errors(root,test,{'identity':identity,'consumed_inputs':consumed})

            control={'upgradeDll':{'baselineArchive':'control-events/baseline.zip','baselineDllSha256':baseline_sha},
                     'dll':{'expectedSha256':dll_sha,'restoredSha256':dll_sha},
                     'catalogInstall':catalog,'listenerOwnership':{'port':8197}}
            self.assertEqual(replay(control),[])
            no_rejection=copy.deepcopy(control);no_rejection['catalogInstall'].pop('checksumRejection')
            self.assertTrue(any('J25 catalog upgrade:' in issue for issue in replay(no_rejection)))
            altered_log=log.replace(checksum.upper(),'0'*32)
            self.assertTrue(any('exact checksum mismatch' in issue for issue in replay(control,native_log=altered_log)))

            def bad_checksum(install):
                install['package']['versions'][0]['checksum']='0'*32
                install['completion']['Checksum']='0'*32
                install['completion']['PackageInfo']=copy.deepcopy(install['package'])

            for defect,edit in (
                ('missing catalog',lambda row:row.pop('catalogInstall')),
                ('wrong marked URL',lambda row:row['catalogInstall']['repository'].update(Url=repo_url+'?redirect=1')),
                ('credentialed URL',lambda row:row['catalogInstall']['repository'].update(Url='http://user@127.0.0.1:53241/manifest.json')),
                ('rehashes false checksum everywhere',lambda row:bad_checksum(row['catalogInstall'])),
                ('wrong ZIP hash',lambda row:row['catalogInstall'].update(zipSha256='0'*64)),
                ('wrong DLL hash',lambda row:row['catalogInstall'].update(installedDllSha256='0'*64)),
                ('wrong completion GUID',lambda row:row['catalogInstall']['completion'].update(Guid='0'*32)),
                ('wrong completion package',lambda row:row['catalogInstall']['completion']['PackageInfo'].update(guid='0'*32)),
                ('missing archive fetch',lambda row:row['catalogInstall']['servedPaths'].remove('/'+filename)),
                ('repo left enabled',lambda row:row['catalogInstall'].update(repositoriesAfter=[repo_url])),
                ('wrong active version',lambda row:row['catalogInstall']['activePlugin'].update(Version='1.2.0.0')),
            ):
                with self.subTest(defect=defect):
                    changed=copy.deepcopy(control);edit(changed)
                    self.assertTrue(any('J25 catalog upgrade:' in issue for issue in replay(changed)))

            outside=Path(temp)/filename;outside.write_bytes(archive_bytes)
            self.assertTrue(any('J25 catalog upgrade:' in issue for issue in replay(control,source=outside)))
            nested=root/'nested.zip'
            with ZipFile(nested,'w') as zipped:
                for name in FILES:zipped.writestr(f'Velvetfin_{version}/{name}',(stage/name).read_bytes())
            legacy={key:value for key,value in control.items() if key!='catalogInstall'}
            self.assertEqual(replay(legacy,source=nested,expected_archive=nested),[])
            with ZipFile(archive,'a') as zipped:zipped.comment=b'changed after the expected identity was calibrated'
            saved=root/'saved.zip';saved.write_bytes(archive_bytes)
            self.assertTrue(any('J25 catalog upgrade:' in issue for issue in replay(control,expected_archive=saved)))

if __name__=='__main__':unittest.main()
