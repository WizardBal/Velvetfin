'use strict';
// J-08 assertions are deliberately independent of the page's requests and data cache.
// The caller supplies expectations obtained through authenticated Jellyfin API reads.
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const norm=id=>String(id||'').replace(/-/g,'').toLowerCase();
const group=key=>key.startsWith('genre:')?'genres':key.startsWith('decade:')?'decades':key.startsWith('svc-')?'services':key;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

function validateRows(snapshot,oracle,off=[]){
 const errors=[],disabled=new Set(off),ordered=oracle.order.filter(key=>!disabled.has(key));
 if(snapshot.rootCount!==1||snapshot.activeRootCount!==1)errors.push('expected exactly one active home root and no stale root');
 const seen=new Set();let previous=-1;
 for(const row of snapshot.rows){
  const family=group(row.key),index=ordered.indexOf(family);
  if(disabled.has(family))errors.push('disabled row present: '+row.key);
  if(index<0)errors.push('unexpected row: '+row.key);
  if(index<previous)errors.push('row order differs from admin configuration: '+row.key);
  previous=Math.max(previous,index);
  if(seen.has(row.key))errors.push('duplicate row: '+row.key);seen.add(row.key);
  if(row.skeleton)errors.push('row never finished loading: '+row.key);
  if(row.error)errors.push('row failed to load: '+row.key);
  const spec=oracle.rows[row.key];
  if(!spec){errors.push('no independent oracle for row: '+row.key);continue;}
  const ids=row.ids.map(norm),allowed=new Set(spec.pool.map(norm));
  if(new Set(ids).size!==ids.length)errors.push('duplicate item in '+row.key);
  if(ids.some(id=>!allowed.has(id)))errors.push('item outside server pool in '+row.key);
  if(spec.serviceContainer)continue;
  if(ids.length!==spec.count)errors.push('incorrect cardinality in '+row.key+': '+ids.length+' expected '+spec.count);
  if(spec.ids&&!same(ids,spec.ids.map(norm)))errors.push('incorrect item order/content in '+row.key);
  if(spec.ranks){const ranks=spec.ranks;let last=-1;for(const id of ids){const rank=ranks[id];if(rank===undefined||rank<last)errors.push('incorrect ranked order in '+row.key);last=rank;}const selected=new Set(ids);for(const [id,rank] of Object.entries(ranks))if(rank<last&&!selected.has(id))errors.push('missing higher ranked item in '+row.key);}
 }
 for(const [key,spec] of Object.entries(oracle.rows)){
  if(disabled.has(group(key))||!ordered.includes(group(key)))continue;
  if(spec.count>0&&!seen.has(key))errors.push('expected row absent: '+key);
  if(spec.count===0&&seen.has(key))errors.push('below-minimum row present: '+key);
 }
 const decadeKeys=snapshot.rows.map(x=>x.key).filter(x=>x.startsWith('decade:'));
 if(!same(decadeKeys,decadeKeys.slice().sort((a,b)=>Number(a.slice(7))-Number(b.slice(7)))))errors.push('decade rows out of chronological order');
 const genres=snapshot.rows.map(x=>x.key).filter(x=>x.startsWith('genre:'));
 for(let i=0;i<genres.length;i++)for(let j=i+1;j<genres.length;j++)if((oracle.genreWeights?.[genres[j]]??0)-(oracle.genreWeights?.[genres[i]]??0)>=4)errors.push('genre preference order differs from server history: '+genres[i]+' before '+genres[j]);
 const serviceKeys=snapshot.rows.map(x=>x.key).filter(x=>x.startsWith('svc-'));
 if(oracle.services?.style==='rows'&&!same(serviceKeys,oracle.services.groups.filter(g=>g.items.length>0&&!disabled.has('services')&&ordered.includes('services')).map(g=>'svc-'+g.key)))errors.push('service rows differ from server groups or order');
 return errors;
}

async function settleRows(page,options={}){return require('./lazy-settlement').settle(page,options);}
async function snapshot(page){
 return page.evaluate(()=>{
  const roots=[...document.querySelectorAll('.mqh-root')],active=roots.filter(x=>x.closest('#indexPage:not(.hide)'));
  const rows=active.length===1?[...active[0].querySelectorAll('.mqh-row[data-row]')]:[];
  // Live feeds keep a hidden anchor so they can receive new items on return to Home.
  const emptyAnchor=row=>['continue','mylist','rewatch'].includes(row.dataset.row)&&row.matches('section.mqh-row--empty[hidden]:not(.mqh-skel,.mqh-load-error)')&&
   row.parentElement.matches('.mqh-rows')&&row.parentElement.parentElement===active[0]&&!row.firstChild&&
   !rows.some(other=>other!==row&&other.dataset.row===row.dataset.row);
  return {rootCount:roots.length,activeRootCount:active.length,rows:rows.filter(row=>!emptyAnchor(row)).map(row=>({key:row.dataset.row,skeleton:row.classList.contains('mqh-skel'),error:row.classList.contains('mqh-load-error'),ids:[...row.querySelectorAll('.mqh-card[data-id]')].map(x=>x.dataset.id),...(row.dataset.row==='services'?{service:(()=>{const controls=[...row.querySelectorAll('.mqh-chip,.mqh-svc-tile')],panel=row.querySelector('.mqh-svc-panel');return {style:row.classList.contains('mqh-services--bar')?'bar':row.classList.contains('mqh-services--tiles')?'tiles':null,controls:controls.map(control=>({kind:control.classList.contains('mqh-chip')?'bar':'tiles',name:control.classList.contains('mqh-chip')?(control.firstChild?.textContent||'').trim():(control.querySelector('.mqh-svc-name')?.textContent||'').trim(),expanded:control.getAttribute('aria-expanded'),controls:control.getAttribute('aria-controls')})),panel:panel?{id:panel.id,hidden:panel.hidden,name:panel.querySelector('.mqh-svc-panel-head strong')?.textContent?.trim()||'',ids:[...panel.querySelectorAll('.mqh-card[data-id]')].map(card=>card.dataset.id)}:null};})()}: {})}))};
 });
}
async function verify(page,oracle,off=[],options={}){
 assert(!oracle.unresolved?.length,'J08 oracle has unresolved contracts: '+oracle.unresolved.join(', '));
 await settleRows(page,options);const actual=await snapshot(page),errors=validateRows(actual,oracle,off);
 if(options.onSnapshot)options.onSnapshot({phase:options.phase,actual,errors});
 assert(!errors.length,'J08 row contract: '+errors.join('; '));
 if(oracle.order.includes('services')&&!off.includes('services')&&oracle.services&&['bar','tiles'].includes(oracle.services.style)&&oracle.services.groups.length){
  const root=page.raw.locator('#indexPage:not(.hide) .mqh-root .mqh-row[data-row="services"]');
  assert(await root.count()===1&&(await root.getAttribute('class')).split(/\s+/).includes('mqh-services--'+oracle.services.style),'service layout differs from saved setting');
  const controls=root.locator(oracle.services.style==='bar'?'.mqh-chip':'.mqh-svc-tile');
  assert(await controls.count()===oracle.services.groups.length,'service group count differs from server');
  for(let i=0;i<oracle.services.groups.length;i++){
   const g=oracle.services.groups[i],control=controls.nth(i),name=(await control.innerText()).replace(/\s+/g,' ').trim();
   assert(name.startsWith(g.name),'service group order/name differs from server: '+name+' vs '+g.name);
   if(await control.getAttribute('aria-expanded')!=='true')await control.click();
   assert(await control.getAttribute('aria-expanded')==='true','service group did not open '+g.name);
   const ids=(await root.locator('.mqh-svc-panel .mqh-card[data-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.id))).map(norm);
   const selected=new Set(ids);let last=-1;for(const id of ids){assert(g.ranks[id]!==undefined&&g.ranks[id]>=last,'service group content/order differs from server '+g.name);last=g.ranks[id];}assert(ids.length===Math.min(250,g.items.length)&&Object.entries(g.ranks).every(([id,rank])=>rank>=last||selected.has(id)),'service group cardinality/rank boundary differs from server '+g.name);
  }
 }
 return actual;
}
async function toggle(page,{key,enabled,open,close,prefs}){
 await open();const section=page.raw.locator('[aria-controls="mqx-sec-feeds"]');
 if(await section.getAttribute('aria-expanded')==='false')await section.click();
 const control=page.raw.locator(`[data-feed="${key}"] [role=switch]`);
 assert(await control.count()===1,'missing or duplicate feed control '+key);
 const before=await control.getAttribute('aria-checked');assert(before==='true'||before==='false','invalid switch state '+key);
 if((before==='true')!==enabled)await control.click();
 assert(await control.getAttribute('aria-checked')===String(enabled),'switch did not reflect requested state '+key);
 await close();const saved=await prefs();const off=(saved.CustomPrefs?.rowsOff||'').split(',').filter(Boolean);
 assert(off.includes(key)===!enabled,'saved preference differs from switch '+key);
 await open();if(await section.getAttribute('aria-expanded')==='false')await section.click();
 assert(await control.getAttribute('aria-checked')===String(enabled),'reopened switch differs from saved state '+key);
 await close();return off;
}
module.exports={group,validateRows,settleRows,snapshot,verify,toggle};

// Fixture mutations are external to the already-painted document. Require a
// real new document before accepting any card as evidence of the seeded state.
async function seededDocument({page,userId,credentials,home,progress,genreIndex}){
 const mark=(phase,detail={})=>progress.phases.push({phase,at:Date.now(),...detail});
 if(genreIndex){
  mark('seeded-genre-index-start');
  // Initialize Jellyfin's named genre before checking scoped membership.
  const name=progress.metadata?.genre;
  assert(typeof name==='string'&&name,'J08 seeded genre materialization needs a name');
  const genre=await genreIndex.get('/Genres/'+encodeURIComponent(name)+'?'+new URLSearchParams({userId}),AbortSignal.timeout(genreIndex.timeout??30000));
  assert(genre?.Name===name&&typeof genre.Id==='string'&&norm(genre.Id),'J08 seeded genre materialization returned the wrong name or identity');
  const ready=await waitForSeededGenre({...genreIndex,userId,seed:progress.metadata});
  mark('seeded-genre-index-ready',ready);
 }
 const before=await page.evaluate(()=>performance.timeOrigin);mark('seeded-reload-start',{timeOrigin:before});
 const response=await page.raw.reload({waitUntil:'domcontentloaded'});
 assert(response&&response.ok(),'J08 seeded reload failed');
 await page.waitFor(id=>String(window.ApiClient?.getCurrentUserId?.()||'').replace(/-/g,'').toLowerCase()===String(id).replace(/-/g,'').toLowerCase(),{timeout:45000},userId);
 const after=await page.evaluate(()=>performance.timeOrigin),actor=await credentials(page);
 assert(Number.isFinite(after)&&after!==before,'J08 seeded reload did not create a new document');
 assert(actor&&norm(actor.UserId)===norm(userId),'J08 seeded reload changed authenticated actor');
 mark('seeded-reload-actor-verified',{before,timeOrigin:after,userId:actor.UserId});
 await home();
 const ready=await page.evaluate(()=>({timeOrigin:performance.timeOrigin,userId:window.ApiClient?.getCurrentUserId?.()||null}));
 assert(ready.timeOrigin===after&&norm(ready.userId)===norm(userId),'J08 seeded home changed document or actor');
 mark('seeded-home-ready',ready);
}
module.exports.seededDocument=seededDocument;

async function waitForSeededGenre({get,userId,settings,prefs,seed,timeout=30000,interval=500}){
 const ids=new Set(seed?.ids?.map(norm));
 assert(seed?.genre&&ids.size===seed.ids.length&&ids.size>=8&&!ids.has(''),'J08 seeded genre needs a complete set of seeded titles');
 const deadline=Date.now()+timeout,signal=AbortSignal.timeout(timeout);
 const read=(path,params)=>get('/'+path+'?'+new URLSearchParams({userId,...params}),signal);
 const items=async(path,params)=>{
  const value=await read(path,params);
  assert(Array.isArray(value?.Items)&&Number.isSafeInteger(value.TotalRecordCount)&&value.TotalRecordCount===value.Items.length&&
   (value.StartIndex===undefined||value.StartIndex===0),'J08 seeded genre index received incomplete '+path);
  return value.Items;
 };
 const custom=prefs.CustomPrefs||{},hidden=new Set((custom.libsCustom==='1'?(custom.libsHidden||'').split(','):(settings.defaultHidden||[])).map(norm));
 const views=await read('UserViews');
 assert(Array.isArray(views?.Items),'J08 seeded genre index received invalid UserViews');
 const parents=views.Items.filter(view=>view?.Id&&!hidden.has(norm(view.Id))&&(!view.CollectionType||['movies','tvshows','mixed','homevideos'].includes(view.CollectionType)));
 assert(parents.length>0&&new Set(parents.map(view=>norm(view.Id))).size===parents.length,'J08 seeded genre index has no unique visible parents');
 const scoped=view=>({ParentId:view.Id,IncludeItemTypes:'Movie,Series',Recursive:'true',StartIndex:'0',Limit:'100000',EnableImages:'false',EnableTotalRecordCount:'true'});
 const indexedParent=async view=>{
  const params=scoped(view),genres=await items('Genres',{...params,SortBy:'SortName',Fields:'ItemCounts'});
  const matches=genres.filter(genre=>genre?.Name===seed.genre);
  assert(matches.length<=1,'J08 seeded genre index returned ambiguous names');
  const match=matches[0];
  if(!match)return null;
  assert(norm(match.Id)&&Number.isSafeInteger(match.ChildCount)&&match.ChildCount>=0,'J08 seeded genre index returned invalid genre count or identity');
  const listed=await items('Items',{...params,GenreIds:match.Id}),memberIds=new Set(listed.map(item=>norm(item?.Id)));
  assert(memberIds.size===listed.length&&!memberIds.has(''),'J08 seeded genre index returned invalid or duplicate members');
  assert(match.ChildCount>=memberIds.size,'J08 seeded genre count excludes scoped members');
  return {id:norm(match.Id),ids:memberIds};
 };
 for(let polls=1;Date.now()<deadline;polls++){
  const results=(await Promise.all(parents.map(indexedParent))).filter(Boolean);
  assert(new Set(results.map(result=>result.id)).size<=1,'J08 seeded genre index returned conflicting genre identities');
  const observed=new Set(results.flatMap(result=>[...result.ids]));
  if(Date.now()<deadline&&[...ids].every(id=>observed.has(id)))return {polls,parents:parents.length,seeded:ids.size};
  const remaining=deadline-Date.now();
  if(remaining>0)await require('./playwright').sleep(Math.min(interval,remaining));
 }
 throw Error('J08 seeded genre index readiness timed out');
}

const normalizeServiceText=value=>typeof value==='string'?value.trim().replace(/\s+/g,' '):'';
const serviceLabels=item=>[...(Array.isArray(item.Studios)?item.Studios.map(studio=>studio?.Name):[]),...(Array.isArray(item.Tags)?item.Tags:[])]
 .map(value=>normalizeServiceText(value).toLowerCase()).filter(Boolean);

function customServices(value){
 let choices;try{choices=JSON.parse(value||'{}');}catch{choices={};}
 const raw=choices?.custom,custom=new Map();
 if(raw&&typeof raw==='object'&&!Array.isArray(raw))for(const [key,entry] of Object.entries(raw).slice(0,40)){
  if(!/^custom-[a-z0-9]{1,40}$/.test(key)||!entry||typeof entry!=='object'||Array.isArray(entry))continue;
  const name=normalizeServiceText(entry.name);
  if(!name||name.length>80||!Array.isArray(entry.aliases))continue;
  const aliases=entry.aliases.map(normalizeServiceText);
  if(entry.aliases.some(alias=>typeof alias!=='string')||aliases.some(alias=>alias.length>80))continue;
  const keys=new Set(aliases.map(alias=>alias.toLowerCase()).filter(Boolean));
  if(keys.size&&keys.size<=20)custom.set(key,[key,name,keys]);
 }
 const keys=new Set([...(Array.isArray(choices?.order)?choices.order.filter(key=>custom.has(key)):[]),...[...custom.keys()].sort()]);
 return {definitions:[...keys].map(key=>custom.get(key)),hidden:new Set(Array.isArray(choices?.hidden)?choices.hidden:[])};
}

function serviceGroups(catalog,choices){
 const builtins=[['netflix','Netflix',/^netflix\b/i],['hbo','HBO Max',/^(hbo\b|max$|max originals|cinemax)/i],['prime','Prime Video',/^(prime video|amazon prime|amazon$|amazon (mgm )?studios|amazon freevee|freevee|imdb tv)/i],['apple','Apple TV',/^apple tv\b/i],['hulu','Hulu',/^hulu$/i],['paramount','Paramount+',/^(paramount\+|paramount plus|cbs all access)/i],['disney','Disney+',/^(disney\+|disney plus)/i],['showtime','Showtime',/^(showtime\b|paramount\+ with showtime)/i],['peacock','Peacock',/^peacock$/i]];
 const {definitions:custom,hidden}=customServices(choices);
 const definitions=builtins.concat(custom),other='networks';
 const buckets=new Map([...definitions.map(([key])=>key),other].map(key=>[key,[]]));
 const distinct=new Set();
 for(const title of catalog){
  const id=norm(title.Id);
  assert(id,'J08 service catalog omitted a title ID');
  if(distinct.has(id))continue;
  distinct.add(id);
  const labels=serviceLabels(title);
  const matches=definitions.filter(([, ,match])=>labels.some(label=>match instanceof RegExp?match.test(label):match.has(label)));
  if(matches.length)for(const [key] of matches)buckets.get(key).push(title);
  else buckets.get(other).push(title);
 }
 return definitions.concat([[other,'Other']]).flatMap(([key,name])=>{
  const titles=buckets.get(key);
  return titles.length&&!hidden.has(key)?[{key,name,titles}]:[];
 });
}

const serviceDate=item=>String(item.DateCreated||'').replace(/(?:\.(\d+))?Z$/,(_,fraction='')=>'.'+fraction.padEnd(7,'0')+'Z');

// Independent server reads: no intercepted browser response or DOM-derived expectation.
async function readOracle({get,userId,settings,config,prefs,requireComplete=false,nowMs}){
 const query=async(route,params={})=>{
  const complete=params.Limit==='100000'||requireComplete,q=new URLSearchParams({userId,...params,...(requireComplete?{Limit:'100000'}:{}),...(complete?{EnableTotalRecordCount:'true'}:{})});const result=await get('/'+route+'?'+q);assert(result&&Array.isArray(result.Items),'J08 oracle received an invalid server response for '+route);if(complete)assert(Number.isSafeInteger(result.TotalRecordCount)&&result.TotalRecordCount===result.Items.length,'J08 oracle server inventory is incomplete for '+route);return result.Items;
 };
 const order=String(config.Rows||'').split(',').map(s=>s.trim()).filter(Boolean);
 const custom=prefs.CustomPrefs||{},hidden=new Set((custom.libsCustom==='1'?(custom.libsHidden||'').split(','):(settings.defaultHidden||[])).map(norm));
 const views=await query('UserViews'),hiddenIds=new Set(),visibleIds=new Set();
 for(const view of views.filter(v=>!v.CollectionType||['movies','tvshows','homevideos','musicvideos','mixed'].includes(v.CollectionType))){
  const members=await query('Items',{ParentId:view.Id,Recursive:'true',IncludeItemTypes:'Movie,Series,Video,MusicVideo',Limit:'100000'});
  for(const item of members)(hidden.has(norm(view.Id))?hiddenIds:visibleIds).add(norm(item.Id));
 }
 for(const id of visibleIds)hiddenIds.delete(id);
 const visible=item=>!hiddenIds.has(norm(item.Id))&&!hiddenIds.has(norm(item.SeriesId));
 const items=async(params)=>query('Items',{Recursive:'true',Limit:'100000',Fields:'DateCreated,DateLastMediaAdded,PremiereDate,Genres,SeriesId,SeriesName,Studios,UserData',...params});
 const filtered=async params=>(await items(params)).filter(visible);
 const rows={},make=(key,items,min,limit,random=false,rankBy=null)=>{
  const pool=items.map(x=>x.Id),count=pool.length<min?0:Math.min(pool.length,limit);
  let ranks;if(rankBy){ranks={};let previous,rank=-1;for(const item of items){const value=rankBy(item);if(value!==previous){previous=value;rank++;}ranks[norm(item.Id)]=rank;}}
  rows[key]={pool,count,...(random?{}:rankBy?{ranks}:{ids:pool.slice(0,count)})};
 };
 const resume=(await query('UserItems/Resume',{MediaTypes:'Video',Limit:'40'})).filter(visible);
 const cutoff=new Date((nowMs===undefined?Date.now():nowMs)-365*86400000).toISOString();
 const next=(await query('Shows/NextUp',{Limit:'40',EnableResumable:'false',EnableRewatching:'false',NextUpDateCutoff:cutoff})).filter(visible);
 const used=new Set(),continuation=[];
 for(const item of resume.concat(next)){const id=norm(item.SeriesId||item.Id);if(!used.has(id)){used.add(id);continuation.push(item);}}
 make('continue',continuation,1,24);
 make('latestMovies',await filtered({IncludeItemTypes:'Movie',SortBy:'DateCreated,SortName',SortOrder:'Descending'}),3,24,false,x=>x.DateCreated||'');
 make('latestShows',await filtered({IncludeItemTypes:'Series',SortBy:'DateLastContentAdded,SortName',SortOrder:'Descending'}),3,24,false,x=>x.DateLastMediaAdded||'');
 make('mylist',await filtered({IncludeItemTypes:'Movie,Series',IsFavorite:'true',SortBy:'DateCreated',SortOrder:'Descending'}),1,30,false,x=>x.DateCreated||'');
 make('rewatch',await filtered({IncludeItemTypes:'Movie,Series',Filters:'IsPlayed',SortBy:'DatePlayed',SortOrder:'Descending'}),3,24,false,x=>x.UserData?.LastPlayedDate||'');
 make('gems',await filtered({IncludeItemTypes:'Movie,Series',IsPlayed:'false',MinCommunityRating:'7.5',SortBy:'Random'}),6,24,true);
 make('libraries',views,1,views.length);
 const watched=await filtered({IncludeItemTypes:'Movie,Episode',Filters:'IsPlayed',SortBy:'DatePlayed',SortOrder:'Descending'});
 const last=watched[0],base=last&&(last.Type==='Episode'?last.SeriesId:last.Id);
 const similar=base?(await query('Items/'+base+'/Similar',{Limit:'36'})).filter(x=>norm(x.Id)!==norm(base)&&visible(x)):[];
 make('because',similar,4,24);
 const now=nowMs===undefined?new Date():new Date(nowMs),start=new Date(Date.UTC(now.getFullYear(),0,1)).toISOString(),end=new Date(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate(),23,59,59)).toISOString();
 const dateRange={MinPremiereDate:start,MaxPremiereDate:end,SortBy:'PremiereDate',SortOrder:'Descending'};
 const movies=(await filtered({...dateRange,IncludeItemTypes:'Movie'})).slice(0,24);
 const episodes=(await filtered({...dateRange,IncludeItemTypes:'Episode'})).slice(0,1000),latest=new Map();
 for(const ep of episodes)if(ep.SeriesId&&!latest.has(norm(ep.SeriesId))&&latest.size<24)latest.set(norm(ep.SeriesId),ep.PremiereDate);
 const shows=latest.size?await items({Ids:[...latest.keys()].join(',')}):[];
 const released=movies.map(x=>({item:x,date:x.PremiereDate})).concat(shows.filter(visible).filter(x=>latest.has(norm(x.Id))).map(x=>({item:x,date:latest.get(norm(x.Id))})));
 released.sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
 make('recent',released.map(x=>({...x.item,_oracleRelease:x.date})),3,24,false,x=>x._oracleRelease||'');
 for(const decade of [1980,1990,2000,2010,2020]){
  const years=Array.from({length:10},(_,i)=>decade+i).join(',');
  make('decade:'+decade,await filtered({IncludeItemTypes:'Movie,Series',Years:years,MinCommunityRating:'6',SortBy:'Random'}),8,24,true);
 }
 const names=new Map();
 for(const view of views.filter(v=>!hidden.has(norm(v.Id))&&(!v.CollectionType||['movies','tvshows','mixed','homevideos'].includes(v.CollectionType)))){
  const genres=await query('Genres',{ParentId:view.Id,IncludeItemTypes:'Movie,Series',Recursive:'true',Limit:'100000'});
  for(const genre of genres)if(genre.Name&&!/^(tv movie|mini-?series)$/i.test(genre.Name))names.set(genre.Name,genre.Id);
 }
 for(const [name,id] of names)make('genre:'+name,await filtered({IncludeItemTypes:'Movie,Series',GenreIds:id,SortBy:'Random'}),8,24,true);
 const history=(await filtered({IncludeItemTypes:'Movie,Series',Filters:'IsPlayed',SortBy:'DatePlayed',SortOrder:'Descending'})).slice(0,80),genreWeights={};
 for(const name of names.keys())genreWeights['genre:'+name]=history.reduce((sum,item)=>sum+(item.Genres||[]).filter(g=>g===name).length*3,0)+(now.getMonth()===9&&/horror/i.test(name)?100:0);
 const requestedStyle=custom.services||config.ServiceStyle||'bar',style=['bar','tiles','rows','off'].includes(requestedStyle)?requestedStyle:'bar';
 const catalog=await filtered({IncludeItemTypes:'Movie,Series',Fields:'Studios,Tags,DateCreated',SortBy:'DateCreated,SortName',SortOrder:'Descending,Ascending'});
 const classified=serviceGroups(catalog,custom.serviceGroups);
 const groups=classified.map(({key,name,titles})=>{
  const rowKey='svc-'+key;
  make(rowKey,titles,1,24,false,serviceDate);
  const ranks=rows[rowKey].ranks;
  if(style!=='rows')delete rows[rowKey];
  return {key,name,items:titles.map(title=>title.Id),ranks};
 });
 if(style!=='rows')rows.services={pool:[...new Set(groups.flatMap(g=>g.items))],count:style!=='off'&&groups.length?1:0,serviceContainer:true};
 return {order,rows,services:{style,groups},genreWeights,unresolved:[],hiddenIds:[...hiddenIds],source:'authenticated Jellyfin API'};
}
module.exports.readOracle=readOracle;

async function run({page,base,user,config,settings,get,prefs,savePrefs,open,close,dataRich=false,progress={}}){
 const original=await prefs(),proof=Object.assign(progress,{identity:user.UserId,source:'authenticated Jellyfin API',transitions:[],coverage:{},lazyTrace:progress.lazyTrace||[],phases:progress.phases||[]});
 const mark=(phase,detail={})=>proof.phases.push({phase,at:Date.now(),...detail});mark('prefs-captured',{prefs:original.CustomPrefs});let failure;
 const restore=async()=>{await savePrefs(original);const saved=await prefs();assert(require('./lazy-settlement').samePrefs(saved.CustomPrefs||{},original.CustomPrefs||{}),'J08 failed to restore original saved preferences');};
 try{
  const nativeTv=await page.evaluate(()=>document.documentElement.classList.contains('layout-tv'));
  if(nativeTv){const state=await page.evaluate(()=>({roots:document.querySelectorAll('.mqh-root').length,native:!!document.querySelector('#indexPage:not(.hide)')}));assert(state.native&&state.roots===0,'TV must retain the native home');return {...proof,applicability:'TV uses native home; Velvetfin rows are unavailable',state};}
  await open();const section=page.raw.locator('[aria-controls="mqx-sec-feeds"]');if(await section.getAttribute('aria-expanded')==='false')await section.click();
  const controls=await page.raw.locator('[data-feed]').evaluateAll(nodes=>nodes.map(n=>n.dataset.feed));await close();
  const order=String(config.Rows||'').split(',').map(s=>s.trim()).filter(Boolean);
  assert(same(controls,order),'Customize feed controls differ from admin row configuration');
  for(const key of order)await toggle(page,{key,enabled:true,open,close,prefs});
  const enabledPrefs=await prefs();mark('oracle-read-start');const oracle=await readOracle({get,userId:user.UserId,settings,config,prefs:enabledPrefs});mark('oracle-read-complete');
  proof.oracle=oracle;
  const verifyPhase=(model,off,saved,phase)=>verify(page,model,off,{userId:user.UserId,readPrefs:prefs,expectedPrefs:saved,trace:proof.lazyTrace,phase,onSnapshot:result=>{proof.lastVerification=result;}});
  mark('baseline-start');const baseline=await verifyPhase(oracle,[],enabledPrefs,'J08 baseline');mark('baseline-complete');proof.baseline=baseline;proof.oracle=oracle;
  for(const key of order){
   const entries=Object.entries(oracle.rows).filter(([name])=>group(name)===key),visible=entries.filter(([,spec])=>spec.count>0).map(([name])=>name);
   proof.coverage[key]={expectedVisibleRows:visible,absenceProven:visible.length===0};
   if(dataRich)assert(visible.length>0,'data-rich J08 fixture does not exercise '+key+'; server oracle establishes absence');
  }
  if(dataRich&&order.includes('services')){
   proof.serviceLayouts=[];
   for(const style of [...['bar','tiles','rows'].filter(x=>x!==oracle.services.style),oracle.services.style]){
    await open();const section=page.raw.locator('[aria-controls="mqx-sec-feeds"]');if(await section.getAttribute('aria-expanded')==='false')await section.click();
    const radio=page.raw.locator(`.mqx-feed-layout [role="radio"][data-style="${style}"]`);assert(await radio.count()===1,'service layout control missing '+style);await radio.click();assert(await radio.getAttribute('aria-checked')==='true','service layout radio did not update '+style);await close();
    const saved=await prefs();assert(saved.CustomPrefs?.services===style,'service layout did not persist '+style);
    const styled=await readOracle({get,userId:user.UserId,settings,config,prefs:saved});if(style==='rows')assert(Object.entries(styled.rows).some(([key,spec])=>key.startsWith('svc-')&&spec.count>=3),'data-rich J08 fixture has no service row at its three-show minimum');const actual=await verifyPhase(styled,[],saved,'J08 service '+style);proof.serviceLayouts.push({style,saved:saved.CustomPrefs,actual});
   }
  }
  for(const key of order){
   let off=await toggle(page,{key,enabled:false,open,close,prefs});const savedOff=await prefs();
   await page.waitFor(family=>![...document.querySelectorAll('#indexPage:not(.hide) .mqh-root .mqh-row[data-row]')].some(row=>{const k=row.dataset.row;return (k.startsWith('genre:')?'genres':k.startsWith('decade:')?'decades':k.startsWith('svc-')?'services':k)===family;}),{timeout:30000},key);
   const hidden=await verifyPhase(oracle,off,savedOff,'J08 '+key+' off');
   off=await toggle(page,{key,enabled:true,open,close,prefs});const savedOn=await prefs();
   const restored=await verifyPhase(oracle,off,savedOn,'J08 '+key+' on');
   proof.transitions.push({key,hidden,restored,savedOff:savedOff.CustomPrefs,savedOn:savedOn.CustomPrefs,persisted:true});
  }
  return proof;
 }catch(error){failure=error;mark('journey-failed',{error:String(error.stack||error)});throw error;}
 finally{mark('prefs-restore-start');try{await restore();mark('prefs-restore-complete');}catch(error){mark('prefs-restore-failed',{error:String(error.stack||error)});if(failure)throw new AggregateError([failure,error],'J08 failure: '+failure.message+'; preference cleanup failure: '+error.message);throw error;}}
}
module.exports.run=run;

const historyResumeQuery={MediaTypes:'Video',Limit:'40',
 Fields:'Overview,Genres,ProductionYear,OfficialRating,CommunityRating,RunTimeTicks,ChildCount,DateCreated,DateLastMediaAdded,PremiereDate,PrimaryImageAspectRatio,Status,EndDate',
 EnableImageTypes:'Primary,Backdrop,Thumb,Logo',ImageTypeLimit:'1',EnableTotalRecordCount:'false'};
const resumePosition=item=>{
 const ticks=item?.UserData?.PlaybackPositionTicks,runtime=item?.RunTimeTicks;
 return item?.UserData?.Played===false&&Number.isSafeInteger(ticks)&&ticks>0&&Number.isSafeInteger(runtime)&&ticks<runtime?ticks:0;
};

async function seedResume({query,read,write,movies,visible,saved,state,mark}){
 const resume=()=>query('UserItems/Resume',historyResumeQuery);
 const {resumeRank}=require('./touch-continue-wait');
 const before=await resume();
 const existing=before.slice(0,24).find(item=>visible.has(norm(item?.SeriesId||item?.Id))&&resumePosition(item));
 if(existing)return {id:existing.Id,rank:resumeRank(before,existing.Id),positionTicks:resumePosition(existing),seeded:false};
 const touched=new Set(saved.map(item=>norm(item.id)));
 const candidate=movies.find(item=>item?.Type==='Movie'&&visible.has(norm(item.Id))&&!touched.has(norm(item.Id))&&
  Number.isSafeInteger(item.RunTimeTicks)&&item.RunTimeTicks>=5);
 assert(candidate,'J08 needs a visible playable movie outside the existing history fixture');
 const item=await read(candidate.Id),id=item.Id;
 assert(norm(id)===norm(candidate.Id)&&item.Type==='Movie'&&Number.isSafeInteger(item.RunTimeTicks)&&item.RunTimeTicks>=5,'J08 Resume fixture item identity or runtime changed');
 const original=state(item),positionTicks=Math.round(item.RunTimeTicks*0.2);
 saved.push({id,before:original});mark('history-item-captured',{id,before:original});
 await write(id,{...original,Played:false,PlaybackPositionTicks:positionTicks});
 const persisted=await read(id);
 assert(norm(persisted.Id)===norm(id)&&resumePosition(persisted)===positionTicks,'J08 Resume position did not persist');
 const items=await resume(),rank=resumeRank(items,id);
 assert(rank!==null&&rank<=24&&resumePosition(items[rank-1])===positionTicks,'J08 Resume fixture missing from native window');
 return {id,rank,positionTicks,seeded:true};
}

// Only the canonical disposable history actor is seeded. Pairwise actors never
// pass through this path. Every touched native user-data record is read back.
async function seedHistory({user,get,mutate,settings,prefs,progress={phases:[]}}){
 const mark=(phase,detail={})=>(progress.phases||=[]).push({phase,at:Date.now(),...detail});mark('history-seed-start');
 const c=prefs.CustomPrefs||{},hidden=new Set((c.libsCustom==='1'?(c.libsHidden||'').split(','):(settings.defaultHidden||[])).map(norm));
 const query=async(route,params={})=>{const value=await get('/'+route+'?'+new URLSearchParams({userId:user.UserId,...params}));assert(value&&Array.isArray(value.Items),'J08 history fixture received an invalid '+route+' response');return value.Items;};
 const views=await query('UserViews'),visibleViews=views.filter(v=>!hidden.has(norm(v.Id))&&(!v.CollectionType||['movies','mixed','homevideos'].includes(v.CollectionType)));
 const movies=[];for(const view of visibleViews)movies.push(...await query('Items',{ParentId:view.Id,Recursive:'true',IncludeItemTypes:'Movie',Limit:'100'}));
 const unique=[...new Map(movies.map(x=>[norm(x.Id),x])).values()].slice(0,12);assert(unique.length===12,'J08 fixture has fewer than twelve visible movies for history seeding');
 const visible=new Set();for(const view of views.filter(v=>!hidden.has(norm(v.Id))))for(const item of await query('Items',{ParentId:view.Id,Recursive:'true',IncludeItemTypes:'Movie,Series',Limit:'100000'}))visible.add(norm(item.Id));
 let base;for(const movie of unique){const similar=await query('Items/'+movie.Id+'/Similar',{Limit:'36'});if(similar.filter(x=>norm(x.Id)!==norm(movie.Id)&&visible.has(norm(x.Id))).length>=4){base=movie;break;}}
 assert(base,'J08 fixture has no visible movie with four server-provided similar titles');
 const chosen=[base,...unique.filter(x=>norm(x.Id)!==norm(base.Id)).slice(0,5)],unwatched=unique.filter(x=>!chosen.some(y=>norm(x.Id)===norm(y.Id))),fields=['Played','PlayCount','IsFavorite','PlaybackPositionTicks','LastPlayedDate'],saved=[];
 const read=async id=>get(`/Users/${user.UserId}/Items/${id}`);
 const write=(id,value)=>mutate('POST',`/UserItems/${id}/UserData?userId=${user.UserId}`,value);
 const state=item=>Object.fromEntries(fields.filter(k=>Object.hasOwn(item.UserData||{},k)).map(k=>[k,item.UserData[k]]));
 const restore=async()=>{mark('history-restore-start',{count:saved.length});for(const entry of saved){let actual=state(await read(entry.id));if(!Object.hasOwn(entry.before,'LastPlayedDate')&&Object.hasOwn(actual,'LastPlayedDate'))await mutate('DELETE',`/UserPlayedItems/${entry.id}?userId=${user.UserId}`);await mutate('POST',`/UserItems/${entry.id}/UserData?userId=${user.UserId}`,entry.before);actual=state(await read(entry.id));assert(same(actual,entry.before),'J08 failed to restore user data '+entry.id+': '+JSON.stringify({expected:entry.before,actual}));mark('history-item-restored',{id:entry.id});}mark('history-restore-complete');};
 try{
  for(let i=0;i<chosen.length;i++){const item=await read(chosen[i].Id),before=state(item);saved.push({id:item.Id,before});mark('history-item-captured',{id:item.Id,before});await mutate('POST',`/UserItems/${item.Id}/UserData?userId=${user.UserId}`,{...before,Played:true,PlayCount:Math.max(1,before.PlayCount||0),IsFavorite:true,PlaybackPositionTicks:0,LastPlayedDate:new Date(Date.now()-i*60000).toISOString()});}
  for(const candidate of unwatched){const item=await read(candidate.Id),before=state(item);saved.push({id:item.Id,before});mark('history-item-captured',{id:item.Id,before});await mutate('POST',`/UserItems/${item.Id}/UserData?userId=${user.UserId}`,{...before,Played:false,PlayCount:0,PlaybackPositionTicks:0});}
  const resume=await seedResume({query,read,write,movies,visible,saved,state,mark});
  mark('history-resume-verified',{rank:resume.rank,positionTicks:resume.positionTicks,seeded:resume.seeded});
  mark('history-seed-complete',{count:saved.length});
  return {restore,evidence:{ids:chosen.map(x=>x.Id),unwatched:unwatched.map(x=>x.Id),base:base.Id,before:saved,resume}};
 }catch(error){mark('history-seed-failed',{error:String(error.stack||error)});try{await restore();}catch(cleanup){mark('history-restore-failed',{error:String(cleanup.stack||cleanup)});throw new AggregateError([error,cleanup],'J08 history seed failure: '+error.message+'; cleanup failure: '+cleanup.message);}throw error;}
}
module.exports.seedHistory=seedHistory;

async function seedMetadata({user,adminUserId,get,adminGet,adminMutate,settings,prefs,progress={phases:[]}}){
 const mark=(phase,detail={})=>(progress.phases||=[]).push({phase,at:Date.now(),...detail});mark('metadata-seed-start');
 const custom=prefs.CustomPrefs||{},hidden=new Set((custom.libsCustom==='1'?(custom.libsHidden||'').split(','):(settings.defaultHidden||[])).map(norm));
 const query=async(route,params={})=>{const value=await get('/'+route+'?'+new URLSearchParams({userId:user.UserId,...params}));assert(value&&Array.isArray(value.Items),'J08 metadata fixture received an invalid '+route+' response');return value.Items;};
 const views=await query('UserViews'),movies=[],shows=[];for(const view of views.filter(v=>!hidden.has(norm(v.Id))&&(!v.CollectionType||['movies','tvshows','mixed','homevideos'].includes(v.CollectionType)))){movies.push(...await query('Items',{ParentId:view.Id,Recursive:'true',IncludeItemTypes:'Movie',Limit:'100'}));shows.push(...await query('Items',{ParentId:view.Id,Recursive:'true',IncludeItemTypes:'Series',Limit:'100'}));}
 const chosen=[...new Map(movies.map(item=>[norm(item.Id),item])).values()].slice(0,12);assert(chosen.length===12,'J08 fixture needs twelve visible movies to establish data-rich row thresholds');
 const chosenShows=[...new Map(shows.map(item=>[norm(item.Id),item])).values()].slice(0,3);assert(chosenShows.length===3,'J08 fixture needs three visible shows for a service row');
 const saved=[],tag='Rig J08 Data Rich',year=new Date().getFullYear(),premiere=new Date(Date.UTC(year,0,1)).toISOString();
 const fingerprint=item=>JSON.stringify({ProductionYear:item.ProductionYear??null,CommunityRating:item.CommunityRating??null,PremiereDate:item.PremiereDate?new Date(item.PremiereDate).toISOString():null,Genres:(item.Genres||[]).slice().sort(),Studios:(item.Studios||[]).map(x=>x.Name).sort()});
 const read=id=>adminGet(`/Users/${adminUserId}/Items/${id}`);
 const restore=async()=>{mark('metadata-restore-start',{count:saved.length});for(const item of saved.slice().reverse()){await adminMutate('POST','/Items/'+item.Id,item);const fresh=await read(item.Id);assert(fingerprint(fresh)===fingerprint(item),'J08 failed to restore native item metadata '+item.Id+': '+JSON.stringify({expected:fingerprint(item),actual:fingerprint(fresh)}));mark('metadata-item-restored',{id:item.Id});}mark('metadata-restore-complete');};
 try{
  for(const item of chosen){const before=await read(item.Id);saved.push(before);mark('metadata-item-captured',{id:item.Id,fingerprint:fingerprint(before)});await adminMutate('POST','/Items/'+item.Id,{...before,ProductionYear:year,PremiereDate:premiere,CommunityRating:8.5,Genres:[...new Set([...(before.Genres||[]),tag])]});}
  for(const show of chosenShows){const before=await read(show.Id);saved.push(before);mark('metadata-item-captured',{id:show.Id,fingerprint:fingerprint(before)});await adminMutate('POST','/Items/'+show.Id,{...before,Studios:[{Name:'Netflix'}]});}
  for(const item of saved){const after=await read(item.Id);if(item.Type==='Series')assert((after.Studios||[]).some(x=>x.Name==='Netflix'),'J08 service studio seed was not persisted '+item.Id);else assert(after.ProductionYear===year&&after.CommunityRating===8.5&&(after.Genres||[]).includes(tag),'J08 metadata seed was not persisted '+item.Id);}
  mark('metadata-seed-complete',{count:saved.length});return {restore,evidence:{ids:chosen.map(x=>x.Id),serviceShows:chosenShows.map(x=>x.Id),genre:tag,year,original:saved.map(item=>({id:item.Id,fingerprint:fingerprint(item)}))}};
 }catch(error){mark('metadata-seed-failed',{error:String(error.stack||error)});try{await restore();}catch(cleanup){mark('metadata-restore-failed',{error:String(cleanup.stack||cleanup)});throw new AggregateError([error,cleanup],'J08 metadata seed failure: '+error.message+'; cleanup failure: '+cleanup.message);}throw error;}
}
module.exports.seedMetadata=seedMetadata;
