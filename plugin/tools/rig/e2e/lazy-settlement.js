/* Native viewport entry and bounded, actor-scoped lazy-row settlement. */
'use strict';
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const samePrefs=(a,b)=>{const left=Object.keys(a).sort(),right=Object.keys(b).sort();return left.length===right.length&&left.every((key,i)=>key===right[i]&&a[key]===b[key]);};
const allowed=key=>typeof key==='string'&&(['continue','recent','latestMovies','latestShows','services','because','mylist','rewatch','gems','decades','genres','libraries'].includes(key)||(key.startsWith('genre:')&&key.length>6)||/^decade:\d{4}$/.test(key));
async function settle(page,{userId,readPrefs,expectedPrefs,trace=[],phase='home',timeout=30000}={}){
 const raw=page.raw,selector='#indexPage:not(.hide) .mqh-root',deadline=Date.now()+timeout;
 const remaining=()=>{const ms=deadline-Date.now();assert(ms>0,phase+': lazy settlement deadline exceeded');return ms;};
 const event=(action,detail={})=>trace.push({at:Date.now(),phase,action,selector,...detail});
 const expected=Object.assign({},expectedPrefs?.CustomPrefs||{});
 const checkPrefs=async()=>{if(readPrefs){const actual=await readPrefs(),actualPrefs=actual.CustomPrefs||{};if(!samePrefs(actualPrefs,expected)){event('preference-mismatch',{expectedPrefs:expected,actualPrefs});throw Error(phase+': saved preferences changed during lazy settlement');}}};
 let root,rows;
 try{
  assert(await raw.locator('.mqh-root').count()===1&&await raw.locator(selector).count()===1,phase+': stale or duplicate home root');
  root=await raw.locator(selector).elementHandle({timeout:remaining()});
  const origin=await root.evaluate(node=>({url:location.href,timeOrigin:performance.timeOrigin,userId:window.ApiClient?.getCurrentUserId?.()||null,root:node.isConnected&&node===document.querySelector('#indexPage:not(.hide) .mqh-root')}));
  assert(origin.root&&(!userId||String(origin.userId).replace(/-/g,'').toLowerCase()===String(userId).replace(/-/g,'').toLowerCase()),phase+': initial home actor/container mismatch');
  event('capture',{origin});
  // Home attaches its root before asynchronous rendering creates the rows. Keep
  // the original identity and deadline while waiting for that first container.
  while(!rows){
   remaining();
   const state=await root.evaluate(node=>({url:location.href,timeOrigin:performance.timeOrigin,userId:window.ApiClient?.getCurrentUserId?.()||null,rootCount:document.querySelectorAll('.mqh-root').length,activeCount:document.querySelectorAll('#indexPage:not(.hide) .mqh-root').length,root:node.isConnected&&node===document.querySelector('#indexPage:not(.hide) .mqh-root'),rowsCount:node.querySelectorAll(':scope > .mqh-rows').length}));
   assert(state.rootCount===1&&state.activeCount===1&&state.root&&state.url===origin.url&&state.timeOrigin===origin.timeOrigin&&state.userId===origin.userId,phase+': home document/root/rows/actor changed during lazy settlement: '+JSON.stringify(state));
   assert(state.rowsCount<=1,phase+': home rows container missing or ambiguous');
   await checkPrefs();
   if(state.rowsCount===1){rows=await root.$(':scope > .mqh-rows');if(rows)break;}
   await raw.waitForTimeout(Math.min(75,remaining()));
  }
  let generation=0;
  const check=async()=>{
   while(true){
    remaining();
    const state=await root.evaluate((node,arg)=>({url:location.href,timeOrigin:performance.timeOrigin,userId:window.ApiClient?.getCurrentUserId?.()||null,rootCount:document.querySelectorAll('.mqh-root').length,activeCount:document.querySelectorAll('#indexPage:not(.hide) .mqh-root').length,root:node.isConnected&&node===document.querySelector('#indexPage:not(.hide) .mqh-root'),rows:arg.isConnected&&arg===node.querySelector(':scope > .mqh-rows'),rowsCount:node.querySelectorAll(':scope > .mqh-rows').length,retainedRowsConnected:arg.isConnected,childClasses:Array.from(node.children,child=>child.className),refresh:!!node.querySelector(':scope > .mqh-refresh'),refreshOnly:node.children.length===1&&node.firstElementChild.matches('.mqh-refresh'),refreshVisible:Array.from(node.querySelectorAll(':scope > .mqh-refresh')).some(marker=>{const rect=marker.getBoundingClientRect(),style=getComputedStyle(marker);return rect.width>0&&rect.height>0&&style.display!=='none'&&style.visibility!=='hidden';}),currentErrors:node.querySelectorAll('.mqh-load-error').length,browsing:node.classList.contains('is-browsing'),skeletons:arg.querySelectorAll('.mqh-skel').length,errors:arg.querySelectorAll('.mqh-load-error').length}),rows);
    assert(state.rootCount===1&&state.activeCount===1&&state.root&&state.url===origin.url&&state.timeOrigin===origin.timeOrigin&&state.userId===origin.userId,phase+': home document/root/rows/actor changed during lazy settlement: '+JSON.stringify(state));
    // Visibility invalidation intentionally replaces all media with this status
    // until the same actor's render completes. Never renew the original deadline.
    if(state.rowsCount===0&&state.refreshOnly&&state.refreshVisible){
     assert(!state.currentErrors,phase+': home row load error');
     await checkPrefs();await raw.waitForTimeout(Math.min(75,remaining()));continue;
    }
    assert(state.rowsCount===1,phase+': home rows container missing or ambiguous: '+JSON.stringify(state));
    if(state.rows){assert(!state.errors,phase+': home row load error');return state;}
    const replacement=await root.$(':scope > .mqh-rows');assert(replacement,phase+': home rows container missing or ambiguous: '+JSON.stringify(state));
    const previous=rows;rows=replacement;await previous.dispose();
    await checkPrefs();event('rows-replaced',{generation:++generation});
    // Revalidate the retained root and new handle before inspecting the new generation.
    const current=await check();return Object.assign(current,{replaced:true});
   }
  };
  let quiet=0;
  while(true){
   remaining();const state=await check();if(state.replaced)quiet=0;
   if(!state.skeletons){await checkPrefs();await raw.waitForTimeout(Math.min(150,remaining()));const after=await check();if(after.replaced||after.skeletons){quiet=0;continue;}if(++quiet>=2){event('settled',{quietSamples:quiet});return {origin,trace};}continue;}
   quiet=0;const operation=await rows.evaluateHandle(container=>{const node=container.querySelector('.mqh-skel');if(!node)return null;const key=node.getAttribute('data-row'),before=node.getBoundingClientRect();node.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});const rect=node.getBoundingClientRect();return{node,connected:node.isConnected,key,before:{top:before.top,bottom:before.bottom},after:{top:rect.top,bottom:rect.bottom,width:rect.width,height:rect.height},viewport:{width:innerWidth,height:innerHeight},entered:rect.width>0&&rect.height>0&&rect.bottom>0&&rect.top<innerHeight&&rect.right>0&&rect.left<innerWidth};});
   const info=await operation.evaluate(value=>value?Object.fromEntries(Object.entries(value).filter(([key])=>key!=='node')):null);if(!info){await operation.dispose();await check();event('rescan',{reason:'no placeholder at atomic selection'});continue;}
   const property=await operation.getProperty('node'),target=property.asElement();assert(target,phase+': native scroll target was not an element');
   try{
    // Selection and native scroll happened atomically in the browser. The retained
    // handle proves that same placeholder resolves in the unchanged context.
    const entered=info;
    if((await check()).replaced){quiet=0;event('rescan',{reason:'rows replaced during placeholder selection'});continue;}
    assert(entered.connected&&allowed(entered.key)&&entered.entered,phase+': target did not enter viewport or has unknown key: '+JSON.stringify(entered));event('native-scroll',{generation,...entered});
    while(true){remaining();const state=await check();await checkPrefs();if(state.replaced){quiet=0;break;}const connected=await target.evaluate(node=>node.isConnected);if(!connected){if((await check()).replaced){quiet=0;break;}const replacement=await rows.evaluate((container,key)=>Array.from(container.querySelectorAll('.mqh-row[data-row]')).filter(row=>row.getAttribute('data-row')===key||(key==='genres'&&row.getAttribute('data-row')?.startsWith('genre:'))).map(row=>({key:row.getAttribute('data-row'),skeleton:row.classList.contains('mqh-skel')})),entered.key);if((await check()).replaced){quiet=0;break;}event('placeholder-resolved',{key:entered.key,replacement});break;}await raw.waitForTimeout(Math.min(75,remaining()));}
    await checkPrefs();
   }finally{await target.dispose();await operation.dispose();}
  }
 }catch(error){event('failure',{message:String(error.message||error),stack:String(error.stack||error)});throw error;}
 finally{if(rows)await rows.dispose();if(root)await root.dispose();}
}
module.exports={settle,samePrefs};
