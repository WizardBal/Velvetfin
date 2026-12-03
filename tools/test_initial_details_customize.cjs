/* Regression from actual native run198: first Details Customize panel vanishes on the initial monitor tick. */
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('./dom_runtime.cjs');
test('VF-0374 initial signed-in Details Customize panel survives its first account-monitor observation',async t=>{
 const f=await runtime(t,{initialUser:null});assert.equal(f.Home.root,null);f.setUser('viewer');
 await f.Customize.show();const panel=f.document.querySelector('.mqx-panel');assert(panel?.isConnected);assert(f.Data.sessionLifetime.isActive(f.Customize.actor));
 for(const tick of f.intervals)tick();await f.flush();
 assert(panel.isConnected,'The newly opened current-person panel must survive initial actor adoption');assert.equal(f.document.querySelector('.mqx-panel'),panel);
});

test('VF-0374 initial monitor still removes a panel owned by a different person',async t=>{
 const f=await runtime(t,{initialUser:null});f.setUser('viewer');await f.Customize.show();const panel=f.document.querySelector('.mqx-panel');assert(panel?.isConnected);f.setUser('different-person');for(const tick of f.intervals)tick();await f.flush();assert(!panel.isConnected);
});
test('VF-0374 a current panel cannot prevent cleanup of an old person home',async t=>{
 const f=await runtime(t,{initialUser:null});const old=f.document.createElement('div');old.className='mqh-root';old._mqUser='old-person';old._mqActor={uid:'old-person',client:f.client,server:'server'};f.document.body.append(old);f.Home.root=old;f.setUser('viewer');await f.Customize.show();const panel=f.document.querySelector('.mqx-panel');assert(panel?.isConnected);for(const tick of f.intervals)tick();await f.flush();assert(!old.isConnected);assert(!panel.isConnected);
});
