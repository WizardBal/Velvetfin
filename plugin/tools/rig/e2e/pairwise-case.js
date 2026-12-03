/* One real pairwise environment. A private runner bundle installs this as program.js. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {launch,sleep}=require('./playwright');
const {signIn,credentials,domSummary,apiGet,checkConsole}=require('./run');
const assert=(condition,message)=>{if(!condition)throw Error(message);};
const arg=(name,fallback)=>{const at=process.argv.indexOf('--'+name);return at<0?fallback:process.argv[at+1];};
const guid='7ec9b8b8-51c5-4462-bad0-63ba142c905e';
async function main(){
 const configuration=JSON.parse(fs.readFileSync(process.env.VELVETFIN_PAIRWISE_CONFIG,'utf8'));
 const base=arg('base'),output=arg('output'),people=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users;
 const personKey={admin:'admin',adult:'adult-history','new-adult':'adult-new',child:'child-pg','one-library':'one-library',arabic:'arabic'}[configuration.person];
 const person=people[personKey];assert(person,'pairwise person is not seeded');
 const requests=[],tests=[],network=[];
 async function api(token,method,route,payload){
  const response=await fetch(new URL(route.replace(/^\//,''),base.endsWith('/')?base:base+'/'),{
   method,headers:{'Content-Type':'application/json',Authorization:`MediaBrowser Client="VelvetfinPairwise", Device="rig", DeviceId="pairwise-admin", Version="1.0"${token?`, Token="${token}"`:''}`},
   body:payload===undefined?undefined:JSON.stringify(payload)
  });
  const text=await response.text(),body=text?JSON.parse(text):null;
  const record={method,route,status:response.status};
  if(method==='GET'&&(/\/Items\?/.test(route)||/\/Users\/[^/]+\/Views/.test(route)))Object.assign(record,{
   body,bodyText:text,bodySha256:require('node:crypto').createHash('sha256').update(text,'utf8').digest('hex')
  });
  requests.push(record);
  assert(response.ok,`${method} ${route}: ${response.status}`);
  return body;
 }
 const auth=async p=>api(null,'POST','/Users/AuthenticateByName',{Username:p.Name,Pw:p.Password});
 const admin=await auth(people.admin),account=personKey==='admin'?admin:await auth(person);
 const user={UserId:account.User.Id,AccessToken:account.AccessToken};
 const views=(await api(user.AccessToken,'GET',`/Users/${user.UserId}/Views`)).Items;
 const feedViews=views.filter(v=>!v.CollectionType||['movies','tvshows','mixed','homevideos','musicvideos'].includes(v.CollectionType));
 const allAdminViews=(await api(admin.AccessToken,'GET',`/Users/${admin.User.Id}/Views`)).Items.filter(v=>!v.CollectionType||['movies','tvshows','mixed','homevideos','musicvideos'].includes(v.CollectionType));
 const defaultHidden=configuration.hidden==='admin-default'?allAdminViews.slice(0,2).map(v=>v.Id):[];
 const personalHidden=configuration.hidden==='all'?feedViews.map(v=>v.Id):configuration.hidden==='personal'?feedViews.slice(-1).map(v=>v.Id):[];
 const normalizeId=x=>String(x||'').replace(/-/g,'').toLowerCase(),hidden=new Set([...defaultHidden,...personalHidden].map(normalizeId));
 const before=await api(admin.AccessToken,'GET',`/Plugins/${guid}/Configuration`);
 const candidates=(await api(user.AccessToken,'GET',`/Items?userId=${user.UserId}&IncludeItemTypes=Movie&Recursive=true&Limit=7`)).Items;
 let collection='Rig Missing Collection';
 if(candidates.length){const result=await api(admin.AccessToken,'POST','/Collections?name=Rig%20Pairwise&ids='+candidates.map(x=>x.Id).join(','));collection=result.Id;}
 await api(admin.AccessToken,'POST',`/Plugins/${guid}/Configuration`,{...before,HeroSource:configuration.featured,HeroCollection:collection,HeroTag:'Rig Featured',DefaultHiddenLibraries:defaultHidden.join(',')});
 const oldPrefs=await api(user.AccessToken,'GET',`/DisplayPreferences/velvetfin?userId=${user.UserId}&client=velvetfin`);
 const looks={default:null,darkest:{background:'oled',accent:'#e50914',play:'accent',radius:0,blur:48},lightest:{background:'graphite',accent:'#d6d8de',play:'white',radius:32,blur:0},'high-accent':{background:'midnight',accent:'#00ff00',play:'accent',radius:32,blur:48}};
 const seeded={...oldPrefs,CustomPrefs:{...oldPrefs.CustomPrefs,home:'on',theme:'on',hero:configuration.featured,motion:configuration.motion==='reduced'?'off':'on',rowsOff:'',libsCustom:configuration.hidden==='admin-default'?'0':'1',libsHidden:personalHidden.join(','),look:looks[configuration.look]?JSON.stringify(looks[configuration.look]):''}};
 await api(user.AccessToken,'POST',`/DisplayPreferences/velvetfin?userId=${user.UserId}&client=velvetfin`,seeded);
 if(personKey==='adult-history'&&candidates.length){await api(user.AccessToken,'POST',`/Users/${user.UserId}/PlayedItems/${candidates[0].Id}`);await api(user.AccessToken,'POST',`/Users/${user.UserId}/FavoriteItems/${candidates[0].Id}`);}
 const allowed=new Set(),hiddenItems=new Set(),libraryEvidence=[];let visibleMedia=0;
 for(const view of feedViews){const response=await api(user.AccessToken,'GET',`/Items?userId=${user.UserId}&ParentId=${view.Id}&Recursive=true&Limit=150000`),items=response.Items;assert(Array.isArray(items)&&Number.isInteger(response.TotalRecordCount)&&response.TotalRecordCount===items.length,'server library oracle was truncated or incomplete');libraryEvidence.push({id:view.Id,collectionType:view.CollectionType||null,hidden:hidden.has(normalizeId(view.Id)),total:response.TotalRecordCount,items:items.map(item=>({id:item.Id,type:item.Type}))});for(const item of items)(hidden.has(normalizeId(view.Id))?hiddenItems:allowed).add(item.Id.toLowerCase());if(!hidden.has(normalizeId(view.Id))){allowed.add(view.Id.toLowerCase());visibleMedia+=items.filter(item=>['Movie','Series','Episode'].includes(item.Type)).length;}}
 // Items reachable through another visible library remain permitted.
 for(const id of allowed)hiddenItems.delete(id);
 const layout=configuration.layout==='legacy'?'desktop-legacy':configuration.layout;
 const browser=await launch({engine:configuration.engine,layout,base,pidFile:arg('pid-file')});
 let page;
 async function invariants(name){
  const dom=await page.evaluate(()=>({roots:document.querySelectorAll('.mqh-root').length,heroes:document.querySelectorAll('.mqh-hero').length,panels:document.querySelectorAll('.mqx-panel').length,ids:Array.from(document.querySelectorAll('.mqh-root [data-id],.mqh-browse [data-id],.mqh-pop [data-id]')).filter(x=>!x.closest('.mqh-row[data-row="libraries"]')).map(x=>x.dataset.id).filter(Boolean),xss:!!window.__vfXss||!!window.__velvetfinXss,unhandled:window.__vfUnhandled||[],width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth}));
  assert(dom.roots<=1&&dom.heroes<=1&&dom.panels<=1,`${name}: duplicate plugin surface`);assert(!dom.xss&&!dom.unhandled.length,`${name}: script execution/unhandled rejection`);
  assert(dom.ids.every(id=>allowed.has(id.toLowerCase())),`${name}: hidden or unauthorized item in plugin DOM`);assert(dom.scrollWidth<=dom.width+2,`${name}: horizontal overflow`);
  for(const request of page.requests){const url=new URL(request.url),uid=url.searchParams.get('userId')||url.searchParams.get('UserId')||url.pathname.match(/\/Users\/([a-f0-9]{32})(?:\/|$)/i)?.[1];assert(!uid||uid.toLowerCase()===user.UserId.toLowerCase(),`${name}: another account in browser request`);const item=url.pathname.match(/\/Items\/([a-f0-9]{32})(?:\/|$)/i)?.[1];assert(!item||!hiddenItems.has(item.toLowerCase()),`${name}: requested hidden artwork/item`);}
  return dom;
 }
 async function record(name,fn){const start=Date.now(),test={name,configuration,passed:false,behaviours:[],assertions:['visible','requests','state','console']};tests.push(test);try{test.observations=await fn(test);test.dom=await invariants(name);await page.captureInitiators();test.browserRequests=JSON.parse(JSON.stringify(page.requests));checkConsole(page);test.passed=true;}catch(error){test.error=String(error.stack||error);}test.durationMs=Date.now()-start;const file=path.join(output,name+'.png');await page.screenshot(file);test.screenshot=file;fs.writeFileSync(path.join(output,'pairwise-progress.json'),JSON.stringify({configuration,tests,requests,network},null,2)+'\n');assert(test.passed,test.error);}
 async function open(){if(await page.raw.locator('.mqx-panel').count())return;await page.click('.mqx-hbtn');await page.waitFor(()=>document.querySelector('.mqx-panel')?.getBoundingClientRect().width>0);await sleep(300);}
 async function close(){await page.click('.mqx-done');await page.waitFor(()=>!document.querySelector('.mqx-panel'));await sleep(250);}
 try{
  const [width,height]=configuration.viewport.split('x').map(Number);page=await browser.newPage({viewport:{width,height},locale:person.UiLanguage||'en',uiLanguage:person.UiLanguage||'en',reducedMotion:configuration.motion==='reduced'?'reduce':'no-preference'});
  await page.context.addInitScript(require('./j01-observer').install);
  if(configuration.network==='slow-3g')await page.context.route('**/*',async route=>{if(new URL(route.request().url()).origin!==new URL(base).origin)return route.fallback();const response=await route.fetch();const body=await response.body();const delay=400+Math.ceil(body.length/50000*1000);network.push({url:route.request().url(),bytes:body.length,latencyMs:400,bytesPerSecond:50000,delayMs:delay});await sleep(delay);await route.fulfill({response,body});});
  await signIn(page,base,person.Name,person.Password);
  const signed=await credentials(page);assert(signed.UserId.toLowerCase()===user.UserId.toLowerCase(),'actual browser person differs from configured pairwise account');
  const observedLayout=await require('./playwright').observeLayout(page);
  await record('J-01',async test=>{
   const j01=require('./j01-observer'),oracle=await j01.oracle(base,await credentials(page));oracle.observedLayout=observedLayout;
   assert(oracle.prefs.CustomPrefs.hero===configuration.featured&&oracle.prefs.CustomPrefs.motion===seeded.CustomPrefs.motion,'boot did not retain configured choices');
   if(layout==='tv'){
    await page.waitFor(()=>document.querySelector('#indexPage:not(.hide)'),{timeout:45000});
    const nativeMedia=libraryEvidence.reduce((count,lib)=>count+lib.items.filter(item=>['Movie','Series','Episode'].includes(item.type)).length,0);if(nativeMedia)await page.waitFor(()=>document.querySelector('#indexPage:not(.hide) .card[data-id]'),{timeout:45000});
    const native=await page.evaluate(()=>({roots:document.querySelectorAll('.mqh-root,.mqh-hero').length,cards:Array.from(document.querySelectorAll('#indexPage:not(.hide) .card[data-id]')).map(x=>x.dataset.id),observer:window.__vfJ01}));
    const nativeAllowed=new Set([...allowed,...hiddenItems,...feedViews.map(v=>v.Id.toLowerCase())]);assert(!native.roots&&!native.observer.insertions.length,'TV custom Home mounted');assert(native.cards.every(id=>nativeAllowed.has(id.toLowerCase())),'TV native home exposed unauthorized item');
    return{scope:'native TV preservation; custom Home not offered',visibleMedia,nativeMedia,native,oracle,libraryEvidence};
   }
   if(!visibleMedia){
    await page.waitFor(()=>document.querySelector('.mqh-root .mqh-hero'),{timeout:45000});const serverId=await page.evaluate(()=>window.ApiClient?.serverId?.());const settled=await require('./j01-settled').wait(page,{userId:oracle.userId,serverId,empty:true});
    const empty=await page.evaluate(()=>({root:!!document.querySelector('.mqh-root'),media:Array.from(document.querySelectorAll('.mqh-root .mqh-card[data-id]')).filter(x=>!x.closest('[data-row="libraries"]')).map(x=>x.dataset.id),hero:document.querySelectorAll('.mqh-slide[data-id]').length,errors:document.querySelectorAll('.mqh-error').length,observer:window.__vfJ01}));
    const emptyOracle={visibleMedia,visibleLibraryIds:feedViews.filter(v=>!hidden.has(normalizeId(v.Id))).map(v=>v.Id),libraryEvidence},emptyErrors=j01.verifyEmpty(emptyOracle,empty);assert(!emptyErrors.length,emptyErrors.join('; '));
    assert(empty.observer.insertions.filter(x=>x.kind==='root').length===1&&empty.observer.insertions.filter(x=>x.kind==='hero').length===1,'empty UI duplicated its mount');
    const initial=empty;await page.reload();await page.waitFor(()=>document.querySelector('.mqh-root .mqh-hero'),{timeout:45000});const reloadSettled=await require('./j01-settled').wait(page,{userId:oracle.userId,serverId,empty:true});const reload=await page.evaluate(()=>({root:!!document.querySelector('.mqh-root'),media:Array.from(document.querySelectorAll('.mqh-root .mqh-card[data-id]')).filter(x=>!x.closest('[data-row="libraries"]')).map(x=>x.dataset.id),hero:document.querySelectorAll('.mqh-slide[data-id]').length,errors:document.querySelectorAll('.mqh-error').length,observer:window.__vfJ01}));assert(!j01.verifyEmpty(emptyOracle,reload).length,'empty reload UI differs from server oracle');
    return{scope:'server-visible media empty',oracle:emptyOracle,personOracle:oracle,initial,settled,reload,reloadSettled,artBudget:{applicable:false,reason:'No eligible server media; no artwork timing claim'}};
   }
   const cp=oracle.prefs.CustomPrefs||{},hiddenOracle=cp.libsCustom==='1'?(cp.libsHidden||'').split(',').filter(Boolean):oracle.settings.defaultHidden;const autoPoolApplicability=j01.autoPoolApplicability(libraryEvidence,hiddenOracle);
   let interactive;try{interactive=await j01.phase(page,oracle,()=>page.requests,autoPoolApplicability);}catch(error){throw Error('Nonempty server media does not independently establish that this exact source and feed meet their minimum or have artwork. This case cannot claim paint; separate data-rich canonical J01 and an independently proven native empty case remain required: '+String(error));}assert(!interactive.errors.length,JSON.stringify(interactive.errors));
   const chromium=configuration.engine==='chromium',capture=chromium?await require('./performance-capture').beginCapture(page,{completeStacks:true}):null;try{
    const serverId=await page.evaluate(()=>window.ApiClient?.serverId?.()),warmup=chromium?await require('./performance-warmup').waitForWarmup(page,capture):await require('./j01-settled').wait(page,{userId:oracle.userId,serverId}),settledInteractive=await j01.phase(page,oracle,()=>page.requests,autoPoolApplicability);assert(!settledInteractive.errors.length,JSON.stringify(settledInteractive.errors));const start=page.requests.length;if(capture)await capture.armReload(warmup);await page.reload();
    let coldReload=await j01.phase(page,oracle,()=>page.requests.slice(start),autoPoolApplicability);await sleep(500);coldReload=await j01.phase(page,oracle,()=>page.requests.slice(start),autoPoolApplicability);assert(!coldReload.errors.length,JSON.stringify(coldReload.errors));assert((await credentials(page))?.UserId?.toLowerCase()===oracle.userId.toLowerCase(),'reload changed pairwise actor');
    const raw=await require('./metrics').snapshot(page),captured=capture?capture.snapshotAt(raw):null;if(captured)captured.preReloadWarmup=warmup;const reloadSettled=chromium?null:await require('./j01-settled').wait(page,{userId:oracle.userId,serverId});
    const profile=configuration.network==='lan'&&['small','large'].includes(configuration.tier)?configuration.tier+'-lan':null,budgets=JSON.parse(fs.readFileSync(process.env.VELVETFIN_RIG_BUDGETS||path.resolve(__dirname,'../../../../tools/perf/budgets.json'),'utf8'));if(profile)assert(coldReload.observation.firstHero.at<=budgets[profile].firstHeroMs&&coldReload.observation.firstRow.at<=budgets[profile].firstRowMs,'pairwise art exceeds applicable '+profile+' budget');
    const savedLook=JSON.parse(cp.look||'null'),serverLook=oracle.config.look;
    // proves: VF-0376
    if(savedLook&&savedLook.background!==serverLook.background&&savedLook.accent.toLowerCase()!==serverLook.accent.toLowerCase())
     test.behaviours.push('VF-0376');
    return{oracle,libraryEvidence,autoPoolApplicability,interactive:settledInteractive,warmup,coldReload,raw,network:captured,reloadSettled,artBudget:{applicable:!!profile,profile,limits:profile?{hero:budgets[profile].firstHeroMs,row:budgets[profile].firstRowMs}:null,reason:profile?'Guide LAN tier limit':'No guide budget for this tier/network; canonical nine-profile lane separately required.'}};
   }finally{if(capture)await capture.close();}
  });
  if(configuration.network==='offline-mid-run'){
   const window={start:Date.now(),end:Infinity,reason:'Pairwise real browser context temporarily offline.'};(page.expectedNetworkWindows||=[]).push(window);await page.context.setOffline(true);
   let failed=false;try{await page.raw.evaluate(async()=>window.ApiClient.getJSON(window.ApiClient.getUrl('Users/Me')));}catch{failed=true;}
   assert(failed,'offline browser still completed a server request');await invariants('offline');await sleep(500);await page.context.setOffline(false);
   const recovered=await page.raw.evaluate(async()=>window.ApiClient.getJSON(window.ApiClient.getUrl('Users/Me')));assert(recovered.Id.toLowerCase()===user.UserId.toLowerCase(),'online recovery returned another account');window.end=Date.now()+1000;network.push({offline:true,failedRequestObserved:failed,recovered:true});
  }
  await record('J-08',async test=>{test.progress={phases:[],lazyTrace:[]};const helper=require('./j08-rows'),get=route=>apiGet(base,user,route),settings=await get('/Velvetfin/Settings'),configuration=await api(admin.AccessToken,'GET',`/Plugins/${guid}/Configuration`),route=`/DisplayPreferences/velvetfin?userId=${user.UserId}&client=velvetfin`;return helper.run({page,base,user,config:configuration,settings,get,prefs:()=>get(route),savePrefs:value=>api(user.AccessToken,'POST',route,value),open,close,dataRich:false,progress:test.progress});});
  await record('J-11',async test=>{test.progress={trace:[]};const proof=await require('./hidden-library-journey').run({page,base,adminPerson:people.admin,progress:test.progress});return{hiddenMode:configuration.hidden,proof};});
 }catch(error){console.error(error.stack||error);if(!tests.some(x=>!x.passed))tests.push({name:'pairwise infrastructure',passed:false,error:String(error.stack||error),behaviours:[]});if(page){await page.screenshot(path.join(output,'pairwise-failure.png')).catch(()=>{});fs.writeFileSync(path.join(output,'pairwise-failure-dom.json'),JSON.stringify({dom:await domSummary(page),console:page.console,exceptions:page.exceptions},null,2)+'\n');}}
 finally{await browser.close();}
 const passed=tests.length===3&&tests.every(x=>x.passed);fs.writeFileSync(path.join(output,'pairwise-case-receipt.json'),JSON.stringify({passed,configuration,tests,requests,network},null,2)+'\n');process.exitCode=passed?0:1;
}
main().catch(error=>{console.error(error);process.exitCode=1;});
