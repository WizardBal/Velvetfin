// proves: VF-0284, VF-0285, VF-0286, VF-0287, VF-0288, VF-0289, VF-0329, VF-0392, VF-0393, VF-0394
'use strict';
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const oracle=require('./j07-oracle');
const {norm}=oracle,assert=(ok,msg)=>{if(!ok)throw Error('J07: '+msg);};
const stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const same=(a,b)=>stable(a)===stable(b);
function params(url){const p={};for(const [k,v] of new URL(url).searchParams)p[k.toLowerCase()]=v;return p;}
function isHero(p,count){return p.fields?.toLowerCase().includes('providerids')&&Number(p.limit)>=count*3&&p.recursive==='true';}
function choose(records,predicate){return records.filter(r=>r.bound===true&&r.status===200&&r.method==='GET'&&predicate(params(r.url))&&Array.isArray(r.body?.Items));}
const latest=q=>q.sortby==='DateCreated'&&q.isplayed==='false';
const rated=q=>q.sortby==='Random'&&q.isplayed==='false'&&q.includeitemtypes==='Movie,Series';
const automaticSources=[
 ['auto','VF-0284',[q=>latest(q)&&q.includeitemtypes==='Movie',q=>q.sortby==='DateLastContentAdded'&&q.includeitemtypes==='Series',q=>rated(q)&&q.mincommunityrating==='7.2']],
 ['latest','VF-0285',[q=>latest(q)&&q.includeitemtypes==='Movie,Series']],
 ['random','VF-0286',[q=>rated(q)&&q.mincommunityrating==='6']]
];
function featuredWindow(records,visible,limit){
 // A visibility scan may overfetch. Only its first scoped window reaches Featured.
 const ordered=[...records].sort((a,b)=>Number(params(a.url).startindex||0)-Number(params(b.url).startindex||0));
 const items=new Map();
 for(const record of ordered)for(const item of record.body.Items){
  const id=norm(item.Id);
  if(visible.has(id)&&!items.has(id))items.set(id,item);
 }
 return [...items.values()].slice(0,limit);
}
function slides(snapshot,allowed){assert(snapshot.roots===1&&snapshot.activeRoots===1&&snapshot.ids.length>0,'fresh document does not have exactly one populated active root');assert(new Set(snapshot.ids.map(norm)).size===snapshot.ids.length,'duplicate slides');assert(snapshot.ids.every(id=>allowed.has(norm(id))),'slide is not authorized and visible');}
function boundRecord(row,{expectedOrigin,userId,navigation,chromium}){
 if(!row.mainFrame||row.documentEpoch!==1||row.requestAt<navigation.at||!(row.responseAt>=row.requestAt)||new URL(row.url).origin!==expectedOrigin||norm(params(row.url).userid)!==norm(userId)||row.actorTokenMatched!==true||row.headerError||row.bodyError)return false;
 return !chromium||!!row.native?.loaderId&&row.native.loaderId===row.native.nativeBody?.requestLoaderId&&!!row.native.frameId&&row.native.frameId===row.native.nativeBody?.responseFrameId;
}
async function capture(page,base,user,action){
 const expectedOrigin=new URL(base).origin,main=page.raw.mainFrame(),records=[],tasks=[],requests=new WeakMap(),navigation=[];
 const chromium=page.rigEnvironment?.engine==='chromium',native=chromium?await require('./native-body').observe(page,{origin:base,pattern:'/Items(?:\\?|$)',method:'GET'}):null;
 let epoch=0,pendingDocument=null;const sameDocument=[];const onNavigation=frame=>{if(frame!==main)return;if(!pendingDocument){sameDocument.push({at:Date.now(),url:frame.url()});return;}epoch++;navigation.push({epoch,at:Date.now(),url:frame.url(),documentRequest:pendingDocument});pendingDocument=null;};
 const onRequest=req=>{let frame;try{frame=req.frame();}catch{return;}const u=new URL(req.url());if(frame===main&&req.isNavigationRequest())pendingDocument={requestGuid:req._guid,url:req.url(),at:Date.now()};if(req.method()!=='GET'||u.origin!==expectedOrigin||!u.pathname.toLowerCase().endsWith('/items'))return;const row={method:req.method(),url:req.url(),requestGuid:req._guid,requestAt:Date.now(),documentEpoch:epoch,mainFrame:frame===main,frameUrl:frame.url()};requests.set(req,row);records.push(row);tasks.push(req.allHeaders().then(headers=>{row.actorTokenMatched=Object.values(headers).some(v=>String(v).includes(user.AccessToken))||u.searchParams.get('api_key')===user.AccessToken;},error=>{row.headerError=String(error);}));};
 const onResponse=response=>{const row=requests.get(response.request());if(!row)return;row.status=response.status();row.responseAt=Date.now();row.responseGuid=response._guid;const task=(async()=>{let bytes;if(native){const observed=await native.readResponse(response);assert(observed.nativeBody?.complete&&!observed.bodyError,'native CDP response body unavailable');row.native=observed;bytes=Buffer.from(observed.base64,'base64');}else{bytes=await response.body();row.native={nativeBody:{complete:true,noRefetch:true,readBy:'original Playwright response body'}};}row.bodyText=bytes.toString('utf8');row.sha256=sha(bytes);row.body=JSON.parse(row.bodyText);})().catch(error=>{row.bodyError=String(error);});tasks.push(task);};
 page.raw.on('framenavigated',onNavigation);page.raw.on('request',onRequest);page.raw.on('response',onResponse);
 try{await action();await page.waitFor(()=>document.querySelector('#indexPage:not(.hide) .mqh-root .mqh-slide[data-id]'),{timeout:45000});await page.raw.waitForLoadState('networkidle',{timeout:15000}).catch(()=>{});await Promise.all(tasks);if(native){await native.collect();assert(!native.captureErrors.length,'CDP capture errors');}assert(navigation.length===1&&new URL(navigation[0].url).origin===expectedOrigin&&new URL(navigation[0].documentRequest.url).origin===expectedOrigin&&navigation[0].documentRequest.at<=navigation[0].at,'reload did not commit one expected-origin main-frame document');for(const row of records){row.bound=boundRecord(row,{expectedOrigin,userId:user.UserId,navigation:navigation[0],chromium});}
  return {records,navigation,sameDocument,expectedOrigin,transport:chromium?'CDP original response body':'Playwright original response body'};
 }finally{page.raw.off('framenavigated',onNavigation);page.raw.off('request',onRequest);page.raw.off('response',onResponse);if(native)await native.close();}
}
async function run({page,base,e,credentials,apiGet,admin,call,config,home,selectSource,allowedDom,sleep}){
 const user=await credentials(page),a=await admin(base),configRoute='/Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration',prefRoute=`/DisplayPreferences/velvetfin?userId=${user.UserId}&client=velvetfin`;
 assert(user.UserId&&norm(user.UserId)===norm(page.nativeSessionBootstrap?.userId),'native actor differs from bootstrap');
 const get=route=>apiGet(base,user,route),beforeConfig=await apiGet(base,a,configRoute),beforePrefs=await get(prefRoute),historyKey='velvetfin:hero-seen:'+norm(user.UserId),historyBefore=await page.evaluate(key=>localStorage.getItem(key),historyKey);
 const sources=['j07-featured.js','j07-oracle.js','journeys-extra.js','allowed-items.js','native-body.js'].map(name=>{const file=path.join(__dirname,name);return{path:file,sha256:sha(fs.readFileSync(file))};});
 const proof=e.server.j07={actor:user.UserId,bootstrap:page.nativeSessionBootstrap,sources,original:{config:beforeConfig,prefs:beforePrefs,history:historyBefore},phases:[],created:[]};
 let failure;const created=[],favorites=[];
 const readItem=id=>get(`/Users/${user.UserId}/Items/${id}`);
 const favoriteRoute=id=>`/Users/${user.UserId}/FavoriteItems/${id}`;
 async function markFavorite(id){
  const original=(await readItem(id)).UserData?.IsFavorite===true;
  const state={id,original,marked:false,restored:false};favorites.push(state);
  if(!original)await call(base,user,'POST',favoriteRoute(id));
  state.marked=(await readItem(id)).UserData?.IsFavorite===true;
  assert(state.marked,'My List fixture did not persist on the server');
 }
 async function restoreFavorite(state){
  if(!state.original)await call(base,user,'DELETE',favoriteRoute(state.id));
  state.restored=((await readItem(state.id)).UserData?.IsFavorite===true)===state.original;
  assert(state.restored,'My List fixture was not restored');
 }
 async function saveConfig(patch){const desired={...beforeConfig,HeroCount:2,...patch};await call(base,a,'POST',configRoute,desired);const got=await apiGet(base,a,configRoute);assert(same(got,desired),'configuration server readback differs');return got;}
 async function savePrefs(value){await call(base,user,'POST',prefRoute,value);const got=await get(prefRoute);assert(same(got,value),'preference server readback differs');return got;}
 async function visibility(){const reads=[];const allowed=await require('./allowed-items').get({creds:user,fetch:async route=>{const body=await get(route);reads.push({route,body});return body;}});for(const read of reads.filter(x=>x.route.startsWith('/Items?')))assert(Array.isArray(read.body.Items)&&read.body.TotalRecordCount===read.body.Items.length,'visibility inventory incomplete');proof.visibility={policy:allowed.oracle,reads};return allowed;}
 async function reloadPhase(name,patch,source,allowed){
  const configuration=await saveConfig(patch),prefs=await savePrefs({...beforePrefs,CustomPrefs:{...beforePrefs.CustomPrefs,hero:source}});
  await page.evaluate(key=>localStorage.setItem(key,'[]'),historyKey);const timeOrigin=await page.evaluate(()=>performance.timeOrigin);
  const captureResult=await capture(page,base,user,()=>page.reload()),responses=captureResult.records;const after=await page.evaluate(()=>({origin:performance.timeOrigin,actor:window.ApiClient?.getCurrentUserId?.(),roots:document.querySelectorAll('.mqh-root').length,activeRoots:document.querySelectorAll('#indexPage:not(.hide) .mqh-root').length,ids:[...document.querySelectorAll('#indexPage:not(.hide) .mqh-root .mqh-slide[data-id]')].map(n=>n.dataset.id)}));
  assert(after.origin!==timeOrigin&&norm(after.actor)===norm(user.UserId)&&norm((await credentials(page)).UserId)===norm(user.UserId),'reload did not bind new document to actor');slides(after,allowed);
  const settings=await get('/Velvetfin/Settings'),postPrefs=await get(prefRoute),postConfig=await apiGet(base,a,configRoute);assert(same(postPrefs,prefs)&&same(postConfig,configuration),'server state changed during phase');
  assert((settings.heroCollection??settings.HeroCollection)===patch.HeroCollection&&(settings.heroTag??settings.HeroTag)===patch.HeroTag,'signed-in settings readback differs');
  const phase={name,configuration,prefs,settings,after,capture:{navigation:captureResult.navigation,sameDocument:captureResult.sameDocument,expectedOrigin:captureResult.expectedOrigin,transport:captureResult.transport},responses};proof.phases.push(phase);return phase;
 }
 try{
  const allowed=await visibility();const listing=await get(`/Items?userId=${user.UserId}&IncludeItemTypes=Movie&Recursive=true&ImageTypes=Backdrop&Fields=ProviderIds&Limit=150000`);assert(Array.isArray(listing.Items)&&listing.TotalRecordCount===listing.Items.length,'movie inventory incomplete');
  // The numbered fixture titles share a franchise even without provider IDs.
  const family='name:fixture movie';
  const movies=listing.Items.filter(x=>allowed.has(norm(x.Id))&&x.BackdropImageTags?.length&&/^Fixture Movie \d{5}$/.test(x.Name)&&oracle.franchise(x)===family);
  assert(movies.length>=8,'fixture needs eight visible backdrop movies in the numbered franchise');
  const groups=Array.from({length:4},(_,i)=>movies.slice(i*2,i*2+2));assert(new Set(groups.flat().map(x=>norm(x.Id))).size===8,'fixture members not distinct');
  const token='Rig J07 '+crypto.randomUUID(),names=[token+' Exact Extended Further',token+' Exact Extended',token+' Exact',token+' Other'];
  for(let i=0;i<names.length;i++){const made=await call(base,a,'POST','/Collections?name='+encodeURIComponent(names[i])+'&ids='+groups[i].map(x=>encodeURIComponent(x.Id)).join(','));assert(made.Id&&!created.some(x=>norm(x.Id)===norm(made.Id)),'collection creation missing unique ID');created.push({Id:made.Id,Name:names[i],members:groups[i].map(x=>x.Id)});proof.created=created;}
  // Probe Native search, not a presumed lexical or creation order. Preserve every
  // observed result; prefer a later exact match when Native offers one.
  proof.searchProbes=[];let witness=null,exactFirst=null;
  for(const fixture of created){const name=fixture.Name.toUpperCase(),route=`/Items?userId=${user.UserId}&IncludeItemTypes=BoxSet&Recursive=true&SearchTerm=${encodeURIComponent(name)}&Limit=10`,body=await get(route),sets=body.Items;assert(Array.isArray(sets),'native search probe malformed');const exact=sets.filter(x=>String(x.Name||'').toLowerCase()===name.toLowerCase());proof.searchProbes.push({route,body,exactId:exact[0]?.Id||null});if(sets.length>=2&&exact.length===1&&norm(exact[0].Id)===norm(fixture.Id)){const candidate={name,id:fixture.Id,firstId:sets[0].Id,exactFirst:norm(sets[0].Id)===norm(fixture.Id)};if(!candidate.exactFirst&&!witness)witness=candidate;if(candidate.exactFirst&&!exactFirst)exactFirst=candidate;}}
  witness=witness||exactFirst;assert(witness,'bounded Native searches found no ambiguous case-insensitive exact collection');proof.exactWitness=witness;
  const missing=token+' Missing',tag=token+' Missing Tag';await saveConfig({HeroCollection:names[0],HeroTag:tag});await page.reload();await home(page,base);
  for(const source of ['auto','latest','favorites','random','collection','tag']){await selectSource(page,base,source);const ids=await page.evaluate(()=>[...document.querySelectorAll('.mqh-slide')].map(x=>x.dataset.id));assert(ids.length>0,'empty source/fallback '+source);e.dom.push({source,ids});await allowedDom(page,base,await credentials(page));}
  for(let i=0;i<3;i++){await page.reload();await page.waitFor(()=>document.querySelector('.mqh-slide'));e.dom.push({reload:i,ids:await page.evaluate(()=>[...document.querySelectorAll('.mqh-slide')].map(x=>x.dataset.id))});}
  for(const [source,id,requests] of automaticSources){
   const count=7;
   const phase=await reloadPhase(source,{HeroCollection:missing,HeroTag:tag,HeroCount:count},source,allowed);
   const pools=requests.map(match=>choose(phase.responses,q=>isHero(q,count)&&match(q)));
   assert(pools.every(pool=>pool.length>0),'missing an original response for '+source);
   const items=pools.flatMap(pool=>featuredWindow(pool,allowed,count*3));
   const ids=oracle.verifyAutomatic({items,visible:allowed,count,ids:phase.after.ids});
   phase.automatic={requests:pools.flat().map(record=>record.requestGuid),ids};
   e.behaviorIds.push(id);
  }
  const marked=movies.slice(0,2).map(item=>item.Id),featuredTag='Rig Featured';
  proof.favorites=favorites;
  for(const id of marked)await markFavorite(id);
  const deliberate=[
   ['favorites','VF-0287',tag,q=>q.isfavorite==='true',marked],
   ['tag','VF-0289',featuredTag,q=>q.tags===featuredTag,[]]
  ];
  for(const [source,id,tagName,match,required] of deliberate){
   const count=12;
   const phase=await reloadPhase('deliberate-'+source,{HeroCollection:missing,HeroTag:tagName,HeroCount:count},source,allowed);
   const requests=choose(phase.responses,q=>isHero(q,count)&&q.sortby==='Random'&&q.includeitemtypes==='Movie,Series'&&match(q));
   assert(requests.length>0,'missing original Featured response for '+source);
   const items=featuredWindow(requests,allowed,count*3);
   const ids=oracle.verifyDeliberate({items,visible:allowed,count,ids:phase.after.ids,required});
   phase.deliberate={requests:requests.map(record=>record.requestGuid),ids,required};
   e.behaviorIds.push(id);
  }
  const count=2;
  for(const [label,name] of [['exact',witness.name],['first',token]]){
   const p=await reloadPhase(label,{HeroCollection:name,HeroTag:tag},'collection',allowed),search=choose(p.responses,q=>q.includeitemtypes==='BoxSet'&&q.searchterm===name&&q.limit==='10');assert(search.length===1,'ambiguous collection search not uniquely observed');const sets=search[0].body.Items,match=oracle.resolveCollection(sets,name);assert(sets.length>=2&&match,'collection search not ambiguous');if(label==='exact')assert(norm(match.Id)===norm(witness.id),'case-insensitive exact collection was not selected');else assert(!sets.some(x=>x.Name.toLowerCase()===name.toLowerCase())&&norm(match.Id)===norm(sets[0].Id),'first-result fixture is not search-only');
   const fixture=created.find(x=>norm(x.Id)===norm(match.Id));assert(fixture,'search chose an unowned collection');const member=choose(p.responses,q=>norm(q.parentid)===norm(match.Id)&&q.sortby==='Random'&&isHero(q,count));assert(member.length===1,'selected collection member request missing');const readback=await get(`/Items?userId=${user.UserId}&ParentId=${match.Id}&Recursive=true&Fields=ProviderIds&Limit=150000`);assert(readback.TotalRecordCount===readback.Items.length&&same(readback.Items.map(x=>norm(x.Id)).sort(),fixture.members.map(norm).sort()),'collection server membership differs from owned fixture');
   const members=member[0].body.Items,eligible=oracle.eligible(members,allowed);
   assert(eligible.length===count&&eligible.every(item=>oracle.franchise(item)===family),'collection response must contain both eligible franchise siblings');
   p.collection={search:sets,chosen:match.Id,exactFirst:norm(sets[0].Id)===norm(match.Id),readback,franchise:family};
   oracle.verifyCollection({sets,name,members,visible:allowed,history:[],count,now:Date.now(),ids:p.after.ids,requestedParent:params(member[0].url).parentid});
   assert(p.after.ids.every(id=>fixture.members.map(norm).includes(norm(id))),'collection rendered outside server fixture');
  }
  e.behaviorIds.push('VF-0288','VF-0329','VF-0393');
  for(const [label,source] of [['missing','collection'],['tag','tag']]){
   const p=await reloadPhase(label,{HeroCollection:missing,HeroTag:tag},source,allowed),queries=choose(p.responses,q=>isHero(q,count)),random=queries.filter(r=>{const q=params(r.url);return q.sortby==='Random'&&q.includeitemtypes==='Movie,Series'&&!q.tags&&!q.isplayed&&!q.mincommunityrating&&!q.searchterm;});assert(random.length,'fallback random GET missing');let sourceItems=[];
   if(source==='collection'){const search=choose(p.responses,q=>q.includeitemtypes==='BoxSet'&&q.searchterm===missing&&q.limit==='10');assert(search.length===1&&search[0].body.Items.length===0,'missing collection did not return empty search');}else{const tagged=queries.filter(r=>params(r.url).tags===tag);assert(tagged.length&&tagged.every(r=>r.body.Items.length===0),'tag query not observed empty');sourceItems=tagged.flatMap(r=>r.body.Items);}
   const all=random.flatMap(r=>r.body.Items);oracle.verifyFallback({source,search:[],tag:sourceItems,randomItems:all,visible:allowed,count,ids:p.after.ids,randomRequest:{sortBy:'Random',includeItemTypes:'Movie,Series'}});p.fallback={randomRequests:random.map(r=>r.requestGuid),responseIds:all.map(x=>x.Id)};e.behaviorIds.push(source==='collection'?'VF-0392':'VF-0394');
  }
 }catch(error){failure=error;throw error;}finally{
  const cleanup=[
   ...favorites.map(state=>['favorite '+state.id,()=>restoreFavorite(state)]),
   ['config',async()=>{await call(base,a,'POST',configRoute,beforeConfig);assert(same(await apiGet(base,a,configRoute),beforeConfig),'config restoration readback differs');}],
   ['preferences',async()=>{await call(base,user,'POST',prefRoute,beforePrefs);assert(same(await get(prefRoute),beforePrefs),'preferences restoration readback differs');}],
   ['history',async()=>{await page.evaluate(({key,value})=>value===null?localStorage.removeItem(key):localStorage.setItem(key,value),{key:historyKey,value:historyBefore});assert(await page.evaluate(key=>localStorage.getItem(key),historyKey)===historyBefore,'history restoration differs');}],
   ['collections',async()=>{for(const item of created){const current=await apiGet(base,a,`/Users/${a.UserId}/Items/${item.Id}`);assert(current.Type==='BoxSet'&&current.Name===item.Name,'refusing to delete non-owned collection');await call(base,a,'DELETE',`/Items/${item.Id}`);const after=await apiGet(base,a,'/Items?Recursive=true&IncludeItemTypes=BoxSet&SearchTerm='+encodeURIComponent(item.Name)+'&Limit=100');assert(!after.Items.some(x=>norm(x.Id)===norm(item.Id)),'owned collection still exists after cleanup');}}]
  ];
  const errors=[];
  for(const [name,fn] of cleanup)try{await fn();}catch(err){errors.push(name+': '+String(err));}
  proof.restoration={errors,complete:!errors.length};
  if(errors.length)throw Error('J07 restoration failed: '+errors.join('; ')+(failure?'; original: '+String(failure):''));
 }
}
module.exports={run,params,isHero,choose,slides,boundRecord,featuredWindow};








