const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};

test('failed preference loads remain unconfirmed; Customize cannot overwrite the server and next load retries',async t=>{
 let reads=0,offline=true;
 const f=await runtime(t,{response:route=>{if(route==='DisplayPreferences/velvetfin'){reads++;if(offline)throw Error('offline');return {CustomPrefs:{rowsOff:'gems'}};}}});
 await f.Customize.show();assert(f.Prefs.unconfirmed);assert.equal(f.Prefs.loadedFor,null);
 f.document.querySelector('[aria-label="Velvetfin look"]').click();f.document.querySelector('.mqx-done').click();await f.flush();
 assert(!f.requests.some(r=>r.route==='save'));const before=reads;await f.Prefs.load();assert(reads>before);assert(f.Prefs.unconfirmed);
 offline=false;await f.Prefs.load();assert.equal(f.Prefs.loadedFor,'viewer');assert(!f.Prefs.unconfirmed);assert.deepEqual([...f.Prefs.values.rowsOff],['gems']);
});

test('Customize fetches on opening and merges only changed keys with another device latest choices',async t=>{
 let profile={rowsOff:'gems',theme:'on',look:''};
 const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{...profile}}:undefined});
 await f.Prefs.load();profile.rowsOff='latestMovies';await f.Customize.show();assert.deepEqual([...f.Prefs.values.rowsOff],['latestMovies']);
 profile.rowsOff='latestShows';const color=f.document.querySelector('input[type="color"]');color.value='#123456';color.dispatchEvent(new f.w.Event('input'));
 f.document.querySelector('.mqx-done').click();await f.flush();const saved=JSON.parse(f.requests.filter(r=>r.route==='save').at(-1).options.data).CustomPrefs;
 assert.equal(saved.rowsOff,'latestShows');assert.equal(JSON.parse(saved.look).accent,'#123456');assert.deepEqual([...f.Prefs.values.rowsOff],['latestShows']);
});

test('private default exclusions are unknown after failure and retry successfully before feeds query titles',async t=>{
 let offline=true;
 const f=await runtime(t,{response:route=>{if(route==='Velvetfin/Settings'){if(offline)throw Error('offline');return {defaultHidden:['movies']};}}});
 await f.PrivateSettings.load();assert.equal(f.PrivateSettings.loadedFor,null);assert.equal(f.PrivateSettings.defaultHidden,null);
 await assert.rejects(f.Data.items({IncludeItemTypes:'Movie',Limit:5}),e=>e.name==='VisibilityUnknownError');assert(!f.requests.some(r=>r.route==='Items'));
 offline=false;await f.advance(30000);await f.flush();await f.Data.items({IncludeItemTypes:'Movie',Limit:5});assert.equal(f.PrivateSettings.loadedFor,'viewer');assert.deepEqual([...f.PrivateSettings.defaultHidden],['movies']);
 assert(!f.requests.some(r=>r.route==='Items'&&!r.query.ParentId));
});


test('an unavailable library list fails closed and does not rescan on every row',async t=>{
 let calls=0;const f=await runtime(t,{response:route=>{if(route==='UserViews'){calls++;throw Error('offline');}}});
 f.Prefs.values={...f.Prefs.blank(),libsHidden:['secret']};
 for(let i=0;i<4;i++)await assert.rejects(f.Data.items({IncludeItemTypes:'Movie'}),e=>e.name==='VisibilityUnknownError');
 assert.equal(calls,1);await assert.rejects(f.Data.page({},0,10),e=>e.name==='VisibilityUnknownError');assert(!f.requests.some(r=>r.route==='Items'));
});

test('account switch removes home, feed, item cache and open account dialogs synchronously',async t=>{
 const f=await runtime(t,{home:true});f.Browse.open('latestMovies');await f.flush();await f.Customize.show();assert(f.Items.size);assert(f.Browse.node);
 f.setUser('other');for(const tick of f.intervals)tick();assert.equal(f.document.querySelectorAll('.mqh-root').length,0);assert.equal(f.Browse.node,null);assert.equal(f.Items.size,0);assert(!f.Customize.open);assert(!f.document.querySelector('.mqx-scrim'));assert.equal(f.Details.modal,null);await f.flush();
});

test('late service groups and home preference reads cannot revive a previous account or hidden page',async t=>{
 const f=await runtime(t,{home:true}),groups=gate();f.Home.cache.rows.services=null;f.Services.groups=()=>groups.promise;
 const pending=f.BROWSE.resolve('service:netflix').source.window();f.setUser('other');groups.resolve([{key:'netflix',shows:[{Id:'old'}]}]);assert.deepEqual([...await pending],[]);assert.equal(f.Home.cache.rows.services,null);
 const g=await runtime(t,{home:true}),prefs=gate(),page=g.document.getElementById('indexPage');g.Prefs.load=()=>prefs.promise;
 const show=g.Home.show(page);g.Home.hide();page.classList.add('hide');prefs.resolve();await show;assert(!g.document.documentElement.classList.contains('mqh-home'));
});

test('malformed cached/config values and prototype background names retain usable defaults',async t=>{
 const f=await runtime(t,{config:{rows:'x',look:'x'},response:route=>{if(route.startsWith('DisplayPreferences/'))throw Error('offline');},beforeRun(w){w.localStorage.setItem('velvetfin:prefs:server:server:viewer',JSON.stringify({version:1,serverId:'server',userId:'viewer',values:{rowsOff:'oops',libsHidden:null,services:'bad',look:[]}}));}});
 await f.Prefs.load();assert.equal(f.CFG.rows.length,12);assert.equal(f.CFG.look.accent,'#e50914');assert.deepEqual([...f.Prefs.values.rowsOff],[]);assert.equal(f.Prefs.values.libsHidden,null);assert.equal(f.Prefs.values.services,null);assert.equal(f.Prefs.values.look,null);
 assert.equal(f.Look.tokens({background:'__proto__'} )['--mq-bg-rgb'],f.Look.tokens({background:'graphite'})['--mq-bg-rgb']);
 f.Prefs.load=async()=>{throw Error('unexpected')};await assert.rejects(f.Customize.show(),/unexpected/);assert(!f.Customize.open);
});

// proves: VF-0028, VF-0341
test('current storage keys retain their values without copying old keys',async t=>{
 const f=await runtime(t);for(const prefix of ['prefs','look','theme','section','browse']){const key=prefix+':test';f.w.localStorage.setItem('marquee:'+key,'old');assert.equal(f.storageGet('velvetfin:'+key),null);assert.equal(f.w.localStorage.getItem('marquee:'+key),'old');f.w.localStorage.setItem('velvetfin:'+key,'new');assert.equal(f.storageGet('velvetfin:'+key),'new');}
 f.w.sessionStorage.setItem('marquee:browse:recent','old');assert.equal(f.sessionGet('velvetfin:browse:recent'),null);assert.equal(f.w.sessionStorage.getItem('marquee:browse:recent'),'old');
});

test('M-3 local and session storage keep the same key isolated through writes and deletion',async t=>{
 const f=await runtime(t),key='velvetfin:test-storage';
 f.storageSet(key,'local');f.sessionSet(key,'session');
 assert.equal(f.storageGet(key),'local');assert.equal(f.sessionGet(key),'session');
 f.storageSet(key,null);
 assert.equal(f.storageGet(key),null);assert.equal(f.sessionGet(key),'session');
 f.storageSet(key,'local again');f.sessionSet(key,null);
 assert.equal(f.storageGet(key),'local again');assert.equal(f.sessionGet(key),null);
});

test('M-3 storage wrappers tolerate blocked access and failed storage operations',async t=>{
 const f=await runtime(t),key='velvetfin:test-storage';
 f.storageSet(key,'local');f.sessionSet(key,'session');
 for(const [area,get,set,otherGet,otherValue] of [
  ['localStorage',f.storageGet,f.storageSet,f.sessionGet,'session'],
  ['sessionStorage',f.sessionGet,f.sessionSet,f.storageGet,'local']
 ]){
  const descriptor=Object.getOwnPropertyDescriptor(f.w,area);
  const failure=()=>{throw Error('storage denied');};
  try{
   for(const replacement of [{get:failure},{value:{getItem:failure,setItem:failure,removeItem:failure}}]){
    Object.defineProperty(f.w,area,{...replacement,configurable:true});
    assert.equal(get(key),null);assert.doesNotThrow(()=>set(key,'new'));assert.doesNotThrow(()=>set(key,null));
    assert.equal(otherGet(key),otherValue,'an unavailable store must not affect the other store');
   }
  }finally{Object.defineProperty(f.w,area,descriptor);}
 }
 assert.equal(f.storageGet(key),'local');assert.equal(f.sessionGet(key),'session');
});

test('late preference responses never write into another account',async t=>{
 const f=await runtime(t),old=gate();f.Prefs.readRecord=async()=>old.promise;
 const pending=f.Prefs.fetch('viewer');f.setUser('other');old.resolve({CustomPrefs:{home:'off'}});await pending;
 const before=f.Prefs.values;await f.Prefs.fetch('viewer');assert.equal(f.Prefs.values,before);
 const g=await runtime(t),held=gate();g.client.getJSON=async()=>held.promise;
 const reading=g.Prefs.readRecord('viewer');await Promise.resolve();g.setUser('other');held.resolve({CustomPrefs:{home:'off'}});assert.equal(await reading,null);assert(!g.requests.some(r=>r.route==='save'));
});

test('saving with no prior state starts from confirmed defaults and rejects unknown keys',async t=>{
 const f=await runtime(t);f.Prefs.values=null;f.Prefs.readRecord=async()=>({CustomPrefs:{}});assert.equal(await f.Prefs.save(),true);assert.equal(f.Prefs.values.home,'on');
 assert.equal(await f.Prefs.save({unexpected:'discard'}),true);const data=JSON.parse(f.requests.filter(r=>r.route==='save').at(-1).options.data);assert(!Object.hasOwn(data.CustomPrefs,'unexpected'));
});

test('inaccessible hidden library ids are removed from unknown state after permissions are read',async t=>{
 const f=await runtime(t);f.Prefs.values={...f.Prefs.blank(),libsHidden:['not-accessible']};await f.Visibility.ready();assert.equal(f.Visibility.unknown.size,0);assert.equal(f.Visibility.index.size,0);
});


test('valid look configuration is merged while array values fall back without mutating defaults',async t=>{
 const f=await runtime(t,{config:{look:{accent:'#123456'}}});assert.equal(f.CFG.look.accent,'#123456');assert.equal(f.CFG.look.radius,14);
 const g=await runtime(t,{config:{look:[]}});assert.equal(g.CFG.look.accent,'#e50914');
});

test('double Done runs the close and save once',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();f.document.querySelector('[aria-label="Motion"]').click();const done=f.document.querySelector('.mqx-done');done.click();done.click();await f.flush();assert.equal(f.requests.filter(r=>r.route==='save').length,1);
});
