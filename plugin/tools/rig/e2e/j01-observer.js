/* Test-only document-start evidence. This observes DOM insertions and the first
 * animation frame with loaded, visible art; it does not instrument production. */
'use strict';
function install() {
 const proof=window.__vfJ01={schema:'j01-document-observer/v1',timeOrigin:performance.timeOrigin,insertions:[],firstHero:null,firstRow:null,limitations:['MutationObserver reports insertion records, not calls to a render function.','RAF samples loaded visible art immediately before a frame; it is not a compositor screenshot.']};
 const selectors={root:'.mqh-root',hero:'.mqh-hero'};
 const observer=new MutationObserver(records=>{const addedNodes=records.flatMap(record=>Array.from(record.addedNodes)).filter(node=>node.nodeType===1),direct=new Set(addedNodes);for(const added of addedNodes){for(const [kind,selector] of Object.entries(selectors)){const nodes=[];if(added.matches(selector))nodes.push(added);nodes.push(...Array.from(added.querySelectorAll(selector)).filter(node=>{for(let parent=node;parent&&parent!==added;parent=parent.parentElement)if(direct.has(parent))return false;return true;}));for(const node of nodes)proof.insertions.push({kind,at:performance.now(),className:node.className});}}});
 observer.observe(document,{childList:true,subtree:true});
 function sample(selector){
  for(const image of document.querySelectorAll(selector)){
   if(!image.complete||!image.naturalWidth||!image.naturalHeight)continue;
   const box=image.getBoundingClientRect();if(box.width<=0||box.height<=0||box.bottom<=0||box.right<=0||box.top>=innerHeight||box.left>=innerWidth)continue;
   let opacity=1,visible=true;for(let node=image;node&&node.nodeType===1;node=node.parentElement){const style=getComputedStyle(node);opacity*=Number(style.opacity);if(style.visibility!=='visible'||style.display==='none')visible=false;}
   if(!visible||opacity<0.999)continue;
   const style=getComputedStyle(document.documentElement),look={};for(const name of ['--mq-bg-rgb','--mq-accent-rgb','--mq-play-bg-rgb','--mq-radius','--mq-blur'])look[name]=style.getPropertyValue(name).trim();
   return {at:performance.now(),url:image.currentSrc||image.src,box:{x:box.x,y:box.y,width:box.width,height:box.height},opacity,look,userId:window.ApiClient?.getCurrentUserId?.()||null};
  }return null;
 }
 function frame(){if(!proof.firstHero)proof.firstHero=sample('.mqh-slide.is-active .mqh-slide-art img');if(!proof.firstRow)proof.firstRow=sample('.mqh-row .mqh-card[data-id] img');if(!proof.firstHero||!proof.firstRow)requestAnimationFrame(frame);}
 requestAnimationFrame(frame);
}
function expectedLook(prefs,settings){
 let look;try{look=JSON.parse(prefs?.CustomPrefs?.look||'null');}catch{throw Error('Server look preference is invalid JSON');}
 // The public Settings response supplies the administrator defaults.
 look=look||settings?.look||settings?.Look;
 if(!look)throw Error('Server did not provide a personal or default look oracle');
 const bg={graphite:'11 12 15',oled:'0 0 0',midnight:'8 12 24'};
 const accent=look.accent||look.Accent,background=look.background||look.Background;
 if(!/^#[0-9a-f]{6}$/i.test(accent||'')||!bg[background])throw Error('Unsupported server look oracle: '+JSON.stringify(look));
 const rgb=[1,3,5].map(i=>parseInt(accent.slice(i,i+2),16)).join(' '),play=look.play||look.Play;
 return {'--mq-bg-rgb':bg[background],'--mq-accent-rgb':rgb,'--mq-play-bg-rgb':play==='accent'?rgb:'245 245 247','--mq-radius':Number(look.radius??look.Radius)+'px','--mq-blur':Number(look.blur??look.Blur)+'px'};
}
function publicConfigFromHtml(html){
 const path=require('node:path'),root=process.env.VELVETFIN_WORKSPACE_ROOT||path.resolve(__dirname,'../../../..');
 const {JSDOM}=require(path.join(root,'tools/test-deps/node_modules/jsdom'));
 const {window}=new JSDOM(html);
 try{
  const nodes=window.document.querySelectorAll('[id="velvetfin-config"]');
  if(nodes.length!==1||!nodes[0].matches('script[type="application/json"]'))throw Error('Expected one inline Velvetfin config script');
  const config=JSON.parse(nodes[0].textContent);
  if(!config||typeof config!=='object'||Array.isArray(config))throw Error('Expected an inline Velvetfin config object');
  return config;
 }finally{window.close();}
}
async function oracle(base,creds){
 const crypto=require('node:crypto'),reads=[];
 async function read(route){
  const html=route==='/web/',url=new URL(route.replace(/^\/+/,''),base.endsWith('/')?base:base+'/');
  const response=await fetch(url,{redirect:'error',headers:{'X-Emby-Token':creds.AccessToken,'X-MediaBrowser-Token':creds.AccessToken,Authorization:`MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="velvetfin-rig", Version="1.0", Token="${creds.AccessToken}"`,Accept:html?'text/html':'application/json'}});
  const bytes=Buffer.from(await response.arrayBuffer());
  if(response.status!==200)throw Error('J01 oracle '+route+' HTTP '+response.status);
  const text=bytes.toString('utf8');
  reads.push({route,status:response.status,body:text,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
  return html?publicConfigFromHtml(text):JSON.parse(text);
 }
 const [me,prefs,config,settings]=await Promise.all([read('/Users/Me'),read(`/DisplayPreferences/velvetfin?userId=${creds.UserId}&client=velvetfin`),read('/web/'),read('/Velvetfin/Settings')]);
 if(String(me.Id).toLowerCase()!==String(creds.UserId).toLowerCase())throw Error('Server identity differs from browser actor');
 return {userId:me.Id,prefs,config,settings,look:expectedLook(prefs,config),reads};
}
function autoPoolApplicability(libraries,hiddenIds){
 if(!Array.isArray(libraries)||!Array.isArray(hiddenIds))throw Error('Complete library and hidden-ID oracle required');
 const normalize=x=>String(x||'').replace(/-/g,'').toLowerCase(),hidden=new Set(hiddenIds.filter(Boolean).map(normalize)),visible=libraries.filter(lib=>!hidden.has(normalize(lib.id)));
 const accepts=(lib,pool)=>{const ct=lib.collectionType;if(!ct||ct==='mixed'||ct==='homevideos')return true;if(ct==='movies')return pool!=='series';if(ct==='tvshows')return pool!=='movie';return false;};
 const all=['movie','series','rated'],eligible=Object.fromEntries(all.map(pool=>[pool,visible.filter(lib=>accepts(lib,pool)).map(lib=>lib.id)]));
 // With no hidden IDs Data.items issues the global query before consulting
 // view types. With hidden IDs it skips a pool only if no visible view fits.
 const required=all.filter(pool=>!hidden.size||eligible[pool].length),notApplicable=all.filter(pool=>!required.includes(pool));
 return {schema:'j01-auto-pool-applicability/v1',basis:hidden.size?'visible-library-types':'unfiltered-global-queries',required,notApplicable,eligible};
}
function heroRequests(requests,source,userId,applicability=null){
 const rows=requests.filter(request=>{
  if(request.method!=='GET')return false;const url=new URL(request.url),params=new URLSearchParams([...url.searchParams].map(([k,v])=>[k.toLowerCase(),v]));
  return /\/Items$/i.test(url.pathname)&&(/providerids/i.test(params.get('fields')||'')&&/backdrop/i.test(params.get('imagetypes')||'')||source==='collection'&&/boxset/i.test(params.get('includeitemtypes')||''));
 });
 const errors=[],seen=new Set();for(const request of rows){const url=new URL(request.url),p=new URLSearchParams([...url.searchParams].map(([k,v])=>[k.toLowerCase(),v]));const uid=p.get('userid');if(!uid||uid.toLowerCase()!==userId.toLowerCase())errors.push('hero source request has wrong or missing actor');const key=JSON.stringify([...p.entries()].sort((a,b)=>a[0].localeCompare(b[0])||a[1].localeCompare(b[1])));if(seen.has(key))errors.push('duplicate hero source query: '+url.pathname+'?'+url.searchParams);seen.add(key);}
 const match=request=>{const p=new URLSearchParams([...new URL(request.url).searchParams].map(([k,v])=>[k.toLowerCase(),v.toLowerCase()])),sort=(p.get('sortby')||'').split(',')[0].trim();switch(source){case 'latest':return sort==='datecreated'&&p.get('isplayed')==='false';case 'random':return sort==='random'&&p.get('mincommunityrating')==='6';case 'favorites':return p.get('isfavorite')==='true';case 'tag':return !!p.get('tags');case 'collection':return p.get('includeitemtypes')==='boxset';case 'auto':return sort==='datelastcontentadded';default:return false;}};
 if(source!=='auto'&&!rows.some(match))errors.push('configured '+source+' hero source query was not observed');
 if(source==='auto'){
  const signatures=rows.map(request=>{const p=new URLSearchParams([...new URL(request.url).searchParams].map(([k,v])=>[k.toLowerCase(),v.toLowerCase()]));return {sort:(p.get('sortby')||'').split(',')[0].trim(),types:p.get('includeitemtypes'),rating:p.get('mincommunityrating'),played:p.get('isplayed')};});
  const found={movie:signatures.some(x=>x.sort==='datecreated'&&x.types==='movie'&&x.played==='false'),series:signatures.some(x=>x.sort==='datelastcontentadded'&&x.types==='series'),rated:signatures.some(x=>x.sort==='random'&&x.types==='movie,series'&&x.rating==='7.2'&&x.played==='false')};
  const required=applicability?.required||['movie','series','rated'];for(const pool of required)if(!found[pool])errors.push('auto hero source missing applicable '+pool+' query pool');
 }
 return {source,requests:rows,errors,applicability,method:'Actual GET Items query parameters, including source discriminator and full normalized query multiplicity'};
}
async function phase(page,oracle,requests,applicability=null){
 await page.waitFor(()=>window.__vfJ01?.firstHero&&window.__vfJ01?.firstRow,{timeout:45000});
 const observation=await page.evaluate(()=>window.__vfJ01),errors=verify(observation,{expectedUserId:oracle.userId,look:oracle.look});
 const source=String(oracle.prefs.CustomPrefs?.hero||oracle.config.heroSource||'auto').toLowerCase(),queries=heroRequests(typeof requests==='function'?requests():requests,source,oracle.userId,applicability);errors.push(...queries.errors);
 return {observation,queries,errors};
}
function verify(proof,{expectedUserId,look,requireArt=true}){
 const errors=[];if(!proof||proof.schema!=='j01-document-observer/v1')return ['document-start J01 observer absent'];
 for(const kind of ['root','hero']){const n=proof.insertions.filter(x=>x.kind===kind).length;if(n!==1)errors.push(kind+' insertion count '+n+' (one observed insertion required)');}
 for(const key of ['firstHero','firstRow']){const paint=proof[key];if(!paint){if(requireArt)errors.push(key+' unavailable');continue;}if(!paint.userId||paint.userId.toLowerCase()!==expectedUserId.toLowerCase())errors.push(key+' actor differs');for(const [name,value]of Object.entries(look))if(paint.look[name]!==value)errors.push(key+' '+name+' expected '+value+' observed '+paint.look[name]);}
 return errors;
}
function verifyEmpty(server,ui){const errors=[];if(!server||server.visibleMedia!==0||!Array.isArray(server.visibleLibraryIds))errors.push('independent server-empty oracle is missing or nonempty');if(!ui?.root||!Array.isArray(ui.media)||ui.media.length||ui.hero||ui.errors)errors.push('empty UI does not match server oracle');return errors;}
module.exports={install,expectedLook,verify,oracle,heroRequests,phase,verifyEmpty,autoPoolApplicability,publicConfigFromHtml};
