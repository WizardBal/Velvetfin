/* Real DTO transport and real native/owned DOM consumption for the B.5 corpus. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const corpus=require('./server-string-corpus'),native=require('./native-session');
const {deliveryMatches,mutationHeaders}=require('./server-string-proof');
const noContent=require('./native-no-content-observer');
const directBodies=require('./native-body');
const {sleep}=require('./playwright'),{expectedNative}=require('./run');
const assert=(condition,message)=>{if(!condition)throw Error(message);};
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const norm=value=>String(value).replace(/-/g,'').toLowerCase();
const canonical=value=>JSON.stringify(value&&typeof value==='object'?Array.isArray(value)?value.map(item=>JSON.parse(canonical(item))):Object.fromEntries(Object.keys(value).sort().map(key=>[key,JSON.parse(canonical(value[key]))])):value);
const safeUrl=value=>{const url=new URL(value);for(const key of [...url.searchParams.keys()])if(/^(api_?key|token|access_token)$/i.test(key))url.searchParams.set(key,'REDACTED');return url.href;};
const safeRequest=row=>({...row,url:safeUrl(row.url),body:/AuthenticateByName/.test(row.url)?'REDACTED_AUTH':row.body});
const NATIVE=new Set(['studios','tags','collection names','usernames','person names']);
const GUID='7ec9b8b8-51c5-4462-bad0-63ba142c905e';
const rawRecord=page=>({requests:page.requests.map(safeRequest),console:page.console,exceptions:page.exceptions,badResponses:page.badResponses,sockets:page.sockets,failedRequests:page.failedRequests.map(row=>({...row,url:safeUrl(row.url)})),native204Base:page.native204Base,native204Observations:page.native204Observations||[]});
function native204Limitations(raw){
 const accepted=[];let base;try{base=new URL(raw.native204Base);}catch{return accepted;}
 for(const failure of raw.failedRequests){
  let url;try{url=new URL(failure.url);}catch{continue;}
  if(failure.error!=='net::ERR_ABORTED'||failure.method!=='POST'||url.origin!==base.origin||url.pathname!==base.pathname.replace(/\/$/,'')+'/Sessions/Capabilities/Full')continue;
  const matches=raw.requests.filter(request=>request.nativeRequestGuid===failure.nativeRequestGuid&&request.nativeResponseGuid===failure.nativeResponseGuid&&request.nativeRequestGuid&&request.nativeResponseGuid&&request.url===failure.url&&request.method==='POST'&&request.status===204&&request.transportFailure==='net::ERR_ABORTED'&&request.responseObservedAt<=request.transportFailedAt&&!request.transportFinishedAt);
  if(matches.length!==1)continue;const request=matches[0],stack=request.initiatorStack||'';
  if(!/\/web\/node_modules\.jellyfin-apiclient\.bundle\.js/.test(stack)||!/\/web\/main\.jellyfin\.bundle\.js/.test(stack)||/\/velvetfin\//i.test(stack))continue;
  const native=raw.native204Observations.filter(row=>row.kind==='native-successful-204-no-content'&&row.url===failure.url&&row.method==='POST'&&row.status===204&&(row.bodyIsNull===true||row.testClone?.complete===true&&row.testClone.bytes===0&&row.testClone.sha256===hash(Buffer.alloc(0))&&row.originalBodyUsedAfterClone===false&&!row.cloneError)&&row.bodyUsed===false&&row.nativeUIBodyReadClaimed===false&&Math.abs(row.startedAt-request.at)<=100&&Math.abs(row.fulfilledAt-request.responseObservedAt)<=100);
  if(native.length!==1)continue;
  accepted.push({kind:'native204-transport-limitation',scope:'Successful native no-content ACK; no console/HTTP/exception/rejection error is waived.',failure,request,nativeResponse:native[0]});
 }return accepted;
}
function rawClean(page,raw){
 // Every other failed request still blocks. This classification never admits
 // a console/HTTP error, exception, unhandled rejection, or Velvetfin frame.
 const accepted=native204Limitations(raw);
 return !raw.exceptions.length&&!raw.badResponses.length&&Array.isArray(raw.unhandledRejections)&&!raw.unhandledRejections.length&&raw.failedRequests.length===accepted.length&&!raw.console.some(entry=>entry.type==='error'||entry.type==='warning'&&!expectedNative(page,entry));
}
async function captureTransport(page,base,userId){
 page.native204Base=new URL(base).href;page.native204Observations=[];await page.raw.exposeFunction('__velvetfinObserveNative204',row=>{if(Array.isArray(row.cloneBytes)){row.testClone={complete:true,bytes:row.cloneBytes.length,sha256:hash(Buffer.from(row.cloneBytes)),scope:'Actual bytes read by TEST clone only; native original body is not read.'};delete row.cloneBytes;}page.native204Observations.push(row);});await page.context.addInitScript(noContent.install,{origin:new URL(base).origin,userId});
 page.raw.on('request',request=>{const row=page.requestRecords.get(request);if(row)row.nativeRequestGuid=request._guid;});
 page.raw.on('response',response=>{const row=page.requestRecords.get(response.request());if(row){row.nativeResponseGuid=response._guid;row.responseObservedAt=Date.now();}});
 page.raw.on('requestfinished',request=>{const row=page.requestRecords.get(request);if(row)row.transportFinishedAt=Date.now();});
 page.raw.on('requestfailed',request=>{const row=page.requestRecords.get(request),failed=page.failedRequests.findLast(failure=>failure.url===request.url()&&!failure.nativeRequestGuid);if(row){row.transportFailedAt=Date.now();row.transportFailure=request.failure()?.errorText;}if(failed&&row)Object.assign(failed,{nativeRequestGuid:row.nativeRequestGuid,nativeResponseGuid:row.nativeResponseGuid,method:row.method,requestAt:row.at});});
}
async function flushNoContent(page){await page.captureInitiators();await page.evaluate(()=>Promise.allSettled([...(window.__velvetfinNative204Pending||[])]));}
async function until(check,message,timeout=45000){const end=Date.now()+timeout;do{const value=await check();if(value)return value;await sleep(100);}while(Date.now()<end);throw Error(message);}
async function call(base,auth,method,route,body){
 const startedAt=Date.now();
 const response=await fetch(new URL(route.replace(/^\//,''),base.endsWith('/')?base:base+'/'),{method,signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json',Authorization:`MediaBrowser Client="VelvetfinStringCorpus", Device="owned-local-fixture", DeviceId="${auth?.device||'observer'}", Version="1.0"${auth?.token?`, Token="${auth.token}"`:''}`},body:body===undefined?undefined:JSON.stringify(body)});
 const raw=Buffer.from(await response.arrayBuffer());if(auth?.trace)auth.trace.push({url:safeUrl(new URL(route.replace(/^\//,''),base.endsWith('/')?base:base+'/').href),method,status:response.status,startedAt,finishedAt:Date.now(),bytes:raw.length,sha256:hash(raw),requestBodySha256:body===undefined?null:hash(JSON.stringify(body))});assert(response.ok,'Real fixture HTTP failed: '+method+' '+route.split('?')[0]+' '+response.status);
 return{status:response.status,body:raw.length?JSON.parse(raw.toString('utf8')):null,sha256:hash(raw)};
}
async function authenticate(base,person){
 const device='string-corpus-'+crypto.randomUUID(),value=await call(base,{device},'POST','Users/AuthenticateByName',{Username:person.Name,Pw:person.Password});
 assert(value.body.User?.Id&&value.body.ServerId&&value.body.AccessToken,'Actual authentication lacks user/server/token');
 return{device,uid:value.body.User.Id,serverId:value.body.ServerId,token:value.body.AccessToken,source:{status:value.status,userId:value.body.User.Id,serverId:value.body.ServerId,tokenSha256:hash(value.body.AccessToken)}};
}
const prefsRoute=auth=>'DisplayPreferences/velvetfin?userId='+encodeURIComponent(auth.uid)+'&client=velvetfin';
async function state(base,user,admin,itemId){
 const preferences=(await call(base,user,'GET',prefsRoute(user))).body,configuration=(await call(base,admin,'GET','Plugins/'+GUID+'/Configuration')).body,identity=(await call(base,user,'GET','Users/'+user.uid)).body;
 let userData=null,itemMetadata=null;if(itemId){const item=(await call(base,user,'GET','Users/'+user.uid+'/Items/'+itemId)).body;userData=Object.fromEntries(['IsFavorite','Played','PlaybackPositionTicks','PlayCount','LastPlayedDate'].filter(key=>Object.hasOwn(item.UserData||{},key)).map(key=>[key,item.UserData[key]]));itemMetadata=Object.fromEntries(['Id','Type','Name','SeriesName','Overview','Genres','Tags','Studios','People'].filter(key=>Object.hasOwn(item,key)).map(key=>[key,item[key]]));}
 return{preferences,configuration,userName:identity.Name,userData,itemMetadata};
}
function ordinary(value){return typeof value==='string'&&value.trim()&&!/[<>]/.test(value);}
function safeCollectionMember(item){
 const plain=(value,max)=>typeof value==='string'&&value.length<=max&&!/[<>]/.test(value);
 return item.Type==='Movie'&&ordinary(item.Name)&&plain(item.Name,60)&&plain(item.Overview||'',300)&&(item.Genres||[]).every(value=>plain(value,40))&&(item.Tags||[]).every(value=>plain(value,40))&&(item.Studios||[]).every(value=>plain(value.Name,40))&&(item.People||[]).every(value=>plain(value.Name,40));
}
async function choose(base,user,family,requestedValue,admin,fixture={}){
 const get=async route=>(await call(base,user,'GET',route)).body;
 if(family==='usernames'){const userDto=await get('Users/'+user.uid);assert(ordinary(userDto.Name)&&userDto.Name!==requestedValue&&userDto.Policy?.IsAdministrator===true,'Fixture administrator has no distinct plain real native name');return{id:user.uid,itemId:null,original:userDto.Name,route:'web/#/dashboard/users/'+encodeURIComponent(user.uid)+'/profile',selector:'#txtUserName',targets:[0,1],native:true,readOnlyEditor:true};}
 if(family==='library names'){
  const views=await get('Users/'+user.uid+'/Views'),view=views.Items.find(item=>ordinary(item.Name)&&item.Name!==requestedValue&&(!item.CollectionType||['movies','tvshows','homevideos','musicvideos','mixed'].includes(item.CollectionType)));assert(view,'No actual distinct named feed-library DTO');
  return{id:view.Id,itemId:null,original:view.Name,route:'web/#/home',selector:'.mqx-chips[aria-label="Libraries"] .mqx-chip > span:last-child',targets:[0],library:true};
 }
 const allowed=await require('./allowed-items').get({creds:{UserId:user.uid,AccessToken:user.token},fetch:get});
 if(family==='collection names'){
  assert(admin,'An owned real BoxSet fixture requires the fixture administrator');
  const movies=(await get('Items?userId='+user.uid+'&Recursive=true&IncludeItemTypes=Movie&Limit=1000&Fields=Overview,Genres,Studios,People,Tags,Path')).Items||[];let member;
  for(const candidate of movies){if(!allowed.has(norm(candidate.Id)))continue;const actual=await get('Users/'+user.uid+'/Items/'+candidate.Id);if(safeCollectionMember(actual)){member=actual;break;}}
  assert(member,'No actual authorized safe movie exists for an isolated collection fixture');
  const originalCollections=(await get('Items?userId='+user.uid+'&IncludeItemTypes=BoxSet&Recursive=true&Limit=10000')).Items.map(item=>({Id:item.Id,Name:item.Name})).sort((a,b)=>a.Id.localeCompare(b.Id));
  const name='Velvetfin B5 owned '+crypto.randomUUID(),created=await call(base,admin,'POST','Collections?name='+encodeURIComponent(name)+'&ids='+encodeURIComponent(member.Id));
  assert(typeof created.body?.Id==='string'&&/^[a-f0-9-]{32,36}$/i.test(created.body.Id),'Real Jellyfin collection creation returned no usable ID');
  fixture.collection={id:created.body.Id,name,memberId:member.Id,originalCollections,createdStatus:created.status,createdBodySha256:created.sha256,memberMetadata:Object.fromEntries(['Id','Type','Name','Overview','Genres','Tags','Studios','People'].filter(key=>Object.hasOwn(member,key)).map(key=>[key,member[key]]))};
  const run=process.env.VELVETFIN_RIG_RUN,memberPath=member.Path&&path.resolve(member.Path),library=run&&path.resolve(run,'library');
  assert(memberPath&&library&&!path.relative(library,memberPath).startsWith('..')&&!path.isAbsolute(path.relative(library,memberPath))&&fs.statSync(memberPath).isFile(),'Safe member media path is not inside this owned fixture library');
  fixture.collection.memberMedia={path:memberPath,sha256:hash(fs.readFileSync(memberPath))};
  let last=null,stable=0;fixture.collection.aggregationPolls=[];const names=list=>[...new Set(list)].sort();
  const actual=await until(async()=>{const current=await get('Users/'+user.uid+'/Items/'+fixture.collection.id),tasks=(await call(base,admin,'GET','ScheduledTasks')).body,scan=tasks.filter(task=>task.Key==='RefreshLibrary'),fingerprint=hash(JSON.stringify(Object.fromEntries(['Id','Type','Name','Genres','Tags','Studios','People'].filter(key=>Object.hasOwn(current,key)).map(key=>[key,current[key]]))));
   const aggregated=canonical(names(current.Genres||[]))===canonical(names(member.Genres||[]))&&canonical(names((current.Studios||[]).map(row=>row.Name)))===canonical(names((member.Studios||[]).map(row=>row.Name))),idle=scan.length===1&&scan[0].State==='Idle';stable=aggregated&&idle&&fingerprint===last?stable+1:0;last=fingerprint;fixture.collection.aggregationPolls.push({at:Date.now(),fingerprint,aggregated,scanState:scan[0]?.State,stablePolls:stable});return stable>=3&&current;
  },'Owned collection native metadata aggregation did not become stable with an idle scan',60000);assert(actual.Id===fixture.collection.id&&actual.Type==='BoxSet'&&actual.Name===name,'Actual created collection DTO does not match its owned fixture identity');
  return{id:actual.Id,itemId:actual.Id,original:actual.Name,route:'web/#/details?id='+encodeURIComponent(actual.Id),selector:'#itemDetailPage .nameContainer, #itemDetailPage h1',targets:[1],native:true};
 }
 if(family==='names'){
  const resumes=(await get('Users/'+user.uid+'/Items/Resume?Limit=100&Fields=Overview,Genres')).Items||[];
  const item=resumes.find(item=>allowed.has(norm(item.Id))&&item.Type==='Movie'&&ordinary(item.Name)&&item.Name!==requestedValue);
  if(item)return{id:item.Id,itemId:item.Id,original:item.Name,route:'web/#/home',selector:'.mqh-row[data-row="continue"] .mqh-card[data-id="'+item.Id+'"] .mqh-meta-line strong',targets:[0,1],ownedName:true};
  // Poster cards expose the actual name as text only when their real DTO lacks
  // a poster. Do not remove image tags or manufacture a missing-image fixture.
  const movies=(await get('Items?userId='+user.uid+'&Recursive=true&IncludeItemTypes=Movie&SortBy=DateCreated,SortName&SortOrder=Descending&Limit=1000')).Items||[];
  const popup=movies.find(item=>allowed.has(norm(item.Id))&&ordinary(item.Name)&&item.Name!==requestedValue&&!item.ImageTags?.Logo);
  if(popup)return{id:popup.Id,itemId:popup.Id,original:popup.Name,route:'web/#/home?mq=latestMovies',selector:'.mqh-pop .mqh-pop-title',targets:[0,1],hover:true,ownedName:true,omissionContainer:'.mqh-pop'};
  const fallback=movies.find(item=>allowed.has(norm(item.Id))&&ordinary(item.Name)&&item.Name!==requestedValue&&!item.ImageTags?.Primary&&!item.SeriesPrimaryImageTag);
  assert(fallback,'No real resumable movie or authorized image-free movie provides an owned text label');
  return{id:fallback.Id,itemId:fallback.Id,original:fallback.Name,route:'web/#/home?mq=latestMovies',selector:'.mqh-browse .mqh-card[data-id="'+fallback.Id+'"] .mqh-art-text',targets:[0,1],ownedName:true};
 }
 const query='Items?userId='+user.uid+'&Recursive=true&IncludeItemTypes='+encodeURIComponent(family==='collection names'?'BoxSet':['overviews','genres'].includes(family)?'Movie':'Movie,Series,Episode')+'&Limit=1000&Fields=Overview,Genres,Studios,People,Tags,ParentId';
 const items=(await get(query)).Items||[];
 // A real Movie has the same native metadata consumers without an unrelated
 // episode/specials lifecycle; no DTO fields are synthesized.
 items.sort((a,b)=>family==='person names'?Number(b.Type==='Episode')-Number(a.Type==='Episode'):Number(b.Type==='Movie')-Number(a.Type==='Movie'));
 for(const item of items){
  if(!allowed.has(norm(item.Id))||!ordinary(item.Name))continue;
  const detail=await get('Users/'+user.uid+'/Items/'+item.Id);let original;
  if(family==='overviews')original=detail.Overview;
  else if(family==='genres')original=detail.Genres?.find(value=>ordinary(value)&&value!==requestedValue);
  else if(family==='studios')original=detail.Studios?.find(row=>ordinary(row.Name)&&row.Name!==requestedValue)?.Name;
  else if(family==='tags')original=detail.Tags?.find(value=>ordinary(value)&&value!==requestedValue);
  else if(family==='person names')original=detail.People?.find(row=>ordinary(row.Name)&&row.Name!==requestedValue)?.Name;
  else if(family==='collection names')original=detail.Name;
  if(!ordinary(original)||original===requestedValue)continue;
  const native=NATIVE.has(family),selector=family==='studios'?'#itemDetailPage .itemDetailsGroup a[href*="studioId="]':family==='tags'?'#itemDetailPage .itemTags a[href*="type=tag"]':family==='person names'?'#itemDetailPage #castContent .personCard[data-type="Actor"] .cardText-first':'#itemDetailPage .nameContainer, #itemDetailPage h1';
  return{id:item.Id,itemId:item.Id,original,route:native?'web/#/details?id='+encodeURIComponent(item.Id):'web/#/home?mq=latestMovies',selector:native?selector:'.mqh-pop[data-id="'+item.Id+'"] '+(family==='overviews'?'.mqh-pop-overview':'.mqh-pop-genres'),omissionContainer:!native?'.mqh-pop[data-id="'+item.Id+'"]':null,nativeDialog:['studios','tags'].includes(family)?'details':family==='person names'?'cast':null,native,hover:!native,targets:family==='overviews'?[0,1]:family==='genres'?[0]:family==='person names'?[0]:[1]};
 }
 throw Error('No actual authorized DTO with the required real '+family+' field; no field is fabricated');
}
function applicable(target,url,body){
 const pathname=new URL(url).pathname;
 if(target.endpoint==='UserViews')return /\/(?:UserViews|Users\/[^/]+\/Views)$/.test(pathname);
 if(target.endpoint==='User')return /\/Users\/[^/]+$/.test(pathname);
 if(target.endpoint==='Users/Me')return /\/Users\/Me$/.test(pathname);
 if(target.endpoint==='UserItem')return /\/Users\/[^/]+\/Items\/[^/]+$/.test(pathname);
 if(target.endpoint==='Genres')return /\/Genres$/.test(pathname);
 return Array.isArray(body?.Items)&&/\/(?:Items|Resume|NextUp|Latest)$/.test(pathname);
}
async function prepareSurface(page,spec,base,forceReload=false,emptyExpected=false){
 // Finish native setup requests before this test deliberately changes document.
 // An aborted native capability POST is retained as a failure, never waived.
 await page.raw.waitForLoadState('networkidle',{timeout:20000});
 await flushNoContent(page);
 await page.navigate(new URL(spec.route,base).href);
 if(forceReload){await page.raw.waitForLoadState('networkidle',{timeout:20000});await flushNoContent(page);await page.reload();}
 if(spec.library){await page.waitFor(()=>document.querySelector('.mqx-hbtn'));await page.click('.mqx-hbtn');await page.waitFor(()=>document.querySelector('.mqx-panel'));const toggle=page.raw.locator('.mqx-panel button[aria-controls="mqx-sec-libraries"]');if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();}
 if(spec.hover){await page.raw.mouse.move(1,1);await page.waitFor(()=>!document.querySelector('.mqh-pop'));const card=page.raw.locator('.mqh-browse .mqh-card[data-id="'+spec.id+'"]');await card.waitFor({state:'visible',timeout:45000});await card.scrollIntoViewIfNeeded();await card.hover();await page.waitFor(id=>document.querySelector('.mqh-pop[data-id="'+id+'"]'),{timeout:20000},spec.id);}
 await page.raw.locator(emptyExpected&&spec.omissionContainer?spec.omissionContainer:spec.selector).first().waitFor({state:'attached',timeout:45000});
 if(spec.native)await page.raw.locator(spec.selector).first().scrollIntoViewIfNeeded();
}
async function literal(page,selector,value,allowEmpty,original=null,nativeSurface=false,omissionContainer=null){
 return page.raw.evaluate(({selector,value,allowEmpty,original,nativeSurface,omissionContainer})=>{
  const roots=[...document.querySelectorAll(selector)],nodes=roots.flatMap(root=>[root,...root.querySelectorAll('*')]),visible=node=>{const box=node.getBoundingClientRect();return box.width>0&&box.height>0&&!node.closest('.hide,[hidden]');};
  const matches=nodes.filter(node=>visible(node)&&(node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement?node.value===value:node.childElementCount===0&&node.textContent===value));
  const retainedLiteralNodes=nodes.filter(node=>node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement?node.value===value:node.childElementCount===0&&node.textContent===value);
  const omitted=!roots.length&&allowEmpty&&omissionContainer?document.querySelector(omissionContainer):null;
  const oldLabelCount=original===null?null:(omitted?[omitted,...omitted.querySelectorAll('*')]:nodes).filter(node=>node.childElementCount===0&&node.textContent===original).length;
  const container=roots[0]||omitted,empty=allowEmpty&&!!container&&oldLabelCount===0&&(!!omitted||nativeSurface||!nodes.some(node=>visible(node)&&((node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement)?node.value.trim():node.childElementCount===0&&node.textContent.trim())));
  const overflowEvidence=document.documentElement.scrollWidth>innerWidth+2?[...document.querySelectorAll('body *')].map(node=>{const box=node.getBoundingClientRect();if(box.width<=0||box.right<=innerWidth+2)return null;const style=getComputedStyle(node);return{tag:node.tagName,id:node.id,className:String(node.className).slice(0,180),left:box.left,right:box.right,width:box.width,position:style.position,overflowX:style.overflowX,transform:style.transform};}).filter(Boolean).slice(0,20):[];
  return{matched:matches.length>0&&(!allowEmpty||oldLabelCount===0),matchCount:matches.length,retainedLiteralNodeCount:retainedLiteralNodes.length,hiddenLiteralNodeCount:retainedLiteralNodes.filter(node=>!visible(node)).length,texts:matches.map(node=>node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement?node.value:node.textContent),emptyOutcome:empty?{kind:'specific native/owned label omitted after changed DTO',fieldNodeOmitted:!!omitted,fieldSelector:selector,containerSelector:omitted?omissionContainer:selector,containerPresent:true,originalLabelCount:oldLabelCount}:null,oldLabelCount,containerPresent:!!container,roots:document.querySelectorAll('.mqh-root').length,panels:document.querySelectorAll('.mqx-panel:not(.is-leaving)').length,xss:!!window.__velvetfinXss||!!window.__vfXss,unhandled:window.__vfUnhandled||[],viewport:{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,scrollX,rootOverflowX:getComputedStyle(document.documentElement).overflowX,bodyOverflowX:getComputedStyle(document.body).overflowX,scrollingElement:document.scrollingElement?.tagName,overflowEvidence},body:{display:getComputedStyle(document.body).display,visibility:getComputedStyle(document.body).visibility,height:document.body.getBoundingClientRect().height},unsafeDescendants:new Set(roots.flatMap(node=>[...(node.matches('script,style,iframe,[onload],[onerror]')?[node]:[]),...node.querySelectorAll('script,style,iframe,[onload],[onerror]')])).size};
 },{selector,value,allowEmpty,original,nativeSurface,omissionContainer});
}
async function run({browser,base,people,output,only=[]}){
 fs.mkdirSync(output,{recursive:true});const results=[],admin=await authenticate(base,people.admin),person=people['adult-history'];assert(person,'Actual adult-history fixture person missing');
 const required=Object.keys(corpus.registry).flatMap(family=>corpus.values.map((_,valueIndex)=>({family,valueIndex,id:family.replace(/ /g,'-')+'/'+String(valueIndex).padStart(2,'0')})));
 for(const specCase of required){
  if(only.length&&!only.includes(specCase.id))continue;
  const record={id:specCase.id,...specCase,passed:false,assertions:[],deliveries:[],browserResponses:[],serverRequests:[],fixture:{},handlerErrors:[],attempts:[],xssEver:false,startedAt:new Date().toISOString()},responseTasks=[];let page,user,spec,before,originalPreferences,restoreNeeded=false,bodyObserver;
  const save=()=>fs.writeFileSync(path.join(output,'server-string-'+record.id.replace('/','-')+'.json'),JSON.stringify(record,null,2)+'\n');
  try{
   const actor=record.family==='usernames'?people.admin:person;user=await authenticate(base,actor);user.trace=record.serverRequests;admin.trace=record.serverRequests;record.authentication=user.source;spec=await choose(base,user,record.family,corpus.values[record.valueIndex],admin,record.fixture);record.precondition={selectedId:spec.id,itemId:spec.itemId,originalFieldValue:spec.original,surface:spec.selector,route:spec.route,readOnlyEditor:!!spec.readOnlyEditor};before=await state(base,user,admin,spec.itemId);originalPreferences=before.preferences;record.state={before};
   assert(originalPreferences&&typeof originalPreferences.CustomPrefs==='object'&&originalPreferences.CustomPrefs&&!Array.isArray(originalPreferences.CustomPrefs),'Unreadable original preferences must not be overwritten');
   restoreNeeded=true;await call(base,user,'POST',prefsRoute(user),{...originalPreferences,CustomPrefs:{...originalPreferences.CustomPrefs,home:'on',theme:spec.native?'off':'on'}});
   page=await native.createPage({browser,base,user:actor.Name,password:actor.Password,expectedUserId:user.uid});await captureTransport(page,base,user.uid);bodyObserver=await directBodies.observe(page,{origin:new URL(base).origin,pattern:'/(?:Items|Users|UserViews|Genres)(?:/|\\?|$)',method:'GET',statuses:[200]});await page.raw.exposeFunction('__velvetfinB5XssObserved',()=>{record.xssEver=true;});await page.context.addInitScript(()=>{let hit=false;Object.defineProperty(window,'__velvetfinXss',{configurable:true,get:()=>hit,set:value=>{if(value){hit=true;window.__velvetfinB5XssObserved().catch(()=>{});}}});});await page.navigate(new URL('web/#/home',base).href);await native.verify(page);
   record.setup=native.setupRecord(page);record.setup.unexpected=native.setupUnexpected(page,record.setup);record.setup.passed=!record.setup.unexpected.length&&record.setup.bootstrap.verified===true;assert(record.setup.passed,'Unwaived native setup diagnostic');
   await prepareSurface(page,spec,base);const baseline=await until(async()=>{const view=await literal(page,spec.selector,spec.original,false);return view.matched&&view;},'Actual original field never reached its declared real DOM surface');record.originalConsumer=baseline;assert(!baseline.xss&&!record.xssEver,'Original fixture executed the sentinel before mutation');
   if(spec.native){await page.raw.waitForLoadState('networkidle',{timeout:20000});record.originalGeometry=await require('./server-string-geometry').snapshot(page,spec.selector,spec.original);}
   if(spec.library){const index=await page.raw.locator(spec.selector).evaluateAll((nodes,value)=>nodes.findIndex(node=>node.textContent===value),spec.original);assert(index>=0,'Original library label has no actual rendered chip');spec.selector='.mqx-chips[aria-label="Libraries"] .mqx-chip:nth-child('+(index+1)+') > span:last-child';record.precondition.surface=spec.selector;}
   page.raw.on('response',response=>{const headers=response.headers();if(headers['x-velvetfin-b5-case']!==record.id)return;const row={url:safeUrl(response.url()),method:response.request().method(),status:response.status(),caseId:headers['x-velvetfin-b5-case'],mutationId:headers['x-velvetfin-b5-mutation'],digestHeader:headers['x-velvetfin-b5-body-sha256'],at:Date.now()};record.browserResponses.push(row);responseTasks.push(bodyObserver.readResponse(response).then(observed=>{assert(!observed.bodyError&&observed.nativeBody?.complete===true,'Original native response bytes unavailable: '+observed.bodyError);const bytes=Buffer.from(observed.base64,'base64');row.bytes=bytes.length;row.sha256=hash(bytes);row.nativeBody=observed.nativeBody;row.nativeHeaders=observed.headers;row.bodyFile='server-string-'+record.id.replace('/','-')+'-browser-'+crypto.randomUUID()+'.json';fs.writeFileSync(path.join(output,row.bodyFile),bytes);}).catch(error=>{row.bodyError=String(error.message);}));});
   await page.context.route('**/*',async route=>{
    const request=route.request();if(request.method()!=='GET'||new URL(request.url()).origin!==new URL(base).origin)return route.fallback();
    const pathname=new URL(request.url()).pathname;if(!/\/(?:Items|Resume|NextUp|Latest|Genres|UserViews|Views|Users\/[^/]+|Users\/[^/]+\/Items\/[^/]+)$/.test(pathname))return route.fallback();
    let upstream;try{
     upstream=await route.fetch({maxRedirects:0,timeout:20000});if(upstream.status()!==200||!upstream.headers()['content-type']?.includes('json'))return route.fulfill({response:upstream});
     const raw=await upstream.body(),dto=JSON.parse(raw.toString('utf8'));let changed;
     for(const targetIndex of spec.targets){const target=corpus.registry[record.family].targets[targetIndex];if(!applicable(target,request.url(),dto))continue;try{changed=corpus.mutateResponse(record.family,dto,record.valueIndex,targetIndex,{ids:[spec.id]});break;}catch(error){if(error.code!=='VELVETFIN_CORPUS_NO_CHANGE')throw error;record.attempts.push({url:safeUrl(request.url()),targetIndex,matchedCount:error.receipt.matchedCount,changedCount:0});}}
     if(!changed)return route.fulfill({response:upstream});
     const bytes=Buffer.from(JSON.stringify(changed.dto)),mutationId=crypto.randomUUID(),prefix='server-string-'+record.id.replace('/','-')+'-'+mutationId,upstreamBody=prefix+'-upstream.json',mutatedBody=prefix+'-mutated.json';
     fs.writeFileSync(path.join(output,upstreamBody),raw);fs.writeFileSync(path.join(output,mutatedBody),bytes);
     const delivery={mutationId,caseId:record.id,url:safeUrl(request.url()),method:request.method(),status:upstream.status(),at:Date.now(),upstreamBody,mutatedBody,upstreamBytes:raw.length,upstreamSha256:hash(raw),mutatedBytes:bytes.length,mutatedSha256:hash(bytes),mutation:changed.receipt};record.deliveries.push(delivery);
     const headers=mutationHeaders(upstream.headers(),record.id,mutationId,bytes);await route.fulfill({response:upstream,body:bytes,headers});delivery.fulfilledAt=Date.now();
    }catch(error){record.handlerErrors.push(String(error.stack||error));if(upstream)await route.fulfill({response:upstream}).catch(()=>{});else await route.abort('failed').catch(()=>{});}
   });
   const value=corpus.values[record.valueIndex],allowEmpty=!value.trim();await prepareSurface(page,spec,base,true,allowEmpty);await until(()=>record.deliveries.length,'No actual selected DTO field was changed on an HTTP response');
   record.visible=await until(async()=>{const view=await literal(page,spec.selector,value,allowEmpty,spec.original,!!spec.native,spec.omissionContainer);return(view.matched||view.emptyOutcome)&&view;},'Changed real server field did not reach the declared rendered surface');
   assert(!record.visible.xss&&!record.visible.unhandled.length&&!record.visible.unsafeDescendants,'String became executable markup or an unhandled error');assert(record.visible.body.display!=='none'&&record.visible.body.visibility!=='hidden'&&record.visible.body.height>0,'String escaped layout/CSS');
   if(spec.native&&!allowEmpty){record.literalGeometry=await require('./server-string-geometry').snapshot(page,spec.selector,value);record.literalGeometry.errors=require('./server-string-geometry').labelErrors(record.literalGeometry);assert(!record.literalGeometry.errors.length,'Native literal text bounds failed: '+record.literalGeometry.errors.join('; '));}
   if(record.visible.viewport.scrollWidth>record.visible.viewport.width+2){
    assert(spec.native,'Owned text caused horizontal page overflow');const geometry=require('./server-string-geometry');
    await page.raw.waitForLoadState('networkidle',{timeout:20000});record.nativeScrollerGeometry={before:record.originalGeometry,changed:await geometry.snapshot(page,spec.selector,value)};
    record.nativeScrollerGeometry.pageScroll=await geometry.pageScrollProbe(page);record.nativeScrollerGeometry.navigation=await geometry.nativeNavigation(page,record.nativeScrollerGeometry.changed);
    record.nativeScrollerGeometry.errors=geometry.geometryErrors(record.originalGeometry,record.nativeScrollerGeometry.changed,record.nativeScrollerGeometry.pageScroll,record.nativeScrollerGeometry.navigation);assert(!record.nativeScrollerGeometry.errors.length,'Native row/page geometry failed: '+record.nativeScrollerGeometry.errors.join('; '));
   }
   if(spec.native&&!spec.readOnlyEditor){
    const originals=await page.raw.locator(spec.selector).elementHandles();assert(originals.length,'Actual native field containers missing before Velvetfin appearance');
    await page.raw.waitForLoadState('networkidle',{timeout:20000});await Promise.allSettled(responseTasks);
    const customizeObservation=require('./server-string-customize-observer');
    record.appearanceOpen={before:Date.now(),transport:'first actual trusted pointer click',beforeInput:await customizeObservation.install(page)};
    await page.raw.locator('.mqx-hbtn').click();
    try{await page.waitFor(()=>document.querySelector('.mqx-panel'));record.appearanceOpen.mountedAt=Date.now();}
    catch(firstError){record.appearanceOpen.firstFailure=String(firstError.message);record.appearanceOpen.firstTrace=await customizeObservation.read(page,'first-click-failed');
     record.appearanceOpen.secondDiagnostic={startedAt:Date.now(),cannotQualifyFirstClick:true};await page.raw.locator('.mqx-hbtn').click();await page.waitFor(()=>document.querySelector('.mqx-panel'),{timeout:5000}).then(()=>record.appearanceOpen.secondDiagnostic.mountedAt=Date.now(),error=>record.appearanceOpen.secondDiagnostic.error=String(error.message));record.appearanceOpen.secondTrace=await customizeObservation.read(page,'after-second-diagnostic');throw firstError;}
    record.appearanceOpen.trace=await customizeObservation.read(page,'first-click-mounted');const toggle=page.raw.locator('.mqx-panel button[aria-controls="mqx-sec-look"]');if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();await page.raw.locator('.mqx-panel [aria-label="Velvetfin look"]').click();await page.click('.mqx-done');await page.waitFor(()=>!document.querySelector('.mqx-panel:not(.is-leaving)'));
    let appearanceSelector=spec.selector;
    if(spec.nativeDialog){await page.raw.locator('.mq-detail-collection-button[aria-controls$="-'+spec.nativeDialog+'"]').click();appearanceSelector=spec.selector.replaceAll('#itemDetailPage','.mq-detail-modal--'+spec.nativeDialog);record.appearanceConsumer={mode:'Velvetfin appearance with original native '+spec.nativeDialog+' dialog opened by its user control',surface:appearanceSelector,sourceBoundary:'Details.apply preserves native metadata/cast nodes; Details.openCollection displays their existing page-local overlay.'};}
    record.nativeIdentity=await Promise.all(originals.map(handle=>handle.evaluate((node,selector)=>({connected:node.isConnected,same:!![...document.querySelectorAll(selector)].find(candidate=>candidate===node)}),appearanceSelector)));assert(record.nativeIdentity.every(row=>row.connected&&row.same),'Velvetfin replaced an original native field node');
    record.afterAppearance=await literal(page,appearanceSelector,value,allowEmpty,spec.original,true);assert(record.afterAppearance.matched||record.afterAppearance.emptyOutcome,'Velvetfin appearance lost the real native label');assert(!record.afterAppearance.xss&&record.afterAppearance.viewport.scrollWidth<=record.afterAppearance.viewport.width+2,'Native field escaped during Velvetfin appearance');
   }
   if(spec.readOnlyEditor){const input=page.raw.locator(spec.selector);record.nativeReadOnlyEditor={scope:'Actual native administrator Name input; never submit or edit the form.',literalValue:await input.inputValue(),enabled:await input.isEnabled(),submitted:false};assert(record.nativeReadOnlyEditor.literalValue===value,'Native administrator Name input lost its exact literal value');}
   record.assertions.push('visible');await Promise.allSettled(responseTasks);
   assert(record.handlerErrors.length===0&&record.deliveries.every(delivery=>delivery.fulfilledAt&&delivery.mutation.changedCount>0),'Actual HTTP mutation failed or was a no-op');
   assert(record.deliveries.some(delivery=>record.browserResponses.some(response=>deliveryMatches(record,delivery,response))),'Actual browser did not receive the exact changed scoped DTO response');record.assertions.push('requests');
   record.state.during=await state(base,user,admin,spec.itemId);assert(canonical(record.state.during.configuration)===canonical(before.configuration)&&record.state.during.userName===before.userName&&canonical(record.state.during.userData)===canonical(before.userData)&&canonical(record.state.during.itemMetadata)===canonical(before.itemMetadata),'Read-only string injection changed actual server metadata/configuration/user state');
   assert(Object.keys({...before.preferences.CustomPrefs,...record.state.during.preferences.CustomPrefs}).filter(key=>!['home','theme'].includes(key)).every(key=>canonical(before.preferences.CustomPrefs[key])===canonical(record.state.during.preferences.CustomPrefs[key])),'String case changed an unrelated preference');record.assertions.push('state');
   await flushNoContent(page);record.raw={...rawRecord(page),unhandledRejections:await page.evaluate(()=>window.__vfUnhandled||[])};record.native204TransportLimitations=native204Limitations(record.raw);
   assert(rawClean(page,record.raw)&&!record.raw.unhandledRejections.length,'Unwaived raw native or Velvetfin error');assert(!record.xssEver&&!await page.evaluate(()=>!!window.__velvetfinXss||!!window.__vfXss),'XSS sentinel executed');record.assertions.push('console');record.passed=true;
  }catch(error){record.error=String(error.stack||error);}
  finally{
   if(page){record.customizeObservation=await require('./server-string-customize-observer').read(page,'final-case-state').catch(error=>({error:String(error.message)}));record.raw=record.raw||rawRecord(page);await Promise.allSettled(responseTasks);await page.screenshot(path.join(output,'server-string-'+record.id.replace('/','-')+'.png')).catch(()=>{});await page.raw.content().then(html=>fs.writeFileSync(path.join(output,'server-string-'+record.id.replace('/','-')+'.html'),html)).catch(()=>{});record.raw={...rawRecord(page),unhandledRejections:await page.evaluate(()=>window.__vfUnhandled||[]).catch(()=>['Unable to read final unhandled-rejection state'])};if(!rawClean(page,record.raw)||record.raw.unhandledRejections.length){record.passed=false;record.finalDiagnosticError='Final raw diagnostics contain an unwaived error';}if(bodyObserver){await bodyObserver.close().catch(error=>{record.passed=false;record.bodyObserverCloseError=String(error.message);});bodyObserver=null;}await native.detach(page);await page.context.close().catch(()=>{});}
   if(restoreNeeded&&originalPreferences&&user){try{await call(base,user,'POST',prefsRoute(user),originalPreferences);const restored=await state(base,user,admin,spec?.itemId);record.state.afterRestore=restored;record.restoration={verified:canonical(restored)===canonical(before)};assert(record.restoration.verified,'Actual original server records were not restored');}catch(error){record.passed=false;record.restorationError=String(error.stack||error);}}
   if(record.fixture.collection){try{
    const fixture=record.fixture.collection,current=(await call(base,admin,'GET','Users/'+admin.uid+'/Items/'+fixture.id)).body;assert(current.Id===fixture.id&&current.Type==='BoxSet'&&current.Name===fixture.name,'Refusing to delete a collection without this exact owned identity');
    const deleted=await call(base,admin,'DELETE','Items/'+fixture.id),collections=(await call(base,user,'GET','Items?userId='+user.uid+'&IncludeItemTypes=BoxSet&Recursive=true&Limit=10000')).body.Items.map(item=>({Id:item.Id,Name:item.Name})).sort((a,b)=>a.Id.localeCompare(b.Id));assert(canonical(collections)===canonical(fixture.originalCollections),'Collection fixture cleanup changed an original collection or left its own fixture behind');
    const member=(await call(base,user,'GET','Users/'+user.uid+'/Items/'+fixture.memberId)).body,metadata=Object.fromEntries(Object.keys(fixture.memberMetadata).map(key=>[key,member[key]]));assert(canonical(metadata)===canonical(fixture.memberMetadata),'Collection fixture cleanup changed its actual member metadata');
    assert(fixture.memberMedia&&fs.statSync(fixture.memberMedia.path).isFile()&&hash(fs.readFileSync(fixture.memberMedia.path))===fixture.memberMedia.sha256,'Collection fixture cleanup changed or removed member media');record.fixture.cleanup={verified:true,deleteStatus:deleted.status,originalCollectionsPreserved:true,memberMetadataPreserved:true,memberMediaPreserved:true};
   }catch(error){record.passed=false;record.fixtureCleanupError=String(error.stack||error);}}
   if(record.xssEver)record.passed=false;
   if(bodyObserver){await bodyObserver.close().catch(error=>{record.passed=false;record.bodyObserverCloseError=String(error.message);});}
   record.finishedAt=new Date().toISOString();results.push(record);save();fs.writeFileSync(path.join(output,'server-string-receipt.json'),JSON.stringify({schema_version:1,passed:results.length===117&&results.every(row=>row.passed),complete:results.length===117,requiredCases:117,results,diagnosticSelection:only},null,2)+'\n');console.log(JSON.stringify({id:record.id,passed:record.passed,error:record.error?.split('\n')[0]}));
  }
 }
 const complete=results.length===117,all=results.length>0&&results.every(row=>row.passed);return{schema_version:1,passed:complete&&all,complete,requiredCases:117,diagnosticOnly:only.length>0,diagnosticPassed:all,results};
}
module.exports={run,choose,applicable,literal,native204Limitations,rawClean};
