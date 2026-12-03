/* Owned J11 sole-source scenarios. Raw native actor queries, independent cleanup. */
'use strict';
const crypto=require('node:crypto');
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const norm=value=>String(value||'').replace(/-/g,'').toLowerCase();
const stable=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
// Only editable metadata is projected; computed/user/session and presentation fields are excluded.
const metadataFields=['Name','OriginalTitle','ForcedSortName','SortName','Overview','Taglines','Genres','Studios','Tags','ProductionYear','PremiereDate','DateCreated','CommunityRating','CriticRating','OfficialRating','CustomRating','ProviderIds','People','LockedFields','LockData','PreferredMetadataLanguage','PreferredMetadataCountryCode'];
const fingerprint=item=>stable(Object.fromEntries(metadataFields.filter(key=>Object.hasOwn(item,key)).map(key=>[key,item[key]])));
const metadataDiff=(before,after)=>metadataFields.filter(key=>stable({value:before[key]})!==stable({value:after[key]})).map(key=>({field:key,before:before[key]??null,after:after[key]??null}));
const errorDetail=error=>({name:String(error?.name||'Error'),message:String(error?.message||error),stack:String(error?.stack||error)});
function ownedRenamedFolder(folders,original){
 const locations=Array.isArray(original?.Locations)?original.Locations:[];assert(locations.length>0&&locations.every(x=>typeof x==='string'&&x),'original owned folder paths missing');
 const equal=folder=>Array.isArray(folder.Locations)&&stable([...folder.Locations].sort())===stable([...locations].sort());const candidates=folders.filter(folder=>folder.Name==='Anime'&&equal(folder));
 assert(candidates.length===1&&folders.filter(folder=>folder.Name==='Anime').length===1&&!folders.some(folder=>folder.Name==='TV Shows'),'renamed owned folder missing or ambiguous');return candidates[0];
}
function selectScan(tasks){assert(Array.isArray(tasks),'Native scheduled tasks malformed');const found=tasks.filter(task=>task.Key==='RefreshLibrary');assert(found.length===1&&typeof found[0].Id==='string'&&found[0].Id,'Native RefreshLibrary task missing or ambiguous');return found[0];}
function freshScanComplete(task,id,oldEnd,startedAt){
 assert(task?.Key==='RefreshLibrary'&&task.Id===id,'Native scan task identity changed');const result=task.LastExecutionResult||{},start=Date.parse(result.StartTimeUtc),end=Date.parse(result.EndTimeUtc),fresh=Number.isFinite(start)&&Number.isFinite(end)&&start>=startedAt&&end>=start&&result.EndTimeUtc!==oldEnd;
 if(fresh)assert(result.Status==='Completed'&&result.Key==='RefreshLibrary'&&result.Id===id,'fresh Native library scan did not complete successfully for the same task');return fresh&&result.Status==='Completed'&&task.State==='Idle';
}
function ensureVisibleRows(snapshot,pools){
 assert(snapshot.actor&&snapshot.rootCount===1,'single native actor/home required');
 for(const [key,expected] of Object.entries(pools)){const allowed=new Set(expected.map(norm)),found=snapshot.rows.filter(row=>row.key===key),ids=found[0]?.ids.map(norm)||[];assert(found.length===1&&ids.length>=8&&ids.length===new Set(ids).size&&ids.every(id=>allowed.has(id)), 'visible sole-source row missing, duplicate or outside its query pool: '+key);}
}
async function uniqueRow(page,key){const row=page.raw.locator('#indexPage:not(.hide) .mqh-row[data-row='+JSON.stringify(key)+']');assert(await row.count()===1,'Anime genre row ambiguous');return row;}
async function browserIdentity(page,base,user){
 // Auth actions are append-only. A newer logout, failed or pending sign-in
 // invalidates earlier evidence, including an otherwise valid resume bootstrap.
 try{
  const actions=page.nativeAuthenticationActions;
  assert(actions===undefined||Array.isArray(actions),'identity');
  const latest=actions?.at(-1),interactive=!!actions?.length,evidence=interactive?latest:page.nativeSessionBootstrap;
  assert(evidence&&typeof user?.UserId==='string'&&user.UserId&&typeof user.AccessToken==='string'&&user.AccessToken,'identity');
  if(interactive){
   assert(latest.kind==='sign-in'&&latest.completed===true&&Number.isFinite(latest.start)&&Number.isFinite(latest.completedAt)&&latest.completedAt>=latest.start,'identity');
   assert(norm(latest.nativeIdentity?.uid)===norm(user.UserId)&&norm(latest.nativeIdentity?.userId)===norm(user.UserId)&&latest.nativeIdentity?.serverId&&norm(latest.nativeIdentity.serverId)===norm(latest.serverId),'identity');
  }else assert(evidence.verified===true,'identity');
  const tokenSha256=crypto.createHash('sha256').update(user.AccessToken).digest('hex');
  assert(evidence.userId&&evidence.serverId&&norm(evidence.userId)===norm(user.UserId)&&evidence.tokenSha256===tokenSha256,'identity');
  const native=await require('./native-probe-auth').nativeHeaders(page,user.AccessToken);
  assert(norm(native.userId)===norm(user.UserId)&&native.serverId&&norm(native.serverId)===norm(evidence.serverId)&&native.base===new URL(base).href.replace(/\/$/,'')&&native.tokenSha256===tokenSha256,'identity');
  const stored=await page.evaluate(serverId=>{
   try{const store=JSON.parse(localStorage.getItem('jellyfin_credentials')||'{}'),normalize=value=>String(value||'').replace(/-/g,'').toLowerCase();
    if(!Array.isArray(store.Servers))return null;
    const matches=store.Servers.filter(server=>normalize(server.Id)===normalize(serverId));
    return matches.length===1?{userId:matches[0].UserId,token:matches[0].AccessToken}:null;
   }catch{return null;}
  },native.serverId);
  assert(stored?.userId&&norm(stored.userId)===norm(user.UserId)&&typeof stored.token==='string'&&stored.token&&crypto.createHash('sha256').update(stored.token).digest('hex')===tokenSha256,'identity');
  assert(page.nativeAuthenticationActions===actions&&(interactive?actions.at(-1)===latest&&latest.completed===true:!actions?.length&&page.nativeSessionBootstrap===evidence&&evidence.verified===true),'identity');
  return native;
 }catch{throw Error('Native browser actor/base/server/token identity differs or authentication evidence is incomplete');}
}
async function restoreAfterScan({scanIdle,renameAttempted,restoreLibrary,restoreMetadata}){if(!scanIdle)return;if(renameAttempted&&!await restoreLibrary())return;await restoreMetadata();}
async function restoreNativeLibraryViews(readViews, restart, originalId, renamedId) {
 const original = norm(originalId), renamed = norm(renamedId);
 const retired = view => view.Name === 'Anime' || (renamed && renamed !== original && norm(view.Id) === renamed);
 let views = await readViews();
 assert(Array.isArray(views), 'Native restored library views are missing');
 const restarted = views.some(retired);
 // A completed scan can restore the virtual folder while native views still advertise its former ID.
 if (restarted) {
  await restart();
  views = await readViews();
 }
 assert(Array.isArray(views) && !views.some(retired) &&
  views.filter(view => view.Name === 'TV Shows' && norm(view.Id) === original).length === 1,
 'Native library views did not retire the renamed folder and restore TV Shows');
 return {restarted, views: views.map(({Id, Name}) => ({Id, Name}))};
}
function ensureCompleteFeed(ids,expected){const actual=ids.map(norm),pool=expected.map(norm);assert(actual.length>0&&actual.length===new Set(actual).size&&pool.length===new Set(pool).size&&actual.length===pool.length&&actual.every(id=>pool.includes(id)),'complete Anime feed differs from independent genre pool');}
function ensureInjectedRows(raw,config){
 const allowed=['continue','recent','latestMovies','latestShows','services','because','mylist','rewatch','gems','decades','genres','libraries'];assert(typeof raw==='string'&&raw&&typeof config?.Rows==='string','injected configuration or admin rows missing');const parsed=JSON.parse(raw),expected=config.Rows.split(',').map(x=>x.trim()).filter(x=>allowed.includes(x));assert(parsed&&Array.isArray(parsed.rows)&&stable(parsed.rows)===stable(expected)&&['recent','latestMovies','decades','genres'].every(key=>parsed.rows.includes(key)),'injected row families differ from administrator configuration');return parsed.rows;
}
function ensureHiddenRows(snapshot,keys,forbidden){
 const excluded=new Set(forbidden.map(norm));assert(snapshot.actor&&snapshot.rootCount===1,'single native actor/home required');
 assert(snapshot.ids.every(id=>!excluded.has(norm(id))),'hidden source media appeared on Home');for(const key of keys)assert(!snapshot.rows.some(row=>row.key===key&&row.ids.some(id=>excluded.has(norm(id)))),'hidden source appeared in '+key);
}
async function run({page,base,user,admin,home,progress}){
 const proof={schema:'j11-sole-source/v1',actor:user.UserId,reads:[],mutations:[],completed:[]};progress.soleSource=proof;
 const root=new URL(base);assert(['127.0.0.1','localhost','[::1]'].includes(root.hostname),'owned loopback fixture required');
 const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
 async function request(actor,method,route,body){
  const url=new URL(route.replace(/^\//,''),root.href.endsWith('/')?root.href:root.href+'/');assert(url.origin===root.origin,'request escaped fixture origin');const raw=body===undefined?null:JSON.stringify(body),start=Date.now();
  let authorization,identity;if(actor===user){const native=await browserIdentity(page,base,user);authorization=native.headers;identity={kind:'browser-native',serverId:native.serverId,tokenSha256:native.tokenSha256,deviceIdSha256:native.deviceIdSha256,decodedDeviceIdSha256:native.decodedDeviceIdSha256,headerSha256:native.headerSha256};}else{assert(actor===admin,'unknown fixture actor');const value=`MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="j11-sole-source", Version="1.0", Token="${admin.AccessToken}"`;authorization={authorization:value};identity={kind:'admin-fixture',tokenSha256:digest(Buffer.from(admin.AccessToken)),headerSha256:{authorization:digest(Buffer.from(value))}};}
  const response=await fetch(url,{method,headers:{'Content-Type':'application/json',...authorization},body:raw,signal:AbortSignal.timeout(15000)});const bytes=Buffer.from(await response.arrayBuffer()),text=bytes.toString('utf8');
  const entry={method,url:url.href,actor:actor.UserId,identity,startedAt:start,finishedAt:Date.now(),status:response.status,body:text,sha256:digest(bytes),byteLength:bytes.length};(method==='GET'?proof.reads:proof.mutations).push(entry);assert(response.ok,'owned native '+method+' '+url.pathname+' status '+response.status);return text?JSON.parse(text):null;
 }
 const get=(actor,route)=>request(actor,'GET',route),post=(actor,route,body)=>request(actor,'POST',route,body);
 async function list(actor,path,params={}){const q=new URLSearchParams({userId:actor.UserId,Recursive:'true',Limit:'150000',EnableTotalRecordCount:'true',...params}),body=await get(actor,'/'+path+'?'+q);assert(Array.isArray(body.Items)&&Number.isInteger(body.TotalRecordCount)&&body.TotalRecordCount===body.Items.length,'incomplete Native '+path);return body.Items;}
 const policyPath='/Users/'+user.UserId+'/Policy',userPath='/Users/'+user.UserId,prefPath='/DisplayPreferences/velvetfin?'+new URLSearchParams({userId:user.UserId,client:'velvetfin'});
 const readPrefs=()=>get(user,prefPath),configPath='/Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration';
 const originalPolicy=(await get(admin,userPath)).Policy,originalPrefs=await get(user,prefPath),saved=new Map(),folders=await get(admin,'/Library/VirtualFolders');assert(originalPolicy&&Array.isArray(folders),'owned policy/folders unavailable');
 const movies=folders.filter(x=>x.Name==='Movies'),shows=folders.filter(x=>x.Name==='TV Shows');assert(movies.length===1&&shows.length===1&&movies[0].ItemId&&shows[0].ItemId&&!folders.some(x=>x.Name==='Anime'),'owned source libraries missing or ambiguous');
 let policyTouched=false,prefsTouched=false,renameAttempted=false;const movieId=movies[0].ItemId,showId=shows[0].ItemId;
 const policy=async ids=>{const desired={...originalPolicy,EnableAllFolders:false,EnabledFolders:ids};policyTouched=true;await post(admin,policyPath,desired);assert(stable((await get(admin,userPath)).Policy)===stable(desired),'Native policy readback differs');await page.raw.reload({waitUntil:'domcontentloaded',timeout:30000});await page.waitFor(id=>location.hash.split('?')[0]==='#/mypreferencesmenu'&&window.ApiClient?.getCurrentUserId?.()?.replace(/-/g,'').toLowerCase()===id&&!document.querySelector('.mqh-root,.mqh-browse,.mqh-pop'),{timeout:30000},norm(user.UserId));await page.raw.waitForLoadState('networkidle',{timeout:15000});(proof.policyReloads||=[]).push({at:Date.now(),identity:await page.evaluate(()=>({url:location.href,actor:window.ApiClient?.getCurrentUserId?.(),timeOrigin:performance.timeOrigin}))});const views=(await get(user,`/Users/${user.UserId}/Views`)).Items;assert(Array.isArray(views)&&views.length===ids.length&&views.every(view=>ids.some(id=>norm(view.Id)===norm(id))),'actor Native views do not match owned sources');return views;};
 const prefs=async hidden=>{const rowsOff=(originalPrefs.CustomPrefs?.rowsOff||'').split(',').filter(x=>x&&!['recent','latestMovies','decades','genres'].includes(x));const value={...originalPrefs,CustomPrefs:{...originalPrefs.CustomPrefs,libsCustom:'1',libsHidden:hidden.join(','),rowsOff:rowsOff.join(',')}};prefsTouched=true;await post(user,prefPath,value);const actual=await readPrefs();assert(stable(actual.CustomPrefs)===stable(value.CustomPrefs),'Native preferences readback differs');return actual;};
 const readItem=id=>get(admin,`/Users/${admin.UserId}/Items/${id}`);
 async function seed(items,change){for(const item of items){const before=await readItem(item.Id);if(!saved.has(norm(item.Id)))saved.set(norm(item.Id),before);await post(admin,'/Items/'+item.Id,{...before,...change(before)});const after=await readItem(item.Id);assert(change(before).Genres.every(name=>(after.Genres||[]).includes(name)),'metadata genre seed did not persist');if(change(before).PremiereDate)assert(after.ProductionYear===change(before).ProductionYear&&after.CommunityRating===8.5&&new Date(after.PremiereDate).toISOString()===change(before).PremiereDate,'metadata release seed did not persist');}}
 async function restoreItem(item,record){await post(admin,'/Items/'+item.Id,item);const after=await readItem(item.Id);record.differences=metadataDiff(item,after);assert(fingerprint(after)===fingerprint(item),'metadata restore differs '+item.Id+': '+JSON.stringify(record.differences));}
 async function quiet(label){await page.navigate(new URL('web/#/mypreferencesmenu',base).href);await page.waitFor(()=>location.hash.split('?')[0]==='#/mypreferencesmenu'&&!document.querySelector('.mqh-root,.mqh-browse,.mqh-pop'),{timeout:30000});await page.raw.waitForLoadState('networkidle',{timeout:15000});const state=await page.evaluate(()=>({url:location.href,actor:window.ApiClient?.getCurrentUserId?.(),roots:document.querySelectorAll('.mqh-root,.mqh-browse,.mqh-pop').length}));assert(norm(state.actor)===norm(user.UserId)&&state.roots===0,'Native preferences transition failed before '+label);(proof.quietTransitions||=[]).push({label,at:Date.now(),...state});}
 async function scanAndFolder(name,expectedId=null){const before=selectScan(await get(admin,'/ScheduledTasks'));assert(before.State==='Idle','Native RefreshLibrary task was not idle before explicit start');const startedAt=Date.now(),oldEnd=before.LastExecutionResult?.EndTimeUtc||null,record={name,before,startedAt,oldEnd,observations:[],startAttempted:true};(proof.renameSettlement||=[]).push(record);await post(admin,'/ScheduledTasks/Running/'+encodeURIComponent(before.Id));record.ack=proof.mutations.at(-1);assert(record.ack.status===204,'Native scan start was not acknowledged');const deadline=Date.now()+120000;while(Date.now()<deadline){const task=selectScan(await get(admin,'/ScheduledTasks'));assert(task.Id===before.Id&&['Idle','Running','Queued','Cancelling'].includes(task.State),'Native RefreshLibrary task identity or state changed');const complete=freshScanComplete(task,before.Id,oldEnd,startedAt);record.observations.push({at:Date.now(),task});if(complete){const current=await get(admin,'/Library/VirtualFolders'),candidates=current.filter(folder=>folder.Name===name&&Array.isArray(folder.Locations)&&stable([...folder.Locations].sort())===stable([...shows[0].Locations].sort())),opposite=name==='Anime'?'TV Shows':'Anime';if(candidates.length===1&&candidates[0].ItemId&&(!expectedId||norm(candidates[0].ItemId)===norm(expectedId))&&!current.some(folder=>folder.Name===opposite)){record.completedAt=Date.now();record.folder={name,id:candidates[0].ItemId,locations:candidates[0].Locations};return candidates[0];}}await new Promise(resolve=>setTimeout(resolve,500));}throw Error('fresh Native scan or owned folder ID did not complete: '+name);}
 async function snapshot(expectedPrefs,label){const previous=await page.evaluate(()=>performance.timeOrigin),adminConfig=await get(admin,configPath),homeRead=await home(page,base,{fresh:true,context:{userId:user.UserId,readPrefs,expectedPrefs,trace:progress.trace,label}});const state=await page.evaluate(()=>({actor:window.ApiClient?.getCurrentUserId?.(),timeOrigin:performance.timeOrigin,injected:document.getElementById('velvetfin-config')?.textContent||null,rootCount:document.querySelectorAll('#indexPage:not(.hide) .mqh-root').length,rows:[...document.querySelectorAll('#indexPage:not(.hide) .mqh-root .mqh-row[data-row]')].map(row=>({key:row.dataset.row,ids:[...row.querySelectorAll('.mqh-card[data-id]')].map(node=>node.dataset.id)})),ids:[...document.querySelectorAll('#indexPage:not(.hide) .mqh-root [data-id]')].filter(node=>!node.closest('.mqh-row[data-row="libraries"]')).map(node=>node.dataset.id)}));assert(norm(state.actor)===norm(user.UserId)&&state.timeOrigin===homeRead.timeOrigin&&state.timeOrigin!==previous,'fresh document or browser Native actor differs');state.injectedRows=ensureInjectedRows(state.injected,adminConfig);return state;}
 let failure;try{
  const year=new Date().getFullYear(),decade=Math.floor(year/10)*10;assert([1980,1990,2000,2010,2020].includes(decade),'fixture current year has no supported decade row');const premiere=new Date(Date.UTC(year,0,1)).toISOString();
  await quiet('before policy restriction');await policy([movieId]);const available=await list(user,'Items',{ParentId:movieId,IncludeItemTypes:'Movie',Fields:'PremiereDate,ProductionYear,Genres,CommunityRating,DateCreated'});assert(available.length>=8,'owned movie fixture requires eight distinct items');const chosen=available.slice(0,8);assert(new Set(chosen.map(x=>norm(x.Id))).size===8,'movie fixture IDs duplicate');
  // Reuse a genre entity the Native server already exposes for this parent.
  // A successful item DTO update alone does not create a /Genres entity.
  const parentGenres=id=>list(user,'Genres',{ParentId:id,IncludeItemTypes:'Movie,Series',SortBy:'SortName',Fields:'ItemCounts',StartIndex:'0',Limit:'100000',EnableImages:'false'});
  const existing=await parentGenres(movieId),usable=existing.filter(item=>typeof item.Name==='string'&&/^[A-Za-z][A-Za-z0-9 ]{0,39}$/.test(item.Name)&&item.Id&&existing.filter(other=>other.Name===item.Name).length===1);assert(usable.length,'no unambiguous already indexed Native movie genre');const chosenGenre=usable[0],tag=chosenGenre.Name;proof.genreFixture={name:tag,id:chosenGenre.Id,source:'pre-existing native parent genre'};
  await seed(chosen,item=>({ProductionYear:year,PremiereDate:premiere,CommunityRating:8.5,Genres:[...new Set([...(item.Genres||[]),tag])]}));
  const all=await list(user,'Items',{IncludeItemTypes:'Movie,Series,Episode',Fields:'PremiereDate,ProductionYear,Genres,SeriesId,CommunityRating,DateCreated'}),ids=all.map(item=>item.Id);assert(ids.length&&ids.every(id=>available.some(item=>norm(item.Id)===norm(id))),'exclusive actor inventory contains foreign source');
  const genres=await parentGenres(movieId),genre=genres.filter(item=>item.Name===tag);assert(genre.length===1&&norm(genre[0].Id)===norm(chosenGenre.Id),'existing Native movie genre missing or changed after metadata updates');
  const years=Array.from({length:10},(_,i)=>decade+i).join(',');const queries={recent:await list(user,'Items',{IncludeItemTypes:'Movie',MinPremiereDate:premiere,MaxPremiereDate:new Date().toISOString()}),latestMovies:await list(user,'Items',{IncludeItemTypes:'Movie'}),decade:await list(user,'Items',{IncludeItemTypes:'Movie,Series',Years:years,MinCommunityRating:'6'}),genre:await list(user,'Items',{IncludeItemTypes:'Movie,Series',GenreIds:genre[0].Id})};for(const [name,items] of Object.entries(queries))assert(items.length>=8&&items.every(item=>ids.some(id=>norm(id)===norm(item.Id))),'sole-source '+name+' query missing or foreign');
  const pools={'recent':queries.recent.map(x=>x.Id),'latestMovies':queries.latestMovies.map(x=>x.Id),['decade:'+decade]:queries.decade.map(x=>x.Id),['genre:'+tag]:queries.genre.map(x=>x.Id)},keys=Object.keys(pools),visible=await prefs([]);proof.visible=await snapshot(visible,'J11 sole source visible');ensureVisibleRows(proof.visible,pools);
  const hidden=await prefs([movieId]);proof.hidden=await snapshot(hidden,'J11 sole source hidden');ensureHiddenRows(proof.hidden,keys,ids);proof.completed.push('VF-0335','VF-0336','VF-0337','VF-0338');
  await quiet('before Anime rename');proof.phaseARestore=[];for(const item of saved.values()){const record={id:item.Id};proof.phaseARestore.push(record);await restoreItem(item,record);}
  const renameQuery=new URLSearchParams({name:'TV Shows',newName:'Anime',refreshLibrary:'false'});renameAttempted=true;await post(admin,'/Library/VirtualFolders/Name?'+renameQuery);const renamed=await scanAndFolder('Anime'),animeId=renamed.ItemId;proof.animeLibrary={id:animeId,previousId:showId,locations:renamed.Locations};const views=await policy([animeId,movieId]);assert(views.some(view=>norm(view.Id)===norm(animeId)&&view.Name==='Anime'),'Native actor view did not expose Anime name');
  const moviesAgain=await list(user,'Items',{ParentId:movieId,IncludeItemTypes:'Movie'});assert(chosen.every(item=>moviesAgain.some(current=>norm(current.Id)===norm(item.Id))),'owned movie IDs changed after Native scan');await seed(chosen,item=>({ProductionYear:year,PremiereDate:premiere,CommunityRating:8.5,Genres:[...new Set([...(item.Genres||[]),tag])]}));
  const series=await list(user,'Items',{ParentId:animeId,IncludeItemTypes:'Series',Fields:'Genres'});assert(series.length>=8,'Anime fixture requires eight series');await seed(series.slice(0,8),item=>({Genres:[...new Set([...(item.Genres||[]),tag])]}));const animeGenres=await parentGenres(animeId),animeGenre=animeGenres.filter(item=>item.Name===tag);assert(animeGenre.length===1&&norm(animeGenre[0].Id)===norm(chosenGenre.Id),'existing Native genre not indexed for Anime parent after metadata updates');const matches=await list(user,'Items',{IncludeItemTypes:'Movie,Series',GenreIds:animeGenre[0].Id}),anime=matches.filter(item=>series.some(s=>norm(s.Id)===norm(item.Id))),hiddenMatches=matches.filter(item=>ids.some(id=>norm(id)===norm(item.Id)));assert(anime.length>=8&&hiddenMatches.length>=8&&anime.length+hiddenMatches.length===matches.length,'Anime and hidden genre sources differ from authorized libraries');
  const animePrefs=await prefs([movieId]);proof.animeHome=await snapshot(animePrefs,'J11 Anime visible');ensureVisibleRows(proof.animeHome,{['genre:'+tag]:anime.map(item=>item.Id)});const row=await uniqueRow(page,'genre:'+tag);await row.locator('.mqh-row-link').click();await page.waitFor(expected=>document.querySelector('.mqh-browse')?.dataset.browse===expected,{timeout:30000},'genre:'+tag);
  const pages=[];for(let n=0;n<100;n++){const frame=await page.evaluate(()=>({actor:window.ApiClient?.getCurrentUserId?.(),url:location.href,key:document.querySelector('.mqh-browse')?.dataset.browse,ids:[...document.querySelectorAll('.mqh-browse .mqh-card[data-id]')].map(x=>x.dataset.id),done:!!document.querySelector('.mqh-browse-end:not([hidden])')}));assert(norm(frame.actor)===norm(user.UserId)&&frame.key==='genre:'+tag&&new URLSearchParams(new URL(frame.url).hash.split('?')[1]||'').get('mq')===frame.key&&frame.ids.every(id=>anime.some(item=>norm(item.Id)===norm(id))),'Anime genre feed actor, route or content differs');pages.push(frame);if(frame.done)break;const before=frame.ids.length;await page.raw.locator('.mqh-browse-sentinel').scrollIntoViewIfNeeded();await page.waitFor(count=>document.querySelectorAll('.mqh-browse .mqh-card[data-id]').length>count||!!document.querySelector('.mqh-browse-end:not([hidden])'),{timeout:30000},before);}
  assert(pages.length&&pages.at(-1).done,'Anime genre feed incomplete');ensureCompleteFeed(pages.at(-1).ids,anime.map(item=>item.Id));proof.animeFeed=pages;proof.completed.push('VF-0328');
 }catch(error){failure=error;proof.originalFailure=errorDetail(error);throw error;}finally{
  const errors=[],attempts=proof.cleanupAttempts=[];
  async function cleanup(phase,id,action){const record={phase,id,startedAt:Date.now()};attempts.push(record);try{await action(record);record.completedAt=Date.now();record.ok=true;return true;}catch(error){record.completedAt=Date.now();record.ok=false;record.error=errorDetail(error);errors.push(error);return false;}}
  if(policyTouched||renameAttempted)await cleanup('quiet-before-restore',user.UserId,async()=>quiet('before fixture restore'));
  let scanIdle=!renameAttempted;if(renameAttempted)await cleanup('wait-scan-idle-before-metadata',showId,async record=>{const deadline=Date.now()+120000,pending=proof.renameSettlement?.at(-1);record.states=[];while(Date.now()<deadline){const task=selectScan(await get(admin,'/ScheduledTasks')),result=task.LastExecutionResult||{},start=Date.parse(result.StartTimeUtc),end=Date.parse(result.EndTimeUtc),settled=!pending?.startAttempted||(task.Id===pending.before.Id&&Number.isFinite(start)&&Number.isFinite(end)&&start>=pending.startedAt&&end>=start&&result.EndTimeUtc!==pending.oldEnd);record.states.push({at:Date.now(),state:task.State,settled});if(task.State==='Idle'&&settled){scanIdle=true;return;}assert(['Idle','Running','Queued','Cancelling'].includes(task.State),'Native scan cleanup state unknown');await new Promise(resolve=>setTimeout(resolve,500));}throw Error('Native scan did not settle; metadata and rename restore withheld');});
  await restoreAfterScan({scanIdle,renameAttempted,restoreLibrary:async()=>await cleanup('library-name',showId,async record=>{const current=await get(admin,'/Library/VirtualFolders');if(!current.some(x=>x.Name==='TV Shows'&&norm(x.ItemId)===norm(showId))){const match=ownedRenamedFolder(current,shows[0]);record.matched={name:match.Name,id:match.ItemId||null,locations:match.Locations};await post(admin,'/Library/VirtualFolders/Name?'+new URLSearchParams({name:'Anime',newName:'TV Shows',refreshLibrary:'false'}));}const restored=await scanAndFolder('TV Shows',showId);record.readback={name:restored.Name,id:restored.ItemId,locations:restored.Locations};const final=await get(admin,'/Library/VirtualFolders');assert(!final.some(x=>x.Name==='Anime'),'Anime name remains after restore');}),restoreMetadata:async()=>{for(const item of [...saved.values()].reverse())await cleanup('metadata-after-scan',item.Id,async record=>restoreItem(item,record));}});
  if(policyTouched)await cleanup('policy',user.UserId,async()=>{await post(admin,policyPath,originalPolicy);assert(stable((await get(admin,userPath)).Policy)===stable(originalPolicy),'policy restore differs');});
  if(prefsTouched)await cleanup('preferences',user.UserId,async()=>{await post(user,prefPath,originalPrefs);assert(stable((await readPrefs()).CustomPrefs)===stable(originalPrefs.CustomPrefs),'preference restore differs');});
  if (renameAttempted && !errors.length) await cleanup('library-views', showId, async record => {
   const readViews = async () => (await get(user, `/Users/${user.UserId}/Views`)).Items;
   const restart = async () => {
    await page.navigate('about:blank');
    await require('./control').control('restart');
    await quiet('after restored library views restart');
   };
   Object.assign(record, await restoreNativeLibraryViews(readViews, restart, showId, proof.animeLibrary?.id));
  });
  if(errors.length)throw new AggregateError(failure?[failure,...errors]:errors,'sole-source '+(failure?'original failure: '+failure.message+'; ':'')+'cleanup failure: '+errors.map(error=>error.message).join('; '));
 }
 return proof;
}
module.exports={run,browserIdentity,uniqueRow,restoreAfterScan,restoreNativeLibraryViews,ensureVisibleRows,ensureHiddenRows,ensureCompleteFeed,ensureInjectedRows,fingerprint,metadataDiff,ownedRenamedFolder,selectScan,freshScanComplete};
