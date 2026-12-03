const {JSDOM}=require('./test-deps/node_modules/jsdom');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const testAssets=require('./test_assets.cjs'),production=testAssets.assetPath('velvetfin.js',__filename),customizeAsset=testAssets.assetPath('customize.js',__filename),detailsAsset=testAssets.assetPath('details.js',__filename),repairsAsset=testAssets.assetPath('repairs.js',__filename),browseAsset=testAssets.assetPath('browse.js',__filename),servicesAsset=testAssets.assetPath('services.js',__filename),previewAsset=testAssets.assetPath('preview.js',__filename),sidebarAsset=testAssets.assetPath('sidebar.js',__filename);
const exportsList='CFG,Prefs,PrivateSettings,Visibility,VisibilityChangedError,Data,Items,Services,Home,Browse,BROWSE,Pop,LibraryHover,Details,Sidebar,CardArtwork,uncroppedCardUrl,uncroppedCardSrcset,TrackSelects,Customize,Look,Lazy,Hero,buildCard,buildLibraryCard,CardImages:typeof CardImages==="undefined"?null:CardImages,cardsFor,fillRow,LogoTone,img,landscapeArt,posterUrl,logoUrl,backdropUrl,episodeLabel,remaining,progress,duration,uniqueBy,shuffle,sortItems,buildTrack,buildRow,skeletonRow,moreCard,cardWidth,remember,FINE_POINTER,PHONE,REDUCED_MOTION,el,icon,minutes,newEpisodesTag,favButton,watchedButton,imageUrl,shortcutAttrs,sessionSet,sessionGet,storageGet,storageSet,UserState,getJSON,stateRequest,parseDate,HeroSeen,heroFranchise,createViewLifetime,waitForView,createDeferredJob,createHomeRowStaging,MetadataTree,NativePlaybackControls';
function buildFullRuntime(source,globalName='testAccess',names=exportsList){
 if(!/^[A-Za-z_$][\w$]*$/.test(globalName))throw Error('Invalid runtime export name');
 return require('./source-fixture.cjs').injectRuntimeExports(source,'    window.'+globalName+'={'+names+'};\n');
}
// Parsing and writing the script once per process, not once per test, is most of what a
// test costs. Each page still runs it fresh in its own context, so no state is shared.
const compiled=new Map(),compiledChunks=new Map();
function compiledRuntime(){
 const source=require('./instrument.cjs').instrument(fs.readFileSync(production,'utf8'),production);
 if(!compiled.has(source)){
  const injected=buildFullRuntime(source),generated=testAssets.resultPath('instrumented/velvetfin.js');
  fs.mkdirSync(path.dirname(generated),{recursive:true});fs.writeFileSync(generated,injected);
  compiled.set(source,new vm.Script(injected,{filename:generated}));
 }
 return compiled.get(source);
}
function compiledChunk(file,name){
 const source=require('./instrument.cjs').instrument(fs.readFileSync(file,'utf8'),file);
 if(!compiledChunks.has(source)){
  const generated=testAssets.resultPath('instrumented/'+name);
  fs.mkdirSync(path.dirname(generated),{recursive:true});fs.writeFileSync(generated,source);
  compiledChunks.set(source,new vm.Script(source,{filename:generated}));
 }
 return compiledChunks.get(source);
}
function compiledCustomize(){return compiledChunk(customizeAsset,'customize.js');}
function compiledDetails(){return compiledChunk(detailsAsset,'details.js');}
function compiledRepairs(){return compiledChunk(repairsAsset,'repairs.js');}
function compiledBrowse(){return compiledChunk(browseAsset,'browse.js');}
function compiledServices(){return compiledChunk(servicesAsset,'services.js');}
function compiledPreview(){return compiledChunk(previewAsset,'preview.js');}
function compiledSidebar(){return compiledChunk(sidebarAsset,'sidebar.js');}
async function runtime(t,{home=false,config={},response,beforeRun,clock=true,intervalClock=false,initialUser='viewer',autoIntersect=true,preloadChunks=true}={}){
 const profiles=new Map(),requests=[],frames=[],intervals=[],intervalSchedules=new Map(),timers=new Map(),media=new Map();let uid=initialUser,now=Date.parse('2026-10-24T12:00:00Z'),timerId=0;
 const movies=Array.from({length:60},(_,i)=>({Id:'movie'+i,Name:'Movie '+i,SortName:'Movie '+String(i).padStart(2,'0'),Type:'Movie',MediaType:'Video',ServerId:'server',ProductionYear:1995,CommunityRating:8.5,PremiereDate:'2026-01-01',DateCreated:new Date().toISOString(),RunTimeTicks:60000000000,Genres:['Drama','Horror'],ImageTags:{Primary:'poster',Thumb:'thumb',Logo:'logo'},BackdropImageTags:['backdrop'],UserData:{Played:!!(i%2),IsFavorite:!!(i%3)}}));
 const series=Array.from({length:12},(_,i)=>({...movies[i],Id:'show'+i,Type:'Series',Name:'Show '+i,Studios:[{Name:i%2?'Netflix':'Unlisted Network'}],ChildCount:3,Status:'Continuing'}));
 const episode={...movies[0],Id:'episode',Type:'Episode',SeriesId:'show0',SeriesName:'Show 0',ParentIndexNumber:1,IndexNumber:1,UserData:{PlaybackPositionTicks:600000000}};
 const items=[...movies,...series,episode];
 const native=fs.readFileSync(path.join(__dirname,'fixtures/jellyfin/details.html'),'utf8').replace(/\$\{(.*?)\}/g,'$1');
 const html='<!doctype html><html class="layout-desktop"><head><link id="velvetfin-theme" href="theme.css"><script id="velvetfin-config" type="application/json">'+JSON.stringify({home,theme:true,...config})+'</script></head><body><header class="skinHeader"><button class="headerUserButton">User</button></header>'+(home?'<div id="indexPage" class="page"><div id="homeTab"></div></div>':native)+'</body></html>';
 const dom=new JSDOM(html,{url:'https://jellyfin.test/web/index.html#/home',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,observers=[];const NativeMutationObserver=w.MutationObserver;w.MutationObserver=class extends NativeMutationObserver{constructor(fn){super(fn);observers.push(this);}};w.console={...console,warn(){},debug(){}};
 w.matchMedia=query=>{if(!media.has(query)){const listeners=new Set();media.set(query,{listeners,matches:query.includes('pointer: fine'),addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn),set(value){this.matches=value;for(const fn of [...listeners])fn({matches:value});}});}return media.get(query);};
 w.requestAnimationFrame=fn=>{frames.push(fn);return frames.length;};w.cancelAnimationFrame=()=>{};
 w.setInterval=(fn,delay=0,...args)=>{const id=++timerId,period=Math.max(1,Number(delay)||0),record={at:now+period,delay:period,ticks:0,fn:null};record.fn=()=>{record.ticks++;fn(...args);};intervals.push(record.fn);intervalSchedules.set(id,record);return id;};w.clearInterval=id=>intervalSchedules.delete(id);
 if(clock){const RealDate=w.Date,clockStart=now;w.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};w.performance.now=()=>now-clockStart;w.setTimeout=(fn,delay=0,...args)=>{const id=++timerId;timers.set(id,{at:now+delay,fn:()=>fn(...args)});return id;};w.clearTimeout=id=>timers.delete(id);}
 // Most ownership tests deliberately tick the account monitor separately from
 // timeout/backoff work. Cadence tests opt in to advancing both timer kinds.
 const advance=async(ms)=>{const end=now+ms;let steps=0;while(true){const pending=[...[...timers].map(([id,task])=>({id,task,repeating:false})),...(intervalClock?[...intervalSchedules].map(([id,task])=>({id,task,repeating:true})):[])];const next=pending.filter(({task})=>task.at<=end).sort((a,b)=>a.task.at-b.task.at||a.id-b.id)[0];if(!next)break;if(++steps>10000)throw Error('timer loop');now=next.task.at;if(next.repeating)next.task.at+=next.task.delay;else timers.delete(next.id);next.task.fn();await Promise.resolve();}now=end;};
 Object.defineProperty(w.HTMLElement.prototype,'offsetParent',{configurable:true,get(){return this.isConnected&&!this.closest('.hide,[hidden]')?this.parentElement:null;}});
 // jsdom has no layout. The browser matrix separately validates the real rects/visibility.
 w.HTMLElement.prototype.getClientRects=function(){if(!this.isConnected)return [];for(let node=this;node;node=node.parentElement){if(node.hidden||node.classList.contains('hide')||w.getComputedStyle(node).display==='none')return [];}return [this.getBoundingClientRect()];};
 w.scrollTo=()=>{};w.HTMLElement.prototype.scrollTo=function(options){this.scrollLeft=options.left||0;};
 w.HTMLElement.prototype.scrollBy=function(options){this.scrollLeft=Math.max(0,this.scrollLeft+(options.left||0));};
 // Native observers deliver asynchronously, after insertion or abandonment.
 w.IntersectionObserver=class{constructor(fn){this.fn=fn;this.nodes=new Set();}observe(node){this.nodes.add(node);if(autoIntersect)w.queueMicrotask(()=>{if(this.nodes.has(node))this.fn([{target:node,isIntersecting:node.isConnected&&!node.closest('.hide,[hidden]')}],this);});}unobserve(node){this.nodes.delete(node);}disconnect(){this.nodes.clear();}};
 const client={serverId:()=> 'server',getCurrentUserId:()=>uid,
  getUrl:(p,params)=>{const u=new URL(p,'https://jellyfin.test/');for(const [k,v]of Object.entries(params||{}))u.searchParams.set(k,v);return u.href;},
  getItem:async(_,id)=>items.find(i=>i.Id===id)||null,
  getJSON:async url=>{
    const u=new URL(url);const route=u.pathname.slice(1);requests.push({route,query:Object.fromEntries(u.searchParams)});
    if(response){const custom=await response(route,u.searchParams);if(custom!==undefined)return custom;}
    if(route==='DisplayPreferences/velvetfin')return {CustomPrefs:profiles.get(u.searchParams.get('userId'))||{}};
    if(route==='DisplayPreferences/marquee')return {CustomPrefs:{}};
    if(route==='Velvetfin/Settings')return {defaultHidden:[]};
    if(route==='Velvetfin/ServiceLogos')return {};
    if(route==='UserViews')return {Items:[{Id:'movies',Name:'Movies',CollectionType:'movies'},{Id:'shows',Name:'Shows',CollectionType:'tvshows'}]};
    if(route==='Genres')return {Items:[{Id:'genre-drama',Name:'Drama'},{Id:'genre-horror',Name:'Horror'}]};
    if(route==='UserItems/Resume')return {Items:[episode]};if(route==='Shows/NextUp')return {Items:[episode]};
    let list=route.includes('/Similar')?movies:items;
    if(u.searchParams.has('Ids'))list=list.filter(i=>u.searchParams.get('Ids').split(',').includes(i.Id));
    if(u.searchParams.has('IncludeItemTypes'))list=list.filter(i=>u.searchParams.get('IncludeItemTypes').split(',').includes(i.Type));
    if(u.searchParams.has('ParentId'))list=list.filter(i=>u.searchParams.get('ParentId')==='shows'?i.Type==='Series':i.Type==='Movie');
    const start=Number(u.searchParams.get('StartIndex')||0),limit=Number(u.searchParams.get('Limit')||24);
    return {Items:list.slice(start,start+limit),TotalRecordCount:list.length};
  },ajax:async options=>{requests.push({route:'save',options});if(options.url.includes('DisplayPreferences/velvetfin'))profiles.set(new URL(options.url).searchParams.get('userId'),JSON.parse(options.data).CustomPrefs);return {};},markPlayed:async()=>({}),markUnplayed:async()=>({})};
 w.ApiClient=client;
 if(beforeRun)beforeRun(w,client,items);
 if(preloadChunks){compiledCustomize().runInContext(dom.getInternalVMContext());compiledDetails().runInContext(dom.getInternalVMContext());compiledRepairs().runInContext(dom.getInternalVMContext());compiledBrowse().runInContext(dom.getInternalVMContext());compiledServices().runInContext(dom.getInternalVMContext());compiledPreview().runInContext(dom.getInternalVMContext());compiledSidebar().runInContext(dom.getInternalVMContext());}
 compiledRuntime().runInContext(dom.getInternalVMContext());
 require('./instrument.cjs').collect(w);
 const flush=async()=>{for(let i=0;i<16;i++){if(clock)await advance(0);while(frames.length){const batch=frames.splice(0);batch.forEach(fn=>fn());}await new Promise(resolve=>setImmediate(resolve));}};
 t.after(()=>{w.testAccess?.Pop.cancel();w.testAccess?.Pop.close(true);timers.clear();intervalSchedules.clear();for(const observer of observers)observer.disconnect();dom.window.close();});
 await flush();
 return {w,context:dom.getInternalVMContext(),document:w.document,client,requests,observers,movies,series,episode,items,...w.testAccess,createResetReopen:w.testAccess?.Customize?._createResetReopen,flush,intervals,intervalSchedules,advance,timers,media,setUser(value){uid=value;}};
}
module.exports={runtime,buildFullRuntime};

