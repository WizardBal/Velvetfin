const { within } = require('../../tools/test_support.cjs');
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {legacyCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');

function nextPop(w){
 return new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>{w.removeEventListener('popstate',done);reject(Error('history did not deliver popstate'));},2000);
  function done(event){clearTimeout(timeout);resolve(event);}
  w.addEventListener('popstate',done,{once:true});
 });
}
async function seed(f){
 f.w.history.replaceState({external:'previous'},'', '#/other');
 f.w.history.pushState({external:'home'},'', '#/home');
 await f.flush();
}
const panel=f=>f.document.querySelector('.mqx-scrim .mqx-panel');

test('Customize Back discards an unsaved look while retaining the same page',async t=>{
 const f=await runtime(t,{home:true,clock:false});await seed(f);await f.Customize.show();
 const before=f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),color=panel(f).querySelector('input[type=color]');
 color.value='#123456';color.dispatchEvent(new f.w.Event('input',{bubbles:true}));assert.notEqual(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),before);
 const pop=nextPop(f.w);f.w.history.back();await within(pop, 10000, 'Waiting for pop in check_customize_back.cjs');await f.flush();
 assert.equal(f.w.location.hash,'#/home');assert.equal(f.Customize.open,false);assert.equal(panel(f),null);
 assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),before);
 assert.equal(f.requests.filter(request=>request.route==='save').length,0);
});

for(const close of ['X','Done'])test('Customize '+close+' consumes its entry and the next Back navigates',async t=>{
 const f=await runtime(t,{home:true,clock:false});await seed(f);await f.Customize.show();const pop=nextPop(f.w);
 if(close==='X')panel(f).querySelector('.mqx-x').click();
 else if(close==='Done')panel(f).querySelector('.mqx-done').click();
 await within(pop, 10000, 'Waiting for pop in check_customize_back.cjs');await f.flush();assert.equal(f.w.location.hash,'#/home');assert.equal(f.Customize.open,false);
 assert.equal(f.Customize.retireResetReopen,undefined,'ordinary dismissal leaves no reset watch on the controller');
 const next=nextPop(f.w);f.w.history.back();await within(next, 10000, 'Waiting for next in check_customize_back.cjs');assert.equal(f.w.location.hash,'#/other');
});

test('Customize Back retains an open See all feed',async t=>{
 const f=await runtime(t,{home:true,clock:false});await seed(f);f.Browse.open('latestMovies');await f.flush();
 const url=f.w.location.href,original=f.Browse.node;assert(f.Browse.isOpen());await f.Customize.show();
 const pop=nextPop(f.w);f.w.history.back();await within(pop, 10000, 'Waiting for pop in check_customize_back.cjs');await f.flush();
 assert.equal(f.w.location.href,url);assert.equal(f.Customize.open,false);assert.equal(f.Browse.node,original);assert(f.Browse.isOpen());
});

test('a rapid reopen is not closed by the previous panel’s delayed Back',async t=>{
 const f=await runtime(t,{home:true,clock:false});await seed(f);await f.Customize.show();panel(f).querySelector('.mqx-x').click();
 const reopening=f.Customize.show();await reopening;await f.flush();
 assert(f.Customize.open);assert(panel(f));assert.equal(f.w.location.hash,'#/home');
 const pop=nextPop(f.w);f.w.history.back();await within(pop, 10000, 'Waiting for pop in check_customize_back.cjs');await f.flush();assert(!f.Customize.open);
});

test('M-4 opening and closing Customize again retires the previous reset reopen',async t=>{
 const f=await runtime(t,{home:true,config:{userLook:true}});await seed(f);
 assert(await f.Prefs.save({look:{accent:'#123456'}}));
 await f.Customize.show();const original=panel(f),opener=f.document.querySelector('.mqx-hbtn');
 assert(original&&opener);
 const reset=[...original.querySelectorAll('button')].find(button=>button.textContent==='Reset look to default');
 assert(reset);
 let pop=nextPop(f.w);reset.click();await f.flush();await within(pop,10000,'Waiting for Reset to close Customize');await f.flush();
 assert.equal(f.Prefs.values.look,null);assert(!panel(f));
 opener.click();await f.flush();const replacement=panel(f);
 assert(replacement&&replacement!==original);
 pop=nextPop(f.w);replacement.querySelector('.mqx-x').click();await f.flush();await within(pop,10000,'Waiting for the newer Customize close');await f.flush();
 assert(!panel(f));await f.advance(200);await f.flush();
 assert(!panel(f),'the previous successful reset must not reopen a third panel after an explicit close');
 assert.equal(f.w.location.hash,'#/home');
});
test('M-4 Customize publishes a reset retirement hook only for an active reopen watch',async t=>{
 const f=await runtime(t,{home:true,config:{userLook:true}});await seed(f);
 assert(await f.Prefs.save({look:{accent:'#123456'}}));
 await f.Customize.show();const original=panel(f);
 const pop=nextPop(f.w);original.querySelector('#mqx-sec-look .mqx-link').click();
 await f.flush();await within(pop,10000,'Waiting for Reset to close Customize');await f.flush();
 assert(!panel(f));assert.equal(f.Prefs.values.look,null);
 const retire=f.Customize.retireResetReopen;
 assert.equal(typeof retire,'function','a successful reset leaves a cancellable watch until reopen');
 await f.advance(199);await f.flush();assert(!panel(f));assert.equal(f.Customize.retireResetReopen,retire);
 await f.advance(1);await f.flush();const reopened=panel(f);
 assert(reopened&&reopened!==original,'the existing 200 ms reset reopen still runs');
 assert.equal(f.Customize.retireResetReopen,undefined,'completed reopen releases its hook from the live controller');
});

test('M-4 a Look reset delay retires before the same account signs back in', async t => {
 const f = await runtime(t, {home: true, config: {userLook: true}});
 await seed(f);
 assert(await f.Prefs.save({look: {accent: '#123456'}}));
 await f.Customize.show();
 const existing = new Set(f.timers.keys());
 const back = nextPop(f.w);
 panel(f).querySelector('#mqx-sec-look .mqx-link').click();
 await f.flush();
 await within(back, 10000, 'Waiting for the Look reset to close Customize');
 await f.flush();
 assert(!panel(f));
 assert.equal(f.Prefs.values.look, null);
 const scheduled = [...f.timers].filter(([id, timer]) => !existing.has(id) && timer.at === f.w.Date.now() + 200);
 assert.equal(scheduled.length, 1, 'the reset started its delayed reopening');

 const switchUser = async user => {
  f.setUser(user);
  for (const tick of f.intervals) tick();
  await f.flush();
  assert.equal(f.Prefs.loadedFor, user);
 };
 await switchUser('other');
 const retired = !f.timers.has(scheduled[0][0]) && f.Customize.retireResetReopen === undefined;
 await switchUser('viewer');
 await f.advance(200);
 await f.flush();
 assert(!panel(f), 'the old reset cannot reopen Customize in the new session');
 assert(retired, 'account retirement immediately clears the timer and route watch');
 await f.Customize.show();
 assert(panel(f), 'Customize remains available to the new session');
});

test('M-4 a Look reset from an already retired session leaves no reopen watch', async t => {
 const f = await runtime(t);
 const session = new f.w.AbortController(), owner = {};
 let openings = 0;
 session.abort();
 const reset = f.createResetReopen({
  owner,
  session: session.signal,
  isCurrentActor: () => true,
  async reopen() { openings++; }
 });
 reset.start();
 reset.afterSave();
 await f.advance(200);
 await f.flush();
 assert.equal(openings, 0, 'a retired reset cannot reopen Customize');
 assert.equal(owner.retireResetReopen, undefined, 'a retired reset must release its route watch');
});

test('M-4 a Look reset drops its delayed reopen after a silent route change', async t => {
 const f = await runtime(t, {home: true});
 await seed(f);
 const session = new f.w.AbortController(), owner = {};
 let openings = 0;
 const reset = f.createResetReopen({
  owner,
  session: session.signal,
  isCurrentActor: () => true,
  async reopen() { openings++; }
 });
 reset.start();
 reset.afterSave();
 assert.equal(typeof owner.retireResetReopen, 'function');
 f.w.history.replaceState({}, '', '#/details?id=fixture');
 await f.advance(200);
 await f.flush();
 assert.equal(openings, 0, 'a silently departed route cannot dispatch a Customize reopening');
 assert.equal(owner.retireResetReopen, undefined);
});

test('M-4 leaving the route releases an automatic Customize reopen waiting for preferences',async t=>{
 const f=await runtime(t,{home:true,config:{userLook:true}});await seed(f);
 assert(await f.Prefs.save({look:{accent:'#123456'}}));
 await f.Customize.show();const original=panel(f);
 const pop=nextPop(f.w);original.querySelector('#mqx-sec-look .mqx-link').click();
 await f.flush();await within(pop,10000,'Waiting for Reset to close Customize');await f.flush();
 assert(!panel(f));assert.equal(f.Prefs.values.look,null);

 let enter,release,automatic=false,reopen;
 const entered=new Promise(resolve=>{enter=resolve;});
 const pending=new Promise(resolve=>{release=resolve;});
 t.after(release);
 const show=f.Customize.show,load=f.Prefs.load;
 f.Customize.show=function(...args){
  if(!args[0])return show.apply(this,args);
  automatic=true;
  try{reopen=show.apply(this,args);return reopen;}finally{automatic=false;}
 };
 f.Prefs.load=function(...args){if(!automatic)return load.apply(this,args);enter();return pending;};
 try{
  await f.advance(200);await within(entered,10000,'Waiting for the automatic Customize preference read');
  assert(f.Customize.open && !panel(f));

  f.w.history.replaceState({},'','#/details?id=fixture');
  f.document.dispatchEvent(new f.w.Event('viewbeforeshow'));
  await f.flush();
  assert.equal(f.Customize.open,false,'route retirement releases the opening slot before preferences resolve');
  assert.equal(f.Customize.retireResetReopen,undefined,'route retirement clears the old watcher');
  await reopen;
  await f.Customize.show();const current=panel(f);
  assert(current && current!==original,'explicit Customize can open on the new route while the first read is pending');
  release();await f.flush();
  assert.equal(panel(f),current,'a late first read does not alter the new panel');
 }finally{release();await reopen;await f.flush();}
});

for (const departure of ['a route change', 'a rapid route round trip', 'an account change']) {
 test('M-4 a manual Customize opening retires during ' + departure, async t => {
  const f = await runtime(t, {home: true});
  await seed(f);
  const load = f.Prefs.load;
  let release, held = false;
  const pending = new Promise(resolve => { release = resolve; });
  f.Prefs.load = function(fresh) {
   if (fresh && !held) { held = true; return pending; }
   return load.call(this, fresh);
  };
  const opening = f.Customize.show();
  try {
   assert(held && f.Customize.open && !panel(f), 'the first opening waits for preferences');
   const home = f.w.location.href, other = new URL('#/details?id=fixture', home).href;
   if (departure === 'an account change') {
    f.setUser('other');
    f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
   } else if (departure === 'a rapid route round trip') {
    f.w.history.replaceState({}, '', other);
    f.w.history.replaceState({}, '', home);
    f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange', {oldURL: home, newURL: other}));
   } else {
    f.w.history.replaceState({}, '', other);
    f.document.dispatchEvent(new f.w.Event('viewbeforeshow'));
   }
   await f.flush();
   assert.equal(f.Customize.open, false, 'the retired opening releases its slot before preferences settle');
   assert.equal(panel(f), null);
   await opening;
   await f.Customize.show();
   const replacement = panel(f);
   assert(replacement, 'the current route can open Customize while the first read is held');
   release();
   await f.flush();
   assert.equal(panel(f), replacement, 'the late read cannot replace the current panel');
  } finally {
   release();
   await opening;
  }
 });
}

test('M-4 a loading Customize panel retires on session replacement at the same route', async t => {
 const f = await runtime(t, {home: true});
 await seed(f);
 const home = f.w.location.href, oldSession = {};
 f.Visibility.captureRevision(oldSession, f.Data.scope());
 const load = f.Prefs.load;
 let hold = true, release, completed = false;
 const pending = new Promise(resolve => { release = resolve; });
 f.Prefs.load = function(fresh) {
  if (fresh && hold) { hold = false; return pending; }
  return load.call(this, fresh);
 };
 const opening = f.Customize.show().then(() => { completed = true; });
 try {
  assert(!hold && f.Customize.open && !panel(f));
  f.setUser('other');
  f.Visibility.captureRevision({}, f.Data.scope());
  f.setUser('viewer');
  f.Visibility.captureRevision({}, f.Data.scope());
  assert.equal(f.w.location.href, home);
  assert(oldSession.sessionSignal.aborted, 'the request belongs to a retired sign-in session');
  assert.equal(f.Customize.open, false, 'session replacement releases the opening without a route event');
  await f.flush();
  assert(completed, 'the retired caller settles while its preference read is pending');
  assert(!panel(f));

  await f.Customize.show();
  const replacement = panel(f);
  assert(replacement, 'the fresh sign-in opens its own panel');
  release();
  await f.flush();
  assert.equal(panel(f), replacement);
 } finally {
  release();
  await opening;
 }
});

test('M-4 a delayed arrival event keeps Customize on the route it opened on', async t => {
 const f = await runtime(t, {home: true});
 await seed(f);
 const home = f.w.location.href, previous = new URL('#/details?id=fixture', home).href;
 const load = f.Prefs.load;
 let release;
 const pending = new Promise(resolve => { release = resolve; });
 f.Prefs.load = function(fresh) { return fresh ? pending : load.call(this, fresh); };
 const opening = f.Customize.show();
 try {
  assert(f.Customize.open && !panel(f));
  f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange', {oldURL: previous, newURL: home}));
  await f.flush();
  assert(f.Customize.open, 'an arrival on the owning route keeps the opening active');
 } finally {
  release();
  await opening;
 }
 assert(panel(f), 'Customize mounts on the active route after preferences settle');
});

test('M-4 an older Customize reset completion retains the replacement reset watch',async t=>{
 const f=await runtime(t,{home:true,config:{userLook:true}});await seed(f);
 assert(await f.Prefs.save({look:{accent:'#123456'}}));
 const show=f.Customize.show;let release;
 const held=new Promise(done=>{release=done;});t.after(release);
 f.Customize.show=async function(allowed){await show.call(this,allowed);if(allowed)await held;};
 await f.Customize.show();const original=panel(f);
 const reset=async current=>{
  const pop=nextPop(f.w);current.querySelector('#mqx-sec-look .mqx-link').click();
  await f.flush();await within(pop,10000,'Waiting for Reset to close Customize');await f.flush();
 };
 await reset(original);const first=f.Customize.retireResetReopen;
 await f.advance(200);await f.flush();const replacement=panel(f);
 assert(replacement&&replacement!==original);
 await reset(replacement);const second=f.Customize.retireResetReopen;
 assert.equal(typeof second,'function');assert.notEqual(first,second);
 release();await f.flush();
 assert.equal(f.Customize.retireResetReopen,second,'the older reopen releases only its own retirement hook');
 await f.advance(200);await f.flush();assert(panel(f));
 assert.equal(f.Customize.retireResetReopen,undefined);
});
test('a queued Customize reopen cannot cross an account switch while history Back is pending',async t=>{
 const f=await runtime(t,{home:true,clock:false});await seed(f);await f.Customize.show();
 panel(f).querySelector('.mqx-x').click();const reopening=f.Customize.show();f.setUser('other');
 await reopening;await f.flush();assert.equal(f.Customize.open,false);assert.equal(panel(f),null);
});

for (const intent of ['manual opening', 'Look reset']) {
 test('M-4 Customize cancels a queued ' + intent + ' when the original account session ends', async t => {
  const f = await runtime(t, {home: true});
  await seed(f);
  const home = f.w.location.href, state = f.w.history.state;
  await f.Customize.show();
  f.w.history.back = () => {};
  panel(f).querySelector('.mqx-x').click();
  const reset = new f.w.AbortController();
  let completed = false;
  const queued = (intent === 'Look reset' ? f.Customize.show(() => true, reset.signal) : f.Customize.show())
   .then(() => { completed = true; });
  const switchUser = async user => {
   f.setUser(user);
   for (const tick of f.intervals) tick();
   await f.flush();
   assert.equal(f.Prefs.loadedFor, user);
  };
  await f.flush();
  try {
   assert.equal(completed, false, 'the opening is registered and waiting for native Back');
   await switchUser('other');
   assert.equal(completed, true, 'the old session releases the opening before Back settles');
  } finally {
   await switchUser('viewer');
   f.w.history.replaceState(state, '', home);
   f.w.dispatchEvent(new f.w.PopStateEvent('popstate', {state}));
   await queued;
   await f.flush();
  }
  assert.equal(panel(f), null, 'a new session for the same account cannot revive the old opening');
  await f.Customize.show();
  assert(panel(f), 'the new session can open Customize explicitly');
 });
}

test('a queued Customize reopen cannot follow a route change while history Back is pending',async t=>{
 const f=await runtime(t,{home:true,clock:false});await seed(f);await f.Customize.show();
 f.w.history.back=()=>{};panel(f).querySelector('.mqx-x').click();const reopening=f.Customize.show();
 f.w.history.replaceState({},'', '#/details');f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
 await reopening;await f.flush();assert.equal(f.Customize.open,false);assert.equal(panel(f),null);
});

for (const retirement of ['a route round trip', 'cancelling the reset', 'an already cancelled reset']) {
 test('M-4 Customize releases its pending Back wait after ' + retirement, async t => {
  const f = await runtime(t, {home: true});
  await seed(f);
  const home = f.w.location.href, historyState = f.w.history.state;
  await f.Customize.show();
  f.w.history.back = () => {};
  panel(f).querySelector('.mqx-x').click();
  const lifetime = new f.w.AbortController();
  if (retirement === 'an already cancelled reset') lifetime.abort();
  let completed = false, loads = 0;
  const load = f.Prefs.load;
  f.Prefs.load = function(fresh) {
   if (fresh) loads++;
   return load.call(this, fresh);
  };
  const waiting = (retirement === 'a route round trip'
   ? f.Customize.show()
   : f.Customize.show(() => true, lifetime.signal)).then(() => { completed = true; });
  try {
   if (retirement === 'cancelling the reset') lifetime.abort();
   if (retirement === 'a route round trip') {
    const other = new URL('#/details?id=fixture', home).href;
    f.w.history.replaceState({}, '', other);
    f.w.history.replaceState(historyState, '', home);
    f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange', {oldURL: home, newURL: other}));
   }
   await f.flush();
   assert.equal(completed, true, 'retirement ends the wait before native Back settles');
   assert.equal(loads, 0);
  } finally {
   f.w.history.replaceState(historyState, '', home);
   f.w.dispatchEvent(new f.w.PopStateEvent('popstate', {state: historyState}));
   await waiting;
   await f.flush();
  }
  assert.equal(loads, 0, 'settling native Back cannot start the retired preference read');
  assert.equal(panel(f), null);
  await f.Customize.show();
  assert(panel(f), 'a current opening can still proceed');
 });
}

test('M-4 cancelling a registered Customize Back wait preserves the other opening', async t => {
 const f = await runtime(t, {home: true});
 await seed(f);
 const home = f.w.location.href, historyState = f.w.history.state;
 await f.Customize.show();
 f.w.history.back = () => {};
 panel(f).querySelector('.mqx-x').click();
 const reset = new f.w.AbortController();
 let retired = false, current = false;
 const retiring = f.Customize.show(() => true, reset.signal).then(() => { retired = true; });
 const opening = f.Customize.show().then(() => { current = true; });
 await f.flush();
 try {
  assert.equal(retired, false, 'the reset has started waiting for Back');
  assert.equal(current, false, 'the manual opening also waits for Back');
  reset.abort();
  await f.flush();
  assert.equal(retired, true, 'only the cancelled reset finishes before Back');
  assert.equal(current, false);
  assert.equal(panel(f), null);
 } finally {
  f.w.history.replaceState(historyState, '', home);
  f.w.dispatchEvent(new f.w.PopStateEvent('popstate', {state: historyState}));
  await f.flush();
 }
 assert.equal(current, true, 'settling Back resumes the remaining opening');
 await Promise.all([retiring, opening]);
 assert(panel(f));
});

test('a panel opened after a reload does not reuse the stale history entry identity',async t=>{
 const f=await runtime(t,{home:true,clock:false});await seed(f);
 const nativeState={external:'home',scroll:{top:42},velvetfinPanel:'velvetfin-panel-1'};
 f.w.history.replaceState(nativeState,'', '#/home');
 await f.Customize.show();
 assert.deepEqual({...f.w.history.state},{...nativeState,velvetfinPanel:'velvetfin-panel-2'});
 const pop=nextPop(f.w);f.w.history.back();await within(pop, 10000, 'Waiting for pop in check_customize_back.cjs');await f.flush();
 assert.deepEqual({...f.w.history.state},nativeState);
 assert.equal(f.Customize.open,false);assert.equal(panel(f),null);assert.equal(f.w.location.hash,'#/home');
});

test('a native dialog history entry above Customize does not close it on Back',async t=>{
 const f=await runtime(t,{home:true,clock:false});await seed(f);await f.Customize.show();const state=f.w.history.state;
 f.w.history.pushState({...state,nativeDialog:true},'');let pop=nextPop(f.w);f.w.history.back();await within(pop, 10000, 'Waiting for pop in check_customize_back.cjs');await f.flush();
 assert(f.Customize.open);assert(panel(f));pop=nextPop(f.w);f.w.history.back();await within(pop, 10000, 'Waiting for pop in check_customize_back.cjs');await f.flush();assert(!f.Customize.open);
});

test('Back cannot cancel an in-flight save or cause it to apply to another actor',async t=>{
 const f=await runtime(t,{home:true,clock:false});await seed(f);await f.Customize.show();let release,started;
 const before=f.Prefs.values.motion,entered=new Promise(resolve=>{started=resolve;}),saved=new Promise(resolve=>{release=resolve;});
 let posted;const applied=[],apply=f.Prefs.apply,defaults=JSON.stringify(f.Prefs.sanitize(null));
 f.Prefs.apply=function(){applied.push({current:this.scope(),loaded:this.loadedScope,loadedFor:this.loadedFor,unconfirmed:this.unconfirmed,currentValues:this.hasCurrentValues(),themeOwned:this.sessionLifetime.isActive(this.themeScope),displayThemeOn:this.displayThemeOn(),preview:this.lookPreview,values:JSON.stringify(this.values),motion:this.values&&this.values.motion});return apply.apply(this,arguments);};
 f.client.ajax=async options=>{posted=options;started();await within(saved, 10000, 'Waiting for saved in check_customize_back.cjs');return {};};panel(f).querySelector('[aria-label="Motion"]').click();panel(f).querySelector('.mqx-done').click();await within(entered, 10000, 'Waiting for entered in check_customize_back.cjs');
 assert.equal(new URL(posted.url).searchParams.get('userId'),'viewer','in-flight save remains addressed to its initiating person');assert.equal(JSON.parse(posted.data).CustomPrefs.motion,'off');
 const pop=nextPop(f.w);f.w.history.back();await within(pop, 10000, 'Waiting for pop in check_customize_back.cjs');await f.flush();assert(f.Customize.open);assert(panel(f));
 applied.length=0;f.setUser('other');release();await f.flush();assert(!f.Customize.open);assert.equal(f.Prefs.values.motion,before);
 // The account monitor may apply fail-closed defaults before its GET confirms
 // the new person's settings. Capture that state synchronously: a later GET
 // must not make an unsafe earlier application appear owned or confirmed.
 const safeApplication=entry=>entry.current.uid==='other'&&entry.motion===before&&entry.preview===null&&entry.values===defaults&&(
  entry.unconfirmed===true?entry.loadedFor===null&&!entry.currentValues&&!entry.themeOwned&&entry.displayThemeOn===false:
  entry.unconfirmed===false&&entry.loadedFor==='other'&&entry.currentValues&&entry.themeOwned&&entry.loaded&&entry.loaded.uid==='other'&&f.Prefs.sameScope(entry.current,entry.loaded));
 assert(applied.every(safeApplication),'only fail-closed defaults or confirmed current-person defaults may apply after the retired save');
 if(f.Prefs.hasCurrentValues()){assert.equal(f.Prefs.loadedFor,'other');assert(f.Prefs.sessionLifetime.isActive(f.Prefs.loadedScope));}
 assert.equal(f.Prefs.lookPreview,null);
});

test('M-2 stale Customize dismissal retires only unowned Details while the next look is unknown',async t=>{
 const f=await runtime(t),retired=f.Data.scope(),old=f.document.getElementById('itemDetailPage');
 const current=f.el('div',{id:'itemDetailPage'}),unknown=f.el('div',{id:'itemDetailPage'}),invalidated=[];
 f.document.body.append(current,unknown);old._mqDetailActor=retired;
 await f.Customize.show();assert(panel(f));
 const color=panel(f).querySelector('input[type=color]');color.value='#123456';color.dispatchEvent(new f.w.Event('input',{bubbles:true}));
 const html=f.document.documentElement;
 assert(html.classList.contains('mq-look-on'));assert.equal(html.style.getPropertyValue('--mq-accent-rgb'),'18 52 86');
 f.Details.invalidate=function(page){assert.equal(this,f.Details);invalidated.push(page);};
 f.setUser('other');current._mqDetailActor=f.Data.scope();
 assert.equal(f.Prefs.hasCurrentValues(),false);
 panel(f).querySelector('.mqx-x').click();
 assert.equal(panel(f),null);
 assert.deepEqual(invalidated,[old,unknown]);
 assert.equal(html.classList.contains('mq-look-on'),false);
 assert.equal(html.style.getPropertyValue('--mq-accent-rgb'),'');
});

test('Customize still closes normally when history push is unavailable',async t=>{
 const f=await runtime(t,{home:true,clock:false});await seed(f);f.w.history.pushState=()=>{throw Error('unavailable');};
 await f.Customize.show();assert(panel(f));panel(f).querySelector('.mqx-x').click();await f.flush();assert(!f.Customize.open);assert.equal(f.w.location.hash,'#/home');
});

async function detailFixture(t){
 const f=await runtime(t,{clock:false}),page=f.document.querySelector('#itemDetailPage'),castSection=page.querySelector('#castCollapsible');
 const castCard=f.document.createElement('div');castCard.className='card';castSection.querySelector('[is="emby-itemscontainer"]').append(castCard);castSection.classList.remove('hide');
 const detailCard=f.document.createElement('div');detailCard.innerHTML=legacyCard('detail-item','Meta','/portrait.jpg');page.querySelector('.itemDetailsGroup').append(detailCard.firstElementChild);
 await seed(f);f.Details.prepare(page,{id:f.movies[0].Id});f.Details.apply(f.movies[0]);await f.flush();
 return {...f,page,section:page.querySelector('.mq-detail-extra-body'),castSection,castCard,opener:page.querySelector('.mq-detail-collection-button[aria-controls$="-details"]')};
}

function attachSecondTestCollection(f){
 const overlay=f.el('div',{class:'mq-detail-overlay mq-detail-storage',hidden:true});
 const closeButton=f.el('button',{type:'button',class:'mq-detail-modal-close',text:'Close'});
 const body=f.el('div',{class:'mq-detail-modal-body'});
 const panel=f.el('section',{id:'mq-detail-test-second',class:'mq-detail-modal',tabindex:-1,hidden:true},closeButton,body);
 overlay.append(panel);
 const section=f.el('section',{class:'verticalSection'});
 const holder=f.el('div');holder.innerHTML=legacyCard('second-movie','Movie','/portrait.jpg');
 section.append(holder.firstElementChild);
 body.append(section);
 f.page.append(overlay);
 const opener=f.el('button',{type:'button',class:'mq-detail-collection-button','aria-expanded':'false','aria-controls':panel.id,text:'Second'});
 f.page.querySelector('.mq-detail-collections').append(opener);
 f.page._mqDetailLayout.collections.push({section,sections:[section],panel,overlay,closeButton});
 return {section,opener,card:section.querySelector('.card')};
}

test('Back closes a Details collection without navigating or detaching native cards',async t=>{
 const f=await detailFixture(t),card=f.section.querySelector('.card');f.Details.openCollection(f.page,f.section,f.opener);assert(f.Details.modal);
 const url=f.w.location.href,pop=nextPop(f.w);f.w.history.back();await within(pop, 10000, 'Waiting for pop in check_customize_back.cjs');await f.flush();
 assert.equal(f.Details.modal,null);assert.equal(f.w.location.href,url);assert.equal(f.section.querySelector('.card'),card);assert.equal(f.opener.getAttribute('aria-expanded'),'false');
});

test('F-04 Details artwork updates its focus marker on one frame and cancels it on close',async t=>{
 const f=await detailFixture(t);
 f.section.querySelector('.card').outerHTML=legacyCard('cast-person','Person','/portrait.jpg');
 const artwork=f.section.querySelector('a.cardImageContainer'),box=artwork.closest('.cardBox');
 const matches=artwork.matches.bind(artwork);
 let keyboardFocus=false;
 artwork.matches=selector=>selector===':focus-visible'?keyboardFocus:matches(selector);
 const marked=()=>box.classList.contains('mq-detail-artwork-focus');
 f.Details.openCollection(f.page,f.section,f.opener);
 assert(f.Details.modal.panel.contains(artwork));
 artwork.focus();
 await f.flush();
 assert.equal(f.document.activeElement,artwork);
 assert.equal(marked(),false,'pointer focus leaves the card box unmarked');

 const pending=new Map(),cancelled=[];
 let nextFrameId=0;
 f.w.requestAnimationFrame=callback=>{const id=++nextFrameId;pending.set(id,callback);return id;};
 f.w.cancelAnimationFrame=id=>{cancelled.push(id);pending.delete(id);};
 const key=()=>artwork.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
 const frame=()=>{
  assert.equal(pending.size,1);
  const [[id,callback]]=pending;
  pending.delete(id);callback(0);
 };

 keyboardFocus=true;
 key();key();
 assert.equal(marked(),false,'keyboard input defers the marker update to a frame');
 frame();
 assert.equal(f.document.activeElement,artwork);
 assert.equal(marked(),true,'keyboard input marks the same focused card box');

 keyboardFocus=false;
 artwork.dispatchEvent(new f.w.Event('pointerdown',{bubbles:true}));
 frame();
 assert.equal(marked(),false,'pointer input clears the marker without moving focus');

 keyboardFocus=true;
 key();frame();
 assert.equal(marked(),true);
 key();
 const [pendingId]=pending.keys();
 assert(pendingId,'the open collection has a pending frame');
 f.Details.closeModal();
 assert.deepEqual(cancelled,[pendingId]);
 assert.equal(pending.size,0);
 assert.equal(marked(),false);
 assert.equal(f.document.activeElement,f.opener);
 assert.equal(f.section.querySelector('a.cardImageContainer'),artwork);
});

test('Details close consumes its entry and permits immediate reopening',async t=>{
 const f=await detailFixture(t);f.Details.openCollection(f.page,f.section,f.opener);f.Details.closeModal();
 f.Details.openCollection(f.page,f.section,f.opener);await new Promise(resolve=>setTimeout(resolve,25));await f.flush();
 assert(f.Details.modal);const pop=nextPop(f.w);f.w.history.back();await within(pop, 10000, 'Waiting for pop in check_customize_back.cjs');await f.flush();assert.equal(f.Details.modal,null);assert.equal(f.w.location.hash,'#/home');
});

test('switching Details collections waits for the outgoing history entry before taking focus',async t=>{
 const f=await detailFixture(t),second=attachSecondTestCollection(f),section=second.section,card=second.card,opener=second.opener;
 f.Details.openCollection(f.page,f.section,f.opener);assert(f.Details.modal);
 let backs=0;f.w.history.back=()=>{backs++;};
 f.Details.openCollection(f.page,section,opener);
 assert.equal(backs,1);
 assert.equal(f.Details.modal,null,'the outgoing entry still owns the Back transition');
 assert.equal(opener.getAttribute('aria-expanded'),'false');
 f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));await f.flush();
 assert.equal(f.Details.modal?.section,section);
 assert.equal(section.querySelector('.card'),card);
 assert.equal(f.document.activeElement,f.Details.modal.panel.querySelector('.mq-detail-modal-close'));
});

test('queued Details collection reopening is cancelled by a route change',async t=>{
 const f=await detailFixture(t);f.Details.openCollection(f.page,f.section,f.opener);
 f.w.history.back=()=>{};f.Details.closeModal();f.Details.openCollection(f.page,f.section,f.opener);
 f.w.history.replaceState({},'', '#/other');f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
 await f.flush();assert.equal(f.Details.modal,null);assert.equal(f.w.location.hash,'#/other');
});

test('M-6 a removed Details opener cannot reopen its collection after Back', async t => {
 const f = await detailFixture(t);
 const entry = f.w.history.state;
 const parent = f.opener.parentNode;
 f.opener.click();
 assert(f.Details.modal);
 f.w.history.back = () => {};
 f.Details.closeModal();
 f.opener.click();
 assert.equal(f.Details.modal, null, 'the second open is waiting for Back');
 f.opener.remove();
 assert(f.page.isConnected && f.page.contains(f.section), 'the same Details panel is still mounted');
 const focus = f.document.querySelector('.headerUserButton');
 focus.focus();
 f.w.history.replaceState(entry, '');
 f.w.dispatchEvent(new f.w.PopStateEvent('popstate', {state: entry}));
 await f.flush();
 assert(!f.Details.modal, 'a retired opener cannot take focus after Back');
 assert.equal(f.document.activeElement, focus);
 assert.deepEqual(f.w.history.state, entry);

 parent.append(f.opener);
 f.opener.click();
 assert.equal(f.Details.modal?.opener, f.opener, 'the mounted opener can still open the collection');
});

test('M-4 a queued Details collection remains closed after a rapid route round trip', async t => {
 const f = await detailFixture(t);
 f.w.history.replaceState({native: 'details'}, '', '#/details?id=movie0');
 const details = f.w.location.href, state = f.w.history.state;
 const home = new URL('#/home', details).href;
 const view = f.Details.lifetime.signal;
 f.Details.openCollection(f.page, f.section, f.opener);
 assert(f.Details.modal);
 f.w.history.back = () => {};
 f.Details.closeModal();
 f.Details.openCollection(f.page, f.section, f.opener);
 assert.equal(f.Details.modal, null);
 await f.flush();

 f.w.history.replaceState({}, '', home);
 f.w.history.replaceState(state, '', details);
 f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange', {oldURL: details, newURL: home}));
 f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange', {oldURL: home, newURL: details}));
 f.w.dispatchEvent(new f.w.PopStateEvent('popstate', {state}));
 await f.flush();
 assert.equal(view.aborted, false, 'Jellyfin kept the Details view mounted');
 assert(!f.Details.modal, 'the departed route cannot reopen its old collection');
 assert.equal(f.opener.getAttribute('aria-expanded'), 'false');

 f.Details.openCollection(f.page, f.section, f.opener);
 assert.equal(f.Details.modal?.section, f.section, 'a current selection opens the retained collection');
});

for (const selection of ['same collection', 'different collection', 'different collection as Back settles']) {
 test('M-4 one Details collection opens after rapid Back-time selections of ' + selection, async t => {
  const f = await detailFixture(t);
  const previousState = f.w.history.state;
  let section = f.section, opener = f.opener;
  if (selection !== 'same collection') {
   const second = attachSecondTestCollection(f);
   section = second.section;
   opener = second.opener;
  }
  f.Details.openCollection(f.page, f.section, f.opener);
  assert(f.Details.modal);
  let backs = 0, opens = 0;
  const push = f.w.history.pushState.bind(f.w.history);
  f.w.history.pushState = (...args) => { opens++; push(...args); };
  f.w.history.back = () => { backs++; };
  f.Details.closeModal();
  f.Details.openCollection(f.page, f.section, f.opener);
  const selectAfterBack = selection === 'different collection as Back settles';
  if (!selectAfterBack) f.Details.openCollection(f.page, section, opener);
  assert.equal(f.Details.modal, null);
  f.w.history.replaceState(previousState, '');
  f.w.dispatchEvent(new f.w.PopStateEvent('popstate', {state: previousState}));
  if (selectAfterBack) f.Details.openCollection(f.page, section, opener);
  await f.flush();
  assert.equal(backs, 1, 'settling Back must not open and then close an intermediate panel');
  assert.equal(opens, 1, 'only the latest selection adds a history entry');
  assert.equal(f.Details.modal?.section, section);
  assert.equal(opener.getAttribute('aria-expanded'), 'true');
  assert.equal(f.document.activeElement, f.Details.modal.panel.querySelector('.mq-detail-modal-close'));
 });
}

for (const transition of ['new route', 'same entry']) {
    test('M-6 removing Details releases its collection and layout on the ' + transition, async t => {
        const f = await detailFixture(t);
        f.w.history.replaceState({ native: 'details' }, '', '#/details?id=movie0');
        const card = f.castCard;
        const originalParent = f.page._mqDetailLayout.moves.find(move => move.node === f.castSection).parent;
        const { signal } = f.Details.lifetime;
        f.opener.click();
        assert(f.Details.modal, 'the native Details collection is open');
        assert(f.document.documentElement.classList.contains('mq-detail-modal-open'));
        const focus = f.document.querySelector('.headerUserButton');
        let backCalls = 0;
        f.w.history.back = () => { backCalls++; };
        if (transition === 'new route') f.w.history.replaceState({ native: 'search' }, '', '#/search');
        else assert(f.w.history.state.velvetfinPanel, 'the browser still has the collection entry');
        const url = f.w.location.href, state = { ...f.w.history.state };

        f.page.remove();
        f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
        assert(!f.Details.modal, 'removed Details cannot keep its document focus trap');
        assert.equal(f.Details.page, null);
        assert.equal(f.Details.lifetime, null);
        assert.equal(f.Details.actor, null);
        assert.equal(signal.aborted, true);
        assert.equal(f.page._mqDetailLayout, null);
        assert.equal(f.castSection.parentNode, originalParent);
        assert.equal(f.castSection.querySelector('.card'), card);
        assert(!f.document.documentElement.classList.contains('mq-detail-modal-open'));
        focus.focus();
        const escape = new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        focus.dispatchEvent(escape);
        assert.equal(escape.defaultPrevented, false);
        assert.equal(f.document.activeElement, focus);
        assert.equal(backCalls, 0);
        assert.equal(f.w.location.href, url);
        assert.deepEqual({ ...f.w.history.state }, state, 'the current native entry stays intact');
    });
}

test('M-4 a retained Details view cannot reopen its queued collection after native hide',async t=>{
 const f=await detailFixture(t),card=f.section.querySelector('.card'),layout=f.page._mqDetailLayout;
 f.w.history.replaceState({},'','#/details?id=movie0');const url=f.w.location.href;
 f.Details.openCollection(f.page,f.section,f.opener);assert(f.Details.modal);
 f.w.history.back=()=>{};f.Details.closeModal();f.Details.openCollection(f.page,f.section,f.opener);
 assert.equal(f.Details.modal,null,'the second open waits for the shared history close');
 f.page.dispatchEvent(new f.w.Event('viewbeforehide',{bubbles:true}));
 f.page.classList.add('hide');
 const focus=f.document.querySelector('.headerUserButton');focus.focus();
 f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));await f.flush();
 assert.equal(f.w.location.href,url);
 assert(!f.Details.modal,'the outgoing view cannot reopen its collection at the same URL');
 assert.equal(f.Details.page,f.page,'retained Details is still available to the native view');
 assert.equal(f.page._mqDetailLayout,layout,'the connected view keeps its existing layout');
 assert.equal(f.document.activeElement,focus);
 assert.equal(f.section.querySelector('.card'),card);
 f.page.classList.remove('hide');f.Details.prepare(f.page,{id:f.movies[0].Id});
 f.Details.openCollection(f.page,f.section,f.opener);assert(f.Details.modal);
 assert.equal(f.section.querySelector('.card'),card);
});

async function serviceFixture(t,clock=false){
 const f=await runtime(t,{home:true,clock});await seed(f);const groups=await f.Services.groups();
 const wrapper=f.document.createElement('div'),placeholder=f.document.createElement('div');f.Home.root.append(wrapper);wrapper.append(placeholder);f.Services.render(placeholder,groups,'tiles');
 const section=wrapper.querySelector('.mqh-services'),tile=section.querySelector('.mqh-svc-tile'),area=section.querySelector('.mqh-svc-panel');
 assert(tile);return {...f,section,tile,area};
}

test('Back closes a streaming-service tile panel on the current Home',async t=>{
 const f=await serviceFixture(t);f.tile.click();assert(!f.area.hidden);const pop=nextPop(f.w);f.w.history.back();await within(pop, 10000, 'Waiting for pop in check_customize_back.cjs');await f.flush();
 assert(f.area.hidden);assert.equal(f.tile.getAttribute('aria-expanded'),'false');assert.equal(f.w.location.hash,'#/home');
});

test('queued service panel reopening is cancelled by a route change',async t=>{
 const f=await serviceFixture(t);f.tile.click();assert(!f.area.hidden);
 f.w.history.back=()=>{};f.tile.click();assert(f.area.hidden);f.tile.click();
 f.w.history.replaceState({},'', '#/details');f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
 await f.flush();assert(f.area.hidden);assert.equal(f.w.location.hash,'#/details');
});

test('queued service See all navigation is cancelled by a route change',async t=>{
 const f=await serviceFixture(t);f.tile.click();f.w.history.back=()=>{};
 f.area.querySelector('.mqh-svc-all').click();
 f.w.history.replaceState({},'', '#/details');f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
 await f.flush();assert(!f.Browse.isOpen());assert.equal(f.w.location.hash,'#/details');
});

test('M-4 two service tile selections during Back produce one open panel',async t=>{
 const f=await serviceFixture(t,true);
 f.tile.click();f.w.history.back=()=>{};f.tile.click();
 assert(f.area.hidden);
 f.tile.click();f.tile.click();
 f.w.history.replaceState({external:'home'},'', '#/home');
 f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));await f.flush();
 assert.equal(f.area.hidden,false,'both pending clicks asked to open the hidden panel');
 assert.equal(f.tile.getAttribute('aria-expanded'),'true');
 assert.equal(f.area.querySelectorAll('.mqh-svc-panel-head').length,1);
});

test('M-4 a later service tile selection supersedes the pending See all action',async t=>{
 const f=await serviceFixture(t,true);
 f.tile.click();f.w.history.back=()=>{};
 f.area.querySelector('.mqh-svc-all').click();assert(f.area.hidden);
 f.tile.click();
 f.w.history.replaceState({external:'home'},'', '#/home');
 f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));await f.flush();
 assert(!f.Browse.isOpen(),'an earlier See all cannot take over the newer selection');
 assert.equal(f.area.hidden,false);
});

for (const selection of ['tile', 'See all']) {
 test('M-4 a queued Services ' + selection + ' retires after a rapid route round trip', async t => {
  const f = await serviceFixture(t, true);
  const home = f.w.location.href, state = f.w.history.state;
  const details = new URL('#/details?id=fixture', home).href;
  f.tile.click();
  f.w.history.back = () => {};
  if (selection === 'See all') f.area.querySelector('.mqh-svc-all').click();
  else { f.tile.click(); f.tile.click(); }
  assert(f.area.hidden && !f.Browse.isOpen());

  f.w.history.replaceState({}, '', details);
  f.w.history.replaceState(state, '', home);
  f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange', {oldURL: home, newURL: details}));
  f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange', {oldURL: details, newURL: home}));
  f.w.dispatchEvent(new f.w.PopStateEvent('popstate', {state}));
  await f.flush();
  assert.equal(f.area.hidden, true, 'the retired tile cannot open on the return to Home');
  assert.equal(f.Browse.isOpen(), false, 'the retired See all cannot take over Home');

  f.tile.click();
  assert.equal(f.area.hidden, false, 'a current selection opens the retained Services row');
 });
}

test('M-4 releasing service controls drops a pending tile selection',async t=>{
 const f=await serviceFixture(t,true);
 f.tile.click();f.w.history.back=()=>{};f.tile.click();f.tile.click();
 f.section._mqServiceDismiss();
 assert(f.section.isConnected,'release precedes replacing the row');
 f.w.history.replaceState({external:'home'},'', '#/home');
 f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));await f.flush();
 assert.equal(f.area.hidden,true,'retired controls cannot reopen the panel');
 assert.equal(f.tile.getAttribute('aria-expanded'),'false');
});

test('service tile See all consumes its panel entry before opening the feed',async t=>{
 const f=await serviceFixture(t);f.tile.click();const pop=nextPop(f.w);f.area.querySelector('.mqh-svc-all').click();await within(pop, 10000, 'Waiting for pop in check_customize_back.cjs');await f.flush();
 assert(f.area.hidden);assert(f.Browse.isOpen());assert(f.Browse.urlKey().startsWith('service:'));
 const next=nextPop(f.w);f.w.history.back();await within(next, 10000, 'Waiting for next in check_customize_back.cjs');await f.flush();assert.equal(f.w.location.hash,'#/home');assert(!f.Browse.isOpen());
});

test('service tile See all opens synchronously when the native entry no longer belongs to its panel',async t=>{
 const f=await serviceFixture(t);f.tile.click();assert(!f.area.hidden);
 f.w.history.replaceState({external:'home'},'');
 let backs=0;f.w.history.back=()=>{backs++;};
 f.area.querySelector('.mqh-svc-all').click();
 assert(f.area.hidden);assert(f.Browse.isOpen());assert(f.Browse.urlKey().startsWith('service:'));
 assert.equal(backs,0,'closing a panel must leave unrelated Jellyfin history entries alone');
});

test('removing a service row releases its Back entry and restores normal navigation',async t=>{
 const f=await serviceFixture(t);f.tile.click();const pop=nextPop(f.w);f.Home.unmount(f.document.querySelector('#homeTab'));await within(pop, 10000, 'Waiting for pop in check_customize_back.cjs');await f.flush();
 assert.equal(f.w.location.hash,'#/home');const next=nextPop(f.w);f.w.history.back();await within(next, 10000, 'Waiting for next in check_customize_back.cjs');assert.equal(f.w.location.hash,'#/other');
});

test('Customize waits for a service panel history release before opening',async t=>{
 const f=await serviceFixture(t);f.tile.click();f.w.history.back=()=>{};f.tile.click();
 const opening=f.Customize.show();await f.flush();assert(!f.Customize.open);assert(f.area.hidden);
 f.w.history.replaceState({external:'home'},'', '#/home');f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
 await opening;await f.flush();assert(f.Customize.open);assert(panel(f));assert(f.area.hidden);assert.equal(f.w.location.hash,'#/home');
});

test('a failed service history Back releases a subsequent Customize opening',async t=>{
 const f=await serviceFixture(t);f.tile.click();f.w.history.back=()=>{throw Error('unavailable');};f.tile.click();
 await f.Customize.show();await f.flush();assert(f.area.hidden);assert(f.Customize.open);assert(panel(f));assert.equal(f.w.location.hash,'#/home');
});

test('a service history timeout releases a waiting Customize panel for the same actor and route',async t=>{
 const f=await serviceFixture(t,true);f.tile.click();f.w.history.back=()=>{};f.tile.click();
 const opening=f.Customize.show();await f.flush();assert(!f.Customize.open);
 await f.advance(699);await f.flush();assert(!f.Customize.open);
 await f.advance(1);await opening;await f.flush();assert(f.Customize.open);assert(panel(f));
 assert(f.area.hidden);assert.equal(f.w.location.hash,'#/home');assert.equal(f.Prefs.loadedFor,'viewer');
});

test('M-4 a native Back settles the service history wait even if its retired timeout was dequeued',async t=>{
 const f=await serviceFixture(t,true);f.tile.click();assert(!f.area.hidden);
 f.w.history.back=()=>{};
 const add=f.w.addEventListener.bind(f.w),remove=f.w.removeEventListener.bind(f.w);
 let settleListener,cleanup=0;
 f.w.addEventListener=(type,listener,options)=>{
  if(type==='popstate'&&options===true)settleListener=listener;
  add(type,listener,options);
 };
 f.w.removeEventListener=(type,listener,options)=>{
  if(type==='popstate'&&listener===settleListener)cleanup++;
  remove(type,listener,options);
 };
 const timers=new Set(f.timers.keys());f.tile.click();assert(f.area.hidden);
 const created=[...f.timers].filter(([id,task])=>!timers.has(id)&&task.at===f.w.Date.now()+700);
 assert.equal(created.length,1,'one 700 ms deadline owns the history wait');
 assert.equal(typeof settleListener,'function');
 f.w.addEventListener=add;
 const [[id,callback]]=created;
 const opening=f.Customize.show();await f.flush();assert(!panel(f));
 f.w.history.replaceState({external:'home'},'', '#/home');f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
 await opening;await f.flush();const current=panel(f);assert(current);
 assert(!f.timers.has(id),'native completion removes the fallback timer');
 assert.equal(cleanup,1);
 callback.fn();
 assert.equal(cleanup,1,'a dequeued timeout cannot reenter history settlement after native Back');
 assert.equal(panel(f),current);
 assert.equal(f.w.location.hash,'#/home');
});
