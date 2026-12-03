'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {assetScope,previewComposition}=require('../../tools/source-fixture.cjs');
const mainSource=fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('velvetfin.js',__filename),'utf8');
const source=fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('preview.js',__filename),'utf8');
const {outer,guard,binding,methods,functionNode}=previewComposition(source);
const mainScope=assetScope(mainSource);
const mainBody=(mainScope.guard?.alternate||mainScope.outer).body;
const mainFunction=name=>mainBody.find(node=>node.type==='FunctionDeclaration'&&node.id?.name===name);
const touchFactory=methods('previewTouch');
const methodSource=node=>source.slice(node.start,node.end);
const touchSource=['canActivateTouch','ownedTouchCard','openTouchPreview','exactTouchArtwork']
 .map(name=>methodSource(functionNode(name))).concat(methodSource(touchFactory)).join('\n');
const monotonicNow=()=>performance.now();
const touchMethods=vm.runInNewContext(touchSource+'\npreviewTouch({})',{monotonicNow});
for(const name of ['touchActivate','touchArtworkFor','touchKeydown','dismissTouch'])assert.equal(typeof touchMethods[name],'function','Expected installed Pop.'+name);
const activate=touchMethods.touchActivate;
function fixture(){const card={},events=[],root={contains:n=>n===card};const pop={root,touchArtworkFor:()=>card,node:null,touchMode:false,touchPending:false,touchClick:{at:monotonicNow(),card,control:null,target:{closest:()=>null}},cancel(){events.push('cancel');this.touchPending=false;},close(){events.push('close');},open(c,m){events.push(['open',c,m]);return {};}};const event={target:{},detail:1,preventDefault(){events.push('prevent');},stopImmediatePropagation(){events.push('stop');}};return {card,pop,event,events};}
test('first tap consumes native activation only after a touch preview opens',()=>{const {card,pop,event,events}=fixture();assert.equal(activate.call(pop,event),true);assert.deepEqual(events,['cancel','close',['open',card,'touch'],'prevent','stop']);});

test('an unavailable preview preserves the original click and clears pending state',()=>{const f=fixture();f.pop.touchPending=true;f.pop.open=()=>null;assert.equal(activate.call(f.pop,f.event),false);assert.deepEqual(f.events,['cancel','close']);assert.equal(f.pop.touchPending,false);assert.equal(f.pop.touchReturnFocus,null);});
test('second source tap follows details instead of original card action',()=>{const {card,pop,event,events}=fixture();pop.card=card;pop.touchMode=true;pop.node={contains:()=>false,querySelector:()=>({click:()=>events.push('details')})};assert.equal(activate.call(pop,event),true);assert.deepEqual(events,['prevent','stop','details']);});
test('native controls and synthesized screen reader clicks retain native behavior',()=>{let f=fixture();f.pop.touchClick.control={};assert.equal(activate.call(f.pop,f.event),false);assert.deepEqual(f.events,[]);f=fixture();f.event.detail=0;assert.equal(activate.call(f.pop,f.event),false);assert.deepEqual(f.events,[]);});
test('outside tap invalidates a pending preview',()=>{const f=fixture();f.pop.touchPending=true;f.pop.touchArtworkFor=()=>null;assert.equal(activate.call(f.pop,f.event),false);assert.deepEqual(f.events,['cancel','close']);});

const openingBinding=binding('createPreviewOpening');
assert.equal(openingBinding.id.type,'Identifier');
const openingScope=guard?.alternate||outer;
const openingStart=openingScope.body.find(node=>node.declarations?.some(entry=>entry.id.name==='supportedPreviewTypes'));
const openingEnd=functionNode('createPreviewOpening');
assert(openingStart&&openingStart.start<openingEnd.start,'The selected bundle must contain the complete opening implementation');
const openingSource=[...['createViewLifetime','waitForView'].map(name=>{const node=mainFunction(name);return mainSource.slice(node.start,node.end);}),
 source.slice(openingStart.start,openingEnd.end),methodSource(methods('previewHover')),
 '({open:createPreviewOpening(deps).open,cancel:previewHover({}).cancel})'].join('\n');
function pendingNative(mode='mouse'){
 let resolve,uid='first',route='home';const client={serverId:()=> 'server'},shown=[];
 const card={isConnected:true,classList:{contains:()=>false},getAttribute:()=> 'movie'},root={isConnected:true,contains:c=>c===card};
 const library={peek:()=>null,load:()=>new Promise(r=>{resolve=r;}),eligible:()=>true};
 const session=new AbortController();
 const opening=vm.runInNewContext(openingSource,{
  deps:{libraryHover:library,userId:()=>uid,api:()=>client,data:{scope:()=>({uid,client})},sessionLifetime:{adopt:()=>session}},
  document:{hidden:false,elementFromPoint:()=>card},AbortController,console
 });
 const pop={root,pendingLookup:null,menu:null,scrolling:false,pointer:{x:1,y:1},hoverCardFor:()=>card,pageKey:()=>route,show:(...args)=>shown.push(args),...opening};
 pop.open(card,mode);return {resolve,shown,pop,card,root,setUser(v){uid=v;session.abort();},setRoute:v=>route=v};
}
const settleNativePreview=()=>new Promise(resolve=>setImmediate(resolve));
const nativeItem={Id:'movie',Type:'Movie'};
test('delayed native mouse hover still opens for the original active request',async()=>{const f=pendingNative();f.resolve(nativeItem);await settleNativePreview();assert.equal(f.shown.length,1);assert.equal(f.shown[0][0],f.card);assert.equal(f.shown[0][3],'mouse');});

test('native touch without a snapshot never queues delayed metadata or swallows Escape',()=>{const f=pendingNative('touch');assert.equal(f.resolve,undefined);assert.equal(f.pop.touchPending,false);assert.equal(f.shown.length,0);const events=[];keyMethods.touchKeydown.call(f.pop,{key:'Escape',preventDefault:()=>events.push('prevent'),stopPropagation:()=>events.push('stop')});assert.deepEqual(events,[]);});
test('account switch invalidates delayed native data',async()=>{const f=pendingNative();f.setUser('second');f.resolve(nativeItem);await settleNativePreview();assert.equal(f.shown.length,0);});
test('scroll cancellation, navigation and unmount cannot resurrect a delayed preview',async()=>{for(const invalidate of [f=>f.pop.cancel(),f=>f.setRoute('details'),f=>f.root.isConnected=false,f=>f.card.isConnected=false]){const f=pendingNative();invalidate(f);f.resolve(nativeItem);await settleNativePreview();assert.equal(f.shown.length,0);}});

test('title and footer taps are left to native activation',()=>{const f=fixture();f.pop.touchArtworkFor=()=>null;assert.equal(activate.call(f.pop,f.event),false);assert.deepEqual(f.events,[]);});
const artworkFor=touchMethods.touchArtworkFor;
test('touch artwork filter preserves title/footer links and selection targets',()=>{
 const card={contains:n=>n==='art'},pop={cardFor:t=>t.selected?null:card};
 const target=({label=false,art=false,selected=false}={})=>({selected,closest:selector=>selector.includes('cardText')?(label?{}:null):(art?'art':null)});
 assert.equal(artworkFor.call(pop,target({art:true})),card);
 assert.equal(artworkFor.call(pop,target({art:true,label:true})),null);
 assert.equal(artworkFor.call(pop,target()),null);
 assert.equal(artworkFor.call(pop,target({art:true,selected:true})),null);
});
const keyMethods=touchMethods;
test('Escape cancels a pending native preview and restores source focus',async()=>{
 const f=pendingNative(),events=[];f.pop.touchPending=true;f.pop.touchMode=false;f.pop.node=null;f.pop.touchReturnFocus={isConnected:true,focus:()=>events.push('focus')};const cancel=f.pop.cancel;f.pop.cancel=function(){cancel.call(this);events.push('cancel');};f.pop.close=()=>events.push('close');f.pop.dismissTouch=keyMethods.dismissTouch;
 keyMethods.touchKeydown.call(f.pop,{key:'Escape',preventDefault:()=>events.push('prevent'),stopPropagation:()=>events.push('stop')});
 f.resolve(nativeItem);await settleNativePreview();assert.equal(f.shown.length,0);assert.deepEqual(events,['prevent','stop','cancel','close','focus']);
});
test('artwork activation captures its nearest focusable source for dismissal',()=>{const f=fixture(),focusable={};f.pop.touchClick.target={closest:selector=>selector==='button, a, [tabindex]'?focusable:null};assert.equal(activate.call(f.pop,f.event),true);assert.equal(f.pop.touchReturnFocus,focusable);});
