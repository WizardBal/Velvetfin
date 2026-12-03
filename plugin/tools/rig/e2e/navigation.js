/* Real Jellyfin navigation: every route/action has its own visible, request,
 * persistent-state and console observations. No production interface is replaced. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {sleep}=require('./playwright');
const {signIn,credentials,apiGet,checkConsole,logout}=require('./run');
const {libraryTrace,assertLibraryOrigin}=require('./navigation-trace');
const {classify,checkedView}=require('./navigation-native-baseline');
const assert=(ok,message)=>{if(!ok)throw Error(message)};
const sha=body=>crypto.createHash('sha256').update(body).digest('hex');
const routes=[['home',null],['Recently Released','recent'],['Newly Added Movies','latestMovies'],['Newly Added Episodes','latestShows'],['Because You Watched','because'],['My List','mylist'],['Watch It Again','rewatch'],['Highly Rated','gems'],['decade','decade'],['genre','genre'],['service','service'],['library',null],['movie details',null],['episode details',null]];
const sourceIds=routes.flatMap((route,index)=>['back','reload','switch'].map((action,offset)=>({id:'VF-'+String(206+index*3+offset).padStart(4,'0'),route:route[0],index,key:route[1],action})));
async function call(base,auth,method,route,body){
 const response=await fetch(new URL(route.replace(/^\//,''),base),{method,headers:{'Content-Type':'application/json',Authorization:`MediaBrowser Client="VelvetfinNavigation", Device="local-rig", DeviceId="navigation-seed", Version="1.0"${auth?`, Token="${auth.AccessToken}"`:''}`},body:body===undefined?undefined:JSON.stringify(body)});
 const text=await response.text();assert(response.ok,`${method} ${route}: ${response.status} ${text.slice(0,100)}`);try{return JSON.parse(text)}catch{return text}
}
function redactUrl(value){const url=new URL(value);for(const name of ['api_key','apiKey','token','access_token'])if(url.searchParams.has(name))url.searchParams.set(name,'REDACTED');return url.href}
function safeRequest(row){let body=row.body;try{const json=JSON.parse(body);for(const name of ['Pw','Password','AccessToken','Token'])if(name in json)json[name]='REDACTED';body=JSON.stringify(json)}catch{}return{...row,url:redactUrl(row.url),body}}
function userRequest(row){const url=new URL(row.url);return url.searchParams.get('userId')||url.searchParams.get('UserId')||url.pathname.match(/\/Users\/([a-f\d]{32})(?:\/|$)/i)?.[1]}
async function allowed(base,auth){const items=await apiGet(base,auth,`/Items?userId=${auth.UserId}&Recursive=true&Limit=150000&Fields=Genres,Studios,OfficialRating,ProductionYear,UserData`),views=await apiGet(base,auth,`/Users/${auth.UserId}/Views`);return{ids:new Set(items.Items.concat(views.Items).map(item=>item.Id.toLowerCase())),items:items.Items,views:views.Items}}
async function seed(base,people){
 const first=people['adult-new'],second=people['one-library'];assert(first&&second&&people.admin,'seeded people missing');
 const auth=async person=>{const result=await call(base,null,'POST','Users/AuthenticateByName',{Username:person.Name,Pw:person.Password});return{UserId:result.User.Id,AccessToken:result.AccessToken}};
 const a=await auth(first),b=await auth(second),admin=await auth(people.admin),firstAllowed=await allowed(base,a);
 const movies=firstAllowed.items.filter(item=>item.Type==='Movie'),series=firstAllowed.items.filter(item=>item.Type==='Series'),episodes=firstAllowed.items.filter(item=>item.Type==='Episode');assert(movies.length>12&&series.length&&episodes.length,'navigation corpus needs movies, shows and episodes');
 const pg=people['child-pg']?.Policy?.MaxParentalRating;if(pg!==undefined){const policy={...second.Policy,MaxParentalRating:pg};await call(base,admin,'POST',`Users/${second.Id}/Policy`,policy)}
 for(const item of movies.slice(0,12)){await call(base,a,'POST',`Users/${a.UserId}/FavoriteItems/${item.Id}`);await call(base,a,'POST',`Users/${a.UserId}/PlayedItems/${item.Id}`)}
 await call(base,a,'POST',`UserItems/${episodes[0].Id}/UserData?userId=${a.UserId}`,{PlaybackPositionTicks:100000000,Played:false});
 const bAllowed=await allowed(base,b);assert(bAllowed.items.length&&bAllowed.items.every(item=>item.Type!=='Series'&&item.Type!=='Episode'),'second person is not restricted to actual movie authorization');
 for(const item of bAllowed.items.filter(item=>item.Type==='Movie').slice(0,6))await call(base,b,'POST',`Users/${b.UserId}/FavoriteItems/${item.Id}`);
 for(const[auth,hero,accent]of [[a,'latest','#123456'],[b,'favorites','#654321']]){const original=await apiGet(base,auth,`/DisplayPreferences/velvetfin?userId=${auth.UserId}&client=velvetfin`);await call(base,auth,'POST',`DisplayPreferences/velvetfin?userId=${auth.UserId}&client=velvetfin`,{...original,CustomPrefs:{...original.CustomPrefs,hero,look:JSON.stringify({accent})}})}
 const movie=movies.find(item=>bAllowed.ids.has(item.Id.toLowerCase()))||movies[0],episode=episodes[0],library=firstAllowed.views.find(view=>view.CollectionType==='movies'&&view.Name==='Movies');assert(library,'the actual seeded Movies library is missing');
 const genre='Fixture Drama',year=movies.find(item=>item.ProductionYear>=2000&&item.ProductionYear<=2009)?2000:Math.floor((movies.find(item=>item.ProductionYear)?.ProductionYear||2020)/10)*10;
 return{first,second,a,b,allowedA:firstAllowed,allowedB:bAllowed,movie,episode,library,genre,year,seed:{firstUserId:a.UserId,secondUserId:b.UserId,firstAllowedItems:firstAllowed.items.length,secondAllowedItems:bAllowed.items.length,restrictions:{moviesOnly:true,maxParentalRating:pg},favoriteSeeds:12,watchedSeeds:12,resumeEpisode:episode.Id}};
}
function key(spec,fixture){return spec.key==='decade'?'decade:'+fixture.year:spec.key==='genre'?'genre:'+fixture.genre:spec.key==='service'?'service:netflix':spec.key}
function hash(spec,fixture){if(spec.index===0)return '#/home';if(spec.key)return '#/home?mq='+encodeURIComponent(key(spec,fixture));if(spec.index===11)return '#/movies?topParentId='+fixture.library.Id;return '#/details?id='+(spec.index===12?fixture.movie.Id:fixture.episode.Id)}
function absolute(base,fragment){return new URL('web/'+fragment,base).href}
async function state(base,auth){const preferences=await apiGet(base,auth,`/DisplayPreferences/velvetfin?userId=${auth.UserId}&client=velvetfin`),settings=await apiGet(base,auth,'/Velvetfin/Settings');return{preferences,settings}}
async function snapshot(page){return page.evaluate(()=>{
 const visible=node=>{const r=node.getBoundingClientRect();return !!(r.width&&r.height)&&getComputedStyle(node).visibility!=='hidden'&&!node.closest('.hide,[hidden]')};
 const active=[...document.querySelectorAll('.mqh-root [data-id],#itemDetailPage:not(.hide) [data-id],.libraryPage:not(.hide):not(#indexPage) .card[data-id]')].filter(visible);
 return{url:location.href,scrollY,rootCount:document.querySelectorAll('.mqh-root').length,heroCount:document.querySelectorAll('.mqh-hero').length,feed:document.querySelector('.mqh-browse')?.dataset.browse||null,feedTitle:document.querySelector('.mqh-browse-title')?.textContent,detailsVisible:[...document.querySelectorAll('#itemDetailPage')].some(visible),visibleIds:[...new Set(active.map(node=>node.dataset.id).filter(Boolean))],visibleText:document.body.innerText.slice(0,1200),pending:window.__vfUnhandled||[],realm:window.__navigationRealm||null,scrollHeight:document.documentElement.scrollHeight,viewportHeight:innerHeight};
})}
async function ready(page,spec,fixture,{allowEmpty=false}={}){
 await page.waitFor((spec,key)=>{const visible=node=>node&&node.getBoundingClientRect().width>0&&node.getBoundingClientRect().height>0&&!node.closest('.hide,[hidden]');if(spec.index===0)return visible(document.querySelector('.mqh-root'))&&!!document.querySelector('.mqh-hero .mqh-slide');if(spec.key){const feed=document.querySelector('.mqh-browse');return visible(feed)&&feed.dataset.browse===key&&!feed.querySelector('.mqh-browse-skeleton:not([hidden])')&&(!!feed.querySelector('.mqh-card[data-id]')||/everything|no |nothing|0 titles/i.test(feed.textContent))}if(spec.index===11)return [...document.querySelectorAll('.libraryPage:not(#indexPage):not(#itemDetailPage) .card[data-id]')].some(visible);return visible(document.querySelector('#itemDetailPage'))&&!!document.querySelector('#itemDetailPage .nameContainer')},{timeout:40000},spec,key(spec,fixture));
 await sleep(500);const dom=await snapshot(page);assert(!dom.pending.length,'unhandled promise rejection '+JSON.stringify(dom.pending));assert(dom.rootCount<=1&&dom.heroCount<=1,'duplicate home/hero');return dom;
}
async function signInHere(page,base,person){
 const authWindow={start:Date.now(),end:Infinity,reason:'Stock Jellyfin native authentication without an explicit reload by this test'};(page.expectedNativeAuthWindows||=[]).push(authWindow);const end=Date.now()+45000;let typed=false;
 while(Date.now()<end){const status=await page.evaluate(()=>({form:!!document.querySelector('#txtManualName')&&document.querySelector('#txtManualName').getBoundingClientRect().width>0,manual:[...document.querySelectorAll('.btnManual')].some(node=>node.getBoundingClientRect().width>0),root:!!document.querySelector('.mqh-root'),button:!!document.querySelector('.mqx-hbtn')}));
  const current=await credentials(page);if((status.root||status.button)&&current?.UserId===person.Id){authWindow.end=Date.now()+500;return current}
  if(status.form&&!typed){typed=true;await page.raw.locator('#txtManualName').fill(person.Name);await page.raw.locator('#txtManualPassword').fill(person.Password);await page.click(()=>{const form=document.querySelector('#txtManualName').closest('form');return form.querySelector('button[type=submit],.button-submit')})}
  else if(status.manual)await page.click(()=>[...document.querySelectorAll('.btnManual')].find(node=>node.getBoundingClientRect().width>0));await sleep(150);
 }
 throw Error('native account switch did not authenticate the second person');
}
function matchesPending(spec,fixture,request){
 if(request.method()!=='GET'||!['fetch','xhr'].includes(request.resourceType()))return false;const url=new URL(request.url()),p=url.pathname,q=url.searchParams,flag=name=>q.get(name)||q.get(name[0].toLowerCase()+name.slice(1));
 if(spec.index===12||spec.index===13)return p.toLowerCase().endsWith('/items/'+(spec.index===12?fixture.movie.Id:fixture.episode.Id).toLowerCase());
 if(!/\/(?:Items|UserItems|Shows)(?:\/|$)/i.test(p))return false;
 if(spec.index===0)return /\/Items$/.test(p);
 if(spec.index===11)return /\/Items$/i.test(p)&&(flag('ParentId')===fixture.library.Id||flag('TopParentId')===fixture.library.Id);
 if(spec.key==='service')return /Studios/.test(flag('Fields')||'')&&flag('IncludeItemTypes')==='Series';
 if(spec.key==='recent')return !!flag('MinPremiereDate');
 if(spec.key==='because')return /IsPlayed/.test(flag('Filters')||'');
 if(spec.key==='mylist')return flag('IsFavorite')==='true'&&flag('Limit')==='100';
 if(spec.key==='rewatch')return /IsPlayed/.test(flag('Filters')||'')&&flag('Limit')==='100';
 if(spec.key==='gems')return flag('MinCommunityRating')==='7.5'&&flag('Limit')==='100';
 if(spec.key==='decade')return !!flag('Years')&&flag('Limit')==='100';
 if(spec.key==='genre')return !!flag('GenreIds')&&flag('Limit')==='100';
 return flag('IncludeItemTypes')===(spec.key==='latestMovies'?'Movie':'Series')&&flag('Limit')==='100';
}
async function nativeLibraryClick(page,link,id){
 const target=await link.evaluate(node=>{const rect=node.getBoundingClientRect(),x=rect.left+rect.width/2,y=rect.top+rect.height/2,hit=document.elementFromPoint(x,y);return{rect:{left:rect.left,top:rect.top,width:rect.width,height:rect.height},x,y,visible:rect.width>0&&rect.height>0&&rect.top>=0&&rect.bottom<=innerHeight,uncovered:hit===node||node.contains(hit),hit:hit?.outerHTML.slice(0,600)};});
 assert(target.visible&&target.uncovered,'native title anchor is not visibly uncovered at its actual pointer coordinate');
 await page.raw.evaluate(id=>{const trace={events:[]};trace.listener=event=>{const target=event.target.closest?.('[data-id]');if(target?.getAttribute('data-id')===id)trace.events.push({type:event.type,isTrusted:event.isTrusted,at:Date.now(),scrollY,url:location.href,id,href:event.target.closest?.('a')?.getAttribute('href')});};window.__navigationNativeClick=trace;for(const type of ['pointerdown','click'])document.addEventListener(type,trace.listener,true);},id);
 await page.raw.mouse.click(target.x,target.y);
 const events=await page.raw.evaluate(()=>{const trace=window.__navigationNativeClick;for(const type of ['pointerdown','click'])document.removeEventListener(type,trace.listener,true);return trace.events;});
 assert(events.some(event=>event.type==='pointerdown'&&event.isTrusted)&&events.some(event=>event.type==='click'&&event.isTrusted),'native title action did not receive trusted pointerdown and click');
 const departure=events.findLast(event=>event.type==='click'&&event.isTrusted);
 assert(departure.scrollY>0,'library Back regression must exercise a genuinely nonzero departure scroll');
 return{target,events,departure};
}
async function one(browser,base,fixture,spec,output){
 const page=await browser.newPage(),start=Date.now(),record={name:spec.id+' '+spec.route+' '+spec.action,behaviours:[spec.id],route:spec.route,action:spec.action,started_at_utc:new Date().toISOString(),passed:false,assertions:[],steps:[]};let held,release,pendingResolved,trace;const releaseGate=new Promise(resolve=>release=resolve),pendingGate=new Promise(resolve=>pendingResolved=resolve);let requestStart=0,consoleStart=0,exceptionStart=0,responseStart=0;
 const installPending=async()=>page.context.route('**/*',async route=>{if(held||!matchesPending(spec,fixture,route.request()))return route.fallback();held={url:redactUrl(route.request().url()),requestedAt:Date.now(),released:false};try{const response=await route.fetch();const body=await response.body();held.status=response.status();held.responseSha256=sha(body);try{const json=JSON.parse(body);held.actualResponseItemIds=(json.Items||[json]).filter(item=>item.Id).map(item=>item.Id)}catch{}held.fetchedAt=Date.now();pendingResolved(held);await releaseGate;held.releasedAt=Date.now();await route.fulfill({response,body});held.released=true}catch(error){held.transportEnd=String(error.message)}});
 try{
  await page.context.addInitScript(()=>{window.__navigationRejections=[];addEventListener('unhandledrejection',event=>{const reason=event.reason;window.__navigationRejections.push({at:Date.now(),text:String(reason),response:reason instanceof Response?{url:reason.url,status:reason.status,type:reason.type}:null,reasonStack:reason?.stack||null});});});
  if(spec.action==='switch'&&spec.key==='service')await installPending();
  await signIn(page,base,fixture.first.Name,fixture.first.Password);const auth=await credentials(page);assert(auth.UserId===fixture.a.UserId,'first identity mismatch');await page.evaluate(()=>window.__navigationRealm='navigation-'+Math.random());
  if(spec.index===11&&spec.action==='switch'&&page.rigEnvironment.engine==='chromium')trace=await libraryTrace(page);
  const beforeA=await state(base,fixture.a),beforeB=await state(base,fixture.b);record.beforeState={a:beforeA,b:beforeB};requestStart=page.requests.length;consoleStart=page.console.length;exceptionStart=page.exceptions.length;responseStart=page.badResponses.length;
  if(spec.action==='switch'){
   if(trace)record.nativeLibraryCold=true;
   if(spec.key!=='service')await installPending();
   await page.navigate(absolute(base,hash(spec,fixture)));await Promise.race([pendingGate,sleep(25000).then(()=>{throw Error('route-specific request was never pending')})]);
   await page.waitFor(()=>!!document.querySelector('.mqx-hbtn'),{timeout:20000});await page.evaluate(()=>window.__navigationRealm='pending-realm-'+Math.random());record.steps.push({phase:'old-route-pending',dom:await snapshot(page)});assert(held,'no intercepted old account request');
   await logout(page);const secondRequestsStart=page.requests.length;const current=await signInHere(page,base,fixture.second);assert(current.UserId!==auth.UserId,'account did not change');
   await page.waitFor(()=>document.querySelector('.mqh-root'),{timeout:30000});await sleep(500);release();await sleep(1000);await page.captureInitiators();
   // The fourteen route-specific pending responses use these same identity,
   // authorized-DOM and request assertions; each record retains its atomic ID.
   // proves: VF-0208, VF-0211, VF-0214, VF-0217, VF-0220, VF-0223, VF-0226
   // proves: VF-0229, VF-0232, VF-0235, VF-0238, VF-0241, VF-0244, VF-0247
   const dom=await snapshot(page);assert(dom.realm===record.steps.find(step=>step.phase==='old-route-pending').dom.realm,'native account switch replaced the JS realm instead of exercising the held old callback');assert(dom.rootCount===1&&dom.heroCount===1,'new account did not own exactly one home');assert(dom.visibleIds.every(id=>fixture.allowedB.ids.has(id.toLowerCase())),'DOM exposed item outside second actual server permissions');assert(dom.visibleIds.length>0,'second person fixture produced no authorized visible items');
   const me=await apiGet(base,current,'/Users/Me');assert(me.Id===fixture.b.UserId,'real server identity differs');
   const secondRequests=page.requests.slice(secondRequestsStart);for(const request of secondRequests){const uid=userRequest(request);assert(!uid||uid.toLowerCase()===current.UserId.toLowerCase(),'request after second login used old identity '+redactUrl(request.url))}
   assert(held.status===200,'delayed real server response was not successful');record.pendingResponse=held;record.steps.push({phase:'new-account-after-old-response-release',dom,userId:current.UserId,actualAuthorizedIds:[...fixture.allowedB.ids],requests:secondRequests.map(safeRequest)});
   if(trace){record.nativeLibraryTrace=await trace.collect();record.nativeLibraryCacheOrigin=assertLibraryOrigin(record.nativeLibraryTrace,held,current.UserId,fixture.allowedB.ids);}
  }else if(spec.action==='reload'){
   // proves: VF-0207, VF-0210, VF-0213, VF-0216, VF-0219, VF-0222, VF-0225
   // proves: VF-0228, VF-0231, VF-0234, VF-0237, VF-0240, VF-0243, VF-0246
   await page.navigate(absolute(base,hash(spec,fixture)));const before=await ready(page,spec,fixture);const wanted=new URL(before.url).hash;await page.reload();const after=await ready(page,spec,fixture);assert(new URL(after.url).hash===wanted,'reload changed exact route URL');
   if(spec.key)assert(after.feed===key(spec,fixture),'reload final content was an unrelated feed');if(spec.index>=12)assert(after.detailsVisible,'reload lost actual details');record.steps.push({phase:'before-reload',dom:before},{phase:'after-reload',dom:after});
   // proves: VF-0391
   if(spec.key==='service'){assert(after.feed==='service:netflix');record.behaviours.push('VF-0391');}
  }else{
   const detail=spec.index>=12,originSpec=detail?{index:2,key:spec.index===12?'latestMovies':'continue'}:spec;await page.navigate(absolute(base,hash(originSpec,fixture)));await ready(page,originSpec,fixture);
   const originHash=new URL(page.url).hash;
   await page.evaluate(()=>scrollTo(0,Math.min(260,Math.max(0,document.documentElement.scrollHeight-innerHeight))));await sleep(250);
   const before=await snapshot(page);record.steps.push({phase:'origin-before-click',dom:before});
   if(detail){await page.evaluate(fragment=>location.hash=fragment,hash(spec,fixture));}
   else{
    const scope=spec.key?'.mqh-browse':spec.index===11?'.libraryPage:not(#indexPage):not(#itemDetailPage) .itemsContainer':'.mqh-root .mqh-row:not([data-row="libraries"])';
    const cards=page.raw.locator(scope+' .card[data-id],'+scope+' .mqh-card[data-id]').filter({visible:true});assert(await cards.count(),'active route has no real clickable media item');const candidate=await cards.evaluateAll(nodes=>nodes.findIndex(node=>{const r=node.getBoundingClientRect();return r.top>=80&&r.bottom<=innerHeight-20}));const card=cards.nth(candidate<0?0:candidate);await card.scrollIntoViewIfNeeded();before.scrollY=await page.evaluate(()=>scrollY);before.clickedId=await card.getAttribute('data-id');before.clickedMarkup=await card.evaluate(node=>node.outerHTML);const nativeTextLink=card.locator('.cardText a[href*="/details?"]').first(),nativeLink=await nativeTextLink.count()?nativeTextLink:card.locator('a[href*="/details?"]').first(),direct=card.locator('.itemAction[data-action="link"]').first();if(await nativeLink.count()){before.clickedLink=await nativeLink.getAttribute('href');if(spec.index===11){before.setupScrollY=before.scrollY;before.nativeClick=await nativeLibraryClick(page,nativeLink,before.clickedId);before.scrollY=before.nativeClick.departure.scrollY;}else await nativeLink.click();}else if(await direct.count())await direct.click();else{await card.hover();const info=page.raw.locator('.mqh-pop-art[data-action="link"]').first();await info.waitFor({state:'visible'});await info.click();}
   }
   await page.waitFor(()=>{const page=document.querySelector('#itemDetailPage');return page&&page.getBoundingClientRect().width>0&&!page.classList.contains('hide')},{timeout:25000});record.steps.push({phase:'details-open',dom:await snapshot(page)});
   // Every Back case returns from real native details to its exact route and
   // departure scroll, rather than merely finding an arbitrary home element.
   // proves: VF-0206, VF-0209, VF-0212, VF-0215, VF-0218, VF-0221, VF-0224
   // proves: VF-0227, VF-0230, VF-0233, VF-0236, VF-0239, VF-0242, VF-0245
   await page.raw.goBack({waitUntil:'domcontentloaded'});await ready(page,originSpec,fixture);await page.waitFor(expected=>Math.abs(scrollY-expected)<=5,{timeout:10000},before.scrollY);
   const after=await snapshot(page);assert(new URL(after.url).hash===originHash,'Back did not restore origin route URL');assert(Math.abs(after.scrollY-before.scrollY)<=5,'Back did not restore prior scroll');if(originSpec.key)assert(after.feed===key(originSpec,fixture),'Back restored wrong feed');record.steps.push({phase:'origin-before-details',dom:before},{phase:'origin-after-Back',dom:after});
   // This additional feed-specific requirement is claimed at runtime only when
   // the origin really had a nonzero scroll offset before opening details.
   // proves: VF-0390
   if(originSpec.key&&before.scrollY>0)record.behaviours.push('VF-0390');
  }
  const afterA=await state(base,fixture.a),afterB=await state(base,fixture.b);assert(JSON.stringify(afterA)===JSON.stringify(beforeA),'navigation changed first persisted settings/preferences');assert(JSON.stringify(afterB)===JSON.stringify(beforeB),'navigation changed second persisted settings/preferences');record.afterState={a:afterA,b:afterB};
  await page.captureInitiators();page.navigationRejections=await page.raw.evaluate(()=>window.__navigationRejections||[]);const starts={console:consoleStart,exceptions:exceptionStart,responses:responseStart};record.nativeStockClassification=classify(page,{spec,fixture,held,starts});checkConsole(checkedView(page,starts,record.nativeStockClassification));record.assertions=['visible','requests','state','console'];if(record.nativeLibraryCacheOrigin)record.assertions.push('actual-native-renderer-cache-origin');record.passed=true;
 }catch(error){record.error=String(error.stack||error)}
 finally{
  release();record.duration_ms=Date.now()-start;record.requests=page.requests.slice(requestStart).map(safeRequest);record.console={entries:page.console.slice(consoleStart),exceptions:page.exceptions.slice(exceptionStart),badResponses:page.badResponses.slice(responseStart),failedRequests:page.failedRequests};record.nativeLogoutWindows=page.expectedNativeWindows||[];record.unhandledRejections=await page.raw.evaluate(()=>window.__navigationRejections||[]).catch(()=>[]);record.requestInitiators=(page.nativeTraffic||[]).map(row=>({...row,url:redactUrl(row.url)}));if(held)record.pendingResponse=held;
  if(trace){record.nativeLibraryTrace=await trace.collect().catch(error=>({error:String(error.message)}));record.finalNativeLibraryDom=await page.raw.evaluate(()=>({pages:[...document.querySelectorAll('.libraryPage')].map(page=>({id:page.id,classes:page.className,containers:[...page.querySelectorAll('.itemsContainer')].map(node=>{const descriptor=Object.getOwnPropertyDescriptor(node,'getItemsHtml');return{tag:node.tagName,is:node.getAttribute('is'),rendererGetter:descriptor?.get?.toString(),rendererOwnFunction:typeof descriptor?.value==='function',cards:node.querySelectorAll('.card').length,enhancedImages:node.querySelectorAll('[data-mqh-native-src]').length};})})),url:location.href})).catch(()=>null);await trace.close().catch(()=>{});}
  const file=path.join(output,spec.id);await page.screenshot(file+'.png').catch(()=>{});record.screenshot=path.basename(file)+'.png';record.finalDom=await snapshot(page).catch(()=>null);record.finalRendering=await page.raw.evaluate(()=>({bodyDisplay:getComputedStyle(document.body).display,htmlDisplay:getComputedStyle(document.documentElement).display,bodyRect:{width:document.body.getBoundingClientRect().width,height:document.body.getBoundingClientRect().height},overviewStyles:[...document.querySelectorAll('#itemDetailPage .overview style')].map(node=>node.textContent),synopsis:document.querySelector('.mq-detail-synopsis-preview')?.textContent,managedDetail:document.querySelector('#itemDetailPage')?.className})).catch(()=>null);await page.raw.content().then(html=>{fs.writeFileSync(file+'.html',html);record.nativeMarkupFile=path.basename(file)+'.html';}).catch(()=>{});fs.writeFileSync(file+'.json',JSON.stringify(record,null,2)+'\n');await page.context.close();
 }
 return record;
}
async function run(browser,{base,people,output,only=[]}){
 fs.mkdirSync(output,{recursive:true});const fixture=await seed(base,people),tests=[];fs.writeFileSync(path.join(output,'navigation-seed.json'),JSON.stringify(fixture.seed,null,2)+'\n');
 for(const spec of sourceIds.filter(spec=>!only.length||only.includes(spec.id))){const record=await one(browser,base,fixture,spec,output);tests.push(record);console.log(JSON.stringify({name:record.name,passed:record.passed,error:record.error?.split('\n')[0],duration_ms:record.duration_ms}));fs.writeFileSync(path.join(output,'navigation-progress.json'),JSON.stringify({tests},null,2)+'\n')}
 const report={passed:tests.length===42&&tests.every(test=>test.passed),tests,seed:fixture.seed,routeSemantics:'Back uses the active home/feed/library as origin then real native details and Back. Movie/episode details cases begin from their matching feed, navigate by actual native URL to that details type, and restore the feed. Account switching uses native Sign Out and in-place native login, never a test-forced reload; the old route-specific real200response is released only after the second identity owns home.',gaps:only.length?['Diagnostic partial ID selection; complete42case run required']:[]};fs.writeFileSync(path.join(output,'navigation-receipt.json'),JSON.stringify(report,null,2)+'\n');return report;
}
module.exports={run,sourceIds,matchesPending};
