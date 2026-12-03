'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {verifyGeneralSave,errors,settleBoundary,generalSaveErrors}=require('../../plugin/tools/rig/e2e/j28-theme-scope');
function fixture(){
 const control=i=>({selector:i===2?'.btnPause':'control'+i,tag:'BUTTON',classes:'native',aria:'label',title:'title',href:null,disabled:false,visible:true,rect:{x:i,y:2,width:3,height:4},style:{color:'red',background:'black',font:'sans',fontSize:'14px',border:'2px',display:'block',opacity:'1'}});
 const dom=(id,n,mode)=>({root:{id,classes:id==='videoOsdPage'?'native libraryPage':'native',visible:true},theme:{active:mode==='on',dashboardActive:id==='dashboardPage'&&mode==='on',actor:'a'},foreign:0,controls:Array.from({length:n},(_,i)=>{const c=control(i);if(mode==='on')c.style.color='themed';return c;})});
 const protectedNode=id=>({id,tag:'DIV',classes:'native',connected:true,visible:true,rect:{x:1,y:2,width:100,height:20},style:{color:'red',background:'black',font:'sans',fontSize:'14px',border:'2px',display:'block',visibility:'visible',opacity:'1'}});
 const protectedPage=id=>({active:true,containsControl:true,root:protectedNode(id),control:protectedNode('control'),theme:{active:false,dashboardActive:false,actor:'a'}});
 const form=mode=>{const style={background:mode==='on'?'raised':'black',border:mode==='on'?'12px':'2px',color:'red'};return {style,focus:{active:true,visible:true,outline:'solid',width:2,color:'white'},...(mode==='on'?{optOutStyle:{background:'black',border:'2px',color:'red'},optOutRestored:true,optInStyle:{...style},optInRestored:true}:{})};};
 const general=mode=>{const root=protectedNode('dashboardGeneralPage');root.classes='page type-interior';root.style.borderColor='gray';if(mode==='on')root.style.background='raised';const controls=['mui-field','save'].map((id,i)=>({tag:i?'BUTTON':'INPUT',id,classes:'native',type:i?'submit':'text',name:i?null:'ServerName',disabled:false,visible:true,rect:{x:1,y:2+i*30,width:100,height:20},style:{color:'red',background:mode==='on'?'raised':'black',borderColor:'gray',font:'sans',fontSize:'14px'}}));return {root,controls,theme:{dashboardActive:mode==='on',actor:'a'},foreign:0,inputWorked:true,save:{nativeSave:true,readback:true,reloaded:true,restored:true,originalHash:'original',normalizedHash:'normalized',cacheHash:'cache'},optOutRestored:true,optInRestored:true};};
 const metadata=mode=>{const x=protectedPage('metadata');x.theme.active=mode==='on';if(mode==='on')x.control.style.font='Inter';return x;};
 const phase=(mode,accent,rgb)=>{const settings=protectedPage('myPreferencesMenuPage');settings.theme.active=mode==='on';if(mode==='on')settings.control.style.background='raised';return {actor:'a',mode,accent,expectedRgb:rgb,saved:true,theme:{active:mode==='on',rgb,actor:'a',layoutTv:false},search:{...protectedPage('searchPage'),theme:{active:mode==='on',actor:'a'}},searchNavigationWorked:true,searchInputWorked:true,searchForm:form(mode),settings,settingsNavigationWorked:true,settingsInputWorked:true,settingsOptOutRestored:true,settingsOptInRestored:true,playbackForm:form(mode),displayForm:form(mode),metadata:metadata(mode),general:general(mode),dashboard:{...dom('dashboardPage',3,mode),navigationWorked:true,focus:{active:true,visible:true,outline:'solid',width:2},optOutRestored:true,optInRestored:true},player:{...dom('videoOsdPage',10,mode),hit:true,pauseWorked:true,resumeWorked:true,progressed:true,sessionOwned:true}};};
 const phases=[phase('off',null,null),phase('on','#123456','18 52 86'),phase('on','#ab34cd','171 52 205')];
 for(const item of phases){
  Object.assign(item.player,{document:1,paused:false});
  item.pausedPlayer={...dom('videoOsdPage',10,item.mode),document:1,paused:true};
  item.returnedHome={document:1,visible:true,actor:item.actor,active:item.mode==='on',dashboardActive:false,
   rgb:item.expectedRgb,playerVisible:false,playing:false};
 }
 return {actor:'a',layout:'desktop',phases};
}
test('accepts an off baseline and two applied looks with stable native evidence',()=>assert.deepEqual(errors(fixture()),[]));
test('rejects missing, changed or unauthenticated look and native behavior evidence',()=>{
 const mutations=[p=>p.phases.pop(),p=>p.phases[1].actor='b',p=>p.phases[1].theme.actor='b',p=>p.phases[1].saved=false,p=>p.phases[1].theme.active=false,p=>p.phases[1].theme.rgb=p.phases[2].theme.rgb,p=>p.phases[1].accent=p.phases[2].accent,p=>p.phases[0].theme.active=true,p=>p.phases[0].mode='on',p=>p.phases[1].dashboard.controls=[],p=>p.phases[0].dashboard.root.visible=false,p=>p.phases[0].player.foreign=1,p=>p.phases[0].player.controls[0].missing=true,p=>p.phases[1].player.controls[0].style.fontSize='99px',p=>p.phases[1].dashboard.controls[0].style.fontSize='99px',p=>p.phases[1].dashboard.theme.dashboardActive=false,p=>p.phases[1].dashboard.theme.active=false,p=>p.phases[0].dashboard.theme.active=true,p=>p.phases[1].dashboard.optOutRestored=false,p=>p.phases[1].dashboard.optInRestored=false,p=>p.phases[1].dashboard.focus.width=0,p=>p.phases[1].dashboard.focus.width=NaN,p=>p.phases[1].metadata.theme.dashboardActive=true,p=>p.phases[1].dashboard.controls.forEach(c=>c.style.color='red'),p=>p.phases[1].player.controls[0].classes='altered',p=>p.phases[1].player.controls[0].aria='altered',p=>p.phases[1].dashboard.navigationWorked=false,p=>p.phases[1].player.hit=false,p=>p.phases[1].player.pauseWorked=false,p=>p.phases[1].player.resumeWorked=false,p=>p.phases[1].player.progressed=false,p=>p.phases[1].player.sessionOwned=false];
 for(const mutate of mutations){const value=fixture();mutate(value);assert.ok(errors(value).length,'adversarial mutation passed');}
});

test('player typography permits only a small horizontal whitespace shift',()=>{
 const p=fixture();
 for(const phase of p.phases.slice(1)) {
  phase.player.controls[1].style.font='Inter';
  phase.player.controls[1].rect.x+=1.1875;
 }
 assert.deepEqual(errors(p),[]);
 const unchangedFont=fixture();unchangedFont.phases[1].player.controls[1].rect.x+=1;
 assert.ok(errors(unchangedFont).includes('player native controls or geometry changed'));
 for(const [field,delta] of [['x',2.01],['y',0.01],['width',0.01],['height',0.01]]) {
  const changed=fixture();changed.phases[1].player.controls[1].style.font='Inter';changed.phases[1].player.controls[1].rect[field]+=delta;
  assert.ok(errors(changed).includes('player native controls or geometry changed'),field);
 }
});
test('rejects a player marker in every phase and layout and requires the correct theme state',()=>{
 for(const layout of ['desktop','tv'])for(let phase=0;phase<3;phase++){
  const p=fixture();p.layout=layout;for(const item of p.phases)item.theme.layoutTv=layout==='tv';assert.deepEqual(errors(p),[]);
  p.phases[phase].player.root.classes+=' mqh-library-page';assert.ok(errors(p).length);
 }
 for(const kind of ['dashboard','player','metadata'])for(let phase=0;phase<3;phase++){
  const enabled=fixture();enabled.phases[phase][kind].theme.active=phase===0;assert.ok(errors(enabled).length);
  const actor=fixture();actor.phases[phase][kind].theme.actor='other';assert.ok(errors(actor).length);
 }
 const style=fixture();style.phases[2].player.controls[2].rect.width=999;assert.ok(errors(style).length);
});

test('rejects paused Player contamination and a Home return that loses the current look',()=>{
 for(const [mutate,expected] of [
  [p=>delete p.pausedPlayer,'paused native player scope mismatch'],
  [p=>p.pausedPlayer.paused=false,'paused native player scope mismatch'],
  [p=>p.pausedPlayer.document+=1,'paused native player scope mismatch'],
  [p=>p.pausedPlayer.foreign=1,'paused native player scope mismatch'],
  [p=>p.pausedPlayer.controls={},'paused native player scope mismatch'],
  [p=>p.pausedPlayer.root.classes+=' mqh-library-page','paused native player scope mismatch'],
  [p=>p.pausedPlayer.theme.actor='other','paused native player scope mismatch'],
  [p=>p.pausedPlayer.theme.active=false,'paused native player scope mismatch'],
  [p=>delete p.returnedHome,'return to Home lost current look or retained playback'],
  [p=>p.returnedHome.document+=1,'return to Home lost current look or retained playback'],
  [p=>p.returnedHome.playing=true,'return to Home lost current look or retained playback'],
  [p=>p.returnedHome.playerVisible=true,'return to Home lost current look or retained playback'],
  [p=>p.returnedHome.dashboardActive=true,'return to Home lost current look or retained playback'],
  [p=>p.returnedHome.actor='other','return to Home lost current look or retained playback'],
  [p=>p.returnedHome.rgb='255 0 0','return to Home lost current look or retained playback'],
  [p=>p.returnedHome.active=false,'return to Home lost current look or retained playback']
 ]){
  const proof=fixture();mutate(proof.phases[1]);assert(errors(proof).includes(expected),expected);
 }
});

test('a returned Home request that starts and finishes during settling restarts the quiet window',async()=>{
 const page={raw:{waitForLoadState:async()=>{}},pendingByRequest:new Map(),requests:[]};
 const document={timeOrigin:1,url:'http://fixture/web/#/home',uid:'a'};
 let samples=0;
 page.evaluate=async()=>{
  if(++samples===2)page.requests.push({at:Date.now()});
  return document;
 };
 await settleBoundary(page,'a',{},1);
 assert.equal(samples,3,'the fast request extends the boundary even when no request remains pending');
});

test('metadata keeps native structure while palette styles can change',()=>{for(const kind of ['metadata']){const p=fixture();p.phases[1][kind].control.style.fontSize='99px';assert.ok(errors(p).length);const missing=fixture();missing.phases[0][kind].control=null;assert.ok(errors(missing).length);}});

test('search requires the expected theme, actor, native navigation and input',()=>{
 for(let phase=0;phase<2;phase++)for(const mutate of [p=>p.phases[phase].search.theme.active=!p.phases[phase].search.theme.active,p=>p.phases[phase].search.theme.actor='other',p=>p.phases[phase].searchNavigationWorked=false,p=>p.phases[phase].searchInputWorked=false,p=>p.phases[phase].search.control=null]){const p=fixture();mutate(p);assert.ok(errors(p).length,'invalid search evidence passed');}
});

test('settings require an applied visual change, actor, native actions and user opt-out restoration',()=>{
 for(let phase=0;phase<2;phase++){
  for(const mutate of [p=>p.phases[phase].settings.theme.active=!p.phases[phase].settings.theme.active,p=>p.phases[phase].settings.theme.actor='other',p=>p.phases[phase].settingsNavigationWorked=false,p=>p.phases[phase].settingsInputWorked=false,p=>p.phases[phase].settings.control=null]){const p=fixture();mutate(p);assert.ok(errors(p).length,'invalid settings evidence passed');}
 }
 for(const phase of [1])for(const field of ['settingsOptOutRestored','settingsOptInRestored']){const p=fixture();p.phases[phase][field]=false;assert.ok(errors(p).length,field+' failure passed');}
 for(const phase of [1,2]){const p=fixture();p.phases[phase].settings.control.style=structuredClone(p.phases[0].settings.control.style);assert.ok(errors(p).length,'unchanged settings style passed');}
});

test('settings forms require computed theme styles, keyboard focus, and actual opt-out restoration',()=>{
 for(const key of ['searchForm']){
  for(const phase of [0,1,2])for(const mutate of [f=>delete f.style,f=>delete f.focus,f=>f.focus.width=NaN]){const p=fixture();mutate(p.phases[phase][key]);assert.ok(errors(p).length,key+' missing evidence passed');}
  for(const phase of [1,2])for(const mutate of [f=>f.focus.active=false,f=>f.focus.visible=false,f=>f.focus.outline='none',f=>f.focus.width=1,f=>f.optOutRestored=false,f=>f.optInRestored=false,f=>f.optOutStyle.background='changed',f=>f.optInStyle.border='changed',f=>f.style={background:'black',border:'2px',color:'red'}]){const p=fixture();mutate(p.phases[phase][key]);assert.ok(errors(p).length,key+' invalid form evidence passed');}
 }
 for(const key of ['playbackForm','displayForm'])for(const phase of [1])for(const mutate of [f=>delete f.style]){const p=fixture();mutate(p.phases[phase][key]);assert.ok(errors(p).length,key+' missing evidence passed');}
});

test('protected surfaces reject hidden, detached, inactive and zero-geometry evidence even if all phases match',()=>{
 for(const kind of ['search','settings','metadata'])for(const target of ['root','control'])for(const mutate of [n=>n.visible=false,n=>n.connected=false,n=>n.rect.width=0,n=>n.rect.height=0,n=>n.rect.x=NaN,n=>n.style.display='none',n=>n.style.visibility='hidden',n=>n.style.opacity='0',n=>delete n.style.visibility]){const p=fixture();for(const phase of p.phases)mutate(phase[kind][target]);assert.ok(errors(p).length,kind+' '+target);}
 for(const kind of ['search','settings','metadata'])for(const field of ['active','containsControl']){const p=fixture();for(const phase of p.phases)phase[kind][field]=false;assert.ok(errors(p).length,kind+' '+field);}
});

test('boundary requires actor, stable document, network idle, frames, and empty global pending',async()=>{const {EventEmitter}=require('node:events');const make=()=>{const raw=new EventEmitter(),request={method:()=> 'POST',url:()=> 'http://fixture/Sessions/Playing/Stopped',resourceType:()=> 'fetch',timing:()=>({startTime:1}),frame:()=>({_guid:'frame',url:()=> 'http://fixture/web/'})},page={raw,pendingByRequest:new Map([[request,true]]),requestRecords:new Map(),evaluate:async()=>({timeOrigin:1,url:'http://fixture/web/#/details',uid:'a'})};raw.waitForLoadState=async state=>{assert.equal(state,'networkidle');page.pendingByRequest.clear();};return page;};const page=make(),trace={};await settleBoundary(page,'a',trace);assert.equal(trace.pendingObservations[0].count,1);assert.equal(trace.pending,0);assert.equal(page.pendingByRequest.size,0);const wrong=make();await assert.rejects(settleBoundary(wrong,'b',{}),/actor differs/);assert.equal(wrong.pendingByRequest.size,1);const changed=make();let calls=0;changed.evaluate=async()=>({timeOrigin:++calls,url:'http://fixture/web/#/details',uid:'a'});await assert.rejects(settleBoundary(changed,'a',{}),/document or actor changed/);});

test('General requires native controls, an unchanged structure and font size, a visible look and restoration',()=>{for(const phase of [1,2])for(const mutate of [g=>g.root.id='other',g=>g.controls[0].name='other',g=>g.controls[0].style.fontSize='99px',g=>g.controls[0].visible=false,g=>g.inputWorked=false,g=>g.optOutRestored=false,g=>g.optInRestored=false,g=>{g.root.style.background='black';g.controls.forEach(c=>c.style.background='black');}]){const p=fixture();mutate(p.phases[phase].general);assert.ok(errors(p).length,'invalid General evidence passed');}});

test('General requires native save, readback, reload and full restoration',()=>{for(const phase of [0,1,2])for(const field of ['nativeSave','readback','reloaded','restored']){const p=fixture();p.phases[phase].general.save[field]=false;assert.ok(errors(p).length,field+' failure passed');}});

test('General native save rejects unrelated changes and differing normalization',()=>{const original={ServerName:'before',CachePath:null,Other:'same'},posted={...original,ServerName:'after',CachePath:''};assert.deepEqual(generalSaveErrors(original,posted,posted,'after',''),[]);assert.ok(generalSaveErrors(original,{...posted,Other:'changed'},{...posted,Other:'changed'},'after','').length);assert.ok(generalSaveErrors(original,posted,{...posted,Other:'changed'},'after','').length);assert.ok(generalSaveErrors(original,posted,posted,'after','different').length);assert.ok(generalSaveErrors(original,{...posted,CachePath:'other'},{...posted,CachePath:'other'},'after','other').length);});

test('General save validation covers expected name, unchanged cache and both themed phases',()=>{const original={ServerName:'before',CachePath:'path',Other:'same'},posted={...original,ServerName:'after'};assert.deepEqual(generalSaveErrors(original,posted,posted,'after','path'),[]);assert.ok(generalSaveErrors(original,posted,posted,'different','path').length);for(const phase of [1,2])for(const field of ['originalHash','normalizedHash','cacheHash']){const changed=fixture();changed.phases[phase].general.save[field]='different';assert.ok(errors(changed).length);const missing=fixture();delete missing.phases[0].general.save[field];assert.ok(errors(missing).length);}});

const generalAdmin={base:'http://127.0.0.1',userId:'admin',headers:{}};
function generalPage(t,original,{stalled=false,initialBody=original,afterSaveBody,query=true}={}){
 const {EventEmitter}=require('node:events'),vm=require('node:vm');
 const raw=new EventEmitter(),route=generalAdmin.base+'/web/#/dashboard/settings',frame={url:()=>route};
 const unrelated=[{queryKey:['Configuration','child'],state:{data:'different query'}},{queryKey:['SystemInfo'],state:{data:{Name:'Other'}}}];
 const cacheKey='jellyfin-query-cache',preserved={buster:'12.2',timestamp:5,clientState:{mutations:[{state:{data:'mutation'}}],queries:unrelated}};
 const cache=new Map([['unrelated-store-key',{keep:true}],[cacheKey,structuredClone(preserved)]]),writes=[],fills=[],calls=[];
 let configuration=original,document=1,value=original.ServerName,loads=0,entered;
 const waiting=new Promise(resolve=>{entered=resolve;});
 const populate=data=>{cache.get(cacheKey).clientState.queries.push({queryKey:['Configuration'],state:{data}});};
 if(query)populate({...original,ServerName:'retired'});
 const request=(owner=frame,url=generalAdmin.base+'/System/Configuration',worker=null)=>({method:()=> 'GET',url:()=>url,frame:()=>owner,resourceType:()=> 'xhr',serviceWorker:()=>worker});
 const send=(req,body)=>{raw.emit('request',req);raw.emit('response',{request:()=>req,status:()=>200,fromServiceWorker:()=>false,json:async()=>body});};
 const input={inputValue:async()=>value,waitFor:async()=>{},fill:async next=>{fills.push(next);value=next;}};
 const submit={isEnabled:async()=>true,click:async()=>{configuration={...original,ServerName:value};}};
 const response={ok:()=>true,status:()=>204,request:()=>({postDataJSON:()=>configuration}),finished:()=>{entered();return stalled?new Promise(()=>{}):Promise.resolve(null);}};
 const db={objectStoreNames:{contains:name=>name==='keyval'},close(){},transaction(name,mode){
  assert.equal(name,'keyval');assert.equal(mode,'readwrite');
  return {abort(){this.onabort();},objectStore(storeName){
   assert.equal(storeName,'keyval');const tx=this;
   return {get(key){const read={result:cache.get(key)};queueMicrotask(()=>{read.onsuccess();tx.oncomplete();});return read;},
    put(state,key){cache.set(key,structuredClone(state));writes.push({key,state:structuredClone(state)});}};
  }};
 }};
 const indexedDB={open(name){assert.equal(name,'keyval-store');const open={result:db};queueMicrotask(()=>open.onsuccess());return open;}};
 Object.assign(raw,{
  mainFrame:()=>frame,locator:selector=>({first:()=>selector.includes('ServerName')?input:selector.includes('CachePath')?{inputValue:async()=>''}:submit}),
  waitForResponse:(predicate,opts)=>opts.signal?new Promise((resolve,reject)=>{
   const finish=(error,result)=>{raw.off('response',listener);opts.signal.removeEventListener('abort',abort);error?reject(error):resolve(result);};
   const listener=result=>{if(predicate(result))finish(null,result);};
   const abort=()=>finish(Error('aborted'));opts.signal.addEventListener('abort',abort,{once:true});raw.on('response',listener);
  }):Promise.resolve(response),
  reload:async()=>{
   const retired={...configuration,ServerName:'retired'};
   send(request(),retired);raw.emit('framenavigated',{url:()=>route});send(request(),retired);
   document++;raw.emit('framenavigated',frame);
   send(request({},generalAdmin.base+'/System/Configuration'),retired);
   send(request(frame,generalAdmin.base+'/System/Configuration?different=1'),retired);
   send(request(frame,generalAdmin.base+'/Other'),retired);
   send(request(frame,generalAdmin.base+'/System/Configuration',{}),retired);
   assert.deepEqual(cache.get(cacheKey),preserved,'exact Configuration query must be retired before reload');
   const body=loads++===0?initialBody:afterSaveBody||configuration;
   populate(body);send(request(),body);value=body.ServerName;
  },
  waitForFunction:async(_predicate,expected)=>assert.equal(value,expected),waitForLoadState:async()=>{}
 });
 const page={raw,pendingByRequest:new Map(),requestRecords:new Map(),evaluate:async(fn,arg)=>{
  if(fn.name==='retireGeneralQuery')return vm.runInNewContext('('+fn.toString()+')',{
   indexedDB,performance:{timeOrigin:document},location:{href:route},window:{ApiClient:{getCurrentUserId:()=>generalAdmin.userId}}
  })(arg);
  if(fn.toString().includes('geometry or animations did not settle'))return;
  return {timeOrigin:document,url:route,actor:generalAdmin.userId,uid:generalAdmin.userId,dashboardActive:true};
 }};
 t.mock.method(global,'fetch',async(_url,options)=>{
  calls.push(options.method);
  if(options.method==='POST'){assert.deepEqual(JSON.parse(options.body),original);configuration=original;return {ok:true,status:204,text:async()=>''};}
  return {ok:true,status:200,text:async()=>JSON.stringify(configuration)};
 });
 return {page,writes,fills,calls,preserved,cache,waiting,configuration:()=>configuration};
}

test('General reload retires only the exact persisted Configuration query before and after the native save',async t=>{
 const original={ServerName:'before',CachePath:'',Unrelated:{preserve:true}},f=generalPage(t,original);
 const proof=await verifyGeneralSave(f.page,generalAdmin);
 assert.equal(proof.restored,true);assert.equal(proof.reloaded,true);
 assert.deepEqual(f.fills,['before J28']);assert.deepEqual(f.calls,['GET','GET','POST','GET']);
 assert.deepEqual(f.writes,Array.from({length:2},()=>({key:'jellyfin-query-cache',state:f.preserved})));
 assert.deepEqual(f.cache.get('unrelated-store-key'),{keep:true});assert.deepEqual(f.configuration(),original);
});

test('General keeps an already-clear cache untouched and rejects a mismatched native configuration before submit',async t=>{
 const original={ServerName:'before',CachePath:'',Unrelated:'current'};
 const f=generalPage(t,original,{query:false,initialBody:{...original,Unrelated:'stale'}});
 await assert.rejects(verifyGeneralSave(f.page,generalAdmin),/General before save native configuration differs: Unrelated(?: \||$)/);
 assert.deepEqual(f.writes,[]);assert.deepEqual(f.fills,[]);assert.deepEqual(f.calls,['GET','POST','GET']);
});

test('General still rejects a mismatched native response after save and restores the full configuration',async t=>{
 const original={ServerName:'before',CachePath:'',Unrelated:'current'};
 const f=generalPage(t,original,{afterSaveBody:{...original,ServerName:'before J28',Unrelated:'stale'}});
 await assert.rejects(verifyGeneralSave(f.page,generalAdmin),/General after save native configuration differs: Unrelated(?: \||$)/);
 assert.deepEqual(f.calls,['GET','GET','POST','GET']);assert.equal(f.writes.length,2);assert.deepEqual(f.configuration(),original);
});

test('General stalled native save body fails at its deadline and still restores the full configuration',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const original={ServerName:'before',CachePath:'',Unrelated:{preserve:true}},f=generalPage(t,original,{stalled:true});
 const pending=verifyGeneralSave(f.page,generalAdmin);
 const rejected=assert.rejects(pending,/General native save response completion timed out/);
 await f.waiting;t.mock.timers.tick(14999);assert(!f.calls.includes('POST'),'restoration must wait for the bounded save completion');
 t.mock.timers.tick(1);await rejected;
 assert.deepEqual(f.configuration(),original);assert.deepEqual(f.calls,['GET','GET','POST','GET']);
});

test('standalone J28 starts as owned admin and mixed journeys restore the ordinary actor before bookkeeping',async()=>{
 const {runSelected}=require('../../plugin/tools/rig/e2e/run');
 const ordinary={Id:'adult',Name:'ordinary',Password:'ordinary-test'},admin={Id:'admin',Name:'admin',Password:'admin-test'},people={admin,adult:ordinary};
 for(const selected of [['J-28'],['J-01','J-28','J-28','J-02'],['J-28','J-02']]){
  const calls=[];let current=null;
  const actions={credentials:async()=>current,signIn:async(_page,_base,name,password,id)=>{const expected=name==='admin'?admin:ordinary;assert.equal(password,expected.Password);assert.equal(id,expected.Id);calls.push('signin:'+id);current={UserId:id,AccessToken:'test-token'};},logout:async()=>{calls.push('logout:'+current.UserId);current=null;},runOne:async(id,_page,_base,creds)=>{const expected=id==='J-28'?'admin':'adult';assert.equal(current.UserId,expected);assert.equal(creds.UserId,expected);calls.push('journey:'+id+':'+expected);return {journey:id,status:'pass'};}};
  assert.equal((await runSelected(selected,{},'http://127.0.0.1','ordinary','ordinary-test',people,'unused',actions)).length,selected.length);
  const expected=[];let actor=null;for(const id of selected){const next=id==='J-28'?'admin':'adult';if(actor!==next){if(actor)expected.push('logout:'+actor);expected.push('signin:'+next);actor=next;}expected.push('journey:'+id+':'+next);}
  assert.deepEqual(calls,expected);
 }
});
