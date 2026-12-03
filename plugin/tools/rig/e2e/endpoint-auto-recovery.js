/* B.4 selected endpoint recovery; real browser, independent Native oracle. */
'use strict';
const lifecycle=require('./lifecycle'),rows=require('./j08-rows'),lazy=require('./lazy-settlement'),crypto=require('node:crypto'),{performance}=require('node:perf_hooks');
const norm=x=>String(x||'').replace(/-/g,'').toLowerCase(),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),assert=(ok,message)=>{if(!ok)throw Error(message);};
function operation(value){const u=new URL(value,'http://fixture');for(const k of [...u.searchParams.keys()])if(/^(api_?key|token|access_token)$/i.test(k))u.searchParams.set(k,'REDACTED');u.searchParams.sort();return u.pathname+u.search;}
const defaults={lifecycle,rows,lazy,clock:()=>performance.now(),wall:()=>Date.now(),wait:ms=>new Promise(resolve=>setTimeout(resolve,ms))};
function track(page,bodyMatch=()=>false){
 const inFlight=new Map(),entries=[],duplicates=[],navigations=[],bodyTasks=[];const key=r=>{const u=new URL(r.url());if(r.method()!=='GET'||!/(?:\/Items(?:\/|$)|\/UserViews(?:\/|$)|\/Users\/[^/]+\/Views(?:\/|$)|\/Velvetfin\/Settings$)/i.test(u.pathname))return null;for(const k of [...u.searchParams.keys()])if(/^(api_?key|token|access_token)$/i.test(k))u.searchParams.set(k,'REDACTED');return r.method()+' '+u.href;};
 const start=r=>{const k=key(r);if(!k)return;const entry={key:k,operation:operation(r.url()),guid:r._guid||null,startedAt:Date.now()};const earlier=[...inFlight.values()].filter(x=>x.key===k);if(earlier.length)duplicates.push({key:k,earlier:earlier.map(x=>x.guid),later:entry.guid,at:entry.startedAt});inFlight.set(r,entry);entries.push(entry);};
 const response=res=>{const entry=inFlight.get(res.request());if(!entry)return;entry.status=res.status();entry.responseGuid=res._guid||null;if(!bodyMatch(res.url()))return;const task=res.body().then(buf=>{entry.bodyBytes=buf.length;entry.bodyBase64=buf.toString('base64');entry.bodySha256=crypto.createHash('sha256').update(buf).digest('hex');try{JSON.parse(buf.toString('utf8'));entry.bodyValid=true;}catch{entry.bodyValid=false;}entry.bodyCompletedAt=Date.now();},error=>{entry.bodyError=String(error);});bodyTasks.push(task);};
 const end=(r,terminal)=>{const e=inFlight.get(r);if(!e)return;e.finishedAt=Date.now();e.terminal=terminal;e.nativeRequestId=page.requestRecords.get(r)?.nativeRequestId||null;inFlight.delete(r);};const finished=r=>end(r,'finished'),failed=r=>end(r,'failed'),navigated=frame=>{if(!frame.parentFrame())navigations.push({at:Date.now(),url:frame.url().split('?')[0]});};for(const [event,fn] of [['request',start],['response',response],['requestfinished',finished],['requestfailed',failed],['framenavigated',navigated]])page.raw.on(event,fn);
 return{entries,duplicates,navigations,bodyTasks,stop(){for(const [event,fn] of [['request',start],['response',response],['requestfinished',finished],['requestfailed',failed],['framenavigated',navigated]])page.raw.off(event,fn);}};
}
function selectFault(faults,entries,ruleId){const matches=entries.filter(entry=>entry.status===503&&entry.guid&&entry.responseGuid&&entry.terminal==='finished'&&entry.bodyValid===true&&entry.bodySha256&&entry.bodyCompletedAt&&faults.some(fault=>fault.ruleId===ruleId&&fault.injected&&fault.status===503&&operation(fault.path)===entry.operation&&fault.responseSha256===entry.bodySha256&&fault.at>=entry.startedAt-2000&&fault.at<=entry.finishedAt));assert(matches.length,'no exact completed faulted browser operation with body evidence');const first=matches[0];assert(matches.filter(x=>x.guid===first.guid).length===1,'ambiguous faulted browser request');return{operation:first.operation,requestGuid:first.guid,responseGuid:first.responseGuid,bodySha256:first.bodySha256,ruleId};}
function retryProof(entries,selected,clearedAt){const matches=entries.filter(e=>e.startedAt>=clearedAt&&e.operation===selected.operation&&e.status===200);return matches.length===1&&matches[0].guid&&matches[0].guid!==selected.requestGuid&&matches[0].responseGuid&&matches[0].terminal==='finished'&&matches[0].bodyValid===true&&matches[0].bodyBytes>0&&matches[0].bodySha256&&matches[0].bodyCompletedAt?matches[0]:null;}
function viewsSource(entry,{requests,native,bodies,identity},faultRule){
 const [frame,loader,documentUrl]=identity,document=new URL(documentUrl);
 const path=decodeURIComponent(document.pathname);
 const web=path.slice(0,path.lastIndexOf('/web/')+5);
 if(!web.endsWith('/web/'))return null;
 const sourcePath=value=>{
  try{const u=new URL(value);return u.origin===document.origin&&!u.username&&!u.password?decodeURIComponent(u.pathname):null;}
  catch{return null;}
 };
 const requestId=entry.nativeRequestId;
 if(!requestId||!entry.guid||!entry.responseGuid)return null;
 const one=(rows,key,value)=>{const found=rows.filter(row=>row[key]===value);return found.length===1?found[0]:null;};
 const ledger=one(requests,'requestGuid',entry.guid),protocol=one(native,'requestId',requestId),body=one(bodies,'requestId',requestId);
 if(!ledger||!protocol||!body||ledger.nativeRequestId!==requestId||ledger.status!==entry.status||body.status!==entry.status)return null;
 const joinedUrl=operation(ledger.url),provenance=body.nativeBody;
 if(![ledger,protocol,body].every(row=>row.method==='GET'&&sourcePath(row.url)&&operation(row.url)===joinedUrl)||
  joinedUrl!==entry.operation||ledger.url!==protocol.url||ledger.url!==body.url||
  protocol.frameId!==frame||body.frameId!==frame||protocol.loaderId!==loader||body.loaderId!==loader||
  body.requestTimestamp!==protocol.requestTimestamp||!same(body.initiator,protocol.initiator)||
  body.bodyError||provenance?.complete!==true||provenance.noRefetch!==true||provenance.durableMessages!==true||
  provenance.requestId!==requestId||provenance.loaderId!==loader||provenance.requestLoaderId!==loader||provenance.requestFrameId!==frame||provenance.responseFrameId!==frame||
  provenance.playwrightRequestGuid!==entry.guid||provenance.playwrightResponseGuid!==entry.responseGuid||
  body.sha256!==entry.bodySha256||entry.status===503&&(body.faultId!==String(faultRule)||body.headers?.['x-velvetfin-test-fault']!==body.faultId))return null;
 const frames=protocol.initiator?.stack?.callFrames;
 if(protocol.initiator?.type!=='script'||!Array.isArray(frames))return null;
 const paths=new Set(frames.map(f=>sourcePath(f.url)));
 const velvetfin=web+'velvetfin/velvetfin.js',apiClient=paths.has(web+'node_modules.jellyfin-apiclient.bundle.js');
 const jellyfin=paths.has(web+'node_modules.axios.bundle.js')&&paths.has(web+'node_modules.@jellyfin.sdk.bundle.js');
 if(body.type==='Fetch'&&ledger.type==='fetch'&&apiClient&&!jellyfin&&
  frames.some(f=>f.functionName==='getJSON'&&sourcePath(f.url)===velvetfin))return 'velvetfin';
 if(body.type==='XHR'&&ledger.type==='xhr'&&!paths.has(velvetfin)&&!apiClient&&jellyfin)return 'jellyfin';
 return null;
}

function exactViewsEntries(entries,{requests},route,status,start=0,end=Infinity){
 const ledger=requests.filter(r=>r.method==='GET'&&r.status===status&&r.at>=start&&r.at<=end&&
  operation(r.url)===route);
 const tracked=entries.filter(e=>e.status===status&&e.operation===route&&e.startedAt>=start&&e.startedAt<=end);
 const guids=new Set(ledger.map(row=>row.requestGuid));
 return tracked.length===ledger.length&&guids.size===ledger.length&&new Set(tracked.map(e=>e.guid)).size===tracked.length&&
  tracked.every(e=>guids.has(e.guid))?tracked:null;
}

function viewsFaults(faults,route,ruleId,start,end){
 return faults.filter(f=>f.ruleId===ruleId&&f.method==='GET'&&f.injected===true&&f.status===503&&operation(f.path)===route&&
  f.at>=start&&f.at<=end);
}

function selectViewsFault(faults,entries,ruleId,scope,armedAt,clearedAt=Infinity){
 const routes=[...new Set(entries.filter(e=>e.startedAt>=armedAt&&e.startedAt<=clearedAt&&e.status===503&&(/\/UserViews$|\/Users\/[^/]+\/Views$/).test(new URL(e.operation,'http://fixture').pathname)).map(e=>e.operation))];
 assert(routes.length===1,'Expected one exact faulted Views operation');
 const plugin=[],eventIds=new Set();
 for(const route of routes){
  const candidates=exactViewsEntries(entries,scope,route,503,armedAt,clearedAt),events=viewsFaults(faults,route,ruleId,armedAt,clearedAt);
  assert(candidates?.length,'Views fault requests lack exact native coverage');
  let jellyfin=0;
  for(const entry of candidates){
   const source=viewsSource(entry,scope,ruleId),matched=events.filter(event=>event.responseSha256===entry.bodySha256&&event.at>=entry.startedAt&&event.at<=entry.finishedAt);
   assert(source&&matched.length===1&&matched[0].id!=null&&entry.terminal==='finished'&&entry.bodyValid===true&&entry.bodyCompletedAt&&entry.bodyCompletedAt<=clearedAt,
    'Views original fault is ambiguous or incomplete');
   assert(!eventIds.has(matched[0].id),'Views original proxy event was reused');
   eventIds.add(matched[0].id);
   if(source==='velvetfin')plugin.push({entry,event:matched[0]});
   else assert(++jellyfin===1,'duplicate native Jellyfin Views fault');
  }
  assert(events.length===candidates.length,'Views original proxy event is unbound');
 }
 assert(plugin.length===1,'Expected one uniquely sourced Velvetfin Views fault');
 const {entry,event}=plugin[0];
 return {operation:entry.operation,requestGuid:entry.guid,responseGuid:entry.responseGuid,bodySha256:entry.bodySha256,ruleId,viewsFaultId:event.id};
}

function hasCompletedViewsFault(faults,entries,scope,ruleId,armedAt){
 const completed=entries.filter(entry=>entry.startedAt>=armedAt&&entry.status===503&&entry.terminal==='finished'&&entry.bodyValid===true&&Number.isFinite(entry.bodyCompletedAt));
 if(completed.length!==faults.length)return false;
 const sources=completed.map(entry=>viewsSource(entry,scope,ruleId));
 return sources.every(Boolean)&&sources.includes('velvetfin');
}

function viewsRetry(entries,selected,clearedAt,scope){
 const candidates=exactViewsEntries(entries,scope,selected.operation,200,clearedAt);
 if(!candidates?.length)return null;
 const sources=candidates.map(e=>viewsSource(e,scope));
 if(sources.includes(null)||sources.filter(source=>source==='jellyfin').length>1)return null;
 return retryProof(candidates.filter((_,i)=>sources[i]==='velvetfin'),selected,clearedAt);
}

const group=key=>key.startsWith('genre:')?'genres':key.startsWith('decade:')?'decades':key.startsWith('svc-')?'services':key;
function heroVisible(hero,viewport){const b=hero?.bounds,s=hero?.style;return !!(b&&viewport&&s&&[b.left,b.right,b.top,b.bottom,b.width,b.height,viewport.width,viewport.height,s.opacity].every(Number.isFinite)&&b.width>0&&b.height>0&&viewport.width>0&&viewport.height>0&&Math.abs(b.right-b.left-b.width)<1&&Math.abs(b.bottom-b.top-b.height)<1&&b.right>0&&b.bottom>0&&b.left<viewport.width&&b.top<viewport.height&&s.display!=='none'&&s.visibility==='visible'&&s.opacity>0&&!s.hidden&&Array.isArray(s.ancestors)&&s.ancestors.every(x=>x.display!=='none'&&x.visibility==='visible'&&Number.isFinite(x.opacity)&&x.opacity>0));}
function viewportErrors(state,expected,oracle,allowedIds,off=[]){const errors=[],allowed=new Set(allowedIds.map(norm)),visible=state.visible||[],hero=state.hero;if(!expected.length)errors.push('healthy viewport empty');if(!hero?.id||!hero.title||!allowed.has(norm(hero.id))||!heroVisible(hero,state.viewport))errors.push('hero content missing or unauthorized');if(new Set(visible.map(x=>x.key)).size!==visible.length||visible.some(x=>!oracle.rows[x.key]||!oracle.order.includes(group(x.key))||off.includes(group(x.key))))errors.push('unexpected or duplicate visible row');for(const key of new Set([...expected,...visible.map(x=>x.key)])){const matches=visible.filter(x=>x.key===key),spec=oracle.rows[key];if(matches.length!==1||!spec){errors.push('visible expected row missing or duplicate: '+key);continue;}const row=matches[0],ids=row.ids.map(norm),pool=new Set(spec.pool.map(norm));if(spec.serviceContainer){const groups=oracle.services?.groups||[];const controls=row.service?.controls||[],panel=row.service?.panel,opened=controls.filter(x=>x.expanded==='true');if(row.service?.style!==oracle.services?.style||!same(controls.map(x=>x.name),groups.map(x=>x.name))||new Set(controls.map(x=>x.name)).size!==groups.length||new Set(ids).size!==ids.length||ids.some(id=>!pool.has(id)||!allowed.has(id)))errors.push('visible service controls or cards differ');if(opened.length>1||(!opened.length&&(ids.length||panel&&!panel.hidden))||(opened.length===1&&(!panel||panel.hidden||opened[0].controls!==panel.id||opened[0].name!==panel.name||!same(ids,panel.ids.map(norm))||ids.some(id=>!new Set(groups[controls.indexOf(opened[0])].items.map(norm)).has(id)))))errors.push('visible service panel linkage differs');continue;}if(ids.length!==spec.count||new Set(ids).size!==ids.length||ids.some(id=>!pool.has(id)||!allowed.has(id)))errors.push('visible row cardinality or authorization differs: '+key);if(spec.ids&&!same(ids,spec.ids.map(norm)))errors.push('visible row order differs: '+key);if(spec.ranks){let last=-1;for(const id of ids){const rank=spec.ranks[id];if(rank===undefined||rank<last)errors.push('visible row rank differs: '+key);last=rank;}const selected=new Set(ids);if(Object.entries(spec.ranks).some(([id,rank])=>rank<last&&!selected.has(norm(id))))errors.push('visible row omitted higher ranked item: '+key);}}return errors;}
function serviceErrors(snapshot,oracle,off){const s=oracle.services;if(!s||!['bar','tiles'].includes(s.style)||off.includes('services')||!oracle.order.includes('services')||!s.groups.length)return [];const found=snapshot.rows.filter(r=>r.key==='services');if(found.length!==1)return ['service container missing or duplicate'];const view=found[0].service;if(!view||view.style!==s.style||view.controls.length!==s.groups.length)return ['service style or controls differ'];const names=view.controls.map(x=>x.name);if(new Set(names).size!==names.length||!names.every((name,i)=>name===s.groups[i].name))return ['service groups differ'];const opened=view.controls.filter(x=>x.expanded==='true');if(opened.length!==1||!view.panel||view.panel.hidden||opened[0].controls!==view.panel.id||view.panel.name!==opened[0].name)return ['service panel linkage differs'];const group=s.groups[names.indexOf(opened[0].name)],ids=view.panel.ids.map(norm),pool=new Set(group.items.map(norm));if(new Set(ids).size!==ids.length||ids.some(id=>!pool.has(id)))return ['service panel contains foreign items'];return [];}
async function browserState(page){return page.evaluate(()=>({uid:window.ApiClient?.getCurrentUserId?.()||null,timeOrigin:performance.timeOrigin,now:performance.now(),at:Date.now(),rejections:window.__endpointRejections||[],viewport:{width:innerWidth,height:innerHeight},hero:(()=>{const slide=document.querySelector('#indexPage:not(.hide) .mqh-root .mqh-slide.is-active[data-id]');const b=slide?.getBoundingClientRect(),st=slide&&getComputedStyle(slide);return slide?{bounds:{left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height},style:{display:st.display,visibility:st.visibility,opacity:Number(st.opacity),hidden:!!slide.closest('[hidden],.hide'),ancestors:(()=>{const a=[];for(let n=slide.parentElement;n;n=n.parentElement){const c=getComputedStyle(n);a.push({display:c.display,visibility:c.visibility,opacity:Number(c.opacity)});}return a;})()},id:slide.dataset.id,title:slide.querySelector('.mqh-title-text')?.textContent?.trim()||slide.querySelector('.mqh-title-logo')?.getAttribute('alt')?.trim()||''}:null;})(),visible:[...document.querySelectorAll('#indexPage:not(.hide) .mqh-root .mqh-row[data-row]')].filter(row=>{const b=row.getBoundingClientRect();const st=getComputedStyle(row);return b.width>0&&b.height>0&&b.bottom>0&&b.top<innerHeight&&st.display!=='none'&&st.visibility!=='hidden'&&!row.closest('[hidden],.hide')&&!row.classList.contains('mqh-skel')&&!row.classList.contains('mqh-load-error');}).map(row=>({key:row.dataset.row,ids:[...row.querySelectorAll('.mqh-card[data-id]')].map(x=>x.dataset.id),...(row.dataset.row==='services'?{service:{style:row.classList.contains('mqh-services--bar')?'bar':row.classList.contains('mqh-services--tiles')?'tiles':null,controls:[...row.querySelectorAll('.mqh-chip,.mqh-svc-tile')].map(x=>({name:x.classList.contains('mqh-chip')?(x.firstChild?.textContent||'').trim():(x.querySelector('.mqh-svc-name')?.textContent||'').trim(),expanded:x.getAttribute('aria-expanded'),controls:x.getAttribute('aria-controls')})),panel:(()=>{const panel=row.querySelector('.mqh-svc-panel');return panel?{id:panel.id,hidden:panel.hidden||getComputedStyle(panel).display==='none'||getComputedStyle(panel).visibility==='hidden',name:panel.querySelector('.mqh-svc-panel-head strong')?.textContent?.trim()||'',ids:[...panel.querySelectorAll('.mqh-card[data-id]')].map(x=>x.dataset.id)}:null;})()}}:{})}))}));}
async function prepare({page,base,auth,apiGet,retain,prefs,otherPrefs,config,authorizedIds},deps=defaults){const read=(who,route,phase)=>retain?retain(who,route,phase):apiGet(base,who,route);const {rows,lazy,wall}=deps,settings=await read(auth,'/Velvetfin/Settings','baseline-settings'),nowMs=wall(),oracle=await rows.readOracle({get:route=>read(auth,route,'baseline-oracle'),userId:auth.UserId,settings,config,prefs,requireComplete:true,nowMs}),off=(prefs.CustomPrefs.rowsOff||'').split(',').filter(Boolean);assert(!oracle.unresolved.length,'baseline oracle unresolved');const trace=[];await lazy.settle(page,{userId:auth.UserId,readPrefs:()=>read(auth,`/DisplayPreferences/velvetfin?userId=${auth.UserId}&client=velvetfin`,'baseline-settlement'),expectedPrefs:prefs,trace,phase:'503 healthy baseline'});const snapshot=await rows.snapshot(page),rowErrors=rows.validateRows(snapshot,oracle,off);await (deps.resetViewport||async function(){await page.evaluate(()=>{window.scrollTo(0,0);const node=document.querySelector('#indexPage');if(node)node.scrollTop=0;});})();const document=await (deps.lifecycle||lifecycle).read(page),captureStartedAt=wall(),viewport=await (deps.browserState||browserState)(page),captureFinishedAt=wall(),expectedVisible=viewport.visible.map(row=>row.key),viewErrors=viewportErrors(viewport,expectedVisible,oracle,authorizedIds,off);assert(!rowErrors.length&&!viewErrors.length&&snapshot.rows.some(row=>row.ids.length),'baseline rows or viewport invalid: '+viewErrors.join('; '));return{prefs,otherPrefs,settings,config,off,authorizedIds,baseline:{at:wall(),document,captureStartedAt,captureFinishedAt,nowMs,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,snapshot,trace,oracle,settings,config,prefs,otherPrefs,viewport,expectedVisible}};}
async function recover({page,base,auth,other,apiGet,retain,prepared,clear,selected,views,record},deps=defaults){
 const read=(who,route,phase)=>retain?retain(who,route,phase):apiGet(base,who,route);
 const {lifecycle,rows,lazy,clock,wall,wait}=deps,before=await lifecycle.read(page),identity=lifecycle.documentIdentity(before),prior=before.current?.roots||[];
 record.before=before;assert(identity&&prior.length<=1&&norm(before.current.userId)===norm(auth.UserId)&&prior.every(r=>!r.owner||norm(r.owner)===norm(auth.UserId)),'faulted document or actor differs');
 const prefRoute=id=>`/DisplayPreferences/velvetfin?userId=${id}&client=velvetfin`;
 const readCurrent=()=>read(auth,prefRoute(auth.UserId),'during-current');
 const readOther=()=>read(other,prefRoute(other.UserId),'during-other');
 const [current,otherCurrent]=views?await Promise.all([readCurrent(),readOther()]):[await readCurrent(),await readOther()];
 record.duringPreferences={current,other:otherCurrent};
 assert(same(record.duringPreferences.current,prepared.prefs)&&same(record.duringPreferences.other,prepared.otherPrefs),'fault changed account preferences');
 record.browserStartCaptureStartedAt=wall();
 const browserStart=await (deps.browserState||browserState)(page);
 record.browserStartCaptureFinishedAt=wall();
 if(views)await views.beforeClear(identity);
 const watcher=deps.track?deps.track(page):track(page,url=>operation(url)===selected.operation);
 const start=clock(),cutoff=wall();
 let automatic,after,retry;
 try{
  if(views){
   // Capture stays live until this same turn closes the injected interval.
   selected=selectViewsFault(views.events(),views.faultEntries,views.ruleId,views.scope(identity),views.armedAt,cutoff);
   record.faultedOperation=selected;
  }
  clear();
  record.faultClearedAt=cutoff;
  record.browserStart=browserStart;
  record.nodeStart=start;
 while(clock()-start<=10000){after=await lifecycle.read(page);const captureStartedAt=wall(),bs=await (deps.browserState||browserState)(page),captureFinishedAt=wall(),root=after.current?.roots?.find(r=>r.visible),found=views?viewsRetry(watcher.entries,selected,record.faultClearedAt,views.scope(identity)):retryProof(watcher.entries,selected,record.faultClearedAt),viewErrors=viewportErrors(bs,prepared.baseline.expectedVisible,prepared.baseline.oracle,prepared.authorizedIds,prepared.off);const observedIdentity=lifecycle.documentIdentity(after),sameDocument=same(observedIdentity,identity),lifecycleActorMatches=norm(after.current?.userId)===norm(auth.UserId),browserActorMatches=norm(bs.uid)===norm(auth.UserId),rootCount=after.current?.roots?.length??null;
   if(!sameDocument||!lifecycleActorMatches||!browserActorMatches||rootCount===null||rootCount>1){
    const proof=after.nativeDocument;
    record.failedInvariant={document:sameDocument?'same':observedIdentity?'changed':'unavailable',lifecycleActorMatches,browserActorMatches,rootCount,
     nativeDocumentSupported:proof?.supported??null,nativeDocumentErrorCount:proof?.errors?.length??0,
     nativeDocumentFailureReason:proof?.failureReason??null,
     ...(proof?.clockFailure?{nativeDocumentClockFailure:proof.clockFailure}:{})};
    throw Error('document, actor or roots changed: '+JSON.stringify(record.failedInvariant));
   }
   if(found&&root&&norm(root.owner)===norm(auth.UserId)&&root.hero===1&&!root.errorRows&&!viewErrors.length){const nodeAt=clock();automatic={captureStartedAt,captureFinishedAt,nodeAt,nodeElapsedMs:nodeAt-start,browserElapsedMs:bs.now-browserStart.now,browser:bs,at:wall(),expectedVisible:prepared.baseline.expectedVisible,viewportErrors:viewErrors,document:after};retry=found;break;}await wait(100);}
 assert(automatic&&automatic.nodeElapsedMs<=10000&&automatic.browserElapsedMs>=0&&automatic.browserElapsedMs<=10000&&automatic.browser.timeOrigin===browserStart.timeOrigin,'automatic recovery exceeded 10 seconds or failed');record.automatic=automatic;record.retry=retry;
 const trace=[],lazyStarted=clock();await lazy.settle(page,{userId:auth.UserId,readPrefs:()=>read(auth,prefRoute(auth.UserId),'recovery-settlement'),expectedPrefs:prepared.prefs,trace,phase:'post-recovery lazy validation',timeout:30000});const nowMs=wall(),settings=await read(auth,'/Velvetfin/Settings','recovery-settings'),oracle=await rows.readOracle({get:route=>read(auth,route,'recovery-oracle'),userId:auth.UserId,settings,config:prepared.config,prefs:prepared.prefs,requireComplete:true,nowMs});assert(!oracle.unresolved.length,'recovery oracle unresolved');let captured;await rows.verify(page,oracle,prepared.off,{userId:auth.UserId,readPrefs:()=>read(auth,prefRoute(auth.UserId),'recovery-settlement'),expectedPrefs:prepared.prefs,trace,phase:'post-recovery oracle validation',onSnapshot:x=>captured=x.actual});const snapshot=await rows.snapshot(page),service=serviceErrors(snapshot,oracle,prepared.off);after=await lifecycle.read(page);const bs=await (deps.browserState||browserState)(page),currentPrefs=await read(auth,prefRoute(auth.UserId),'after-current'),otherPrefs=await read(other,prefRoute(other.UserId),'after-other');record.after=after;record.lazyValidation={startedAtElapsedMs:lazyStarted-start,completedAtElapsedMs:clock()-start,trace,snapshot,captured,oracle,serviceErrors:service,nowMs,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone};record.afterPreferences={current:currentPrefs,other:otherPrefs};record.browserEnd=bs;record.requests=watcher.entries;record.duplicates=watcher.duplicates;record.navigations=watcher.navigations;assert(same(lifecycle.documentIdentity(after),identity)&&bs.timeOrigin===browserStart.timeOrigin&&norm(after.current?.userId)===norm(auth.UserId)&&norm(bs.uid)===norm(auth.UserId)&&after.current.roots.length===1&&norm(after.current.roots[0].owner)===norm(auth.UserId),'post-recovery document, actor or root differs');assert(!(after.snapshots||[]).filter(x=>x.at>=before.current.at).some(x=>x.roots.length>1||x.userId&&norm(x.userId)!==norm(auth.UserId)||x.roots.some(r=>r.owner&&norm(r.owner)!==norm(auth.UserId))),'transient duplicate root or stale actor');assert(!service.length&&!watcher.duplicates.length&&!watcher.navigations.length&&!bs.rejections.length,'service, duplicate requests, navigation or rejection');assert(same(currentPrefs,prepared.prefs)&&same(otherPrefs,prepared.otherPrefs),'account preferences changed');
 }finally{watcher.stop();record.requests=watcher.entries;record.duplicates=watcher.duplicates;record.navigations=watcher.navigations;}}
module.exports={prepare,recover,track,selectFault,retryProof,hasCompletedViewsFault,selectViewsFault,viewsRetry,serviceErrors,viewportErrors};
