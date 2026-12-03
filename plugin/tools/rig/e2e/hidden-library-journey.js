/* J11: actual server-owned library membership and browser-visible surfaces. */
'use strict';
const {sleep}=require('./playwright');
const {credentials,apiGet}=require('./run');
const {isDeepStrictEqual}=require('node:util');
const assert=(value,message)=>{if(!value)throw Error(message);};
const norm=value=>String(value||'').replace(/-/g,'').toLowerCase();
const guid='7ec9b8b8-51c5-4462-bad0-63ba142c905e';
async function call(base,token,method,route,body){
 const response=await fetch(new URL(route.replace(/^\//,''),base.endsWith('/')?base:base+'/'),{method,headers:{'Content-Type':'application/json',Authorization:`MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="j11-control", Version="1.0"${token?`, Token="${token}"`:''}`},body:body===undefined?undefined:JSON.stringify(body)});
 const text=await response.text();assert(response.ok,`J11 control ${method} ${route}: ${response.status}`);return text?JSON.parse(text):null;
}
async function inventory(base,user){
 const views=(await apiGet(base,user,`/Users/${user.UserId}/Views`)).Items;
 const libraries=[];
 for(const view of views){
  const result=await apiGet(base,user,`/Items?userId=${user.UserId}&ParentId=${view.Id}&Recursive=true&EnableTotalRecordCount=true&Limit=150000`);
  assert(Array.isArray(result.Items)&&Number.isInteger(result.TotalRecordCount)&&result.Items.length===result.TotalRecordCount,'J11 library enumeration incomplete: '+view.Id);
  libraries.push({id:view.Id,name:view.Name,type:view.CollectionType||null,items:result.Items.map(item=>({id:item.Id,name:item.Name,type:item.Type}))});
 }
 return libraries;
}
function membership(libraries,hidden){
 const ids=new Set(hidden.map(norm)),visible=new Set(),excluded=new Set();
 for(const lib of libraries)for(const item of lib.items)(ids.has(norm(lib.id))?excluded:visible).add(norm(item.id));
 for(const id of visible)excluded.delete(id);
 return{hidden:[...ids],forbidden:[...excluded],allowed:[...visible]};
}
function validateObservations(rows,oracle,label){
 const hidden=new Set(oracle.forbidden),allowed=new Set(oracle.allowed);
 for(const row of rows){const id=norm(row.id);assert(id&&allowed.has(id)&&!hidden.has(id),label+': hidden or unauthorized media appeared '+JSON.stringify(row));}
}
function validatePersonal(prefs,expected){
 const ids=(prefs?.CustomPrefs?.libsHidden||'').split(',').filter(Boolean).map(norm).sort();
 assert(prefs?.CustomPrefs?.libsCustom==='1'&&JSON.stringify(ids)===JSON.stringify(expected.map(norm).sort()),'J11 personal selection readback differs');
}
async function home(page,base,{fresh=false,phaseOrigin=null,context}={}){
 await page.navigate(new URL('web/#/home',base).href);
 const requestStart=page.requests.length;if(fresh)await page.reload();
 await page.waitFor(()=>{const page=document.querySelector('#indexPage:not(.hide)');const root=page?.querySelector('.mqh-root');const rect=root?.getBoundingClientRect();return !!root&&!!rect&&rect.width>0&&getComputedStyle(root).display!=='none';},{timeout:45000});
 await require('./lazy-settlement').settle(page,{userId:context.userId,readPrefs:context.readPrefs,expectedPrefs:context.expectedPrefs,trace:context.trace,phase:context.label+' home'});
 const state=await page.raw.evaluate(currentHomeState);assert(state.activeRoots===1&&state.skeletons===0,'J11 current home is hidden, duplicated, or unsettled: '+JSON.stringify(state));
 if(!fresh){assert(state.timeOrigin===phaseOrigin,'J11 feed return changed the phase document');return state;}
 const deadline=Date.now()+15000;let reads;
 do{reads=page.requests.slice(requestStart).filter(row=>row.method==='GET'&&row.status===200&&(/\/Velvetfin\/Settings(?:\?|$)/i.test(row.url)||/\/DisplayPreferences\/velvetfin(?:\?|$)/i.test(row.url)));if(reads.some(row=>/\/Velvetfin\/Settings/i.test(row.url))&&reads.some(row=>/\/DisplayPreferences\/velvetfin/i.test(row.url)))break;await sleep(100);}while(Date.now()<deadline);
 assert(reads.some(row=>/\/Velvetfin\/Settings/i.test(row.url))&&reads.some(row=>/\/DisplayPreferences\/velvetfin/i.test(row.url)),'J11 fresh document did not read current settings and preferences');
 return{...state,reads:reads.map(row=>({url:row.url,status:row.status,at:row.at}))};
}
function currentHomeState(){
 const visible=node=>{const rect=node.getBoundingClientRect(),style=getComputedStyle(node);return rect.width>0&&rect.height>0&&style.display!=='none'&&style.visibility!=='hidden'&&!node.closest('.hide,[hidden]');};
 const roots=Array.from(document.querySelectorAll('#indexPage:not(.hide) .mqh-root')).filter(visible);
 return{activeRoots:roots.length,skeletons:roots.reduce((sum,root)=>sum+root.querySelectorAll('.mqh-skel').length,0),timeOrigin:performance.timeOrigin};
}
async function inspect(page,oracle,label){
 const result=await page.evaluate(()=>{
  const nodes=Array.from(document.querySelectorAll('#indexPage:not(.hide) .mqh-root [data-id],#indexPage:not(.hide) .mqh-browse [data-id],.mqh-pop [data-id]')).filter(node=>!node.closest('.mqh-row[data-row="libraries"]'));
  return nodes.map(node=>({id:node.dataset.id,surface:node.closest('.mqh-pop')?'hover':node.closest('.mqh-browse')?'feed':node.closest('.mqh-slide')?'hero':'row'})).filter(row=>row.id);
 });
 validateObservations(result,oracle,label);
 return result;
}
async function trackedScroll(page,locator,{trace,label,action,selector,remaining}){
 const entry={at:Date.now(),phase:label,action,selector};trace.push(entry);
 try{entry.origin=await page.evaluate(()=>({url:location.href,timeOrigin:performance.timeOrigin,userId:window.ApiClient?.getCurrentUserId?.()||null,roots:document.querySelectorAll('.mqh-root').length,activeRoots:document.querySelectorAll('#indexPage:not(.hide) .mqh-root').length}));entry.target=await locator.evaluate(node=>({id:node.getAttribute('data-id'),label:node.getAttribute('aria-label'),connected:node.isConnected}),undefined,{timeout:remaining?.()});await locator.scrollIntoViewIfNeeded({timeout:remaining?.()});entry.completedAt=Date.now();}catch(error){entry.error=String(error.stack||error);throw error;}
}
const activeBrowse='#indexPage:not(.hide) .mqh-browse';
const browseRefresh='.mqh-browse-update:not([hidden]) .mqh-refresh-action';
const browseSentinel='.mqh-browse-sentinel';

function browseCheckpoint({selector,refreshSelector,owner,userId,timeOrigin,before,first}){
 const feeds=[...document.querySelectorAll(selector)],feed=feeds[0];
 const key=feed?.dataset.browse,actor=window.ApiClient?.getCurrentUserId?.();
 const query=location.hash.indexOf('?'),routeKey=new URLSearchParams(query<0?'':location.hash.slice(query+1)).get('mq');
 if(String(actor||'').replace(/-/g,'').toLowerCase()!==userId||performance.timeOrigin!==timeOrigin||
     owner&&(location.href!==owner.url||routeKey!==owner.key)||feeds.length>1||key&&key!==routeKey)return {error:'feed route, document or actor changed'};
 if(!key)return null;
 const end=feed.querySelector('.mqh-browse-end:not([hidden])');
 const refreshButton=feed.querySelector(refreshSelector);
 const refresh=!!refreshButton&&refreshButton.getClientRects().length>0&&getComputedStyle(refreshButton).visibility==='visible'&&!refreshButton.disabled;
 const cards=feed.querySelectorAll('.mqh-card[data-id]').length;
 if(end&&(end.querySelector('button')||end.textContent!==(cards?'That’s everything.':'Nothing here yet.')))return {error:'feed reported a load error'};
 if(!(end||cards>before||!first&&refresh))return null;
 const items=[...feed.querySelectorAll('[data-id]')].map(node=>({id:node.dataset.id,surface:'feed'})).filter(row=>row.id);
 return {key,url:location.href,cards,items,done:!!end,refresh};
}

async function observeBrowseContinuation(page,oracle,{userId,timeOrigin,trace,label,index},timeout=30000){
 const feed=page.raw.locator(activeBrowse),sentinel=feed.locator(browseSentinel);
 let deadline=Date.now()+timeout,owner;
 const remaining=()=>{const ms=deadline-Date.now();assert(ms>0,label+': feed continuation timed out');return ms;};
 const capture=async(before,first=false)=>{
  const state=await page.waitFor(browseCheckpoint,{timeout:remaining()},
   {selector:activeBrowse,refreshSelector:browseRefresh,owner,userId:norm(userId),timeOrigin,before,first});
  assert(!state.error,label+': '+state.error);
  validateObservations(state.items,oracle,label);
  await inspect(page,oracle,label);
  return state;
 };
 const initial=await capture(0,true),pagesObserved=[initial.items];
 if(initial.done&&!initial.refresh)return {pagesObserved,done:true};
 owner={key:initial.key,url:initial.url};deadline=Date.now()+timeout;
 const advance=async(state,suffix='')=>{
  if(state.done||state.refresh)return state;
  await trackedScroll(page,sentinel,{trace,label,action:'feed-sentinel-'+index+suffix,selector:browseSentinel,remaining});
  return capture(state.cards);
 };
 let next=await advance(initial);
 if(next.refresh){
  // The banner retires the prior offsets. Validate its retained titles before continuing the reloaded feed.
  const entry={at:Date.now(),phase:label,action:'feed-refresh-'+index,key:owner.key,retainedCount:next.cards};
  trace.push(entry);
  const refresh=feed.locator(browseRefresh+':visible');
  await refresh.click({timeout:Math.min(remaining(),3000)});
  const reloaded=await capture(0);
  assert(!reloaded.refresh,label+': feed showed a second library update');
  entry.reloadedCount=reloaded.cards;
  next=await advance(reloaded,'-after-refresh');
  assert(!next.refresh,label+': feed showed a second library update');
 }
 pagesObserved.push(next.items);
 return {pagesObserved,done:next.done};
}

async function surfaces(page,base,oracle,label,context){
 const homeRead=await home(page,base,{fresh:true,context});const pointer=await page.evaluate(()=>({fineHover:matchMedia('(hover: hover) and (pointer: fine)').matches}));const records=[{surface:'home',items:await inspect(page,oracle,label),pointer,homeRead}];
 const card=page.raw.locator('#indexPage:not(.hide) .mqh-root .mqh-card[data-id]:not(.mqh-row[data-row="libraries"] .mqh-card)').first();
 if(await card.count()&&pointer.fineHover){
  await trackedScroll(page,card,{trace:context.trace,label,action:'hover-card',selector:'#indexPage:not(.hide) .mqh-root .mqh-card[data-id]:not(libraries)'});const id=await card.getAttribute('data-id');await card.hover();await page.waitFor(()=>document.querySelector('.mqh-pop'),{timeout:10000});
  const popup=await page.raw.locator('.mqh-pop').first().getAttribute('data-id');assert(popup&&norm(popup)===norm(id),label+': hover identity differs from actual card');
  records.push({surface:'hover',cardId:id,popupId:popup,items:await inspect(page,oracle,label)});await page.raw.mouse.move(0,0);
 }else records.push({surface:'hover',offered:false,reason:pointer.fineHover?'No visible media card':'Browser reports no fine hover pointer'});
 await home(page,base,{phaseOrigin:homeRead.timeOrigin,context});const count=await page.raw.locator('#indexPage:not(.hide) .mqh-root .mqh-more').count();
 for(let index=0;index<count;index++){
  await home(page,base,{phaseOrigin:homeRead.timeOrigin,context});const buttons=page.raw.locator('#indexPage:not(.hide) .mqh-root .mqh-more');assert(await buttons.count()===count,label+': feed count changed during inspection');
  const button=buttons.nth(index),name=await button.getAttribute('aria-label');await trackedScroll(page,button,{trace:context.trace,label,action:'feed-button-'+index,selector:'#indexPage:not(.hide) .mqh-root .mqh-more'});await button.click();
  const {pagesObserved,done}=await observeBrowseContinuation(page,oracle,{userId:context.userId,timeOrigin:homeRead.timeOrigin,trace:context.trace,label,index});
  records.push({surface:'feed',name,items:pagesObserved.flat(),pagesObserved,continuation:!done,scope:'All offered feeds; first page and one continuation observation when available. Full pagination belongs to J09.'});
 }
 return records;
}
// proves: VF-0018, VF-0350, VF-0471
async function verifySettingsPolicy({defaultId,remainingId,readPolicy,writePolicy,readViews,readUserSettings,readAdminSettings}){
 const original=await readPolicy();
 assert(original&&typeof original.EnableAllFolders==='boolean','J11 original native folder policy missing');
 const started=performance.now();
 const before=(await readUserSettings()).defaultHidden;
 const adminBefore=await readAdminSettings();
 const matches=(ids,expected)=>Array.isArray(ids)&&ids.length===1&&norm(ids[0])===norm(expected);
 assert(matches(before,defaultId)&&matches(adminBefore.defaultHidden,defaultId),'J11 settings endpoints lack the visible default before restriction');
 const policy={...original,EnableAllFolders:false,EnabledFolders:[remainingId]};
 let restricted,restrictedViews,adminUnchanged,warmRestricted,failure;
 try{
  await writePolicy(policy);
  const restrictedPolicy=await readPolicy();
  const first=await readUserSettings(),repeat=await readUserSettings();
  restricted=first.defaultHidden;
  assert(Array.isArray(restricted)&&restricted.length===0,'J11 warm settings response still exposes the revoked default');
  assert(isDeepStrictEqual(repeat,first),'J11 repeated settings under the same restricted actor must agree');
  const policyAfter=await readPolicy();
  assert(isDeepStrictEqual(policyAfter,restrictedPolicy)&&restrictedPolicy.EnableAllFolders===false&&
   matches(restrictedPolicy.EnabledFolders,remainingId),'J11 native policy changed between repeated settings reads');
  warmRestricted={first,repeat,policyBefore:restrictedPolicy,policyAfter};
  restrictedViews=await readViews();
  assert(matches(restrictedViews,remainingId),'J11 native library views did not enforce the restriction');
  adminUnchanged=isDeepStrictEqual(await readAdminSettings(),adminBefore);
  assert(adminUnchanged,"J11 other actor's settings changed after restricting the user");
 }catch(error){failure=error;throw error;}
 finally{
  try{
   await writePolicy(original);
   assert(isDeepStrictEqual(await readPolicy(),original),'J11 settings policy restore differs from original');
  }catch(error){if(failure)throw new AggregateError([failure,error],'J11 settings check and policy restore failed');throw error;}
 }
 const restored=(await readUserSettings()).defaultHidden;
 const elapsedMs=performance.now()-started;
 assert(matches(restored,defaultId)&&elapsedMs<300000,'J11 restored settings failed to recover inside the cache window');
 return {before,restricted,restored,restrictedViews,adminUnchanged,warmRestricted,elapsedMs};
}

async function run({page,base,adminPerson,recordStep,progress={trace:[]}}){
 const user=await credentials(page);assert(user?.UserId&&user.AccessToken,'J11 actual browser identity missing');
 const auth=await call(base,null,'POST','/Users/AuthenticateByName',{Username:adminPerson.Name,Pw:adminPerson.Password});assert(norm(auth.User.Id)===norm(adminPerson.Id),'J11 admin control identity differs');
 const admin=auth.AccessToken,configPath=`/Plugins/${guid}/Configuration`,prefsPath=`/DisplayPreferences/velvetfin?userId=${user.UserId}&client=velvetfin`;
 const config=await call(base,admin,'GET',configPath),prefs=await call(base,user.AccessToken,'GET',prefsPath),libraries=await inventory(base,user);
 const result={identity:user.UserId,libraries,initial:{defaultHidden:config.DefaultHiddenLibraries||'',prefs:prefs.CustomPrefs},phases:[],scope:{search:'No Velvetfin search input or handler is offered; native Jellyfin search remains server-authorized and is covered by J28.',libraryLinks:'Your Libraries intentionally retains accessible library links.',tv:page.rigEnvironment?.layout==='tv'},coverageGaps:[]};
 if(result.scope.tv){
  const snapshot=await page.evaluate(()=>({custom:document.querySelectorAll('.mqh-root,.mqh-browse,.mqh-pop').length,native:Array.from(document.querySelectorAll('#indexPage:not(.hide) .card[data-id]')).map(node=>node.dataset.id)}));
  assert(snapshot.custom===0,'J11 TV mounted a Velvetfin home or hover');const allowed=new Set(libraries.flatMap(lib=>[norm(lib.id),...lib.items.map(item=>norm(item.id))]));assert(snapshot.native.every(id=>allowed.has(norm(id))),'J11 native TV exposed unauthorized media');result.tvNative=snapshot;result.coverageGaps.push('TV custom hidden-library surfaces are not offered');return result;
 }
 async function readPrefs(){const current=await call(base,user.AccessToken,'GET',prefsPath);assert(norm((await credentials(page)).UserId)===norm(user.UserId),'J11 browser identity changed');return current;}
 async function phase(name,hidden){const oracle=membership(libraries,hidden),expectedPrefs=await readPrefs(),context={userId:user.UserId,readPrefs,expectedPrefs,trace:progress.trace,label:'J11 '+name};progress.trace.push({at:Date.now(),phase:name,action:'phase-start'});const observations=await surfaces(page,base,oracle,name,context);result.phases.push({name,oracle,observations,prefs:(await readPrefs()).CustomPrefs});progress.trace.push({at:Date.now(),phase:name,action:'phase-complete'});if(recordStep)await recordStep('hidden-'+name);}
 async function panel(){await page.click('.mqx-hbtn');await page.waitFor(()=>document.querySelector('.mqx-panel'));const section=page.raw.locator('[aria-controls="mqx-sec-libraries"]');assert(await section.count(),'J11 library Customize section missing');if(await section.getAttribute('aria-expanded')==='false')await section.click();}
 async function close(){await page.click('.mqx-done');await page.waitFor(()=>!document.querySelector('.mqx-panel'));}
 let failure;try{
  const originalHidden=prefs.CustomPrefs.libsCustom==='1'?(prefs.CustomPrefs.libsHidden||'').split(',').filter(Boolean):(config.DefaultHiddenLibraries||'').split(',').filter(Boolean);
  await phase('configured',originalHidden);
  await page.navigate(new URL('web/#/search',base).href);await sleep(500);
  result.nativeSearch=await page.evaluate(()=>({url:location.href,customHomeOrFeed:document.querySelectorAll('.mqh-root,.mqh-browse,.mqh-pop').length}));
  assert(new URL(result.nativeSearch.url).hash.startsWith('#/search')&&result.nativeSearch.customHomeOrFeed===0,'J11 native search was intercepted by a Velvetfin surface');
  const populated=libraries.filter(lib=>lib.items.some(item=>item.type==='Movie'||item.type==='Series'||item.type==='Episode'));
  const pair=populated.find(a=>populated.some(b=>norm(a.id)!==norm(b.id)&&membership(libraries,[a.id]).forbidden.length&&membership(libraries,[b.id]).forbidden.length));
  if(!pair){result.coverageGaps.push('Two independently populated visible libraries with exclusive media are required for admin/personal transition proof');return result;}
  const other=populated.find(lib=>norm(lib.id)!==norm(pair.id)&&membership(libraries,[lib.id]).forbidden.length);
  await call(base,admin,'POST',configPath,{...config,DefaultHiddenLibraries:pair.id});
  await call(base,user.AccessToken,'POST',prefsPath,{...prefs,CustomPrefs:{...prefs.CustomPrefs,libsCustom:'0',libsHidden:''}});
  const defaultRead=await call(base,admin,'GET',configPath);assert(norm(defaultRead.DefaultHiddenLibraries)===norm(pair.id),'J11 admin default readback differs');
  const userSettings=await apiGet(base,user,'/Velvetfin/Settings');assert(Array.isArray(userSettings.defaultHidden)&&userSettings.defaultHidden.length===1&&norm(userSettings.defaultHidden[0])===norm(pair.id),'J11 user settings did not expose the owned default');result.adminDefaultReadback={configuration:defaultRead.DefaultHiddenLibraries,userSettings:userSettings.defaultHidden};
  await phase('admin-default',[pair.id]);assert((await readPrefs()).CustomPrefs.libsCustom!=='1','J11 did not follow admin default');
  await panel();const chips=page.raw.locator('#mqx-sec-libraries .mqx-chip');for(const [library,shouldShow] of [[pair,true],[other,false]]){const chip=chips.filter({hasText:library.name});assert(await chip.count()===1,'J11 library chip is missing or ambiguous: '+library.name);if((await chip.getAttribute('aria-pressed')==='true')!==shouldShow)await chip.click();}await close();
  const personal=await readPrefs();validatePersonal(personal,[other.id]);
  await phase('personal',[other.id]);await panel();await page.raw.locator('#mqx-sec-libraries .mqx-link').click();await close();const followed=await readPrefs();assert(followed.CustomPrefs.libsCustom!=='1','J11 reset did not restore follow-default');await phase('follow-default',[pair.id]);
  await page.navigate(new URL('web/#/mypreferencesmenu',base).href);
  await page.waitFor(()=>location.hash.startsWith('#/mypreferencesmenu')&&document.querySelector('#myPreferencesMenuPage:not(.hide)'),{timeout:15000});
  const userRoute=`/Users/${user.UserId}`;
  result.settingsPolicy=await verifySettingsPolicy({defaultId:pair.id,remainingId:other.id,
   readPolicy:async()=> (await call(base,admin,'GET',userRoute)).Policy,
   writePolicy:policy=>call(base,admin,'POST',`${userRoute}/Policy`,policy),
   readViews:async()=> (await apiGet(base,user,`${userRoute}/Views`)).Items.map(view=>view.Id),
   readUserSettings:async()=>{
    const actor=await credentials(page);
    assert(norm(actor?.UserId)===norm(user.UserId)&&actor?.AccessToken===user.AccessToken,'J11 settings reader changed account or session');
    return apiGet(base,user,'/Velvetfin/Settings');
   },
   readAdminSettings:()=>call(base,admin,'GET','/Velvetfin/Settings')});
  return result;
 }catch(error){failure=error;progress.trace.push({at:Date.now(),phase:'journey',action:'failure',error:String(error.stack||error)});throw error;}
 finally{try{
  progress.trace.push({at:Date.now(),phase:'restore',action:'start'});
  await call(base,admin,'POST',configPath,config);await call(base,user.AccessToken,'POST',prefsPath,prefs);
  const restoredConfig=await call(base,admin,'GET',configPath),restoredPrefs=await readPrefs();assert(JSON.stringify(restoredConfig)===JSON.stringify(config)&&JSON.stringify(restoredPrefs.CustomPrefs)===JSON.stringify(prefs.CustomPrefs),'J11 configuration or preferences failed to restore');
  const restoredHidden=prefs.CustomPrefs.libsCustom==='1'?(prefs.CustomPrefs.libsHidden||'').split(',').filter(Boolean):(config.DefaultHiddenLibraries||'').split(',').filter(Boolean);
  result.restored={identity:(await credentials(page)).UserId,defaultHidden:restoredConfig.DefaultHiddenLibraries||'',prefs:restoredPrefs.CustomPrefs,observations:await surfaces(page,base,membership(libraries,restoredHidden),'restored',{userId:user.UserId,readPrefs,expectedPrefs:restoredPrefs,trace:progress.trace,label:'J11 restored'})};
  assert(norm(result.restored.identity)===norm(user.UserId),'J11 restored a different browser identity');if(recordStep)await recordStep('hidden-restored');progress.trace.push({at:Date.now(),phase:'restore',action:'complete'});
 }catch(cleanup){progress.trace.push({at:Date.now(),phase:'restore',action:'failure',error:String(cleanup.stack||cleanup)});if(failure)throw new AggregateError([failure,cleanup],'J11 original failure: '+failure.message+'; cleanup failure: '+cleanup.message);throw cleanup;}
 }
}
async function restricted({page,base,expectedId,progress={trace:[]}}){
 const user=await credentials(page);assert(norm(user?.UserId)===norm(expectedId),'J11 restricted native identity differs');
 const views=(await apiGet(base,user,`/Users/${user.UserId}/Views`)).Items;assert(views.length===1,'J11 one-library actor does not have exactly one accessible library');
 const all=await apiGet(base,user,`/Items?userId=${user.UserId}&Recursive=true&EnableTotalRecordCount=true&Limit=150000`);
 assert(Array.isArray(all.Items)&&all.TotalRecordCount===all.Items.length,'J11 restricted item enumeration incomplete');
 const allowed=all.Items.map(item=>item.Id),permit=new Set([...allowed,views[0].Id].map(norm));let homeRead=null,rendered;
 if(page.rigEnvironment?.layout==='tv'){
  await page.navigate(new URL('web/#/home',base).href);await page.waitFor(()=>document.querySelector('#indexPage:not(.hide)'),{timeout:45000});
  rendered=await page.evaluate(()=>Array.from(document.querySelectorAll('#indexPage:not(.hide) .card[data-id]')).map(node=>node.dataset.id));
 }else{
  const readPrefs=()=>apiGet(base,user,`/DisplayPreferences/velvetfin?userId=${user.UserId}&client=velvetfin`),expectedPrefs=await readPrefs();homeRead=await home(page,base,{fresh:true,context:{userId:user.UserId,readPrefs,expectedPrefs,trace:progress.trace,label:'J11 restricted'}});rendered=(await inspect(page,{allowed:[...permit],forbidden:[]},'restricted')).map(row=>row.id);
 }
 // proves: VF-0407
 assert(rendered.length>0&&rendered.every(id=>permit.has(norm(id))),'J11 restricted home has no authorized rendered media or exposes an unauthorized item');
 return{identity:user.UserId,views:views.map(view=>view.Id),allowed,rendered,homeRead};
}
function assertChildItems(ids,progress,permit,byId,ratingMap,limit){
 for(const id of ids){if(!id||!permit.has(norm(id))){progress.violation={kind:'unauthorized-id',id:id||null};progress.checkpoint?.('visibility-violation',progress.violation);throw Error('J12 child DOM contains unauthorized item');}const item=byId.get(norm(id));if(item){const name=String(item.OfficialRating||'').toUpperCase(),value=ratingMap.get(name);if(!Number.isInteger(value)||value>limit){progress.violation={kind:'rating',id,rating:name,nativeValue:Number.isInteger(value)?value:null,limit};progress.checkpoint?.('visibility-violation',progress.violation);throw Error('J12 item has unknown or above-PG rating: '+id+' '+name);}}}
}
// Read-only child inventory. The authenticated actor's native API is the oracle;
// keep the raw IDs and route observations so the consumer can replay membership.
// proves: VF-0309
async function checkHomeReads(base, user, headers, admin, allowed) {
 const queries = [
  {operation:'UserViews',parameters:{}},
  {operation:'Items',parameters:{Limit:'24',Recursive:'true',IncludeItemTypes:'Movie,Series',SortBy:'SortName',Fields:'OfficialRating'}},
  {operation:'UserItems/Resume',parameters:{Limit:'40',MediaTypes:'Video'}},
  {operation:'Shows/NextUp',parameters:{Limit:'40',EnableResumable:'false',EnableRewatching:'false'}}
 ];
 const send = (reads, credentials) => fetch(new URL('Velvetfin/HomeReads',base),{
  method:'POST',redirect:'error',headers:{...credentials,'Content-Type':'application/json'},body:JSON.stringify(reads)
 });
 const response = await send(queries,headers);
 assert(response.status===200,'J12 authenticated Home reads returned '+response.status);
 assert(/\bno-store\b/.test(response.headers.get('cache-control')||''),'J12 Home reads allowed shared caching');
 const actual = await response.json();
 assert(Array.isArray(actual)&&actual.length===queries.length,'J12 Home read result count differs');
 for (const [index, query] of queries.entries()) {
  const route=query.operation+'?'+new URLSearchParams({...query.parameters,userId:user.UserId});
  const native=await fetch(new URL(route,base),{headers,redirect:'error'});
  assert(native.status===200,'J12 native Home read returned '+native.status);
  const direct=await native.json();
  assert(actual[index].status===200&&JSON.stringify(actual[index].body)===JSON.stringify(direct), 'J12 Home read differs from native '+query.operation);
  assert(actual[index].body.Items.every(item=>allowed.has(norm(item.Id))),'J12 Home read exposed an item outside the child native inventory');
 }
 const anonymous=await send(queries.slice(0,1),{});
 assert(anonymous.status===401,'J12 unauthenticated Home read did not return 401');
 const redirected=await send([queries[0],{...queries[1],parameters:{...queries[1].parameters,USERID:admin.UserId}}],headers);
 assert(redirected.status===400,'J12 Home read accepted a caller-supplied actor');
 const recovered=await send(queries.slice(0,1),headers);
 assert(recovered.status===200&&JSON.stringify(await recovered.json())===JSON.stringify(actual.slice(0,1)),'J12 valid Home read did not recover after rejected batch');
 return {status:response.status,operations:queries.map(query=>query.operation),anonymous:anonymous.status,anotherActor:redirected.status,recovered:recovered.status};
}

// Declaration of the J-12 journey's scope; a passing native run and its
// independently checked evidence are still required to establish execution.
async function childSurfaces({page,base,expectedId,admin,progress={trace:[]}}){
 const user=await credentials(page);progress.stage='identity';progress.expectedId=expectedId;progress.observedId=user?.UserId||null;assert(norm(user?.UserId)===norm(expectedId)&&user.AccessToken,'J12 child identity differs');
 const itemRoute=`/Items?userId=${user.UserId}&Recursive=true&EnableTotalRecordCount=true&Limit=150000&Fields=OfficialRating,ParentId`,viewRoute=`/Users/${user.UserId}/Views`;
 const crypto=require('node:crypto'),reads=progress.reads||(progress.reads=[]);progress.stage='native-oracle';
 const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
 const nativeOracleHeaders=await require('./native-probe-auth').nativeHeaders(page,user.AccessToken),baseURL=new URL(base),probeURL=new URL(nativeOracleHeaders.base),serverId=page.nativeSessionBootstrap?.serverId;
 assert(baseURL.href.replace(/\/$/,'')===probeURL.href.replace(/\/$/,'')&&norm(nativeOracleHeaders.userId)===norm(user.UserId)&&norm(nativeOracleHeaders.serverId)===norm(serverId)&&nativeOracleHeaders.tokenSha256===sha(user.AccessToken),'J12 Native probe base, actor, server or token differs');
 const diagnostics=await page.sessionDiagnostics.finish(),responses=diagnostics.rawDiagnostics.authenticationResponses||[],matches=responses.filter(row=>row.status===200&&norm(row.fields?.userId)===norm(user.UserId)&&norm(row.fields?.serverId)===norm(serverId)&&row.fields?.tokenSha256===nativeOracleHeaders.tokenSha256);
 assert(matches.length===1,'J12 child Native login response missing or ambiguous');const auth=matches[0],ref=auth.bodyArtifact,output=page.nativeAuthArtifactOutput,fs=require('node:fs'),path=require('node:path');assert(ref&&typeof ref.path==='string'&&path.basename(ref.path)===ref.path&&output,'J12 child login artifact missing');const authBytes=fs.readFileSync(path.join(output,ref.path));assert(sha(authBytes)===ref.sha256&&authBytes.length===ref.byteLength,'J12 child login artifact differs');const body=JSON.parse(authBytes.toString('utf8')),session=body.SessionInfo;assert(norm(body.User?.Id)===norm(user.UserId)&&norm(body.ServerId)===norm(serverId)&&sha(body.AccessToken)===nativeOracleHeaders.tokenSha256&&session?.DeviceId&&norm(session.UserId)===norm(user.UserId)&&norm(session.ServerId)===norm(serverId)&&sha(session.DeviceId)===nativeOracleHeaders.decodedDeviceIdSha256,'J12 child login session device differs');
 const browserRequests=(diagnostics.rawDiagnostics.authenticationRequests||[]).filter(row=>row.method==='GET'&&new RegExp('/Users/(?:Me|'+norm(user.UserId)+')$','i').test(new URL(row.url).pathname)&&row.deviceIdSha256===nativeOracleHeaders.deviceIdSha256&&row.headerSha256?.authorization===nativeOracleHeaders.headerSha256.authorization&&row.tokens?.some(t=>t.sha256===nativeOracleHeaders.tokenSha256)&&page.requests.some(request=>request.requestGuid===row.requestGuid&&request.status===200));assert(browserRequests.length,'J12 matching actual Native current-user request missing');
 const identity=progress.nativeOracleIdentity={userId:user.UserId,serverId,base:nativeOracleHeaders.base,tokenSha256:nativeOracleHeaders.tokenSha256,deviceIdSha256:nativeOracleHeaders.deviceIdSha256,decodedDeviceIdSha256:nativeOracleHeaders.decodedDeviceIdSha256,headerSha256:nativeOracleHeaders.headerSha256,loginArtifact:ref,loginDeviceIdSha256:sha(session.DeviceId),browserRequestGuids:browserRequests.map(row=>row.requestGuid)};progress.checkpoint?.('native-oracle-identity',identity);
 async function read(actor,route,ledger=reads){
  const child=actor===user,html=route==='/web/';
  let requestHeaders,provenance;
  if(child){
   const current=await credentials(page),latest=await require('./native-probe-auth').nativeHeaders(page,current?.AccessToken);
   assert(norm(current?.UserId)===norm(user.UserId)&&sha(current.AccessToken)===identity.tokenSha256&&norm(latest.userId)===norm(user.UserId)&&norm(latest.serverId)===norm(serverId)&&latest.base===identity.base&&latest.tokenSha256===identity.tokenSha256&&latest.deviceIdSha256===identity.deviceIdSha256&&latest.decodedDeviceIdSha256===identity.decodedDeviceIdSha256&&JSON.stringify(latest.headerSha256)===JSON.stringify(identity.headerSha256),'J12 Native probe identity changed');
   requestHeaders={...latest.headers};
   provenance={kind:'browser-native',serverId,deviceIdSha256:latest.deviceIdSha256,decodedDeviceIdSha256:latest.decodedDeviceIdSha256,headerSha256:latest.headerSha256};
  }else{
   assert(actor===admin,'J12 oracle actor is not child or admin');
   const value=`MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="j12-oracle", Version="1.0", Token="${actor.AccessToken}"`;
   requestHeaders={Authorization:value};
   provenance={kind:'admin-fixture',deviceIdSha256:sha('j12-oracle'),headerSha256:{authorization:sha(value)}};
  }
  requestHeaders.Accept=html?'text/html':'application/json';
  const start=Date.now(),url=new URL(route.replace(/^\//,''),base.endsWith('/')?base:base+'/').href;
  const response=await fetch(url,{redirect:'error',headers:requestHeaders});
  const bytes=Buffer.from(await response.arrayBuffer()),completedAt=Date.now(),body=bytes.toString('utf8');
  const record={method:'GET',route,url,actor:actor.UserId,tokenSha256:sha(actor.AccessToken),provenance,start,completedAt,status:response.status,body,sha256:sha(bytes),byteLength:bytes.length};
  ledger.push(record);
  progress.checkpoint?.('native-read',record);
  assert(response.status===200,'J12 oracle GET '+route+' status '+response.status);
  return html?require('./j01-observer').publicConfigFromHtml(body):JSON.parse(body);
 }
 assert(admin?.UserId&&admin.AccessToken,'J12 fixture admin identity missing');
 const prefsRoute=`/DisplayPreferences/velvetfin?userId=${user.UserId}&client=velvetfin`;
 const me=await read(user,'/Users/Me');progress.nativePolicy=me.Policy;progress.checkpoint?.('child-policy-readback',{actor:user.UserId,policy:me.Policy});const items=await read(user,itemRoute),views=await read(user,viewRoute),ratings=await read(admin,'/Localization/ParentalRatings'),serverConfig=await read(admin,'/System/Configuration'),config=await read(user,'/web/'),initialPrefs=await read(user,prefsRoute);
 assert(norm(me.Id)===norm(user.UserId)&&Array.isArray(ratings)&&serverConfig.MetadataCountryCode,'J12 child actor or rating profile missing');
 const pg=ratings.filter(x=>x.Name==='PG');assert(pg.length===1&&Number.isInteger(pg[0].Value)&&me.Policy?.MaxParentalRating===pg[0].Value&&['Movie','Series'].every(x=>me.Policy.BlockUnratedItems?.includes(x)),'J12 fixture bound is not Native PG with unrated Movie and Series blocked');
 assert(Array.isArray(items.Items)&&items.Items.length>0&&items.TotalRecordCount===items.Items.length&&Array.isArray(views.Items)&&views.Items.length>0,'J12 child native oracle incomplete or empty');
 const root=process.env.VELVETFIN_WORKSPACE_ROOT||path.resolve(__dirname,'../../../..');
 const sources=['hidden-library-journey.js','j01-observer.js','journeys-extra.js','lazy-settlement.js','native-probe-auth.js'].map(name=>{const file=path.join(__dirname,name);return{path:path.relative(root,file).split(path.sep).join('/'),sha256:sha(fs.readFileSync(file))};});
 const oracle=progress.oracle={actor:user.UserId,policy:me.Policy,items:{route:itemRoute,total:items.TotalRecordCount,records:items.Items.map(x=>({id:x.Id,rating:x.OfficialRating||null}))},views:{route:viewRoute,ids:views.Items.map(x=>x.Id)},country:serverConfig.MetadataCountryCode,pg:pg[0],reads,sources};
 const permit=new Set([...oracle.items.records.map(x=>x.id),...oracle.views.ids].map(norm));
 progress.homeReads=await checkHomeReads(base,user,nativeOracleHeaders.headers,admin,permit);
 const byId=new Map(items.Items.map(x=>[norm(x.Id),x])),ratingMap=new Map(ratings.map(x=>[String(x.Name||'').toUpperCase(),x.Value]));
 const registry=['continue','recent','latestMovies','latestShows','services','because','mylist','rewatch','gems','decades','genres','libraries'];
 const configured=Array.isArray(config.rows)?config.rows.filter(x=>registry.includes(x)):registry;const off=(initialPrefs.CustomPrefs?.rowsOff||'').split(',').filter(Boolean);const style=initialPrefs.CustomPrefs?.services||config.serviceStyle||'bar';const expectedRows=configured.filter(x=>!off.includes(x)&&(x!=='services'||style!=='off'));
 const preferenceReads=progress.nativePreferenceReads=[];const readPrefs=()=>read(user,`/DisplayPreferences/velvetfin?userId=${user.UserId}&client=velvetfin`,preferenceReads),expectedPrefs=await readPrefs();assert(JSON.stringify(initialPrefs.CustomPrefs||{})===JSON.stringify(expectedPrefs.CustomPrefs||{}),'J12 preferences changed before settlement');
 const context={userId:user.UserId,readPrefs,expectedPrefs,trace:progress.trace,label:'J12 child'};
 const checkActor=async()=>assert(norm((await credentials(page))?.UserId)===norm(user.UserId),'J12 actor changed during child inventory');
 const validate=ids=>assertChildItems(ids,progress,permit,byId,ratingMap,pg[0].Value);
 progress.stage='home';const homeRead=await home(page,base,{fresh:true,context});progress.homeRead=homeRead;progress.checkpoint?.('home-settled',{homeRead});await checkActor();
 const actualHome=await page.evaluate(()=>({url:location.href,actor:window.ApiClient?.getCurrentUserId?.(),rows:[...document.querySelectorAll('#indexPage:not(.hide) .mqh-root .mqh-row[data-row]')].map(row=>({key:row.dataset.row,ids:[...row.querySelectorAll('[data-id]')].map(x=>x.dataset.id),feeds:[...row.querySelectorAll('.mqh-row-link,.mqh-more,.mqh-svc-all')].filter(x=>{const r=x.getBoundingClientRect(),style=getComputedStyle(x);return r.width>0&&r.height>0&&style.visibility!=='hidden'&&!x.closest('[hidden],.hide');}).length})),otherIds:[...document.querySelectorAll('#indexPage:not(.hide) .mqh-root [data-id]')].filter(x=>!x.closest('.mqh-row')).map(x=>x.dataset.id),foreign:document.querySelectorAll('.mqh-root:not(#indexPage:not(.hide) .mqh-root),.mqh-browse:not(#indexPage:not(.hide) .mqh-browse),.mqh-pop').length,serviceControls:[...document.querySelectorAll('#indexPage:not(.hide) .mqh-row[data-row="services"] .mqh-svc-bar .mqh-chip,#indexPage:not(.hide) .mqh-row[data-row="services"] .mqh-svc-tile')].map((node,index)=>({index,name:(node.querySelector('.mqh-svc-name')?.textContent||[...node.childNodes].filter(x=>x.nodeType===Node.TEXT_NODE).map(x=>x.textContent).join('')).trim(),controls:node.getAttribute('aria-controls'),kind:node.classList.contains('mqh-svc-tile')?'tile':'chip'}))}));
 progress.actualHome=actualHome;progress.checkpoint?.('home-inventory',actualHome);assert(actualHome.rows.length>0&&actualHome.rows.some(row=>row.ids.length)&&norm(actualHome.actor)===norm(user.UserId)&&actualHome.foreign===0&&new URL(actualHome.url).hash==='#/home','J12 child home inventory empty, foreign, wrong route or actor');
 for(const row of actualHome.rows)validate(row.ids);validate(actualHome.otherIds);
 // Each absent row needs a conservative native upper bound below its render
 // threshold. Global actor queries can overcount hidden libraries, never hide an
 // eligible item; ambiguous or unsupported cases fail closed.
 progress.expectedRows=expectedRows;const present=key=>actualHome.rows.some(row=>row.key===key),emptyRows=progress.emptyRows=[];let genreInventory=null,serviceInventory=null;
 const queried=new Map();async function probe(path,params){const route='/'+path+'?'+new URLSearchParams({userId:user.UserId,EnableTotalRecordCount:'true',...params}).toString();if(!queried.has(route))queried.set(route,await read(user,route));const body=queried.get(route);assert(Array.isArray(body.Items),'J12 malformed native row result '+route);return{route,items:body.Items,total:body.TotalRecordCount};}
 async function bound(key,threshold,queries){const results=[];for(const [path,params] of queries)results.push(await probe(path,params));const upper=results.reduce((n,r)=>n+r.items.length,0);assert(results.every(r=>Number.isInteger(r.total)&&r.total===r.items.length),'J12 native bound incomplete '+key);assert(upper<threshold,'J12 enabled row missing despite eligible native upper bound '+key+': '+upper+'/'+threshold);emptyRows.push({key,outcome:'absent',threshold,routes:results.map(r=>r.route)});}
 const common={Recursive:'true',Limit:'24'},both={...common,IncludeItemTypes:'Movie,Series'};
 const simple={latestMovies:[3,[['Items',{...common,IncludeItemTypes:'Movie',SortBy:'DateCreated,SortName',SortOrder:'Descending'}]]],latestShows:[3,[['Items',{...common,IncludeItemTypes:'Series',SortBy:'DateLastContentAdded,SortName',SortOrder:'Descending'}]]],mylist:[1,[['Items',{...both,IsFavorite:'true',SortBy:'DateCreated',SortOrder:'Descending',Limit:'30'}]]],rewatch:[3,[['Items',{...both,Filters:'IsPlayed',SortBy:'DatePlayed',SortOrder:'Descending'}]]],gems:[6,[['Items',{...both,IsPlayed:'false',MinCommunityRating:'7.5',SortBy:'Random'}]]]};
 for(const [key,[threshold,queries]] of Object.entries(simple))if(expectedRows.includes(key)&&!present(key))await bound(key,threshold,queries);
 if(expectedRows.includes('libraries'))assert(present('libraries'),'J12 enabled library row absent despite accessible views');
 if(expectedRows.includes('continue')&&!present('continue')){const cutoff=new Date(Date.now()-365*86400000).toISOString();await bound('continue',1,[['UserItems/Resume',{Limit:'40',MediaTypes:'Video'}],['Shows/NextUp',{Limit:'40',EnableResumable:'false',EnableRewatching:'false',NextUpDateCutoff:cutoff}]]);}
 if(expectedRows.includes('recent')&&!present('recent')){const calendar=await page.evaluate(()=>{const d=new Date();return{year:d.getFullYear(),month:d.getMonth(),day:d.getDate()};});const start=new Date(Date.UTC(calendar.year,0,1)).toISOString(),end=new Date(Date.UTC(calendar.year,calendar.month,calendar.day,23,59,59)).toISOString();await bound('recent',3,[['Items',{...common,IncludeItemTypes:'Movie',MinPremiereDate:start,MaxPremiereDate:end}],['Items',{...common,IncludeItemTypes:'Episode',MinPremiereDate:start,MaxPremiereDate:end}]]);emptyRows.at(-1).calendar=calendar;}
 if(expectedRows.includes('because')&&!present('because'))await bound('because',1,[['Items',{...common,IncludeItemTypes:'Movie,Episode',Filters:'IsPlayed',SortBy:'DatePlayed',SortOrder:'Descending',Limit:'6'}]]);
 if(expectedRows.includes('decades'))for(const year of [1980,1990,2000,2010,2020]){const key='decade:'+year;if(!present(key))await bound(key,8,[['Items',{...both,Years:Array.from({length:10},(_,i)=>year+i).join(','),MinCommunityRating:'6',SortBy:'Random'}]]);}
 if(expectedRows.includes('services')&&(style==='rows'||!present('services'))){const result=await probe('Items',{Recursive:'true',IncludeItemTypes:'Series',Fields:'Studios',Limit:'150000',EnableTotalRecordCount:'true'});assert(Number.isInteger(result.total)&&result.total===result.items.length,'J12 services upper bound incomplete');serviceInventory=result.route;
  if(style==='rows'){
   const patterns=[['netflix',/^netflix\b/i],['hbo',/^(hbo\b|max$|max originals|cinemax)/i],['prime',/^(prime video|amazon prime|amazon$|amazon (mgm )?studios|amazon freevee|freevee|imdb tv)/i],['apple',/^apple tv\b/i],['hulu',/^hulu$/i],['paramount',/^(paramount\+|paramount plus|cbs all access)/i],['disney',/^(disney\+|disney plus)/i],['showtime',/^(showtime\b|paramount\+ with showtime)/i],['peacock',/^peacock$/i]],counts=new Map([...patterns.map(x=>[x[0],0]),['networks',0]]);
   for(const item of result.items){const names=(item.Studios||[]).map(x=>(x.Name||'').trim());if(!names.length)continue;const matches=patterns.filter(([,rx])=>names.some(name=>rx.test(name)));if(matches.length)for(const [key] of matches)counts.set(key,counts.get(key)+1);else counts.set('networks',counts.get('networks')+1);}
   for(const [name,upper] of counts){const key='svc-'+name;if(present(key))continue;assert(upper<3,'J12 missing eligible service row '+key);emptyRows.push({key,outcome:'absent',threshold:3,routes:[result.route],serviceGroup:name});}
  }else{const upper=result.items.filter(item=>Array.isArray(item.Studios)&&item.Studios.length).length;assert(upper<1,'J12 missing services with potentially eligible shows');emptyRows.push({key:'services',outcome:'absent',threshold:1,routes:[result.route],studioUpper:true});}
 }
 if(expectedRows.includes('genres')){const genres=await probe('Genres',{IncludeItemTypes:'Movie,Series',Recursive:'true',Limit:'150000',EnableTotalRecordCount:'true'});assert(Number.isInteger(genres.total)&&genres.total===genres.items.length,'J12 genre inventory incomplete');genreInventory=genres.route;for(const genre of genres.items){assert(genre.Id&&genre.Name,'J12 malformed native genre');if(/^(tv movie|mini-?series)$/i.test(genre.Name)||present('genre:'+genre.Name))continue;await bound('genre:'+genre.Name,8,[['Items',{...both,GenreIds:genre.Id,SortBy:'Random'}]]);emptyRows.at(-1).genreInventory=genres.route;emptyRows.at(-1).genreId=genre.Id;}}
 const missingRows=expectedRows.filter(key=>!present(key)&&!(key==='genres'&&genreInventory!==null)&&!(key==='decades'&&[1980,1990,2000,2010,2020].every(year=>present('decade:'+year)||emptyRows.some(row=>row.key==='decade:'+year)))&&!(key==='services'&&(serviceInventory!==null||actualHome.rows.some(row=>row.key.startsWith('svc-'))||emptyRows.some(row=>row.key==='services')))&&!emptyRows.some(row=>row.key===key));assert(!missingRows.length,'J12 unsupported or unexplained enabled rows: '+missingRows.join(','));
 await checkActor();assert(JSON.stringify((await readPrefs()).CustomPrefs||{})===JSON.stringify(expectedPrefs.CustomPrefs||{}),'J12 preferences changed during row proof');
 const serviceNames={'Netflix':'netflix','HBO Max':'hbo','Prime Video':'prime','Apple TV':'apple','Hulu':'hulu','Paramount+':'paramount','Disney+':'disney','Showtime':'showtime','Peacock':'peacock','Other':'networks'};
 const serviceSelector='#indexPage:not(.hide) .mqh-row[data-row="services"] .mqh-svc-bar .mqh-chip,#indexPage:not(.hide) .mqh-row[data-row="services"] .mqh-svc-tile';
 const serviceControls=async()=>page.evaluate(selector=>({actor:window.ApiClient?.getCurrentUserId?.(),url:location.href,controls:[...document.querySelectorAll(selector)].map((node,index)=>({index,name:(node.querySelector('.mqh-svc-name')?.textContent||[...node.childNodes].filter(x=>x.nodeType===Node.TEXT_NODE).map(x=>x.textContent).join('')).trim(),controls:node.getAttribute('aria-controls'),kind:node.classList.contains('mqh-svc-tile')?'tile':'chip'}))}),serviceSelector);
 const semantic=rows=>rows.map(({index,name,kind})=>({index,name,kind}));
 const initialControls=await serviceControls();progress.checkpoint?.('service-controls-return',{phase:'initial',...initialControls});const controls=initialControls.controls;assert(norm(initialControls.actor)===norm(user.UserId)&&new URL(initialControls.url).hash==='#/home'&&controls.every((control,i)=>control.index===i&&serviceNames[control.name]&&control.controls&&control.kind===(style==='bar'?'chip':'tile'))&&new Set(controls.map(x=>x.name)).size===controls.length,'J12 service controls malformed or ambiguous');
 if(present('services'))assert((style==='bar'||style==='tiles')&&controls.length>0,'J12 service controls missing');else assert(!controls.length,'J12 unexpected service controls');
 assert(JSON.stringify(semantic(actualHome.serviceControls))===JSON.stringify(semantic(controls)),'J12 settled service controls changed before inspection');const serviceProof=progress.serviceProof={style,controls,initialControls,panels:[]};
 const count=actualHome.rows.reduce((n,row)=>n+row.feeds,0),feeds=progress.feeds=[];assert(count>0||controls.length>0,'J12 expected child feed controls missing');
 async function collectFeed(rowKey,expectedKey){
  await page.waitFor(()=>document.querySelector('#indexPage:not(.hide) .mqh-browse'),{timeout:30000});
  await page.waitFor(()=>document.querySelector('.mqh-browse .mqh-card[data-id]')||document.querySelector('.mqh-browse-end:not([hidden])'),{timeout:30000});
  const feedKey=await page.raw.locator('.mqh-browse').getAttribute('data-browse');assert(feedKey&&(!expectedKey||feedKey===expectedKey),'J12 feed route differs');
  async function capture(){await checkActor();const snapshot=await page.evaluate(()=>({url:location.href,actor:window.ApiClient?.getCurrentUserId?.(),key:document.querySelector('.mqh-browse')?.dataset.browse,ids:[...document.querySelectorAll('.mqh-browse [data-id]')].map(x=>x.dataset.id),foreign:document.querySelectorAll('.mqh-root').length!==1||document.querySelectorAll('.mqh-browse').length!==1||document.querySelectorAll('.mqh-pop').length!==0,done:!!document.querySelector('.mqh-browse-end:not([hidden])')}));progress.lastFeedSnapshot=snapshot;progress.checkpoint?.('feed-snapshot',snapshot);const parts=new URL(snapshot.url).hash.split('?');assert(snapshot.key===feedKey&&norm(snapshot.actor)===norm(user.UserId)&&!snapshot.foreign&&parts[0]==='#/home'&&new URLSearchParams(parts[1]||'').get('mq')===snapshot.key,'J12 feed actor, foreign surface or route differs');validate(snapshot.ids);return snapshot;}
  const initial=await capture(),prior=feeds.findIndex(feed=>feed.key===feedKey&&!feed.duplicate&&feed.snapshots.length>0&&feed.snapshots.at(-1).done===true);
  if(prior>=0){const duplicate={rowKey,key:feedKey,duplicate:true,completedFeedIndex:prior,snapshots:[initial]};feeds.push(duplicate);return duplicate;}
  const snapshots=[initial];let done=initial.done;
  for(let n=0;!done&&n<99;n++){
   const sentinel=page.raw.locator('.mqh-browse-sentinel');assert(await sentinel.count()===1,'J12 feed sentinel missing');const before=snapshots.at(-1).ids.length;await sentinel.scrollIntoViewIfNeeded();await page.waitFor(count=>document.querySelectorAll('.mqh-browse [data-id]').length>count||!!document.querySelector('.mqh-browse-end:not([hidden])'),{timeout:30000},before);
   const snapshot=await capture();snapshots.push(snapshot);done=snapshot.done;
  }
  assert(done,'J12 feed did not reach end');const result={rowKey,key:feedKey,snapshots};feeds.push(result);return result;
 }
 for(let index=0;index<count;index++){
  await home(page,base,{phaseOrigin:homeRead.timeOrigin,context});await checkActor();
  const links=page.raw.locator('#indexPage:not(.hide) .mqh-root .mqh-row-link:visible,#indexPage:not(.hide) .mqh-root .mqh-more:visible,#indexPage:not(.hide) .mqh-root .mqh-svc-all:visible');assert(await links.count()===count,'J12 feed controls changed');
  const link=links.nth(index),rowKey=await link.evaluate(x=>x.closest('.mqh-row')?.dataset.row);await link.scrollIntoViewIfNeeded();await link.click();
  await collectFeed(rowKey);
 }
 async function returnControls(phase){await home(page,base,{phaseOrigin:homeRead.timeOrigin,context});await checkActor();const snapshot=await serviceControls();progress.checkpoint?.('service-controls-return',{phase,...snapshot});assert(norm(snapshot.actor)===norm(user.UserId)&&new URL(snapshot.url).hash==='#/home'&&JSON.stringify(semantic(snapshot.controls))===JSON.stringify(semantic(controls))&&snapshot.controls.every(x=>typeof x.controls==='string'&&x.controls),'J12 service control inventory changed');return snapshot;}
 async function openPanel(control,snapshot,required){
  const current=snapshot.controls[control.index],button=page.raw.locator(serviceSelector).nth(control.index);assert(current&&current.name===control.name&&current.kind===control.kind,'J12 current service control differs');await button.scrollIntoViewIfNeeded();if(await button.getAttribute('aria-expanded')!=='true')await button.click();
  await page.waitFor(({id,index,selector,required})=>{const button=document.querySelectorAll(selector)[index],panel=document.getElementById(id);return button?.getAttribute('aria-expanded')==='true'&&button.getAttribute('aria-controls')===id&&panel&&!panel.hidden&&panel.querySelector(required);},{timeout:15000},{id:current.controls,index:control.index,selector:serviceSelector,required});
  const panel=await page.evaluate(({id,index,selector})=>{const button=document.querySelectorAll(selector)[index],node=document.getElementById(id),section=button?.closest('.mqh-row[data-row="services"]');return{index,actor:window.ApiClient?.getCurrentUserId?.(),url:location.href,id,controlId:button?.getAttribute('aria-controls'),owned:!!node&&node.parentElement===section&&node.classList.contains('mqh-svc-panel'),idCount:[...document.querySelectorAll('[id]')].filter(x=>x.id===id).length,expanded:button?.getAttribute('aria-expanded'),hidden:node?.hidden,name:node?.querySelector('.mqh-svc-panel-head strong')?.textContent?.trim(),ids:[...node.querySelectorAll('[data-id]')].map(x=>x.dataset.id),allControls:node.querySelectorAll('.mqh-svc-all').length,moreControls:node.querySelectorAll('.mqh-more').length,foreign:document.querySelectorAll('.mqh-root').length!==1||document.querySelectorAll('.mqh-browse').length!==0||document.querySelectorAll('.mqh-pop').length!==0};},{id:current.controls,index:control.index,selector:serviceSelector});
  progress.lastServicePanel=panel;progress.checkpoint?.('service-panel',panel);assert(norm(panel.actor)===norm(user.UserId)&&new URL(panel.url).hash==='#/home'&&panel.controlId===current.controls&&panel.id===current.controls&&panel.owned&&panel.idCount===1&&panel.expanded==='true'&&!panel.hidden&&!panel.foreign&&panel.name===control.name&&panel.ids.length>0&&panel.allControls===1&&panel.moreControls===1,'J12 service panel missing, changed or malformed: '+control.name);validate(panel.ids);return panel;
 }
 for(const control of controls){
  const activationControls=await returnControls('service-'+control.index+'-all'),panel=await openPanel(control,activationControls,'.mqh-svc-all');panel.activationControls=activationControls;
  progress.trace.push({at:Date.now(),phase:'J12 child',action:'service-panel',index:control.index,name:control.name,ids:panel.ids.length});
  await page.raw.locator('#indexPage:not(.hide) .mqh-row[data-row="services"] .mqh-svc-panel:not([hidden]) .mqh-svc-all').click();const feed=await collectFeed('services','service:'+serviceNames[control.name]);const firstIndex=feeds.length-1;
  const moreControls=await returnControls('service-'+control.index+'-more'),morePanel=await openPanel(control,moreControls,'.mqh-more');assert(JSON.stringify(morePanel.ids)===JSON.stringify(panel.ids),'J12 service panel changed before More');
  const more=page.raw.locator('#indexPage:not(.hide) .mqh-row[data-row="services"] .mqh-svc-panel:not([hidden]) .mqh-more');await more.scrollIntoViewIfNeeded();await more.click();const moreFeed=await collectFeed('services','service:'+serviceNames[control.name]);panel.moreControlsSnapshot=moreControls;panel.morePanel=morePanel;panel.feedIndices=[firstIndex,feeds.length-1];panel.feedKey=feed.key;assert(moreFeed.key===feed.key,'J12 service controls opened different feeds');serviceProof.panels.push(panel);
 }
 progress.stage='complete';progress.checkpoint?.('visibility-complete',{expectedRows,missingRows,feeds:feeds.length,panels:serviceProof.panels.length});return Object.assign(progress,{oracle,homeRead,actualHome,expectedRows,missingRows,emptyRows,genreInventory,serviceInventory,serviceProof,feeds,scope:'Absent enabled slots require conservative same-actor native query bounds; ambiguous cases fail closed.'});
}
// F-01 deliberately uses the public full refresh, never navigation or clock changes.
// Its scheduler is pure so deadline failures can be checked without shortening the run.
function f01Schedule(start,index,now){
 assert(Number.isFinite(start)&&Number.isFinite(now)&&Number.isInteger(index)&&index>=1&&index<=45,'F01 invalid schedule');
 const due=start+index*20000;assert(now<=due+2000,'F01 missed 20-second refresh cadence');return Math.max(0,due-now);
}
function validateF01Snapshot(state,{actor,origin,expected,baselineKeys,oracle}){
 assert(norm(state.actor)===norm(actor)&&state.timeOrigin===origin&&state.sameRoot&&state.roots===1&&state.activeRoots===1&&state.url.endsWith('#/home'),'F01 document, actor, route or root changed');
 assert(!state.errors&&!state.skeletons&&!state.unhandled.length,'F01 row error, skeleton or unhandled rejection');
 const keys=state.rows.map(row=>row.key);assert(keys.length===new Set(keys).size,'F01 duplicate row key');
 for(const key of baselineKeys)assert(state.rows.some(row=>row.key===key&&row.ids.length),'F01 row vanished: '+key);
 for(const [key,pool] of Object.entries(expected)){const found=state.rows.filter(row=>row.key===key),allowed=new Set(pool.map(norm)),minimum=/^(genre|decade):/.test(key)?8:3;assert(found.length===1&&found[0].ids.length>=minimum&&found[0].ids.every(id=>allowed.has(norm(id))),'F01 independently expected row missing or outside pool: '+key);}
 for(const row of state.rows)assert(row.ids.length===new Set(row.ids.map(norm)).size,'F01 duplicate card in '+row.key);
 validateObservations(state.ids.map(id=>({id})),oracle,'F01');
}
function f01RowRequest(record,key,actor,genreIds={}){
 const url=new URL(record.url),q=url.searchParams;
 if(!(record.method==='GET'&&record.status===200&&/\/Items$/i.test(url.pathname)&&norm(q.get('userId'))===norm(actor)))return false;
 // Data.items reads 2 * requested + 12 when it must filter hidden libraries.
 // Accept only the exact direct/overfetch sizes, never an inventory scan.
 const limit=q.get('Limit');
 if(key==='recent')return ((q.get('IncludeItemTypes')==='Movie'&&['24','60'].includes(limit))||(q.get('IncludeItemTypes')==='Episode'&&['200','412'].includes(limit)))&&q.has('MinPremiereDate')&&q.has('MaxPremiereDate')&&q.get('SortBy')==='PremiereDate';
 if(!['24','60'].includes(limit)||q.get('EnableImages')==='false')return false;
 if(key.startsWith('genre:'))return q.get('IncludeItemTypes')==='Movie,Series'&&norm(q.get('GenreIds'))===norm(genreIds[key])&&!!genreIds[key]&&q.get('SortBy')==='Random';
 if(key.startsWith('decade:'))return q.get('IncludeItemTypes')==='Movie,Series'&&q.get('Years')===Array.from({length:10},(_,i)=>Number(key.slice(7))+i).join(',')&&q.get('MinCommunityRating')==='6'&&q.get('SortBy')==='Random';
 return ['latestMovies','latestShows'].includes(key)&&q.get('IncludeItemTypes')===(key==='latestMovies'?'Movie':'Series')&&q.get('SortBy')===(key==='latestMovies'?'DateCreated,SortName':'DateLastContentAdded,SortName')&&q.get('SortOrder')==='Descending';
}
async function f01Soak({page,base,progress={trace:[]}}){
 const user=await credentials(page);assert(user?.UserId,'F01 actor missing');
 const prefsPath=`/DisplayPreferences/velvetfin?userId=${user.UserId}&client=velvetfin`,rawReadPrefs=()=>apiGet(base,user,prefsPath),expectedPrefs=await rawReadPrefs(),readPrefs=async()=>{const actual=await rawReadPrefs();assertF01Preferences(actual,expectedPrefs);return actual;},settings=await apiGet(base,user,'/Velvetfin/Settings'),libraries=await inventory(base,user);
 const hidden=expectedPrefs.CustomPrefs?.libsCustom==='1'?(expectedPrefs.CustomPrefs.libsHidden||'').split(',').filter(Boolean):settings.defaultHidden;
 assert(Array.isArray(hidden),'F01 hidden-library setting missing');const oracle=membership(libraries,hidden),expected={};
 const context={userId:user.UserId,readPrefs,expectedPrefs,trace:[],label:'F01 soak'};
 const initial=await f01InitialHome(page,context);
 const root=initial.root;try{
 const configured=await page.evaluate(()=>JSON.parse(document.getElementById('velvetfin-config').textContent).rows),off=(expectedPrefs.CustomPrefs?.rowsOff||'').split(',');
 for(const [key,type,sort] of [['latestMovies','Movie','DateCreated,SortName'],['latestShows','Series','DateLastContentAdded,SortName']]){
  if(!configured.includes(key)||off.includes(key))continue;
  const body=await apiGet(base,user,'/Items?'+new URLSearchParams({userId:user.UserId,Recursive:'true',IncludeItemTypes:type,SortBy:sort,SortOrder:'Descending',Limit:'150000',EnableTotalRecordCount:'true'}));
  assert(Array.isArray(body.Items)&&body.Items.length===body.TotalRecordCount,'F01 independent row inventory incomplete');
  const ids=body.Items.map(item=>norm(item.Id)).filter(id=>oracle.allowed.includes(id));if(ids.length>=3)expected[key]=ids;
 }
 const genreIds={},enabled=key=>configured.includes(key)&&!off.includes(key),permit=new Set(oracle.allowed);
 async function nativeList(path,params){const body=await apiGet(base,user,'/'+path+'?'+new URLSearchParams({userId:user.UserId,Recursive:'true',Limit:'150000',EnableTotalRecordCount:'true',...params}));assert(Array.isArray(body.Items)&&body.Items.length===body.TotalRecordCount,'F01 independent inventory incomplete: '+path);return body.Items;}
 const media=(await nativeList('Items',{IncludeItemTypes:'Movie,Series,Episode',Fields:'Genres,PremiereDate,ProductionYear,CommunityRating,SeriesId'})).filter(item=>permit.has(norm(item.Id))),titles=media.filter(item=>item.Type==='Movie'||item.Type==='Series');
 if(enabled('recent')){const calendar=await page.evaluate(()=>{const d=new Date();return{year:d.getFullYear(),month:d.getMonth(),day:d.getDate()};}),start=Date.UTC(calendar.year,0,1),end=Date.UTC(calendar.year,calendar.month,calendar.day,23,59,59),inYear=item=>Date.parse(item.PremiereDate)>=start&&Date.parse(item.PremiereDate)<=end;
  const released=new Set(media.filter(item=>item.Type==='Episode'&&inYear(item)).map(item=>norm(item.SeriesId))),ids=titles.filter(item=>(item.Type==='Movie'&&inYear(item))||(item.Type==='Series'&&released.has(norm(item.Id)))).map(item=>norm(item.Id));if(ids.length>=3)expected.recent=ids;
 }
 if(enabled('decades'))for(const year of [1980,1990,2000,2010,2020]){const ids=titles.filter(item=>item.ProductionYear>=year&&item.ProductionYear<year+10&&item.CommunityRating>=6).map(item=>norm(item.Id));if(ids.length>=8)expected['decade:'+year]=ids;}
 if(enabled('genres'))for(const genre of await nativeList('Genres',{IncludeItemTypes:'Movie,Series'})){if(/^(tv movie|mini-?series)$/i.test(genre.Name))continue;assert(genre.Name&&genre.Id,'F01 malformed native genre');const ids=(await nativeList('Items',{IncludeItemTypes:'Movie,Series',GenreIds:genre.Id})).map(item=>norm(item.Id)).filter(id=>permit.has(id));if(ids.length>=8){expected['genre:'+genre.Name]=ids;genreIds['genre:'+genre.Name]=genre.Id;}}
 assert(Object.keys(expected).some(key=>key==='latestMovies'||key==='latestShows'),'F01 requires an independently eligible enabled latest row');
 const snapshot=()=>root.evaluate(node=>({sameRoot:node.isConnected&&node===document.querySelector('#indexPage:not(.hide) .mqh-root'),roots:document.querySelectorAll('.mqh-root').length,activeRoots:document.querySelectorAll('#indexPage:not(.hide) .mqh-root').length,actor:window.ApiClient?.getCurrentUserId?.(),timeOrigin:performance.timeOrigin,url:location.href,errors:node.querySelectorAll('.mqh-load-error').length,skeletons:node.querySelectorAll('.mqh-skel').length,unhandled:window.__vfUnhandled||[],rows:[...node.querySelectorAll('.mqh-row[data-row]')].map(row=>({key:row.dataset.row,ids:[...row.querySelectorAll('.mqh-card[data-id]')].map(card=>card.dataset.id)})),ids:[...node.querySelectorAll('[data-id]')].filter(card=>!card.closest('.mqh-row[data-row="libraries"]')).map(card=>card.dataset.id)}));
 const baseline=await snapshot(),baselineKeys=baseline.rows.filter(row=>row.ids.length).map(row=>row.key),rules={actor:user.UserId,origin:initial.timeOrigin,expected,baselineKeys,oracle};
 validateF01Snapshot(baseline,rules);
 await f01BaselineBoundary(page,user.UserId,async()=>{validateF01Snapshot(await snapshot(),rules);await readPrefs();});
 const counts=()=>({exceptions:page.exceptions.length,errors:page.console.filter(x=>x.type==='error').length,bad:page.badResponses.length,failed:page.failedRequests.length,duplicates:page.duplicates.length});
 const before=counts(),baselinePending=[...page.pendingByRequest.keys()].map(request=>({request,record:page.requestRecords.get(request),statusAtBaseline:page.requestRecords.get(request)?.status,pendingNow:()=>page.pendingByRequest.has(request)})).filter(entry=>entry.record),result=progress.f01Soak={requiredMs:900000,intervalMs:20000,requiredRefreshes:45,refreshes:0,vanished:0};
 const start=performance.now();
 try{for(let index=1;index<=45;index++){
  await sleep(f01Schedule(start,index,performance.now()));f01Schedule(start,index,performance.now());
  const requestStart=page.requests.length,completed=new Set(),pending=new Set();
  const response=raw=>{const record=page.requestRecords.get(raw.request());if(!record||!page.requests.slice(requestStart).includes(record)||!Object.keys(expected).some(key=>f01RowRequest(record,key,user.UserId,genreIds)))return;const task=raw.json().then(body=>{if(Array.isArray(body.Items)&&body.Items.length)completed.add(record);}).finally(()=>pending.delete(task));pending.add(task);task.catch(()=>{});};
  page.raw.on('response',response);
  try{
   const oldRows=await root.$(':scope > .mqh-rows');assert(oldRows,'F01 previous row container missing');
   try{await root.evaluate(node=>{if(!node.isConnected||typeof window.Velvetfin?.refresh!=='function')throw Error('F01 public refresh unavailable');window.Velvetfin.refresh();});
    await page.raw.waitForFunction(node=>!node.isConnected,oldRows,{timeout:15000});
   }finally{await oldRows.dispose();}
   try{await require('./lazy-settlement').settle(page,{...context,trace:[]});}catch{throw Error('F01 refresh settlement or context validation failed');}await f01CompleteResponses(pending);
   for(const key of Object.keys(expected))assert([...completed].some(record=>f01RowRequest(record,key,user.UserId,genreIds)),'F01 missing new successful row API request: '+key);
   const state=await snapshot();validateF01Snapshot(state,rules);const after=counts();if(JSON.stringify(after)!==JSON.stringify(before))throw Error(f01Diagnostics(before,after,page.failedRequests,page.duplicates,baselinePending));
   result.refreshes++;
  }finally{page.raw.off('response',response);}
 }
 result.elapsedMs=performance.now()-start;assert(result.elapsedMs>=900000&&result.refreshes===45,'F01 actual duration or refresh count insufficient');result.passed=true;return result;
 }finally{result.elapsedMs=performance.now()-start;}
 }finally{await root.dispose();}
}
function f01Diagnostics(before,after,failedRequests,duplicates,baselinePending=[]){
 const sha=value=>require('node:crypto').createHash('sha256').update(String(value)).digest('hex');
 const safe=(method,url)=>({method:/^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)$/.test(method)?method:null,pathname:f01DiagnosticRoute(url)});
 const failed=failedRequests.slice(before.failed).map(row=>safe(row.method,row.url)),duplicate=duplicates.slice(before.duplicates).map(row=>{const split=String(row.key||'').indexOf(' '),method=String(row.key||'').slice(0,split),url=String(row.key||'').slice(split+1);
  const pending=baselinePending.filter(entry=>entry.record.method===method&&entry.record.url===url).map(({request,record,statusAtBaseline,pendingNow})=>{let timing=null,failed=null,stillPending=null;try{const native=request.timing();timing=Number.isFinite(native.responseEnd)?native.responseEnd:null;}catch{}try{failed=!!request.failure();}catch{}try{stillPending=!!pendingNow();}catch{}return{startedAt:Number.isFinite(record.at)?record.at:null,statusAtBaseline:Number.isInteger(statusAtBaseline)?statusAtBaseline:null,statusNow:Number.isInteger(record.status)?record.status:null,responseEndMs:timing,failed,stillPending};});
  return{...safe(method,url),at:Number.isFinite(row.at)?row.at:null,urlSha256:sha(url),baselinePending:pending};});
 return 'F01 new console/network error or duplicate request: '+JSON.stringify({before,after,failed,duplicates:duplicate});
}
async function f01BaselineBoundary(page,actor,revalidate){
 const trace={};
 try{await require('./j28-theme-scope').settleBoundary(page,actor,trace);}
 catch(error){let current=null;try{current=await page.evaluate(()=>({timeOrigin:performance.timeOrigin,url:location.href,uid:window.ApiClient?.getCurrentUserId?.()||''}));}catch{}
  const reason=['pending requests did not settle','native networkidle timeout','document or actor changed','actor differs'].find(value=>String(error.message).includes(value))||'settlement failed';
  throw Error('F01 baseline boundary '+reason+': '+JSON.stringify(f01BoundaryDiagnostics(page,trace,current)));
 }
 await revalidate();
}
function f01BoundaryDiagnostics(page,trace,current){
 const sha=value=>require('node:crypto').createHash('sha256').update(String(value)).digest('hex'),origin=trace.origin;
 const pending=[...page.pendingByRequest.keys()].map((request,index)=>{const record=page.requestRecords.get(request)||{};let method=null,pathname='[unparseable]',responseEndMs=null,failed=null;
  try{const value=request.method();method=/^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)$/.test(value)?value:null;}catch{}
  try{pathname=f01DiagnosticRoute(request.url());}catch{}
  try{const value=request.timing().responseEnd;responseEndMs=Number.isFinite(value)?value:null;}catch{}
  try{failed=!!request.failure();}catch{}
  return{index,method,pathname,requestSha256:record.requestGuid?sha(record.requestGuid):null,startedAt:Number.isFinite(record.at)?record.at:null,status:Number.isInteger(record.status)?record.status:null,responseEndMs,failed,pending:true};
 });
 return{trackedPending:pending.length,boundaryPending:trace.pendingAtFailure?.count??null,documentStable:origin&&current?origin.timeOrigin===current.timeOrigin&&origin.url===current.url:null,actorStable:origin&&current?norm(origin.uid)===norm(current.uid):null,pending};
}
function assertF01Preferences(actual,expected){const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;assert(JSON.stringify(canonical(actual))===JSON.stringify(canonical(expected)),'F01 full saved preference record changed');}
function f01DiagnosticRoute(url){try{const pathname=new URL(url).pathname;return ['/Items','/Genres','/UserViews','/Velvetfin/Settings','/DisplayPreferences/velvetfin','/UserItems/Resume','/Shows/NextUp','/System/Info','/System/Info/Public'].includes(pathname)?pathname:'[other route]';}catch{return '[unparseable]';}}
async function f01InitialHome(page,context){
 let ready;try{ready=await page.raw.waitForFunction(actor=>{const roots=document.querySelectorAll('#indexPage:not(.hide) .mqh-root'),root=roots[0],rect=root?.getBoundingClientRect(),normalize=value=>String(value||'').replace(/-/g,'').toLowerCase();return roots.length===1&&!!rect&&rect.width>0&&getComputedStyle(root).display!=='none'&&location.hash==='#/home'&&normalize(window.ApiClient?.getCurrentUserId?.())===normalize(actor)?root:null;},context.userId,{timeout:45000});}catch{throw Error('F01 initial Home readiness failed');}
 const root=ready.asElement();assert(root,'F01 initial home root missing');
 const identity=node=>({sameRoot:node.isConnected&&node===document.querySelector('#indexPage:not(.hide) .mqh-root'),timeOrigin:performance.timeOrigin,url:location.href,actor:window.ApiClient?.getCurrentUserId?.()||''});
 try{const origin=await root.evaluate(identity);assert(origin.sameRoot&&norm(origin.actor)===norm(context.userId)&&new URL(origin.url).hash==='#/home','F01 initial home context changed');
  await require('./lazy-settlement').settle(page,{...context,trace:[]});const after=await root.evaluate(identity);assert(after.sameRoot&&after.timeOrigin===origin.timeOrigin&&after.url===origin.url&&norm(after.actor)===norm(origin.actor),'F01 initial home context changed');
  const state=await page.raw.evaluate(currentHomeState);assert(state.activeRoots===1&&state.skeletons===0,'F01 initial home is duplicated or unsettled');return{...state,root};
 }catch{await root.dispose();throw Error('F01 initial home settlement or context validation failed');}
}
async function f01CompleteResponses(pending){
 let timer;
 try{await Promise.race([Promise.all([...pending]),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error()),15000);})]);}
 catch{throw Error('F01 refresh response body completion failed');}
 finally{clearTimeout(timer);}
}
module.exports={run,restricted,childSurfaces,assertChildItems,membership,validateObservations,validatePersonal,currentHomeState,observeBrowseContinuation,home,f01Schedule,validateF01Snapshot,f01RowRequest,f01Soak,f01Diagnostics,f01BaselineBoundary,assertF01Preferences,f01BoundaryDiagnostics,f01InitialHome,f01CompleteResponses,verifySettingsPolicy};
