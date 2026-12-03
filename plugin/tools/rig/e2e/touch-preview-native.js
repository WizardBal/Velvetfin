/* Disposable Jellyfin rig only. Run separately for mobile Android- and iOS-sized layouts. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {launch,sleep,observeLayout}=require('./playwright');
const {signIn,credentials,apiGet}=require('./run');
const {waitForHomeRow}=require('./home-row-wait');
const {selectVisibleMovies}=require('./touch-movie-fixture');
const {describeElement,nativeArtworkLink,captureNativeTap,installNativeClickCapture,observeNativePreview,nativeTapOutcome,sameDetailsLink,nativeGestureMatches,beginNativeScroll,readNativeScroll}=require('./touch-native-diagnostics');
const {resumeRank,qualifiesRawResumeWindow,captureContinueDom,waitContinue}=require('./touch-continue-wait');
function arg(name,fallback){const i=process.argv.indexOf('--'+name);return i<0?fallback:process.argv[i+1];}
function assert(value,message){if(!value)throw Error(message);}
const normalize=value=>String(value||'').replace(/-/g,'').toLowerCase();
async function main(){
 const base=arg('base'),output=path.resolve(arg('output')),url=new URL(base),layout=arg('layout','mobile-android');
 assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&process.env.VELVETFIN_RIG_RUN,'Requires disposable loopback rig');
 assert(layout.startsWith('mobile'),'Requires touch-capable mobile layout');fs.mkdirSync(output,{recursive:true});
 const proof={passed:false,layout,steps:[]},touchEvents=[];let browser,page,touchOverflow=0;
 try{
  browser=await launch({base,engine:arg('engine','chromium'),layout,pidFile:arg('pid-file')});page=await browser.newPage();assert(page.rigEnvironment.hasTouch,'Touch transport unavailable');
  const context=page.raw.context();await context.exposeBinding('__vfRecordTouch',(source,event)=>{if(source.frame!==page.raw.mainFrame())return;if(touchEvents.length>=2000){touchOverflow++;return;}touchEvents.push(event);});await context.addInitScript(()=>{window.__vfTouchPhase='other';for(const type of ['pointerdown','pointermove','pointerup','pointercancel','touchstart','touchmove','touchend','touchcancel'])document.addEventListener(type,e=>{window.__vfRecordTouch({type,trusted:e.isTrusted,pointerType:e.pointerType||null,phase:window.__vfTouchPhase,documentTimeOrigin:performance.timeOrigin,path:location.pathname,hashPath:location.hash.split('?')[0],timestamp:performance.now(),cardId:e.target?.closest?.('.card[data-id]')?.getAttribute('data-id')||null}).catch(()=>{});},true);});
  await context.addInitScript(installNativeClickCapture);
  await signIn(page,base,arg('user'),arg('password'));const observed=await observeLayout(page);assert(/(?:^|\s)layout-mobile(?:\s|$)/.test(observed.rootClasses+' '+observed.bodyClasses)&&observed.maxTouchPoints>0,'Native mobile layout or touch capability not observed');proof.steps.push({check:'observed emulated mobile layout',layout:observed});const auth=await credentials(page),serverId=await page.evaluate(()=>window.ApiClient?.serverId?.()),views=await apiGet(base,auth,'/Users/'+auth.UserId+'/Views');
  assert(auth?.UserId&&serverId,'Signed-in actor or server unavailable');const settings=await apiGet(base,auth,'/Velvetfin/Settings'),prefs=await apiGet(base,auth,'/DisplayPreferences/velvetfin?userId='+encodeURIComponent(auth.UserId)+'&client=velvetfin');let selection;try{selection=selectVisibleMovies(views.Items,settings,prefs);}catch(error){proof.steps.push({check:'visible Movies fixture selection failed',actor:auth.UserId,views:(views.Items||[]).map(v=>({id:v.Id,name:v.Name,type:v.CollectionType})),defaultHidden:settings?.defaultHidden??settings?.DefaultHidden??null,personalMode:prefs?.CustomPrefs?.libsCustom??null,personalHidden:prefs?.CustomPrefs?.libsHidden??null,error:String(error)});throw error;}const movies=selection.movie;proof.steps.push({check:'visible Movies fixture selection',actor:auth.UserId,id:movies.Id,name:movies.Name,mode:selection.mode,effectiveHidden:selection.hidden});
  const contents=await apiGet(base,auth,'/Items?userId='+encodeURIComponent(auth.UserId)+'&ParentId='+encodeURIComponent(movies.Id)+'&IncludeItemTypes=Movie&Recursive=true&Limit=100');
  assert(auth?.UserId&&serverId,'Signed-in actor or server unavailable');const movie=contents.Items.find(i=>i.Id&&i.RunTimeTicks>0);assert(movie,'Missing movie with a positive runtime');
  const seed=await fetch(new URL('UserItems/'+movie.Id+'/UserData?userId='+encodeURIComponent(auth.UserId),base),{method:'POST',headers:{'Content-Type':'application/json',Authorization:`MediaBrowser Client="VelvetfinRig", Device="local-rig", DeviceId="touch-preview", Version="1.0", Token="${auth.AccessToken}"`},body:JSON.stringify({PlaybackPositionTicks:Math.round(movie.RunTimeTicks*.2),Played:false})});assert(seed.ok,'Resume fixture seed failed');const resume=await apiGet(base,auth,'/UserItems/Resume?userId='+encodeURIComponent(auth.UserId)+'&Limit=40&MediaTypes=Video&Fields=Overview%2CGenres%2CProductionYear%2COfficialRating%2CCommunityRating%2CRunTimeTicks%2CChildCount%2CDateCreated%2CDateLastContentAdded%2CPremiereDate%2CPrimaryImageAspectRatio%2CStatus%2CEndDate&EnableImageTypes=Primary%2CBackdrop%2CThumb%2CLogo&ImageTypeLimit=1&EnableTotalRecordCount=false'),resumeItems=resume.Items||[],rank=resumeRank(resumeItems,movie.Id);proof.steps.push({check:'raw Resume API fixture precondition (before Home filtering and deduplication)',itemId:movie.Id,runtimeTicks:movie.RunTimeTicks,positionTicks:Math.round(movie.RunTimeTicks*.2),rank,ids:resumeItems.map(i=>i.Id)});assert(qualifiesRawResumeWindow(resumeItems,movie.Id),'Seeded movie is not in first 24 results from Home Resume API');await page.reload();
  let streams=0;page.raw.on('request',r=>{if(/\/Videos\/[^/]+\/(?:stream|master|main)/i.test(new URL(r.url()).pathname))streams++;});
  async function point(locator){await locator.scrollIntoViewIfNeeded();await sleep(250);const box=await locator.boundingBox();assert(box&&box.width>0&&box.height>0,'Target not visible');return{x:Math.max(5,Math.min(box.x+box.width/2,(page.raw.viewportSize().width)-5)),y:Math.max(5,Math.min(box.y+box.height/2,(page.raw.viewportSize().height)-5))};}
  async function tap(locator){const p=await point(locator);await page.touch('touchStart',[p]);await page.touch('touchEnd',[p]);}
  async function home(){await page.navigate(new URL('web/#/home',base).href);try{const state=await waitForHomeRow(page.raw,{userId:auth.UserId,serverId});proof.steps.push({check:'Home row settled',state});}catch(error){proof.steps.push({check:'Home row failed',state:error.homeRowState||{error:String(error)}});throw error;}}
  async function continueArtwork(){
   let states=[];
   try{const outcome=await waitContinue({id:movie.Id,delay:sleep,snapshot:()=>page.raw.evaluate(captureContinueDom,{id:movie.Id,expectedUser:auth.UserId,expectedServer:serverId})});states=outcome.states;proof.steps.push({check:'Continue row located',states});return page.raw.locator('#indexPage:not(.hide) #homeTab:not(.hide) > .mqh-root:visible .mqh-row[data-row="continue"] .mqh-card[data-id="'+movie.Id+'"] .mqh-art').first();
   }catch(error){states=error.continueStates||[{error:String(error)}];}
   const requests=page.requests.filter(r=>/\/(?:UserItems\/Resume|Shows\/NextUp)(?:\?|$)/i.test(r.url)).map(r=>{const u=new URL(r.url);return {method:r.method,path:u.pathname,query:Object.fromEntries([...u.searchParams].filter(([k])=>['userid','limit','mediatypes'].includes(k.toLowerCase()))),status:r.status||null};}).slice(-30);
   const diagnostic={check:'Continue row unavailable',expectedItem:movie.Id,states,requests};proof.steps.push(diagnostic);try{await page.raw.screenshot({path:path.join(output,'continue-row-failure.png')});diagnostic.screenshot='continue-row-failure.png';}catch(error){diagnostic.screenshotError=String(error);}
   throw Error('Continue Watching expected item unavailable; see row states, requests and screenshot');
  }
  async function opened(locator,label){const before=await page.evaluate(()=>location.href),previous=streams;await tap(locator);await page.raw.locator('.mqh-pop--touch:visible').waitFor({state:'visible',timeout:15000});assert(await page.evaluate(()=>location.href)===before,label+' first tap navigated');assert(streams===previous,label+' first tap played');const sizes=await page.raw.locator('.mqh-pop--touch button,.mqh-pop--touch .mqh-icon').evaluateAll(ns=>ns.map(n=>({label:n.getAttribute('aria-label'),w:n.getBoundingClientRect().width,h:n.getBoundingClientRect().height})));assert(sizes.every(s=>s.w>=44&&s.h>=44),label+' control below 44px '+JSON.stringify(sizes));proof.steps.push({check:label+' first tap',sizes});}
  async function details(label,expected){const previous=streams;await tap(page.raw.locator('.mqh-pop--touch .mqh-pop-art'));if(expected){
   const outcome=await page.waitFor(nativeTapOutcome,{timeout:15000},true);
   assert(outcome.nativeDetails&&sameDetailsLink(outcome.hash,expected.link.linkHash)&&outcome.previews.length===0&&outcome.timeOrigin===expected.timeOrigin&&
    normalize(outcome.actor)===normalize(auth.UserId)&&normalize(outcome.server)===normalize(serverId),'Native library preview details lost item, route, actor or document');
  }else await page.waitFor(()=>/details/i.test(location.hash),{timeout:15000});assert(streams===previous,label+' second tap played');proof.steps.push({check:label+' second tap details'});}
  await home();let art=page.raw.locator('.mqh-row[data-row="latestMovies"] .mqh-card[data-id] .mqh-art').first();await opened(art,'Home');await tap(page.raw.locator('.mqh-pop-close'));assert(await page.raw.locator('.mqh-pop--touch').count()===0,'Close failed');
  await opened(art,'Home repeated');await details('Home');
  await home();const cw=await continueArtwork();await opened(cw,'Continue Watching');assert(await page.raw.locator('.mqh-pop--touch [data-action="resume"]').count()>0,'Resume control missing');await details('Continue Watching');
  await home();await tap(page.raw.locator('.mqh-row[data-row="latestMovies"] .mqh-row-link'));art=page.raw.locator('.mqh-browse .mqh-grid .mqh-card[data-id] .mqh-art').first();await art.waitFor({state:'visible',timeout:30000});await opened(art,'Browse');await details('Browse');
  await page.navigate(new URL('web/#/movies?topParentId='+encodeURIComponent(movies.Id),base).href);art=page.raw.locator('.mqh-library-page:not(.hide) .card[data-type="Movie"] .cardImageContainer').first();await art.waitFor({state:'visible',timeout:30000});
  const nativePoint=await point(art),nativeDiagnostic={check:'Native library tap diagnostics'};proof.steps.push(nativeDiagnostic);
  const nativeSnapshot=()=>page.raw.evaluate(captureNativeTap,{point:nativePoint,describeSource:String(describeElement),linkSource:String(nativeArtworkLink)});
  const before=nativeDiagnostic.before=await nativeSnapshot(),previous=streams;
  assert(before.link&&before.pageConnected&&!before.pageHidden&&before.libraryPageMarked&&before.hashPath==='#/movies'&&before.previewCount===0&&
   normalize(before.actor)===normalize(auth.UserId)&&normalize(before.server)===normalize(serverId),'Native artwork hit is not the selected accessible Details link');
  const oracle=await apiGet(base,auth,'/Users/'+encodeURIComponent(auth.UserId)+'/Items/'+encodeURIComponent(before.link.id));
  assert(normalize(oracle?.Id)===normalize(before.link.id),'Native artwork item differs from the signed-in actor oracle');
  try{
   await page.raw.evaluate(observeNativePreview);
   await page.evaluate(()=>{window.__vfTouchPhase='native-library';});
   await page.touch('touchStart',[nativePoint]);await page.touch('touchEnd',[nativePoint]);
   const outcome=nativeDiagnostic.outcome=await page.waitFor(nativeTapOutcome,{timeout:15000});
   assert(outcome.timeOrigin===before.timeOrigin&&normalize(outcome.actor)===normalize(auth.UserId)&&normalize(outcome.server)===normalize(serverId)&&
    streams===previous,'Native library tap changed document, actor or playback');
   assert(nativeGestureMatches(touchEvents,before),'Native library artwork did not receive exactly one trusted original gesture');
   if(outcome.previews.length){
    assert(!outcome.nativeDetails&&outcome.previews.length===1&&normalize(outcome.previews[0])===normalize(before.link.id)&&
     outcome.hash===before.hash&&outcome.previewInsertions===1,'Native library preview lost source item or route');
    const sizes=await page.raw.locator('.mqh-pop--touch button,.mqh-pop--touch .mqh-icon').evaluateAll(ns=>ns.map(n=>({label:n.getAttribute('aria-label'),w:n.getBoundingClientRect().width,h:n.getBoundingClientRect().height})));
    assert(sizes.length>0&&sizes.every(s=>s.w>=44&&s.h>=44),'Native library preview controls do not meet 44px minimum');
    proof.steps.push({check:'Native library first tap',sizes});
    await page.evaluate(()=>{window.__vfTouchPhase='other';});
    await details('Native library',before);
   }else{
    const click=touchEvents.find(event=>event.phase==='native-library'&&event.type==='click');
    assert(outcome.nativeDetails&&sameDetailsLink(outcome.hash,before.link.linkHash)&&outcome.previewInsertions===0&&click.defaultPrevented===false,
     'Native library fallback did not preserve the original same-item Details link');
    await page.evaluate(()=>{window.__vfTouchPhase='native-library-escape';});
    await page.raw.keyboard.press('Escape');
    const afterEscape=await page.raw.evaluate(nativeTapOutcome,true);
    const escape=touchEvents.filter(event=>event.phase==='native-library-escape');
    assert(escape.length===1&&escape[0].key==='Escape'&&escape[0].trusted&&escape[0].defaultPrevented===false&&
     escape[0].documentTimeOrigin===before.timeOrigin&&escape[0].hashPath==='#/details','Escape did not reach native Details unprevented');
    assert(afterEscape?.previewInsertions===0&&afterEscape.previews.length===0&&streams===previous,'Fallback or Escape opened a preview or started playback');
    proof.steps.push({check:'Native library original artwork tap opens Details and leaves Escape available',escape:escape[0]});
   }
  }catch(error){try{nativeDiagnostic.after=await nativeSnapshot();}catch(snapshotError){nativeDiagnostic.snapshotError=String(snapshotError);}try{await page.raw.screenshot({path:path.join(output,'native-library-touch-failure.png')});nativeDiagnostic.screenshot='native-library-touch-failure.png';}catch(screenshotError){nativeDiagnostic.screenshotError=String(screenshotError);}throw error;}
  finally{try{await page.evaluate(()=>{window.__vfTouchPhase='other';window.__vfNativePreview?.disconnect();delete window.__vfNativePreview;});}catch(cleanupError){nativeDiagnostic.cleanupError=String(cleanupError);}}
  await home();art=page.raw.locator('.mqh-row[data-row="latestMovies"] .mqh-card[data-id] .mqh-art').first();const p=await point(art);await page.evaluate(()=>{window.__vfTouchPhase='swipe';});await page.touch('touchStart',[p]);await page.touch('touchMove',[{x:p.x,y:p.y-100}]);await page.touch('touchEnd',[{x:p.x,y:p.y-100}]);await sleep(300);await page.evaluate(()=>{window.__vfTouchPhase='other';});assert(await page.raw.locator('.mqh-pop--touch').count()===0,'Swipe opened preview');proof.steps.push({check:'swipe does not open preview',coverage:'gesture cancellation only; scroll displacement checked separately'});
  await home();art=page.raw.locator('.mqh-row[data-row="latestMovies"] .mqh-card[data-id] .mqh-art').first();const hold=await point(art);await page.touch('touchStart',[hold]);await sleep(700);await page.touch('touchEnd',[hold]);await sleep(300);assert(await page.raw.locator('.mqh-pop--touch').count()===0,'Long press opened touch preview');proof.steps.push({check:'long press does not open touch preview',coverage:'Native menu or selection delivery is not asserted by this check'});
  await home();art=page.raw.locator('.mqh-row[data-row="latestMovies"] .mqh-card[data-id] .mqh-art').first();if(page.rigEnvironment.engine==='chromium'){const cancel=await point(art);await page.touch('touchStart',[cancel]);await page.touch('touchCancel',[cancel]);await sleep(300);assert(await page.raw.locator('.mqh-pop--touch').count()===0,'Canceled touch opened preview');proof.steps.push({check:'canceled touch does not open preview'});}else proof.steps.push({check:'touch cancellation',coverage:'not exercised: transport only qualified for Chromium'});
  await home();art=page.raw.locator('.mqh-row[data-row="latestMovies"] .mqh-card[data-id] .mqh-art').first();await opened(art,'Touch scroll dismissal');
  const internal=await page.evaluate(()=>{const node=document.querySelector('.mqh-pop--touch');if(!node)return {error:'preview missing'};const max=node.scrollHeight-node.clientHeight,before=node.scrollTop;if(max>1)node.scrollTop=Math.min(max,80);return {max,before,after:node.scrollTop};});await sleep(200);if(internal.max>1){assert(internal.after>internal.before,'Preview overflow did not scroll');assert(await page.raw.locator('.mqh-pop--touch').count()===1,'Scrolling preview overflow closed it');proof.steps.push({check:'preview internal overflow remains open',method:'programmatic overflow scroll',...internal});}else proof.steps.push({check:'preview internal overflow remains open',coverage:'not applicable: no overflow',...internal});
  const safe=await page.raw.evaluate(beginNativeScroll),previousStreams=streams;
  const swipeDiagnostic={check:'outside-preview swipe viewport',...safe};proof.steps.push(swipeDiagnostic);
  assert(safe.point,'No visible non-control swipe path with a scrollable external Home ancestor');
  let beforeSwipe;
  try{
   await page.evaluate(()=>{window.__vfTouchPhase='swipe-dismiss';});
   await page.touch('touchStart',[safe.point]);
   for(const offset of [24,48,72,safe.distance]){
    await page.touch('touchMove',[{x:safe.point.x,y:safe.point.y-offset}]);
   }
   await page.touch('touchEnd',[{x:safe.point.x,y:safe.point.y-safe.distance}]);
   const scrolled=await page.waitFor(readNativeScroll,{timeout:3000},true);
   beforeSwipe=scrolled.before;
   assert(scrolled.after.timeOrigin===beforeSwipe.timeOrigin&&scrolled.after.href===beforeSwipe.href&&
    normalize(scrolled.after.actor)===normalize(auth.UserId)&&normalize(scrolled.after.server)===normalize(serverId)&&streams===previousStreams,
    'Swipe changed the document, actor, route or playback');
   await page.raw.locator('.mqh-pop--touch').waitFor({state:'detached',timeout:3000});
   const dismissed=await page.raw.evaluate(readNativeScroll,true);
   assert(dismissed&&!dismissed.previewPresent&&dismissed.after.href===beforeSwipe.href&&dismissed.after.timeOrigin===beforeSwipe.timeOrigin&&streams===previousStreams,'Dismissed preview lost the trusted scroll proof');
   proof.steps.push({check:'trusted touch scroll closes preview',scroller:safe.scroller,...dismissed});
  }finally{
   try{swipeDiagnostic.scroll=await page.raw.evaluate(readNativeScroll);}finally{
    await page.raw.evaluate(()=>{window.__vfTouchPhase='other';window.__vfNativeScroll?.close();delete window.__vfNativeScroll;});
   }
  }
  await home();let hit=page.raw.locator('.mqh-row[data-row="latestMovies"] .mqh-card[data-id] .mqh-hit').first();await hit.scrollIntoViewIfNeeded();await hit.focus();await page.raw.keyboard.press('Enter');await page.waitFor(()=>/details/i.test(location.hash),{timeout:15000});assert(await page.raw.locator('.mqh-pop--touch').count()===0,'Keyboard opened touch preview');proof.steps.push({check:'keyboard native activation'});
  await home();hit=page.raw.locator('.mqh-row[data-row="latestMovies"] .mqh-card[data-id] .mqh-hit').first();await hit.click();await page.waitFor(()=>/details/i.test(location.hash),{timeout:15000});assert(await page.raw.locator('.mqh-pop--touch').count()===0,'Mouse opened touch preview');proof.steps.push({check:'hybrid mouse native activation'});
  await home();const resumeArt=await continueArtwork();await opened(resumeArt,'Resume action');const playbackRequest=page.raw.waitForRequest(request=>{const pathname=new URL(request.url()).pathname.toLowerCase();return pathname.includes('/items/'+movie.Id.toLowerCase()+'/playbackinfo');},{timeout:20000});await tap(page.raw.locator('.mqh-pop--touch [data-action="resume"]'));await playbackRequest;proof.steps.push({check:'explicit Resume starts native PlaybackInfo request',itemId:movie.Id});
  await sleep(100);const swipeEvidence=touchEvents.filter(e=>e.phase==='swipe');assert(!touchOverflow,'Touch evidence exceeded bounded capture');assert(swipeEvidence.some(e=>e.type==='touchstart'&&e.trusted)&&swipeEvidence.some(e=>e.type==='touchmove'&&e.trusted)&&swipeEvidence.some(e=>e.type==='touchend'&&e.trusted),'Trusted swipe touch events not verified');assert(new Set(swipeEvidence.map(e=>e.documentTimeOrigin)).size===1,'Swipe spans multiple documents');const dismissEvidence=touchEvents.filter(e=>e.phase==='swipe-dismiss');assert(dismissEvidence.some(e=>e.type==='touchstart'&&e.trusted)&&dismissEvidence.some(e=>e.type==='touchmove'&&e.trusted)&&dismissEvidence.some(e=>e.type==='touchend'&&e.trusted),'Trusted dismissal swipe touch events not verified');assert(dismissEvidence.every(e=>e.documentTimeOrigin===beforeSwipe.timeOrigin),'Dismissal swipe was not in the measured document');proof.steps.push({check:'trusted swipe events',events:swipeEvidence},{check:'trusted dismissal swipe events',events:dismissEvidence});proof.passed=true;
 }catch(error){proof.error=String(error.stack||error);throw error;}finally{proof.touchEvidence={events:touchEvents,overflow:touchOverflow};fs.writeFileSync(path.join(output,'touch-preview.json'),JSON.stringify(proof,null,2));if(browser)await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
