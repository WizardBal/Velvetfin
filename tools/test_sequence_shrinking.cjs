'use strict';
const{test}=require('node:test'),assert=require('node:assert/strict');
const{targets,matches}=require('../plugin/tools/rig/e2e/sequence-failures');
const{shrink}=require('../plugin/tools/rig/e2e/faults');
const{Faults}=require('../plugin/tools/rig/e2e/faults');
const{observeResources}=require('../plugin/tools/rig/e2e/sequence-settlement');
function observed(steps){const checks=[];if(steps.includes('reload'))checks.push({id:'mount',passed:false});if(steps.includes('switch')&&steps.includes('release'))checks.push({id:'owner',passed:false});return{failure:checks.length?{kind:'lifecycle-assertion',message:'lifecycle observations failed'}:null,lifecycle:{checks}};}
test('minimization retains each independently observed failure despite the same umbrella message',async()=>{
 const original=['wait','reload','switch','wait','release'],initial=observed(original),wanted=targets(initial);
 assert.deepEqual(wanted.map(target=>target.id),['mount','owner']);
 const minimized=[];for(const target of wanted)minimized.push(await shrink(original,async steps=>matches(observed(steps),target)));
 assert.deepEqual(minimized,[['reload'],['switch','release']]);
 for(let i=0;i<wanted.length;i++)assert(matches(observed(minimized[i]),wanted[i]));
});
test('fixture failures and claimed assertion labels cannot establish a regression',()=>{
 const failure=observed(['reload']);failure.setupFailure={phase:'login'};assert.deepEqual(targets(failure),[]);assert(!matches(failure,{kind:'lifecycle',id:'mount'}));
 const label={failure:{kind:'lifecycle-assertion',message:'lifecycle observations failed',assertionIds:['mount']},lifecycle:{checks:[{id:'mount',passed:true}]}};
 assert.deepEqual(targets(label),[]);assert(!matches(label,{kind:'lifecycle',id:'mount'}));
});
test('ordinary invariant failures do not masquerade as lifecycle failures or disappear behind them',()=>{
 const result=observed(['reload']);result.otherFailures=[{message:'unexpected response'}];assert.equal(targets(result).length,2);
 assert(matches(result,{kind:'invariant',message:'unexpected response'}));assert(!matches(result,{kind:'lifecycle',id:'unexpected response'}));
 const action={failure:{kind:'action-or-invariant',message:'timeout'}};assert(matches(action,targets(action)[0]));assert(!matches(action,{kind:'action',message:'other timeout'}));
});
function route(){const outcomes=[],fulfilled=[];return{outcomes,fulfilled,request:()=>({url:()=> 'http://127.0.0.1:8197/Velvetfin/Settings',method:()=> 'GET'}),fallback:async()=>outcomes.push('native'),fulfill:async value=>{fulfilled.push(value);outcomes.push(value.status);}};}
test('an exhausted one-shot response does not mask a later generated response rule',async()=>{
 const faults=new Faults({});faults.set({pattern:'/Velvetfin/Settings',kind:'status',status:503,times:1});
 const first=route();await faults.dispatch(first);assert.deepEqual(first.outcomes,[503]);
 faults.set({pattern:'/Velvetfin/Settings',kind:'status',status:500,times:1});
 const second=route();await faults.dispatch(second);assert.deepEqual(second.outcomes,[500]);assert.equal(faults.events.length,2);
 const third=route();await faults.dispatch(third);assert.deepEqual(third.outcomes,['native']);
});
test('a consumed ordinal rule yields to later rules without changing its exact dispatch count',async()=>{
 const faults=new Faults({}),ordinal=faults.set({pattern:'/Velvetfin/Settings',kind:'status',status:503,nth:2});
 const first=route();await faults.dispatch(first);assert.deepEqual(first.outcomes,['native']);
 const second=route();await faults.dispatch(second);assert.deepEqual(second.outcomes,[503]);
 faults.set({pattern:'/Velvetfin/Settings',kind:'status',status:504,times:1});const third=route();await faults.dispatch(third);assert.deepEqual(third.outcomes,[504]);assert.equal(ordinal.calls,2);assert.equal(ordinal.hits,1);
});
test('an injected response carries its actual rule marker and body hash across rule clears',async()=>{
 const faults=new Faults({}),first=faults.set({pattern:'/Velvetfin/Settings',kind:'status',status:503,times:1}),r=route();await faults.dispatch(r);
 assert.equal(r.fulfilled[0].headers['x-velvetfin-test-fault'],String(first.id));assert.equal(faults.events[0].bodySha256,require('node:crypto').createHash('sha256').update(r.fulfilled[0].body).digest('hex'));assert(faults.events[0].completedAt>=faults.events[0].respondedAt);
 await faults.clear();const second=faults.set({pattern:'/Velvetfin/Settings',kind:'status',status:500,times:1});assert(second.id>first.id);const next=route();await faults.dispatch(next);assert.equal(next.fulfilled[0].headers['x-velvetfin-test-fault'],String(second.id));
});
test('a network fault records completed injection only after its exact abort succeeds',async()=>{
 const faults=new Faults({}),intercepted=route();
 let finish;
 intercepted.abort=code=>{assert.equal(code,'failed');return new Promise(resolve=>{finish=resolve;});};
 faults.set({pattern:'/Velvetfin/Settings',kind:'network',times:1});
 const pending=faults.dispatch(intercepted),event=faults.events[0];
 try{
  assert.equal(event.completedAt,undefined);
  assert.equal(event.injected,undefined);
 }finally{finish();}
 await pending;
 assert(event.completedAt>=event.at);
 assert.equal(event.injected,true);
 assert.equal(event.abortCode,'failed');

 const unavailable=route();
 unavailable.abort=async()=>{throw Error('browser request closed before injection');};
 faults.set({pattern:'/Velvetfin/Settings',kind:'network',times:1});
 await faults.dispatch(unavailable);
 const rejected=faults.events[1];
 assert.equal(rejected.error,'browser request closed before injection');
 assert.equal(rejected.abortCode,undefined);
 assert.equal(rejected.injected,undefined);
});
test('a held genuine response waits for explicit release rather than a fixed account-switch timer',async()=>{
 const faults=new Faults({}),r=route(),response={status:()=>200,json:async()=>({Items:[{Id:'original-item'}]})};r.fetch=async()=>response;
 faults.set({pattern:'/Velvetfin/Settings',kind:'hold',times:1});const pending=faults.dispatch(r);await new Promise(resolve=>setTimeout(resolve,0));assert.equal(faults.held.size,1);assert.equal(r.fulfilled.length,0);assert.deepEqual(faults.events[0].responseItemIds,['original-item']);
 await faults.clear();await pending;assert.equal(r.fulfilled[0].response,response);assert(faults.events[0].deliveredAt>=faults.events[0].responseReceivedAt);assert.equal(faults.held.size,0);
});

test('seed resource observations compare only stable native actor, document, and viewport checkpoints',async()=>{
 const view={url:'http://fixture.invalid/web/#/home',timeOrigin:21,viewport:[1366,768],visibility:'visible',
  surfaces:[[],[],[],[],[],[]],featuredRotation:[],rows:[],nativeBackdropFades:[]};
 let actor='person',loader='loader1',counts={jsEventListeners:8,observers:3,timeouts:2,intervals:1},change=null,time=0;
 const native=[],fakePage={pending:new Map(),requests:[],evaluate:async()=>structuredClone(view)};
 const state={creds:{UserId:actor},faults:{events:[]}};
 const observer=observeResources({
  read:async()=>({current:{userId:actor},document:['frame',loader,view.url,view.timeOrigin]}),
  documentIdentity:log=>log.document,
  nativeSession:async()=>({supported:true,session:{send:async method=>{native.push(method);}}}),
  snapshot:async()=>({timeOrigin:view.timeOrigin,counts:{...counts}}),
  now:()=>time,pause:async ms=>{time+=ms;if(change)change();}
 });
 const checkpoint=phase=>observer.checkpoint(fakePage,state,phase);
 const start=await checkpoint('initial');assert.equal(start.status,'sampled');assert.equal(start.baseline,null);
 counts.jsEventListeners++;
 const same=await checkpoint('return');assert.equal(same.baseline,0);assert.deepEqual(same.delta,{listeners:1,observers:0,timeouts:0,intervals:0});
 view.viewport=[800,1000];assert.equal((await checkpoint('resize')).baseline,null);
 view.viewport=[1366,768];loader='loader2';assert.equal((await checkpoint('reload')).baseline,null);
 actor='second';state.creds.UserId=actor;assert.equal((await checkpoint('switch')).baseline,null);
 view.url='http://fixture.invalid/web/#/details?id=fixture';assert.equal((await checkpoint('route')).baseline,null);
 view.url='http://fixture.invalid/web/#/home';view.surfaces[3]=[[true,2]];
 const panel=await checkpoint('panel');assert.equal(panel.status,'sampled');assert.equal(panel.baseline,null);
 change=()=>{loader='loader3';};
 assert.equal((await checkpoint('torn')).status,'unmatched');
 change=()=>{counts.timeouts++;};
 assert.equal((await checkpoint('moving')).status,'unstable');
 change=null;counts.observers=null;
 assert.equal((await checkpoint('unavailable')).status,'unavailable');
 const gcBeforeFade=native.length;
 view.nativeBackdropFades=['backdropImage0'];
 assert.equal((await checkpoint('active native backdrop')).reason,'native backdrop transition pending');
 assert.equal(native.length,gcBeforeFade,'collecting counters must wait for the native backdrop fade');
 view.nativeBackdropFades=[];
 const gcCalls=native.length;fakePage.pending.set('Items',1);
 assert.equal((await checkpoint('busy')).status,'unmatched');assert.equal(native.length,gcCalls);
 fakePage.pending.clear();state.faults.events.push({});
 assert.equal((await checkpoint('fault in flight')).status,'unmatched');assert.equal(native.length,gcCalls);
 assert(native.every(method=>method==='HeapProfiler.collectGarbage'));
});
