/* The released product deliberately preserves Jellyfin's native TV home/details. */
'use strict';
const fs=require('node:fs');
const {sleep}=require('./playwright');
const assert=(value,message)=>{if(!value)throw new Error(message);};
function arg(name){return process.argv[process.argv.indexOf('--'+name)+1];}
async function nativeHome(page,base){await page.navigate(new URL('web/#/home',base).toString());await page.waitFor(()=>document.querySelector('#indexPage:not(.hide)'),{timeout:45000});}
async function snapshot(page){return page.evaluate(()=>({layout:document.documentElement.className,url:location.href,nativeCards:Array.from(document.querySelectorAll('[data-role=page]:not(.hide) .card[data-id],#indexPage:not(.hide) .card[data-id]')).map(n=>n.dataset.id),roots:document.querySelectorAll('.mqh-root,.mqh-hero,.mqh-browse').length,popups:document.querySelectorAll('.mq-pop,.mqh-pop').length,customTrackControls:document.querySelectorAll('.mq-track-menu,.mq-detail-modal').length,nativeDetails:!!document.querySelector('#itemDetailPage:not(.hide)'),text:document.body.innerText.slice(0,500)}));}
async function authorization(page,base,e){const {credentials,apiGet}=require('./run');const c=await credentials(page);const [items,views,me]=await Promise.all([apiGet(base,c,`/Items?userId=${c.UserId}&Recursive=true&Limit=150000`),apiGet(base,c,`/Users/${c.UserId}/Views`),apiGet(base,c,'/Users/Me')]);assert(me.Id.toLowerCase()===c.UserId.toLowerCase(),'TV server actor differs from browser identity');assert(Number.isInteger(items.TotalRecordCount)&&items.TotalRecordCount===items.Items.length,'TV accessible item oracle is incomplete');const allowed=new Set(items.Items.concat(views.Items).map(x=>x.Id.toLowerCase()));if(items.Items.length)await page.waitFor(()=>document.querySelector('#indexPage:not(.hide) .card[data-id]'),{timeout:45000});const state=await snapshot(page);assert(!items.Items.length||state.nativeCards.length>0,'TV native home contains no actual cards despite accessible media');assert(state.nativeCards.every(id=>allowed.has(id.toLowerCase())),'TV native DOM contains inaccessible item');e.server={...e.server,userId:me.Id,allowedCount:allowed.size,renderedIds:state.nativeCards,authorizedItems:items.Items.map(x=>x.Id),authorizedViews:views.Items.map(x=>x.Id),totalItems:items.TotalRecordCount};return state;}
async function details(page,base,e){const {credentials,apiGet}=require('./run');const c=await credentials(page),items=await apiGet(base,c,`/Items?userId=${c.UserId}&IncludeItemTypes=Movie&Recursive=true&Limit=1`);assert(items.Items.length,'TV detail fixture missing');await page.navigate(new URL('web/#/details?id='+items.Items[0].Id,base).toString());await page.waitFor(()=>document.querySelector('#itemDetailPage:not(.hide) .btnPlay'),{timeout:30000});await page.evaluate(()=>{window.__vfNativeTracks=Array.from(document.querySelectorAll('#itemDetailPage select')).map(node=>({node,parent:node.parentNode,value:node.value,changes:0}));for(const item of window.__vfNativeTracks)item.node.addEventListener('change',()=>item.changes++);});await sleep(500);const controls=await page.evaluate(()=>window.__vfNativeTracks.map(item=>({id:item.node.id,sameNode:item.node.isConnected&&item.node.parentNode===item.parent,value:item.node.value,before:item.value,options:Array.from(item.node.options).map(x=>x.value)})));assert(controls.every(x=>x.sameNode&&x.value===x.before),'Velvetfin replaced or changed a native TV detail select');assert(!(await snapshot(page)).customTrackControls,'TV received a custom track overlay');e.dom.push({itemId:items.Items[0].Id,nativeSelects:controls});return items.Items[0];}
async function run(id,page,base,e,recordStep){
 const {credentials,apiGet,logout,signIn}=require('./run');const extra=require('./journeys-extra');
 const scoped=['J-01','J-02','J-03','J-04','J-05','J-06','J-07','J-08','J-09','J-11','J-12','J-13','J-16','J-17'];
 e.scope={layout:'tv',feature_not_offered:scoped.includes(id)?['custom Home','Featured carousel','custom feeds','hover preview','enhanced details']:[],reason:'The release explicitly excludes layout-tv from custom home and enhanced detail mounting; these cases exercise native UI preservation.'};
 e.behaviorIds=[];
 if(['J-14','J-15','J-18','J-19','J-20','J-21','J-22','J-23','J-24','J-25','J-26','J-27','J-28'].includes(id)){assert(extra.handlers[id],'TV journey handler missing '+id);await extra.handlers[id](page,base,e);await recordStep('tv-native-complete');return;}
 if(id==='J-01'){
  await page.waitFor(()=>document.querySelector('#indexPage:not(.hide)'),{timeout:45000});
  const initial=await page.evaluate(()=>window.__vfJ01);
  assert(initial&&initial.insertions.length===0,'TV first sign-in mounted a custom Home surface');
  e.initialNativeHome={observer:initial,scope:'Native TV Home; custom Home is not offered'};
 }else await nativeHome(page,base);
 if(id==='J-10'){
  const before=await extra.prefs(base,page);await extra.panel(page);const panel=await page.raw.locator('.mqx-panel').boundingBox();assert(panel&&panel.x>=0&&panel.y>=0&&panel.x+panel.width<=1921&&panel.y+panel.height<=1081,'TV Customize exceeds viewport');
  const controls=page.raw.locator('.mqx-panel button,.mqx-panel select,.mqx-panel [role=switch],.mqx-panel input');const proof=[];for(let i=0;i<await controls.count();i++){const control=controls.nth(i);if(!await control.isVisible())continue;await control.scrollIntoViewIfNeeded();await control.focus();proof.push(await control.evaluate(node=>({tag:node.tagName,label:node.getAttribute('aria-label')||node.textContent,focused:document.activeElement===node,box:node.getBoundingClientRect().toJSON(),fontSize:getComputedStyle(node).fontSize})));}assert(proof.length>0&&proof.every(x=>x.focused),'TV Customize controls are unreachable');e.dom.push({controls:proof});await recordStep('tv-customize-open');await page.press('Escape');await page.waitFor(()=>!document.querySelector('.mqx-panel'));assert(JSON.stringify(before)===JSON.stringify(await extra.prefs(base,page)),'TV Escape changed preferences');e.behaviorIds=['VF-0282'];
 }else if(id==='J-11'){
  const people=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users;
  e.hiddenLibraryProof=await require('./hidden-library-journey').run({page,base,adminPerson:people.admin});e.server.hiddenLibraryProof=e.hiddenLibraryProof;
 }else if(['J-12','J-13'].includes(id)){
  const people=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users;const keys=id==='J-11'?['one-library']:id==='J-12'?['child-pg']:['shared-device-b','adult-new'];const identities=[];
  for(const key of keys){await logout(page);await signIn(page,base,people[key].Name,people[key].Password);await nativeHome(page,base);e.dom.push(await authorization(page,base,e));identities.push((await credentials(page)).UserId);await recordStep('tv-'+key);}
  if(id==='J-13')assert(new Set(identities).size===2,'TV account switch did not change server identity');if(keys.at(-1)!=='adult-new'){await logout(page);await signIn(page,base,arg('user'),arg('password'));await nativeHome(page,base);}
 }else if(['J-02','J-03','J-16','J-17'].includes(id)){
  const before=await authorization(page,base,e);await page.raw.mouse.wheel(0,350);await details(page,base,e);await recordStep('tv-native-details');await page.raw.goBack();await page.waitFor(()=>document.querySelector('#indexPage:not(.hide) .card[data-id]'));const after=await authorization(page,base,e);assert(before.nativeCards.some(id=>after.nativeCards.includes(id)),'TV native home cards disappeared after details/Back');
 }else if(id==='J-04'){
  for(const route of ['#/home','#/mypreferencesmenu']){await page.navigate(new URL('web/'+route,base).toString());await sleep(300);await page.reload();await page.waitFor(()=>document.readyState==='complete');assert(new URL(page.url).hash===route,'TV reload changed native route');e.dom.push(await snapshot(page));await recordStep('tv-reload-'+route.slice(2));}await nativeHome(page,base);
 }else if(id==='J-06'){
  assert(page.rigEnvironment.hasTouch,'TV input lane lacks genuine native touch transport');await page.evaluate(()=>{window.__vfTVTouch=[];for(const name of ['touchstart','touchmove','touchend'])document.addEventListener(name,event=>window.__vfTVTouch.push({type:event.type,isTrusted:event.isTrusted}),{passive:true});});await page.touch('touchStart',[{x:700,y:500}]);await page.touch('touchMove',[{x:500,y:500}]);await page.touch('touchEnd',[{x:500,y:500}]);const events=await page.evaluate(()=>window.__vfTVTouch);assert(['touchstart','touchmove','touchend'].every(type=>events.some(x=>x.type===type&&x.isTrusted)),'TV input transport lacks trusted events');e.dom.push({nativeTouchEvents:events});
 }else if(['J-05','J-09'].includes(id)){
  await page.navigate(new URL('web/#/home?tab=1',base).toString());await sleep(500);assert(new URL(page.url).hash.includes('tab=1'),'TV Favorites route was intercepted');e.dom.push(await snapshot(page));await recordStep('tv-native-favorites');await page.raw.goBack();await nativeHome(page,base);
 }else if(id==='J-08'){
  const before=await extra.prefs(base,page);await extra.panel(page);await page.press('Escape');await page.waitFor(()=>!document.querySelector('.mqx-panel'));assert(JSON.stringify(before)===JSON.stringify(await extra.prefs(base,page)),'Opening TV Customize changed native preferences');
 }
 const state=await authorization(page,base,e);assert(state.roots===0&&state.popups===0,'Custom Home/Featured/hover mounted in native TV scope');e.dom.push(state);
 // proves: VF-0281 -- only the concrete native-TV-home preservation check above.
 if(['J-01','J-05','J-07','J-08','J-09'].includes(id))e.behaviorIds=['VF-0281'];
 await recordStep('tv-native-home-preserved');
}
module.exports={run,nativeHome,snapshot,details};
