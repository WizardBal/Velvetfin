'use strict';
const fs=require('node:fs');const path=require('node:path');
const {sleep,ROOT}=require('./playwright');
const {signIn,credentials,domSummary,apiGet,logout}=require('./run');
const {snapshot,budgets}=require('./metrics');
const arg=(name,fallback)=>{const at=process.argv.indexOf('--'+name);return at<0?fallback:process.argv[at+1];};
const assert=(x,m)=>{if(!x)throw new Error(m);};
const guid='7ec9b8b8-51c5-4462-bad0-63ba142c905e';
async function call(base,creds,method,route,body){const response=await fetch(new URL(route.replace(/^\/+/,'') ,base.endsWith('/')?base:base+'/'),{method,headers:{'Content-Type':'application/json',Authorization:`MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="rig-extra", Version="1.0", Token="${creds.AccessToken}"`},body:body===undefined?undefined:JSON.stringify(body)});const text=await response.text();assert(response.ok,`${method} ${route}: ${response.status} ${text.slice(0,200)}`);try{return JSON.parse(text);}catch{return text;}}
async function admin(base){const person=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users.admin;const result=await call(base,{AccessToken:''},'POST','/Users/AuthenticateByName',{Username:person.Name,Pw:person.Password});return{AccessToken:result.AccessToken,UserId:result.User.Id};}
async function config(base,patch){const a=await admin(base);const old=await apiGet(base,a,`/Plugins/${guid}/Configuration`);if(patch)await call(base,a,'POST',`/Plugins/${guid}/Configuration`,{...old,...patch});return old;}
async function home(page,base){await page.navigate(new URL('web/#/home',base).toString());await page.waitFor(tv=>tv?document.querySelector('#indexPage:not(.hide) .card[data-id]'):document.querySelector('.mqh-root .mqh-card[data-id]'),{timeout:45000},page.rigEnvironment?.layout==='tv');}
async function panel(page){await page.click('.mqx-hbtn');await page.waitFor(()=>{const p=document.querySelector('.mqx-panel');return p&&p.getBoundingClientRect().width>0;});}
async function close(page){await page.click('.mqx-done');await page.waitFor(()=>!document.querySelector('.mqx-panel'));await sleep(250);}
async function prefs(base,page){const c=await credentials(page);return apiGet(base,c,`/DisplayPreferences/velvetfin?userId=${c.UserId}&client=velvetfin`);}
async function selectSource(page,base,value){await home(page,base);await panel(page);await page.raw.locator('.mqx-panel').getByRole('combobox',{name:'Featured titles',exact:true}).selectOption(value);await close(page);await page.waitFor(()=>document.querySelector('.mqh-slide.is-active'),{timeout:30000});const saved=await prefs(base,page);assert(saved.CustomPrefs.hero===value,'Featured source was not saved '+value);return saved;}
async function clickCard(page){return require('./details-action').clickDetails(page);}
async function allowedDom(page,base,c){const all=await apiGet(base,c,`/Items?userId=${c.UserId}&Recursive=true&Limit=150000`);const views=await apiGet(base,c,`/Users/${c.UserId}/Views`);const allow=new Set((all.Items||[]).concat(views.Items||[]).map(x=>x.Id));const ids=await page.evaluate(()=>Array.from(document.querySelectorAll('.mqh-root [data-id],.mqh-browse [data-id]')).map(x=>x.dataset.id));assert(ids.every(id=>allow.has(id)),'DOM includes server-inaccessible item');return{rendered:ids.length,authorized:allow.size};}
function j12RuntimeWeb(workspace,registry,summary){
 const minor=String(summary.runtimeVersion||'').split('.').slice(0,2).join('.'),matches=registry.servers.filter(row=>row.minor===minor&&row.channel==='stable'&&row.required===true);
 assert(matches.length===1&&typeof summary.runtime==='string','J12 Native runtime registry binding missing');const runtime=path.resolve(workspace,matches[0].runtime),relative=path.relative(path.resolve(workspace),runtime);assert(relative&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative)&&runtime.toLowerCase()===path.resolve(summary.runtime).toLowerCase(),'J12 Native runtime differs from registry or run summary');return path.join(runtime,'jellyfin-web');
}
function j12NativeUnratedOptions(sdk,ui){
 const movies=[...ui.matchAll(/translate\("Movies"\),value:([\w$]+)\.([\w$]+)\.Movie/g)],shows=[...ui.matchAll(/translate\("Shows"\),value:([\w$]+)\.([\w$]+)\.Series/g)];
 assert(movies.length===1&&shows.length===1&&movies[0][1]===shows[0][1]&&movies[0][2]===shows[0][2]&&shows[0].index>movies[0].index&&ui.indexOf('BlockUnratedItems',shows[0].index)>shows[0].index&&ui.indexOf('BlockUnratedItems',shows[0].index)-shows[0].index<2000,'J12 Native parental UI options differ');
 const [alias,exportName]=movies[0].slice(1),esc=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),imports=[...ui.matchAll(new RegExp('(?:^|[^\\w$])'+esc(alias)+'=\\w+\\((\\d+)\\)','g'))].map(x=>x[1]);assert(imports.length===1,'J12 Native UI enum module ambiguous');
 const moduleId=imports[0],moduleMatch=sdk.match(new RegExp('(?:^|[^0-9])'+moduleId+':function\\([^)]*\\)\\{([\\s\\S]{0,1500}?)\\},\\d+:function'));assert(moduleMatch,'J12 Native SDK enum module unavailable');
 const exportMatch=moduleMatch[1].match(new RegExp('\\.d\\([^,]+,\\{'+esc(exportName)+':function\\(\\)\\{return ([\\w$]+)\\}\\}\\);var \\1=\\{([^}]+)\\}'));assert(exportMatch,'J12 Native SDK enum export differs');
 const entries=[...exportMatch[2].matchAll(/([\w$]+):"([^"]+)"/g)].map(x=>[x[1],x[2]]),props=Object.fromEntries(entries);assert(Object.keys(props).length===entries.length&&props.Movie==='Movie'&&props.Series==='Series','J12 Native SDK unrated values differ');return{alias,exportName,moduleId,sdkSymbol:exportMatch[1],movie:props.Movie,series:props.Series};
}
// Immutable, diagnostic-only checkpoints survive a killed browser/server.
// They never produce a journey receipt or assert a passing status.
function j12Checkpoint(page,runPath){
 const crypto=require('node:crypto'),sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex'),workspace=fs.realpathSync(process.env.VELVETFIN_WORKSPACE_ROOT||ROOT);
 assert(runPath&&process.env.VELVETFIN_RIG_RUN,'J12 checkpoint owned run is missing');const owned=fs.realpathSync(runPath),environmentRun=fs.realpathSync(process.env.VELVETFIN_RIG_RUN);assert(owned===environmentRun,'J12 checkpoint run differs from owned environment');
 const inside=(parent,child)=>{const rel=path.relative(parent,child);return !!rel&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);};
 const identityPath=fs.realpathSync(path.join(owned,'run-summary.json'));assert(path.dirname(identityPath)===owned,'J12 checkpoint run summary escaped owned run');const identity=fs.readFileSync(identityPath),summary=JSON.parse(identity.toString('utf8'));assert(typeof summary.runDirectory==='string'&&fs.realpathSync(summary.runDirectory)===owned,'J12 checkpoint summary identifies a different run');
 const output=fs.realpathSync(page.nativeAuthArtifactOutput||'');assert(output===fs.realpathSync(path.join(owned,'journeys'))&&inside(owned,output),'J12 checkpoint output is not the owned journey directory');
 const inputs=[__filename,require.resolve('./hidden-library-journey'),require.resolve('./run')].map(file=>{const actual=fs.realpathSync(file);assert(inside(workspace,actual),'J12 checkpoint source escaped workspace');return{path:path.relative(workspace,actual).split(path.sep).join('/'),sha256:sha(fs.readFileSync(actual))};});
 const prefix='j12-incomplete-'+crypto.randomUUID();let sequence=0,total=0;
 const secretKey=key=>/^(?:password|pw|accesstoken|api.?key|authorization|cookie|secret|token)$/i.test(key);
 function containsSecret(value){if(!value||typeof value!=='object')return false;return Object.entries(value).some(([key,v])=>secretKey(key)&&v!==null&&v!==''||containsSecret(v));}
 function clean(value){if(Array.isArray(value))return value.map(clean);if(!value||typeof value!=='object')return value;const out={};for(const [key,v] of Object.entries(value)){if(secretKey(key)){out[key]='[REDACTED]';continue;}if((key==='body'||key==='requestBody')&&typeof v==='string'){let safe=false;try{safe=!containsSecret(JSON.parse(v));}catch{}if(!safe||Buffer.byteLength(v)>2*1024*1024){out[key]=null;out[key+'Omitted']=safe?'size-limit':'credential-or-unparseable';continue;}}if(typeof v==='string'&&/[?&](?:api_?key|token|password)=/i.test(v)){out[key]='[REDACTED]';continue;}out[key]=clean(v);}return out;}
 return function checkpoint(kind,payload={}){assert(++sequence<=512,'J12 checkpoint event bound exceeded');const content={schema:'j12-incomplete/v1',status:'incomplete',sequence,at:Date.now(),kind,producerInputs:inputs,runSummary:{path:identityPath,runDirectory:owned,sha256:sha(identity)},event:clean(payload)};const bytes=Buffer.from(JSON.stringify(content)+'\n');assert(bytes.length<=3*1024*1024&&total+bytes.length<=64*1024*1024,'J12 checkpoint byte bound exceeded');const digest=sha(bytes),name=prefix+'-'+String(sequence).padStart(4,'0')+'-'+digest+'.json';fs.writeFileSync(path.join(output,name),bytes,{flag:'wx'});total+=bytes.length;};
}
function j12PolicyFixture(base,admin,childId,proof,checkpoint=()=>{}){
 const crypto=require('node:crypto'),sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
 const stable=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
 proof.actor=admin.UserId;proof.childId=childId;proof.tokenSha256=sha(admin.AccessToken);proof.reads=[];
 let original=null,restoreNeeded=false;
 async function request(role,method,route,payload){const startedAt=Date.now(),url=new URL(route.replace(/^\//,''),base.endsWith('/')?base:base+'/').href,requestBody=payload===undefined?null:JSON.stringify(payload);const response=await fetch(url,{method,headers:{'Content-Type':'application/json',Authorization:`MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="j12-policy", Version="1.0", Token="${admin.AccessToken}"`},body:requestBody});const bytes=Buffer.from(await response.arrayBuffer()),body=bytes.toString('utf8');const record={role,method,route,url,actor:admin.UserId,tokenSha256:proof.tokenSha256,startedAt,completedAt:Date.now(),status:response.status,requestBody,requestSha256:requestBody===null?null:sha(requestBody),requestByteLength:requestBody===null?null:Buffer.byteLength(requestBody),body,sha256:sha(bytes),byteLength:bytes.length};proof.reads.push(record);checkpoint('policy-read',record);assert(response.ok,`J12 policy ${role} ${response.status}`);return body?JSON.parse(body):null;}
 const userRoute='/Users/'+childId,policyRoute=userRoute+'/Policy';
 return {async apply(){
  const workspace=process.env.VELVETFIN_WORKSPACE_ROOT||ROOT,registryPath=process.env.VELVETFIN_RIG_RUNTIME_REGISTRY,runPath=process.env.VELVETFIN_RIG_RUN;assert(registryPath&&runPath,'J12 frozen runtime context missing');
  const registryBytes=fs.readFileSync(registryPath),registry=JSON.parse(registryBytes),summary=JSON.parse(fs.readFileSync(path.join(runPath,'run-summary.json'),'utf8')),web=j12RuntimeWeb(workspace,registry,summary);
  const sdk=path.join(web,'node_modules.@jellyfin.sdk.bundle.js'),names=fs.readdirSync(web).filter(name=>/^users-edit\..*\.chunk\.js$/.test(name));assert(names.length===1,'J12 Native parental-control source unavailable');
  const paths=[sdk,path.join(web,names[0])],texts=paths.map(file=>fs.readFileSync(file,'utf8'));proof.nativeOptions=j12NativeUnratedOptions(texts[0],texts[1]);proof.runtimeRegistry={path:path.relative(workspace,registryPath).split(path.sep).join('/'),sha256:sha(registryBytes),runtime:summary.runtime,minor:String(summary.runtimeVersion).split('.').slice(0,2).join('.')};proof.nativeSources=paths.map((file,i)=>({path:path.relative(workspace,file).split(path.sep).join('/'),sha256:sha(Buffer.from(texts[i]))}));checkpoint('native-source-binding',{runtimeRegistry:proof.runtimeRegistry,nativeSources:proof.nativeSources,nativeOptions:proof.nativeOptions});
  const before=await request('before','GET',userRoute);assert(String(before.Id).replace(/-/g,'').toLowerCase()===String(childId).replace(/-/g,'').toLowerCase()&&before.Policy&&Array.isArray(before.Policy.BlockUnratedItems),'J12 original policy missing');original=JSON.parse(JSON.stringify(before.Policy));
  const ratings=await request('ratings','GET','/Localization/ParentalRatings'),pg=ratings.filter(x=>x.Name==='PG');assert(pg.length===1&&Number.isInteger(pg[0].Value)&&original.MaxParentalRating===pg[0].Value,'J12 original PG policy differs from Native rating');
  const desired={...original,BlockUnratedItems:[...new Set([...original.BlockUnratedItems,'Movie','Series'])]};restoreNeeded=true;await request('apply','POST',policyRoute,desired);const applied=await request('applied','GET',userRoute);assert(stable(applied.Policy)===stable(desired),'J12 child policy readback differs from scoped unrated change');proof.appliedAt=Date.now();
 },async restore(){if(!restoreNeeded)return;await request('restore','POST',policyRoute,original);const restored=await request('restored','GET',userRoute);assert(stable(restored.Policy)===stable(original),'J12 child policy restore differs');restoreNeeded=false;proof.restoredAt=Date.now();}};
}
async function browseProgress(page) {
 const state = await page.evaluate(() => {
  const feed = document.querySelector('#indexPage:not(.hide) .mqh-browse');
  if (!feed) return null;
  const ids = Array.from(feed.querySelectorAll('.mqh-card[data-id]'), card => card.dataset.id);
  const end = feed.querySelector('.mqh-browse-end:not([hidden])');
  return {
   key: feed.dataset.browse, url: location.href, cards: ids.length, uniqueCards: new Set(ids).size,
   end: end?.textContent ?? null, retry: !!end?.querySelector('button'),
   refresh: !!feed.querySelector('.mqh-browse-update:not([hidden]) .mqh-refresh-action')
  };
 });
 assert(state?.key, 'active Browse feed disappeared');
 assert(!state.retry, 'feed showed a load error ' + state.key);
 return state;
}

const browseDefaultSteps = 30;
const browsePageSize = 48; // Web/src/ui/browse/paging.ts

async function paginateBrowse(page, server, fixtureSteps) {
 const activeFeed = page.locator('#indexPage:not(.hide) .mqh-browse');
 const sentinel = activeFeed.locator('.mqh-browse-sentinel');
 const refreshButton = activeFeed.locator('.mqh-browse-update:not([hidden]) .mqh-refresh-action');
 await activeFeed.waitFor({ state: 'visible', timeout: 20000 });
 const { key, url } = await browseProgress(page);
 async function currentFeed() {
  const state = await browseProgress(page);
  assert(state.key === key && state.url === url, 'Browse route changed while paginating ' + key);
  return state;
 }
 let interrupted;
 for (let n = 0; n < (fixtureSteps ?? browseDefaultSteps); n++) {
  const state = await currentFeed();
  if (state.refresh) {
   assert(!server.browseRefresh, 'feed was interrupted by another library update ' + key);
   interrupted = server.browseRefresh = { key, cardsBefore: state.cards };
   await refreshButton.click({ timeout: 3000 });
   assert(!(await currentFeed()).refresh, 'library refresh did not clear on feed ' + key);
   // Refresh starts a new cursor. The existing one-refresh guard still bounds the journey.
   if (fixtureSteps !== undefined) n = 0;
  } else if (state.end !== null) break;
  await sentinel.scrollIntoViewIfNeeded();
  await sleep(300);
 }
 const { cards, uniqueCards, end, refresh } = await currentFeed();
 const done = !refresh && end === (cards ? 'That’s everything.' : 'Nothing here yet.');
 assert(done, 'feed did not paginate to end ' + key + ' (' + cards + ' cards)');
 assert(cards === uniqueCards, 'feed rendered duplicate cards ' + key);
 if (interrupted) {
  assert(!interrupted.cardsBefore || cards, 'library refresh discarded the populated feed ' + key);
  interrupted.cardsAfter = cards;
 }
 return { key, cards, end, done };
}

async function serviceBrowseBack(page) {
 const links=page.raw.locator('#indexPage:not(.hide) .mqh-browse .mqh-card[data-id] > .mqh-hit[data-action="link"]:visible');
 const scroll=await page.evaluate(()=>{
  scrollTo({top:Math.min(400,Math.max(0,document.documentElement.scrollHeight-innerHeight)),behavior:'instant'});
  return scrollY;
 });
 if(scroll<=0)return null;
 const index=await links.evaluateAll(nodes=>nodes.findIndex(node=>{
  const box=node.getBoundingClientRect();return box.top>=80&&box.bottom<=innerHeight-12&&box.left>=0&&box.right<=innerWidth;
 }));
 if(index<0)return null;
 const link=links.nth(index);
 await link.evaluate(node=>node.addEventListener('click',event=>{
  const feed=node.closest('.mqh-browse');
  window.__vfServiceDeparture={trusted:event.isTrusted,item:node.closest('.mqh-card').dataset.id,
   url:location.href,actor:window.ApiClient.getCurrentUserId(),origin:performance.timeOrigin,at:performance.now(),
   key:feed.dataset.browse,title:feed.querySelector('.mqh-browse-title').textContent,scroll:scrollY};
 },{capture:true,once:true}));
 const item=await link.locator('..').getAttribute('data-id');
 await link.click();
 await page.waitFor(id=>{
  const match=new URLSearchParams(location.hash.split('?')[1]).get('id');
  return location.hash.startsWith('#/details?')&&match?.toLowerCase()===id.toLowerCase()&&!!document.querySelector('#itemDetailPage:not(.hide)');
 },{timeout:25000},item);
 const before=await page.evaluate(()=>({seeAll:window.__vfServiceSeeAll,departure:window.__vfServiceDeparture,
  details:{url:location.href,actor:window.ApiClient.getCurrentUserId(),origin:performance.timeOrigin,at:performance.now(),
   visible:!!document.querySelector('#itemDetailPage:not(.hide)')}}));
 const {departure}=before;
 assert(before.seeAll?.trusted&&departure?.trusted&&departure.item===item&&departure.scroll>0,'J09 service Details lacks trusted nonzero departure');
 await page.raw.goBack({waitUntil:'domcontentloaded'});
 await page.waitFor(({url,key,scroll})=>location.href===url&&Math.abs(scrollY-scroll)<=5&&
  document.querySelector('#indexPage:not(.hide) .mqh-browse')?.dataset.browse===key,{timeout:10000},departure);
 const returned=await page.evaluate(()=>{
  const feed=document.querySelector('#indexPage:not(.hide) .mqh-browse');
  return{url:location.href,actor:window.ApiClient.getCurrentUserId(),origin:performance.timeOrigin,at:performance.now(),
   key:feed.dataset.browse,title:feed.querySelector('.mqh-browse-title').textContent,scroll:scrollY};
 });
 assert(returned.actor===departure.actor&&returned.title===departure.title,'J09 Back changed the service title or actor');
 return{...before,returned};
}

async function settledBrowseJourney(page, base, e, fixtureSteps) {
 const user=await credentials(page),readPrefs=()=>prefs(base,page);
 await require('./lazy-settlement').settle(page,{userId:user.UserId,readPrefs,expectedPrefs:await readPrefs(),phase:'J09 Home feeds'});
 const homeRoot=page.raw.locator('#indexPage:not(.hide) .mqh-root');
 const controls=await homeRoot.locator('.mqh-more:visible').evaluateAll(buttons=>buttons.map(button=>({
  row:button.closest('.mqh-row')?.dataset.row,name:button.getAttribute('aria-label')
 })));
 assert(controls.length>0&&controls.every(({row,name})=>row&&name),'J09 missing See all feed identity');
 for(const target of controls){
  const {row,name}=target;
  const selector=await page.evaluate(({row,name})=>'.mqh-row[data-row='+CSS.escape(row)+'] .mqh-more[aria-label='+CSS.escape(name)+']:visible',target);
  const control=homeRoot.locator(selector);
  const observeService=!e.serviceBrowseBack&&(row==='services'||row.startsWith('svc-'));
  if(observeService)await control.evaluate(node=>node.addEventListener('click',event=>{
   window.__vfServiceSeeAll={trusted:event.isTrusted,row:node.closest('.mqh-row').dataset.row,
    label:node.getAttribute('aria-label'),url:location.href,actor:window.ApiClient.getCurrentUserId(),origin:performance.timeOrigin,at:performance.now()};
  },{capture:true,once:true}));
  await control.click({timeout:30000});
  const feed=await paginateBrowse(page.raw,e.server,fixtureSteps);
  const expected=row.startsWith('svc-')?'service:'+row.slice(4):row;
  if(row==='services'){
   const title=await page.raw.locator('#indexPage:not(.hide) .mqh-browse .mqh-browse-title').textContent();
   assert(feed.key.startsWith('service:')&&name==='See all: '+title,'J09 See all opened another service');
  }else assert(feed.key===expected,'J09 See all opened another feed '+row);
  if(observeService&&feed.cards){
   const service=await serviceBrowseBack(page);
   // proves: VF-0334
   if(service){e.serviceBrowseBack=service;e.behaviorIds.push('VF-0334');}
  }
  await allowedDom(page,base,await credentials(page));
  e.dom.push(feed);
  await page.raw.goBack();
  await page.waitFor(()=>!document.querySelector('#indexPage:not(.hide) .mqh-browse'),{timeout:30000});
 }
 await home(page,base);
}

async function runJ09Browse(page, base, evidence) {
 await home(page, base);
 const identityFile = arg('identity-file');
 const tier = identityFile ? JSON.parse(fs.readFileSync(identityFile, 'utf8')).tier : null;
 const ownedPagedTier = tier && tier.tier !== 'small' ? tier : null;
 const itemCount = ownedPagedTier?.itemCount;
 assert(!ownedPagedTier || (Number.isSafeInteger(itemCount) && itemCount >= 0), 'J09 invalid fixture item count');
 // The native scan verifies this manifest count. Include a possible empty terminal page.
 const fixtureSteps = ownedPagedTier ? Math.max(browseDefaultSteps, Math.ceil(itemCount / browsePageSize) + 1) : undefined;
 await settledBrowseJourney(page, base, evidence, fixtureSteps);
 return fixtureSteps;
}

async function verifyDecadeBoundaries(page,base,e,fixtureSteps) {
 assert(arg('people'),'J09 decade boundaries require the rig people file');
 const viewer=await credentials(page),administrator=await admin(base);
 const query=params=>apiGet(base,viewer,'/Items?'+new URLSearchParams({userId:viewer.UserId,Recursive:'true',...params}));
 const read=id=>apiGet(base,administrator,`/Users/${administrator.UserId}/Items/${id}`);
 const movies=(await query({IncludeItemTypes:'Movie',Limit:'4'})).Items;
 assert(movies.length===4,'J09 needs four native boundary movies');
 const original=[],proof={subjects:[],feeds:[],restored:[]};
 e.decadeBoundaries=proof;
 const fields=item=>[item.ProductionYear??null,item.PremiereDate?new Date(item.PremiereDate).toISOString():null];
 let failure;
 try{
  for(const [index,year] of [1989,1990,1999,2000].entries()){
   const item=await read(movies[index].Id),premiere=new Date(Date.UTC(year,0,1)).toISOString();
   original.push(item);
   await call(base,administrator,'POST','/Items/'+item.Id,{...item,ProductionYear:year,PremiereDate:premiere});
   const fresh=await read(item.Id);
   assert(fresh.ProductionYear===year&&fields(fresh)[1]===premiere,'J09 boundary metadata did not persist');
   proof.subjects.push({id:fresh.Id.toLowerCase(),year:fresh.ProductionYear});
  }
  await page.reload();
  for(const start of [1980,1990,2000]){
   const key='decade:'+start,years=Array.from({length:10},(_,offset)=>start+offset).join(',');
   const oracle=await query({IncludeItemTypes:'Movie,Series',Years:years,EnableTotalRecordCount:'true',Limit:'150000'});
   const eligible=oracle.Items.map(item=>({id:item.Id.toLowerCase(),year:item.ProductionYear}));
   const allowed=new Set(eligible.map(item=>item.id));
   assert(oracle.TotalRecordCount===eligible.length&&allowed.size===eligible.length&&
    eligible.every(item=>Number.isInteger(item.year)&&item.year>=start&&item.year<start+10),'J09 native year oracle is incomplete');
   const requestStart=page.requests.length;
   await page.navigate(new URL('web/#/home?mq='+encodeURIComponent(key),base).toString());
   const feed=await paginateBrowse(page.raw,e.server,fixtureSteps);
   const observed=await page.evaluate(()=>({url:location.href,actor:window.ApiClient.getCurrentUserId(),
    ids:[...document.querySelectorAll('#indexPage:not(.hide) .mqh-browse .mqh-card[data-id]')].map(node=>node.dataset.id.toLowerCase())}));
   const requestGuids=page.requests.slice(requestStart).filter(request=>{
    const url=new URL(request.url),parameters=new URLSearchParams([...url.searchParams].map(([name,value])=>[name.toLowerCase(),value]));
    return request.method==='GET'&&request.status===200&&url.pathname.endsWith('/Items')&&parameters.get('userid')===viewer.UserId&&
     parameters.get('years')===years&&parameters.get('sortby')==='CommunityRating,SortName'&&!parameters.has('mincommunityrating');
   }).map(request=>request.requestGuid);
   proof.feeds.push({key:feed.key,done:feed.done,...observed,eligible,total:oracle.TotalRecordCount,requestGuids});
   assert(feed.key===key&&observed.actor===viewer.UserId,'J09 native Browse decade route or actor differs '+key);
   const shown=new Set(observed.ids);
   assert(observed.ids.every(id=>allowed.has(id))&&proof.subjects.every(item=>shown.has(item.id)===(item.year>=start&&item.year<start+10)),
    'J09 boundary title appeared in the wrong decade or was missing from '+key);
   assert(requestGuids.length,'J09 expected native Browse decade request missing '+key);
  }
 }catch(error){failure=error;throw error;}
 finally{
  const failures=[];
  for(const item of original.reverse()){
   try{
    await call(base,administrator,'POST','/Items/'+item.Id,item);
    assert(JSON.stringify(fields(await read(item.Id)))===JSON.stringify(fields(item)),'J09 boundary metadata was not restored');
    proof.restored.push(item.Id.toLowerCase());
   }catch(error){failures.push(error);}
  }
  if(failures.length)throw new AggregateError(failure?[failure,...failures]:failures,'J09 boundary fixture restoration failed');
 }
 // proves: VF-0380
 e.behaviorIds.push('VF-0380');
 await home(page,base);
}

async function verifyMountedLibraryOptOut(page,base,e,card) {
 const viewer=await credentials(page),original=await prefs(base,page);
 const anchor=card.locator('.cardText a[href*="/details?"]:visible').first();
 await anchor.waitFor({state:'visible',timeout:15000});
 await anchor.scrollIntoViewIfNeeded();
 const link=await anchor.elementHandle();
 const witness=await link.evaluateHandle(node=>{
  const selected=node.closest('.card[data-id]'),container=selected.closest('.itemsContainer'),page=container.closest('.libraryPage');
  const cards=[...container.querySelectorAll('.card[data-id]')];
  const state={click:null,expectedUrl:node.href};
  node.addEventListener('click',event=>{
   state.click={id:selected.dataset.id.toLowerCase(),trusted:event.isTrusted,originalAnchor:event.currentTarget===node};
  },{capture:true,once:true});
  state.inspect=()=>{
   const current=[...container.querySelectorAll('.card[data-id]')],sheet=document.getElementById('velvetfin-theme');
   const customArtwork=[...container.querySelectorAll('[data-mqh-native-src]')]
    .filter(image=>image.getAttribute('data-src')!==image.getAttribute('data-mqh-native-src'));
   return {url:location.href,origin:performance.timeOrigin,actor:window.ApiClient.getCurrentUserId(),
    ids:current.map(card=>card.dataset.id.toLowerCase()),href:node.getAttribute('href'),nativeLabel:node.textContent.trim(),
    lookOn:document.documentElement.classList.contains('mq-look-on'),sheetOn:!!sheet&&!sheet.disabled&&!!sheet.sheet,
    libraryStyling:page.classList.contains('mqh-library-page'),ownedArtwork:customArtwork.length,
    pageSame:page.isConnected&&!page.closest('.hide,[hidden]')&&page.getBoundingClientRect().width>0,
    containerSame:container.isConnected&&page.contains(container)&&container.getBoundingClientRect().width>0,
    cardsSame:current.length===cards.length&&current.every((card,index)=>card===cards[index]),anchorSame:node.isConnected&&selected.contains(node)};
  };
  return state;
 });
 const proof=e.nativeLibraryOptOut={};
 let restore=false;
 try{
  proof.before=await witness.evaluate(state=>state.inspect());
  assert(proof.before.lookOn&&proof.before.sheetOn&&proof.before.libraryStyling&&proof.before.ids.length&&proof.before.nativeLabel,
   'J16 native library did not start with the Velvetfin look');
  await panel(page);
  const section=page.raw.locator('.mqx-panel button[aria-controls="mqx-sec-look"]');
  if(await section.getAttribute('aria-expanded')==='false')await section.click();
  const control=page.raw.getByRole('switch',{name:'Velvetfin look',exact:true});
  assert(await control.getAttribute('aria-checked')==='true','J16 look switch did not start enabled');
  restore=true;
  await control.click();
  await close(page);
  await page.waitFor(()=>!document.documentElement.classList.contains('mq-look-on')&&document.getElementById('velvetfin-theme')?.disabled&&
   !document.querySelector('.libraryPage:not(.hide).mqh-library-page'),{timeout:15000});
  proof.savedTheme=(await prefs(base,page)).CustomPrefs.theme;
  proof.after=await witness.evaluate(state=>state.inspect());
  const {before,after}=proof;
  assert(proof.savedTheme==='off'&&!after.lookOn&&!after.sheetOn&&!after.libraryStyling&&after.ownedArtwork===0,
   'J16 look-off did not retire owned library styling');
  assert(after.pageSame&&after.containerSame&&after.cardsSame&&after.anchorSame&&after.actor===before.actor&&
   after.origin===before.origin&&after.url===before.url&&after.href===before.href&&after.nativeLabel===before.nativeLabel&&
   JSON.stringify(after.ids)===JSON.stringify(before.ids),'J16 look-off changed the mounted native library or its title link');
  const expectedUrl=await witness.evaluate(state=>state.expectedUrl);
  await link.click();
  await page.waitFor(expected=>location.href===expected&&!!document.querySelector('#itemDetailPage:not(.hide)'),{timeout:25000},expectedUrl);
  proof.click=await witness.evaluate(state=>state.click);
  proof.details=await page.evaluate(()=>({url:location.href,origin:performance.timeOrigin,actor:window.ApiClient.getCurrentUserId(),
   visible:!!document.querySelector('#itemDetailPage:not(.hide)')}));
  assert(proof.click?.trusted&&proof.click.originalAnchor&&proof.details.actor===viewer.UserId,
   'J16 preserved native anchor did not receive trusted input');
 }finally{
  await witness.dispose();
  await link.dispose();
  if(restore){
   await call(base,viewer,'POST',`/DisplayPreferences/velvetfin?userId=${viewer.UserId}&client=velvetfin`,original);
   proof.restored=JSON.stringify(await prefs(base,page))===JSON.stringify(original);
   assert(proof.restored,'J16 did not restore the original preferences');
  }
 }
 // proves: VF-0385
 e.behaviorIds.push('VF-0385');
}

async function verifyPanelAndModalKeyboard(page,base,e) {
 const viewer=await credentials(page),original=await prefs(base,page);
 const proof=e.keyboardModalScope={actorBefore:viewer.UserId,customize:{},collections:[]};
 await require('./keyboard-boundaries').keyboard(page,proof.customize);
 const {activate,keyboardAudit}=require('./native-dialog-boundaries');
 const get=route=>apiGet(base,viewer,route);
 const catalogue=(await get(`/Items?userId=${viewer.UserId}&Recursive=true&IncludeItemTypes=Movie&Fields=People&Limit=100000`)).Items;
 let selected;
 for(const candidate of catalogue.filter(item=>item.People?.some(person=>person.Id))){
  const items=await get(`/Items/${candidate.Id}/Similar?userId=${viewer.UserId}&Limit=12`);
  if(items.Items?.length){selected=candidate;break;}
 }
 assert(selected,'J17 needs a real accessible movie with cast and similar items');
 await page.navigate(new URL('web/#/details?id='+selected.Id,base).toString());
 await page.waitFor(()=>!!document.querySelector('#itemDetailPage:not(.hide) .mq-detail-collection-button'),{timeout:30000});
 for(const [kind,title] of [['cast','Cast & Crew'],['similar','More Like This']]){
  const panel='.mq-detail-modal--'+kind,dialog=page.raw.locator(panel);
  const opener='.mq-detail-collection-button[aria-controls="'+await dialog.getAttribute('id')+'"]';
  const flow={kind,keyboard:[]};
  proof.collections.push(flow);
  const trace=await page.raw.evaluateHandle(()=>{
   const events=[],capture=event=>events.push({type:event.type,key:event.key,trusted:event.isTrusted});
   document.addEventListener('keydown',capture,true);
   return{events,stop:()=>document.removeEventListener('keydown',capture,true)};
  });
  try{
   await activate(page,opener,'Enter',flow.keyboard);
   await dialog.waitFor({state:'visible'});
   assert(await dialog.getAttribute('role')==='dialog'&&await dialog.getAttribute('aria-modal')==='true'&&
    await dialog.locator(':scope > .mq-detail-modal-head > h2').innerText()===title,'J17 opened an unrelated collection modal');
   await keyboardAudit(page,panel,flow);
   await page.raw.keyboard.press('Escape');
   await dialog.waitFor({state:'hidden'});
   flow.escape={closed:!await dialog.isVisible(),openerRestored:await page.evaluate(selector=>document.activeElement===document.querySelector(selector),opener)};
   assert(flow.escape.closed&&flow.escape.openerRestored,'J17 Escape did not close '+title+' and restore its opener');
   await activate(page,opener,'Space',flow.keyboard);
   await dialog.waitFor({state:'visible'});
   await activate(page,panel+' .mq-detail-modal-close','Enter',flow.keyboard);
   await dialog.waitFor({state:'hidden'});
   assert(await page.evaluate(selector=>document.activeElement===document.querySelector(selector),opener),'J17 Enter on Close did not restore '+title);
   flow.keyboardEvents=await trace.evaluate(state=>state.events);
   assert(flow.keyboardEvents.every(event=>event.trusted)&&['Tab','Enter',' ','Escape'].every(key=>flow.keyboardEvents.some(event=>event.key===key)),
    'J17 real keyboard event evidence incomplete for '+title);
  }finally{
   await trace.evaluate(state=>state.stop());
   await trace.dispose();
  }
 }
 proof.actorAfter=await page.evaluate(()=>window.ApiClient.getCurrentUserId());
 proof.preferencesUnchanged=JSON.stringify(await prefs(base,page))===JSON.stringify(original);
 assert(proof.actorAfter===proof.actorBefore&&proof.preferencesUnchanged,'J17 keyboard interaction changed the actor or saved settings');
 // proves: VF-0323
 e.behaviorIds.push('VF-0323');
}

function featuredGesturePoint(distance,insideCard=false) {
 const hero=document.querySelector('.mqh-hero'),slide=hero?.querySelector('.mqh-hero-stage .mqh-slide.is-active');
 const body=slide?.querySelector('.mqh-slide-body');
 if(!body)return null;
 const inCard=!!distance||insideCard,area=inCard?slide:hero;
 const rect=(inCard?body:hero).getBoundingClientRect(),stage=(inCard?slide.closest('.mqh-hero-stage'):hero).getBoundingClientRect();
 const left=Math.max(0,stage.left)+Math.abs(distance),right=Math.min(innerWidth,stage.right)-Math.abs(distance);
 const top=Math.ceil(Math.max(0,rect.top)),bottom=Math.floor(Math.min(innerHeight,rect.bottom));
 const neutral=(x,y)=>{
  const hit=document.elementFromPoint(x,y);
  return hit&&area.contains(hit)&&!hit.closest('a,button,input,select,textarea,[role="button"],[data-action],.mqh-hero-controls')&&
   (inCard||!hit.closest('.mqh-slide'));
 };
 for(let y=top+2;y<bottom-1;y+=4){
  for(let x=Math.ceil(left+2);x<right-1;x+=8){
   if([x,x+distance/2,x+distance].every(point=>neutral(point,y)))return{x,y};
  }
 }
 return null;
}
function featuredSlideChanged({route,previous}) {
 if(location.href!==route)throw new Error('J06 gesture left the original Home route');
 const id=document.querySelector('.mqh-slide.is-active')?.dataset.id;
 return !!id&&id!==previous;
}
async function featuredTouchJourney(page,base,e) {
 await home(page,base);
 await page.raw.mouse.move(1,1);
 assert(page.rigEnvironment.hasTouch,'J06 requires a touch-capable context');
 await page.raw.emulateMedia({reducedMotion:'no-preference'});
 const active=()=>page.evaluate(()=>document.querySelector('.mqh-slide.is-active')?.dataset.id);
 const route=page.url;
 const hybrid=page.rigEnvironment.engine==='chromium'&&page.rigEnvironment.layout==='desktop';
 const cardState=()=>page.evaluate(()=>({actor:window.ApiClient.getCurrentUserId(),url:location.href,
  origin:performance.timeOrigin,item:document.querySelector('.mqh-slide.is-active')?.dataset.id?.toLowerCase()||null}));
 const initial=await active();
 assert(initial,'J06 requires a populated active Featured slide');
 await page.evaluate(()=>{
  const events=[],types=['pointerenter','pointerdown','pointerup','pointercancel','touchstart','touchmove','touchend','touchcancel','mouseenter','mouseover','click'];
  const record=event=>events.push({type:event.type,trusted:event.isTrusted,featured:!!event.target.closest?.('.mqh-hero'),
   stage:!!event.target.closest?.('.mqh-hero-stage'),action:event.target.closest?.('[data-action]')?.getAttribute('data-action')||null,
   item:event.target.closest?.('.mqh-slide')?.dataset.id?.toLowerCase()||null,at:performance.now(),
   rootEnter:event.target.matches?.('.mqh-hero')===true,pointerType:event.pointerType||null,
   firesTouchEvents:event.sourceCapabilities?.firesTouchEvents===true});
  for(const type of types)document.addEventListener(type,record,{capture:true,passive:true});
  window.__vfFeaturedTouch={events,stop(){for(const type of types)document.removeEventListener(type,record,true);}};
 });
 const deliver=async(phase,distance,hold,insideCard=false)=>{
  const before=await active();
  assert(page.url===route&&before,'J06 lost the active Featured slide before '+phase);
  const point=await page.evaluate(featuredGesturePoint,distance,insideCard);
  assert(point,'J06 has no neutral point inside the active slide for '+phase);
  const end={x:point.x+distance,y:point.y};
  await page.touch('touchStart',[point]);
  if(hold)await sleep(hold);
  if(distance)await page.touch('touchMove',[end]);
  await page.touch('touchEnd',[end]);
  const events=await page.evaluate(()=>window.__vfFeaturedTouch?.events.splice(0)||[]);
  e.dom.push({phase,before,point,end,events});
  assert(page.url===route,'J06 '+phase+' left the original Home route');
  const required=distance?['touchstart','touchmove','touchend','pointerdown','pointerup']:['touchstart','touchend'];
  assert(required.every(type=>events.some(event=>event.type===type&&event.trusted&&(distance?event.stage:event.featured))),
   'J06 '+phase+' did not deliver trusted Featured input');
  return {before,events};
 };
 const waitChange=(previous,timeout)=>page.waitFor(featuredSlideChanged,{timeout},{route,previous});
 try{
  const before=hybrid?await cardState():null;
  const tap=await deliver('tap',0,0,hybrid);
  const tapped=await active();
  assert(tapped===initial,'J06 tapping a neutral target changed the current slide');
  if(hybrid){
   e.featuredCompatibility={before,events:tap.events};
   const touchEnd=tap.events.findIndex(event=>event.type==='touchend'&&event.trusted&&event.item===before.item);
   const click=tap.events.findIndex(event=>event.type==='click'&&event.trusted&&event.item===before.item);
   assert(touchEnd>=0&&click>touchEnd&&tap.events.slice(touchEnd+1,click).some(event=>
    event.type==='mouseenter'&&event.trusted&&event.rootEnter&&event.firesTouchEvents),
   'J06 no trusted compatibility mouse entry on Featured after the card tap');
  }
  try{await waitChange(tapped,14000);}
  catch(error){if(hybrid)throw new Error('J06 compatibility mouse entry froze Featured after a trusted card tap',{cause:error});throw error;}
  if(hybrid){
   e.featuredCompatibility.after=await cardState();
   // proves: VF-0349
   e.behaviorIds.push('VF-0349');
  }
  for(const direction of [-1,1]){
   const {before}=await deliver(direction<0?'swipe-left':'swipe-right',direction*80,0);
   await waitChange(before,3000);
  }
  await deliver('long-press',0,700,hybrid);
  const afterLong=await active();
  assert(afterLong,'J06 lost the active slide after long press');
  await waitChange(afterLong,14000);
 }finally{
  await page.evaluate(()=>{window.__vfFeaturedTouch?.stop();delete window.__vfFeaturedTouch;}).catch(()=>{});
 }
}
const handlers={
 // proves: VF-0048, VF-0372
 'J-03':async(page,base,e)=>{
  await home(page,base);const c=await credentials(page);const views=await apiGet(base,c,`/Users/${c.UserId}/Views`);const v=views.Items.find(x=>x.CollectionType==='movies')||views.Items[0];assert(v,'missing native library');await page.navigate(new URL(`web/#/movies?topParentId=${v.Id}`,base).toString());await page.waitFor(()=>!document.querySelector('.mqh-root')||document.querySelector('.mqh-root').getBoundingClientRect().width===0);e.dom.push(await domSummary(page));await home(page,base);await clickCard(page);await page.raw.goBack();await page.waitFor(()=>document.querySelector('.mqh-root'));await page.raw.goBack();await page.raw.goForward();await page.waitFor(()=>document.querySelector('.mqh-root'));const s=await domSummary(page);assert(s.roots===1&&s.heroes===1,'history duplicated home');e.dom.push(s);e.server=await allowedDom(page,base,await credentials(page));
  const beforePrefs=await prefs(base,page),proof={actor:c.UserId,actions:[]};e.dom.push({headerNavigation:proof});
  async function openFeed(){await home(page,base);const more=page.raw.locator('#indexPage:not(.hide) .mqh-root .mqh-more:visible').first();assert(await more.count()===1,'J03 needs an actual visible Home See all control');await more.scrollIntoViewIfNeeded();await more.click();await page.waitFor(()=>!!document.querySelector('#indexPage:not(.hide) .mqh-browse[data-browse]'),{timeout:30000});return page.evaluate(()=>({url:location.href,key:document.querySelector('.mqh-browse')?.dataset.browse,actor:window.ApiClient?.getCurrentUserId?.()}));}
  async function headerSnapshot(){return page.evaluate(()=>{const visible=n=>{const r=n.getBoundingClientRect(),s=getComputedStyle(n);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'&&!n.closest('.hide,[hidden]');};const safeHref=n=>{try{const u=new URL(n.getAttribute('href'),location.href),m=u.hash.match(/^#\/?(home)?(?:\?([^#]*))?$/i),q=new URLSearchParams(m?.[2]||'');return m?{sameOrigin:u.origin===location.origin,path:m[1]?'home':'root',tab:q.get('tab')}:null;}catch{return null;}};return{controls:[...document.querySelectorAll('header a[href],.skinHeader a[href],.headerTabs a[href],.headerTabs [is="emby-tabs"] button.emby-tab-button[data-index],header .MuiToolbar-root > button,.skinHeader .mainDrawerButton,.MuiDrawer-paper a[href],.mainDrawer a[href]')].filter(visible).slice(0,50).map(n=>({tag:n.tagName,route:n.tagName==='A'?safeHref(n):null,index:n.getAttribute('data-index'),role:n.getAttribute('role'),ariaControls:n.getAttribute('aria-controls'),ariaSelected:n.getAttribute('aria-selected'),ariaCurrent:n.getAttribute('aria-current'),active:n.classList.contains('emby-tab-button-active'),menuIcon:!!n.querySelector('svg path[d="M3 18h18v-2H3zm0-5h18v-2H3zm0-7v2h18V6z"]'),drawer:!!n.closest('.MuiDrawer-paper,.mainDrawer')})),panels:[...document.querySelectorAll('#indexPage #homeTab,#indexPage #favoritesTab')].map(n=>({id:n.id,index:n.getAttribute('data-index'),visible:visible(n),active:n.classList.contains('is-active'),sections:n.querySelectorAll('.sections').length}))};});}
  async function activate(node,action,label){if(page.rigEnvironment?.layout?.startsWith('mobile')){assert(page.rigEnvironment.hasTouch,'J03 mobile profile lacks native touch');await node.scrollIntoViewIfNeeded();const box=await node.boundingBox();assert(box&&box.width>0&&box.height>0,'J03 '+label+' has no visible touch target');const point={x:box.x+box.width/2,y:box.y+box.height/2};const hit=await node.evaluate((n,p)=>{const hit=document.elementFromPoint(p.x,p.y);return !!hit&&(hit===n||n.contains(hit));},point);assert(hit,'J03 '+label+' is obscured at the touch point');await page.touch('touchStart',[point]);await page.touch('touchEnd',[point]);(action.input||=[]).push({label,method:'native-touch',point});}else{await node.click();(action.input||=[]).push({label,method:'playwright-click'});}}
  async function headerControl(kind,action){async function routeMatches(selector,drawer){const nodes=page.raw.locator(selector),matches=[];for(let i=0;i<await nodes.count();i++){const node=nodes.nth(i),href=await node.getAttribute('href');let url;try{url=new URL(href,page.url);}catch{continue;}if(url.origin!==new URL(page.url).origin)continue;const ok=kind==='favorites'?/^#\/home\?tab=1$/i.test(url.hash):url.hash==='#/'||(drawer&&url.hash==='#/home');if(ok)matches.push({node,target:{tag:'A',route:url.hash,source:drawer?'native-drawer':'native-header'}});}return matches;}
   const matches=await routeMatches('header a[href]:visible,.skinHeader a[href]:visible,.headerTabs a[href]:visible',false);assert(matches.length<=1,'J03 ambiguous visible native header anchors for '+kind);if(matches.length)return matches[0];const index=kind==='favorites'?'1':'0',buttons=page.raw.locator(`.headerTabs [is="emby-tabs"] button.emby-tab-button[data-index="${index}"]:visible`);assert(await buttons.count()<=1,'J03 ambiguous indexed native header buttons for '+kind);if(await buttons.count())return{node:buttons.first(),target:{tag:'BUTTON',index,source:'native-header'}};
   action.drawer={stage:'before-open',controls:await headerSnapshot()};const menu=page.raw.locator('header .MuiToolbar-root > button:has(svg path[d="M3 18h18v-2H3zm0-5h18v-2H3zm0-7v2h18V6z"]):visible,.skinHeader .mainDrawerButton:visible');assert(await menu.count()===1,'J03 missing unique visible native drawer opener');await activate(menu.first(),action,'open-native-drawer');action.drawer.stage='opened';try{await page.waitFor(expected=>{const visible=n=>{const r=n.getBoundingClientRect(),s=getComputedStyle(n);return r.width>0&&r.height>0&&r.right>0&&r.left<innerWidth&&r.bottom>0&&r.top<innerHeight&&s.display!=='none'&&s.visibility!=='hidden'&&!n.closest('.hide,[hidden]');};return [...document.querySelectorAll('.MuiDrawer-paper,.mainDrawer')].filter(visible).some(drawer=>[...drawer.querySelectorAll('a[href]')].filter(visible).some(a=>{try{const u=new URL(a.getAttribute('href'),location.href);return u.origin===location.origin&&(expected==='favorites'?/^#\/home\?tab=1$/i.test(u.hash):u.hash==='#/'||u.hash==='#/home');}catch{return false;}}));},{timeout:15000},kind);action.drawer.visible=await headerSnapshot();const found=await routeMatches('.MuiDrawer-paper:visible a[href]:visible,.mainDrawer:visible a[href]:visible',true);action.drawer.matches=found.map(x=>x.target);const canonical=kind==='home'?found.filter(item=>item.target.route==='#/home'):found;assert(canonical.length<=1,'J03 ambiguous canonical native drawer route for '+kind);const chosen=canonical.length===1?canonical[0]:(kind==='home'&&found.length===1&&found[0].target.route==='#/'?found[0]:null);assert(chosen,'J03 missing unambiguous native drawer route for '+kind);action.drawer.chosen={...chosen.target,reason:kind==='home'?(canonical.length?'native-home-route':'sole-root-home-route'):'unique-favorites-route'};action.drawer.stage='route-found';return chosen;}catch(error){action.drawer.failure=String(error.message||error);action.drawer.failedControls=await headerSnapshot().catch(()=>null);throw error;}}
  for(const kind of ['favorites','home']){const action={kind};proof.actions.push(action);action.beforeOpen=await headerSnapshot();action.feed=await openFeed();action.before=await headerSnapshot();assert(action.feed.key&&action.feed.actor===c.UserId,'J03 feed identity missing or changed');const control=await headerControl(kind,action);action.target=control.target;try{await activate(control.node,action,'select-'+kind);await page.waitFor(expected=>{const index=document.querySelector('#indexPage:not(.hide)'),hash=location.hash,tabIndex=expected==='favorites'?'1':'0';if(!index||document.querySelector('.mqh-browse'))return false;const visible=n=>{const r=n.getBoundingClientRect(),s=getComputedStyle(n);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'&&!n.closest('.hide,[hidden]');};const tabs=[...document.querySelectorAll('.headerTabs [is="emby-tabs"] .emby-tab-button[data-index]')].filter(visible);if(tabs.length&&!tabs.some(n=>n.getAttribute('data-index')===tabIndex&&(n.classList.contains('emby-tab-button-active')||n.getAttribute('aria-selected')==='true'||n.getAttribute('aria-current')==='page')))return false;const panel=index.querySelector(expected==='favorites'?'#favoritesTab[data-index="1"]':'#homeTab[data-index="0"]');if(!panel||!visible(panel))return false;if(expected==='favorites')return /^#\/home\?tab=1$/i.test(hash)&&!!panel.querySelector('.sections');return (hash==='#/'||hash==='#/home'||hash==='#/home?tab=0')&&!!panel.querySelector('.mqh-root .mqh-card[data-id]');},{timeout:30000},kind);action.after=await page.evaluate(()=>({url:location.origin+location.pathname+location.hash,actor:window.ApiClient?.getCurrentUserId?.(),feed:document.querySelector('.mqh-browse')?.dataset.browse||null,favoriteSections:document.querySelectorAll('#indexPage:not(.hide) #favoritesTab[data-index="1"] .sections').length,homeCards:document.querySelectorAll('#indexPage:not(.hide) #homeTab[data-index="0"] .mqh-root .mqh-card[data-id]').length}));assert(action.after.actor===c.UserId&&!action.after.feed,'J03 header action changed actor or retained feed');}finally{action.afterControls=await headerSnapshot().catch(()=>null);}}
  const afterPrefs=await prefs(base,page);assert(JSON.stringify(beforePrefs)===JSON.stringify(afterPrefs),'J03 native header navigation changed preferences');proof.preferencesUnchanged=true;e.behaviorIds=[...new Set([...e.behaviorIds,'VF-0048','VF-0372'])];
 },
 'J-04':async(page,base,e)=>{await home(page,base);const c=await credentials(page);const items=await apiGet(base,c,`/Items?userId=${c.UserId}&IncludeItemTypes=Movie&Recursive=true&Limit=1`);const views=await apiGet(base,c,`/Users/${c.UserId}/Views`);const routes=['#/home','#/home?mq=recentMovies',`#/details?id=${items.Items[0].Id}`,`#/movies?topParentId=${views.Items[0].Id}`,'#/mypreferencesmenu'];for(const route of routes){await page.navigate(new URL('web/'+route,base).toString());await sleep(400);const before=page.url;await page.reload();await sleep(500);assert(new URL(page.url).hash===new URL(before).hash,'reload changed route '+route);const snap=await domSummary(page);assert(snap.roots<=1&&snap.heroes<=1,'reload duplicated home');e.dom.push({route,...snap});}await home(page,base);},
 'J-05':async(page,base,e)=>{await page.raw.emulateMedia({reducedMotion:'no-preference'});await page.reload();await home(page,base);assert(await page.raw.locator('.mqh-slide').count()>1,'Featured needs multiple slides');const active=()=>page.evaluate(()=>document.querySelector('.mqh-slide.is-active')?.dataset.id);await page.raw.mouse.move(1,1);const first=await active();await page.waitFor(old=>document.querySelector('.mqh-slide.is-active')?.dataset.id!==old,{timeout:14000},first);await page.raw.locator('.mqh-hero').hover();const paused=await active();await sleep(10500);assert(await active()===paused,'Featured moved while mouse hovered');await page.raw.mouse.move(1,1);await page.waitFor(old=>document.querySelector('.mqh-slide.is-active')?.dataset.id!==old,{timeout:14000},paused);await page.navigate(new URL('web/#/home?tab=1',base).toString());await sleep(10500);await page.navigate(new URL('web/#/home?tab=0',base).toString());await page.waitFor(()=>document.querySelector('.mqh-slide.is-active'));const returning=await active();await page.waitFor(old=>document.querySelector('.mqh-slide.is-active')?.dataset.id!==old,{timeout:14000},returning);e.dom.push({first,paused,returned:await active()});},
 'J-06':featuredTouchJourney,
 'J-07':async(page,base,e)=>require('./j07-featured').run({page,base,e,credentials,apiGet,admin,call,config,home,selectSource,allowedDom,sleep}),
 'J-08':async(page,base,e)=>{
  const helper=require('./j08-rows'),user=await credentials(page),person=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users['adult-history'];
  assert(person&&user.UserId.toLowerCase()===person.Id.toLowerCase()&&page.nativeSessionBootstrap?.userId?.toLowerCase()===person.Id.toLowerCase(),'J08 native bootstrap did not authenticate the disposable adult-history actor');
  const progress=e.server.j08={identity:user.UserId,bootstrapUser:page.nativeSessionBootstrap.userId,phases:[],lazyTrace:[]};let failure;
  const get=route=>apiGet(base,user,route),mutate=(method,route,body)=>call(base,user,method,route,body),settings=await get('/Velvetfin/Settings'),configuration=await config(base),original=await prefs(base,page);
  const nativeTv=await page.evaluate(()=>document.documentElement.classList.contains('layout-tv'));let seeded,metadata;
  try{
   if(!nativeTv){const administrator=await admin(base),adminGet=route=>apiGet(base,administrator,route),adminMutate=(method,route,body)=>call(base,administrator,method,route,body);metadata=await helper.seedMetadata({user,adminUserId:administrator.UserId,get,adminGet,adminMutate,settings,prefs:original,progress});progress.metadata=metadata.evidence;seeded=await helper.seedHistory({user,get,mutate,settings,prefs:original,progress});progress.seed=seeded.evidence;await helper.seededDocument({page,userId:user.UserId,credentials,home:()=>home(page,base),progress,genreIndex:{get:(route,signal)=>apiGet(base,user,route,{signal}),settings,prefs:original}});}
   const proof=await helper.run({page,base,user,config:configuration,settings,get,prefs:()=>prefs(base,page),savePrefs:value=>mutate('POST',`/DisplayPreferences/velvetfin?userId=${user.UserId}&client=velvetfin`,value),open:()=>panel(page),close:()=>close(page),dataRich:!nativeTv,progress});
   e.dom.push(...proof.transitions);
  }catch(error){failure=error;progress.phases.push({phase:'handler-failed',at:Date.now(),error:String(error.stack||error)});throw error;}
  finally{const errors=[];for(const [name,fixture] of [['history',seeded],['metadata',metadata]])if(fixture)try{await fixture.restore();}catch(error){errors.push(error);progress.phases.push({phase:name+'-restore-failed',at:Date.now(),error:String(error.stack||error)});}if(errors.length){const all=failure?[failure,...errors]:errors;throw new AggregateError(all,'J08 '+(failure?'original failure: '+failure.message+'; ':'')+'cleanup failure: '+errors.map(error=>error.message).join('; '));}}
 },
 'J-09': async (page, base, e) => {
  const fixtureSteps = await runJ09Browse(page, base, e);
  await verifyDecadeBoundaries(page,base,e,fixtureSteps);
 },
 'J-12':async(page,base,e)=>{const child=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users['child-pg'];e.childVisibilityProof={trace:[],reads:[],stage:'setup'};e.childPolicyFixture={};const writeCheckpoint=j12Checkpoint(page,process.env.VELVETFIN_RIG_RUN),checkpointErrors=[];const checkpoint=(...args)=>{if(checkpointErrors.length)return;try{writeCheckpoint(...args);}catch(error){checkpointErrors.push(error);}};Object.defineProperty(e.childVisibilityProof,'checkpoint',{value:checkpoint});let failure,fixture;checkpoint('start',{childId:child.Id});try{const owner=await admin(base);checkpoint('admin-authenticated',{actor:owner.UserId});fixture=j12PolicyFixture(base,owner,child.Id,e.childPolicyFixture,checkpoint);await fixture.apply();checkpoint('policy-applied',{childId:child.Id});await logout(page);checkpoint('adult-logout-complete',{});await signIn(page,base,child.Name,child.Password);checkpoint('child-signin-complete',{childId:child.Id});await require('./hidden-library-journey').childSurfaces({page,base,expectedId:child.Id,admin:owner,progress:e.childVisibilityProof});checkpoint('child-observation-complete',{});e.dom.push(await domSummary(page));}catch(error){failure=error;e.childVisibilityProof.failure=String(error.stack||error);checkpoint('journey-failure',{name:String(error.name||'Error'),message:String(error.message||error).slice(0,1000).replace(/(?:token|password|authorization)\s*[:=]\s*[^\s,;]+/gi,'[REDACTED]')});throw error;}finally{const errors=[];checkpoint('cleanup-start',{afterFailure:!!failure});try{if(await credentials(page)){checkpoint('cleanup-logout-start',{});await logout(page);checkpoint('cleanup-logout-complete',{});}}catch(error){errors.push(error);checkpoint('cleanup-logout-failed',{name:String(error.name||'Error')});}try{if(fixture){checkpoint('policy-restore-start',{});await fixture.restore();checkpoint('policy-restore-complete',{});}}catch(error){errors.push(error);checkpoint('policy-restore-failed',{name:String(error.name||'Error')});}try{await signIn(page,base,arg('user'),arg('password'));checkpoint('adult-signin-complete',{});}catch(error){errors.push(error);checkpoint('adult-signin-failed',{name:String(error.name||'Error')});}errors.push(...checkpointErrors);if(errors.length)throw new AggregateError(failure?[failure,...errors]:errors,'J12 journey, cleanup or checkpoint failed: '+errors.map(error=>error.message).join('; '));}},
 'J-14':async(page,base,e)=>{await home(page,base);const button=page.raw.locator('.mqh-slide.is-active .mqh-hero-fav,.mqh-slide.is-active .mqh-mobile-list').first();assert(await button.count(),'Featured My List button missing');const id=await button.getAttribute('data-mq-userstate-id');const before=await button.getAttribute('aria-pressed');await button.click();await page.waitForSelector;await sleep(350);const c=await credentials(page);const item=await apiGet(base,c,`/Users/${c.UserId}/Items/${id}`);assert(item.UserData.IsFavorite===(before!=='true'),'UI favorite did not reach server');await call(base,c,item.UserData.IsFavorite?'DELETE':'POST',`/Users/${c.UserId}/FavoriteItems/${id}`);await page.reload();await page.waitFor(()=>document.querySelector('.mqh-root .mqh-card[data-id]'));const fresh=await apiGet(base,c,`/Users/${c.UserId}/Items/${id}`);assert(fresh.UserData.IsFavorite===(before==='true'),'second-device favorite did not converge');e.server={id,before,after:fresh.UserData};},
 'J-16':async(page,base,e)=>{
  const c=await credentials(page),views=await apiGet(base,c,`/Users/${c.UserId}/Views`);
  const library=views.Items.find(x=>x.CollectionType==='movies'&&x.Name==='Movies');
  assert(library,'Movies fixture library missing');
  e.server.library={id:library.Id,name:library.Name,collectionType:library.CollectionType};
  await page.navigate(new URL('web/#/movies?topParentId='+library.Id,base).toString());
  const caps=await require('./native-home-preview').capabilities(page);
  if(!caps.tv){
   const vfCard=page.raw.locator('.libraryPage.mqh-library-mounted .mqh-library-root .mqh-card[data-id]').first();
   await vfCard.waitFor({state:'visible',timeout:30000});
   if(caps.fineHover){
    await vfCard.hover();
    await page.waitFor(()=>document.querySelector('.mqh-pop,.mq-pop,.mqh-preview'),{timeout:15000});
    const vfPop=await page.evaluate(()=>Array.from(document.querySelectorAll('.mqh-pop,.mq-pop,.mqh-preview')).map(x=>({box:x.getBoundingClientRect().toJSON(),width:innerWidth,height:innerHeight})));
    for(const p of vfPop)assert(p.box.left>=0&&p.box.right<=p.width+1&&p.box.top>=0&&p.box.bottom<=p.height+1,'velvetfin library hover escaped viewport');
    await page.raw.mouse.wheel(0,400);
    await page.waitFor(()=>!document.querySelector('.mqh-pop,.mq-pop,.mqh-preview'));
    await page.raw.mouse.move(10,10);
   }
   await page.raw.locator('.mqh-library-root .mqh-browse-classic').click();
   await page.waitFor(()=>!document.querySelector('.libraryPage.mqh-library-mounted'));
  }
  const card=page.raw.locator('.libraryPage:not(.hide):not(#indexPage) .card[data-id][data-type="Movie"]').first();
  await card.waitFor({state:'visible',timeout:30000});
  if(caps.fineHover&&!caps.tv){
   e.libraryPreview={schema:'native-library-preview/v1',capabilities:caps,applicable:true,status:'in-progress'};
   await card.hover();
   await page.waitFor(()=>document.querySelector('.mqh-pop,.mq-pop,.mqh-preview'),{timeout:15000});
   e.dom.push(await page.evaluate(()=>Array.from(document.querySelectorAll('.mqh-pop,.mq-pop,.mqh-preview')).map(x=>({box:x.getBoundingClientRect().toJSON(),width:innerWidth,height:innerHeight}))));
   for(const p of e.dom[0])assert(p.box.left>=0&&p.box.right<=p.width+1&&p.box.top>=0&&p.box.bottom<=p.height+1,'hover escaped viewport');
   await page.raw.mouse.wheel(0,400);
   await page.waitFor(()=>!document.querySelector('.mqh-pop,.mq-pop,.mqh-preview'));
   e.libraryPreview.status='pass';
   await verifyMountedLibraryOptOut(page,base,e,card);
  }else await require('./native-library-nohover').run(page,base,e,card,caps,{apiGet,credentials});
  await home(page,base);
  await require('./native-home-preview').run(page,base,e,{apiGet,credentials});
 },
 'J-17':async(page,base,e)=>{
  const c=await credentials(page);
  for(const type of ['Movie','Series','Season','Episode','BoxSet','Person','Audio']){
   const items=await apiGet(base,c,type==='Person'?`/Persons?userId=${c.UserId}&Limit=1`:
    `/Items?userId=${c.UserId}&IncludeItemTypes=${type}&Recursive=true&Limit=1`);
   assert(items.Items?.length,'corpus missing details item type '+type);
   await page.navigate(new URL('web/#/details?id='+items.Items[0].Id,base).toString());
   await page.waitFor(()=>document.querySelector('#itemDetailPage:not(.hide)'));
   const state=await page.evaluate(()=>({title:document.querySelector('#itemDetailPage')?.innerText.slice(0,500),width:document.documentElement.scrollWidth,viewport:innerWidth}));
   assert(state.width<=state.viewport+2,'details horizontal overflow '+type);
   e.dom.push({type,...state});
  }
  await home(page,base);
  if(page.rigEnvironment.engine==='chromium'&&page.rigEnvironment.layout==='desktop'){
   await verifyPanelAndModalKeyboard(page,base,e);
   await home(page,base);
  }
 },
 'J-21':async(page,base,e)=>{
  const diagnostic=require('./logo-diagnostic');await diagnostic.installTrace(page);
  const c=await credentials(page);const items=await apiGet(base,c,`/Items?userId=${c.UserId}&IncludeItemTypes=Movie&Recursive=true&Limit=100`);
  const cases=[['A\u200bZeroWidth Film',true],['Night Harbor',false]].map(([name,dark])=>{const item=items.Items.find(x=>x.Name===name);assert(item,'missing generated logo-tone case '+name);return {item,dark};});
  const administrator=await admin(base);e.server.logoToneFixture=await call(base,administrator,'POST','/VelvetfinTestProvider/fixture/tone',{items:cases.map(({item,dark})=>({id:item.Id,tone:dark?'dark':'light'}))});
  assert(e.server.logoToneFixture.items?.length===2&&e.server.logoToneFixture.items.every(x=>x.image?.sha256),'tone fixture lacks actual source artwork hashes');
  for(const {item,dark} of cases){
   const finish=await diagnostic.observeItem(page,base,item.Id);let capture=null;
   try{
    await page.navigate(new URL('web/#/details?id='+item.Id,base).toString());await page.waitFor(id=>!!window.__rigActiveLogo?.(id),{timeout:30000},item.Id);
    capture=await finish();e.dom.push(capture);
    const response=capture.responses.find(x=>x.status===200&&x.nativeBody?.complete&&x.nativeBody?.noRefetch&&!x.bodyError&&x.sha256&&x.base64);assert(response,'actual original logo response bytes unavailable: '+JSON.stringify(capture));
    const pixels=await page.evaluate(async base64=>{const raw=atob(base64),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0)),image=await createImageBitmap(new Blob([bytes]));const canvas=document.createElement('canvas');canvas.width=48;canvas.height=Math.max(1,Math.round(48*image.height/image.width));const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0,canvas.width,canvas.height);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let sum=0,weight=0;for(let i=0;i<data.length;i+=4){const a=data[i+3]/255;if(a<.5)continue;sum+=(.299*data[i]+.587*data[i+1]+.114*data[i+2])/255*a;weight+=a;}return {width:image.width,height:image.height,weight,luminance:weight?sum/weight:null};},response.base64);
    assert(pixels.weight>0&&Number.isFinite(pixels.luminance)&&(pixels.luminance<.2)===dark,'actual logo response does not have seeded tone: '+JSON.stringify(pixels));e.dom.push({itemId:item.Id,expectedDark:dark,responseSha256:response.sha256,sourceSha256:e.server.logoToneFixture.items.find(x=>x.id.toLowerCase()===item.Id.toLowerCase())?.image?.sha256,pixels});
    await page.waitFor(({id,expected})=>{const logo=window.__rigActiveLogo?.(id);return !!logo&&logo.classList.contains('mq-logo-dark')===expected;},{timeout:10000},{id:item.Id,expected:dark});
    const tone=await page.evaluate(id=>{const logo=window.__rigActiveLogo(id);return{background:getComputedStyle(logo).backgroundImage,className:logo.className,filter:getComputedStyle(logo).filter};},item.Id);e.dom.push({id:item.Id,expectedDark:dark,...tone});if(dark)assert(/brightness\(0\)/.test(tone.filter)&&/invert\(1\)/.test(tone.filter),'dark logo white filter did not win computed CSS');else assert(!/brightness\(0\).*invert\(1\)/.test(tone.filter),'white logo retained previous dark-logo filter');
   }finally{if(!capture)e.dom.push(await finish());}
  }
  await home(page,base);
 },
 'J-23':async(page,base,e)=>{e.server.nativeHlsActionTimeline=[];const checkpoint=async phase=>{const row={phase,at:Date.now()};e.server.nativeHlsActionTimeline.push(row);try{row.page=await page.evaluate(()=>({url:location.href,timeOrigin:performance.timeOrigin,sampleTime:performance.now(),userId:window.ApiClient?.getCurrentUserId?.()||null,videos:Array.from(document.querySelectorAll('video')).map(v=>({time:v.currentTime,paused:v.paused,ended:v.ended,readyState:v.readyState}))}));row.observation=await require('./native-hls-observer').snapshot(page);}catch(error){row.captureError=String(error.stack||error);}};for(const route of ['home','details']){await checkpoint(route+'-before-home');await home(page,base);if(route==='details')await clickCard(page);await checkpoint(route+'-before-logout');try{await logout(page);}finally{await checkpoint(route+'-after-logout-attempt');}const s=await page.evaluate(()=>({roots:document.querySelectorAll('.mqh-root,.mqx-panel,.mqx-hbtn').length,bodyClass:document.body.className}));assert(s.roots===0,'signout left Velvetfin elements');e.dom.push({route,...s});try{await signIn(page,base,arg('user'),arg('password'));}finally{await checkpoint(route+'-after-signin-attempt');}}},
 'J-28':async(page,base,e)=>{await require('./j28-theme-scope').beforeRoutes(page,e);for(const route of ['#/search','#/mypreferencesmenu','#/dashboard','#/metadata']){await page.navigate(new URL('web/'+route,base).toString());await sleep(500);const native=await page.evaluate(()=>({url:location.href,roots:document.querySelectorAll('.mqh-root').length,detail:document.querySelectorAll('.mq-detail-layout').length,mainText:document.body.innerText.slice(0,200)}));assert(!native.roots&&!native.detail,'Velvetfin home/details scope leaked into native '+route);e.dom.push(native);}await home(page,base);await require('./j28-theme-scope').run(page,base,e);}
};
handlers['J-19']=async(page,base,e)=>{const original=await config(base);const p=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users.admin;await logout(page);await signIn(page,base,p.Name,p.Password);const a=await credentials(page);try{await page.navigate(new URL('web/#/configurationpage?name=Velvetfin',base).toString());await page.waitFor(()=>{const save=document.querySelector('#velvetfinConfigPage button[type=submit]');return save&&!save.disabled;},{timeout:30000});await page.raw.locator('#velvetfinConfigPage form details.mq-card').evaluateAll(nodes=>nodes.forEach(node=>{node.open=true;}));const controls=await page.raw.locator('#velvetfinConfigPage input[id^=mq],#velvetfinConfigPage select[id^=mq]').evaluateAll(nodes=>nodes.map(x=>({id:x.id,type:x.type,value:x.value,checked:x.checked,options:x.options?Array.from(x.options).map(o=>o.value):null,min:x.min,max:x.max})));assert(controls.length>=20,'admin settings corpus unexpectedly small');controls.sort((a,b)=>Number(['mqHomeEnabled','mqThemeEnabled'].includes(a.id))-Number(['mqHomeEnabled','mqThemeEnabled'].includes(b.id)));for(const control of controls){if(control.id==='mqHeroCollection')await page.raw.locator('#mqHeroSource').selectOption('collection');if(control.id==='mqHeroTag')await page.raw.locator('#mqHeroSource').selectOption('tag');const target=page.raw.locator('#'+control.id);let expected;if(control.type==='checkbox'){expected=!control.checked;await require('./admin-checkbox').setChecked(page,control.id,expected);}else if(control.options){expected=control.options.find(x=>x!==control.value);await target.selectOption(expected);}else if(control.type==='color'){const swatch=page.raw.locator('#mqSwatches .mq-swatch:not([data-hex="'+control.value+'"])').first();expected=await swatch.getAttribute('data-hex');await swatch.click();}else if(control.type==='range'||control.type==='number'){const low=Number(control.min||1),high=Number(control.max||60);expected=String(Number(control.value)===high?low:high);if(control.type==='range'){await target.focus();await target.press(Number(control.value)===high?'Home':'End');}else await target.fill(expected);}else{expected=control.id==='mqHeroTag'?'Rig Featured Tag':control.id==='mqHeroCollection'?'Rig Featured':'Rig value';await target.fill(expected);}const response=page.raw.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/Plugins/'+guid+'/Configuration'));await page.raw.locator('#velvetfinConfigPage button[type=submit]').click();const savedResponse=await response;assert(savedResponse.ok(),'admin setting save failed '+control.id);const saved=await apiGet(base,a,`/Plugins/${guid}/Configuration`);const key=control.id.slice(2);assert(String(saved[key])===String(expected),'admin setting did not reach server '+key);e.dom.push({control:control.id,expected,serverValue:saved[key]});}await page.reload();await page.waitFor(()=>document.querySelector('#velvetfinConfigPage button[type=submit]')&&!document.querySelector('#velvetfinConfigPage button[type=submit]').disabled);e.server.roundTrip=await apiGet(base,a,`/Plugins/${guid}/Configuration`);}finally{await config(base,original);await home(page,base).catch(()=>{});await logout(page);await signIn(page,base,arg('user'),arg('password'));}};
// proves: VF-0396
handlers['J-22']=async(page,base,e)=>{
 const {control}=require('./control');const a=await admin(base);const version=JSON.parse(fs.readFileSync(path.join(process.env.VELVETFIN_RIG_RUN,'run-summary.json'),'utf8')).pluginVersion;const people=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users;const current=await credentials(page);const keys=['shared-device-a','shared-device-b'];const actors=[];
 for(const key of keys){const person=people[key];assert(person&&person.FixturePreferences,'J22 missing seeded distinct preference fixture '+key);const auth=await call(base,{AccessToken:''},'POST','/Users/AuthenticateByName',{Username:person.Name,Pw:person.Password});assert(auth.User.Id.toLowerCase()===person.Id.toLowerCase(),'J22 fixture actor mismatch '+key);actors.push({key,userId:auth.User.Id,token:auth.AccessToken,expected:person.FixturePreferences});}
 assert(current&&actors[0].userId!==actors[1].userId,'J22 current or independent actors missing');
 const stable=value=>JSON.stringify(value,(key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([x],[y])=>x.localeCompare(y))):item);
 async function readPeople(){const result={};for(const actor of actors){const data=await apiGet(base,{UserId:actor.userId,AccessToken:actor.token},`/DisplayPreferences/velvetfin?userId=${actor.userId}&client=velvetfin`);assert(data&&data.CustomPrefs,'J22 missing preference record '+actor.key);result[actor.key]=data;}return result;}
 const configuration=await apiGet(base,a,`/Plugins/${guid}/Configuration`),before=await readPeople(),currentBefore=await prefs(base,page);for(const actor of actors)for(const [key,value] of Object.entries(actor.expected))assert(before[actor.key].CustomPrefs[key]===value,'J22 seeded user choice changed before test '+actor.key+'/'+key);assert(stable(before[actors[0].key].CustomPrefs)!==stable(before[actors[1].key].CustomPrefs),'J22 needs distinguishable personal choices');
 const proof={actor:current.UserId,people:actors.map(({key,userId})=>({key,userId})),before:{configuration,preferences:before,currentPreferences:currentBefore}};e.server.lifecycleRetention=proof;let disabled=false;
 try{
  await call(base,a,'POST',`/Plugins/${guid}/${version}/Disable`);disabled=true;await page.navigate('about:blank');await control('restart');await page.navigate(new URL('web/#/home',base).toString());await page.waitFor(()=>document.querySelector('#indexPage:not(.hide) .card[data-id]'),{timeout:45000});const stock=await page.evaluate(()=>({url:location.href,actor:window.ApiClient?.getCurrentUserId?.(),roots:document.querySelectorAll('.mqh-root,.mqx-hbtn').length,injected:!!document.querySelector('script[src*="velvetfin/"]'),nativeCards:document.querySelectorAll('#indexPage:not(.hide) .card[data-id]').length}));assert(stock.actor===current.UserId&&stock.nativeCards>0&&stock.roots===0&&!stock.injected,'disabled plugin did not retain current actor and clean native Home');e.dom.push({disabled:stock});proof.disabledPreferences=await readPeople();assert(stable(proof.disabledPreferences)===stable(before),'J22 personal records changed while disabled');
  await call(base,a,'POST',`/Plugins/${guid}/${version}/Enable`);await page.navigate('about:blank');await control('restart');disabled=false;await home(page,base);const enabledActor=await credentials(page);assert(enabledActor.UserId===current.UserId,'J22 actor changed after re-enable');e.dom.push({enabled:await domSummary(page)});e.server.settingsRestored=await apiGet(base,enabledActor,'/Velvetfin/Settings');proof.after={configuration:await apiGet(base,a,`/Plugins/${guid}/Configuration`),preferences:await readPeople(),currentPreferences:await prefs(base,page)};assert(stable(proof.after.configuration)===stable(configuration),'J22 admin settings changed across disable/enable');assert(stable(proof.after.preferences)===stable(before),'J22 personal records changed across disable/enable');assert(stable(proof.after.currentPreferences)===stable(currentBefore),'J22 current person choices changed across disable/enable');e.behaviorIds=[...new Set([...e.behaviorIds,'VF-0396'])];
 }finally{if(disabled){await call(base,a,'POST',`/Plugins/${guid}/${version}/Enable`);await page.navigate('about:blank');await control('restart');}}
};
async function controlledAvailability(page,base,e,action,onComplete=()=>{},baselineControl=null){
 const {control}=require('./control'),availability=require('./availability-faults'),socketAvailability=require('./availability-websocket');
 if(action==='restart')await home(page,base);
 const c=await credentials(page),before=await apiGet(base,c,'/Velvetfin/Settings'),run=process.env.VELVETFIN_RIG_RUN;
 const summary=JSON.parse(fs.readFileSync(path.join(run,'run-summary.json'),'utf8'));
 const faults=[],pending=new Set(),nativeHeaders=new WeakMap();const headerHashes=headers=>Object.fromEntries(Object.entries(headers).map(([name,value])=>[name.toLowerCase(),availability.sha(Buffer.from(String(value)))]));e.server.restartAvailability={schema:'availability-faults/v1',faults,proofs:[],recoveryAttempts:[]};
 const encode=bytes=>({finished:true,bytes:bytes.length,base64:bytes.toString('base64'),sha256:availability.sha(bytes),representation:'actual browser-exposed body bytes'});
 const observe=response=>{
  if(response.status()!==503||new URL(response.url()).origin!==new URL(base).origin)return;
  const request=page.requestRecords.get(response.request()),rawBad=page.badResponses.findLast(row=>row.url===response.url()&&row.status===503);
  const row={id:'restart-503-'+faults.length,url:response.url(),method:response.request().method(),status:503,requestAt:request?.at,at:rawBad?.at??Date.now(),headers:response.headers(),body:{finished:false}};
  faults.push(row);
  if(rawBad)Object.assign(rawBad,{method:row.method,availabilityResponseId:row.id,requestAt:row.requestAt});
  const headerTask=response.request().allHeaders().then(headers=>{nativeHeaders.set(row,headers);row.requestHeaderSha256=headerHashes(headers);},error=>row.requestHeadersError=String(error.message));
  const task=Promise.race([Promise.all([headerTask,bodyObserver.readResponse(response).then(async observed=>{assert(!observed.bodyError&&observed.nativeBody?.complete===true,'Original restart response body unavailable: '+observed.bodyError);const bytes=Buffer.from(observed.base64,'base64');row.nativeBody=observed.nativeBody;row.nativeHeaders=observed.headers;row.body=encode(bytes);const finished=await response.finished();if(finished)row.transportError=String(finished.message||finished);const native=response.request().timing(),timing={startTime:native.startTime,responseStart:native.responseStart,responseEnd:native.responseEnd};row.transport={requestGuid:response.request()._guid,responseGuid:response._guid,timing};if(request)request.transport=row.transport;if(rawBad)rawBad.transport=row.transport;row.finishedAt=Date.now();},error=>{row.body={finished:false,error:String(error.message)};row.finishedAt=Date.now();})]),sleep(3000).then(()=>{if(!row.body.finished){row.body={finished:false,error:'actual browser body did not settle within 3000ms'};row.finishedAt=Date.now();}})]).finally(()=>pending.delete(task));pending.add(task);
 };
 const bodyObserver=await require('./native-body').observe(page,{origin:new URL(base).origin,pattern:'.*',method:'GET',statuses:[503]});
 const socketObserver=await socketAvailability.observe(page);e.server.restartAvailability.socketLedger=socketObserver.handshakes;
 page.raw.on('response',observe);
 try{
  // Restart an already loaded tab. The native browser's network-idle event and
  // its actual request ledger must both show completed initial HTTP work.
  await page.raw.waitForLoadState('networkidle',{timeout:30000});
  const deadline=Date.now()+30000;let idle;
  do{
   const images=await page.evaluate(()=>Array.from(document.images,image=>{const rect=image.getBoundingClientRect(),style=getComputedStyle(image);return{src:image.currentSrc||image.src,loading:image.loading,visible:rect.width>0&&rect.height>0&&rect.bottom>0&&rect.right>0&&rect.top<innerHeight&&rect.left<innerWidth&&style.display!=='none'&&style.visibility!=='hidden',complete:image.complete};}));
   idle={at:Date.now(),pendingRequests:[...page.pending.entries()],images};
   if(page.pending.size===0&&images.filter(image=>image.visible||image.loading!=='lazy').every(image=>image.complete))break;
   if(Date.now()<deadline)await sleep(50);
  }while(Date.now()<deadline);
  e.server.restartAvailability.initialIdle=idle;
  assert(!idle.pendingRequests.length&&idle.images.filter(image=>image.visible||image.loading!=='lazy').every(image=>image.complete),'Restart precondition: requested/visible initial native Home/image HTTP is unfinished');
  let probe;
  if(action==='upgrade'){
   probe=await require('./native-probe-auth').nativeHeaders(page,c.AccessToken);assert(probe.userId===c.UserId&&probe.serverId===page.nativeSessionBootstrap.serverId,'upgrade pre-probe native identity differs');
   // Native Home can restore its account without reading it again. Ask the
   // retained page's SDK for a fresh response and wait for the raw capture.
   const baselineClockLead=baselineControl.response.completedAt-Date.now();
   assert(baselineClockLead<=5000,'upgrade baseline acknowledgement is ahead of the browser harness clock');
   if(baselineClockLead>0)await sleep(baselineClockLead);
   const currentUserUrl=new URL('Users/Me',base.endsWith('/')?base:base+'/').toString(),currentUserStartedAt=Date.now();
   assert(currentUserStartedAt>=baselineControl.response.completedAt,'upgrade browser current-user read would predate baseline completion');
   const browserUserId=await page.evaluate(async()=> (await window.ApiClient.getJSON(window.ApiClient.getUrl('Users/Me'))).Id);
   assert(browserUserId===c.UserId,'upgrade pre-stop browser current user differs');
   await page.sessionDiagnostics.flush();
   const observed=page.sessionDiagnostics.raw(),current=(observed.authenticationCurrentUsers||[]).filter(row=>row.url===currentUserUrl&&row.status===200&&row.userId===c.UserId&&row.at>=currentUserStartedAt&&(observed.authenticationRequests||[]).some(h=>h.requestGuid===row.requestGuid&&h.at>=currentUserStartedAt&&h.tokens?.length&&h.tokens.every(t=>t.sha256===probe.tokenSha256)));
   assert(current.length,'upgrade lacks actual authenticated browser current-user response');e.server.restartAvailability.preStopBrowserCurrentUser=current;
   const url=new URL('Users/'+c.UserId,base.endsWith('/')?base:base+'/').toString();e.server.restartAvailability.authenticatedPreStopAttempts=[];
   await require('./upgrade-user-recovery').recover({request:page.context.request,url,token:c.AccessToken,userId:c.UserId,headers:probe.headers,attempts:e.server.restartAvailability.authenticatedPreStopAttempts,deadline:Date.now()+10000,sleep,retry503:false});e.server.restartAvailability.authenticatedProbeIdentity={userId:probe.userId,serverId:probe.serverId,tokenSha256:probe.tokenSha256,deviceIdSha256:probe.deviceIdSha256,headerSha256:probe.headerSha256};
  }
  const operation=control(action);
  const controlRequest=JSON.parse(fs.readFileSync(path.join(run,'control-request.json'),'utf8'));
  e.server.restart=await operation;onComplete();
  const artifacts={};for(const key of ['request','response']){const relativePath='control-events/'+controlRequest.nonce+'-'+key+'.json',bytes=fs.readFileSync(path.join(run,relativePath));artifacts[key]={relativePath,rawBase64:bytes.toString('base64'),sha256:availability.sha(bytes)};}
  e.server.restartAvailability.controlRequest=controlRequest;e.server.restartAvailability.controlResponse=e.server.restart;e.server.restartAvailability.controlArtifacts=artifacts;
  let upgradeRecovery;
  if(action==='upgrade'){
   const url=new URL('Users/'+c.UserId,base.endsWith('/')?base:base+'/').toString();e.server.restartAvailability.authenticatedRecoveryAttempts=[];
   const authenticated=await require('./upgrade-user-recovery').recover({request:page.context.request,url,token:c.AccessToken,userId:c.UserId,headers:probe.headers,attempts:e.server.restartAvailability.authenticatedRecoveryAttempts,deadline:e.server.restart.stopRequestedAt+90000,sleep});
   const end=e.server.restart.stopRequestedAt+90000;let socket;
   while(Date.now()<end){socket=socketObserver.handshakes.filter(row=>row.response?.status===101&&row.request&&socketAvailability.epoch(row)>=e.server.restart.stopRequestedAt).sort((a,b)=>socketAvailability.epoch(a)-socketAvailability.epoch(b))[0];if(socket?.frames.length)break;await sleep(100);}
   socketObserver.join();upgradeRecovery={authenticated,preStopAttempts:e.server.restartAvailability.authenticatedPreStopAttempts,recoveryAttempts:e.server.restartAvailability.authenticatedRecoveryAttempts,probeIdentity:e.server.restartAvailability.authenticatedProbeIdentity,preStopBrowserCurrentUser:e.server.restartAvailability.preStopBrowserCurrentUser,handshakes:JSON.parse(JSON.stringify(socketObserver.handshakes)),recoveryHandshakeId:socket?.requestId,nativeSockets:JSON.parse(JSON.stringify(page.sockets)),observedAt:Date.now()};
   e.server.restartAvailability.upgradeRecovery=upgradeRecovery;
   const controlProof={schema:'availability-faults/v1',base,expectedDllSha256:summary.pluginDllSha256,controlRequest,controlResponse:e.server.restart,controlArtifacts:artifacts,upgradeRecovery,baselineControl};
   e.server.restartAvailability.controlProof=controlProof;
   const issues=availability.restartErrors(controlProof);assert(!issues.length,'upgrade control/recovery proof rejected: '+JSON.stringify(issues));
  }
  await Promise.all([...pending]);
  const recoveries=new Map();
  for(let index=0;index<faults.length;index++){
   const fault=faults[index];if(recoveries.has(fault.url))continue;
   const deadline=e.server.restart.stopRequestedAt+90000;let recovered;
   while(Date.now()<deadline){
    const replayHeaders=Object.fromEntries(Object.entries(nativeHeaders.get(fault)||{}).filter(([name])=>/^(authorization|x-emby-authorization|x-emby-token|x-mediabrowser-token|accept)$/i.test(name)));
    const actualProbeHeaders={...replayHeaders,'cache-control':'no-store',pragma:'no-cache'};
    const attempt={url:fault.url,method:'GET',startedAt:Date.now(),requestHeaderSha256:headerHashes(actualProbeHeaders)};e.server.restartAvailability.recoveryAttempts.push(attempt);
    try{const response=await page.context.request.get(fault.url,{headers:actualProbeHeaders,timeout:Math.max(1,Math.min(5000,deadline-Date.now())),failOnStatusCode:false});attempt.at=Date.now();attempt.status=response.status();attempt.headers=response.headers();attempt.body=encode(await response.body());attempt.finishedAt=Date.now();if(attempt.status===200){recovered=attempt;break;}}catch(error){attempt.error=String(error.message);attempt.finishedAt=Date.now();}
    await sleep(150);
   }
   assert(recovered,'exact failed restart URL did not independently return 200: '+fault.url);recoveries.set(fault.url,recovered);
  }
  await Promise.all([...pending]);
  for(const fault of faults){const proof={schema:'availability-faults/v1',base,expectedDllSha256:summary.pluginDllSha256,controlRequest,controlResponse:e.server.restart,controlArtifacts:artifacts,response:fault,recovery:recoveries.get(fault.url),recoveryAttempts:e.server.restartAvailability.recoveryAttempts.filter(attempt=>attempt.url===fault.url),routeRecoveredAt:recoveries.get(fault.url)?.finishedAt,pendingAtStop:{...fault.transport,stopRequestedAt:e.server.restart.stopRequestedAt},...(upgradeRecovery?{upgradeRecovery,baselineControl}:{})};e.server.restartAvailability.proofs.push(proof);proof.validationErrors=availability.errors(proof);if(!proof.validationErrors.length)(page.expectedAvailabilityFaults||=[]).push(proof);}
  const rejected=e.server.restartAvailability.proofs.filter(proof=>proof.validationErrors.length);assert(!rejected.length,'owned restart response proof rejected: '+JSON.stringify(rejected.map(proof=>({id:proof.response.id,errors:proof.validationErrors}))));
  const socketFailures=socketObserver.handshakes.filter(row=>socketAvailability.rejected(row));
  if(socketFailures.length){
   const end=e.server.restart.stopRequestedAt+90000;let first;
   while(Date.now()<end){first=socketObserver.handshakes.filter(row=>row.response?.status===101&&row.request&&socketAvailability.epoch(row)>=e.server.restart.stopRequestedAt).sort((a,b)=>socketAvailability.epoch(a)-socketAvailability.epoch(b))[0];if(first?.frames.length)break;await sleep(100);}
   socketObserver.join();
   const native=await page.evaluate(()=>({userId:window.ApiClient.getCurrentUserId(),serverId:window.ApiClient.serverId()})),now=await credentials(page),bootstrap=page.nativeSessionBootstrap;
   const authority={before:{userId:bootstrap.userId,serverId:bootstrap.serverId,tokenSha256:bootstrap.tokenSha256},after:{...native,tokenSha256:availability.sha(Buffer.from(now?.AccessToken||''))}};
   e.server.restartAvailability.socketProofs=[];
   for(const failed of socketFailures){const proof={schema:'availability-websocket/v1',base,expectedDllSha256:summary.pluginDllSha256,controlRequest,controlResponse:e.server.restart,controlArtifacts:artifacts,handshakes:socketObserver.handshakes,failedHandshakeId:failed.requestId,recoveryHandshakeId:first?.requestId,postStop101Ids:socketObserver.handshakes.filter(row=>row.response?.status===101&&row.request&&socketAvailability.epoch(row)>=e.server.restart.stopRequestedAt).sort((a,b)=>socketAvailability.epoch(a)-socketAvailability.epoch(b)).map(row=>row.requestId),observedAt:Date.now(),authority,nativeSockets:JSON.parse(JSON.stringify(page.sockets)),...(upgradeRecovery?{upgradeRecovery,baselineControl}:{})};proof.validationErrors=socketAvailability.errors(proof);e.server.restartAvailability.socketProofs.push(proof);if(!proof.validationErrors.length)(page.expectedAvailabilitySocketFaults||=[]).push(proof);else (page.availabilitySocketFaults||=[]).push(proof);}
   const bad=e.server.restartAvailability.socketProofs.filter(proof=>proof.validationErrors.length);assert(!bad.length,'owned restart native socket proof rejected: '+JSON.stringify(bad.map(proof=>proof.validationErrors)));
  }
  await page.waitFor(()=>{const root=document.querySelector('.mqh-root');return root&&root.querySelector('.mqh-card[data-id]')&&!root.querySelector('.mqh-load-error');},{timeout:45000});
  const after=await apiGet(base,c,'/Velvetfin/Settings');assert(JSON.stringify(before)===JSON.stringify(after),'controlled replacement changed settings');const dom=await domSummary(page);assert(dom.roots===1&&dom.heroes===1,'controlled replacement lost/duplicated home');e.dom.push(dom);e.server.settingsPreserved=true;
 }finally{page.raw.off('response',observe);await Promise.all([...pending]);await bodyObserver.close();await socketObserver.close();}
}
handlers['J-24']=(page,base,e)=>controlledAvailability(page,base,e,'restart');
handlers['J-25']=async(page,base,e)=>{const {control}=require('./control');let baseline=false;try{await page.navigate('about:blank');const response=await control('load-baseline');baseline=true;const artifacts={},run=process.env.VELVETFIN_RIG_RUN;for(const key of ['request','response']){const relativePath='control-events/'+response.nonce+'-'+key+'.json',bytes=fs.readFileSync(path.join(run,relativePath));artifacts[key]={relativePath,rawBase64:bytes.toString('base64'),sha256:require('./availability-faults').sha(bytes)};}const baselineControl={request:JSON.parse(Buffer.from(artifacts.request.rawBase64,'base64').toString('utf8')),response,artifacts};await page.navigate(new URL('web/#/home',base).toString());await page.waitFor(()=>document.querySelector('.mqh-card[data-id]'),{timeout:45000});const old=await page.evaluate(()=>document.querySelector('script[src*="velvetfin/velvetfin.js"]')?.src);assert(old,'baseline script URL missing');await controlledAvailability(page,base,e,'upgrade',()=>{baseline=false;},baselineControl);const retained=await page.evaluate(()=>({script:document.querySelector('script[src*="velvetfin/velvetfin.js"]')?.src,roots:document.querySelectorAll('.mqh-root').length}));assert(retained.script===old&&retained.roots===1,'open old script did not survive candidate upgrade');await page.reload();await page.waitFor(()=>document.querySelector('.mqh-card[data-id]'),{timeout:45000});const current=await page.evaluate(()=>document.querySelector('script[src*="velvetfin/velvetfin.js"]')?.src);assert(current&&current!==old,'reload did not load the new candidate fingerprint');e.dom.push({old,retained,current});e.server.upgradeFromExactBaseline=true;}finally{if(baseline){await page.navigate('about:blank');await control('upgrade');}}};
handlers['J-20']=(page,base,evidence)=>require('./logos').runLogos(page,base,evidence);
handlers['J-10']=(page,base,evidence)=>require('./customize').run(page,base,evidence);
const originalAdminSettingsJourney=handlers['J-19'];
handlers['J-19']=async(page,base,e)=>{
 await originalAdminSettingsJourney(page,base,e);
 const adminUser=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users.admin;
 await logout(page);await signIn(page,base,adminUser.Name,adminUser.Password);
 try{
  const actor=await credentials(page),route='/Plugins/'+guid+'/Configuration';
  const authored=await apiGet(base,actor,route);
  const submitted={ServiceStyle:'TiLeS',Background:'MiDnIgHt',AccentColor:'#00AaB0'};
  const proof=e.server.publicAppearance={submitted};
  const equal=require('node:util').isDeepStrictEqual;
  try{
   await call(base,actor,'POST',route,{...authored,...submitted,HomeEnabled:true});
   const saved=await apiGet(base,actor,route);
   proof.stored=Object.fromEntries(Object.keys(submitted).map(key=>[key,saved[key]]));
   assert(saved.HomeEnabled===true&&equal(proof.stored,submitted),'J19 persisted appearance lost its authored spelling');
   const url=new URL('web/',base.endsWith('/')?base:base+'/');
   const index=await fetch(url,{cache:'no-store',redirect:'error'});
   proof.index={path:url.pathname,status:index.status};
   assert(index.status===200,'J19 public appearance index failed with HTTP '+index.status);
   const published=require('./j01-observer').publicConfigFromHtml(await index.text());
   proof.published={serviceStyle:published.serviceStyle,look:{background:published.look?.background,accent:published.look?.accent}};
   assert(equal(proof.published,{serviceStyle:'tiles',look:{background:'midnight',accent:'#00aab0'}}),
    'J19 injected public appearance changed the lowercase wire values');
  }finally{
   await call(base,actor,'POST',route,authored);
   proof.restored=equal(await apiGet(base,actor,route),authored);
   assert(proof.restored,'J19 did not restore the original admin configuration');
  }
  await page.navigate(new URL('web/#/configurationpage?name=Velvetfin',base).toString());
  await page.waitFor(()=>{const save=document.querySelector('#velvetfinConfigPage button[type=submit]');return save&&!save.disabled;},{timeout:30000});
  // proves: VF-0473 -- actual native dashboard option text against the served public schema.
  await require('./featured-wording').verify(page,'#mqHeroSource',e);
 }finally{await home(page,base).catch(()=>{});await logout(page);await signIn(page,base,arg('user'),arg('password'));}
};
for(const id of ['J-15','J-18','J-27'])handlers[id]=(page,base,evidence)=>require('./playback').run(id,page,base,evidence);
handlers['J-26']=async(page,base,e)=>{assert(new URL(base).pathname.replace(/\/$/,'')==='/jellyfin','J26 requires the actual server BaseUrl=/jellyfin lane');const c=await credentials(page),items=await apiGet(base,c,`/Items?userId=${c.UserId}&IncludeItemTypes=Movie&Recursive=true&Limit=1`),views=await apiGet(base,c,`/Users/${c.UserId}/Views`);for(const route of ['#/home',`#/details?id=${items.Items[0].Id}`,`#/movies?topParentId=${views.Items[0].Id}`,'#/mypreferencesmenu']){await page.navigate(new URL('web/'+route,base).toString());await page.waitFor(()=>document.readyState==='complete');assert(new URL(page.url).pathname.startsWith('/jellyfin/web/'),'route escaped Base URL');e.dom.push({route,url:page.url});}e.server=await apiGet(base,c,'/Velvetfin/Settings');await home(page,base);};
module.exports={handlers,home,panel,close,prefs,config,admin,call,clickCard,paginateBrowse,runJ09Browse,j12PolicyFixture,j12RuntimeWeb,j12NativeUnratedOptions,j12Checkpoint,featuredGesturePoint,featuredSlideChanged};
