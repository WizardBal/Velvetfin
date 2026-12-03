const { within } = require('../../tools/test_support.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return{promise,resolve,reject}};
for(const failure of ['load','save'])test('a rejected pending preference '+failure+' does not poison later saves',async t=>{
 const f=await runtime(t),held=gate();if(failure==='load')f.Prefs.loading={promise:held.promise};else f.Prefs.saving=held.promise;const saving=f.Prefs.save({motion:'off'});held.reject(Error('offline'));
 assert.equal(await saving,true,'save performs its own fresh read after the rejected predecessor');assert.equal(f.Prefs.pendingSaves,0);assert.equal(await f.Prefs.save({theme:'off'}),true,'subsequent save remains usable');
});
test('a queued save handles a load rejection while an earlier save is still pending',async t=>{
 const f=await runtime(t),earlier=gate(),load=gate();f.Prefs.saving=earlier.promise;f.Prefs.loading={promise:load.promise};const queued=f.Prefs.save({motion:'off'});load.reject(Error('offline'));await f.flush();earlier.resolve();assert.equal(await queued,true);assert.equal(await f.Prefs.save({theme:'off'}),true);
});
function changeActor(f,change){if(change==='user')f.setUser('other');else if(change==='client')f.w.ApiClient={...f.client};else f.client.serverId=()=> 'other-server'}
test('M-4 a shared personal preference read releases on sign-out before Jellyfin replies',async t=>{
 const f=await runtime(t),entered=gate(),held=gate();
 const getJSON=f.client.getJSON.bind(f.client);
 let reads=0,settled=false;
 f.client.getJSON=url=>{
  if(new URL(url).pathname!=='/DisplayPreferences/velvetfin')return getJSON(url);
  if(++reads===1){entered.resolve();return held.promise;}
  return {CustomPrefs:{hero:'latest'}};
 };
 const pending=f.Prefs.load(true);
 assert.equal(f.Prefs.load(true),pending);
 void pending.then(()=>{settled=true;});
 try{
  await within(entered.promise,10000,'Waiting for the native preferences read');
  f.setUser(null);
  f.w.dispatchEvent(new f.w.Event('hashchange'));
  await f.flush();
  assert(settled,'sign-out must release the waiter while the old response is held');
  assert.equal(f.Prefs.loadedFor,null);
  assert.equal(f.Prefs.failedReadScope,null);
  assert.equal(reads,1);
  f.setUser('viewer');
  f.w.dispatchEvent(new f.w.Event('hashchange'));
  await f.Prefs.load();
  assert.equal(reads,2);
 }finally{
  held.resolve({CustomPrefs:{hero:'favorites'}});
  await pending;
  await f.flush();
 }
 assert.equal(f.Prefs.loadedFor,'viewer');
 assert.equal(f.Prefs.values.hero,'latest');
 assert.equal(f.Prefs.unconfirmed,false);
});
test('M-4 an unissued save retires with its held merge read and releases the preference queue',async t=>{
 const f=await runtime(t),entered=gate(),held=gate();
 const getJSON=f.client.getJSON.bind(f.client);
 const previous=f.client;
 let settled=false,result,posts=0;
 previous.getJSON=url=>{
  if(new URL(url).pathname!=='/DisplayPreferences/velvetfin')return getJSON(url);
  entered.resolve();
  return held.promise;
 };
 previous.ajax=async()=>{posts++;};
 const pending=f.Prefs.save({hero:'favorites'});
 void pending.then(value=>{settled=true;result=value;});
 try{
  await within(entered.promise,10000,'Waiting for the native save merge read');
  f.w.ApiClient={...previous,getJSON};
  f.w.dispatchEvent(new f.w.Event('hashchange'));
  await f.flush();
  assert(settled,'client replacement must release the save before the old read returns');
  assert.equal(result,false);
  assert.equal(f.Prefs.pendingSaves,0);
  assert.equal(posts,0);
  assert.equal(await f.Prefs.save({hero:'latest'}),true);
  assert.equal(posts,1);
 }finally{
  held.resolve({CustomPrefs:{hero:'favorites'}});
  await pending;
  await f.flush();
 }
 assert.equal(f.Prefs.values.hero,'latest');
 assert.equal(posts,1);
});
test('M-4 a retired preference load releases while a dispatched save keeps its queue position',async t=>{
 const f=await runtime(t),entered=gate(),held=gate();
 const getJSON=f.client.getJSON.bind(f.client);
 let stored={CustomPrefs:{theme:'on',opaqueNative:'keep'}},reads=0,posts=0,oldSettled=false,currentSettled=false;
 f.client.getJSON=url=>{
  if(new URL(url).pathname!=='/DisplayPreferences/velvetfin')return getJSON(url);
  reads++;
  return structuredClone(stored);
 };
 f.client.ajax=async({data})=>{
  if(++posts===1){entered.resolve();await held.promise;}
  stored=JSON.parse(data);
 };
 const saving=f.Prefs.save({theme:'off'});
 await within(entered.promise,10000,'Waiting for the dispatched preference save');
 const old=f.Prefs.load(true);
 void old.then(()=>{oldSettled=true;});
 let current;
 try{
  await f.flush();
  assert(!oldSettled,'an active reader waits for its matching write');
  assert.equal(reads,1);
  changeActor(f,'client');
  f.w.dispatchEvent(new f.w.Event('hashchange'));
  current=f.Prefs.load(true);
  void current.then(()=>{currentSettled=true;});
  await f.flush();
  assert(oldSettled,'a retired reader must finish while the dispatched write remains pending');
  assert(!currentSettled,'a replacement reading the same record still waits for the existing write');
  assert.equal(f.Prefs.pendingSaves,1);
  assert.equal(reads,1);
  assert.equal(posts,1);
 }finally{
  held.resolve();
  await Promise.all([saving,old,current]);
  await f.flush();
 }
 assert.equal(currentSettled,true);
 assert.equal(await saving,false,'the retired writer must not apply its result to the new client');
 assert.equal(f.Prefs.pendingSaves,0);
 assert.equal(reads,2);
 assert.equal(stored.CustomPrefs.opaqueNative,'keep');
 assert.equal(f.Prefs.values.theme,'off');
});

test('M-4 sign-out releases save callers while the native write keeps its record lane', async t => {
 const f = await runtime(t), entered = gate(), held = gate();
 const getJSON = f.client.getJSON.bind(f.client);
 let stored = { CustomPrefs: { theme: 'on', opaqueNative: 'keep' } };
 const posts = [], retired = new Map();
 f.client.getJSON = url => new URL(url).pathname === '/DisplayPreferences/velvetfin'
  ? Promise.resolve(structuredClone(stored)) : getJSON(url);
 f.client.ajax = async ({ data }) => {
  const record = JSON.parse(data);
  posts.push(record);
  if (posts.length === 1) { entered.resolve(); await held.promise; }
  stored = record;
 };
 const writing = f.Prefs.save({ theme: 'off' });
 let queued, current;
 try {
  await within(entered.promise, 10000, 'Waiting for the first native preference POST');
  queued = f.Prefs.save({ hero: 'favorites' });
  void writing.then(value => retired.set('writing', value));
  void queued.then(value => retired.set('queued', value));
  f.setUser(null);
  f.w.dispatchEvent(new f.w.Event('hashchange'));
  await f.flush();
  assert.deepEqual([...retired.values()], [false, false], 'both retired callers finish before the server replies');
  assert.equal(posts.length, 1, 'the old write remains the only dispatched POST');

  f.setUser('viewer');
  f.w.dispatchEvent(new f.w.Event('hashchange'));
  current = f.Prefs.save({ hero: 'latest' });
  await f.flush();
  assert.equal(posts.length, 1, 'signing in again keeps the same record serialized');
  held.resolve();
  assert.equal(await current, true);
  assert.equal(posts.length, 2, 'only the newly requested save follows the first POST');
  assert.equal(stored.CustomPrefs.theme, 'off');
  assert.equal(stored.CustomPrefs.hero, 'latest');
  assert.equal(stored.CustomPrefs.opaqueNative, 'keep');
 } finally {
  held.resolve();
  await Promise.all([writing, queued, current]);
  await f.flush();
 }
});

for(const change of ['client','server'])test('VF-0024 VF-0409 stale current preferences cannot be applied after '+change,async t=>{
 const f=await runtime(t),held=gate(),entered=gate();let reads=0,posts=0;f.client.ajax=async()=>posts++;
 f.client.getJSON=async()=>{reads++;entered.resolve();return held.promise};
 const pending=f.Prefs.readRecord('viewer');await within(entered.promise, 10000, 'Waiting for entered.promise in check_preference_ownership.cjs');changeActor(f,change);const before=reads;held.resolve({CustomPrefs:{theme:'off'}});assert.equal(await pending,null);
 assert.equal(reads,before,'old request must not start a read on a replacement actor');assert.equal(posts,0,'old state must not be posted through a replacement actor');
});
for(const change of ['user','server'])test('VF-0024 late preference response cannot apply or confirm after '+change,async t=>{
 const f=await runtime(t),held=gate(),entered=gate();const owner=f.Prefs.scope(),key=f.Prefs.localKey(owner);assert(key);const cached=f.Prefs.readLocalRecord(f.w.localStorage.getItem(key),owner);assert(cached,'startup cache must be valid for this server and user');assert.equal(cached.serverId,owner.server);assert.equal(cached.userId,owner.uid);f.w.localStorage.removeItem(key);assert.equal(f.w.localStorage.getItem(key),null,'exercise a fresh read without an owned durable fallback');f.Prefs.invalidateOwner();f.Prefs.readRecord=()=>{entered.resolve();return held.promise};const applications=[];f.Prefs.apply=()=>applications.push({theme:f.Prefs.values.theme,themeOn:f.Prefs.themeOn(),current:f.Prefs.hasCurrentValues()});const pending=f.Prefs.fetch('viewer');await within(entered.promise, 10000, 'Waiting for entered.promise in check_preference_ownership.cjs');changeActor(f,change);held.resolve({CustomPrefs:{theme:'off'}});await pending;
 assert.deepEqual(applications,[{theme:'on',themeOn:false,current:false}],'only initial fail-closed defaults may apply');assert.equal(f.Prefs.themeOn(),false);assert.equal(f.Prefs.hasCurrentValues(),false);assert.notEqual(f.Prefs.values.theme,'off');assert.notEqual(f.Prefs.unconfirmed,false);
});
for(const change of ['user','client','server'])test('VF-0024 queued save cannot read or post after '+change,async t=>{
 const f=await runtime(t),held=gate();f.Prefs.saving=held.promise;let reads=0,posts=0;f.Prefs.readRecord=async()=>{reads++;return{CustomPrefs:{}}};f.client.ajax=async()=>posts++;const pending=f.Prefs.save({theme:'off'});changeActor(f,change);held.resolve();assert.equal(await pending,false);assert.equal(reads,0);assert.equal(posts,0);
});
for(const change of ['user','client','server'])test('VF-0024 pending save read cannot post under replacement '+change,async t=>{
 const f=await runtime(t),held=gate(),entered=gate();let posts=0;f.Prefs.readRecord=()=>{entered.resolve();return held.promise};f.client.ajax=async()=>posts++;const pending=f.Prefs.save({theme:'off'});await within(entered.promise, 10000, 'Waiting for entered.promise in check_preference_ownership.cjs');changeActor(f,change);held.resolve({CustomPrefs:{theme:'on'}});assert.equal(await pending,false);assert.equal(posts,0);
});
for(const change of ['client','server'])test('VF-0024 confirmed preference cache is reread on same-UID '+change+' replacement',async t=>{
 let hero='favorites',reads=0;const f=await runtime(t,{response:route=>{if(route==='DisplayPreferences/velvetfin'){reads++;return{CustomPrefs:{hero}}}}});await f.Prefs.load();const before=reads;hero='latest';changeActor(f,change);await f.Prefs.load();assert(reads>before);assert.equal(f.Prefs.values.hero,'latest');
});
for(const change of ['client','server'])test('VF-0024 old pending preference load cannot own same-UID replacement '+change,async t=>{
 const f=await runtime(t),held=gate(),entered=gate();let reads=0;f.Prefs.loadedFor=null;f.Prefs.readRecord=()=>{if(++reads===1){entered.resolve();return held.promise}return Promise.resolve({CustomPrefs:{hero:'latest'}})};const old=f.Prefs.load(true);await within(entered.promise, 10000, 'Waiting for entered.promise in check_preference_ownership.cjs');changeActor(f,change);const current=f.Prefs.load();assert.notEqual(current,old);await current;held.resolve({CustomPrefs:{hero:'favorites'}});await old;assert.equal(f.Prefs.values.hero,'latest');assert.equal(f.Prefs.unconfirmed,false);
});
for(const change of ['server'])for(const fail of [false,true])test('VF-0024 old private settings '+(fail?'failure':'success')+' cannot change new actor after '+change,async t=>{
 const f=await runtime(t),held=gate(),entered=gate();f.PrivateSettings.loadedFor=null;f.PrivateSettings.failedAt=0;f.PrivateSettings.defaultHidden=null;f.client.getJSON=()=>{entered.resolve();return held.promise};const pending=f.PrivateSettings.load();await within(entered.promise, 10000, 'Waiting for entered.promise in check_preference_ownership.cjs');changeActor(f,change);if(fail)held.reject(Error('old failure'));else held.resolve({defaultHidden:['old-library'],heroCollection:'Old private collection'});await pending;
 assert.equal(f.PrivateSettings.defaultHidden,null);assert.equal(f.PrivateSettings.loadedFor,null);assert.equal(f.PrivateSettings.failedAt,0);assert.notEqual(f.CFG.heroCollection,'Old private collection');
});
for(const change of ['sign-out','server replacement'])test('M-4 shared private settings stop waiting on '+change,async t=>{
 const entered=gate(),held=gate();let reads=0,settled=false;
 const f=await runtime(t,{response:route=>{
  if(route!=='Velvetfin/Settings')return;
  if(++reads===1){entered.resolve();return held.promise;}
  return {defaultHidden:['current-library'],heroCollection:'Current collection'};
 }});
 const pending=f.PrivateSettings.load();
 assert.equal(f.PrivateSettings.load(),pending,'the current actor shares the held read');
 void pending.then(()=>{settled=true;});
 try{
  await within(entered.promise,10000,'Waiting for the native private settings read');
  if(change==='sign-out')f.setUser(null);
  else changeActor(f,'server');
  f.w.dispatchEvent(new f.w.Event('hashchange'));
  await f.flush();
  assert(settled,'the retired caller must finish before the native response');
  assert.equal(f.PrivateSettings.failedAt,0);
  if(change==='sign-out'){
   assert.equal(f.PrivateSettings.loadedFor,null);
   assert.equal(reads,1);
   f.setUser('viewer');
   f.w.dispatchEvent(new f.w.Event('hashchange'));
  }
  await f.PrivateSettings.load();
  assert.equal(reads,2);
  assert.deepEqual(Array.from(f.PrivateSettings.defaultHidden),['current-library']);
 }finally{
  held.resolve({defaultHidden:['retired-library'],heroCollection:'Retired collection'});
  await pending;
  await f.flush();
 }
 assert.deepEqual(Array.from(f.PrivateSettings.defaultHidden),['current-library']);
 assert.equal(f.CFG.heroCollection,'Current collection');
});
for(const change of ['client','server'])test('VF-0024 same-UID private settings cache is owned by '+change,async t=>{
 let hidden='first',reads=0;const f=await runtime(t,{response:route=>{if(route==='Velvetfin/Settings'){reads++;return{defaultHidden:[hidden],heroCollection:hidden}}}});await f.PrivateSettings.load();const before=reads;hidden='second';changeActor(f,change);await f.PrivateSettings.load();assert(reads>before);assert.deepEqual(Array.from(f.PrivateSettings.defaultHidden),['second']);assert.equal(f.CFG.heroCollection,'second');
});
for(const change of ['client','server'])test('VF-0024 failed private-settings backoff cannot block replacement '+change,async t=>{
 let broken=true,reads=0;const f=await runtime(t,{response:route=>{if(route==='Velvetfin/Settings'){reads++;if(broken)throw Error('offline');return{defaultHidden:[]}}}});await f.PrivateSettings.load();assert(f.PrivateSettings.failedAt>f.w.Date.now());const before=reads;broken=false;changeActor(f,change);await f.PrivateSettings.load();assert(reads>before);assert.equal(f.PrivateSettings.loadedFor,'viewer');
});
for(const [change,fail] of [['user',false],['user',true],['client',true],['server',false],['server',true]])test('VF-0024 old save '+(fail?'failure':'success')+' cannot repaint or unconfirm current actor after '+change,async t=>{
 const f=await runtime(t),held=gate(),entered=gate();f.client.ajax=()=>{entered.resolve();return held.promise};const pending=f.Prefs.save({theme:'off'});await within(entered.promise, 10000, 'Waiting for entered.promise in check_preference_ownership.cjs');changeActor(f,change);const current=f.client.getCurrentUserId();f.Prefs.values=f.Prefs.blank();f.Prefs.loadedFor=current;f.Prefs.loadedScope=f.Prefs.scope();f.Prefs.unconfirmed=false;let applications=0;f.Prefs.apply=()=>applications++;
 if(fail)held.reject(Error('old post failed'));else held.resolve();assert.equal(await pending,false);assert.equal(f.Prefs.values.theme,'on');assert.equal(f.Prefs.loadedFor,current);assert.equal(f.Prefs.unconfirmed,false);assert.equal(applications,0);
});
for(const [wait,changes] of [['pending-save',['user','client','server']],['queued-read',['server']]])for(const change of changes)test('VF-0024 old load waiting for '+wait+' cannot fetch replacement '+change,async t=>{
 const f=await runtime(t),held=gate();f.Prefs.saving=held.promise;f.Prefs.pendingSaves=wait==='pending-save'?1:0;f.Prefs.loadedFor=null;let reads=0;f.Prefs.readRecord=async()=>{reads++;return{CustomPrefs:{}}};const pending=f.Prefs.load(true);changeActor(f,change);f.Prefs.pendingSaves=0;held.resolve();await pending;assert.equal(reads,0);
});
test('VF-0024 absent startup API cannot start current or private preference requests',async t=>{
 const f=await runtime(t);const before=f.requests.length;f.w.ApiClient=null;assert.equal(await f.Prefs.readRecord('viewer'),null);assert.equal(await f.Prefs.readRecord(null),null);await f.PrivateSettings.load();assert.equal(f.requests.length,before);assert.equal(f.Prefs.scope().server,null);
});
test('VF-0024 incomplete API server metadata cannot authorize preference reads',async t=>{
 const f=await runtime(t);delete f.client.serverId;const before=f.requests.length,current=await f.Prefs.readRecord('viewer');assert.equal(current,null);assert.equal(f.requests.length,before);assert.equal(f.Prefs.scope().server,null);assert.equal(f.Prefs.hasCurrentValues(),false);f.client.serverId=()=> 'known-server';const confirmed=await f.Prefs.readRecord('viewer');assert(confirmed&&confirmed.CustomPrefs,'complete current identity restores reads');
});
test('VF-0024 preference state without cache ownership must be revalidated',async t=>{
 const f=await runtime(t);f.Prefs.loadedFor='viewer';f.Prefs.loadedScope=null;f.Prefs.values={...f.Prefs.blank(),hero:'favorites'};f.client.getJSON=async()=>({CustomPrefs:{hero:'latest'}});await f.Prefs.load();assert.equal(f.Prefs.values.hero,'latest');assert(f.Prefs.sessionLifetime.isActive(f.Prefs.loadedScope));
});
test('VF-0024 stale fetch invocation is a no-op for an already current actor',async t=>{
 const f=await runtime(t),values=f.Prefs.values,before=f.requests.length;await f.Prefs.fetch('different-account');assert.equal(f.Prefs.values,values);assert.equal(f.requests.length,before);const owner=f.Prefs.scope();changeActor(f,'server');await f.Prefs.fetch('viewer',owner);assert.equal(f.requests.length,before);
});
for(const change of ['client','server'])test('VF-0024 replacing actor starts private read independently of an old pending request '+change,async t=>{
 const f=await runtime(t),held=gate(),entered=gate();let reads=0;f.PrivateSettings.loadedFor=null;f.client.getJSON=async()=>{if(++reads===1){entered.resolve();return held.promise}return{defaultHidden:['new'],heroCollection:'New collection'}};const old=f.PrivateSettings.load();await within(entered.promise, 10000, 'Waiting for entered.promise in check_preference_ownership.cjs');changeActor(f,change);const current=f.PrivateSettings.load();assert.notEqual(current,old);await current;held.resolve({defaultHidden:['old'],heroCollection:'Old collection'});await old;assert.deepEqual(Array.from(f.PrivateSettings.defaultHidden),['new']);assert.equal(f.CFG.heroCollection,'New collection');
});
test('VF-0024 a server replacement cannot use the previous server local cache after a failed read',async t=>{
 const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{hero:'favorites',look:'{"accent":"#123456"}'}}:undefined});const key=f.Prefs.localKey(),cached=f.w.localStorage.getItem(key);assert(cached);changeActor(f,'server');assert.notEqual(f.Prefs.localKey(),key);f.client.getJSON=async()=>{throw Error('replacement offline')};await f.Prefs.load();assert.equal(f.Prefs.values.hero,null);assert.equal(f.Prefs.values.look,null);assert.equal(f.Prefs.cachedFor,null);assert(f.Prefs.unconfirmed);assert.equal(f.w.localStorage.getItem(key),cached);
});
for(const change of ['client','server'])test('VF-0024 previous private defaults are unknown while replacement read is pending '+change,async t=>{
 const f=await runtime(t,{response:route=>route==='Velvetfin/Settings'?{defaultHidden:['old'],textTitles:['old-title'],heroCollection:'Old collection',heroTag:'Old tag'}:undefined});await f.PrivateSettings.load();const held=gate();changeActor(f,change);f.w.ApiClient.getJSON=()=>held.promise;const pending=f.PrivateSettings.load();assert.equal(f.PrivateSettings.defaultHidden,null);assert.equal(f.PrivateSettings.textTitles.size,0);assert.equal(f.CFG.heroCollection,'');assert.equal(f.CFG.heroTag,'');held.resolve({defaultHidden:[]});await pending;assert.deepEqual(Array.from(f.PrivateSettings.defaultHidden),[]);
});
test('VF-0024 a backoff lacking actor ownership cannot suppress the current private read',async t=>{
 const f=await runtime(t);f.PrivateSettings.loadedFor=null;f.PrivateSettings.failedAt=f.w.Date.now()+30000;f.PrivateSettings.failedScope=null;let reads=0;f.client.getJSON=async()=>{reads++;return{defaultHidden:[]}};await f.PrivateSettings.load();assert.equal(reads,1);assert.equal(f.PrivateSettings.loadedFor,'viewer');
});
test('VF-0024 a discarded preference read cannot become confirmed defaults when the actor returns before commit',async t=>{
 const f=await runtime(t),held=gate(),entered=gate(),original={CustomPrefs:{theme:'on',opaqueNative:'preserve'}};let posts=0,discarded=false,stored=JSON.stringify(original);
 f.client.getJSON=()=>{entered.resolve();return held.promise};f.client.ajax=async options=>{posts++;stored=options.data};
 const read=f.Prefs.readRecord.bind(f.Prefs);f.Prefs.readRecord=async uid=>{const result=await read(uid);assert.equal(result,null,'the real read must actually discard its old actor response');discarded=true;f.setUser('viewer');return result};
 const pending=f.Prefs.save({theme:'off'});await within(entered.promise, 10000, 'Waiting for entered.promise in check_preference_ownership.cjs');f.setUser('other');held.resolve(original);
 assert.equal(await pending,false,'a read already discarded as stale cannot authorize a default write');assert(discarded);assert.equal(posts,0);assert.equal(stored,JSON.stringify(original));
});
