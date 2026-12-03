/* Actual pending native work settles before immutable diagnostic collection. */
'use strict';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const normalize=value=>String(value||'').replace(/-/g,'').toLowerCase();
const nativeTooltipSelector='[role="tooltip"].MuiTooltip-popper[data-popper-placement]';
const nativeTooltipDrainMs=850;
// Jellyfin's slower image fade lasts 500 ms, starting on an animation frame.
const nativeArtworkDrainMs=650;
// The Details backdrop uses a separate 800 ms native animation.
const nativeBackdropDrainMs=1000;
const previewDwellMs=480;
const hoverObjectGroup='velvetfin-last-hover-preview';
// Velvetfin's preview entrance has a 260 ms fallback.
const previewEntryDrainMs=300;
const previewEntryAnimationMs=240;
const previewFrameMs=17;
const featuredAdvanceLookaheadMs=800;
const featuredAdvanceDrainMs=1450;
const resourceQuietMs=50;
const finalNativeDrainMs=500;
const homeGenreDrainMs=1000;
const favoriteRefreshMs=10000;
const visibleHomeSelector='#indexPage:not(.hide) .mqh-root';
function pendingRequests(page,displaced){
 const pending=new Map(page.pending);
 // Keep the raw ledger intact so a restored document still accounts for its work.
 if(displaced)for(const request of displaced.keys()){
  const key=page.pendingByRequest.get(request);
  pending.set(key,(pending.get(key)||0)-1);
 }
 return [...pending].filter(([,count])=>count>0).map(([key,count])=>({key,count}));
}
async function settle(page,faults,{timeoutMs=35000,deadline:boundary,now=Date.now,pause:wait=pause,displacedDocumentRequests}={}){
 if(!Number.isFinite(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw Error('Finite bounded sequence settlement is required');
 const startedAt=now(),deadline=boundary===undefined?startedAt+timeoutMs:Math.min(startedAt+timeoutMs,boundary),observations=[];let last;
 if(!Number.isFinite(deadline)||deadline<startedAt)throw Error('Native settlement deadline has elapsed');
 const snapshot=()=>{
  const displaced=displacedDocumentRequests?.();
  const state={at:now(),faultEvents:faults.events.map(({id,kind,at,completedAt,deliveredAt,error})=>({id,kind,at,completedAt,deliveredAt,error})),
   pendingRequests:pendingRequests(page,displaced),
   ...(displaced?{retiredDocumentRequests:[...displaced.values()]}:{})};
  const signature=JSON.stringify({...state,at:0});if(signature!==last){observations.push(state);last=signature;}return state;
 };
 await faults.clear();
 while(true){const state=snapshot(),unfinished=state.faultEvents.some(event=>!Number.isFinite(event.completedAt)),errors=state.faultEvents.filter(event=>event.error),complete=!unfinished&&!state.pendingRequests.length&&!errors.length;
  const proof={startedAt,finishedAt:now(),deadline,complete,faultEvents:state.faultEvents,pendingRequests:state.pendingRequests,observations,...(state.retiredDocumentRequests?{retiredDocumentRequests:state.retiredDocumentRequests}:{})};
  if(errors.length||now()>=deadline&&!complete){const error=Error(errors.length?'Actual native fault completion failed':'Actual native sequence work did not settle before its finite deadline');error.settlement=proof;throw error;}
  if(complete)return proof;
  await wait(Math.min(25,deadline-now()));
 }
}
async function step(page,state,{api,read}){
 const userId=state.creds.UserId,startedAt=Date.now(),route=`/Users/${userId}`,response=await api(state.creds,'GET',route),log=await read(page),snapshot=log.current;
 const proof={producer:'explicit-node-native-api-oracle-and-passive-browser-DOM',startedAt,at:Date.now(),userId,nativeCurrentUser:{route,status:response.status,returnedUserId:response.body?.Id},snapshot,browserRequestCount:page.requests.length};
 if(response.status!==200||normalize(response.body?.Id)!==normalize(userId)||normalize(snapshot?.userId)!==normalize(userId)){const error=Error('Actual per-step native actor and current DOM actor differ: '+JSON.stringify(proof));error.stepObservation=proof;throw error;}
 return proof;
}

function resourceView(tooltipSelector){
 const showing=node=>!node.closest('.hide,[hidden]')&&node.getClientRects().length>0;
 const nodes=selector=>Array.from(document.querySelectorAll(selector),node=>[showing(node),node.children.length]);
 const selectors=['.mqh-root','.mqh-hero','.mqh-browse','.mqx-panel','.mqh-pop,.mq-pop','#itemDetailPage'];
 const nativeTooltips=tooltipSelector?document.querySelectorAll(tooltipSelector).length:0;
 const loginPages=Array.from(document.querySelectorAll('#loginPage'));
 const nativeLogin=loginPages.map(root=>{
  const visible=selector=>{const node=root.querySelector(selector);return node?showing(node):null;};
  const input=selector=>{
   const node=root.querySelector(selector);
   return node?node.classList.contains('emby-input')&&node.labelElement?.isConnected===true&&
    node.labelElement.parentNode===node.parentNode&&node.labelElement.htmlFor===node.id:null;
  };
  const remember=root.querySelector('.chkRememberLogin');
  const buttons=['button[type="submit"]','.btnCancel','.btnManual','.btnQuick','.btnForgotPassword','.btnSelectServer'];
  return {visible:showing(root),initialized:root.initComplete===true,
   forms:[visible('.manualLoginForm'),visible('.visualLoginForm')],
   users:Array.from(root.querySelectorAll('#divUsers .cardContent[data-userid]'),node=>
    String(node.dataset.userid).replace(/-/g,'').toLowerCase()),
   inputs:[input('#txtManualName'),input('#txtManualPassword'),remember?
    remember.classList.contains('emby-checkbox')&&remember.getAttribute('data-embycheckbox')==='true':null],
   buttons:buttons.map(selector=>{const node=root.querySelector(selector);return node?[showing(node),node.classList.contains('emby-button')]:null;}),
   header:Array.from(document.querySelectorAll('.skinHeader'),node=>[
    showing(node),!!node.querySelector('.headerTop'),node.classList.contains('semiTransparent')]),
   drawer:Array.from(document.querySelectorAll('.mainDrawer'),node=>[
    showing(node),document.body.classList.contains('hideMainDrawer'),
    Array.from(node.querySelectorAll('.scrollContainer .navMenuOption'),link=>[
     link.getAttribute('data-itemid'),showing(link),link.classList.contains('emby-button')])]),
   tabs:Array.from(document.querySelectorAll('.headerTabs [is="emby-tabs"]'),node=>[
    showing(node),node.readyFired===true,node.scroller?node.scroller.initialized===1:null])};
 });
 return{url:location.href,timeOrigin:performance.timeOrigin,viewport:[innerWidth,innerHeight],visibility:document.visibilityState,
  surfaces:selectors.map(selector=>nodes(selector)),
  featuredRotation:Array.from(document.querySelectorAll('.mqh-hero')).filter(showing).map(node=>{
   const slides=Array.from(node.querySelectorAll('.mqh-hero-stage > .mqh-slide'));
   const active=slides.filter(slide=>slide.classList.contains('is-active'));
   return [node.classList.contains('is-static'),node.classList.contains('is-paused'),active.length===1?slides.indexOf(active[0]):null,
    slides.map(slide=>[slide._mqItem?.Id??null,!!slide.querySelector('[data-mqh-src],[data-mqh-srcset]')])];
  }),
  rows:Array.from(document.querySelectorAll('.mqh-root .mqh-row[data-row]'),row=>[
   row.dataset.row,showing(row),row.querySelectorAll('.mqh-card[data-id]').length]),
  nativeBackdropFades:Array.from(document.querySelectorAll('#backdropImage0.backdropImageFadeIn,#backdropImage1.backdropImageFadeIn'),node=>node.id),
  ...(nativeTooltips?{nativeTooltips}:{}),...(loginPages.length?{nativeLogin}:{})};
}
function previewEntryState(node){
 const visible=[...document.querySelectorAll('.mqh-pop,.mq-pop')].filter(candidate=>
  !candidate.closest('.hide,[hidden]')&&candidate.getClientRects().length>0);
 if(!node.isConnected||!node.dataset.id||node.classList.contains('is-leaving')||visible.length!==1||visible[0]!==node)return null;
 const animations=node.getAnimations().filter(animation=>animation.animationName==='mqh-pop-in'&&animation.effect?.target===node);
 const animation=animations.length===1?animations[0]:null;
 let native;
 if(typeof CSSAnimation==='function'&&animation instanceof CSSAnimation&&animation.timeline===document.timeline&&
    !animation.pending&&animation.playbackRate===1){
  const {startTime,currentTime,playState}=animation,{duration,endTime}=animation.effect.getComputedTiming();
  if([startTime,currentTime,duration,endTime].every(Number.isFinite)&&currentTime>=0&&duration===endTime)
   native={startTime,currentTime,duration,playState};
 }
 return {itemId:node.dataset.id,entering:node.classList.contains('is-entering'),pending:typeof node._mqFinishEntry==='function',
  animating:animations.some(animation=>animation.pending||animation.playState==='running'),...(native?{native}:{})};
}
async function pendingPreviewHover(session,document,firstCardOnly){
 const {result:handler}=await session.send('Runtime.evaluate',{objectGroup:hoverObjectGroup,silent:true,
  expression:`window===window.top&&location.href===${JSON.stringify(document[2])}&&performance.timeOrigin===${document[3]}&&
   document.querySelector('#indexPage:not(.hide) .mqh-root')?._mqPopBindings?.find(row=>row[0]==='pointerover')?.[1]`});
 if(!handler?.objectId)return;
 const properties=id=>session.send('Runtime.getProperties',{objectId:id,ownProperties:true});
 const scopes=(await properties(handler.objectId)).internalProperties?.find(row=>row.name==='[[Scopes]]')?.value?.objectId;
 if(!scopes)return;
 const owners=[];
 for(const {value} of (await properties(scopes)).result){
  if(!value?.objectId)continue;
  const owner=(await properties(value.objectId)).result.find(row=>row.name==='owner')?.value?.objectId;
  if(owner)owners.push(owner);
 }
 if(owners.length!==1)return;
 const call=async (objectId,functionDeclaration,options)=>
  (await session.send('Runtime.callFunctionOn',{objectId,functionDeclaration,objectGroup:hoverObjectGroup,silent:true,...options})).result;
 const {objectId:witness}=await call(owners[0],String(function(handler,firstCardOnly){
  const {root,node,timer:job,requestId:generation,pointer}=this,card=node?this.card:this.pendingCard;
  return root&&card?.dataset.id&&pointer&&Number.isSafeInteger(generation)&&
   (node?!job&&!this.pendingCard:job?.pending===true)
   ?{owner:this,root,node,card,job,generation,pointer,handler,itemId:card.dataset.id,firstCardOnly}:null;
 }),{arguments:[{objectId:handler.objectId},{value:firstCardOnly}]});
 if(!witness)return;
 return {read:()=>call(witness,String(function(){
  const {owner,root,node,card,job,generation,pointer,handler,itemId,firstCardOnly}=this;
  if(document.hidden||owner.root!==root||!root.isConnected||!root.getClientRects().length||root.closest('.hide,[hidden]')||
     !card.isConnected||!root.contains(card)||card.dataset.id!==itemId||
     !root._mqPopBindings?.some(row=>row[0]==='pointerover'&&row[1]===handler))return null;
  const hit=pointer&&document.elementFromPoint(pointer.x,pointer.y);
  if(owner.pointer!==pointer||firstCardOnly&&card!==document.querySelector('.mqh-card[data-id]')||
    !(card.matches(':hover')&&hit?.closest('.mqh-card[data-id]')===card||owner.node?.contains?.(hit)))return null;
  if(owner.node)return owner.node.parentElement===root&&owner.card===card&&owner.node._mqPlacement?.card===card&&
    owner.node.dataset.id===itemId&&(node?owner.node===node&&!owner.timer&&!owner.pendingCard&&owner.requestId===generation:
     !job.pending&&owner.requestId===generation+1)?owner.node:null;
  return owner.timer===job&&job.pending&&owner.requestId===generation&&owner.pendingCard===card&&
   hit?.closest('.mqh-card[data-id]')===card?'pending':null;
 })),preview:objectId=>async()=>(await call(objectId,`function(){return (${previewEntryState})(this);}`,{returnByValue:true})).value};
}
function featuredAdvanceWitness(itemId,index,lookahead){
 const root=document.querySelector('#indexPage:not(.hide) .mqh-root'),owner=root?._mqhHero;
 if(!owner||owner.root!==root||owner.index!==index)return null;
 const {node,actor,rotation,endsAt,stage}=owner,remaining=endsAt-Date.now();
 const previews=[...root.querySelectorAll('.mqh-pop')].filter(node=>node.getClientRects().length&&!node.closest('.hide,[hidden]'));
 const preview=previews[0],card=preview?._mqPlacement?.card;
 if(previews.length!==1||preview.dataset.id!==itemId||!card||card.dataset.id!==itemId||!actor?.uid||!rotation?.pending||
    !Number.isFinite(remaining)||remaining<0||remaining>lookahead||!root.contains(node)||!root.contains(card))return null;
 const next=(index+1)%stage.children.length;
 return function(){
  if(document.hidden||!root.isConnected||root.closest('.hide,[hidden]')||root._mqhHero!==owner||owner.root!==root||
     owner.node!==node||!node.getClientRects().length||owner.stage!==stage||owner.actor!==actor||
     !preview.isConnected||preview.parentElement!==root||preview.dataset.id!==itemId||
     preview._mqPlacement?.card!==card||!root.contains(card)||card.dataset.id!==itemId)return null;
  if(rotation.pending)return owner.rotation===rotation&&owner.index===index&&owner.endsAt===endsAt?'pending':null;
  return Date.now()>=endsAt&&owner.index===next&&owner.rotation!==rotation&&owner.rotation?.pending&&owner.endsAt>endsAt?'advanced':null;
 };
}
async function pendingFeaturedAdvance(session,document,itemId,rotation){
 const [stationary,paused,index,slides]=rotation;
 if(stationary||paused||index===null||slides.length<2)return;
 const {result}=await session.send('Runtime.evaluate',{objectGroup:hoverObjectGroup,silent:true,
  expression:`window===window.top&&location.href===${JSON.stringify(document[2])}&&performance.timeOrigin===${document[3]}&&
  (${featuredAdvanceWitness})(${JSON.stringify(itemId)},${index},${featuredAdvanceLookaheadMs})`});
 if(!result?.objectId)return;
 const next=(index+1)%slides.length,following=(next+1)%slides.length;
 const expected=[stationary,paused,next,slides.map(([id,deferred],position)=>[id,position!==next&&position!==following&&deferred])];
 const read=async()=>(await session.send('Runtime.callFunctionOn',{objectId:result.objectId,
  functionDeclaration:`function(){return {status:this(),view:(${resourceView})(${JSON.stringify(nativeTooltipSelector)})};}`,
  silent:true,returnByValue:true})).result?.value??{};
 return {expected,read};
}
function sameViewWithPreview(before,after){
 const homes=before.surfaces[0],previews=after.surfaces[4];
 if(homes.length!==1||!homes[0][0]||previews.length!==1||!previews[0][0])return false;
 const surfaces=before.surfaces.slice();
 surfaces[0]=[[true,homes[0][1]+1]];surfaces[4]=previews;
 return same({...before,surfaces},after);
}
const previewEntered=entry=>!entry.entering&&!entry.pending&&!entry.animating;
function previewAnimationTail(previous,current){
 const prior=previous?.native,live=current.native;
 if(current.entering||current.pending||!current.animating||!prior||!live||prior.playState!=='running'||live.playState!=='running'||
    prior.startTime!==live.startTime||prior.duration!==previewEntryAnimationMs||live.duration!==prior.duration||
    live.currentTime<=prior.currentTime)return;
 const remaining=live.duration-live.currentTime;
 if(remaining>0&&remaining<=2*previewFrameMs)return remaining;
}
const same=(first,second)=>JSON.stringify(first)===JSON.stringify(second);
const busy=(page,faults,displaced)=>pendingRequests(page,displaced).length>0||faults.events.some(event=>!Number.isFinite(event.completedAt));
const counters=raw=>({listeners:raw.counts.jsEventListeners,observers:raw.counts.observers,timeouts:raw.counts.timeouts,intervals:raw.counts.intervals});
const validCounts=counts=>Object.values(counts).every(value=>Number.isSafeInteger(value)&&value>=0);
const activeArtwork=proof=>proof?.pending.some(id=>!proof.hiddenHome?.some(row=>row.backendNodeId===id));
const resourceDeps=()=>{const {read,documentIdentity}=require('./lifecycle'),{nativeSession,snapshot}=require('./metrics');return{read,documentIdentity,nativeSession,snapshot,pause};};

function pendingNativeRows(page,displaced){
 const pending=pendingRequests(page,displaced).reduce((total,row)=>total+row.count,0);
 const rows=[...(page.pendingByRequest?.keys()||[])].filter(request=>!displaced.has(request))
  .map(request=>page.requestRecords?.get(request));
 return {count:pending,rows:rows.length===pending?rows:null};
}
async function settleFinalNativeWork(page,faults,deps,initial,displaced,view,sameActorDocument,
 {startupHome,timeoutMs=finalNativeDrainMs}={}){
 const now=deps.now??(()=>performance.now()),deadline=now()+timeoutMs,origin=new URL(view.url).origin;
 const requests=new Set(initial.pending.rows||[]);
 let requestCount=initial.requestCount,quietSince;
 const checkHome=async currentView=>{
  if(!startupHome||!startupHome.root&&!currentView.surfaces[0]?.some(([visible])=>visible))return;
  const reason=await pinHomeGenres(page,startupHome);
  if(reason)return reason;
  const owner=await startupHome.read();
  if(!owner)return 'document, actor, or Home genre owner changed during settlement';
  if(owner.failed)return 'Home genre row failed during settlement';
 };
 if(startupHome){
  const homeError=await checkHome(await page.evaluate(resourceView,nativeTooltipSelector));
  if(homeError)return homeError;
 }
 while(true){
  const pending=pendingNativeRows(page,displaced());
  if(!initial.pending.rows||!pending.rows)return 'late native work request identity unavailable';
  const followOn=page.requests.slice(requestCount);
  for(const row of [...pending.rows,...followOn])requests.add(row);
  const observed=[...requests];
  if(observed.some(row=>typeof row?.nativeRequestId!=='string'||!row.nativeRequestId||typeof row.requestGuid!=='string'||
     !row.requestGuid||row.method!=='GET'||URL.parse(row.url)?.origin!==origin)||
     new Set(observed.map(row=>row.nativeRequestId)).size!==observed.length||
     new Set(observed.map(row=>row.requestGuid)).size!==observed.length)return 'late native work request identity unavailable';
  if((page.failedRequests?.length??0)!==initial.failed||faults.events.some(event=>event.error||!Number.isFinite(event.completedAt))||
     observed.some(row=>row.status>=400))return 'late native work failed before final sample';
  if(pending.count)quietSince=undefined;
  else if(followOn.length||quietSince===undefined)quietSince=now();
  requestCount=page.requests.length;
  if(quietSince!==undefined&&now()-quietSince>=resourceQuietMs&&now()<=deadline){
   if(observed.some(row=>!Number.isSafeInteger(row.status)||row.status<200))return 'late native work terminal evidence unavailable';
   return;
  }
  if(now()>=deadline)return 'final native work pending';
  await deps.pause(Math.min(25,deadline-now()));
  const [currentView,log]=await Promise.all([page.evaluate(resourceView,nativeTooltipSelector),deps.read(page)]);
  if(!sameActorDocument(log)||!startupHome&&!same(view,currentView))return 'document, actor, or view changed during final native work settlement';
  const reason=await checkHome(currentView);
  if(reason)return reason;
 }
}
function completedStylesheet(page,requestIndex,document,startedAt,finishedAt){
 const followOn=page.requests.slice(requestIndex);
 if(followOn.length!==1)return;
 const [row]=followOn,endpoint=URL.parse(row.url),web=new URL('.',document[2]);
 if(row.method!=='GET'||row.type!=='stylesheet'||row.status!==200||!row.requestGuid||!row.nativeRequestId||
  endpoint?.origin!==web.origin||endpoint.pathname.slice(0,web.pathname.length)!==web.pathname||endpoint.search||endpoint.hash||
  !/^\d+\.[a-f0-9]{20}\.css$/.test(endpoint.pathname.slice(web.pathname.length))||
  !/^text\/css(?:;|$)/.test(row.contentType||'')||!Number.isFinite(row.at)||row.at<startedAt||row.at>finishedAt)return;
 const repeated=page.requests.filter(actual=>actual.requestGuid===row.requestGuid||actual.nativeRequestId===row.nativeRequestId);
 if(repeated.length!==1)return;
 const completion=row.stylesheetCompletion,timing=completion?.timing;
 if(!timing||![timing.startTime,timing.responseEnd].every(Number.isFinite)||timing.responseEnd<0||
  !Number.isFinite(completion.finishedAt)||completion.finishedAt<row.at||completion.finishedAt>finishedAt||
  Math.abs(timing.startTime-row.at)>200||timing.startTime+timing.responseEnd>finishedAt)return;
 return {request:structuredClone(row),timing:{startTime:timing.startTime,responseEnd:timing.responseEnd},requestIndex};
}

function homeGenreState(root,{rows,selector}){
 const roots=document.querySelectorAll(selector),containers=root.querySelectorAll(':scope > .mqh-rows');
 const owned=root.isConnected&&roots.length===1&&roots[0]===root&&!root.closest('.hide,[hidden]')&&
  root.getClientRects().length>0&&rows.isConnected&&containers.length===1&&containers[0]===rows;
 if(!owned)return null;
 const pending=Array.from(rows.querySelectorAll('.mqh-skel[data-row="genres"], .mqh-skel[data-row^="genre:"]'),node=>node.dataset.row);
 const failed=!!rows.querySelector('.mqh-load-error[data-row="genres"], .mqh-load-error[data-row^="genre:"]');
 return {pending,failed};
}
async function pinHomeGenres(page,home){
 if(!home.root){
  const roots=await page.raw.locator(visibleHomeSelector).elementHandles();
  if(roots.length!==1){
   await Promise.all(roots.map(root=>root.dispose()));
   return 'visible Home genre owner unavailable';
  }
  [home.root]=roots;
  home.rows=await home.root.$(':scope > .mqh-rows');
  if(!home.rows)return 'visible Home genre owner unavailable';
  home.read=()=>home.root.evaluate(homeGenreState,{rows:home.rows,selector:visibleHomeSelector});
 }
}
async function settleHomeGenres(page,deps,home,sameActorDocument,beforeWait,boundary){
 const reason=await pinHomeGenres(page,home);
 if(reason)return reason;
 const preparation=await beforeWait?.();
 if(preparation)return preparation;
 const now=deps.now??(()=>performance.now()),deadline=boundary??now()+homeGenreDrainMs;
 while(true){
  const state=await home.read();
  if(!state||!sameActorDocument(await deps.read(page)))return 'document, actor, or Home genre owner changed during settlement';
  if(state.failed)return 'Home genre row failed during settlement';
  if(!state.pending.length&&now()<=deadline)return;
  if(now()>=deadline)return 'Home genre rows pending';
  await deps.pause(Math.min(25,deadline-now()));
 }
}

async function settleGeneratedStartup(page,state,deps,startup,document,sameActorDocument,displaced,home){
 const actor=normalize(state.creds.UserId),observation=startup.lastObservation,frame=startup.currentMainFrame?.();
 if(typeof startup.settleNative!=='function'||frame?.id!==document[0]||frame.loaderId!==document[1]||
  observation?.producer!=='explicit-node-native-api-oracle-and-passive-browser-DOM'||
  observation.nativeCurrentUser?.status!==200||observation.snapshot?.url!==document[2]||
  ![observation.userId,observation.nativeCurrentUser.returnedUserId,observation.snapshot.userId].every(value=>normalize(value)===actor))
  return 'terminal native startup lacks the current document and actor observation';
 const pending=pendingNativeRows(page,displaced()),requestStart=page.requests.length,failed=page.failedRequests?.length??0;
 if(!pending.rows)return 'terminal native startup request identity unavailable';
 const settled=await startup.settleNative();
 const now=deps.now??(()=>performance.now()),settledAt=now();
 const current=startup.currentMainFrame();
 if(!settled.complete||settled.pendingRequests?.length!==0||settled.faultEvents?.some(event=>event.error)||
  current?.id!==frame.id||current.loaderId!==frame.loaderId||!sameActorDocument(await deps.read(page)))
  return 'terminal document or actor changed during native startup';
 const view=await page.evaluate(resourceView,nativeTooltipSelector);
 const remaining=settled.deadline-settled.finishedAt-(now()-settledAt);
 if(!Number.isFinite(remaining)||remaining<=0)return 'terminal native startup deadline elapsed';
 const reason=await settleFinalNativeWork(page,state.faults,deps,{pending,requestCount:requestStart,failed},
  displaced,view,sameActorDocument,{startupHome:home,timeoutMs:remaining});
 if(reason)return reason;
 startup.prepared=true;
}

function resourcePins(){
 const path=require('node:path'),root=process.env.VELVETFIN_WORKSPACE_ROOT||path.resolve(__dirname,'../../../..');
 const registry=process.env.VELVETFIN_RIG_RUNTIME_REGISTRY||path.join(root,'tools/rig/runtime-registry.json');
 return require(registry);
}

function terminalHomeState(owner){
 const {root,state,actor}=owner,roots=document.querySelectorAll('#indexPage:not(.hide) .mqh-root');
 if(!state||!root.isConnected||roots.length!==1||roots[0]!==root||root._mqHome!==state||state.cache?.disposed||
  String(root._mqUser||'').replace(/-/g,'').toLowerCase()!==actor||!root.getClientRects().length)return null;
 const pending=Array.from(root.querySelectorAll('.mqh-skel[data-row]'),row=>row.dataset.row);
 const failed=!!root.querySelector('.mqh-load-error,.mqh-row-error,.mqh-error,.mqh-retry');
 const complete=!state.pending&&!!state.cache&&pending.length===0&&!failed&&root.querySelectorAll('.mqh-hero').length===1;
 if(complete&&!owner.cache)owner.cache=state.cache;
 if(owner.cache&&owner.cache!==state.cache)return null;
 return {pending:complete?[]:pending.length?pending:['render'],failed:failed&&!owner.recovering};
}
function completeHomeRoot(snapshot,actor,id){
 const roots=snapshot?.roots?.filter(root=>root.visible),root=roots?.[0];
 return roots?.length===1&&normalize(snapshot.userId)===actor&&root.id===id&&normalize(root.owner)===actor&&
  root.hero===1&&root.errorRows===0&&root.renderPending===false&&Array.isArray(root.pendingRows)&&!root.pendingRows.length&&
  root.rows&&typeof root.rows==='object'&&!Array.isArray(root.rows)&&Object.entries(root.rows).every(([key,items])=>key&&Array.isArray(items));
}
function nativeTimeoutProof(raw,document,scriptHash,pins){
 const pageUrl=new URL(document[2]),web=pageUrl.pathname.match(/^(.*\/web\/)(?:index\.html)?$/)?.[1],rows=[];
 if(!web)return rows;
 for(const {id,scriptUrl,line,column,delayMs,callers} of raw.nativeTimeoutCandidates||[]){
  let script;try{script=new URL(scriptUrl);}catch{continue;}
  if(script.origin!==pageUrl.origin||script.username||script.password||script.hash)continue;
  const matches=pins.filter(pin=>(script.pathname===web+pin.file||script.pathname===web+pin.file.replaceAll('@','%40'))
   &&line===pin.line&&column===pin.column&&delayMs===pin.delayMs&&same(callers,pin.callers));
  if(!matches.length)continue;
  const sourceSha256=scriptHash(document,scriptUrl);
  if(matches.some(pin=>pin.sha256===sourceSha256))rows.push({id,delayMs,scriptUrl:script.origin+script.pathname,line,column,sourceSha256,
   ...(callers?{callers}:{})});
 }
 return rows.sort((a,b)=>a.id-b.id);
}

function nativeImageObserverProof(raw,document,scriptHash,pin){
 const pinnedUrl=new URL(pin.file,document[2]).href,rows=[];
 for(const row of raw.nativeObserverCandidates){
  if(row.scriptUrl!==pinnedUrl||row.line!==pin.line||row.column!==pin.column)continue;
  const sourceSha256=scriptHash(document,row.scriptUrl);
  if(sourceSha256===pin.sha256)rows.push({...row,sourceSha256});
 }
 return rows.sort((a,b)=>a.id-b.id);
}

async function settleNativeReconnect(page,deps,document,sameActorDocument,scriptHash,pin){
 const reconnectPins=pin?.file==='node_modules.@jellyfin.sdk.bundle.js'&&pin.delayMs===1000?[pin]:[];
 if(!scriptHash||!reconnectPins.length)return;
 const read=async()=>({nativeTimeoutCandidates:await page.evaluate(()=>Array.from(window.__vfSeededTimeouts?.values()||[]))});
 const first=await read(),owned=nativeTimeoutProof(first,document,scriptHash,reconnectPins);
 if(!owned.length)return;
 const original=first.nativeTimeoutCandidates.filter(row=>owned.some(timer=>timer.id===row.id));
 if(original.some(row=>!Number.isSafeInteger(row.id)||row.id<1)||new Set(original.map(row=>row.id)).size!==owned.length)
  return 'native reconnect timer identity unavailable';
 const now=deps.now??(()=>performance.now()),deadline=now()+1000;
 while(true){
  if(now()>=deadline)return 'native reconnect timer pending';
  await deps.pause(Math.min(25,deadline-now()));
  if(!sameActorDocument(await deps.read(page)))return 'document or actor changed during native reconnect';
  const current=await read(),active=nativeTimeoutProof(current,document,scriptHash,reconnectPins);
  const sourceChanged=owned.some(timer=>{
   const row=original.find(registered=>registered.id===timer.id);
   return scriptHash(document,row.scriptUrl)!==timer.sourceSha256;
  });
  const registrationChanged=current.nativeTimeoutCandidates.some(row=>{
   const registered=original.find(timer=>timer.id===row.id);
   return registered&&!same(row,registered);
  });
  const replacement=active.some(row=>!owned.some(timer=>same(row,timer)));
  if(sourceChanged||registrationChanged||replacement)
   return 'native reconnect timer ownership changed during settlement';
  if(!active.length&&now()<=deadline)return true;
 }
}

async function settleNativeFavoriteRefresh(page,state,deps,before,baseline,read,displacements,scriptHash,pins){
 if(!baseline||!scriptHash||new URL(before.view.url).hash.split('?')[0]!=='#/details'||
    before.counts.listeners<=baseline.counts.listeners||before.counts.observers<=baseline.counts.observers)return;
 const favoritePins=pins.filter(pin=>pin.delayMs===favoriteRefreshMs&&/^65126\.[a-f0-9]{20}\.chunk\.js$/.test(pin.file));
 const favorite=sample=>sample.nativeTimeouts?.filter(timer=>favoritePins.some(pin=>
  timer.delayMs===pin.delayMs&&timer.sourceSha256===pin.sha256&&timer.line===pin.line&&timer.column===pin.column&&
  new URL(timer.scriptUrl).pathname.endsWith('/'+pin.file)));
 const pending=favorite(before);
 if(pending?.length!==4||!same(pending,favorite(baseline)))return;
 const epochNow=deps.epochNow??Date.now,now=deps.now??(()=>performance.now());
 const startedAt=epochNow(),deadline=now()+favoriteRefreshMs,requestCount=page.requests.length;
 const sameScope=async()=>{
  const log=await deps.read(page);
  return same(deps.documentIdentity(log),before.document)&&normalize(log.current?.userId)===before.userId&&
   same(await page.evaluate(resourceView,nativeTooltipSelector),before.view)&&
   page.requests.length===requestCount&&!busy(page,state.faults,displacements());
 };
 // The native item's existing refresh can keep a detached stock Home alive
 // until it runs. Observe the same callbacks without creating replacement work.
 while(now()<deadline){
  await deps.pause(Math.min(100,deadline-now()));
  if(!await sameScope())return;
  const candidates=await page.evaluate(()=>Array.from(window.__vfSeededTimeouts?.values()||[]));
  const active=nativeTimeoutProof({nativeTimeoutCandidates:candidates},before.document,scriptHash,favoritePins);
  const retired=pending.filter(timer=>!active.some(current=>current.id===timer.id));
  if(active.some(timer=>!pending.some(original=>same(original,timer)))||
     retired.some(timer=>candidates.some(current=>current.id===timer.id)))return;
  if(active.length)continue;
  if(now()>deadline)return;
  const timersClearedAt=epochNow(),after=await read();
  const expected=before.nativeTimeouts.filter(timer=>!pending.some(original=>original.id===timer.id));
  if(after.status!=='sampled'||!await sameScope()||!same(after.document,before.document)||after.userId!==before.userId||
     !same(after.view,before.view)||!same(after.nativeTimeouts,expected)||
     after.counts.timeouts!==before.counts.timeouts-pending.length||after.counts.observers!==baseline.counts.observers)return;
  return {...after,nativeFavoriteSettlement:{before,startedAt,timersClearedAt,sampleFinishedAt:epochNow(),requestCount}};
 }
}

function favoriteRowRequest(row,before,nativeRequest){
 const url=URL.parse(row.url),web=new URL('.',before.view.url),mount=web.pathname.slice(0,-5);
 const native=nativeRequest(row.nativeRequestId);
 if(!url||url.origin!==web.origin||url.hash||row.method!=='GET'||
    !['/Items','/UserItems/Resume','/Shows/NextUp'].some(path=>url.pathname===mount+path)||
    !same([...url.searchParams].filter(([key])=>key.toLowerCase()==='userid').map(([,actor])=>normalize(actor)),[before.userId])||
    native?.requestId!==row.nativeRequestId||native.method!==row.method||native.url!==row.url||
    native.frameId!==before.document[0]||native.loaderId!==before.document[1]||native.initiator?.type!=='script')return false;
 const asset=new URL('velvetfin/velvetfin.js',web).href,callers=new Set();
 for(let stack=native.initiator.stack,depth=0;stack&&depth<64;stack=stack.parent,depth++){
  for(const frame of stack.callFrames||[]){
   if(frame.url.split('?')[0]===asset&&!frame.url.includes('#'))callers.add(frame.functionName);
  }
 }
 return ['getJSON','refreshHomeFeed','applyUserStateNotification'].every(name=>callers.has(name));
}

async function settleFavoriteRowReads(page,state,deps,before,firstRequest,read,displacements,nativeRequest){
 const pendingWork=before.status==='unmatched'&&before.reason==='native work pending';
 const duringPair=before.status==='unstable'&&before.reason==='resource counters or native work changed during sample'&&
  same(before.firstCounts,before.counts);
 if(!nativeRequest||!(pendingWork||duringPair)||
    !before.view?.surfaces[0]?.some(([visible])=>visible)||new URL(before.view.url).hash.split('?')[0]!=='#/home')return;
 const owned=row=>favoriteRowRequest(row,before,nativeRequest);
 const observed=page.requests.slice(firstRequest),pending=pendingNativeRows(page,displacements());
 if(!observed.length||!observed.every(owned)||!pending.rows?.every(row=>observed.includes(row)))return;
 const sameActorDocument=log=>same(deps.documentIdentity(log),before.document)&&normalize(log.current?.userId)===before.userId;
 const initial={pending:{count:pending.count,rows:observed},requestCount:page.requests.length,failed:page.failedRequests?.length??0};
 if(await settleFinalNativeWork(page,state.faults,deps,initial,displacements,before.view,sameActorDocument))return;
 const requestEnd=page.requests.length,settledAt=(deps.epochNow??Date.now)();
 if(!page.requests.slice(firstRequest,requestEnd).every(row=>row.status===200&&owned(row)))return;
 const after=await read();
 if(after.status!=='sampled'||after.userId!==before.userId||!same(after.document,before.document)||
    !same(after.view,before.view)||page.requests.length!==requestEnd||duringPair&&!same(after.counts,before.counts))return;
 return {...after,favoriteRowSettlement:{before,requestRange:[firstRequest,requestEnd],settledAt}};
}

// This is evidence collection only. The generated actions and their verdict stay independent of sampling.
function observeResources(deps=resourceDeps(),{displacedDocumentRequests,prepareCheckpoint,nativeTimerScriptHash,detailsHistory=false,detailsImageObservers=false,
 nativeTimerPins=nativeTimerScriptHash?resourcePins().seededTimerSources||[]:[],nativeListenerEvidence,
 nativeReconnectPin=nativeTimerScriptHash?resourcePins().seededReconnectSource:undefined,
 nativeArtworkPin=nativeListenerEvidence?resourcePins().seededArtworkSource:undefined,
 nativeImageObserverPin=nativeTimerScriptHash?resourcePins().seededImageObserverSource:undefined,
 nativeLoginListenerSources=nativeListenerEvidence?resourcePins().seededLoginListenerSources:undefined,
 nativeNotificationPin=nativeListenerEvidence?resourcePins().seededNotificationSource:undefined}={}){
 const samples=[],baselines=new Map();
 const nativeDetailsListenerSources=detailsHistory?nativeLoginListenerSources?.map(source=>({
  ...source,callsites:source.callsites.filter(site=>site.scope==='detached')
 })).filter(source=>source.callsites.length):undefined;
 const displacements=displacedDocumentRequests||(()=>new Map());
 const keyFor=(sample,view=sample.view)=>JSON.stringify([sample.document,sample.userId,view]);
 async function checkpoint(page,state,phase,{lastGenerated=false,lastReload=false,lastHover=false,lastHoverTargeted,intermediateHover=false,
  lastObservation,currentMainFrame,settleNative,favoriteRefresh}={}){
  const epochNow=deps.epochNow??Date.now,sampleStartedAt=phase==='pre-final'?epochNow():undefined;
  let evidence,nativeTooltipExit,preview;
  const hover=Number.isInteger(phase)&&(lastHover||intermediateHover)?{settle:lastHover}:null;
  const passiveDwell=lastGenerated&&Number.isInteger(phase)&&!hover?{settle:true}:null;
  const preFinalRotation=phase==='pre-final'?{}:null;
  let generatedStartup,settingsHome=phase==='settings-settled'?{}:null;
  const finalWork=phase==='final'?{waited:false}:null;
  const holdPreview=async()=>{
   const previews=await page.raw.locator('.mqh-pop:visible').elementHandles();
   if(previews.length===1)[preview]=previews;
   else await Promise.all(previews.map(node=>node.dispose()));
   return preview;
  };
  const holdVisiblePreview=passiveDwell||preFinalRotation?holdPreview:undefined;
  const read=()=>sample(page,state,deps,{displacedDocumentRequests:displacements,nativeTimerScriptHash,nativeTimerPins,nativeReconnectPin,
   nativeListenerEvidence,nativeArtworkPin,nativeImageObserverPin,nativeLoginListenerSources,nativeDetailsListenerSources,nativeNotificationPin,detailsImageObservers,
   preview,holdVisiblePreview,hover,passiveDwell,preFinalRotation,settingsHome,generatedStartup,finalWork});
  try{
   await prepareCheckpoint?.();
   const displaced=displacements();
   const noTargetHover=lastHover&&lastHoverTargeted===false;
   if(lastGenerated&&(!hover||noTargetHover)&&Number.isInteger(phase)&&(lastReload||busy(page,state.faults,displaced))){
    generatedStartup={lastObservation,currentMainFrame,settleNative};
    settingsHome={};
   }
   if(hover?.settle)await holdPreview();
   const firstRequest=page.requests.length;
   evidence=await read();
   if(phase==='pre-final'&&favoriteRefresh){
    evidence=await settleFavoriteRowReads(page,state,deps,evidence,firstRequest,read,displacements,favoriteRefresh.nativeRequest)??evidence;
   }
   if(finalWork?.stylesheet){
    const {before,requestIndex,request,timing,bracketStartedAt,bracketFinishedAt}=finalWork.stylesheet;
    const epochNow=deps.epochNow??Date.now,settleStartedAt=epochNow();
    finalWork.waited=true;
    const initial={pending:{count:0,rows:[page.requests[requestIndex]]},requestCount:page.requests.length,failed:page.failedRequests?.length??0};
    const sameDocument=log=>same(deps.documentIdentity(log),before.document)&&normalize(log.current?.userId)===before.userId;
    const reason=await settleFinalNativeWork(page,state.faults,deps,initial,displacements,before.view,sameDocument);
    const settleFinishedAt=epochNow();
    if(reason||page.requests.length!==requestIndex+1||!same(page.requests[requestIndex],request))
     evidence={...evidence,status:'unmatched',reason:reason||'native stylesheet settlement received another or changed request'};
    else{
     const sampleStartedAt=epochNow();
     evidence=await read();
     evidence.nativeStylesheetSettlement={before,requestIndex,request,timing,bracketStartedAt,bracketFinishedAt,
      settleStartedAt,settleFinishedAt,sampleStartedAt,sampleFinishedAt:epochNow()};
     if(evidence.status==='sampled'&&(!same(evidence.document,before.document)||evidence.userId!==before.userId||
       !same(evidence.view,before.view)||!same(evidence.counts,before.counts)))
      evidence={...evidence,status:'unmatched',reason:'native stylesheet completion changed the measured scope or counters'};
    }
   }
   if(evidence.status==='sampled'&&evidence.view.nativeTooltips===1){
    const before=evidence,{nativeTooltips,...closedView}=before.view;
    const missingBaseline=Number.isInteger(phase)&&lastGenerated&&!hover&&before.view.surfaces[4]?.length===0&&
     !baselines.has(keyFor(before,closedView));
    if(phase==='final'||missingBaseline){
     const pointer=[-1,-1];
     nativeTooltipExit={before,pointer,drainMs:nativeTooltipDrainMs};
     await page.raw.mouse.move(...pointer);
     await page.raw.locator(nativeTooltipSelector).waitFor({state:'detached',timeout:5000});
     // The detached native tooltip still has an 800 ms MUI hysteresis timer.
     await deps.pause(nativeTooltipDrainMs);
     evidence=await read();
     if(evidence.status==='sampled'&&(!same(before.document,evidence.document)||before.userId!==evidence.userId||!same(closedView,evidence.view))){
      evidence={...evidence,status:'unmatched',reason:'native tooltip exit changed the sampled view'};
     }
    }
   }
   if(phase==='final'&&evidence.status==='sampled'&&!nativeTooltipExit&&!evidence.nativeStylesheetSettlement){
    const baseline=samples[baselines.get(keyFor(evidence))];
    evidence=await settleNativeFavoriteRefresh(page,state,deps,evidence,baseline,read,displacements,nativeTimerScriptHash,nativeTimerPins)??evidence;
   }
  }catch(error){evidence={status:'unavailable',reason:String(error.message||error)};}
  finally{
   await preview?.dispose().catch(()=>{});
   await (hover||passiveDwell||preFinalRotation)?.session?.send('Runtime.releaseObjectGroup',{objectGroup:hoverObjectGroup}).catch(()=>{});
   await settingsHome?.rows?.dispose().catch(()=>{});
   await settingsHome?.root?.dispose().catch(()=>{});
  }
  if(evidence.status==='sampled'){
   const key=keyFor(evidence);
   const baseline=baselines.get(key);
   evidence.baseline=baseline??null;
   if(baseline===undefined)baselines.set(key,samples.length);
   else evidence.delta=Object.fromEntries(Object.keys(evidence.counts).map(name=>[name,evidence.counts[name]-samples[baseline].counts[name]]));
  }
  const record={phase,...evidence,...(nativeTooltipExit?{nativeTooltipExit}:{}),
   ...(phase==='pre-final'?{sampleStartedAt,sampleFinishedAt:epochNow()}:{})};samples.push(record);return record;
 }
 async function completeHome(page,state,{settled,recovery,lastObservation,settleNative,ownedViewsFailure}){
  const previous=samples.findLast(sample=>Number.isInteger(sample.phase)),actor=normalize(state.creds.UserId);
  const pending=lastObservation?.snapshot?.roots?.filter(root=>root.visible),original=pending?.[0];
  const now=deps.epochNow??Date.now,deadline=Math.min(settled?.deadline??NaN,recovery?.deadline??Infinity);
  if(!previous?.document||pending?.length!==1||!Number.isSafeInteger(original.id)||original.id<1||
   normalize(original.owner)!==actor||normalize(lastObservation.snapshot.userId)!==actor||normalize(lastObservation.userId)!==actor||
   !(original.renderPending===true||Array.isArray(original.pendingRows)&&original.pendingRows.length)||
   settled?.complete!==true||settled.pendingRequests?.length!==0||settled.faultEvents?.some(event=>event.error)||!Number.isFinite(deadline)||now()>=deadline||
   lastObservation.nativeCurrentUser?.status!==200||normalize(lastObservation.nativeCurrentUser.returnedUserId)!==actor)return;
  const before=await deps.read(page),document=deps.documentIdentity(before);
  const sameOwner=log=>same(deps.documentIdentity(log),document)&&normalize(log.current?.userId)===actor;
  const beforeRoots=before.current?.roots?.filter(root=>root.visible);
  if(!document||!same(document,previous.document)||lastObservation.snapshot.url!==document[2]||
   normalize(before.current?.userId)!==actor||beforeRoots?.length!==1||beforeRoots[0].id!==original.id||normalize(beforeRoots[0].owner)!==actor)return;
  let viewsFailure;
  if(beforeRoots[0].errorRows!==0){
   if(!Number.isSafeInteger(beforeRoots[0].errorRows)||beforeRoots[0].errorRows<1||!Number.isSafeInteger(original.errorRows)||original.errorRows<1)return;
   // Only this document's consumed UserViews failure may own an automatic recovery wait.
   viewsFailure=ownedViewsFailure?.(document,lastObservation.at,before.current.at);
   if(!viewsFailure)return;
  }
  const roots=await page.raw.locator(visibleHomeSelector).elementHandles();
  let owner,first,confirmation,completionSettlement,acquiredAt;
  try{
   if(roots.length!==1)return;
   [owner]=[await roots[0].evaluateHandle((root,{actor,recovering})=>({root,state:root._mqHome,cache:null,actor,recovering}),{actor,recovering:!!viewsFailure})];
   const home={root:roots[0],read:()=>owner.evaluate(terminalHomeState)};
   const reason=await settleHomeGenres(page,{...deps,now},home,sameOwner,undefined,deadline);
   if(reason)return;
   first=await deps.read(page);acquiredAt=now();
   if(!sameOwner(first)||!completeHomeRoot(first.current,actor,original.id))return;
   completionSettlement=await settleNative({deadline});
   confirmation=await deps.read(page);
   const status=await owner.evaluate(terminalHomeState);
   // Integer Node timestamps may tie; the browser clock must prove separate DOM reads.
   if(!completionSettlement.complete||completionSettlement.pendingRequests?.length!==0||completionSettlement.deadline>deadline||completionSettlement.faultEvents?.some(event=>event.error)||
    !sameOwner(confirmation)||!completeHomeRoot(confirmation.current,actor,original.id)||!status||status.failed||status.pending.length||
    confirmation.current.at<=first.current.at||confirmation.nativeDocument.before.startedAt<acquiredAt||
    confirmation.nativeDocument.dom.performanceStartedAt<=first.nativeDocument.dom.performanceFinishedAt||now()>deadline||
    Object.entries(first.current.roots.find(root=>root.visible).rows).some(([key,items])=>items.length&&!confirmation.current.roots.find(root=>root.visible).rows[key]?.length))return;
  }finally{await owner?.dispose();await Promise.all(roots.map(root=>root.dispose()));}
  const sampleStartedAt=now(),sample=await checkpoint(page,state,'home-complete');
  sample.homeCompletion={sourcePhase:previous.phase,lastObservationAt:lastObservation.at,...(viewsFailure?{viewsFailure}:{}),
   recoveryIndex:recovery?state.lifecycle.recoveries.indexOf(recovery):null,
   before:{snapshot:before.current,nativeDocument:before.nativeDocument},
   firstCompletion:{snapshot:first.current,nativeDocument:first.nativeDocument,acquiredAt},
   confirmation:{snapshot:confirmation.current,nativeDocument:confirmation.nativeDocument},
   settlement:settled,completionSettlement,deadline,sampleStartedAt,sampleFinishedAt:now()};
 }
 return{checkpoint,completeHome,samples};
}
async function sample(page,state,deps,{displacedDocumentRequests,nativeTimerScriptHash,nativeTimerPins,nativeReconnectPin,
 nativeListenerEvidence,nativeArtworkPin,nativeImageObserverPin,nativeLoginListenerSources,nativeDetailsListenerSources,nativeNotificationPin,detailsImageObservers,
 preview,holdVisiblePreview,hover,passiveDwell,preFinalRotation,settingsHome,generatedStartup,finalWork}){
 const {faults,creds:{UserId}}=state;
 // Use the same native document ownership proof as sequence settlement.
 const displacements=displacedDocumentRequests;
 let displaced=displacements();
 const initial=finalWork&&!finalWork.waited?{pending:pendingNativeRows(page,displaced),requestCount:page.requests.length,
  failed:page.failedRequests?.length??0}:null;
 if(!settingsHome&&!initial?.pending.count&&busy(page,faults,displaced))return{status:'unmatched',reason:'native work pending'};
 const {supported,session}=await deps.nativeSession(page);
 if(!supported)return{status:'unavailable',reason:'Chromium CDP unavailable'};
 let requestCount=page.requests.length;
 const before=await deps.read(page),document=deps.documentIdentity(before),userId=normalize(UserId);
 let view=await page.evaluate(resourceView,nativeTooltipSelector);
 if(!document||normalize(before.current?.userId)!==userId||document[2]!==view.url||document[3]!==view.timeOrigin)
  return{status:'unmatched',reason:'native document or actor not established'};
 const sameActorDocument=log=>same(deps.documentIdentity(log),document)&&normalize(log.current?.userId)===userId;
 if(initial&&(initial.pending.count||pendingRequests(page,displacements()).length)){
  finalWork.waited=true;
  const reason=await settleFinalNativeWork(page,faults,deps,initial,displacements,view,sameActorDocument);
  if(reason)return{status:'unmatched',reason,document,userId,view};
  displaced=displacements();
  requestCount=page.requests.length;
 }
 if(settingsHome){
  let prepareStartup=generatedStartup&&!generatedStartup.prepared?
   ()=>settleGeneratedStartup(page,state,deps,generatedStartup,document,sameActorDocument,displacements,settingsHome):undefined;
  if(!view.surfaces[0]?.some(([visible])=>visible)&&prepareStartup){
   const reason=await prepareStartup();
   if(reason)return{status:'unmatched',reason,document,userId,view};
   prepareStartup=undefined;
   view=await page.evaluate(resourceView,nativeTooltipSelector);
  }
  if(view.surfaces[0]?.some(([visible])=>visible)){
   // Settings completion can fall in the gap before Home's genre GETs start.
   const reason=await settleHomeGenres(page,deps,settingsHome,sameActorDocument,prepareStartup);
   if(reason)return{status:'unmatched',reason,document,userId,view};
   view=await page.evaluate(resourceView,nativeTooltipSelector);
   if(view.url!==document[2]||view.timeOrigin!==document[3])
    return{status:'unmatched',reason:'document changed after Home genre settlement',document,userId,view};
  }
  displaced=displacements();
  requestCount=page.requests.length;
  if(busy(page,faults,displaced))return{status:'unmatched',reason:'native work pending',document,userId,view};
 }
 if(view.nativeBackdropFades.length){
  const originalView=view,stableView={...view,nativeBackdropFades:[]};
  const now=deps.now??(()=>performance.now()),deadline=now()+nativeBackdropDrainMs;
  while(view.nativeBackdropFades.length&&now()<deadline){
   await deps.pause(Math.min(50,deadline-now()));
   const nextView=await page.evaluate(resourceView,nativeTooltipSelector),current=await deps.read(page);
   if(!sameActorDocument(current)||!same(stableView,{...nextView,nativeBackdropFades:[]})||
    nextView.nativeBackdropFades.some(id=>!originalView.nativeBackdropFades.includes(id)))
    return{status:'unmatched',reason:'document, actor, or view changed during native backdrop settlement',document,userId,view:originalView,afterView:nextView};
   view=nextView;
  }
  if(view.nativeBackdropFades.length)return{status:'unmatched',reason:'native backdrop transition pending',document,userId,view};
  displaced=displacements();
  requestCount=page.requests.length;
  if(busy(page,faults,displaced))return{status:'unmatched',reason:'native work pending',document,userId,view};
 }
 const reconnect=await settleNativeReconnect(page,deps,document,sameActorDocument,nativeTimerScriptHash,nativeReconnectPin);
 if(typeof reconnect==='string')return{status:'unmatched',reason:reconnect,document,userId,view};
 if(reconnect){
  const afterView=await page.evaluate(resourceView,nativeTooltipSelector);
  if(!same(view,afterView)||!sameActorDocument(await deps.read(page)))
   return{status:'unmatched',reason:'document, actor, or view changed after native reconnect',document,userId,view,afterView};
  requestCount=page.requests.length;
 }
 const now=deps.now??(()=>performance.now());
 // A pointer can stay over a card as Home mounts, even when the final action is Wait.
 // The pre-final pair can otherwise straddle the next Featured slide between samples.
 const watchesPreview=passiveDwell||preFinalRotation&&view.featuredRotation.length===1;
 const passivePreview=holdVisiblePreview&&watchesPreview&&view.surfaces[4]?.some(([visible])=>visible)?await holdVisiblePreview():null;
 const previewNode=preview||passivePreview;
 let readPreview=previewNode?()=>previewNode.evaluate(previewEntryState):null,beforePreviewDwell;
 const dwellPhase=hover||(view.surfaces[0]?.some(([visible])=>visible)?passiveDwell:null);
 if(dwellPhase&&!previewNode&&view.surfaces[4]?.length===0){
  dwellPhase.session=session;
  const dwell=await pendingPreviewHover(session,document,!!hover).catch(()=>undefined);
  const target=dwellPhase.settle?await dwell?.read():await dwell?.read().catch(()=>undefined);
  if(dwellPhase.settle&&dwell&&target?.value!=='pending'){
   const nextView=await page.evaluate(resourceView,nativeTooltipSelector),log=await deps.read(page);
   const mounted=target?.subtype==='node'&&target.objectId;
   if(!sameActorDocument(log)||!(mounted?sameViewWithPreview(view,nextView):same(view,nextView)))
    return{status:'unmatched',reason:'document, actor, view, or card changed during preview dwell',document,userId,view,afterView:nextView};
   if(mounted){
    beforePreviewDwell=view;view=nextView;readPreview=dwell.preview(mounted);
    displaced=displacements();
    requestCount=page.requests.length;
   }
  }
  if(target?.value==='pending'){
   if(!dwellPhase.settle)return{status:'unmatched',reason:'preview dwell pending',document,userId,view};
   const deadline=now()+previewDwellMs;
   while(now()<deadline){
    await deps.pause(Math.min(25,deadline-now()));
    let target=await dwell.read();
    const nextView=await page.evaluate(resourceView,nativeTooltipSelector),crossed=sameViewWithPreview(view,nextView);
    // The timer may mount between the owner and DOM reads. Confirm the same pinned job's node.
    if(target.value==='pending'&&crossed)target=await dwell.read();
    const log=await deps.read(page);
    const mounted=target.subtype==='node'&&target.objectId;
    if(!sameActorDocument(log)||!(mounted?crossed:target.value==='pending'&&same(view,nextView)))
     return{status:'unmatched',reason:'document, actor, view, or card changed during preview dwell',document,userId,view,afterView:nextView};
    if(mounted&&now()<=deadline){beforePreviewDwell=view;view=nextView;readPreview=dwell.preview(mounted);break;}
   }
   if(!readPreview)return{status:'unmatched',reason:'preview dwell pending',document,userId,view};
   displaced=displacements();
   requestCount=page.requests.length;
  }
 }
 const sameScope=(log,currentView)=>sameActorDocument(log)&&same(view,currentView);
 const entry=await readPreview?.();
 const previewChanged='document, actor, view, or preview changed during preview entrance';
 let enteredItem=(beforePreviewDwell||passivePreview)&&entry?.itemId,featuredAdvance,advancedView,featuredDeadline,beforeFeaturedAdvance;
 const rotationOwner=hover?.settle?hover:preFinalRotation;
 const armFeaturedAdvance=async()=>{
  if(!rotationOwner||!entry||view.featuredRotation.length!==1)return;
  rotationOwner.session=session;
  featuredAdvance=await pendingFeaturedAdvance(session,document,entry.itemId,view.featuredRotation[0]);
  if(featuredAdvance){
   advancedView={...view,featuredRotation:[featuredAdvance.expected]};
   featuredDeadline=now()+featuredAdvanceDrainMs;
  }
 };
 const matchesFeaturedAdvance=({status,view:observed})=>status==='advanced'?same(advancedView,observed):status==='pending'&&same(view,observed);
 if((beforePreviewDwell||passivePreview)&&!entry)return{status:'unmatched',reason:previewChanged,document,userId,view};
 const entering=entry?.entering&&entry.pending&&entry.animating;
 if(passivePreview&&!entering&&!previewEntered(entry))return{status:'unmatched',reason:'preview entrance pending',document,userId,view};
 if(entering){
  const waitStartedAt=now(),deadline=waitStartedAt+previewEntryDrainMs;
  // Featured can advance while this same preview is still entering.
  await armFeaturedAdvance();
  let current=entry,previous,lastPoll=null,residual;
  const poll=async startedAt=>{
   const [observed,scope,log]=await Promise.all([readPreview(),
    featuredAdvance?featuredAdvance.read():page.evaluate(resourceView,nativeTooltipSelector),deps.read(page)]);
   lastPoll={startedAt,finishedAt:now()};
   const currentView=featuredAdvance?scope.view:scope;
   const sameView=featuredAdvance?sameActorDocument(log)&&matchesFeaturedAdvance(scope):sameScope(log,currentView);
   return {observed,...(observed?.itemId!==entry.itemId||!sameView?
    {failure:{status:'unmatched',reason:previewChanged,document,userId,view,afterView:currentView}}:{})};
  };
  while(!previewEntered(current)){
   const remaining=deadline-now();
   if(remaining<=0)break;
   await deps.pause(Math.min(25,remaining));
   const startedAt=now();
   if(startedAt>deadline)break;
   const {observed,failure}=await poll(startedAt);
   if(failure)return failure;
   previous=current;current=observed;
  }
  const tail=previewAnimationTail(previous,current);
  if(tail!==undefined){
   // The entrance callback can retire just before the base CSS animation's last frame.
   const finishBy=now()+tail+2*previewFrameMs;
   await deps.pause(tail+previewFrameMs);
   const startedAt=now();
   if(startedAt<=finishBy){
    const {observed,failure}=await poll(startedAt);
    if(failure)return failure;
    residual={remainingMs:tail,state:observed};
    const native=observed.native;
    if(previewEntered(observed)&&native?.playState==='finished'&&native.startTime===current.native.startTime&&
       native.duration===previewEntryAnimationMs&&native.currentTime>=native.duration)current=observed;
   }
  }
  if(!previewEntered(current))return{status:'unmatched',reason:'preview entrance pending',document,userId,view,
   previewEntrance:{waitStartedAt,deadline,lastPoll,remainingMs:deadline-now(),state:current,...(residual?{residual}:{})}};
  enteredItem=entry.itemId;
  displaced=displacements();
  requestCount=page.requests.length;
 }
 // Mounting can start the preview artwork request while the same preview is still entering.
 if((beforePreviewDwell||entering)&&!featuredAdvance&&busy(page,faults,displaced))
  return{status:'unmatched',reason:'native work pending',document,userId,view};
 if(!featuredAdvance)await armFeaturedAdvance();
 if(featuredAdvance){
  let quietSince,settled=false;
  const changed='document, actor, view, card, or Featured rotation changed during settlement';
  while(now()<featuredDeadline){
   const featured=await featuredAdvance.read(),log=await deps.read(page);
   if(!sameActorDocument(log)||!matchesFeaturedAdvance(featured))
    return{status:'unmatched',reason:changed,document,userId,view,afterView:featured.view};
   const total=page.requests.length;
   displaced=displacements();
   if(featured.status==='advanced'&&!busy(page,faults,displaced)){
    if(quietSince===undefined||total!==requestCount)quietSince=now();
    if(now()-quietSince>=resourceQuietMs&&now()<=featuredDeadline){settled=true;break;}
   }else quietSince=undefined;
   requestCount=total;
   await deps.pause(Math.min(25,Math.max(0,featuredDeadline-now())));
  }
  if(!settled)return{status:'unmatched',reason:'Featured advance or native work pending',document,userId,view};
  beforeFeaturedAdvance=view.featuredRotation[0];
  view=advancedView;
  enteredItem=entry.itemId;
 }
 const details=new URL(view.url).hash.split('?')[0]==='#/details'&&view.surfaces[5]?.filter(row=>row[0]).length===1;
 const historySources=details?nativeDetailsListenerSources:view.nativeLogin?.some(row=>row.visible&&row.initialized)?nativeLoginListenerSources:undefined;
 const readListeners=async()=>{
  try{return await nativeListenerEvidence(document,nativeArtworkPin,nativeNotificationPin,historySources);}catch{return undefined;}
 };
 let firstListeners;
 if(nativeListenerEvidence){
  const now=deps.now??(()=>performance.now()),deadline=now()+nativeArtworkDrainMs;
  firstListeners=await readListeners();
  if(activeArtwork(firstListeners?.nativeArtwork)){
   while(activeArtwork(firstListeners?.nativeArtwork)&&now()<deadline){
    await deps.pause(Math.min(50,deadline-now()));
    const currentView=await page.evaluate(resourceView,nativeTooltipSelector),current=await deps.read(page);
    if(!sameScope(current,currentView))return{status:'unmatched',reason:'document, actor, or view changed during native artwork settlement',document,userId,view,afterView:currentView};
    firstListeners=await readListeners();
   }
   displaced=displacements();
   requestCount=page.requests.length;
  }
  if(!firstListeners?.nativeArtwork)return{status:'unavailable',reason:'native artwork callback authority unavailable',document,userId,view};
  if(activeArtwork(firstListeners.nativeArtwork))return{status:'unmatched',reason:'native artwork transition pending',document,userId,view,nativeArtwork:firstListeners.nativeArtwork};
  if(busy(page,faults,displaced))return{status:'unmatched',reason:'native work pending',document,userId,view};
 }
 const genreReady=async()=>{
  const genres=await settingsHome.read();
  return genres&&!genres.failed&&!genres.pending.length;
 };
 if(settingsHome?.read&&!await genreReady())
  return{status:'unmatched',reason:'Home genre owner or rows changed before sample',document,userId,view};
 const bracketStartedAt=(deps.epochNow??Date.now)();
 await session.send('HeapProfiler.collectGarbage');
 const first=await deps.snapshot(page);
 const firstFeaturedRotation=view.featuredRotation.length?(await page.evaluate(resourceView,nativeTooltipSelector)).featuredRotation:[];
 await deps.pause(resourceQuietMs);
 const second=await deps.snapshot(page),lastListeners=nativeListenerEvidence?await readListeners():undefined;
 const featuredAfter=await featuredAdvance?.read();
 const afterView=featuredAdvance?featuredAfter.view:await page.evaluate(resourceView,nativeTooltipSelector),after=await deps.read(page);
 if(!sameScope(after,afterView)||!same(firstFeaturedRotation,view.featuredRotation)||first.timeOrigin!==view.timeOrigin||second.timeOrigin!==view.timeOrigin)
  return{status:'unmatched',reason:'document, actor, or view changed during sample',document,userId,view,afterView};
 if(settingsHome?.read&&!await genreReady())
  return{status:'unmatched',reason:'Home genre owner or rows changed during sample',document,userId,view,afterView};
 if(featuredAdvance&&featuredAfter.status!=='advanced')
  return{status:'unmatched',reason:'Featured rotation or hovered card changed during sample',document,userId,view,afterView};
 if(enteredItem){
  const current=await readPreview();
  if(current?.itemId!==enteredItem||!previewEntered(current))
   return{status:'unmatched',reason:previewChanged,document,userId,view,afterView};
 }
 const firstCounts=counters(first),counts=counters(second);
 if(!validCounts(firstCounts)||!validCounts(counts))return{status:'unavailable',reason:'incomplete native resource counts',document,userId,view};
 const firstNativeArtwork=firstListeners?.nativeArtwork,nativeArtwork=lastListeners?.nativeArtwork;
 if(nativeListenerEvidence&&!nativeArtwork)return{status:'unavailable',reason:'native artwork callback authority unavailable',document,userId,view,firstCounts,counts,firstNativeArtwork};
 const artwork=nativeArtwork?{firstNativeArtwork,nativeArtwork}:undefined;
 if(nativeTimerScriptHash&&nativeReconnectPin&&[first,second].some(raw=>
  nativeTimeoutProof(raw,document,nativeTimerScriptHash,[nativeReconnectPin]).length))
  return{status:'unstable',reason:'native reconnect timer pending during sample',document,userId,view,firstCounts,counts,...artwork};
 if(activeArtwork(nativeArtwork))return{status:'unmatched',reason:'native artwork transition pending',document,userId,view,firstCounts,counts,...artwork};
 if(artwork&&!same(firstNativeArtwork,nativeArtwork))
  return{status:'unstable',reason:'native artwork ownership changed during sample',document,userId,view,firstCounts,counts,...artwork};
 const afterDisplaced=displacements(),retiredDocumentRequests=[...displaced.values()];
 if(!same(firstCounts,counts)||page.requests.length!==requestCount||busy(page,faults,afterDisplaced)||!same(retiredDocumentRequests,[...afterDisplaced.values()])){
  const interrupted={status:'unstable',reason:'resource counters or native work changed during sample',document,userId,view,firstCounts,counts,...artwork};
  const bracketFinishedAt=(deps.epochNow??Date.now)();
  if(finalWork&&!finalWork.waited&&same(firstCounts,counts)&&!busy(page,faults,afterDisplaced)&&
    same(retiredDocumentRequests,[...afterDisplaced.values()])){
   const stylesheet=completedStylesheet(page,requestCount,document,bracketStartedAt,bracketFinishedAt);
   if(stylesheet)finalWork.stylesheet={...stylesheet,bracketStartedAt,bracketFinishedAt,
    before:{...interrupted,forcedGC:true,...(firstFeaturedRotation.length?{firstFeaturedRotation}:{}),
     ...(retiredDocumentRequests.length?{retiredDocumentRequests}:{})}};
  }
  return interrupted;
 }
 let timeouts;
 if(nativeTimerScriptHash){
  const firstNativeTimeouts=nativeTimeoutProof(first,document,nativeTimerScriptHash,nativeTimerPins);
  const nativeTimeouts=nativeTimeoutProof(second,document,nativeTimerScriptHash,nativeTimerPins);
  timeouts={firstNativeTimeouts,nativeTimeouts};
  if(!same(firstNativeTimeouts,nativeTimeouts))return{status:'unstable',reason:'native timeout ownership changed during sample',document,userId,view,firstCounts,counts,...artwork,...timeouts};
 }
 const firstNativeNotifications=firstListeners?.nativeNotifications,nativeNotifications=lastListeners?.nativeNotifications;
 const notifications=firstNativeNotifications&&same(firstNativeNotifications,nativeNotifications)?{firstNativeNotifications,nativeNotifications}:undefined;
 let historyListeners;
 const historyField=details?'nativeDetailsListeners':'nativeLoginListeners';
 const firstHistory=firstListeners?.[historyField],lastHistory=lastListeners?.[historyField];
 if(firstHistory&&lastHistory){
  const firstField=details?'firstNativeDetailsListeners':'firstNativeLoginListeners';
  historyListeners={[firstField]:firstHistory,[historyField]:lastHistory};
  if(!same(firstHistory,lastHistory))return{status:'unstable',reason:'native listener ownership changed during sample',document,userId,view,firstCounts,counts,...artwork,...historyListeners};
 }
 let observers;
 const observesNativeImages=details?detailsImageObservers&&nativeDetailsListenerSources?.length:
  view.nativeLogin?.some(row=>row.visible&&row.initialized);
 if(nativeImageObserverPin&&observesNativeImages&&
    [first,second].every(raw=>Array.isArray(raw.nativeObserverCandidates))){
  const firstNativeImageObservers=nativeImageObserverProof(first,document,nativeTimerScriptHash,nativeImageObserverPin);
  const nativeImageObservers=nativeImageObserverProof(second,document,nativeTimerScriptHash,nativeImageObserverPin);
  observers={firstNativeImageObservers,nativeImageObservers};
  if(!same(firstNativeImageObservers,nativeImageObservers))return{status:'unstable',reason:'native image observer ownership changed during sample',document,userId,view,firstCounts,counts,...artwork,...observers};
 }
 return{status:'sampled',forcedGC:true,document,userId,view,firstCounts,counts,...artwork,...notifications,...timeouts,...observers,...historyListeners,
  ...(firstFeaturedRotation.length?{firstFeaturedRotation}:{}),...(beforeFeaturedAdvance?{beforeFeaturedAdvance}:{}),
  ...(beforePreviewDwell?{beforePreviewDwell}:{}),...(retiredDocumentRequests.length?{retiredDocumentRequests}:{})};
}
module.exports={settle,step,observeResources};
