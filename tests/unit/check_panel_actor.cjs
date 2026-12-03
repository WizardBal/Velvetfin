const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
function change(f,kind){if(kind==='client')f.w.ApiClient={...f.client};else if(kind==='server')f.client.serverId=()=> 'replacement-server';else f.setUser(kind==='signout'?null:'other');}
function card(f){const item={...f.movies[0],Id:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',Overview:''},node=f.buildCard(item,'landscape');f.Home.root.append(node);f.Pop.root=f.Home.root;return{item,node};}
for(const kind of ['client','user','signout'])test('VF-0024 stale home hover cannot dispatch an old card ID after '+kind+' changes before monitor',async t=>{
 const f=await runtime(t,{home:true}),{item,node}=card(f);let reads=0;f.client.getItem=async()=>{reads++;return item;};change(f,kind);f.Pop.open(node);await f.flush();assert.equal(reads,0);assert.equal(f.Pop.node,null);
});
for(const cached of [false,true])test('VF-0024 pending home hover '+(cached?'metadata':'cache miss')+' cannot publish across same-client server change',async t=>{
 const f=await runtime(t,{home:true}),pending=gate(),{item,node}=card(f);if(!cached)f.Items.delete(item.Id);f.client.getItem=()=>pending.promise;f.Pop.open(node);const shown=f.Pop.node;
 change(f,'server');pending.resolve({...item,Overview:'Previous server private synopsis'});await f.flush();assert(!item._mqFull);assert.equal(f.Items.get(item.Id),undefined);if(shown)assert(!shown.textContent.includes('Previous server private synopsis'));else assert.equal(f.Pop.node,null);
});
for(const switched of [false,true])test('VF-0024 pending home hover metadata accepts a delivered result only for its owner, switched '+switched,async t=>{
 const f=await runtime(t,{home:true}),pending=gate(),{node}=card(f);
 let requested;
 f.UserState.load=item=>{requested=item;return pending.promise;};
 f.Pop.open(node);
 assert(requested,'Opening the preview must start its missing metadata read');
 if(switched)change(f,'server');
 pending.resolve({...requested,Overview:'Delivered preview synopsis'});
 await f.flush();
 assert.equal(Boolean(requested._mqFull),!switched);
 assert.equal(requested.Overview==='Delivered preview synopsis',!switched);
});
test('M-4 a signed-out synopsis read releases its wait before the previous response', async t => {
 const f = await runtime(t, {home: true}), {item} = card(f);
 const oldReply = gate(), nextReply = gate();
 let reads = 0;
 f.UserState.load = () => reads++ === 0 ? oldReply.promise : nextReply.promise;
 let retired;
 void f.Pop.loadPreviewMetadata(item, f.Data.scope()).then(result => { retired = result; });
 f.setUser(null);
 f.w.history.replaceState({}, '', '#/login');
 f.w.dispatchEvent(new f.w.Event('hashchange'));
 f.setUser('viewer');
 const current = f.Pop.loadPreviewMetadata(item, f.Data.scope());
 await f.flush();
 assert.equal(retired, false, 'the old session stops waiting before its reply');

 oldReply.resolve({...item, Overview: 'Retired synopsis'});
 await f.flush();
 assert.equal(item.Overview, '');
 assert.equal(f.Pop.loadPreviewMetadata(item, f.Data.scope()), current);
 nextReply.resolve({...item, Overview: 'Current synopsis'});
 assert.equal(await current, true);
 assert.equal(item.Overview, 'Current synopsis');
 assert.equal(reads, 2);
});
test('M-4 a superseded actor cannot reclaim a live synopsis read', async t => {
 const f = await runtime(t, {home: true}), {item} = card(f);
 const previousActor = f.Data.scope();
 const reply = gate();
 let reads = 0;
 f.UserState.load = () => { reads++; return reply.promise; };
 f.setUser('other');
 const live = f.Pop.loadPreviewMetadata(item, f.Data.scope());
 const stale = f.Pop.loadPreviewMetadata(item, previousActor);
 assert.equal(reads, 1, 'a retired actor cannot send a second item read');
 assert.equal(await stale, false);
 reply.resolve({...item, Overview: 'Synopsis for the current session'});
 assert.equal(await live, true, 'the late caller must not retire the current session');
 assert.equal(item.Overview, 'Synopsis for the current session');
});
for (const route of ['', '#/home?tab=0']) test(`M-4 reopening a Home preview ${route ? 'on an equivalent Home address ' : ''}receives its pending synopsis without replacing focus`, async t => {
 const f = await runtime(t, {home: true}), pending = gate(), {item, node} = card(f);
 let reads = 0;
 f.client.getItem = () => { reads++; return pending.promise; };
 const first = f.Pop.open(node);
 assert(first.querySelector('.mqh-pop-overview').hidden);
 await f.flush();
 assert.equal(reads, 1);
 f.Pop.close(true);
 if (route) {
  f.w.history.replaceState({}, '', route);
  assert(f.Services.homeRoute(), 'the explicit first tab still owns Home');
 }
 const reopened = f.Pop.open(node);
 assert.notEqual(first, reopened);
 const art = reopened.querySelector('.mqh-pop-art');
 art.focus();
 pending.resolve({...item, Overview: 'The synopsis arrived after reopening'});
 await f.flush();
 assert.equal(f.Pop.node, reopened);
 assert.equal(f.document.activeElement, art);
 assert.equal(reads, 1);
 assert.equal(reopened.querySelector('.mqh-pop-overview').textContent, 'The synopsis arrived after reopening');
 assert(!reopened.querySelector('.mqh-pop-overview').hidden);
 assert(first.querySelector('.mqh-pop-overview').hidden, 'the retired preview stays untouched');
});
test('M-4 reopening a Home preview for a replacement record waits for that record', async t => {
 const f = await runtime(t, {home: true}), original = gate(), next = gate(), {item, node} = card(f);
 const replacement = {...item};
 f.UserState.load = record => record === replacement ? next.promise : original.promise;
 f.Pop.open(node);
 f.Pop.close(true);
 f.Items.set(item.Id, replacement);
 const reopened = f.Pop.open(node), overview = reopened.querySelector('.mqh-pop-overview');
 original.resolve({...item, Overview: 'Earlier record synopsis'});
 await f.flush();
 assert(overview.hidden);
 assert.equal(overview.textContent, '');
 next.resolve({...replacement, Overview: 'Replacement record synopsis'});
 await f.flush();
 assert.equal(overview.textContent, 'Replacement record synopsis');
});
for(const kind of ['client'])for(const stage of ['preferences','private','views'])test('VF-0024 Customize stops its pending '+stage+' load after '+kind+' changes',async t=>{
 const f=await runtime(t,{home:true}),pending=gate();let later=0;
 f.Prefs.load=stage==='preferences'?()=>pending.promise:async()=>{};
 f.PrivateSettings.load=stage==='private'?()=>pending.promise:async()=>{if(stage==='preferences')later++;};
 f.Visibility.feedViews=stage==='views'?()=>pending.promise:async()=>{later++;return[];};
 const showing=f.Customize.show();await f.flush();change(f,kind);pending.resolve([]);await showing;assert.equal(later,stage==='preferences'?0:stage==='private'?0:0);assert(!f.Customize.open);assert(!f.document.querySelector('.mqx-panel'));
});
for(const kind of ['client'])test('VF-0024 old Customize edits cannot save into replacement '+kind+' with the same user ID',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();f.document.querySelector('[aria-label="Motion"]').click();let saves=0;f.Prefs.save=async()=>{saves++;return true;};
 change(f,kind);f.document.querySelector('.mqx-done').click();await f.flush();assert.equal(saves,0);assert(!f.Customize.open);
});
test('VF-0024 pending Customize save cannot apply or refresh the next server',async t=>{
 const f=await runtime(t,{home:true}),pending=gate();await f.Customize.show();f.document.querySelector('[aria-label="Motion"]').click();const applies=[],apply=f.Prefs.apply;let refreshes=0;f.Prefs.save=()=>pending.promise;f.Prefs.apply=function(){applies.push({actor:f.Data.scope(),loadedScope:this.loadedScope,motion:this.values&&this.values.motion,authorized:this.hasCurrentValues()&&this.sessionLifetime.isActive(this.themeScope),themeOn:this.themeOn()});return apply.apply(this,arguments);};f.Home.refreshAll=()=>refreshes++;
 f.document.querySelector('.mqx-done').click();change(f,'server');pending.resolve(false);await f.flush();
 // The scheduler may clear the retired appearance before the replacement read
 // confirms its owner. The old panel's draft must never be applied.
 assert(applies.every(entry=>f.Data.sessionLifetime.isActive(entry.actor)&&entry.motion==='on'&&(!entry.themeOn||entry.authorized)));
 assert.equal(f.Prefs.values.motion,'on');assert(!f.Customize.open);assert.equal(refreshes,0);
});
test('VF-0024 old Customize preview controls cannot repaint a replacement server',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();const color=f.document.querySelector('.mqx-color'),paints=[],apply=f.Look.apply;f.Look.apply=function(look,preview){paints.push({actor:f.Data.scope(),loadedScope:f.Prefs.loadedScope,look:look&&{...look},preview,authorized:f.Prefs.hasCurrentValues()&&f.Prefs.sessionLifetime.isActive(f.Prefs.themeScope)});return apply.apply(this,arguments);};change(f,'server');color.value='#123456';color.dispatchEvent(new f.w.Event('input',{bubbles:true}));await f.flush();
 assert(paints.every(entry=>!entry.preview&&f.Data.sessionLifetime.isActive(entry.actor)&&(!entry.look||entry.authorized&&entry.look.accent!=='#123456')),'a retired appearance may only clear; a non-null look requires the current confirmed owner');assert.equal(f.Prefs.values.look,null);assert(!f.Customize.open);
});
test('VF-0024 obsolete Customize load cannot clear a newly mounted panel session',async t=>{
 const f=await runtime(t,{home:true}),pending=gate();f.Prefs.load=()=>pending.promise;const old=f.Customize.show();await f.flush();change(f,'server');f.Prefs.load=async()=>{};
 await f.Customize.show();const panel=f.document.querySelector('.mqx-panel');assert(panel);pending.resolve();await old;assert(f.Customize.open);assert.equal(f.document.querySelector('.mqx-panel'),panel);
});
test('VF-0024 opening Customize before monitor replaces a stale mounted panel',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();const old=f.document.querySelector('.mqx-panel');change(f,'client');await f.Customize.show();assert(!old.isConnected);assert(f.Customize.open);assert(f.document.querySelector('.mqx-panel'));
});
for (const stage of ['editing', 'saving']) {
 test('M-4 mounted Customize dismisses immediately when a preference read replaces its session while ' + stage, async t => {
  const f = await runtime(t, {home: true}), pending = gate();
  await f.Customize.show();
  const panel = f.document.querySelector('.mqx-panel');
  assert(panel);
  const existing = new Set(f.timers.keys());
  let refreshes = 0;
  f.Home.refreshAll = () => { refreshes++; };
  if (stage === 'saving') {
   f.Prefs.save = () => pending.promise;
   panel.querySelector('[aria-label="Motion"]').click();
   panel.querySelector('.mqx-done').click();
   assert.equal(panel.querySelector('.mqx-done').textContent, 'Saving…');
  }
  const deadlines = [...f.timers].filter(([id, timer]) => !existing.has(id) && timer.at === f.w.Date.now() + 15000);
  assert.equal(deadlines.length, stage === 'saving' ? 1 : 0);
  try {
   f.setUser('other');
   await f.Prefs.load(true);
   assert.equal(f.Prefs.loadedFor, 'other');
   assert(!panel.isConnected, 'the original panel must leave as soon as the replacement session is observed');
   assert.equal(f.Customize.open, false);
   assert(deadlines.every(([id]) => !f.timers.has(id)), 'closing the retired panel releases its save deadline');
   f.setUser('viewer');
   await f.Prefs.load(true);
   assert.equal(f.Prefs.loadedFor, 'viewer');
  } finally {
   pending.resolve(true);
   await f.flush();
  }
  assert.equal(refreshes, 0, 'an old save cannot refresh a new session for the same account');
  await f.Customize.show();
  assert(f.document.querySelector('.mqx-panel'), 'the new session can open its own panel');
 });
}
test('VF-0024 keyboard interaction dismisses a stale Customize session without applying preferences',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();let applies=0;f.Prefs.apply=()=>applies++;change(f,'server');f.document.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Tab',bubbles:true}));assert(!f.Customize.open);assert.equal(applies,0);
});
test('VF-0024 stale reset-look timer cannot open Customize for the next server',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();f.document.querySelector('#mqx-sec-look .mqx-link').click();change(f,'server');await f.advance(200);await f.flush();assert(!f.Customize.open);
});
test('same-actor pending save retains its panel and refreshes home when completed',async t=>{
 const f=await runtime(t,{home:true}),pending=gate();await f.Customize.show();const panel=f.document.querySelector('.mqx-panel');f.document.querySelector('[aria-label="Motion"]').click();let refreshes=0;f.Prefs.save=()=>pending.promise;f.Home.refreshAll=()=>refreshes++;f.document.querySelector('.mqx-done').click();await f.Customize.show();assert.equal(f.document.querySelector('.mqx-panel'),panel);assert(f.Customize.open);pending.resolve(true);await f.flush();assert.equal(refreshes,1);assert(!f.Customize.open);
});
test('account transition removes an orphaned Customize scrim',async t=>{
 const f=await runtime(t,{home:true});for(const tick of f.intervals)tick();await f.flush();const orphan=f.document.createElement('div');orphan.className='mqx-scrim';f.document.body.append(orphan);f.setUser('other');for(const tick of f.intervals)tick();assert(!orphan.isConnected);await f.flush();
});
