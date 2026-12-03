const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const feed=(f,key)=>f.document.querySelector('.mqx-scrim:not(.is-leaving) [data-feed="'+key+'"] [role="switch"]');
const done=f=>f.document.querySelector('.mqx-scrim:not(.is-leaving) .mqx-done').click();
const reset=f=>f.document.querySelector('.mqx-scrim:not(.is-leaving) [aria-label="Reset feeds to defaults"]').click();
test('renamed library feeds agree across home, See all and Customize; descriptions stay within Feeds',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();await f.flush();
 for(const [key,title] of [['latestMovies','Newly Added Movies'],['latestShows','Newly Added Episodes']]){
  assert.equal(f.BROWSE.resolve(key).title,title);assert(f.Home.root.querySelector('[data-row="'+key+'"]').textContent.includes(title));assert.equal(feed(f,key).getAttribute('aria-label'),title);
 }
 const body=f.document.querySelector('#mqx-sec-feeds');assert(body.hidden);assert.equal(body.querySelectorAll('[role="switch"]').length,12);
 assert(!f.document.querySelector('#mqx-sec-home [aria-label="Feeds"]'));assert(!f.document.querySelector('[aria-label="Rows"]'));
 for(const sw of body.querySelectorAll('[role="switch"]')){const hint=f.document.getElementById(sw.getAttribute('aria-describedby'));assert(hint&&body.contains(hint));assert(hint.textContent.length<40);assert.equal(hint.children.length,0);}
 assert(body.textContent.includes('Movies and episodes released this year.'));assert.equal(f.document.querySelector('[aria-controls="mqx-sec-feeds"] .mqx-sec-summary').textContent,'12 of 12 shown');
});
test('Customize switch hints remain unique and linked after reopening even with repeated randomness',async t=>{
 const f=await runtime(t,{home:true,config:{userHomeOptOut:true},beforeRun(w){w.Math.random=()=>0.5;}});
 const hints=[['Velvetfin home','Off uses the standard Jellyfin home.'],['Motion','Rotate featured titles and slowly zoom the artwork.']];
 let priorIds=[];
 for(let opening=0;opening<2;opening++){
  await f.Customize.show();await f.flush();
  const panel=f.document.querySelector('.mqx-scrim:not(.is-leaving) .mqx-panel');
  const ids=hints.map(([title])=>panel.querySelector('[aria-label="'+title+'"]').getAttribute('aria-describedby'));
  assert(ids.every(Boolean),'each switch links to a hint');
  assert.equal(new Set(ids).size,hints.length,'separate controls must not share a hint ID');
  assert(ids.every(id=>!priorIds.includes(id)),'a newly mounted panel does not reuse retired hint IDs');
  hints.forEach(([title,description],index)=>{
   const hint=f.document.getElementById(ids[index]);
   assert(hint&&panel.contains(hint),title+' hint belongs to the active panel');
   assert.equal(hint.textContent,description,title);
  });
  priorIds=ids;f.Customize.dismiss();await f.flush();
 }
});
test('feed choices save, survive reopening and stay isolated between accounts and device reloads',async t=>{
 const profiles=new Map(),saves=[];
 const f=await runtime(t,{home:true,response:(route,p)=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:profiles.get(p.get('userId'))||{}}:undefined,beforeRun(w,client){client.ajax=async options=>{const uid=new URL(options.url).searchParams.get('userId');const data=JSON.parse(options.data);saves.push(uid);profiles.set(uid,data.CustomPrefs);};}});
 await f.Customize.show();feed(f,'latestMovies').click();done(f);await f.flush();assert(!f.Prefs.rowsOn().includes('latestMovies'));assert(!f.Home.root.querySelector('[data-row="latestMovies"]'));assert.equal(profiles.get('viewer').rowsOff,'latestMovies');
 await f.Customize.show();assert.equal(feed(f,'latestMovies').getAttribute('aria-checked'),'false');done(f);await f.flush();
 f.setUser('other');for(const tick of f.intervals)tick();await f.flush();await f.Customize.show();assert.equal(feed(f,'latestMovies').getAttribute('aria-checked'),'true');feed(f,'gems').click();done(f);await f.flush();assert.equal(profiles.get('other').rowsOff,'gems');assert.equal(profiles.get('viewer').rowsOff,'latestMovies');
 f.setUser('viewer');for(const tick of f.intervals)tick();await f.flush();f.Prefs.loadedFor=null;f.Prefs.values=null;await f.Prefs.load();assert.equal(f.Prefs.rowsOn().includes('latestMovies'),false);assert.equal(f.Prefs.rowsOn().includes('gems'),true);assert.deepEqual(saves,['viewer','other']);
 const device=await runtime(t,{home:true,response:(route,p)=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:profiles.get(p.get('userId'))||{}}:undefined});assert(!device.Prefs.rowsOn().includes('latestMovies'));assert(device.Prefs.rowsOn().includes('gems'));
});
// proves: VF-0306
test('feed-only reset follows dashboard defaults/order without changing libraries, look or other settings',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['gems','services','latestMovies'],serviceStyle:'tiles'}});
 f.Prefs.values={...f.Prefs.blank(),rowsOff:['latestMovies','gems','obsolete'],libsHidden:['movies'],look:{accent:'#123456'},motion:'off',services:'off'};await f.Prefs.save();const before=JSON.stringify({libsHidden:f.Prefs.values.libsHidden,look:f.Prefs.values.look,motion:'off'});
 await f.Customize.show();assert.deepEqual([...f.document.querySelectorAll('[data-feed]')].map(n=>n.dataset.feed),['gems','services','latestMovies']);assert(!feed(f,'latestShows'));assert.equal(feed(f,'services').getAttribute('aria-checked'),'false');
 reset(f);assert([...f.document.querySelectorAll('#mqx-sec-feeds [role="switch"]')].every(n=>n.getAttribute('aria-checked')==='true'));assert.equal(f.document.querySelector('#mqx-sec-feeds [data-style="tiles"]').getAttribute('aria-checked'),'true');done(f);await f.flush();
 assert.equal(JSON.stringify(f.Prefs.values.rowsOff),'[]');assert.equal(f.Prefs.values.services,null);assert.equal(JSON.stringify({libsHidden:f.Prefs.values.libsHidden,look:f.Prefs.values.look,motion:f.Prefs.values.motion}),before);assert.equal(JSON.stringify(f.Prefs.rowsOn()),JSON.stringify(['gems','services','latestMovies']));
});
// proves: VF-0307
for(const defaultStyle of ['tiles','bar','off',null])test('streaming feed has one Off control and restores its layout defaults: '+defaultStyle,async t=>{
 const f=await runtime(t,{home:true,config:{serviceStyle:defaultStyle}});f.Prefs.values.services='off';await f.Prefs.save();await f.Customize.show();await f.flush();
 const group=f.document.querySelector('[aria-label="Service layout"]'),layout=group.closest('.mqx-feed-layout');assert.equal(group.children.length,3);assert(layout.hidden);assert.equal(feed(f,'services').getAttribute('aria-checked'),'false');
 feed(f,'services').click();assert(!layout.hidden);assert.equal(group.querySelector('[aria-checked="true"]').textContent,defaultStyle==='bar'?'Bar':'Tiles');group.querySelector('[data-style="rows"]').click();feed(f,'services').click();assert(layout.hidden);feed(f,'services').click();assert.equal(group.querySelector('[aria-checked="true"]').textContent,'Rows');
 reset(f);assert.equal(layout.hidden,defaultStyle==='off');assert.equal(feed(f,'services').getAttribute('aria-checked'),String(defaultStyle!=='off'));done(f);await f.flush();assert.equal(f.Prefs.values.services,null);
});
// proves: VF-0308
test('all feeds can be hidden and restored without disabling home or removing Customize',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();for(const sw of f.document.querySelectorAll('#mqx-sec-feeds [role="switch"]'))sw.click();assert(f.document.querySelector('[aria-controls="mqx-sec-feeds"]').textContent.includes('0 of 12 shown'));done(f);await f.flush();assert.equal(f.Prefs.rowsOn().length,0);assert(f.Prefs.homeOn());assert(f.document.querySelector('.mqx-hbtn'));assert(!f.Home.root.querySelector('.mqh-row'));
 await f.Customize.show();reset(f);done(f);await f.flush();assert.equal(f.Prefs.rowsOn().length,12);assert(f.Home.root.querySelector('.mqh-row'));
});
test('empty/default-disabled configurations do not add feeds and theme-only installs omit Feeds',async t=>{
 const f=await runtime(t,{home:true,config:{rows:[]}});await f.Customize.show();reset(f);done(f);await f.flush();assert.equal(f.Prefs.rowsOn().length,0);
 const g=await runtime(t,{config:{home:false}});await g.Customize.show();assert(!g.document.querySelector('#mqx-sec-feeds'));done(g);
});
test('switching accounts while Customize loads or is open cannot save the previous account choices',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();feed(f,'latestMovies').click();f.setUser('other');done(f);await f.flush();assert(!f.requests.some(r=>r.route==='save'));assert(!f.Prefs.values.rowsOff.includes('latestMovies'));
 const g=await runtime(t);let release;g.Visibility.feedViews=()=>new Promise(r=>release=r);const showing=g.Customize.show();await g.flush();g.setUser('other');release([]);await showing;assert(!g.Customize.open);assert(!g.document.querySelector('.mqx-panel'));
 const h=await runtime(t,{initialUser:null});await h.Customize.show();assert(!h.Customize.open);assert(!h.document.querySelector('.mqx-panel'));
});
